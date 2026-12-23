// Lisa's outbound actions for the AI chat: send a text from her number and
// queue an outbound call. Shared by the per-invoice chat (JSON actions in
// App.jsx) and the global agent (tools in aiAgent.js), so both behave alike.
//
// Both go through /api/sms-inbound with the admin session (the 12-function cap
// leaves no room for a route of their own). A text sends at once; a call is only
// QUEUED, and nothing dials it until Jake taps Call on the card in the chat.
//
// v1.99.0 added the other half of a call: cancelLisaCall and pendingLisaCalls,
// because until then placing a call was a one-way door. Lisa could queue one
// and had no tool to take it back.

import { supabase } from './supabase.js';
import { api } from './apiBase.js';
import * as db from './db.js';

const digits = (p) => String(p || '').replace(/\D/g, '');

async function post(payload) {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new Error('Signed out. Sign in again.');
  const res = await fetch(api('/api/sms-inbound'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || `Request failed (${res.status})`);
  return out;
}

// invoice: the saved estimate/invoice in context, if any; it gets an sms_sent
// version snapshot. Returns the text for the chat.
export async function sendLisaText({ phone, message, invoice }) {
  const p = String(phone || '').trim();
  const body = String(message || '').trim();
  if (digits(p).length < 10) throw new Error('A phone number is needed to send a text.');
  if (!body) throw new Error('The message is empty.');
  const out = await post({ to: p, body });
  if (invoice?.id) {
    try { await db.recordInvoiceVersion(invoice, p, 'Text sent (Lisa)', 'sms_sent'); }
    catch (e) { console.warn('Version snapshot failed:', e); }
  }
  const preview = body.length > 50 ? `${body.slice(0, 50)}...` : body;
  return { ...out, text: `Text sent to ${p}: ${preview}` };
}

// Jake's own message into a Yelp thread (op yelp_send). Saved as his reply, so
// Lisa's follow-up script never nudges or calls after it.
export async function sendLisaYelp({ leadId, message, name }) {
  const body = String(message || '').trim();
  if (!leadId) throw new Error('Which Yelp thread? The lead id is missing.');
  if (!body) throw new Error('The message is empty.');
  const out = await post({ op: 'yelp_send', lead_id: leadId, text: body });
  return { ...out, text: `Sent on Yelp${name ? ` to ${name}` : ''}. It shows in the Yelp tab and Lisa reads it.` };
}

export async function queueLisaCall({ phone, name, about, context, invoiceId, when, topic }) {
  const p = String(phone || '').trim();
  const reason = String(about || '').trim();
  if (digits(p).length < 10) throw new Error('A phone number is needed to place a call.');
  if (!reason) throw new Error('Say why Lisa is calling.');
  // The topic rides in context for the after-call text (api/_lib/call-followup.js).
  const t = String(topic || '').trim().replace(/[.!?]+$/, '').slice(0, 80);
  const ctx = [String(context || '').trim(), t ? `Follow-up text topic: ${t}` : ''].filter(Boolean).join('\n') || undefined;
  const out = await post({ op: 'place_call', phone: p, name, about: reason, context: ctx, invoice_id: invoiceId, when: when || undefined });
  const who = name ? `${name} at ${p}` : p;
  let text = `Call queued for ${who}. Lisa will dial once the runner gets Jake's approval.`;
  if (out.duplicate) text = `That call to ${who} is already queued (#${out.id}). Nothing new was added.`;
  else if (!out.outbound_calls_enabled) text += ' Outbound calls are switched off right now, so it will wait until that is turned on.';
  if (!out.duplicate && out.approvalLink) text += ` Approval link (live once Lisa asks): ${out.approvalLink}`;
  return { ...out, text };
}

// Call off a queued call. Only a row that has not dialled can be cancelled;
// the server says so plainly when it is too late rather than reporting a
// success that changed nothing.
export async function cancelLisaCall({ callId, reason }) {
  const id = Number(callId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Which call? I need its queue number.');
  const out = await post({ op: 'cancel_call', call_id: id, reason });
  const who = out.name ? `${out.name} at ${out.phone}` : out.phone || `call #${id}`;
  return { ...out, text: `Call #${id} to ${who} is cancelled. It will not dial.` };
}

// What is still waiting to dial. call_queue is service-role only, so this
// cannot go through query_database with Jake's own token.
export async function pendingLisaCalls({ limit } = {}) {
  const out = await post({ op: 'list_calls', limit });
  return out.calls || [];
}

// A text Jake has approved the wording of, sent at a time he chose. The
// server rounds the time up to the hour the sender actually wakes on and
// returns the real time, which is what the chat must repeat back to him.
export async function scheduleLisaText({ phone, message, when, invoiceId }) {
  const p = String(phone || '').trim();
  const body = String(message || '').trim();
  if (digits(p).length < 10) throw new Error('A phone number is needed to schedule a text.');
  if (!body) throw new Error('The message is empty.');
  if (!when) throw new Error('What time should it go out?');
  const out = await post({ op: 'schedule_sms', to: p, body, when, invoice_id: invoiceId });
  const note = out.rounded ? ' (the sender wakes on the hour, so that is the first run after the time you asked for)' : '';
  return { ...out, text: `Text to ${p} is scheduled for ${out.scheduledLabel} Hawaii time${note}. Nothing goes out before then.` };
}

// The contractor's check-in robot line. Dials at once; no approval step.
// tracking may be omitted on a check-out to reuse today's check-in.
export async function checkinCall({ action, tracking, phone, pin, extra, note }) {
  const a = String(action || '').toLowerCase();
  if (a !== 'in' && a !== 'out') throw new Error('Check in or check out?');
  const out = await post({
    op: 'ivr_checkin', action: a, tracking: digits(tracking),
    phone: digits(phone) || undefined, pin: digits(pin) || undefined, extra, note,
  });
  const reuse = out.reusedTracking ? ' (same tracking as this morning)' : '';
  const listen = out.listenUrl ? ` Listen once it ends (about 2 minutes): ${out.listenUrl}` : '';
  return { ...out, text: `Calling the check-in line to check ${a.toUpperCase()}, tracking ${out.tracking}${reuse}.${listen} It is also in the Calls tab, and the result comes by email.` };
}

export async function approveLisaCall({ callToken }) {
  if (!callToken) throw new Error('Call token is required to approve a call.');
  const { data } = await supabase.auth.getSession();
  const sessionToken = data?.session?.access_token;
  const res = await fetch(api('/api/approve-call'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
    },
    body: JSON.stringify({ token: callToken, approval: 'approved' }),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || `Request failed (${res.status})`);
  return out;
}
