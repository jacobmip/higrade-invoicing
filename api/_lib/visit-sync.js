// api/_lib/visit-sync.js — puts a job's visits on Google Calendar from the server.
//
// Why: until v1.96.0 only the app, running in a browser, created Google events
// for visits. Anything else that saved a visit (Lani on Telegram, the Manager, a
// script) left it with no eventId, and it reached the calendar only when Jake
// next opened the app and its reconciliation sweep ran (2026-12-09: Gaeta's
// INV1031 visit booked from Telegram was in the app and not on the calendar).
//
// How: migration 134's trigger fires on every write to invoices.visits that
// leaves a visit with no eventId or marked `pending`, and posts
// { op: 'sync_visits', id } to /api/gcal. That calls this. So every writer is
// covered without any of them having to remember to call anything.
//
// What it does, per invoice, for visits from today on:
//   - no eventId: adopt an existing event for it if Google has one (mentions the
//     document number, same day, unclaimed), else create one;
//   - pending: push the stored time to the event (a move made outside the app);
//     an event that is gone gets a replacement.
// Then it writes the event ids back. The same rules as the app's sweep
// (reconcileVisitsWithGoogle in App.jsx) and the same event body
// (_lib/calendar-event.js), so it does not matter which side got there first.
//
// Duplicates are the failure this is built against:
//   - one sync per invoice at a time (claim_visit_sync, migration 134);
//   - the first visit of a Lisa booking is left to her Apps Script push while
//     that push is in flight (claim_calendar_push shares migration 119's
//     calendar_push_claims, so the two can never both create it);
//   - the write-back only lands on the row it read (updated_at check). If the
//     app saved in between, the ids are merged into the fresh row instead of
//     overwriting what Jake just saved.
import {
  buildCalendarEvent, buildCalendarPatch, findUnlinkedEventForVisit, TZ,
} from './calendar-event.js';

const key = () => process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
const base = () => `${process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL}/rest/v1`;
const headers = (extra = {}) => ({ apikey: key(), Authorization: `Bearer ${key()}`, 'Content-Type': 'application/json', ...extra });

async function rest(path, init = {}) {
  const r = await fetch(`${base()}/${path}`, { ...init, headers: headers(init.headers) });
  const text = await r.text();
  if (!r.ok) throw Object.assign(new Error(`${init.method || 'GET'} ${path.split('?')[0]} ${r.status}: ${text.slice(0, 200)}`), { status: r.status });
  return text ? JSON.parse(text) : null;
}

export const defaultDb = {
  claim: async (id) => !!(await rest('rpc/claim_visit_sync', { method: 'POST', body: JSON.stringify({ p_id: id }) })),
  // settings.gcal_default_minutes, the length the app gives a visit with none.
  defaultMinutes: async () => {
    const [r] = await rest('settings?key=eq.gcal_default_minutes&select=value&limit=1');
    return parseInt(r?.value, 10) || 90;
  },
  release: (id) => rest(`visit_sync_claims?invoice_id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' }),
  claimFirstPush: async (id) => !!(await rest('rpc/claim_calendar_push', { method: 'POST', body: JSON.stringify({ p_id: id }) })),
  load: async (id) => {
    const [row] = await rest(`invoices?id=eq.${encodeURIComponent(id)}&select=id,type,status,client_name,client_info,job_address,internal_notes,visits,gcal_date,gcal_event_id,updated_at,deleted_at`);
    if (!row) return null;
    const items = await rest(`invoice_items?invoice_id=eq.${encodeURIComponent(id)}&select=name,description,sort_order&order=sort_order.asc.nullslast`);
    return { row, items: items || [] };
  },
  // Returns true when the write landed, false when the row changed since it was read.
  save: async (id, updatedAt, visits) => {
    const filter = updatedAt ? `&updated_at=eq.${encodeURIComponent(updatedAt)}` : '';
    const rows = await rest(`invoices?id=eq.${encodeURIComponent(id)}${filter}`, {
      method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ visits }),
    });
    return Array.isArray(rows) && rows.length > 0;
  },
};

// Today in Hawaii. Past visits are history: their events are not backfilled.
export const hawaiiToday = (now = Date.now()) =>
  new Date(now).toLocaleDateString('en-CA', { timeZone: TZ });

const vkey = (v) => String(v?.id || v?.start || '');

// The app's invoice shape, from a database row. Only what buildCalendarEvent reads.
export function appInvoice(row, items) {
  return {
    id: row.id,
    type: row.type,
    client: row.client_name || '',
    clientInfo: row.client_info || {},
    jobAddress: row.job_address || null,
    internalNotes: row.internal_notes || '',
    items: (items || []).map((it) => ({ name: it.name || '', desc: it.description || '' })),
  };
}

const needsSync = (v, today) =>
  v && v.start && String(v.start).slice(0, 10) >= today && (!v.eventId || v.pending);

// Writes `results` (key -> what happened) into `visits`. A visit whose time
// changed after it was pushed keeps or gains `pending`, so the next pass sends
// the newer time instead of losing it.
export function mergeResults(visits, results) {
  return (visits || []).map((v) => {
    const r = results.get(vkey(v));
    if (!r) return v;
    const nv = { ...v };
    if (!nv.eventId || r.replaced) nv.eventId = r.eventId;
    if (r.builtBy) nv.builtBy = r.builtBy;
    const same = String(nv.start) === String(r.start) && Number(nv.minutes || 0) === Number(r.minutes || 0)
      && String(nv.label || '') === String(r.label || '') && String(nv.kind || '') === String(r.kind || '');
    if (same) delete nv.pending; else nv.pending = true;
    return nv;
  });
}

// google: { list(timeMinIso, timeMaxIso) -> events[], create(event) -> {id},
//           patch(id, patch) -> event, remove(id) }
export async function syncVisits(id, opts = {}) {
  const res = await syncOnce(id, opts);
  // A save that landed while this run held the claim was turned away by it.
  // Look once more after letting go, so that save is not left waiting for the
  // next one.
  if (res.skipped || opts._again) return res;
  const db = opts.db || defaultDb;
  const fresh = await db.load(id).catch(() => null);
  const today = hawaiiToday(opts.now ?? Date.now());
  const failed = new Set(res.failed || []);
  const left = (fresh?.row?.visits || []).filter((v) => needsSync(v, today) && !failed.has(vkey(v)));
  if (!fresh || fresh.row.deleted_at || !left.length) return res;
  const more = await syncVisits(id, { ...opts, _again: true });
  return { ...more, done: [...(res.done || []), ...(more.done || [])], failed: [...failed, ...(more.failed || [])] };
}

async function syncOnce(id, { google, db = defaultDb, now = Date.now(), fallbackMinutes = null, log = () => {} } = {}) {
  if (!id) throw new Error('id is required');
  if (!(await db.claim(id))) return { ok: true, skipped: 'a sync for this job is already running' };
  if (!fallbackMinutes) fallbackMinutes = (await db.defaultMinutes?.().catch(() => null)) || 90;
  const done = [];
  const failed = new Set();
  try {
    for (let pass = 0; pass < 3; pass++) {
      const loaded = await db.load(id);
      if (!loaded || loaded.row.deleted_at) return { ok: true, skipped: 'no live document', done };
      const { row, items } = loaded;
      const visits = Array.isArray(row.visits) ? row.visits : [];
      const today = hawaiiToday(now);
      const work = visits.filter((v) => needsSync(v, today) && !failed.has(vkey(v)));
      if (!work.length) break;

      const inv = appInvoice(row, items);
      const claimed = new Set([row.gcal_event_id, ...visits.map((v) => v.eventId)].filter(Boolean));
      const dates = work.map((v) => String(v.start).slice(0, 10)).sort();
      let events = [];
      try {
        events = await google.list(`${dates[0]}T00:00:00-10:00`, `${dates[dates.length - 1]}T23:59:59-10:00`);
      } catch (e) {
        log(`list failed: ${e.message || e}`); // adoption is a nicety; creating still works
      }

      const results = new Map();
      for (const v of work) {
        const k = vkey(v);
        // Lisa's booking: her Apps Script push creates the first visit's event.
        // Leave it to her while that push is in flight.
        const isLeadFirst = !v.eventId && !row.gcal_event_id && String(row.gcal_date || '').slice(0, 16) === String(v.start).slice(0, 16);
        if (isLeadFirst && !(await db.claimFirstPush(id))) { failed.add(k); log(`${k}: left to the lead push in flight`); continue; }

        const body = buildCalendarEvent(inv, v, fallbackMinutes);
        const r = { start: v.start, minutes: v.minutes, label: v.label, kind: v.kind };
        try {
          let eventId = v.eventId || null;
          let adopted = false;
          if (!eventId) {
            const found = findUnlinkedEventForVisit(inv, v, events, claimed);
            if (found) { eventId = found.id; claimed.add(found.id); adopted = true; r.eventId = found.id; }
          }
          if (eventId && (v.pending || adopted)) {
            if (v.pending) {
              try {
                await google.patch(eventId, buildCalendarPatch(body, v, { titleChanged: true }));
              } catch (e) {
                if (e.status !== 404 && e.status !== 410) throw e;
                const created = await google.create(body);
                eventId = created?.id; r.builtBy = 'app'; r.replaced = true;
              }
            }
            r.eventId = eventId;
          } else if (!eventId) {
            const created = await google.create(body);
            if (!created?.id) throw new Error('Google returned no event id');
            r.eventId = created.id; r.builtBy = 'app';
            claimed.add(created.id);
          }
          results.set(k, r);
          done.push({ visit: k, start: v.start, eventId: r.eventId, how: r.builtBy ? 'created' : (v.pending ? 'moved' : 'linked') });
        } catch (e) {
          failed.add(k);
          log(`${k}: ${e.message || e}`);
        }
      }
      if (!results.size) break;

      // Land the ids on the row we read; if the app saved in between, merge
      // into what it saved. Twice, then give up and let the next trigger retry.
      let landed = await db.save(id, row.updated_at, mergeResults(visits, results));
      if (!landed) {
        const fresh = await db.load(id);
        const live = fresh && !fresh.row.deleted_at ? (fresh.row.visits || []) : [];
        // A visit removed in the app while its event was being made: take the
        // new event back off the calendar rather than leave a stray block.
        const keep = new Set(live.map(vkey));
        for (const [k, r] of results) {
          if (!keep.has(k) && r.builtBy && r.eventId) await google.remove(r.eventId).catch((e) => log(`${k}: stray event not removed: ${e.message || e}`));
        }
        if (fresh && !fresh.row.deleted_at) {
          landed = await db.save(id, fresh.row.updated_at, mergeResults(live, results));
        }
        if (!landed) return { ok: false, error: 'the job kept changing while it synced; the next save retries', done, failed: [...failed] };
      }
    }
  } finally {
    await db.release(id).catch(() => {});
  }
  return { ok: failed.size === 0, done, failed: [...failed] };
}
