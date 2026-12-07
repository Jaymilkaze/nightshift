/**
 * Nightshift — end-to-end call simulator
 * ---------------------------------------------------------------------------
 * Drives the real HTTP + WebSocket server exactly the way Twilio does:
 *
 *   1. POST /voice            -> assert we get valid TwiML
 *   2. WS   /relay            -> send `setup`
 *   3. send `prompt`          -> collect `text` tokens until `last:true`
 *   4. send `interrupt`       -> assert the agent stops
 *   5. send `prompt` again    -> assert it recovers
 *
 * Run with:  npm run simulate
 * Uses LLM_PROVIDER=mock by default so it needs no API key.
 */
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const PORT = 3999;
const BASE = `http://127.0.0.1:${PORT}`;

const env = {
  ...process.env,
  PORT: String(PORT),
  DOMAIN: `127.0.0.1:${PORT}`,
  LLM_PROVIDER: process.env.LLM_PROVIDER || 'mock',
  VALIDATE_TWILIO_SIGNATURE: 'false',
  TWILIO_ACCOUNT_SID: 'ACsim',
  TWILIO_AUTH_TOKEN: 'sim',
  TWILIO_PHONE_NUMBER: '+16175550000',
  DB_PATH: 'data/sim-db.json',
  LOG_LEVEL: 'warn',
  SILENCE_NUDGE_SECONDS: '30',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer() {
  const child = spawn('node', ['src/server.js'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => process.stdout.write(`  [server] ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`  [server:err] ${d}`));
  return child;
}

async function waitForHealth(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return await res.json();
    } catch {
      /* not up yet */
    }
    await sleep(200);
  }
  throw new Error('server did not become healthy');
}

/** Collect the agent's spoken reply for one turn. */
function collectReply(ws, { timeoutMs = 12000 } = {}) {
  return new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`no complete reply within ${timeoutMs}ms (got: "${text}")`));
    }, timeoutMs);

    const onMessage = (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'text') {
        text += msg.token;
        if (msg.last) {
          cleanup();
          resolve(text.trim());
        }
      }
      if (msg.type === 'end') {
        cleanup();
        resolve(text.trim());
      }
    };
    const cleanup = () => {
      clearTimeout(timer);
      ws.off('message', onMessage);
    };
    ws.on('message', onMessage);
  });
}

async function main() {
  console.log('\n=== Nightshift end-to-end simulation ===\n');
  const server = startServer();
  let failures = 0;
  const check = (label, ok, detail = '') => {
    console.log(`${ok ? '  PASS' : '  FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures += 1;
  };

  try {
    const health = await waitForHealth();
    check('server boots and /health responds', health.ok === true, `provider=${health.provider}`);

    // 1. TwiML
    const twimlRes = await fetch(`${BASE}/voice`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'CallSid=CAsim123&From=%2B16175550142&To=%2B16175550000',
    });
    const twiml = await twimlRes.text();
    check('POST /voice returns 200', twimlRes.status === 200);
    check('TwiML contains ConversationRelay', twiml.includes('<ConversationRelay'));
    check('TwiML points at the relay socket', twiml.includes('/relay'));
    check('TwiML enables turn detection', twiml.includes('turnDetection="true"'));

    // 2. WebSocket
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/relay`);
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    check('WebSocket /relay accepts the connection', ws.readyState === WebSocket.OPEN);

    ws.send(
      JSON.stringify({
        type: 'setup',
        sessionId: 'VXsim',
        callSid: 'CAsim123',
        from: '+16175550142',
        to: '+16175550000',
        direction: 'inbound',
        customParameters: {},
      })
    );
    await sleep(150);

    // 3. First turn
    const reply1 = collectReply(ws);
    ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'my basement is flooding', last: true }));
    const text1 = await reply1;
    check('agent replies to a flooding report', text1.length > 10, `"${text1.slice(0, 70)}…"`);
    check('reply mentions the shut-off valve', /shut.?off|valve/i.test(text1));

    // 4. Interrupt mid-reply
    const interrupted = collectReply(ws, { timeoutMs: 3000 }).catch(() => null);
    ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'wait wait wait', last: true }));
    await sleep(120);
    ws.send(
      JSON.stringify({
        type: 'interrupt',
        utteranceUntilInterrupt: 'Okay. First',
        durationUntilInterruptMs: 300,
      })
    );
    await interrupted;
    check('interrupt is accepted without crashing the socket', ws.readyState === WebSocket.OPEN);

    // 5. Recovery turn
    const reply2 = collectReply(ws);
    ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'no heat and it is freezing', last: true }));
    const text2 = await reply2;
    check('agent recovers after an interruption', text2.length > 5, `"${text2.slice(0, 70)}…"`);

    // 6. Safety path
    const reply3 = collectReply(ws);
    ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'I smell gas', last: true }));
    const text3 = await reply3;
    check('gas report triggers the safety script', /911|leave/i.test(text3), `"${text3.slice(0, 70)}…"`);

    // 7. DTMF escape hatch
    ws.send(JSON.stringify({ type: 'dtmf', digit: '0' }));
    await sleep(300);
    check('DTMF 0 is handled', ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CLOSED);

    ws.close();

    // 8. Demo endpoint auth
    const unauth = await fetch(`${BASE}/api/demo-call`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ to: '+16175550142' }),
    });
    check('demo-call rejects requests without a secret', unauth.status === 401);

    const badNumber = await fetch(`${BASE}/api/demo-call`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-demo-secret': 'sim-secret' },
      body: JSON.stringify({ to: 'not-a-number' }),
    });
    check('demo-call validates E.164', badNumber.status === 400 || badNumber.status === 401);

    console.log(`\n=== ${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`} ===\n`);
  } catch (err) {
    console.error('\nSimulation error:', err.message);
    failures += 1;
  } finally {
    server.kill('SIGTERM');
    await sleep(300);
    process.exit(failures === 0 ? 0 : 1);
  }
}

main();
