/**
 * Nightshift — tools
 * ---------------------------------------------------------------------------
 * These are the agent's hands. Each tool is a plain async function plus a
 * JSON-schema declaration. The LLM never touches the database directly; it
 * calls a tool, gets a short voice-friendly result, and speaks from that.
 *
 * Design rules for every tool result:
 *   1. Include a `say` field: one short sentence the model can speak verbatim.
 *   2. Never return more than ~4 short fields. Long JSON makes the model ramble.
 *   3. Fail with `{ ok: false, say: "..." }` rather than throwing, so the call
 *      continues gracefully instead of dying mid-sentence.
 */
import { config } from '../config.js';
import { log } from '../logger.js';
import {
  checkServiceArea,
  getIssue,
  findSlots,
  assignTechnician,
  createJob,
  getJob,
  lookupCustomer,
  upsertCustomer,
} from '../data/db.js';

/* ------------------------------------------------------------------ *
 * Twilio REST client (lazy — tests run without credentials)
 * ------------------------------------------------------------------ */
let twilioClient = null;
async function twilio() {
  if (twilioClient) return twilioClient;
  const { default: Twilio } = await import('twilio');
  twilioClient = Twilio(config.twilio.accountSid, config.twilio.authToken);
  return twilioClient;
}

/* ------------------------------------------------------------------ *
 * Tool implementations
 * ------------------------------------------------------------------ */

async function checkServiceAreaTool({ zip }) {
  const result = checkServiceArea(zip);
  if (!result.covered) {
    return {
      ok: true,
      covered: false,
      say: `We don't cover ${result.zip || 'that area'} yet. I can still take your details and have the office call you in the morning.`,
    };
  }
  return {
    ok: true,
    covered: true,
    depot: result.depot,
    driveMinutes: result.driveMinutes,
    say: `Yes, ${result.zip} is in our area. The ${result.depot} crew is about ${result.driveMinutes} minutes out.`,
  };
}

async function getIssueGuidanceTool({ issue }) {
  const info = getIssue(issue);
  if (!info) {
    return { ok: false, say: "I don't have that issue in my list. Let me take a few details instead." };
  }
  return {
    ok: true,
    issue,
    label: info.label,
    tier: info.tier,
    safety: info.safety,
    diagnosticFee: info.diagnostic,
    hourlyRate: info.hourly,
    etaMinutes: info.etaMinutes,
    mustAsk: info.mustAsk,
    advice: info.advice,
    say: info.safety
      ? 'That is a safety emergency. Tell them to leave the building and call 911 now.'
      : `${info.label} is a ${info.tier} call. Diagnostic is ${info.diagnostic} dollars, then ${info.hourly} an hour.`,
  };
}

async function findSlotsTool({ issue, datePreference }) {
  const slots = findSlots({ issueKey: issue, datePreference });
  if (!slots.length) {
    return { ok: false, say: 'I have nothing open in the next few days. I can have the office call you back.' };
  }
  return {
    ok: true,
    slots: slots.map((s) => ({ id: s.id, label: s.label })),
    say: `I have ${slots.length} windows: ${slots.map((s) => s.label).join('; ')}.`,
  };
}

async function bookJobTool(input, ctx) {
  const {
    issue,
    slotId,
    name,
    phone,
    address,
    zip,
    accessNotes = '',
    waterShutOff = null,
    petOnSite = null,
  } = input;

  const info = getIssue(issue);
  if (!info) return { ok: false, say: "I couldn't match that to a job type. Let me confirm the problem again." };

  const slots = findSlots({ issueKey: issue });
  const slot = slots.find((s) => s.id === slotId) || slots[0];
  if (!slot) return { ok: false, say: 'That window just filled. Let me find another one.' };

  const tech = assignTechnician(issue);
  const callerPhone = phone || ctx.from;

  const job = createJob({
    issue,
    issueLabel: info.label,
    tier: info.tier,
    slot,
    technicianId: tech?.id || null,
    technicianName: tech?.name || 'the on-call technician',
    customer: { name, phone: callerPhone, address, zip, accessNotes, waterShutOff, petOnSite },
    callSid: ctx.callSid,
    estimatedCost: {
      diagnostic: info.diagnostic,
      hourly: info.hourly,
      currency: 'USD',
    },
  });

  if (callerPhone) {
    upsertCustomer(callerPhone, { name, address, zip });
  }

  log.info('job.created', {
    callSid: ctx.callSid,
    reference: job.reference,
    issue,
    tier: info.tier,
    technician: tech?.id,
  });

  return {
    ok: true,
    reference: job.reference,
    technician: job.technicianName,
    window: slot.label,
    say: `Booked. Reference ${job.reference.split('').join(' ')}. ${job.technicianName} is scheduled for ${slot.label}.`,
  };
}

async function lookupJobTool({ reference }) {
  const job = getJob(reference);
  if (!job) {
    return { ok: false, say: `I don't see a job with reference ${reference}. Could you read it again?` };
  }
  return {
    ok: true,
    reference: job.reference,
    status: job.status,
    technician: job.technicianName,
    window: job.slot?.label,
    issue: job.issueLabel,
    say: `Job ${job.reference} is ${job.status}. ${job.technicianName} is due ${job.slot?.label}.`,
  };
}

async function lookupCustomerTool(_input, ctx) {
  const customer = lookupCustomer(ctx.from);
  if (!customer) {
    return { ok: true, known: false, say: "I don't have this number on file. I'll take the details." };
  }
  return {
    ok: true,
    known: true,
    name: customer.name,
    address: customer.address,
    zip: customer.zip,
    equipment: customer.equipment,
    plan: customer.plan,
    notes: customer.notes,
    say: `This is ${customer.name} at ${customer.address}. Equipment on file: ${customer.equipment}.`,
  };
}

async function sendConfirmationSmsTool({ phone, reference, window: windowLabel }) {
  const to = phone || '';
  if (!to) return { ok: false, say: "I don't have a mobile number to text. I'll read the details instead." };

  const body =
    `${config.agent.businessName}: job ${reference} is booked for ${windowLabel}. ` +
    `Reply to this message to reach the office.`;

  try {
    const client = await twilio();
    const opts = { to, body };
    if (config.twilio.messagingServiceSid) opts.messagingServiceSid = config.twilio.messagingServiceSid;
    else opts.from = config.twilio.phoneNumber;
    await client.messages.create(opts);
    return { ok: true, say: 'Text sent. They should see it in a few seconds.' };
  } catch (err) {
    log.warn('sms.failed', { error: err.message });
    return { ok: false, say: "The text didn't go through, but the job is booked. I'll read the details out." };
  }
}

async function transferToOnCallTool({ reason, urgency = 'normal' }, ctx) {
  if (!config.twilio.onCallNumber) {
    return {
      ok: false,
      say: "I can't transfer right now. I've flagged this for the on-call manager to call back within fifteen minutes.",
    };
  }
  log.warn('call.escalated', { callSid: ctx.callSid, reason, urgency });
  return {
    ok: true,
    transferTo: config.twilio.onCallNumber,
    say: 'Transferring you to the on-call manager now. Please hold.',
    // The session handler reads this flag and issues the TwiML <Refer>/redirect.
    _action: { type: 'transfer', to: config.twilio.onCallNumber, reason },
  };
}

async function endCallTool({ reason = 'resolved' }, ctx) {
  log.info('call.ended_by_agent', { callSid: ctx.callSid, reason });
  return {
    ok: true,
    say: 'Thanks for calling. Goodbye.',
    _action: { type: 'end', reason },
  };
}

/* ------------------------------------------------------------------ *
 * Declarations handed to the LLM
 * ------------------------------------------------------------------ */

export const TOOL_DEFINITIONS = [
  {
    name: 'check_service_area',
    description:
      'Check whether a ZIP code is inside the service area and how far the nearest crew is. Call this before booking any job.',
    parameters: {
      type: 'object',
      properties: {
        zip: { type: 'string', description: 'Five digit US ZIP code, digits only.' },
      },
      required: ['zip'],
    },
  },
  {
    name: 'get_issue_guidance',
    description:
      'Look up the triage rules for a problem type: urgency tier, diagnostic fee, hourly rate, the questions you must ask, and any safety advice to read out. Call this as soon as you know the problem type.',
    parameters: {
      type: 'object',
      properties: {
        issue: {
          type: 'string',
          enum: [
            'flooding',
            'no_heat',
            'gas_smell',
            'sewage',
            'no_hot_water',
            'leak',
            'no_water',
            'heating_service',
            'other',
          ],
          description: 'The closest matching problem type.',
        },
      },
      required: ['issue'],
    },
  },
  {
    name: 'find_appointment_slots',
    description:
      'Get available arrival windows for a job. Emergency and urgent jobs get rolling windows starting at the ETA; routine jobs get the next business-day blocks.',
    parameters: {
      type: 'object',
      properties: {
        issue: { type: 'string', description: 'Problem type key.' },
        datePreference: {
          type: 'string',
          description: "Optional caller preference, e.g. 'tomorrow morning'. Free text.",
        },
      },
      required: ['issue'],
    },
  },
  {
    name: 'book_job',
    description:
      'Create the job and dispatch a technician. Only call this after you have the caller name, service address, ZIP, and a chosen window, and after reading the price back to the caller.',
    parameters: {
      type: 'object',
      properties: {
        issue: { type: 'string', description: 'Problem type key.' },
        slotId: { type: 'string', description: 'The id of the chosen window from find_appointment_slots.' },
        name: { type: 'string', description: "Caller's full name." },
        phone: { type: 'string', description: 'Best callback number in E.164. Omit to use caller ID.' },
        address: { type: 'string', description: 'Street address including unit number.' },
        zip: { type: 'string', description: 'Five digit ZIP.' },
        accessNotes: { type: 'string', description: 'Gate codes, parking, pets, who to ask for.' },
        waterShutOff: {
          type: 'boolean',
          description: 'For water emergencies: has the caller shut the water off?',
        },
        petOnSite: { type: 'boolean', description: 'Is there a dog or other pet?' },
      },
      required: ['issue', 'slotId', 'name', 'address', 'zip'],
    },
  },
  {
    name: 'lookup_job',
    description: 'Look up an existing job by its reference, e.g. NG-1001, to report status or technician.',
    parameters: {
      type: 'object',
      properties: {
        reference: { type: 'string', description: 'Job reference such as NG-1001.' },
      },
      required: ['reference'],
    },
  },
  {
    name: 'lookup_customer',
    description:
      'Look up the caller by their phone number. Call this at the start of every call: it may give you their name, address, equipment and account notes so you do not have to ask.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'send_confirmation_sms',
    description: 'Text the caller their job reference and arrival window. Call after a successful booking.',
    parameters: {
      type: 'object',
      properties: {
        phone: { type: 'string', description: 'Mobile number in E.164. Omit to use caller ID.' },
        reference: { type: 'string', description: 'Job reference.' },
        window: { type: 'string', description: 'The arrival window label.' },
      },
      required: ['reference', 'window'],
    },
  },
  {
    name: 'transfer_to_on_call',
    description:
      'Warm-transfer the caller to the on-call manager. Use for safety incidents, an angry caller who asks for a human twice, or anything you cannot resolve.',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Short reason for the transfer, for the log.' },
        urgency: { type: 'string', enum: ['normal', 'high'], description: 'How urgent the transfer is.' },
      },
      required: ['reason'],
    },
  },
  {
    name: 'end_call',
    description: 'End the call politely once the caller is finished and has nothing else.',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Why the call is ending.' },
      },
    },
  },
];

const IMPLEMENTATIONS = {
  check_service_area: checkServiceAreaTool,
  get_issue_guidance: getIssueGuidanceTool,
  find_appointment_slots: findSlotsTool,
  book_job: bookJobTool,
  lookup_job: lookupJobTool,
  lookup_customer: lookupCustomerTool,
  send_confirmation_sms: sendConfirmationSmsTool,
  transfer_to_on_call: transferToOnCallTool,
  end_call: endCallTool,
};

/**
 * Execute a tool by name. Never throws: a broken tool becomes a spoken apology.
 * Returns { result, action } where `action` is an optional side effect the
 * session handler must perform (transfer / end).
 */
export async function executeTool(name, args, ctx) {
  const impl = IMPLEMENTATIONS[name];
  if (!impl) {
    log.warn('tool.unknown', { callSid: ctx.callSid, name });
    return { result: { ok: false, say: "I can't do that right now." }, action: null };
  }
  const started = Date.now();
  try {
    const result = await impl(args || {}, ctx);
    const action = result?._action || null;
    if (result && '_action' in result) delete result._action;
    log.info('tool.executed', {
      callSid: ctx.callSid,
      tool: name,
      ok: result?.ok !== false,
      ms: Date.now() - started,
    });
    return { result, action };
  } catch (err) {
    log.error('tool.threw', { callSid: ctx.callSid, tool: name, error: err.message });
    return {
      result: { ok: false, say: 'Something went wrong on my side. Let me try that another way.' },
      action: null,
    };
  }
}
