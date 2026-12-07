# Demo video script

**Target: 2:45. Hard limit: 3:00.**
**The live call must be visible in the first 10–15 seconds.**

Record at 1080p, 30fps. Screen capture of the phone (mirrored to desktop via
QuickTime / scrcpy / Samsung DeX) plus a small picture-in-picture of the
terminal log. No intro animation, no logo sting, no "hi I'm..." — the first
frame is a phone ringing.

---

## 0:00 – 0:12 · The call starts before you explain anything

**VISUAL:** Split screen. Left: a phone screen, ringing, number visible. Right:
the terminal, `call.started` scrolling.

**AUDIO:** Ring. Click. The agent's greeting.

> **AGENT:** Northgate Plumbing, after hours. This is Mara. What's going on tonight?

**VISUAL:** The caller speaks. Subtitles appear in sync.

> **CALLER:** My basement is flooding, there's water everywhere.

**VISUAL:** Cut to the terminal — `tool.executed get_issue_guidance` — then back
to the call.

> **AGENT:** Okay. First — can you get to the main shut-off valve?

**ON-SCREEN TEXT (lower third, 2s):** *Nightshift — an after-hours dispatcher that actually dispatches.*

> **NARRATION (V.O., calm, not salesy):** "This is a real call to a real Twilio number. No edits."

---

## 0:12 – 0:40 · The thing that makes it different

**VISUAL:** Stay on the call. Terminal inset shows `get_issue_guidance` returning
`tier: emergency`, `diagnostic: 189`.

> **AGENT:** Turn it clockwise until the water stops. If water is near any outlets or the fuse box, stay out of that room.
> **CALLER:** Okay… okay, it's stopping.
> **AGENT:** Good. Is it still running now, or has it stopped?

**NARRATION:** "Notice the order. It gave her the shut-off advice before it asked
for her name. In an emergency, reassurance comes before paperwork — and that
ordering is a deliberate design decision, not something the model figured out on
its own."

**VISUAL:** Terminal: `tool.executed check_service_area` → `covered: true, depot: Beacon Hill, driveMinutes: 17`.

> **AGENT:** That's in our area — the Beacon Hill crew is about seventeen minutes out. I've got a window from 2:45 to 3:30, or 3:30 to 4:15. Which works better?

**NARRATION:** "Two options, not five. A caller in a flooded basement cannot hold
five options in their head."

---

## 0:40 – 1:05 · It has authority

**VISUAL:** Terminal: `tool.executed book_job` → `reference: NG-1004`.

> **AGENT:** Before I book it — the diagnostic is one hundred eighty-nine dollars, and it's one hundred forty-five an hour after that. You'll be told before anything beyond the diagnostic. Want me to go ahead?
> **CALLER:** Yeah, go ahead.
> **AGENT:** Booked. Reference N G dash one zero zero four. Danny is scheduled for 2:45 to 3:30. Want me to text you that?

**VISUAL:** Cut to the phone — an SMS arrives. Show it clearly for 2 seconds.

> **SMS:** Northgate Plumbing & Heating: job NG-1004 is booked for 2:45–3:30 AM. Reply to this message to reach the office.

**NARRATION:** "It quoted the price before it booked, because a dispatcher who
hides the call-out fee creates an angry customer at the door. And it assigned
Danny — who is on call, and who has the right skills for a flood."

---

## 1:05 – 1:30 · The safety override

**VISUAL:** New call. Same number.

> **AGENT:** Northgate Plumbing, after hours. This is Mara. What's going on tonight?
> **CALLER:** I think I smell gas in the kitchen.
> **AGENT:** Leave the building right now. Don't touch any light switches or appliances. Call 911 from outside.

**VISUAL:** Terminal: `get_issue_guidance` → `tier: safety`. No `book_job` call
appears.

**NARRATION:** "The booking flow is abandoned entirely. Gas is a separate tier in
the data model, not a suggestion in a prompt — the agent cannot book a gas job
even if it wanted to. It tells her to leave, and it stays on the line."

> **CALLER:** Are you serious?
> **AGENT:** Yes. Please go outside now. I'll stay on the line.

---

## 1:30 – 1:55 · Interruption — the hard part

**VISUAL:** Back to a live call. Let the agent start a long sentence, then talk
over it.

> **AGENT:** That's in our area — the Beacon Hill crew is about seventeen minutes out. I've got a window from 2:45 to 3:30, or—
> **CALLER:** —wait, is that tonight or tomorrow?
> **AGENT:** Tonight. 2:45 to 3:30 this morning.

**VISUAL:** Terminal inset: `caller.interrupt` with `durationUntilInterruptMs: 280`.

**NARRATION:** "It stopped in under three hundred milliseconds, and it answered
the actual question instead of restarting its list. That works because when a
caller cuts in, we write what she *heard* into the conversation history — not
what the model intended to say. Without that, the model thinks it finished and
repeats itself. It's the most common bug in voice agents, and it's six lines of
code."

---

## 1:55 – 2:15 · The awkward cases

**VISUAL:** Quick cuts, each 4–5 seconds, with a small caption.

> **CALLER:** Are you a human?
> **AGENT:** No, I'm the after-hours dispatcher — a very good one, I hope. Now, tell me about the water.

> **CALLER:** I'm in Beverly Hills, 90210.
> **AGENT:** We don't cover 90210 — we're Boston metro only. I can take your details and have the office call you in the morning, or point you to someone local. Which would you prefer?

> *(8 seconds of silence)*
> **AGENT:** Are you still there?

**NARRATION:** "Honest about being an AI. Honest about the service area instead
of pretending. And it notices when you've gone quiet, instead of sitting there
in silence."

---

## 2:15 – 2:40 · Under the hood, fast

**VISUAL:** Cut to the architecture diagram. Animate the path: Caller → Twilio →
WebSocket → LLM → Tools → back.

**NARRATION:** "Twilio Conversation Relay handles speech-to-text, text-to-speech,
turn detection and barge-in. We bring the LLM and the business logic. Nine tool
functions, OpenAI or Anthropic behind one interface, Twilio's semantics-aware
turn detection rather than a silence timer, and sentence-level speech buffering
so it sounds like a person instead of a token stream."

**VISUAL:** Terminal, `npm test` — 26 passing. Then `npm run simulate` — all
checks passed.

**NARRATION:** "Twenty-six tests and a full WebSocket end-to-end harness, both
runnable with no API key. MIT licensed."

---

## 2:40 – 2:50 · Close

**VISUAL:** Back to the phone. The agent's closing line from the first call.

> **AGENT:** You're welcome. Try to get some sleep — Danny will be there soon.

**VISUAL:** End card. Number, repo URL, "MIT licensed".

**NARRATION:** "Nightshift. Call it. Flood a basement."

---

## Production notes

**Do:**
- Show the phone screen, not a browser tab. It has to look like a phone call.
- Keep the terminal inset small and legible — judges like seeing the tool calls.
- Use real subtitles, burned in. Many judges watch muted first.
- Record the audio from the phone's earpiece via a 3.5mm splitter or use the
  Twilio call recording, not the laptop microphone. Phone audio through a room
  mic sounds like a demo; direct audio sounds like a product.

**Don't:**
- Don't open with a logo, a title card, or you talking to camera.
- Don't speed up the call. The pauses are the point.
- Don't use background music under the call audio. It makes it sound staged.
- Don't exceed 3:00. Devpost will not accept it.

**Shot list to capture before editing:**

| # | Shot | Length |
|---|---|---|
| 1 | Phone ringing, number visible | 3s |
| 2 | Full flooding call, unedited | 55s |
| 3 | SMS arriving on the phone | 4s |
| 4 | Full gas call | 20s |
| 5 | Interruption, from a third call | 15s |
| 6 | "Are you a human?" | 5s |
| 7 | Out-of-area ZIP | 6s |
| 8 | Silence nudge | 6s |
| 9 | Terminal: `npm test` | 4s |
| 10 | Terminal: `npm run simulate` | 4s |
| 11 | Architecture diagram | 8s |
| 12 | Closing line + end card | 8s |

Total raw: ~2:20. Leaves 25 seconds for narration to breathe.
