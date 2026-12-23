// In-app Lisa reads the same calendar as the Lisa who answers customers (v1.96.2).
// Run: node --test test/agent-calendar.test.mjs
//
// The mistake this pins (2026-12-17): Jake was off island through Fri 12/18,
// with a timed Busy block "Off island - no bookings" on the business calendar.
// Text, Yelp and phone Lisa read it through /api/availability. The chat in the
// app read only the visits on estimates and invoices, told Jake "the calendar
// is wide open tomorrow, Fri 12/18", wrote a customer a message offering it,
// and said there were "no blocked days".
//
// The loop is driven for real with a scripted model, as in agent-resume.test.mjs;
// /api/availability is answered from the two live responses of 2026-12-18.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src');

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, v); },
  removeItem: (k) => store.delete(k),
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-calendar-'));
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });

const STUBS = {
  'supabase.js': `export const supabase = { auth: { getSession: async () => ({ data: { session: globalThis.__session } }) } };
export const SUPABASE_URL = 'http://stub'; export const SUPABASE_ANON_KEY = 'stub';`,
  'apiBase.js': `export const API_BASE = 'http://stub'; export function api(p) { return 'http://stub' + p; }`,
  'paymentMethods.js': `export const canonicalMethod = (m) => m || 'Cash';`,
  'db.js': `export const logAiChat = () => {};`,
  'lisaActions.js': `export const sendLisaText = async () => ({ ok: true });
export const queueLisaCall = async () => ({ ok: true });
export const approveLisaCall = async () => ({ ok: true });
export const checkinCall = async () => ({ ok: true });
export const cancelLisaCall = async () => ({ ok: true, text: 'cancelled' });
export const pendingLisaCalls = async () => ([]);
export const scheduleLisaText = async () => ({ ok: true, text: 'scheduled' });`,
  'ChangeOrders.jsx': `export const runChangeOrderAction = async () => ({ ok: true });
export const jobInvoiceId = () => null;`,
};
let agentPromise = null;
function loadAgent() {
  agentPromise ??= (async () => {
    for (const [name, body] of Object.entries(STUBS)) fs.writeFileSync(path.join(tmp, name), body);
    const bundle = path.join(tmp, 'aiAgent.bundle.mjs');
    await esbuild.build({
      entryPoints: [path.join(SRC, 'aiAgent.js')],
      bundle: true, format: 'esm', platform: 'neutral', outfile: bundle,
      mainFields: ['module', 'main'],
      plugins: [{
        name: 'stub-browser-deps',
        setup(b) {
          b.onResolve({ filter: /.*/ }, (a) => {
            const stub = a.path.replace(/^\.\//, '');
            return STUBS[stub] ? { path: path.join(tmp, stub) } : undefined;
          });
        },
      }],
    });
    return import(bundle);
  })();
  return agentPromise;
}

// Far enough ahead that these dates are never "in the past" for the executor.
const BLOCKED = '2099-12-18';   // a Friday, blocked all day
const BOOKED = '2099-12-21';    // a Monday with one job 8:00 to 9:30
const AVAIL = {
  [BLOCKED]: {
    ok: true, date: BLOCKED,
    busy: [{ start: `${BLOCKED}T00:00`, end: `${BLOCKED}T24:00`, summary: 'Off island - no bookings' }],
    all_day_events: [], suggested_free_slots: [], after_hours_free_slots: [],
  },
  [BOOKED]: {
    ok: true, date: BOOKED,
    busy: [{ start: `${BOOKED}T08:00`, end: `${BOOKED}T09:30`, summary: 'EST1247 Ann Hirata' }],
    all_day_events: [],
    suggested_free_slots: [{ start: `${BOOKED}T09:30`, end: `${BOOKED}T17:00`, label: '9:30 AM to 5 PM' }],
    after_hours_free_slots: [{ start: `${BOOKED}T15:30`, end: `${BOOKED}T20:30`, label: '3:30 PM to 8:30 PM' }],
  },
};
const openDay = (date) => ({
  ok: true, date, busy: [], all_day_events: [],
  suggested_free_slots: [{ start: `${date}T08:00`, end: `${date}T17:00`, label: '8 AM to 5 PM' }],
  after_hours_free_slots: [],
});

// One message through the loop: the model calls `tool` once, then answers.
// Returns what the tool handed back to the model, and what was booked.
async function runTool(tool, input, { availability = 'ok', session = { access_token: 'tok' } } = {}) {
  const { runAgentMessage } = await loadAgent();
  globalThis.__session = session;
  store.clear();
  const booked = [];
  const asked = [];
  let modelCalls = 0;
  let toolResult = null;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/api/availability')) {
      const date = new URL(u).searchParams.get('date');
      asked.push({ date, auth: opts.headers?.Authorization });
      if (availability === 'down') return { ok: false, status: 502, json: async () => ({ ok: false, error: 'availability_unavailable' }) };
      return { ok: true, status: 200, json: async () => AVAIL[date] || openDay(date) };
    }
    if (u.includes('/api/ai-notify')) return { ok: true, json: async () => ({}) };
    // /api/ai
    modelCalls++;
    if (modelCalls === 1) {
      return { json: async () => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu_1', name: tool, input }] }) };
    }
    if (modelCalls === 2) {
      const sent = JSON.parse(opts.body).messages;
      const last = sent[sent.length - 1].content.find(c => c.type === 'tool_result');
      toolResult = JSON.parse(last.content);
      toolResult.__is_error = !!last.is_error;
    }
    return { json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Here is what the calendar shows.' }] }) };
  };
  const invoices = [{ id: 'EST1300', type: 'estimate', client: 'John Chu', items: [{ name: 'Shower valve' }], visits: [], jobAddress: { line1: '1 Test St' } }];
  const ctx = {
    getData: () => ({ invoices, clients: [] }),
    calcTotals: () => ({ paid: 0, balance: 0, total: 0 }),
    onAction: async (a) => {
      if (a.action === 'add_visit') {
        booked.push(a.visit.start);
        const inv = invoices.find(i => i.id === a.invoiceId);
        inv.visits.push({ ...a.visit, eventId: 'ev1' });
        return { visit: inv.visits[inv.visits.length - 1], invoice: inv, calendarConnected: true };
      }
      return invoices[0];
    },
    openDocId: () => null,
    cleanText: (t) => t,
    scheduleJob: async (a) => { booked.push(`bare:${a.date}T${a.time}`); return { ok: true }; },
  };
  await runAgentMessage({ priorMsgs: [], text: 'x', photos: [], userLabel: 'Jake (admin)', ctx, userId: 'u1', surface: 'agent' });
  return { result: toolResult, booked, asked };
}

test('get_schedule shows a blocked day as busy with nothing open, though it has no visits', async () => {
  const { result, asked } = await runTool('get_schedule', { date_from: BLOCKED, date_to: BOOKED });
  assert.deepEqual(result.visits, [], 'no visit on any job: the old tool stopped here and called the day open');
  assert.equal(result.calendar.length, 4, 'one row per day in the range');
  assert.ok(asked.every(a => a.auth === 'Bearer tok'), "read with Jake's own session");

  const fri = result.calendar.find(d => d.date === BLOCKED);
  assert.equal(fri.day, 'Fri');
  assert.deepEqual(fri.busy, [{ time: 'all day', what: 'Off island - no bookings' }]);
  assert.deepEqual(fri.open, [], 'a blocked day has no open time');

  const mon = result.calendar.find(d => d.date === BOOKED);
  assert.deepEqual(mon.busy, [{ time: '8 AM to 9:30 AM', what: 'EST1247 Ann Hirata' }]);
  assert.deepEqual(mon.open, ['9:30 AM to 5 PM']);
  assert.deepEqual(mon.after_hours_open, ['3:30 PM to 8:30 PM']);
  assert.ok(!('_blocks' in mon), 'working fields stay out of what the model reads');

  const sat = result.calendar.find(d => d.date === '2099-12-19');
  assert.deepEqual(sat, { date: '2099-12-19', day: 'Sat', open: ['8 AM to 5 PM'] }, 'an empty day stays small, and open is always there');
  assert.match(result.calendar_note, /same check/);
});

test('a calendar that cannot be read is never reported as open', async () => {
  const down = await runTool('get_schedule', { date_from: BLOCKED, date_to: BLOCKED }, { availability: 'down' });
  assert.match(down.result.calendar[0].error, /could not be read \(502\)/);
  assert.ok(!('open' in down.result.calendar[0]));
  assert.match(down.result.calendar_note, new RegExp(`NOT READ: ${BLOCKED}`));

  const signedOut = await runTool('get_schedule', { date_from: BLOCKED, date_to: BLOCKED }, { session: null });
  assert.match(signedOut.result.calendar[0].error, /not signed in/);
  assert.equal(signedOut.asked.length, 0, 'no request without a session');
});

test('get_schedule checks at most 31 days and says where it stopped; past ranges skip the check', async () => {
  const long = await runTool('get_schedule', { date_from: '2099-01-01', date_to: '2099-03-31' });
  assert.equal(long.result.calendar.length, 31);
  assert.match(long.result.calendar_note, /Checked through 2099-01-31 only; ask again from 2099-02-01/);

  const past = await runTool('get_schedule', { date_from: '2020-01-01', date_to: '2020-01-07' });
  assert.deepEqual(past.result.calendar, []);
  assert.equal(past.asked.length, 0);
  assert.match(past.result.calendar_note, /in the past/);
});

test('schedule_job books nothing on a blocked day and says what is in the way', async () => {
  const { result, booked } = await runTool('schedule_job', { document_id: 'EST1300', date: BLOCKED, time: '10:00', job_description: 'Look at shower valve' });
  assert.deepEqual(booked, [], 'nothing was booked');
  assert.equal(result.__is_error, true);
  assert.match(result.error, /Not booked\. Fri 2099-12-18 at 10 AM/);
  assert.match(result.error, /Off island - no bookings \(all day\)/);
  assert.match(result.error, /Open that day: nothing/);
  assert.match(result.error, /book_over_busy/);
});

test('schedule_job refuses a time that overlaps a booked job and names the open window', async () => {
  // 9:00 for 2 hours runs into the 8:00 to 9:30 job.
  const clash = await runTool('schedule_job', { document_id: 'EST1300', date: BOOKED, time: '09:00', job_description: 'Valve' });
  assert.deepEqual(clash.booked, []);
  assert.match(clash.result.error, /EST1247 Ann Hirata \(8 AM to 9:30 AM\)/);
  assert.match(clash.result.error, /Open that day: 9:30 AM to 5 PM/);

  // Starting exactly when the other job ends is not a clash.
  const after = await runTool('schedule_job', { document_id: 'EST1300', date: BOOKED, time: '09:30', job_description: 'Valve' });
  assert.deepEqual(after.booked, [`${BOOKED}T09:30`]);
  assert.equal(after.result.ok, true);
  assert.ok(!after.result.calendar_check);
});

test('Jake can still book over a block once he has been told', async () => {
  const { result, booked, asked } = await runTool('schedule_job', {
    document_id: 'EST1300', date: BLOCKED, time: '10:00', job_description: 'Valve', book_over_busy: true,
  });
  assert.deepEqual(booked, [`${BLOCKED}T10:00`]);
  assert.equal(result.ok, true);
  assert.equal(asked.length, 0, 'no check needed when he has already decided');
});

test('an unreadable calendar does not lock Jake out of booking, and the result says it was not checked', async () => {
  const { result, booked } = await runTool('schedule_job', { document_id: 'EST1300', date: BLOCKED, time: '10:00', job_description: 'Valve' }, { availability: 'down' });
  assert.deepEqual(booked, [`${BLOCKED}T10:00`]);
  assert.equal(result.ok, true);
  assert.match(result.calendar_check, /Booked without a conflict check/);
});

test('a bare calendar event gets the same check', async () => {
  const blocked = await runTool('schedule_job', { client_name: 'John Chu', date: BLOCKED, time: '10:00', job_description: 'Valve' });
  assert.deepEqual(blocked.booked, []);
  assert.match(blocked.result.error, /Off island/);

  const open = await runTool('schedule_job', { client_name: 'John Chu', date: '2099-12-23', time: '10:00', job_description: 'Valve' });
  assert.deepEqual(open.booked, ['bare:2099-12-23T10:00']);
});

test("the prompt and tool text tell her it is one calendar", async () => {
  const { AGENT_SYSTEM, AGENT_TOOLS } = await import(path.join(HERE, '..', 'api', '_lib', 'agent-tools.js'));
  assert.match(AGENT_SYSTEM, /There is one calendar/);
  assert.match(AGENT_SYSTEM, /Never call a day open because it has no visits/);
  const sched = AGENT_TOOLS.find(t => t.name === 'get_schedule');
  assert.ok(!/are not included/.test(sched.description), 'the old "calendar events are not included" line is gone');
  assert.match(sched.description, /Google Calendar events on no job/);
  assert.ok(AGENT_TOOLS.find(t => t.name === 'schedule_job').input_schema.properties.book_over_busy);
});
