// Builds a tiny local OCI test image (from cached `node:24-slim`) mimicking the clinic app:
// - `clinic migrate --force` (creates `appointments` and `feature_flags` tables in Postgres when
//   `DATABASE_URL` is set; exits 1 when `FAIL_MIGRATE=1`)
// - `clinic feature:set <name> <on|off>` (upserts into Postgres `feature_flags`, or `/tmp/flags.json`
//   when no `DATABASE_URL` is provided)
// - NO `clinic db:wipe` command exists (candidate database reset happens at the Postgres level).
// - Default CMD: HTTP server serving `GET /up` (process-only liveness), `GET /ready` (queries
//   Postgres when `DATABASE_URL` is set), `GET /flags`, `POST /appointments`, and `GET /appointments`,
//   reporting the image's baked `IMAGE_VERSION`.

import { execFile } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** The tiny clinic test binary placed at `/usr/local/bin/clinic` inside the test image. */
const CLINIC_BIN = `#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');

const FLAGS_FILE = '/tmp/flags.json';
const args = process.argv.slice(2);
const cmd = args[0] ?? 'serve';
const dbUrl = process.env.DATABASE_URL || '';

function readFileFlags() {
  try {
    return JSON.parse(fs.readFileSync(FLAGS_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function sqlQuote(value) {
  return "'" + String(value).replaceAll("'", "''") + "'";
}

function pgQuery(sql) {
  return new Promise((resolve, reject) => {
    const u = new URL(dbUrl);
    const host = u.hostname;
    const port = Number(u.port || '5432');
    const user = decodeURIComponent(u.username || 'postgres');
    const database = decodeURIComponent(u.pathname.slice(1) || 'postgres');
    const socket = net.createConnection({ host, port });
    socket.setTimeout(5000);
    let buf = Buffer.alloc(0);
    let sentQuery = false;
    let errMsg = null;
    const rows = [];
    let settled = false;
    const done = (err, res) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve(res);
    };
    socket.on('error', (err) => done(err));
    socket.on('timeout', () => done(new Error('postgres timeout')));
    socket.on('connect', () => {
      const params = Buffer.from(\`user\\0\${user}\\0database\\0\${database}\\0\\0\`, 'utf8');
      const startup = Buffer.alloc(8 + params.length);
      startup.writeInt32BE(8 + params.length, 0);
      startup.writeInt32BE(196608, 4);
      params.copy(startup, 8);
      socket.write(startup);
    });
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 5) {
        const type = String.fromCharCode(buf[0]);
        const len = buf.readInt32BE(1);
        if (buf.length < 1 + len) break;
        const body = buf.subarray(5, 1 + len);
        buf = buf.subarray(1 + len);
        if (type === 'E') {
          let off = 0;
          while (off < body.length && body[off] !== 0) {
            const field = String.fromCharCode(body[off]);
            off += 1;
            const end = body.indexOf(0, off);
            const val = body.subarray(off, end === -1 ? body.length : end).toString('utf8');
            if (field === 'M') errMsg = val;
            off = end === -1 ? body.length : end + 1;
          }
          if (!sentQuery) {
            done(new Error(errMsg || 'postgres startup error'));
            return;
          }
        } else if (type === 'D') {
          const cols = body.readInt16BE(0);
          let off = 2;
          const row = [];
          for (let i = 0; i < cols; i += 1) {
            const flen = body.readInt32BE(off);
            off += 4;
            if (flen === -1) {
              row.push(null);
            } else {
              row.push(body.subarray(off, off + flen).toString('utf8'));
              off += flen;
            }
          }
          rows.push(row);
        } else if (type === 'Z') {
          if (!sentQuery) {
            if (errMsg) {
              done(new Error(errMsg));
              return;
            }
            sentQuery = true;
            const sqlBuf = Buffer.from(\`\${sql}\\0\`, 'utf8');
            const q = Buffer.alloc(5 + sqlBuf.length);
            q[0] = 0x51;
            q.writeInt32BE(4 + sqlBuf.length, 1);
            sqlBuf.copy(q, 5);
            socket.write(q);
          } else {
            socket.write(Buffer.from([0x58, 0, 0, 0, 4]));
            if (errMsg) done(new Error(errMsg));
            else done(null, rows);
            return;
          }
        }
      }
    });
  });
}

async function readFlags() {
  if (!dbUrl) return readFileFlags();
  const rows = await pgQuery('SELECT name, state FROM feature_flags ORDER BY name;');
  const out = {};
  for (const row of rows) {
    if (row[0] !== null && row[1] !== null) out[row[0]] = row[1];
  }
  return out;
}

async function main() {
  if (cmd === 'migrate') {
    if (process.env.FAIL_MIGRATE === '1') {
      process.stderr.write('simulated migration failure\\n');
      process.exit(1);
    }
    if (dbUrl) {
      await pgQuery(
        'CREATE TABLE IF NOT EXISTS appointments (id SERIAL PRIMARY KEY, patient TEXT NOT NULL);' +
          'CREATE TABLE IF NOT EXISTS feature_flags (name TEXT PRIMARY KEY, state TEXT NOT NULL);',
      );
    }
    const envName = process.env.APP_ENV ?? 'unknown';
    const baked = process.env.IMAGE_VERSION ?? '0.0.0';
    process.stdout.write(\`migrated \${envName} \${baked}\\n\`);
    process.exit(0);
  }

  if (cmd === 'feature:set') {
    const name = args[1];
    const state = args[2];
    if (!name || (state !== 'on' && state !== 'off') || name === 'broken-flag') {
      process.stderr.write(\`invalid flag or state: \${String(name)} \${String(state)}\\n\`);
      process.exit(1);
    }
    if (dbUrl) {
      await pgQuery(
        \`INSERT INTO feature_flags (name, state) VALUES (\${sqlQuote(name)}, \${sqlQuote(state)}) ON CONFLICT (name) DO UPDATE SET state = EXCLUDED.state;\`,
      );
    } else {
      const flags = readFileFlags();
      flags[name] = state;
      fs.writeFileSync(FLAGS_FILE, JSON.stringify(flags));
    }
    process.stdout.write(\`\${JSON.stringify({ flag: name, state })}\\n\`);
    process.exit(0);
  }

  if (cmd !== 'serve') {
    process.stderr.write(\`unknown clinic command: \${cmd}\\n\`);
    process.exit(1);
  }

  const port = Number(process.env.PORT || '8080');
  const readyAfter = Number(process.env.READY_AFTER_POLLS || '0');
  let readyPolls = 0;

  const server = http.createServer(async (req, res) => {
    const path = (req.url || '/').split('?')[0];
    const bakedVersion = process.env.IMAGE_VERSION || '0.0.0';
    try {
      if (path === '/up') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'up', bakedVersion }));
        return;
      }
      if (path === '/ready') {
        readyPolls += 1;
        if (process.env.ALWAYS_NOT_READY === '1' || readyPolls <= readyAfter) {
          res.writeHead(503, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ status: 'not_ready', polls: readyPolls }));
          return;
        }
        let appointments = 0;
        if (dbUrl) {
          const rows = await pgQuery('SELECT count(*) FROM appointments;');
          appointments = Number(rows[0]?.[0] ?? '0');
        }
        const flags = await readFlags();
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'ready', bakedVersion, appointments, flags }));
        return;
      }
      if (path === '/appointments' && req.method === 'POST') {
        if (!dbUrl) {
          res.writeHead(503, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'database not configured' }));
          return;
        }
        await pgQuery("INSERT INTO appointments (patient) VALUES ('Ada Lovelace');");
        res.writeHead(201, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (path === '/appointments' && req.method === 'GET') {
        const rows = dbUrl ? await pgQuery('SELECT count(*) FROM appointments;') : [['0']];
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ count: Number(rows[0]?.[0] ?? '0') }));
        return;
      }
      if (path === '/flags') {
        const flags = await readFlags();
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(flags));
        return;
      }
      res.writeHead(404);
      res.end('not found');
    } catch (error) {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'error', message: error instanceof Error ? error.message : String(error) }));
    }
  });

  server.listen(port, '0.0.0.0', () => {
    process.stdout.write(\`clinic listening on \${port}\\n\`);
  });
}

main().catch((error) => {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + '\\n');
  process.exit(1);
});
`;

/** Built test image reference with cleanup handle. */
export interface BuiltTestImage {
  /** Image tag (e.g. `atelier-platform-test-clinic:v1`). */
  readonly tag: string;
  /** Local image ID (`sha256:...`). */
  readonly imageId: string;
  /** Removes the built image from Docker. */
  readonly remove: () => Promise<void>;
}

/**
 * Builds the tiny `clinic` test image locally using Docker.
 * @param tag Docker tag to assign.
 * @param imageVersion Static version baked into the image via `ENV IMAGE_VERSION`.
 * @returns Tag, digest/ID, and cleanup function.
 */
export async function buildTestClinicImage(
  tag: string,
  imageVersion: string,
): Promise<BuiltTestImage> {
  const dir = mkdtempSync(join(tmpdir(), 'atelier-platform-img-'));
  try {
    const binPath = join(dir, 'clinic');
    writeFileSync(binPath, CLINIC_BIN, 'utf8');
    chmodSync(binPath, 0o755);
    const dockerfile = [
      'FROM node:24-slim',
      'COPY --chmod=755 clinic /usr/local/bin/clinic',
      `ENV IMAGE_VERSION=${imageVersion}`,
      'EXPOSE 8080',
      'CMD ["clinic", "serve"]',
      '',
    ].join('\n');
    writeFileSync(join(dir, 'Dockerfile'), dockerfile, 'utf8');
    await execFileAsync('docker', [
      '--context',
      'default',
      'build',
      '--pull=false',
      '--provenance=false',
      '--sbom=false',
      '-q',
      '-t',
      tag,
      dir,
    ]);
    const { stdout } = await execFileAsync('docker', [
      '--context',
      'default',
      'image',
      'inspect',
      '--format',
      '{{.Id}}',
      tag,
    ]);
    const imageId = stdout.trim();
    return {
      tag,
      imageId,
      async remove() {
        await execFileAsync('docker', ['--context', 'default', 'rmi', '-f', tag]).catch(
          () => undefined,
        );
      },
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
