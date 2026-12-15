import { add } from './db.js';
import { redact } from './redact.js';

let secrets = [];
export function setSecrets(list) { secrets = (list || []).filter(Boolean); }

export async function log(level, message, data) {
  const entry = {
    ts: Date.now(),
    level,
    message: redact(message, secrets),
    data: data === undefined ? undefined : redact(JSON.stringify(data), secrets),
  };
  try {
    await add('logs', entry);
  } catch (e) {
    console.error(`DorkPilot log write failed: ${(e && e.name) || 'Error'}: ${(e && e.message) || e}`);
  }
  (level === 'error' ? console.error : console.log)('[DorkPilot]', entry.message);
}
