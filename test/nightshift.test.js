/**
 * Nightshift — test suite
 * ---------------------------------------------------------------------------
 * Run with: npm test
 *
 * These tests cover the parts that break silently in production:
 *   • triage classification and service-area logic
 *   • slot generation for emergency vs routine jobs
 *   • booking, technician assignment and job lookup
 *   • the speech buffer (sentence flushing, no split words)
 *   • interruption (abort + history grounding)
 *   • silence nudges and the hard call cap
 *   • TwiML shape
 *
 * No API keys and no network are required.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Isolate the test database before importing anything that reads config.
const TMP_DB = path.resolve('data/test-db.json');
process.env.DB_PATH = TMP_DB;
process.env.LOG_LEVEL = 'error';
process.env.VALIDATE_TWILIO_SIGNATURE = 'false';
process.env.DOMAIN = 'test.example.com';
process.env.TWILIO_ACCOUNT_SID = 'ACtest';
process.env.TWILIO_AUTH_TOKEN = 'test';
process.env.TWILIO_PHONE_NUMBER = '+16175550000';
process.env.OPENAI_API_KEY = 'sk-test';
process.env.SILENCE_NUDGE_SECONDS = '1';
process.env.MAX_SILENCE_NUDGES = '1';
process.env.MAX_CALL_SECONDS = '3';
process.env.ON_CALL_NUMBER = '+16175559999';

const db = await import('../src/data/db.js');
const { RelaySession } = await import('../src/agent/session.js');
const { inboundTwiml, transferTwiml } = await import('../src/twiml.js');
const { buildSystemPrompt } = await import('../src/agent/prompt.js');

/* ------------------------------------------------------------------ *
 * Fake WebSocket
 * ------------------------------------------------------------------ */
class FakeSocket {
  constructor() {
    this.readyState = 1;
    this.sent = [];
    this.closed = false;
  }
  send(payload) {
    this.sent.push(JSON.parse(payload));
  }
  close() {
    this.closed = true;
    this.readyState = 3;
  }
  /** All text tokens joined, for assertions. */
  get spoken() {
    return this.sent.filter((m) => m.type === 'text').map((m) => m.token).join('');
  }
  get ended() {
    return this.sent.find((m) => m.type === 'end') || null;
  }
}

/** A runTurn stub that yields a fixed script. */
function scriptedTurn(script) {
  return async function* () {
    for (const item of script) {
      if (item.token) yield { type: 'token', text: item.token };
      if (item.action) yield { type: 'action', action: item.action };
      if (item.done) yield { type: 'done', text: item.done };
    }
  };
}

/* ------------------------------------------------------------------ *
 * Data layer
 * ------------------------------------------------------------------ */

test('matchIssue classifies common phrasings', () => {
  assert.equal(db.matchIssue('my basement is flooding'), 'flooding');
  assert.equal(db.matchIssue('there is a burst pipe under the sink'), 'flooding');
  assert.equal(db.matchIssue('I smell gas in the kitchen'), 'gas_smell');
  assert.equal(db.matchIssue('we have no heat at all'), 'no_heat');
  assert.equal(db.matchIssue('the toilet is backing up'), 'sewage');
  assert.equal(db.matchIssue('no hot water since yesterday'), 'no_hot_water');
  assert.equal(db.matchIssue('there is a drip under the sink'), 'leak');
  assert.equal(db.matchIssue('I want to book a boiler tune-up'), 'heating_service');
  assert.equal(db.matchIssue('something is beeping'), null);
});

test('checkServiceArea accepts covered ZIPs and rejects others', () => {
  const inside = db.checkServiceArea('02114');
  assert.equal(inside.covered, true);
  assert.equal(inside.depot, 'Beacon Hill');
  assert.ok(inside.driveMinutes > 0);

  const outside = db.checkServiceArea('90210');
  assert.equal(outside.covered, false);

  // Tolerates formatting.
  assert.equal(db.checkServiceArea('021-14').covered, true);
});

test('emergency slots start at the ETA and are 45 minutes long', () => {
  const now = new Date('2026-01-15T02:00:00Z');
  const slots = db.findSlots({ issueKey: 'flooding', now });
  assert.equal(slots.length, 3);
  assert.equal(slots[0].kind, 'emergency');
  const first = new Date(slots[0].start);
  const expected = new Date(now.getTime() + 60 * 60_000);
  assert.equal(first.getTime(), expected.getTime());
  const span = new Date(slots[0].end) - first;
  assert.equal(span, 45 * 60_000);
});

test('routine slots skip Sundays and are business hours', () => {
  const now = new Date('2026-01-17T10:00:00Z'); // Saturday
  const slots = db.findSlots({ issueKey: 'heating_service', now });
  assert.ok(slots.length >= 2);
  for (const s of slots) {
    const d = new Date(s.start);
    assert.notEqual(d.getDay(), 0, 'no Sunday slots');
    assert.ok(d.getHours() >= 9 && d.getHours() <= 13);
  }
});

test('assignTechnician respects skills and on-call status', () => {
  const tech = db.assignTechnician('no_heat');
  assert.ok(tech);
  assert.ok(tech.skills.includes('no_heat'));
  assert.equal(tech.onCall, true);
});

test('createJob and getJob round-trip', async () => {
  await db._reset();
  const job = db.createJob({
    issue: 'leak',
    issueLabel: 'Slow leak',
    tier: 'routine',
    slot: { id: 'R1', label: 'Monday morning' },
    technicianId: 'T4',
    technicianName: 'Sam Whitlock',
    customer: { name: 'Test', phone: '+16175550100', address: '1 Test St', zip: '02114' },
  });
  assert.match(job.reference, /^NG-\d+$/);
  const found = db.getJob(job.reference.toLowerCase());
  assert.equal(found.reference, job.reference);
  assert.equal(db.getJob('NG-9999'), null);
});

test('lookupCustomer returns known callers only', () => {
  const known = db.lookupCustomer('+16175550142');
  assert.equal(known.name, 'Elena Marsh');
  assert.equal(db.lookupCustomer('+19999999999'), null);
});

/* ------------------------------------------------------------------ *
 * Tools
 * ------------------------------------------------------------------ */

test('book_job creates a job and returns a speakable reference', async () => {
  await db._reset();
  const { executeTool } = await import('../src/tools/index.js');
  const ctx = { callSid: 'CAtest', from: '+16175550142', to: '+16175550000' };

  const { result } = await executeTool(
    'book_job',
    {
      issue: 'flooding',
      slotId: 'E1',
      name: 'Elena Marsh',
      address: '48 Pinckney Street, Apt 3',
      zip: '02114',
      waterShutOff: true,
    },
    ctx
  );

  assert.equal(result.ok, true);
  assert.match(result.reference, /^NG-/);
  assert.ok(result.say.includes('Booked'));
  assert.ok(result.technician);
  assert.ok(db.getJob(result.reference));
});

test('book_job rejects an unknown issue without throwing', async () => {
  const { executeTool } = await import('../src/tools/index.js');
  const { result } = await executeTool(
    'book_job',
    { issue: 'alien_invasion', slotId: 'E1', name: 'X', address: 'Y', zip: '02114' },
    { callSid: 'CAtest', from: '+16175550142' }
  );
  assert.equal(result.ok, false);
  assert.ok(result.say.length > 0);
});

test('unknown tool returns a spoken apology, never throws', async () => {
  const { executeTool } = await import('../src/tools/index.js');
  const { result } = await executeTool('does_not_exist', {}, { callSid: 'CAtest' });
  assert.equal(result.ok, false);
  assert.ok(result.say);
});

test('gas_smell guidance is flagged as a safety issue', async () => {
  const { executeTool } = await import('../src/tools/index.js');
  const { result } = await executeTool('get_issue_guidance', { issue: 'gas_smell' }, { callSid: 'CAtest' });
  assert.equal(result.safety, true);
  assert.equal(result.tier, 'safety');
});

test('transfer_to_on_call emits a transfer action', async () => {
  const { executeTool } = await import('../src/tools/index.js');
  const { result, action } = await executeTool(
    'transfer_to_on_call',
    { reason: 'caller asked for a human' },
    { callSid: 'CAtest' }
  );
  assert.equal(result.ok, true);
  assert.equal(action.type, 'transfer');
  assert.equal(action.to, '+16175559999');
});

/* ------------------------------------------------------------------ *
 * Session: speech buffering
 * ------------------------------------------------------------------ */

test('session flushes on sentence boundaries and never splits a word', async () => {
  const ws = new FakeSocket();
  const session = new RelaySession(ws, {
    callSid: 'CAbuf',
    from: '+16175550142',
    to: '+16175550000',
    runTurnImpl: scriptedTurn([
      { token: 'Okay, ' },
      { token: 'let me get someone out to you. ' },
      { token: 'What is the address?' },
      { done: 'Okay, let me get someone out to you. What is the address?' },
    ]),
  });
  session.start();
  await session.onCallerTurn('my basement is flooding');

  const texts = ws.sent.filter((m) => m.type === 'text');
  assert.ok(texts.length >= 2, 'should flush more than once');
  assert.equal(texts.at(-1).last, true, 'final token must be last:true');
  assert.ok(ws.spoken.includes('let me get someone out to you.'));
  // No token should start mid-word.
  for (const t of texts.slice(0, -1)) {
    assert.ok(!/^\w/.test(t.token) || /[.!?…]\s*$/.test(t.token), `suspicious split: "${t.token}"`);
  }
  session.close();
});

test('long unpunctuated output is flushed at a word boundary', async () => {
  const ws = new FakeSocket();
  const long = 'word '.repeat(40).trim();
  const session = new RelaySession(ws, {
    callSid: 'CAlong',
    from: '+16175550142',
    to: '+16175550000',
    runTurnImpl: scriptedTurn([{ token: long }, { done: long }]),
  });
  session.start();
  await session.onCallerTurn('hello');
  const texts = ws.sent.filter((m) => m.type === 'text');
  assert.ok(texts.length > 1);
  for (const t of texts) {
    assert.ok(!t.token.startsWith(' '), 'no leading space');
    assert.ok(!/\w$/.test(t.token) || t.last, 'no mid-word cut');
  }
  session.close();
});

/* ------------------------------------------------------------------ *
 * Session: interruption
 * ------------------------------------------------------------------ */

test('interrupt aborts generation and grounds history in what was heard', async () => {
  const ws = new FakeSocket();
  let aborted = false;

  const slowTurn = async function* ({ signal }) {
    yield { type: 'token', text: 'So the first thing I need is your address, and then ' };
    await new Promise((r) => setTimeout(r, 50));
    if (signal.aborted) {
      aborted = true;
      return;
    }
    yield { type: 'token', text: 'we can get someone out tonight.' };
    yield { type: 'done', text: 'done' };
  };

  const session = new RelaySession(ws, {
    callSid: 'CAint',
    from: '+16175550142',
    to: '+16175550000',
    runTurnImpl: slowTurn,
  });
  session.start();

  const turn = session.onCallerTurn('flooding');
  await new Promise((r) => setTimeout(r, 10));
  session.onInterrupt({ utteranceUntilInterrupt: 'So the first thing I need is your address', durationUntilInterruptMs: 400 });
  await turn;

  assert.equal(aborted, true, 'generation should have been aborted');
  const grounded = session.messages.find(
    (m) => m.role === 'assistant' && m.content.includes('[interrupted by caller]')
  );
  assert.ok(grounded, 'history should record the interrupted utterance');
  session.close();
});

/* ------------------------------------------------------------------ *
 * Session: silence + hard cap
 * ------------------------------------------------------------------ */

test('silence nudges then ends the call', async () => {
  const ws = new FakeSocket();
  const session = new RelaySession(ws, {
    callSid: 'CAsil',
    from: '+16175550142',
    to: '+16175550000',
    runTurnImpl: scriptedTurn([{ done: '' }]),
  });
  session.start();
  await new Promise((r) => setTimeout(r, 5600));
  assert.ok(ws.spoken.length > 0, 'should have nudged');
  assert.ok(ws.ended, 'should have ended after max nudges');
  session.close();
});

test('hard cap ends a long call', async () => {
  const ws = new FakeSocket();
  const session = new RelaySession(ws, {
    callSid: 'CAcap',
    from: '+16175550142',
    to: '+16175550000',
    runTurnImpl: scriptedTurn([{ done: '' }]),
  });
  session.start();
  await new Promise((r) => setTimeout(r, 7600));
  assert.ok(ws.ended, 'call should be force-ended');
  session.close();
});

/* ------------------------------------------------------------------ *
 * Session: actions
 * ------------------------------------------------------------------ */

test('transfer action ends the call with handoff data', async () => {
  const ws = new FakeSocket();
  const session = new RelaySession(ws, {
    callSid: 'CAtx',
    from: '+16175550142',
    to: '+16175550000',
    runTurnImpl: scriptedTurn([
      { token: 'Transferring you now.' },
      { action: { type: 'transfer', to: '+16175559999', reason: 'test' } },
      { done: 'Transferring you now.' },
    ]),
  });
  session.start();
  await session.onCallerTurn('I want a human');
  await new Promise((r) => setTimeout(r, 2700));
  const end = ws.ended;
  assert.ok(end);
  const handoff = JSON.parse(end.handoffData);
  assert.equal(handoff.reason, 'transfer');
  assert.equal(handoff.transferTo, '+16175559999');
  session.close();
});

test('LLM failure produces a spoken apology, not dead air', async () => {
  const ws = new FakeSocket();
  const failing = async function* () {
    throw new Error('upstream 500');
  };
  const session = new RelaySession(ws, {
    callSid: 'CAfail',
    from: '+16175550142',
    to: '+16175550000',
    runTurnImpl: failing,
  });
  session.start();
  await session.onCallerTurn('hello');
  assert.ok(ws.spoken.length > 10, 'should say something');
  session.close();
});

test('empty model output still gets a spoken recovery line', async () => {
  const ws = new FakeSocket();
  const session = new RelaySession(ws, {
    callSid: 'CAempty',
    from: '+16175550142',
    to: '+16175550000',
    runTurnImpl: scriptedTurn([{ done: '' }]),
  });
  session.start();
  await session.onCallerTurn('hello');
  assert.ok(ws.spoken.toLowerCase().includes('say that'));
  session.close();
});

/* ------------------------------------------------------------------ *
 * TwiML
 * ------------------------------------------------------------------ */

test('inbound TwiML contains a ConversationRelay with a wss URL', () => {
  const xml = inboundTwiml({ callSid: 'CAtest', from: '+16175550142' });
  assert.ok(xml.includes('<ConversationRelay'));
  assert.ok(xml.includes('wss://test.example.com/relay'));
  assert.ok(xml.includes('turnDetection="true"'));
  assert.ok(xml.includes('interruptSensitivity="medium"'));
  assert.ok(xml.includes('ignoreBackchannel="true"'));
  assert.ok(xml.includes('welcomeGreeting='));
  assert.ok(xml.includes('</Response>'));
});

test('transfer TwiML dials the on-call number', () => {
  const xml = transferTwiml('+16175559999');
  assert.ok(xml.includes('<Dial'));
  assert.ok(xml.includes('+16175559999'));
});

test('transfer TwiML degrades gracefully with no number', () => {
  const xml = transferTwiml('');
  assert.ok(xml.includes('unavailable'));
  assert.ok(xml.includes('<Hangup'));
});

/* ------------------------------------------------------------------ *
 * Prompt
 * ------------------------------------------------------------------ */

test('system prompt includes known-customer context', () => {
  const p = buildSystemPrompt({
    callerPhone: '+16175550142',
    knownCustomer: db.lookupCustomer('+16175550142'),
  });
  assert.ok(p.includes('Elena Marsh'));
  assert.ok(p.includes('48 Pinckney Street'));
  assert.ok(p.includes('CALLER ON FILE'));
  assert.ok(p.includes('gas'));
  assert.ok(p.includes('911'));
});

test('system prompt handles an unknown caller', () => {
  const p = buildSystemPrompt({ callerPhone: '+19998887777', knownCustomer: null });
  assert.ok(p.includes('CALLER NOT ON FILE'));
  assert.ok(!p.includes('Elena Marsh'));
});

/* ------------------------------------------------------------------ *
 * Cleanup
 * ------------------------------------------------------------------ */
test.after(() => {
  try {
    fs.rmSync(TMP_DB, { force: true });
  } catch {
    /* ignore */
  }
});
