import { spawn } from 'node:child_process';

const bin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const procs = [
  spawn(bin, ['next', 'dev', '-p', process.env.PORT || '3000'], { stdio: 'inherit', shell: process.platform === 'win32' }),
  spawn(process.execPath, ['local-bridge/server.mjs'], { stdio: 'inherit', env: { ...process.env, BRIDGE_TOKEN: process.env.BRIDGE_TOKEN || 'local-dev-' + Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 12) } }),
];
const stop = () => { for (const p of procs) p.kill('SIGTERM'); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
for (const p of procs) p.on('exit', (code) => { if (code) { console.error(`\n[supa-inspector] a process exited with code ${code}; stopping.`); stop(); } });
