// Browser half of the app-wide AI chat agent (GlobalAIModal).
//
// /api/ai in agent mode relays one model turn at a time; this file runs the
// loop around it: send the conversation, execute whatever tools the model
// called, send the results back, repeat until it answers. It is the same loop
// as runAgent() in the AI-OS repo's agent.js, which drives the HI Grade Manager
// on Telegram, moved into the app.
//
// Why the tools run here and not on the server:
//   - Reads use the data the app already holds, and the app's own calcTotals,
//     so a balance in chat always matches the balance on screen.
//   - Writes go through App.jsx's existing handlers, so document numbers come
//     from mintDocId, saves take the optimistic lock, and a booked job uses the
//     same calendar builder as the schedule modal. A second writer with its own
//     rules is how this codebase has broken before (see CLAUDE.md).
//   - Everything runs as the signed-in user, under RLS. The server never holds
//     a database credential for this.
//
// Tool schemas and the system prompt live in api/_lib/agent-tools.js. Keep the
// names below in step with that file.

import { supabase, SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase.js';
import { api } from './apiBase.js';
import { canonicalMethod } from './paymentMethods.js';
import { logAiChat } from './db.js';
import { sendLisaText, queueLisaCall, checkinCall, cancelLisaCall, pendingLisaCalls, scheduleLisaText } from './lisaActions.js';
import { runChangeOrderAction, jobInvoiceId } from './ChangeOrders.jsx';
import { newTurnId, saveCheckpoint, clearCheckpoint } from './agentResume.js';
import { sentBy } from './messageAttribution.js';

const MAX_STEPS = 12;            // model calls per message
// A model call that has not answered in this long is treated as dead. Before
// v1.92.0 there was no AbortController here at all, so a fetch orphaned by iOS
// suspending the WebView never settled: the promise stayed pending and the
// chat showed a spinner forever instead of an error Jake could act on. Opus
// with adaptive thinking can legitimately take well over a minute on a pricing
// question, so this is generous on purpose — it is a dead-connection detector,
// not a performance budget.
const MODEL_TIMEOUT_MS = 180_000;  // 3 minutes
const MAX_RESULT_CHARS = 12000;  // per tool result sent back to the model
const HISTORY_MESSAGES = 30;     // earlier chat turns replayed as context
// Screenshots stay visible for a few messages after they are sent, so a
// follow-up ("yes, book it", "use the other address") can still read the
// phone number or address off the image instead of relying on whatever the
// model happened to write down. Capped so the request stays well under the
// edge function's body limit.
const PHOTO_REPLAY_MESSAGES = 6;
const PHOTO_REPLAY_MAX = 4;

// ─── Dates ───────────────────────────────────────────────────────────────────
// The business runs on Hawaii time. `new Date().toISOString()` is UTC, which is
// already tomorrow from 2pm HST onwards, so never use it for "today" here.
const TZ = 'Pacific/Honolulu';
export function hawaiiToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function addDays(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}
function contextBlock(userLabel) {
  const now = new Date();
  const long = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).format(now);
  const time = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true }).format(now);
  return `<context>\nToday: ${long} (${hawaiiToday()}), ${time} HST.\nSigned in: ${userLabel || 'unknown'}.\n</context>\n\n`;
}

// ─── Small helpers ───────────────────────────────────────────────────────────
const money = (n) => Math.round((Number(n) || 0) * 100) / 100;
const lc = (s) => String(s || '').toLowerCase();
const digits = (s) => String(s || '').replace(/\D/g, '');
const clampInt = (n, lo, hi, dflt) => {
  const v = parseInt(n, 10);
  return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : dflt;
};
function streetOf(a) {
  if (!a) return '';
  if (typeof a === 'string') return a;
  return [a.line1, a.line2, a.line3 || [a.city, a.state, a.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
}
function normalizeItems(items) {
  return (Array.isArray(items) ? items : []).map(it => ({
    name: String(it?.name || '').trim(),
    desc: String(it?.desc || it?.description || ''),
    qty: Number(it?.qty) > 0 ? Number(it.qty) : 1,
    price: Number(it?.price) || 0,
    unit: 'ea',
    discount: 0,
    discountType: '%',
    taxable: it?.taxable !== false,
  })).filter(it => it.name || it.desc);
}

// ─── Reads ───────────────────────────────────────────────────────────────────
function docSummary(inv, calcTotals) {
  const t = calcTotals(inv);
  const firstVisit = (inv.visits || []).map(v => v.start).filter(Boolean).sort()[0] || inv.gcalDate || null;
  return {
    id: inv.id,
    type: inv.type,
    client: inv.client,
    date: inv.date,
    due: inv.dueDate,
    status: inv.status,
    total: money(t.total),
    paid: money(t.paid),
    balance: money(t.balance),
    items: (inv.items || []).slice(0, 3).map(it => it.name).filter(Boolean),
    ...(firstVisit ? { scheduled: firstVisit } : {}),
    ...(inv.convertedToId ? { converted_to: inv.convertedToId } : {}),
    ...(inv.source ? { source: inv.source } : {}),
    // How it was made (migration 113): see get_document's description.
    ...(inv.createdVia ? { created_via: inv.createdVia } : {}),
    ...(inv.createdFrom ? { created_from: inv.createdFrom } : {}),
  };
}

const isUnpaidInvoice = (inv, calcTotals) =>
  inv.type !== 'estimate' && inv.status !== 'paid' && calcTotals(inv).balance > 0.005;

function searchDocuments(input, ctx) {
  const { invoices } = ctx.getData();
  const text = lc(input.text).trim();
  const client = lc(input.client).trim();
  const type = input.type && input.type !== 'any' ? input.type : null;
  const status = input.status && input.status !== 'any' ? input.status : null;
  const limit = clampInt(input.limit, 1, 100, 25);
  const hits = invoices.filter(inv => {
    if (type && (inv.type === 'estimate' ? 'estimate' : 'invoice') !== type) return false;
    if (client && !lc(inv.client).includes(client)) return false;
    if (input.date_from && (inv.date || '') < input.date_from) return false;
    if (input.date_to && (inv.date || '') > input.date_to) return false;
    if (status === 'unpaid') { if (!isUnpaidInvoice(inv, ctx.calcTotals)) return false; }
    else if (status && inv.status !== status) return false;
    if (text) {
      const hay = [inv.id, inv.client, inv.notes, ...(inv.items || []).map(it => it.name)].map(lc).join(' | ');
      if (!hay.includes(text)) return false;
    }
    return true;
  }).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  return {
    matched: hits.length,
    showing: Math.min(limit, hits.length),
    documents: hits.slice(0, limit).map(inv => docSummary(inv, ctx.calcTotals)),
  };
}

function getDocument(input, ctx) {
  const id = String(input.document_id || '').trim().toUpperCase();
  const inv = ctx.getData().invoices.find(i => i.id === id);
  if (!inv) return { error: `No document ${id} in the app. It may be deleted, or try search_documents.` };
  const t = ctx.calcTotals(inv);
  return {
    ...docSummary(inv, ctx.calcTotals),
    subtotal: money(t.sub),
    discount: money(t.disc),
    tax_rate: inv.tax,
    tax: money(t.taxAmt),
    items: (inv.items || []).map((it, i) => ({
      item_number: i + 1, name: it.name, desc: it.desc, qty: it.qty, price: it.price, taxable: it.taxable,
    })),
    payments: (inv.payments || []).map(p => ({ amount: p.amount, method: p.method, date: p.date })),
    visits: (inv.visits || []).map(v => ({ start: v.start, minutes: v.minutes, label: v.label || '', kind: v.kind || null })),
    job_address: streetOf(inv.jobAddress),
    notes: inv.notes || '',
    internal_notes: inv.internalNotes || '',
    signed: !!inv.signedAt,
  };
}

function findClient(input, ctx) {
  const { clients, invoices } = ctx.getData();
  const q = lc(input.query).trim();
  if (!q) return { error: 'Give a name, phone or email to search for.' };
  const qd = digits(q);
  const qWords = q.split(/\s+/).filter(Boolean);
  const scored = clients.map(c => {
    const name = lc(c.name);
    let score = 0;
    if (name === q) score = 100;
    else if (name.startsWith(q)) score = 80;
    else if (name.includes(q)) score = 60;
    else if (qWords.length && qWords.every(w => name.split(/\s+/).some(nw => nw.startsWith(w)))) score = 50;
    else if (qWords.some(w => w.length > 2 && name.split(/\s+/).some(nw => nw.startsWith(w)))) score = 20;
    if (qd.length >= 4 && [c.phone, c.mobile].some(p => digits(p).includes(qd))) score = Math.max(score, 90);
    if (q.includes('@') && [c.email, c.email2].some(e => lc(e) === q)) score = Math.max(score, 95);
    return { c, score };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 8);
  return {
    matches: scored.map(({ c }) => {
      const docs = invoices.filter(i => i.client === c.name);
      const open = docs.filter(i => isUnpaidInvoice(i, ctx.calcTotals));
      return {
        client_id: c.id,
        name: c.name,
        phone: c.phone || c.mobile || '',
        email: c.email || '',
        email2: c.email2 || '',
        billing_address: [c.address1, c.unit, c.address2, c.address3].filter(Boolean).join(', '),
        job_sites: (Array.isArray(c.addresses) ? c.addresses : [])
          .map(a => ({ site_id: a.id, label: a.label || '', ...(a.nickname ? { nickname: a.nickname } : {}), address: streetOf(a) }))
          .filter(a => a.address || a.label),
        documents: docs.length,
        open_balance: money(open.reduce((s, i) => s + ctx.calcTotals(i).balance, 0)),
        unpaid_invoices: open.map(i => i.id),
        recent: docs.slice(0, 5).map(i => `${i.id} ${i.date || ''} ${i.status || ''}`.trim()),
      };
    }),
  };
}

function searchPriceBook(input, ctx) {
  const q = lc(input.query).trim();
  const items = ctx.getData().savedItems || [];
  // Any word counts, ranked by how many match. Requiring every word meant
  // "toilet angle stop" found nothing when the book says "Toilet Repair", and
  // the agent then priced from its fallback ranges instead of Jake's book.
  const words = q.split(/\s+/).filter(w => w.length > 2);
  const scored = items
    .map(i => {
      const hay = lc(`${i.name} ${i.category}`);
      return { i, score: words.length ? words.filter(w => hay.includes(w.replace(/s$/, ''))).length : 1 };
    })
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score);
  return {
    matched: scored.length,
    items: scored.slice(0, q ? 40 : 200).map(({ i }) => ({
      name: i.name, category: i.category, price: i.price,
      ...(i.hours ? { labor_hours: i.hours } : {}),
      ...(i.materials?.length ? { parts_at_cost: i.materials.map(m => ({ name: m.name, qty: m.qty || 1, cost: m.cost, ...(m.est ? { estimated: true } : {}) })) } : {}),
    })),
  };
}

// ─── The one calendar check ──────────────────────────────────────────────────
// /api/availability is what Lisa asks on the phone, by text and on Yelp before
// she offers or books a time: the app's visits merged with every Google
// calendar that blocks Jake (business, personal, Work). A timed Busy event with
// no document behind it ("Off island - no bookings") closes the day there.
// Until v1.96.2 this chat read only the app's visits, so it called a blocked
// day wide open and offered it (2026-12-17, Fri 12/18 while Jake was away).
// Reads go through Jake's own session; the route admits a signed-in admin.
const CAL_MAX_DAYS = 31;
const CAL_BATCH = 6;
const CAL_TIMEOUT_MS = 12000;
const minOf = (t) => Number(String(t).slice(11, 13)) * 60 + Number(String(t).slice(14, 16));
const clockOf = (m) => {
  const h = Math.floor(m / 60) % 24, mm = m % 60;
  return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
};
const dayName = (ymd) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(`${ymd}T00:00:00Z`).getUTCDay()];

async function sessionToken() {
  const { data: { session } = {} } = await supabase.auth.getSession();
  return session?.access_token || null;
}

// One Hawaii day as the calendar check sees it. Never throws: a day that
// cannot be read comes back with `error`, and the caller must not call it open.
export async function dayCalendar(date, token) {
  const row = { date, day: dayName(date) };
  if (!token) return { ...row, error: 'not signed in, the calendar was not read' };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), CAL_TIMEOUT_MS);
  try {
    const res = await fetch(api(`/api/availability?date=${date}`), {
      headers: { Authorization: `Bearer ${token}` }, signal: ctl.signal,
    });
    const j = await res.json().catch(() => null);
    // The route admits the webhook secret or a signed-in admin. A tech's chat
    // gets a 401 here: say why instead of sounding like an outage.
    if (res.status === 401) return { ...row, error: 'the calendar check is open to the owner\'s sign-in only, so it was not read' };
    if (!res.ok || !j?.ok) return { ...row, error: `the calendar could not be read (${res.status})` };
    // Kept short: a month of rows has to fit in one tool result (MAX_RESULT_CHARS).
    const short = (t) => (t.length > 80 ? `${t.slice(0, 79)}…` : t);
    const blocks = (j.busy || []).map(b => ({ s: minOf(b.start), e: minOf(b.end), what: short(String(b.summary || 'Busy')) }));
    const evening = (j.after_hours_free_slots || []).map(x => x.label);
    return {
      ...row,
      ...(blocks.length ? { busy: blocks.map(b => ({ time: b.s === 0 && b.e >= 1440 ? 'all day' : `${clockOf(b.s)} to ${clockOf(b.e)}`, what: b.what })) } : {}),
      // Always present on a day that was read: an empty list means closed.
      open: (j.suggested_free_slots || []).map(x => x.label),
      ...(evening.length ? { after_hours_open: evening } : {}),
      _blocks: blocks,
    };
  } catch (e) {
    return { ...row, error: `the calendar could not be read (${e?.name === 'AbortError' ? 'timed out' : e?.message || 'failed'})` };
  } finally {
    clearTimeout(timer);
  }
}

const publicDay = ({ _blocks, ...d }) => d;

async function getSchedule(input, ctx) {
  const from = input.date_from || hawaiiToday();
  const to = input.date_to || addDays(from, 7);
  const out = [];
  for (const inv of ctx.getData().invoices) {
    const visits = (inv.visits && inv.visits.length)
      ? inv.visits
      : (inv.gcalDate ? [{ start: inv.gcalDate, minutes: inv.gcalDurationMinutes }] : []);
    for (const v of visits) {
      const day = String(v.start || '').slice(0, 10);
      if (!day || day < from || day > to) continue;
      out.push({
        start: v.start,
        minutes: v.minutes || null,
        label: v.label || '',
        document: inv.id,
        client: inv.client,
        address: streetOf(inv.jobAddress),
        work: (inv.items || []).map(it => it.name).filter(Boolean).slice(0, 3),
      });
    }
  }
  out.sort((a, b) => String(a.start).localeCompare(String(b.start)));

  // The calendar check only answers for today onward.
  const today = hawaiiToday();
  const first = from < today ? today : from;
  const dates = [];
  for (let d = first; d <= to && dates.length < CAL_MAX_DAYS; d = addDays(d, 1)) dates.push(d);
  const calendar = [];
  if (dates.length) {
    const token = await sessionToken();
    for (let i = 0; i < dates.length; i += CAL_BATCH) {
      calendar.push(...await Promise.all(dates.slice(i, i + CAL_BATCH).map(d => dayCalendar(d, token))));
    }
  }
  const last = dates[dates.length - 1];
  const unread = calendar.filter(d => d.error).map(d => d.date);
  return {
    from, to, visits: out,
    calendar: calendar.map(publicDay),
    calendar_note: !dates.length
      ? 'These dates are in the past, so there is no calendar check for them.'
      : 'calendar is the same check you make before booking a customer on the phone, by text or on Yelp. busy is everything that blocks the day, including Google Calendar events on no job (days Jake blocked off, trips, personal events shown only as "Busy"). open is the free time for a regular visit. A day with an empty open list is closed: do not offer it.'
        + (last && last < to ? ` Checked through ${last} only; ask again from ${addDays(last, 1)} for later days.` : '')
        + (unread.length ? ` NOT READ: ${unread.join(', ')}. Do not call those days open or blocked; tell Jake they could not be checked.` : ''),
  };
}

function businessSummary(input, ctx) {
  const today = hawaiiToday();
  const from = input.date_from || `${today.slice(0, 7)}-01`;
  const to = input.date_to || today;
  const { invoices } = ctx.getData();
  const inRange = (d) => d && d >= from && d <= to;
  let invoiced = 0, invoiceCount = 0, collected = 0, paymentCount = 0, estValue = 0, estCount = 0;
  for (const inv of invoices) {
    const t = ctx.calcTotals(inv);
    if (inv.type === 'estimate') {
      if (inRange(inv.date)) { estValue += t.total; estCount++; }
      continue;
    }
    if (inRange(inv.date)) { invoiced += t.total; invoiceCount++; }
    for (const p of inv.payments || []) {
      if (inRange(p.date)) { collected += Number(p.amount) || 0; paymentCount++; }
    }
  }
  const open = invoices.filter(i => isUnpaidInvoice(i, ctx.calcTotals))
    .map(i => ({ id: i.id, client: i.client, date: i.date, balance: money(ctx.calcTotals(i).balance) }))
    .sort((a, b) => b.balance - a.balance);
  return {
    from, to,
    invoiced: money(invoiced), invoice_count: invoiceCount,
    collected: money(collected), payment_count: paymentCount,
    estimates_written: money(estValue), estimate_count: estCount,
    unpaid_total_all_time: money(open.reduce((s, i) => s + i.balance, 0)),
    unpaid_count: open.length,
    largest_unpaid: open.slice(0, 10),
  };
}

// Short, phone-sized answers to the common money questions. Built on the data
// the app already holds and calcTotals, so the numbers match the screen.
function queryBusinessData(input, ctx) {
  const today = hawaiiToday();
  const { invoices, clients } = ctx.getData();
  const live = invoices.filter(i => !i.deletedAt);
  const invs = live.filter(i => i.type !== 'estimate');
  const fmt = (n) => `$${money(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const line = (i) => `${i.id} ${i.client || ''}: ${fmt(ctx.calcTotals(i).balance)}${i.dueDate ? ` (due ${i.dueDate})` : ''}`;
  const type = input.query_type;

  if (type === 'outstanding' || type === 'overdue') {
    let open = invs.filter(i => isUnpaidInvoice(i, ctx.calcTotals));
    if (type === 'overdue') open = open.filter(i => i.dueDate && i.dueDate < today);
    open.sort((a, b) => ctx.calcTotals(b).balance - ctx.calcTotals(a).balance);
    const total = open.reduce((s, i) => s + ctx.calcTotals(i).balance, 0);
    if (!open.length) return { summary: type === 'overdue' ? 'No overdue invoices.' : 'Nothing outstanding.' };
    return { summary: [`${open.length} ${type} invoice${open.length === 1 ? '' : 's'}, ${fmt(total)} total.`, ...open.slice(0, 4).map(line)].join('\n') };
  }
  if (type === 'revenue_month' || type === 'revenue_week') {
    const from = type === 'revenue_month' ? `${today.slice(0, 7)}-01` : addDays(today, -7);
    const inRange = invs.filter(i => i.date && i.date >= from && i.date <= today);
    const invoiced = inRange.reduce((s, i) => s + ctx.calcTotals(i).total, 0);
    let collected = 0;
    for (const i of invs) for (const p of i.payments || []) if (p.date && p.date >= from && p.date <= today) collected += Number(p.amount) || 0;
    return { summary: `${type === 'revenue_month' ? 'This month' : 'Last 7 days'} (${from} to ${today}):\nInvoiced ${fmt(invoiced)} across ${inRange.length} invoices.\nCollected ${fmt(collected)}.` };
  }
  if (type === 'top_clients') {
    const by = {};
    for (const i of invs.filter(x => x.status === 'paid')) by[i.client || 'Unknown'] = (by[i.client || 'Unknown'] || 0) + ctx.calcTotals(i).total;
    const top = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 5);
    return { summary: top.length ? ['Top clients by paid invoices:', ...top.map(([n, v]) => `${n}: ${fmt(v)}`)].join('\n') : 'No paid invoices yet.' };
  }
  if (type === 'recent_jobs') {
    const recent = [...invs].sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))).slice(0, 10);
    return { summary: recent.length ? recent.map(i => `${i.id} ${i.date || ''} ${i.client || ''} ${i.status || ''} ${fmt(ctx.calcTotals(i).total)}`).join('\n') : 'No invoices.' };
  }
  if (type === 'client_lookup') {
    const q = lc(input.client_name).trim();
    if (!q) return { error: 'Give a client name.' };
    const hits = clients.filter(c => lc(c.name).includes(q)).slice(0, 3);
    if (!hits.length) return { summary: `No client matching "${input.client_name}".` };
    return { summary: hits.map(c => `${c.name}: ${c.phone || c.mobile || 'no phone'}, ${c.email || 'no email'}, ${[c.address1, c.address2].filter(Boolean).join(', ') || 'no address'}`).join('\n') };
  }
  return { error: 'Unknown query_type.' };
}

// Live read under the signed-in user's own session, so RLS decides what comes
// back exactly as it does for the rest of the app. GET only, a fixed list of
// tables, no RPCs.
const READABLE_TABLES = new Set([
  'invoices', 'invoice_items', 'clients', 'payments', 'expenses', 'saved_items',
  'invoice_events', 'invoice_versions', 'job_photos', 'client_versions', 'client_messages',
]);
async function queryDatabase(input) {
  let q = String(input.query || '').trim().replace(/^\/?(rest\/v1\/)?/, '');
  const table = q.split(/[?/]/)[0];
  if (!READABLE_TABLES.has(table) || q.includes('..') || /^[^?]*\//.test(q)) {
    return { error: `Not allowed. Readable tables: ${[...READABLE_TABLES].join(', ')}.` };
  }
  if (!/[?&]limit=/.test(q)) q += (q.includes('?') ? '&' : '?') + 'limit=50';
  const { data: { session } = {} } = await supabase.auth.getSession();
  if (!session?.access_token) return { error: 'Not signed in.' };
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${q}`, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${session.access_token}` },
  });
  const body = await res.text();
  if (!res.ok) return { error: `Query failed (${res.status}): ${body.slice(0, 300)}` };
  try { return { rows: JSON.parse(body) }; } catch { return { raw: body }; }
}

// The SMS thread for one client or phone, oldest first, each line labelled by
// who sent it. RLS (owner or admin) decides what comes back.
//
// WHO SENT AN OUTBOUND MESSAGE. This was exactly backwards until v1.95.1, so
// Lisa read her own automatic replies as Jake's and told him "I saw your reply
// in the thread" about a text she had sent herself 22 seconds earlier.
//
// related_call_id is overloaded, and the rule is the opposite of what it looks
// like. Every path a HUMAN triggers goes out through a route that captures the
// Twilio send and stores its SID (SM/MM):
//     sms-inbound.js admin branch  (Jake typing in the app, and Lani)
//     on-my-way.js, change-order.js, receipt.js   (Jake taps a button)
// Every path LISA drives on her own stores null or a Vapi call id instead:
//     sms-agent.js logOutbound, sms-reply-capture.js, schedule-request.js  (null)
//     vapi-call-ended.js                                   (Vapi uuid, not SM)
//
// So: an SM/MM prefix means Jake, and null-or-anything-else means Lisa.
// test/message-attribution.test.mjs pins this. If someone later "fixes"
// logOutbound to record its Twilio SID, that test fails loudly, which is the
// point: the signal would be gone and attribution would silently invert again.
async function getMessages(input, ctx) {
  const clientId = String(input.client_id || '').trim();
  let digits = String(input.phone_number || '').replace(/\D/g, '').slice(-10);
  if (!digits && clientId) {
    const c = ctx.getData().clients.find(x => String(x.id) === clientId);
    digits = String(c?.phone || c?.mobile || '').replace(/\D/g, '').slice(-10);
  }
  if (!clientId && digits.length < 7) return { error: 'Give a client_id or a phone number.' };
  const limit = Math.min(Math.max(parseInt(input.limit, 10) || 30, 1), 100);
  const conds = [];
  if (clientId) conds.push(`client_id.eq.${encodeURIComponent(clientId)}`);
  if (digits) conds.push(`phone_number.ilike.*${digits}*`);
  // Newest N, then flipped, so a long thread returns its latest messages in order.
  const r = await queryDatabase({
    query: `client_messages?select=direction,body,related_call_id,created_at,media&or=(${conds.join(',')})&order=created_at.desc&limit=${limit}`,
  });
  if (r.error) return r;
  if (!Array.isArray(r.rows)) return { error: 'Unexpected response reading messages.' };
  const rows = r.rows.reverse();
  if (!rows.length) return { count: 0, thread: 'No messages found.' };
  const when = (t) => new Date(t).toLocaleString('en-US', {
    timeZone: 'Pacific/Honolulu', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
  const who = (m) => (m.direction === 'inbound' ? 'CUSTOMER' : sentBy(m.related_call_id));
  const thread = rows.map(m => {
    const att = Array.isArray(m.media) && m.media.length ? ` [${m.media.length} attachment${m.media.length === 1 ? '' : 's'}]` : '';
    return `[${when(m.created_at)}] ${who(m)}: ${m.body || ''}${att}`;
  });
  return { count: rows.length, thread };
}

// ─── Writes ──────────────────────────────────────────────────────────────
// Every write goes through ctx.onAction, which is App.jsx's handleGlobalAIAction
// in strict mode (it throws instead of swallowing a failed save). The checks
// here exist so the model gets a useful error back rather than a silent no-op.

function requireDoc(ctx, rawId) {
  const id = String(rawId || '').trim().toUpperCase();
  const inv = ctx.getData().invoices.find(i => i.id === id);
  if (!inv) return { error: `No document ${id} in the app.` };
  // An open form re-saves its whole item list on the next keystroke or when
  // it closes, which would silently undo this write. See CLAUDE.md, "An open
  // invoice form overwrites any outside write".
  if (ctx.openDocId?.() === id) {
    return { error: `${id} is open in the editor right now. Ask Jake to close it first, then try again.` };
  }
  return { inv };
}

function exactClient(ctx, name) {
  const n = lc(name).trim();
  return ctx.getData().clients.find(c => lc(c.name).trim() === n) || null;
}

// Match a job site on a client by id, name, internal nickname or street.
// Returns { site } or { error } naming the choices, never a silent guess
// between two properties.
function resolveSite(client, query) {
  const sites = Array.isArray(client.addresses) ? client.addresses : [];
  if (!sites.length) return { error: `${client.name} has no job sites saved. Add one with add_job_site.` };
  const q = lc(query).trim();
  const list = () => sites.map(a => `${a.label || a.nickname || '(no name)'}: ${streetOf(a)} [site_id ${a.id}]`).join('; ');
  const tiers = [
    a => lc(a.id) === q,
    a => lc(a.label) === q || lc(a.nickname) === q,
    a => lc(a.line1) === q || lc(streetOf(a)) === q,
    a => (a.label && lc(a.label).includes(q)) || (a.nickname && lc(a.nickname).includes(q)),
    a => lc(streetOf(a)).includes(q),
  ];
  for (const t of tiers) {
    const hits = sites.filter(t);
    if (hits.length === 1) return { site: hits[0] };
    if (hits.length > 1) return { error: `"${query}" matches more than one of ${client.name}'s job sites: ${list()}. Ask Jake which.` };
  }
  return { error: `No job site on ${client.name} matches "${query}". Saved sites: ${list()}.` };
}

async function createClient(input, ctx) {
  const name = String(input.name || '').trim();
  if (!name) return { error: 'A client needs a name.' };
  const existing = exactClient(ctx, name);
  if (existing) return { error: `A client named "${existing.name}" already exists (client_id ${existing.id}). Use update_client for them.` };
  const client = await ctx.onAction({ action: 'create_client', client: { ...input, name } });
  if (!client) return { error: 'The client was not created.' };
  if (client.duplicate) return { ok: true, duplicate: true, client_id: client.id, name: client.name, note: `A client with that phone or email already exists (${client.name}); no new client was created. Use this one.`, card: { type: 'created_client', client } };
  return { ok: true, client_id: client.id, name: client.name, card: { type: 'created_client', client } };
}

async function updateClient(input, ctx) {
  const target = ctx.getData().clients.find(c => String(c.id) === String(input.client_id));
  if (!target) return { error: `No client with id ${input.client_id}. Use find_client first.` };
  const updated = await ctx.onAction({ action: 'update_client', clientName: target.name, changes: input.changes || {} });
  return { ok: true, client_id: target.id, name: updated?.name || target.name, changed: Object.keys(input.changes || {}) };
}

async function addJobSite(input, ctx) {
  const client = ctx.getData().clients.find(c => String(c.id) === String(input.client_id));
  if (!client) return { error: `No client with id ${input.client_id}. Use find_client first.` };
  const street = String(input.street || '').trim();
  if (!street && !input.label) return { error: 'A job site needs a street address or at least a name.' };
  // Adding the same property twice is the usual mistake; hand back the one
  // already saved instead.
  const dupe = (client.addresses || []).find(a => street && lc(a.line1).replace(/\s+/g, ' ') === lc(street).replace(/\s+/g, ' '));
  if (dupe) return { ok: true, already_saved: true, site_id: dupe.id, label: dupe.label || '', address: streetOf(dupe) };
  const r = await ctx.onAction({
    action: 'add_job_site',
    clientId: client.id,
    site: {
      label: input.label || '', nickname: input.nickname || '', line1: street, line2: input.unit || '',
      city: input.city || '', state: input.state || '', zip: input.zip || '', notes: input.notes || '',
    },
  });
  if (!r?.site) return { error: 'The job site was not saved.' };
  return { ok: true, client: client.name, site_id: r.site.id, label: r.site.label, address: streetOf(r.site), card: { type: 'created_client', client: r.client } };
}

async function createDocument(input, ctx) {
  const type = input.type === 'invoice' ? 'invoice' : 'estimate';
  const client = exactClient(ctx, input.client_name);
  if (!client) return { error: `No client named "${input.client_name}". Use find_client, or create_client first.` };
  const items = normalizeItems(input.items);
  if (!items.length) return { error: 'A document needs at least one line item.' };
  // Job site: the one named, else the client's first, which is what the form
  // picks when a client is chosen. Without one the document prints with no
  // job address and a booking on it has no calendar location.
  let site = null;
  if (input.job_site) {
    const r = resolveSite(client, input.job_site);
    if (r.error) return { error: r.error };
    site = r.site;
  } else {
    site = (Array.isArray(client.addresses) && client.addresses[0]) || null;
  }
  const lines = site
    ? { address1: site.line1 || '', address2: site.line2 || '', address3: site.line3 || '' }
    : { address1: client.address1 || '', address2: client.address2 || '', address3: client.address3 || '' };
  const doc = await ctx.onAction({
    action: type === 'estimate' ? 'create_estimate' : 'create_invoice',
    invoice: {
      client: client.name, items, notes: input.notes || '',
      client_id: client.id,
      clientInfo: { name: client.name, email: client.email || '', phone: client.phone || client.mobile || '', ...lines },
      jobAddress: site || client.billingAddress || null,
    },
  });
  if (!doc) return { error: 'The document was not created.' };
  return {
    ok: true, document_id: doc.id, type, client: client.name, total: money(ctx.calcTotals(doc).total),
    job_site: site ? `${site.label ? site.label + ': ' : ''}${streetOf(site)}` : 'none (client has no job sites)',
    card: { type: 'created', invoice: doc },
  };
}

async function addLineItems(input, ctx) {
  const { inv, error } = requireDoc(ctx, input.document_id);
  if (error) return { error };
  const items = normalizeItems(input.items);
  if (!items.length) return { error: 'No items to add.' };
  // A converted estimate takes lines too; the app copies them onto its invoice
  // (v1.64.1). Change orders are only for when Jake wants written approval.
  const updated = await ctx.onAction({ action: 'add_items', invoiceId: inv.id, items });
  return {
    ok: true, document_id: inv.id, added: items.length,
    new_total: money(ctx.calcTotals(updated || inv).total),
    card: { type: 'added', invoiceId: inv.id, count: items.length },
  };
}

async function updateLineItem(input, ctx) {
  const { inv, error } = requireDoc(ctx, input.document_id);
  if (error) return { error };
  const n = parseInt(input.item_number, 10);
  if (!(n >= 1 && n <= (inv.items || []).length)) return { error: `${inv.id} has ${(inv.items || []).length} line items; there is no item ${input.item_number}.` };
  const updated = await ctx.onAction({ action: 'update_item', invoiceId: inv.id, itemIndex: n, changes: input.changes || {} });
  const it = (updated || inv).items[n - 1];
  return { ok: true, document_id: inv.id, item_number: n, item: { name: it.name, qty: it.qty, price: it.price }, new_total: money(ctx.calcTotals(updated || inv).total) };
}

async function removeLineItem(input, ctx) {
  const { inv, error } = requireDoc(ctx, input.document_id);
  if (error) return { error };
  const n = parseInt(input.item_number, 10);
  if (!(n >= 1 && n <= (inv.items || []).length)) return { error: `${inv.id} has ${(inv.items || []).length} line items; there is no item ${input.item_number}.` };
  const removed = inv.items[n - 1]?.name;
  const updated = await ctx.onAction({ action: 'remove_item', invoiceId: inv.id, itemIndex: n });
  return { ok: true, document_id: inv.id, removed, new_total: money(ctx.calcTotals(updated || inv).total) };
}

async function updateDocument(input, ctx) {
  const { inv, error } = requireDoc(ctx, input.document_id);
  if (error) return { error };
  const changes = { ...(input.changes || {}) };
  let jobSiteNote;
  if (changes.job_site) {
    const client = exactClient(ctx, changes.client || inv.client);
    if (!client) return { error: `Can't find client "${changes.client || inv.client}" to look up job sites.` };
    const r = resolveSite(client, changes.job_site);
    if (r.error) return { error: r.error };
    await ctx.onAction({ action: 'set_job_site', invoiceId: inv.id, address: r.site });
    jobSiteNote = streetOf(r.site);
  }
  delete changes.job_site;
  if (!Object.keys(changes).length) {
    return { ok: true, document_id: inv.id, job_site: jobSiteNote };
  }
  if (typeof changes.client === 'string') {
    const c = exactClient(ctx, changes.client);
    if (!c) return { error: `No client named "${changes.client}".` };
    changes.client = c.name;
  }
  const updated = await ctx.onAction({ action: 'update_invoice', invoiceId: inv.id, changes });
  const u = updated || inv;
  return { ok: true, document_id: inv.id, status: u.status, due: u.dueDate, client: u.client, total: money(ctx.calcTotals(u).total), ...(jobSiteNote ? { job_site: jobSiteNote } : {}) };
}

async function recordPayment(input, ctx) {
  const { inv, error } = requireDoc(ctx, input.document_id);
  if (error) return { error };
  if (inv.type === 'estimate') return { error: `${inv.id} is an estimate. Payments go on invoices.` };
  const amount = Number(input.amount);
  if (!(amount > 0)) return { error: 'Payment amount must be more than zero.' };
  const updated = await ctx.onAction({
    action: 'add_payment', invoiceId: inv.id,
    payment: { amount, method: canonicalMethod(input.method) || 'Cash', date: input.date || hawaiiToday(), note: input.note || '' },
  });
  const u = updated || inv;
  const t = ctx.calcTotals(u);
  return { ok: true, document_id: inv.id, recorded: money(amount), paid: money(t.paid), balance: money(t.balance), status: u.status };
}

async function savePrice(input, ctx) {
  const price = Number(input.price);
  if (!input.name || !Number.isFinite(price)) return { error: 'Need a name and a price.' };
  const item = { name: String(input.name).trim(), category: input.category || 'Custom', price };
  await ctx.onAction({ action: 'save_item', item });
  return { ok: true, saved: item, card: { type: 'saved_item', item } };
}

// With a document_id the appointment goes onto that job (invoices.visits),
// which is what the app's schedule, get_schedule and the Calendar tab read, and
// what lets it be moved later. Without one it is a bare calendar event.
async function scheduleJob(input, ctx) {
  const date = String(input.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'date must be YYYY-MM-DD.' };
  const time = /^\d{1,2}:\d{2}$/.test(input.time || '') ? input.time.padStart(5, '0') : '09:00';
  const hours = Number(input.duration_hours) > 0 ? Number(input.duration_hours) : 2;

  // The check Lisa makes before she books a customer (v1.96.2). It is Jake's
  // calendar and he may book over anything, but only knowingly: the first try
  // says what is in the way, book_over_busy books it anyway. If the calendar
  // cannot be read the booking still goes through, with a note, because the
  // owner must not be locked out of his own schedule by a Google outage.
  let calendarCheck = null;
  if (!input.book_over_busy && date >= hawaiiToday()) {
    const day = await dayCalendar(date, await sessionToken());
    if (day.error) {
      calendarCheck = `Booked without a conflict check: ${day.error}. Say so in your reply.`;
    } else {
      const s = minOf(`${date}T${time}`), e = s + Math.round(hours * 60);
      const hit = day._blocks.filter(b => s < b.e && b.s < e);
      if (hit.length) {
        const pub = publicDay(day);
        return {
          error: `Not booked. ${day.day} ${date} at ${clockOf(s)} runs into what is already on the calendar: `
            + hit.map(b => `${b.what} (${b.s === 0 && b.e >= 1440 ? 'all day' : `${clockOf(b.s)} to ${clockOf(b.e)}`})`).join('; ')
            + `. Open that day: ${pub.open.length ? pub.open.join('; ') : 'nothing'}. Tell Jake what is in the way. `
            + 'Only if he then says to book it anyway, call schedule_job again with book_over_busy true.',
          busy: pub.busy, open: pub.open, after_hours_open: pub.after_hours_open,
        };
      }
    }
  }
  const checked = (r) => (calendarCheck && r && !r.error ? { ...r, calendar_check: calendarCheck } : r);

  if (!input.document_id) return checked(await ctx.scheduleJob({ ...input, date, time, duration_hours: hours }));

  const { inv, error } = requireDoc(ctx, input.document_id);
  if (error) return { error };
  const r = await ctx.onAction({
    action: 'add_visit', invoiceId: inv.id,
    visit: { start: `${date}T${time}`, minutes: Math.round(hours * 60), label: input.job_description || '', kind: input.kind || null },
  });
  if (!r?.visit) return { error: 'The appointment was not saved.' };
  const onCalendar = !!r.visit.eventId;
  return checked({
    ok: true, document_id: inv.id, client: inv.client, start: r.visit.start, duration_hours: hours,
    location: streetOf(inv.jobAddress) || 'none: the document has no job site, set one with update_document',
    all_visits_on_job: r.invoice.visits.map(v => v.start).sort(),
    calendar: onCalendar ? 'on Google Calendar'
      : r.calendarConnected ? `saved on the job, but Google refused it (${r.calendarError}); it will retry on the next sync`
      : 'saved on the job; Google Calendar is not connected in the app, so it syncs once Jake connects it',
    card: { type: 'schedule_confirm', clientName: inv.client, date, time, durationHours: hours, jobDescription: input.job_description || inv.id, eventId: r.visit.eventId },
  });
}

async function deleteDocument(input, ctx) {
  const { inv, error } = requireDoc(ctx, input.document_id);
  if (error) return { error };
  const t = ctx.calcTotals(inv);
  const label = `${inv.id} (${inv.client || 'no client'}, $${money(t.total).toFixed(2)})`;
  if (!window.confirm(`Delete ${label}? It goes to Recently Deleted for 30 days.`)) {
    return { ok: false, cancelled: true, note: 'Jake cancelled the delete. Nothing was changed.' };
  }
  await ctx.onAction({ action: 'delete_invoice', invoiceId: inv.id });
  return { ok: true, deleted: inv.id };
}

// Lisa's number, sent at once. document_id is optional: when the text is about
// a saved document it also gets an sms_sent snapshot in that document's History.
// Never sends (v1.56.0): returns a draft card. The chat shows the text, Jake
// can edit it, and it goes out only when he taps Send (SendDraftCard).
// A change order on an invoice (migration 111). Saves it as a draft; when a
// send is asked for, returns a draft card with the exact email and text, sent
// only when Jake taps Send. Never sends from here.
async function draftChangeOrder(input, ctx) {
  const id = String(input.document_id || '').trim().toUpperCase();
  const inv = ctx.getData().invoices.find(i => i.id === id);
  if (!inv) return { error: `No document ${id} in the app.` };
  // An approved, converted estimate shares its invoice's change orders (v1.58.0).
  const jobId = jobInvoiceId(inv, ctx.getData().invoices);
  if (!jobId) return { error: `${id} is an estimate the customer has not approved yet. Change orders start once it is approved and converted; until then edit the estimate's own lines.` };
  if (!Array.isArray(input.items) || !input.items.length) return { error: 'A change order needs at least one line.' };
  const client = ctx.getData().clients.find(c => c.name === inv.client) || {};
  const r = await runChangeOrderAction(
    { action: 'create_change_order', items: input.items, note: input.note || '', send: input.send || 'none', taxPct: inv.tax, email: input.email, phone: input.phone },
    { invoiceId: jobId, isInvoice: true, phone: client.mobile || client.phone || inv.clientInfo?.phone || '', email: client.email || inv.clientInfo?.email || '', photos: [] },
  );
  if (/^Change order not done/.test(r.text)) return { error: r.text };
  return {
    ok: true, sent: false,
    note: `${r.text} ${r.draft ? 'A draft card is shown to Jake; nothing is sent until he taps Send. Do not say it was sent.' : 'Saved as a draft; it is on the invoice\'s Change orders card.'}`,
    card: r.draft ? { type: 'co_draft', draft: r.draft } : undefined,
  };
}

async function sendSms(input, ctx) {
  const id = String(input.document_id || '').trim().toUpperCase();
  const inv = id ? ctx.getData().invoices.find(i => i.id === id) : null;
  const phone = String(input.phone || '').trim();
  const message = String(input.message || '').trim();
  if (!message) return { error: 'The message is empty.' };
  return {
    ok: true, sent: false,
    note: 'Draft shown to Jake. Nothing is sent until he taps Send on it. Do not say it was sent; say the draft is ready.',
    card: { type: 'confirm_sms', phone, message, invoiceId: inv?.id || null },
  };
}

// Yelp: a draft card like send_sms. Nothing goes out until Jake taps Send.
async function sendYelp(input) {
  const message = String(input.message || '').trim();
  if (!message) return { error: 'The message is empty.' };
  let q = supabase.from('yelp_threads').select('lead_id,first_name,updated_at').order('updated_at', { ascending: false }).limit(5);
  if (input.lead_id) q = q.eq('lead_id', String(input.lead_id).trim());
  else if (input.name) q = q.ilike('first_name', `%${String(input.name).trim()}%`);
  else return { error: 'Say which Yelp customer (name or lead_id).' };
  const { data, error } = await q;
  if (error) return { error: `Could not read Yelp threads: ${error.message}` };
  if (!data?.length) return { error: `No Yelp thread found for ${input.name || input.lead_id}.` };
  if (data.length > 1 && !input.lead_id) {
    return { error: `More than one Yelp thread matches: ${data.map(t => `${t.first_name} (lead_id ${t.lead_id})`).join(', ')}. Ask Jake which one, or pass lead_id.` };
  }
  const t = data[0];
  return {
    ok: true, sent: false,
    note: `Draft shown to Jake for ${t.first_name} on Yelp. Nothing is sent until he taps Send. Do not say it was sent; say the draft is ready.`,
    card: { type: 'confirm_yelp', leadId: t.lead_id, name: t.first_name, message },
  };
}

// Queue then immediately dial — Jake already confirmed in chat.
async function placeCall(input, ctx) {
  const id = String(input.document_id || '').trim().toUpperCase();
  const r = await queueLisaCall({
    phone: input.phone, name: input.name, about: input.about, context: input.context,
    invoiceId: id && ctx.getData().invoices.some(i => i.id === id) ? id : null,
    when: input.when, topic: input.topic,
  });
  if (r.duplicate) {
    return { ok: true, queued: true, dialing: false, call_id: r.id, note: r.text };
  }
  // The call is FILED, not approved. Jake taps Call on the card and only then
  // does anything dial.
  //
  // Until v1.99.0 this function read the approval token straight back out of
  // the link it had just been handed and spent it, every time, with no human
  // anywhere in the path. That defeated the whole approval design: the
  // 96-bit token, the Telegram APPROVE, the link. Inside calling hours with a
  // call that had no future time on it, api/approve-call.js went on to dial
  // Vapi immediately, so Lisa deciding to ring a customer WAS the phone
  // ringing. On 2026-12-23 she queued a call Jake never asked for off an old
  // screenshot, in a turn about invoice totals.
  //
  // Email, texts and Yelp have all required a tap since v1.56.0. Calls are the
  // loudest thing she can do and were the only one that did not.
  const token = r.approvalLink ? new URL(r.approvalLink).searchParams.get('token') : null;
  return {
    ok: true, queued: true, dialing: false, call_id: r.id,
    note: 'Call is filed and NOT approved. Jake taps Call on the card to dial it. '
      + 'Do not say you called, are calling, or have scheduled a call; say the card is there for him.',
    card: {
      type: 'confirm_call', callId: r.id, callToken: token,
      phone: input.phone, name: input.name || null, about: input.about,
      context: input.context || null, when: input.when || null,
      outboundCallsEnabled: r.outbound_calls_enabled !== false,
    },
  };
}

// The contractor's IVR check-in line. No confirm step: Jake saying "call to
// check in" is the instruction, and the call talks only to a robot.
// Call off a queued call. The other half of place_call: filing one and being
// unable to take it back is how Lisa ended up telling Jake to go ask Lani to
// delete a row at 1 AM (2026-12-23).
async function cancelCall(input) {
  const id = Number(input.call_id);
  if (!Number.isInteger(id) || id <= 0) return { error: 'Which call? Use pending_calls to get its number.' };
  try {
    const r = await cancelLisaCall({ callId: id, reason: input.reason });
    return { ok: true, cancelled: true, call_id: id, note: r.text };
  } catch (e) {
    // "already dialing" / "already cancelled" come back as errors on purpose:
    // Lisa must not report a cancel that did not happen.
    return { error: e?.message || String(e) };
  }
}

// What is still waiting to dial, with the numbers cancel_call needs.
async function pendingCalls(input) {
  const calls = await pendingLisaCalls({ limit: input.limit });
  if (!calls.length) return { ok: true, calls: [], note: 'Nothing is queued to dial.' };
  return { ok: true, count: calls.length, calls };
}

// A text Jake approves now and sends later. Returns a card: the wording still
// gets his eyes and his tap, it is only the SEND that waits for the clock.
async function scheduleSms(input, ctx) {
  const id = String(input.document_id || '').trim().toUpperCase();
  const inv = id ? ctx.getData().invoices.find(i => i.id === id) : null;
  const phone = String(input.phone || '').trim();
  const message = String(input.message || '').trim();
  const when = String(input.when || '').trim();
  if (!message) return { error: 'The message is empty.' };
  if (!when) return { error: 'What time should it go out? Hawaii time, YYYY-MM-DDTHH:MM.' };
  return {
    ok: true, sent: false, scheduled: false,
    note: 'Draft shown to Jake with the send time. Nothing is scheduled until he taps it. '
      + 'Do not say it is scheduled; say the draft is ready and name the time.',
    card: { type: 'confirm_sms', phone, message, invoiceId: inv?.id || null, sendAt: when },
  };
}

async function ivrCheckin(input) {
  try {
    const r = await checkinCall({
      action: input.action, tracking: input.tracking, phone: input.phone, pin: input.pin,
      extra: input.extra, note: input.note,
    });
    return { ok: true, dialing: true, call_id: r.id, tracking: r.tracking, listen_url: r.listenUrl, note: r.text };
  } catch (e) {
    return { error: e.message || String(e) };
  }
}

function sendDocumentEmail(input, ctx) {
  const id = String(input.document_id || '').trim().toUpperCase();
  const inv = ctx.getData().invoices.find(i => i.id === id);
  if (!inv) return { error: `No document ${id} in the app.` };
  const client = ctx.getData().clients.find(c => c.name === inv.client);
  if (!client?.email) return { error: `${inv.client || 'That client'} has no email on file. Add one with update_client first.` };
  return {
    ok: true, sent: false,
    note: `Confirmation card shown. Nothing is sent until Jake taps Confirm Send. Recipient: ${client.email}.`,
    card: { type: 'confirm_email', invoiceId: id, email: client.email, total: ctx.calcTotals(inv).total },
  };
}

// Jake's switch for Lisa's automatic replies. Two settings rows, both admin-only
// under migration 070: yelp_autoreply_enabled (Yelp, via the Zapier Zaps) and
// sms_autoreply_enabled (texts to 808-444-5450). Missing reads as on for Yelp,
// off for texts, matching how each server reads it. Phone calls are not covered:
// Vapi answers 444-5450 regardless.
// 'calls' is the outbound dialer's own brake (settings.outbound_call_hours is
// the other one). It is deliberately NOT part of 'all': "Lisa off" means stop
// auto-replying, and silently cutting the dialer at the same time would hide a
// change Jake did not ask for. He asks for calls by name. v1.99.0 added it
// because Lisa had to tell him to go into Settings and flip it himself.
const LISA_KEYS = { yelp: 'yelp_autoreply_enabled', texts: 'sms_autoreply_enabled' };
const CALLS_KEY = 'outbound_calls_enabled';
async function lisaSwitch(input) {
  const channel = ['yelp', 'texts', 'all', 'calls'].includes(input.channel) ? input.channel : 'all';
  const keys = channel === 'all' ? Object.keys(LISA_KEYS) : channel === 'calls' ? [] : [channel];
  if (typeof input.on === 'boolean') {
    for (const k of keys) {
      const { error } = await supabase.from('settings')
        .upsert({ key: LISA_KEYS[k], value: input.on ? 'true' : 'false' }, { onConflict: 'key' });
      if (error) return { error: `Could not switch ${k}: ${error.message}` };
    }
    if (channel === 'calls') {
      const { error } = await supabase.from('settings')
        .upsert({ key: CALLS_KEY, value: input.on ? 'true' : 'false' }, { onConflict: 'key' });
      if (error) return { error: `Could not switch outbound calls: ${error.message}` };
    }
  }
  const { data, error } = await supabase.from('settings').select('key,value').in('key', [...Object.values(LISA_KEYS), CALLS_KEY]);
  if (error) return { error: `Could not read Lisa's switches: ${error.message}` };
  const val = (k) => data.find((r) => r.key === k)?.value;
  const status = {
    yelp: String(val(LISA_KEYS.yelp) ?? 'true').toLowerCase() !== 'false' ? 'on' : 'off',
    texts: String(val(LISA_KEYS.texts) ?? 'false').toLowerCase() === 'true' ? 'on' : 'off',
    outbound_calls: String(val(CALLS_KEY) ?? 'false').toLowerCase() === 'true' ? 'on' : 'off',
    phone: 'on (not switchable here: Lisa answers 808-444-5450 calls regardless)',
  };
  return {
    ok: true,
    changed: typeof input.on === 'boolean' ? (channel === 'calls' ? ['calls'] : keys) : [],
    status,
    ...(channel === 'calls' && input.on === false
      ? { note: 'Queued calls stay in the queue and dial nothing while this is off. Use cancel_call to drop one for good.' }
      : {}),
  };
}

// One timeline per client across every channel (migration 122).
async function clientHistory(input) {
  const clientId = String(input.client_id || '').trim() || null;
  const phone = String(input.phone_number || '').replace(/\D/g, '').slice(-10) || null;
  if (!clientId && (!phone || phone.length !== 10)) return { error: 'Give a client_id or a 10-digit phone number.' };
  const limit = Math.min(Math.max(parseInt(input.limit, 10) || 40, 1), 150);
  const { data, error } = await supabase.rpc('client_timeline', { p_client_id: clientId, p_phone: phone, p_limit: limit });
  if (error) return { error: `Could not read the client's history: ${error.message}` };
  const rows = (data || []).slice().reverse();
  if (!rows.length) return { count: 0, timeline: 'Nothing on file for this client yet.' };
  const when = (t) => new Date(t).toLocaleString('en-US', {
    timeZone: 'Pacific/Honolulu', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
  const label = { text: 'TEXT', call: 'CALL', yelp: 'YELP', email: 'EMAIL' };
  return {
    count: rows.length,
    timeline: rows.map((r) => `[${when(r.at)}] ${label[r.channel] || r.channel} ${r.direction === 'inbound' ? 'from' : 'to'} customer, ${r.who}: ${String(r.body || '').slice(0, 600)}`),
  };
}

// Lisa's Yelp conversations (public.yelp_threads): every message from the
// customer, Lisa, her nudge and Jake's own Yelp-app replies, plus the quote
// form, contact details and what it booked. Admin read under migration 121.
async function yelpThreads(input) {
  const limit = Math.min(Math.max(Number(input.limit) || 5, 1), 20);
  let q = supabase.from('yelp_threads')
    .select('lead_id,first_name,messages,replies_sent,phone,email,address,form,estimate_id,held_reason,second_message_sent_at,call_queued_at,updated_at')
    .order('updated_at', { ascending: false }).limit(limit);
  if (input.lead_id) q = q.eq('lead_id', String(input.lead_id));
  else if (input.name) q = q.ilike('first_name', `%${String(input.name).trim()}%`);
  const { data, error } = await q;
  if (error) return { error: `Could not read Yelp threads: ${error.message}` };
  const who = { owner: 'Jake (Yelp app)', lisa_nudge: 'Lisa (follow-up nudge)', lisa_gmail: 'Lisa (old email path)' };
  return {
    threads: (data || []).map((t) => ({
      lead_id: t.lead_id, name: t.first_name, phone: t.phone, email: t.email, address: t.address,
      quote_form: t.form, booked_estimate: t.estimate_id, held: t.held_reason,
      nudged_at: t.second_message_sent_at, call_step_at: t.call_queued_at, last_activity: t.updated_at,
      messages: (Array.isArray(t.messages) ? t.messages : []).slice(-30).map((m) => ({
        from: m.role === 'consumer' ? 'customer' : (who[m.by] || 'Lisa'),
        at: m.at, text: String(m.text || '').slice(0, 800),
      })),
    })),
  };
}

// ─── Dispatch ────────────────────────────────────────────────────────────────
const TOOLS = {
  search_documents: searchDocuments,
  get_document: getDocument,
  find_client: findClient,
  search_price_book: searchPriceBook,
  get_schedule: getSchedule,
  business_summary: businessSummary,
  query_business_data: queryBusinessData,
  query_database: queryDatabase,
  get_messages: getMessages,
  create_client: createClient,
  update_client: updateClient,
  add_job_site: addJobSite,
  create_document: createDocument,
  add_line_items: addLineItems,
  update_line_item: updateLineItem,
  remove_line_item: removeLineItem,
  update_document: updateDocument,
  record_payment: recordPayment,
  save_price: savePrice,
  schedule_job: scheduleJob,
  send_document_email: sendDocumentEmail,
  draft_change_order: draftChangeOrder,
  send_sms: sendSms,
  send_yelp: sendYelp,
  place_call: placeCall,
  cancel_call: cancelCall,
  pending_calls: pendingCalls,
  schedule_sms: scheduleSms,
  ivr_checkin: ivrCheckin,
  delete_document: deleteDocument,
  lisa_switch: lisaSwitch,
  yelp_threads: yelpThreads,
  client_history: clientHistory,
};
const WRITE_TOOLS = new Set([
  'create_client', 'update_client', 'add_job_site', 'create_document', 'add_line_items', 'update_line_item',
  'remove_line_item', 'update_document', 'record_payment', 'save_price', 'schedule_job',
  'send_document_email', 'send_sms', 'send_yelp', 'place_call', 'cancel_call', 'schedule_sms', 'ivr_checkin', 'delete_document', 'draft_change_order', 'lisa_switch',
]);

// What the chat shows while a tool runs.
const PROGRESS = {
  search_documents: 'Searching documents',
  get_document: (i) => `Reading ${i.document_id || 'document'}`,
  find_client: (i) => `Looking up ${i.query || 'client'}`,
  search_price_book: 'Checking the price book',
  get_schedule: 'Checking the schedule',
  client_history: 'Reading the client history',
  yelp_threads: (i) => (i.name ? `Reading the Yelp thread with ${i.name}` : 'Reading Yelp threads'),
  lisa_switch: (i) => (typeof i.on === 'boolean' ? `Turning Lisa ${i.on ? 'on' : 'off'}` : "Checking Lisa's switches"),
  business_summary: 'Adding up the numbers',
  query_business_data: 'Checking the numbers',
  query_database: 'Checking the database',
  get_messages: 'Reading texts',
  create_client: (i) => `Adding client ${i.name || ''}`.trim(),
  update_client: 'Updating client',
  add_job_site: 'Adding job site',
  create_document: (i) => `Creating ${i.type || 'estimate'}`,
  add_line_items: (i) => `Adding items to ${i.document_id || 'document'}`,
  update_line_item: (i) => `Editing ${i.document_id || 'line item'}`,
  remove_line_item: (i) => `Editing ${i.document_id || 'line item'}`,
  update_document: (i) => `Updating ${i.document_id || 'document'}`,
  record_payment: (i) => `Recording payment on ${i.document_id || 'invoice'}`,
  save_price: 'Saving price',
  schedule_job: (i) => `Booking ${i.client_name || 'job'}`,
  send_document_email: 'Preparing email',
  send_sms: (i) => `Drafting a text to ${i.phone || 'customer'}`,
  send_yelp: (i) => `Drafting a Yelp message${i.name ? ` to ${i.name}` : ''}`,
  draft_change_order: (i) => `Writing a change order on ${i.document_id || 'the invoice'}`,
  place_call: (i) => `Getting a call to ${i.name || i.phone || 'the customer'} ready…`,
  cancel_call: (i) => `Cancelling call #${i.call_id || ''}`.trim(),
  pending_calls: 'Checking the call queue',
  schedule_sms: (i) => `Drafting a text to ${i.phone || 'customer'}`,
  ivr_checkin: (i) => `Calling the check-in line (${i.action === 'out' ? 'out' : 'in'})…`,
  delete_document: (i) => `Deleting ${i.document_id || 'document'}`,
};
const progressLabel = (name, input) => {
  const p = PROGRESS[name];
  return (typeof p === 'function' ? p(input || {}) : p) || 'Working';
};

async function execTool(name, input, ctx) {
  const fn = TOOLS[name];
  if (!fn) return { error: `Unknown tool ${name}.` };
  try {
    return (await fn(input || {}, ctx)) || { ok: true };
  } catch (e) {
    console.error('[agent tool failed]', name, e);
    return { error: `${name} failed: ${e?.message || e}. Nothing may have been saved; check before retrying.` };
  }
}

// A one-line trace of what each write did, stored with the reply and replayed
// to the model on later turns, so "add a drain line to that estimate" still
// knows which estimate. Without it the model only sees its own prose.
function traceLine(name, input, result) {
  if (result?.error) return `${name} FAILED: ${result.error}`;
  const bits = [result.document_id || input.document_id, result.name || input.name || input.client_name,
    result.total != null ? `$${result.total}` : null, result.new_total != null ? `now $${result.new_total}` : null,
    result.recorded != null ? `$${result.recorded} recorded, balance $${result.balance}` : null,
    result.cancelled ? 'cancelled by Jake' : null, result.sent === false ? 'awaiting Jake\'s tap' : null]
    .filter(Boolean);
  return `${name}${bits.length ? ' -> ' + bits.join(', ') : ''}`;
}

// Turn Anthropic / network failures into something Jake can act on. "Try
// again" is wrong advice for a spend cap or a dead key.
export function describeFailure(err) {
  const raw = String(err?.message || err || '');
  if (/usage limit/i.test(raw)) return 'Blocked: the Anthropic API usage limit is maxed out. Retrying will not help until it resets or the limit is raised in the Anthropic Console.';
  if (/credit balance|billing/i.test(raw)) return 'Blocked: the Anthropic account is out of credit. Top it up in the Anthropic Console.';
  if (/authentication|invalid x-api-key|API key not configured/i.test(raw)) return 'Blocked: the Anthropic API key on Vercel is missing or rejected.';
  if (/rate.?limit/i.test(raw)) return 'Rate limited, not broken. Give it a minute and ask again.';
  if (/overloaded/i.test(raw)) return 'The AI service is overloaded right now. Same question in a minute should work.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(raw)) return 'No connection to the server. Check signal and try again.';
  return `Something failed: ${raw.slice(0, 200)}`;
}

// Rebuild the API conversation from the chat's stored messages: text only,
// oldest first, starting on a user turn. Tool calls from earlier messages are
// not replayed; their trace line stands in for them.
function imageBlocks(photos) {
  const out = [];
  for (const dataUrl of photos || []) {
    const m = String(dataUrl).match(/^data:([^;]+);base64,(.+)$/);
    if (m) out.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
  }
  return out;
}

function buildHistory(msgs, cleanText, photoBudget) {
  const out = [];
  const recent = msgs.slice(-HISTORY_MESSAGES);
  const replayFrom = recent.length - PHOTO_REPLAY_MESSAGES;
  // Newest photos win the budget, so walk backwards to decide who keeps theirs.
  const keepPhotos = new Set();
  let budget = photoBudget;
  for (let i = recent.length - 1; i >= Math.max(0, replayFrom) && budget > 0; i--) {
    const n = recent[i].role === 'user' ? (recent[i].photos || []).length : 0;
    if (n && n <= budget) { keepPhotos.add(i); budget -= n; }
  }
  recent.forEach((m, i) => {
    if (m.role === 'user') {
      const text = (m.agentCtx || '') + (m.text || '');
      if (keepPhotos.has(i)) {
        // Same shape as when it was first sent: images, then the text.
        out.push({ role: 'user', content: [...imageBlocks(m.photos), { type: 'text', text: text || '(see attached photo)' }] });
      } else if (text.trim()) {
        out.push({ role: 'user', content: text });
      }
    } else {
      const body = cleanText ? cleanText(m.text || '') : (m.text || '');
      const text = [body, m.agentTrace ? `[Actions taken: ${m.agentTrace}]` : ''].filter(s => s.trim()).join('\n\n');
      if (text.trim()) out.push({ role: 'assistant', content: text });
    }
  });
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

// One model turn. `signal` lets the caller abort (the chat was closed, the
// turn was superseded); the internal timeout covers the case nobody is left to
// abort it, which is the suspended-WebView case this whole file now guards
// against.
async function callModel(messages, { signal } = {}) {
  const ctl = new AbortController();
  // Always abort with no reason so fetch rejects with a standard AbortError.
  // Passing a custom Error here would hand that object to the caller instead,
  // and a plain `new Error('timeout')` has name 'Error', which would slip past
  // the AbortError check below and be reported as a hard failure rather than
  // the resumable one it is.
  const timer = setTimeout(() => ctl.abort(), MODEL_TIMEOUT_MS);
  const onOuterAbort = () => ctl.abort();
  if (signal) {
    if (signal.aborted) ctl.abort();
    else signal.addEventListener('abort', onOuterAbort, { once: true });
  }
  let res;
  try {
    res = await fetch(api('/api/ai'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'agent', messages }),
      signal: ctl.signal,
    });
  } catch (err) {
    // Distinguish "we gave up on a connection that went nowhere" from a real
    // network failure, because the first one is resumable and the second may
    // not be. App.jsx keys its resume prompt off this.
    if (err?.name === 'AbortError') {
      const e = new Error('The connection dropped before Lisa answered.');
      e.resumable = true;
      throw e;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onOuterAbort);
  }
  const data = await res.json();
  if (data?.error) throw new Error(data.error.message || data.error);
  if (data?.type === 'error') throw new Error(data?.error?.message || 'API error');
  return data;
}

/**
 * Run one user message through the agent.
 *
 * @param {object}   opts
 * @param {Array}    opts.priorMsgs   chat messages before this one (GlobalAIModal shape)
 * @param {string}   opts.text        what Jake typed
 * @param {Array}    opts.photos      data URLs attached to this message
 * @param {string}   opts.userLabel   who is signed in, for the context block
 * @param {object}   opts.ctx         { getData, calcTotals, onAction, scheduleJob, openDocId, cleanText }
 * @param {Function} opts.onProgress  called with a short status string while tools run
 * @returns {Promise<{ reply: string, cards: object[], trace: string, agentCtx: string }>}
 */
// Ghost-action guard: phrases that say a change was made. If the reply says so
// and nothing was actually written, the model is describing work it did not do.
// "drafted" and friends added v1.57.0: the invoice chat said it had "drafted
// up" a change order with no action behind it, and nothing caught it.
const CLAIM_RE = /\b(i'?ve\s+(added|created|updated|changed|removed|deleted|scheduled|sent|recorded|saved|set|drafted|prepared|written|put together)|i\s+(added|created|updated|changed|removed|deleted|scheduled|sent|recorded|saved|set|drafted|prepared|wrote|put together)|just\s+(added|created|updated|removed|scheduled|deleted|sent|recorded|saved|drafted)|drafted\s+(up|a|the|your)|(here'?s|here is)\s+(the|your)\s+draft|^\s*done\b|\bdone[.!]|\b(duplicated|copied)\b|(create_change_order|duplicate_item|update_change_order|send_change_order|draft_change_order|add_items|add_line_items|create_invoice|create_estimate|create_document|create_client|update_item|update_line_item|update_invoice|update_document|remove_item|remove_line_item|add_payment|record_payment|schedule_job|send_email|send_document_email|send_sms|send_yelp|place_call|delete_invoice|delete_document))/i;
export function claimsAction(text) { return CLAIM_RE.test(text || ''); }

/**
 * Tell Jake's phone that a turn landed while he was not looking at the app.
 *
 * Only the browser knows a turn finished — the loop runs here, so there is
 * nothing server-side to notice it or poll for it. /api/ai-notify verifies the
 * signed-in user and supplies the title itself; all we send is a short preview
 * of Lisa's own words.
 *
 * `keepalive` matters: this is called at the moment the app is going away, and
 * a normal fetch is cancelled when the page is torn down. Fire and forget, and
 * never let a failure here surface in the chat — a missing notification is not
 * worth an error bubble on top of a perfectly good answer.
 */
export async function notifyTurnFinished({ kind = 'done', preview = '' } = {}) {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) return;
    await fetch(api('/api/ai-notify'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ kind, preview }),
      keepalive: true,
    });
  } catch (e) {
    console.warn('[agent] turn notification failed:', e?.message || e);
  }
}

// Execute the tool calls of the current step, starting at st.toolIdx.
//
// The counter is advanced and checkpointed after each individual tool, before
// the next one starts. That ordering is the whole safety argument for resume:
// if the WebView is suspended between two tools, the checkpoint on disk
// already counts the finished one, so picking the turn back up runs the next
// tool and never the one that just recorded a payment or minted a document
// number. Re-sending the conversation to the model is free of side effects;
// re-running a write tool is not.
async function runToolsFrom(st, ctx, onProgress, checkpoint) {
  while (st.toolIdx < st.toolBlocks.length) {
    const block = st.toolBlocks[st.toolIdx];
    onProgress?.(progressLabel(block.name, block.input));
    const result = await execTool(block.name, block.input, ctx);
    if (result?.card) st.cards.push(result.card);
    if (WRITE_TOOLS.has(block.name)) {
      st.wroteAnything = true;
      st.trace.push(traceLine(block.name, block.input || {}, result));
    }
    const { card, ...forModel } = result || {};
    let body = JSON.stringify(forModel);
    if (body.length > MAX_RESULT_CHARS) body = body.slice(0, MAX_RESULT_CHARS) + '... [truncated; narrow the query]';
    st.results.push({ type: 'tool_result', tool_use_id: block.id, content: body, ...(forModel.error ? { is_error: true } : {}) });
    st.toolIdx++;
    checkpoint();
  }
}

export async function runAgentMessage({
  priorMsgs, text, photos, userLabel, ctx, onProgress,
  // Resume support (v1.92.0). `userId` enables checkpointing at all; without
  // it the loop behaves exactly as it did before. `resume` is a checkpoint
  // from src/agentResume.js to continue instead of starting a new turn.
  resume = null, userId = null, surface = 'agent', signal = null,
}) {
  let st;
  if (resume) {
    st = {
      ...resume,
      cards: resume.cards || [],
      trace: resume.trace || [],
      results: resume.results || [],
      toolBlocks: resume.toolBlocks || [],
    };
  } else {
    const agentCtx = contextBlock(userLabel);
    const content = [...imageBlocks(photos), { type: 'text', text: agentCtx + (text || '(see attached photo)') }];
    // Append-only within the message: every model call re-sends this array with
    // the previous response and tool results added on the end, unmodified, which
    // is what keeps the model's own reasoning valid between steps.
    const photoBudget = Math.max(0, PHOTO_REPLAY_MAX - (photos || []).length);
    st = {
      turnId: newTurnId(),
      text: text || '',
      agentCtx,
      working: [...buildHistory(priorMsgs, ctx.cleanText, photoBudget), { role: 'user', content }],
      cards: [],
      trace: [],
      wroteAnything: false,
      ghostRetried: false,
      said: '',
      photoCount: (photos || []).length,
      step: 0,
      phase: 'model',   // 'model' = about to call the model; 'tools' = mid tool run
      toolBlocks: [],
      toolIdx: 0,
      results: [],
    };
  }

  const checkpoint = () => { if (userId) saveCheckpoint(userId, surface, st); };
  const finish = (replyText) => {
    if (userId) clearCheckpoint(userId, surface);
    // Admin-only AI chat history (migration 132). Fire and forget.
    logAiChat({ surface, prompt: st.text, reply: replyText, actions: st.trace.length ? st.trace : null, photos: st.photoCount, model: 'claude-opus-5-5' });
    return { reply: replyText, cards: st.cards, trace: st.trace.join('; '), agentCtx: st.agentCtx, turnId: st.turnId };
  };

  checkpoint();

  try {
    for (; st.step < MAX_STEPS; st.step++) {
      if (st.phase === 'model') {
        onProgress?.(st.step === 0 ? 'Thinking' : 'Working');
        const resp = await callModel(st.working, { signal });
        st.working.push({ role: 'assistant', content: resp.content || [] });
        st.said = (resp.content || []).filter(b => b.type === 'text').map(b => b.text).join('').trim();
        checkpoint();

        if (resp.stop_reason === 'refusal') return finish(st.said || 'I can\'t help with that one.');
        // Web search runs on Anthropic's side and can hit its per-call iteration
        // limit. The paused turn is already on `working`; sending it back as is
        // resumes it, with no extra user message.
        if (resp.stop_reason === 'pause_turn') continue;
        if (resp.stop_reason !== 'tool_use') {
          if (resp.stop_reason !== 'max_tokens' && !st.wroteAnything && claimsAction(st.said)) {
            if (!st.ghostRetried) {
              st.ghostRetried = true;
              st.working.push({ role: 'user', content: 'You described an action but did not call the tool. Call the tool now to actually do it. No prose until it is done.' });
              checkpoint();
              continue;
            }
            return finish('⚠️ The AI described a change but couldn\'t complete it. Please try again or be more specific.');
          }
          let out = st.said || 'Done.';
          if (resp.stop_reason === 'max_tokens') out += '\n\n(Cut off. Ask me to continue.)';
          return finish(out);
        }

        st.phase = 'tools';
        st.toolBlocks = (resp.content || [])
          .filter(b => b.type === 'tool_use')
          .map(b => ({ id: b.id, name: b.name, input: b.input }));
        st.toolIdx = 0;
        st.results = [];
        checkpoint();
      }

      // Tools phase, reached either from the model call above or straight from
      // a resumed checkpoint that was taken part-way through it.
      await runToolsFrom(st, ctx, onProgress, checkpoint);
      st.working.push({ role: 'user', content: st.results });
      const saidThisStep = st.said;
      st.phase = 'model';
      st.toolBlocks = [];
      st.toolIdx = 0;
      st.results = [];

      if (st.step === MAX_STEPS - 1) {
        return finish((saidThisStep ? saidThisStep + '\n\n' : '') + 'That took more steps than I allow in one message. Say "keep going" and I will pick it up.');
      }
      checkpoint();
    }

    return finish('Done.');
  } catch (err) {
    // A dropped connection keeps its checkpoint so the turn can be picked back
    // up. Anything else is a real failure: clear it, or every reopen would
    // retry the same broken turn until it ages out.
    if (!err?.resumable && userId) clearCheckpoint(userId, surface);
    throw err;
  }
}
