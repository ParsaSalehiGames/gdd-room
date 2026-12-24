import express from 'express';
import path from 'node:path';
import { existsSync } from 'node:fs';
import * as sea from 'node:sea';
import { spawn } from 'node:child_process';
import { APP_ROOT, IS_SEA, getMaskedEnv, saveEnvKeys } from './env.mjs';
import {
  attachUserMiddleware,
  loginRateLimiter,
  getClientIp,
  hasAnyUsers,
  isRegistrationOpen,
  listPublicUsers,
  findUserByUsername,
  registerUser,
  authenticateUser,
  createSessionToken,
  setSessionCookie,
  clearSessionCookie,
} from './auth.mjs';
import {
  testProviderKey,
  listProviderModels,
  validateAiChatPayload,
  listAiConversations,
  getAiConversation,
  saveAiConversation,
  updateAiConversation,
  deleteAiConversation,
  runAiChat,
  runLocalCommand,
  generateNanoBananaImage,
  listConceptArt,
  getSyncState,
  getAntigravityStatus,
  runAntigravityCli,
  listAntigravityConversations,
  createAntigravityConversation,
  searchProjectFiles,
  importLatestDownloadImage,
  suggestGitCommitMessage,
} from './ai.mjs';
import {
  VPS_MODE,
  WORKSPACES_ROOT,
  getUserProjectRole,
  canUserAccessProject,
  canUserWriteProject,
  canUserManageProject,
  listProjects,
  findProjectById,
  getProjectDetails,
  registerExistingProject,
  createNewProject,
  updateProjectVisibility,
  addProjectMember,
  removeProjectMember,
  removeProject,
  getFileTree,
  readProjectFile,
  writeProjectFile,
  resolveSafePath,
  parseTaskBoard,
  serializeTaskBoard,
  parseIdeas,
  serializeIdeas,
  readProjectMeta,
  writeProjectMeta,
  readBalanceData,
  writeBalanceData,
  parseDevlog,
  serializeDevlog,
  quickLaunchProject,
  listAudioFiles,
  readDialogueData,
  writeDialogueData,
  readBoardData,
  writeBoardData,
  createBoardItem,
  updateBoardItem,
  deleteBoardItem,
  addBoardItemComment,
  deleteBoardItemComment,
  createBoardLink,
  deleteBoardLink,
  readPlaytestData,
  writePlaytestData,
  createSnapshot,
  listSnapshots,
  restoreSnapshot,
  trashAsset,
  listTrashedAssets,
  getTrashedAssetFilePath,
  restoreTrashedAsset,
  deleteTrashedAssetPermanently,
  getGitSummary,
  runGit,
  buildProjectTraceability,
  runProjectDoctor,
} from './project.mjs';
import fs from 'node:fs/promises';
import { attachCollabServer } from './collab.mjs';

const app = express();
const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || (VPS_MODE ? '0.0.0.0' : '127.0.0.1');

// Trusted proxy configuration: in VPS mode behind Caddy, trust 1 hop by default (configurable via TRUST_PROXY).
// In local mode, never trust arbitrary X-Forwarded-* headers.
const rawTrustProxy = process.env.TRUST_PROXY;
if (rawTrustProxy !== undefined && rawTrustProxy !== '') {
  if (rawTrustProxy === 'false' || rawTrustProxy === '0') app.set('trust proxy', false);
  else if (rawTrustProxy === 'true') app.set('trust proxy', true);
  else if (/^\d+$/.test(rawTrustProxy)) app.set('trust proxy', Number(rawTrustProxy));
  else app.set('trust proxy', rawTrustProxy);
} else {
  app.set('trust proxy', VPS_MODE ? 1 : false);
}

// Security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

app.use(express.json({ limit: '25mb' }));
app.use('/api', attachUserMiddleware);

const SERVER_API_VERSION = 6;

// Real-Time SSE + WebSocket Multi-User Sync
const projectSseClients = new Map();
let collabServer = null;

function broadcastProjectSync(projectId, resource, req, extra = null) {
  if (collabServer) {
    collabServer.broadcastSync(projectId, resource, req, extra);
  }
  const clients = projectSseClients.get(projectId);
  if (!clients || clients.size === 0) return;
  const payload = JSON.stringify({
    type: 'sync',
    resource,
    byUser: req?.user?.username || 'local',
    ts: Date.now(),
  });
  const chunk = `data: ${payload}\n\n`;
  for (const res of clients) {
    try {
      res.write(chunk);
    } catch {
      clients.delete(res);
    }
  }
}

function requireAuthIfVps(req, res, next) {
  if (VPS_MODE && !req.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  next();
}

function requireAdminIfVps(req, res, next) {
  if (VPS_MODE) {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Admin privileges required' });
    }
  }
  next();
}

// Health
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    name: 'GDD Room',
    version: '0.3.2',
    apiVersion: SERVER_API_VERSION,
    isSea: IS_SEA,
    vpsMode: VPS_MODE,
    workspacesRoot: Boolean(WORKSPACES_ROOT),
  });
});

app.post('/api/shutdown', (_req, res) => {
  if (VPS_MODE) {
    return res.status(403).json({ error: 'Disabled in VPS mode for security' });
  }
  res.json({ ok: true });
  setTimeout(() => process.exit(0), 100);
});

function sendAuthError(res, err, fallbackStatus = 400) {
  if (err?.code === 'USERS_STORE_CORRUPT' || err?.status === 503) {
    return res.status(503).json({ error: err.message, code: 'USERS_STORE_CORRUPT' });
  }
  return res.status(fallbackStatus).json({ error: err.message });
}

// Multi-User Auth
app.get('/api/auth/me', async (req, res) => {
  try {
    if (req.usersStoreError) throw req.usersStoreError;
    const hasUsers = await hasAnyUsers();
    const registrationOpen = await isRegistrationOpen(req.user);
    res.json({
      vpsMode: VPS_MODE,
      required: VPS_MODE,
      user: req.user || null,
      hasUsers,
      registrationOpen,
    });
  } catch (err) {
    sendAuthError(res, err, 500);
  }
});

app.post('/api/auth/register', loginRateLimiter, async (req, res) => {
  try {
    if (req.usersStoreError) throw req.usersStoreError;
    if (!(await isRegistrationOpen(req.user))) {
      return res
        .status(403)
        .json({ error: 'Public registration is disabled. Ask a studio admin to create an account.' });
    }
    const { username, password, displayName } = req.body || {};
    const user = await registerUser({ username, password, displayName });
    if (!req.user) {
      const token = await createSessionToken(user.id);
      setSessionCookie(req, res, token);
    }
    res.json({ user });
  } catch (err) {
    sendAuthError(res, err, 400);
  }
});

app.post('/api/auth/login', loginRateLimiter, async (req, res) => {
  try {
    if (req.usersStoreError) throw req.usersStoreError;
    const { username, password } = req.body || {};
    const user = await authenticateUser({ username, password });
    if (!user) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }
    const token = await createSessionToken(user.id);
    setSessionCookie(req, res, token);
    res.json({ user });
  } catch (err) {
    sendAuthError(res, err, 400);
  }
});

app.post('/api/auth/logout', (req, res) => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get('/api/auth/users', requireAuthIfVps, async (req, res) => {
  try {
    if (req.usersStoreError) throw req.usersStoreError;
    res.json(await listPublicUsers());
  } catch (err) {
    sendAuthError(res, err, 500);
  }
});

// Local .env settings (Admin-only in VPS mode)
app.get('/api/env', requireAdminIfVps, async (_req, res) => {
  try {
    res.json(await getMaskedEnv());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/env', requireAdminIfVps, async (req, res) => {
  try {
    const updated = await saveEnvKeys(req.body || {});
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/env/test', requireAdminIfVps, async (req, res) => {
  try {
    const provider = String(req.body?.provider || '');
    res.json(await testProviderKey(provider));
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// Projects CRUD
app.get('/api/projects', requireAuthIfVps, async (req, res) => {
  try {
    res.json(await listProjects(req.user, VPS_MODE));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/open', requireAuthIfVps, async (req, res) => {
  try {
    const project = await registerExistingProject({
      ...(req.body || {}),
      owner: req.user || null,
    });
    res.json(project);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/projects/create', requireAuthIfVps, async (req, res) => {
  try {
    const project = await createNewProject({
      ...(req.body || {}),
      owner: req.user || null,
    });
    res.json(project);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/projects/:id', requireAuthIfVps, async (req, res) => {
  try {
    const project = await findProjectById(req.params.id);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    if (!canUserManageProject(project, req.user, VPS_MODE)) {
      return res.status(403).json({ error: 'Only project owners or admins can remove a project' });
    }
    res.json(await removeProject(req.params.id));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Helper middleware to resolve active project and enforce RBAC
async function requireProject(req, res, next) {
  if (VPS_MODE && !req.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const project = await findProjectById(req.params.id);
  if (!project) return res.status(404).json({ error: 'Project not found' });
  if (!canUserAccessProject(project, req.user, VPS_MODE)) {
    return res.status(403).json({ error: 'Access denied to this project' });
  }
  req.project = project;
  req.projectRole = getUserProjectRole(project, req.user, VPS_MODE);
  next();
}

function requireProjectWrite(req, res, next) {
  if (!canUserWriteProject(req.project, req.user, VPS_MODE)) {
    return res.status(403).json({ error: 'Write access required (viewer role is read-only)' });
  }
  next();
}

function requireProjectManage(req, res, next) {
  if (!canUserManageProject(req.project, req.user, VPS_MODE)) {
    return res.status(403).json({ error: 'Project owner or admin privileges required' });
  }
  next();
}

// Role-based AI access policy: viewers cannot consume paid AI resources by default
function requireAiPermission(req, res, next) {
  const allowViewerAi = String(process.env.ALLOW_VIEWER_AI || 'false').toLowerCase() === 'true';
  if (!allowViewerAi && !canUserWriteProject(req.project, req.user, VPS_MODE)) {
    return res.status(403).json({
      error: 'AI access requires editor or owner permissions (viewer accounts cannot invoke AI providers).',
    });
  }
  next();
}

// Per-user and per-project AI rate limiter
const AI_RATE_WINDOW_MS = 60 * 1000;
const AI_USER_MAX_PER_MIN = Math.max(1, Number(process.env.AI_RATE_LIMIT_USER_PER_MIN) || 20);
const AI_PROJECT_MAX_PER_MIN = Math.max(1, Number(process.env.AI_RATE_LIMIT_PROJECT_PER_MIN) || 40);
const aiUserBuckets = new Map();
const aiProjectBuckets = new Map();

function checkRateBucket(map, key, limit, now) {
  if (map.size > 1000) {
    for (const [k, b] of map.entries()) {
      if (now > b.resetAt) map.delete(k);
    }
  }
  let bucket = map.get(key);
  if (!bucket || now > bucket.resetAt) {
    bucket = { count: 0, resetAt: now + AI_RATE_WINDOW_MS };
    map.set(key, bucket);
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    return Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  }
  return 0;
}

function aiRateLimiter(req, res, next) {
  const now = Date.now();
  const userKey = req.user?.id || `ip:${getClientIp(req)}`;
  const projKey = req.project?.id || req.params.id || 'global';
  const userRetry = checkRateBucket(aiUserBuckets, userKey, AI_USER_MAX_PER_MIN, now);
  if (userRetry > 0) {
    res.setHeader('Retry-After', String(userRetry));
    return res.status(429).json({
      error: `AI user rate limit exceeded (${AI_USER_MAX_PER_MIN}/min). Retry in ${userRetry}s.`,
    });
  }
  const projRetry = checkRateBucket(aiProjectBuckets, projKey, AI_PROJECT_MAX_PER_MIN, now);
  if (projRetry > 0) {
    res.setHeader('Retry-After', String(projRetry));
    return res.status(429).json({
      error: `AI project rate limit exceeded (${AI_PROJECT_MAX_PER_MIN}/min). Retry in ${projRetry}s.`,
    });
  }
  next();
}

function getAiUserScope(req) {
  if (VPS_MODE && req.user?.id) {
    return `user-${req.user.id}`;
  }
  return 'local';
}

// Project Visibility & Team Members
app.put('/api/projects/:id/visibility', requireProject, requireProjectManage, async (req, res) => {
  try {
    const visibility = String(req.body?.visibility || '');
    const updated = await updateProjectVisibility(req.project.id, visibility);
    broadcastProjectSync(req.project.id, 'meta', req);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/projects/:id/members', requireProject, requireProjectManage, async (req, res) => {
  try {
    const username = String(req.body?.username || '').trim();
    const role = String(req.body?.role || 'editor');
    if (!username) return res.status(400).json({ error: 'username is required' });
    const targetUser = await findUserByUsername(username);
    if (!targetUser) return res.status(404).json({ error: `User "${username}" not found` });
    const updated = await addProjectMember(req.project.id, {
      userId: targetUser.id,
      username: targetUser.username,
      role,
    });
    broadcastProjectSync(req.project.id, 'meta', req);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/projects/:id/members/:userId', requireProject, requireProjectManage, async (req, res) => {
  try {
    const updated = await removeProjectMember(req.project.id, req.params.userId);
    broadcastProjectSync(req.project.id, 'meta', req);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Real-Time SSE Multi-User Sync stream
app.get('/api/projects/:id/events', requireProject, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const projectId = req.project.id;
  if (!projectSseClients.has(projectId)) {
    projectSseClients.set(projectId, new Set());
  }
  const clients = projectSseClients.get(projectId);
  clients.add(res);

  res.write(`event: connected\ndata: ${JSON.stringify({ projectId, ts: Date.now() })}\n\n`);

  const heartbeat = setInterval(() => {
    try {
      res.write(': heartbeat\n\n');
    } catch {
      clearInterval(heartbeat);
      clients.delete(res);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(res);
    if (clients.size === 0) {
      projectSseClients.delete(projectId);
    }
  });
});

// Current online/recently-offline presence snapshot for a project
app.get('/api/projects/:id/presence', requireProject, (req, res) => {
  const snapshot = collabServer
    ? collabServer.getProjectPresence(req.project.id)
    : { members: [], offlineMembers: [] };
  res.json(snapshot);
});

app.get('/api/projects/:id/summary', requireProject, async (req, res) => {
  try {
    res.json(await getProjectDetails(req.project));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id/traceability', requireProject, async (req, res) => {
  try {
    res.json(await buildProjectTraceability(req.project.folderPath));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id/doctor', requireProject, async (req, res) => {
  try {
    res.json(await runProjectDoctor(req.project.folderPath));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id/tree', requireProject, async (req, res) => {
  try {
    const tree = await getFileTree(req.project.folderPath);
    res.json(tree);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id/file', requireProject, async (req, res) => {
  try {
    const relPath = String(req.query.path || '');
    if (!relPath) return res.status(400).json({ error: 'Query param "path" is required' });
    res.json(await readProjectFile(req.project.folderPath, relPath));
  } catch (err) {
    res.status(err.code === 'ENOENT' ? 404 : 400).json({ error: err.message });
  }
});

app.put('/api/projects/:id/file', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const { path: relPath, content, baseRevision } = req.body || {};
    if (!relPath || typeof content !== 'string') {
      return res.status(400).json({ error: 'Fields "path" and "content" are required' });
    }
    const result = await writeProjectFile(req.project.folderPath, relPath, content, { baseRevision });
    if (collabServer) {
      collabServer.syncExternalFileWrite(
        req.project.id,
        relPath,
        content,
        result.revision,
        req.user?.displayName || req.user?.username || 'local'
      );
    }
    broadcastProjectSync(req.project.id, 'files', req, { path: relPath });
    res.json(result);
  } catch (err) {
    if (err.code === 'CONFLICT') {
      return res.status(409).json({
        error: err.message,
        conflict: true,
        currentRevision: err.currentRevision,
        currentContent: err.currentContent,
      });
    }
    res.status(400).json({ error: err.message });
  }
});

// Kanban TASK_BOARD.md endpoints
app.get('/api/projects/:id/tasks', requireProject, async (req, res) => {
  try {
    let content = '';
    try {
      const file = await readProjectFile(req.project.folderPath, 'TASK_BOARD.md');
      content = file.content;
    } catch {
      content = '';
    }
    res.json(parseTaskBoard(content));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/projects/:id/tasks', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const markdown = serializeTaskBoard(req.body || { columns: [] });
    await writeProjectFile(req.project.folderPath, 'TASK_BOARD.md', markdown);
    broadcastProjectSync(req.project.id, 'tasks', req);
    res.json({ saved: true, board: parseTaskBoard(markdown) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Project Meta (custom categories, cover image)
app.get('/api/projects/:id/meta', requireProject, async (req, res) => {
  try {
    res.json(await readProjectMeta(req.project.folderPath));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/projects/:id/meta', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const updated = await writeProjectMeta(req.project.folderPath, req.body || {});
    broadcastProjectSync(req.project.id, 'meta', req);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Quick Launch (Explorer, VS Code, Engine)
app.post('/api/projects/:id/launch', requireProject, requireProjectWrite, async (req, res) => {
  if (VPS_MODE) {
    return res.status(403).json({ error: 'Disabled in VPS mode for security' });
  }
  try {
    const target = String(req.body?.target || 'explorer');
    res.json(await quickLaunchProject(req.project.folderPath, target));
  } catch (err) {
    res.status(400).json({ ok: false, message: err.message });
  }
});

// Balance Sheet (BALANCE.json)
app.get('/api/projects/:id/balance', requireProject, async (req, res) => {
  try {
    res.json(await readBalanceData(req.project.folderPath));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/projects/:id/balance', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const saved = await writeBalanceData(req.project.folderPath, req.body || {});
    broadcastProjectSync(req.project.id, 'balance', req);
    res.json(saved);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Devlog Timeline (DEVLOG.md)
app.get('/api/projects/:id/devlog', requireProject, async (req, res) => {
  try {
    let content = '';
    try {
      const f = await readProjectFile(req.project.folderPath, 'DEVLOG.md');
      content = f.content;
    } catch {
      content = '';
    }
    res.json(parseDevlog(content));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/projects/:id/devlog', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const list = Array.isArray(req.body) ? req.body : [];
    const md = serializeDevlog(list);
    await writeProjectFile(req.project.folderPath, 'DEVLOG.md', md);
    broadcastProjectSync(req.project.id, 'devlog', req);
    res.json({ saved: true, entries: parseDevlog(md) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// SFX & Foley Bank
app.get('/api/projects/:id/sfx', requireProject, async (req, res) => {
  try {
    res.json(await listAudioFiles(req.project.folderPath));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/sfx/upload', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const { filename, dataUrl } = req.body || {};
    if (!filename || typeof dataUrl !== 'string') {
      return res.status(400).json({ error: 'filename and dataUrl are required' });
    }
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return res.status(400).json({ error: 'Invalid audio data URL' });
    const base64 = dataUrl.slice(commaIdx + 1);
    const safeName =
      String(filename)
        .replace(/[^a-zA-Z0-9._-]/g, '-')
        .replace(/^-+/, '')
        .slice(0, 80) || `sfx-${Date.now()}.wav`;
    const relPath = `assets/audio/sfx/${safeName}`;
    const full = resolveSafePath(req.project.folderPath, relPath);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, Buffer.from(base64, 'base64'));
    broadcastProjectSync(req.project.id, 'files', req);
    res.json({ path: relPath, saved: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Dialogue & Quest Node Graph (DIALOGUE.json)
app.get('/api/projects/:id/dialogue', requireProject, async (req, res) => {
  try {
    res.json(await readDialogueData(req.project.folderPath));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/projects/:id/dialogue', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const saved = await writeDialogueData(req.project.folderPath, req.body || {});
    broadcastProjectSync(req.project.id, 'dialogue', req);
    res.json(saved);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2D Level Sketchpad & Free Moodboard (BOARD.json)
function getRequestActor(req) {
  if (req.user) {
    return {
      id: req.user.id,
      name: req.user.displayName || req.user.username,
      username: req.user.username,
    };
  }
  return { id: 'local', name: 'Local User', username: 'local' };
}

app.get('/api/projects/:id/board', requireProject, async (req, res) => {
  try {
    res.json(await readBoardData(req.project.folderPath));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/projects/:id/board', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const saved = await writeBoardData(req.project.folderPath, req.body || {});
    broadcastProjectSync(req.project.id, 'board', req, {
      action: 'board:replace',
      payload: { board: saved },
    });
    res.json(saved);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/board/items', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const result = await createBoardItem(req.project.folderPath, req.body || {}, getRequestActor(req));
    broadcastProjectSync(req.project.id, 'board', req, {
      action: 'item:create',
      payload: { item: result.item },
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/projects/:id/board/items/:itemId', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const result = await updateBoardItem(
      req.project.folderPath,
      req.params.itemId,
      req.body || {},
      getRequestActor(req)
    );
    broadcastProjectSync(req.project.id, 'board', req, {
      action: 'item:update',
      payload: { item: result.item },
    });
    res.json(result);
  } catch (err) {
    res.status(err.code === 'ENOENT' ? 404 : 400).json({ error: err.message });
  }
});

app.delete('/api/projects/:id/board/items/:itemId', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const result = await deleteBoardItem(req.project.folderPath, req.params.itemId);
    broadcastProjectSync(req.project.id, 'board', req, {
      action: 'item:delete',
      payload: { itemId: result.itemId },
    });
    res.json(result);
  } catch (err) {
    res.status(err.code === 'ENOENT' ? 404 : 400).json({ error: err.message });
  }
});

app.post('/api/projects/:id/board/items/:itemId/comments', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const result = await addBoardItemComment(
      req.project.folderPath,
      req.params.itemId,
      req.body?.text,
      getRequestActor(req)
    );
    broadcastProjectSync(req.project.id, 'board', req, {
      action: 'comment:add',
      payload: { itemId: req.params.itemId, comment: result.comment, item: result.item },
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(err.code === 'ENOENT' ? 404 : 400).json({ error: err.message });
  }
});

app.delete(
  '/api/projects/:id/board/items/:itemId/comments/:commentId',
  requireProject,
  requireProjectWrite,
  async (req, res) => {
    try {
      const canManage = canUserManageProject(req.project, req.user, VPS_MODE);
      const result = await deleteBoardItemComment(
        req.project.folderPath,
        req.params.itemId,
        req.params.commentId,
        getRequestActor(req),
        canManage
      );
      broadcastProjectSync(req.project.id, 'board', req, {
        action: 'comment:delete',
        payload: { itemId: req.params.itemId, commentId: req.params.commentId, item: result.item },
      });
      res.json(result);
    } catch (err) {
      const status = err.status || (err.code === 'ENOENT' ? 404 : 400);
      res.status(status).json({ error: err.message });
    }
  }
);

app.post('/api/projects/:id/board/links', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const result = await createBoardLink(req.project.folderPath, req.body || {});
    broadcastProjectSync(req.project.id, 'board', req, {
      action: 'link:create',
      payload: { link: result.link },
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/projects/:id/board/links/:linkId', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const result = await deleteBoardLink(req.project.folderPath, req.params.linkId);
    broadcastProjectSync(req.project.id, 'board', req, {
      action: 'link:delete',
      payload: { linkId: result.linkId },
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Playtest, Bug Tracker & Dev Timer (PLAYTEST.json)
app.get('/api/projects/:id/playtest', requireProject, async (req, res) => {
  try {
    res.json(await readPlaytestData(req.project.folderPath));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/projects/:id/playtest', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const saved = await writePlaytestData(req.project.folderPath, req.body || {});
    broadcastProjectSync(req.project.id, 'playtest', req);
    res.json(saved);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Idea Vault IDEAS.md endpoints
app.get('/api/projects/:id/ideas', requireProject, async (req, res) => {
  try {
    let content = '';
    try {
      const file = await readProjectFile(req.project.folderPath, 'IDEAS.md');
      content = file.content;
    } catch {
      content = '';
    }
    res.json(parseIdeas(content));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/projects/:id/ideas', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const list = Array.isArray(req.body) ? req.body : [];
    const markdown = serializeIdeas(list);
    await writeProjectFile(req.project.folderPath, 'IDEAS.md', markdown);
    broadcastProjectSync(req.project.id, 'ideas', req);
    res.json({ saved: true, ideas: parseIdeas(markdown) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Git & GitHub endpoints
app.get('/api/projects/:id/git', requireProject, async (req, res) => {
  try {
    res.json(await getGitSummary(req.project.folderPath));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/git/init', requireProject, requireProjectWrite, async (req, res) => {
  const result = await runGit(req.project.folderPath, ['init']);
  res.json({ ...result, git: await getGitSummary(req.project.folderPath) });
});

app.post('/api/projects/:id/git/remote', requireProject, requireProjectWrite, async (req, res) => {
  const url = String(req.body?.url || '').trim();
  if (!url) return res.status(400).json({ error: 'Remote URL is required' });
  const existing = await runGit(req.project.folderPath, ['remote', 'get-url', 'origin']);
  const result = existing.ok
    ? await runGit(req.project.folderPath, ['remote', 'set-url', 'origin', url])
    : await runGit(req.project.folderPath, ['remote', 'add', 'origin', url]);
  res.json({ ...result, git: await getGitSummary(req.project.folderPath) });
});

app.post('/api/projects/:id/git/commit', requireProject, requireProjectWrite, async (req, res) => {
  const message = String(req.body?.message || '').trim();
  if (!message) return res.status(400).json({ error: 'Commit message is required' });
  const addRes = await runGit(req.project.folderPath, ['add', '-A']);
  if (!addRes.ok) {
    return res.status(400).json({ ...addRes, git: await getGitSummary(req.project.folderPath) });
  }
  const commitRes = await runGit(req.project.folderPath, ['commit', '-m', message]);
  res.json({ ...commitRes, git: await getGitSummary(req.project.folderPath) });
});

app.post('/api/projects/:id/git/suggest-commit', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const git = await getGitSummary(req.project.folderPath);
    const diffStat = await runGit(req.project.folderPath, ['diff', '--stat']);
    const suggestion = await suggestGitCommitMessage(req.project.folderPath, git, diffStat.stdout || '');
    res.json(suggestion);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/git/pull', requireProject, requireProjectWrite, async (req, res) => {
  const result = await runGit(req.project.folderPath, ['pull']);
  res.json({ ...result, git: await getGitSummary(req.project.folderPath) });
});

app.post('/api/projects/:id/git/push', requireProject, requireProjectWrite, async (req, res) => {
  const git = await getGitSummary(req.project.folderPath);
  const args = git.branch ? ['push', '-u', 'origin', git.branch] : ['push'];
  const result = await runGit(req.project.folderPath, args);
  res.json({ ...result, git: await getGitSummary(req.project.folderPath) });
});

app.post('/api/projects/:id/git/branch', requireProject, requireProjectWrite, async (req, res) => {
  const { name, create } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Branch name is required' });
  const args = create ? ['checkout', '-b', String(name).trim()] : ['checkout', String(name).trim()];
  const result = await runGit(req.project.folderPath, args);
  res.json({ ...result, git: await getGitSummary(req.project.folderPath) });
});

// Dynamic AI model discovery (never exposes API keys)
app.get('/api/ai/models', requireAuthIfVps, async (req, res) => {
  try {
    const provider = String(req.query.provider || 'gemini');
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    res.json(await listProviderModels(provider, { forceRefresh }));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Persistent AI Conversations (isolated per user in VPS mode)
app.get('/api/projects/:id/ai/conversations', requireProject, async (req, res) => {
  try {
    res.json(await listAiConversations(req.project.folderPath, getAiUserScope(req)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id/ai/conversations/:convId', requireProject, async (req, res) => {
  try {
    res.json(
      await getAiConversation(req.project.folderPath, getAiUserScope(req), req.params.convId)
    );
  } catch (err) {
    res.status(err.code === 'ENOENT' ? 404 : 400).json({ error: err.message });
  }
});

app.post('/api/projects/:id/ai/conversations', requireProject, requireAiPermission, async (req, res) => {
  try {
    res.json(await saveAiConversation(req.project.folderPath, getAiUserScope(req), req.body || {}));
  } catch (err) {
    const status = typeof err.status === 'number' ? err.status : 400;
    res.status(status).json({ error: err.message });
  }
});

app.patch('/api/projects/:id/ai/conversations/:convId', requireProject, requireAiPermission, async (req, res) => {
  try {
    res.json(
      await updateAiConversation(
        req.project.folderPath,
        getAiUserScope(req),
        req.params.convId,
        req.body || {}
      )
    );
  } catch (err) {
    const status = err.code === 'ENOENT' ? 404 : typeof err.status === 'number' ? err.status : 400;
    res.status(status).json({ error: err.message });
  }
});

app.delete('/api/projects/:id/ai/conversations/:convId', requireProject, requireAiPermission, async (req, res) => {
  try {
    res.json(
      await deleteAiConversation(req.project.folderPath, getAiUserScope(req), req.params.convId)
    );
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// AI Chat & Local Command Runner
app.post('/api/projects/:id/ai/chat', requireProject, requireAiPermission, aiRateLimiter, async (req, res) => {
  try {
    const validationError = validateAiChatPayload(req.body);
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }
    const { provider, model, messages, contextPaths, rolePrompt } = req.body;
    const result = await runAiChat({
      provider,
      model,
      messages,
      contextPaths,
      rolePrompt,
      project: req.project,
    });
    res.json(result);
  } catch (err) {
    const msg = err?.message || 'AI request failed';
    const isTimeout = /timed out/i.test(msg);
    res.status(isTimeout ? 504 : 400).json({ error: msg });
  }
});

// Snapshot & Rollback for safe AI edits
app.get('/api/projects/:id/snapshots', requireProject, async (req, res) => {
  try {
    res.json(await listSnapshots(req.project.folderPath));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/ai/apply-edit', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const { path: relPath, content, label, baseRevision } = req.body || {};
    if (!relPath || typeof content !== 'string') {
      return res.status(400).json({ error: 'Fields "path" and "content" are required' });
    }
    if (typeof baseRevision === 'string' && baseRevision.trim()) {
      const current = await readProjectFile(req.project.folderPath, relPath).catch(() => null);
      if (current && current.revision !== baseRevision.trim()) {
        return res.status(409).json({
          error: 'File changed on disk before AI edit was applied (revision conflict)',
          conflict: true,
          currentRevision: current.revision,
          currentContent: current.content,
        });
      }
    }
    const snapshot = await createSnapshot(req.project.folderPath, relPath, content, label || 'AI Edit');
    const result = await writeProjectFile(req.project.folderPath, relPath, content);
    broadcastProjectSync(req.project.id, 'files', req);
    res.json({ ...result, snapshot });
  } catch (err) {
    if (err.code === 'CONFLICT') {
      return res.status(409).json({
        error: err.message,
        conflict: true,
        currentRevision: err.currentRevision,
        currentContent: err.currentContent,
      });
    }
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/projects/:id/snapshots/:snapId/restore', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const result = await restoreSnapshot(req.project.folderPath, req.params.snapId);
    broadcastProjectSync(req.project.id, 'files', req);
    res.json(result);
  } catch (err) {
    res.status(err.code === 'ENOENT' ? 404 : 400).json({ error: err.message });
  }
});

app.post('/api/projects/:id/run-cmd', requireProject, requireProjectWrite, async (req, res) => {
  if (VPS_MODE) {
    return res.status(403).json({ error: 'Disabled in VPS mode for security' });
  }
  try {
    const { command } = req.body || {};
    const result = await runLocalCommand(req.project.folderPath, command);
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, exitCode: 1, stdout: '', stderr: err.message });
  }
});

// Nano Banana Concept Art (Step 3)
app.post('/api/projects/:id/ai/image', requireProject, requireProjectWrite, aiRateLimiter, async (req, res) => {
  try {
    const { prompt, model, style, referencePaths } = req.body || {};
    const result = await generateNanoBananaImage({
      rootPath: req.project.folderPath,
      prompt,
      model,
      style,
      referencePaths,
    });
    broadcastProjectSync(req.project.id, 'files', req);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/projects/:id/assets/import-download', requireProject, requireProjectWrite, async (req, res) => {
  if (VPS_MODE) {
    return res.status(403).json({ error: 'Disabled in VPS mode for security' });
  }
  try {
    const result = await importLatestDownloadImage(req.project.folderPath);
    broadcastProjectSync(req.project.id, 'files', req);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

const ALLOWED_WEB_APPS = {
  gemini: 'https://gemini.google.com/app',
  aistudio: 'https://aistudio.google.com',
  chatgpt: 'https://chatgpt.com',
};

app.post('/api/open-web-app', (req, res) => {
  if (VPS_MODE) {
    return res.status(403).json({ error: 'Disabled in VPS mode for security' });
  }
  const target = String(req.body?.target || 'gemini');
  const url = ALLOWED_WEB_APPS[target];
  if (!url) return res.status(400).json({ error: 'Unsupported web app target' });
  openAppWindow(url);
  res.json({ ok: true, url });
});

app.get('/api/projects/:id/assets', requireProject, async (req, res) => {
  try {
    res.json(await listConceptArt(req.project.folderPath));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id/asset-file', requireProject, async (req, res) => {
  try {
    const relPath = String(req.query.path || '');
    if (!relPath) return res.status(400).json({ error: 'path is required' });
    const full = resolveSafePath(req.project.folderPath, relPath);
    res.sendFile(full);
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

app.post('/api/projects/:id/assets/upload', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const { filename, dataUrl } = req.body || {};
    if (!filename || typeof dataUrl !== 'string') {
      return res.status(400).json({ error: 'filename and dataUrl are required' });
    }
    const match = dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (!match) return res.status(400).json({ error: 'Invalid image data URL' });
    const safeName = String(filename)
      .replace(/[^a-zA-Z0-9._-]/g, '-')
      .replace(/^-+/, '')
      .slice(0, 80) || `image-${Date.now()}.png`;
    const relPath = `assets/concept-art/${Date.now()}-${safeName}`;
    const full = resolveSafePath(req.project.folderPath, relPath);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, Buffer.from(match[2], 'base64'));
    broadcastProjectSync(req.project.id, 'files', req);
    res.json({ path: relPath, saved: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/projects/:id/assets', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const relPath = String(req.query.path || '');
    if (!relPath) return res.status(400).json({ error: 'path is required' });
    const category = String(req.query.category || '');
    const trashItem = await trashAsset(req.project.folderPath, relPath, category);
    broadcastProjectSync(req.project.id, 'files', req);
    res.json({ deleted: true, path: relPath, trashItem });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/projects/:id/assets/trash', requireProject, async (req, res) => {
  try {
    res.json(await listTrashedAssets(req.project.folderPath));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id/assets/trash/:trashId/file', requireProject, async (req, res) => {
  try {
    const full = await getTrashedAssetFilePath(req.project.folderPath, req.params.trashId);
    res.sendFile(full);
  } catch (err) {
    res.status(err.code === 'ENOENT' ? 404 : 400).json({ error: err.message });
  }
});

app.post('/api/projects/:id/assets/trash/:trashId/restore', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const result = await restoreTrashedAsset(req.project.folderPath, req.params.trashId);
    broadcastProjectSync(req.project.id, 'files', req);
    res.json(result);
  } catch (err) {
    res.status(err.code === 'ENOENT' ? 404 : 400).json({ error: err.message });
  }
});

app.delete('/api/projects/:id/assets/trash/:trashId', requireProject, requireProjectWrite, async (req, res) => {
  try {
    res.json(await deleteTrashedAssetPermanently(req.project.folderPath, req.params.trashId));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Antigravity Live Sync & CLI Bridge (Step 3)
app.get('/api/projects/:id/sync-state', requireProject, async (req, res) => {
  try {
    const extra = req.query.file ? String(req.query.file) : undefined;
    res.json(await getSyncState(req.project.folderPath, extra));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/antigravity/status', requireAuthIfVps, async (_req, res) => {
  res.json(await getAntigravityStatus());
});

app.get('/api/antigravity/conversations', requireAuthIfVps, async (_req, res) => {
  try {
    res.json(await listAntigravityConversations());
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/projects/:id/antigravity/conversation', requireProject, requireProjectWrite, async (req, res) => {
  try {
    const { prompt, model } = req.body || {};
    const conv = await createAntigravityConversation({
      projectName: req.project.name,
      folderPath: req.project.folderPath,
      prompt,
      model,
    });
    res.json({ ok: true, conversation: conv });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/projects/:id/antigravity/run', requireProject, requireProjectWrite, async (req, res) => {
  if (VPS_MODE) {
    return res.status(403).json({ error: 'Disabled in VPS mode for security' });
  }
  try {
    const { prompt } = req.body || {};
    res.json(await runAntigravityCli(req.project.folderPath, prompt));
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.get('/api/projects/:id/search', requireProject, async (req, res) => {
  try {
    const q = String(req.query.q || '');
    res.json(await searchProjectFiles(req.project.folderPath, q));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Always return JSON for unknown /api routes
app.use('/api', (req, res) => {
  res.status(404).json({ error: `Unknown API route: ${req.method} ${req.originalUrl}` });
});

// Serve frontend: embedded SEA assets or local dist/ folder
function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.html') return 'text/html; charset=utf-8';
  if (ext === '.js' || ext === '.mjs') return 'application/javascript; charset=utf-8';
  if (ext === '.css') return 'text/css; charset=utf-8';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.json') return 'application/json; charset=utf-8';
  return 'application/octet-stream';
}

function openAppWindow(url) {
  if (process.platform === 'win32') {
    const browsers = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    ];
    for (const browser of browsers) {
      if (existsSync(browser)) {
        const child = spawn(browser, [`--app=${url}`, '--new-window'], {
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });
        child.on('error', () => {});
        child.unref();
        return;
      }
    }
    const fallback = spawn('explorer.exe', [url], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    fallback.on('error', () => {});
    fallback.unref();
  }
}

function getSeaAssetBuffer(key) {
  const fn = typeof sea.getRawAsset === 'function' ? sea.getRawAsset : sea.default?.getRawAsset;
  return Buffer.from(fn(key));
}

if (IS_SEA) {
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    const clean = req.path === '/' ? 'dist/index.html' : `dist/${req.path.replace(/^\/+/, '')}`;
    try {
      const buf = getSeaAssetBuffer(clean);
      res.setHeader('Content-Type', getMimeType(clean));
      res.send(buf);
    } catch {
      try {
        const html = getSeaAssetBuffer('dist/index.html');
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(html);
      } catch {
        res.status(404).send('Embedded UI not found');
      }
    }
  });
} else {
  const DIST_DIR = path.join(APP_ROOT, 'dist');
  if (existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }
}

const server = app.listen(PORT, HOST, () => {
  const url = `http://${HOST}:${PORT}`;
  if (!IS_SEA) console.log(`GDD Room running at ${url}${VPS_MODE ? ' (VPS mode)' : ''}`);
  if (IS_SEA && !VPS_MODE && !process.argv.includes('--no-open')) {
    openAppWindow(`http://127.0.0.1:${PORT}`);
  }
});

collabServer = attachCollabServer(server);

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && IS_SEA && !process.argv.includes('--no-open')) {
    openAppWindow(`http://127.0.0.1:${PORT}`);
    setTimeout(() => process.exit(0), 600);
    return;
  }
  if (!IS_SEA) console.error(err);
  process.exit(1);
});
