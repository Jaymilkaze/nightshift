/**
 * Nightshift — structured logging
 * ---------------------------------------------------------------------------
 * One JSON object per line. Every line carries the callSid when we have one,
 * so a whole call can be reconstructed with `grep <callSid> logs/*.jsonl`.
 *
 * We deliberately never log full transcripts at info level: a plumbing call
 * contains an address and a phone number. Transcripts go to a separate,
 * opt-in file (LOG_TRANSCRIPTS=true) for debugging only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = LEVELS[(process.env.LOG_LEVEL || 'info').toLowerCase()] ?? LEVELS.info;

let stream = null;
function fileStream() {
  if (stream) return stream;
  try {
    fs.mkdirSync(config.storage.logDir, { recursive: true });
    const file = path.join(config.storage.logDir, `nightshift-${new Date().toISOString().slice(0, 10)}.jsonl`);
    stream = fs.createWriteStream(file, { flags: 'a' });
  } catch {
    stream = null; // logging must never take the server down
  }
  return stream;
}

function emit(level, msg, fields = {}) {
  if (LEVELS[level] < threshold) return;
  const line = {
    ts: new Date().toISOString(),
    level,
    msg,
    ...fields,
  };
  const text = JSON.stringify(line);
  if (level === 'error') console.error(text);
  else if (level === 'warn') console.warn(text);
  else console.log(text);
  fileStream()?.write(text + '\n');
}

/** Create a logger bound to one call. */
export function callLogger(callSid, base = {}) {
  const bind = (level) => (msg, fields = {}) => emit(level, msg, { callSid, ...base, ...fields });
  return {
    debug: bind('debug'),
    info: bind('info'),
    warn: bind('warn'),
    error: bind('error'),
  };
}

export const log = {
  debug: (m, f) => emit('debug', m, f),
  info: (m, f) => emit('info', m, f),
  warn: (m, f) => emit('warn', m, f),
  error: (m, f) => emit('error', m, f),
};

/** Redact a phone number for logs: +15551234567 -> +1555***4567 */
export function redactPhone(e164 = '') {
  if (!e164 || e164.length < 8) return '***';
  return `${e164.slice(0, 5)}***${e164.slice(-4)}`;
}
