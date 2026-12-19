// A callback asked for or promised on a phone call (v1.96.4).
//
// Judy, 2026-12-16: Lisa called, Judy said it was a bad time, Lisa asked when
// would be better, Judy said "maybe 2 o'clock", Lisa said mahalo and hung up.
// Nothing recorded the 2 o'clock. No call was made, the "when you're ready,
// reply here" text went out the next day instead, and she hired someone else.
//
// Text and Yelp have caught Lisa's promises since v1.76.0 (_lib/promises.js,
// read from the words actually sent). The phone never did. This file reads a
// finished call, from the words said and not from a flag a model sets:
//
//   callbackAsk(message)   who asked for or promised a callback, the words,
//                          and the time when one was given
//   callbackNotice(...)    the one Telegram line Jake gets about it
//
// What happens next is _lib/callback-queue.js: Lisa makes the call back
// herself and Jake gets one Telegram about it.
//
// Pure functions, no I/O. A new phrasing goes in here, with its sentence added
// to test/callback.test.mjs. A customer who said no is not handled here: the
// caller checks _lib/said-no.js first, and a no always wins.

import { callOutcome, hawaiiParts, firstName } from './call-followup.js';

const WORD_NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const NUM = String.raw`(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)`;
const WORD_MIN = String.raw`(?:thirty|fifteen|forty[- ]five)`;
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const num = (s) => WORD_NUM[String(s).toLowerCase()] ?? Number(s);
const wordMin = (s) => (!s ? 0 : /thirty/.test(s) ? 30 : /fifteen/.test(s) ? 15 : 45);

// Day parts with no clock time: where Lisa aims, and when the part is over.
const PARTS = { morning: [9 * 60, 12 * 60], afternoon: [13 * 60, 17 * 60], evening: [17 * 60 + 30, 19 * 60] };
const LATER_MIN = 120;          // "call me later": the same gap as a no-answer retry
const MAX_DAYS = 7;             // further out than this is not Lisa's to schedule

function norm(s) {
  return String(s || '').toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\ba\.\s?m\b\.?/g, 'am').replace(/\bp\.\s?m\b\.?/g, 'pm')
    // Speech to text writes "2. O'clock" for "two o'clock".
    .replace(/(\d)\s*\.\s*(o'?\s?clock)/g, '$1 $2')
    .replace(/\s+/g, ' ').trim();
}

// A run of digit groups is a phone number being read out, never a time. Speech
// to text wrote "Jake will call you at 8:08. 7. 9254" for a number starting
// 808, and "at 8:08" then read as eight minutes past eight.
const maskNumbers = (text) => String(text || '').replace(/(?:\d[\d:]*[.,\-\s]+){2,}\d+/g, ' (number) ');

const sentences = (text) => String(text || '').replace(/\n+/g, ' ').split(/(?<=[.?!])\s+/).map((s) => s.trim()).filter(Boolean);
const clip = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 240);

const REL_RE = new RegExp(String.raw`\b(?:in|give me|gimme)\s+(?:about |like |maybe |around |another )?(?:(half an hour)|(an hour and a half)|(a couple(?: of)?|a few|an?|${NUM}|\d{1,3})\s*(minutes?|mins?|hours?|hrs?))\b`);

/**
 * The moment a sentence names, read as Hawaii time: "2 o'clock", "tomorrow
 * morning", "in an hour", "after 5", "Monday at 10".
 *
 *   { at: Date, approx, outside, said }
 *     approx   no clock time was given ("this afternoon", "later"), so `at` is
 *              Lisa's pick inside that part of the day
 *     outside  the moment is outside calling hours or too far out to schedule
 *   null       no time in the words
 *
 * A bare hour ("2", "at 9") takes the reading that is still ahead and inside
 * calling hours; the call summary settles it when it names AM or PM.
 * `answer` is set when the words answer "when should we call back?", where a
 * bare "Two." is a time.
 */
export function parseWhen(text, now, { hours = [8, 19], summary = '', answer = false } = {}) {
  const t = norm(maskNumbers(text));
  if (!t) return null;
  const P = hawaiiParts(now);
  const wall = (dayOffset, minutes) => new Date(Date.UTC(P.y, P.mo, P.d + dayOffset, 0, minutes) + 10 * 3600e3);
  const nowMin = P.h * 60 + P.min;
  const inHours = (date) => { const h = hawaiiParts(date).h; return h >= hours[0] && h < hours[1]; };
  const done = (at, approx, said) => ({
    at, approx, said,
    outside: !inHours(at) || at.getTime() - now.getTime() > MAX_DAYS * 24 * 3600e3,
  });

  // "in an hour", "give me 20 minutes"
  const rel = t.match(REL_RE);
  if (rel) {
    let minutes;
    if (rel[1]) minutes = 30;
    else if (rel[2]) minutes = 90;
    else {
      const hoursUnit = /^h/.test(rel[4]);
      const q = rel[3];
      const n = /^an?$/.test(q) ? 1 : /couple/.test(q) ? 2 : /few/.test(q) ? (hoursUnit ? 3 : 10) : num(q);
      minutes = n * (hoursUnit ? 60 : 1);
    }
    if (!Number.isFinite(minutes) || minutes <= 0) return null;
    return done(new Date(now.getTime() + Math.max(5, minutes) * 60e3), false, rel[0]);
  }

  // Which day
  let day = null;
  if (/\bday after tomorrow\b/.test(t)) day = 2;
  else if (/\btomorrow\b/.test(t)) day = 1;
  else if (/\b(?:today|tonight|this (?:morning|afternoon|evening))\b/.test(t)) day = 0;
  else {
    const wd = t.match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
    if (wd) day = ((DAYS.indexOf(wd[1]) - P.dow + 7) % 7) || 7;
  }
  const part = /\bmorning\b/.test(t) ? 'morning'
    : /\bafternoon\b/.test(t) ? 'afternoon'
      : /\b(?:evening|tonight|after work)\b/.test(t) ? 'evening' : null;

  // Which clock time
  let hh = null, mm = 0, mer = null, after = false, said = '';
  let m;
  if ((m = t.match(new RegExp(String.raw`\b(${NUM})(?:[:.](\d{2})| (${WORD_MIN}))?\s?(am|pm)\b`)))) {
    hh = num(m[1]); mm = m[2] ? Number(m[2]) : wordMin(m[3]); mer = m[4];
  } else if ((m = t.match(/\b(\d{1,2}):(\d{2})\b/))) {
    hh = Number(m[1]); mm = Number(m[2]);
  } else if ((m = t.match(new RegExp(String.raw`\bhalf past (${NUM})\b`)))) {
    hh = num(m[1]); mm = 30;
  } else if ((m = t.match(new RegExp(String.raw`\b(${NUM})(?: (${WORD_MIN}))?\s?o'? ?clock\b`)))) {
    hh = num(m[1]); mm = wordMin(m[2]);
  } else if ((m = t.match(new RegExp(String.raw`\b(at|around|about|after|maybe|like|say|probably)\s+(?:like |about |around |maybe )?(${NUM})(?: (${WORD_MIN}))?(?:ish)?(?![:.]?\d)(?!\s*(?:minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|percent|dollars?|bucks|people|guys|times?|or \d|to \d))\b`)))) {
    hh = num(m[2]); mm = wordMin(m[3]); after = m[1] === 'after';
  } else if (/\b(?:noon|midday|lunch ?time|lunch)\b/.test(t)) {
    hh = 12; mer = 'pm'; m = t.match(/\b(?:noon|midday|lunch ?time|lunch)\b/);
  } else if (answer && (m = t.match(new RegExp(String.raw`^\W*(?:(?:um+|uh+|oh|hmm+|well|yeah|yes|sure|okay|ok)\W+)*(?:(?:maybe|like|say|how about|probably|around|about|at|after)\W+)*(${NUM})(?: (${WORD_MIN}))?(?:ish)?\W*(?:(?:please|thanks|thank you|would be (?:good|great|fine)|works|is fine|is good)\W*)*$`)))) {
    hh = num(m[1]); mm = wordMin(m[2]);
  }
  if (m) said = m[0].trim();

  if (hh != null) {
    if (!(mm >= 0 && mm < 60)) return null;
    // 808 is the area code: the start of a number, cut off.
    if (hh === 8 && mm === 8 && !mer) return null;
    let cands;
    if (hh >= 13 && hh <= 23 && !mer) cands = [hh];                 // "14:30"
    else if (hh < 1 || hh > 12) return null;
    else if (mer) cands = [mer === 'am' ? hh % 12 : hh % 12 + 12];
    else if (part === 'morning') cands = [hh % 12];
    else if (part) cands = [hh % 12 + 12];
    else {
      const s = norm(summary).match(new RegExp(String.raw`\b${hh}(?::${String(mm).padStart(2, '0')})?\s?(am|pm)\b`));
      cands = s ? [s[1] === 'am' ? hh % 12 : hh % 12 + 12] : [hh % 12, hh % 12 + 12];
    }
    // "after 5" is not 5 sharp.
    const minute = mm + (after && mm === 0 ? 15 : 0);
    const all = [];
    for (const d of (day != null ? [day] : [0, 1])) for (const h of cands) all.push(wall(d, h * 60 + minute));
    all.sort((a, b) => a - b);
    // A time a few minutes gone still counts: it is dialled at once.
    const ahead = all.filter((at) => at.getTime() >= now.getTime() - 5 * 60e3);
    const pick = ahead.find(inHours) || ahead[0];
    return pick ? done(pick, false, said) : null;
  }

  // A part of the day, no clock time
  if (part) {
    const [start, end] = PARTS[part];
    if (day == null || day === 0) {
      const aim = Math.max(start, nowMin + 45);
      if (aim < end) return done(wall(0, aim), true, part);
      if (day === 0) return null;                  // "this afternoon", said at 5 PM
      return done(wall(1, start), true, part);     // "in the morning", said at 3 PM
    }
    return done(wall(day, start), true, part);
  }

  // A day, nothing else
  if (day != null && day > 0) return done(wall(day, 10 * 60), true, DAYS.find((d) => t.includes(d)) || 'tomorrow');

  // "later", "in a bit"
  if (day === 0 || /\b(?:later|in a (?:little )?(?:bit|while)|a little later)\b/.test(t)) {
    return done(new Date(now.getTime() + LATER_MIN * 60e3), true, 'later');
  }
  return null;
}

// ─── Reading the call ────────────────────────────────────────────────────────

/** The call as [{ who: 'lisa' | 'customer', text }], one entry per turn. */
export function callTurns(message) {
  const msgs = message?.artifact?.messages || message?.messages || message?.call?.messages;
  let turns = [];
  if (Array.isArray(msgs)) {
    turns = msgs
      .filter((m) => ['user', 'bot', 'assistant'].includes(m?.role) && (m.message || m.content))
      .map((m) => ({ who: m.role === 'user' ? 'customer' : 'lisa', text: String(m.message || m.content) }));
  }
  if (!turns.some((t) => t.who === 'customer')) {
    // The flat transcript: "AI: ..." and "User: ..." lines.
    turns = [];
    const flat = message?.artifact?.transcript || message?.transcript || message?.call?.transcript || '';
    for (const line of String(flat).split('\n')) {
      const m = line.match(/^\s*(AI|Assistant|Bot|User|Customer)\s*:\s*(.*)$/i);
      if (m) turns.push({ who: /^(user|customer)$/i.test(m[1]) ? 'customer' : 'lisa', text: m[2] });
      else if (turns.length && line.trim()) turns[turns.length - 1].text += ' ' + line.trim();
    }
  }
  // Speech to text splits one answer across entries ("Um, maybe 2." "O'clock?").
  const merged = [];
  for (const t of turns) {
    const last = merged[merged.length - 1];
    if (last && last.who === t.who) last.text += ' ' + t.text;
    else merged.push({ ...t });
  }
  return merged;
}

// Lisa asking when to call back.
const LISA_ASKS = /\b(?:when|what time|what day|better time|good time|best time|another time|different time)\b[^.?!]{0,60}\b(?:call|try|reach|ring)(?:ing)?\s+(?:you|back)\b/i;

// Lisa saying we will call. A statement, never a question.
const LISA_PROMISES = /\b(?:we|i|someone|somebody|the team|our team|the office|jake|the plumber|the tech|the technician|he|she|they|one of (?:us|the guys|our plumbers))\s*(?:'ll|will|is going to|are going to)\s+(?:definitely |just |also )?(?:give you a (?:call|ring)|call|ring|phone|try)(?!\s+(?:us|the office|me|this number))\b/i;

// The customer asking us to call them.
const WANTS = new RegExp([
  String.raw`\b(?:call|ring|phone|try)\s+(?:me|us)\s+(?:back|again|later|tomorrow|tonight|at|around|about|after|in|on|this|next|when|some other|another)\b`,
  String.raw`\b(?:can|could|would|will) (?:you|you guys|someone|somebody|he|she|they|jake)\s+(?:please\s+|just\s+)?(?:call|ring|phone|try)(?:\s+me)?\s+(?:back|later|tomorrow|tonight|at|around|about|after|in|on|this|next|another)\b`,
  String.raw`\b(?:have|get) (?:him|her|them|someone|somebody|jake|the plumber|the owner)\s+(?:to\s+)?(?:call|ring|phone)\s+(?:me|us)\b`,
  String.raw`\bcall\s+back\s+(?:later|tomorrow|tonight|at|around|about|after|in|on|this|another)\b`,
].join('|'), 'i');
// "They didn't call me back", "don't call me again": not a request. The no
// has to sit right on the verb: "It isn't a good time, can you call me back"
// is one.
const NOT_A_REQUEST = /\b(?:\w+n't|do not|did not|never|stop|quit|no need to|nobody|no one)\s+(?:\w+\s+){0,2}$/i;

// The customer saying THEY will call us. Not ours to return.
const THEY_WILL_CALL = /\b(?:i'?ll|i will|i can|i'm going to|i am going to|i'm gonna|let me|we'?ll|we will|can i|could i|i'd rather|i would rather|i'll have to)\s+(?:just\s+|have to\s+)?(?:give you(?: guys)? a (?:call|ring)|call|ring|phone|get back to)\b/i;
const REFUSES = /\b(?:don'?t|do not|no need to|please don'?t|stop|never)\s+(?:call|bother|contact)/i;

// After they asked: they took it back, or a visit got booked on this call.
const TAKEN_BACK = /\b(?:now is (?:fine|okay|ok|good)|now's (?:fine|okay|ok|good)|now works|go ahead|never ?mind|actually,? (?:i have|i've got) (?:a |some )?(?:minute|time))\b/i;
const BOOKED = /\byou(?:'re| are) all set for\b|\b(?:booked|scheduled) (?:you )?(?:in )?for\b/i;
const settledAfter = (turns, i) => turns.slice(i + 1).some((t) => (t.who === 'customer' ? TAKEN_BACK : BOOKED).test(t.text));

// The call summary saying we owe a call. Whose call it is must be plain:
// "asked them to call back" is the customer's to make, not ours.
const SUMMARY_OURS = new RegExp([
  String.raw`\b(?:asked|wants?|wanted|needs?|needed|requested|would like)\b[^.]{0,40}\b(?:us|you|your team|the team|the office|lisa|jake|someone)\b[^.]{0,20}\bto (?:call|ring|phone|try)\b[^.]{0,30}\b(?:back|again|later|at|tomorrow)\b`,
  String.raw`\bpromised (?:a |them a |her a |him a )?call ?back\b`,
  String.raw`\bplease call (?:them|her|him) back\b`,
  String.raw`\b(?:we|you|your team|the team|jake|lisa)(?:'ll| will) call (?:them|her|him) back\b`,
].join('|'), 'i');

function wants(text) {
  for (const s of sentences(text)) {
    const m = s.match(WANTS);
    if (m && !NOT_A_REQUEST.test(s.slice(0, m.index))) return true;
  }
  return false;
}

/** When the call ended, as a Date. */
export function callEndedAt(message) {
  const d = new Date(message?.endedAt || message?.call?.endedAt || Date.now());
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

/**
 * A callback asked for or promised on this call, or null.
 *
 *   by       'customer' they asked us to call, or answered Lisa's "when is
 *                       better?" with a time
 *            'lisa'     Lisa said we will call and they had not asked
 *            'summary'  only the call summary says a call is owed; enough to
 *                       tell Jake, never enough to dial on
 *   quote    the words that decided it
 *   promise  Lisa's own sentence when she said we will call, else null
 *   when     the Date they asked for, read from the transcript only, or null
 *   approx   no clock time was said, the time is Lisa's pick ("this afternoon")
 *   outside  the time is outside calling hours or more than a week out
 *
 * A voicemail or an unanswered call never yields one, and the customer saying
 * "I'll call you back" is their call to make, not ours.
 */
export function callbackAsk(message, { now = null, hours = [8, 19] } = {}) {
  const outcome = callOutcome(message);
  if (outcome === 'voicemail' || outcome === 'no_answer') return null;
  const at = now || callEndedAt(message);
  const turns = callTurns(message).map((t) => ({ ...t, text: maskNumbers(t.text) }));
  const summary = String(message?.analysis?.summary || message?.summary || '');
  const opts = { hours, summary };

  let customer = null, lisa = null;
  turns.forEach((t, i) => {
    if (t.who === 'lisa') {
      for (const s of sentences(t.text)) {
        if (/\?\s*$/.test(s) || !LISA_PROMISES.test(s)) continue;
        lisa = { i, quote: clip(s), when: parseWhen(s, at, opts) };
      }
      if (LISA_ASKS.test(t.text)) {
        const a = turns[i + 1];
        if (a && a.who === 'customer' && !THEY_WILL_CALL.test(a.text) && !REFUSES.test(a.text)) {
          const when = parseWhen(a.text, at, { ...opts, answer: true });
          if (when) customer = { i: i + 1, quote: clip(a.text), when };
        }
      }
    } else if (wants(t.text)) {
      let when = parseWhen(t.text, at, opts);
      // "Can you call me back?" "Sure, what time?" "Three."
      const q = turns[i + 1], a = turns[i + 2];
      if (!when && q?.who === 'lisa' && /\b(?:when|what time|what day)\b/i.test(q.text) && a?.who === 'customer') {
        when = parseWhen(a.text, at, { ...opts, answer: true });
      }
      if (!(customer && customer.i === i && customer.when && !when)) customer = { i, quote: clip(t.text), when };
    }
  });
  // They asked, then the call carried on and sorted itself out: "actually now
  // is fine", or a visit was booked before they hung up.
  if (customer && settledAfter(turns, customer.i)) customer = null;

  const owed = sentences(summary).find((s) => SUMMARY_OURS.test(s));
  if (!customer && !lisa && !owed) return null;

  // The time: what Lisa confirmed after they asked, else what they said.
  const src = lisa?.when && (!customer || lisa.i > customer.i) ? lisa
    : customer?.when ? customer
      : lisa?.when ? lisa : null;
  return {
    by: customer ? 'customer' : lisa ? 'lisa' : 'summary',
    quote: (customer || lisa)?.quote || clip(owed),
    promise: lisa?.quote || null,
    when: src?.when.at || null,
    approx: !!src?.when.approx,
    outside: !!src?.when.outside,
  };
}

// ─── What Jake is told ───────────────────────────────────────────────────────

/** "at 2:00 PM today", "at 9:00 AM tomorrow", "on Mon, Dec 21 at 10:00 AM". */
export function whenLabel(date, now = new Date()) {
  const time = date.toLocaleString('en-US', { timeZone: 'Pacific/Honolulu', hour: 'numeric', minute: '2-digit' });
  const a = hawaiiParts(now), b = hawaiiParts(date);
  const days = Math.round((Date.UTC(b.y, b.mo, b.d) - Date.UTC(a.y, a.mo, a.d)) / 86400e3);
  if (days === 0) return `at ${time} today`;
  if (days === 1) return `at ${time} tomorrow`;
  const day = date.toLocaleString('en-US', { timeZone: 'Pacific/Honolulu', weekday: 'short', month: 'short', day: 'numeric' });
  return `on ${day} at ${time}`;
}

export function prettyPhone(phone) {
  const d = String(phone || '').replace(/\D/g, '').slice(-10);
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : String(phone || '');
}

/**
 * The one Telegram message about a callback. Jake gets it every time (his
 * words, 2026-12-18: "I still want notification via telegram though").
 *   scheduled   Lisa will make the call at `when`; queueId is the call's number
 *   picked      nobody said a clock time, so `when` is her pick
 *   reason      why she has not scheduled it:
 *               'outside_hours'   they named a time outside calling hours
 *               'too_far'         more than a week out
 *               'too_many'        `count` call backs in a row already
 *               'second_promise'  Lisa promised again on a call back, and they
 *                                 had not asked
 *               'summary_only'    only the call summary says one is owed
 *               'sales_call'      they rang to sell something
 *               'queue_failed'    she tried to schedule it and could not
 */
export function callbackNotice({ ask, name, phone, inbound = false, scheduled, when = null, picked = false, queueId, reason, count, topic, estimateId, now = new Date(), hours = [8, 19] }) {
  const first = firstName(name);
  const who = first || `The caller at ${prettyPhone(phone)}`;
  const whom = first || 'a caller';
  const at = when ? whenLabel(when, now) : '';
  const words = ask.by === 'summary' ? `Call summary: "${ask.quote}"`
    : ask.by === 'lisa' ? `She said: "${ask.quote}"`
      : `They said: "${ask.quote}"`;
  const lead = ask.by === 'lisa' ? `Lisa told ${whom} we would call back.`
    : inbound ? `${who} rang and asked for a call back.`
      : `${who} asked Lisa to call back.`;
  const ref = [prettyPhone(phone), estimateId].filter(Boolean).join(', ');

  if (scheduled) {
    const time = picked ? `No exact time was said, so she will call ${at}.` : `She will call ${at}.`;
    return `Callback set. ${lead} ${time}\n${words}\n`
      + `${topic ? `It is about ${topic}. ` : ''}To stop it, tell Lani: cancel call ${queueId}. Their number: ${ref}.`;
  }
  const clock = (h) => `${h % 12 || 12} ${h < 12 || h === 24 ? 'AM' : 'PM'}`;
  const why = {
    outside_hours: `They asked for ${at.replace(/^(at|on) /, '')}, which is outside her calling hours (${clock(hours[0])} to ${clock(hours[1])}), so she has not scheduled it.`,
    too_far: `They asked for ${at.replace(/^(at|on) /, '')}, more than a week out, so she has not scheduled it.`,
    too_many: `That is ${count} call backs in a row, so Lisa has stopped there.`,
    second_promise: 'That was already a call back, so she will not schedule another on her own.',
    summary_only: 'Lisa could not find it in what was said on the call, so she has not scheduled one.',
    sales_call: 'It looked like a sales call, so she has not scheduled one.',
    queue_failed: 'Lisa tried to schedule it and could not.',
  }[reason] || 'Nothing is scheduled.';
  const head = reason === 'summary_only' ? `A call summary says ${whom} is owed a call back.` : lead;
  return `Callback not set. ${head} ${why}\n${words}\n${ref}`;
}
