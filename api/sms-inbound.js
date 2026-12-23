// /api/sms-inbound
// Twilio's inbound-SMS webhook. Point the number's Messaging webhook here.
//
// This is the half of the SMS system that works TODAY. A2P 10DLC blocks
// application-to-person OUTBOUND messages to US numbers; a customer texting
// the business number is person-to-application and is not blocked. So Lisa
// can ask callers to text their service address and photos, and those land
// here even though we cannot text them first yet.
//
// Security: Twilio signs every request with X-Twilio-Signature, an HMAC-SHA1
// over the URL plus sorted params. Validated when TWILIO_AUTH_TOKEN is set.
// Without that, anyone who guessed this URL could inject fake customer
// messages into the client record, so an unsigned request is only accepted
// when a ?k=<secret> matching SMS_WEBHOOK_SECRET is present as a fallback.
//
// Responds with empty TwiML: Twilio requires a 200 with valid XML, and an
// empty <Response/> means "no auto-reply from TwiML". The reply, when there is
// one, goes out through the Twilio API instead so it can be logged in the
// thread and so a delivery failure is visible.
//
// A2P 10DLC cleared, so outbound works now and the comment that used to sit
// here (saying a reply "would be dropped by carriers anyway") is out of date.
// settings.sms_outbound_enabled is 'true' as of 2026-10-27.
//
// POST with `Authorization: Bearer <admin session>` and no Twilio signature is
// the Messages tab's reply box: `{ to, body }` sends one text and logs it. Same
// reason it lives here: the 12-function cap. The AI chat's send_sms uses the same
// call. The same send also accepts the webhook secret as the Bearer token (Lani
// on Telegram) and an optional invoice_id for an sms_sent snapshot. Its place_call sends `{ op: 'place_call', phone, name, about, context }`
// and queues an outbound call (see appPlaceCall). `{ op: 'ivr_checkin', action, tracking }`
// dials the contractor's check-in robot line at once (see _lib/ivr-checkin.js).
//
// GET ?preview=<phone>&k=<secret> returns what Lisa WOULD reply to that
// thread, without sending anything. That is how a change to her prompt gets
// checked before a customer sees it. It lives on this route because the
// project is at Vercel Hobby's 12-function cap.

import { hawaiiLocalToDate, hawaiiLabel } from './_lib/call-followup.js';
import {
  rpc, readBody, fullUrl, webhookSecret, secretMatches, validateTwilioSignature, twilioAuthToken,
  rehostTwilioMedia, getSetting, sendTwilioSms, supabaseUrl, stopDrip,
} from './_lib/sms.js';
import { randomBytes } from 'node:crypto';
import { telegramNotify } from './_lib/convert-estimate.js';
import { requireAdmin } from './_lib/call-recording.js';
import { autoReply, draftReply } from './_lib/sms-agent.js';
import { handleInfoReply } from './_lib/sms-reply-capture.js';
import { handleChangeOrderReply, sendChangeOrder, previewChangeOrder } from './_lib/change-order.js';
import { proposeInBackground } from './_lib/lead-estimate.js';
import { draftYelpReply, logYelpBusinessMessage, setYelpPhone, generateYelpBump, sendYelpMessage } from './_lib/yelp-agent.js';
import { yelpFollowUpStopped } from './_lib/yelp-followup-stop.js';
import { cancelCallbacksOnNo, cancelCallbacksOnYelpNo } from './_lib/callback-queue.js';
import { placeCheckinCall } from './_lib/ivr-checkin.js';
import { sendPaidReceipt } from './_lib/receipt.js';
import { lisaMoveVisit } from './_lib/visit-move.js';
import { MOVE_HOURS_LINE } from './_lib/visit-hours.js';
import { matchClient, upcomingVisits, speakVisit, openSlots } from './_lib/yelp-booking.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };

// Same origin this route is served from; hardcoded so a Twilio retry hitting a
// preview deployment still mails through production.
const APP_URL = process.env.APP_URL || 'https://higrade-invoicing.vercel.app';

function twiml(res, status = 200) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/xml');
  res.end('<?xml version="1.0" encoding="UTF-8"?><Response/>');
}

function deny(res, reason) {
  console.warn('[sms-inbound] rejected:', reason);
  res.statusCode = 403;
  res.setHeader('Content-Type', 'text/plain');
  res.end('forbidden');
}

function jsonOut(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(obj));
}

function toE164(raw) {
  const s = String(raw || '').trim();
  const d = s.replace(/\D/g, '');
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith('1')) return `+${d}`;
  return s.startsWith('+') && d.length >= 11 ? `+${d}` : '';
}

// `op: 'place_call'` from the AI chat: file one row in call_queue, the same row
// scripts/outbound_call.py queue writes. Nothing dials here. The runner
// (`outbound_call.py run --live`) only dials a queued row that is due, inside
// calling hours, with settings.outbound_calls_enabled on, and after Jake's
// APPROVE on Telegram, which the runner itself requests at dial time. The
// message sent from here is a heads-up only: it must NOT stamp approval_asked_at
// or ask for a reply, or the runner would see an approval "already pending" and
// refuse to dial.
const APPROVE_BASE = 'https://higrade-invoicing.vercel.app';

async function appPlaceCall(res, user, params) {
  const phone = toE164(params.phone);
  const about = String(params.about || '').trim();
  if (!phone) return jsonOut(res, 400, { error: 'phone must be a US number' });
  if (!about) return jsonOut(res, 400, { error: 'about (the reason for the call) is required' });
  if (about.length > 600) return jsonOut(res, 400, { error: 'about is too long' });
  const name = String(params.name || '').trim() || null;
  const context = String(params.context || '').trim().slice(0, 1000) || null;
  const invoiceId = String(params.invoice_id || '').trim() || null;
  // v1.91.0: "call him tomorrow morning" is a time, not "now". Hawaii wall
  // clock YYYY-MM-DDTHH:MM; the runner dials it once it is due.
  let scheduledFor = null;
  if (params.when) {
    const d = hawaiiLocalToDate(params.when);
    if (!d) return jsonOut(res, 400, { error: 'when must be YYYY-MM-DDTHH:MM Hawaii time' });
    if (d.getTime() > Date.now() + 60e3) scheduledFor = d.toISOString();
  }

  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return jsonOut(res, 500, { error: 'Server not configured' });
  const headers = { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` };
  const base = `${supabaseUrl()}/rest/v1/call_queue`;

  // A model retry must not queue the same call twice.
  const dup = await fetch(
    `${base}?phone=eq.${encodeURIComponent(phone)}&status=in.(queued,calling)&purpose=eq.${encodeURIComponent(about)}&select=id,approval_token&limit=1`,
    { headers });
  const dupRows = dup.ok ? await dup.json().catch(() => []) : [];
  let id = dupRows?.[0]?.id || null;
  let duplicate = !!id;
  let token = dupRows?.[0]?.approval_token || null;
  if (!id) {
    // The approval link's credential (migration 107): 96 random bits.
    token = randomBytes(12).toString('base64url');
    const ins = await fetch(base, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({
        phone, client_name: name, purpose: about, context, invoice_id: invoiceId,
        ...(scheduledFor ? { scheduled_for: scheduledFor } : {}),
        queued_by: `app chat (${user.email || user.id})`, approval_token: token,
      }),
    });
    const rows = await ins.json().catch(() => null);
    if (!ins.ok || !rows?.[0]?.id) {
      return jsonOut(res, 502, { error: `Could not queue the call: ${JSON.stringify(rows).slice(0, 200)}` });
    }
    id = rows[0].id;
  }

  const callsOn = String(await getSetting('outbound_calls_enabled') || 'false').toLowerCase() === 'true';
  const approvalLink = token ? `${APPROVE_BASE}/approve-call?token=${token}` : null;
  return jsonOut(res, 200, { ok: true, id, callId: id, approvalLink, phone, duplicate, outbound_calls_enabled: callsOn });
}

// `op: 'cancel_call'` from the AI chat: call off a queued call before it dials.
//
// v1.99.0. Until this existed Lisa could place a call and had no way to take
// one back. On 2026-12-23 she queued a call Jake never asked for and then told
// him to "ask Lani to delete the queued call", which is not something he should
// have to do at 1 AM from his phone.
//
// Only a row that has not gone out can be called off. 'calling' means Vapi
// already has it and the customer's phone may be ringing this second, so that
// is refused out loud instead of reporting a success that changed nothing: the
// conditional filter matches no row and we read the row back to say which
// state it is really in. An UPDATE that matches nothing is not an error in
// PostgREST, so without that read this would always look like it worked.
async function appCancelCall(res, user, params) {
  const id = Number(params.call_id);
  if (!Number.isInteger(id) || id <= 0) return jsonOut(res, 400, { error: 'call_id must be the queue number' });
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return jsonOut(res, 500, { error: 'Server not configured' });
  const headers = { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` };
  const base = `${supabaseUrl()}/rest/v1/call_queue`;
  const who = user?.email || user?.id || 'app chat';
  const why = String(params.reason || '').trim().slice(0, 200);

  const upd = await fetch(`${base}?id=eq.${id}&status=in.(queued,suggested)`, {
    method: 'PATCH',
    headers: { ...headers, Prefer: 'return=representation' },
    body: JSON.stringify({
      status: 'cancelled',
      approval: 'denied',
      outcome: `Cancelled by ${who}${why ? `: ${why}` : ''}`.slice(0, 900),
    }),
  });
  if (!upd.ok) return jsonOut(res, 502, { error: `Could not cancel the call (${upd.status})` });
  const rows = await upd.json().catch(() => []);
  if (rows?.length) {
    return jsonOut(res, 200, { ok: true, cancelled: true, id, phone: rows[0].phone, name: rows[0].client_name });
  }

  const cur = await fetch(`${base}?id=eq.${id}&select=id,status,phone,client_name&limit=1`, { headers });
  const row = cur.ok ? (await cur.json().catch(() => []))?.[0] : null;
  if (!row) return jsonOut(res, 404, { ok: false, cancelled: false, error: `There is no call #${id}.` });
  return jsonOut(res, 409, {
    ok: false, cancelled: false, id, status: row.status,
    error: row.status === 'calling'
      ? `Call #${id} is already dialing. It is too late to call it off.`
      : `Call #${id} is already ${row.status}, so there is nothing to cancel.`,
  });
}

// `op: 'list_calls'` — what is waiting to dial, so Lisa can name a call before
// cancelling it. call_queue is service-role only (migration 068), so the chat
// cannot reach it with Jake's own token the way query_database reaches invoices.
async function appListCalls(res, params) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return jsonOut(res, 500, { error: 'Server not configured' });
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const limit = Math.min(Math.max(Number(params.limit) || 20, 1), 50);
  const r = await fetch(
    `${supabaseUrl()}/rest/v1/call_queue?status=in.(queued,suggested,calling)`
    + `&select=id,phone,client_name,purpose,status,approval,scheduled_for,queued_by`
    + `&order=scheduled_for.asc&limit=${limit}`,
    { headers },
  );
  if (!r.ok) return jsonOut(res, 502, { error: `Could not read the call queue (${r.status})` });
  return jsonOut(res, 200, { ok: true, calls: (await r.json().catch(() => [])) || [] });
}

// `op: 'schedule_sms'` — a text Jake has approved now, sent later.
//
// v1.99.0. "Send it out at 8am" used to be dropped on the floor. send_sms
// carries no time, so Lisa drafted the text, said nothing about the 8am, and
// the draft sat in the chat waiting for a tap that was supposed to happen
// while Jake was asleep.
//
// kind 'scheduled' (migration 137) is the part that matters: a follow-up drip
// stops the moment the customer replies, but a receipt link Jake asked for at
// 8 must still go out if they texted "thanks" at 7. stopDrip() only clears
// kind 'drip'.
//
// AI-OS scripts/sms_drip.py is the sender and it ticks hourly on the hour, so
// a time is rounded UP to the next tick and the REAL send time is returned.
// Asking for 8:00 sends at 8:00. Asking for 8:30 sends at 9:00 and says 9:00,
// rather than letting Jake believe it went out at 8:30.
const DRIP_TICK_MS = 3600e3;

async function appScheduleSms(res, user, params) {
  const to = toE164(params.to || params.phone);
  const body = String(params.body || params.message || '').trim();
  if (!to) return jsonOut(res, 400, { error: 'phone must be a US number' });
  if (!body) return jsonOut(res, 400, { error: 'the message is empty' });
  if (body.length > 1500) return jsonOut(res, 400, { error: 'message too long' });

  const asked = hawaiiLocalToDate(String(params.when || ''));
  if (!asked) return jsonOut(res, 400, { error: 'when must be YYYY-MM-DDTHH:MM Hawaii time' });
  if (asked.getTime() < Date.now() - 60e3) {
    return jsonOut(res, 400, { error: 'that time has already passed' });
  }
  // Up to the next tick the runner will actually wake on.
  const sendAt = new Date(Math.ceil(asked.getTime() / DRIP_TICK_MS) * DRIP_TICK_MS);

  if (String(await getSetting('sms_outbound_enabled') || 'false').toLowerCase() !== 'true') {
    return jsonOut(res, 409, { error: 'Outbound texting is switched off (sms_outbound_enabled).' });
  }

  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return jsonOut(res, 500, { error: 'Server not configured' });
  const headers = { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` };
  const ins = await fetch(`${supabaseUrl()}/rest/v1/sms_drip_queue`, {
    method: 'POST',
    headers: { ...headers, Prefer: 'return=representation' },
    body: JSON.stringify({
      phone: to, message: body, scheduled_at: sendAt.toISOString(),
      kind: 'scheduled', scheduled_by: String(user?.email || user?.id || 'app chat').slice(0, 120),
      invoice_id: String(params.invoice_id || '').trim() || null,
    }),
  });
  const rows = await ins.json().catch(() => null);
  if (!ins.ok || !rows?.[0]?.id) {
    return jsonOut(res, 502, { error: `Could not schedule the text: ${JSON.stringify(rows).slice(0, 200)}` });
  }
  return jsonOut(res, 200, {
    ok: true, id: rows[0].id, phone: to,
    scheduledFor: sendAt.toISOString(),
    scheduledLabel: hawaiiLabel(sendAt),
    rounded: sendAt.getTime() !== asked.getTime(),
  });
}

async function recordSmsSnapshot(invoiceId, to, note) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('Server not configured');
  const headers = { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` };
  const base = `${supabaseUrl()}/rest/v1`;
  const id = encodeURIComponent(invoiceId);
  const inv = await fetch(`${base}/invoices?id=eq.${id}&select=*&limit=1`, { headers }).then(r => r.json());
  if (!inv?.[0]) throw new Error(`invoice ${invoiceId} not found`);
  const last = await fetch(
    `${base}/invoice_versions?invoice_id=eq.${id}&select=version_number&order=version_number.desc&limit=1`,
    { headers }).then(r => r.json());
  const version = (last?.[0]?.version_number || 0) + 1;
  const ins = await fetch(`${base}/invoice_versions`, {
    method: 'POST', headers,
    body: JSON.stringify({
      invoice_id: invoiceId, version_number: version, snapshot: inv[0],
      sent_to: to, note, event_type: 'sms_sent', triggered_by_name: 'Lani', triggered_by_tier: 'admin',
    }),
  });
  if (!ins.ok) throw new Error(`insert ${ins.status}: ${(await ins.text()).slice(0, 200)}`);
  return version;
}

// Admin-only (session, or the webhook secret for texts). The sms_outbound_enabled gate applies here too, so the reply box
// cannot send while Jake has outbound switched off.
async function appSend(req, res) {
  try {
    // Two ways in: an admin session, or the webhook secret as the Bearer token
    // (Lani on Telegram; same pattern as gcal.js's delete op). The secret path
    // sends texts only: place_call stays session-only.
    const user = await requireAdmin(req);
    let viaSecret = false;
    if (!user) {
      const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      viaSecret = secretMatches(bearer, await webhookSecret());
      if (!viaSecret) return jsonOut(res, 403, { error: 'admin only' });
    }
    const { params } = await readBody(req);
    // Zapier's Yelp steps may name these yelp_lead_id / content (v1.72.5).
    if (/^yelp_/.test(params.op || '')) {
      if (params.lead_id == null && params.yelp_lead_id != null) params.lead_id = params.yelp_lead_id;
      if (params.message == null && params.content != null) params.message = params.content;
    }
    // Ballpark for a lead filed outside this route (the Yelp script). Secret or
    // session. Queues the work and answers; the proposal itself is gated by
    // proposeLeadEstimate (lead_channel, address, description, not yet asked).
    if (params.op === 'propose_estimate') {
      const invoiceId = String(params.invoice_id || '').trim();
      if (!invoiceId) return jsonOut(res, 400, { error: 'invoice_id is required' });
      await proposeInBackground({ invoiceId, problem: String(params.description || '') });
      return jsonOut(res, 200, { ok: true, queued: true });
    }
    // Lisa's draft for one Yelp message, called by the Zapier Yelp Leads Zap
    // (secret or session). Returns { should_send, reply }; the Zap posts it.
    // Sends nothing itself. See ./_lib/yelp-agent.js.
    if (params.op === 'yelp_reply') {
      // A no written on Yelp cancels a call back Lisa was set to make (v1.96.5).
      await cancelCallbacksOnYelpNo({ leadId: params.lead_id, text: params.message, notify: telegramNotify });
      const r = await draftYelpReply(params);
      if (r && typeof r.reply === 'string') r.content = r.reply; // same text under Zapier's name
      return jsonOut(res, r.ok ? 200 : (r.error && /required/.test(r.error) ? 400 : 502), r);
    }
    // A message the business posted on Yelp (Zapier "New Business Message"):
    // recorded so Lisa sees Jake's own replies too. Sends nothing.
    if (params.op === 'yelp_log') {
      const r = await logYelpBusinessMessage(params);
      return jsonOut(res, r.ok ? 200 : 400, r);
    }
    // Lisa's 2-minute follow-up for a Yelp lead who has not answered (AI-OS
    // scripts/yelp_followup.py). Secret only. Drafts; the caller posts it.
    // Jake's own Yelp message from the app (Yelp tab reply box, or the AI
    // chat's Send on Yelp card). Session only: the secret cannot send on Yelp.
    if (params.op === 'yelp_send') {
      if (!user) return jsonOut(res, 403, { error: 'admin only' });
      const r = await sendYelpMessage(params);
      return jsonOut(res, r.ok ? 200 : r.status || 400, r);
    }
    if (params.op === 'yelp_phone') {
      if (!viaSecret) return jsonOut(res, 403, { error: 'secret required' });
      return jsonOut(res, 200, await setYelpPhone(params));
    }
    if (params.op === 'yelp_bump') {
      if (!viaSecret) return jsonOut(res, 403, { error: 'secret required' });
      // A customer who said no gets no nudge and no call (v1.96.3). Asked
      // before anything is drafted; { skip } carries no reply to post.
      const stopped = await yelpFollowUpStopped(params.lead_id);
      if (stopped) return jsonOut(res, 200, { ok: true, ...stopped });
      const result = await generateYelpBump(params.lead_id);
      if (!result) return jsonOut(res, 404, { error: 'thread not found or no reply yet' });
      return jsonOut(res, 200, { ok: true, ...result, ...(typeof result.reply === 'string' ? { content: result.reply } : {}) });
    }
    // Phone Lisa moves a booked visit herself, same as text (Vapi tool
    // rescheduleAppointment, webhook secret only). The caller is found from
    // caller ID, never from a name, so a call can only move its own visits.
    if (params.op === 'phone_move_visit') {
      if (!viaSecret) return jsonOut(res, 403, { error: 'secret required' });
      return jsonOut(res, 200, await phoneMoveVisit(params));
    }
    // Paid-in-full receipt by email and text, once (./_lib/receipt.js). The app
    // calls it after a save with a payment; stripe-webhook.js (edge) calls it
    // with the secret. It decides for itself whether anything is due.
    if (params.op === 'send_receipt') {
      const invoiceId = String(params.invoice_id || '').trim();
      if (!invoiceId) return jsonOut(res, 400, { error: 'invoice_id is required' });
      const r = await sendPaidReceipt(invoiceId, { source: String(params.source || (viaSecret ? 'secret' : 'app')) });
      return jsonOut(res, 200, { ok: true, ...r });
    }
    if (params.op === 'place_call') {
      if (!user) return jsonOut(res, 403, { error: 'admin only' });
      return await appPlaceCall(res, user, params);
    }
    // v1.99.0: the other half of placing a call. Session only, like place_call.
    if (params.op === 'cancel_call') {
      if (!user) return jsonOut(res, 403, { error: 'admin only' });
      return await appCancelCall(res, user, params);
    }
    if (params.op === 'list_calls') {
      if (!user) return jsonOut(res, 403, { error: 'admin only' });
      return await appListCalls(res, params);
    }
    // v1.99.0: a text Jake approved now and wants sent at a set time.
    if (params.op === 'schedule_sms') {
      if (!user) return jsonOut(res, 403, { error: 'admin only' });
      return await appScheduleSms(res, user, params);
    }
    // Contractor IVR check-in/out: dials at once (see ./_lib/ivr-checkin.js). Session only.
    if (params.op === 'ivr_checkin') {
      if (!user) return jsonOut(res, 403, { error: 'admin only' });
      const r = await placeCheckinCall(user, params);
      return jsonOut(res, r.status, r.body);
    }
    // The exact email and text a change order send would produce. Session only.
    if (params.op === 'preview_change_order') {
      if (!user) return jsonOut(res, 403, { error: 'admin only' });
      if (!params.change_order_id) return jsonOut(res, 400, { error: 'change_order_id is required' });
      const r = await previewChangeOrder({ id: String(params.change_order_id) });
      return jsonOut(res, r.ok ? 200 : 404, r);
    }
    // Email and/or text a change order's link to the customer (migration 111). Session only.
    if (params.op === 'send_change_order') {
      if (!user) return jsonOut(res, 403, { error: 'admin only' });
      const to = params.to ? (toE164(params.to) || String(params.to).trim()) : null;
      const email = params.email ? String(params.email).trim() : null;
      if (!params.change_order_id || (!to && !email)) return jsonOut(res, 400, { error: 'change_order_id and a phone or email are required' });
      const r = await sendChangeOrder({ id: String(params.change_order_id), to, email });
      return jsonOut(res, r.ok ? 200 : 409, r);
    }
    // The AI chat sends a bare 10-digit number; Twilio needs E.164. A value
    // already in E.164 (the reply box) passes through unchanged.
    const to = toE164(params.to) || String(params.to || '').trim();
    const body = String(params.body || '').trim();
    if (!to || !body) return jsonOut(res, 400, { error: 'to and body are required' });
    if (body.length > 1500) return jsonOut(res, 400, { error: 'message too long' });
    if (String(await getSetting('sms_outbound_enabled') || 'false').toLowerCase() !== 'true') {
      return jsonOut(res, 409, { error: 'Outbound texting is switched off (sms_outbound_enabled).' });
    }
    const sent = await sendTwilioSms({ to, body });
    // Logged after the send: the customer has it either way, and a failed log
    // is a missing bubble, not a lost message.
    let logged = null;
    try {
      logged = await rpc('log_client_message', {
        p_secret: await webhookSecret(), p_phone: to, p_direction: 'outbound',
        p_body: body, p_call_id: sent?.sid || null, p_media: null,
      });
    } catch (e) {
      console.error('[sms-inbound] logging app reply failed:', e.message || e);
    }
    // Optional: an sms_sent snapshot in that document's History. Same row shape
    // as db.recordInvoiceVersion; written with the service role since the secret
    // path has no user session. Failure here never undoes the send.
    let snapshot = null;
    const invoiceId = String(params.invoice_id || '').trim();
    if (invoiceId) {
      try { snapshot = await recordSmsSnapshot(invoiceId, to, viaSecret ? 'Text sent (Lani)' : 'Text sent'); }
      catch (e) { console.error('[sms-inbound] sms_sent snapshot failed:', e.message || e); }
    }
    return jsonOut(res, 200, { ok: true, sid: sent?.sid || null, message_id: logged?.message_id || null, snapshot });
  } catch (e) {
    console.error('[sms-inbound] app send failed:', e.message || e);
    return jsonOut(res, 500, { error: String(e.message || e) });
  }
}

// What phone Lisa hears back from rescheduleAppointment. Plain words, so she
// can say them; never a doc number.
async function phoneMoveVisit(params) {
  const phone = toE164(params.phone) || String(params.phone || '').trim();
  const newTime = String(params.new_time || params.p_new_time || '').trim().slice(0, 16);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(newTime)) return { ok: false, reason: 'bad_time', say: 'Ask which day and time they want.' };
  const m = await matchClient({ phone }).catch(() => null);
  if (!m?.client) return { ok: false, reason: 'no_account', say: 'You are not seeing an appointment under this number. Take a message.' };
  const visits = await upcomingVisits(m.client.id).catch(() => []);
  if (!visits.length) return { ok: false, reason: 'no_appointment', say: 'You are not seeing an appointment under this number. Take a message.' };
  const visitStart = String(params.visit_start || params.p_visit_start || '').slice(0, 16) || null;
  if (!visitStart && visits.length > 1) return { ok: false, reason: 'which_one', options: visits.map((v) => speakVisit(v.start)) };
  const r = await lisaMoveVisit({ clientId: m.client.id, visitStart, newTime, who: m.client.name || phone, phone, channel: 'phone' });
  if (r.status === 'moved' || r.status === 'unchanged') return { ok: true, moved_to: speakVisit(r.to), say: `It is done: their visit is now ${speakVisit(r.to)}. Tell them plainly.` };
  if (r.status === 'outside_hours') return { ok: false, reason: 'outside_hours', say: `${MOVE_HOURS_LINE} Ask for a time in that window.` };
  if (r.status === 'busy') {
    // Real open times to say out loud, that day first. "Offer the next open
    // time" with nothing to offer left her naming days herself (same gap as
    // text: Jay Okada, 2026-12-08).
    const open = (await openSlots({ prefer: [newTime.slice(0, 10)] }).catch(() => []))
      .filter((x) => x.start !== newTime).slice(0, 2).map((x) => x.spoken);
    return {
      ok: false, reason: 'busy',
      next_open: r.next?.label ? `${speakVisit(newTime.slice(0, 10))}, ${r.next.label}` : null,
      open_times: open,
      say: open.length
        ? `That time is taken. Offer these open times and no others: ${open.join(' or ')}.`
        : 'That time is taken. Ask what other day works. Do not name a day yourself: you have not seen the calendar.',
    };
  }
  if (r.status === 'check_failed') return { ok: false, reason: 'check_failed', say: 'You could not check the calendar. Ask what day and time window works and say the team will text to confirm.' };
  return { ok: false, reason: 'failed', say: `Say you are updating it to ${speakVisit(newTime)} and the team will text to confirm.` };
}

export default async function handler(req, res) {
  // Dry run: what would Lisa say to this thread? Sends nothing, writes nothing.
  if (req.method === 'GET') {
    const url = new URL(fullUrl(req));
    const phone = url.searchParams.get('preview');
    if (!phone) {
      res.statusCode = 405;
      return res.end('Method not allowed');
    }
    if (!secretMatches(url.searchParams.get('k'), await webhookSecret())) {
      return deny(res, 'preview without a valid ?k= secret');
    }
    try {
      const out = await draftReply({
        phone,
        clientName: url.searchParams.get('name') || null,
        hasOpenEstimate: url.searchParams.get('open') === '1',
      });
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ ok: true, phone, draft: out }, null, 1));
    } catch (e) {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ ok: false, error: String(e.message || e) }));
    }
  }

  if (req.method !== 'POST') {
    res.statusCode = 405;
    return res.end('Method not allowed');
  }

  // The app's reply box. A Twilio webhook never carries a Bearer token.
  if (!req.headers['x-twilio-signature'] && /^Bearer /i.test(req.headers.authorization || '')) {
    return appSend(req, res);
  }

  let params;
  try {
    ({ params } = await readBody(req));
  } catch (e) {
    console.error('[sms-inbound] body read failed:', e);
    return twiml(res); // never make Twilio retry over a parse problem
  }

  const authToken = await twilioAuthToken();
  const signature = req.headers['x-twilio-signature'];

  let authed = false;
  if (authToken && signature) {
    authed = validateTwilioSignature({
      signature, url: fullUrl(req), params, authToken,
    });
    if (!authed) return deny(res, 'bad twilio signature');
  } else {
    // Fallback for before TWILIO_AUTH_TOKEN is set in Vercel env.
    const url = new URL(fullUrl(req));
    authed = secretMatches(url.searchParams.get('k'), await webhookSecret());
    if (!authed) return deny(res, 'no signature and no valid ?k= secret');
    console.warn('[sms-inbound] accepted via ?k= fallback; set TWILIO_AUTH_TOKEN for signature validation');
  }

  const from = params.From || params.from || '';
  const body = params.Body || params.body || '';
  const sid  = params.MessageSid || params.SmsSid || null;

  // A photo with no caption is the single most likely thing a customer sends
  // after being asked to text a picture of the problem, so an empty body is
  // only grounds for ignoring the message when there is no media either.
  // Rejecting on body alone silently discarded exactly the messages this
  // whole flow exists to collect.
  const mediaCount = parseInt(params.NumMedia || '0', 10) || 0;

  if (!from || (!String(body).trim() && mediaCount === 0)) {
    console.warn('[sms-inbound] no From, and no body or media; ignoring');
    return twiml(res);
  }

  // A reply ends any pending drip follow-up (sms_drip_queue, migration 101).
  // Before everything else, and never fatal to the message itself.
  try { await stopDrip(from); }
  catch (e) { console.error('[sms-inbound] stop drip failed:', e.message || e); }
  // A text that says no (or STOP) also cancels a call back Lisa was set to
  // make to this number (v1.96.5). Never fatal, and it never throws.
  await cancelCallbacksOnNo({ phone: from, text: body, notify: telegramNotify });

  try {
    const secret = await webhookSecret();

    // Re-host any attachments before logging, so the stored row points at a URL
    // that will still work in six months.
    let media = [];
    try { media = await rehostTwilioMedia(params); }
    catch (e) { console.error('[sms-inbound] rehost threw:', e.message || e); }

    const result = await rpc('log_client_message', {
      p_secret: secret,
      p_phone: from,
      p_direction: 'inbound',
      p_body: String(body),
      p_call_id: sid,
      p_media: media.length ? media : null,
    });

    // Put texted photos on the job they belong to, not just in the thread.
    let attached = null;
    const goodMedia = media.filter(m => m.url && !m.failed);
    if (goodMedia.length && result?.client_id) {
      try {
        attached = await rpc('attach_media_to_recent_estimate', {
          p_secret: secret,
          p_client_id: result.client_id,
          p_media: goodMedia,
          p_caption: String(body).slice(0, 200) || null,
        });
      } catch (e) {
        console.error('[sms-inbound] attach to estimate failed:', e.message || e);
      }
    }

    // Tell Jake. Without this the message lands in a table nobody reads --
    // which is exactly what happened on 2026-09-07 when a customer texted
    // their address and it went nowhere anyone could see.
    try {
      const recipients = String(await getSetting('lead_notify_to') || '')
        .split(',').map(s => s.trim()).filter(Boolean);
      if (recipients.length) {
        await fetch(`${APP_URL}/api/send-email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to: recipients,
            bccAdmin: false,
            template: 'sms',
            subject: `Text from ${result?.client_name || from}`,
            clientName: result?.client_name || 'Unknown number',
            leadPhone: from,
            transcript: String(body),
            smsMedia: goodMedia,
            invoiceId: attached?.estimate_id || null,
          }),
        });
      }
    } catch (e) {
      console.error('[sms-inbound] alert email failed:', e.message || e);
    }

    // ─── Lisa answers ───────────────────────────────────────────────────
    // Last, deliberately. The message is already logged, the photo is already
    // on the job and Jake is already emailed, so a bad day for the model or
    // for Anthropic cannot cost us the message itself. Gated by
    // settings.sms_autoreply_enabled.
    // Twilio gets its answer now and Lisa answers in the background: she waits
    // out a burst of texts first (BURST_WAIT_MS in sms-agent), which with the
    // model call would pass Twilio's 15 second webhook limit.
    const lisa = (async () => {
      let replied = 'not attempted';
      // A reply to our own "what's your service address / email?" text is handled
      // first; anything that does not match falls through to the agent.
      let captured = null;
      // A YES to a change order we texted approves it (api/_lib/change-order.js).
      // Only a short, plain yes from the number it was sent to; anything else
      // falls through.
      try {
        captured = await handleChangeOrderReply({ phone: from, body: String(body) });
      } catch (e) {
        console.error('[sms-inbound] change order reply failed:', e.message || e);
      }
      try {
        if (!captured) captured = await handleInfoReply({ phone: from, body: String(body), secret });
      } catch (e) {
        console.error('[sms-inbound] info-reply capture failed:', e.message || e);
      }
      try {
        replied = captured || await autoReply({
          phone: from,
          body: String(body),
          clientName: result?.client_name || null,
          clientId: result?.client_id || null,
          secret,
          messageId: result?.message_id || null,
        });
      } catch (e) {
        replied = `failed: ${e.message || e}`;
        console.error('[sms-inbound] autoreply failed:', e.message || e);
      }

      console.log('[sms-inbound] logged', {
        from, matched: result?.matched, client: result?.client_name || null,
        media: media.length, attachedTo: attached?.estimate_id || null,
        replied,
      });
    })().catch((e) => console.error('[sms-inbound] lisa failed:', e.message || e));
    let waitUntil = null;
    try { ({ waitUntil } = await import('@vercel/functions')); } catch { /* inline */ }
    if (typeof waitUntil === 'function') waitUntil(lisa);
    else await lisa;
  } catch (e) {
    // Swallow: returning non-200 makes Twilio retry, and a retry storm would
    // duplicate the message once the underlying issue clears.
    console.error('[sms-inbound] log failed:', e.message || e);
  }

  return twiml(res);
}
