import { execFileSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
const out = 'supa-inspector-extension.zip';
if (!existsSync('extension/generated/agent.js')) { console.error('Run `npm run gen` first.'); process.exit(1); }
rmSync(out, { force: true });
try { execFileSync('zip', ['-rq', `../${out}`, '.'], { cwd: 'extension', stdio: 'inherit' }); console.log(`Wrote ${out}`); }
catch { console.error('`zip` not found. Load the extension/ folder unpacked instead (chrome://extensions → Load unpacked).'); process.exit(1); }
