/**
 * Nightshift — Conversation Relay session
 * ---------------------------------------------------------------------------
 * One instance per phone call. This is where the voice experience actually
 * lives, and where most of the hard-won detail is:
 *
 *  • SPEECH BUFFERING. We do not forward raw LLM tokens. We accumulate them
 *    and flush on sentence boundaries (or ~90 characters). Twilio's TTS then
 *    gets whole clauses, which sounds dramatically more human than word-by-
 *    word fragments, and it still starts speaking within a few hundred ms.
 *
 *  • BARGE-IN. When Twilio sends `interrupt`, we abort the in-flight LLM
 *    request with an AbortController and drop the buffer. Without the abort,
 *    the model keeps generating and the caller hears the agent talk over them.
 *
 *  • SILENCE. Conversation Relay sends nothing when a caller goes quiet, so we
 *    run our own timer and nudge. After two nudges we close politely.
 *
 *  • GRACEFUL FAILURE. Any LLM error becomes a spoken apology, never dead air.
 *
 *  • HARD CAP. A call is force-ended at MAX_CALL_SECONDS so a stuck line
 *    cannot burn the Twilio balance.
 */
import { config } from '../config.js';
import { callLogger, redactPhone } from '../logger.js';
import { buildSystemPrompt, SILENCE_NUDGE, FALLBACK_LINES } from './prompt.js';
import { runTurn } from './llm.js';
import { TOOL_DEFINITIONS } from '../tools/index.js';
import { lookupCustomer } from '../data/db.js';

const FLUSH_CHARS = 90;
const FLUSH_AT = /([.!?…])(\s|$)/;

export class RelaySession {
  constructor(ws, { callSid, from, to, customParameters = {}, runTurnImpl = null }) {
    this.ws = ws;
    this.callSid = callSid;
    this.from = from;
    this.to = to;
    this.customParameters = customParameters;
    // Injectable so tests can drive the session without an LLM API key.
    this.runTurn = runTurnImpl || runTurn;
    this.log = callLogger(callSid, { from: redactPhone(from) });

    this.messages = [];
    this.abort = null;
    this.speaking = false;
    this.buffer = '';
    this.closed = false;

    this.silenceTimer = null;
    this.silenceNudges = 0;
    this.callTimer = null;
    this.turnCount = 0;
    this.startedAt = Date.now();
  }

  /* ---------------------------------------------------------------- *
   * Lifecycle
   * ---------------------------------------------------------------- */

  start() {
    const known = lookupCustomer(this.from);
    this.messages.push({
      role: 'system',
      content: buildSystemPrompt({ callerPhone: this.from, knownCustomer: known }),
    });

    this.log.info('call.started', {
      to: redactPhone(this.to),
      knownCustomer: Boolean(known),
      provider: config.llm.provider,
    });

    // Hard cap on call length.
    this.callTimer = setTimeout(() => {
      this.log.warn('call.max_duration', { seconds: config.agent.maxCallSeconds });
      this.say('I have to let you go now — the office will call you first thing. Thanks for calling.');
      setTimeout(() => this.end('max_duration'), 4000);
    }, config.agent.maxCallSeconds * 1000);

    this.armSilenceTimer();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.silenceTimer);
    clearTimeout(this.callTimer);
    this.abort?.abort();
    this.log.info('call.ended', {
      turns: this.turnCount,
      seconds: Math.round((Date.now() - this.startedAt) / 1000),
    });
  }

  /* ---------------------------------------------------------------- *
   * Inbound messages from Twilio
   * ---------------------------------------------------------------- */

  async handleMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      this.log.warn('relay.bad_json');
      return;
    }

    switch (msg.type) {
      case 'setup':
        // Already handled at upgrade time; ignore duplicates.
        break;

      case 'prompt':
        // `last: false` means the caller is still talking. We only act on the
        // final transcript, which is what turn detection gives us.
        if (msg.last === false) return;
        await this.onCallerTurn(msg.voicePrompt || '');
        break;

      case 'interrupt':
        this.onInterrupt(msg);
        break;

      case 'dtmf':
        this.onDtmf(msg.digit);
        break;

      case 'error':
        this.log.error('relay.error', { description: msg.description });
        break;

      default:
        this.log.debug('relay.unknown_message', { type: msg.type });
    }
  }

  /* ---------------------------------------------------------------- *
   * Caller turn
   * ---------------------------------------------------------------- */

  async onCallerTurn(text) {
    const clean = String(text || '').trim();
    if (!clean) return;

    this.turnCount += 1;
    this.silenceNudges = 0;
    this.clearSilenceTimer();

    this.log.info('caller.turn', { turn: this.turnCount, chars: clean.length, text: clean });

    this.messages.push({ role: 'user', content: clean });

    // Trim history so a long call cannot blow the context window or the bill.
    this.trimHistory();

    this.abort = new AbortController();
    this.buffer = '';
    let spokeAnything = false;
    let action = null;

    try {
      for await (const event of this.runTurn({
        messages: this.messages,
        tools: TOOL_DEFINITIONS,
        ctx: { callSid: this.callSid, from: this.from, to: this.to },
        signal: this.abort.signal,
      })) {
        if (this.closed) return;

        if (event.type === 'token') {
          spokeAnything = true;
          this.pushToken(event.text);
        } else if (event.type === 'tool_call') {
          // Flush whatever we have so the caller hears the lead-in before the
          // tool runs, rather than a long silence.
          this.flushBuffer();
          this.log.debug('llm.tool_call', { tool: event.name });
        } else if (event.type === 'action') {
          action = event.action;
        } else if (event.type === 'done') {
          this.flushBuffer(true);
          if (event.text) this.messages.push({ role: 'assistant', content: event.text });
        }
      }
    } catch (err) {
      if (err?.name === 'AbortError' || this.abort?.signal.aborted) {
        this.log.info('llm.aborted_by_interrupt');
        return;
      }
      this.log.error('llm.failed', { error: err.message });
      this.say(pick(FALLBACK_LINES));
      this.armSilenceTimer();
      return;
    }

    if (!spokeAnything) {
      this.say("Sorry — say that once more for me?");
    }

    // Side effects requested by tools.
    if (action?.type === 'transfer') {
      this.log.warn('call.transfer', { to: redactPhone(action.to), reason: action.reason });
      // Give the spoken hand-off a moment to finish, then hand the call back
      // to Twilio with a redirect to the transfer TwiML.
      setTimeout(() => this.end('transfer', { transferTo: action.to }), 2500);
      return;
    }
    if (action?.type === 'end') {
      setTimeout(() => this.end('agent_ended'), 2500);
      return;
    }

    this.armSilenceTimer();
  }

  /* ---------------------------------------------------------------- *
   * Speech output
   * ---------------------------------------------------------------- */

  pushToken(token) {
    if (!token) return;
    this.buffer += token;
    // Flush on a sentence boundary once we have enough to sound natural.
    if (this.buffer.length >= 24 && FLUSH_AT.test(this.buffer)) {
      this.flushBuffer();
    } else if (this.buffer.length >= FLUSH_CHARS) {
      // No punctuation in sight — flush at the last space so we never split a word.
      const cut = this.buffer.lastIndexOf(' ');
      if (cut > 20) {
        const head = this.buffer.slice(0, cut + 1);
        this.buffer = this.buffer.slice(cut + 1);
        this.sendText(head, false);
      }
    }
  }

  flushBuffer(final = false) {
    if (!this.buffer) {
      if (final) this.sendText('', true);
      return;
    }
    const text = this.buffer;
    this.buffer = '';
    this.sendText(text, final);
  }

  /** Speak a complete line immediately (used for fallbacks and nudges). */
  say(text) {
    this.sendText(text, true);
  }

  sendText(token, last) {
    if (this.closed || this.ws.readyState !== 1) return;
    this.speaking = !last;
    this.ws.send(
      JSON.stringify({
        type: 'text',
        token,
        last,
        // Let the caller cut in at any point — this is a conversation, not a
        // voicemail. `preemptible` lets a new reply replace a stale one.
        interruptible: true,
        preemptible: true,
      })
    );
  }

  /* ---------------------------------------------------------------- *
   * Interruption
   * ---------------------------------------------------------------- */

  onInterrupt(msg) {
    this.log.info('caller.interrupt', {
      ms: msg.durationUntilInterruptMs,
      heard: (msg.utteranceUntilInterrupt || '').slice(-60),
    });
    // Kill the in-flight generation so the model stops producing tokens we
    // would otherwise have to throw away.
    this.abort?.abort();
    this.abort = null;
    this.buffer = '';
    this.speaking = false;
    // Record what the caller actually heard, so the model's next turn is
    // grounded in reality rather than in text it never got to say.
    if (msg.utteranceUntilInterrupt) {
      this.messages.push({
        role: 'assistant',
        content: `${msg.utteranceUntilInterrupt} [interrupted by caller]`,
      });
    }
  }

  onDtmf(digit) {
    this.log.info('caller.dtmf', { digit });
    // 0 always reaches a human. A cheap, reliable escape hatch.
    if (digit === '0') {
      this.say('Putting you through to the on-call manager.');
      setTimeout(() => this.end('dtmf_transfer', { transferTo: config.twilio.onCallNumber }), 2000);
    }
  }

  /* ---------------------------------------------------------------- *
   * Silence handling
   * ---------------------------------------------------------------- */

  armSilenceTimer() {
    this.clearSilenceTimer();
    if (this.closed) return;
    this.silenceTimer = setTimeout(() => {
      if (this.closed) return;
      if (this.silenceNudges >= config.agent.maxSilenceNudges) {
        this.say("I'll let you go — call back any time and we'll pick right up.");
        setTimeout(() => this.end('silence'), 3000);
        return;
      }
      this.say(SILENCE_NUDGE[Math.min(this.silenceNudges, SILENCE_NUDGE.length - 1)]);
      this.silenceNudges += 1;
      this.armSilenceTimer();
    }, config.agent.silenceNudgeSeconds * 1000);
  }

  clearSilenceTimer() {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.silenceTimer = null;
  }

  /* ---------------------------------------------------------------- *
   * History management
   * ---------------------------------------------------------------- */

  trimHistory() {
    // Keep the system prompt plus the last 24 messages (12 exchanges).
    const MAX = 25;
    if (this.messages.length <= MAX) return;
    const system = this.messages[0];
    this.messages = [system, ...this.messages.slice(-(MAX - 1))];
  }

  /* ---------------------------------------------------------------- *
   * Ending
   * ---------------------------------------------------------------- */

  end(reason, { transferTo } = {}) {
    if (this.closed) return;
    this.log.info('call.close_requested', { reason, transferTo: transferTo ? redactPhone(transferTo) : null });
    if (this.ws.readyState === 1) {
      this.ws.send(
        JSON.stringify({
          type: 'end',
          handoffData: JSON.stringify({ reason, transferTo: transferTo || null }),
        })
      );
    }
    this.close();
    try {
      this.ws.close();
    } catch {
      /* already gone */
    }
  }
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}
