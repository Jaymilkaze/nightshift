# Security policy

## Reporting a vulnerability

**Do not open a public issue for a security problem.**

Report it privately through GitHub's
[private vulnerability reporting](https://github.com/Jaymilkaze/nightshift/security/advisories/new),
or email the maintainer listed on the GitHub profile.

Please include:

- What the issue is and where (`file:line` if you have it).
- How to reproduce it.
- What an attacker could do with it.
- Whether you have already disclosed it anywhere.

You can expect an acknowledgement within 72 hours and a fix or a mitigation
plan within 14 days for anything that affects a deployed instance.

## Scope

This project handles live phone calls, so the interesting attack surface is:

| Area | Concern |
|---|---|
| `POST /voice`, `/voice/*` | Forged TwiML requests that make the server place calls or leak config. |
| `WS /relay` | An unauthenticated socket that burns LLM tokens or injects a fake transcript. |
| `POST /api/demo-call` | An open dialler — anyone can make the account call premium-rate numbers. |
| `GET /api/jobs` | Customer names, addresses and phone numbers. |
| Prompt injection | A caller talking the agent into revealing the system prompt or another customer's data. |
| Logs | Phone numbers and addresses written to disk in the clear. |

## Built-in protections

- **Twilio signature validation** on all four webhooks *and* the WebSocket
  upgrade (`X-Twilio-Signature`, validated against the exact public URL).
  Enabled by default; `VALIDATE_TWILIO_SIGNATURE=false` exists only for local
  `curl` testing and must never be set in production.
- **Shared secret** (`DEMO_CALL_SECRET`) required for the outbound dialler and
  the jobs API. If it is unset, both endpoints are disabled rather than open.
- **Per-IP rate limit** on the outbound dialler (default 3 calls/hour).
- **E.164 validation** before any outbound call, so the dialler cannot be
  pointed at a shortcode or a malformed number.
- **Bounded blast radius**: hard call cap (`MAX_CALL_SECONDS`), tool-round cap
  (`LLM_MAX_TOOL_ROUNDS`), history trim, and a 32 kB JSON body limit.
- **PII discipline**: phone numbers are redacted in logs (`+1617***0142`);
  transcripts are only written at `debug` level.
- **No secrets in TwiML.** TwiML attributes are not treated as sensitive by
  Twilio, so nothing confidential is ever placed there.

## Operating this safely

If you deploy Nightshift for real callers:

1. Keep `VALIDATE_TWILIO_SIGNATURE=true` and make `DOMAIN` exactly match the
   public hostname. A mismatch is the usual cause of a 403 that looks like a
   network fault.
2. Set a long random `DEMO_CALL_SECRET`, and rotate it after any public demo
   period. An unrotated secret on a public repo is an open dialler.
3. Put the service behind HTTPS only. Twilio will not open a `ws://` relay.
4. Treat `data/db.json` as personal data. It contains names, addresses and
   phone numbers. Back it up encrypted, and delete it when you are done.
5. Review the prompt before pointing the agent at a new business. The safety
   rules are written for plumbing and heating; a different trade needs its own
   safety section.
6. Watch for prompt-injection attempts in the logs (`caller.turn` events). The
   agent is instructed never to reveal its instructions or discuss another
   account, but a determined caller will try.

## Supported versions

The `main` branch is the supported version. Fixes are not backported to older
tags.
