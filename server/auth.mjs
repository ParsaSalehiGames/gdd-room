import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR, ensureSessionSecret } from './env.mjs';
import { atomicWriteFile } from './project.mjs';

const USERS_FILE = path.join(DATA_DIR, 'studio.users.json');
export const SESSION_COOKIE_NAME = 'studiolite_sid';
export const MIN_PASSWORD_LENGTH = 8;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const SESSION_TTL_SEC = Math.floor(SESSION_TTL_MS / 1000);

let usersWriteLock = Promise.resolve();
function withUsersLock(fn) {
  const next = usersWriteLock.then(fn, fn);
  usersWriteLock = next.catch(() => {});
  return next;
}

export function isPublicRegistrationAllowed() {
  const raw = String(process.env.ALLOW_PUBLIC_REGISTRATION ?? 'true').trim().toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'no';
}

export async function isRegistrationOpen(user = null) {
  if (!(await hasAnyUsers())) return true; // First account always allowed to bootstrap admin
  if (user?.role === 'admin') return true;
  return isPublicRegistrationAllowed();
}

let cachedSecret = null;

async function getSecret() {
  if (cachedSecret) return cachedSecret;
  cachedSecret = await ensureSessionSecret();
  return cachedSecret;
}

export class UsersStoreError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'UsersStoreError';
    this.code = 'USERS_STORE_CORRUPT';
    this.status = 503;
    if (cause) this.cause = cause;
  }
}

export async function readUsers() {
  let raw;
  try {
    raw = await fs.readFile(USERS_FILE, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return [];
    }
    throw new UsersStoreError(
      `User database cannot be read (${err?.code || 'IO_ERROR'}). Failing closed for security.`,
      err
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new UsersStoreError(
      'User database (studio.users.json) contains malformed JSON. Failing closed for security.',
      err
    );
  }
  if (!Array.isArray(parsed)) {
    throw new UsersStoreError(
      'User database (studio.users.json) has invalid format (expected array). Failing closed for security.'
    );
  }
  return parsed;
}

async function writeUsers(users) {
  await atomicWriteFile(USERS_FILE, JSON.stringify(users, null, 2) + '\n', 'utf8');
}

export function toPublicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName || u.username,
    role: u.role === 'admin' ? 'admin' : 'member',
  };
}

export async function hasAnyUsers() {
  const users = await readUsers();
  return users.length > 0;
}

export async function listPublicUsers() {
  const users = await readUsers();
  return users.map(toPublicUser);
}

export async function findUserById(id) {
  const users = await readUsers();
  return users.find((u) => u.id === id) || null;
}

export async function findUserByUsername(username) {
  const clean = String(username || '').trim().toLowerCase();
  if (!clean) return null;
  const users = await readUsers();
  return users.find((u) => String(u.username || '').toLowerCase() === clean) || null;
}

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function verifyPassword(password, salt, expectedHex) {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const stored = Buffer.from(expectedHex, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

export async function registerUser({ username, password, displayName }) {
  const cleanUser = String(username || '').trim().toLowerCase();
  const cleanPass = String(password || '');
  const cleanDisplay = String(displayName || '').trim() || cleanUser;

  if (!/^[a-z0-9._-]{2,32}$/.test(cleanUser)) {
    throw new Error('Username must be 2–32 characters (letters, numbers, ., _, -)');
  }
  if (cleanPass.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }

  return withUsersLock(async () => {
    const users = await readUsers();
    if (users.some((u) => String(u.username || '').toLowerCase() === cleanUser)) {
      throw new Error('Username is already taken');
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashPassword(cleanPass, salt);
    const role = users.length === 0 ? 'admin' : 'member';

    const entry = {
      id: crypto.randomBytes(8).toString('hex'),
      username: cleanUser,
      displayName: cleanDisplay.slice(0, 64),
      role,
      salt,
      passwordHash,
      createdAt: new Date().toISOString(),
    };

    users.push(entry);
    await writeUsers(users);
    return toPublicUser(entry);
  });
}

export async function authenticateUser({ username, password }) {
  const cleanUser = String(username || '').trim().toLowerCase();
  const cleanPass = String(password || '');
  if (!cleanUser || !cleanPass) return null;

  const user = await findUserByUsername(cleanUser);
  if (!user) return null;
  if (!verifyPassword(cleanPass, user.salt, user.passwordHash)) return null;
  return toPublicUser(user);
}

export async function createSessionToken(userId) {
  const secret = await getSecret();
  const now = Date.now();
  const payload = Buffer.from(
    JSON.stringify({ uid: userId, iat: now, exp: now + SESSION_TTL_MS }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export async function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!sig) return null;

  try {
    const secret = await getSecret();
    const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
    const sigBuf = Buffer.from(sig, 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!decoded || typeof decoded.uid !== 'string') return null;
    if (typeof decoded.exp !== 'number' || Date.now() > decoded.exp) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader) {
  const map = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return map;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) map[key] = decodeURIComponent(val);
  }
  return map;
}

function isSecureRequest(req) {
  // Rely on Express's trust-proxy-aware req.secure rather than arbitrary raw headers
  return Boolean(req.secure);
}

export function getClientIp(req) {
  // Express derives req.ip using app.set('trust proxy', ...) safely
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function setSessionCookie(req, res, token) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${SESSION_TTL_SEC}`,
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req, res) {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    'Max-Age=0',
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export async function attachUserMiddleware(req, _res, next) {
  req.user = null;
  req.usersStoreError = null;
  try {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE_NAME];
    if (token) {
      const payload = await verifySessionToken(token);
      if (payload?.uid) {
        const user = await findUserById(payload.uid);
        if (user) {
          req.user = toPublicUser(user);
        }
      }
    }
  } catch (err) {
    req.user = null;
    if (err?.code === 'USERS_STORE_CORRUPT') {
      req.usersStoreError = err;
    }
  }
  next();
}

// In-memory login rate limiter: 15 attempts per 15 minutes per IP -> HTTP 429
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_ATTEMPTS = 15;
const rateBuckets = new Map();

export function loginRateLimiter(req, res, next) {
  const now = Date.now();
  const ip = getClientIp(req);

  // Opportunistic cleanup
  if (rateBuckets.size > 500) {
    for (const [k, b] of rateBuckets.entries()) {
      if (now > b.resetAt) rateBuckets.delete(k);
    }
  }

  let bucket = rateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    bucket = { count: 0, resetAt: now + RATE_WINDOW_MS };
    rateBuckets.set(ip, bucket);
  }

  bucket.count += 1;
  if (bucket.count > RATE_MAX_ATTEMPTS) {
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    return res.status(429).json({
      error: 'Too many authentication attempts. Please try again later.',
    });
  }

  next();
}
