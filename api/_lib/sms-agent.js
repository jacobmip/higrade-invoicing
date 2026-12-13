// Lisa answers texts, and tries to end up with an appointment.
//
// Why this exists: on 2026-10-26 at 20:32 a woman called Lianne texted the
// business line about a dead garbage disposal and a slow kitchen drain. It was
// logged, Jake was emailed, and nobody replied. She is still not a client and
// has no estimate. That is the whole business case. A text that sits unanswered
// is the same lost job as a Yelp message that sits unanswered, and the Yelp
// ledger already has one of those on record.
//
// The goal of a reply is NOT to be helpful in the abstract. It is to get to a
// booked visit at a known address, because that is the only thing that turns a
// text into money. Everything in the prompt below is bent toward that.
//
// Shape: the model gets the whole thread and returns JSON, one short reply plus
// whatever facts it has managed to pin down. When it has enough, this files the
// lead through the same create_estimate_from_lead() that Lisa's phone calls use,
// so an SMS booking lands on the calendar exactly like a phone booking.
//
// Raw fetch rather than the Anthropic SDK, matching api/ai.js and
// api/ai-estimator.js, which is also all this file needs.

import { knownNameForPhone } from './known-name.js';
import { fixFiledAddress, splitAddress, clientFieldsFrom } from './address-split.js';
import { otherChannelsBlock, clientFactsBlock } from './client-history.js';
import { rpc, getSetting, sendTwilioSms } from './sms.js';
import { checkAppointment, speakSlot } from './availability-check.js';
import { visitHours, afterHoursFeeLine, afterHoursFeeTold, HOURS_LINE, MOVE_HOURS_LINE, FIRST_START_MIN, LAST_REGULAR_START_MIN, LAST_AFTER_HOURS_START_MIN } from './visit-hours.js';
import { openSlots, otherOpenTimes, requestedDates, moveDates, upcomingVisits, requestChange, speakVisit } from './yelp-booking.js';
import { guardBody, dropName, namedRecently, claimsBooking, MOVE_WORDS, DAY_NO_GOOD, asksToMove, continuesMove, partOfDay, lisaRepliesSincePerson } from './lisa-guards.js';
import { sendTelegram } from './telegram.js';
import { lisaMoveVisit } from './visit-move.js';
import { estimateJob, estimatePrompt, estimateNote, PRICE_ASK } from './estimate-agent.js';
import { lisaIdentity, lisaSoul } from './lisa-soul.js';
import { telegramNotify } from './convert-estimate.js';
import { promisedFollowUp } from './promises.js';
import { serviceFees, serviceFeeRule } from './service-fees.js';
import { verifyAddress, addressQuestion, sameAddress, clientAddressFields } from './address-verify.js';

const ANTHROPIC = 'https://api.anthropic.com/v1/messages';
// A reply that loses a job costs vastly more than the model does. At roughly
// 1.5K tokens in and 150 out this is under a cent a message.
const MODEL = 'claude-opus-5-5';
// Same origin the webhook is served from; see api/sms-inbound.js.
const APP_URL = process.env.APP_URL || 'https://higrade-invoicing.vercel.app';

// Twilio handles STOP itself for a registered A2P campaign, but it only blocks
// the SEND. Generating a reply to someone who just opted out is both pointless
// and the kind of thing that gets a campaign reviewed, so stop earlier.
const OPT_OUT = /^\s*(stop|stopall|unsubscribe|cancel|end|quit|revoke|optout|opt-out)\b/i;
const HELP = /^\s*help\b/i;
// A tapback ("Liked ...", "Reacted 👍 to ...") is not a message. Lisa answered
// Lynn's thumbs-up with a send-off, 2026-11-18.
const TAPBACK = /^\s*(reacted\s+\S+\s+to|liked|loved|laughed at|emphasized|questioned|disliked|removed an? \S+ from)\s+[“"']/i;
const HELP_REPLY =
  'HI Grade Plumbing LLC, Oahu. Call or text 808-444-5450 for plumbing service. ' +
  'Reply STOP to opt out.';

// A loop between two autoresponders is the failure mode that burns money and
// credibility at the same time. Hard ceiling on Lisa's own replies since a
// person last texted the thread (lisaRepliesSincePerson). It used to count
// every outbound text, Jake's included, and went silent on a real customer
// mid-booking (Jay Okada, 2026-12-08). Hitting it now tells Jake on Telegram.
const MAX_REPLIES_PER_THREAD = 12;
// Meant to block autoresponder loops, not a real person answering. A human
// replying 15-45 seconds after our text is normal, so keep this short.
const MIN_SECONDS_BETWEEN_REPLIES = 15;

function supabaseUrl() {
  return process.env.SUPABASE_URL || 'https://cwhgcxxszyvevjpbnnkc.supabase.co';
}
function supabaseKey() {
  return process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
}

// create_estimate_from_lead validates against 'lead_secret', NOT 'sms_webhook_secret'.
// The two are different values. Using the wrong one causes every filing attempt to fail
// with FORBIDDEN inside the RPC, silently caught by the caller's try/catch. That is
// exactly why Jennifer's toilet emergency produced a reply ("You got it, see you at 4!")
// but no estimate, no client, and no calendar event.
async function leadSecret() {
  return process.env.LEAD_SECRET || (await getSetting('lead_secret'));
}

async function select(path) {
  const k = supabaseKey();
  const res = await fetch(`${supabaseUrl()}/rest/v1/${path}`, {
    headers: { apikey: k, Authorization: `Bearer ${k}` },
  });
  if (!res.ok) return [];
  return res.json().catch(() => []);
}

function hawaiiNow() {
  // The database runs UTC and every date Lisa says out loud is Hawaii time.
  // This is the same ten-hour correction migration 048 had to learn the hard way.
  const d = new Date(Date.now() - 10 * 3600 * 1000);
  return {
    iso: d.toISOString().slice(0, 10),
    pretty: d.toISOString().replace('T', ' ').slice(0, 16),
    weekday: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getUTCDay()],
  };
}

// A visit date that has passed is history, not a booking. EST1211 kept its
// 11/13 estimate visit in gcal_date, so "Friday at 4:30" read as THIS Friday
// and Lisa would not book the install (Mariane, 2026-11-17).
const isUpcoming = (d) => !!d && String(d).slice(0, 10) >= hawaiiNow().iso;

function firstNameOf(name) {
  if (!name) return name;
  if (/\b(LLC|Inc|Corp|Construction|Contracting|Services|Co\.|Company)\b/i.test(name)) return name;
  return name.trim().split(/\s+/)[0];
}

// v1.76.0: openEstimateDate / Problem / Urgency were read here but never
// passed in. Every draft threw "openEstimateProblem is not defined" from
// v1.50.0 (2026-11-03) on, so text Lisa answered nobody for eight days.
// Who Lisa is and every rule she follows live in lisa-soul.js, shared with
// Yelp (and the phone prompt). Only text's own format and fields are here.
function systemPrompt({ now, clientName, hasOpenEstimate, openEstimateDate, openEstimateProblem, openEstimateUrgency, catalog, estimate = '', fees = serviceFees([]), history = '', slots = [], visits = [] }) {
  const times = slots?.length
    ? slots.map((x) => `- ${x.spoken} [${x.start}]${x.asked ? ' (a day they asked about)' : ''}`).join('\n')
      + (slots.fullDays?.length ? `\nFully booked, checked just now: ${slots.fullDays.join(', ')}.` : '')
      + '\nOnly these days were checked. Never say any other day is unavailable, and never put forward a day or date that is not on this list as an option: you have not checked it. If they want a different day, ask what time works that day and set appointment, the system checks it.'
    : '(No open times listed. If they want a time, ask what day and time window works for them. Never offer a day or date of your own: you have not seen the calendar.)';
  return `${lisaIdentity('text')}

Right now it is ${now.weekday}, ${now.pretty} in Hawaii. Today's date is ${now.iso}. Work out every date from that and never guess a year.

WHO THIS IS
${clientName ? `An existing customer: ${firstNameOf(clientName)}. Full name on file: ${clientName}. Greet them by name once and do not ask who they are.` : 'You do not know this person yet. Get their name naturally, not as an interrogation, and not before you know what is wrong.'}
You already have their phone number: they texted you.
${visits?.length ? `Their upcoming visits (Hawaii time):\n${visits.map((v) => `- ${speakVisit(v.start)}${v.what ? `, ${v.what}` : ''} (${v.doc}) [visit_start ${v.start}]`).join('\n')}` : (hasOpenEstimate && openEstimateDate ? `They have a visit SCHEDULED for ${String(openEstimateDate).slice(0, 16).replace('T', ' at ')} Hawaii time.` : '')}
${hasOpenEstimate ? 'They already have a visit booked: do not book a new one. Confirm it, or move it if they ask. The address and the job are already on that booking: do not ask them to confirm either.' : ''}
${!hasOpenEstimate && openEstimateProblem ? `From their phone call, the team already knows the issue is "${openEstimateProblem}"${openEstimateUrgency ? ` (${openEstimateUrgency})` : ''}. Do not ask them to describe it again.` : ''}
${history ? `\n${history}\n` : ''}
OPEN TIMES ON THE CALENDAR (offer these by name, never invent others)
${times}

${lisaSoul({ channel: 'text', fees })}

ON TEXT
- Booking a new visit: once you have what is wrong, the service address and an agreed time, set ready_to_file true with appointment set to that time. If they only confirm ("Okay", "Yes") a time you offered and the address is confirmed in this thread, set ready_to_file true and fill appointment with that time. Never set ready_to_file without an address.
- Work on an estimate already sent: set appointment and estimate_id, keep ready_to_file false.
- Moving a visit: action "reschedule" with visit_start and new_time. Cancelling: action "cancel" with visit_start. Where is the tech: action "where_is_tech".

FORMAT
- Short: one or two sentences, under 300 characters. It is a text, not an email.
- Do not sign your name on every message, and no greeting after the first one.
- Do not write the more-or-less-in-person line after a price, it is added for you.
${estimate || '\n(No ESTIMATE this turn: give no job price. The service call fee is still fine.)'}
${catalog ? `\nSERVICE NAMES (only for "services" when you file, put the ONE best match; never a source of prices):\n${catalog}` : ''}

RESPOND WITH ONLY THIS JSON, no markdown fences, no narration:
{
  "reply": "the text message to send, or an empty string to send nothing",
  "spam": false,
  "needs_human": false,
  "ready_to_file": false,
  "name": "their full name if you have it, else empty",
  "email": "their email address if you have it, else empty",
  "address": "full service address with unit if you have it, else empty",
  "problem": "what is wrong, in their words, one or two sentences",
  "appointment": "YYYY-MM-DDTHH:MM in Hawaii time if agreed, else empty",
  "estimate_id": "the estimate number when this appointment is for work on an estimate already sent to them, else empty",
  "action": "none | where_is_tech | reschedule | cancel",
  "visit_start": "the [visit_start] value of the visit they mean, else empty",
  "new_time": "YYYY-MM-DDTHH:MM for a reschedule, else empty",
  "urgency": "emergency, urgent, or routine",
  "services": ["exact price book name"],
  "note": "one short line for the office if there is something they should know, else empty"
}`;
}

// The same flat-rate catalog the phone assistant prices from, so an SMS lead
// and a phone lead for the same problem land on the same line item.
async function priceCatalog() {
  const rows = await select('saved_items?select=name,price&order=name.asc&limit=120');
  if (!Array.isArray(rows) || !rows.length) return { text: '', prices: [] };
  return {
    // Names only, for `services` when she files. Prices come from the
    // estimate agent now (2026-11-12), never from here.
    text: rows.map((r) => r.name).filter(Boolean).join('\n'),
    prices: rows.map((r) => ({ name: r.name, price: Number(r.price) })),
  };
}

// A phone number's whole history is NOT the conversation. Found on the first
// preview, 2026-10-27: Jake's thread held five messages from 2026-09-06/07 (a
// shower valve photo and an address, from testing) and one from today about a
// water heater. Given all six, the model opened with "got the photo and the
// address" and offered to file the lead against the September address. Every
// word of that was true of September and wrong about today.
//
// So the conversation being answered ends at a gap: more than
// CONVERSATION_GAP_HOURS of silence starts a new one. Everything before it is
// still given to Lisa, dated, as history (otherChannelsBlock), never as turns.
const CONVERSATION_GAP_HOURS = 12;
const THREAD_MAX_AGE_DAYS = 14;

async function thread(phone) {
  const since = new Date(Date.now() - THREAD_MAX_AGE_DAYS * 86400 * 1000).toISOString();
  const rows = await select(
    `client_messages?phone_number=eq.${encodeURIComponent(phone)}` +
    `&created_at=gte.${encodeURIComponent(since)}` +
    '&select=id,direction,body,created_at,media,related_call_id&order=created_at.asc&limit=40'
  );
  if (!Array.isArray(rows) || !rows.length) return [];

  // Walk back from the newest message and stop at the first big gap.
  let start = rows.length - 1;
  for (let i = rows.length - 1; i > 0; i--) {
    const gap = (new Date(rows[i].created_at) - new Date(rows[i - 1].created_at)) / 3600000;
    if (gap > CONVERSATION_GAP_HOURS) break;
    start = i - 1;
  }
  // What came before the gap is not the conversation, but it is context
  // (Zoe, 2026-11-12: "install it" 21 hours later got "install what?"). It
  // reaches the prompt through otherChannelsBlock, the whole history.
  return rows.slice(start);
}

// Estimates already sent to this phone (last 60 days, not deleted): number,
// date, status and scope, so "when can you install it?" has an "it".
async function sentEstimatesBlock(phone) {
  const last10 = String(phone || '').replace(/\D/g, '').slice(-10);
  if (last10.length !== 10) return '';
  try {
    const since = new Date(Date.now() - 60 * 86400e3).toISOString();
    const ests = await select(`invoices?client_info->>phone=ilike.${encodeURIComponent(fuzzyPhone(last10))}`
      + `&type=eq.estimate&deleted_at=is.null&status=in.(sent,pending,approved)&created_at=gte.${encodeURIComponent(since)}`
      + '&select=id,date,status,gcal_date,notes&order=created_at.desc&limit=3');
    if (!Array.isArray(ests) || !ests.length) return '';
    const ids = ests.map((e) => e.id).join(',');
    const items = await select(`invoice_items?invoice_id=in.(${encodeURIComponent(ids)})&select=invoice_id,name,description,qty&order=sort_order`);
    const lines = ests.map((e) => {
      const its = (Array.isArray(items) ? items : []).filter((i) => i.invoice_id === e.id)
        .map((i) => `${Number(i.qty) > 1 ? `${i.qty} x ` : ''}${i.name}${i.description ? ` (${String(i.description).replace(/\s*\n\s*/g, '; ').slice(0, 220)})` : ''}`);
      const signed = e.status === 'approved';
      return `- ${e.id}, sent ${e.date}, ${signed ? 'APPROVED' : 'not approved yet'}${!e.gcal_date ? ', not scheduled' : isUpcoming(e.gcal_date) ? `, scheduled ${String(e.gcal_date).slice(0, 16).replace('T', ' at ')}` : `, last visit ${String(e.gcal_date).slice(0, 16).replace('T', ' at ')} (already happened, nothing booked now)`}: ${its.join('; ') || 'no line items'}${e.notes ? `. Notes on it: ${String(e.notes).slice(0, 200)}` : ''}`;
    });
    return `ESTIMATES ALREADY SENT TO THIS CUSTOMER (the link to each is in the thread):
${lines.join('\n')}
When they say "it", "the job" or "the install", they mean this work. Never ask what they want done when an estimate above covers it.
If they want to schedule work from an estimate that is not scheduled yet, book it yourself, the same way you book any visit: agree a day and time, then set appointment to it and set estimate_id to that estimate's number (e.g. "EST1209"). The visit goes on that estimate, so never ask for the problem again and keep ready_to_file false (it is not a new lead). Approval is NOT needed to schedule: never ask them to approve or sign it first, and do not bring approval up. If it already shows scheduled, tell them that time and do not rebook.`;
  } catch { return ''; }
}

/** "[sent 2 photos]" for a text that carried pictures, '' for none. */
export function photoNote(media) {
  const n = Array.isArray(media) ? media.filter((m) => m && !m.failed).length : 0;
  return n ? `[sent ${n === 1 ? 'a photo' : `${n} photos`}]` : '';
}

export function asMessages(rows) {
  // Their texts are the user turns, ours are the assistant turns. Consecutive
  // same-role messages are legal and the API merges them. A picture-only text
  // is a turn too (Alana, 2026-11-14: two photos of her faucet were dropped
  // from the thread, so Lisa asked "what did you want to check?").
  return rows
    .map((r) => {
      const text = r.body === '(no text)' ? '' : String(r.body || '').trim();
      const content = [text, photoNote(r.media)].filter(Boolean).join('\n');
      return content ? { role: r.direction === 'inbound' ? 'user' : 'assistant', content } : null;
    })
    .filter(Boolean);
}

// Customers send a burst: "Just in case" then two photos, six seconds apart
// (Alana, 2026-11-14). Each text used to start its own reply, all three read
// the thread before any reply existed, and she got three texts in seven
// seconds. Now each text waits, and only the newest one in the burst answers,
// with the whole burst in front of it.
export const BURST_WAIT_MS = 8000;
/** True when a newer text from them has arrived since messageId. */
export function newerInbound(rows, messageId) {
  if (!messageId) return false;
  const ins = rows.filter((r) => r.direction === 'inbound');
  const newest = ins[ins.length - 1];
  return !!newest && newest.id !== messageId && ins.some((r) => r.id === messageId);
}

function parseJson(text) {
  const t = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(t); } catch {}
  const m = t.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  return null;
}

/**
 * Decide what Lisa would say next in a thread, without sending anything.
 * Exported so the preview path and the live path share one prompt.
 */
// testRows: a made-up thread for dry runs (nothing is sent from draftReply).
// A text asking to move a booked visit.
// MOVE_WORDS, DAY_NO_GOOD and asksToMove (lisa-guards.js) are WANTS_CHANGE
// without its clock-time part: words that mean move the visit.
// Words that add work to a booked visit rather than move it.
const ADDS_WORK = /\b(also|too|as well|while (you'?re|you are) (here|there|at it|out))\b/i;
export const WANTS_CHANGE = /\b(later|earlier|move|change|reschedul\w*|push (it )?back|instead|another (day|time)|different (day|time)|can'?t make|any ?way)\b|\b\d{1,2}(:\d{2})?\s?(am|pm)\b|\bat \d{1,2}\b/i;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/**
 * True when every day and clock time a reply names is one Lisa was handed:
 * an open time on the list, or the customer's own booked visit. A reply that
 * offers real open times for a move goes out as written; one naming any other
 * day or time is still replaced by the booked-visit guard.
 * @param {string} reply
 * @param {string[]} times 'YYYY-MM-DDTHH:MM' she may name
 * @param {string[]} [days] 'YYYY-MM-DD' she may name with no time: the days
 *   the calendar just showed as fully booked ("Tuesday Dec 15 is full, but...")
 */
export function namesOnlyListedTimes(reply, times, days = []) {
  const known = [...times, ...days].filter(Boolean).map((t) => String(t).slice(0, 16)).map((t) => {
    const d = new Date(`${t.slice(0, 10)}T00:00:00Z`);
    const h = Number(t.slice(11, 13)), mm = t.slice(14, 16);
    return {
      weekday: WEEKDAYS[d.getUTCDay()],
      date: `${d.getUTCMonth() + 1}/${d.getUTCDate()}`,
      clock: t.length < 16 ? null : `${h % 12 === 0 ? 12 : h % 12}${mm === '00' ? '' : ':' + mm}${h < 12 ? 'am' : 'pm'}`,
      iso: t.slice(0, 10),
    };
  });
  const text = String(reply || '');
  const has = (key, v) => known.some((k) => k[key] === v);
  for (const m of text.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s?(AM|PM)\b/gi)) {
    if (!has('clock', `${Number(m[1])}${m[2] && m[2] !== '00' ? ':' + m[2] : ''}${m[3].toLowerCase()}`)) return false;
  }
  // A weekday counts when it is pinned to a time or a date ("Thursday at 11
  // AM", "Tuesday Dec 22", "Friday morning"). "If a later Tuesday or Thursday
  // suits you better, tell me the day" offers nothing and is left alone.
  const pinned = new RegExp(`\\b((?:sun|mon|tues|wednes|thurs|fri|satur)day)\\b(?=,?\\s+(?:at\\s+\\d|\\d|(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)|(?:${MONTHS.join('|')})[a-z]*\\.?\\s+\\d|morning|afternoon|evening))`, 'gi');
  for (const m of text.matchAll(pinned)) {
    if (!has('weekday', m[1].toLowerCase())) return false;
  }
  for (const m of text.matchAll(new RegExp(`\\b(${MONTHS.join('|')})[a-z]*\\.? (\\d{1,2})\\b`, 'gi'))) {
    const mon = MONTHS.findIndex((x) => x.toLowerCase() === m[1].slice(0, 3).toLowerCase()) + 1;
    if (!has('date', `${mon}/${Number(m[2])}`)) return false;
  }
  for (const m of text.matchAll(/\b(1[0-2]|0?[1-9])\/([12]\d|3[01]|0?[1-9])\b/g)) {
    if (!has('date', `${Number(m[1])}/${Number(m[2])}`)) return false;
  }
  const today = hawaiiNow().iso;
  const tomorrow = new Date(new Date(`${today}T00:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10);
  if (/\btoday\b/i.test(text) && !has('iso', today)) return false;
  if (/\btomorrow\b/i.test(text) && !has('iso', tomorrow)) return false;
  return true;
}

export async function draftReply({ phone, clientName, clientId = null, hasOpenEstimate, openEstimateDate, openEstimateProblem, openEstimateUrgency, testRows = null, testHistory = null, testVisits = null }) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY not configured');

  const rows = testRows || await thread(phone);
  const messages = asMessages(rows);
  if (!messages.length) return { skip: 'nothing in the thread to answer' };
  if (messages[messages.length - 1].role !== 'user') {
    return { skip: 'the last word in this thread is already ours' };
  }

  const customerText = rows.filter((r) => r.direction === 'inbound').map((r) => String(r.body || '')).join('\n');
  const lastIn = String(rows[rows.length - 1]?.body || '');
  // They asked about price: the estimate agent prices the job while the rest
  // of the context loads (same as Yelp). It has a deadline so a slow search
  // never costs the customer their reply.
  const estimating = PRICE_ASK.test(lastIn) && !hasOpenEstimate
    ? estimateJob({ job: customerText.slice(-2500), deadlineMs: 15000 }).catch((e) => ({ ok: false, error: String(e.message || e) }))
    : null;
  const { text: catalog, prices } = await priceCatalog();
  // A booked customer is not shopping for a time, so they get no list (Dan,
  // 2026-11-09: "Thanks" came back as his own time re-offered). One asking to
  // move the visit is. With no list Lisa named days herself and two were in a
  // blocked week (Jay Okada, 2026-12-08). The day they are turning down is
  // not one of the days to look at first.
  // An answer to our own "what other time works?" is part of the move too
  // (continuesMove), and the days it builds on can be in their text before
  // ("Next Tuesday at same time", then "Afternoon be ok": Jay, 2026-12-08).
  const ourLastText = String([...rows].reverse().find((r) => r.direction === 'outbound')?.body || '');
  const continuing = !!hasOpenEstimate && !asksToMove(lastIn) && continuesMove(ourLastText);
  const movingVisit = !!hasOpenEstimate && (asksToMove(lastIn) || continuing);
  const recentIn = continuing ? rows.filter((r) => r.direction === 'inbound').slice(-3).map((r) => r.body || '').join('\n') : lastIn;
  const bookedDay = String(openEstimateDate || '').slice(0, 10);
  const slots = hasOpenEstimate && !movingVisit ? []
    : await openSlots({ prefer: movingVisit ? moveDates(recentIn, [bookedDay]) : requestedDates(lastIn), part: partOfDay(lastIn), skip: movingVisit ? [bookedDay] : [] }).catch(() => []);
  const visits = testVisits || (clientId ? await upcomingVisits(clientId).catch(() => []) : []);
  const est = estimating ? await estimating : null;
  const res = await fetch(ANTHROPIC, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: MODEL,
      // Thinking counts against this. At 1200 a harder turn spent 1031 on
      // thinking and the JSON was cut off, so the customer got no reply at all.
      max_tokens: 4000,
      system: systemPrompt({
        now: hawaiiNow(),
        clientName,
        hasOpenEstimate,
        openEstimateDate,
        openEstimateProblem,
        openEstimateUrgency,
        catalog,
        estimate: estimatePrompt(est),
        slots,
        visits,
        fees: serviceFees(prices),
        // Everything ever said with this customer, every channel and every
        // number on their record, plus what is on file (Jake, 2026-11-14).
        // Only the conversation being answered is left out: it is the turns.
        history: testHistory != null ? testHistory : [
          await clientFactsBlock(clientId),
          await otherChannelsBlock({ clientId, phone, exclude: 'text', currentFrom: rows[0]?.created_at || null }),
          await sentEstimatesBlock(phone),
        ].filter(Boolean).join('\n\n'),
      }),
      messages,
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`anthropic ${res.status}: ${JSON.stringify(json).slice(0, 300)}`);

  // stop_reason has to be checked before reading content.
  if (json.stop_reason === 'refusal') return { skip: 'model declined this one' };
  const text = (json.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  const out = parseJson(text);
  if (!out) return { skip: 'could not parse the model output', raw: text.slice(0, 300), stop: json.stop_reason, usage: json.usage };

  out.reply = String(out.reply || '').trim();
  // A text over a segment and a half reads as a wall on a phone. The prompt
  // asks for under 300; this is the backstop, cut at a sentence end.
  if (out.reply.length > 320) {
    const cut = out.reply.slice(0, 320);
    const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
    out.reply = (stop > 160 ? cut.slice(0, stop + 1) : cut).trim();
  }
  out.usage = json.usage;

  // The checks every channel shares (lisa-guards.js): prices from the book as
  // a range, big jobs and the owner's name held, only 808-444-5450.
  if (out.reply) {
    const g = guardBody(out.reply, { prices, estimate: est });
    out.reply = g.text;
    out.flags = g.flags;
    if (g.hold) out.hold = g.hold;
    // Their name now and then, not in every text (Jake, 2026-12-13): it goes
    // when one of our last few texts, in the last 12 hours, already used it.
    const who = firstNameOf(out.name || clientName);
    const ours = rows.filter((r) => r.direction === 'outbound' && Date.now() - new Date(r.created_at).getTime() < 12 * 3600e3).map((r) => r.body);
    if (namedRecently(ours, who)) {
      const u = dropName(out.reply, who);
      out.reply = u.text;
      out.flags = [...out.flags, ...u.flags];
    }
  }
  out.action = String(out.action || 'none').trim();
  if (est) out.estimate = est;

  // Never book a time the calendar has not cleared. The suggested slot is
  // offered in the reply only, not written to `appointment`: the customer has
  // not agreed to it yet, and the next turn can book it once they say yes.
  // Every address is looked up before it is recorded or booked (v1.78.0).
  // Verified: the clean Google form replaces what they typed. Close or not
  // found: the reply becomes the question, and nothing is filed this turn. A
  // suggestion we already put to them in this thread counts as confirmed once
  // the model still carries it, so a condo Google only half-matches does not
  // get asked about forever.
  out.address = String(out.address || '').trim();
  if (out.address) {
    const asked = rows.filter((r) => r.direction === 'outbound')
      .map((r) => (String(r.body || '').match(/is the service address (.+?)\?/i) || [])[1]).filter(Boolean);
    const confirmed = asked.find((a) => sameAddress(a, out.address));
    const v = confirmed ? { status: 'verified', formatted: confirmed } : await verifyAddress(out.address);
    out.address_check = v.status;
    if (v.status === 'verified') {
      out.address = v.formatted;
      if (v.line1) out.address_parts = { line1: v.line1, line2: v.unit || '', city: v.city || '', zip: v.zip || '' };
    } else if (v.status === 'error') {
      console.error('[sms-agent] address lookup failed, keeping it as typed:', v.reason);
      out.note = `${out.note ? `${out.note} ` : ''}Address not verified (lookup failed): ${out.address}`;
    } else {
      console.log('[sms-agent] address', v.status, v.reason || '', JSON.stringify(out.address));
      out.reply = addressQuestion(v, out.address);
      out.address = '';
      out.appointment = '';
      out.ready_to_file = false;
    }
  }

  out.appointment = String(out.appointment || '').trim();
  // A customer with a visit already on the books is never re-booked from a
  // text (the prompt tells them to call to change it). Without this, their
  // "thanks" echoed their own time back and the calendar check, finding their
  // own visit there, overwrote the reply with "We're booked up Tuesday"
  // (Michael, 2026-11-03: "Lisa, you lying AI"). Same fix as Yelp, v1.73.1.
  // Only their OWN visit is dropped (here and in ownVisits below). Dropping
  // every time for a booked customer lost second visits silently; Yelp fixed
  // the same gap in v1.85.12 (Alexander). A new time now reaches the
  // booked-visit guard further down, which hands it to Jake.
  if (out.appointment && hasOpenEstimate && openEstimateDate
    && out.appointment.slice(0, 16) === String(openEstimateDate).slice(0, 16)) out.appointment = '';
  // Their own visit is never "taken" (Neil, 2026-11-12: booked for 3 PM, his
  // next text got "That time's taken, we have 4:30", and the 4:30 went out as
  // "firmly booked" while the calendar still said 3). Any outstanding job for
  // this phone at that start time is theirs, whatever client record it is on.
  if (out.appointment) {
    const own = await ownVisits(phone);
    if (own.some((t) => t === out.appointment.slice(0, 16))) out.appointment = '';
  }
  // Hours (./visit-hours.js): regular visits start weekdays 8 AM to 3:30 PM;
  // after-hours ones up to 7 PM, once they have heard the fee and said yes.
  const fee = serviceFees(prices).std;
  const toldFee = afterHoursFeeTold(rows.filter((r) => r.direction === 'outbound').map((r) => r.body), fee);
  const bookedAlready = !!(hasOpenEstimate && openEstimateDate);
  const altText = otherOpenTimes;
  // A time they agreed to that could not be booked (taken, or outside hours).
  // Read by the booked-visit guard below, which would otherwise see the
  // alternative times and replace the whole reply.
  let unbookable = null;
  const hours = out.appointment ? visitHours(out.appointment) : null;
  if (out.appointment && hours === 'after_hours' && !toldFee && !bookedAlready) {
    // An after-hours time they have not heard the fee for: tell them the fee
    // and ask, book nothing (Jake, 2026-12-07). Their next yes books it. A
    // booked customer goes to the guard below instead, which hands it to Jake.
    const chk = await checkAppointment(out.appointment);
    if (chk.status === 'free') {
      out.reply = `${speakSlot(out.appointment)} would be an after-hours visit. ${afterHoursFeeLine(fee)} Want me to book it?`;
    } else if (chk.status === 'busy') {
      out.reply = await altText(out.appointment, 'That time is already taken.');
    } else {
      out.reply = 'I could not confirm that time just yet. What day and time window is best for a callback from our team to lock it in?';
    }
    console.log('[sms-agent] after-hours time, fee not told yet, asked first', out.appointment, chk.status);
    out.appointment = '';
    out.ready_to_file = false;
    delete out.hold;
  } else if (out.appointment && hours !== 'regular' && hours !== 'after_hours') {
    unbookable = { at: out.appointment, why: 'is outside the hours we book visits' };
    out.reply = await altText(out.appointment, HOURS_LINE);
    out.appointment = '';
    out.ready_to_file = false;
    delete out.hold;
  }
  if (out.appointment && hours === 'after_hours' && toldFee) { out.after_hours = true; out.after_hours_fee = fee; }
  if (out.appointment) {
    const chk = await checkAppointment(out.appointment);
    out.availability = chk.status;
    if (chk.status === 'busy') {
      console.log('[sms-agent] requested time busy', out.appointment);
      const blockedDay = out.appointment ? speakSlot(out.appointment.length === 10
        ? out.appointment + 'T12:00' : out.appointment).split(' at ')[0] : null;
      const nextSlot = chk.next ? speakSlot(chk.next.start) : null;
      const nextDay = nextSlot ? nextSlot.split(' at ')[0] : null;
      const sameDay = blockedDay && nextDay && blockedDay === nextDay;
      const busyAt = out.appointment;
      unbookable = { at: busyAt, why: 'just got taken' };
      out.appointment = '';
      void nextSlot; void sameDay; void blockedDay;
      // Alternatives from openSlots (regular hours), same as Yelp.
      out.reply = await altText(busyAt, 'That time is already taken.');
      delete out.hold;
    } else if (chk.status === 'error') {
      console.error('[sms-agent] availability check failed, not booking:', chk.detail);
      out.appointment = '';
      out.reply = 'I could not confirm that time just yet. What day and time window is best for a callback from our team to lock it in?';
    }
    // Filing needs the problem plus an appointment or an address.
    if (!out.appointment && !String(out.address || '').trim()) out.ready_to_file = false;
  }
  // A booked customer asking to move, who has not named a new time yet: the
  // reply is the offer of open times. Every day and time in it must be one
  // Lisa was handed (the open list, or their own visit). One that names any
  // other day is replaced with the first two open times, word for word from
  // the calendar. It runs whatever `action` says: Jay Okada's four made-up
  // days (2026-12-08) went out on a reply the guard below never looked at.
  // A customer who named a clock time is not here; the move path checks it.
  const namedTime = /\b\d{1,2}(:\d{2})?\s?(am|pm)\b|\bat \d{1,2}\b/i.test(lastIn);
  if (movingVisit && openEstimateDate && !namedTime && !out.appointment && !unbookable && !String(out.new_time || '').trim()) {
    const two = slots.slice(0, 2);
    if (!namesOnlyListedTimes(out.reply, [...slots.map((x) => x.start), openEstimateDate], slots.fullDates || [])) {
      console.log('[sms-agent] move offer named a day that is not on the open list, replaced:', out.reply);
      out.reply = two.length
        ? `No problem, I can move it. We have ${two.map((x) => x.spoken).join(' or ')} open. Which works for you? If another day is better, tell me the day and time and I'll check it.`
        : "No problem, I can move it. What day and time works best for you? I'll check it against the calendar.";
      delete out.hold;
    }
    // Nothing moves until they pick one. move_offer tells the guard below
    // these times are the real offer, not a second time for a booked visit.
    out.move_offer = slots.map((x) => x.start);
    out.move_full_days = slots.fullDates || [];
  }
  // A booked visit is the only time Lisa may state. A reply naming any other
  // clock time is replaced with the real one.
  if (hasOpenEstimate && openEstimateDate && out.action !== 'reschedule') {
    const booked = speakSlot(String(openEstimateDate).slice(0, 16));
    const bookedTime = booked.split(' at ')[1].replace(/\s+/g, '').toLowerCase();
    const said = (out.reply.match(/\b\d{1,2}(?::\d{2})?\s?(?:AM|PM)\b/gi) || []).map((x) => x.replace(/\s+/g, '').toLowerCase());
    // A new free time the customer agreed to, on top of a visit already
    // booked: a second visit or a move, and only Jake knows which. Nothing is
    // booked; the customer hears that, and Jake gets the Telegram.
    if (out.appointment) {
      const extra = speakSlot(out.appointment);
      console.log('[sms-agent] booked customer agreed another time, handed to Jake', extra, booked);
      // An after-hours time they have not heard the fee for gets the fee too.
      const ahFee = visitHours(out.appointment) === 'after_hours' && !toldFee;
      out.reply = ahFee
        ? `${extra} works on our end as an after-hours visit. ${afterHoursFeeLine(fee)} You're also on the schedule for ${booked}, so let me confirm with the team and I'll get right back to you.`
        : `${extra} works on our end. You're also on the schedule for ${booked}, so let me confirm with the team and I'll get right back to you.`;
      out.needs_human = true;
      out.note = `Already booked ${booked}. They agreed to ${extra} too. Second visit or a move? Nothing was booked. They wrote: "${lastIn.slice(0, 200)}"`;
      out.appointment = '';
      out.ready_to_file = false;
    } else if (unbookable) {
      // They agreed to another time for more work, and it cannot be booked.
      // The replace below used to answer "You're set for <booked>", which
      // dropped their request (replay, 2026-12-07: a water heater visit on top
      // of a booked one, the agreed time was taken). Same hand-off as a free
      // extra time: nothing booked, they hear why, Jake decides.
      const extra = speakSlot(String(unbookable.at).slice(0, 16));
      console.log('[sms-agent] booked customer agreed an unbookable time, handed to Jake', extra, unbookable.why, booked);
      out.appointment = '';
      out.reply = `Sorry, ${extra} ${unbookable.why}. You're still on the schedule for ${booked}, so let me check with the team on a time for this and I'll get right back to you.`;
      out.needs_human = true;
      out.note = `Already booked ${booked}. They agreed to ${extra} too, but it ${unbookable.why}. Nothing was booked. They wrote: "${lastIn.slice(0, 200)}"`;
      out.ready_to_file = false;
    } else if (!out.move_offer && said.some((x) => x !== bookedTime)) {
      console.log('[sms-agent] reply named a time other than the booked visit, replaced', said, booked);
      out.appointment = '';
      // A customer asking to change it must never get "let me know if you need
      // to change it" back. Alana (2026-11-17) asked three times for 4 PM, past
      // the 3 PM start window Lisa may book, and got that line every time.
      // More work on top of the booked visit ("can you also look at the water
      // heater, Thursday at 5:30?") is not a move, though WANTS_CHANGE counts
      // any clock time as one. Replay, 2026-12-07: it got "check with the tech
      // about changing that" and the water heater was dropped.
      // A "yes" to a time Lisa offered in her last text is not an invented time,
      // even when the model did not fill in appointment (replay, 2026-12-07:
      // "Yes that works great" to Wednesday at 8 AM came back as "You're set
      // for Tuesday at 4:30 PM"). Same hand-off as an agreed extra time.
      const lastOut = String([...rows].reverse().find((r) => r.direction === 'outbound')?.body || '');
      const offered = (/\b(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day,? )?(?:at )?\d{1,2}(?::\d{2})?\s?(?:AM|PM)\b/i.exec(lastOut) || [])[0] || '';
      const offeredTime = offered ? (/\d{1,2}(?::\d{2})?\s?(?:AM|PM)/i.exec(offered) || [''])[0].replace(/\s+/g, '').toLowerCase() : '';
      const AGREES = /\b(yes|yeah|yep|yup|sure|ok(ay)?|works|sounds good|perfect|great|that'?s fine|let'?s do)\b/i;
      if (offeredTime && offeredTime !== bookedTime && said.includes(offeredTime) && AGREES.test(lastIn) && !MOVE_WORDS.test(lastIn)) {
        console.log('[sms-agent] booked customer said yes to an offered time, handed to Jake', offered, booked);
        out.reply = `Mahalo! You're also on the schedule for ${booked}, so let me confirm ${offered} with the team and I'll get right back to you.`;
        out.needs_human = true;
        out.note = `Already booked ${booked}. They said yes to ${offered} too. Second visit or a move? Nothing was booked. They wrote: "${lastIn.slice(0, 200)}"`;
        out.ready_to_file = false;
      } else if (ADDS_WORK.test(lastIn) && !MOVE_WORDS.test(lastIn)) {
        // A time they named outside the booking window gets a straight answer.
        const asked = /\b(\d{1,2})(?::(\d{2}))?\s?(am|pm)\b/i.exec(lastIn);
        const mins = asked ? ((Number(asked[1]) % 12) + (/pm/i.test(asked[3]) ? 12 : 0)) * 60 + Number(asked[2] || 0) : null;
        const outside = mins !== null && (mins < FIRST_START_MIN || mins > LAST_AFTER_HOURS_START_MIN);
        const evening = mins !== null && !outside && mins > LAST_REGULAR_START_MIN;
        const said12 = asked ? asked[0].replace(/\s?(am|pm)$/i, (x) => ` ${x.trim().toUpperCase()}`) : '';
        out.reply = outside
          ? `Sorry, ${said12} is outside the hours we start visits. ${HOURS_LINE} You're on the schedule for ${booked}, so let me check with the team about a time for this and I'll get right back to you.`
          : evening
            ? `${said12} would be an after-hours visit. ${afterHoursFeeLine(fee)} You're on the schedule for ${booked}, so let me check with the team about adding this and I'll get right back to you.`
            : `Got it. You're on the schedule for ${booked}, so let me check with the team about adding this and I'll get right back to you.`;
        out.needs_human = true;
        out.note = `Already booked ${booked}. They are asking about more work, maybe at another time. Nothing was booked. They wrote: "${lastIn.slice(0, 200)}"`;
      } else if (WANTS_CHANGE.test(lastIn) || DAY_NO_GOOD.test(lastIn)) {
        out.reply = `You're on the schedule for ${booked} right now. Let me check with the tech about changing that, and I'll get right back to you.`;
        out.needs_human = true;
        out.note = `Wants to change their ${booked} visit and Lisa could not move it herself. They wrote: "${lastIn.slice(0, 200)}"`;
      } else {
        out.reply = `You're set for ${booked}. If you need to change it, just let me know. Mahalo!`;
      }
    }
  }
  // Never tell a customer they are booked unless this turn books something
  // (an appointment that will be filed or put on an estimate), moves a visit,
  // or they already have one. Same net as Yelp (v1.85.12): the reply says we
  // are locking it in and Jake gets told.
  const willBook = !!(out.appointment && (out.ready_to_file || out.estimate_id));
  const knownVisit = !!(hasOpenEstimate && openEstimateDate);
  if (claimsBooking(out.reply) && !willBook && out.action !== 'reschedule' && !knownVisit) {
    const appt = out.appointment ? speakSlot(out.appointment) : '';
    console.log('[sms-agent] reply claimed a booking this turn does not make', appt);
    out.reply = appt
      ? `${appt} works on our end. Let me get it locked in on the calendar and I'll confirm here shortly.`
      : "Let me get that locked in on the calendar and I'll confirm here shortly.";
    out.needs_human = true;
    out.note = appt ? `URGENT: agreed ${appt} but it was not booked. Book it or tell them.` : 'URGENT: Lisa nearly told them they were booked, but nothing was booked.';
  }
  return out;
}

/** Put an agreed visit on an estimate already sent to this phone, then push it to Google Calendar. */
async function bookOnEstimate(phone, estimateId, appointment) {
  try {
    if (!/^EST\d+$/.test(estimateId)) return { ok: false, why: `not an estimate number: ${estimateId}` };
    const last10 = String(phone || '').replace(/\D/g, '').slice(-10);
    const [est] = await select(`invoices?id=eq.${encodeURIComponent(estimateId)}&client_info->>phone=ilike.${encodeURIComponent(fuzzyPhone(last10))}`
      + '&deleted_at=is.null&select=id,gcal_date,gcal_event_id,status');
    if (!est) return { ok: false, why: 'estimate not found for this phone' };
    if (isUpcoming(est.gcal_date)) return { ok: false, why: `already scheduled ${est.gcal_date}` };
    const key = supabaseKey();
    const r = await fetch(`${supabaseUrl()}/rest/v1/invoices?id=eq.${encodeURIComponent(estimateId)}`, {
      method: 'PATCH',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      // A past visit's event stays on the calendar as history. Dropping the id
      // lets push_invoice_to_calendar (which skips a doc that has one) create
      // the new visit's event. Without it EST1211 got Friday in the database
      // and nothing in Google (Mariane, 2026-11-17).
      body: JSON.stringify({ gcal_date: appointment.slice(0, 16), ...(est.gcal_event_id ? { gcal_event_id: null } : {}), updated_at: new Date().toISOString() }),
    });
    if (!r.ok) return { ok: false, why: `save ${r.status}` };
    try { await rpc('push_invoice_to_calendar', { p_id: estimateId }); }
    catch (e) { return { ok: false, why: `saved on the estimate, calendar push failed: ${e.message || e}` }; }
    console.log('[sms-agent] booked on estimate', estimateId, appointment);
    return { ok: true, estimateId };
  } catch (e) {
    return { ok: false, why: e.message || String(e) };
  }
}

/** Start times ('YYYY-MM-DDTHH:MM') of outstanding visits for this phone. */
async function ownVisits(phone) {
  const last10 = String(phone || '').replace(/\D/g, '').slice(-10);
  if (last10.length !== 10) return [];
  try {
    const rows = await select(`invoices?client_info->>phone=ilike.${encodeURIComponent(fuzzyPhone(last10))}`
      + `&deleted_at=is.null&status=in.(outstanding,sent,pending,approved)&gcal_date=gte.${hawaiiNow().iso}&select=gcal_date&limit=10`);
    return (Array.isArray(rows) ? rows : []).map((r) => String(r.gcal_date).slice(0, 16));
  } catch { return []; }
}

// "8083833200" -> "*808*383*3200*", so "(808) 383-3200" and "+18083833200" both match.
const fuzzyPhone = (d) => `*${d.slice(0, 3)}*${d.slice(3, 6)}*${d.slice(6)}*`;

/**
 * The live path: called from the inbound webhook after the message is logged.
 * Returns a short description of what it did, for the log line.
 */
export async function autoReply({ phone, body, clientName, clientId, secret, messageId = null }) {
  if (String(await getSetting('sms_autoreply_enabled') || '').toLowerCase() !== 'true') {
    return 'autoreply off';
  }
  if (messageId) {
    await new Promise((r) => setTimeout(r, BURST_WAIT_MS));
    if (newerInbound(await thread(phone), messageId)) return 'a newer text from them answers the burst';
  }
  if (clientId) {
    const [c] = await select(`clients?id=eq.${encodeURIComponent(clientId)}&select=lisa_autoreply`);
    if (c && c.lisa_autoreply === false) return 'lisa autoreply disabled for this client';
  }
  if (OPT_OUT.test(body || '')) return 'opt-out, not replying';
  if (TAPBACK.test(body || '')) return 'a tapback reaction, not replying';
  if (HELP.test(body || '')) {
    await sendTwilioSms({ to: phone, body: HELP_REPLY });
    await logOutbound({ secret, phone, body: HELP_REPLY });
    return 'sent HELP reply';
  }

  const rows = await thread(phone);
  const ours = rows.filter((r) => r.direction === 'outbound');
  const lisaRun = lisaRepliesSincePerson(rows);
  if (lisaRun >= MAX_REPLIES_PER_THREAD) {
    // Never silent: the customer is waiting on someone. One Telegram per text
    // they send; a loop ends here because they only answer our texts.
    await sendTelegram(`Lisa stopped answering ${clientName || phone} by text: ${lisaRun} replies in a row with nobody from us in between (loop guard). They wrote: "${String(body || '').slice(0, 300)}". Text them from the app and she picks back up after.`);
    return `thread cap reached (${lisaRun} Lisa replies since a person texted)`;
  }
  const last = rows[rows.length - 1];
  const lastOurs = ours[ours.length - 1];
  // Short customer confirmations (Okay, Yes, Sounds good, etc.) should never
  // be blocked by the cooldown: they are the customer agreeing to the booking.
  const isConfirmation = /^(ok|okay|yes|yep|yeah|sure|sounds good|great|perfect|works|confirmed|got it|see you( (then|tomorrow|wednesday|thursday|friday|saturday|sunday|monday|tuesday|\w+day))?|that works|that's fine|that's good|thank|mahalo|aloha|👍|✓)[\s!.]*$/i.test((body || '').trim());
  // Only bypass when our last text actually penciled in a time.
  const hasAppointmentPenciled = /pencil|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d+\s*(am|pm)/i.test(lastOurs?.body || '');
  if (isConfirmation && hasAppointmentPenciled) {
    // bypass cooldown, fall through to draftReply, which sets ready_to_file
  } else if (lastOurs && (Date.now() - new Date(lastOurs.created_at).getTime()) / 1000 < MIN_SECONDS_BETWEEN_REPLIES) {
    return 'we only just texted them';
  }
  if (last && last.direction === 'outbound') return 'last word is already ours';

  // An open job means the conversation belongs to that job, not to a new lead.
  // Split into two states: has a visit scheduled vs open but unscheduled.
  // Unscheduled: Lisa should collect address + time and update the existing job.
  // Scheduled: Lisa should not rebook — just confirm the date.
  let hasOpenEstimate = false;
  let openEstimateId = null;
  let openEstimateScheduled = false;
  let openEstimateDate = null;
  let openEstimateProblem = null;
  let openEstimateUrgency = null;
  if (clientId) {
    const open = await select(
      `invoices?client_id=eq.${clientId}&deleted_at=is.null&status=eq.outstanding&select=id,gcal_date,visits,internal_notes,urgency&order=created_at.desc&limit=1`
    );
    if (Array.isArray(open) && open.length > 0) {
      hasOpenEstimate = true;
      openEstimateId = open[0].id;
      const nextVisit = (Array.isArray(open[0].visits) ? open[0].visits : []).map((v) => v?.start).find(isUpcoming);
      openEstimateDate = isUpcoming(open[0].gcal_date) ? open[0].gcal_date : nextVisit || null;
      openEstimateScheduled = !!openEstimateDate;
      // Pull problem/urgency from the estimate so the SMS agent knows what
      // was collected on the phone call and doesn't re-ask.
      openEstimateProblem = String(open[0].internal_notes || '').trim() || null;
      openEstimateUrgency = String(open[0].urgency || '').trim() || null;
    }
  }

  // The thread's client record can differ from the job's (Neil had one from
  // October under another number) or not exist yet. Fall back to the phone on
  // the job, scheduled visits only.
  if (!openEstimateScheduled) {
    const last10 = String(phone || '').replace(/\D/g, '').slice(-10);
    const byPhone = last10.length === 10 ? await select(
      `invoices?client_info->>phone=ilike.${encodeURIComponent(fuzzyPhone(last10))}&deleted_at=is.null&status=in.(outstanding,sent,pending,approved)`
      + `&gcal_date=gte.${hawaiiNow().iso}&select=id,gcal_date&order=created_at.desc&limit=1`).catch(() => []) : [];
    if (Array.isArray(byPhone) && byPhone[0]) {
      hasOpenEstimate = true;
      openEstimateScheduled = true;
      openEstimateId = openEstimateId || byPhone[0].id;
      openEstimateDate = byPhone[0].gcal_date;
    }
  }

  const out = await draftReply({ phone, clientName, clientId, hasOpenEstimate: openEstimateScheduled, openEstimateDate, openEstimateProblem, openEstimateUrgency });
  if (out.skip) {
    // A draft that came back unreadable (cut off, or not JSON) means nobody
    // answered them. That is Jake's to know, not a log line.
    if (/could not parse/.test(out.skip)) {
      await telegramNotify(`Lisa could not answer a text from ${clientName || phone} (${out.stop || 'unreadable draft'}). Reply yourself.\nThey wrote: "${String(body || '').slice(0, 200)}"\n${phone}`)
        .catch((e) => console.error('[sms-agent] telegram failed:', e.message || e));
    }
    return out.skip;
  }
  // Work from an estimate already sent (Jake: "Lisa should book it
  // automatically", Zoe EST1209, 2026-11-12). draftReply has already checked
  // the time against the calendar; here it lands on that estimate (never a new
  // lead) and goes to Google Calendar. A failed booking is a Telegram, since the
  // reply already says they are booked.
  if (out.estimate_id && out.appointment) {
    out.ready_to_file = false;
    out.booked_estimate = await bookOnEstimate(phone, String(out.estimate_id).trim().toUpperCase(), out.appointment);
    if (!out.booked_estimate?.ok) {
      await telegramNotify(`Lisa told ${clientName || phone} they are booked for ${speakSlot(out.appointment)} on ${out.estimate_id}, but the booking FAILED (${out.booked_estimate?.why || 'unknown'}). Book it by hand.\n${phone}`)
        .catch((e) => console.error('[sms-agent] telegram failed:', e.message || e));
    }
  }
  if (out.spam) return 'classified as spam, not replying';
  if (!out.reply) return 'model chose to say nothing';

  // A reply that failed a shared check is not sent: Jake gets it, same as Yelp.
  if (out.hold) {
    await telegramNotify(`Text to ${clientName || phone} held for you\nWhy: ${out.hold}\nDraft: "${String(out.reply).slice(0, 400)}"\nThey wrote: "${String(body || '').slice(0, 200)}"\n${phone}`
      + (out.estimate ? `\n\n${estimateNote(out.estimate, { quoted: false })}` : ''))
      .catch((e) => console.error('[sms-agent] telegram failed:', e.message || e));
    return `held: ${out.hold}`;
  }

  // Visits already on the books: Lisa moves them herself, same as Yelp.
  const who = out.name || clientName || phone;
  if (out.action === 'reschedule') {
    const newTime = String(out.new_time || '').trim().slice(0, 16);
    if (!clientId) {
      out.reply = 'Could you send the service address on the booking so I can pull it up and move it?';
    } else if (newTime) {
      const r = await lisaMoveVisit({ clientId, visitStart: out.visit_start, newTime, who, phone, channel: 'text' });
      out.reschedule = r;
      if (r.status === 'outside_hours') out.reply = `${MOVE_HOURS_LINE} What time in that window works for you?`;
      else if (r.status === 'failed') out.reply = `I'm updating your appointment to ${speakVisit(newTime)} now and will confirm shortly.`;
      // A refused move offers real open times, same as a refused booking.
      // "What other time works for you?" twice in a row had Jay Okada
      // guessing at a calendar he could not see (2026-12-08).
      else if (r.status === 'busy') out.reply = await otherOpenTimes(newTime, 'That time is already taken.');
      else if (r.status === 'check_failed') out.reply = "I couldn't check that time just yet. What day and time window works best for you?";
    }
  } else if (out.action === 'cancel') {
    const r = await requestChange({ phone, action: 'cancel', visitStart: out.visit_start, reason: String(body || '') }).catch(() => null);
    await telegramNotify(`${who} asked to CANCEL by text${out.visit_start ? `: ${speakVisit(out.visit_start)}` : ''}${r?.ok ? ' (recorded)' : ''}\nThey wrote: "${String(body || '').slice(0, 200)}"\n${phone}`).catch(() => {});
  } else if (out.action === 'where_is_tech') {
    await telegramNotify(`URGENT: ${who} is asking by text if we are still coming.\nThey wrote: "${String(body || '').slice(0, 200)}"\nLisa told them she is checking with the tech. ${phone}`).catch(() => {});
  }

  await sendTwilioSms({ to: phone, body: out.reply });
  await logOutbound({ secret, phone, body: out.reply });

  // Every estimator run is one Telegram: what it priced, whether Lisa quoted
  // it, and anything it found underpriced in past jobs.
  if (out.estimate) {
    const quoted = /\$\s?\d/.test(out.reply);
    await telegramNotify(`Text estimate for ${out.name || clientName || phone}\n${estimateNote(out.estimate, { quoted })}\nThey wrote: "${String(body || '').slice(0, 200)}"\n${phone}`)
      .catch((e) => console.error('[sms-agent] telegram failed:', e.message || e));
  }

  // needs_human used to reach only the log line. It, and any reply that
  // promises a call or a follow-up, is one Telegram to Jake (v1.76.0).
  const promise = promisedFollowUp(out.reply);
  if (out.needs_human || promise) {
    const who = out.name || clientName || phone;
    const theyWrote = String(body || '').slice(0, 200);
    await telegramNotify(
      (out.needs_human ? `Text from ${who} needs you.` : `Lisa promised ${who} a follow-up by text. Do it, or it is a broken promise.`) +
      (out.note ? `\n${String(out.note).slice(0, 300)}` : '') +
      (promise ? `\nShe said: "${promise}"` : '') +
      `\nThey wrote: "${theyWrote}"\n${phone}`,
    ).catch((e) => console.error('[sms-agent] telegram failed:', e.message || e));
  }

  // Progressive save: runs every turn, so a name given on turn 2 survives a hangup.
  await saveProgressiveData(phone, clientId, out);

  let filed = null;
  let estimatorDispatch = null;
  if (out.ready_to_file) {
    try {
      // Re-check for concurrent races (see comment below).
      let alreadyFiled = false;
      if (clientId) {
        const recheck = await select(
          `invoices?client_id=eq.${clientId}&deleted_at=is.null&status=eq.outstanding&select=id,gcal_date,gcal_event_id,visits&order=created_at.desc&limit=1`
        );
        if (Array.isArray(recheck) && recheck.length > 0) {
          const existing = recheck[0];
          const hasVisit = isUpcoming(existing.gcal_date) ||
            (Array.isArray(existing.visits) && existing.visits.some((v) => isUpcoming(v?.start)));
          if (hasVisit) {
            // Already scheduled — don't create or update anything.
            alreadyFiled = true;
            console.log('[sms-agent] estimate already scheduled, skipping file');
          } else {
            // Unscheduled estimate exists — update it with address/appointment
            // instead of creating a duplicate.
            const patch = {};
            if (out.address) {
              patch.job_address = jobAddress(out);
            }
            if (out.appointment) {
              patch.gcal_date = out.appointment;
              // Past visit's event stays as history; a fresh one gets pushed (see bookOnEstimate).
              if (existing.gcal_event_id) patch.gcal_event_id = null;
              patch.updated_at = new Date().toISOString();
            }
            if (out.name) patch.client_name = out.name;
            if (Object.keys(patch).length) {
              const sbUrl = supabaseUrl();
              const sbKey = supabaseKey();
              await fetch(`${sbUrl}/rest/v1/invoices?id=eq.${encodeURIComponent(existing.id)}`, {
                method: 'PATCH',
                headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
                body: JSON.stringify(patch),
              });
            }
            filed = { estimate_id: existing.id };
            alreadyFiled = true;
            console.log('[sms-agent] updated existing unscheduled estimate', existing.id);
          }
        }
      }
      if (!alreadyFiled) {
        const last10 = String(phone || '').replace(/\D/g, '').slice(-10);
        const since = new Date(Date.now() - 120000).toISOString();
        const recentByPhone = await select(
          `invoices?client_info->>phone=ilike.*${last10}&created_at=gte.${encodeURIComponent(since)}&deleted_at=is.null&status=eq.outstanding&select=id&limit=1`
        );
        if (Array.isArray(recentByPhone) && recentByPhone.length > 0) {
          console.log('[sms-agent] estimate filed concurrently by phone match, skipping');
          alreadyFiled = true;
        }
      }
      if (!alreadyFiled) {
      // settings.lead_secret, NOT settings.sms_webhook_secret. They are
      // different values. Passing the SMS webhook secret here causes a silent
      // FORBIDDEN failure inside the RPC every time.
      const lsecret = await leadSecret();
      filed = await rpc('create_estimate_from_lead', {
        p_secret: lsecret,
        p_name: out.name || clientName || await knownNameForPhone(phone) || 'Text lead - no name given',
        p_phone: phone,
        p_caller_id: phone,
        p_address: out.address || null,
        p_problem: out.problem || String(body).slice(0, 500),
        p_urgency: out.urgency || null,
        p_services: Array.isArray(out.services) && out.services.length ? out.services : null,
        p_appointment: out.appointment || null,
        p_heard_from: 'text message',
        p_lead_channel: 'sms',
      });
      // One-line address from the RPC -> street / unit / city / zip.
      if (filed?.estimate_id) await fixFiledAddress(filed.estimate_id);
      } // end else (not alreadyFiled)
    } catch (e) {
      // The reply already went out, which is the part the customer sees. A
      // failed file is Jake's email alert plus this log line, not a dropped lead.
      console.error('[sms-agent] file failed:', e.message || e);
    }
  }

  // After a successful filing: push to Google Calendar, then dispatch the
  // AI ballpark estimator. Both are best-effort; a failure here never undoes
  // the reply that already went out.
  if (filed?.estimate_id) {
    // trg_push_lead_appointment (migration 033) fires on INSERT for source='ai_lead'
    // and handles the calendar push via the Apps Script webhook. But that trigger
    // runs asynchronously through pg_net. push_invoice_to_calendar() is a
    // synchronous belt-and-suspenders: it creates the event immediately and writes
    // the gcal_event_id back into the visits array so the app can find and move it.
    // It is a no-op if the estimate already has a gcal_event_id, and (migration
    // 119) while another push for it is still in flight. Note pg_net is async:
    // this queues the push, it does not wait for the event id.
    try {
      await rpc('push_invoice_to_calendar', { p_id: filed.estimate_id });
      console.log('[sms-agent] calendar push ok', filed.estimate_id);
    } catch (e) {
      console.error('[sms-agent] calendar push failed (non-fatal):', e.message || e);
    }
  }

  // An after-hours visit Lisa booked: Jake hears the terms she quoted.
  if (out.after_hours && out.appointment && (filed?.estimate_id || out.booked_estimate?.ok)) {
    await telegramNotify(`After-hours visit booked by text: ${out.name || clientName || phone}, ${speakSlot(out.appointment)} (${filed?.estimate_id || out.estimate_id}). Lisa quoted the $${out.after_hours_fee} after-hours service call, waived if they approve the estimate and we do the work.\n${phone}`)
      .catch((e) => console.error('[sms-agent] telegram failed:', e.message || e));
  }

  // Web / SMS / Yelp leads get an AI ballpark, but only after Jake approves it
  // on Telegram (see ./lead-estimate.js). Dispatched to /api/ai-estimator so it
  // runs in its own invocation; the route answers 202 straight away. Never
  // allowed to fail the reply that already went out.
  if (filed?.estimate_id) {
    try {
      const r = await fetch(`${APP_URL}/api/ai-estimator`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
        body: JSON.stringify({ task: 'lead_estimate', invoice_id: filed.estimate_id, problem: out.problem || '' }),
        signal: AbortSignal.timeout(3000),
      });
      estimatorDispatch = r.status;
    } catch (e) {
      estimatorDispatch = `failed: ${e.name || e.message}`;
      console.error('[sms-agent] estimator dispatch failed:', e.message || e);
    }
  }

  return `replied (${out.reply.length} chars)` +
    (filed ? `, filed ${filed.estimate_id || filed.id || 'lead'}` : '') +
    (estimatorDispatch ? `, estimator ${estimatorDispatch}` : '') +
    (out.needs_human ? ', FLAGGED FOR JAKE' : '');
}

/**
 * Save whatever the model pinned down this turn, without waiting for
 * ready_to_file. Every write is only-if-blank, so it can never overwrite
 * something Jake or the customer already set. Never throws: the reply has
 * already gone out.
 */
// The invoice's job_address from a verified lookup: street on line1, unit on
// line2, city and zip in their own fields (the app's address model). Falls back
// to the whole string on line1 when the lookup could not run.
function jobAddress(out) {
  const a = out.address_parts;
  return a
    ? { label: 'Service address', line1: a.line1, line2: a.line2 || '', line3: '', city: a.city || '', state: 'HI', zip: a.zip || '' }
    : { label: 'Service address', line1: out.address, line2: '', line3: '', city: '', state: 'HI', zip: '' };
}

async function saveProgressiveData(phone, clientId, out) {
  try {
    if (!clientId) return;
    const base = supabaseUrl();
    const key = supabaseKey();
    const read = { apikey: key, Authorization: `Bearer ${key}` };
    const write = { ...read, 'Content-Type': 'application/json', Prefer: 'return=minimal' };
    const name = String(out.name || '').trim();
    const email = String(out.email || '').trim();
    const address = String(out.address || '').trim();
    const problem = String(out.problem || '').trim();

    // Update client record with any new info we just learned.
    const clientPatch = {};
    if (name) {
      const [c] = await select(`clients?id=eq.${clientId}&select=name,email`);
      const existing = (c?.name || '').trim();
      // Replace placeholder names, all-caps single-word names, or names that
      // are clearly less complete than what the customer just gave us.
      const looksIncomplete = !existing
        || /missed call|no name|text lead/i.test(existing)
        || (existing === existing.toUpperCase() && !existing.includes(' '))
        || (name.includes(' ') && !existing.includes(' '));
      if (looksIncomplete) clientPatch.name = name;
      if (email && !c?.email) clientPatch.email = email;
    } else if (email) {
      const [c] = await select(`clients?id=eq.${clientId}&select=email`);
      if (!c?.email) clientPatch.email = email;
    }
    if (address) {
      const [c] = await select(`clients?id=eq.${clientId}&select=address1`);
      if (!c?.address1) Object.assign(clientPatch, clientAddressFields(out.address_parts) || (splitAddress(address) && clientFieldsFrom(splitAddress(address))) || { address1: address });
    }
    if (Object.keys(clientPatch).length) {
      await fetch(`${base}/rest/v1/clients?id=eq.${clientId}`, {
        method: 'PATCH', headers: write, body: JSON.stringify(clientPatch),
      });
      console.log(`[sms-agent] progressive: updated client ${clientId}: ${Object.keys(clientPatch).join(', ')}`);
    }

    if (address || problem) {
      // Newest estimate for this client in the last 7 days. Estimates only, so
      // a real invoice is never touched.
      const cutoff = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
      const [inv] = await select(
        `invoices?client_id=eq.${clientId}&type=eq.estimate&deleted_at=is.null` +
        `&created_at=gte.${encodeURIComponent(cutoff)}&select=id,job_address,internal_notes&order=created_at.desc&limit=1`
      );
      if (inv) {
        const patch = {};
        if (address && !inv.job_address?.line1) {
          patch.job_address = jobAddress(out);
        }
        if (problem && !(inv.internal_notes || '').trim()) patch.internal_notes = problem;
        if (Object.keys(patch).length) {
          await fetch(`${base}/rest/v1/invoices?id=eq.${encodeURIComponent(inv.id)}`, {
            method: 'PATCH', headers: write, body: JSON.stringify(patch),
          });
          console.log(`[sms-agent] progressive: saved ${Object.keys(patch).join(', ')} to ${inv.id}`);
        }
      }
    }
  } catch (e) {
    console.error('[sms-agent] progressive save failed:', e.message || e);
  }
}

/**
 * Every outbound text goes in client_messages. Nothing was logging these, so
 * as of 2026-10-27 the stored threads showed only the customer's half, which
 * also meant this agent could not see what it had already said.
 */
export async function logOutbound({ secret, phone, body }) {
  try {
    await rpc('log_client_message', {
      p_secret: secret,
      p_phone: phone,
      p_direction: 'outbound',
      p_body: String(body),
      // Named explicitly on purpose. Leaving these off is what made every
      // outbound log fail with PGRST203 until migration 069; being explicit
      // keeps this working even if a second overload is ever added back.
      p_call_id: null,
      p_media: null,
    });
  } catch (e) {
    console.error('[sms-agent] logging our own message failed:', e.message || e);
  }
}
