# Contributing to Nightshift

Thanks for taking the time to contribute. This is a small, focused codebase —
the goal is a phone agent that sounds like a person and behaves correctly when
someone is panicking. Changes are judged against that.

## Ground rules

1. **Never commit `.env` or any credential.** `.gitignore` covers it; do not
   work around it. If you think you have leaked a key, see [SECURITY.md](./SECURITY.md).
2. **Keep the voice loop small.** `src/agent/session.js` is the heart of the
   project. Prefer a clear ten-line change over a clever fifty-line one.
3. **Tools never throw.** Every tool returns `{ ok, say, ...data }`. A failure
   becomes a spoken apology, never dead air.
4. **No invented facts in the prompt.** Prices, windows, technician names and
   job references come from tools only.
5. **Safety rules are not negotiable.** Gas, carbon monoxide and
   electrical-near-water short-circuit the booking flow. Do not "improve" that
   by making it a suggestion.

## Local development loop

```bash
git clone https://github.com/Jaymilkaze/nightshift.git
cd nightshift
npm install
cp .env.example .env      # fill in DOMAIN, Twilio, and one LLM key
npm run dev               # node --watch
```

You do **not** need Twilio credentials or an API key to work on most of the
codebase:

```bash
LLM_PROVIDER=mock npm start   # boots with a deterministic fake model
npm test                      # 26 unit tests
npm run simulate              # 14-check WebSocket end-to-end
```

## The test bar

A pull request is ready when:

- `npm test` passes (26/26).
- `npm run simulate` passes (14/14).
- New behaviour has a test. If it touches the speech buffer, interruption,
  silence handling or a tool, it needs a test — those are the parts that break
  silently on a real call.
- If you changed a TwiML attribute, say in the PR which attribute and why. The
  defaults in `src/twiml.js` were tuned on real calls; changing one without a
  reason regresses the feel.

## Adding a tool

1. Write the function in `src/tools/index.js`. Return `{ ok, say, ...data }`.
   `say` must be one short sentence, speakable, with no symbols or URLs.
2. Add its JSON schema to `TOOL_DEFINITIONS`. Keep the description imperative —
   the model reads it as an instruction.
3. Register it in `IMPLEMENTATIONS`.
4. Add a test that calls `executeTool()` directly and asserts the `say` field
   and the structured result.

## Commit messages

Conventional Commits, loosely enforced:

```
feat: add outbound "technician is 15 minutes away" call
fix: do not repeat the interrupted sentence on the next turn
docs: correct the ngrok hostname example
test: cover the out-of-area ZIP path
chore: bump twilio to 5.5.0
```

The subject line is imperative and under 72 characters. The body explains
*why*, not *what* — the diff already says what.

## Pull requests

- One logical change per PR.
- Fill in the PR template. The "how did you test it" section is the one that
  matters; "it works" is not a test.
- If the change affects the call experience, include a short transcript or a
  recording link.
- Do not bump the version in `package.json` — that happens at release.

## Code style

- ES modules, Node 20+, no build step.
- Two-space indent, single quotes, semicolons. `.editorconfig` handles the rest.
- Prefer `const`, early returns, and small functions.
- Comments explain *why*. The existing code is heavily commented on purpose —
  match that density where a decision is non-obvious, and stay quiet where it
  is not.

## Reporting a bug

Use the bug report template. The most useful thing you can include is the
`callSid` and the matching log lines:

```bash
grep <callSid> logs/*.jsonl | jq -c '{ts, msg, tool, ms, ok}'
```

## Code of conduct

By participating you agree to the [Code of Conduct](./CODE_OF_CONDUCT.md).
