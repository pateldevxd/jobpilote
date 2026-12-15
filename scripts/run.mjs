// Opens a separate, visible Chrome window (own profile in ~/.dorkpilot-chrome,
// a short path: Windows' 260-character limit breaks Chrome storage in deep folders)
// with DorkPilot loaded, and opens the dashboard. Your normal Chrome is untouched.
// Recent Chrome versions ignore --load-extension, so the extension is loaded
// over Chrome's DevTools pipe. Keep this command running while you use that window;
// it ends by itself when you close the window.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
].find((p) => fs.existsSync(p));
if (!CHROME) { console.error('Chrome not found. Set CHROME_PATH.'); process.exit(1); }

const profile = process.env.DORKPILOT_PROFILE || path.join(os.homedir(), '.dorkpilot-chrome');
if (process.platform === 'win32' && profile.length > 120) console.warn('Warning: profile path is long (' + profile.length + ' chars); Chrome storage may fail. Set DORKPILOT_PROFILE to a short folder.');
console.log('Chrome profile for DorkPilot:', profile);
fs.mkdirSync(profile, { recursive: true });

const chrome = spawn(CHROME, [
  '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
  `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
chrome.on('exit', () => { console.log('Chrome window closed.'); process.exit(0); });

let n = 0; const waiting = new Map(); const dec = new StringDecoder('utf8'); let buf = '';
chrome.stdio[4].on('data', (d) => {
  buf += dec.write(d); let i;
  while ((i = buf.indexOf('\0')) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
  }
});
const send = (method, params = {}) => new Promise((ok, fail) => {
  const id = ++n; waiting.set(id, (m) => (m.error ? fail(new Error(m.error.message)) : ok(m.result)));
  chrome.stdio[3].write(JSON.stringify({ id, method, params }) + '\0');
});

try {
  const { id } = await send('Extensions.loadUnpacked', { path: root });
  await send('Target.createTarget', { url: `chrome-extension://${id}/dashboard.html` });
  console.log(`DorkPilot loaded (extension id ${id}). The dashboard is open in the new Chrome window.`);
} catch (e) {
  console.error('Could not load DorkPilot:', e.message);
  chrome.kill(); process.exit(1);
}