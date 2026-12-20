// test/arrive.test.mjs — api/arrive.js
//
// The phone pings this route when Jake arrives somewhere. What must hold: a
// wrong key sends nothing, a place with nothing waiting sends nothing, a
// reminder is removed only after Telegram confirms it, and other places'
// reminders are left alone.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const MOD = '../api/arrive.js';
const SECRET = 'test-secret-123';

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function fresh({ reminders = [], telegramOk = true } = {}) {
  const saved = {};
  const env = {
    SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'svc',
    TELEGRAM_TOKEN: 'tok', TELEGRAM_CHAT_ID: '1',
  };
  for (const k of Object.keys(env)) { saved[k] = process.env[k]; process.env[k] = env[k]; }

  const realFetch = globalThis.fetch;
  const state = { sent: [], saved: null };
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('api.telegram.org')) {
      state.sent.push(JSON.parse(opts.body).text);
      return jsonRes({ ok: telegramOk }, telegramOk ? 200 : 400);
    }
    if (opts.method === 'PATCH') {
      state.saved = JSON.parse(JSON.parse(opts.body).value);
      return new Response(null, { status: 204 });
    }
    return jsonRes([
      { key: 'arrive_secret', value: SECRET },
      { key: 'place_reminders', value: JSON.stringify(reminders) },
    ]);
  };

  const mod = await import(`${MOD}?t=${Math.random()}`);
  const restore = () => {
    globalThis.fetch = realFetch;
    for (const k of Object.keys(env)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  };
  const hit = (qs) => mod.default(new Request(`https://app.test/api/arrive?${qs}`));
  return { mod, state, restore, hit };
}

const LIST = [
  { place: 'kailua', text: 'Bring the cups back to the studio.', added: '2026-12-20' },
  { place: 'kailua', text: 'Pick up the ladder.', added: '2026-12-20' },
  { place: 'ferguson', text: 'Ask about the backorder.', added: '2026-12-20' },
];

test('wrong key sends nothing and removes nothing', async () => {
  const t = await fresh({ reminders: LIST });
  try {
    const res = await t.hit('place=kailua&key=nope');
    assert.equal(res.status, 401);
    assert.equal(t.state.sent.length, 0);
    assert.equal(t.state.saved, null);
  } finally { t.restore(); }
});

test('a place with nothing waiting stays silent', async () => {
  const t = await fresh({ reminders: LIST });
  try {
    const res = await t.hit(`place=waikiki&key=${SECRET}`);
    assert.deepEqual(await res.json(), { ok: true, place: 'waikiki', sent: 0 });
    assert.equal(t.state.sent.length, 0);
    assert.equal(t.state.saved, null);
  } finally { t.restore(); }
});

test('arrival sends one message and removes only that place', async () => {
  const t = await fresh({ reminders: LIST });
  try {
    const res = await t.hit(`place=Kailua&key=${SECRET}`);
    assert.equal((await res.json()).sent, 2);
    assert.equal(t.state.sent.length, 1);
    assert.match(t.state.sent[0], /you're in Kailua/);
    assert.match(t.state.sent[0], /cups/);
    assert.match(t.state.sent[0], /ladder/);
    assert.deepEqual(t.state.saved.map((r) => r.place), ['ferguson']);
  } finally { t.restore(); }
});

test('a failed Telegram send keeps the reminder for next time', async () => {
  const t = await fresh({ reminders: LIST, telegramOk: false });
  try {
    const res = await t.hit(`place=kailua&key=${SECRET}`);
    assert.equal(res.status, 502);
    assert.equal(t.state.saved, null);
  } finally { t.restore(); }
});

test('placeSlug matches what place_remind.py stores', async () => {
  const t = await fresh();
  try {
    assert.equal(t.mod.placeSlug(' Home Depot '), 'home-depot');
    assert.equal(t.mod.placeName('home-depot'), 'Home Depot');
  } finally { t.restore(); }
});
