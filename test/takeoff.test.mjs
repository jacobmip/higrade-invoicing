// The takeoff engine: sizing, the fitted price and the estimate lines.
// Run: node --test test/takeoff.test.mjs
// Costs here are the catalog placeholders (no Ferguson history), so prices are
// checked as bands. The fit to Jake's real job with his real costs is in the
// header of api/_lib/takeoff-data.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runTakeoff, drainSize, ventSize, waterSize, gasSize, orderList, fixtureType } from '../api/_lib/takeoff-engine.js';
import { JOB_SCHEMA, FIXTURES, catalogItemNumbers, partInfo } from '../api/_lib/takeoff-data.js';

const noMains = { building_drain_ft: 0, sewer_ft: 0, water_service_ft: 0, trunk_ft: 0, prv: false, source: '' };
const fx = (type, qty = 1, note = '', scope = 'full') => ({ type, qty, note, scope });

// INV0700, paid 2025-12-17: Jake billed $4,600 drain, $3,200 water, $3,900 trim.
const hunekai = {
  name: 'Hunekai St bath and laundry', job_type: 'addition', stories: 1, sqft: 0, access: 'crawlspace', dwv_material: 'abs', water_material: 'copper_press',
  groups: [
    { name: 'Bathroom', floor: 1, fixtures: [fx('bathtub', 1, 'freestanding, wall-mounted tub filler'), fx('shower', 1, 'walk-in with handheld'), fx('toilet'), fx('lavatory')], drain_run_ft: 20, vent_run_ft: 15, water_run_ft: 10, tie_in_drain: 'existing 3” ABS main waste line', tie_in_vent: 'existing 2” vent in attic', tie_in_water: 'existing 3/4” hot and cold copper water lines', source: 'scope notes' },
    { name: 'Laundry', floor: 1, fixtures: [fx('washer')], drain_run_ft: 10, vent_run_ft: 8, water_run_ft: 6, tie_in_drain: 'existing kitchen sink drain', tie_in_vent: 'existing 2” vent in attic', tie_in_water: 'existing 3/4” hot and cold copper water lines', source: 'scope notes' },
    { name: 'Kitchen', floor: 1, fixtures: [fx('kitchen_sink', 1, 'faucet only, sink by others', 'trim_only'), fx('dishwasher', 1, '', 'trim_only'), fx('disposal', 1, '', 'trim_only')], drain_run_ft: 0, vent_run_ft: 0, water_run_ft: 0, tie_in_drain: '', tie_in_vent: '', tie_in_water: '', source: 'scope notes' },
  ],
  mains: noMains, gas_runs: [], sheets_read: [], clarifications: [], assumptions: [],
};

test('sizing follows the fixture unit tables', () => {
  assert.equal(drainSize(1), '1-1/2');
  assert.equal(drainSize(6), '2');
  assert.equal(drainSize(6, 1), '3'); // any water closet is 3 in.
  assert.equal(drainSize(30, 4), '4'); // more than 3 water closets
  assert.equal(ventSize(6, 1), '2');
  assert.equal(waterSize(5), '1/2');
  assert.equal(waterSize(7.75), '3/4');
  assert.equal(waterSize(30, 150), '1-1/4'); // a long run carries less
  assert.equal(gasSize(65, 40), '1/2');
  assert.equal(gasSize(199, 40), '1');
});

test('the Hunekai St job comes out as three lines near what Jake billed', () => {
  const r = runTakeoff(hunekai);
  assert.deepEqual(r.lines.map((l) => l.name), ['Bathroom and Laundry Drain Rough-In', 'Bathroom and Laundry Water Line Rough-In', 'Finish Trim Installation']);
  const by = Object.fromEntries(r.phases.map((p) => [p.key, p]));
  // Hours are the fitted part and do not move with costs.
  assert.equal(by.dwv.hours, 11.5);
  assert.equal(by.water.hours, 8);
  assert.equal(by.trim.hours, 12.75);
  assert.ok(Math.abs(by.dwv.price - 4600) / 4600 < 0.15, `drain ${by.dwv.price}`);
  assert.ok(Math.abs(by.water.price - 3200) / 3200 < 0.15, `water ${by.water.price}`);
  assert.ok(Math.abs(by.trim.price - 3900) / 3900 < 0.1, `trim ${by.trim.price}`);
  assert.equal(r.groups[0].drain, '3');
  assert.equal(r.groups[0].cold, '3/4');
  assert.equal(r.groups[0].hot, '1/2');
});

test('trim-only fixtures add no pipe, and "faucet only" drops the sink parts', () => {
  const r = runTakeoff(hunekai);
  const kitchen = r.groups.find((g) => g.name === 'Kitchen');
  assert.equal(kitchen.dfu, 0);
  assert.equal(kitchen.drain, '');
  const trim = r.lines.find((l) => l.phase === 'trim').desc;
  assert.match(trim, /Install kitchen faucet only \(sink installed by others\)/);
  assert.doesNotMatch(trim, /Install kitchen sink and faucet/);
  const trimParts = r.phases.find((p) => p.key === 'trim').parts.map((p) => p.name).join('|');
  assert.doesNotMatch(trimParts, /Basket Strainer/);
});

test('what the customer reads never shows hours, rates or "furnish"', () => {
  const r = runTakeoff(hunekai);
  for (const l of r.lines) {
    assert.match(l.desc, /^Job Summary\n• /);
    assert.doesNotMatch(`${l.name} ${l.desc}`, /\bhours?\b|\$|markup|furnish|per hour/i);
    assert.equal(l.qty, 1);
    assert.ok(l.price >= 225);
  }
});

test('an item number prints only when it is in the purchase history', () => {
  const none = runTakeoff(hunekai);
  assert.ok(none.phases.every((p) => p.parts.every((x) => x.item_no === '' && x.est)));
  const some = runTakeoff(hunekai, { costs: { LHARDD10: 3.86 } });
  const copper = some.phases.find((p) => p.key === 'water').parts.find((x) => x.key === 'w.pipe.1/2');
  assert.equal(copper.item_no, 'LHARDD10');
  assert.equal(copper.est, false);
  assert.equal(copper.cost, 3.86);
  assert.equal(copper.qty % 10, 0); // whole 10 ft lengths
});

test('a PEX job never borrows a press fitting', () => {
  const r = runTakeoff({ ...hunekai, water_material: 'pex' }, { costs: { FNW5V2076D: 16.16, FNW5V0476FD: 3.5 } });
  const water = r.phases.find((p) => p.key === 'water').parts;
  // (The copper-bonded stub-out bracket is a bracket, and belongs on a PEX job too.)
  assert.ok(water.every((x) => !/Press|Type L|Copper Tube/.test(x.name) && x.item_no !== 'FNW5V2076D' && x.item_no !== 'FNW5V0476FD'), water.map((x) => x.name).join(', '));
  assert.ok(r.flags.some((f) => /PEX costs are placeholders/.test(f)));
});

test('new construction prices the mains and asks when they are missing', () => {
  const house = {
    name: 'New house', job_type: 'new_construction', stories: 2, sqft: 1800, access: 'open_framing', dwv_material: 'pvc', water_material: 'copper_press',
    groups: [
      { name: 'Primary Bath', floor: 2, fixtures: [fx('shower'), fx('toilet'), fx('lavatory', 2)], drain_run_ft: 12, vent_run_ft: 0, water_run_ft: 10, tie_in_drain: '', tie_in_vent: '', tie_in_water: '', source: 'A2.2' },
      { name: 'Kitchen', floor: 1, fixtures: [fx('kitchen_sink', 1, 'double bowl'), fx('dishwasher'), fx('disposal')], drain_run_ft: 15, vent_run_ft: 0, water_run_ft: 12, tie_in_drain: '', tie_in_vent: '', tie_in_water: '', source: 'A2.1' },
    ],
    mains: { building_drain_ft: 55, sewer_ft: 35, water_service_ft: 45, trunk_ft: 50, prv: true, source: 'A1.0' },
    gas_runs: [{ appliance: 'Range', kbtu: 65, run_ft: 40 }, { appliance: 'Tankless water heater', kbtu: 0, run_ft: 20 }],
    sheets_read: ['A1.0 Site Plan'], clarifications: [], assumptions: [],
  };
  const r = runTakeoff(house);
  assert.deepEqual(r.lines.map((l) => l.name), ['Main Waste System Rough-In', 'Water Delivery System Rough-In', 'Gas System Rough-In', 'Finish Trim Installation']);
  assert.equal(r.summary.building_drain, '3');
  assert.match(r.lines[0].desc, /two-way cleanout/);
  assert.match(r.lines[1].desc, /pressure reducing valve/);
  assert.ok(r.flags.some((f) => /no BTU rating/.test(f)));
  assert.ok(r.flags.some((f) => /Gas is priced per job/.test(f)));
  // The second-floor bath gets a floor of stack it was not given.
  assert.equal(r.groups[0].drain_ft, 22);
  const bare = runTakeoff({ ...house, mains: noMains });
  assert.ok(bare.clarifications.some((c) => /building drain or sewer length/.test(c)));
  assert.ok(bare.summary.total < r.summary.total);
  const o = orderList(r);
  assert.ok(o.rough.length > 20 && o.trim.length > 3);
});

test('unknown fixtures are reported, never silently dropped or guessed', () => {
  const r = runTakeoff({ ...hunekai, groups: [{ ...hunekai.groups[0], fixtures: [fx('toilet'), fx('steam_generator')] }] });
  assert.ok(r.flags.some((f) => /steam_generator/.test(f)));
  assert.equal(fixtureType('WC'), 'toilet');
  assert.equal(fixtureType('Washer Box'), 'washer');
});

test('the catalog and the schema agree with the fixture list', () => {
  assert.deepEqual(JOB_SCHEMA.properties.groups.items.properties.fixtures.items.properties.type.enum, Object.keys(FIXTURES));
  assert.ok(catalogItemNumbers().includes('LHARDD10'));
  for (const f of Object.values(FIXTURES)) for (const [key] of [...f.dwv, ...f.water, ...f.trim]) assert.ok(!partInfo(key).unknown, key);
});
