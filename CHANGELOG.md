# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] — 2026-12-07

First public release. Built for the Twilio Voice AI Hackathon, Track 1.

### Added

- **Conversation Relay integration.** `<Connect><ConversationRelay>` TwiML with
  Twilio's semantics-aware turn detection, backchannel filtering, DTMF
  detection and interruptible greetings.
- **The voice loop** (`src/agent/session.js`): sentence-level speech buffering,
  barge-in via `AbortController`, history grounding on interruption, a silence
  watchdog with two nudges, and a hard call cap.
- **Dual LLM providers** (`src/agent/llm.js`): OpenAI and Anthropic normalised
  to one streaming event interface, plus a deterministic `mock` provider for
  tests and keyless demos.
- **Nine tools**: `lookup_customer`, `check_service_area`,
  `get_issue_guidance`, `find_appointment_slots`, `book_job`, `lookup_job`,
  `send_confirmation_sms`, `transfer_to_on_call`, `end_call`.
- **Triage catalogue** of nine issue types with urgency tiers, prices,
  must-ask questions and safety scripts. `gas_smell` is a separate `safety`
  tier that short-circuits booking.
- **Dispatcher persona** (`src/agent/prompt.js`): one question per turn, no
  lists, price disclosed before booking, reassurance before paperwork.
- **Data layer** (`src/data/db.js`): service area by ZIP, technicians with
  skills and on-call status, round-robin assignment, atomic JSON persistence.
- **Security**: Twilio signature validation on every webhook and on the
  WebSocket upgrade, shared-secret outbound dialler with per-IP rate limiting,
  E.164 validation, phone redaction in logs.
- **Ops**: structured JSON-lines logging bound to `callSid`, `/health`, a
  judge-friendly landing page, graceful shutdown.
- **Tests**: 26 unit tests and a 14-check end-to-end WebSocket harness, both
  runnable with no API key.
- **Pre-flight smoke test** (`npm run smoke`) covering env, credentials, the
  number's webhook, the LLM key and public reachability.
- **Deployment**: Dockerfile (non-root, healthcheck), Railway, Render and
  Fly.io configs.
- **Docs**: architecture, testing, conversation flows, Devpost text, demo
  script, submission checklist, and the ideas considered.

[1.0.0]: https://github.com/Jaymilkaze/nightshift/releases/tag/v1.0.0
