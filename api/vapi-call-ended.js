// /api/vapi-call-ended
// Vapi's end-of-call-report webhook. This is the URL the Vapi Composer asked
// for as "the endpoint for a post call event".
//
// Sends the follow-up SMS asking the caller for their service address, email
// and photos, then logs it against the client record.
//
// A2P 10DLC STATUS: the send is gated behind settings.sms_outbound_enabled,
// which is 'false'. Verified against the Twilio API on 2026-08-24: zero brand
// registrations, zero messaging services, and the only message this account
// ever sent came back 'undelivered' with error 30034. Turning this on before
// A2P clears produces silent failures that look like success, because Twilio
// returns 201 and the carrier drops it afterwards.
//
// Flip settings.sms_outbound_enabled to 'true' once A2P is approved. No
// redeploy needed. Until then this route still returns 200 to Vapi and
// reports what it skipped, so the webhook can be wired up now.
//
// Security: Vapi lets you set custom headers on a server URL. Send
// x-webhook-secret matching SMS_WEBHOOK_SECRET, or append ?k=<secret>.

import { callOutcome, followUpTexts, topicFromContext, dripDecision, filedEstimate } from './_lib/call-followup.js';
import { callSaidNo } from './_lib/said-no.js';
import { fileCallback, cancelCallbacksOnNo } from './_lib/callback-queue.js';
import { fixFiledAddress } from './_lib/address-split.js';
import { verifyAddress, clientAddressFields } from './_lib/address-verify.js';
import { telegramNotify } from './_lib/convert-estimate.js';
import {
  rpc, getSetting, readBody, fullUrl, webhookSecret, secretMatches, sendTwilioSms,
  alreadySentMessage, recentOutboundSms, recordSmsSnapshot, supabaseUrl, stopDrip,
} from './_lib/sms.js';
import { recordCall, handleRecordingRequest } from './_lib/call-recording.js';
import { knownNameForPhone } from './_lib/known-name.js';
import { matchClient, upcomingVisits } from './_lib/yelp-booking.js';

export const config = { runtime: 'nodejs', maxDuration: 15 };

// Same origin this route is served from. Hardcoded rather than derived from
// the request so a Vapi retry hitting a preview deployment still mails through
// production.
const APP_URL = process.env.APP_URL || 'https://higrade-invoicing.vercel.app';

// Must match the registered A2P brand name and the campaign sample message
// EXACTLY. A sample that does not match what is actually sent is the most
// common reason a campaign gets rejected, and a mismatch found after approval
// means re-submitting.
//
// "HI Grade Plumbing", not "High Grade". The voice rule is the other way round
// on purpose: Lisa SAYS "High Grade" so callers hear the word "high" rather
// than the letters H-I, but everything WRITTEN uses the legal name. Every
// email path already did this; this constant was the only place that did not.
// This is the FIRST message a customer receives, sent after a call they
// placed. It carries STOP; carriers also expect HELP on an initial message, but
// Jake chose this wording (2026-10-28), and Twilio answers HELP on its own.
const KICKOFF =
  'Aloha! Mahalo for calling HI Grade Plumbing. To help us give you an accurate ' +
  'estimate, please send your service address and any photos or videos of the ' +
  'issue. Send us a photo and we can give you a free ballpark estimate right ' +
  'away. Reply STOP to opt out.';

// ─── Booking confirmation (replaces the kickoff when a time was booked) ─────
// Finds the estimate this call produced: the id capture_abandoned_call handed
// back, else the newest invoice from the last 10 minutes whose client_info
// phone matches (invoices has no phone column; it lives in client_info).
// Returns the confirmation text, or null for "send the kickoff instead" --
// no estimate, no gcal_date, or any lookup failure.
async function buildConfirmationSms(to, estimateId) {
  try {
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!key) return null;
    const headers = { apikey: key, Authorization: `Bearer ${key}` };
    const base = `${supabaseUrl()}/rest/v1`;
    const cols = 'id,client_name,client_id,client_info,job_address,gcal_date,created_at';
    let inv = null;
    if (estimateId) {
      const r = await fetch(`${base}/invoices?id=eq.${encodeURIComponent(estimateId)}&deleted_at=is.null&select=${cols}&limit=1`, { headers });
      if (r.ok) inv = (await r.json())?.[0] || null;
    }
    if (!inv) {
      const last10 = String(to || '').replace(/\D/g, '').slice(-10);
      if (last10.length < 10) return null;
      const since = new Date(Date.now() - 10 * 60e3).toISOString();
      const pat = encodeURIComponent('*' + last10.split('').join('*') + '*');
      const r = await fetch(
        `${base}/invoices?client_info->>phone=ilike.${pat}&created_at=gte.${encodeURIComponent(since)}`
        + `&deleted_at=is.null&select=${cols}&order=created_at.desc&limit=1`, { headers });
      if (r.ok) inv = (await r.json())?.[0] || null;
    }
    // gcal_date is local Hawaii wall-clock text, YYYY-MM-DDTHH:MM. Format it
    // from the text; never through a timezone-aware Date.
    const m = String(inv?.gcal_date || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (!m) return null;
    const [, y, mo, d, hh, mm] = m.map(Number);
    const day = new Date(Date.UTC(y, mo - 1, d)).toLocaleDateString('en-US',
      { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
    const time = `${hh % 12 || 12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`;

    const rawName = String(inv.client_name || inv.client_info?.name || '').trim();
    const first = /^missed call/i.test(rawName) ? '' : rawName.split(/\s+/)[0];
    const ja = inv.job_address;
    const addr = [ja?.line1, ja?.line3].map(x => String(x || '').trim()).filter(Boolean).join(', ')
      || String(inv.client_info?.address1 || '').trim();

    let email = String(inv.client_info?.email || '').trim();
    if (!email && inv.client_id) {
      const r = await fetch(`${base}/clients?id=eq.${encodeURIComponent(inv.client_id)}&select=email&limit=1`, { headers });
      if (r.ok) email = String((await r.json())?.[0]?.email || '').trim();
    }

    let body = `${first ? `Aloha ${first}!` : 'Aloha!'} You're scheduled with HI Grade Plumbing on ${day} at ${time}.`
      + (addr ? ` We'll see you at ${addr}.` : '') + ' Mahalo!';
    // One text: the confirmation plus whatever we still need from them.
    if (!addr) body += ' Could you reply with your service address?';
    if (!email) body += " Also, what's your email address?";
    return body + ' Reply STOP to opt out.';
  } catch (e) {
    console.error('[vapi-call-ended] confirmation lookup failed, using kickoff:', e.message || e);
    return null;
  }
}

// Who the caller is on file: { client, visit } where visit is their next
// booked visit (today onward, Hawaii) or null. Null when the number is not a
// client, or on any lookup failure, so the normal lead path still runs.
async function callerOnFile(phone) {
  try {
    const { client } = await matchClient({ phone });
    if (!client) return null;
    const [v] = await upcomingVisits(client.id);
    return { client: client.id, visit: v ? { doc: v.doc, start: v.start } : null };
  } catch (e) {
    console.error('[vapi-call-ended] caller lookup failed:', e.message || e);
    return null;
  }
}

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

// Vapi nests the payload differently across event shapes; check the documented
// spots rather than assuming one.
function extractDirection(p) {
  const m = p?.message || p || {};
  const type = m?.call?.type || p?.call?.type || null;
  const dir = m?.call?.direction || p?.call?.direction || null;
  return type === 'outboundPhoneCall' || dir === 'outbound' ? 'outbound' : 'inbound';
}

function extractCaller(p) {
  const m = p?.message || p || {};
  // Outbound: the customer is the party we dialled, always at call.customer.
  // Fallbacks below could land on our own number.
  if (extractDirection(p) === 'outbound') {
    const n = m?.call?.customer?.number || m?.customer?.number || p?.customer?.number;
    if (n) return n;
  }
  return (
    m?.customer?.number ||
    m?.call?.customer?.number ||
    p?.customer?.number ||
    m?.phoneNumber?.number ||
    null
  );
}

function extractCallId(p) {
  const m = p?.message || p || {};
  return m?.call?.id || m?.callId || p?.call?.id || null;
}

function extractType(p) {
  const m = p?.message || p || {};
  return m?.type || p?.type || null;
}

function extractTranscript(p) {
  const m = p?.message || p || {};
  return m?.artifact?.transcript || m?.transcript || m?.call?.transcript || null;
}

function extractSummary(p) {
  const m = p?.message || p || {};
  return m?.analysis?.summary || m?.summary || null;
}

// The caller's name, from the structured analysis on Lisa's assistant
// (analysisPlan.structuredDataPlan, field caller_name). Before 2026-10-27 the
// name was never passed to capture_abandoned_call, so every rescued lead was
// filed as 'Missed call - no name given' even after four minutes of spelling
// it out. Returns null rather than guessing: the SQL side keeps a known
// client's real name when none arrives.
function extractName(p) {
  const m = p?.message || p || {};
  const sd = m?.analysis?.structuredData || m?.call?.analysis?.structuredData;
  const n = typeof sd?.caller_name === 'string' ? sd.caller_name.trim() : '';
  if (!n || n.length > 80 || /^(unknown|not given|n\/a|none|null)$/i.test(n)) return null;
  return n;
}

// True when Lisa handed the caller to Jacob and the handoff was not cancelled.
// A cancelled or declined transfer returns the call to Lisa, who carries on and
// files the lead herself (result text seen so far: "Transfer cancelled."). The
// success result text has not been observed yet, so this keys on the tool call
// being present and not reporting cancellation, and errs towards the old label.
function extractTransferred(p) {
  const m = p?.message || p || {};
  const msgs = m?.artifact?.messages || m?.messages || m?.call?.messages || [];
  if (!Array.isArray(msgs)) return false;
  const attempted = msgs.some(x =>
    (x?.toolCalls || []).some(t => t?.function?.name === 'transferToJake'));
  if (!attempted) return false;
  const results = msgs.filter(x => x?.name === 'transferToJake' && x?.result != null);
  if (!results.length) return false;
  return !results.some(x => /cancel|fail|declin|no.?answer|busy|voicemail/i.test(String(x.result)));
}

function extractSeconds(p) {
  const m = p?.message || p || {};
  const started = m?.startedAt || m?.call?.startedAt;
  const ended   = m?.endedAt   || m?.call?.endedAt;
  if (started && ended) {
    const s = Math.round((new Date(ended) - new Date(started)) / 1000);
    if (Number.isFinite(s) && s > 0) return s;
  }
  const d = m?.durationSeconds ?? m?.call?.durationSeconds;
  return Number.isFinite(d) ? Math.round(d) : null;
}

// True when Lisa called createEstimate during the call.
function extractFiledEstimate(p) {
  return filedEstimate(p?.message || p || {});
}

// Decides from the transcript whether a call earns the drip. The decision
// itself is dripDecision() in _lib/call-followup.js, where it is tested. Until
// v1.96.3 "the customer said no" was a list of fifteen exact phrases here, and
// "not looking for a plumber, the call was a mistake" was not one of them
// (Winston, 2026-12-16: three texts after he said no). The reason is logged
// and returned in the response; sms_drip_queue only records why a row stopped.
function shouldQueueDrip(message) {
  return dripDecision(message);
}

// Same word count shouldQueueDrip() uses, as its own function so the lead gate
// below does not reach into the drip decision.
function customerWordCount(message) {
  const msgs = message?.artifact?.messages || [];
  const text = (Array.isArray(msgs) ? msgs : [])
    .filter(m => m?.role === 'user')
    .map(m => m.message || m.content || '')
    .join(' ');
  return text.split(/\s+/).filter(w => w.length > 1).length;
}

// No abandoned-call lead for a hang-up with nothing said: under 5 words and the
// customer ended the call. Voicemail and no-answer still file one (they tried
// to reach us). A call where Lisa filed an estimate is never skipped, so
// capture_abandoned_call can still link it for the recording.
function shouldSkipAbandonedLead(message) {
  const endedReason = message?.endedReason || message?.call?.endedReason || '';
  if (endedReason !== 'customer-ended-call') return false;
  if (extractFiledEstimate({ message })) return false;
  return customerWordCount(message) < 5;
}

// Phone Lisa files the address mid-call through the RPC, as heard (v1.78.0).
// Once the call ends it is looked up: a verified address replaces the heard
// one on the estimate (street, unit, city, zip in their own fields, and
// updated_at bumped so an open form cannot save the old one back), and the
// client gets it too when the client's address was that same heard text. One
// that did not check out is a Telegram for Jake. Never throws.
async function verifyCallAddress(estimateId) {
  try {
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!key || !estimateId) return null;
    const h = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
    const base = `${supabaseUrl()}/rest/v1`;
    const r = await fetch(`${base}/invoices?id=eq.${encodeURIComponent(estimateId)}&select=id,job_address,client_id,client_name`, { headers: h });
    const [inv] = r.ok ? await r.json() : [];
    const ja = inv?.job_address || {};
    if (!ja.line1) return null;
    const heard = [ja.line1, ja.line2, ja.city, ja.zip].filter(Boolean).join(', ');
    const v = await verifyAddress(heard);
    if (v.status === 'verified') {
      const job_address = { ...ja, line1: v.line1, line2: v.unit || ja.line2 || '', city: v.city || ja.city || '', state: 'HI', zip: v.zip || ja.zip || '' };
      await fetch(`${base}/invoices?id=eq.${encodeURIComponent(estimateId)}`, {
        method: 'PATCH', headers: { ...h, Prefer: 'return=minimal' },
        body: JSON.stringify({ job_address, updated_at: new Date().toISOString() }),
      });
      if (inv.client_id) {
        const cr = await fetch(`${base}/clients?id=eq.${inv.client_id}&select=address1`, { headers: h });
        const [c] = cr.ok ? await cr.json() : [];
        if (c && (!c.address1 || c.address1 === ja.line1)) {
          await fetch(`${base}/clients?id=eq.${inv.client_id}`, {
            method: 'PATCH', headers: { ...h, Prefer: 'return=minimal' },
            body: JSON.stringify(clientAddressFields({ line1: v.line1, line2: v.unit, city: v.city, zip: v.zip })),
          });
        }
      }
      return { status: 'verified', formatted: v.formatted };
    }
    if (v.status !== 'error') {
      await telegramNotify(`Phone lead ${estimateId}${inv.client_name ? ` (${inv.client_name})` : ''}: the address Lisa heard, "${heard}", is not on the map${v.suggestion ? `. Closest match: ${v.suggestion}` : ''}. Confirm it with the customer before anyone drives there.`);
    }
    return { status: v.status, reason: v.reason };
  } catch (e) {
    console.error('[vapi-call-ended] address check failed:', e.message || e);
    return null;
  }
}

// Outbound: the party we dialled, with the "there" fallback the drip texts use.
function extractCustomerName(p) {
  const m = p?.message || p || {};
  const n = m?.call?.customer?.name;
  return typeof n === 'string' && n.trim() && n.trim().length <= 80 ? n.trim() : 'there';
}

const DRIP_PHONE = '808-444-5450';
// `missed`: our call was never answered, so "sorry we got cut off" is wrong
// (the Yelp catch-up calls, 2026-11-10: six people who never picked up).
const dripMessages = (name, missed = false) => [
  missed
    ? `Aloha ${name}! This is Lisa from HI Grade Plumbing. We just tried to give you a call. If you still need help with your plumbing issue, just reply here or call ${DRIP_PHONE}. Mahalo! Reply STOP to opt out.`
    : `Aloha ${name}! This is Lisa from HI Grade Plumbing. Sorry we got cut off. If you still need help with your plumbing issue, just reply here or call ${DRIP_PHONE}. Mahalo! Reply STOP to opt out.`,
  `Hi ${name}, just checking in from HI Grade Plumbing. Plumbing problems can be stressful — we are here whenever you are ready. Reply here or call ${DRIP_PHONE}. Reply STOP to opt out.`,
  `Aloha ${name}, one last check-in from HI Grade Plumbing. If you still need a hand, reply or call ${DRIP_PHONE}. If you are all set, wishing you a great day! Reply STOP to opt out.`,
];

// The call_queue row this outbound call was dialled from (app chat, Telegram
// runner or the Yelp follow-up script), for its name and follow-up topic, and
// for the callback step, which repeats it at the time the customer asked for.
async function callQueueRow(callId) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key || !callId) return null;
  try {
    const r = await fetch(`${supabaseUrl()}/rest/v1/call_queue?vapi_call_id=eq.${encodeURIComponent(callId)}&select=id,phone,client_name,context,purpose,invoice_id,queued_by,approval&limit=1`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    const rows = r.ok ? await r.json().catch(() => []) : [];
    return rows?.[0] || null;
  } catch { return null; }
}

// Queues the given message indexes (1-3) at 0h / 24h / 48h. Returns null when
// a Vapi retry of the same report already started a drip for this call.
async function queueDrip({ to, callId, name, indexes, texts = null }) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('Server not configured');
  const headers = { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` };
  const table = `${supabaseUrl()}/rest/v1/sms_drip_queue`;

  if (callId) {
    const dup = await fetch(`${table}?call_id=eq.${encodeURIComponent(callId)}&select=id&limit=1`, { headers });
    const rows = dup.ok ? await dup.json().catch(() => []) : [];
    if (rows?.length) return null;
  }

  const msgs = texts || dripMessages(name);
  const now = Date.now();
  const at = i => new Date(now + (i - 1) * 24 * 3600e3).toISOString();
  const ins = await fetch(table, {
    method: 'POST', headers,
    body: JSON.stringify(indexes.map(i => ({
      phone: to, call_id: callId, message_index: i, message: msgs[i - 1], scheduled_at: at(i),
    }))),
  });
  if (!ins.ok) throw new Error(`queue insert ${ins.status}: ${(await ins.text()).slice(0, 200)}`);
  return { queued: indexes.length };
}

// The blacklisted client whose number matches `phone`, or null. Reads the
// (tiny) blacklisted set and compares the last 10 digits in JS, because stored
// numbers are free text ("808-555-1234") and PostgREST cannot normalise them.
// Fails open: on any error the call is handled as normal, since losing a real
// lead is worse than texting a blacklisted number.
async function findBlacklistedClient(phone) {
  try {
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const want = String(phone || '').replace(/\D/g, '').slice(-10);
    if (!key || want.length !== 10) return null;
    const r = await fetch(`${supabaseUrl()}/rest/v1/clients?blacklisted=eq.true&select=name,phone,mobile,blacklist_reason`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    if (!r.ok) return null;
    const rows = await r.json().catch(() => []);
    return (rows || []).find(c =>
      [c.phone, c.mobile].some(n => String(n || '').replace(/\D/g, '').slice(-10) === want)) || null;
  } catch (e) {
    console.error('[vapi-call-ended] blacklist lookup failed, continuing:', e.message || e);
    return null;
  }
}

// Outbound: message 1 now, messages 2 and 3 queued for 24h and 48h. With
// sms_outbound_enabled off, message 1 is skipped but 2 and 3 are still queued
// (the sender script re-checks the setting before each send).
async function startDrip({ to, callId, name, secret, missed = false, texts = null }) {
  const q = await queueDrip({ to, callId, name, indexes: [2, 3], texts });
  if (!q) return { skipped: 'drip already started for this call' };

  const enabled = String(await getSetting('sms_outbound_enabled') || 'false').toLowerCase() === 'true';
  if (!enabled) return { queued: 2, message1: 'skipped, sms_outbound_enabled is false' };

  const [m1] = texts || dripMessages(name, missed);
  const sent = await sendTwilioSms({ to, body: m1 });
  // Logged only after a successful handoff to Twilio.
  try {
    await rpc('log_client_message', {
      p_secret: secret, p_phone: to, p_direction: 'outbound', p_body: m1, p_call_id: callId,
    });
  } catch (e) {
    console.error('[vapi-call-ended] drip message 1 log failed:', e.message || e);
  }
  return { queued: 2, message1: 'sent', twilioSid: sent?.sid || null };
}

export default async function handler(req, res) {
  // The app asking for a call's recording, not Vapi. Lives on this route
  // because the project is at Vercel Hobby's 12-function cap; it is
  // authenticated by the admin's Supabase session, not the webhook secret.
  // See api/_lib/call-recording.js.
  if (req.method === 'GET') {
    const recording = new URL(fullUrl(req)).searchParams.get('recording');
    if (recording) return handleRecordingRequest(req, res, recording);
    return json(res, 405, { error: 'Method not allowed' });
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });

  let params;
  try {
    ({ params } = await readBody(req));
  } catch {
    return json(res, 400, { error: 'Invalid body' });
  }

  const expected = await webhookSecret();
  const provided =
    req.headers['x-webhook-secret'] ||
    req.headers['x-vapi-secret'] ||
    new URL(fullUrl(req)).searchParams.get('k');

  if (!secretMatches(provided, expected)) {
    console.warn('[vapi-call-ended] rejected: bad or missing secret');
    return json(res, 403, { error: 'forbidden' });
  }

  const eventType = extractType(params);
  // Vapi sends several event types to one URL. Only act on the final report.
  if (eventType && eventType !== 'end-of-call-report') {
    return json(res, 200, { ok: true, skipped: `ignored event type: ${eventType}` });
  }

  const to = extractCaller(params);
  const callId = extractCallId(params);
  const outbound = extractDirection(params) === 'outbound';

  if (!to) {
    console.warn('[vapi-call-ended] no caller number in payload');
    // Still keep the call id, so the recording is findable later.
    await recordCall({ callId, seconds: extractSeconds(params), direction: extractDirection(params), summary: extractSummary(params), transcript: extractTranscript(params) });
    return json(res, 200, { ok: true, skipped: 'no caller number in payload' });
  }

  // ─── Blacklisted client: do nothing but keep the call id ─────────────────
  // No lead capture, no kickoff or confirmation text, no drip. The app shows
  // Jake a warning on the client instead (migration 103).
  const blocked = await findBlacklistedClient(to);
  if (blocked) {
    console.log('[vapi-call-ended] Skipped: blacklisted client', { to, callId, client: blocked.name, reason: blocked.blacklist_reason || null });
    await recordCall({ callId, phone: to, seconds: extractSeconds(params), direction: extractDirection(params), summary: extractSummary(params), transcript: extractTranscript(params) });
    return json(res, 200, { ok: true, skipped: 'blacklisted client' });
  }

  // ─── They told Lisa no on this call (v1.96.3) ────────────────────────────
  // Hired someone else, cancelled, not interested, called by mistake
  // (_lib/said-no.js). Nothing automatic goes to them after this: follow-up
  // texts still queued from an earlier call stop here, and the branches below
  // send no kickoff and start no new ones. The call is still recorded and
  // mailed, and an inbound one still files its lead, so Jake can see it.
  const saidNoWords = callSaidNo(params?.message || params || {});
  if (saidNoWords) {
    console.log('[vapi-call-ended] customer said no, no follow-ups', { to, callId, said: saidNoWords });
    try { await stopDrip(to, 'customer_declined'); }
    catch (e) { console.error('[vapi-call-ended] stop drip failed:', e.message || e); }
    // Nor are they rung: a call back still waiting for them is cancelled.
    await cancelCallbacksOnNo({ phone: to, said: saidNoWords, notify: telegramNotify });
  }

  // ─── Safety net: never lose a caller who hung up ─────────────────────────
  // Lisa files the estimate at the END of the call, once she has everything,
  // which is what produces complete, correctly priced estimates. The cost is
  // that a hangup part-way through leaves no record at all. A live test on
  // 2026-08-25 ran 87 seconds and produced nothing: no estimate, no email, no
  // number to call back.
  //
  // capture_abandoned_call() no-ops when the call already filed a lead, so on
  // a normal completed call this does nothing. Runs before the SMS branch so
  // the lead is captured even while outbound texting is blocked by A2P.
  //
  // Never for an outbound call: we dialled the customer, so "no estimate was
  // filed" is expected and capturing would turn our own call into a fake
  // inbound lead and a duplicate estimate.
  // A caller who already has a visit on the books (today onward) is a booked
  // customer, not a lead: Marianne called on 2026-11-13 to confirm her 4:30 and
  // got a duplicate estimate (EST1213), the "send your address and photos"
  // kickoff and a queued drip. Link the call to the booked job and stop there.
  // The call record email still goes out; the return is just before the texts.
  const onFile = outbound ? null : await callerOnFile(to);
  const booked = onFile?.visit ? { ...onFile.visit, client: onFile.client } : null;
  if (booked) console.log('[vapi-call-ended] booked customer, no lead/kickoff/drip', { to, callId, doc: booked.doc });

  let rescued = booked ? { estimate_id: booked.doc, booked: true } : null;
  const skipLead = !outbound && !booked && shouldSkipAbandonedLead(params?.message || params || {});
  if (skipLead) console.log('[vapi-call-ended] Skipped lead: no engagement', { to, callId });
  if (!outbound && !skipLead && !booked) try {
    rescued = await rpc('capture_abandoned_call', {
      p_secret: expected,
      p_caller_id: to,
      p_call_id: callId,
      p_transcript: extractTranscript(params),
      p_summary: extractSummary(params),
      // No name on the call: use one the customer gave on Yelp or a queued call.
      p_name: extractName(params) || await knownNameForPhone(to),
      p_transferred: extractTransferred(params),
    });
    if (rescued?.created) {
      console.log('[vapi-call-ended] abandoned call captured', {
        to, estimate: rescued.estimate_id,
      });
    }
  } catch (e) {
    console.error('[vapi-call-ended] abandoned-call capture failed:', e.message || e);
  }

  if (rescued?.estimate_id && !booked) {
    const addr = await verifyCallAddress(rescued.estimate_id);
    if (addr) console.log('[vapi-call-ended] address check', rescued.estimate_id, addr.status);
    await fixFiledAddress(rescued.estimate_id);
  }

  // Link the call to its estimate so the app can play the recording on it.
  // capture_abandoned_call returns estimate_id whether it filed one or found
  // the one Lisa filed during the call (migration 067).
  await recordCall({
    callId,
    invoiceId: rescued?.estimate_id || null,
    phone: to,
    seconds: extractSeconds(params),
    direction: extractDirection(params),
    summary: extractSummary(params), transcript: extractTranscript(params),
  });

  // ─── A callback owed after this call (v1.96.4, v1.96.5) ──────────────────
  // "Bad time, call me back at 2" (Judy, 2026-12-16: nothing recorded it and
  // no call was made). Lisa makes every call back herself, whoever rang whom,
  // and Jake gets one Telegram (his rule, 2026-12-18). Decided and recorded in
  // _lib/callback-queue.js. A no outranks it: nobody who declined is rung
  // again. Runs before the booked-customer return, since a booked customer can
  // be promised a call too.
  let queuedRow;
  const getQueueRow = async () => (queuedRow !== undefined ? queuedRow : (queuedRow = await callQueueRow(callId)));
  const callback = saidNoWords ? null : await fileCallback({
    message: params?.message || params || {},
    phone: to, callId, outbound,
    getQueueRow,
    getName: async () => extractName(params) || await knownNameForPhone(to),
    estimateId: rescued?.estimate_id || null,
    notify: telegramNotify,
  });
  if (callback) console.log('[vapi-call-ended] callback', { to, callId, ...callback });

  // ─── Call archive email ──────────────────────────────────────────────────
  // Vapi keeps the recording and transcript on its own servers and nothing
  // linked them to the business. This mails the transcript after every call so
  // it is searchable in Gmail, readable on a phone, and reachable by the AIOS
  // assistant through the Gmail connection.
  //
  // The audio link goes to the Vapi dashboard rather than the raw recordingUrl:
  // recordings sit on Cloudflare R2 behind authentication, and fetching that
  // URL directly returns an Authorization error, so mailing it would ship a
  // dead link.
  try {
    const transcript = extractTranscript(params);
    const secs = extractSeconds(params);
    const recipients = String(await getSetting('lead_notify_to') || '')
      .split(',').map(s => s.trim()).filter(Boolean);

    if (recipients.length) {
      const len = secs ? ` (${Math.floor(secs / 60)}m ${String(secs % 60).padStart(2, '0')}s)` : '';
      await fetch(`${APP_URL}/api/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: recipients,
          bccAdmin: false,
          template: 'call',
          subject: `Call record: ${to}${len}`,
          clientName: 'Caller',
          leadPhone: to,
          invoiceId: rescued?.estimate_id || null,
          transcript,
          summary: extractSummary(params),
          callId,
          callSeconds: secs,
          callUrl: callId ? `https://dashboard.vapi.ai/calls/${callId}` : null,
          // Opens the app's own player (?call=<id>), signed in as Jake.
          listenUrl: callId ? `${APP_URL}/?call=${encodeURIComponent(callId)}` : null,
        }),
      });
    }
  } catch (e) {
    // Never let the archive email affect the call outcome.
    console.error('[vapi-call-ended] call archive email failed:', e.message || e);
  }

  if (booked) return json(res, 200, { ok: true, skipped: 'caller has a booked visit', visit: booked });

  // The kickoff text is for new inbound leads only. An outbound call that
  // filed no estimate gets the 3-message drip instead.
  if (outbound) {
    const message = params?.message || params || {};
    const decision = shouldQueueDrip(message);
    // v1.91.0: what really happened on the call, read from the transcript as
    // well as Vapi's reason. A voicemail greeting used to count as the
    // customer talking, and Jay got "Sorry we got cut off" (2026-12-07).
    const outcome = callOutcome(message);
    // A no outranks a voicemail-looking outcome: they must not be texted.
    const blocked = decision.reason === 'estimate_filed' || decision.reason === 'customer_declined';
    const drip = !blocked && (decision.drip || outcome === 'voicemail' || outcome === 'no_answer');
    console.log('[vapi-call-ended] drip decision', { to, callId, drip, reason: decision.reason, outcome });
    // Lisa is calling them back at the time they asked for. The follow-up
    // texts ("when you're ready, reply here") would land before that call and
    // read as if nobody heard them. The callback call makes its own decision
    // when it ends.
    if (callback?.scheduled) {
      return json(res, 200, { ok: true, skipped: 'callback scheduled: no follow-up texts', callback, outcome });
    }
    if (!drip) {
      return json(res, 200, { ok: true, skipped: `outbound call: no drip (${decision.reason})`, outcome });
    }
    try {
      const queued = await getQueueRow();
      const name = queued?.client_name || extractCustomerName(params);
      const texts = followUpTexts({ name, topic: topicFromContext(queued?.context), outcome });
      const sent = await startDrip({ to, callId, name, secret: expected, texts });
      return json(res, 200, { ok: true, drip: sent, drip_reason: decision.reason, outcome });
    } catch (e) {
      console.error('[vapi-call-ended] drip failed:', e.message || e);
      // 200 on purpose, same reason as below: a Vapi retry would re-send.
      return json(res, 200, { ok: false, error: String(e.message || e) });
    }
  }

  // Inbound: the kickoff text is drip message 1. When it went out, only
  // messages 2 and 3 are queued; when it did not, all three are. Never throws.
  let kickoffSent = false;
  const inboundDrip = async () => {
    if (onFile) return { queued: 0, reason: 'caller is an existing client' };
    // Lisa is calling them back. That call decides its own follow-up texts.
    if (callback?.scheduled) return { queued: 0, reason: 'callback_scheduled' };
    const decision = shouldQueueDrip(params?.message || params || {});
    console.log('[vapi-call-ended] inbound drip decision', { to, callId, drip: decision.drip, reason: decision.reason });
    if (!decision.drip) return { queued: 0, reason: decision.reason };
    try {
      const q = await queueDrip({
        to, callId, name: extractCustomerName(params),
        indexes: kickoffSent ? [2, 3] : [1, 2, 3],
      });
      return q ? { ...q, reason: decision.reason } : { skipped: 'drip already started for this call' };
    } catch (e) {
      console.error('[vapi-call-ended] inbound drip failed:', e.message || e);
      return { error: String(e.message || e) };
    }
  };

  const enabled = String(await getSetting('sms_outbound_enabled') || 'false').toLowerCase() === 'true';
  if (!enabled) {
    console.log('[vapi-call-ended] send skipped, sms_outbound_enabled is false', { to, callId });
    return json(res, 200, {
      ok: true,
      skipped: 'sms_outbound_enabled is false (A2P 10DLC not registered)',
      wouldHaveSentTo: to,
      leadCapture: rescued,
      drip: await inboundDrip(),
    });
  }

  try {
    // Path A: a time was booked, so confirm it instead of the generic kickoff.
    // Paths B and C (no estimate, or an estimate with no time) fall through to
    // the kickoff unchanged.
    const confirmation = await buildConfirmationSms(to, rescued?.estimate_id);
    if (confirmation) {
      // Bodies vary, so alreadySentMessage() cannot catch a Vapi retry; any
      // outbound text in the last 5 minutes means this report already ran.
      if (await recentOutboundSms(to, 5)) {
        console.log('[vapi-call-ended] outbound text sent in last 5 min, skipping confirmation', { to, callId });
        return json(res, 200, { ok: true, skipped: 'outbound text already sent in last 5 minutes' });
      }
      const sentC = await sendTwilioSms({ to, body: confirmation });
      const loggedC = await rpc('log_client_message', {
        p_secret: expected, p_phone: to, p_direction: 'outbound', p_body: confirmation, p_call_id: callId,
      });
      if (rescued?.estimate_id) {
        try { await recordSmsSnapshot(rescued.estimate_id, to, 'Appointment confirmation text after call'); }
        catch (e) { console.error('[vapi-call-ended] sms_sent snapshot failed:', e.message || e); }
      }
      // No drip: its "sorry we got cut off" copy is wrong for a booked job.
      return json(res, 200, {
        ok: true, path: 'confirmation',
        twilioSid: sentC?.sid || null, twilioStatus: sentC?.status || null,
        matchedClient: loggedC?.client_name || null,
      });
    }
    // A caller who said no gets no "send your address and photos" either.
    if (saidNoWords) {
      return json(res, 200, { ok: true, skipped: 'caller said they do not need us: no kickoff, no drip', said: saidNoWords });
    }
    // The kickoff and drip are templates for a stranger ("send your address
    // and photos", "sorry we got cut off"). A customer already on file has a
    // history Lisa reads when they text, and Jake gets the call email, so they
    // get neither (Jake, 2026-11-14: no more blind messages to customers).
    if (onFile) {
      console.log('[vapi-call-ended] caller on file, no kickoff or drip', { to, callId, client: onFile.client });
      return json(res, 200, { ok: true, skipped: 'caller is an existing client' });
    }
    if (await alreadySentMessage(to, KICKOFF)) {
      console.log('[vapi-call-ended] kickoff already sent, skipping', { to, callId });
      kickoffSent = true;
      return json(res, 200, { ok: true, skipped: 'kickoff already sent to this number', drip: await inboundDrip() });
    }
    const sent = await sendTwilioSms({ to, body: KICKOFF });
    kickoffSent = true;
    // Log only after a successful handoff to Twilio. Logging on intent would
    // put rows in the thread for messages that never went anywhere.
    const logged = await rpc('log_client_message', {
      p_secret: expected,
      p_phone: to,
      p_direction: 'outbound',
      p_body: KICKOFF,
      p_call_id: callId,
    });
    if (rescued?.estimate_id) {
      try { await recordSmsSnapshot(rescued.estimate_id, to, 'Kickoff text after call'); }
      catch (e) { console.error('[vapi-call-ended] sms_sent snapshot failed:', e.message || e); }
    }
    return json(res, 200, {
      ok: true,
      twilioSid: sent?.sid || null,
      twilioStatus: sent?.status || null,
      matchedClient: logged?.client_name || null,
      drip: await inboundDrip(),
    });
  } catch (e) {
    console.error('[vapi-call-ended] send/log failed:', e.message || e);
    // 200 on purpose: a non-2xx makes Vapi retry the report, and a retry would
    // re-send the SMS to the customer.
    return json(res, 200, { ok: false, error: String(e.message || e), drip: await inboundDrip() });
  }
}
