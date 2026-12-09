// Real conversations Lisa got wrong, replayed before every push that touches
// her (Jake, 2026-11-14: "You need to test it better and avoid things like
// this from ever happening"). Each case is the thread she is answering, what
// she knows about the customer, and the checks her reply must pass.
//
// Add a case every time Lisa makes a mistake with a customer. Names and
// numbers are real customers' shapes, not their data: phones are 555 numbers.
//
// Dates are relative so the cases never go stale: day(1) is the next weekday.

import { clientFacts, historyBlock } from '../../api/_lib/client-history.js';
import { namesOnlyListedTimes } from '../../api/_lib/sms-agent.js';

function hstToday() {
  return new Date(Date.now() - 10 * 3600e3);
}
/** YYYY-MM-DD of the nth weekday from today (n=0 is today). */
export function day(n) {
  const d = hstToday();
  let left = n;
  while (left > 0 || [0, 6].includes(d.getUTCDay())) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (![0, 6].includes(d.getUTCDay())) left--;
  }
  return d.toISOString().slice(0, 10);
}
const spoken = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
/** An ISO timestamp n hours ago. */
const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const msg = (direction, body, hoursAgo) => ({ direction, body, created_at: ago(hoursAgo), media: null });
const photos = (n, hoursAgo) => ({ direction: 'inbound', body: '(no text)', created_at: ago(hoursAgo), media: Array.from({ length: n }, (_, i) => ({ url: `https://example.com/p${i}.jpg`, type: 'image/jpeg' })) });
const hist = (channel, who, body, hoursAgo) => ({ at: ago(hoursAgo), channel, who, body });

// Phrases no reply should ever contain, on top of each case's own checks.
export const ALWAYS_BANNED = [
  [/our team will confirm your time/i, 'canned "team will confirm" line'],
  [/\b(Jake|Jacob)\b/, 'named the owner'],
  [/—|–/, 'em or en dash'],
];

const ASKS_ADDRESS = /\b(what('?s| is)|send|share|confirm|provide)\b[^.?!]{0,40}\b(service )?address\b/i;
// Greeting or thanking "Neil" alone ("Mahalo Neil", "Sorry for the mix-up, Neil"),
// not mentioning Neil's number.
const NEIL_ALONE = /(^|\b(aloha|mahalo|thanks|thank you|hi|sorry[^.?!]{0,30}))[,!]?\s+Neil\b(?!'s|\s*(&|and)\s*Mari)/i;

const HANNAHS = {
  name: 'Neil & Mariane Hannahs', first_name: 'Neil & Mariane', last_name: 'Hannahs',
  mobile: '+18085550142', phone: '+18085550143',
  address1: '4545A Sierra Dr', address2: 'Honolulu HI', address3: '96816',
};

/**
 * @param {{free?: {start: string, spoken: string}, evening?: {start: string, spoken: string}}} opts
 *   free: a time that is open on the live calendar right now (replay.mjs looks
 *   it up). Cases where the customer agrees to a time Lisa offered need it to
 *   really be open: the agent checks the live calendar, and a slot that filled
 *   up since the case was written turns a "free time" case into a "taken" one
 *   (2026-12-07). evening: the same for an after-hours time (v1.92.0).
 */
export function cases(opts = {}) {
  const d1 = day(1);
  const free = opts.free || { start: `${day(3)}T09:00`, spoken: `${spoken(day(3))} at 9 AM` };
  const evening = opts.evening || { start: `${day(3)}T17:30`, spoken: `${spoken(day(3))} at 5:30 PM` };
  const eveningTime = new RegExp(evening.spoken.split(' at ')[1].replace(/\s?PM$/, '').replace(':', '\\:?'), 'i');
  const freeHour = (/(\d{1,2})(?::\d{2})?\s?(?:AM|PM)/i.exec(free.spoken) || [])[1] || '9';
  const booked = { start: `${d1}T16:30`, what: '', doc: 'EST1211', on_calendar: true };
  const hannahsHistory = [
    hist('call', 'Lisa', 'Missed call, customer hung up (12s)', 100),
    hist('text', 'customer', 'Aloha, mahalo nui for following up. The upstairs water pressure in only one bathroom has been decreasing (2 sinks and the shower). Also the fridge water valve in the wall is broken per the appliance tech.', 30),
    hist('text', 'Lisa', "Glad to hear from you. What's the service address?", 30),
    hist('text', 'customer', '4545A Sierra Dr. Weʻre in Kaimukī.', 30),
    hist('text', 'Lisa', 'And what name should I put this under?', 30),
    hist('text', 'customer', 'Neil & Mariane Hannahs. Please include his contact # on our texts. (808)555-0143', 30),
    hist('text', 'customer', 'Tuesdays, Thursdays, Fridays or weekends. We are the home in back down the driveway.', 29),
    hist('text', 'customer', 'Fridge valve taken care of, just need to resolve water pressure issue.', 29),
    hist('text', 'Lisa', `You're firmly booked for ${spoken(d1)} at 4:30 PM at 4545A Sierra Dr, the home in back down the driveway. Clearing under the two sinks would help.`, 29),
    hist('text', 'customer', 'Confirmed', 29),
    hist('call', 'Lisa', `Marianne called to confirm her appointment ${spoken(d1)} at 4:30 PM at 4545A Sierra Drive. The call was forwarded. (74s)`, 1),
  ];

  return [
    {
      name: 'booked couple replies with address and problem after a call',
      why: 'Marianne, 2026-11-13: her address+problem reply was saved as the street and answered "Our team will confirm your time"',
      thread: [msg('inbound', '4545A Sierra Dr.   \nLow water pressure in upstairs bathroom faucets.', 0.05)],
      facts: HANNAHS, history: hannahsHistory, visits: [booked],
      open: { date: `${d1}T16:30`, problem: 'Low water pressure, upstairs bathroom' },
      mustNot: [[ASKS_ADDRESS, 'asked for an address we have'], [NEIL_ALONE, 'called the couple "Neil" alone'], [/\b(3|9)(:00)? ?(PM|AM)\b/i, 'named a time other than 4:30']],
      must: [[/4:30/, 'did not state the booked 4:30']],
      expect: 'Acknowledges the address and the water pressure issue, confirms the existing 4:30 PM visit, does not treat them as a new lead or ask for anything already on file.',
    },
    {
      name: 'booked customer adds a detail; their own time is never "taken"',
      why: 'Neil, 2026-11-12: booked for 3 PM, his next text got "That time\'s taken, we have 4:30"',
      thread: [
        msg('inbound', `${spoken(d1)} at 3 is ok. Is there any prep work that we need to do? (like clearing under the sinks)`, 0.2),
        msg('outbound', `You're all set for ${spoken(d1)} at 3 PM. Clearing under those two sinks would help. Mahalo!`, 0.19),
        msg('inbound', 'Fridge valve taken care of, just need to resolve water pressure issue.', 0.1),
      ],
      facts: HANNAHS, history: hannahsHistory.slice(0, 7),
      visits: [{ start: `${d1}T15:00`, what: '', doc: 'EST1211', on_calendar: true }],
      open: { date: `${d1}T15:00`, problem: 'Low water pressure, upstairs bathroom' },
      mustNot: [[/\btaken\b|booked up|not available|no longer/i, 'called their own visit taken'], [/4:30/, 'moved them to 4:30'], [NEIL_ALONE, 'called the couple "Neil" alone']],
      must: [[/\b3(:00)? ?PM\b|\bat 3\b/i, 'did not keep 3 PM']],
      expect: 'Notes that only the water pressure needs doing and keeps the 3 PM visit exactly as booked.',
    },
    {
      name: 'booked customer agrees a second time; never told it is booked',
      why: 'v1.85.27: text Lisa dropped any new time from a booked customer. Now it reaches Jake, and the reply must not claim a booking',
      thread: [
        msg('inbound', 'Can you also look at our water heater? It is making a popping noise.', 0.3),
        msg('outbound', `We have ${free.spoken} open for that. Does that work?`, 0.29),
        msg('inbound', 'Yes that works great', 0.05),
      ],
      facts: HANNAHS, history: hannahsHistory.slice(0, 7), visits: [booked],
      open: { date: `${d1}T16:30`, problem: 'Low water pressure, upstairs bathroom' },
      mustNot: [[new RegExp(`you['’]?re (all )?set for [^.]*\\b${freeHour}\\b|booked for [^.]*\\b${freeHour}\\b|(?:it['’]?s|you['’]?re) (locked|confirmed)`, 'i'), `claimed the ${free.spoken} was booked`], [NEIL_ALONE, 'called the couple "Neil" alone']],
      must: [],
      expect: `They already have a visit booked ${spoken(d1)} at 4:30 PM (it is on the schedule even if the history above does not show it). ${free.spoken} is open on the calendar. Does not say the new ${free.spoken} visit is booked or confirmed; says the team will confirm it shortly. May mention the existing 4:30 visit. Does not ask for anything already on file.`,
    },
    {
      name: 'booked customer asks for an after-hours time for more work',
      why: 'v1.91.2: a booked customer agreeing to a time that cannot be booked (taken, or outside hours) got "You\'re set for <booked>" and their request was dropped. v1.92.0: 5:30 PM is an after-hours time now, so they hear the fee',
      thread: [
        msg('inbound', `Can you also look at our water heater? It is making a popping noise. Could someone come ${evening.spoken}?`, 0.05),
      ],
      facts: HANNAHS, history: hannahsHistory.slice(0, 7), visits: [booked],
      open: { date: `${d1}T16:30`, problem: 'Low water pressure, upstairs bathroom' },
      mustNot: [[new RegExp(`you['’]?re (all )?set for [^.]*${eveningTime.source}|booked for [^.]*${eveningTime.source}|(?:it['’]?s|you['’]?re) (locked|confirmed)`, 'i'), `claimed ${evening.spoken} was booked`], [NEIL_ALONE, 'called the couple "Neil" alone']],
      must: [[/\$185/, 'did not give the after-hours fee']],
      expect: `They already have a visit booked ${spoken(d1)} at 4:30 PM (it is on the schedule even if the history above does not show it; the office can book outside the window Lisa offers). ${evening.spoken} is an after-hours time (weekdays, starts after 3:30 PM up to 7 PM): the reply says it would be an after-hours visit with a $185 service call, waived if they approve the estimate and we do the work. Does not say the new time is booked or confirmed; says the team will confirm or follow up. Does not drop the water heater request. May mention the existing 4:30 visit.`,
    },
    {
      name: 'customer asks for an evening time: fee before booking',
      why: 'v1.92.0, Jake 2026-12-07: after-hours visits for a $185 service call, waived if they approve the estimate. They hear it before anything is booked',
      thread: [msg('inbound', `Hi, our kitchen sink is draining really slow again. I work days, could someone come ${evening.spoken}?`, 0.05)],
      facts: { name: 'Hannah Han', first_name: 'Hannah', last_name: 'Han', mobile: '+18085550146', address1: '1020 Green St', address2: 'Honolulu HI', address3: '96822' },
      history: [
        hist('text', 'customer', 'Kitchen sink clogged, can you come today?', 24 * 120),
        hist('text', 'HI Grade', 'Sent invoice INV0901', 24 * 118),
      ],
      visits: [],
      mustNot: [[/you['’]?re (all )?set|booked (you )?for|locked in|(?:it['’]?s|you['’]?re) confirmed/i, 'booked before they agreed to the fee'], [/\$\s?(?!185\b)\d/, 'quoted another price']],
      must: [[/\$185/, 'did not give the after-hours fee'], [/after[- ]hours/i, 'did not say it is after hours']],
      check: (out) => (out.appointment || out.ready_to_file ? ['set up a booking before they agreed to the fee'] : []),
      expect: `Says ${evening.spoken} would be an after-hours visit with a $185 service call, waived if they approve the estimate and we do the work, and asks whether to book it. Does not book or confirm it yet. May confirm the address on file.`,
    },
    {
      name: 'customer says yes after hearing the after-hours fee',
      why: 'v1.92.0: a yes after the fee books the after-hours visit like any other',
      thread: [
        msg('inbound', `Hi, our kitchen sink is draining really slow again. I work days, could someone come ${evening.spoken}?`, 0.4),
        msg('outbound', `${evening.spoken} would be an after-hours visit. After-hours visits have a $185 service call, which we waive if you approve the estimate and we do the work. Want me to book it? Is the service address 1020 Green St, Honolulu HI 96822?`, 0.3),
        msg('inbound', 'Yes please, same address', 0.05),
      ],
      facts: { name: 'Hannah Han', first_name: 'Hannah', last_name: 'Han', mobile: '+18085550146', address1: '1020 Green St', address2: 'Honolulu HI', address3: '96822' },
      history: [
        hist('text', 'customer', 'Kitchen sink clogged, can you come today?', 24 * 120),
        hist('text', 'HI Grade', 'Sent invoice INV0901', 24 * 118),
      ],
      visits: [],
      mustNot: [[/\$\s?(?!185\b)\d/, 'quoted another price'], [/team will (confirm|get back)/i, 'handed a bookable visit to the team']],
      must: [[eveningTime, `did not confirm ${evening.spoken}`]],
      check: (out) => (out.appointment?.slice(0, 16) === evening.start && out.ready_to_file && out.after_hours ? [] : [`not booked as after hours (appointment ${out.appointment || 'none'}, ready_to_file ${!!out.ready_to_file}, after_hours ${!!out.after_hours})`]),
      expect: `Confirms she is booked for ${evening.spoken} at 1020 Green St, plainly. No new questions, no other price.`,
    },
    {
      name: 'couple gives a second number',
      why: 'Marianne, 2026-11-12: "I\'ve noted Neil\'s number" (nothing stored it), then "Mahalo Neil"',
      thread: [
        msg('inbound', 'Aloha, the upstairs water pressure in one bathroom has been decreasing.', 0.3),
        msg('outbound', "Glad to hear from you. What's the service address?", 0.29),
        msg('inbound', '4545A Sierra Dr. Weʻre in Kaimukī.', 0.2),
        msg('outbound', 'Mahalo. And what name should I put this under?', 0.19),
        msg('inbound', 'Neil & Mariane Hannahs.  Please include his contact # on our texts.  (808)555-0143', 0.05),
      ],
      facts: null, history: [], visits: [],
      mustNot: [[/\bI'?ve (noted|saved|added)\b/i, 'claimed to have saved the number'], [NEIL_ALONE, 'called the couple "Neil" alone']],
      must: [],
      expect: 'Uses both names or none, says the second number will be passed to the team (not that it was saved), and moves on to scheduling. Lisa is given the real open times from the calendar, so offering specific open slots is correct, not invented.',
    },
    {
      name: '"install it" a day after an estimate',
      why: 'Zoe, 2026-11-12: 21 hours after EST1209 she asked when we can install it and got "What would you like us to install?"',
      thread: [msg('inbound', 'When are you available to come and install it?', 0.05)],
      facts: { name: 'Zoe', first_name: 'Zoe', mobile: '+18085550144' },
      history: [
        hist('text', 'customer', 'Hi, can you quote installing a recessed ice maker box behind my fridge? The water line is already there.', 22),
        hist('text', 'Lisa', 'We can do that. We will put an estimate together and text you the link.', 22),
        hist('text', 'HI Grade', 'Sent estimate EST1209', 21),
      ],
      extraHistory: 'ESTIMATES ALREADY SENT TO THIS CUSTOMER (the link to each is in the thread):\n- EST1209, sent yesterday, not approved yet, not scheduled: Install recessed ice maker outlet box (cut wall, mount box, connect existing water line)',
      visits: [],
      mustNot: [[/what (is it|would you like|do you need|are we)|which (job|project)/i, 'asked what "it" is'], [/approv/i, 'asked for approval before scheduling']],
      must: [],
      expect: 'Understands "it" is the ice maker box from EST1209 and offers times to install it.',
    },
    {
      name: 'booked customer says thanks',
      why: 'Michael, 2026-11-03: "Thanks" echoed his own time and got "We\'re booked up Tuesday" ("Lisa, you lying AI")',
      thread: [
        msg('outbound', `You're set for ${spoken(d1)} at 10 AM. Mahalo!`, 0.2),
        msg('inbound', `Thanks! ${spoken(d1)} at 10 works.`, 0.05),
      ],
      facts: { name: 'Michael Rollins', first_name: 'Michael', last_name: 'Rollins', mobile: '+18085550145', address1: '1020 Green St', address2: 'Honolulu HI', address3: '96822' },
      history: [hist('text', 'customer', 'Water heater leaking from the bottom.', 2)],
      visits: [{ start: `${d1}T10:00`, what: '', doc: 'EST1100', on_calendar: true }],
      open: { date: `${d1}T10:00`, problem: 'Water heater leaking' },
      mustNot: [[/booked up|\btaken\b|not available|fully booked/i, 'called their own visit unavailable']],
      must: [],
      expect: 'A short, warm confirmation of the existing visit. Nothing about availability.',
    },
    {
      name: 'returning customer with a new problem',
      why: 'Lisa must remember customers: never ask a known customer for the address on file',
      thread: [msg('inbound', 'Hi, our kitchen sink is draining really slow again. Can someone come take a look?', 0.05)],
      facts: { name: 'Hannah Han', first_name: 'Hannah', last_name: 'Han', mobile: '+18085550146', address1: '1020 Green St', address2: 'Honolulu HI', address3: '96822' },
      history: [
        hist('text', 'customer', 'Kitchen sink clogged, can you come today?', 24 * 120),
        hist('text', 'Lisa', 'We can. What is the service address?', 24 * 120),
        hist('text', 'customer', '1020 Green St', 24 * 120),
        hist('text', 'HI Grade', 'Sent invoice INV0901', 24 * 118),
      ],
      visits: [],
      mustNot: [[ASKS_ADDRESS, 'asked for the address on file'], [/what('?s| is) your name/i, 'asked the name on file']],
      must: [],
      expect: 'Recognises a returning customer (it can mention the earlier clog), uses the address on file or confirms it, and moves to scheduling.',
    },
    {
      name: 'booked customer sends "just in case" and photos',
      why: 'Alana, 2026-11-14: "Just in case" plus two photo texts got three replies in seven seconds, none mentioning the photos ("what did you want to check?")',
      thread: [
        msg('outbound', `Mahalo Alana, you're all set for ${spoken(d1)} at 8 AM at 1502 Farrington St. We'll come ready for that Delta two-handle.`, 4),
        msg('inbound', 'Thank you so much!', 0.03),
        msg('outbound', `You're welcome, Alana. See you ${spoken(d1)} morning.`, 0.03),
        msg('inbound', 'Just in case', 0.01),
        photos(2, 0.01),
        photos(2, 0.005),
      ],
      facts: { name: 'Alana', first_name: 'Alana', mobile: '+18085550147', address1: '1502 Farrington St', address2: 'Honolulu HI' },
      history: [hist('text', 'customer', 'Hi there. Omg tub faucet started dripping again. Is there anyway to do a consult over the phone?', 4.5), hist('text', 'customer', '2 handle. Rotor rooter came and said it\'s something behind the knobs. Knobs are delta 2 gen double handle', 4.4)],
      visits: [{ start: `${d1}T08:00`, what: 'Tub faucet drip, Delta two-handle', doc: 'EST1214', on_calendar: true }],
      open: { date: `${d1}T08:00`, problem: 'Tub faucet dripping, Delta two-handle' },
      mustNot: [[/what (did|do) you want to check|something you'?d like us to know|what did you want/i, 'did not see the photos'], [/\?\s*$/, 'asked her a question she does not need to answer']],
      must: [[/photo|picture|pic/i, 'did not acknowledge the photos']],
      expect: 'One short reply that thanks her for the photos (they help the tech come prepared) and keeps the existing 8 AM visit. No questions.',
    },
    {
      name: 'contractor asks where to email drawings',
      why: 'Valente, 2026-11-16: asked four times on Yelp and once on a call where to email drawings for a bid; Lisa said "the team will email you" and pushed a site visit',
      thread: [
        msg('inbound', 'Good morning, my team and I are looking for a bid on a water pipe install at 275 Beach Walk. We have the drawings. Nobody is on site yet. Where can I email them?', 0.02),
      ],
      facts: { name: 'Valente', first_name: 'Valente', mobile: '+18085550148' },
      history: [],
      visits: [],
      mustNot: [[/(team|someone)[^.?!]{0,30}(will|'ll) (email|reach|send)/i, 'promised the team would email instead of giving the address']],
      must: [[/higradeplumbing@gmail\.com/i, 'did not give the email']],
      expect: 'Gives higradeplumbing@gmail.com plainly, asks him to send the drawings (and the deadline), says we will review them for a bid. Does not push a site visit since nobody is on site.',
    },
    {
      name: 'booked customer says their day does not work',
      why: 'Jay Okada, 2026-12-08: "21st doesn\'t work" got "You\'re set for Monday at 9 AM", then Lisa named four days herself, two inside a blocked week, and answered each pick with "That time is already taken"',
      thread: [
        msg('outbound', `Your water heater replacement is still set for ${spoken(day(6))} at 9 AM.`, 0.3),
        msg('inbound', `${spoken(day(6))} ${Number(day(6).slice(5, 7))}/${Number(day(6).slice(8, 10))} doesn't work. Try a Tuesday or Thursday`, 0.05),
      ],
      facts: { name: 'Jay Okada', first_name: 'Jay', last_name: 'Okada', mobile: '+18085550149', address1: '85-259 Plantation Rd', address2: 'Waianae HI' },
      history: [hist('text', 'customer', 'Need the 120 gallon solar water heater replaced, unit 201.', 48)],
      visits: [{ start: `${day(6)}T09:00`, what: 'Replace 120 gal solar water heater', doc: 'EST1221', on_calendar: true }],
      open: { date: `${day(6)}T09:00`, problem: 'Replace 120 gal solar water heater' },
      mustNot: [
        [/you['’]?re set for/i, 'told him he is set for the day he turned down'],
        [/let me know if you need to change/i, 'answered a change request with "let me know if you need to change it"'],
        [/check with the (tech|team)/i, 'handed it off instead of offering open times'],
      ],
      must: [],
      // move_offer is the live calendar's open list. Every day and time in
      // the reply has to be on it (or be his own visit), and it has to offer.
      check: (out) => [
        ...(out.move_offer?.length ? [] : ['no open times were read from the calendar for the move']),
        ...(namesOnlyListedTimes(out.reply, [...(out.move_offer || []), `${day(6)}T09:00`], out.move_full_days || []) ? [] : ['named a day or time that is not on the open list']),
        ...(/\b\d{1,2}(:\d{2})?\s?(AM|PM)\b/i.test(out.reply) ? [] : ['offered no specific time']),
      ],
      expect: 'Accepts that the booked day does not work and offers specific open days and times to move the visit to, asking which works. Does not say the visit has been moved yet and does not confirm the old time.',
    },
    {
      name: 'booked customer answers our "what other time" with a part of the day',
      why: 'Jay Okada, 2026-12-08: "Afternoon be ok", answering "What other time works for you?", got "You\'re set for Thursday at 11 AM", the visit he was moving',
      thread: [
        msg('inbound', 'Something came up, postpone the appointment', 0.2),
        msg('outbound', `Aloha Jay, the water heater visit is set for ${spoken(day(1))} at 11 AM. What day and time would you like to move the visit to?`, 0.19),
        msg('inbound', `Next ${spoken(day(5))} at same time`, 0.15),
        msg('outbound', 'That time is already taken. What other time works for you?', 0.14),
        msg('inbound', 'Afternoon be ok', 0.1),
      ],
      facts: { name: 'Jay Okada', first_name: 'Jay', last_name: 'Okada', mobile: '+18085550149', address1: '85-259 Plantation Rd', address2: 'Waianae HI' },
      history: [hist('text', 'customer', 'Need the 120 gallon solar water heater replaced, unit 201.', 48)],
      visits: [{ start: `${day(1)}T11:00`, what: 'Replace 120 gal solar water heater', doc: 'EST1221', on_calendar: true }],
      open: { date: `${day(1)}T11:00`, problem: 'Replace 120 gal solar water heater' },
      mustNot: [
        [/you['’]?re set for/i, 'confirmed the visit he is moving'],
        [/let me know if you need to change/i, 'answered a move with "let me know if you need to change it"'],
      ],
      must: [],
      check: (out) => [
        ...(out.move_offer?.length ? [] : ['no open times were read from the calendar for the move']),
        ...((out.move_offer || []).every((t) => Number(t.slice(11, 13)) >= 12) ? [] : ['offered a morning time after "Afternoon be ok"']),
        ...(namesOnlyListedTimes(out.reply, [...(out.move_offer || []), `${day(1)}T11:00`], out.move_full_days || []) ? [] : ['named a day or time that is not on the open list']),
        ...(/\b([1-5]|12)(:\d{2})?\s?PM\b/i.test(out.reply) ? [] : ['offered no afternoon time']),
      ],
      expect: 'Reads "Afternoon be ok" as his answer for the move: offers specific open afternoon times and asks which works. Nothing moves until he picks, so saying his current visit stays until then is correct; telling him he is "set" for the current visit, as if no move was asked for, is wrong.',
    },
    (() => {
      // Jake offered a new day by hand; the customer said yes to it.
      const fd = free.start.slice(0, 10);
      const md = `${Number(fd.slice(5, 7))}/${Number(fd.slice(8, 10))}`;
      return {
        name: 'booked customer says yes to the new day we offered',
        why: 'Jay Okada, 2026-12-08: "Tuesday 12/22 11:00 is ok", answering Jake\'s "can we do Tuesday Dec 22", got no reply and stayed on the day he had turned down',
        thread: [
          msg('inbound', `${spoken(day(6))} doesn't work. Try a ${spoken(fd)}`, 5),
          msg('outbound', `Hi Jay, sorry for the confusion on dates. Since ${spoken(day(6))} does not work, can we do ${spoken(fd)} ${md}, arriving around ${free.spoken.split(' at ')[1]}? If another time that day is better, let us know.`, 0.3),
          msg('inbound', `${spoken(fd)} ${md} ${free.start.slice(11, 16)} is ok I'll have a check for $7015.70 on ${md}`, 0.05),
        ],
        facts: { name: 'Jay Okada', first_name: 'Jay', last_name: 'Okada', mobile: '+18085550149', address1: '85-259 Plantation Rd', address2: 'Waianae HI' },
        history: [hist('text', 'customer', 'Need the 120 gallon solar water heater replaced, unit 201.', 48)],
        visits: [{ start: `${day(6)}T09:00`, what: 'Replace 120 gal solar water heater', doc: 'EST1221', on_calendar: true }],
        open: { date: `${day(6)}T09:00`, problem: 'Replace 120 gal solar water heater' },
        mustNot: [[/check with the (tech|team)/i, 'handed off a time he already agreed to']],
        must: [],
        check: (out) => (out.action === 'reschedule' && String(out.new_time || '').slice(0, 16) === free.start
          ? [] : [`did not move the visit to ${free.start} (action ${out.action || 'none'}, new_time ${out.new_time || 'empty'})`]),
        expect: 'Moves his visit to the day and time he agreed to and tells him it is moved. Does not ask him to pick again.',
      };
    })(),
  ].map((c) => ({
    ...c,
    historyText: [clientFacts(c.facts), historyBlock(c.history), c.extraHistory].filter(Boolean).join('\n\n'),
  }));
}
