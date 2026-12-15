// Builds dist/DorkPilot-<version>.zip containing only the extension files.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const dist = path.join(root, 'dist');
const stage = path.join(dist, 'DorkPilot');
const zip = path.join(dist, `DorkPilot-${version}.zip`);

fs.rmSync(stage, { recursive: true, force: true });
fs.rmSync(zip, { force: true });
fs.mkdirSync(stage, { recursive: true });
for (const f of ['manifest.json', 'background.js', 'offscreen.html', 'offscreen.js', 'dashboard.html', 'dashboard.css', 'dashboard.js', 'README.md', 'TROUBLESHOOTING.md']) {
  fs.copyFileSync(path.join(root, f), path.join(stage, f));
}
fs.cpSync(path.join(root, 'lib'), path.join(stage, 'lib'), { recursive: true });
fs.cpSync(path.join(root, 'examples'), path.join(stage, 'examples'), { recursive: true });

if (process.platform === 'win32') {
  execFileSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${stage}' -DestinationPath '${zip}' -Force`], { stdio: 'inherit' });
} else {
  execFileSync('zip', ['-r', zip, 'DorkPilot'], { cwd: dist, stdio: 'inherit' });
}
console.log('Built', path.relative(root, zip));
