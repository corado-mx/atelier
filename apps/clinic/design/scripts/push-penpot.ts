/**
 * Non-destructively pushes Consultorio design tokens (from `apps/clinic/design/tokens.json`) and
 * all 34 wireframe boards into ONE local Penpot project ("Consultorio") and ONE file
 * ("Consultorio UI") via Penpot's HTTP RPC API (`/api/rpc/command/<name>`).
 *
 * Non-destructive guarantees:
 * - Managed boards, child layers, library colors, and library typographies are matched strictly
 *   by deterministic managed UUIDs — never by display name.
 * - Existing managed frames and child layers are updated in place via `mod-obj`.
 * - Managed child UUIDs are recorded in Penpot `plugin-data` (`atelier / managed-children`) on
 *   each managed frame so stale managed layers that leave the spec are pruned via `del-obj`,
 *   while designer-created frames and designer-added children are never touched or deleted.
 *
 * Usage:
 *   set -a; . ~/.local/share/corado-mx/pending-secrets/bws.env; set +a
 *   PENPOT_BASE_URL=http://127.0.0.1:9001 bws run -- node apps/clinic/design/scripts/push-penpot.ts
 */

import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  CLINIC_BOARDS,
  SEMANTIC_COLOR_KEYS,
  type BoardSpec,
  type SemanticColorKey,
  type WireframeElement,
} from './design-spec.ts';
import { parseDtcgDocument, type DtcgDocument, type DtcgLeafToken } from './dtcg.ts';
import {
  PenpotClient,
  isRecord,
  type PenpotFile,
  type PenpotFileSummary,
  type PenpotProject,
} from './penpot-client.ts';

/** Target Penpot project name enforced by COR-142. */
export const PROJECT_NAME = 'Consultorio';

/** Target Penpot file name enforced by COR-142. */
export const FILE_NAME = 'Consultorio UI';

/** Default local Penpot instance URL. */
export const DEFAULT_PENPOT_BASE_URL = 'http://127.0.0.1:9001';

/** Zero UUID used by Penpot as the root frame ID of every page. */
const ROOT_FRAME_ID = '00000000-0000-0000-0000-000000000000';

/** Plugin-data namespace and key recording managed child UUIDs on each managed frame. */
const PLUGIN_NAMESPACE = 'atelier';
const MANAGED_CHILDREN_KEY = 'managed-children';

/** Path to the canonical `tokens.json` single source of truth. */
const TOKENS_JSON_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'tokens.json',
);

/** Summary of one pushed board including its stable Penpot frame UUID. */
export interface PushedBoardRef {
  /** Stable machine identifier (used for PNG export filenames). */
  readonly id: string;
  /** Human-readable Penpot frame name. */
  readonly name: string;
  /** Penpot frame UUID on the target page. */
  readonly frameId: string;
  /** Board width in pixels. */
  readonly width: number;
  /** Board height in pixels. */
  readonly height: number;
}

/** Summary returned after pushing tokens and boards to Penpot. */
export interface SyncSummary {
  /** Owning team UUID. */
  readonly teamId: string;
  /** Penpot project UUID. */
  readonly projectId: string;
  /** Penpot file UUID. */
  readonly fileId: string;
  /** Target page UUID inside the file. */
  readonly pageId: string;
  /** Shareable Penpot file URL. */
  readonly fileUrl: string;
  /** Number of native Penpot design tokens synced across core/light/dark sets. */
  readonly designTokensSynced: number;
  /** Number of named library colors synced (added or updated). */
  readonly colorsSynced: number;
  /** Number of named typographies synced (added or updated). */
  readonly typographiesSynced: number;
  /** Number of wireframe boards synced (created or updated in place). */
  readonly boardsSynced: number;
  /** Stable references to all pushed wireframe boards. */
  readonly boards: readonly PushedBoardRef[];
}

/** Derives a deterministic RFC 4122 v5-like UUID from a stable namespace key. */
export function deterministicUuid(key: string): string {
  const digest = createHash('sha256').update(`atelier:cor-142:${key}`).digest();
  const byte6 = ((digest[6] ?? 0) & 0x0f) | 0x50;
  const byte8 = ((digest[8] ?? 0) & 0x3f) | 0x80;
  const hex = (index: number): string => (digest[index] ?? 0).toString(16).padStart(2, '0');
  const part1 = `${hex(0)}${hex(1)}${hex(2)}${hex(3)}`;
  const part2 = `${hex(4)}${hex(5)}`;
  const part3 = `${byte6.toString(16).padStart(2, '0')}${hex(7)}`;
  const part4 = `${byte8.toString(16).padStart(2, '0')}${hex(9)}`;
  const part5 = `${hex(10)}${hex(11)}${hex(12)}${hex(13)}${hex(14)}${hex(15)}`;
  return `${part1}-${part2}-${part3}-${part4}-${part5}`;
}

/** Builds a Penpot `add-color` or `mod-color` file change entry. */
function buildColorChange(
  type: 'add-color' | 'mod-color',
  id: string,
  pathName: 'light' | 'dark',
  name: string,
  hex: string,
): Readonly<Record<string, unknown>> {
  return {
    type,
    color: {
      id,
      name,
      path: pathName,
      color: hex,
      opacity: 1,
    },
  };
}

/** Builds a Penpot `add-typography` or `mod-typography` file change entry. */
function buildTypographyChange(
  type: 'add-typography' | 'mod-typography',
  id: string,
  name: string,
  fontFamily: string,
  fontSize: string,
  fontWeight: number,
  lineHeight: number,
  letterSpacing: string,
): Readonly<Record<string, unknown>> {
  const numericSize = fontSize.replace(/px$/u, '');
  const numericLetterSpacing = letterSpacing.replace(/em$/u, '');
  return {
    type,
    typography: {
      id,
      name,
      'font-id': `gfont-${fontFamily.toLowerCase().replace(/\s+/gu, '-')}`,
      'font-family': fontFamily,
      'font-variant-id': String(fontWeight),
      'font-size': numericSize,
      'font-weight': String(fontWeight),
      'font-style': 'normal',
      'line-height': String(lineHeight),
      'letter-spacing': numericLetterSpacing,
      'text-transform': 'none',
    },
  };
}

/** Builds the bounding box coordinates Penpot expects on shape objects (`selrect` and `points`). */
function buildGeometry(
  x: number,
  y: number,
  width: number,
  height: number,
): Readonly<Record<string, unknown>> {
  const x2 = x + width;
  const y2 = y + height;
  return {
    x,
    y,
    width,
    height,
    selrect: { x, y, width, height, x1: x, y1: y, x2, y2 },
    points: [
      { x, y },
      { x: x2, y },
      { x: x2, y: y2 },
      { x, y: y2 },
    ],
    transform: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
    'transform-inverse': { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
  };
}

/** Builds mutable attribute map for a wireframe child element (shared by `add-obj` and `mod-obj`). */
function buildElementAttrs(
  boardX: number,
  boardY: number,
  element: WireframeElement,
  tokens: DtcgDocument,
): Readonly<Record<string, unknown>> {
  const absX = boardX + element.x;
  const absY = boardY + element.y;

  if (element.kind === 'rect') {
    const fillHex = tokens.light.color[element.fill].$value;
    const strokes =
      element.stroke !== undefined
        ? [
            {
              'stroke-color': tokens.light.color[element.stroke].$value,
              'stroke-opacity': 1,
              'stroke-width': element.strokeWidth ?? 1.5,
              'stroke-style': 'solid',
              'stroke-alignment': 'inner',
            },
          ]
        : [];
    return {
      name: element.name,
      ...buildGeometry(absX, absY, element.width, element.height),
      fills: [{ 'fill-color': fillHex, 'fill-opacity': 1 }],
      strokes,
      ...(element.radius !== undefined
        ? { r1: element.radius, r2: element.radius, r3: element.radius, r4: element.radius }
        : { r1: 0, r2: 0, r3: 0, r4: 0 }),
    };
  }

  const typography = tokens.core.typography[element.typography]?.$value;
  const primaryFont = typography?.fontFamily[0] ?? 'Inter';
  const fontId = `gfont-${primaryFont.toLowerCase().replace(/\s+/gu, '-')}`;
  const fontSize = (typography?.fontSize ?? '14px').replace(/px$/u, '');
  const fontWeight = String(typography?.fontWeight ?? 400);
  const lineHeight = String(typography?.lineHeight ?? 1.4);
  const fillHex = tokens.light.color[element.color].$value;

  return {
    name: element.name,
    ...buildGeometry(absX, absY, element.width, element.height),
    'grow-type': 'fixed',
    content: {
      type: 'root',
      children: [
        {
          type: 'paragraph-set',
          children: [
            {
              type: 'paragraph',
              children: [
                {
                  text: element.text,
                  'font-id': fontId,
                  'font-family': primaryFont,
                  'font-variant-id': fontWeight,
                  'font-size': fontSize,
                  'font-weight': fontWeight,
                  'font-style': 'normal',
                  'line-height': lineHeight,
                  fills: [{ 'fill-color': fillHex, 'fill-opacity': 1 }],
                },
              ],
            },
          ],
        },
      ],
    },
  };
}

/** Builds a `mod-obj` change using Penpot's `:assign` operation (which runs shape-aware decoding). */
function buildModObjChange(
  pageId: string,
  objectId: string,
  attrs: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return {
    type: 'mod-obj',
    id: objectId,
    'page-id': pageId,
    operations: [
      {
        type: 'assign',
        value: attrs,
        'ignore-touched': true,
      },
    ],
  };
}

/** Reads previously recorded managed child UUIDs from a frame's Penpot `pluginData`. */
function readManagedChildrenFromFrame(frameObj: unknown): readonly string[] {
  if (!isRecord(frameObj)) {
    return [];
  }
  const pluginData = frameObj['pluginData'] ?? frameObj['plugin-data'];
  if (!isRecord(pluginData)) {
    return [];
  }
  const ns = pluginData[PLUGIN_NAMESPACE];
  if (!isRecord(ns)) {
    return [];
  }
  const raw = ns[MANAGED_CHILDREN_KEY];
  if (typeof raw !== 'string') {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every((item): item is string => typeof item === 'string')) {
      return parsed;
    }
    return [];
  } catch {
    return [];
  }
}

/**
 * Builds non-destructive Penpot `update-file` changes for a wireframe board and its managed
 * children:
 * - Child UUIDs are keyed strictly by `board:<board.id>:el:<element.id>` (never index or name).
 * - Existing managed objects are updated in place via `mod-obj`.
 * - Previously managed child UUIDs recorded in `plugin-data` that left the spec are pruned via
 *   `del-obj`.
 * - Non-managed designer frames and designer-added children are never touched or deleted.
 */
export function buildBoardChanges(
  pageId: string,
  board: BoardSpec,
  tokens: DtcgDocument,
  existingObjects: ReadonlyMap<string, Record<string, unknown>> = new Map(),
): {
  readonly frameId: string;
  readonly changes: readonly Readonly<Record<string, unknown>>[];
} {
  const frameId = deterministicUuid(`board:${board.id}`);
  const changes: Readonly<Record<string, unknown>>[] = [];

  const frameAttrs: Readonly<Record<string, unknown>> = {
    name: board.name,
    ...buildGeometry(board.x, board.y, board.width, board.height),
    fills: [{ 'fill-color': tokens.light.color[board.fill].$value, 'fill-opacity': 1 }],
  };

  const existingFrame = existingObjects.get(frameId);
  if (existingFrame !== undefined) {
    changes.push(buildModObjChange(pageId, frameId, frameAttrs));
  } else {
    changes.push({
      type: 'add-obj',
      id: frameId,
      'page-id': pageId,
      'frame-id': ROOT_FRAME_ID,
      'parent-id': ROOT_FRAME_ID,
      obj: {
        id: frameId,
        type: 'frame',
        'frame-id': ROOT_FRAME_ID,
        'parent-id': ROOT_FRAME_ID,
        ...frameAttrs,
        shapes: [],
      },
    });
  }

  const currentManagedChildIds: string[] = [];
  const currentManagedChildSet = new Set<string>();

  for (const element of board.elements) {
    const childId = deterministicUuid(`board:${board.id}:el:${element.id}`);
    currentManagedChildIds.push(childId);
    currentManagedChildSet.add(childId);
    const attrs = buildElementAttrs(board.x, board.y, element, tokens);
    if (existingObjects.has(childId)) {
      changes.push(buildModObjChange(pageId, childId, attrs));
    } else {
      changes.push({
        type: 'add-obj',
        id: childId,
        'page-id': pageId,
        'frame-id': frameId,
        'parent-id': frameId,
        obj: {
          id: childId,
          type: element.kind,
          'frame-id': frameId,
          'parent-id': frameId,
          ...attrs,
        },
      });
    }
  }

  const previousManagedChildIds = readManagedChildrenFromFrame(existingFrame);
  for (const previousId of previousManagedChildIds) {
    if (!currentManagedChildSet.has(previousId) && existingObjects.has(previousId)) {
      changes.push({
        type: 'del-obj',
        id: previousId,
        'page-id': pageId,
      });
    }
  }

  changes.push({
    type: 'set-plugin-data',
    'object-type': 'shape',
    'object-id': frameId,
    'page-id': pageId,
    namespace: PLUGIN_NAMESPACE,
    key: MANAGED_CHILDREN_KEY,
    value: JSON.stringify(currentManagedChildIds),
  });

  return { frameId, changes };
}

/** Builds native Penpot 2.20 design-token changes across every family from a DTCG `tokens.json` document. */
export function buildNativeDesignTokenChanges(tokens: DtcgDocument): {
  readonly changes: readonly Readonly<Record<string, unknown>>[];
  readonly tokenCount: number;
} {
  const coreSetId = deterministicUuid('token-set:core');
  const lightSetId = deterministicUuid('token-set:light');
  const darkSetId = deterministicUuid('token-set:dark');

  const changes: Readonly<Record<string, unknown>>[] = [
    { type: 'set-token-set', id: coreSetId, attrs: { id: coreSetId, name: 'core' } },
    { type: 'set-token-set', id: lightSetId, attrs: { id: lightSetId, name: 'light' } },
    { type: 'set-token-set', id: darkSetId, attrs: { id: darkSetId, name: 'dark' } },
  ];

  let tokenCount = 0;

  const pushToken = (
    setId: string,
    setKey: string,
    name: string,
    type: string,
    value: unknown,
    description: string | undefined,
  ): void => {
    const tokenId = deterministicUuid(`token:${setKey}:${name}`);
    changes.push({
      type: 'set-token',
      'set-id': setId,
      'token-id': tokenId,
      attrs: {
        id: tokenId,
        name,
        type,
        value,
        ...(description !== undefined ? { description } : {}),
      },
    });
    tokenCount += 1;
  };

  for (const [key, item] of Object.entries(tokens.core.spacing)) {
    pushToken(coreSetId, 'core', `spacing.${key}`, 'spacing', item.$value, item.$description);
  }
  for (const [key, item] of Object.entries(tokens.core.radius)) {
    pushToken(coreSetId, 'core', `radius.${key}`, 'borderRadius', item.$value, item.$description);
  }
  for (const [key, item] of Object.entries(tokens.core.borderWidth)) {
    pushToken(
      coreSetId,
      'core',
      `borderWidth.${key}`,
      'borderWidth',
      item.$value,
      item.$description,
    );
  }
  pushToken(
    coreSetId,
    'core',
    'fontFamily.sans',
    'fontFamilies',
    tokens.core.fontFamily.sans.$value,
    tokens.core.fontFamily.sans.$description,
  );
  pushToken(
    coreSetId,
    'core',
    'fontFamily.mono',
    'fontFamilies',
    tokens.core.fontFamily.mono.$value,
    tokens.core.fontFamily.mono.$description,
  );
  for (const [key, token] of Object.entries(tokens.core.typography)) {
    const style = token.$value;
    pushToken(
      coreSetId,
      'core',
      `typographyFontFamily.${key}`,
      'fontFamilies',
      style.fontFamily,
      token.$description,
    );
    pushToken(
      coreSetId,
      'core',
      `fontSize.${key}`,
      'fontSizes',
      style.fontSize,
      token.$description,
    );
    pushToken(
      coreSetId,
      'core',
      `fontWeight.${key}`,
      'fontWeights',
      String(style.fontWeight),
      token.$description,
    );
    pushToken(
      coreSetId,
      'core',
      `lineHeight.${key}`,
      'number',
      style.lineHeight,
      token.$description,
    );
    pushToken(
      coreSetId,
      'core',
      `letterSpacing.${key}`,
      'letterSpacing',
      style.letterSpacing,
      token.$description,
    );
  }

  for (const key of SEMANTIC_COLOR_KEYS) {
    pushToken(
      lightSetId,
      'light',
      `color.${key}`,
      'color',
      tokens.light.color[key].$value,
      tokens.light.color[key].$description,
    );
    pushToken(
      darkSetId,
      'dark',
      `color.${key}`,
      'color',
      tokens.dark.color[key].$value,
      tokens.dark.color[key].$description,
    );
  }

  const themeIds: string[] = [];
  for (const theme of tokens.$themes) {
    const themeId = deterministicUuid(`token-theme:${theme.id}`);
    themeIds.push(themeId);
    const enabledSets = Object.entries(theme.selectedTokenSets)
      .filter(([, state]) => state === 'enabled')
      .map(([setName]) => setName);
    changes.push({
      type: 'set-token-theme',
      id: themeId,
      attrs: {
        id: themeId,
        name: theme.name,
        group: theme.group,
        sets: enabledSets,
      },
    });
  }

  const defaultThemeId = themeIds[0];
  if (defaultThemeId !== undefined) {
    changes.push({
      type: 'set-tokens-status',
      'theme-ids': [defaultThemeId],
      'set-ids': [coreSetId, lightSetId],
    });
  }

  return { changes, tokenCount };
}

/** Collects existing library color UUIDs (strictly by ID, never by name). */
function indexExistingColorIds(file: PenpotFile): ReadonlySet<string> {
  const ids = new Set<string>();
  const colors = file.data['colors'];
  if (!isRecord(colors)) {
    return ids;
  }
  for (const id of Object.keys(colors)) {
    ids.add(id);
  }
  return ids;
}

/** Collects existing library typography UUIDs (strictly by ID, never by name). */
function indexExistingTypographyIds(file: PenpotFile): ReadonlySet<string> {
  const ids = new Set<string>();
  const typographies = file.data['typographies'];
  if (!isRecord(typographies)) {
    return ids;
  }
  for (const id of Object.keys(typographies)) {
    ids.add(id);
  }
  return ids;
}

/** Appends add/update changes for one color palette mode matched strictly by managed UUID. */
function appendThemeColorChanges(
  changes: Readonly<Record<string, unknown>>[],
  mode: 'light' | 'dark',
  palette: Readonly<Record<SemanticColorKey, DtcgLeafToken<string>>>,
  existingColorIds: ReadonlySet<string>,
): number {
  for (const key of SEMANTIC_COLOR_KEYS) {
    const id = deterministicUuid(`lib-color:${mode}:${key}`);
    changes.push(
      buildColorChange(
        existingColorIds.has(id) ? 'mod-color' : 'add-color',
        id,
        mode,
        key,
        palette[key].$value,
      ),
    );
  }
  return SEMANTIC_COLOR_KEYS.length;
}

/** Builds idempotent Penpot `update-file` changes for library colors and typographies (by managed UUID only). */
export function buildTokenLibraryChanges(
  tokens: DtcgDocument,
  existingColorIds: ReadonlySet<string> = new Set(),
  existingTypographyIds: ReadonlySet<string> = new Set(),
): {
  readonly changes: readonly Readonly<Record<string, unknown>>[];
  readonly colorCount: number;
  readonly typographyCount: number;
} {
  const changes: Readonly<Record<string, unknown>>[] = [];
  let colorCount = 0;
  let typographyCount = 0;

  colorCount += appendThemeColorChanges(changes, 'light', tokens.light.color, existingColorIds);
  colorCount += appendThemeColorChanges(changes, 'dark', tokens.dark.color, existingColorIds);
  for (const [name, token] of Object.entries(tokens.core.typography)) {
    const style = token.$value;
    const primaryFont = style.fontFamily[0] ?? 'Inter';
    const id = deterministicUuid(`lib-typography:${name}`);
    changes.push(
      buildTypographyChange(
        existingTypographyIds.has(id) ? 'mod-typography' : 'add-typography',
        id,
        name,
        primaryFont,
        style.fontSize,
        style.fontWeight,
        style.lineHeight,
        style.letterSpacing,
      ),
    );
    typographyCount += 1;
  }

  return { changes, colorCount, typographyCount };
}

/** Extracts the first page UUID from a `get-file` payload. */
export function extractFirstPageId(file: PenpotFile): string {
  const pages = file.data['pages'];
  if (Array.isArray(pages) && typeof pages[0] === 'string') {
    return pages[0];
  }
  const pagesIndex = file.data['pagesIndex'] ?? file.data['pages-index'];
  if (isRecord(pagesIndex)) {
    const keys = Object.keys(pagesIndex);
    if (keys[0] !== undefined) {
      return keys[0];
    }
  }
  throw new Error(`Penpot file ${file.id} has no pages in data`);
}

/** Collects all existing page objects keyed by UUID (for managed-UUID and plugin-data lookup). */
function indexExistingPageObjects(
  file: PenpotFile,
  pageId: string,
): ReadonlyMap<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  const pagesIndex = file.data['pagesIndex'] ?? file.data['pages-index'];
  if (!isRecord(pagesIndex)) {
    return map;
  }
  const page = pagesIndex[pageId];
  if (!isRecord(page)) {
    return map;
  }
  const objects = page['objects'];
  if (!isRecord(objects)) {
    return map;
  }
  for (const [id, raw] of Object.entries(objects)) {
    if (isRecord(raw)) {
      map.set(id, raw);
    }
  }
  return map;
}

/** Resolves the target team, idempotently creates Consultorio / Consultorio UI, and syncs tokens + boards. */
export async function syncClinicToPenpot(
  client: PenpotClient,
  options: {
    readonly tokens: DtcgDocument;
    readonly teamName?: string;
    readonly boards?: readonly BoardSpec[];
  },
): Promise<SyncSummary> {
  const tokens = options.tokens;
  const boards = options.boards ?? CLINIC_BOARDS;

  const profile = await client.getProfile();
  const teams = await client.getTeams();
  const targetTeam =
    (options.teamName !== undefined
      ? teams.find((team) => team.name.toLowerCase() === options.teamName?.toLowerCase())
      : undefined) ??
    teams.find((team) => team.name.toLowerCase() === 'corado-mx') ??
    teams.find((team) => team.id === profile.defaultTeamId) ??
    teams[0];

  const teamId = targetTeam?.id ?? profile.defaultTeamId;
  if (teamId === undefined) {
    throw new Error('Could not resolve a Penpot team from get-profile or get-teams');
  }

  const projects = await client.getProjects(teamId);
  let project: PenpotProject | undefined = projects.find((item) => item.name === PROJECT_NAME);
  project ??= await client.createProject(teamId, PROJECT_NAME);

  const files = await client.getProjectFiles(project.id);
  let fileSummary: PenpotFileSummary | undefined = files.find((item) => item.name === FILE_NAME);
  fileSummary ??= await client.createFile(project.id, FILE_NAME);

  const file = await client.getFile(fileSummary.id);
  const pageId = extractFirstPageId(file);
  const existingObjects = indexExistingPageObjects(file, pageId);
  const existingColorIds = indexExistingColorIds(file);
  const existingTypographyIds = indexExistingTypographyIds(file);
  const sessionId = randomUUID();
  let revn = file.revn;
  const vern = file.vern;

  // 1. Sync library colors and typographies strictly by deterministic managed UUID.
  const library = buildTokenLibraryChanges(tokens, existingColorIds, existingTypographyIds);
  revn = await client.updateFile({
    fileId: file.id,
    sessionId,
    revn,
    vern,
    changes: library.changes,
  });

  // 2. Sync native Penpot design tokens across every family (core, light, dark + themes).
  const nativeTokens = buildNativeDesignTokenChanges(tokens);
  revn = await client.updateFile({
    fileId: file.id,
    sessionId,
    revn,
    vern,
    changes: nativeTokens.changes,
  });
  const designTokensSynced = nativeTokens.tokenCount;

  // 3. Sync all wireframe boards non-destructively (update managed UUIDs in place, prune stale managed children).
  const pushedBoards: PushedBoardRef[] = [];
  for (const board of boards) {
    const { frameId, changes } = buildBoardChanges(pageId, board, tokens, existingObjects);
    revn = await client.updateFile({
      fileId: file.id,
      sessionId,
      revn,
      vern,
      changes,
    });
    pushedBoards.push({
      id: board.id,
      name: board.name,
      frameId,
      width: board.width,
      height: board.height,
    });
  }

  return {
    teamId,
    projectId: project.id,
    fileId: file.id,
    pageId,
    fileUrl: client.fileUrl(project.id, file.id, pageId),
    designTokensSynced,
    colorsSynced: library.colorCount,
    typographiesSynced: library.typographyCount,
    boardsSynced: pushedBoards.length,
    boards: pushedBoards,
  };
}

/** CLI entry point for pushing Consultorio tokens (from `tokens.json`) and boards to Penpot. */
async function main(): Promise<void> {
  const token = process.env['PENPOT_LOCAL_TOKEN'] ?? process.env['PENPOT_ACCESS_TOKEN'];
  if (token === undefined || token.length === 0) {
    process.stderr.write(
      'Missing PENPOT_LOCAL_TOKEN or PENPOT_ACCESS_TOKEN in environment. Run via bws run -- ...\n',
    );
    process.exitCode = 1;
    return;
  }

  const baseUrl = process.env['PENPOT_BASE_URL'] ?? DEFAULT_PENPOT_BASE_URL;
  const teamName = process.env['PENPOT_TEAM_NAME'];

  try {
    const rawTokens: unknown = JSON.parse(await readFile(TOKENS_JSON_PATH, 'utf8'));
    const tokens = parseDtcgDocument(rawTokens);
    const client = new PenpotClient({ baseUrl, token });
    const summary = await syncClinicToPenpot(client, {
      tokens,
      ...(teamName !== undefined ? { teamName } : {}),
    });
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Penpot sync failed: ${message}\n`);
    process.exitCode = 1;
  }
}

const isEntryPoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntryPoint) {
  await main();
}
