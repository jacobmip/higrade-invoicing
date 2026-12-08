// test/telegram.test.mjs — api/_lib/telegram.js
//
// The reason this file exists: Telegram reports a bad token or a wrong chat id
// with a JSON body of {"ok":false}, and the HTTP status is not a reliable
// signal on its own. AI-OS/scripts/notify.sh carries the same warning because
// curl's exit code called those failures a success. If sendTelegram ever goes
// back to trusting res.ok, notifications start disappearing silently again,
// which is exactly the failure this whole change set was fixing.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const MOD = '../api/_lib/telegram.js';

// Each test gets a clean module instance so the warm credential cache and the
// env do not leak between them.
async function fresh({ env = {}, fetchImpl } = {}) {
  const saved = {};
  const keys = [
    'TELEGRAM_TOKEN', 'TELEGRAM_CHAT_ID',
    'SUPABASE_URL', 'VITE_SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SERVICE_KEY',
  ];
  for (const k of keys) { saved[k] = process.env[k]; delete process.env[k]; }
  Object.assign(process.env, env);

  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url: String(url), opts });
    return fetchImpl ? fetchImpl(String(url), opts, calls) : jsonRes({ ok: true });
  };

  // Cache-bust the import so module-level state is fresh.
  const mod = await import(`${MOD}?t=${Math.random()}`);

  const restore = () => {
    globalThis.fetch = realFetch;
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  };
  return { mod, calls, restore };
}

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const ENV = { TELEGRAM_TOKEN: 'test-token-123', TELEGRAM_CHAT_ID: '999' };

test('a successful send reports sent', async () => {
  const { mod, calls, restore } = await fresh({ env: ENV });
  try {
    const r = await mod.sendTelegram('hello');
    assert.equal(r.sent, true);
    assert.equal(calls.length, 1);
    const payload = JSON.parse(calls[0].opts.body);
    assert.equal(payload.chat_id, '999');
    assert.equal(payload.text, 'hello');
  } finally { restore(); }
});

// The headline test.
test('HTTP 200 carrying {"ok":false} is a FAILURE, not a success', async () => {
  const { mod, restore } = await fresh({
    env: ENV,
    fetchImpl: () => jsonRes({ ok: false, description: 'chat not found' }, 200),
  });
  try {
    const r = await mod.sendTelegram('hello');
    assert.equal(r.sent, false, 'a 200 with ok:false must not count as sent');
    assert.match(r.reason, /chat not found/);
  } finally { restore(); }
});

test('HTTP 400 with a description reports that description', async () => {
  const { mod, restore } = await fresh({
    env: ENV,
    fetchImpl: () => jsonRes({ ok: false, error_code: 401, description: 'Unauthorized' }, 400),
  });
  try {
    const r = await mod.sendTelegram('hello');
    assert.equal(r.sent, false);
    assert.match(r.reason, /Unauthorized/);
  } finally { restore(); }
});

test('a non-JSON body is a failure, not a crash', async () => {
  const { mod, restore } = await fresh({
    env: ENV,
    fetchImpl: () => new Response('<html>502</html>', { status: 502 }),
  });
  try {
    const r = await mod.sendTelegram('hello');
    assert.equal(r.sent, false);
    assert.match(r.reason, /502/);
  } finally { restore(); }
});

test('a thrown fetch is caught and never propagates', async () => {
  const { mod, restore } = await fresh({
    env: ENV,
    fetchImpl: () => { throw new Error('network down'); },
  });
  try {
    const r = await mod.sendTelegram('hello');
    assert.equal(r.sent, false);
    assert.match(r.reason, /network down/);
  } finally { restore(); }
});

test('the bot token never appears in anything the caller or the log sees', async () => {
  const lines = [];
  const realErr = console.error, realWarn = console.warn;
  console.error = (...a) => lines.push(a.join(' '));
  console.warn = (...a) => lines.push(a.join(' '));
  const { mod, restore } = await fresh({
    env: { TELEGRAM_TOKEN: 'SUPERSECRET-token', TELEGRAM_CHAT_ID: '999' },
    fetchImpl: () => jsonRes({ ok: false, description: 'Bad Request' }, 400),
  });
  try {
    const r = await mod.sendTelegram('hello');
    const seen = lines.join('\n') + JSON.stringify(r);
    assert.ok(!seen.includes('SUPERSECRET'), `token leaked: ${seen}`);
  } finally {
    console.error = realErr; console.warn = realWarn; restore();
  }
});

test('an over-long message is truncated so Telegram does not reject it whole', async () => {
  const { mod, calls, restore } = await fresh({ env: ENV });
  try {
    await mod.sendTelegram('x'.repeat(9000));
    const payload = JSON.parse(calls[0].opts.body);
    assert.ok(payload.text.length <= 4096, `sent ${payload.text.length} chars`);
    assert.match(payload.text, /\[truncated\]$/);
  } finally { restore(); }
});

test('an empty message is skipped without a request', async () => {
  const { mod, calls, restore } = await fresh({ env: ENV });
  try {
    const r = await mod.sendTelegram('   ');
    assert.equal(r.sent, false);
    assert.equal(calls.length, 0, 'should not call Telegram at all');
  } finally { restore(); }
});

test('no token configured skips quietly instead of throwing', async () => {
  const { mod, calls, restore } = await fresh({ env: {} });
  const realWarn = console.warn; console.warn = () => {};
  try {
    const r = await mod.sendTelegram('hello');
    assert.equal(r.sent, false);
    assert.match(r.reason, /no token/);
    assert.equal(calls.length, 0);
  } finally { console.warn = realWarn; restore(); }
});

test('silent delivery sets disable_notification', async () => {
  const { mod, calls, restore } = await fresh({ env: ENV });
  try {
    await mod.sendTelegram('quiet one', { silent: true });
    assert.equal(JSON.parse(calls[0].opts.body).disable_notification, true);
    calls.length = 0;
    await mod.sendTelegram('loud one');
    assert.equal('disable_notification' in JSON.parse(calls[0].opts.body), false);
  } finally { restore(); }
});

test('credentials fall back to the Supabase settings table', async () => {
  const { mod, calls, restore } = await fresh({
    env: { SUPABASE_URL: 'https://db.example.com', SUPABASE_SERVICE_ROLE_KEY: 'svc' },
    fetchImpl: (url) => {
      if (url.includes('/rest/v1/settings')) {
        return jsonRes([
          { key: 'telegram_bot_token', value: 'from-settings' },
          { key: 'telegram_chat_id', value: '424242' },
        ]);
      }
      return jsonRes({ ok: true });
    },
  });
  try {
    const r = await mod.sendTelegram('hello');
    assert.equal(r.sent, true);
    const send = calls.find(c => c.url.includes('api.telegram.org'));
    assert.ok(send.url.includes('from-settings'), 'should use the settings token');
    assert.equal(JSON.parse(send.opts.body).chat_id, '424242');
  } finally { restore(); }
});

test('credentials are looked up once per instance, not per message', async () => {
  const { mod, calls, restore } = await fresh({
    env: { SUPABASE_URL: 'https://db.example.com', SUPABASE_SERVICE_ROLE_KEY: 'svc' },
    fetchImpl: (url) => url.includes('/rest/v1/settings')
      ? jsonRes([{ key: 'telegram_bot_token', value: 'tok' }, { key: 'telegram_chat_id', value: '1' }])
      : jsonRes({ ok: true }),
  });
  try {
    await mod.sendTelegram('one');
    await mod.sendTelegram('two');
    await mod.sendTelegram('three');
    const lookups = calls.filter(c => c.url.includes('/rest/v1/settings'));
    assert.equal(lookups.length, 1, `settings hit ${lookups.length} times`);
  } finally { restore(); }
});

test('env vars win over the settings table and skip the lookup entirely', async () => {
  const { mod, calls, restore } = await fresh({
    env: { ...ENV, SUPABASE_URL: 'https://db.example.com', SUPABASE_SERVICE_ROLE_KEY: 'svc' },
  });
  try {
    await mod.sendTelegram('hello');
    assert.equal(calls.filter(c => c.url.includes('/rest/v1/settings')).length, 0);
  } finally { restore(); }
});
