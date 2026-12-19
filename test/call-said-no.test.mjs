// test/call-said-no.test.mjs — the call-ended webhook, end to end, when the
// customer said no on the call (v1.96.3). The words are decided in
// _lib/said-no.js (test/said-no.test.mjs); this checks what the webhook then
// does and does not send.
//
// Winston, 2026-12-16: told Lisa he was not looking for a plumber, then got a
// text that minute and two more over the next two days.
//
// No network: fetch is stubbed, and every request the handler makes is kept so
// a test can say "no text went to Twilio". Every phone number here is made up.
// Run: node --test test/call-said-no.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://db.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
process.env.SMS_WEBHOOK_SECRET = 'test-secret';
process.env.TWILIO_ACCOUNT_SID = 'ACtest';
process.env.TWILIO_AUTH_TOKEN = 'tok';
process.env.TWILIO_FROM_NUMBER = '+18084445450';
process.env.APP_URL = 'http://app.test';

const { default: handler } = await import('../api/vapi-call-ended.js');

const SETTINGS = { sms_outbound_enabled: 'true', lead_notify_to: '' };

/** Answers every request the handler makes and keeps a list of them. */
function stubWorld() {
  const seen = [];
  const reply = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url), method = init.method || 'GET';
    seen.push({ method, url: u, body: init.body ? String(init.body) : '' });
    if (u.includes('api.twilio.com')) return reply({ sid: 'SM123', status: 'queued' });
    const setting = u.match(/\/rest\/v1\/settings\?key=eq\.([a-z_]+)/);
    if (setting) return reply(SETTINGS[setting[1]] != null ? [{ value: SETTINGS[setting[1]] }] : []);
    if (u.includes('/rest/v1/call_queue')) return reply([{ client_name: 'Winston', context: 'He left a short voicemail saying he is looking for a plumber.', purpose: 'Following up on your voicemail.' }]);
    if (u.includes('/rest/v1/rpc/')) return reply({});
    return reply([]);
  };
  return {
    seen,
    texts: () => seen.filter((r) => r.url.includes('api.twilio.com')),
    queued: () => seen.filter((r) => r.url.includes('/rest/v1/sms_drip_queue') && r.method === 'POST'),
    stopped: () => seen.filter((r) => r.url.includes('/rest/v1/sms_drip_queue') && r.method === 'PATCH'),
  };
}

async function callEnded({ outbound, userLines, summary, number, endedReason = 'customer-ended-call' }) {
  const req = {
    method: 'POST', url: '/api/vapi-call-ended',
    headers: { 'x-webhook-secret': 'test-secret', host: 'app.test', 'content-type': 'application/json' },
    body: { message: {
      type: 'end-of-call-report', endedReason,
      call: { id: `call-${Math.random().toString(36).slice(2)}`, type: outbound ? 'outboundPhoneCall' : 'inboundPhoneCall', customer: { number, name: 'Winston' } },
      customer: { number },
      analysis: { summary },
      artifact: {
        transcript: userLines.map((l) => `User: ${l}`).join('\n'),
        messages: [{ role: 'bot', message: 'Aloha, this is Lisa from HI Grade Plumbing.' }, ...userLines.map((m) => ({ role: 'user', message: m }))],
      },
    } },
  };
  const res = { statusCode: 0, body: null, setHeader() {}, end(b) { this.body = JSON.parse(b); } };
  await handler(req, res);
  return res;
}

const WINSTON_SAID = ['Hello?', 'Oh, no, sorry, I am not really looking for a plumber right now.', 'Yeah I think that was a mistake. Thanks, bye.'];
const WINSTON_SUMMARY = 'Winston confirmed he is not looking for a plumber and the call was a mistake. No action is needed as he does not require service.';

test('outbound, Winston says no: no text now, none queued, and anything already queued is stopped', async () => {
  const world = stubWorld();
  const res = await callEnded({ outbound: true, number: '+18085550141', userLines: WINSTON_SAID, summary: WINSTON_SUMMARY });
  assert.equal(res.statusCode, 200);
  assert.match(res.body.skipped, /no drip \(customer_declined\)/);
  assert.equal(world.texts().length, 0, 'no text may go to Twilio');
  assert.equal(world.queued().length, 0, 'no follow-up may be queued');
  assert.equal(world.stopped().length, 1);
  assert.match(world.stopped()[0].url, /phone=like\.\*8085550141/);
  assert.equal(JSON.parse(world.stopped()[0].body).stop_reason, 'customer_declined');
});

test('outbound, they talked and booked nothing: the follow-up still goes out', async () => {
  const world = stubWorld();
  const res = await callEnded({
    outbound: true, number: '+18085550144', endedReason: 'assistant-ended-call',
    // Not a request for a call back: that is its own path (test/callback.test.mjs).
    userLines: ['Hi, yes this is she.', 'I am at work right now and I have to check my schedule before I pick a day.', 'Okay thank you.'],
    summary: 'The customer needs water heater and plumbing work. She will check her schedule before booking.',
  });
  assert.equal(res.body.drip_reason, 'engaged_no_booking');
  assert.equal(world.texts().length, 1);
  assert.equal(world.queued().length, 1);
  assert.equal(JSON.parse(world.queued()[0].body).length, 2, 'messages 2 and 3 are queued');
  assert.equal(world.stopped().length, 0);
});

test('inbound, a stranger says they found someone: no "send your address and photos", no follow-ups', async () => {
  const world = stubWorld();
  const res = await callEnded({
    outbound: false, number: '+18085550142',
    userLines: ['Hi, I called earlier about a leak under my sink.', 'Actually I already found another plumber, so I am good. Thank you though.'],
    summary: 'The caller had a leak under the sink but has already found another plumber.',
  });
  assert.equal(res.statusCode, 200);
  assert.match(res.body.skipped, /said they do not need us/);
  assert.equal(world.texts().length, 0, 'no kickoff text');
  assert.equal(world.queued().length, 0);
  assert.equal(world.stopped().length, 1);
  assert.equal(JSON.parse(world.stopped()[0].body).stop_reason, 'customer_declined');
});

test('inbound, a stranger who wants help still gets the kickoff and the follow-ups', async () => {
  const world = stubWorld();
  const res = await callEnded({
    outbound: false, number: '+18085550143',
    userLines: ['Hi, I have a leak under my kitchen sink and need someone to look at it.', 'I will have to call you back, my boss is here.'],
    summary: 'The caller has a leak under the kitchen sink and will call back.',
  });
  assert.equal(res.statusCode, 200);
  assert.equal(world.texts().length, 1, 'the kickoff text goes out');
  assert.match(world.texts()[0].body, /Mahalo\+for\+calling\+HI\+Grade\+Plumbing/);
  assert.equal(world.queued().length, 1);
  assert.equal(world.stopped().length, 0);
});
