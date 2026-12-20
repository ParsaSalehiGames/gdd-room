import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BUILD_DIR = path.join(ROOT, 'build-sea');
const DIST_DIR = path.join(ROOT, 'dist');
const OUT_EXE = path.join(ROOT, 'GDDRoom.exe');

async function collectFiles(dir, baseDir) {
  const out = {};
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      Object.assign(out, await collectFiles(full, baseDir));
    } else {
      const rel = 'dist/' + path.relative(baseDir, full).replace(/\\/g, '/');
      out[rel] = full;
    }
  }
  return out;
}

console.log('1/5 Building frontend (dist/)...');
execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], {
  cwd: ROOT,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

await fs.rm(BUILD_DIR, { recursive: true, force: true });
await fs.mkdir(BUILD_DIR, { recursive: true });

console.log('2/5 Bundling Express server into single CJS file...');
const serverBundle = path.join(BUILD_DIR, 'server.cjs');
await esbuild.build({
  entryPoints: [path.join(ROOT, 'server', 'index.mjs')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: serverBundle,
  external: [],
});

console.log('3/5 Generating Node 22 SEA blob with embedded dist/ assets...');
const assets = await collectFiles(DIST_DIR, DIST_DIR);
const blobPath = path.join(BUILD_DIR, 'sea-prep.blob');
const seaConfigPath = path.join(BUILD_DIR, 'sea-config.json');
await fs.writeFile(
  seaConfigPath,
  JSON.stringify(
    {
      main: serverBundle,
      output: blobPath,
      disableExperimentalSEAWarning: true,
      useCodeCache: false,
      assets,
    },
    null,
    2
  ),
  'utf8'
);

execFileSync(process.execPath, ['--experimental-sea-config', seaConfigPath], {
  cwd: ROOT,
  stdio: 'inherit',
});

console.log('4/5 Copying Node runtime and injecting SEA blob into GDDRoom.exe...');
await fs.copyFile(process.execPath, OUT_EXE);

execFileSync(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  [
    '--yes',
    'postject',
    'GDDRoom.exe',
    'NODE_SEA_BLOB',
    'build-sea/sea-prep.blob',
    '--sentinel-fuse',
    'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
  ],
  {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  }
);

console.log('5/6 Patching PE header (GUI subsystem + stripping corrupted Node signature)...');
{
  const buf = await fs.readFile(OUT_EXE);
  const peOffset = buf.readUInt32LE(0x3c);
  if (buf.toString('ascii', peOffset, peOffset + 4) !== 'PE\0\0') {
    throw new Error('Invalid PE header in GDDRoom.exe');
  }
  const optHeaderOffset = peOffset + 24;
  const magic = buf.readUInt16LE(optHeaderOffset);
  // Switch Console (3) -> GUI (2) so no black terminal window appears
  const subsystemOffset = optHeaderOffset + 68;
  if (buf.readUInt16LE(subsystemOffset) === 3) {
    buf.writeUInt16LE(2, subsystemOffset);
  }
  // Clear Certificate Table (DataDirectory[4]) so Windows doesn't flag a corrupted signature
  const certDirOffset = optHeaderOffset + (magic === 0x20b ? 144 : 128);
  buf.writeUInt32LE(0, certDirOffset);
  buf.writeUInt32LE(0, certDirOffset + 4);
  await fs.writeFile(OUT_EXE, buf);
}

console.log('6/6 Cleaning temporary build-sea directory...');
await fs.rm(BUILD_DIR, { recursive: true, force: true });

const stat = await fs.stat(OUT_EXE);
const mb = (stat.size / (1024 * 1024)).toFixed(1);
console.log(`\nBuilt standalone executable: ${OUT_EXE} (${mb} MB)`);
