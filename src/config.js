/**
 * Nightshift — configuration
 * ---------------------------------------------------------------------------
 * Every tunable lives here so the rest of the code never reads process.env
 * directly. Values are validated at boot: a missing critical key fails loudly
 * instead of producing a silent dead-air call.
 */
import 'dotenv/config';

const bool = (v, fallback = false) => {
  if (v === undefined || v === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
};

const int = (v, fallback) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
};

const required = (name, value) => {
  if (!value) {
    throw new Error(
      `Missing required environment variable ${name}. Copy .env.example to .env and fill it in.`
    );
  }
  return value;
};

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: int(process.env.PORT, 3000),

  /**
   * Public hostname of this server, without a protocol.
   * In development this is the ngrok host (e.g. "a1b2c3.ngrok.app").
   * Twilio needs an absolute wss:// URL, so we build it from this.
   */
  domain: process.env.DOMAIN || '',

  twilio: {
    accountSid: process.env.TWILIO_ACCOUNT_SID || '',
    authToken: process.env.TWILIO_AUTH_TOKEN || '',
    // The Twilio number callers dial (E.164).
    phoneNumber: process.env.TWILIO_PHONE_NUMBER || '',
    // Where an escalated call is transferred. Usually the on-call mobile.
    onCallNumber: process.env.ON_CALL_NUMBER || '',
    // Optional: Messaging Service SID for SMS confirmations.
    messagingServiceSid: process.env.TWILIO_MESSAGING_SERVICE_SID || '',
  },

  llm: {
    // "openai" | "anthropic"
    provider: (process.env.LLM_PROVIDER || 'openai').toLowerCase(),
    openaiKey: process.env.OPENAI_API_KEY || '',
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    anthropicKey: process.env.ANTHROPIC_API_KEY || '',
    anthropicModel: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5',
    maxTokens: int(process.env.LLM_MAX_TOKENS, 400),
    temperature: Number.parseFloat(process.env.LLM_TEMPERATURE || '0.6'),
    // Hard ceiling on tool round-trips inside a single caller turn.
    maxToolRounds: int(process.env.LLM_MAX_TOOL_ROUNDS, 4),
  },

  voice: {
    ttsProvider: process.env.TTS_PROVIDER || 'Google',
    // Google Chirp 3 HD — warm, natural, and included with Conversation Relay.
    voice: process.env.TTS_VOICE || 'en-US-Chirp3-HD-Aoede',
    language: process.env.TTS_LANGUAGE || 'en-US',
    transcriptionProvider: process.env.STT_PROVIDER || 'Deepgram',
    speechModel: process.env.STT_MODEL || 'nova-3-general',
    // Turn detection: Twilio's semantics model decides when the caller is done,
    // which is far better than a fixed silence timer for natural turn-taking.
    turnDetection: bool(process.env.TURN_DETECTION, true),
    turnMinSilence: int(process.env.TURN_MIN_SILENCE, 350),
    speechTimeout: int(process.env.SPEECH_TIMEOUT, 900),
    interruptSensitivity: process.env.INTERRUPT_SENSITIVITY || 'medium',
    // Filter "yeah", "uh-huh", "okay" so backchannels don't cut the agent off.
    ignoreBackchannel: bool(process.env.IGNORE_BACKCHANNEL, true),
  },

  agent: {
    businessName: process.env.BUSINESS_NAME || 'Northgate Plumbing & Heating',
    agentName: process.env.AGENT_NAME || 'Mara',
    timezone: process.env.BUSINESS_TIMEZONE || 'America/New_York',
    // Seconds of silence before the agent checks the caller is still there.
    silenceNudgeSeconds: int(process.env.SILENCE_NUDGE_SECONDS, 9),
    maxSilenceNudges: int(process.env.MAX_SILENCE_NUDGES, 2),
    // Absolute cap on a single call, in seconds. Protects the Twilio balance.
    maxCallSeconds: int(process.env.MAX_CALL_SECONDS, 900),
  },

  security: {
    // Twilio signs the WebSocket upgrade request; verify it in production.
    validateSignature: bool(process.env.VALIDATE_TWILIO_SIGNATURE, true),
    // Shared secret for the outbound "call me" demo endpoint.
    demoCallSecret: process.env.DEMO_CALL_SECRET || '',
    // Simple per-IP rate limit for the demo endpoint (calls per hour).
    demoCallsPerHour: int(process.env.DEMO_CALLS_PER_HOUR, 3),
  },

  storage: {
    dbPath: process.env.DB_PATH || 'data/db.json',
    logDir: process.env.LOG_DIR || 'logs',
  },
};

/**
 * Fail fast on the things that make a call impossible.
 * Called from server.js so tests can import config without a full .env.
 */
export function assertRuntimeConfig() {
  required('TWILIO_ACCOUNT_SID', config.twilio.accountSid);
  required('TWILIO_AUTH_TOKEN', config.twilio.authToken);
  required('TWILIO_PHONE_NUMBER', config.twilio.phoneNumber);
  required('DOMAIN', config.domain);

  if (config.llm.provider === 'openai') {
    required('OPENAI_API_KEY', config.llm.openaiKey);
  } else if (config.llm.provider === 'anthropic') {
    required('ANTHROPIC_API_KEY', config.llm.anthropicKey);
  } else if (config.llm.provider !== 'mock') {
    throw new Error(`Unsupported LLM_PROVIDER "${config.llm.provider}". Use "openai", "anthropic" or "mock".`);
  }
}

/** Absolute wss:// URL Twilio should connect to. */
export function relayUrl() {
  const host = config.domain.replace(/^https?:\/\//, '').replace(/\/$/, '');
  return `wss://${host}/relay`;
}

/** Absolute https:// base for TwiML callbacks. */
export function publicBaseUrl() {
  const host = config.domain.replace(/^https?:\/\//, '').replace(/\/$/, '');
  return `https://${host}`;
}
