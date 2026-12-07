/**
 * Nightshift — HTTP + WebSocket server
 * ---------------------------------------------------------------------------
 * Routes:
 *   POST /voice            TwiML for an inbound call (set as the number's webhook)
 *   POST /voice/outbound   TwiML for the outbound demo call
 *   POST /voice/transfer   TwiML that dials the on-call manager
 *   POST /voice/status     Call status callback (logging only)
 *   POST /api/demo-call    Places an outbound call to a number (judges' trigger)
 *   GET  /health           Liveness + config sanity
 *   GET  /                 A small landing page with the number and status
 *   WS   /relay            Conversation Relay socket
 *
 * Security:
 *   • Every Twilio webhook is validated with X-Twilio-Signature.
 *   • The WebSocket upgrade is validated the same way (Twilio signs it too).
 *   • /api/demo-call requires a shared secret and is rate limited per IP.
 */
import http from 'node:http';
import express from 'express';
import { WebSocketServer } from 'ws';
import twilio from 'twilio';
import { config, assertRuntimeConfig, publicBaseUrl } from './config.js';
import { log, redactPhone } from './logger.js';
import { inboundTwiml, outboundTwiml, transferTwiml } from './twiml.js';
import { RelaySession } from './agent/session.js';
import { listJobs } from './data/db.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);

/* ------------------------------------------------------------------ *
 * Raw body capture — Twilio signature validation needs the exact bytes.
 * ------------------------------------------------------------------ */
app.use(
  express.urlencoded({
    extended: false,
    verify: (req, _res, buf) => {
      req.rawBody = buf.toString('utf8');
    },
  })
);
app.use(express.json({ limit: '32kb' }));

/* ------------------------------------------------------------------ *
 * Signature validation
 * ------------------------------------------------------------------ */
function validTwilioRequest(req) {
  if (!config.security.validateSignature) return true;
  const signature = req.headers['x-twilio-signature'];
  if (!signature) return false;
  const url = `${publicBaseUrl()}${req.originalUrl}`;
  const params = req.method === 'POST' ? req.body || {} : req.query || {};
  try {
    return twilio.validateRequest(config.twilio.authToken, signature, url, params);
  } catch (err) {
    log.warn('twilio.signature_error', { error: err.message });
    return false;
  }
}

function requireTwilio(req, res, next) {
  if (!validTwilioRequest(req)) {
    log.warn('twilio.signature_rejected', { path: req.path, ip: req.ip });
    return res.status(403).type('text/plain').send('Forbidden');
  }
  next();
}

/* ------------------------------------------------------------------ *
 * Voice routes
 * ------------------------------------------------------------------ */

app.post('/voice', requireTwilio, (req, res) => {
  const { CallSid, From } = req.body || {};
  log.info('voice.inbound', { callSid: CallSid, from: redactPhone(From) });
  res.type('text/xml').send(inboundTwiml({ callSid: CallSid, from: From }));
});

app.post('/voice/outbound', requireTwilio, (req, res) => {
  const { To } = req.body || {};
  log.info('voice.outbound_answered', { to: redactPhone(To) });
  res.type('text/xml').send(outboundTwiml({ to: To }));
});

app.post('/voice/transfer', requireTwilio, (req, res) => {
  const to = req.query.to || config.twilio.onCallNumber;
  log.info('voice.transfer', { to: redactPhone(to) });
  res.type('text/xml').send(transferTwiml(to));
});

app.post('/voice/status', (req, res) => {
  const { CallSid, CallStatus, CallDuration } = req.body || {};
  log.info('voice.status', { callSid: CallSid, status: CallStatus, duration: CallDuration });
  res.sendStatus(204);
});

/* ------------------------------------------------------------------ *
 * Demo call trigger — how a judge gets a call without dialing in.
 * ------------------------------------------------------------------ */

const demoHits = new Map(); // ip -> [timestamps]

app.post('/api/demo-call', async (req, res) => {
  const secret = req.get('x-demo-secret') || req.body?.secret;
  if (!config.security.demoCallSecret || secret !== config.security.demoCallSecret) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  const ip = req.ip || 'unknown';
  const now = Date.now();
  const hits = (demoHits.get(ip) || []).filter((t) => now - t < 3_600_000);
  if (hits.length >= config.security.demoCallsPerHour) {
    return res.status(429).json({ error: 'rate_limited', retryAfterMinutes: 60 });
  }

  const to = String(req.body?.to || '').trim();
  if (!/^\+[1-9]\d{7,14}$/.test(to)) {
    return res.status(400).json({ error: 'invalid_number', hint: 'Use E.164, e.g. +16175550142' });
  }

  try {
    const client = twilio(config.twilio.accountSid, config.twilio.authToken);
    const call = await client.calls.create({
      to,
      from: config.twilio.phoneNumber,
      url: `${publicBaseUrl()}/voice/outbound`,
      statusCallback: `${publicBaseUrl()}/voice/status`,
      statusCallbackEvent: ['initiated', 'ringing', 'answered', 'completed'],
      machineDetection: 'Enable',
      timeout: 25,
    });
    hits.push(now);
    demoHits.set(ip, hits);
    log.info('demo.call_placed', { to: redactPhone(to), sid: call.sid });
    return res.json({ ok: true, callSid: call.sid, message: 'Calling you now — answer your phone.' });
  } catch (err) {
    log.error('demo.call_failed', { error: err.message });
    return res.status(502).json({ error: 'call_failed', detail: err.message });
  }
});

/* ------------------------------------------------------------------ *
 * Ops
 * ------------------------------------------------------------------ */

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'nightshift',
    provider: config.llm.provider,
    model: config.llm.provider === 'anthropic' ? config.llm.anthropicModel : config.llm.openaiModel,
    voice: config.voice.voice,
    turnDetection: config.voice.turnDetection,
    uptimeSeconds: Math.round(process.uptime()),
  });
});

app.get('/api/jobs', (req, res) => {
  // Read-only, and only when a secret is configured. Handy for the demo video.
  const secret = req.get('x-demo-secret');
  if (!config.security.demoCallSecret || secret !== config.security.demoCallSecret) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  res.json({ jobs: listJobs(25) });
});

app.get('/', (_req, res) => {
  res.type('html').send(landingPage());
});

/* ------------------------------------------------------------------ *
 * Server + WebSocket
 * ------------------------------------------------------------------ */

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const { pathname } = new URL(req.url, `http://${req.headers.host}`);

  if (pathname !== '/relay') {
    socket.destroy();
    return;
  }

  // Twilio signs the upgrade request with the same scheme as a webhook.
  if (config.security.validateSignature) {
    const signature = req.headers['x-twilio-signature'];
    const url = `wss://${config.domain.replace(/^https?:\/\//, '')}${req.url}`;
    const ok =
      signature &&
      (() => {
        try {
          return twilio.validateRequest(config.twilio.authToken, signature, url, {});
        } catch {
          return false;
        }
      })();
    if (!ok) {
      log.warn('relay.signature_rejected', { ip: req.socket.remoteAddress });
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
  }

  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws) => {
  let session = null;

  ws.on('message', async (data) => {
    const raw = data.toString();

    // The first message is always `setup`; it carries the call identity.
    if (!session) {
      let setup;
      try {
        setup = JSON.parse(raw);
      } catch {
        ws.close();
        return;
      }
      if (setup.type !== 'setup') {
        log.warn('relay.expected_setup', { type: setup.type });
        ws.close();
        return;
      }
      session = new RelaySession(ws, {
        callSid: setup.callSid,
        from: setup.from,
        to: setup.to,
        customParameters: setup.customParameters || {},
      });
      session.start();
      return;
    }

    await session.handleMessage(raw);
  });

  ws.on('close', () => session?.close());
  ws.on('error', (err) => {
    log.warn('relay.socket_error', { error: err.message });
    session?.close();
  });
});

/* ------------------------------------------------------------------ *
 * Boot
 * ------------------------------------------------------------------ */

export function start() {
  assertRuntimeConfig();
  return new Promise((resolve) => {
    server.listen(config.port, () => {
      log.info('server.listening', {
        port: config.port,
        domain: config.domain,
        relay: `wss://${config.domain}/relay`,
        provider: config.llm.provider,
      });
      resolve(server);
    });
  });
}

// Only auto-start when run directly (tests import this module).
if (process.argv[1] && process.argv[1].endsWith('server.js')) {
  start().catch((err) => {
    log.error('server.boot_failed', { error: err.message });
    process.exit(1);
  });

  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      log.info('server.shutdown', { signal: sig });
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 5000).unref();
    });
  }
}

export { app, server };

/* ------------------------------------------------------------------ *
 * Landing page — a judge-friendly status card.
 * ------------------------------------------------------------------ */
function landingPage() {
  const number = config.twilio.phoneNumber || 'not configured';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Nightshift — after-hours dispatcher</title>
<style>
  :root{--ink:#0d1117;--muted:#5b6675;--line:#e3e8ef;--accent:#0b6b5b}
  *{box-sizing:border-box}
  body{margin:0;font:16px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:#fbfcfd}
  main{max-width:720px;margin:0 auto;padding:64px 24px}
  .tag{display:inline-block;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--accent);border:1px solid var(--accent);border-radius:999px;padding:4px 12px}
  h1{font-size:44px;line-height:1.1;margin:20px 0 12px;letter-spacing:-.02em}
  p.lede{font-size:19px;color:var(--muted);margin:0 0 32px}
  .card{border:1px solid var(--line);border-radius:16px;padding:24px;background:#fff;margin-bottom:16px}
  .num{font-size:30px;font-weight:600;letter-spacing:-.01em;margin:6px 0 0}
  .row{display:flex;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--line);font-size:14px}
  .row:last-child{border:0}
  .k{color:var(--muted)}
  code{background:#f1f4f8;padding:2px 6px;border-radius:5px;font-size:13px}
  footer{margin-top:40px;font-size:13px;color:var(--muted)}
</style></head>
<body><main>
  <span class="tag">Twilio Voice AI · Track 1</span>
  <h1>Nightshift</h1>
  <p class="lede">An after-hours emergency dispatcher for a plumbing &amp; heating company. It triages, quotes, books a technician and texts a confirmation — on a real phone call.</p>

  <div class="card">
    <div class="k">Call the dispatcher</div>
    <div class="num">${number}</div>
  </div>

  <div class="card">
    <div class="row"><span class="k">LLM</span><span>${config.llm.provider} · ${config.llm.provider === 'anthropic' ? config.llm.anthropicModel : config.llm.openaiModel}</span></div>
    <div class="row"><span class="k">Voice</span><span>${config.voice.ttsProvider} · ${config.voice.voice}</span></div>
    <div class="row"><span class="k">Turn detection</span><span>${config.voice.turnDetection ? 'Twilio semantics model' : 'silence timer'}</span></div>
    <div class="row"><span class="k">Transport</span><span>Conversation Relay over WebSocket</span></div>
  </div>

  <div class="card">
    <div class="k" style="margin-bottom:8px">Try saying</div>
    <div>“My basement is flooding and I can't find the shut-off valve.”</div>
    <div>“I've got no heat and it's freezing in here.”</div>
    <div>“What's the status of job NG dash one zero zero one?”</div>
  </div>

  <footer>Health: <code>/health</code> · Jobs: <code>/api/jobs</code> · Built with Twilio Conversation Relay.</footer>
</main></body></html>`;
}
