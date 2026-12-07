/**
 * Nightshift — data layer
 * ---------------------------------------------------------------------------
 * A tiny JSON-file store. It is deliberately boring: the point of this project
 * is the voice loop, not a database. Swapping this file for Postgres means
 * re-implementing the six exported functions and nothing else.
 *
 * Writes are serialised through a promise chain and land via write-temp-then-
 * rename, so a crash mid-write cannot corrupt the file.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { log } from '../logger.js';

const DB_PATH = path.resolve(config.storage.dbPath);

/* ------------------------------------------------------------------ *
 * Seed data — a plausible small plumbing & heating company.
 * ------------------------------------------------------------------ */

/** ZIP codes inside the service radius, with the depot that covers them. */
const SERVICE_AREA = {
  '02108': { depot: 'Beacon Hill', driveMinutes: 18 },
  '02109': { depot: 'Beacon Hill', driveMinutes: 16 },
  '02110': { depot: 'Downtown', driveMinutes: 14 },
  '02111': { depot: 'Downtown', driveMinutes: 15 },
  '02113': { depot: 'North End', driveMinutes: 12 },
  '02114': { depot: 'Beacon Hill', driveMinutes: 17 },
  '02115': { depot: 'Fenway', driveMinutes: 20 },
  '02116': { depot: 'Back Bay', driveMinutes: 19 },
  '02118': { depot: 'South End', driveMinutes: 21 },
  '02127': { depot: 'South Boston', driveMinutes: 24 },
  '02128': { depot: 'East Boston', driveMinutes: 26 },
  '02129': { depot: 'Charlestown', driveMinutes: 22 },
  '02134': { depot: 'Allston', driveMinutes: 28 },
  '02135': { depot: 'Brighton', driveMinutes: 30 },
  '02139': { depot: 'Cambridge', driveMinutes: 25 },
  '02140': { depot: 'Cambridge', driveMinutes: 27 },
  '02143': { depot: 'Somerville', driveMinutes: 29 },
  '02144': { depot: 'Somerville', driveMinutes: 31 },
  '02145': { depot: 'Somerville', driveMinutes: 30 },
  '02155': { depot: 'Medford', driveMinutes: 34 },
  '02176': { depot: 'Melrose', driveMinutes: 36 },
  '02472': { depot: 'Watertown', driveMinutes: 33 },
  '02474': { depot: 'Arlington', driveMinutes: 35 },
};

/**
 * Issue catalogue. `tier` drives urgency, price and which questions the agent
 * must ask. `safety` issues short-circuit the normal flow.
 */
const ISSUES = {
  flooding: {
    label: 'Active flooding or burst pipe',
    tier: 'emergency',
    diagnostic: 189,
    hourly: 145,
    etaMinutes: 60,
    safety: false,
    mustAsk: ['Is water still actively running?', 'Can you reach the main shut-off valve?'],
    advice:
      'If you can safely reach the main water shut-off, turn it clockwise until it stops. If water is near outlets or a fuse box, stay out of that room.',
  },
  no_heat: {
    label: 'No heat',
    tier: 'emergency',
    diagnostic: 149,
    hourly: 135,
    etaMinutes: 90,
    safety: false,
    mustAsk: ['Is the thermostat showing any power?', 'Is the boiler pilot light on?'],
    advice:
      'If you smell gas at all, leave the building and call 911 first. Otherwise check the thermostat batteries and that the breaker for the boiler is on.',
  },
  gas_smell: {
    label: 'Smell of gas',
    tier: 'safety',
    diagnostic: 0,
    hourly: 0,
    etaMinutes: 0,
    safety: true,
    mustAsk: [],
    advice:
      'Leave the building right now, do not flip any light switches, and call 911 from outside. Then call the gas utility emergency line.',
  },
  sewage: {
    label: 'Sewage backup',
    tier: 'urgent',
    diagnostic: 165,
    hourly: 140,
    etaMinutes: 120,
    safety: false,
    mustAsk: ['Is it backing up in one fixture or several?'],
    advice: 'Stop running water anywhere in the house until a technician arrives.',
  },
  no_hot_water: {
    label: 'No hot water',
    tier: 'urgent',
    diagnostic: 129,
    hourly: 130,
    etaMinutes: 180,
    safety: false,
    mustAsk: ['Is it a tank or tankless system?', 'Is the unit showing an error code?'],
    advice: 'Check that the unit has power and that the breaker has not tripped.',
  },
  leak: {
    label: 'Slow leak or dripping',
    tier: 'routine',
    diagnostic: 99,
    hourly: 120,
    etaMinutes: 0,
    safety: false,
    mustAsk: ['Where exactly is the leak?', 'Is there any water damage visible?'],
    advice: 'Put a bucket underneath and avoid using that fixture until we arrive.',
  },
  no_water: {
    label: 'No water at all',
    tier: 'urgent',
    diagnostic: 129,
    hourly: 130,
    etaMinutes: 150,
    safety: false,
    mustAsk: ['Do your neighbours have water?'],
    advice: 'Check whether the main valve was accidentally closed, for example after recent work.',
  },
  heating_service: {
    label: 'Heating tune-up or service',
    tier: 'routine',
    diagnostic: 99,
    hourly: 120,
    etaMinutes: 0,
    safety: false,
    mustAsk: ['When was the boiler last serviced?'],
    advice: '',
  },
  other: {
    label: 'Something else',
    tier: 'routine',
    diagnostic: 99,
    hourly: 120,
    etaMinutes: 0,
    safety: false,
    mustAsk: [],
    advice: '',
  },
};

/** Technicians on shift. `skills` gates which jobs they can take. */
const TECHNICIANS = [
  { id: 'T1', name: 'Danny Okafor', skills: ['flooding', 'leak', 'sewage', 'no_water'], onCall: true },
  { id: 'T2', name: 'Priya Raman', skills: ['no_heat', 'heating_service', 'no_hot_water'], onCall: true },
  { id: 'T3', name: 'Luis Ferreira', skills: ['flooding', 'no_heat', 'no_hot_water', 'leak'], onCall: true },
  { id: 'T4', name: 'Sam Whitlock', skills: ['leak', 'heating_service', 'other'], onCall: false },
];

/** Known customers, keyed by E.164 phone. */
const CUSTOMERS = {
  '+16175550142': {
    name: 'Elena Marsh',
    address: '48 Pinckney Street, Apt 3',
    zip: '02114',
    equipment: 'Weil-McLain CGa-5 gas boiler, installed 2019',
    plan: 'Northgate Care Plan',
    notes: 'Dog in the apartment — call before entering.',
  },
  '+16175550188': {
    name: 'Theo Brandt',
    address: '12 Crescent Avenue',
    zip: '02135',
    equipment: 'Rinnai tankless water heater, installed 2022',
    plan: null,
    notes: '',
  },
};

/* ------------------------------------------------------------------ *
 * Store
 * ------------------------------------------------------------------ */

const EMPTY = { jobs: [], customers: CUSTOMERS, seq: 1000 };

function load() {
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return { ...EMPTY, ...parsed };
  } catch {
    return structuredClone(EMPTY);
  }
}

let state = load();
let writeChain = Promise.resolve();

function persist() {
  writeChain = writeChain.then(async () => {
    try {
      fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
      const tmp = `${DB_PATH}.${process.pid}.tmp`;
      await fs.promises.writeFile(tmp, JSON.stringify(state, null, 2));
      await fs.promises.rename(tmp, DB_PATH);
    } catch (err) {
      log.error('db.persist_failed', { error: err.message });
    }
  });
  return writeChain;
}

/* ------------------------------------------------------------------ *
 * Queries
 * ------------------------------------------------------------------ */

export function getIssueCatalogue() {
  return ISSUES;
}

export function getIssue(key) {
  return ISSUES[key] || null;
}

/** Fuzzy-match a caller's words to an issue key. Used as a safety net. */
export function matchIssue(text = '') {
  const t = text.toLowerCase();
  const rules = [
    [/gas|smell of gas|rotten egg/, 'gas_smell'],
    [/flood|burst|pouring|gushing|water everywhere/, 'flooding'],
    [/no heat|freezing|cold house|boiler.*(dead|off|not working)/, 'no_heat'],
    [/sewage|sewer|backing up|backed up|toilet overflow/, 'sewage'],
    [/hot water/, 'no_hot_water'],
    [/leak|drip|dripping/, 'leak'],
    [/no water|water.*(shut off|stopped)/, 'no_water'],
    [/tune.?up|service|maintenance|annual/, 'heating_service'],
  ];
  for (const [re, key] of rules) if (re.test(t)) return key;
  return null;
}

export function checkServiceArea(zip) {
  const clean = String(zip || '').replace(/\D/g, '').slice(0, 5);
  const area = SERVICE_AREA[clean];
  if (!area) return { covered: false, zip: clean };
  return { covered: true, zip: clean, depot: area.depot, driveMinutes: area.driveMinutes };
}

export function lookupCustomer(phone) {
  const c = state.customers[phone];
  if (!c) return null;
  return { ...c, phone };
}

export function upsertCustomer(phone, patch) {
  const existing = state.customers[phone] || {};
  state.customers[phone] = { ...existing, ...patch };
  persist();
  return state.customers[phone];
}

/**
 * Available arrival windows.
 * Emergency jobs get the next rolling window; routine jobs get the next
 * business-day morning/afternoon blocks.
 */
export function findSlots({ issueKey, datePreference, now = new Date() }) {
  const issue = ISSUES[issueKey] || ISSUES.other;
  const slots = [];

  if (issue.tier === 'emergency' || issue.tier === 'urgent') {
    // Rolling windows starting at the issue's ETA, rounded to 15 minutes.
    const base = new Date(now.getTime() + issue.etaMinutes * 60_000);
    for (let i = 0; i < 3; i += 1) {
      const start = new Date(base.getTime() + i * 45 * 60_000);
      const end = new Date(start.getTime() + 45 * 60_000);
      slots.push({
        id: `E${i + 1}`,
        start: start.toISOString(),
        end: end.toISOString(),
        label: `${fmtTime(start)} – ${fmtTime(end)}`,
        kind: 'emergency',
      });
    }
    return slots;
  }

  // Routine: next 5 days, skipping today if it is already past 3pm.
  const startDay = new Date(now);
  if (startDay.getHours() >= 15) startDay.setDate(startDay.getDate() + 1);
  for (let d = 0; d < 5 && slots.length < 4; d += 1) {
    const day = new Date(startDay);
    day.setDate(startDay.getDate() + d);
    if (day.getDay() === 0) continue; // closed Sundays
    for (const [h, label] of [[9, 'morning'], [13, 'afternoon']]) {
      const start = new Date(day);
      start.setHours(h, 0, 0, 0);
      const end = new Date(start.getTime() + 3 * 60 * 60_000);
      slots.push({
        id: `R${slots.length + 1}`,
        start: start.toISOString(),
        end: end.toISOString(),
        label: `${fmtDay(start)} ${label}, ${fmtTime(start)} – ${fmtTime(end)}`,
        kind: 'routine',
      });
      if (slots.length >= 4) break;
    }
  }
  return slots;
}

function fmtTime(d) {
  return d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: config.agent.timezone,
  });
}

function fmtDay(d) {
  return d.toLocaleDateString('en-US', {
    weekday: 'long',
    timeZone: config.agent.timezone,
  });
}

/** Pick a technician who can do this job and is on call. */
export function assignTechnician(issueKey) {
  const eligible = TECHNICIANS.filter((t) => t.onCall && t.skills.includes(issueKey));
  const pool = eligible.length ? eligible : TECHNICIANS.filter((t) => t.onCall);
  if (!pool.length) return null;
  // Rotate by job count so the same tech doesn't get every call.
  const counts = new Map(pool.map((t) => [t.id, 0]));
  for (const job of state.jobs) {
    if (counts.has(job.technicianId)) counts.set(job.technicianId, counts.get(job.technicianId) + 1);
  }
  return pool.sort((a, b) => counts.get(a.id) - counts.get(b.id))[0];
}

export function createJob(job) {
  state.seq += 1;
  const reference = `NG-${state.seq}`;
  const record = {
    reference,
    createdAt: new Date().toISOString(),
    status: 'scheduled',
    ...job,
  };
  state.jobs.push(record);
  persist();
  return record;
}

export function getJob(reference) {
  const ref = String(reference || '').toUpperCase().replace(/\s/g, '');
  return state.jobs.find((j) => j.reference === ref) || null;
}

export function listJobs(limit = 20) {
  return state.jobs.slice(-limit).reverse();
}

/** Test helper: wipe the store. */
export function _reset() {
  state = structuredClone(EMPTY);
  return persist();
}

export const _internals = { SERVICE_AREA, ISSUES, TECHNICIANS };
