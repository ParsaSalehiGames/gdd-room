import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import * as Y from 'yjs';

const PORT = 43000 + Math.floor(Math.random() * 10000);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const WS_URL = `ws://127.0.0.1:${PORT}`;
const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'gddroom-collab-'));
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
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error('Timed out waiting for isolated collab test server');
}

function connectWs(projectId, cookie) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_URL}/ws/projects/${encodeURIComponent(projectId)}`, {
      headers: cookie ? { Cookie: cookie } : {},
    });
    const queue = [];
    const waiters = [];

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      const idx = waiters.findIndex((w) => w.pred(msg));
      if (idx !== -1) {
        const w = waiters.splice(idx, 1)[0];
        clearTimeout(w.timer);
        w.resolve(msg);
      } else {
        queue.push(msg);
      }
    });

    const waitFor = (pred, timeoutMs = 4000, label = 'ws message') => {
      const existingIdx = queue.findIndex(pred);
      if (existingIdx !== -1) {
        return Promise.resolve(queue.splice(existingIdx, 1)[0]);
      }
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          const i = waiters.findIndex((w) => w.resolve === res);
          if (i !== -1) waiters.splice(i, 1);
          rej(new Error(`Timed out waiting for ${label}`));
        }, timeoutMs);
        waiters.push({ pred, resolve: res, timer });
      });
    };

    const send = (obj) => ws.send(JSON.stringify(obj));

    ws.once('open', () => resolve({ ws, waitFor, send, queue }));
    ws.once('unexpected-response', (_req, res) => {
      reject(Object.assign(new Error(`WS upgrade rejected (${res.statusCode})`), { statusCode: res.statusCode }));
    });
    ws.once('error', reject);
  });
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
    COLLAB_HEARTBEAT_MS: '1200',
    COLLAB_DOC_FLUSH_MS: '200',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let stderrBuf = '';
child.stderr.on('data', (d) => {
  stderrBuf += d.toString();
});

try {
  await waitForServer();

  // Bootstrap users: Parsa (admin/owner), Ali (editor), Sara (viewer), Reza (outsider/other project)
  const parsaReg = await httpReq('POST', '/api/auth/register', {
    body: { username: 'parsa', password: 'Password123!', displayName: 'Parsa' },
  });
  assert.equal(parsaReg.status, 200);
  const parsaCookie = parsaReg.cookie;

  for (const [u, dn] of [
    ['ali', 'Ali'],
    ['sara', 'Sara'],
    ['reza', 'Reza'],
  ]) {
    const r = await httpReq('POST', '/api/auth/register', {
      cookie: parsaCookie,
      body: { username: u, password: 'Password123!', displayName: dn },
    });
    assert.equal(r.status, 200);
  }

  const aliCookie = (await httpReq('POST', '/api/auth/login', { body: { username: 'ali', password: 'Password123!' } })).cookie;
  const saraCookie = (await httpReq('POST', '/api/auth/login', { body: { username: 'sara', password: 'Password123!' } })).cookie;
  const rezaCookie = (await httpReq('POST', '/api/auth/login', { body: { username: 'reza', password: 'Password123!' } })).cookie;

  // Create Project A (Parsa owner, Ali editor, Sara viewer) and Project B (Reza owner, personal)
  const projA = (
    await httpReq('POST', '/api/projects/create', {
      cookie: parsaCookie,
      body: { name: 'Alpha Dungeon', folderPath: 'alpha-dungeon', engine: 'Godot', visibility: 'personal' },
    })
  ).data;
  assert.ok(projA.id);

  await httpReq('POST', `/api/projects/${projA.id}/members`, {
    cookie: parsaCookie,
    body: { username: 'ali', role: 'editor' },
  });
  await httpReq('POST', `/api/projects/${projA.id}/members`, {
    cookie: parsaCookie,
    body: { username: 'sara', role: 'viewer' },
  });

  const projB = (
    await httpReq('POST', '/api/projects/create', {
      cookie: rezaCookie,
      body: { name: 'Secret Project B', folderPath: 'secret-b', engine: 'Unity', visibility: 'personal' },
    })
  ).data;
  assert.ok(projB.id);

  // =========================================================================
  // TEST 1: Two users join the same Project and see each other's presence
  // =========================================================================
  const wsParsa = await connectWs(projA.id, parsaCookie);
  const welcomeParsa = await wsParsa.waitFor((m) => m.type === 'welcome', 4000, 'parsa welcome');
  assert.equal(welcomeParsa.members.length, 1);

  const wsAli = await connectWs(projA.id, aliCookie);
  const welcomeAli = await wsAli.waitFor((m) => m.type === 'welcome', 4000, 'ali welcome');
  assert.equal(welcomeAli.members.length, 2);

  // Parsa updates presence to editing GDD
  wsParsa.send({
    type: 'presence:update',
    view: 'docs',
    mode: 'editing',
    itemId: 'GDD.md',
    itemTitle: 'GDD.md',
    field: 'editor',
    isTyping: true,
    cursor: { start: 10, end: 10, line: 2, col: 4 },
  });
  const stateForAli = await wsAli.waitFor(
    (m) => m.type === 'presence:state' && m.members.some((u) => u.displayName === 'Parsa' && u.mode === 'editing' && u.itemId === 'GDD.md'),
    4000,
    'ali sees parsa editing GDD'
  );
  const parsaPresence = stateForAli.members.find((u) => u.displayName === 'Parsa');
  assert.equal(parsaPresence.cursor.line, 2);
  assert.equal(parsaPresence.passwordHash, undefined, 'No sensitive fields exposed in presence');
  ok('1. Two users join same project and see live presence, view, editing status, and cursor');

  // =========================================================================
  // TEST 2: User 1 creates a Board Note -> User 2 receives it without refresh
  // =========================================================================
  const createRes = await httpReq('POST', `/api/projects/${projA.id}/board/items`, {
    cookie: parsaCookie,
    body: { type: 'note', title: 'Boss Arena Note', text: 'Phase 1\nPhase 2', color: '#f59e0b', x: 120, y: 150 },
  });
  assert.equal(createRes.status, 201);
  const noteId = createRes.data.item.id;
  assert.equal(createRes.data.item.authorName, 'Parsa');

  const syncCreate = await wsAli.waitFor(
    (m) => m.type === 'sync' && m.resource === 'board' && m.action === 'item:create' && m.payload?.item?.id === noteId,
    4000,
    'ali receives note creation'
  );
  assert.equal(syncCreate.payload.item.title, 'Boss Arena Note');
  ok('2. User 1 creates Board Note and User 2 receives real-time update without refresh');

  // =========================================================================
  // TEST 3: User 2 edits Note & adds Comment -> User 1 receives changes live
  // =========================================================================
  const patchRes = await httpReq('PATCH', `/api/projects/${projA.id}/board/items/${noteId}`, {
    cookie: aliCookie,
    body: { text: 'Phase 1\nPhase 2\nEnrage timer 90s', color: '#ec4899', pinned: true, x: 260, y: 300 },
  });
  assert.equal(patchRes.status, 200);
  assert.equal(patchRes.data.item.pinned, true);
  assert.equal(patchRes.data.item.updatedBy, 'Ali');

  const syncEdit = await wsParsa.waitFor(
    (m) => m.type === 'sync' && m.resource === 'board' && m.action === 'item:update' && m.payload?.item?.id === noteId,
    4000,
    'parsa receives note edit'
  );
  assert.equal(syncEdit.payload.item.color, '#ec4899');
  assert.equal(syncEdit.payload.item.pinned, true);

  // Verify pinned note stays locked in x/y/w/h until unpinned
  const lockedMoveRes = await httpReq('PATCH', `/api/projects/${projA.id}/board/items/${noteId}`, {
    cookie: aliCookie,
    body: { x: 999, y: 999, w: 500, h: 400 },
  });
  assert.equal(lockedMoveRes.status, 200);
  assert.equal(lockedMoveRes.data.item.x, 260, 'Pinned note x must remain locked');
  assert.equal(lockedMoveRes.data.item.y, 300, 'Pinned note y must remain locked');

  const commentRes = await httpReq('POST', `/api/projects/${projA.id}/board/items/${noteId}/comments`, {
    cookie: aliCookie,
    body: { text: 'Check audio cue before enrage!' },
  });
  assert.equal(commentRes.status, 201);
  const syncComment = await wsParsa.waitFor(
    (m) => m.type === 'sync' && m.resource === 'board' && m.action === 'comment:add' && m.payload?.itemId === noteId,
    4000,
    'parsa receives comment'
  );
  assert.equal(syncComment.payload.comment.authorName, 'Ali');
  ok('3. User 2 edits Board Note & adds comment; User 1 receives updates live');

  // =========================================================================
  // TEST 4: Disconnect, Reconnect & Heartbeat timeout removes offline users
  // =========================================================================
  wsAli.ws.close();
  const leaveState = await wsParsa.waitFor(
    (m) => m.type === 'presence:state' && !m.members.some((u) => u.displayName === 'Ali'),
    4000,
    'parsa sees ali offline'
  );
  assert.ok(leaveState.offlineMembers.some((u) => u.displayName === 'Ali'));

  // Reconnect Ali
  const wsAli2 = await connectWs(projA.id, aliCookie);
  await wsAli2.waitFor((m) => m.type === 'welcome', 4000, 'ali reconnect welcome');
  await wsParsa.waitFor(
    (m) => m.type === 'presence:state' && m.members.some((u) => u.displayName === 'Ali'),
    4000,
    'parsa sees ali back online'
  );

  // Verify ping/pong heartbeat works
  wsAli2.send({ type: 'ping' });
  const pong = await wsAli2.waitFor((m) => m.type === 'pong', 3000, 'heartbeat pong');
  assert.ok(typeof pong.ts === 'number');
  ok('4. Disconnect, reconnect, offline transition, and heartbeat handled cleanly');

  // =========================================================================
  // TEST 5: Project Isolation (Project A vs Project B)
  // =========================================================================
  const wsReza = await connectWs(projB.id, rezaCookie);
  const welcomeReza = await wsReza.waitFor((m) => m.type === 'welcome', 4000, 'reza welcome');
  assert.equal(welcomeReza.members.length, 1);
  assert.equal(welcomeReza.members[0].displayName, 'Reza');

  // Create a note in Project B -> Parsa & Ali in Project A must NOT see it
  const bNoteRes = await httpReq('POST', `/api/projects/${projB.id}/board/items`, {
    cookie: rezaCookie,
    body: { type: 'note', title: 'Top Secret B', text: 'Private to B' },
  });
  assert.equal(bNoteRes.status, 201);
  await new Promise((r) => setTimeout(r, 250));
  assert.ok(
    !wsParsa.queue.some((m) => m.projectId === projB.id || m.payload?.item?.title === 'Top Secret B'),
    'Project A must not receive Project B events'
  );
  wsReza.ws.close();
  ok('5. Project isolation verified: users in different projects never see each other data');

  // =========================================================================
  // TEST 6: Concurrent Document Editing (Yjs CRDT) with zero data loss
  // =========================================================================
  const docPath = 'GDD.md';
  await httpReq('PUT', `/api/projects/${projA.id}/file`, {
    cookie: parsaCookie,
    body: { path: docPath, content: '# Core GDD\n' },
  });

  wsParsa.send({ type: 'doc:join', path: docPath });
  wsAli2.send({ type: 'doc:join', path: docPath });

  const initParsa = await wsParsa.waitFor((m) => m.type === 'doc:init' && m.path === docPath, 4000, 'parsa doc init');
  const initAli = await wsAli2.waitFor((m) => m.type === 'doc:init' && m.path === docPath, 4000, 'ali doc init');

  const docParsa = new Y.Doc();
  const docAli = new Y.Doc();
  Y.applyUpdate(docParsa, new Uint8Array(Buffer.from(initParsa.update, 'base64')));
  Y.applyUpdate(docAli, new Uint8Array(Buffer.from(initAli.update, 'base64')));

  // Both users edit concurrently WITHOUT waiting for each other
  const updateParsa = await new Promise((resolve) => {
    docParsa.once('update', (u) => resolve(u));
    docParsa.getText('content').insert(docParsa.getText('content').length, '## Combat System (Parsa)\n');
  });
  const updateAli = await new Promise((resolve) => {
    docAli.once('update', (u) => resolve(u));
    docAli.getText('content').insert(0, '<!-- Version 0.3 -->\n');
  });

  wsParsa.send({ type: 'doc:update', path: docPath, update: Buffer.from(updateParsa).toString('base64') });
  wsAli2.send({ type: 'doc:update', path: docPath, update: Buffer.from(updateAli).toString('base64') });

  const parsaGetsAli = await wsParsa.waitFor((m) => m.type === 'doc:update' && m.path === docPath, 4000, 'parsa gets ali delta');
  const aliGetsParsa = await wsAli2.waitFor((m) => m.type === 'doc:update' && m.path === docPath, 4000, 'ali gets parsa delta');

  Y.applyUpdate(docParsa, new Uint8Array(Buffer.from(parsaGetsAli.update, 'base64')));
  Y.applyUpdate(docAli, new Uint8Array(Buffer.from(aliGetsParsa.update, 'base64')));

  const textParsa = docParsa.getText('content').toString();
  const textAli = docAli.getText('content').toString();
  assert.equal(textParsa, textAli, 'CRDT documents must converge identically');
  assert.ok(textParsa.includes('<!-- Version 0.3 -->'), 'Ali edit preserved');
  assert.ok(textParsa.includes('## Combat System (Parsa)'), 'Parsa edit preserved');
  assert.ok(textParsa.includes('# Core GDD'), 'Original content preserved');

  // Wait for debounced disk flush & verify persisted file on disk matches converged CRDT state
  await wsParsa.waitFor((m) => m.type === 'doc:saved' && m.path === docPath, 4000, 'doc flushed to disk');
  const diskFile = await httpReq('GET', `/api/projects/${projA.id}/file?path=${encodeURIComponent(docPath)}`, {
    cookie: parsaCookie,
  });
  assert.equal(diskFile.data.content, textParsa, 'Persisted disk content matches converged CRDT state');
  docParsa.destroy();
  docAli.destroy();
  ok('6. Concurrent CRDT document editing converges identically and persists without overwrite');

  // =========================================================================
  // TEST 7: Permissions for Board & Collaboration (Viewer vs Non-member)
  // =========================================================================
  // Non-member Reza rejected on WS upgrade (403)
  let rezaRejected = false;
  try {
    await connectWs(projA.id, rezaCookie);
  } catch (err) {
    rezaRejected = err.statusCode === 403;
  }
  assert.equal(rezaRejected, true, 'Non-member must be rejected with 403 on WS upgrade');

  // Unauthenticated WS upgrade rejected (401)
  let unauthRejected = false;
  try {
    await connectWs(projA.id, '');
  } catch (err) {
    unauthRejected = err.statusCode === 401;
  }
  assert.equal(unauthRejected, true, 'Unauthenticated WS upgrade must be rejected with 401');

  // Viewer Sara can connect & read, but cannot mutate board or send Yjs doc:update
  const wsSara = await connectWs(projA.id, saraCookie);
  const welcomeSara = await wsSara.waitFor((m) => m.type === 'welcome', 4000, 'sara viewer welcome');
  assert.equal(welcomeSara.canWrite, false);

  const saraCreate = await httpReq('POST', `/api/projects/${projA.id}/board/items`, {
    cookie: saraCookie,
    body: { type: 'note', title: 'Unauthorized Note', text: 'Should fail' },
  });
  assert.equal(saraCreate.status, 403);

  const saraComment = await httpReq('POST', `/api/projects/${projA.id}/board/items/${noteId}/comments`, {
    cookie: saraCookie,
    body: { text: 'Should fail' },
  });
  assert.equal(saraComment.status, 403);

  wsSara.send({ type: 'doc:join', path: docPath });
  await wsSara.waitFor((m) => m.type === 'doc:init' && m.path === docPath, 4000, 'sara doc init');
  wsSara.send({ type: 'doc:update', path: docPath, update: Buffer.from([0, 0]).toString('base64') });
  const saraErr = await wsSara.waitFor((m) => m.type === 'error' && m.code === 'FORBIDDEN', 4000, 'sara forbidden doc update');
  assert.equal(saraErr.code, 'FORBIDDEN');
  wsSara.ws.close();
  ok('7. Permissions enforced: 401 unauth, 403 non-member, viewer read-only on Board & CRDT');

  // =========================================================================
  // TEST 8: Concurrency & Load Test (12 simultaneous collaborators)
  // =========================================================================
  const LOAD_USERS = 12;
  const loadClients = [];
  for (let i = 0; i < LOAD_USERS; i += 1) {
    const c = await connectWs(projA.id, i % 2 === 0 ? parsaCookie : aliCookie);
    await c.waitFor((m) => m.type === 'welcome', 5000, `load client ${i} welcome`);
    loadClients.push(c);
  }

  // Fire 12 concurrent note creations simultaneously to verify per-project board write lock
  const createPromises = Array.from({ length: LOAD_USERS }, (_, idx) =>
    httpReq('POST', `/api/projects/${projA.id}/board/items`, {
      cookie: idx % 2 === 0 ? parsaCookie : aliCookie,
      body: { type: 'note', title: `Load Note ${idx}`, text: `Concurrent note #${idx}`, x: 50 + idx * 30, y: 50 },
    })
  );
  const results = await Promise.all(createPromises);
  assert.ok(results.every((r) => r.status === 201), 'All 12 concurrent note creations must succeed');

  const finalBoard = (await httpReq('GET', `/api/projects/${projA.id}/board`, { cookie: parsaCookie })).data;
  for (let idx = 0; idx < LOAD_USERS; idx += 1) {
    assert.ok(
      finalBoard.items.some((it) => it.title === `Load Note ${idx}`),
      `Load Note ${idx} must be persisted without race-condition loss`
    );
  }

  for (const c of loadClients) c.ws.terminate();
  wsParsa.ws.terminate();
  wsAli2.ws.terminate();
  ok(`8. Concurrency test passed: ${LOAD_USERS} simultaneous WS clients & 12 parallel board writes with zero data loss`);

  console.log(`\nAll ${passed} real-time collaboration & board notes tests passed.`);
} catch (err) {
  console.error('\n[FAIL] Collaboration test failed:', err);
  if (stderrBuf) console.error('Server stderr:\n', stderrBuf);
  process.exitCode = 1;
} finally {
  child.kill();
  await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  process.exit(process.exitCode || 0);
}
