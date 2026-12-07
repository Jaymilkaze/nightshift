---
name: Feature request
about: Suggest a capability, a tool, or a change to how the agent behaves
title: 'feat: '
labels: ['enhancement', 'needs-triage']
assignees: []
---

## The problem

<!-- What is the caller or the operator unable to do today? Describe the
situation, not the solution. "A caller who is hard of hearing cannot tell when
it is their turn" beats "add a beep". -->

## Proposed change

<!-- What you would like to happen. If it is a new tool, sketch the inputs and
the one-sentence `say` it would return. -->

## Which layer

- [ ] Prompt / persona (`src/agent/prompt.js`)
- [ ] Voice loop (`src/agent/session.js`)
- [ ] LLM layer (`src/agent/llm.js`)
- [ ] A tool (`src/tools/index.js`)
- [ ] Data / triage catalogue (`src/data/db.js`)
- [ ] TwiML / voice settings (`src/twiml.js`)
- [ ] Ops, deployment, docs

## Does it affect safety?

<!-- Gas, carbon monoxide, electrical-near-water, or anything a caller might do
to themselves while on the call. If yes, explain why the change is still safe. -->

- [ ] No
- [ ] Yes — explained below

## Alternatives considered

<!-- Including "do nothing". -->
