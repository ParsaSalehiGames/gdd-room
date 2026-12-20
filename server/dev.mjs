import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

const server = spawn('node', ['--watch', 'server/index.mjs'], { stdio: 'inherit' });
const client = spawn(npmCmd, ['run', 'dev:client'], { stdio: 'inherit', shell: isWin });

function shutdown() {
  server.kill();
  client.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
