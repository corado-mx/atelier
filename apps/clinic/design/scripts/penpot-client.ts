/**
 * Typed HTTP RPC client for a local self-hosted Penpot instance (`/api/rpc/command/<name>`).
 *
 * Security invariants:
 * - Refuses any base URL host other than `127.0.0.1`, `localhost`, or `[::1]`.
 * - Sends `Authorization: Token …` and session cookies only to the configured base origin.
 * - Rejects HTTP redirects (`redirect: 'manual'`).
 * - Never includes raw response bodies in errors and redacts token- or cookie-shaped values.
 */

/** Minimal Penpot profile returned by `get-profile`. */
export interface PenpotProfile {
  /** User UUID. */
  readonly id: string;
  /** User display name. */
  readonly fullname?: string;
  /** User email address. */
  readonly email?: string;
  /** Default team UUID. */
  readonly defaultTeamId?: string;
}

/** Minimal Penpot team returned by `get-teams`. */
export interface PenpotTeam {
  /** Team UUID. */
  readonly id: string;
  /** Team display name. */
  readonly name: string;
  /** Whether this is the personal default team. */
  readonly isDefault?: boolean;
}

/** Minimal Penpot project returned by `get-projects` / `create-project`. */
export interface PenpotProject {
  /** Project UUID. */
  readonly id: string;
  /** Project display name. */
  readonly name: string;
  /** Owning team UUID. */
  readonly teamId?: string;
}

/** Minimal Penpot file metadata returned by `get-project-files` / `create-file`. */
export interface PenpotFileSummary {
  /** File UUID. */
  readonly id: string;
  /** File display name. */
  readonly name: string;
  /** Owning project UUID. */
  readonly projectId?: string;
  /** File revision number. */
  readonly revn?: number;
}

/** Full Penpot file payload returned by `get-file`. */
export interface PenpotFile {
  /** File UUID. */
  readonly id: string;
  /** File display name. */
  readonly name: string;
  /** Owning project UUID. */
  readonly projectId?: string;
  /** Current file revision number required by `update-file`. */
  readonly revn: number;
  /** Current file version number required by `update-file` in Penpot 2.20+. */
  readonly vern: number;
  /** Nested file data map (`pages`, `pagesIndex`, `colors`, `typographies`, `tokensLib`, etc.). */
  readonly data: Readonly<Record<string, unknown>>;
}

/** Structured error thrown when a Penpot RPC endpoint fails. */
export class PenpotRpcError extends Error {
  /** Command name that failed (e.g. `get-profile`). */
  public readonly command: string;
  /** HTTP status code returned by the server. */
  public readonly status: number;

  /** Creates a structured Penpot RPC error with sensitive patterns redacted. */
  public constructor(command: string, status: number, message: string) {
    super(redactSensitive(message));
    this.name = 'PenpotRpcError';
    this.command = command;
    this.status = status;
  }
}

/** Configuration for {@link PenpotClient}. */
export interface PenpotClientOptions {
  /** Loopback base URL of the local Penpot instance (e.g. `http://127.0.0.1:9001`). */
  readonly baseUrl: string;
  /** Penpot access token placed into `Authorization: Token <token>`. Never logged. */
  readonly token: string;
  /** Optional custom `fetch` implementation for testing. */
  readonly fetchImpl?: typeof fetch;
}

/** Allowed loopback hostnames for local Penpot access. */
const ALLOWED_LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** Redacts token-, bearer-, JWT/JWE-, and cookie-shaped values from error strings. */
export function redactSensitive(text: string): string {
  return text
    .replace(/\b(?:Token|Bearer)\s+[A-Za-z0-9._~+/-]+=*/giu, '[REDACTED_TOKEN]')
    .replace(/\beyJ[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*){1,4}\b/gu, '[REDACTED_JWT]')
    .replace(/\b(?:auth-token|session|cookie)\s*[:=]\s*[^\s;,}"']+/giu, '[REDACTED_COOKIE]');
}

/** Validates that `baseUrl` targets a loopback host over HTTP(S) and returns normalized base & origin. */
function validateLocalBaseUrl(rawBaseUrl: string): {
  readonly baseUrl: string;
  readonly origin: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawBaseUrl);
  } catch {
    throw new Error('Invalid Penpot baseUrl: must be a valid local HTTP(S) URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `Refusing Penpot baseUrl protocol "${parsed.protocol}": only http/https allowed`,
    );
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_LOCAL_HOSTS.has(host)) {
    throw new Error(
      `Refusing non-local Penpot host "${host}": credentials may only be sent to 127.0.0.1, localhost, or [::1]`,
    );
  }
  const normalized = parsed.href.replace(/\/+$/u, '');
  return { baseUrl: normalized, origin: parsed.origin };
}

/** Runtime type guard for non-null plain objects. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads an optional string property from a record under either camelCase or kebab-case. */
function readString(
  record: Record<string, unknown>,
  ...keys: readonly string[]
): string | undefined {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string') {
      return val;
    }
  }
  return undefined;
}

/** Reads an optional number property from a record. */
function readNumber(
  record: Record<string, unknown>,
  ...keys: readonly string[]
): number | undefined {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'number') {
      return val;
    }
  }
  return undefined;
}

/** Extracts only safe `type`/`code` identifiers from a failed JSON/Transit response (never raw body). */
function summarizeErrorCode(bodyText: string): string {
  try {
    const parsed: unknown = JSON.parse(bodyText);
    if (!isRecord(parsed)) {
      return '';
    }
    const errType = readString(parsed, 'type', '~:type');
    const errCode = readString(parsed, 'code', '~:code');
    const parts = [errType, errCode]
      .filter((part): part is string => part !== undefined && /^[~:a-z0-9_-]+$/iu.test(part))
      .map((part) => part.replace(/^~:/u, ''));
    return parts.length > 0 ? ` (${parts.join('/')})` : '';
  } catch {
    return '';
  }
}

/** Throws if an HTTP response is a redirect (status 3xx or `opaqueredirect`). */
function assertNotRedirect(command: string, response: Response): void {
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
    throw new PenpotRpcError(
      command,
      response.status,
      `Penpot "${command}" rejected HTTP redirect (HTTP ${String(response.status)})`,
    );
  }
}

/** Parses a Penpot profile payload safely. */
function parseProfile(raw: unknown): PenpotProfile {
  if (!isRecord(raw)) {
    throw new Error('Penpot get-profile returned a non-object response');
  }
  const id = readString(raw, 'id');
  if (id === undefined) {
    throw new Error('Penpot get-profile response is missing id');
  }
  const fullname = readString(raw, 'fullname');
  const email = readString(raw, 'email');
  const defaultTeamId = readString(raw, 'defaultTeamId', 'default-team-id');
  return {
    id,
    ...(fullname !== undefined ? { fullname } : {}),
    ...(email !== undefined ? { email } : {}),
    ...(defaultTeamId !== undefined ? { defaultTeamId } : {}),
  };
}

/** Parses an array of Penpot teams safely. */
function parseTeams(raw: unknown): readonly PenpotTeam[] {
  if (!Array.isArray(raw)) {
    throw new Error('Penpot get-teams returned a non-array response');
  }
  const teams: PenpotTeam[] = [];
  for (const item of raw) {
    if (!isRecord(item)) {
      continue;
    }
    const id = readString(item, 'id');
    const name = readString(item, 'name');
    if (id === undefined || name === undefined) {
      continue;
    }
    const isDefault = item['isDefault'] === true || item['is-default'] === true;
    teams.push({ id, name, isDefault });
  }
  return teams;
}

/** Parses one Penpot project safely. */
function parseProject(raw: unknown): PenpotProject {
  if (!isRecord(raw)) {
    throw new Error('Penpot project payload is not an object');
  }
  const id = readString(raw, 'id');
  const name = readString(raw, 'name');
  if (id === undefined || name === undefined) {
    throw new Error('Penpot project payload is missing id or name');
  }
  const teamId = readString(raw, 'teamId', 'team-id');
  return { id, name, ...(teamId !== undefined ? { teamId } : {}) };
}

/** Parses one Penpot file summary safely. */
function parseFileSummary(raw: unknown): PenpotFileSummary {
  if (!isRecord(raw)) {
    throw new Error('Penpot file summary payload is not an object');
  }
  const id = readString(raw, 'id');
  const name = readString(raw, 'name');
  if (id === undefined || name === undefined) {
    throw new Error('Penpot file summary payload is missing id or name');
  }
  const projectId = readString(raw, 'projectId', 'project-id');
  const revn = readNumber(raw, 'revn');
  return {
    id,
    name,
    ...(projectId !== undefined ? { projectId } : {}),
    ...(revn !== undefined ? { revn } : {}),
  };
}

/** Parses a full Penpot file returned by `get-file`. */
function parseFile(raw: unknown): PenpotFile {
  if (!isRecord(raw)) {
    throw new Error('Penpot get-file returned a non-object response');
  }
  const id = readString(raw, 'id');
  const name = readString(raw, 'name');
  const revn = readNumber(raw, 'revn');
  const data = raw['data'];
  if (id === undefined || name === undefined || revn === undefined || !isRecord(data)) {
    throw new Error('Penpot get-file payload is missing id, name, revn, or data');
  }
  const projectId = readString(raw, 'projectId', 'project-id');
  const vern = readNumber(raw, 'vern') ?? 0;
  return {
    id,
    name,
    revn,
    vern,
    data,
    ...(projectId !== undefined ? { projectId } : {}),
  };
}

/** Typed client for a local Penpot instance's `/api/rpc/command/<name>` and `/api/export` endpoints. */
export class PenpotClient {
  private readonly baseUrl: string;
  private readonly baseOrigin: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;

  /** Creates a local-only Penpot RPC client pointing at `baseUrl`. */
  public constructor(options: PenpotClientOptions) {
    const validated = validateLocalBaseUrl(options.baseUrl);
    this.baseUrl = validated.baseUrl;
    this.baseOrigin = validated.origin;
    this.token = options.token;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  /** Invokes a raw Penpot RPC command over HTTP POST with JSON payload. */
  public async command(
    name: string,
    payload: Readonly<Record<string, unknown>> = {},
  ): Promise<unknown> {
    const url = `${this.baseUrl}/api/rpc/command/${name}`;
    const response = await this.fetchImpl(url, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Authorization: `Token ${this.token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    assertNotRedirect(name, response);

    const contentType = response.headers.get('content-type') ?? '';
    const bodyText = await response.text();

    if (!response.ok) {
      const code = summarizeErrorCode(bodyText);
      throw new PenpotRpcError(
        name,
        response.status,
        `Penpot RPC "${name}" failed with HTTP ${String(response.status)}${code}`,
      );
    }

    if (bodyText.trim().length === 0) {
      return {};
    }

    try {
      return JSON.parse(bodyText);
    } catch {
      throw new PenpotRpcError(
        name,
        response.status,
        `Penpot RPC "${name}" returned non-JSON response (${contentType})`,
      );
    }
  }

  /** Fetches the authenticated user's Penpot profile. */
  public async getProfile(): Promise<PenpotProfile> {
    return parseProfile(await this.command('get-profile'));
  }

  /** Lists all Penpot teams accessible to the authenticated user. */
  public async getTeams(): Promise<readonly PenpotTeam[]> {
    return parseTeams(await this.command('get-teams'));
  }

  /** Lists all projects in a Penpot team. */
  public async getProjects(teamId: string): Promise<readonly PenpotProject[]> {
    const raw = await this.command('get-projects', { 'team-id': teamId });
    if (!Array.isArray(raw)) {
      throw new Error('Penpot get-projects returned a non-array response');
    }
    return raw.map(parseProject);
  }

  /** Creates a new Penpot project in a team. */
  public async createProject(teamId: string, name: string): Promise<PenpotProject> {
    return parseProject(await this.command('create-project', { 'team-id': teamId, name }));
  }

  /** Lists all files inside a Penpot project. */
  public async getProjectFiles(projectId: string): Promise<readonly PenpotFileSummary[]> {
    const raw = await this.command('get-project-files', { 'project-id': projectId });
    if (!Array.isArray(raw)) {
      throw new Error('Penpot get-project-files returned a non-array response');
    }
    return raw.map(parseFileSummary);
  }

  /** Creates a new Penpot design file inside a project. */
  public async createFile(projectId: string, name: string): Promise<PenpotFileSummary> {
    return parseFileSummary(await this.command('create-file', { 'project-id': projectId, name }));
  }

  /** Fetches a complete Penpot file including `data` and current `revn`. */
  public async getFile(fileId: string): Promise<PenpotFile> {
    return parseFile(await this.command('get-file', { id: fileId }));
  }

  /** Applies incremental file changes via `update-file` and returns the updated revision number. */
  public async updateFile(params: {
    readonly fileId: string;
    readonly sessionId: string;
    readonly revn: number;
    readonly vern: number;
    readonly changes: readonly Readonly<Record<string, unknown>>[];
  }): Promise<number> {
    const raw = await this.command('update-file', {
      id: params.fileId,
      'session-id': params.sessionId,
      revn: params.revn,
      vern: params.vern,
      changes: params.changes,
    });
    if (isRecord(raw)) {
      const lagged = raw['lagged'];
      if (Array.isArray(lagged) && lagged.length > 0) {
        let maxRevn = params.revn;
        for (const item of lagged) {
          if (isRecord(item)) {
            const entryRevn = readNumber(item, 'revn');
            if (entryRevn !== undefined && entryRevn > maxRevn) {
              maxRevn = entryRevn;
            }
          }
        }
        if (maxRevn > params.revn) {
          return maxRevn;
        }
      }
      const returnedRevn = readNumber(raw, 'revn');
      if (returnedRevn !== undefined && returnedRevn > params.revn) {
        return returnedRevn;
      }
    }
    return params.revn + 1;
  }

  /** Authenticates with email and password and returns the `Cookie` header needed by `/api/export`. */
  public async loginWithPassword(email: string, password: string): Promise<string> {
    const url = `${this.baseUrl}/api/rpc/command/login-with-password`;
    const response = await this.fetchImpl(url, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email, password }),
    });
    assertNotRedirect('login-with-password', response);
    const bodyText = await response.text();
    if (!response.ok) {
      const code = summarizeErrorCode(bodyText);
      throw new PenpotRpcError(
        'login-with-password',
        response.status,
        `Penpot login-with-password failed with HTTP ${String(response.status)}${code}`,
      );
    }
    const rawCookies =
      typeof response.headers.getSetCookie === 'function'
        ? response.headers.getSetCookie()
        : [response.headers.get('set-cookie') ?? ''];
    const cookie = rawCookies
      .map((entry) => entry.split(';')[0]?.trim() ?? '')
      .filter((entry) => entry.length > 0)
      .join('; ');
    if (cookie.length === 0) {
      throw new Error('Penpot login-with-password returned no session cookie');
    }
    return cookie;
  }

  /** Renders one board frame to PNG via Penpot's `/api/export` WASM renderer and downloads the PNG bytes. */
  public async exportBoardPng(params: {
    readonly cookie: string;
    readonly profileId: string;
    readonly fileId: string;
    readonly pageId: string;
    readonly objectId: string;
    readonly name: string;
    readonly scale?: number;
  }): Promise<Uint8Array> {
    const url = `${this.baseUrl}/api/export`;
    const response = await this.fetchImpl(url, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Cookie: params.cookie,
        'Content-Type': 'application/transit+json',
      },
      body: JSON.stringify({
        '~:cmd': '~:export-shapes',
        '~:wait': true,
        '~:is-wasm': true,
        '~:profile-id': `~u${params.profileId}`,
        '~:exports': [
          {
            '~:type': '~:png',
            '~:scale': params.scale ?? 2,
            '~:suffix': '',
            '~:file-id': `~u${params.fileId}`,
            '~:page-id': `~u${params.pageId}`,
            '~:object-id': `~u${params.objectId}`,
            '~:name': params.name,
          },
        ],
      }),
    });
    assertNotRedirect('export-shapes', response);
    const text = await response.text();
    if (!response.ok) {
      const code = summarizeErrorCode(text);
      throw new PenpotRpcError(
        'export-shapes',
        response.status,
        `Penpot export-shapes failed for "${params.name}" with HTTP ${String(response.status)}${code}`,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new PenpotRpcError(
        'export-shapes',
        response.status,
        `Penpot export-shapes returned non-JSON response for "${params.name}"`,
      );
    }
    const uriBox = isRecord(parsed) ? parsed['~:uri'] : undefined;
    const assetUri =
      isRecord(uriBox) && typeof uriBox['~#uri'] === 'string' ? uriBox['~#uri'] : undefined;
    if (assetUri === undefined) {
      throw new Error(`Penpot export-shapes did not return an asset URI for "${params.name}"`);
    }

    let assetUrl: URL;
    try {
      assetUrl = new URL(assetUri);
    } catch {
      throw new Error(`Penpot export-shapes returned an invalid asset URI for "${params.name}"`);
    }
    if (assetUrl.origin !== this.baseOrigin) {
      throw new Error(
        `Refusing to send Penpot credentials to cross-origin asset URL "${assetUrl.origin}" (expected "${this.baseOrigin}")`,
      );
    }

    const download = await this.fetchImpl(assetUrl.href, {
      redirect: 'manual',
      headers: {
        Authorization: `Token ${this.token}`,
        Cookie: params.cookie,
      },
    });
    assertNotRedirect('download-export', download);
    if (!download.ok) {
      throw new PenpotRpcError(
        'download-export',
        download.status,
        `Failed to download exported PNG for "${params.name}" (HTTP ${String(download.status)})`,
      );
    }
    const bytes = new Uint8Array(await download.arrayBuffer());
    const isPng =
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47;
    if (!isPng) {
      throw new Error(`Downloaded asset for "${params.name}" is not a valid PNG`);
    }
    return bytes;
  }

  /** Builds the shareable Penpot workspace URL for a file. */
  public fileUrl(projectId: string, fileId: string, pageId?: string): string {
    const query = new URLSearchParams({ 'project-id': projectId, 'file-id': fileId });
    if (pageId !== undefined) {
      query.set('page-id', pageId);
    }
    return `${this.baseUrl}/#/workspace?${query.toString()}`;
  }
}
