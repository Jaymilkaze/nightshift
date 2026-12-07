# Devpost submission — copy and paste

---

## Project name

**Nightshift**

## Tagline (one line)

An after-hours emergency dispatcher that actually dispatches — triage, safety advice, a quoted price, a booked technician and a text confirmation, in one phone call.

## Track

**Track 1 — The Voice AI Agent**

## Inspiration

A pipe bursts at 2am. The homeowner calls the plumber and gets "our offices are
closed, please call back at 8am." They call the next plumber on Google. That is
a $600 job and a customer lost — and it happens every night, to every small
trade business in the country.

Hiring a night dispatcher costs $45,000 a year. An answering service costs
$300–800 a month and reads from a script: it cannot tell you whether your boiler
is safe to touch, and it cannot put a technician on the road.

We wanted to build the thing those businesses actually need, not a chatbot with
a phone number. The test we set ourselves was simple: **would a frightened
person at 2am be glad they called this?**

## What it does

Nightshift answers the after-hours line for a plumbing and heating company. In
one call it:

1. **Triages** the problem into one of nine issue types, each with its own
   urgency tier, price, required questions and safety script.
2. **Keeps people safe.** A gas smell abandons the booking flow entirely: leave
   the building, call 911, do not touch the switches. Water near electrics gets
   the breaker advice.
3. **Talks them down.** For a burst pipe it walks the caller to the main
   shut-off valve *before* asking for their name.
4. **Quotes honestly.** It states the diagnostic fee and hourly rate out loud
   before booking. No surprise invoice at the door.
5. **Books a technician.** Checks the ZIP against the service area, offers real
   arrival windows, assigns a technician with the right skills who is actually
   on call, and creates a job with a reference.
6. **Confirms by text** while the caller is still on the line.
7. **Knows its limits.** No card payments, no promises of a specific minute, no
   discussing someone else's account. Escalates to a human on request, on
   abuse, or after two failed attempts to understand.

## Who it's for

Independent plumbing, HVAC and electrical contractors — roughly 120,000
businesses in the US alone, nearly all too small to staff a night line. Also
directly reusable for locksmiths, restoration crews, veterinary emergency
lines, and any trade where the call is urgent and the office is closed.

## How we built it

**Twilio Conversation Relay** over a WebSocket, with Twilio handling STT, TTS,
turn detection and barge-in, and our server bringing the LLM and the business
logic.

- **Node.js 20**, Express for the webhooks, `ws` for the relay socket.
- **LLM:** OpenAI `gpt-4o-mini` by default, Anthropic `claude-sonnet-4-5` by
  changing one environment variable. Both are normalised to a single streaming
  event interface.
- **Voice:** Google Chirp 3 HD (`en-US-Chirp3-HD-Aoede`) — warmer and clearer
  on a phone line than the legacy Polly voices.
- **Turn-taking:** Twilio's semantics-aware turn detection
  (`turnDetection=true`, `turnMinSilence=350`), not a fixed silence timer.
  `interruptSensitivity=medium` and `ignoreBackchannel=true` so "mm-hm" does not
  cut the agent off.
- **Tools:** nine functions — `lookup_customer`, `check_service_area`,
  `get_issue_guidance`, `find_appointment_slots`, `book_job`, `lookup_job`,
  `send_confirmation_sms`, `transfer_to_on_call`, `end_call`.
- **State:** a JSON file with atomic writes. Deliberately boring; swapping to
  Postgres means reimplementing six functions.

### The three details that made it feel like a person

**1. Sentence-level speech buffering.** We do not forward raw LLM tokens.
Twilio's TTS restarts prosody on every fragment, which sounds robotic. We
accumulate tokens and flush on a sentence boundary once we have 24 characters,
or at the last space past 90. The caller hears whole clauses, and the first
clause still lands in a few hundred milliseconds.

**2. Interruption that is grounded in reality.** When a caller cuts in, we abort
the in-flight LLM stream with an `AbortController` — but we also push an
assistant message into the history reading
`"<what they actually heard> [interrupted by caller]"`. Without that, the model
believes it finished its sentence and repeats itself on the next turn. This is
the most common "why does my voice agent keep repeating itself" bug, and it is
fixed in six lines.

**3. A prompt written for a mouth, not a screen.** One question per turn. No
lists, no markdown, no "Certainly". A persona that is calm rather than chirpy,
because it is 2am. And an ordering rule that matters more than any of it:
**reassurance before paperwork.** Shut-off advice before the address. Price
before the booking.

## Challenges we ran into

- **Turn detection tuning.** The default silence timer made the agent talk over
  thoughtful callers. Switching to Twilio's semantics model and setting
  `turnMinSilence=350` was the single biggest naturalness win — but 300ms cut
  people off mid-sentence, and 500ms felt sluggish. 350 is the sweet spot.
- **Backchannels.** "Yeah", "okay", "uh-huh" were interrupting the agent
  constantly. `ignoreBackchannel=true` fixed it, and `interruptSensitivity=medium`
  stopped the remaining false positives.
- **Double replies.** `reportInputDuringAgentSpeech` defaults to `none` now, but
  if you turn it on you get half-transcripts while the agent is speaking, and
  the model answers the same thing twice. We leave it off.
- **The price conversation.** Early versions buried the call-out fee. That is a
  real-world failure — the customer discovers it at the door and refuses to pay.
  We made the prompt state the fee before booking, and made `book_job` require
  the caller to have heard it.
- **Signature validation on the WebSocket.** Twilio signs the upgrade request
  the same way it signs a webhook, but the URL must be the `wss://` form. Getting
  that wrong produces a 403 that looks like a network problem.

## Accomplishments we're proud of

- A judge can call a real number and be flooded, frozen or gassed within ten
  seconds, and the agent behaves correctly in all three cases.
- 26 unit tests and a full WebSocket end-to-end harness, both runnable with **no
  API key** — so anyone can verify the wiring in under a minute.
- The safety override is not a prompt suggestion; it is a separate tier in the
  data model that short-circuits the booking flow.
- It sounds like a person. Not "impressive for an AI" — like a person.

## What we learned

Voice is not text with a speaker attached. The things that make a text agent
good — thoroughness, completeness, listing your options — make a voice agent
unbearable. A good phone agent says less, asks one thing at a time, and knows
when to stop talking. Most of our engineering effort went into *removing*
things: fewer words, fewer questions, fewer options per turn.

The other lesson: the moment of consequence is where voice agents live or die.
Anyone can build a demo that chats. The value is in the thirty seconds where
the caller is panicking and the agent has to be right.

## What's next

- Swap the JSON store for Postgres and add a dispatcher dashboard.
- Multi-language via Conversation Relay's `lang` token attribute — Boston has a
  large Spanish- and Portuguese-speaking population, and an emergency line that
  only speaks English is a real gap.
- Outbound follow-up calls: "your technician is 15 minutes away."
- A confidence check on the triage classification, with automatic escalation to
  a human when the model is unsure.

## Built with

`twilio` · `conversation-relay` · `node.js` · `express` · `websocket` ·
`openai` · `anthropic` · `google-chirp3` · `deepgram`

## Try it

**Call:** `<YOUR_TWILIO_NUMBER>` *(replace with the number you bought)*

Try saying:
- "My basement is flooding and I can't find the shut-off valve."
- "I've got no heat and it's freezing in here."
- "I smell gas in the kitchen."
- "What's the status of job NG-1004?"

**Or trigger an outbound call to yourself:**

```bash
curl -X POST https://<YOUR_HOST>/api/demo-call \
  -H "content-type: application/json" \
  -H "x-demo-secret: YOUR_DEMO_SECRET" \
  -d '{"to":"+1YOURNUMBER"}'
```

**Repo:** `https://github.com/Jaymilkaze/nightshift` (MIT)

---

## Short version (if the form has a 500-character limit)

> Nightshift is an after-hours emergency dispatcher for a plumbing company. It
> triages the problem, gives safety advice (shut off the water; leave the
> building if you smell gas), quotes the call-out fee, books a technician with
> the right skills, and texts a confirmation — in one call. Built on Twilio
> Conversation Relay with OpenAI or Anthropic, nine tool functions, real
> barge-in, and Twilio's semantics-aware turn detection. MIT licensed, 26 tests,
> callable by judges.
