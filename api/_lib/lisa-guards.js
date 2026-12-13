// The checks every Lisa reply passes before a customer sees it, on every
// channel (2026-11-12, "Lisa stays the same across the board"). Moved out of
// yelp-agent.js polish() so text gets exactly the same rules. They work on the
// message BODY: the channel adds its own greeting and sign-off afterwards.
//
// Each returns { text, flags, hold }. A hold means "do not send this, show
// Jake": a price the estimator did not give, a quote over $1,000, the owner's name left in.

import { serviceFees } from './service-fees.js';
import { AUTO_SEND_MAX } from './estimate-agent.js';

// Jake, 2026-11-12: a rough estimate, "it could be more or less when we see it in person".
export const DISCLAIMER = "That's a rough estimate, it could be more or less once we see it in person.";
export const BIG_JOB = /\b(re-?pip\w*|whole[- ]house|sewer|main line|slab|remodel|renovat\w*|gas line|gas pipe|tankless|commercial|high[- ]rise|hydro[- ]?jet\w*|excavat\w*|trench\w*)\b/i;
// Lisa sends an estimate on her own only up to this (Jake, 2026-11-12).
export const MAX_AUTO_QUOTE = AUTO_SEND_MAX;
const WRONG_NUMBERS = /\(?808\)?[-. ]?393[-. ]?0015|8083930015/g;
const BANNED = ['reach out', 'reaching out', 'reached out', 'touch base', 'circle back', 'happy to help',
  'feel free', 'at your earliest convenience', 'rest assured', 'look no further', 'seamless', 'delve',
  'robust', 'leverage', 'unlock', 'that said', 'worth noting'];

/** Punctuation, markdown, links, phone numbers and phrasing. Never holds. */
export function cleanStyle(raw) {
  const flags = [];
  let t = String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/\s+[‒–—]\s+/g, ', ')
    .replace(/[‒–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/,\s*,/g, ',')
    .replace(/\s+([.,])/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  // No links, ever (Jake, 2026-11-09: Lisa takes the details herself).
  if (/https?:\/\/|www\./i.test(t)) {
    t = t.replace(/[^.!?\n]*(https?:\/\/|www\.)\S*[^.!?\n]*[.!?]?[ \t]*/gi, '').replace(/\n{3,}/g, '\n\n').trim();
    flags.push('dropped a link');
  }
  if (WRONG_NUMBERS.test(t)) {
    t = t.replace(WRONG_NUMBERS, '808-444-5450');
    flags.push("gave out Jake's direct line, rewrote it");
  }
  t = t
    // Each inflection gets its own fix, or "reaching out" becomes "get in touch".
    .replace(/\breaching out to\b/gi, 'contacting')
    .replace(/\breached out to\b/gi, 'contacted')
    .replace(/\breach out to\b/gi, 'contact')
    .replace(/\breaching out\b/gi, 'getting in touch')
    .replace(/\breached out\b/gi, 'got in touch')
    .replace(/\breach out\b/gi, 'get in touch')
    // Many customers prefer to text: never "just call".
    .replace(/\b(give us a call|call us|give us a ring|ring us)(?!\s+or\s+text)(\s+(at|on))?\b/gi, (m, a, b, c) => `call or text us${c ? ' at' : ''}`)
    .replace(/\bcall (?:the office|our office|the front desk)\b/gi, 'call or text us');
  // A question punctuated with a period. The verb must be followed by a
  // subject ("Have you...", "Is the..."), or a well-wish becomes a question:
  // "Have a great rest of your day?" went to Lynn, 2026-11-18.
  if (!t.includes('?')) {
    t = t.replace(/((?:^|[.!]\s+)(?:Is|Are|Does|Do|Did|Was|Were|Can|Could|Would|Has|Have)\s+(?:you|we|they|it|he|she|I|there|that|this|these|those|your|the|our|anyone|someone)\b[^.?!,\n]*)\.\s*$/, '$1?');
  }
  return { text: t, flags, hold: null };
}

/**
 * Prices: every dollar figure must come from this turn's estimate (the
 * estimate agent, estimate-agent.js; the price book is no longer a price
 * source, Jake 2026-11-12). The service call fee is fine when that is what is
 * being discussed. A lone low number becomes the estimate's range, anything
 * over AUTO_SEND_MAX is held, and a quote gets the "call or text" line and the
 * more-or-less disclaimer, added by code.
 */
export function checkPrices(body, { prices, estimate = null }) {
  const flags = [];
  let t = body;
  const fee = serviceFees(prices);
  const feeTalk = /\bservice call\b/i.test(t);
  const amounts = [...t.matchAll(/\$\s?([\d,]+(?:\.\d{1,2})?)/g)].map((m) => Number(m[1].replace(/,/g, '')))
    .filter((a) => !(feeTalk && (a === fee.std || a === fee.highRise)));
  const wordy = /\b\d+\s*(dollars|per hour|an hour|\/hr)\b/i.test(t) || /\b(trip fee|deposit|hourly rate|discount|% off)\b/i.test(t);
  if (wordy) return { text: t, flags, hold: 'It mentioned an hourly rate, trip fee, deposit or discount.' };
  if (!amounts.length) return { text: t, flags, hold: null, quoted: null };
  const est = estimate?.ok && estimate.auto_send ? estimate : null;
  if (!est) return { text: t, flags, hold: `A price appeared without a sendable estimate: $${amounts.join(', $')}.` };
  const allowed = new Set([est.low, est.high, ...(est.items || []).flatMap((i) => [Number(i.low), Number(i.high)])]);
  const off = amounts.filter((a) => !allowed.has(a));
  if (off.length) return { text: t, flags, hold: `A price the estimator did not give: $${off.join(', $')} (estimate $${est.low} to $${est.high}).` };
  // "About $600" alone becomes the range the estimator gave.
  const distinct = [...new Set(amounts)];
  if (distinct.length === 1 && distinct[0] === est.low && est.high > est.low) {
    const shown = est.low.toLocaleString('en-US');
    t = t.replace(new RegExp(`\\$\\s?${shown.replace(',', ',?')}(?:\\.00)?(?!\\d)`), `$${shown} to $${est.high.toLocaleString('en-US')}`);
  }
  const quoted = { amounts, low: Math.min(...amounts, est.low), high: Math.max(...amounts, est.high) };
  if (quoted.high > MAX_AUTO_QUOTE) {
    return { text: t, flags, hold: `It quoted over $${MAX_AUTO_QUOTE} (up to $${quoted.high}). Jake reviews anything that large.` };
  }
  // "Call or text" on every quote, unless a question already is the next step.
  if (!/\bcall or text\b/i.test(t) && !t.includes('?')) t = `${t} Call or text 808-444-5450 when you are ready to schedule.`;
  if (!/sight unseen|more or less/i.test(t)) t = `${t} ${DISCLAIMER}`;
  return { text: t, flags, hold: null, quoted };
}

/** "We", never the owner's name (Jake or Jacob), and never "I'll put you through to him". */
export function scrubOwner(body) {
  const flags = [];
  let t = body;
  if (/\b(Jake|Jacob)('s)?\b/i.test(t)) {
    t = t
      .replace(/\bhave (Jake|Jacob)\b/gi, 'have someone').replace(/\b(Jake|Jacob) will\b/gi, 'Someone from our team will')
      .replace(/\b(Jake|Jacob) can\b/gi, 'We can').replace(/\b(Jake|Jacob)'ll\b/gi, "We'll")
      .replace(/\b(Jake|Jacob) is\b/gi, 'Someone is').replace(/\b(point|send|get|give|put) (Jake|Jacob)\b/gi, '$1 us')
      .replace(/\bto (Jake|Jacob)\b/gi, 'to us').replace(/\bwith (Jake|Jacob)\b/gi, 'with us')
      .replace(/\b(Jake|Jacob)'s\b/gi, 'our').replace(/\b(Jake|Jacob),/gi, 'we,');
    if (/\b(Jake|Jacob)('s)?\b/i.test(t)) return { text: t, flags, hold: "The owner's name survived scrubbing." };
    flags.push('named the owner, rewrote it');
  }
  if (/\b(transfer|put you through|connect you)\b[\s\S]{0,40}\b(jake|jacob|owner)\b/i.test(t)) {
    return { text: t, flags, hold: 'It offered to put the customer through to the owner.' };
  }
  return { text: t, flags, hold: null };
}

/** How many of our last messages are checked for the customer's name. */
export const NAME_GAP = 4;
const nameList = (name) => String(name || '').split(/\s*(?:&|\band\b|\/)\s*/i)
  .map((n) => n.trim().split(/\s+/)[0]).filter((n) => /^[A-Za-z][A-Za-z'’-]+$/.test(n));

/**
 * True when one of our last NAME_GAP messages already used the customer's
 * name. `ours` is our messages' text, oldest first.
 */
export function namedRecently(ours, name) {
  const names = nameList(name);
  if (!names.length) return false;
  return (ours || []).slice(-NAME_GAP).some((t) => names.some((n) => new RegExp(`\\b${n}\\b`, 'i').test(String(t || ''))));
}

/**
 * The customer's name now and then is fine; in message after message it reads
 * as fake (Jake, 2026-12-13: Ann on Yelp got "You're welcome, Ann." /
 * "Mahalo, Ann." on every reply). The channel calls this when a recent message
 * of ours already used the name (namedRecently), or the greeting it adds does.
 * Only a name used to address them goes: "under Ann Hirata" is left alone.
 */
export function dropName(body, name) {
  const flags = [];
  let t = String(body || '');
  for (const n of nameList(name)) {
    const N = n.replace(/[-]/g, '\\$&');
    const before = t;
    t = t
      // "You're welcome, Ann." / "Mahalo, Ann, we..."
      .replace(new RegExp(`,\\s*${N}(?=[.!?]|\\s*$)`, 'gim'), '')
      .replace(new RegExp(`,\\s*${N},`, 'gi'), ',')
      // "Thanks Ann." / "Mahalo Ann,"
      .replace(new RegExp(`\\b(Thanks|Thank you|Mahalo|Sorry|Perfect|Great|Okay|OK|Hi|Hello|Hey)\\s+${N}(?=[,.!?]|\\s*$)`, 'gim'), '$1')
      // "Ann, we can do Monday."
      .replace(new RegExp(`(^|[.!?]\\s+)${N},\\s+([a-z])`, 'gim'), (m, a, c) => a + c.toUpperCase());
    if (t !== before) flags.push('used their name again too soon, dropped it');
  }
  return { text: t, flags: [...new Set(flags)], hold: null };
}

/** Soft flags for the log, never holds. */
export function styleFlags(body) {
  const flags = [];
  const hits = BANNED.filter((p) => body.toLowerCase().includes(p));
  if (hits.length) flags.push('AI-flavored phrasing: ' + hits.join(', '));
  if ((body.match(/\?/g) || []).length > 1) flags.push('more than one question');
  if (/\bnot something we can (patch|fix|repair)|(tank|unit|heater|pipe|valve)\b[^.\n]{0,30}\b(is|are) (failing|bad|dead|shot|done)/i.test(body)) {
    flags.push('stated a cause as fact');
  }
  return flags;
}

/** All of the above in order, on a message body. */
export function guardBody(body, { prices, estimate = null }) {
  const a = cleanStyle(body);
  const b = checkPrices(a.text, { prices, estimate });
  if (b.hold) return { text: b.text, flags: [...a.flags, ...b.flags], hold: b.hold };
  const c = scrubOwner(b.text);
  return {
    text: c.text,
    flags: [...a.flags, ...b.flags, ...c.flags, ...styleFlags(c.text)],
    hold: c.hold,
    quoted: b.quoted || null,
  };
}

/** True when a reply tells the customer a visit is booked. Shared by Yelp and text. */
export function claimsBooking(text) {
  return /\b(you['’]?re (all )?set|you['’]?re booked|is booked(?! up)|(it['’]?s|you['’]?re) (locked|confirmed)|we['’]?ll see you)\b/i.test(String(text || ''));
}

// A booked customer asking to move their visit. Shared by Yelp and text so
// both hand Lisa the real open times when someone asks (v1.95.2).
export const MOVE_WORDS = /\b(later|earlier|move|change|reschedul\w*|postpone\w*|bump (it|me)|push (it )?back|instead|another (day|time)|different (day|time)|can'?t make|any ?way)\b/i;
// A day turned down without any of the words above: "21st doesn't work",
// "Monday 12/21 doesn't work. Try a Tuesday or Thursday" (Jay Okada,
// 2026-12-08, who got "You're set for Monday at 9 AM" back). It needs a day
// in the same sentence, so "the disposal doesn't work" is not a move.
const A_DAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)day|\\d{1,2}(?:st|nd|rd|th)|\\d{1,2}\\/\\d{1,2}|that (?:day|time|date)|today|tomorrow";
export const DAY_NO_GOOD = new RegExp(
  `\\b(?:${A_DAY})\\b[^.?!\\n]{0,25}\\b(?:doesn['’]?t|does not|won['’]?t|will not|isn['’]?t going to|not going to|no longer) works?\\b`
  + `|\\bcan(?:['’]?t|not) do (?:the )?(?:${A_DAY})\\b`, 'i');
/** A booked customer asking to move their visit, in any of the ways above. */
export const asksToMove = (text) => MOVE_WORDS.test(text) || DAY_NO_GOOD.test(text);

// Our last text asked a booked customer to pick a new time: Lisa's "What other
// time works for you?" or "Which works for you?", Jake's "can we do Tuesday
// Dec 22?" or "Does that work?". Their answer is part of the move even with no
// move word in it. Jay Okada, 2026-12-08: "Afternoon be ok", answering "What
// other time works for you?", got "You're set for Thursday at 11 AM", the
// visit he had just asked to postpone. A text telling them they are booked
// closes the move, so "Thanks" after it is not one.
export const MOVE_QUESTION = /\b(move (it|the visit|your visit|the appointment|your appointment)|reschedul\w*|for the move|what other (day|time|date)|another (day|time)|which (?:(?:one|date|day|time) )?works|(does|would) (that|this) work|can we do)\b/i;
/** True when our last text was asking them to pick the new time for their visit. */
export const continuesMove = (ourLastText) => MOVE_QUESTION.test(String(ourLastText || '')) && !claimsBooking(ourLastText);

/** 'morning' | 'afternoon' | null: the part of the day they asked for. */
export function partOfDay(text) {
  const t = String(text || '');
  if (/\b(afternoon|after lunch|after noon)\b/i.test(t)) return 'afternoon';
  if (/\b(morning|before (noon|lunch))\b/i.test(t)) return 'morning';
  return null;
}

// Who sent an outbound text. A Twilio message SID in related_call_id means a
// person (Jake in the app, or Lani); null or a Vapi call id means Lisa. The
// rule and why it reads backwards: src/messageAttribution.js. Copied, not
// imported, because nothing under api/ imports from src/; the test checks the
// two stay identical.
export const PERSON_SENT_SID = /^(SM|MM)[0-9a-f]{32}$/i;

/**
 * Lisa's own replies since a person last texted this thread. The loop cap
 * counts these, not every outbound text: Jay Okada's thread (2026-12-08) hit
 * the old cap of 12 with only 8 of them Lisa's (3 were Jake's, 1 a check-in),
 * so his "Tuesday 12/22 11:00 is ok" got no answer and nothing was booked.
 * A loop between two autoresponders has no person in it, so it is still caught.
 */
export function lisaRepliesSincePerson(rows) {
  let n = 0;
  for (let i = (rows || []).length - 1; i >= 0; i--) {
    const r = rows[i];
    if (r.direction !== 'outbound') continue;
    if (PERSON_SENT_SID.test(String(r.related_call_id || ''))) break;
    n++;
  }
  return n;
}
