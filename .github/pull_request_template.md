# Pull request

## What this changes

<!-- One paragraph. What is different after this PR, from a caller's point of view? -->

## Why

<!-- The problem it solves. Link the issue: Closes #123 -->

## Type

- [ ] Bug fix
- [ ] New feature or tool
- [ ] Prompt / persona change
- [ ] Voice or TwiML tuning
- [ ] Docs
- [ ] Chore / dependency

## How I tested it

<!-- "It works" is not a test. Tick what you ran and paste the output. -->

- [ ] `npm test` — 26/26
- [ ] `npm run simulate` — 14/14
- [ ] `npm run smoke` against a real Twilio number
- [ ] A real phone call (paste the transcript or a recording link below)

```
paste test output here
```

## Safety review

<!-- Required if this touches the prompt, the triage catalogue, or a tool that
can book, transfer or text. -->

- [ ] This does not change any safety behaviour (gas, CO, electrical-near-water)
- [ ] This changes safety behaviour and I have explained why it is still safe:

## Checklist

- [ ] No `.env`, keys or customer data in the diff
- [ ] New behaviour has a test
- [ ] Docs updated if a variable, tool or endpoint changed
- [ ] Commit messages follow Conventional Commits
- [ ] I have not bumped the version in `package.json`
