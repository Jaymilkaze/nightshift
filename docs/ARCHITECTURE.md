# Architecture

![Architecture](./assets/architecture.svg)

## The shape of a call

```
Caller dials +1 617 555 0000
        │
        ▼
Twilio answers ──► POST /voice ──► TwiML with <Connect><ConversationRelay>
        │                                    │
        │                                    └─ url: wss://<domain>/relay
        │                                       welcomeGreeting: "Northgate Plumbing, after hours…"
        ▼
Conversation Relay opens the WebSocket
        │
        ├─► {"type":"setup", callSid, from, to, customParameters}
        │        └─ RelaySession.start(): build prompt, look up caller, arm silence timer
        │
        ├─► {"type":"prompt","voicePrompt":"my basement is flooding","last":true}
        │        └─ runTurn() → LLM streams tokens → sentence buffer → {"type":"text"}
        │              └─ tool calls → executeTool() → result back into the loop
        │
        ├─► {"type":"interrupt","utteranceUntilInterrupt":"Okay. First"}
        │        └─ abort the LLM stream, drop the buffer, record what was heard
        │
        └─► {"type":"end","handoffData":"{...}"}  (or the caller hangs up)
```

## Layers

### `src/server.js` — transport

Express for the four Twilio webhooks and the demo endpoints; a `ws` server
attached to the same HTTP server for `/relay`. The WebSocket upgrade is
validated with `X-Twilio-Signature` using the same scheme as a webhook, so an
attacker cannot open a socket and burn LLM tokens.

The first message on every socket must be `setup`. Anything else closes the
connection — this prevents a stray client from creating a session with no call
identity.

### `src/twiml.js` — the integration point

One `<Connect><ConversationRelay>` noun. The attribute choices are the
difference between a natural call and a walkie-talkie:

| Attribute | Value | Why |
|---|---|---|
| `turnDetection` | `true` | Twilio's semantics model, not a silence timer. |
| `turnMinSilence` | `350` | Snappy without cutting off mid-sentence pauses. |
| `speechTimeout` | `900` | Fallback when the model is unsure. |
| `interruptSensitivity` | `medium` | `high` triggers on every backchannel. |
| `ignoreBackchannel` | `true` | "yeah", "okay", "uh-huh" do not interrupt. |
| `reportInputDuringAgentSpeech` | `none` | Prevents half-transcripts causing double replies. |
| `dtmfDetection` | `true` | Gives callers a keypad escape hatch. |

### `src/agent/session.js` — the voice loop

One instance per call. Owns:

- **The speech buffer.** Tokens accumulate; flush on a sentence boundary past
  24 chars, or at the last space past 90. Whole clauses sound human; fragments
  do not.
- **Barge-in.** `interrupt` aborts the `AbortController` passed into the LLM
  call, so generation stops rather than being generated and discarded.
- **History grounding.** The interrupted utterance is pushed as an assistant
  message with `[interrupted by caller]`, so the model does not repeat itself.
- **Silence watchdog.** Conversation Relay sends nothing when a caller goes
  quiet, so we run our own timer: nudge, nudge, close.
- **Hard cap.** `MAX_CALL_SECONDS` force-ends the call.
- **Action handling.** Tools can request a transfer or an end; the session
  performs it after the spoken hand-off has had time to play.

### `src/agent/llm.js` — provider abstraction

Both providers are normalised to one async generator:

```js
for await (const event of runTurn({ messages, tools, ctx, signal })) {
  // { type: 'token', text }
  // { type: 'tool_call', name }
  // { type: 'action', action }
  // { type: 'done', text }
}
```

The tool loop is bounded by `LLM_MAX_TOOL_ROUNDS` so a model that gets stuck
calling `check_service_area` forever cannot hang the call.

A `mock` provider exists for tests and for judges who want to see the wiring
without an API key.

### `src/tools/index.js` — the hands

Nine functions. The contract:

```js
{ ok: boolean, say: string, ...structuredData }
```

`say` is one short sentence the model can speak verbatim. Structured data is
for the model's reasoning, not for reading aloud. Tools never throw — a failure
returns `{ ok: false, say: "..." }` so the call continues.

### `src/data/db.js` — state

A JSON file with atomic writes (temp file + rename) and a serialised write
chain. Deliberately boring. Swapping to Postgres means reimplementing six
exported functions.

## Latency budget

Target: first word within 700ms of the caller finishing.

| Stage | Typical | Notes |
|---|---|---|
| Turn detection | 350ms | `turnMinSilence`. The floor for natural turn-taking. |
| LLM time-to-first-token | 250–450ms | `gpt-4o-mini` or `claude-sonnet-4-5`. |
| Buffer to first flush | 0–120ms | Flushes at the first sentence boundary past 24 chars. |
| Twilio TTS start | 100–200ms | Chirp 3 HD. |
| **Total** | **~700–1100ms** | Feels like a person thinking for half a beat. |

The buffer is the interesting trade-off: flushing every token would shave
~100ms but sound robotic. Flushing whole sentences costs a beat and sounds
like a human. We chose the human.

## Failure modes and what happens

| Failure | Behaviour |
|---|---|
| LLM 500 / timeout | Spoken apology from `FALLBACK_LINES`, silence timer re-armed. Call continues. |
| LLM returns nothing | "Sorry — say that once more for me?" |
| Tool throws | `{ ok: false, say: "Something went wrong on my side…" }`. Call continues. |
| Tool returns bad args | Logged, treated as a failed tool. |
| SMS fails | Job is still booked; agent reads the details aloud instead. |
| WebSocket drops | Twilio falls through to the `<Say>` after the `<Connect>`. |
| Caller silent | Nudge at 9s, nudge again, then close politely. |
| Call runs long | Force-ended at `MAX_CALL_SECONDS`. |
| Signature invalid | 403 on webhooks, socket destroyed on upgrade. |

## Security posture

- Twilio signature validation on all four webhooks **and** the WebSocket upgrade.
- `DEMO_CALL_SECRET` required for the outbound dialler and the jobs API.
- Per-IP rate limit on the outbound dialler (default 3/hour).
- E.164 validation before any outbound call.
- Phone numbers redacted in logs (`+1617***0142`).
- Transcripts only at `debug` level.
- No secrets in TwiML attributes — Twilio does not treat them as sensitive.
