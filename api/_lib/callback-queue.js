// What happens when a call ends with a callback owed (v1.96.4, widened v1.96.5).
//
// _lib/callback.js reads the call. This file acts on it, once per call.
//
// THE RULE (Jake, 2026-12-18): "if a customer request a call back I want Lisa
// to do it. I still want notification via telegram though." So Lisa makes
// every call back herself, whoever rang whom, and Jake gets one Telegram each
// time with the call's number so he can cancel it or make the call himself.
//
//   - A call Lisa placed ("bad time, call me back at 2"): the same call is
//     queued again for 2.
//   - A call they placed ("can someone call me back after 5?", or Lisa saying
//     "we'll call you back shortly" when nobody could take a transfer): a new
//     call is queued, told what that call was about.
//   - No time said: two hours on when they asked, thirty minutes when Lisa
//     said "shortly". A vague time that lands outside calling hours moves to
//     9 the next morning.
//
// The row is call_queue, queued_by 'callback' (then 'callback 2', 'callback 3'
// when they push it back again). AI-OS scripts/outbound_call.py dials those
// with no Telegram approval, from the two-minute job.
//
// The few she does NOT schedule, each still one Telegram to Jake:
//   - a clock time outside settings.outbound_call_hours ("call me at 9 tonight"):
//     those hours are his brake and she cannot ring then
//   - a third push-back in a row, or Lisa promising again on a call back when
//     they had not asked: that is two machines agreeing to ring forever
//   - only the call summary says a call is owed
//   - a sales call ("have the owner call me back about your Google listing"):
//     Lisa is told to brush those off, not to ring them back
//
// A no ends it (_lib/said-no.js): a customer who declines, on a call or by
// text, has any pending call back cancelled. See cancelCallbacksOnNo().
//
// The record is on the call itself (migration 136): vapi_calls.callback_asked_at
// is claimed with a conditional write, so a webhook delivered twice schedules
// one call and sends one message.

import { callbackAsk, callbackNotice, callEndedAt } from './callback.js';
import { parseHours, inCallingHours, nextCallingOpen, topicFromContext, firstName } from './call-followup.js';
import { saidNo } from './said-no.js';
import { getSetting, supabaseUrl, stopDrip } from './sms.js';

const MAX_IN_A_ROW = 3;                              // call backs in one chain
const NO_TIME_MIN = { customer: 120, lisa: 30 };     // "call me back" / "we'll call you back shortly"
const MAX_AHEAD_MS = 7 * 24 * 3600e3;
const NOTE = 'Callback:';
// Someone selling something, by Vapi's summary or by Lisa's own brush-off.
const SALES = /\b(?:telemarket\w*|sales (?:call|pitch|rep\w*|person)|solicit\w*|robocall|spam|marketing (?:call|compan\w+|agenc\w+|services?)|seo|google (?:listing|business|ads?)|business listing|merchant services|we(?:'re| are) not interested|all set on our listing)\b/i;

const svc = () => {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return key ? { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } : null;
};
const last10 = (phone) => String(phone || '').replace(/\D/g, '').slice(-10);

/** How many call backs deep this call already was: 0 for a first call. */
function hopOf(row) {
  const by = String(row?.queued_by || '');
  return by.startsWith('callback') ? Number(by.match(/\d+/)?.[0]) || 1 : 0;
}

/** When Lisa will ring, or why she cannot. */
function pickTime(ask, endedAt, hours) {
  let when = ask.when, picked = ask.approx;
  if (!when) {
    when = new Date(endedAt.getTime() + NO_TIME_MIN[ask.by === 'lisa' ? 'lisa' : 'customer'] * 60e3);
    picked = true;
  }
  if (!inCallingHours(when, hours)) {
    // A clock time they named is theirs: she cannot quietly ring at another.
    if (!picked) return { reason: 'outside_hours', when };
    when = new Date(nextCallingOpen(when, hours).getTime() + 3600e3);
  }
  if (when.getTime() - endedAt.getTime() > MAX_AHEAD_MS) return { reason: 'too_far', when };
  return { when, picked };
}

/** The call_queue row for the call back. */
function rowFor({ row, ask, when, endedAt, phone, name, estimateId, summary, hop }) {
  const t = (d) => d.toLocaleString('en-US', { timeZone: 'Pacific/Honolulu', weekday: 'long', hour: 'numeric', minute: '2-digit' });
  const said = ask.by === 'lisa' ? `We told them: "${ask.promise}"` : `They said: "${ask.quote}"`;
  const queued_by = hop ? `callback ${hop + 1}` : 'callback';
  if (row) {
    // Her own call, again: same reason, plus when we rang and what was agreed.
    const kept = String(row.context || '').split('\n').filter((l) => !l.startsWith(NOTE)).join('\n').trim();
    const note = `${NOTE} we rang on ${t(endedAt)} and a call back was agreed for ${t(when)}. ${said} This is that call.`;
    return {
      phone: row.phone || phone, client_name: row.client_name || name || null, purpose: row.purpose,
      context: [kept, note].filter(Boolean).join('\n').slice(0, 1000),
      invoice_id: row.invoice_id || estimateId || null, scheduled_for: when.toISOString(), queued_by,
    };
  }
  // They rang us, so there is no call of ours to repeat. Context never carries
  // money (call_queue rule since migration 068), so summary lines with a
  // dollar figure are dropped.
  const about = String(summary || '').split(/(?<=[.?!])\s+/).filter((s) => !/\$|\bdollars?\b/i.test(s)).join(' ').slice(0, 400);
  return {
    phone, client_name: name || null,
    purpose: ask.by === 'lisa'
      ? `Calling them back as we said we would when they rang us on ${t(endedAt)}.`
      : `Calling them back as they asked when they rang us on ${t(endedAt)}.`,
    context: `${NOTE} they rang us on ${t(endedAt)}. ${said}${about ? ` What that call was about: ${about}` : ''}`.slice(0, 1000),
    invoice_id: estimateId || null, scheduled_for: when.toISOString(), queued_by,
  };
}

/**
 * Cancels call backs still waiting for this number. Returns the rows it
 * cancelled. Never throws.
 */
export async function cancelCallbacks(phone, why) {
  try {
    const headers = svc(), digits = last10(phone);
    if (!headers || digits.length < 10) return [];
    const r = await fetch(
      `${supabaseUrl()}/rest/v1/call_queue?phone=like.*${digits}&queued_by=like.callback*&status=eq.queued`,
      { method: 'PATCH', headers: { ...headers, Prefer: 'return=representation' }, body: JSON.stringify({ status: 'cancelled', outcome: String(why).slice(0, 300) }) });
    if (!r.ok) { console.error('[callback] cancel failed:', r.status); return []; }
    return (await r.json().catch(() => [])) || [];
  } catch (e) {
    console.error('[callback] cancel failed:', e.message || e);
    return [];
  }
}

// Twilio's own opt-out words. A customer who texts STOP is not rung either.
const STOP_WORD = /^\s*(?:stop|stopall|unsubscribe|cancel|end|quit)\s*[.!]*\s*$/i;

/**
 * A customer who says no is not rung back. `said` is the decline already found
 * on a call, or pass `text` (an inbound text) to have it read here. Cancels
 * their pending call backs and tells Jake once. Never throws.
 */
export async function cancelCallbacksOnNo({ phone, text = '', said = null, notify }) {
  try {
    const no = said || saidNo(text) || (STOP_WORD.test(String(text)) ? String(text).trim() : null);
    if (!no) return [];
    const gone = await cancelCallbacks(phone, `the customer said no: "${no}"`);
    for (const row of gone) {
      const who = firstName(row.client_name) || 'a customer';
      try { await notify?.(`Callback cancelled. Lisa was set to call ${who} back and they have since said no ("${no}"). It was call ${row.id}.`); }
      catch (e) { console.error('[callback] telegram failed:', e.message || e); }
    }
    return gone;
  } catch (e) {
    console.error('[callback] cancel on no failed:', e.message || e);
    return [];
  }
}

/** The same, for a no written on Yelp: the thread holds their number. */
export async function cancelCallbacksOnYelpNo({ leadId, text, notify }) {
  try {
    const no = saidNo(text), headers = svc();
    if (!no || !leadId || !headers) return [];
    const r = await fetch(`${supabaseUrl()}/rest/v1/yelp_threads?lead_id=eq.${encodeURIComponent(leadId)}&select=phone&limit=1`, { headers });
    const phone = r.ok ? (await r.json().catch(() => []))?.[0]?.phone : null;
    return phone ? await cancelCallbacksOnNo({ phone, said: no, notify }) : [];
  } catch (e) {
    console.error('[callback] cancel on yelp no failed:', e.message || e);
    return [];
  }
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
    const headers = svc();
    if (!headers || !callId || !phone) return null;
    const endedAt = callEndedAt(message);
    if (!callbackAsk(message, { now: endedAt })) return null;

    let hours = [8, 19];
    try { hours = parseHours(await getSetting('outbound_call_hours')); } catch { /* default hours */ }
    const ask = callbackAsk(message, { now: endedAt, hours });
    if (!ask) return null;

    // The call_queue row this call was dialled from, when Lisa placed it.
    const row = outbound ? await getQueueRow().catch(() => null) : null;
    // The contractor check-in line is a robot pressing keys. Nobody to call back.
    if (String(row?.queued_by || '') === 'checkin') return null;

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

    const hop = hopOf(row);
    const name = row?.client_name || (getName ? await getName().catch(() => null) : null);
    const summary = String(message?.analysis?.summary || message?.summary || '');
    const say = async (extra) => {
      // "today" and "tomorrow" count from when the call ended.
      const text = callbackNotice({
        ask, name, phone, inbound: !row, estimateId: estimateId || row?.invoice_id || null,
        topic: topicFromContext(row?.context), now: endedAt, hours, ...extra,
      });
      try { await notify(text); } catch (e) { console.error('[callback] telegram failed:', e.message || e); }
    };

    let reason = null, when = ask.when, picked = false;
    const lisaSaid = (message?.artifact?.messages || []).filter((m) => m?.role !== 'user').map((m) => m?.message || m?.content || '').join(' ');
    if (!row && (SALES.test(summary) || SALES.test(lisaSaid))) reason = 'sales_call';
    else if (ask.by === 'summary') reason = 'summary_only';
    else if (hop >= MAX_IN_A_ROW) reason = 'too_many';
    else if (hop >= 1 && ask.by === 'lisa') reason = 'second_promise';
    else ({ reason = null, when, picked = false } = pickTime(ask, endedAt, hours));

    if (!reason) {
      // The newest request wins: a call back already waiting for this number
      // is replaced, never doubled.
      await cancelCallbacks(phone, 'replaced by a newer call back request');
      const body = rowFor({ row, ask, when, endedAt, phone, name, estimateId, summary, hop });
      const ins = await fetch(`${base}/call_queue`, {
        method: 'POST', headers: { ...headers, Prefer: 'return=representation' }, body: JSON.stringify(body),
      });
      const made = ins.ok ? (await ins.json().catch(() => []))?.[0] : null;
      if (made?.id) {
        await fetch(call, {
          method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' },
          body: JSON.stringify({ callback_queue_id: made.id, callback_due: when.toISOString() }),
        }).catch(() => {});
        // Someone waiting for a call at 2 should not get "just checking in" first.
        try { await stopDrip(phone, 'callback_scheduled'); } catch (e) { console.error('[callback] stop drip failed:', e.message || e); }
        await say({ scheduled: true, queueId: made.id, when, picked });
        return { asked: true, by: ask.by, scheduled: true, queue_id: made.id, due: when.toISOString() };
      }
      console.error('[callback] queue insert failed:', ins.status);
      reason = 'queue_failed';
    }

    await say({ scheduled: false, reason, when, count: hop });
    return { asked: true, by: ask.by, scheduled: false, reason, due: when ? when.toISOString() : null };
  } catch (e) {
    console.error('[callback] failed:', e.message || e);
    return null;
  }
}
