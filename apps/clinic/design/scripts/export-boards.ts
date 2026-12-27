/**
 * Exports a PNG for each Consultorio wireframe board from the local Penpot instance through
 * Penpot's WASM exporter (`/api/export`) into `apps/clinic/design/boards/<board-id>.png`.
 *
 * Usage:
 *   set -a; . ~/.local/share/corado-mx/pending-secrets/bws.env; set +a
 *   PENPOT_BASE_URL=http://127.0.0.1:9001 bws run -- node apps/clinic/design/scripts/export-boards.ts
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CLINIC_BOARDS, type BoardSpec } from './design-spec.ts';
import { PenpotClient, PenpotRpcError, isRecord } from './penpot-client.ts';
import {
  DEFAULT_PENPOT_BASE_URL,
  FILE_NAME,
  PROJECT_NAME,
  deterministicUuid,
  extractFirstPageId,
} from './push-penpot.ts';

/** Default synthetic local user email for Penpot exporter session cookie login. */
export const DEFAULT_LOCAL_EMAIL = 'diseno@consultorio.test';

/** Output directory for rendered board PNGs. */
export const BOARDS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'boards',
);

/** Result record for one exported board PNG. */
export interface ExportedBoardResult {
  /** Stable board identifier. */
  readonly id: string;
  /** Penpot frame display name. */
  readonly name: string;
  /** Penpot frame UUID. */
  readonly frameId: string;
  /** Written PNG file path. */
  readonly outputPath: string;
  /** Rendered PNG size in bytes. */
  readonly bytes: number;
}

/** Verifies the managed frame UUID exists on the Penpot page. */
function findManagedFrameId(
  fileData: Readonly<Record<string, unknown>>,
  pageId: string,
  boardId: string,
): string | undefined {
  const pagesIndex = fileData['pagesIndex'] ?? fileData['pages-index'];
  if (!isRecord(pagesIndex)) {
    return undefined;
  }
  const page = pagesIndex[pageId];
  if (!isRecord(page)) {
    return undefined;
  }
  const objects = page['objects'];
  if (!isRecord(objects)) {
    return undefined;
  }
  const managedId = deterministicUuid(`board:${boardId}`);
  const obj = objects[managedId];
  if (isRecord(obj) && obj['type'] === 'frame') {
    return managedId;
  }
  return undefined;
}

/** Exports one board with bounded retry on transient Penpot exporter HTTP 500 errors. */
async function exportBoardWithRetry(
  client: PenpotClient,
  params: Parameters<PenpotClient['exportBoardPng']>[0],
): Promise<Uint8Array> {
  const delaysMs = [750, 1500, 2500];
  let lastError: unknown;
  for (let attempt = 0; attempt <= delaysMs.length; attempt += 1) {
    try {
      return await client.exportBoardPng(params);
    } catch (error: unknown) {
      lastError = error;
      const delay = delaysMs[attempt];
      if (!(error instanceof PenpotRpcError) || error.status < 500 || delay === undefined) {
        throw error;
      }
      await new Promise((resolve) => {
        setTimeout(resolve, delay);
      });
    }
  }
  throw lastError;
}

/** Exports every specified managed board from `Consultorio` / `Consultorio UI` into `outputDir`. */
export async function exportClinicBoards(params: {
  readonly client: PenpotClient;
  readonly email: string;
  readonly password: string;
  readonly outputDir?: string;
  readonly boards?: readonly BoardSpec[];
  readonly scale?: number;
}): Promise<readonly ExportedBoardResult[]> {
  const outputDir = params.outputDir ?? BOARDS_DIR;
  const boards = params.boards ?? CLINIC_BOARDS;
  const scale = params.scale ?? 2;

  const profile = await params.client.getProfile();
  const teams = await params.client.getTeams();
  const team =
    teams.find((item) => item.name.toLowerCase() === 'corado-mx') ??
    teams.find((item) => item.id === profile.defaultTeamId) ??
    teams[0];
  const teamId = team?.id ?? profile.defaultTeamId;
  if (teamId === undefined) {
    throw new Error('Could not resolve Penpot team');
  }

  const projects = await params.client.getProjects(teamId);
  const project = projects.find((item) => item.name === PROJECT_NAME);
  if (project === undefined) {
    throw new Error(`Penpot project "${PROJECT_NAME}" not found. Run push-penpot.ts first.`);
  }

  const files = await params.client.getProjectFiles(project.id);
  const fileSummary = files.find((item) => item.name === FILE_NAME);
  if (fileSummary === undefined) {
    throw new Error(`Penpot file "${FILE_NAME}" not found. Run push-penpot.ts first.`);
  }

  const file = await params.client.getFile(fileSummary.id);
  const pageId = extractFirstPageId(file);
  const cookie = await params.client.loginWithPassword(params.email, params.password);

  await mkdir(outputDir, { recursive: true });

  const results: ExportedBoardResult[] = [];
  for (const board of boards) {
    const frameId = findManagedFrameId(file.data, pageId, board.id);
    if (frameId === undefined) {
      throw new Error(`Managed board "${board.name}" not found in Penpot file "${FILE_NAME}"`);
    }
    const pngBytes = await exportBoardWithRetry(params.client, {
      cookie,
      profileId: profile.id,
      fileId: file.id,
      pageId,
      objectId: frameId,
      name: board.id,
      scale,
    });
    const outputPath = path.join(outputDir, `${board.id}.png`);
    await writeFile(outputPath, pngBytes);
    results.push({
      id: board.id,
      name: board.name,
      frameId,
      outputPath,
      bytes: pngBytes.byteLength,
    });
  }

  return results;
}

/** CLI entry point for exporting all managed wireframe boards as PNGs. */
async function main(): Promise<void> {
  const token = process.env['PENPOT_LOCAL_TOKEN'] ?? process.env['PENPOT_ACCESS_TOKEN'];
  const password = process.env['PENPOT_LOCAL_PASSWORD'];
  if (
    token === undefined ||
    token.length === 0 ||
    password === undefined ||
    password.length === 0
  ) {
    process.stderr.write(
      'Missing PENPOT_LOCAL_TOKEN or PENPOT_LOCAL_PASSWORD in environment. Run via bws run -- ...\n',
    );
    process.exitCode = 1;
    return;
  }

  const baseUrl = process.env['PENPOT_BASE_URL'] ?? DEFAULT_PENPOT_BASE_URL;
  const email = process.env['PENPOT_LOCAL_EMAIL'] ?? DEFAULT_LOCAL_EMAIL;

  try {
    const client = new PenpotClient({ baseUrl, token });
    const results = await exportClinicBoards({ client, email, password });
    process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Board export failed: ${message}\n`);
    process.exitCode = 1;
  }
}

const isEntryPoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntryPoint) {
  await main();
}
