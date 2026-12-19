// After an outbound call: what actually happened, and the follow-up texts that
// fit it (v1.91.0). Pure functions, no I/O, so test/call-followup.test.mjs can
// check them without a phone call.
//
// Why: 2026-12-07, Lisa called Jay at 11 PM, got his voicemail, said goodbye and
// hung up. Vapi reported an ordinary hang-up, the greeting counted as Jay
// talking, and he was texted "Sorry we got cut off". A voicemail greeting is now
// recognised from the transcript itself, and every text names what we called
// about instead of a generic line.

import { callSaidNo } from './said-no.js';

// Words only a voicemail greeting or a carrier recording says.
const VOICEMAIL_RE = new RegExp([
  'leave (?:a|your|me a) (?:brief |short )?(?:message|name|number)',
  'at the (?:tone|beep)', 'after the (?:tone|beep)', 'record your message',
  'voice ?mail', 'mailbox',
  "(?:is|am|are)(?: not|n'?t) available (?:right now|at the moment|to take)",
  "can'?t (?:take|get to|come to) (?:your|the|my) (?:call|phone)",
  'forwarded to an automated', 'the person you (?:are|re) calling', 'subscriber you have dialed',
  'has not set up', 'is full and cannot accept',
].join('|'), 'i');

const NO_ANSWER = ['no-answer', 'customer-did-not-answer', 'customer-busy', 'busy',
  'twilio-failed-to-connect-call', 'vonage-failed-to-connect-call', 'customer-did-not-give-microphone-permission'];

/** The call's ended reason, from either shape Vapi sends. */
export function endedReasonOf(message) {
  return String(message?.endedReason || message?.call?.endedReason || '');
}

/** What the customer side said, lowercased. */
export function customerWords(message) {
  const msgs = message?.artifact?.messages || [];
  return (Array.isArray(msgs) ? msgs : [])
    .filter(m => m?.role === 'user')
    .map(m => m.message || m.content || '')
    .join(' ')
    .toLowerCase();
}

/**
 * 'voicemail' (we reached a greeting or recording), 'no_answer' (never picked
 * up), 'dropped' (they spoke, then the line failed on our side) or 'talked'.
 */
export function callOutcome(message) {
  const reason = endedReasonOf(message);
  const said = customerWords(message);
  const summary = String(message?.analysis?.summary || message?.summary || '').toLowerCase();
  if (/voicemail/.test(reason)) return 'voicemail';
  if (VOICEMAIL_RE.test(said)) return 'voicemail';
  if (/\b(?:voicemail|voice mail|answering machine)\b/.test(summary)) return 'voicemail';
  if (NO_ANSWER.includes(reason)) return 'no_answer';
  const words = said.split(/\s+/).filter(w => w.length > 1).length;
  if (words === 0) return 'no_answer';
  if (/error|silence-timed-out|websocket|failed|worker-shutdown/.test(reason)) return 'dropped';
  return 'talked';
}

/** True when Lisa filed an estimate during the call (her createEstimate tool). */
export function filedEstimate(message) {
  const msgs = message?.artifact?.messages || message?.messages || message?.call?.messages || [];
  if (!Array.isArray(msgs)) return false;
  return msgs.some(x => (x?.toolCalls || []).some(t => t?.function?.name === 'createEstimate'));
}

/**
 * Whether a finished call earns the follow-up texts, and why.
 *   estimate_filed          Lisa wrote it up, nothing to chase
 *   customer_declined       they said no (v1.96.3, _lib/said-no.js): hired someone
 *                           else, cancelled, not interested, called by mistake.
 *                           `said` is the words that decided it.
 *   voicemail_or_no_answer  they never heard us, so yes
 *   no_engagement           under 5 words: a hang-up or a wrong number
 *   engaged_no_booking      they talked and nothing was booked, so yes
 */
export function dripDecision(message) {
  if (filedEstimate(message)) return { drip: false, reason: 'estimate_filed' };
  const said = callSaidNo(message);
  if (said) return { drip: false, reason: 'customer_declined', said };
  if (['voicemail', 'no-answer', 'customer-did-not-answer'].includes(endedReasonOf(message))) {
    return { drip: true, reason: 'voicemail_or_no_answer' };
  }
  const wordCount = customerWords(message).split(/\s+/).filter(w => w.length > 1).length;
  if (wordCount < 5) return { drip: false, reason: 'no_engagement' };
  return { drip: true, reason: 'engaged_no_booking' };
}

/** First name for a greeting, or null. */
export function firstName(name) {
  const n = String(name || '').trim();
  if (!n || /^(there|them|unknown)$/i.test(n) || /missed call|no name|lead/i.test(n)) return null;
  const w = n.split(/\s+/)[0].replace(/[^A-Za-z'-]/g, '');
  return w ? w[0].toUpperCase() + w.slice(1) : null;
}

/** The follow-up topic the app stored with the call (see TOPIC_LINE). */
export const TOPIC_LINE = 'Follow-up text topic:';
export function topicFromContext(context) {
  const m = String(context || '').match(/Follow-up text topic:\s*(.+)/i);
  const t = m ? m[1].trim().replace(/[.!?]+$/, '') : '';
  return t && t.length <= 80 ? t : null;
}

const PHONE = '808-444-5450';

/**
 * The three drip texts for an outbound call, chosen by what happened.
 * Message 1 goes now, 2 and 3 at 24h and 48h.
 */
export function followUpTexts({ name, topic, outcome }) {
  const hi = firstName(name) ? `Aloha ${firstName(name)}` : 'Aloha';
  const about = topic ? ` about ${topic}` : '';
  const stop = ' Reply STOP to opt out.';
  const first = {
    // Lisa hangs up on voicemail without a message (Jake, 2026-12-07), so the
    // text must not claim she left one.
    voicemail: `${hi}, this is Lisa from HI Grade Plumbing. I just tried giving you a call${about}. Whenever it's convenient, text me back here or call ${PHONE}. Mahalo!${stop}`,
    no_answer: `${hi}, this is Lisa from HI Grade Plumbing. I just tried giving you a call${about}. Whenever it's convenient, text me back here or call ${PHONE}. Mahalo!${stop}`,
    dropped: `${hi}, this is Lisa from HI Grade Plumbing. Sorry, our call dropped${about ? ` while we were talking${about}` : ''}. Text me back here or call ${PHONE} and we can pick up where we left off. Mahalo!${stop}`,
    talked: `${hi}, this is Lisa from HI Grade Plumbing. Mahalo for talking with me${about ? ` just now${about}` : ''}. When you're ready, reply here with a day and time that works and I'll get you on the schedule, or call ${PHONE}.${stop}`,
  }[outcome] || null;
  return [
    first,
    `Hi${firstName(name) ? ` ${firstName(name)}` : ''}, Lisa from HI Grade Plumbing again${about}. Whenever you're ready, reply here and I'll find you a time that works.${stop}`,
    `${hi}, one last check-in from HI Grade Plumbing${about}. If you still need a hand, reply here or call ${PHONE}. If you're all set, have a great day!${stop}`,
  ];
}

// ─── Calling hours (used by api/approve-call.js before it dials) ─────────────

/** Hawaii wall clock for a Date: { y, mo, d, h, min, dow } (dow 0 = Sunday). */
export function hawaiiParts(date = new Date()) {
  const t = new Date(date.getTime() - 10 * 3600e3);
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth(), d: t.getUTCDate(), h: t.getUTCHours(), min: t.getUTCMinutes(), dow: t.getUTCDay() };
}

/** "8-19" -> [8, 19]; anything unreadable -> the default 8 AM to 7 PM. */
export function parseHours(setting) {
  const m = String(setting || '').match(/^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/);
  const lo = m ? Number(m[1]) : 8, hi = m ? Number(m[2]) : 19;
  return lo < hi && hi <= 24 ? [lo, hi] : [8, 19];
}

export function inCallingHours(date, hours) {
  const [lo, hi] = hours;
  const { h } = hawaiiParts(date);
  return h >= lo && h < hi;
}

/** The next moment calling hours open, as a Date (today if still before opening). */
export function nextCallingOpen(date, hours) {
  const [lo] = hours;
  const p = hawaiiParts(date);
  // Hawaii midnight of today, in UTC, plus `lo` hours.
  let open = new Date(Date.UTC(p.y, p.mo, p.d, lo, 0) + 10 * 3600e3);
  if (open <= date) open = new Date(open.getTime() + 24 * 3600e3);
  return open;
}

/** "2026-12-08T09:00" (Hawaii wall clock) -> Date, or null. */
export function hawaiiLocalToDate(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) + 10 * 3600e3);
}

/** A Date as "Tue Dec 8, 9:00 AM" Hawaii time. */
export function hawaiiLabel(date) {
  return date.toLocaleString('en-US', { timeZone: 'Pacific/Honolulu', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
