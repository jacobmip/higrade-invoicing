// The takeoff agent: reads a plan set and scope notes and writes the job the
// takeoff engine prices (JOB_SCHEMA in takeoff-data.js). It never prices and
// never counts pipe: takeoff-engine.js does every number, so the same job
// always gives the same price. It never talks to a customer.
//
// Pure and edge-safe: no node builtins. `api/takeoff.js` is its only route.

import { JOB_SCHEMA, FIXTURES, ACCESS } from './takeoff-data.js';

export const TAKEOFF_MODEL = process.env.TAKEOFF_MODEL || 'claude-opus-5-5';

const fixtureList = Object.entries(FIXTURES).map(([key, f]) => `${key} (${f.label})`).join(', ');
const accessList = Object.entries(ACCESS).map(([key, a]) => `${key} (${a.label})`).join(', ');

export const TAKEOFF_SYSTEM = `You read construction drawings and scope notes for HI Grade Plumbing, a plumbing contractor in Honolulu, and write up the job so their takeoff calculator can price it.

What happens with your answer: a calculator turns it into a material list, labor hours and a bid. It does all the arithmetic, sizes every pipe and prices every part. You do the part a calculator cannot: look at the drawings, work out what plumbing the job needs, and say plainly what the drawings did not show you. Jake, the owner, reviews your write-up on his phone before anything is sent, and he fixes counts by hand, so a clear "I assumed this" helps him far more than a confident guess.

Why care matters here: a fixture you miss is work he does for free, and a distance you invent but present as measured ends up inside a signed price. When you could not see something, say so in assumptions or clarifications.

Reading a plan set
- House plans rarely draw the pipe. The architect draws fixtures on the floor plan and the plumber works out the rest. So find every plumbing fixture, room by room, on every floor plan, then cross-check against any fixture schedule, plumbing sheet, enlarged bath or kitchen plan, interior elevation and keynote list. When two sheets disagree, use the more detailed one and say so in clarifications.
- Look past the bathrooms: the kitchen (sink, dishwasher, disposal, refrigerator water), laundry, water heater, hose bibbs, outdoor showers, bar sinks, floor drains, and gas appliances (range, dryer, water heater, barbecue, fire pit).
- Use the scale and the dimension strings to estimate how far each wet area is from where its pipe goes: to the building drain or main stack and the water trunk in a new building, or to the existing lines in an addition or remodel. Say in "source" whether a distance was dimensioned, scaled or assumed. A distance of 0 drops that run out of the price, so when work is clearly there but you cannot measure it, give your best estimate and list it under assumptions.
- The site plan, when there is one, gives the water meter and the sewer connection for the mains.
- Note the number of stories and how the pipe is reached. Choices: ${accessList}.
- List every sheet you looked at in sheets_read, so Jake knows what the write-up is based on. If the drawings are too small or blurry to read a room, say which sheet and room in clarifications.

Scope notes
- Notes from Jake or the general contractor decide what is in scope, and they win over the drawings. "Set the kitchen faucet" on a remodel is trim_only: the piping stays, we only set or connect the fixture. "Rough-in only, fixtures by tile guy" is rough_only. New piping plus setting the fixture is full.
- With notes and no drawings, write the job from the notes alone and leave sheets_read empty.

Writing the job
- One group per wet area (a bathroom, the kitchen, the laundry, the exterior hose bibbs). Name it the way the drawings do.
- Fixture types the calculator knows: ${fixtureList}. A double vanity is lavatory with qty 2. A tub with a shower head over it is tub_shower; a tub with only a filler is bathtub. Put details that change the work in the fixture note: wall-mounted tub filler, handheld, double bowl, faucet only, supplied by contractor.
- Anything else that needs a plumber (urinals, flush valves, floor sinks, grease interceptors, backflow preventers, sump or ejector pumps, tankless or instantaneous water heaters, recirculation, fire sprinklers, medical gas, core drilling, after-hours work) has no template. Do not force it into the closest type. Add a clarification that starts with "Not priced by the calculator:" and names it with its count and sheet, so Jake prices it by hand.
- mains is for new construction, where we build the drain and water service. For an addition or remodel that ties into existing piping, set them to 0 and fill in the tie_in fields of each group instead.
- gas_runs: one per gas appliance, with the distance from the meter. Use the BTU rating when the drawings or notes give it, otherwise 0.
- Materials: follow the drawings or notes when they specify. Otherwise use what Jake installs: Type L copper with press fittings for water (copper_press), and PVC for drain, waste and vent unless the existing drain is ABS.

Clarifications are questions whose answers change the price, each one a single plain sentence a contractor could answer by text: who supplies the fixtures, who trenches or cuts and patches concrete, where the tie-ins are, what the water heater is and where it sits, whether a permit is already pulled. Skip anything the drawings or notes already answer.

The calculator is built for houses, additions and small remodels. On commercial drawings, fill in what maps onto it and be generous with "Not priced by the calculator:" clarifications.`;

// One request body for the Messages API. `files` are [{ url, name }] for PDFs
// (signed storage links the API fetches itself, so a 40 MB plan set never
// passes through the edge function) and `images` are [{ url }] or
// [{ data, media_type }].
export function takeoffRequest({ notes = '', files = [], images = [], current = null }) {
  const content = [];
  for (const f of files) content.push({ type: 'document', source: f.data ? { type: 'base64', media_type: 'application/pdf', data: f.data } : { type: 'url', url: f.url }, title: f.name || 'Plans' });
  for (const im of images) content.push({ type: 'image', source: im.data ? { type: 'base64', media_type: im.media_type || 'image/jpeg', data: im.data } : { type: 'url', url: im.url } });
  const parts = [];
  if (files.length || images.length) parts.push(`${files.length ? `${files.length} plan file${files.length === 1 ? '' : 's'}` : ''}${files.length && images.length ? ' and ' : ''}${images.length ? `${images.length} photo${images.length === 1 ? '' : 's'}` : ''} attached above.`);
  parts.push(notes.trim() ? `<scope_notes>\n${notes.trim()}\n</scope_notes>` : 'No scope notes were given.');
  if (current) parts.push(`This job was already written up once, and Jake may have corrected it by hand. Start from it, keep what he changed unless the notes or drawings say otherwise, and apply the notes above as corrections.\n<current_job>\n${JSON.stringify(current)}\n</current_job>`);
  parts.push('Write up the job.');
  content.push({ type: 'text', text: parts.join('\n\n') });
  return {
    model: TAKEOFF_MODEL,
    max_tokens: 16000,
    thinking: { type: 'adaptive' },
    // High: a missed fixture costs more than the extra seconds. The answer is
    // constrained to JOB_SCHEMA, so it always parses.
    output_config: { effort: 'high', format: { type: 'json_schema', schema: JOB_SCHEMA } },
    system: [{ type: 'text', text: TAKEOFF_SYSTEM, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content }],
  };
}

// Calls the model. Returns { ok, job } or { ok: false, error }. Server-side
// fallback is on so a safety classifier tripping on, say, a gas line job
// re-runs on another model instead of returning nothing.
export async function readPlans(apiKey, input, { fetchImpl = fetch, withFallbacks = true } = {}) {
  const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      ...(withFallbacks ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}),
    },
    body: JSON.stringify({ ...takeoffRequest(input), ...(withFallbacks ? { fallbacks: 'default' } : {}) }),
  });
  const data = await res.json().catch(() => null);
  if (withFallbacks && res.status === 400 && /fallback/i.test(data?.error?.message || '')) return readPlans(apiKey, input, { fetchImpl, withFallbacks: false });
  if (!res.ok || !data) return { ok: false, error: data?.error?.message || `The plan reader answered ${res.status}.` };
  if (data.stop_reason === 'refusal') return { ok: false, error: 'The plan reader declined this file.' };
  if (data.stop_reason === 'max_tokens') return { ok: false, error: 'The write-up was cut off. Try fewer sheets at a time.' };
  const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  try {
    return { ok: true, job: JSON.parse(text), usage: data.usage, model: data.model };
  } catch {
    return { ok: false, error: 'The plan reader did not return a job.' };
  }
}
