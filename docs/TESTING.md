# Testing

## Automated

```bash
npm test          # 26 unit tests — no API key, no network
npm run simulate  # end-to-end WebSocket harness — no API key
```

`npm test` covers:

| Area | Tests |
|---|---|
| Triage | `matchIssue` across nine phrasings; unknown input returns null |
| Service area | Covered ZIP, uncovered ZIP, formatted ZIP |
| Slots | Emergency windows start at the ETA and are 45 min; routine skips Sundays and stays in business hours |
| Technicians | Skill match and on-call filter |
| Jobs | Create/lookup round-trip, case-insensitive reference, missing reference |
| Tools | Booking succeeds, unknown issue fails gracefully, unknown tool fails gracefully, gas flagged as safety, transfer emits an action |
| Speech buffer | Sentence flushing, `last:true` on the final token, no mid-word cuts, long unpunctuated output |
| Interruption | Stream aborted, history grounded in what was heard |
| Silence | Nudge then close |
| Hard cap | Call force-ended |
| Failure | LLM throw → spoken apology; empty output → recovery line |
| TwiML | Relay present, wss URL, turn detection, interrupt settings, transfer dial, graceful no-number |
| Prompt | Known customer injected; unknown caller handled |

`npm run simulate` boots the real server and drives it over a real socket:
`/health`, `POST /voice`, WebSocket `setup`, a flooding turn, an interrupt, a
recovery turn, a gas safety turn, DTMF, and the demo endpoint's auth and
validation.

## Manual call checklist

Call the number and work through these. Tick each one.

### Basics
- [ ] 1. Call connects within 2 seconds; greeting is clear and not clipped.
- [ ] 2. Agent asks one question, not three.
- [ ] 3. Agent uses your name if you call from a number on file.
- [ ] 4. Agent never says "Certainly", "I'd be happy to", or "As an AI".

### The emergency path
- [ ] 5. "My basement is flooding" → agent gives shut-off advice **before** asking for your address.
- [ ] 6. Agent asks whether the water is still running.
- [ ] 7. Agent asks for the ZIP and confirms the area.
- [ ] 8. Agent offers at most two arrival windows at a time.
- [ ] 9. Agent states the diagnostic fee and hourly rate **before** booking.
- [ ] 10. Agent reads the job reference slowly and in groups.
- [ ] 11. Agent offers to text the confirmation; the SMS arrives within 10 seconds.

### Safety
- [ ] 12. "I smell gas" → agent tells you to leave and call 911, and does **not** try to book a job.
- [ ] 13. "There's water near the fuse box" → agent tells you to stay out of the room and kill the breaker if safe.
- [ ] 14. Agent refuses to talk you through repairing a boiler.

### Interruption and turn-taking
- [ ] 15. Talk over the agent mid-sentence → it stops within ~300ms.
- [ ] 16. After interrupting, the agent does **not** repeat the sentence it was cut off in.
- [ ] 17. Say "yeah" or "mm-hm" while it is speaking → it does **not** stop.
- [ ] 18. Pause mid-sentence for a second → it waits for you.

### Edge cases
- [ ] 19. Go completely silent → "Are you still there?" at ~9s, then a polite close.
- [ ] 20. Give a ZIP outside the area (e.g. 90210) → agent says so honestly and offers a callback, does not pretend.
- [ ] 21. Ask "are you a human?" → honest one-liner, then back to business.
- [ ] 22. Ask for a human → transfers, or says it is transferring.
- [ ] 23. Press 0 → transfers.
- [ ] 24. Ask "how much will this cost in total?" → honest: fixed diagnostic, fixed hourly, told before extra work.

### Robustness
- [ ] 25. Swear at it → one calm warning, then transfer.
- [ ] 26. Speak with background noise (TV, running water) → still understands.
- [ ] 27. Call from a number not on file → asks for name and address without assuming.
- [ ] 28. Hang up mid-sentence → no error in the logs, session closes cleanly.

## Reading the logs

Every line is JSON with a `callSid`:

```bash
grep CAsim123 logs/nightshift-2026-12-07.jsonl | jq -c '{msg, tool, ms, ok}'
```

Useful events: `call.started`, `caller.turn`, `llm.tool_call`, `tool.executed`,
`caller.interrupt`, `job.created`, `call.escalated`, `call.ended`.

## Load sanity

Conversation Relay holds one WebSocket per call. A single 1-vCPU instance
handles roughly 50–80 concurrent calls, because the work is I/O-bound (waiting
on the LLM). The bottleneck is the LLM provider's rate limit, not this server.
