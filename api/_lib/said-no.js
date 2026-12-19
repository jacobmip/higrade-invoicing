// Has this customer told us no? One answer for every automatic follow-up
// (v1.96.3). Pure functions, no I/O, so test/said-no.test.mjs can check them.
//
// Why: 2026-12-16, Lisa called Winston back about a voicemail. He said he was
// not looking for a plumber and the call was a mistake. The check then was a
// list of fifteen exact phrases, his words were not on it, and he got three
// follow-up texts over two days. Jake, 2026-12-18: "if a customer says they
// found another plumber or cancel, the automatic follow up doesn't go thru. I
// don't want to annoy people after they've already rejected our services."
//
// Used by the texts after a call (vapi-call-ended.js) and the Yelp nudge
// (yelp-followup-stop.js). It only ever STOPS a follow-up; it never
// changes what Lisa says in a reply. It leans toward staying quiet: missing one
// nudge costs less than texting someone who already said no. Phrases that are
// a no only some of the time ("never mind", "we're all set", "no thanks") are
// left out on purpose.

const clean = (t) => String(t || '').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').toLowerCase();

const SOMEONE = String.raw`(?:someone|somebody|some one)`;
const TRADE = String.raw`(?:plumb\w*|company|guy|person|contractor|handyman|business|provider|outfit)`;
const DONT = String.raw`(?:do not|don'?t|does not|doesn'?t|will not|won'?t)`;

// A no however it is framed.
const PLAIN = [
  String.raw`\bno longer\s+(?:need|needs|needed|require|requires|required|want|wants|wanted|interested|looking|pursuing|necessary|seeking|in need)\b`,
  String.raw`\b${DONT}\s+(?:need|require|want)\s+(?:(?:a|any|the|your|you|it|this|that|anyone|anything|service|help|plumbing|plumber)\s+){0,3}(?:anymore|any more|any longer|after all)\b`,
  String.raw`\b${DONT}\s+(?:need|want|require)\s+(?:a|any)\s+(?:plumb\w*|service)\b`,
  String.raw`\b${DONT}\s+need\s+(?:it|this|that|anything|you|a plumber|service)\s+(?:atm|at the moment|right now|at this time|for now)\b`,
  String.raw`\bnot\s+(?:interested|looking for (?:a|any|another)\s+(?:plumb\w*|service|help)|going to (?:need|use|proceed|move forward|go (?:ahead|forward|with you))|moving forward|proceeding|pursuing|needed (?:anymore|any more|any longer))\b`,
  String.raw`\bno need\s+(?:to\s+(?:come|call|send|schedule|follow|stop by|visit|book)|for\s+(?:a|an|the|you|your|service)|anymore|any more|any longer)\b`,
  String.raw`\b(?:do not|don'?t|stop|quit)\s+(?:call|calling|text|texting|contact|contacting|messag\w*|bother\w*)\b`,
  String.raw`\b(?:leave me alone|remove me|take me off|unsubscribe)\b`,
  String.raw`\bchanged (?:my|our) mind\b`,
  String.raw`\bdecided\s+(?:not to (?:go ahead|proceed|move forward|do it|go with|use|hire|schedule|book)|against (?:it|this|going|moving))\b`,
  String.raw`\b(?:going|went|go)\s+(?:in\s+)?a(?:nother)? different (?:direction|route)\b`,
  String.raw`\b(?:did not|didn'?t)\s+mean to\s+(?:call|text|message|dial|contact|reach)\b`,
  String.raw`\bwrong\s+(?:number|person|company|business)\b`,
  String.raw`\b(?:pocket|butt)[- ]?dial`, String.raw`\bmis-?dial`,
];

// A no unless the words just before turn it around ("haven't found another
// plumber", "if I need to cancel").
const GUARDED = [
  String.raw`\b(?:found|hired|got|chose|chosen|picked|booked|called|using|going with|went with|gone with|go with|decided on|have|had|has|secured|contacted)\s+(?:another|a different|some other|a local)\s+${TRADE}\b`,
  String.raw`\b(?:found|hired|got|chose|picked|booked|called|using|used|use|going with|went with|gone with|go with|have|had|has)\s+${SOMEONE}\s+else\b`,
  String.raw`\b(?:found|hired|got)\s+${SOMEONE}\b`,
  String.raw`\balready\s+(?:have|has|had|got|hired|found|booked|called)\s+(?:a|another|my own|our own|my|our)\s+${TRADE}\b`,
  String.raw`\balready\s+(?:hired|booked)\b`,
  String.raw`\b(?:please\s+)?cancel\s+(?:it|that|this|my|the|our|for now|everything|all)\b`,
  String.raw`\b(?:want|wanted|need|needed|like|have|had|going|wish|decided|calling|called|texting|writing)\s+to\s+cancel\b`,
  String.raw`\bcancel(?:l)?ing\s+(?:my|the|our|this|that|it)\b`,
  String.raw`\bgo ahead and cancel\b`,
  String.raw`\bby mistake\b`,
  String.raw`\b(?:call|called|calling|dial|dialed|dialled|text|texted|message|messaged|number)\b[^.?!]{0,30}\b(?:was|is)\s+(?:a|an)\s+(?:mistake|accident)\b`,
  String.raw`\b(?:call|called|dialed|dialled|texted|messaged)\b[^.?!]{0,30}\b(?:by|on)\s+accident\b`,
];

// "It's fixed" is a no. "We had it fixed last year and it is leaking again" is
// a job, so these also look at what comes next.
const FIXED = [
  String.raw`\b(?:already|just)\s+(?:got\s+)?(?:(?:it|that|this)\s+)?(?:been\s+)?(?:fixed|repaired|resolved|taken care of|handled)\b`,
  String.raw`\bgot\s+(?:it|that|this)\s+(?:fixed|repaired|resolved|taken care of|handled)\b`,
  String.raw`\b(?:fixed|repaired|resolved|solved)\s+(?:it|that|this|the (?:problem|issue|leak|clog))\s+(?:myself|ourselves|himself|herself|on (?:my|our) own)\b`,
  String.raw`\b(?:it'?s|it is|it has|that'?s|everything'?s|everything is)\s+(?:all\s+)?(?:been\s+)?(?:taken care of|fixed now|all fixed|resolved now|all resolved)\b`,
];

// How Vapi's summary of a call puts it, in the third person. Its closing "No
// action is required" is NOT one of these: it ends voicemails and hang-ups too,
// and it is about what Jake has to do, not what the customer wants.
const SUMMARY = [
  String.raw`\b(?:does|did|do|will|would)\s+not\s+(?:need|require|want)\s+(?:(?:any|our|the|a|an|further|plumbing|their|his|her|scheduled)\s+){0,3}(?:service|services|plumb\w*|assistance|help|appointment|visit)\b`,
  String.raw`\bdeclined\s+(?:service|the\s+(?:service|visit|appointment|estimate|offer)|our\s+(?:service|services|offer)|to\s+(?:schedule|book|proceed|move forward|continue|set up))\b`,
  String.raw`\bcancel(?:l)?ed\s+(?:the|their|his|her|an?|that|this)\s+(?:appointment|visit|service|request|estimate|job|booking)\b`,
  String.raw`\b(?:wants?|wanted|asked|requested|wishes|wished)\s+to\s+cancel\b`,
  String.raw`\brequested\s+(?:a\s+)?cancellation\b`,
  String.raw`\bremove\s+(?:their|his|her|the|this)\s+(?:request|appointment|job|estimate)\b`,
];
// "The issue is resolved", with the same look ahead as FIXED.
const SUMMARY_FIXED = [
  String.raw`\b(?:issue|problem|leak|clog|repair|job|it)\s+(?:is|was|has been|had been|has already been|is already|was already)\s+(?:now\s+)?(?:resolved|fixed|repaired|taken care of|handled|cancel(?:l)?ed)\b`,
];

const rx = (list) => list.map((p) => new RegExp(p, 'g'));
const PLAIN_RE = rx(PLAIN), GUARDED_RE = rx(GUARDED), FIXED_RE = rx(FIXED);
const SUMMARY_RE = rx(SUMMARY), SUMMARY_FIXED_RE = rx(SUMMARY_FIXED);

// Words that turn a guarded phrase around, when they sit just before it in the
// same sentence.
// "Never mind" and "not anymore" are the no itself, not a turn: "never mind,
// we found another plumber" read as "never found another plumber" until v1.96.5.
const TURNED = /\b(?:haven'?t|have not|hasn'?t|has not|hadn'?t|didn'?t|did not|don'?t|do not|couldn'?t|could not|can'?t|cannot|unable to|never(?! ?mind)|not(?! any ?more)|if|unless|until|before|once|when|whether|in case|how (?:long|soon|much)|or)\b[^.?!;]{0,25}$/;
// A repair that is history, not today's answer.
const HISTORY = /^[^.?!]{0,30}\b(?:last (?:year|month|week|time|summer|winter)|ago|before|previously|back in|in (?:19|20)\d\d|but|and now|and it|again)\b/;

function firstHit(text, list, ok = () => true) {
  for (const re of list) {
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (ok(text, m)) return m[0];
    }
  }
  return null;
}

const notTurned = (text, m) => !TURNED.test(text.slice(Math.max(0, m.index - 40), m.index));
const notHistory = (text, m) => notTurned(text, m) && !HISTORY.test(text.slice(m.index + m[0].length));

/**
 * The words in `text` that tell us the customer does not want us, or null.
 * `text` is the customer's own words: a text, a Yelp message, their side of a call.
 */
export function saidNo(text) {
  const t = clean(text);
  if (!t) return null;
  return firstHit(t, PLAIN_RE) || firstHit(t, GUARDED_RE, notTurned) || firstHit(t, FIXED_RE, notHistory);
}

/** The same for a call summary written about the customer. */
export function summarySaysNo(summary) {
  const t = clean(summary);
  if (!t) return null;
  return saidNo(t) || firstHit(t, SUMMARY_RE) || firstHit(t, SUMMARY_FIXED_RE, notHistory);
}

/**
 * Did the customer say no on this call? Reads their side of the transcript and
 * Vapi's summary from the end-of-call report. Returns the words, or null.
 */
export function callSaidNo(message) {
  const msgs = message?.artifact?.messages || [];
  const said = (Array.isArray(msgs) ? msgs : [])
    .filter((m) => m?.role === 'user')
    .map((m) => m.message || m.content || '')
    .join(' . ');
  return saidNo(said) || summarySaysNo(message?.analysis?.summary || message?.summary || '');
}

/**
 * Did the customer say no in a message thread? Looks at their last two
 * messages: "found someone else" followed by "thanks again" is still a no.
 * @param {Array<{role: string, text: string}>} messages oldest first
 */
export function threadSaidNo(messages, role = 'consumer') {
  const theirs = (Array.isArray(messages) ? messages : []).filter((m) => m?.role === role).slice(-2);
  for (const m of theirs.reverse()) {
    const hit = saidNo(m.text);
    if (hit) return hit;
  }
  return null;
}
