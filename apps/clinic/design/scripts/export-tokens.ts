/**
 * Single-source-of-truth token exporter and Tailwind CSS v4 theme generator for Consultorio.
 *
 * `apps/clinic/design/tokens.json` is the canonical input.
 *
 * Modes:
 *   --local          Read `tokens.json`, verify WCAG AA contrast, write `theme.css`.
 *   --local --check  Read `tokens.json`, verify WCAG AA contrast, verify `theme.css` matches.
 *   --penpot         Read all native token sets from local Penpot `tokensLib`, verify WCAG AA
 *                    contrast, write `tokens.json` and `theme.css`.
 *   --penpot --check Verify Penpot's native `tokensLib` matches `tokens.json` and `theme.css`
 *                    matches `tokens.json`.
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  checkTokenContrast,
  generateTailwindThemeCss,
  parseDtcgDocument,
  readDtcgFromPenpotTokensLib,
  serializeDtcgJson,
  type DtcgDocument,
} from './dtcg.ts';
import { PenpotClient } from './penpot-client.ts';
import { DEFAULT_PENPOT_BASE_URL, FILE_NAME, PROJECT_NAME } from './push-penpot.ts';

/** Directory containing `tokens.json` and `theme.css`. */
const DESIGN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Path to the canonical W3C DTCG token source of truth. */
export const TOKENS_PATH = path.join(DESIGN_DIR, 'tokens.json');

/** Output path for the generated Tailwind v4 theme stylesheet. */
export const THEME_CSS_PATH = path.join(DESIGN_DIR, 'theme.css');

/** Reads and validates the committed `tokens.json` file. */
export async function loadCommittedTokens(tokensPath: string = TOKENS_PATH): Promise<DtcgDocument> {
  const rawText = await readFile(tokensPath, 'utf8');
  const parsed: unknown = JSON.parse(rawText);
  return parseDtcgDocument(parsed);
}

/** Builds serialized `tokens.json` and `theme.css`, asserting all WCAG AA text and border thresholds pass. */
export function renderDesignArtifacts(doc: DtcgDocument): {
  readonly tokensJson: string;
  readonly themeCss: string;
} {
  const contrastResults = checkTokenContrast(doc);
  const failures = contrastResults.filter((item) => !item.ok);
  if (failures.length > 0) {
    const details = failures
      .map(
        (item) =>
          `${item.mode} [${item.kind}] ${item.label} (${item.foreground} on ${item.background}): ${String(item.ratio)}:1 < ${String(item.minRatio)}:1`,
      )
      .join('; ');
    throw new Error(`Contrast check failed: ${details}`);
  }

  return {
    tokensJson: serializeDtcgJson(doc),
    themeCss: generateTailwindThemeCss(doc),
  };
}

/** Fetches the native `tokensLib` DTCG document from the local Penpot `Consultorio UI` file. */
async function fetchPenpotTokensDocument(
  client: PenpotClient,
  explicitFileId?: string,
): Promise<DtcgDocument> {
  let fileId = explicitFileId;
  if (fileId === undefined || fileId.length === 0) {
    const profile = await client.getProfile();
    const teams = await client.getTeams();
    const teamId =
      teams.find((item) => item.name.toLowerCase() === 'corado-mx')?.id ??
      profile.defaultTeamId ??
      teams[0]?.id;
    if (teamId === undefined) {
      throw new Error('Could not resolve Penpot team');
    }
    const project = (await client.getProjects(teamId)).find((item) => item.name === PROJECT_NAME);
    if (project === undefined) {
      throw new Error(`Project "${PROJECT_NAME}" not found`);
    }
    const summary = (await client.getProjectFiles(project.id)).find(
      (item) => item.name === FILE_NAME,
    );
    if (summary === undefined) {
      throw new Error(`File "${FILE_NAME}" not found`);
    }
    fileId = summary.id;
  }
  const file = await client.getFile(fileId);
  return readDtcgFromPenpotTokensLib(file.data);
}

/** CLI entry point for token export, CSS generation, and drift checks. */
async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const checkOnly = args.has('--check');
  const fromPenpot = args.has('--penpot');

  try {
    if (fromPenpot) {
      const token = process.env['PENPOT_LOCAL_TOKEN'] ?? process.env['PENPOT_ACCESS_TOKEN'];
      const baseUrl = process.env['PENPOT_BASE_URL'] ?? DEFAULT_PENPOT_BASE_URL;
      if (token === undefined || token.length === 0) {
        process.stderr.write(
          '--penpot requires PENPOT_LOCAL_TOKEN (or PENPOT_ACCESS_TOKEN). Run via bws run -- ...\n',
        );
        process.exitCode = 1;
        return;
      }
      const client = new PenpotClient({ baseUrl, token });
      const penpotDoc = await fetchPenpotTokensDocument(client, process.env['PENPOT_FILE_ID']);
      const { tokensJson, themeCss } = renderDesignArtifacts(penpotDoc);

      if (checkOnly) {
        const [currentTokens, currentCss] = await Promise.all([
          readFile(TOKENS_PATH, 'utf8'),
          readFile(THEME_CSS_PATH, 'utf8'),
        ]);
        if (currentTokens !== tokensJson) {
          process.stderr.write(
            'Drift detected: Penpot native tokensLib differs from apps/clinic/design/tokens.json.\n',
          );
          process.exitCode = 1;
          return;
        }
        if (currentCss !== themeCss) {
          process.stderr.write(
            'Drift detected: apps/clinic/design/theme.css differs from apps/clinic/design/tokens.json.\n',
          );
          process.exitCode = 1;
          return;
        }
        process.stdout.write(
          'OK: Penpot native tokensLib matches tokens.json and theme.css matches tokens.json.\n',
        );
        return;
      }

      await Promise.all([
        writeFile(TOKENS_PATH, tokensJson, 'utf8'),
        writeFile(THEME_CSS_PATH, themeCss, 'utf8'),
      ]);
      process.stdout.write(`Wrote ${TOKENS_PATH} and ${THEME_CSS_PATH} (source: penpot).\n`);
      return;
    }

    // Local mode: tokens.json is the single source of truth; theme.css is generated from it.
    const committedDoc = await loadCommittedTokens(TOKENS_PATH);
    const { themeCss } = renderDesignArtifacts(committedDoc);

    if (checkOnly) {
      const currentCss = await readFile(THEME_CSS_PATH, 'utf8');
      if (currentCss !== themeCss) {
        process.stderr.write(
          'Drift detected: apps/clinic/design/theme.css does not match apps/clinic/design/tokens.json. Re-run: node apps/clinic/design/scripts/export-tokens.ts --local\n',
        );
        process.exitCode = 1;
        return;
      }
      process.stdout.write('OK: theme.css matches tokens.json and passes WCAG AA contrast.\n');
      return;
    }

    await writeFile(THEME_CSS_PATH, themeCss, 'utf8');
    process.stdout.write(`Wrote ${THEME_CSS_PATH} from ${TOKENS_PATH}.\n`);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Token export failed: ${message}\n`);
    process.exitCode = 1;
  }
}

const isEntryPoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntryPoint) {
  await main();
}
