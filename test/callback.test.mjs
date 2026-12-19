// test/callback.test.mjs — a callback asked for or promised on a phone call
// (v1.96.4), from the words to what the webhook then does.
//
// Judy, 2026-12-16: "maybe 2 o'clock" was said, nothing recorded it, no call
// was made. The sentences here are how real calls went, with every name,
// number and address made up or removed.
//
// No network: fetch is stubbed and every request the handler makes is kept, so
// a test can say "one call was queued for 2 PM and no text went out".
// Run: node --test test/callback.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://db.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
process.env.SMS_WEBHOOK_SECRET = 'test-secret';
process.env.TWILIO_ACCOUNT_SID = 'ACtest';
process.env.TWILIO_AUTH_TOKEN = 'tok';
process.env.TWILIO_FROM_NUMBER = '+18084445450';
process.env.APP_URL = 'http://app.test';
process.env.TELEGRAM_TOKEN = 'tg-test';

const { parseWhen, callbackAsk, callbackNotice, whenLabel } = await import('../api/_lib/callback.js');
const { default: handler } = await import('../api/vapi-call-ended.js');

// Hawaii is UTC-10 all year. hst('2026-12-16', '12:05') is that wall clock.
const hst = (day, time) => new Date(`${day}T${time}:00-10:00`);
const NOON = hst('2026-12-16', '12:05');            // a Wednesday
const at = (text, now = NOON, opts = {}) => {
  const w = parseWhen(text, now, opts);
  return w ? `${w.at.toLocaleString('en-US', { timeZone: 'Pacific/Honolulu', weekday: 'short', hour: 'numeric', minute: '2-digit' })}${w.approx ? ' ~' : ''}${w.outside ? ' OUT' : ''}` : null;
};

// ─── The time in the words ───────────────────────────────────────────────────

test('clock times, said the ways people say them', () => {
  assert.equal(at("Um, maybe 2. O'clock?"), 'Wed 2:00 PM');       // Judy, as speech to text wrote it
  assert.equal(at('Can you call me back at 2 PM today?'), 'Wed 2:00 PM');
  assert.equal(at('call me at 2:30'), 'Wed 2:30 PM');
  assert.equal(at('around three thirty'), 'Wed 3:30 PM');
  assert.equal(at('half past four'), 'Wed 4:30 PM');
  assert.equal(at('try me at 10 a.m. tomorrow'), 'Thu 10:00 AM');
  assert.equal(at('after 5'), 'Wed 5:15 PM');
  assert.equal(at('call me at noon tomorrow'), 'Thu 12:00 PM');
});

test('a bare hour takes the reading still ahead and inside calling hours', () => {
  assert.equal(at('at 9'), 'Thu 9:00 AM');                         // 9 AM is gone, 9 PM is too late
  assert.equal(at('at 1'), 'Wed 1:00 PM');
  assert.equal(at('at 2', hst('2026-12-16', '15:00')), 'Thu 2:00 PM');
  assert.equal(at('at 8', hst('2026-12-16', '07:30')), 'Wed 8:00 AM');
  // The summary names AM or PM: believe it.
  assert.equal(at('at 9', hst('2026-12-16', '07:00'), { summary: 'She asked us to call her back at 9 AM.' }), 'Wed 9:00 AM');
});

test('relative times, days and parts of the day', () => {
  assert.equal(at('call me back in an hour'), 'Wed 1:05 PM');
  assert.equal(at('give me 20 minutes'), 'Wed 12:25 PM');
  assert.equal(at('in a couple of hours'), 'Wed 2:05 PM');
  assert.equal(at('tomorrow morning'), 'Thu 9:00 AM ~');
  assert.equal(at('this afternoon'), 'Wed 1:00 PM ~');
  assert.equal(at('this afternoon', hst('2026-12-16', '14:30')), 'Wed 3:15 PM ~');
  assert.equal(at('this afternoon', hst('2026-12-16', '17:10')), null);
  assert.equal(at('in the morning', hst('2026-12-16', '15:00')), 'Thu 9:00 AM ~');
  assert.equal(at('call me tomorrow'), 'Thu 10:00 AM ~');
  assert.equal(at('Monday at 10'), 'Mon 10:00 AM');
  assert.equal(at('call me back later'), 'Wed 2:05 PM ~');
});

test('a time Lisa may not use is marked outside', () => {
  assert.equal(at('call me at 8:30 pm'), 'Wed 8:30 PM OUT');
  assert.equal(at('call me later', hst('2026-12-16', '18:00')), 'Wed 8:00 PM ~ OUT');
});

test('numbers that are not a time', () => {
  assert.equal(at('I have like 5 guys here'), null);
  assert.equal(at('about 2 weeks ago'), null);
  assert.equal(at('I live at 1502 on that street'), null);
  // A phone number read aloud, as speech to text wrote one starting 808.
  assert.equal(at('Jake will call you at 8:08. 5. 5501 to help with the parts.'), null);
  assert.equal(at('call me at 808 555 0141'), null);
  assert.equal(at('no'), null);
  // A bare number is a time only as the answer to "when should we call back?"
  assert.equal(at('Two.'), null);
  assert.equal(at('Two.', NOON, { answer: true }), 'Wed 2:00 PM');
});

// ─── Reading the call ────────────────────────────────────────────────────────

const call = (lines, summary = '', endedAt = NOON) => ({
  type: 'end-of-call-report', endedReason: 'assistant-ended-call', endedAt: endedAt.toISOString(),
  analysis: { summary },
  artifact: { messages: lines.map(([who, message]) => ({ role: who === 'L' ? 'bot' : 'user', message })) },
});

const JUDY = [
  ['L', 'Aloha. This is Lisa calling from High Grade Plumbing. Am I speaking with the customer?'],
  ['C', 'Yes.'],
  ['L', "I'm calling to follow up on your voicemail about the water heater and plumbing work. Is now a good time?"],
  ['C', "No, it's not a good time. Can I give you a call back?"],
  ['L', 'No problem. When would be a better time for us to call you back?'],
  ['C', "Um, maybe 2. O'clock?"],
  ['L', 'Mahalo for your time. Have a good one.'],
  ['C', 'Thank you.'],
];
const JUDY_SUMMARY = 'The customer needs a water heater and plumbing work. She asked us to call her back at 2 PM today.';

test('Judy: bad time, "maybe 2 o\'clock" is a callback at 2 PM that day', () => {
  const ask = callbackAsk(call(JUDY, JUDY_SUMMARY));
  assert.equal(ask.by, 'customer');
  assert.equal(ask.quote, "Um, maybe 2. O'clock?");
  assert.equal(ask.when.toISOString(), hst('2026-12-16', '14:00').toISOString());
  assert.equal(ask.outside, false);
  assert.equal(ask.approx, false);
});

test('other ways a callback gets asked for', () => {
  const asks = [
    [['L', 'Is now a good time?'], ['C', "I'm at work right now, can you call me back at 4?"], ['L', 'Of course. Mahalo.']],
    [['L', 'Is now a good time?'], ['C', 'Not really. Call me tomorrow morning.']],
    [['L', 'Is now an okay time?'], ['C', "I'm driving, try me again in an hour."]],
    [['C', 'Can you call me back?'], ['L', 'Sure, what time works?'], ['C', 'Three.']],
    [['L', 'Is now a good time?'], ['C', 'No.'], ['L', "No problem, we'll call you back tomorrow at 10."]],
  ];
  for (const lines of asks) {
    const ask = callbackAsk(call(lines));
    assert.ok(ask?.when, `no time read from: ${lines.map((l) => l[1]).join(' / ')}`);
  }
  assert.equal(callbackAsk(call(asks[4])).by, 'lisa');
});

test('Lisa promising a call is a callback even with no time', () => {
  const ask = callbackAsk(call([
    ['C', 'Can I speak to a real person?'],
    ['L', "Thanks for holding. Jake is not available right this minute, but we'll call you back shortly. Let me grab a few more details."],
    ['C', 'Okay. The toilet keeps running and I need someone out here.'],
    ['L', 'Mahalo for calling, aloha!'],
  ]));
  assert.equal(ask.by, 'lisa');
  assert.match(ask.promise, /we'll call you back shortly/);
  assert.equal(ask.when, null);
});

test('not a callback', () => {
  const none = [
    // Lisa asked, nobody answered (a real call: the line went quiet).
    [['L', 'Am I speaking with the customer?'], ['C', 'No.'], ['L', 'No problem. Is there a better time for our team to call you back?']],
    // The customer will call us.
    [['L', 'Is now a good time?'], ['C', "Not right now, I'll call you back when I'm home. Thanks, bye."]],
    [['L', 'When would be a better time for us to call you back?'], ['C', "Oh, I'll just call you guys tomorrow."]],
    // Asked not to be called.
    [['L', 'Is now a good time?'], ['C', "No. Please don't call me again at this number."], ['L', "Of course, I'll make sure of that."]],
    // Not asking, complaining.
    [['C', 'The last plumber never called me back and I waited all day.'], ['L', 'I am sorry to hear that. What is going on with the plumbing?'], ['C', 'The kitchen sink is clogged and backing up.']],
    // An ordinary booking.
    [['C', 'My water heater is leaking.'], ['L', 'I can get someone out tomorrow at 10. Does that work?'], ['C', 'Yes, tomorrow at 10 is fine.'], ['L', "You're all set for tomorrow at 10 AM."]],
    // Lisa telling them how to reach us is not a promise to call.
    [['C', 'Okay thanks.'], ['L', 'If anything changes you can call us at this number. Mahalo, aloha!']],
  ];
  for (const lines of none) assert.equal(callbackAsk(call(lines)), null, lines.map((l) => l[1]).join(' / '));
});

test('a voicemail is never a callback, whatever the greeting says', () => {
  const vm = call([
    ['L', 'Aloha. This is Lisa calling from High Grade Plumbing.'],
    ['C', "Hi, you've reached my phone. Please leave a message at the tone and I will call you back tomorrow at 9."],
  ]);
  assert.equal(callbackAsk(vm), null);
});

test('asked early, then the call carried on and booked: not a callback', () => {
  const lines = [
    ['L', 'Is now a good time?'], ['C', 'Can you call me back at 4?'], ['L', 'Of course.'],
    ['C', 'Actually, wait, now is fine. Go ahead.'], ['L', 'Great. What is going on with the water heater?'],
    ['C', 'It is leaking from the bottom.'], ['L', 'I can get someone out Thursday at 9. Does that work?'],
    ['C', 'Yes that works.'], ['L', 'What is the address there?'], ['C', 'It is on the same street as the school.'],
    ['L', "You're all set for Thursday at 9 AM."], ['C', 'Thank you so much.'], ['L', 'Mahalo, aloha!'],
  ];
  assert.equal(callbackAsk(call(lines)), null);
});

test('only the summary says a call is owed: enough to tell Jake, never a time to dial on', () => {
  const ask = callbackAsk(call([['L', 'Aloha, how can I help you today?'], ['C', 'I need to talk to somebody about my bill, it is wrong.']],
    'The caller disputes a bill. They asked the team to call them back at 3 PM today.'));
  assert.equal(ask.by, 'summary');
  assert.equal(ask.when, null);
  // "asked them to call back" is the customer's call to make.
  assert.equal(callbackAsk(call([['L', 'Aloha.'], ['C', 'Hello? Who is this? I am busy.']], 'Lisa was returning an inquiry and asked them to call back.')), null);
});

test('what Jake is told', () => {
  const ask = callbackAsk(call(JUDY, JUDY_SUMMARY));
  const set = callbackNotice({ ask, name: 'Judy Example', phone: '+18085550144', scheduled: true, queueId: 59, topic: 'the water heater', now: NOON });
  assert.match(set, /^Callback set\. Judy asked Lisa to call back at 2:00 PM today\./);
  assert.match(set, /cancel call 59/);
  assert.ok(!/[—–]/.test(set), 'no dashes in what Jake reads');
  const none = callbackNotice({ ask: { ...ask, when: null }, name: 'Judy Example', phone: '+18085550144', scheduled: false, reason: 'no_time', now: NOON });
  assert.match(none, /asked for a callback\. No time Lisa could use/);
  assert.match(none, /808-555-0144/);
  assert.equal(whenLabel(hst('2026-12-17', '09:00'), NOON), 'at 9:00 AM tomorrow');
  assert.equal(whenLabel(hst('2026-12-21', '10:00'), NOON), 'on Mon, Dec 21 at 10:00 AM');
});

// ─── The webhook, end to end ─────────────────────────────────────────────────

const SETTINGS = { sms_outbound_enabled: 'true', lead_notify_to: '', outbound_call_hours: '8-19' };

/** Answers every request the handler makes and keeps a list of them. */
function stubWorld({ queueRow = {}, claimed = true, pendingCallback = false } = {}) {
  const seen = [];
  const reply = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
  const row = {
    id: 57, phone: '+18085550144', client_name: 'Judy Example', approval: 'approved', queued_by: 'app chat (owner)',
    purpose: 'Following up on your voicemail about the water heater.', invoice_id: null,
    context: 'She left a voicemail on Tuesday.\nFollow-up text topic: the water heater', ...queueRow,
  };
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url), method = init.method || 'GET';
    seen.push({ method, url: u, body: init.body ? String(init.body) : '' });
    if (u.includes('api.twilio.com')) return reply({ sid: 'SM123', status: 'queued' });
    if (u.includes('api.telegram.org')) return reply({ ok: true });
    const setting = u.match(/\/rest\/v1\/settings\?key=eq\.([a-z_]+)/);
    if (setting) return reply(SETTINGS[setting[1]] != null ? [{ value: SETTINGS[setting[1]] }] : []);
    if (u.includes('/rest/v1/vapi_calls') && method === 'PATCH' && u.includes('callback_asked_at=is.null')) return reply(claimed ? [{ call_id: 'x' }] : []);
    if (u.includes('/rest/v1/vapi_calls') && u.includes('select=callback_queue_id')) return reply([{ callback_queue_id: 59 }]);
    if (u.includes('/rest/v1/call_queue') && method === 'POST') return reply([{ id: 59, ...JSON.parse(init.body) }]);
    if (u.includes('/rest/v1/call_queue') && u.includes('queued_by=like.callback')) return reply(pendingCallback ? [{ id: 58 }] : []);
    if (u.includes('/rest/v1/call_queue')) return reply([row]);
    if (u.includes('/rest/v1/rpc/')) return reply({});
    return reply([]);
  };
  return {
    seen,
    texts: () => seen.filter((r) => r.url.includes('api.twilio.com')),
    drips: () => seen.filter((r) => r.url.includes('/rest/v1/sms_drip_queue') && r.method === 'POST'),
    stopped: () => seen.filter((r) => r.url.includes('/rest/v1/sms_drip_queue') && r.method === 'PATCH'),
    calls: () => seen.filter((r) => r.url.includes('/rest/v1/call_queue') && r.method === 'POST').map((r) => JSON.parse(r.body)),
    told: () => seen.filter((r) => r.url.includes('api.telegram.org')).map((r) => JSON.parse(r.body).text),
    claims: () => seen.filter((r) => r.url.includes('callback_asked_at=is.null')).map((r) => JSON.parse(r.body)),
  };
}

async function callEnded({ outbound = true, lines, summary = '', number = '+18085550144', endedAt = NOON }) {
  const message = call(lines, summary, endedAt);
  message.call = { id: `call-${Math.random().toString(36).slice(2)}`, type: outbound ? 'outboundPhoneCall' : 'inboundPhoneCall', customer: { number, name: 'Judy Example' } };
  message.customer = { number };
  message.artifact.transcript = lines.map(([who, m]) => `${who === 'L' ? 'AI' : 'User'}: ${m}`).join('\n');
  const req = {
    method: 'POST', url: '/api/vapi-call-ended',
    headers: { 'x-webhook-secret': 'test-secret', host: 'app.test', 'content-type': 'application/json' },
    body: { message },
  };
  const res = { statusCode: 0, body: null, setHeader() {}, end(b) { this.body = JSON.parse(b); } };
  await handler(req, res);
  return res;
}

test('Judy, as it should have gone: one call queued for 2 PM, one message to Jake, no texts', async () => {
  const world = stubWorld();
  const res = await callEnded({ lines: JUDY, summary: JUDY_SUMMARY });
  assert.equal(res.statusCode, 200);
  assert.match(res.body.skipped, /callback scheduled/);
  assert.equal(res.body.callback.scheduled, true);

  const [queued] = world.calls();
  assert.equal(world.calls().length, 1);
  assert.equal(queued.queued_by, 'callback');
  assert.equal(queued.scheduled_for, hst('2026-12-16', '14:00').toISOString());
  assert.equal(queued.phone, '+18085550144');
  assert.equal(queued.purpose, 'Following up on your voicemail about the water heater.');
  assert.match(queued.context, /Follow-up text topic: the water heater/, 'the topic for later texts is kept');
  assert.match(queued.context, /Callback: we rang on Wednesday 12:05 PM.*call back on Wednesday 2:00 PM/);

  assert.equal(world.claims().length, 1);
  assert.equal(world.claims()[0].callback_due, hst('2026-12-16', '14:00').toISOString());
  assert.equal(world.told().length, 1);
  assert.match(world.told()[0], /^Callback set\. Judy asked Lisa to call back at 2:00 PM today\./);
  assert.match(world.told()[0], /about the water heater.*cancel call 59/s);

  assert.equal(world.texts().length, 0, 'no "when you are ready, reply here" text before the callback');
  assert.equal(world.drips().length, 0, 'no follow-up texts queued');
  assert.equal(world.stopped().length, 1, 'texts queued from an earlier call are stopped');
  assert.equal(JSON.parse(world.stopped()[0].body).stop_reason, 'callback_scheduled');
});

test('the same report delivered twice queues one call and sends one message', async () => {
  const world = stubWorld({ claimed: false });
  const res = await callEnded({ lines: JUDY, summary: JUDY_SUMMARY });
  assert.equal(res.body.callback?.duplicate, true);
  assert.equal(world.calls().length, 0);
  assert.equal(world.told().length, 0);
  assert.equal(world.texts().length, 0, 'and still no follow-up text the second time');
});

test('a callback is already waiting for that number: no second one', async () => {
  const world = stubWorld({ pendingCallback: true });
  await callEnded({ lines: JUDY, summary: JUDY_SUMMARY });
  assert.equal(world.calls().length, 0);
  assert.equal(world.told().length, 0);
  assert.equal(world.texts().length, 0);
});

test('they ask again on the callback call: Lisa does not dial a third time on her own', async () => {
  const world = stubWorld({ queueRow: { queued_by: 'callback', approval: null } });
  const res = await callEnded({ lines: JUDY, summary: JUDY_SUMMARY });
  assert.equal(res.body.callback?.scheduled, undefined);
  assert.equal(world.calls().length, 0);
  assert.equal(world.told().length, 1);
  assert.match(world.told()[0], /Lisa already called back once/);
  assert.equal(world.texts().length, 1, 'the usual follow-up text still goes');
});

test('a call nobody approved is never repeated by Lisa', async () => {
  const world = stubWorld({ queueRow: { approval: null, queued_by: 'someone' } });
  await callEnded({ lines: JUDY, summary: JUDY_SUMMARY });
  assert.equal(world.calls().length, 0);
  assert.match(world.told()[0], /Lisa could not schedule it herself/);
});

test('a Yelp follow-up call may be returned: it was automatic to begin with', async () => {
  const world = stubWorld({ queueRow: { approval: null, queued_by: 'yelp_followup' } });
  await callEnded({ lines: JUDY, summary: JUDY_SUMMARY });
  assert.equal(world.calls().length, 1);
});

test('asked for a time outside calling hours: nothing queued, Jake is told why', async () => {
  const lines = [['L', 'Is now a good time?'], ['C', 'No. Can you call me back at 8:30 PM tonight?'], ['L', 'Mahalo for your time.']];
  const world = stubWorld();
  await callEnded({ lines });
  assert.equal(world.calls().length, 0);
  assert.match(world.told()[0], /asked for a callback at 8:30 PM today\. That is outside her calling hours \(8 AM to 7 PM\)/);
});

test('asked with no time: nothing queued, Jake is told, the follow-up text still goes', async () => {
  const lines = [['L', 'Is now a good time?'], ['C', 'Not really, can you call me back another day?'], ['L', 'Of course. Mahalo.']];
  const world = stubWorld();
  await callEnded({ lines });
  assert.equal(world.calls().length, 0);
  assert.match(world.told()[0], /No time Lisa could use/);
  assert.equal(world.texts().length, 1);
});

test('they called us and Lisa promised a call back: Jake is told, Lisa dials nothing', async () => {
  const lines = [
    ['L', 'Aloha, mahalo for calling High Grade Plumbing. How can I help you today?'],
    ['C', 'Hi, can I speak to a real person please?'],
    ['L', "Thanks for holding. Jake is not available right this minute, but we'll call you back shortly. Let me grab a few more details."],
    ['C', 'Okay. My kitchen sink is backing up and I need someone to come look at it.'],
    ['L', 'Mahalo for calling, aloha!'],
  ];
  const world = stubWorld();
  await callEnded({ outbound: false, lines, number: '+18085550147' });
  assert.equal(world.calls().length, 0);
  assert.equal(world.told().length, 1);
  assert.match(world.told()[0], /^Lisa promised .* a callback on the phone\. Do it, or it is a broken promise\./);
  assert.match(world.told()[0], /808-555-0147/);
});

test('a customer who said no is not called back, even if a time came up', async () => {
  const lines = [
    ['L', 'Is now a good time?'],
    ['C', 'No, and I already hired another plumber. Call me back at 2 if you want but I do not need it.'],
    ['L', 'No problem at all. Mahalo.'],
  ];
  const world = stubWorld();
  const res = await callEnded({ lines });
  assert.match(res.body.skipped, /customer_declined/);
  assert.equal(world.calls().length, 0);
  assert.equal(world.told().length, 0);
  assert.equal(world.texts().length, 0);
});

test('an ordinary call with no callback is untouched', async () => {
  const lines = [['L', 'Is now a good time?'], ['C', 'Sure. I still need someone to look at the water heater but I have to check my schedule first.'], ['L', 'Of course. Mahalo.']];
  const world = stubWorld();
  const res = await callEnded({ lines });
  assert.equal(res.body.drip_reason, 'engaged_no_booking');
  assert.equal(world.claims().length, 0);
  assert.equal(world.told().length, 0);
  assert.equal(world.texts().length, 1);
});
