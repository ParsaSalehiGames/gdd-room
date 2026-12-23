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
    AI_RATE_LIMIT_USER_PER_MIN: '3',
    AI_RATE_LIMIT_PROJECT_PER_MIN: '20',
    AI_MAX_CONVERSATIONS_PER_USER: '2',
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
  assert.equal(
    (
      await httpReq('POST', `/api/projects/${pid}/ai/chat`, {
        cookie: viewerLogin.cookie,
        body: { provider: 'gemini', messages: [{ role: 'user', content: 'Hello' }] },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await httpReq('POST', `/api/projects/${pid}/ai/conversations`, {
        cookie: viewerLogin.cookie,
        body: { provider: 'gemini', model: 'gemini-3.5-flash-lite', messages: [] },
      })
    ).status,
    403
  );
  ok('Viewer role enforced as read-only across write, manage, and AI endpoints');

  // 6b. AI payload validation & per-user rate limiting (400 then 429)
  const badAi = await httpReq('POST', `/api/projects/${pid}/ai/chat`, {
    cookie: editorLogin.cookie,
    body: { provider: 'not-a-provider', messages: [] },
  });
  assert.equal(badAi.status, 400);

  const badAi2 = await httpReq('POST', `/api/projects/${pid}/ai/chat`, {
    cookie: editorLogin.cookie,
    body: { provider: 'gemini', messages: [{ role: 'user', content: '' }] },
  });
  assert.equal(badAi2.status, 400);

  const badAi3 = await httpReq('POST', `/api/projects/${pid}/ai/chat`, {
    cookie: editorLogin.cookie,
    body: { provider: 'gemini', messages: [{ role: 'user', content: 'ok' }], contextPaths: new Array(25).fill('GDD.md') },
  });
  assert.equal(badAi3.status, 400);

  // 4th request within 1 min for editor1 hits AI_RATE_LIMIT_USER_PER_MIN=3 -> 429
  const rateLimitedAi = await httpReq('POST', `/api/projects/${pid}/ai/chat`, {
    cookie: editorLogin.cookie,
    body: { provider: 'gemini', messages: [{ role: 'user', content: 'rate limit test' }] },
  });
  assert.equal(rateLimitedAi.status, 429);
  ok('AI payload validation (400) and per-user rate limiting (429) enforced');

  // 6c. VPS AI conversation isolation between project members
  const ownerConv = await httpReq('POST', `/api/projects/${pid}/ai/conversations`, {
    cookie: ownerLogin.cookie,
    body: {
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      title: 'Owner Secret Thread',
      messages: [{ id: 'm1', role: 'user', content: 'Private design notes' }],
    },
  });
  assert.equal(ownerConv.status, 200);
  const editorConvs = await httpReq('GET', `/api/projects/${pid}/ai/conversations`, {
    cookie: editorLogin.cookie,
  });
  assert.equal(editorConvs.status, 200);
  assert.equal(editorConvs.data.length, 0);
  const editorSteal = await httpReq(
    'GET',
    `/api/projects/${pid}/ai/conversations/${ownerConv.data.id}`,
    { cookie: editorLogin.cookie }
  );
  assert.equal(editorSteal.status, 404);
  ok('VPS mode isolates private AI conversations per user');

  // 6d. AI conversation storage limits via HTTP (400 validation, 413 size, 409 max per user)
  const badTitleConv = await httpReq('POST', `/api/projects/${pid}/ai/conversations`, {
    cookie: ownerLogin.cookie,
    body: { provider: 'gemini', title: 'T'.repeat(120), messages: [] },
  });
  assert.equal(badTitleConv.status, 400);

  const badPatchConv = await httpReq(
    'PATCH',
    `/api/projects/${pid}/ai/conversations/${ownerConv.data.id}`,
    {
      cookie: ownerLogin.cookie,
      body: { title: 'T'.repeat(120) },
    }
  );
  assert.equal(badPatchConv.status, 400);

  const oversizedConv = await httpReq('POST', `/api/projects/${pid}/ai/conversations`, {
    cookie: ownerLogin.cookie,
    body: {
      provider: 'gemini',
      messages: Array.from({ length: 20 }, (_, i) => ({
        id: `b-${i}`,
        role: i % 2 === 0 ? 'user' : 'assistant',
        content: 'A'.repeat(30000),
      })),
    },
  });
  assert.equal(oversizedConv.status, 413);

  // Owner already has 1 conversation; 2nd succeeds, 3rd hits AI_MAX_CONVERSATIONS_PER_USER=2 -> 409
  const ownerConv2 = await httpReq('POST', `/api/projects/${pid}/ai/conversations`, {
    cookie: ownerLogin.cookie,
    body: { provider: 'gemini', title: 'Owner Thread 2', messages: [] },
  });
  assert.equal(ownerConv2.status, 200);

  const ownerConv3 = await httpReq('POST', `/api/projects/${pid}/ai/conversations`, {
    cookie: ownerLogin.cookie,
    body: { provider: 'gemini', title: 'Owner Thread 3', messages: [] },
  });
  assert.equal(ownerConv3.status, 409);

  // Editor has separate per-user quota and can still save their own thread
  const editorConv1 = await httpReq('POST', `/api/projects/${pid}/ai/conversations`, {
    cookie: editorLogin.cookie,
    body: { provider: 'gemini', title: 'Editor Thread 1', messages: [] },
  });
  assert.equal(editorConv1.status, 200);
  ok('AI conversation storage limits (400/413/409) enforced per user without partial writes');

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

  // 11. Corrupted studio.users.json fails closed (503) and NEVER bootstraps a new admin
  await fs.writeFile(path.join(dataDir, 'studio.users.json'), '{corrupted json!!!', 'utf8');
  const corruptMe = await httpReq('GET', '/api/auth/me');
  assert.equal(corruptMe.status, 503);
  assert.equal(corruptMe.data.code, 'USERS_STORE_CORRUPT');
  const corruptReg = await httpReq('POST', '/api/auth/register', {
    body: { username: 'attacker', password: 'Password123!', displayName: 'Attacker' },
  });
  assert.equal(corruptReg.status, 503);
  const corruptLogin = await httpReq('POST', '/api/auth/login', {
    body: { username: 'admin1', password: 'Password123!' },
  });
  assert.equal(corruptLogin.status, 503);
  ok('Corrupted studio.users.json fails closed (503) and refuses admin bootstrap');

  console.log(`\nAll ${passed} security & conflict integration tests passed.`);
} catch (err) {
  if (serverStderr) console.error('Server stderr:\n', serverStderr);
  throw err;
} finally {
  child.kill('SIGTERM');
  await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}
