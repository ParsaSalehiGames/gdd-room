import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { resolveSafePath } from '../server/project.mjs';

const PORT = 41000 + Math.floor(Math.random() * 10000);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'gddroom-sec-'));
const dataDir = path.join(tmpRoot, 'data');
const workspacesDir = path.join(tmpRoot, 'workspaces');
await fs.mkdir(dataDir, { recursive: true });
await fs.mkdir(workspacesDir, { recursive: true });

let passed = 0;
function ok(label) {
  passed += 1;
  console.log(`[OK]   ${label}`);
}

async function httpReq(method, urlPath, { cookie = '', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(`${BASE_URL}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie') || '';
  const sidMatch = setCookie.match(/(studiolite_sid=[^;]+)/);
  const nextCookie = sidMatch ? sidMatch[1] : cookie;
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, cookie: nextCookie };
}

async function waitForServer(timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE_URL}/api/health`);
      if (r.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Timed out waiting for isolated test server');
}

const child = spawn(process.execPath, ['server/index.mjs'], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    PORT: String(PORT),
    HOST: '127.0.0.1',
    VPS_MODE: 'true',
    ALLOW_PUBLIC_REGISTRATION: 'false',
    DATA_DIR: dataDir,
    WORKSPACES_ROOT: workspacesDir,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let serverStderr = '';
child.stderr.on('data', (chunk) => {
  serverStderr += chunk.toString();
});

try {
  await waitForServer();

  // 1. Password length policy (< 8 chars rejected)
  const weak = await httpReq('POST', '/api/auth/register', {
    body: { username: 'admin1', password: '123', displayName: 'Admin' },
  });
  assert.equal(weak.status, 400);
  assert.match(weak.data.error, /8/);
  ok('Weak password (<8 chars) rejected with 400');

  // 2. First user bootstraps as admin even when ALLOW_PUBLIC_REGISTRATION=false
  const adminReg = await httpReq('POST', '/api/auth/register', {
    body: { username: 'admin1', password: 'Password123!', displayName: 'Studio Admin' },
  });
  assert.equal(adminReg.status, 200);
  assert.equal(adminReg.data.user.role, 'admin');
  const adminCookie = adminReg.cookie;
  assert.ok(adminCookie, 'Admin session cookie issued');
  ok('First account bootstraps as admin');

  // 3. Public registration is closed to unauthenticated visitors
  const blockedReg = await httpReq('POST', '/api/auth/register', {
    body: { username: 'stranger', password: 'Password123!', displayName: 'Stranger' },
  });
  assert.equal(blockedReg.status, 403);
  ok('Public registration blocked (403) when ALLOW_PUBLIC_REGISTRATION=false');

  // 4. Admin can create member accounts while keeping admin session
  const ownerCreate = await httpReq('POST', '/api/auth/register', {
    cookie: adminCookie,
    body: { username: 'owner1', password: 'Password123!', displayName: 'Owner' },
  });
  assert.equal(ownerCreate.status, 200);
  assert.equal(ownerCreate.data.user.role, 'member');

  const editorCreate = await httpReq('POST', '/api/auth/register', {
    cookie: adminCookie,
    body: { username: 'editor1', password: 'Password123!', displayName: 'Editor' },
  });
  assert.equal(editorCreate.status, 200);

  const viewerCreate = await httpReq('POST', '/api/auth/register', {
    cookie: adminCookie,
    body: { username: 'viewer1', password: 'Password123!', displayName: 'Viewer' },
  });
  assert.equal(viewerCreate.status, 200);

  const outsiderCreate = await httpReq('POST', '/api/auth/register', {
    cookie: adminCookie,
    body: { username: 'outsider1', password: 'Password123!', displayName: 'Outsider' },
  });
  assert.equal(outsiderCreate.status, 200);
  ok('Admin can provision team accounts without losing admin session');

  // Login as owner, editor, viewer, outsider
  const ownerLogin = await httpReq('POST', '/api/auth/login', {
    body: { username: 'owner1', password: 'Password123!' },
  });
  const editorLogin = await httpReq('POST', '/api/auth/login', {
    body: { username: 'editor1', password: 'Password123!' },
  });
  const viewerLogin = await httpReq('POST', '/api/auth/login', {
    body: { username: 'viewer1', password: 'Password123!' },
  });
  const outsiderLogin = await httpReq('POST', '/api/auth/login', {
    body: { username: 'outsider1', password: 'Password123!' },
  });

  // 5. /api/env restricted to admin only in VPS mode
  assert.equal((await httpReq('GET', '/api/env', { cookie: adminCookie })).status, 200);
  assert.equal((await httpReq('GET', '/api/env', { cookie: ownerLogin.cookie })).status, 403);
  assert.equal(
    (await httpReq('PUT', '/api/env', { cookie: ownerLogin.cookie, body: { OPENAI_API_KEY: 'sk-test' } })).status,
    403
  );
  assert.equal(
    (await httpReq('POST', '/api/env/test', { cookie: ownerLogin.cookie, body: { provider: 'openai' } })).status,
    403
  );
  ok('/api/env GET/PUT/test strictly restricted to admin (403 for members)');

  // 6. Project RBAC (owner / editor / viewer / outsider)
  const projRes = await httpReq('POST', '/api/projects/create', {
    cookie: ownerLogin.cookie,
    body: { name: 'RBAC Test Game', visibility: 'personal' },
  });
  assert.equal(projRes.status, 200);
  const pid = projRes.data.id;

  // Outsider denied read
  assert.equal(
    (await httpReq('GET', `/api/projects/${pid}/file?path=GDD.md`, { cookie: outsiderLogin.cookie })).status,
    403
  );

  // Owner adds editor and viewer
  assert.equal(
    (
      await httpReq('POST', `/api/projects/${pid}/members`, {
        cookie: ownerLogin.cookie,
        body: { username: 'editor1', role: 'editor' },
      })
    ).status,
    200
  );
  assert.equal(
    (
      await httpReq('POST', `/api/projects/${pid}/members`, {
        cookie: ownerLogin.cookie,
        body: { username: 'viewer1', role: 'viewer' },
      })
    ).status,
    200
  );

  // Viewer can read, cannot write or manage
  const viewerRead = await httpReq('GET', `/api/projects/${pid}/file?path=GDD.md`, {
    cookie: viewerLogin.cookie,
  });
  assert.equal(viewerRead.status, 200);
  assert.equal(
    (
      await httpReq('PUT', `/api/projects/${pid}/file`, {
        cookie: viewerLogin.cookie,
        body: { path: 'GDD.md', content: '# Hacked by viewer' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await httpReq('PUT', `/api/projects/${pid}/tasks`, {
        cookie: viewerLogin.cookie,
        body: { columns: [] },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await httpReq('PUT', `/api/projects/${pid}/visibility`, {
        cookie: viewerLogin.cookie,
        body: { visibility: 'team' },
      })
    ).status,
    403
  );
  assert.equal(
    (await httpReq('DELETE', `/api/projects/${pid}`, { cookie: viewerLogin.cookie })).status,
    403
  );
  ok('Viewer role enforced as read-only across write & manage endpoints');

  // Editor can write, cannot manage members/visibility or delete project
  const editorRead = await httpReq('GET', `/api/projects/${pid}/file?path=GDD.md`, {
    cookie: editorLogin.cookie,
  });
  assert.equal(editorRead.status, 200);
  assert.ok(editorRead.data.revision, 'File read returns revision hash');

  const editorWrite = await httpReq('PUT', `/api/projects/${pid}/file`, {
    cookie: editorLogin.cookie,
    body: {
      path: 'GDD.md',
      content: '# Updated by Editor\n',
      baseRevision: editorRead.data.revision,
    },
  });
  assert.equal(editorWrite.status, 200);
  assert.ok(editorWrite.data.revision);

  assert.equal(
    (
      await httpReq('PUT', `/api/projects/${pid}/visibility`, {
        cookie: editorLogin.cookie,
        body: { visibility: 'team' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await httpReq('POST', `/api/projects/${pid}/members`, {
        cookie: editorLogin.cookie,
        body: { username: 'outsider1', role: 'editor' },
      })
    ).status,
    403
  );
  assert.equal(
    (await httpReq('DELETE', `/api/projects/${pid}`, { cookie: editorLogin.cookie })).status,
    403
  );
  ok('Editor role allowed to write, blocked from visibility/members/delete');

  // 7. Revision conflict detection (409 Conflict on stale baseRevision)
  const ownerUpdate = await httpReq('PUT', `/api/projects/${pid}/file`, {
    cookie: ownerLogin.cookie,
    body: {
      path: 'GDD.md',
      content: '# Updated by Owner\n',
      baseRevision: editorWrite.data.revision,
    },
  });
  assert.equal(ownerUpdate.status, 200);

  const staleSave = await httpReq('PUT', `/api/projects/${pid}/file`, {
    cookie: editorLogin.cookie,
    body: {
      path: 'GDD.md',
      content: '# Stale Editor Overwrite\n',
      baseRevision: editorWrite.data.revision,
    },
  });
  assert.equal(staleSave.status, 409);
  assert.equal(staleSave.data.conflict, true);
  assert.equal(staleSave.data.currentRevision, ownerUpdate.data.revision);
  assert.equal(staleSave.data.currentContent, '# Updated by Owner\n');
  ok('Stale file save rejected with 409 Conflict and currentRevision/currentContent');

  // 8. VPS-disabled host routes return 403
  assert.equal((await httpReq('POST', '/api/shutdown', { cookie: adminCookie })).status, 403);
  assert.equal(
    (
      await httpReq('POST', `/api/projects/${pid}/run-cmd`, {
        cookie: ownerLogin.cookie,
        body: { command: 'echo hi' },
      })
    ).status,
    403
  );
  assert.equal(
    (await httpReq('POST', `/api/projects/${pid}/assets/import-download`, { cookie: ownerLogin.cookie })).status,
    403
  );
  ok('Dangerous host-OS routes blocked in VPS mode');

  // 9. Path traversal & symlink escape protection
  const projRoot = path.join(tmpRoot, 'safe-proj');
  const outsideFile = path.join(tmpRoot, 'secret.txt');
  await fs.mkdir(projRoot, { recursive: true });
  await fs.writeFile(outsideFile, 'top-secret', 'utf8');

  assert.throws(() => resolveSafePath(projRoot, '../secret.txt'), /escapes/i);
  try {
    const linkPath = path.join(projRoot, 'escape-link.txt');
    await fs.symlink(outsideFile, linkPath);
    assert.throws(() => resolveSafePath(projRoot, 'escape-link.txt'), /symlink|escapes/i);
    ok('Path traversal and symlink escape blocked by resolveSafePath');
  } catch (err) {
    if (err.code === 'EPERM' || err.code === 'EACCES') {
      ok('Path traversal blocked by resolveSafePath (OS symlink creation skipped without privilege)');
    } else {
      throw err;
    }
  }

  // 10. Owner can manage visibility and delete project
  assert.equal(
    (
      await httpReq('PUT', `/api/projects/${pid}/visibility`, {
        cookie: ownerLogin.cookie,
        body: { visibility: 'team' },
      })
    ).status,
    200
  );
  assert.equal(
    (await httpReq('DELETE', `/api/projects/${pid}`, { cookie: ownerLogin.cookie })).status,
    200
  );
  ok('Owner can update visibility and delete project');

  console.log(`\nAll ${passed} security & conflict integration tests passed.`);
} catch (err) {
  if (serverStderr) console.error('Server stderr:\n', serverStderr);
  throw err;
} finally {
  child.kill('SIGTERM');
  await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}
