# Documentation

Everything you need beyond the [README](../README.md).

| Document | Read it when |
|---|---|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | You want to understand how a call flows through the system, the latency budget, or what happens when something fails. |
| [TESTING.md](./TESTING.md) | You are about to test, or you are debugging a call that behaved oddly. Contains the 28-point manual checklist. |
| [CONVERSATION-FLOWS.md](./CONVERSATION-FLOWS.md) | You want to hear what the agent sounds like before you build it. Eight annotated transcripts. |
| [DEVPOST.md](./DEVPOST.md) | You are filling in the submission form. Paste-ready text, plus a 500-character version. |
| [DEMO-SCRIPT.md](./DEMO-SCRIPT.md) | You are recording the video. Shot-by-shot, 2:45, live call in the first 12 seconds. |
| [SUBMISSION-CHECKLIST.md](./SUBMISSION-CHECKLIST.md) | You are close to the deadline and want to know what is left. |
| [IDEAS.md](./IDEAS.md) | You are curious why this idea and not the other two. |
| [X-POST.md](./X-POST.md) | You are posting about the project. One post plus a four-part thread. |

## The one-paragraph version

A caller dials a Twilio number. Twilio answers, runs speech-to-text, and opens a
WebSocket to this server. The server builds a system prompt from the caller's
phone number, streams the transcript to an LLM, and streams the reply back —
buffered into whole sentences so it sounds like a person rather than a
teletype. The LLM can call nine tools: look up the caller, check the ZIP,
classify the emergency, find arrival windows, book a technician, text a
confirmation, transfer to a human, or end the call. If the caller interrupts,
the in-flight generation is aborted and the history records what the caller
actually heard, so the agent does not repeat itself.

## Diagram

![Architecture](./assets/architecture.svg)

The source is [`assets/architecture.svg`](./assets/architecture.svg) — edit it
directly, it is hand-written SVG with no build step.
