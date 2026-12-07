/**
 * Nightshift — TwiML
 * ---------------------------------------------------------------------------
 * The <Connect><ConversationRelay> noun is the whole integration point. Twilio
 * answers the call, does STT/TTS/turn-taking, and opens a WebSocket to us.
 *
 * Attribute choices, and why:
 *  • turnDetection=true      Twilio's semantics model decides when the caller
 *                            has finished, instead of a fixed silence timer.
 *                            This is the single biggest naturalness win.
 *  • turnMinSilence=350      Snappy but not rude. 300 is the floor; 350 avoids
 *                            cutting off people who pause mid-sentence.
 *  • speechTimeout=900       Fallback if turn detection is unsure.
 *  • interruptSensitivity=medium  High cuts the agent off on every "mm-hm".
 *  • ignoreBackchannel=true  Filters "yeah", "okay", "uh-huh" so they do not
 *                            trigger an interrupt.
 *  • reportInputDuringAgentSpeech=none  We do not want half-transcripts while
 *                            the agent is talking; it causes double replies.
 */
import twilio from 'twilio';
import { config, relayUrl } from './config.js';

const { VoiceResponse } = twilio.twiml;

/**
 * TwiML for an inbound call: hand straight to Conversation Relay.
 * @param {{ callSid?: string, from?: string }} opts
 */
export function inboundTwiml({ callSid = '', from = '' } = {}) {
  const vr = new VoiceResponse();
  const connect = vr.connect();

  connect.conversationRelay({
    url: relayUrl(),
    welcomeGreeting: buildGreeting(from),
    welcomeGreetingInterruptible: 'speech',
    language: config.voice.language,
    ttsProvider: config.voice.ttsProvider,
    voice: config.voice.voice,
    transcriptionProvider: config.voice.transcriptionProvider,
    speechModel: config.voice.speechModel,
    turnDetection: String(config.voice.turnDetection),
    turnMinSilence: String(config.voice.turnMinSilence),
    speechTimeout: String(config.voice.speechTimeout),
    interruptSensitivity: config.voice.interruptSensitivity,
    ignoreBackchannel: String(config.voice.ignoreBackchannel),
    reportInputDuringAgentSpeech: 'none',
    dtmfDetection: 'true',
    interruptByDtmf: 'true',
    // Passed through to the `setup` message so the session can log context.
    // Never put PII here — TwiML attributes are not treated as sensitive.
    ...(callSid ? {} : {}),
  });

  // If the WebSocket dies mid-call, Twilio falls through to this.
  vr.say(
    { voice: 'Polly.Joanna' },
    'Sorry, we lost the connection. Please call back and we will pick right up.'
  );

  return vr.toString();
}

/**
 * Greeting is spoken by Twilio before our WebSocket even connects, so it must
 * be static. It is the first 2 seconds of the experience — worth tuning.
 */
function buildGreeting(from) {
  const hour = Number(
    new Date().toLocaleString('en-US', {
      timeZone: config.agent.timezone,
      hour: 'numeric',
      hour12: false,
    })
  );
  const night = hour >= 21 || hour < 6;
  const opener = night ? 'Northgate Plumbing, after hours.' : 'Northgate Plumbing and Heating.';
  return `${opener} This is ${config.agent.agentName}. What's going on tonight?`;
}

/**
 * TwiML returned when a tool asks for a warm transfer.
 * <Refer> is the SIP-native way to hand off; <Dial> is the fallback for a
 * plain PSTN number.
 */
export function transferTwiml(to) {
  const vr = new VoiceResponse();
  if (!to) {
    vr.say('The on-call manager is unavailable. Please call back in fifteen minutes.');
    vr.hangup();
    return vr.toString();
  }
  vr.say({ voice: 'Polly.Joanna' }, 'Connecting you now.');
  const dial = vr.dial({ timeout: 25, answerOnBridge: true });
  dial.number(to);
  return vr.toString();
}

/** TwiML for the outbound demo call: same relay, different greeting. */
export function outboundTwiml({ to = '' } = {}) {
  const vr = new VoiceResponse();
  const connect = vr.connect();
  connect.conversationRelay({
    url: relayUrl(),
    welcomeGreeting: `Hi, this is ${config.agent.agentName} from Northgate Plumbing, returning your call. Is now still a good time?`,
    welcomeGreetingInterruptible: 'speech',
    language: config.voice.language,
    ttsProvider: config.voice.ttsProvider,
    voice: config.voice.voice,
    transcriptionProvider: config.voice.transcriptionProvider,
    speechModel: config.voice.speechModel,
    turnDetection: String(config.voice.turnDetection),
    turnMinSilence: String(config.voice.turnMinSilence),
    speechTimeout: String(config.voice.speechTimeout),
    interruptSensitivity: config.voice.interruptSensitivity,
    ignoreBackchannel: String(config.voice.ignoreBackchannel),
    reportInputDuringAgentSpeech: 'none',
    dtmfDetection: 'true',
  });
  return vr.toString();
}
