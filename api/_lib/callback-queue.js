// What happens when a call ends with a callback owed (v1.96.4).
//
// _lib/callback.js reads the call. This file acts on it, once per call:
//
//   Lisa placed the call and they named a time she may use
//       -> one call_queue row for that time, queued_by 'callback'. AI-OS
//          scripts/outbound_call.py dials 'callback' rows on its own, the way
//          it dials Yelp follow-up calls, from the two-minute job. Jake, asked
//          2026-12-18 what should happen when a customer says "call me back at
//          2": "Lisa calls back herself". He gets one Telegram and can cancel.
//   anything else (they called us, no time, outside calling hours, a second
//   callback in a row)
//       -> one Telegram to Jake, the same ping text and Yelp promises have
//          sent since v1.76.0.
//
// Lisa only repeats a call that was already allowed: one Jake approved, or a
// Yelp follow-up. She returns one callback per customer and never a callback's
// callback, so two people cannot bounce a call back and forth all week.
//
// The record is on the call itself (migration 136): vapi_calls.callback_asked_at
// is claimed with a conditional write, so a webhook delivered twice schedules
// one call and sends one message.

import { callbackAsk, callbackNotice, callEndedAt } from './callback.js';
import { parseHours, topicFromContext } from './call-followup.js';
import { getSetting, supabaseUrl, stopDrip } from './sms.js';

// Calls Lisa may repeat on her own: Jake said yes to the first one, or it was
// a Yelp follow-up (already automatic), or his own practice call.
function lisaMayReturn(row) {
  if (!row?.id) return false;
  const by = String(row.queued_by || '');
  if (by.startsWith('callback') || by === 'checkin') return false;
  return row.approval === 'approved' || by.startsWith('yelp_followup') || by === 'practice';
}

const NOTE = 'Callback:';
/** The office note for the callback call: when we rang and what they asked. */
function callbackContext(context, ask, calledAt) {
  const time = (d) => d.toLocaleString('en-US', { timeZone: 'Pacific/Honolulu', weekday: 'long', hour: 'numeric', minute: '2-digit' });
  const kept = String(context || '').split('\n').filter((l) => !l.startsWith(NOTE)).join('\n').trim();
  const note = `${NOTE} we rang on ${time(calledAt)}, it was a bad time and they asked us to call back on ${time(ask.when)}. This is that call.`;
  return [kept, note].filter(Boolean).join('\n').slice(0, 1000);
}

/**
 * Called once per finished call, after the call is recorded. Never throws.
 * Returns null when no callback is owed, else
 *   { asked: true, by, scheduled, queue_id?, due?, reason?, duplicate? }
 *
 * getQueueRow / getName are only called when a callback was found, so a
 * normal call costs no extra reads.
 */
export async function fileCallback({ message, phone, callId, outbound, getQueueRow, getName, estimateId, notify }) {
  try {
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!key || !callId || !phone) return null;
    const endedAt = callEndedAt(message);
    if (!callbackAsk(message, { now: endedAt })) return null;

    let hours = [8, 19];
    try { hours = parseHours(await getSetting('outbound_call_hours')); } catch { /* default hours */ }
    const ask = callbackAsk(message, { now: endedAt, hours });
    if (!ask) return null;

    const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
    const base = `${supabaseUrl()}/rest/v1`;
    const call = `${base}/vapi_calls?call_id=eq.${encodeURIComponent(callId)}`;

    // Claim it. Zero rows back means this call's callback was already handled.
    const claim = await fetch(`${call}&callback_asked_at=is.null`, {
      method: 'PATCH', headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({
        callback_asked_at: new Date().toISOString(),
        callback_due: ask.when ? ask.when.toISOString() : null,
        callback_note: ask.quote.slice(0, 300),
      }),
    });
    if (!claim.ok) {
      console.error('[callback] could not record the callback:', claim.status, (await claim.text().catch(() => '')).slice(0, 200));
      return null;
    }
    if (!((await claim.json().catch(() => [])) || []).length) {
      // Already handled. Say whether a call was queued, so the second delivery
      // skips the follow-up texts the same way the first did.
      const seen = await fetch(`${call}&select=callback_queue_id&limit=1`, { headers });
      const queueId = seen.ok ? (await seen.json().catch(() => []))?.[0]?.callback_queue_id : null;
      return { asked: true, by: ask.by, scheduled: !!queueId, duplicate: true, ...(queueId ? { queue_id: queueId } : {}) };
    }

    const row = outbound ? await getQueueRow().catch(() => null) : null;
    const name = row?.client_name || (getName ? await getName().catch(() => null) : null);
    const topic = topicFromContext(row?.context);
    const say = async (extra) => {
      // "today" and "tomorrow" count from when the call ended.
      const text = callbackNotice({ ask, name, phone, estimateId: estimateId || row?.invoice_id || null, topic, now: endedAt, hours, ...extra });
      try { await notify(text); } catch (e) { console.error('[callback] telegram failed:', e.message || e); }
    };

    // Whose call back is it, and can Lisa make it?
    let reason = null;
    if (!outbound) reason = 'inbound';
    else if (String(row?.queued_by || '').startsWith('callback')) reason = 'second_callback';
    else if (!lisaMayReturn(row) || ask.by === 'summary') reason = 'not_hers';
    else if (!ask.when) reason = 'no_time';
    else if (ask.outside) reason = 'outside_hours';

    if (!reason) {
      // One pending callback per number.
      const pending = await fetch(
        `${base}/call_queue?phone=eq.${encodeURIComponent(row.phone || phone)}&queued_by=like.callback*&status=in.(queued,calling)&select=id&limit=1`,
        { headers });
      const already = pending.ok ? (await pending.json().catch(() => []))?.[0] : null;
      // Jake was told when that one was set. They are getting their call.
      if (already) return { asked: true, by: ask.by, scheduled: true, duplicate: true, queue_id: already.id };

      const ins = await fetch(`${base}/call_queue`, {
        method: 'POST', headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify({
          phone: row.phone || phone,
          client_name: row.client_name || null,
          purpose: row.purpose,
          context: callbackContext(row.context, ask, endedAt),
          invoice_id: row.invoice_id || null,
          scheduled_for: ask.when.toISOString(),
          queued_by: 'callback',
        }),
      });
      const made = ins.ok ? (await ins.json().catch(() => []))?.[0] : null;
      if (made?.id) {
        await fetch(call, { method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify({ callback_queue_id: made.id }) }).catch(() => {});
        // Someone waiting for a call at 2 should not get "just checking in" first.
        try { await stopDrip(phone, 'callback_scheduled'); } catch (e) { console.error('[callback] stop drip failed:', e.message || e); }
        await say({ scheduled: true, queueId: made.id });
        return { asked: true, by: ask.by, scheduled: true, queue_id: made.id, due: ask.when.toISOString() };
      }
      console.error('[callback] queue insert failed:', ins.status);
      reason = 'queue_failed';
    }

    await say({ scheduled: false, reason });
    return { asked: true, by: ask.by, scheduled: false, reason, due: ask.when ? ask.when.toISOString() : null };
  } catch (e) {
    console.error('[callback] failed:', e.message || e);
    return null;
  }
}
