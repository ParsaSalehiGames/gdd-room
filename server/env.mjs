import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import * as sea from 'node:sea';
import { fileURLToPath } from 'node:url';

function detectSea() {
  try {
    if (typeof sea.isSea === 'function') return sea.isSea();
    if (typeof sea.default?.isSea === 'function') return sea.default.isSea();
  } catch {
    // ignore
  }
  return false;
}

export const IS_SEA = detectSea();

function resolveAppRoot() {
  if (IS_SEA) {
    return path.dirname(process.execPath);
  }
  try {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    return path.resolve(dir, '..');
  } catch {
    return process.cwd();
  }
}

export const APP_ROOT = resolveAppRoot();
export const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : APP_ROOT;
const ENV_PATH = path.join(DATA_DIR, '.env');

const MANAGED_KEYS = [
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'OPENROUTER_API_KEY',
  'OLLAMA_BASE_URL',
  'CUSTOM_AI_BASE_URL',
  'CUSTOM_AI_API_KEY',
  'CUSTOM_AI_MODEL',
  'GITHUB_TOKEN',
  'SESSION_SECRET',
  'ANTIGRAVITY_LS_ADDRESS',
  'ANTIGRAVITY_CSRF_TOKEN',
];

const PLAIN_VALUE_KEYS = new Set([
  'OLLAMA_BASE_URL',
  'CUSTOM_AI_BASE_URL',
  'CUSTOM_AI_MODEL',
]);

export async function readEnvMap() {
  const map = {};
  try {
    const raw = await fs.readFile(ENV_PATH, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      map[key] = val;
    }
  } catch {
    // .env does not exist yet
  }
  return map;
}

export async function getEnvValue(key) {
  const map = await readEnvMap();
  return (map[key] || process.env[key] || '').trim();
}

export async function ensureSessionSecret() {
  const existing = await getEnvValue('SESSION_SECRET');
  if (existing) {
    process.env.SESSION_SECRET = existing;
    return existing;
  }
  const secret = crypto.randomBytes(32).toString('hex');
  const current = await readEnvMap();
  current.SESSION_SECRET = secret;
  process.env.SESSION_SECRET = secret;
  const lines = Object.entries(current).map(([k, v]) => `${k}=${v}`);
  await fs.writeFile(ENV_PATH, lines.join('\n') + (lines.length ? '\n' : ''), 'utf8');
  return secret;
}

export async function getMaskedEnv() {
  const map = await readEnvMap();
  const result = {};
  for (const key of MANAGED_KEYS) {
    const val = map[key] || process.env[key] || '';
    const isPlain = PLAIN_VALUE_KEYS.has(key);
    const entry = {
      isSet: Boolean(val),
      preview: val ? (isPlain ? val : `${val.slice(0, 4)}...${val.slice(-4)}`) : '',
    };
    if (isPlain) {
      entry.value = val;
    }
    result[key] = entry;
  }
  return result;
}

export async function saveEnvKeys(updates) {
  const current = await readEnvMap();
  for (const key of MANAGED_KEYS) {
    if (typeof updates[key] === 'string') {
      const val = updates[key].trim();
      if (val === '') {
        delete current[key];
        delete process.env[key];
      } else {
        current[key] = val;
        process.env[key] = val;
      }
    }
  }
  const lines = Object.entries(current).map(([k, v]) => `${k}=${v}`);
  await fs.writeFile(ENV_PATH, lines.join('\n') + (lines.length ? '\n' : ''), 'utf8');
  return getMaskedEnv();
}
