---
name: Bug report
about: Something behaves wrong on a call, or the server will not start
title: 'bug: '
labels: ['bug', 'needs-triage']
assignees: []
---

## What happened

<!-- One or two sentences. What did you expect, and what did you get? -->

## Where in the call

<!-- Tick the closest. This tells us which layer to look at first. -->

- [ ] Server will not boot / config error
- [ ] Twilio returns an error or the call does not connect
- [ ] The agent does not speak, or speaks in fragments
- [ ] The agent talks over me / does not stop when I interrupt
- [ ] The agent repeats itself after an interruption
- [ ] A tool did the wrong thing (booking, SMS, transfer)
- [ ] The agent said something it should not have
- [ ] Something else

## Steps to reproduce

1.
2.
3.

## Environment

| | |
|---|---|
| Node version (`node --version`) | |
| `LLM_PROVIDER` | |
| Model | |
| Hosting (local / ngrok / Railway / Render / Fly) | |
| Twilio number type (local / toll-free) | |

## Logs

<!--
The single most useful thing you can paste. Every line is JSON with a callSid:

  grep <callSid> logs/*.jsonl | jq -c '{ts, msg, tool, ms, ok}'

Redact phone numbers and addresses before pasting.
-->

```json

```

## Anything else

<!-- A recording, a transcript, a screenshot of the Twilio debugger. -->
