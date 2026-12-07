/**
 * Nightshift — LLM layer
 * ---------------------------------------------------------------------------
 * One interface, two providers. The session handler only ever sees:
 *
 *   for await (const event of runTurn({ messages, tools, onToken }))
 *
 * Events:
 *   { type: 'token', text }        — speak this now
 *   { type: 'tool_call', name }    — a tool is about to run (for logging/UX)
 *   { type: 'action', action }     — transfer / end, handled by the session
 *   { type: 'done', text }         — the full spoken text of this turn
 *
 * Why streaming matters here: Conversation Relay speaks each token as it
 * arrives, so time-to-first-word is the whole ballgame. Waiting for a complete
 * completion adds 1–2 seconds of dead air on every turn.
 */
import { config } from '../config.js';
import { log } from '../logger.js';
import { executeTool } from '../tools/index.js';

/* ------------------------------------------------------------------ *
 * Provider adapters
 * ------------------------------------------------------------------ */

let openaiClient = null;
async function openai() {
  if (openaiClient) return openaiClient;
  const { default: OpenAI } = await import('openai');
  openaiClient = new OpenAI({ apiKey: config.llm.openaiKey, timeout: 20_000, maxRetries: 1 });
  return openaiClient;
}

let anthropicClient = null;
async function anthropic() {
  if (anthropicClient) return anthropicClient;
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  anthropicClient = new Anthropic({ apiKey: config.llm.anthropicKey, timeout: 20_000, maxRetries: 1 });
  return anthropicClient;
}

/** Convert our neutral tool schema to each provider's shape. */
function toOpenAITools(tools) {
  return tools.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));
}

function toAnthropicTools(tools) {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
  }));
}

/* ------------------------------------------------------------------ *
 * OpenAI turn
 * ------------------------------------------------------------------ */

async function* openaiTurn({ messages, tools, ctx, signal }) {
  const client = await openai();
  const convo = [...messages];
  let spoken = '';
  let rounds = 0;

  while (rounds <= config.llm.maxToolRounds) {
    rounds += 1;
    const stream = await client.chat.completions.create(
      {
        model: config.llm.openaiModel,
        messages: convo,
        tools: toOpenAITools(tools),
        tool_choice: 'auto',
        temperature: config.llm.temperature,
        max_tokens: config.llm.maxTokens,
        stream: true,
      },
      { signal }
    );

    let text = '';
    const toolCalls = [];

    for await (const chunk of stream) {
      if (signal?.aborted) return;
      const delta = chunk.choices?.[0]?.delta;
      if (!delta) continue;

      if (delta.content) {
        text += delta.content;
        spoken += delta.content;
        yield { type: 'token', text: delta.content };
      }

      for (const tc of delta.tool_calls || []) {
        const i = tc.index ?? 0;
        toolCalls[i] ||= { id: '', name: '', args: '' };
        if (tc.id) toolCalls[i].id = tc.id;
        if (tc.function?.name) toolCalls[i].name += tc.function.name;
        if (tc.function?.arguments) toolCalls[i].args += tc.function.arguments;
      }
    }

    const calls = toolCalls.filter(Boolean);
    if (!calls.length) break;

    convo.push({
      role: 'assistant',
      content: text || null,
      tool_calls: calls.map((c) => ({
        id: c.id,
        type: 'function',
        function: { name: c.name, arguments: c.args || '{}' },
      })),
    });

    for (const call of calls) {
      let args = {};
      try {
        args = JSON.parse(call.args || '{}');
      } catch {
        log.warn('llm.bad_tool_args', { callSid: ctx.callSid, tool: call.name });
      }
      yield { type: 'tool_call', name: call.name };
      const { result, action } = await executeTool(call.name, args, ctx);
      if (action) yield { type: 'action', action };
      convo.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
    }
  }

  yield { type: 'done', text: spoken.trim() };
}

/* ------------------------------------------------------------------ *
 * Anthropic turn
 * ------------------------------------------------------------------ */

async function* anthropicTurn({ messages, tools, ctx, signal }) {
  const client = await anthropic();
  // Anthropic takes the system prompt separately.
  const system = messages.find((m) => m.role === 'system')?.content || '';
  const convo = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));

  let spoken = '';
  let rounds = 0;

  while (rounds <= config.llm.maxToolRounds) {
    rounds += 1;
    const stream = await client.messages.create(
      {
        model: config.llm.anthropicModel,
        system,
        messages: convo,
        tools: toAnthropicTools(tools),
        max_tokens: config.llm.maxTokens,
        temperature: config.llm.temperature,
        stream: true,
      },
      { signal }
    );

    let text = '';
    const toolUses = [];
    let currentBlock = null;

    for await (const event of stream) {
      if (signal?.aborted) return;

      if (event.type === 'content_block_start') {
        currentBlock = event.content_block;
        if (currentBlock.type === 'tool_use') {
          toolUses.push({ id: currentBlock.id, name: currentBlock.name, json: '' });
        }
      } else if (event.type === 'content_block_delta') {
        if (event.delta.type === 'text_delta') {
          text += event.delta.text;
          spoken += event.delta.text;
          yield { type: 'token', text: event.delta.text };
        } else if (event.delta.type === 'input_json_delta') {
          const last = toolUses[toolUses.length - 1];
          if (last) last.json += event.delta.partial_json;
        }
      }
    }

    if (!toolUses.length) break;

    convo.push({
      role: 'assistant',
      content: [
        ...(text ? [{ type: 'text', text }] : []),
        ...toolUses.map((t) => ({
          type: 'tool_use',
          id: t.id,
          name: t.name,
          input: safeJson(t.json),
        })),
      ],
    });

    const results = [];
    for (const t of toolUses) {
      yield { type: 'tool_call', name: t.name };
      const { result, action } = await executeTool(t.name, safeJson(t.json), ctx);
      if (action) yield { type: 'action', action };
      results.push({ type: 'tool_result', tool_use_id: t.id, content: JSON.stringify(result) });
    }
    convo.push({ role: 'user', content: results });
  }

  yield { type: 'done', text: spoken.trim() };
}

function safeJson(s) {
  try {
    return JSON.parse(s || '{}');
  } catch {
    return {};
  }
}

/* ------------------------------------------------------------------ *
 * Public entry point
 * ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ *
 * Mock provider — no API key, deterministic, for local wiring tests.
 * Enable with LLM_PROVIDER=mock. It is deliberately dumb: it proves the
 * socket, buffering and tool plumbing work, not that the agent is smart.
 * ------------------------------------------------------------------ */

async function* mockTurn({ messages, ctx }) {
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
  const text = String(lastUser).toLowerCase();

  if (/flood|burst|water everywhere/.test(text)) {
    yield { type: 'token', text: 'Okay. First — can you get to the main shut-off valve? ' };
    yield { type: 'token', text: 'Turn it clockwise until the water stops. ' };
    yield { type: 'token', text: 'Is the water still running now?' };
  } else if (/no heat|freezing|cold/.test(text)) {
    yield { type: 'token', text: "Alright, no heat. Is the thermostat showing any power at all?" };
  } else if (/gas/.test(text)) {
    yield { type: 'token', text: 'Leave the building right now and call 911 from outside. Do not touch any switches.' };
  } else if (/address|street/.test(text)) {
    yield { type: 'token', text: 'Got it. And what is the ZIP code there?' };
  } else {
    yield { type: 'token', text: `I heard you say: ${lastUser.slice(0, 60)}. Tell me a bit more about that.` };
  }
  yield { type: 'done', text: 'mock' };
}

/* ------------------------------------------------------------------ *
 * Public entry point
 * ------------------------------------------------------------------ */

export async function* runTurn({ messages, tools, ctx, signal }) {
  const impl =
    config.llm.provider === 'mock'
      ? mockTurn
      : config.llm.provider === 'anthropic'
        ? anthropicTurn
        : openaiTurn;
  yield* impl({ messages, tools, ctx, signal });
}
