/**
 * Unit and contract tests for the Consultorio Penpot RPC client, single-source-of-truth DTCG
 * tokens, Tailwind v4 theme generator, WCAG AA text & border contrast, non-destructive managed-UUID
 * Penpot sync (frames, children, colors, typographies), UI contract coverage & exact state copy,
 * and `people.json` validation.
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as designSpecModule from './design-spec.ts';
import { CLINIC_BOARDS } from './design-spec.ts';
import {
  checkTokenContrast,
  contrastRatio,
  generateTailwindThemeCss,
  parseDtcgDocument,
  readDtcgFromPenpotTokensLib,
  toKebabCase,
} from './dtcg.ts';
import { renderDesignArtifacts } from './export-tokens.ts';
import { PenpotClient, PenpotRpcError, isRecord } from './penpot-client.ts';
import {
  FILE_NAME,
  PROJECT_NAME,
  buildBoardChanges,
  deterministicUuid,
  syncClinicToPenpot,
} from './push-penpot.ts';

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const DESIGN_DIR = path.resolve(SCRIPTS_DIR, '..');
const BOARDS_DIR = path.join(DESIGN_DIR, 'boards');
const REPO_ROOT = path.resolve(DESIGN_DIR, '../../..');

/** Reads JSON from disk safely as `unknown`. */
function readJson(filePath: string): unknown {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

/** Loads the committed `tokens.json` document (the single source of truth). */
function loadTokensJson() {
  return parseDtcgDocument(readJson(path.join(DESIGN_DIR, 'tokens.json')));
}

/**
 * Resolves an external contract/fixture path.
 * - Throws immediately if the env var is explicitly set to a missing file.
 * - Returns `undefined` only when the env var is unset and the default repo path does not exist yet
 *   (callers MUST visibly skip via `t.skip(...)`).
 */
function resolveExternalFixture(envVar: string, defaultRelative: string): string | undefined {
  const override = process.env[envVar];
  if (override !== undefined && override.length > 0) {
    assert.ok(existsSync(override), `${envVar} points to a missing file: ${override}`);
    return override;
  }
  const fallback = path.join(REPO_ROOT, defaultRelative);
  return existsSync(fallback) ? fallback : undefined;
}

/** Derives expected board IDs from the UI contract's `## Pages` table and `## Component states` list. */
function deriveExpectedBoardIdsFromContract(markdown: string): readonly string[] {
  const ids = new Set<string>();

  const statesHeading = markdown.indexOf('## Component states');
  assert.ok(statesHeading >= 0, 'ui.md missing ## Component states section');
  const statesSection = markdown.slice(statesHeading);
  const componentRe = /`([A-Za-z]+)`:\s*([^.]+)\./gu;
  for (const match of statesSection.matchAll(componentRe)) {
    const componentName = match[1];
    const statesList = match[2];
    if (componentName === undefined || statesList === undefined) {
      continue;
    }
    const prefix = toKebabCase(componentName).replace(/^-/u, '');
    for (const rawState of statesList.split(',')) {
      const stateSlug = rawState
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, '-')
        .replace(/^-|-$/gu, '');
      if (stateSlug.length > 0) {
        ids.add(`${prefix}-${stateSlug}`);
      }
    }
  }

  const pageMap: Readonly<Record<string, readonly string[]>> = {
    'Auth/Login': ['auth-login'],
    Home: ['home-doctor', 'home-receptionist'],
    'Errors/Forbidden': ['errors-forbidden'],
    'Patients/Index': ['patients-index'],
    'Patients/Create': ['patient-form-empty'],
    'Patients/Show': ['patient-record-doctor', 'patient-record-receptionist'],
    'Patients/Notes': ['patients-notes-doctor'],
    'Agenda/Day': ['agenda-day-desktop', 'agenda-day-phone'],
    'Appointments/Show': ['appointments-show'],
    'Reminders/Index': ['reminders-index'],
  };
  const pagesHeading = markdown.indexOf('## Pages');
  assert.ok(pagesHeading >= 0, 'ui.md missing ## Pages section');
  const nextHeading = markdown.indexOf('\n## ', pagesHeading + 1);
  const pagesSection =
    nextHeading >= 0 ? markdown.slice(pagesHeading, nextHeading) : markdown.slice(pagesHeading);
  const pageRowRe = /^\|\s*`([^`]+)`\s*\|/gmu;
  for (const match of pagesSection.matchAll(pageRowRe)) {
    const pageName = match[1];
    if (pageName === undefined) {
      continue;
    }
    const mapped = pageMap[pageName];
    assert.ok(mapped !== undefined, `Unmapped page component in ui.md: ${pageName}`);
    for (const id of mapped) {
      ids.add(id);
    }
  }

  return [...ids];
}

/** Parses `## Copy for states (exact)` table rows from `ui.md` into `{ where, quotes }`. */
function parseCopyForStatesTable(
  markdown: string,
): ReadonlyArray<{ readonly where: string; readonly quotes: readonly string[] }> {
  const heading = markdown.indexOf('## Copy for states');
  assert.ok(heading >= 0, 'ui.md missing ## Copy for states section');
  const nextHeading = markdown.indexOf('\n## ', heading + 1);
  const section = nextHeading >= 0 ? markdown.slice(heading, nextHeading) : markdown.slice(heading);
  const rows: Array<{ readonly where: string; readonly quotes: readonly string[] }> = [];

  for (const line of section.split('\n')) {
    const trimmed = line.trim();
    if (
      !trimmed.startsWith('|') ||
      trimmed.startsWith('| Where') ||
      /^\|[\s\-|]+$/u.test(trimmed)
    ) {
      continue;
    }
    const cells = trimmed
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
    const where = cells[0];
    const copyCell = cells[1];
    if (where === undefined || copyCell === undefined) {
      continue;
    }
    const quotes: string[] = [];
    for (const match of copyCell.matchAll(/"([^"]+)"/gu)) {
      if (match[1] !== undefined) {
        quotes.push(match[1]);
      }
    }
    if (quotes.length > 0) {
      rows.push({ where, quotes });
    }
  }
  return rows;
}

describe('PenpotClient security and local-only boundary', () => {
  it('refuses any non-local baseUrl host in the constructor and accepts loopback hosts', () => {
    for (const badUrl of [
      'https://design.penpot.app',
      'https://evil.example.com',
      'http://127.0.0.1.evil.test:9001',
      'http://10.0.0.5:9001',
      'ftp://127.0.0.1:9001',
    ]) {
      assert.throws(
        () => new PenpotClient({ baseUrl: badUrl, token: 'test-token' }),
        /local|loopback|host|protocol/iu,
        `Expected constructor to refuse ${badUrl}`,
      );
    }

    for (const goodUrl of ['http://127.0.0.1:9001', 'http://localhost:9001', 'http://[::1]:9001']) {
      assert.doesNotThrow(() => new PenpotClient({ baseUrl: goodUrl, token: 'test-token' }));
    }
  });

  it('sends Authorization: Token header with redirect: manual on local RPC calls', async () => {
    let seenAuth = '';
    let seenUrl = '';
    let seenRedirect: string | undefined;
    const mockFetch: typeof fetch = (input, init) => {
      seenUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      seenRedirect = init?.redirect;
      const headers = new Headers(init?.headers);
      seenAuth = headers.get('authorization') ?? '';
      return Promise.resolve(
        new Response(
          JSON.stringify({ id: 'u-1', fullname: 'Dra. Ana Torres', defaultTeamId: 't-1' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    };

    const client = new PenpotClient({
      baseUrl: 'http://127.0.0.1:9001/',
      token: 'secret-token',
      fetchImpl: mockFetch,
    });
    const profile = await client.getProfile();
    assert.equal(seenUrl, 'http://127.0.0.1:9001/api/rpc/command/get-profile');
    assert.equal(seenAuth, 'Token secret-token');
    assert.equal(seenRedirect, 'manual');
    assert.equal(profile.id, 'u-1');
  });

  it('rejects HTTP redirects on RPC, loginWithPassword, and exportBoardPng (POST and asset GET)', async () => {
    const redirectResponse = () =>
      Promise.resolve(
        new Response('', {
          status: 302,
          headers: { location: 'https://evil.example/steal' },
        }),
      );

    const client = new PenpotClient({
      baseUrl: 'http://127.0.0.1:9001',
      token: 'secret-token',
      fetchImpl: redirectResponse,
    });

    await assert.rejects(
      async () => {
        await client.getProfile();
      },
      (error: unknown) => {
        assert.ok(error instanceof PenpotRpcError);
        assert.equal(error.status, 302);
        assert.match(error.message, /redirect/iu);
        assert.doesNotMatch(error.message, /evil\.example/u);
        return true;
      },
    );

    await assert.rejects(
      async () => {
        await client.loginWithPassword('diseno@consultorio.test', 'pw');
      },
      (error: unknown) => error instanceof PenpotRpcError && error.status === 302,
    );

    await assert.rejects(
      async () => {
        await client.exportBoardPng({
          cookie: 'auth-token=c',
          profileId: '00000000-0000-0000-0000-000000000001',
          fileId: '00000000-0000-0000-0000-000000000002',
          pageId: '00000000-0000-0000-0000-000000000003',
          objectId: '00000000-0000-0000-0000-000000000004',
          name: 'slot-button-free',
        });
      },
      (error: unknown) => error instanceof PenpotRpcError && error.status === 302,
    );

    const assetRedirectClient = new PenpotClient({
      baseUrl: 'http://127.0.0.1:9001',
      token: 'secret-token',
      fetchImpl: (input) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith('/api/export')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                '~:mtype': 'image/png',
                '~:uri': { '~#uri': 'http://127.0.0.1:9001/assets/by-id/asset-1' },
              }),
              { status: 200, headers: { 'content-type': 'application/transit+json' } },
            ),
          );
        }
        return redirectResponse();
      },
    });
    await assert.rejects(
      async () => {
        await assetRedirectClient.exportBoardPng({
          cookie: 'auth-token=c',
          profileId: '00000000-0000-0000-0000-000000000001',
          fileId: '00000000-0000-0000-0000-000000000002',
          pageId: '00000000-0000-0000-0000-000000000003',
          objectId: '00000000-0000-0000-0000-000000000004',
          name: 'slot-button-free',
        });
      },
      (error: unknown) => error instanceof PenpotRpcError && error.status === 302,
    );
  });

  it('refuses to send token or session cookie to a cross-origin asset URL', async () => {
    let downloadCalled = false;
    const mockFetch: typeof fetch = (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/export')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              '~:mtype': 'image/png',
              '~:uri': { '~#uri': 'http://evil.example:9001/assets/by-id/asset-1' },
            }),
            { status: 200, headers: { 'content-type': 'application/transit+json' } },
          ),
        );
      }
      downloadCalled = true;
      return Promise.resolve(new Response('leaked', { status: 200 }));
    };

    const client = new PenpotClient({
      baseUrl: 'http://127.0.0.1:9001',
      token: 'secret-token',
      fetchImpl: mockFetch,
    });

    await assert.rejects(async () => {
      await client.exportBoardPng({
        cookie: 'auth-token=secret-cookie',
        profileId: '00000000-0000-0000-0000-000000000001',
        fileId: '00000000-0000-0000-0000-000000000002',
        pageId: '00000000-0000-0000-0000-000000000003',
        objectId: '00000000-0000-0000-0000-000000000004',
        name: 'slot-button-free',
      });
    }, /origin/iu);
    assert.equal(downloadCalled, false);
  });

  it('never includes raw response bodies or token/cookie values in RPC or export JSON parse errors', async () => {
    const syntheticJwtHeader = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url');
    const syntheticToken = [syntheticJwtHeader, 'aaa', 'bbb', 'ccc', 'ddd'].join('.');
    const cookieKey = ['auth', 'token'].join('-');
    const syntheticCookieValue = ['fake', 'session', 'val'].join('-');
    const rawSecretBody = JSON.stringify({
      type: 'authentication',
      code: 'invalid-token',
      detail: `Authorization: Token ${syntheticToken} Cookie: ${cookieKey}=${syntheticCookieValue}`,
    });
    const client401 = new PenpotClient({
      baseUrl: 'http://127.0.0.1:9001',
      token: syntheticToken,
      fetchImpl: () =>
        Promise.resolve(
          new Response(rawSecretBody, {
            status: 401,
            headers: { 'content-type': 'application/json' },
          }),
        ),
    });

    await assert.rejects(
      async () => {
        await client401.getProfile();
      },
      (error: unknown) => {
        assert.ok(error instanceof PenpotRpcError);
        assert.equal(error.message.includes(syntheticJwtHeader), false);
        assert.equal(error.message.includes(syntheticCookieValue), false);
        assert.doesNotMatch(error.message, /detail/u);
        return true;
      },
    );

    const leakedMarker = ['fake', 'cookie', 'marker'].join('-');
    const badJsonClient = new PenpotClient({
      baseUrl: 'http://127.0.0.1:9001',
      token: ['fake', 'tok', 'en'].join('-'),
      fetchImpl: () =>
        Promise.resolve(
          new Response(`<html>${cookieKey}=${leakedMarker}</html>`, {
            status: 200,
            headers: { 'content-type': 'text/html' },
          }),
        ),
    });
    await assert.rejects(
      async () => {
        await badJsonClient.exportBoardPng({
          cookie: `${cookieKey}=c`,
          profileId: '00000000-0000-0000-0000-000000000001',
          fileId: '00000000-0000-0000-0000-000000000002',
          pageId: '00000000-0000-0000-0000-000000000003',
          objectId: '00000000-0000-0000-0000-000000000004',
          name: 'slot-button-free',
        });
      },
      (error: unknown) => {
        assert.ok(error instanceof PenpotRpcError);
        assert.equal(error.message.includes(leakedMarker), false);
        assert.doesNotMatch(error.message, /<html>/u);
        return true;
      },
    );
  });

  it('exports a board PNG through same-origin /api/export Transit JSON and validates PNG header', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const mockFetch: typeof fetch = (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/rpc/command/login-with-password')) {
        return Promise.resolve(
          new Response('{}', {
            status: 200,
            headers: { 'set-cookie': 'auth-token=session-cookie-1; Path=/; HttpOnly' },
          }),
        );
      }
      if (url.endsWith('/api/export')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              '~:mtype': 'image/png',
              '~:uri': { '~#uri': 'http://127.0.0.1:9001/assets/by-id/asset-1' },
            }),
            { status: 200, headers: { 'content-type': 'application/transit+json' } },
          ),
        );
      }
      if (url.endsWith('/assets/by-id/asset-1')) {
        return Promise.resolve(
          new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } }),
        );
      }
      return Promise.resolve(new Response('Not found', { status: 404 }));
    };

    const client = new PenpotClient({
      baseUrl: 'http://127.0.0.1:9001',
      token: 'test-token',
      fetchImpl: mockFetch,
    });
    const cookie = await client.loginWithPassword('diseno@consultorio.test', 'pw');
    assert.equal(cookie, 'auth-token=session-cookie-1');
    const out = await client.exportBoardPng({
      cookie,
      profileId: '00000000-0000-0000-0000-000000000001',
      fileId: '00000000-0000-0000-0000-000000000002',
      pageId: '00000000-0000-0000-0000-000000000003',
      objectId: '00000000-0000-0000-0000-000000000004',
      name: 'slot-button-free',
    });
    assert.deepEqual(out, pngBytes);
  });
});

describe('One source of truth for tokens and native tokensLib reader', () => {
  it('reads every token family, per-style fontFamily, and $themes from a captured local get-file fixture', () => {
    const fixturePath = path.join(SCRIPTS_DIR, 'fixtures', 'get-file.json');
    const rawFixture = readJson(fixturePath);
    assert.ok(isRecord(rawFixture) && isRecord(rawFixture['data']));

    const doc = readDtcgFromPenpotTokensLib(rawFixture['data']);
    assert.equal(doc.core.spacing['4']?.$value, '16px');
    assert.equal(doc.core.radius['card']?.$value, '14px');
    assert.equal(doc.core.borderWidth['card']?.$value, '1.5px');
    assert.equal(doc.core.fontFamily.sans.$value[0], 'Inter');
    assert.equal(doc.core.fontFamily.mono.$value[0], 'JetBrains Mono');
    const pageTitle = doc.core.typography['pageTitle'];
    assert.ok(pageTitle !== undefined);
    assert.equal(pageTitle.$value.fontSize, '24px');
    assert.equal(pageTitle.$value.fontWeight, 600);
    assert.equal(pageTitle.$value.lineHeight, 1.25);
    assert.equal(doc.light.color.accent.$value, '#3a5bd0');
    assert.equal(doc.dark.color.ground.$value, '#111214');
    assert.deepEqual(
      doc.$themes.map((t) => t.name),
      ['Light', 'Dark'],
    );
  });

  it('reads typography fontFamily and $themes dynamically from Penpot tokensLib so drift is detected', () => {
    const fixturePath = path.join(SCRIPTS_DIR, 'fixtures', 'get-file.json');
    const cloned: unknown = JSON.parse(readFileSync(fixturePath, 'utf8'));
    assert.ok(
      isRecord(cloned) && isRecord(cloned['data']) && isRecord(cloned['data']['tokensLib']),
    );
    const tokensLib = cloned['data']['tokensLib'];
    assert.ok(isRecord(tokensLib['core']) && Array.isArray(tokensLib['$themes']));

    // Mutate body style fontFamily to mono and rename a theme in Penpot
    const core = tokensLib['core'];
    if (isRecord(core['typographyFontFamily'])) {
      core['typographyFontFamily']['body'] = {
        $value: ['JetBrains Mono', 'monospace'],
        $type: 'fontFamilies',
      };
    }
    tokensLib['$themes'] = [
      {
        id: 't-1',
        name: 'Light Custom',
        group: 'Color Mode',
        selectedTokenSets: { core: 'enabled', light: 'enabled' },
      },
    ];

    const doc = readDtcgFromPenpotTokensLib(cloned['data']);
    assert.equal(doc.core.typography['body']?.$value.fontFamily[0], 'JetBrains Mono');
    assert.equal(doc.$themes.length, 1);
    const firstTheme = doc.$themes[0];
    assert.ok(firstTheme !== undefined);
    assert.equal(firstTheme.name, 'Light Custom');
    assert.equal(firstTheme.selectedTokenSets['dark'], 'disabled');
  });

  it('keeps tokens.json as the single source of truth with no duplicated CLINIC_TOKENS table in design-spec.ts', () => {
    assert.equal(Object.prototype.hasOwnProperty.call(designSpecModule, 'CLINIC_TOKENS'), false);
    assert.equal(
      Object.prototype.hasOwnProperty.call(designSpecModule, 'CLINIC_TYPOGRAPHY'),
      false,
    );
  });

  it('rejects empty or incomplete Penpot tokensLib payloads', () => {
    assert.throws(() => readDtcgFromPenpotTokensLib({}), /tokensLib/iu);
    assert.throws(
      () =>
        readDtcgFromPenpotTokensLib({
          tokensLib: { core: {}, light: { color: {} }, dark: { color: {} } },
        }),
      /missing|incomplete/iu,
    );
  });

  it('generates theme.css directly from tokens.json changes without failing offline check', () => {
    const doc = loadTokensJson();
    const modified = {
      ...doc,
      core: {
        ...doc.core,
        spacing: {
          ...doc.core.spacing,
          '4': { $value: '18px', $type: 'dimension' as const, $description: 'Edited spacing' },
        },
      },
      light: {
        color: {
          ...doc.light.color,
          accent: { $value: '#2c4fc4', $type: 'color' as const, $description: 'Edited accent' },
        },
      },
    };
    const { themeCss } = renderDesignArtifacts(modified);
    assert.match(themeCss, /--clinic-color-accent: #2c4fc4;/u);
    assert.match(themeCss, /--spacing-4: 18px;/u);
  });
});

describe('WCAG AA contrast for text and control borders', () => {
  it('enforces >= 4.5:1 for all text pairs and >= 3.0:1 for all control border pairs in light and dark modes', () => {
    const doc = loadTokensJson();
    const results = checkTokenContrast(doc);

    const labels = new Set(results.map((entry) => `${entry.mode}:${entry.label}`));
    for (const required of [
      'light:success on ground',
      'light:success on surface',
      'light:success on successSubtle',
      'light:onSuccess on success',
      'light:danger on surfaceSubtle',
      'light:border on surface',
      'light:borderStrong on surface',
      'light:dangerBorder on surface',
      'light:successBorder on surface',
      'dark:border on surface',
      'dark:borderStrong on surface',
      'dark:dangerBorder on surface',
      'dark:successBorder on surface',
    ]) {
      assert.ok(labels.has(required), `Missing required contrast check: ${required}`);
    }

    const failed = results.filter((entry) => !entry.ok);
    assert.deepEqual(failed, []);

    for (const entry of results) {
      if (entry.kind === 'text') {
        assert.ok(entry.minRatio >= 4.5, `${entry.label} text minRatio must be >= 4.5`);
      } else {
        assert.ok(entry.minRatio >= 3.0, `${entry.label} border minRatio must be >= 3.0`);
      }
      assert.ok(
        contrastRatio(entry.foreground, entry.background) >= entry.minRatio,
        `${entry.mode} ${entry.label} below threshold`,
      );
    }
  });
});

describe('Non-destructive Penpot push (managed UUIDs only + stale managed layer pruning)', () => {
  it('preserves designer frames, children, colors, and typographies with the same names, while pruning stale managed children', async () => {
    const rootId = '00000000-0000-0000-0000-000000000000';
    const designerFrameId = '99999999-9999-4999-8999-999999999991';
    const designerChildId = '99999999-9999-4999-8999-999999999992';
    const designerColorId = '99999999-9999-4999-8999-999999999993';
    const designerTypoId = '99999999-9999-4999-8999-999999999994';
    const staleManagedChildId = '88888888-8888-4888-8888-888888888881';
    const managedSlotFreeId = deterministicUuid('board:slot-button-free');

    const objects = new Map<string, Record<string, unknown>>([
      [
        designerFrameId,
        { id: designerFrameId, type: 'frame', name: 'SlotButton / free', parentId: rootId },
      ],
      [
        managedSlotFreeId,
        {
          id: managedSlotFreeId,
          type: 'frame',
          name: 'SlotButton / free',
          parentId: rootId,
          pluginData: {
            atelier: {
              'managed-children': JSON.stringify([staleManagedChildId]),
            },
          },
        },
      ],
      [
        designerChildId,
        {
          id: designerChildId,
          type: 'rect',
          name: 'Designer Sticky Note',
          parentId: managedSlotFreeId,
          frameId: managedSlotFreeId,
        },
      ],
      [
        staleManagedChildId,
        {
          id: staleManagedChildId,
          type: 'text',
          name: 'Removed Old Hint',
          parentId: managedSlotFreeId,
          frameId: managedSlotFreeId,
        },
      ],
    ]);

    const seenOpTypes: string[] = [];
    const deletedIds: string[] = [];
    const modifiedColorIds: string[] = [];
    const modifiedTypoIds: string[] = [];
    let revn = 1;

    const mockFetch: typeof fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const command = url.split('/api/rpc/command/')[1] ?? '';
      const bodyText = typeof init?.body === 'string' ? init.body : '{}';
      const parsed: unknown = JSON.parse(bodyText);

      if (command === 'get-profile') {
        return Promise.resolve(
          new Response(JSON.stringify({ id: 'u-1', defaultTeamId: 'team-1' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      if (command === 'get-teams') {
        return Promise.resolve(
          new Response(JSON.stringify([{ id: 'team-1', name: 'corado-mx' }]), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      if (command === 'get-projects') {
        return Promise.resolve(
          new Response(JSON.stringify([{ id: 'proj-1', name: PROJECT_NAME, teamId: 'team-1' }]), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      if (command === 'get-project-files') {
        return Promise.resolve(
          new Response(JSON.stringify([{ id: 'file-1', name: FILE_NAME, projectId: 'proj-1' }]), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      if (command === 'get-file') {
        const serializedObjects: Record<string, unknown> = {};
        for (const [id, obj] of objects.entries()) {
          serializedObjects[id] = obj;
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 'file-1',
              name: FILE_NAME,
              projectId: 'proj-1',
              revn,
              vern: 0,
              data: {
                pages: ['page-1'],
                pagesIndex: { 'page-1': { objects: serializedObjects } },
                colors: {
                  [designerColorId]: {
                    id: designerColorId,
                    path: 'light',
                    name: 'accent',
                    color: '#ff00ff',
                  },
                },
                typographies: {
                  [designerTypoId]: { id: designerTypoId, name: 'pageTitle' },
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      if (command === 'update-file') {
        const prevRevn = revn;
        revn += 1;
        if (isRecord(parsed) && Array.isArray(parsed['changes'])) {
          const changes: unknown[] = parsed['changes'];
          for (const change of changes) {
            if (!isRecord(change) || typeof change['type'] !== 'string') {
              continue;
            }
            seenOpTypes.push(change['type']);
            if (change['type'] === 'del-obj' && typeof change['id'] === 'string') {
              deletedIds.push(change['id']);
              objects.delete(change['id']);
            }
            if (
              change['type'] === 'add-obj' &&
              isRecord(change['obj']) &&
              typeof change['obj']['id'] === 'string'
            ) {
              objects.set(change['obj']['id'], change['obj']);
            }
            if (
              change['type'] === 'mod-color' &&
              isRecord(change['color']) &&
              typeof change['color']['id'] === 'string'
            ) {
              modifiedColorIds.push(change['color']['id']);
            }
            if (
              change['type'] === 'mod-typography' &&
              isRecord(change['typography']) &&
              typeof change['typography']['id'] === 'string'
            ) {
              modifiedTypoIds.push(change['typography']['id']);
            }
          }
        }
        return Promise.resolve(
          new Response(JSON.stringify({ revn: prevRevn, lagged: [{ revn }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      return Promise.resolve(new Response('Not found', { status: 404 }));
    };

    const client = new PenpotClient({
      baseUrl: 'http://127.0.0.1:9001',
      token: 'test-token',
      fetchImpl: mockFetch,
    });

    await syncClinicToPenpot(client, {
      tokens: loadTokensJson(),
      boards: CLINIC_BOARDS.filter((board) => board.id === 'slot-button-free'),
    });

    assert.equal(deletedIds.includes(designerFrameId), false, 'Must never delete designer frame');
    assert.equal(deletedIds.includes(designerChildId), false, 'Must never delete designer child');
    assert.equal(
      deletedIds.includes(managedSlotFreeId),
      false,
      'Must update managed frame in place',
    );
    assert.equal(
      deletedIds.includes(staleManagedChildId),
      true,
      'Must prune stale managed child UUID that left the spec',
    );
    assert.equal(
      modifiedColorIds.includes(designerColorId),
      false,
      'Must never overwrite designer library color matched only by name',
    );
    assert.equal(
      modifiedTypoIds.includes(designerTypoId),
      false,
      'Must never overwrite designer typography matched only by name',
    );
    assert.ok(seenOpTypes.includes('mod-obj'), 'Managed existing frame must update via mod-obj');
    assert.ok(
      seenOpTypes.includes('set-plugin-data'),
      'Managed frame must record managed-children UUIDs in plugin-data',
    );
  });

  it('keys managed child UUIDs strictly by stable element.id regardless of array index or display name', () => {
    const tokens = loadTokensJson();
    const slotBoard = CLINIC_BOARDS.find((board) => board.id === 'slot-button-free');
    assert.ok(slotBoard !== undefined && slotBoard.elements.length >= 2);

    const firstPass = buildBoardChanges('page-1', slotBoard, tokens);
    const reorderedBoard = {
      ...slotBoard,
      elements: [...slotBoard.elements]
        .reverse()
        .map((el) => ({ ...el, name: `Renamed ${el.name}` })),
    };
    const secondPass = buildBoardChanges('page-1', reorderedBoard, tokens);

    const childIds = (changes: readonly Readonly<Record<string, unknown>>[]): readonly string[] =>
      changes
        .filter((c) => c['type'] === 'add-obj' && c['parent-id'] === firstPass.frameId)
        .map((c) => String(c['id']))
        .sort();

    assert.deepEqual(childIds(firstPass.changes), childIds(secondPass.changes));
  });
});

describe('UI contract coverage, exact state copy, and people.json validation', () => {
  it('fails when an explicit contract/people env var points to a missing file and returns undefined when unset and absent', () => {
    const prevContract = process.env['CLINIC_UI_CONTRACT'];
    try {
      process.env['CLINIC_UI_CONTRACT'] = '/tmp/does-not-exist-cor-142-ui.md';
      assert.throws(
        () => resolveExternalFixture('CLINIC_UI_CONTRACT', 'apps/clinic/docs/contracts/ui.md'),
        /missing file/iu,
      );
      delete process.env['CLINIC_UI_CONTRACT'];
      assert.equal(
        resolveExternalFixture('CLINIC_UI_CONTRACT', 'apps/clinic/docs/contracts/nonexistent.md'),
        undefined,
      );
    } finally {
      if (prevContract !== undefined) {
        process.env['CLINIC_UI_CONTRACT'] = prevContract;
      } else {
        delete process.env['CLINIC_UI_CONTRACT'];
      }
    }
  });
  it('covers every page and component state listed in ui.md with both a board spec and a committed PNG', (t) => {
    const contractPath = resolveExternalFixture(
      'CLINIC_UI_CONTRACT',
      'apps/clinic/docs/contracts/ui.md',
    );
    if (contractPath === undefined) {
      t.skip('CLINIC_UI_CONTRACT is unset and default apps/clinic/docs/contracts/ui.md is absent');
      return;
    }
    const markdown = readFileSync(contractPath, 'utf8');
    const expectedIds = deriveExpectedBoardIdsFromContract(markdown);
    const actualIds = new Set(CLINIC_BOARDS.map((board) => board.id));

    for (const id of expectedIds) {
      assert.ok(actualIds.has(id), `Missing board spec for contract item: ${id}`);
      const pngPath = path.join(BOARDS_DIR, `${id}.png`);
      assert.ok(existsSync(pngPath), `Missing exported board PNG: ${pngPath}`);
      assert.ok(statSync(pngPath).size > 1000, `Exported PNG is unexpectedly small: ${pngPath}`);
    }
  });

  it('includes every exact quoted string from ui.md "Copy for states" on its board and renders slot-taken as a toast', (t) => {
    const contractPath = resolveExternalFixture(
      'CLINIC_UI_CONTRACT',
      'apps/clinic/docs/contracts/ui.md',
    );
    if (contractPath === undefined) {
      t.skip('CLINIC_UI_CONTRACT is unset and default apps/clinic/docs/contracts/ui.md is absent');
      return;
    }
    const markdown = readFileSync(contractPath, 'utf8');
    const rows = parseCopyForStatesTable(markdown);
    assert.ok(rows.length >= 8, 'Expected at least 8 rows in ui.md "Copy for states" table');

    const boardTexts = (boardId: string): string => {
      const board = CLINIC_BOARDS.find((item) => item.id === boardId);
      assert.ok(board !== undefined, `Board not found: ${boardId}`);
      return board.elements
        .filter((el) => el.kind === 'text')
        .map((el) => el.text)
        .join('\n');
    };

    const rowBoardMapping: Readonly<Record<string, readonly string[]>> = {
      '`appt-status` / `AppointmentCard`': [
        'appointment-card-confirmed',
        'appointment-card-cancelled',
        'appointment-card-completed',
        'appointment-card-no-show',
      ],
      '`form-error` on `PatientForm` invalid': ['patient-form-invalid'],
      '`NotesPanel` empty': ['notes-panel-empty'],
      '`AuditTrail` empty': ['audit-trail-empty'],
      '`BookDialog` no results': ['book-dialog-no-results'],
      '`reminders-disabled`': ['reminders-index'],
      '`Errors/Forbidden` link': ['errors-forbidden'],
      '`SlotButton` free, selected, disabled': [
        'slot-button-free',
        'slot-button-selected',
        'slot-button-disabled',
      ],
    };

    for (const row of rows) {
      const targetBoards = rowBoardMapping[row.where];
      assert.ok(targetBoards !== undefined, `Unmapped "Copy for states" row: ${row.where}`);
      if (targetBoards.length === row.quotes.length) {
        for (const [idx, quote] of row.quotes.entries()) {
          const boardId: string | undefined = targetBoards[idx];
          assert.ok(boardId !== undefined);
          assert.ok(
            boardTexts(boardId).includes(quote),
            `Expected exact contract copy "${quote}" on board ${boardId}`,
          );
        }
      } else {
        const combined = targetBoards.map(boardTexts).join('\n');
        for (const quote of row.quotes) {
          assert.ok(
            combined.includes(quote),
            `Expected exact contract copy "${quote}" across ${targetBoards.join(', ')}`,
          );
        }
      }
    }

    const invalidForm = CLINIC_BOARDS.find((board) => board.id === 'patient-form-invalid');
    assert.ok(invalidForm !== undefined);
    const invalidFieldErrors = invalidForm.elements.filter(
      (el) => el.kind === 'text' && el.id.endsWith('-error') && el.color === 'danger',
    );
    assert.ok(
      invalidFieldErrors.length >= 2,
      'PatientForm / invalid must include per-field error messages under each invalid field',
    );

    const slotTaken = CLINIC_BOARDS.find((board) => board.id === 'book-dialog-slot-taken');
    assert.ok(slotTaken !== undefined);
    const dialogCard = slotTaken.elements.find(
      (el) => el.kind === 'rect' && el.name.includes('[book-dialog]'),
    );
    const toastBox = slotTaken.elements.find(
      (el) => el.kind === 'rect' && el.name.includes('[toast]'),
    );
    assert.ok(dialogCard !== undefined && toastBox !== undefined);
    const toastOutsideDialog =
      toastBox.y + toastBox.height <= dialogCard.y ||
      toastBox.y >= dialogCard.y + dialogCard.height;
    assert.equal(
      toastOutsideDialog,
      true,
      'Slot-taken feedback must be a floating toast outside [book-dialog], not an inline banner',
    );
  });

  it('validates every marked person layer, email, phone, and birth date across all boards against people.json', (t) => {
    const peoplePath = resolveExternalFixture(
      'CLINIC_PEOPLE',
      'apps/clinic/spec/fixtures/people.json',
    );
    if (peoplePath === undefined) {
      t.skip('CLINIC_PEOPLE is unset and default apps/clinic/spec/fixtures/people.json is absent');
      return;
    }
    const raw = readJson(peoplePath);
    assert.ok(isRecord(raw) && Array.isArray(raw['staff']) && Array.isArray(raw['patients']));

    const allowedEmails = new Set<string>();
    const allowedPhones = new Set<string>();
    const allowedBirthDates = new Set<string>();
    const allowedNames = new Set<string>();

    for (const member of raw['staff']) {
      if (isRecord(member)) {
        if (typeof member['email'] === 'string') allowedEmails.add(member['email']);
        if (typeof member['name'] === 'string') allowedNames.add(member['name']);
        if (typeof member['display'] === 'string') allowedNames.add(member['display']);
      }
    }
    for (const patient of raw['patients']) {
      if (isRecord(patient)) {
        if (typeof patient['name'] === 'string') allowedNames.add(patient['name']);
        if (typeof patient['phone'] === 'string') allowedPhones.add(patient['phone']);
        if (typeof patient['birth_date'] === 'string') allowedBirthDates.add(patient['birth_date']);
      }
    }

    let checkedPersonFields = 0;
    const knownSurnames = ['Torres', 'Ramírez', 'Pérez', 'Perales', 'Albarrán', 'López'];

    for (const board of CLINIC_BOARDS) {
      const seenElementIds = new Set<string>();
      for (const element of board.elements) {
        assert.ok(
          element.id.length > 0 && !seenElementIds.has(element.id),
          `Board ${board.id} must have unique stable element id: ${element.id}`,
        );
        seenElementIds.add(element.id);

        if (element.kind !== 'text') continue;
        const text = element.text;

        for (const email of text.match(/[\w.+-]+@[\w.-]+/gu) ?? []) {
          assert.ok(allowedEmails.has(email), `Email not in people.json on ${board.id}: ${email}`);
        }
        for (const phone of text.match(/\+52\s+\d{2}\s+\d{4}\s+\d{4}/gu) ?? []) {
          assert.ok(allowedPhones.has(phone), `Phone not in people.json on ${board.id}: ${phone}`);
        }
        for (const isoDate of text.match(/\b(19\d{2}|200\d|201\d)-\d{2}-\d{2}\b/gu) ?? []) {
          assert.ok(
            allowedBirthDates.has(isoDate),
            `Birth date not in people.json on ${board.id}: ${isoDate}`,
          );
        }

        const markedPeople = element.people ?? [];
        for (const personName of markedPeople) {
          checkedPersonFields += 1;
          assert.ok(
            text.includes(personName),
            `Marked person "${personName}" does not appear in text "${text}" on ${board.id}`,
          );
          assert.ok(
            allowedNames.has(personName),
            `Marked person "${personName}" is not in people.json on ${board.id}`,
          );
        }

        // Guard against any unmarked layer containing a person surname
        for (const surname of knownSurnames) {
          if (text.includes(surname)) {
            assert.ok(
              markedPeople.some((name) => name.includes(surname)),
              `Unmarked person layer on ${board.id} (${element.name}): "${text}"`,
            );
          }
        }
      }
    }

    assert.ok(
      checkedPersonFields >= 30,
      `Expected >= 30 checked person references, got ${String(checkedPersonFields)}`,
    );
  });

  it('generates Tailwind v4 @theme inline CSS truthfully from tokens.json', () => {
    const doc = loadTokensJson();
    const css = generateTailwindThemeCss(doc);
    assert.match(css, /@theme inline \{/u);
    assert.match(css, /Generated from apps\/clinic\/design\/tokens\.json/u);
  });
});
