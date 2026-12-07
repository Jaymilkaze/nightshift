/**
 * Nightshift — pre-flight smoke test
 * ---------------------------------------------------------------------------
 * Run this immediately before a demo or before submitting. It checks the
 * things that silently break between "it worked yesterday" and "the judge
 * called and got silence":
 *
 *   • every required env var is present and well-formed
 *   • DOMAIN looks like a hostname, not a URL
 *   • the Twilio credentials actually authenticate
 *   • the configured number is voice-capable and points at us
 *   • the LLM key works
 *   • the public URL is reachable from outside
 *
 * Usage:  npm run smoke
 */
import 'dotenv/config';

const results = [];
const ok = (label, detail = '') => results.push({ pass: true, label, detail });
const bad = (label, detail = '') => results.push({ pass: false, label, detail });
const warn = (label, detail = '') => results.push({ pass: null, label, detail });

const env = process.env;

function checkEnv() {
  const required = [
    'DOMAIN',
    'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN',
    'TWILIO_PHONE_NUMBER',
    'ON_CALL_NUMBER',
  ];
  for (const key of required) {
    if (!env[key]) bad(`env ${key}`, 'missing');
    else ok(`env ${key}`);
  }

  const provider = (env.LLM_PROVIDER || 'openai').toLowerCase();
  if (provider === 'openai' && !env.OPENAI_API_KEY) bad('env OPENAI_API_KEY', 'missing');
  else if (provider === 'anthropic' && !env.ANTHROPIC_API_KEY) bad('env ANTHROPIC_API_KEY', 'missing');
  else ok(`env LLM key (${provider})`);

  if (!env.DEMO_CALL_SECRET) warn('env DEMO_CALL_SECRET', 'unset — outbound demo endpoint disabled');
  else if (env.DEMO_CALL_SECRET.length < 16) bad('env DEMO_CALL_SECRET', 'too short, use openssl rand -hex 24');
  else ok('env DEMO_CALL_SECRET');

  if (env.DOMAIN?.startsWith('http')) bad('DOMAIN format', 'must not include a protocol');
  else if (env.DOMAIN?.endsWith('/')) bad('DOMAIN format', 'must not end with a slash');
  else if (env.DOMAIN) ok('DOMAIN format');

  if (env.VALIDATE_TWILIO_SIGNATURE === 'false') {
    warn('signature validation', 'DISABLED — turn this on before submitting');
  } else ok('signature validation enabled');

  for (const key of ['TWILIO_PHONE_NUMBER', 'ON_CALL_NUMBER']) {
    if (env[key] && !/^\+[1-9]\d{7,14}$/.test(env[key])) bad(`${key} format`, 'must be E.164, e.g. +16175550000');
  }
}

async function checkTwilio() {
  if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN) return;
  try {
    const { default: Twilio } = await import('twilio');
    const client = Twilio(env.TWILIO_ACCOUNT_SID, env.TWILIO_AUTH_TOKEN);

    const account = await client.api.accounts(env.TWILIO_ACCOUNT_SID).fetch();
    ok('Twilio credentials', `account "${account.friendlyName}" (${account.status})`);
    if (account.status !== 'active') bad('Twilio account status', `${account.status} — upgrade before judging`);

    const numbers = await client.incomingPhoneNumbers.list({ phoneNumber: env.TWILIO_PHONE_NUMBER });
    if (!numbers.length) {
      bad('Twilio number', `${env.TWILIO_PHONE_NUMBER} not found on this account`);
    } else {
      const n = numbers[0];
      ok('Twilio number', `${n.phoneNumber} (${n.friendlyName})`);
      if (!n.capabilities?.voice) bad('number capabilities', 'voice is not enabled on this number');

      const expected = `https://${env.DOMAIN}/voice`;
      if (n.voiceUrl === expected) ok('number webhook', n.voiceUrl);
      else bad('number webhook', `is "${n.voiceUrl || 'unset'}", expected "${expected}"`);
    }
  } catch (err) {
    bad('Twilio API', err.message);
  }
}

async function checkLLM() {
  const provider = (env.LLM_PROVIDER || 'openai').toLowerCase();
  try {
    if (provider === 'openai' && env.OPENAI_API_KEY) {
      const { default: OpenAI } = await import('openai');
      const client = new OpenAI({ apiKey: env.OPENAI_API_KEY });
      const r = await client.chat.completions.create({
        model: env.OPENAI_MODEL || 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
        max_tokens: 5,
      });
      ok('LLM reachable', `${env.OPENAI_MODEL || 'gpt-4o-mini'} → "${r.choices[0].message.content?.trim()}"`);
    } else if (provider === 'anthropic' && env.ANTHROPIC_API_KEY) {
      const { default: Anthropic } = await import('@anthropic-ai/sdk');
      const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
      const r = await client.messages.create({
        model: env.ANTHROPIC_MODEL || 'claude-sonnet-4-5',
        max_tokens: 5,
        messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
      });
      ok('LLM reachable', `${env.ANTHROPIC_MODEL} → "${r.content[0]?.text?.trim()}"`);
    } else if (provider === 'mock') {
      warn('LLM provider', 'set to "mock" — fine for wiring tests, not for judging');
    }
  } catch (err) {
    bad('LLM reachable', err.message);
  }
}

async function checkPublicUrl() {
  if (!env.DOMAIN) return;
  const url = `https://${env.DOMAIN}/health`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return bad('public /health', `HTTP ${res.status}`);
    const body = await res.json();
    ok('public /health', `ok=${body.ok} provider=${body.provider}`);
  } catch (err) {
    bad('public /health', `${err.message} — is the server running and ngrok up?`);
  }
}

async function main() {
  console.log('\nNightshift pre-flight\n' + '─'.repeat(52));
  checkEnv();
  await checkTwilio();
  await checkLLM();
  await checkPublicUrl();

  for (const r of results) {
    const mark = r.pass === true ? 'PASS' : r.pass === false ? 'FAIL' : 'WARN';
    console.log(`  ${mark.padEnd(5)} ${r.label}${r.detail ? ` — ${r.detail}` : ''}`);
  }

  const failures = results.filter((r) => r.pass === false).length;
  const warnings = results.filter((r) => r.pass === null).length;
  console.log('─'.repeat(52));
  console.log(`  ${failures} failure(s), ${warnings} warning(s)\n`);
  process.exit(failures ? 1 : 0);
}

main();
