import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ROOT = process.cwd();

let errors = 0;

function fail(msg) {
  console.error(`[FAIL] ${msg}`);
  errors += 1;
}

function pass(msg) {
  console.log(`[OK]   ${msg}`);
}

function normalizeRoute(rawPath) {
  return rawPath
    .split('?')[0]
    .replace(/\$\{activeFile.*$/g, '')
    .replace(/\$\{[^}]+\}/g, ':param')
    .replace(/:[a-zA-Z0-9_]+/g, ':param')
    .replace(/\/+$/, '');
}

// 1. Syntax-check every server/*.mjs individually (node --check only takes 1 file)
const serverDir = path.join(ROOT, 'server');
const serverFiles = (await fs.readdir(serverDir)).filter((f) => f.endsWith('.mjs')).sort();
for (const file of serverFiles) {
  const full = path.join(serverDir, file);
  try {
    await execFileAsync(process.execPath, ['--check', full]);
  } catch (err) {
    fail(`Syntax error in server/${file}: ${err.stderr || err.message}`);
  }
}
if (errors === 0) pass(`Syntax check passed for ${serverFiles.length} server/*.mjs files`);

// 2. Verify src/api.ts calls match real Express routes in server/index.mjs
const serverSource = await fs.readFile(path.join(serverDir, 'index.mjs'), 'utf8');
const apiSource = await fs.readFile(path.join(ROOT, 'src', 'api.ts'), 'utf8');

const routeRegex = /\bapp\.(get|post|put|delete|patch)\(\s*['"](\/api\/[^'"]+)['"]/g;
const serverRoutes = new Set();
let m;
while ((m = routeRegex.exec(serverSource)) !== null) {
  serverRoutes.add(normalizeRoute(m[2]));
}

const clientRegex = /['"`](\/api\/[^'"`?]+)(?:\?[^'"`]*)?['"`]/g;
const checkedCalls = new Set();
while ((m = clientRegex.exec(apiSource)) !== null) {
  const norm = normalizeRoute(m[1]);
  if (norm === '/api') continue;
  checkedCalls.add(norm);
  if (!serverRoutes.has(norm)) {
    fail(`src/api.ts calls "${norm}" (raw: ${m[1]}) with no matching route in server/index.mjs`);
  }
}
pass(`API contract checked: ${checkedCalls.size} frontend endpoints vs ${serverRoutes.size} backend routes`);

// 3. Verify SERVER_API_VERSION matches desktop/Program.cs ExpectedApiVersion
const desktopCs = await fs.readFile(path.join(ROOT, 'desktop', 'Program.cs'), 'utf8').catch(() => '');
const serverVerMatch = serverSource.match(/const\s+SERVER_API_VERSION\s*=\s*(\d+)/);
const desktopVerMatch = desktopCs.match(/ExpectedApiVersion\s*=\s*(\d+)/);
if (serverVerMatch && desktopVerMatch) {
  if (serverVerMatch[1] === desktopVerMatch[1]) {
    pass(`API version handshake aligned (v${serverVerMatch[1]})`);
  } else {
    fail(
      `API version mismatch: server/index.mjs=${serverVerMatch[1]} vs desktop/Program.cs=${desktopVerMatch[1]}`
    );
  }
} else {
  pass('API version check skipped (constant not found)');
}

if (errors > 0) {
  console.error(`\nVerification failed with ${errors} error(s).`);
  process.exit(1);
}
console.log('\nAll StudioLite contract checks passed.');
