// test/call-consent.test.mjs — nothing dials without Jake's tap.
//
// THE INCIDENT (2026-12-23, 1 AM). Lisa filed an outbound call to a number
// Jake had shown her in a screenshot hours earlier, during a turn that was
// about an invoice total, and it came out of the queue already approved for
// 8 AM. He had not asked for a call. When he told her to cancel it she said
// she had no tool that could, and told him to go and ask Lani to delete the
// row.
//
// Two separate failures, and the interesting one is not the obvious one:
//
//   1. placeCall() read the approval token out of the link it had just been
//      handed and spent it, on every call, with no human in the path. The
//      96-bit token, the Telegram APPROVE and the approval link were all
//      real, and all bypassed. Inside calling hours with no time set,
//      api/approve-call.js went straight on to dial Vapi, so Lisa deciding
//      to ring somebody WAS the phone ringing.
//   2. There was no cancel tool at all. Placing a call was a one-way door.
//
// The prompt did say to confirm in words first. It had said so for months.
// That is the point of these tests: the guard has to be structural, because
// the version made of instructions already failed.
//
// The last three tests read the real source files rather than mocks, so
// re-adding the auto-approve fails here instead of on a customer's phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => fs.readFileSync(path.join(HERE, '..', p), 'utf8');

// Shaped like the real thing, invented here. A real queue row points at a
// real customer's phone, so live values stay in the database.
const FAKE_PHONE = '8085550147';
const FAKE_TOKEN = 'AbCdEfGhIjKl';

// ─── The structural guards ─────────────────────────────────────────────────

test('placeCall does not approve the call it just filed', () => {
  const src = read('src/aiAgent.js');
  const fn = src.slice(src.indexOf('async function placeCall(input, ctx)'));
  const body = fn.slice(0, fn.indexOf('\n}\n'));

  assert.doesNotMatch(body, /approveLisaCall/,
    'placeCall must never approve its own call. This is the 2026-12-23 bug: it '
    + 'pulled the token out of r.approvalLink and spent it immediately, so the '
    + 'approval gate never involved a person. If a call needs to dial without a '
    + 'tap, add a separate tool for it and make that explicit.');

  assert.match(body, /type: 'confirm_call'/,
    'placeCall must return a confirm_call card; the tap on it is the consent.');
});

test('aiAgent no longer imports the approve helper at all', () => {
  // Belt and braces: with no import there is nothing for a future edit to
  // reach for inside this module.
  const src = read('src/aiAgent.js');
  const line = src.split('\n').find((l) => l.includes("from './lisaActions.js'"));
  assert.ok(line, 'the lisaActions import line must exist');
  assert.doesNotMatch(line, /approveLisaCall/,
    'the global agent has no business approving a call; only the card does');
  assert.match(line, /cancelLisaCall/, 'it does need the cancel helper');
});

test('every outbound channel in the agent goes through a confirm card', () => {
  // Email, text and Yelp have required a tap since v1.56.0. A call is louder
  // than all three and was the only one that did not.
  const src = read('src/aiAgent.js');
  for (const [fn, card] of [
    ['async function sendSms(', 'confirm_sms'],
    ['async function sendYelp(', 'confirm_yelp'],
    ['async function placeCall(', 'confirm_call'],
  ]) {
    const at = src.indexOf(fn);
    assert.ok(at > 0, `${fn} must exist`);
    const body = src.slice(at, src.indexOf('\n}\n', at));
    assert.match(body, new RegExp(`type: '${card}'`), `${fn} must return a ${card} card`);
  }
});

test('the cancel tool exists and is wired to the agent', () => {
  const agent = read('src/aiAgent.js');
  assert.match(agent, /cancel_call: cancelCall/, 'cancel_call must be registered in TOOLS');
  assert.match(agent, /pending_calls: pendingCalls/, 'pending_calls must be registered in TOOLS');

  const tools = read('api/_lib/agent-tools.js');
  assert.match(tools, /name: 'cancel_call'/, 'cancel_call needs a schema or the model cannot call it');
  assert.match(tools, /name: 'pending_calls'/, 'pending_calls needs a schema');

  // The specific thing she said that should never be said again.
  assert.match(tools, /never tell Jake to go and ask Lani/i,
    'the prompt must forbid handing a cancel back to Jake or to another agent');
});

test('the dead approve_call tool is gone', () => {
  // It had a schema in agent-tools.js and no implementation in the TOOLS map,
  // so the model could call it and would be told "Unknown tool approve_call".
  const tools = read('api/_lib/agent-tools.js');
  const agent = read('src/aiAgent.js');
  if (/name: 'approve_call'/.test(tools)) {
    assert.match(agent, /approve_call:/,
      'approve_call is advertised to the model but has no implementation, so a '
      + 'call to it fails. Either implement it or drop the schema.');
  }
});

// ─── The cancel path ───────────────────────────────────────────────────────

test('cancel refuses to report success when nothing was cancelled', () => {
  // PostgREST returns 200 and an empty array for an UPDATE that matched no
  // row. Without the read-back, cancelling an already-dialing call would look
  // exactly like cancelling a queued one.
  const src = read('api/sms-inbound.js');
  const fn = src.slice(src.indexOf('async function appCancelCall'));
  const body = fn.slice(0, fn.indexOf('\n}\n'));

  assert.match(body, /status=in\.\(queued,suggested\)/,
    'the write must be conditional on the call not having gone out');
  assert.match(body, /select=id,status/,
    'an empty result must be read back so the reply can say which state it is in');
  assert.match(body, /already dialing/,
    'a call that is already dialing must be reported, not silently "cancelled"');
});

test('the card Cancel button calls the row off instead of hiding it', () => {
  // Calls 27 and 28 sat queued from 2 November to 23 December because nothing
  // ever closed them out. A dismissed card must not leave a live row.
  const src = read('src/SendDraftCard.jsx');
  const at = src.indexOf('const cancel = async () =>');
  assert.ok(at > 0, 'SendDraftCard needs its own cancel handler for call cards');
  const body = src.slice(at, src.indexOf('\n  };', at));
  assert.match(body, /cancelCall\(/, 'Cancel on a call card must cancel the queued row');
  assert.match(body, /setErr\(/, 'a cancel that failed must be shown, not swallowed');
});

// ─── Scheduled texts ───────────────────────────────────────────────────────

test('a scheduled text survives the drip stop rules', () => {
  // The drip stops when a customer replies. A text Jake timed himself must
  // not: he wrote it, approved it and picked the hour.
  const sms = read('api/_lib/sms.js');
  const fn = sms.slice(sms.indexOf('export async function stopDrip'));
  const body = fn.slice(0, fn.indexOf('\n}\n'));
  assert.match(body, /kind=eq\.drip/,
    'stopDrip must only clear kind drip. Without this, a customer texting '
    + '"thanks" at 7 silently deletes the receipt link Jake scheduled for 8.');
});

test('schedule_sms rounds up to a tick the sender actually wakes on', () => {
  // The sender is hourly. Reporting 8:30 for something that goes at 9:00 is
  // the same class of bug as the silent drop it replaced.
  const src = read('api/sms-inbound.js');
  const fn = src.slice(src.indexOf('async function appScheduleSms'));
  const body = fn.slice(0, fn.indexOf('\n}\n'));
  assert.match(body, /Math\.ceil/, 'the time must round UP, never down');
  assert.match(body, /scheduledLabel/, 'the real send time must come back to the caller');
  assert.match(body, /kind: 'scheduled'/, 'the row must be marked so the drip rules skip it');
});

test('the hourly rounding lands where it should', () => {
  // The arithmetic appScheduleSms uses, checked directly.
  const TICK = 3600e3;
  const up = (iso) => new Date(Math.ceil(new Date(iso).getTime() / TICK) * TICK).toISOString();
  assert.equal(up('2026-12-23T18:00:00.000Z'), '2026-12-23T18:00:00.000Z', '8:00 HST is exact');
  assert.equal(up('2026-12-23T18:30:00.000Z'), '2026-12-23T19:00:00.000Z', '8:30 goes at 9:00');
  assert.equal(up('2026-12-23T18:00:00.001Z'), '2026-12-23T19:00:00.000Z', 'a hair past still waits');
});

test('a time already gone is refused rather than sent at once', () => {
  const src = read('api/sms-inbound.js');
  const fn = src.slice(src.indexOf('async function appScheduleSms'));
  const body = fn.slice(0, fn.indexOf('\n}\n'));
  assert.match(body, /already passed/,
    'a past time must be an error; sending it immediately is not what was asked');
});

// ─── The switch ────────────────────────────────────────────────────────────

test('"Lisa off" does not quietly stop the dialer too', () => {
  // 'all' covers the auto-replies. Folding calls into it would change
  // something Jake did not ask about, and he would find out by a call not
  // happening.
  const src = read('src/aiAgent.js');
  const fn = src.slice(src.indexOf('async function lisaSwitch(input)'));
  const body = fn.slice(0, fn.indexOf('\n}\n'));
  assert.match(body, /channel === 'calls' \? \[\]/,
    "the 'all' branch must not include the outbound calls key");
  assert.match(body, /CALLS_KEY/, 'the calls channel must write outbound_calls_enabled');
});

test('the sanity of the fixtures', () => {
  assert.match(FAKE_PHONE, /^808555\d{4}$/, '555 numbers are not real customers');
  assert.equal(FAKE_TOKEN.length, 12);
});
