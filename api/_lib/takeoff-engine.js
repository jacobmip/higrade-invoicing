// The takeoff engine: a job (fixtures by wet area, run lengths, materials) in,
// a material list with Ferguson numbers, labor hours by phase, a price and the
// estimate lines out. Arithmetic only: the model reads the plans
// (takeoff-agent.js) and this file does every count and every dollar, so the
// same job always gives the same number and Jake can see why.
//
// Pure: imports only takeoff-data.js, so the browser recalculates as Jake
// edits a fixture count, and the server and tests run the same code.
//
// Pricing is the flat-rate price book formula (AI-OS references/price-book
// price.py, settings pricebook_*): hours x rate + parts at markup, parts under
// $20 at the small markup. Sizing follows the UPC fixture unit tables (702.1,
// 703.2, 610.3, 610.4) well enough to buy pipe; it is not a stamped design.

import { FIXTURES, FIXTURE_ALIAS, RUN_HOURS, FIXED_HOURS, ACCESS, GAS_TABLE, WATER_TABLE, DEFAULT_SETTINGS, partInfo } from './takeoff-data.js';

const STICK = 10; // pipe is bought in 10 ft lengths

// ---- sizing ---------------------------------------------------------------

// Horizontal drain by load (UPC Table 703.2): 1-1/2 in. carries 1 unit, 2 in.
// carries 8, 3 in. carries 35 and no more than 3 water closets.
export function drainSize(dfu, wcs = 0) {
  if (wcs > 3 || dfu > 35) return '4';
  if (wcs > 0 || dfu > 8) return '3';
  if (dfu > 1) return '2';
  return '1-1/2';
}
export function ventSize(dfu, wcs = 0) {
  if (dfu > 24) return '3';
  if (wcs > 0 || dfu > 8) return '2';
  return '1-1/2';
}
// Water by fixture units and developed length (UPC Table 610.4, 46 to 60 psi).
export function waterSize(wsfu, lengthFt = 40) {
  const i = WATER_TABLE.lengths.findIndex((l) => l >= lengthFt);
  const col = i < 0 ? WATER_TABLE.lengths.length - 1 : i;
  for (const size of ['1/2', '3/4', '1', '1-1/4']) if (WATER_TABLE.units[size][col] >= wsfu) return size;
  return '1-1/4';
}
export function gasSize(kbtu, lengthFt) {
  const i = GAS_TABLE.lengths.findIndex((l) => l >= lengthFt);
  const col = i < 0 ? GAS_TABLE.lengths.length - 1 : i;
  for (const size of ['1/2', '3/4', '1', '1-1/4']) if (GAS_TABLE.kbtu[size][col] >= kbtu) return size;
  return '1-1/4';
}

// ---- helpers --------------------------------------------------------------

const n = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const round2 = (v) => Math.round(v * 100) / 100;
const ceilTo = (v, step) => Math.ceil(v / step - 1e-9) * step;
const plural = (word, qty) => (qty === 1 ? word : /(s|sh|ch|x)$/.test(word) ? `${word}es` : `${word}s`);
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const countWord = (q) => NUMBER_WORDS[q] || String(q);

function listOf(parts) {
  if (parts.length <= 1) return parts.join('');
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`;
}

export function fixtureType(type) {
  const key = String(type || '').toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (FIXTURES[key]) return key;
  return FIXTURE_ALIAS[key] || null;
}

class Phase {
  constructor(key) { this.key = key; this.parts = new Map(); this.hours = 0; this.notes = []; }
  add(partKey, qty) { if (qty > 0) this.parts.set(partKey, (this.parts.get(partKey) || 0) + qty); }
  // Pipe is added as bare feet and turned into sticks at the end, so two 6 ft
  // pieces of the same pipe buy 20 ft, not 40.
  work(hours) { this.hours += hours; }
}

// ---- the engine -----------------------------------------------------------

// job: see JOB_SCHEMA in takeoff-data.js.
// opts.costs: { [item_no]: Jake's last Ferguson cost } from ferguson_order_history.
// opts.settings: pricebook_* overrides plus waste and consumables_pct.
export function runTakeoff(job, opts = {}) {
  const set = { ...DEFAULT_SETTINGS, ...(opts.settings || {}) };
  const costs = opts.costs || {};
  const mat = { dwv: job?.dwv_material === 'abs' ? 'abs' : 'pvc', water: job?.water_material === 'pex' ? 'pex' : 'copper_press' };
  const access = ACCESS[job?.access] || ACCESS.open_framing;
  const isNew = job?.job_type === 'new_construction';
  const stories = Math.max(1, Math.round(n(job?.stories) || 1));

  const dwv = new Phase('dwv');
  const water = new Phase('water');
  const gas = new Phase('gas');
  const trim = new Phase('trim');
  const flags = [];
  const unknown = [];

  let totalDfu = 0; let totalWc = 0; let coldWsfu = 0; let hotWsfu = 0; let allWsfu = 0; let fixtureCount = 0; let hoseBibbs = 0;
  const groupsOut = [];
  const trimCounts = new Map();
  let needsValve = 0;

  for (const g of Array.isArray(job?.groups) ? job.groups : []) {
    let gDfu = 0; let gWc = 0; let gCold = 0; let gHot = 0;
    const names = [];
    for (const fx of Array.isArray(g.fixtures) ? g.fixtures : []) {
      const type = fixtureType(fx.type);
      const qty = Math.round(n(fx.qty) || 1);
      if (!type) { unknown.push(`${fx.type} in ${g.name}`); continue; }
      const f = FIXTURES[type];
      const note = String(fx.note || '').toLowerCase();
      const rough = fx.scope !== 'trim_only';
      const finish = fx.scope !== 'rough_only';
      const faucetOnly = finish && !!f.faucetOnly && /faucet only|sink by others|sink installed by others/.test(note);
      fixtureCount += qty;
      names.push({ type, qty, note: String(fx.note || '').trim(), rough, finish, faucetOnly });
      if (rough) {
        gDfu += f.dfu * qty;
        if (f.wc) gWc += qty;
        // A fixture with both lines loads each at three quarters of its total.
        // Hose bibbs: 2.5 units for the first, 1 for each one after.
        let units = f.wsfu * qty;
        if (type === 'hose_bibb') { units = 0; for (let i = 0; i < qty; i += 1) { units += hoseBibbs === 0 ? 2.5 : 1; hoseBibbs += 1; } }
        if (!f.noWater) {
          allWsfu += units;
          if (f.hotOnly) gHot += units;
          else if (f.hot) { gCold += units * 0.75; gHot += units * 0.75; } else gCold += units;
        }
      }
      // Drain, waste and vent at the fixture
      if (rough && !f.noDrain) {
        for (const [k, q] of f.dwv) dwv.add(k, q * qty);
        dwv.add(`dwv.pipe.${f.arm}`, f.armFt * qty);
        dwv.add(`dwv.pipe.${f.vent}`, f.ventFt * qty);
        dwv.add(f.arm === '3' || f.arm === '4' ? 'sup.hanger.large' : 'sup.hanger.small', Math.ceil((f.armFt * qty) / 4));
      }
      if (rough) dwv.work(f.hours.dwv * qty);
      // Water at the fixture
      if (rough && !f.noWater) {
        for (const [k, q] of f.water) water.add(k, q * qty);
        if (f.stubFt) water.add(`w.pipe.${f.stubSize || '1/2'}`, f.stubFt * (f.hot && !f.hotOnly ? 2 : 1) * qty);
      }
      if (rough) water.work(f.hours.water * qty);
      // Trim. "Faucet only" is the stops, supplies and faucet: the sink, its
      // strainers and its trap belong to whoever set the sink.
      if (finish) {
        for (const [k, q] of f.trim) if (!faucetOnly || /^fin\.(stop|escutcheon|supply)/.test(k)) trim.add(k, q * qty);
        trim.work((faucetOnly ? 1.25 : f.hours.trim) * qty);
        const tKey = faucetOnly ? `${type}:faucet` : type;
        trimCounts.set(tKey, (trimCounts.get(tKey) || 0) + qty);
      }
      if (rough && f.valve) needsValve += qty;
      const extraOutlet = /hand\s?held|hand shower|body spray|second head|rain ?head/.test(note);
      if (extraOutlet && rough) { water.add('w.dropear', qty); water.add('w.e90.1/2', 2 * qty); water.work(0.5 * qty); }
      if (extraOutlet && finish) trim.work(0.5 * qty);
      if (finish && !faucetOnly && /double|two bowl|2 bowl/.test(note) && (type === 'kitchen_sink' || type === 'laundry_sink')) { trim.add('fin.strainer', qty); trim.add('fin.contwaste', qty); trim.work(0.25 * qty); }
    }

    // The branch that carries this group to the main or to the tie-in
    const dSize = drainSize(gDfu, gWc);
    const vSize = ventSize(gDfu, gWc);
    const floorsUp = Math.max(0, Math.round(n(g.floor) || 1) - 1);
    const drainFt = n(g.drain_run_ft) + (gDfu > 0 ? floorsUp * 10 : 0);
    const ventFt = gDfu > 0 ? (n(g.vent_run_ft) || defaultVent(stories, g.floor)) : 0;
    if (gDfu > 0 && drainFt > 0) {
      dwv.add(`dwv.pipe.${dSize}`, drainFt);
      dwv.add(`dwv.c.${dSize}`, Math.ceil(drainFt / 10));
      dwv.add(`dwv.e45.${dSize}`, Math.ceil(drainFt / 10) * 2);
      dwv.add(dSize === '3' || dSize === '4' ? 'sup.hanger.large' : 'sup.hanger.small', Math.ceil(drainFt / 4));
      dwv.work(drainFt * RUN_HOURS.dwv[dSize] * access.factor);
    }
    if (ventFt > 0) {
      dwv.add(`dwv.pipe.${vSize}`, ventFt);
      dwv.add(`dwv.c.${vSize}`, Math.ceil(ventFt / 10));
      dwv.add(`dwv.e90.${vSize}`, Math.ceil(ventFt / 10));
      dwv.add('sup.hanger.small', Math.ceil(ventFt / 5));
      dwv.work(ventFt * RUN_HOURS.vent * access.factor);
    }
    if (gDfu > 0) {
      if (g.tie_in_drain) { dwv.add(`tr.fernco.${dSize}`, 2); dwv.add(`dwv.wye.${dSize}`, 1); dwv.work(FIXED_HOURS.tieInDrain * access.factor); } else dwv.add(dSize === '3' ? 'dwv.combo.3' : `dwv.wye.${dSize}`, 1);
      if (g.tie_in_vent) { dwv.add(`tr.fernco.${vSize === '3' ? '3' : vSize}`, 1); dwv.add(`dwv.st.${vSize}`, 1); dwv.work(FIXED_HOURS.tieInVent * access.factor); } else { dwv.add('sup.roofjack', 1); dwv.work(FIXED_HOURS.ventThroughRoof); }
    }
    const waterFt = n(g.water_run_ft) + (gCold + gHot > 0 ? floorsUp * 10 : 0);
    const coldSize = waterSize(gCold, waterFt + 30);
    const hotSize = waterSize(gHot, waterFt + 30);
    for (const [size, load] of [[coldSize, gCold], [hotSize, gHot]]) {
      if (!(load > 0) || !(waterFt > 0)) continue;
      water.add(`w.pipe.${size}`, waterFt);
      water.add(`w.c.${size}`, Math.ceil(waterFt / 10));
      water.add(`w.e90.${size}`, Math.ceil(waterFt / 10) * 2);
      water.add(`sup.clamp.${size}`, Math.ceil(waterFt / 6));
      water.work(waterFt * RUN_HOURS.water[size] * access.factor);
      if (size !== '1/2') water.add(`w.red.${size === '1' ? '1x3/4' : '3/4x1/2'}`, 2);
      if (g.tie_in_water) water.add(`w.tee.${size}`, 1);
    }
    if (g.tie_in_water && gCold + gHot > 0) water.work(FIXED_HOURS.tieInWater * access.factor);

    totalDfu += gDfu; totalWc += gWc; coldWsfu += gCold; hotWsfu += gHot;
    groupsOut.push({ name: g.name || 'Area', floor: n(g.floor) || 1, fixtures: names, dfu: gDfu, wsfu: round2(gCold + gHot), drain: gDfu > 0 ? dSize : '', vent: gDfu > 0 ? vSize : '', cold: gCold > 0 ? coldSize : '', hot: gHot > 0 ? hotSize : '', drain_ft: drainFt, vent_ft: ventFt, water_ft: waterFt, tie_in_drain: g.tie_in_drain || '', tie_in_vent: g.tie_in_vent || '', tie_in_water: g.tie_in_water || '' });
  }

  // Building mains (new construction)
  const m = job?.mains || {};
  const mainDrain = drainSize(totalDfu, totalWc) === '4' ? '4' : totalWc > 0 ? '3' : drainSize(totalDfu, 0);
  const developedFt = n(m.water_service_ft) + n(m.trunk_ft) + 20;
  const mainWater = waterSize(allWsfu, developedFt);
  const drainMainFt = n(m.building_drain_ft) + n(m.sewer_ft);
  if (drainMainFt > 0 && totalDfu > 0) {
    dwv.add(`dwv.pipe.${mainDrain}`, drainMainFt);
    dwv.add(`dwv.c.${mainDrain}`, Math.ceil(drainMainFt / 10));
    dwv.add(`dwv.e45.${mainDrain}`, Math.ceil(drainMainFt / 15) * 2);
    dwv.add(`dwv.ls90.${mainDrain}`, 1);
    // A cleanout where the drain leaves the building and one each 100 ft after.
    const cleanouts = 1 + Math.floor(drainMainFt / 100);
    dwv.add(mainDrain === '4' ? 'dwv.cotee.4' : mainDrain === '3' ? 'dwv.cotee.3' : `dwv.wye.${mainDrain}`, 1);
    dwv.add(`dwv.coa.${mainDrain}`, cleanouts); dwv.add(`dwv.plug.${mainDrain}`, cleanouts);
    dwv.add(mainDrain === '2' || mainDrain === '1-1/2' ? 'sup.hanger.small' : 'sup.hanger.large', Math.ceil(n(m.building_drain_ft) / 4));
    dwv.add(`test.cap.${mainDrain}`, 2);
    dwv.work(drainMainFt * RUN_HOURS.dwv[mainDrain] * access.factor + cleanouts * FIXED_HOURS.mainsCleanout);
  }
  const serviceFt = n(m.water_service_ft); const trunkFt = n(m.trunk_ft);
  if (serviceFt > 0) {
    water.add(`w.pipe.${mainWater}`, serviceFt);
    water.add(`w.c.${mainWater}`, Math.ceil(serviceFt / 10));
    water.add(`w.e90.${mainWater}`, 4);
    water.add(`w.valve.${mainWater === '1-1/4' ? '1' : mainWater}`, 1);
    water.work(serviceFt * RUN_HOURS.water[mainWater]);
    if (m.prv) { water.add(`rough.prv.${mainWater === '3/4' || mainWater === '1/2' ? '3/4' : '1'}`, 1); water.add(`w.fpt.${mainWater === '1/2' ? '3/4' : mainWater}`, 2); water.work(FIXED_HOURS.prv); }
  }
  if (trunkFt > 0) {
    const hotTrunk = waterSize(hotWsfu, trunkFt + 20);
    for (const size of [mainWater, hotTrunk]) {
      water.add(`w.pipe.${size}`, trunkFt);
      water.add(`w.c.${size}`, Math.ceil(trunkFt / 10));
      water.add(`w.e90.${size}`, Math.ceil(trunkFt / 10) * 2);
      water.add(`w.tee.${size}`, groupsOut.filter((g) => g.wsfu > 0).length);
      water.add(`sup.clamp.${size}`, Math.ceil(trunkFt / 6));
      water.work(trunkFt * RUN_HOURS.water[size] * access.factor);
    }
  }

  // Gas
  const gasRuns = (Array.isArray(job?.gas_runs) ? job.gas_runs : []).filter((r) => n(r.run_ft) > 0);
  let gasPipeCost = 0;
  if (gasRuns.length) {
    const longest = Math.max(...gasRuns.map((r) => n(r.run_ft)));
    for (const r of gasRuns) {
      const kbtu = n(r.kbtu);
      // Sized by the longest run, the way the table is used; the appliance's
      // own load because the model does not know which runs share a trunk.
      const size = gasSize(kbtu || 60, longest);
      gas.add(`gas.pipe.${size}`, n(r.run_ft));
      gas.add(`gas.valve.${size === '1-1/4' ? '1' : size}`, 1);
      gas.add('gas.conn', 1); gas.add('gas.dripleg', 1);
      gas.work(n(r.run_ft) * RUN_HOURS.gas[size] * access.factor + FIXED_HOURS.gasStub);
      gasPipeCost += n(r.run_ft) * partInfo(`gas.pipe.${size}`).list;
      if (!kbtu) flags.push(`${r.appliance || 'A gas appliance'} has no BTU rating; sized as 60,000 BTU.`);
    }
    gas.work(FIXED_HOURS.gasTest + FIXED_HOURS.gasMeter);
    flags.push('Gas is priced per job. Check the pipe sizes against the appliance ratings and the meter before this goes out.');
  }

  // Phase overhead: layout, pressure test, start-up
  if (dwv.hours > 0) dwv.work(FIXED_HOURS.dwvLayoutAndTest);
  if (water.hours > 0) water.work(FIXED_HOURS.waterLayoutAndTest);
  if (trim.hours > 0) trim.work(FIXED_HOURS.trimStartup);

  // ---- cost and price each phase ------------------------------------------
  const price = (phase, extra = {}) => {
    const lines = [];
    let cost = 0; let sell = 0; let est = false;
    const push = (key, qty, info, unitCost, isEst) => {
      const ext = round2(qty * unitCost);
      cost += ext;
      // The small-part markup goes by the line, not the unit: 110 ft of
      // copper at $4 a foot is a $440 line, not a small part.
      sell += ext * (ext < set.small_under ? set.markup_small : set.markup);
      if (isEst) est = true;
      lines.push({ key, item_no: isEst ? '' : info.item_no, name: info.name, qty, unit: info.unit, cost: round2(unitCost), ext, est: isEst });
    };
    for (const [key, raw] of phase.parts) {
      const info = partInfo(key, mat);
      // Pipe: add waste, then round up to whole sticks.
      const qty = info.unit === 'ft' ? ceilTo(raw * (1 + set.waste), STICK) : Math.ceil(raw);
      const known = info.item_no && costs[info.item_no] > 0;
      push(key, qty, info, known ? Number(costs[info.item_no]) : info.list, !known);
    }
    if (extra.gasFittings) push('gas.fittings', 1, partInfo('gas.fittings'), round2(extra.gasFittings), true);
    if (cost > 0 && phase.key !== 'gas') push('misc.consumables', 1, partInfo('misc.consumables'), round2(Math.max(15, cost * set.consumables_pct)), true);
    lines.sort((a, b) => b.ext - a.ext);
    const hours = Math.ceil(phase.hours * 4) / 4;
    const laborSell = hours * set.rate;
    const raw = laborSell + sell;
    const total = raw > 0 ? Math.max(set.minimum, raw >= 1000 ? ceilTo(raw, 25) : ceilTo(raw, 5)) : 0;
    return { key: phase.key, hours, parts: lines, material_cost: round2(cost), material_sell: Math.round(sell), labor_sell: Math.round(laborSell), price: total, has_estimates: est };
  };

  const phases = [];
  if (dwv.hours > 0) phases.push(price(dwv));
  if (water.hours > 0) phases.push(price(water));
  if (gas.hours > 0) phases.push(price(gas, { gasFittings: gasPipeCost * 0.35 }));
  if (trim.hours > 0) phases.push(price(trim));

  // ---- what to tell Jake ----------------------------------------------------
  const assumptions = [...(Array.isArray(job?.assumptions) ? job.assumptions : [])];
  const clarifications = [...(Array.isArray(job?.clarifications) ? job.clarifications : [])];
  if (unknown.length) flags.push(`Not priced, no template for: ${unknown.join(', ')}.`);
  if (needsValve) assumptions.push(`${needsValve} tub or shower valve rough-in ${needsValve === 1 ? 'body' : 'bodies'} supplied with the fixture trim by others; not in the material list.`);
  if (fixtureCount) assumptions.push('Fixtures, faucets and trim are supplied by others unless a line says otherwise.');
  if (mat.water === 'pex') flags.push('PEX costs are placeholders: there is no PEX in your Ferguson history to price from.');
  if (isNew && !(drainMainFt > 0)) clarifications.push('No building drain or sewer length was given, so the main waste line outside the wet areas is not in this price.');
  if (isNew && !(serviceFt > 0)) clarifications.push('No water service length was given, so the line from the meter is not in this price.');
  for (const g of groupsOut) {
    if (g.dfu > 0 && !(g.drain_ft > 0)) flags.push(`${g.name}: no drain run length, so only the fixture rough-in is counted.`);
    if (g.wsfu > 0 && !(g.water_ft > 0)) flags.push(`${g.name}: no water run length, so only the fixture stub-outs are counted.`);
  }
  const estParts = phases.flatMap((p) => p.parts.filter((x) => x.est && x.unit !== 'lot'));
  if (estParts.length) flags.push(`${estParts.length} part ${estParts.length === 1 ? 'cost is' : 'costs are'} estimated (not in your Ferguson history). They are marked in the list.`);

  const lines = buildLines({ job, isNew, mat, access, groupsOut, phases, trimCounts, gasRuns, m, mainDrain, mainWater, drainMainFt, serviceFt });
  const total = phases.reduce((s, p) => s + p.price, 0);

  return {
    summary: {
      name: job?.name || '', job_type: job?.job_type || 'addition', fixtures: fixtureCount, dfu: totalDfu, wsfu: round2(allWsfu),
      building_drain: totalDfu > 0 ? mainDrain : '', water_main: allWsfu > 0 ? mainWater : '', water_main_basis: allWsfu > 0 ? `${round2(allWsfu)} fixture units over ${Math.round(developedFt)} ft at 46 to 60 psi` : '',
      hours: round2(phases.reduce((s, p) => s + p.hours, 0)), material_cost: round2(phases.reduce((s, p) => s + p.material_cost, 0)),
      total, per_fixture: fixtureCount ? Math.round(total / fixtureCount) : 0, access: access.label, dwv_material: mat.dwv, water_material: mat.water,
    },
    groups: groupsOut, phases, lines, flags, assumptions, clarifications,
  };
}

function defaultVent(stories, floor) {
  return 12 + Math.max(0, stories - (Math.round(n(floor)) || 1)) * 10;
}

// ---- the estimate lines, written the way Jake writes them -------------------
const PHASE_TITLE = {
  new: { dwv: 'Main Waste System Rough-In', water: 'Water Delivery System Rough-In', gas: 'Gas System Rough-In', trim: 'Finish Trim Installation' },
  other: { dwv: 'Drain Rough-In', water: 'Water Line Rough-In', gas: 'Gas Line Rough-In', trim: 'Finish Trim Installation' },
};

function fixtureWords(groups, filter) {
  const counts = new Map();
  for (const g of groups) for (const f of g.fixtures) if (f.rough && filter(FIXTURES[f.type])) counts.set(f.type, (counts.get(f.type) || 0) + f.qty);
  return [...counts].map(([type, qty]) => (qty === 1 ? FIXTURES[type].label : `${countWord(qty)} ${plural(FIXTURES[type].label, qty)}`));
}

function areaName(groups) {
  const names = [...new Set(groups.map((g) => g.name).filter(Boolean))];
  if (!names.length || names.length > 3) return '';
  return listOf(names);
}

function buildLines({ isNew, mat, groupsOut, phases, trimCounts, gasRuns, m, mainDrain, mainWater, drainMainFt, serviceFt }) {
  const titles = isNew ? PHASE_TITLE.new : PHASE_TITLE.other;
  const title = (key) => {
    if (isNew || key === 'trim' || key === 'gas') return titles[key];
    const area = areaName(groupsOut.filter((g) => (key === 'dwv' ? g.dfu > 0 : g.wsfu > 0)));
    return area ? `${area} ${titles[key]}` : titles[key];
  };
  const dwvWord = mat.dwv === 'abs' ? 'ABS' : 'PVC';
  const waterWord = mat.water === 'pex' ? 'PEX piping and fittings' : 'Type L copper piping and press fittings';
  const out = [];
  for (const p of phases) {
    const b = [];
    if (p.key === 'dwv') {
      b.push(`Rough-in drain, waste, and vent for ${listOf(fixtureWords(groupsOut, (f) => !f.noDrain))}`);
      if (drainMainFt > 0) b.push(`Install ${mainDrain}” building drain, approx. ${Math.round(drainMainFt)} feet, with a two-way cleanout where it leaves the building`);
      for (const g of groupsOut) {
        if (g.tie_in_drain) b.push(`Tie ${groupsOut.length > 1 ? `${g.name} drains` : 'drains'} into ${g.tie_in_drain}${g.drain_ft ? ` approx. ${Math.round(g.drain_ft)} feet away` : ''}`);
        if (g.tie_in_vent) b.push(`Tie ${groupsOut.length > 1 ? `${g.name} venting` : 'all required venting'} into ${g.tie_in_vent}`);
      }
      if (groupsOut.some((g) => g.dfu > 0 && !g.tie_in_vent)) b.push('Run vents through the roof');
      b.push(`Includes all ${dwvWord} piping, fittings, hangers, cement, and testing`);
      b.push('Excludes trenching, concrete cutting and patching, roofing, drywall repair, and permit fees');
    } else if (p.key === 'water') {
      b.push(`Rough-in hot and cold water for ${listOf(fixtureWords(groupsOut, (f) => !f.noWater && f.label !== 'water heater' && f.label !== 'dishwasher'))}`);
      if (serviceFt > 0) b.push(`Install ${mainWater}” water service from the meter, approx. ${Math.round(serviceFt)} feet, with a main shutoff valve${m.prv ? ' and pressure reducing valve' : ''}`);
      if (groupsOut.some((g) => g.fixtures.some((f) => f.type === 'water_heater' && f.rough))) b.push('Rough-in water heater connections with shutoff valve and thermal expansion tank');
      for (const g of groupsOut) if (g.tie_in_water) b.push(`Tie ${groupsOut.length > 1 ? `${g.name} lines` : 'new lines'} into ${g.tie_in_water}${g.water_ft ? ` approx. ${Math.round(g.water_ft)} feet away` : ''}`);
      b.push(`Includes ${waterWord}, supports, and pressure testing`);
      b.push('Excludes fixture trim, angle stops, drywall repair, and finish trim');
    } else if (p.key === 'gas') {
      b.push(`Install gas piping from the meter to ${listOf(gasRuns.map((r) => String(r.appliance || 'appliance').toLowerCase()))}`);
      b.push('Install a shutoff valve and drip leg at each appliance');
      b.push('Pressure test the system and check every joint for leaks');
      b.push('Excludes trenching, appliance installation, and utility company fees');
    } else {
      b.push('Install angle stops and P-traps for applicable fixtures');
      for (const [tKey, qty] of trimCounts) {
        const [type, faucet] = tKey.split(':');
        const f = FIXTURES[type];
        const text = faucet ? `${f.faucetOnly} only (sink installed by others)` : f.trimLine;
        if (!f.hours.trim || !text || type === 'hose_bibb') continue;
        b.push(qty === 1 ? text : `${text} (${qty})`);
      }
      b.push('Test all fixtures for proper operation and leaks');
      b.push('Fixtures, faucets, and trim supplied by others');
    }
    out.push({ phase: p.key, name: title(p.key), desc: `Job Summary\n${b.map((x) => `• ${x}`).join('\n')}`, qty: 1, price: p.price });
  }
  return out;
}

// One buying list across phases, for the supply house: same part added up,
// grouped by the trip it belongs to (rough, then trim).
export function orderList(result) {
  const trips = { rough: new Map(), trim: new Map() };
  for (const p of result?.phases || []) {
    const trip = p.key === 'trim' ? trips.trim : trips.rough;
    for (const x of p.parts) {
      if (x.unit === 'lot') continue;
      const id = x.item_no || x.name;
      const cur = trip.get(id);
      if (cur) { cur.qty += x.qty; cur.ext = round2(cur.ext + x.ext); } else trip.set(id, { ...x });
    }
  }
  const sorted = (mp) => [...mp.values()].sort((a, b) => (a.est === b.est ? a.name.localeCompare(b.name) : a.est ? 1 : -1));
  return { rough: sorted(trips.rough), trim: sorted(trips.trim) };
}

export function orderListText(result) {
  const o = orderList(result);
  const block = (label, rows) => (rows.length ? `${label}\n${rows.map((r) => `${r.qty} ${r.unit === 'ft' ? 'ft' : 'x'}  ${r.item_no ? `${r.item_no}  ` : ''}${r.name}`).join('\n')}` : '');
  return [block('ROUGH-IN', o.rough), block('TRIM', o.trim)].filter(Boolean).join('\n\n');
}
