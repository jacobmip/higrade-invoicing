// test/visit-sync.test.mjs — the server puts visits on Google Calendar.
//
// 2026-12-09: Lani booked INV1031 (Gaeta, Souto Condo) for Dec 10 at 11 AM from
// Telegram. It was in the app and not on the calendar until the app was opened.
// api/_lib/visit-sync.js now does what the app's sweep did, on the server, the
// moment any writer saves a visit. No network: Google and the database are fakes.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { syncVisits, mergeResults, hawaiiToday } = await import('../api/_lib/visit-sync.js');
const { hawaiiIso, buildCalendarEvent } = await import('../api/_lib/calendar-event.js');

// Dec 9 2026, 11:56 AM in Hawaii.
const NOW = Date.UTC(2026, 11, 9, 21, 56);

function fakes({ visits, gcal_date = null, gcal_event_id = null, events = [], busy = false, leadPushInFlight = false, onSave = null }) {
  const state = {
    row: {
      id: 'INV1031', type: 'invoice', client_name: 'Andreas Gaeta', client_info: { phone: '808-555-0100' },
      job_address: { label: 'Souto Condo', line1: '425 South St', line3: 'Honolulu HI 96813' },
      internal_notes: '', visits, gcal_date, gcal_event_id, updated_at: 't1', deleted_at: null,
    },
    items: [{ name: 'Shower Valve Replacement', description: '' }],
  };
  const calls = { create: [], patch: [], remove: [], saves: 0, released: 0 };
  let n = 0;
  const google = {
    list: async () => events,
    create: async (ev) => { calls.create.push(ev); return { id: `new${++n}` }; },
    patch: async (id, p) => {
      calls.patch.push({ id, p });
      if (id === 'gone') throw Object.assign(new Error('Not Found'), { status: 404 });
      return { id };
    },
    remove: async (id) => { calls.remove.push(id); },
  };
  const db = {
    claim: async () => !busy,
    release: async () => { calls.released++; },
    claimFirstPush: async () => !leadPushInFlight,
    defaultMinutes: async () => 90,
    load: async () => ({ row: { ...state.row, visits: state.row.visits ? JSON.parse(JSON.stringify(state.row.visits)) : null }, items: state.items }),
    save: async (id, updatedAt, v) => {
      calls.saves++;
      if (onSave && onSave(state, calls.saves) === 'conflict') return false;
      if (updatedAt !== state.row.updated_at) return false;
      state.row.visits = v;
      state.row.updated_at = `t${calls.saves + 1}`;
      return true;
    },
  };
  return { state, calls, google, db };
}

test("Gaeta: the new visit goes on the calendar, the old ones are left alone", async () => {
  const f = fakes({
    gcal_date: '2026-11-04T10:00', gcal_event_id: 'e_nov4',
    visits: [
      { id: 'v_a', start: '2026-11-04T10:00', minutes: 120, label: 'Water shut down', eventId: 'e_nov4' },
      { id: 'v_old', start: '2026-12-01T09:00', minutes: 90, label: 'Tub drain conversion', eventId: null },
      { id: 'v_new', start: '2026-12-10T11:00', minutes: 120, label: 'Souto Condo, Waterfront Towers', eventId: null },
    ],
  });
  const res = await syncVisits('INV1031', { google: f.google, db: f.db, now: NOW });
  assert.equal(f.calls.create.length, 1, 'one event, for the upcoming visit only');
  const ev = f.calls.create[0];
  assert.equal(ev.start.dateTime, '2026-12-10T11:00:00-10:00');
  assert.equal(ev.end.dateTime, '2026-12-10T13:00:00-10:00');
  assert.match(ev.summary, /INV1031/, 'the document number is in the title, so the app can find it');
  assert.equal(ev.location, '425 South St, Honolulu HI 96813');
  const saved = f.state.row.visits.find((v) => v.id === 'v_new');
  assert.equal(saved.eventId, 'new1');
  assert.equal(saved.builtBy, 'app');
  assert.equal(f.state.row.visits.find((v) => v.id === 'v_old').eventId, null, 'a past visit is history, not backfilled');
  assert.ok(res.ok);
  assert.equal(f.calls.released, 1, 'the claim is let go');
});

test('a visit moved outside the app moves its event, it is not created again', async () => {
  const f = fakes({ visits: [{ id: 'v1', start: '2026-12-22T11:00', minutes: 240, label: '', eventId: 'e1', pending: true }] });
  await syncVisits('INV1031', { google: f.google, db: f.db, now: NOW });
  assert.equal(f.calls.create.length, 0);
  assert.equal(f.calls.patch.length, 1);
  assert.equal(f.calls.patch[0].id, 'e1');
  assert.equal(f.calls.patch[0].p.start.dateTime, '2026-12-22T11:00:00-10:00');
  assert.equal(f.calls.patch[0].p.end.dateTime, '2026-12-22T15:00:00-10:00');
  assert.equal(f.state.row.visits[0].pending, undefined, 'pending is cleared once Google has it');
});

test('an event deleted in Google gets a replacement on a move', async () => {
  const f = fakes({ visits: [{ id: 'v1', start: '2026-12-22T11:00', minutes: 60, eventId: 'gone', pending: true }] });
  await syncVisits('INV1031', { google: f.google, db: f.db, now: NOW });
  assert.equal(f.calls.create.length, 1);
  assert.equal(f.state.row.visits[0].eventId, 'new1');
});

test('an event already on the calendar for the visit is linked, not duplicated', async () => {
  const f = fakes({
    visits: [{ id: 'v1', start: '2026-12-10T11:00', minutes: 120, eventId: null }],
    events: [{ id: 'e_lisa', summary: 'Shower valve · Andreas Gaeta · INV1031', start: { dateTime: '2026-12-10T11:00:00-10:00' } }],
  });
  await syncVisits('INV1031', { google: f.google, db: f.db, now: NOW });
  assert.equal(f.calls.create.length, 0);
  assert.equal(f.state.row.visits[0].eventId, 'e_lisa');
  assert.equal(f.state.row.visits[0].builtBy, undefined, "someone else made it, so a move keeps its text");
});

test("Lisa's first-visit push in flight: left to her, so no second event", async () => {
  const f = fakes({
    gcal_date: '2026-12-11T09:00', gcal_event_id: null, leadPushInFlight: true,
    visits: [{ id: 'v1', start: '2026-12-11T09:00', minutes: 90, eventId: null }],
  });
  const res = await syncVisits('INV1031', { google: f.google, db: f.db, now: NOW });
  assert.equal(f.calls.create.length, 0);
  assert.equal(f.calls.saves, 0);
  assert.equal(res.ok, false, 'reported as not done, so it is visible');
});

test('a sync already running for the job: this one does nothing', async () => {
  const f = fakes({ busy: true, visits: [{ id: 'v1', start: '2026-12-10T11:00', eventId: null }] });
  const res = await syncVisits('INV1031', { google: f.google, db: f.db, now: NOW });
  assert.ok(res.skipped);
  assert.equal(f.calls.create.length, 0);
});

test('the app saved meanwhile: ids merge into what it saved; a visit it removed takes its new event away', async () => {
  const f = fakes({
    visits: [
      { id: 'v1', start: '2026-12-10T11:00', minutes: 120, eventId: null },
      { id: 'v2', start: '2026-12-11T09:00', minutes: 60, eventId: null },
    ],
    onSave: (state, n) => {
      if (n !== 1) return null;
      // Jake saved from the app while the events were being made: v2 removed,
      // v1 dragged to noon.
      state.row.visits = [{ id: 'v1', start: '2026-12-10T12:00', minutes: 120, eventId: null }];
      state.row.updated_at = 'app';
      return 'conflict';
    },
  });
  await syncVisits('INV1031', { google: f.google, db: f.db, now: NOW });
  assert.deepEqual(f.calls.remove, ['new2'], "v2's event is taken off again");
  const v1 = f.state.row.visits.find((v) => v.id === 'v1');
  assert.equal(v1.start, '2026-12-10T12:00', "Jake's save is kept");
  assert.equal(v1.eventId, 'new1');
  assert.equal(f.calls.patch.at(-1)?.id, 'new1', 'and the event follows his new time on the next pass');
  assert.equal(f.calls.patch.at(-1)?.p.start.dateTime, '2026-12-10T12:00:00-10:00');
  assert.equal(f.state.row.visits.length, 1);
});

test('a time changed after the push stays pending', () => {
  const out = mergeResults(
    [{ id: 'v1', start: '2026-12-10T12:00', minutes: 120 }],
    new Map([['v1', { eventId: 'e1', builtBy: 'app', start: '2026-12-10T11:00', minutes: 120 }]]),
  );
  assert.equal(out[0].eventId, 'e1');
  assert.equal(out[0].pending, true);
});

test('event times are Hawaii time wherever the code runs', () => {
  assert.equal(hawaiiIso('2026-12-10T23:30', 90), '2026-12-11T01:00:00-10:00', 'past midnight rolls the date');
  const inv = { id: 'INV1', type: 'invoice', client: 'X', items: [] };
  const before = process.env.TZ;
  process.env.TZ = 'UTC';
  const utc = buildCalendarEvent(inv, { start: '2026-12-10T11:00', minutes: 60 }, 90);
  process.env.TZ = 'America/Los_Angeles'; // Jake's phone in Reno
  const reno = buildCalendarEvent(inv, { start: '2026-12-10T11:00', minutes: 60 }, 90);
  process.env.TZ = before;
  assert.equal(utc.start.dateTime, '2026-12-10T11:00:00-10:00');
  assert.deepEqual(reno.start, utc.start);
  assert.equal(hawaiiToday(NOW), '2026-12-09');
});
