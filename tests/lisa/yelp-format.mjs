// Yelp format check: only Lisa's first reply is signed. Jake, 2026-11-15
// (Alexander's thread): "Mahalo, Lisa" at the end of every message is unrealistic.
// No model call, no network: runs polish() on fixed drafts.
import { polish, claimsBooking } from '../../api/_lib/yelp-agent.js';
import { WANTS_CHANGE } from '../../api/_lib/sms-agent.js';
import { dropName, namedRecently } from '../../api/_lib/lisa-guards.js';

const ANN_OURS = ['Aloha Ann,\n\nMahalo for the photo.', 'Glad you found us again, Ann. You are all set for Monday.'];
const body = 'We can move you to Monday Nov 16 at 10 AM, and we will see you then.';
const cases = [
  ['first reply is greeted and signed', polish(body, { firstName: 'Alexander', isFirstReply: true, prices: [] }).text,
    (t) => /^Aloha Alexander,/.test(t) && /Mahalo,\n\nLisa\nHI Grade Plumbing LLC\n808-444-5450$/.test(t)],
  ['follow-up has no sign-off', polish(body, { firstName: 'Alexander', isFirstReply: false, prices: [] }).text,
    (t) => t === body],
  ['follow-up drops a sign-off the model wrote', polish(`${body}\n\nMahalo,\nLisa`, { isFirstReply: false, prices: [] }).text,
    (t) => t === body],
  // Alexander, 2026-11-17: told "You're all set" for a visit never booked.
  // These replies must trip the unbooked-claim guard in yelp-agent.js.
  ['claim: all set', "You're all set for Tuesday Nov 17 at 10 AM for the water heater replacement.", claimsBooking],
  ['claim: see you', "You're welcome Alexander, we'll see you tomorrow at 10 AM.", claimsBooking],
  ['claim: curly apostrophe', 'You’re all set for Tuesday at 10 AM.', claimsBooking],
  ['no claim: booked up', 'That day is booked up. What other day works for you?', (t) => !claimsBooking(t)],
  ['no claim: an offer', 'We have Tuesday at 10 AM or Wednesday at 9 AM open. Which works for you?', (t) => !claimsBooking(t)],
  ['no claim: locking it in', "Tuesday at 10 AM works on our end. Let me get it locked in on the calendar and I'll confirm here shortly.", (t) => !claimsBooking(t)],
  // Alana, 2026-11-17: asked three times to move 3 PM later by text and got
  // "If you need to change it, just let me know" each time.
  ['text: asks to move later', 'Is there any way we can meet at 4 or a little later than 3 today?', (t) => WANTS_CHANGE.test(t)],
  ['text: make it later', "I'd like to make it later", (t) => WANTS_CHANGE.test(t)],
  // Ann, 2026-12-13: "You're welcome, Ann." / "Mahalo, Ann." on every reply
  // in a quick back and forth. Jake: it sounds robotic and AI.
  ['follow-up drops the name: welcome', polish("You're welcome, Ann. A range hood is outside our usual plumbing work, so that one is for a handyman.", { firstName: 'Ann', isFirstReply: false, prices: [], ours: ANN_OURS }).text,
    (t) => t === "You're welcome. A range hood is outside our usual plumbing work, so that one is for a handyman."],
  ['follow-up drops the name: mahalo', polish("Mahalo, Ann. I'll pass Fernando's name and number to the team for the Monday visit.", { firstName: 'Ann', isFirstReply: false, prices: [], ours: ANN_OURS }).text,
    (t) => t === "Mahalo. I'll pass Fernando's name and number to the team for the Monday visit."],
  ['follow-up drops a leading name', polish('Ann, we can do Monday Dec 21 at 8 AM if that works for the tenant.', { firstName: 'Ann', isFirstReply: false, prices: [], ours: ANN_OURS }).text,
    (t) => t === 'We can do Monday Dec 21 at 8 AM if that works for the tenant.'],
  // Now and then is fine: none of our last four messages used the name.
  ['follow-up keeps the name after a gap', polish("You're welcome, Ann. We'll see you Monday at 8 AM for the leak.", { firstName: 'Ann', isFirstReply: false, prices: [], ours: [...ANN_OURS, 'Monday at 8 AM works.', 'Yes, the tenant can let us in.', 'No prep needed on your end.', 'We take card, check or cash.'] }).text,
    (t) => t === "You're welcome, Ann. We'll see you Monday at 8 AM for the leak."],
  ['named recently: only our last four count', namedRecently(['Aloha Ann,', 'a', 'b', 'c', 'd'], 'Ann'), (t) => t === false],
  ['first reply names them once, in the opener', polish('Glad you found us again, Ann. We can come Monday Dec 21 at 8 AM.', { firstName: 'Ann', isFirstReply: true, prices: [] }).text,
    (t) => (t.match(/\bAnn\b/g) || []).length === 1 && /^Aloha Ann,/.test(t)],
  ['a name on file is not an address', dropName('The estimate is under Ann Hirata, and Annie, the tenant, has the gate code.', 'Ann').text,
    (t) => t === 'The estimate is under Ann Hirata, and Annie, the tenant, has the gate code.'],
  ['couple: both names dropped', dropName('Sounds good, Neil. See you then, Mariane.', 'Neil & Mariane').text,
    (t) => t === 'Sounds good. See you then.'],
  ['text: thanks is not a change', 'Thank you so much!', (t) => !WANTS_CHANGE.test(t)],
];
let failed = 0;
for (const [name, text, ok] of cases) {
  const pass = ok(text);
  if (!pass) failed++;
  console.log(`${pass ? 'PASS' : 'FAIL'}  yelp: ${name}${pass ? '' : `\n  got: ${JSON.stringify(text)}`}`);
}
console.log(`\n${cases.length - failed}/${cases.length} yelp format checks passed`);
process.exit(failed ? 1 : 0);
