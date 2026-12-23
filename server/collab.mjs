import crypto from 'node:crypto';
import * as Y from 'yjs';
import { WebSocketServer, WebSocket } from 'ws';
import {
  SESSION_COOKIE_NAME,
  parseCookies,
  verifySessionToken,
  findUserById,
  toPublicUser,
} from './auth.mjs';
import {
  VPS_MODE,
  findProjectById,
  canUserAccessProject,
  canUserWriteProject,
  getUserProjectRole,
  readProjectFile,
  writeProjectFile,
  resolveSafePath,
} from './project.mjs';

const PRESENCE_COLORS = [
  '#e86f3a',
  '#10b981',
  '#6366f1',
  '#f59e0b',
  '#ec4899',
  '#0ea5e9',
  '#8b5cf6',
  '#14b8a6',
  '#f97316',
  '#84cc16',
];

const OFFLINE_RETENTION_MS = 30 * 60 * 1000; // Keep recently offline members for 30m

function colorForUser(userId) {
  const str = String(userId || 'local');
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return PRESENCE_COLORS[hash % PRESENCE_COLORS.length];
}

function initialsForName(name) {
  const clean = String(name || 'U').trim();
  if (!clean) return 'U';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function sanitizeString(val, maxLen = 120) {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function sanitizeCursor(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const start = Number(raw.start);
  const end = Number(raw.end);
  const line = Number(raw.line);
  const col = Number(raw.col);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return {
    start: Math.max(0, Math.round(start)),
    end: Math.max(0, Math.round(end)),
    line: Number.isFinite(line) ? Math.max(1, Math.round(line)) : 1,
    col: Number.isFinite(col) ? Math.max(1, Math.round(col)) : 1,
  };
}

function applyTextReplaceToYText(ytext, nextText) {
  const prevText = ytext.toString();
  if (prevText === nextText) return false;
  let prefix = 0;
  const minLen = Math.min(prevText.length, nextText.length);
  while (prefix < minLen && prevText.charCodeAt(prefix) === nextText.charCodeAt(prefix)) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    prevText.charCodeAt(prevText.length - 1 - suffix) === nextText.charCodeAt(nextText.length - 1 - suffix)
  ) {
    suffix += 1;
  }
  const deleteLen = prevText.length - prefix - suffix;
  const insertStr = nextText.slice(prefix, nextText.length - suffix);
  ytext.doc.transact(() => {
    if (deleteLen > 0) ytext.delete(prefix, deleteLen);
    if (insertStr.length > 0) ytext.insert(prefix, insertStr);
  }, 'external-sync');
  return true;
}

/**
 * In-memory pub/sub bus abstraction.
 * Single-process by default; can be swapped with a Redis Pub/Sub adapter
 * + sticky sessions (keyed by projectId) for horizontal multi-instance scaling.
 */
class InMemoryCollabBus {
  constructor() {
    this.channels = new Map();
  }

  subscribe(projectId, handler) {
    if (!this.channels.has(projectId)) this.channels.set(projectId, new Set());
    this.channels.get(projectId).add(handler);
    return () => {
      const set = this.channels.get(projectId);
      if (!set) return;
      set.delete(handler);
      if (set.size === 0) this.channels.delete(projectId);
    };
  }

  publish(projectId, msg, excludeClientId = null) {
    const set = this.channels.get(projectId);
    if (!set) return;
    for (const handler of set) {
      handler(msg, excludeClientId);
    }
  }
}

function sendJson(ws, payload) {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // ignore closed socket race
  }
}

function writeUpgradeError(socket, statusCode, statusText) {
  try {
    socket.write(
      `HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\n${statusText}`
    );
  } catch {
    // ignore
  }
  try {
    socket.destroy();
  } catch {
    // ignore
  }
}

export function attachCollabServer(httpServer, options = {}) {
  const heartbeatMs = Math.max(
    1000,
    Number(options.heartbeatMs || process.env.COLLAB_HEARTBEAT_MS) || 15000
  );
  const docFlushMs = Math.max(
    100,
    Number(options.docFlushMs || process.env.COLLAB_DOC_FLUSH_MS) || 800
  );

  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
  const bus = new InMemoryCollabBus();

  const sessions = new Map();

  function getOrCreateSession(projectId, folderPath = '') {
    let session = sessions.get(projectId);
    if (!session) {
      session = {
        projectId,
        folderPath,
        clients: new Map(),
        recentOffline: new Map(),
        docs: new Map(), // relPath -> DocRoom
        docInitPromises: new Map(), // relPath -> Promise<DocRoom>
      };
      sessions.set(projectId, session);
    } else if (folderPath && !session.folderPath) {
      session.folderPath = folderPath;
    }
    return session;
  }

  function pruneOffline(session) {
    const now = Date.now();
    for (const [uid, entry] of session.recentOffline.entries()) {
      if (now - (entry.lastActiveAt || 0) > OFFLINE_RETENTION_MS) {
        session.recentOffline.delete(uid);
      }
    }
  }

  function serializePresence(session) {
    pruneOffline(session);
    const members = [];
    const onlineUserIds = new Set();
    for (const entry of session.clients.values()) {
      onlineUserIds.add(entry.presence.userId);
      members.push({ ...entry.presence, status: 'online' });
    }
    const offlineMembers = [];
    for (const [uid, entry] of session.recentOffline.entries()) {
      if (!onlineUserIds.has(uid)) {
        offlineMembers.push({ ...entry, status: 'offline' });
      }
    }
    return { members, offlineMembers };
  }

  function broadcastToSession(projectId, payload, excludeClientId = null) {
    const session = sessions.get(projectId);
    if (!session) return;
    for (const [cid, client] of session.clients.entries()) {
      if (excludeClientId && cid === excludeClientId) continue;
      sendJson(client.ws, payload);
    }
    bus.publish(projectId, payload, excludeClientId);
  }

  function broadcastToDocRoom(session, room, payload, excludeClientId = null) {
    for (const cid of room.clients) {
      if (excludeClientId && cid === excludeClientId) continue;
      const client = session.clients.get(cid);
      if (client) sendJson(client.ws, payload);
    }
  }

  async function getOrCreateDocRoom(session, relPath) {
    resolveSafePath(session.folderPath, relPath);
    const existing = session.docs.get(relPath);
    if (existing) {
      if (existing.evictTimer) {
        clearTimeout(existing.evictTimer);
        existing.evictTimer = null;
      }
      return existing;
    }

    const inflight = session.docInitPromises.get(relPath);
    if (inflight) return inflight;

    const initPromise = (async () => {
      let initialContent = '';
      let initialRevision = '';
      try {
        const file = await readProjectFile(session.folderPath, relPath);
        initialContent = file.content;
        initialRevision = file.revision;
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }

      const ydoc = new Y.Doc();
      const ytext = ydoc.getText('content');
      if (initialContent) {
        ytext.insert(0, initialContent);
      }

      const room = {
        relPath,
        ydoc,
        ytext,
        clients: new Set(),
        dirty: false,
        flushing: false,
        saveTimer: null,
        evictTimer: null,
        lastSavedRevision: initialRevision,
        lastSavedAt: Date.now(),
        lastEditorName: '',
      };
      session.docs.set(relPath, room);
      return room;
    })();

    session.docInitPromises.set(relPath, initPromise);
    try {
      return await initPromise;
    } finally {
      session.docInitPromises.delete(relPath);
    }
  }

  async function flushDocRoom(session, room) {
    if (!room || (!room.dirty && !room.flushing)) return null;
    if (room.saveTimer) {
      clearTimeout(room.saveTimer);
      room.saveTimer = null;
    }
    if (room.flushing) return null;
    room.flushing = true;
    room.dirty = false;
    try {
      const content = room.ytext.toString();
      const result = await writeProjectFile(session.folderPath, room.relPath, content);
      room.lastSavedRevision = result.revision;
      room.lastSavedAt = Date.now();
      broadcastToDocRoom(session, room, {
        type: 'doc:saved',
        projectId: session.projectId,
        path: room.relPath,
        revision: result.revision,
        savedAt: room.lastSavedAt,
        byUser: room.lastEditorName || 'collaborator',
      });
      return result;
    } catch (err) {
      room.dirty = true;
      broadcastToDocRoom(session, room, {
        type: 'error',
        code: 'DOC_SAVE_FAILED',
        message: err?.message || 'Failed to persist collaborative document',
      });
      return null;
    } finally {
      room.flushing = false;
      if (room.dirty) {
        scheduleDocFlush(session, room);
      }
    }
  }

  function scheduleDocFlush(session, room) {
    if (room.saveTimer) clearTimeout(room.saveTimer);
    room.saveTimer = setTimeout(() => {
      room.saveTimer = null;
      void flushDocRoom(session, room);
    }, docFlushMs);
  }

  function leaveDocRoom(session, clientId, relPath) {
    const room = session.docs.get(relPath);
    if (!room) return;
    room.clients.delete(clientId);
    if (room.clients.size === 0) {
      if (room.dirty) {
        void flushDocRoom(session, room);
      }
      if (room.evictTimer) clearTimeout(room.evictTimer);
      room.evictTimer = setTimeout(() => {
        if (room.clients.size === 0 && !room.dirty && !room.flushing) {
          room.ydoc.destroy();
          session.docs.delete(relPath);
        }
      }, 10_000);
      if (typeof room.evictTimer.unref === 'function') room.evictTimer.unref();
    }
  }

  function removeClient(projectId, clientId) {
    const session = sessions.get(projectId);
    if (!session) return;
    const client = session.clients.get(clientId);
    if (!client) return;

    session.clients.delete(clientId);

    for (const relPath of client.joinedDocs) {
      leaveDocRoom(session, clientId, relPath);
    }
    client.joinedDocs.clear();

    const stillOnline = Array.from(session.clients.values()).some(
      (c) => c.presence.userId === client.presence.userId
    );

    const now = Date.now();
    if (!stillOnline) {
      session.recentOffline.set(client.presence.userId, {
        ...client.presence,
        status: 'offline',
        mode: 'viewing',
        field: '',
        isTyping: false,
        cursor: null,
        lastActiveAt: now,
      });
    }

    const { members, offlineMembers } = serializePresence(session);
    broadcastToSession(projectId, {
      type: 'presence:leave',
      projectId,
      clientId,
      userId: client.presence.userId,
      displayName: client.presence.displayName,
      stillOnline,
      ts: now,
    });
    broadcastToSession(projectId, {
      type: 'presence:state',
      projectId,
      members,
      offlineMembers,
      ts: now,
    });

    if (session.clients.size === 0 && session.recentOffline.size === 0 && session.docs.size === 0) {
      sessions.delete(projectId);
    }
  }

  // Heartbeat loop to detect dropped TCP/browser connections cleanly
  const heartbeatTimer = setInterval(() => {
    for (const [projectId, session] of sessions.entries()) {
      for (const [clientId, client] of session.clients.entries()) {
        if (!client.isAlive) {
          try {
            client.ws.terminate();
          } catch {
            // ignore
          }
          removeClient(projectId, clientId);
          continue;
        }
        client.isAlive = false;
        try {
          client.ws.ping();
        } catch {
          removeClient(projectId, clientId);
        }
      }
    }
  }, heartbeatMs);
  if (typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref();

  httpServer.on('upgrade', async (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      return writeUpgradeError(socket, 400, 'Bad Request');
    }

    const match = url.pathname.match(/^\/ws\/projects\/([^/]+)$/);
    if (!match) {
      return writeUpgradeError(socket, 404, 'Not Found');
    }

    const projectId = decodeURIComponent(match[1]);

    // Authenticate using existing session cookie
    let user = null;
    try {
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies[SESSION_COOKIE_NAME];
      if (token) {
        const payload = await verifySessionToken(token);
        if (payload?.uid) {
          const found = await findUserById(payload.uid);
          if (found) user = toPublicUser(found);
        }
      }
    } catch {
      user = null;
    }

    if (VPS_MODE && !user) {
      return writeUpgradeError(socket, 401, 'Unauthorized');
    }

    const project = await findProjectById(projectId).catch(() => null);
    if (!project) {
      return writeUpgradeError(socket, 404, 'Project Not Found');
    }

    if (!canUserAccessProject(project, user, VPS_MODE)) {
      return writeUpgradeError(socket, 403, 'Forbidden');
    }

    const projectRole = getUserProjectRole(project, user, VPS_MODE);
    const canWrite = canUserWriteProject(project, user, VPS_MODE);

    wss.handleUpgrade(req, socket, head, (ws) => {
      const clientId = crypto.randomBytes(6).toString('hex');
      const guestName = sanitizeString(url.searchParams.get('guestName') || '', 40);
      const effectiveUserId = user?.id || `local-${clientId.slice(0, 6)}`;
      const effectiveDisplayName = user
        ? user.displayName || user.username
        : guestName || 'Local User';

      const now = Date.now();
      const presence = {
        clientId,
        userId: effectiveUserId,
        displayName: effectiveDisplayName,
        initials: initialsForName(effectiveDisplayName),
        color: colorForUser(effectiveUserId),
        role: projectRole,
        status: 'online',
        view: 'overview',
        mode: 'viewing',
        itemId: '',
        itemTitle: '',
        field: '',
        isTyping: false,
        cursor: null,
        lastActiveAt: now,
      };

      const session = getOrCreateSession(projectId, project.folderPath);
      const alreadyOnline = Array.from(session.clients.values()).some(
        (c) => c.presence.userId === effectiveUserId
      );
      session.recentOffline.delete(effectiveUserId);

      const clientEntry = {
        clientId,
        ws,
        isAlive: true,
        user: { id: effectiveUserId, displayName: effectiveDisplayName, role: projectRole },
        canWrite,
        presence,
        joinedDocs: new Set(),
      };
      session.clients.set(clientId, clientEntry);

      const { members, offlineMembers } = serializePresence(session);
      sendJson(ws, {
        type: 'welcome',
        clientId,
        projectId,
        self: presence,
        canWrite,
        members,
        offlineMembers,
        serverTs: now,
      });

      broadcastToSession(
        projectId,
        {
          type: 'presence:join',
          projectId,
          member: presence,
          alreadyOnline,
          ts: now,
        },
        clientId
      );
      broadcastToSession(
        projectId,
        {
          type: 'presence:state',
          projectId,
          members,
          offlineMembers,
          ts: now,
        },
        clientId
      );

      ws.on('pong', () => {
        clientEntry.isAlive = true;
      });

      ws.on('message', async (raw) => {
        clientEntry.isAlive = true;
        let msg;
        try {
          msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'));
        } catch {
          return sendJson(ws, { type: 'error', code: 'BAD_JSON', message: 'Invalid JSON frame' });
        }
        if (!msg || typeof msg.type !== 'string') return;

        if (msg.type === 'ping') {
          return sendJson(ws, { type: 'pong', ts: Date.now() });
        }

        if (msg.type === 'presence:update') {
          const nextView = sanitizeString(msg.view || clientEntry.presence.view, 40) || 'overview';
          const requestedMode = msg.mode === 'editing' ? 'editing' : 'viewing';
          const nextMode = requestedMode === 'editing' && !clientEntry.canWrite ? 'viewing' : requestedMode;
          const nextItemId = sanitizeString(msg.itemId ?? '', 180);
          const nextItemTitle = sanitizeString(msg.itemTitle ?? '', 120);
          const nextField = sanitizeString(msg.field ?? '', 60);
          const nextTyping = Boolean(msg.isTyping) && clientEntry.canWrite;
          const nextCursor = sanitizeCursor(msg.cursor);

          clientEntry.presence = {
            ...clientEntry.presence,
            view: nextView,
            mode: nextMode,
            itemId: nextItemId,
            itemTitle: nextItemTitle,
            field: nextField,
            isTyping: nextTyping,
            cursor: nextCursor,
            lastActiveAt: Date.now(),
          };

          const state = serializePresence(session);
          broadcastToSession(projectId, {
            type: 'presence:state',
            projectId,
            members: state.members,
            offlineMembers: state.offlineMembers,
            ts: Date.now(),
          });
          return;
        }

        // Ephemeral live drag/resize preview on Level Board (no disk spam)
        if (msg.type === 'board:preview') {
          if (!clientEntry.canWrite) {
            return sendJson(ws, { type: 'error', code: 'FORBIDDEN', message: 'Write access required' });
          }
          const itemId = sanitizeString(msg.itemId, 80);
          if (!itemId) return;
          const patch = {};
          if (Number.isFinite(Number(msg.x))) patch.x = Math.max(0, Math.min(5000, Math.round(Number(msg.x))));
          if (Number.isFinite(Number(msg.y))) patch.y = Math.max(0, Math.min(5000, Math.round(Number(msg.y))));
          if (Number.isFinite(Number(msg.w))) patch.w = Math.max(140, Math.min(800, Math.round(Number(msg.w))));
          if (Number.isFinite(Number(msg.h))) patch.h = Math.max(80, Math.min(700, Math.round(Number(msg.h))));
          if (Object.keys(patch).length === 0) return;
          broadcastToSession(
            projectId,
            {
              type: 'board:preview',
              projectId,
              itemId,
              patch,
              fromClientId: clientId,
              byUser: clientEntry.presence.displayName,
              ts: Date.now(),
            },
            clientId
          );
          return;
        }

        // Yjs Collaborative Document Editing
        if (msg.type === 'doc:join') {
          const relPath = sanitizeString(msg.path, 260);
          if (!relPath) {
            return sendJson(ws, { type: 'error', code: 'BAD_PATH', message: 'Document path is required' });
          }
          try {
            const room = await getOrCreateDocRoom(session, relPath);
            room.clients.add(clientId);
            clientEntry.joinedDocs.add(relPath);
            const stateUpdate = Buffer.from(Y.encodeStateAsUpdate(room.ydoc)).toString('base64');
            sendJson(ws, {
              type: 'doc:init',
              projectId,
              path: relPath,
              update: stateUpdate,
              revision: room.lastSavedRevision,
              savedAt: room.lastSavedAt,
              canWrite: clientEntry.canWrite,
            });
            broadcastToDocRoom(
              session,
              room,
              {
                type: 'doc:peer-joined',
                projectId,
                path: relPath,
                member: clientEntry.presence,
                ts: Date.now(),
              },
              clientId
            );
          } catch (err) {
            sendJson(ws, {
              type: 'error',
              code: 'DOC_JOIN_FAILED',
              message: err?.message || 'Unable to join document session',
            });
          }
          return;
        }

        if (msg.type === 'doc:leave') {
          const relPath = sanitizeString(msg.path, 260);
          if (relPath && clientEntry.joinedDocs.has(relPath)) {
            clientEntry.joinedDocs.delete(relPath);
            leaveDocRoom(session, clientId, relPath);
          }
          return;
        }

        if (msg.type === 'doc:update') {
          if (!clientEntry.canWrite) {
            return sendJson(ws, {
              type: 'error',
              code: 'FORBIDDEN',
              message: 'Write access required to edit documents',
            });
          }
          const relPath = sanitizeString(msg.path, 260);
          if (!relPath || typeof msg.update !== 'string' || !msg.update) return;
          const room = session.docs.get(relPath);
          if (!room || !room.clients.has(clientId)) {
            return sendJson(ws, {
              type: 'error',
              code: 'DOC_NOT_JOINED',
              message: 'Join document before sending updates',
            });
          }
          try {
            const bytes = new Uint8Array(Buffer.from(msg.update, 'base64'));
            Y.applyUpdate(room.ydoc, bytes, clientId);
            room.dirty = true;
            room.lastEditorName = clientEntry.presence.displayName;
            broadcastToDocRoom(
              session,
              room,
              {
                type: 'doc:update',
                projectId,
                path: relPath,
                update: msg.update,
                fromClientId: clientId,
                byUser: clientEntry.presence.displayName,
                ts: Date.now(),
              },
              clientId
            );
            scheduleDocFlush(session, room);
          } catch (err) {
            sendJson(ws, {
              type: 'error',
              code: 'BAD_DOC_UPDATE',
              message: err?.message || 'Invalid CRDT update',
            });
          }
          return;
        }

        if (msg.type === 'doc:flush') {
          if (!clientEntry.canWrite) {
            return sendJson(ws, { type: 'error', code: 'FORBIDDEN', message: 'Write access required' });
          }
          const relPath = sanitizeString(msg.path, 260);
          const room = relPath ? session.docs.get(relPath) : null;
          if (room && room.clients.has(clientId)) {
            room.dirty = true;
            room.lastEditorName = clientEntry.presence.displayName;
            await flushDocRoom(session, room);
          }
          return;
        }
      });

      ws.on('close', () => {
        removeClient(projectId, clientId);
      });

      ws.on('error', () => {
        removeClient(projectId, clientId);
      });
    });
  });

  function broadcastSync(projectId, resource, req, extra = null) {
    const byUser = req?.user?.displayName || req?.user?.username || 'local';
    broadcastToSession(projectId, {
      type: 'sync',
      projectId,
      resource,
      byUser,
      byUserId: req?.user?.id || 'local',
      ...(extra && typeof extra === 'object' ? extra : {}),
      ts: Date.now(),
    });
  }

  function syncExternalFileWrite(projectId, relPath, nextContent, revision = '', byUser = 'external') {
    const session = sessions.get(projectId);
    if (!session) return;
    const room = session.docs.get(relPath);
    if (!room) return;
    const beforeState = Y.encodeStateVector(room.ydoc);
    const changed = applyTextReplaceToYText(room.ytext, nextContent);
    if (!changed) return;
    const diff = Y.encodeStateAsUpdate(room.ydoc, beforeState);
    room.lastSavedRevision = revision || room.lastSavedRevision;
    room.lastSavedAt = Date.now();
    broadcastToDocRoom(session, room, {
      type: 'doc:update',
      projectId,
      path: relPath,
      update: Buffer.from(diff).toString('base64'),
      fromClientId: 'external',
      byUser,
      ts: Date.now(),
    });
  }

  function getProjectPresence(projectId) {
    const session = sessions.get(projectId);
    if (!session) return { members: [], offlineMembers: [] };
    return serializePresence(session);
  }

  function close() {
    clearInterval(heartbeatTimer);
    for (const session of sessions.values()) {
      for (const room of session.docs.values()) {
        if (room.saveTimer) clearTimeout(room.saveTimer);
        if (room.evictTimer) clearTimeout(room.evictTimer);
        room.ydoc.destroy();
      }
      for (const client of session.clients.values()) {
        try {
          client.ws.close(1001, 'Server shutting down');
        } catch {
          // ignore
        }
      }
    }
    sessions.clear();
    wss.close();
  }

  return {
    wss,
    bus,
    broadcastSync,
    broadcastToSession,
    syncExternalFileWrite,
    getProjectPresence,
    close,
  };
}
