---
name: Call quality report
about: The agent works, but it does not sound or behave right on a real call
title: 'call: '
labels: ['call-quality', 'needs-triage']
assignees: []
---

<!--
This template exists because "it sounds robotic" is a real bug report and a
useful one, but only if we know which part sounded wrong. Voice quality is the
product; treat this as seriously as a crash.
-->

## What sounded wrong

- [ ] Robotic or choppy speech (fragments instead of clauses)
- [ ] Long pause before the agent replies
- [ ] Agent talks over me, or does not stop when I interrupt
- [ ] Agent repeats the sentence I cut it off in
- [ ] Agent cuts me off while I am still talking
- [ ] Agent answers a question I did not ask
- [ ] Agent is too verbose / reads a list aloud
- [ ] Agent sounds chirpy or robotic in tone, not calm
- [ ] Wrong voice or accent
- [ ] Audio clipping or volume

## The exchange

<!-- Paste the transcript, marking where you interrupted with [interrupt]. -->

```
Agent:
Caller:
Agent:
```

## Settings in play

| | |
|---|---|
| `TTS_VOICE` | |
| `TURN_DETECTION` | |
| `TURN_MIN_SILENCE` | |
| `INTERRUPT_SENSITIVITY` | |
| `IGNORE_BACKCHANNEL` | |
| `LLM_PROVIDER` / model | |

## Network

<!-- Latency matters. If you can, note your region and whether you were on
mobile data, wifi, or a landline. -->
