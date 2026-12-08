// Takeoff data: the fixture templates, the parts catalog and the job schema
// the takeoff engine (takeoff-engine.js) and the plan reader (takeoff-agent.js)
// share. Pure: no imports, so the browser bundle and the server both use it.
//
// Three rules for anything added here:
// 1. A cost in this file is a round placeholder, never Jake's real cost. His
//    Ferguson costs come from `ferguson_order_history` at run time (this file
//    ships in the browser bundle, and what he pays is not public).
// 2. An item number is a CANDIDATE. The engine prints it only when it is in
//    his purchase history; otherwise the part shows with no number, flagged
//    as estimated. Never treat a number here as proof Ferguson stocks it.
// 3. Labor hours are fitted to his own paid jobs (INV0700, 2025-12: bath and
//    laundry addition under a raised house). Change them when a real bid
//    shows they are off, and say which job in the commit.

// Ferguson's size letter, used across their copper, press and DWV numbers.
export const SIZE_CODE = { '1/2': 'D', '3/4': 'F', '1': 'G', '1-1/4': 'H', '1-1/2': 'J', '2': 'K', '3': 'M', '4': 'P' };

const DWV_SIZES = ['1-1/2', '2', '3', '4'];
// family: [Ferguson code, label, placeholder cost at 1-1/2, 2, 3, 4]
const DWV_FAMILY = {
  c: ['C', 'Coupling', [1, 1, 4, 6]],
  e90: ['9', '90° Elbow', [2, 3, 7, 14]],
  ls90: ['LS9', '90° Long Turn Elbow', [4, 4, 10, 18]],
  e45: ['4', '45° Elbow', [2, 2, 7, 12]],
  st: ['ST', 'Sanitary Tee', [3, 4, 11, 20]],
  combo: ['COMB', 'Combination Wye', [7, 9, 19, 30]],
  wye: ['Y', 'Wye', [5, 7, 13, 25]],
  trap: ['PT', 'P-Trap', [5, 7, 25, 40]],
  plug: ['COP', 'Cleanout Plug', [1, 2, 3, 4]],
  coa: ['FCOA', 'Fitting Cleanout Adapter', [3, 4, 7, 11]],
};
const DWV_PIPE_FT = [1.2, 1.5, 3, 4.2];
// Reducing and one-off DWV fittings: key -> [code after the PDWV/ADWV prefix, label, placeholder cost]
const DWV_ODD = {
  'st.2x1-1/2': ['STKKJ', '2 x 1-1/2 in. Sanitary Tee', 4],
  'bush.2x1-1/2': ['FBKJ', '2 x 1-1/2 in. Bushing', 1.5],
  'combo.3x2': ['COMBMMK', '3 x 2 in. Combination Wye', 13],
  'wye.3x2': ['YMMK', '3 x 2 in. Wye', 10],
  'st.3x2': ['STMMK', '3 x 2 in. Sanitary Tee', 8],
  'wye.4x2': ['YPPK', '4 x 2 in. Wye', 15],
  'red.4x3': ['RPM', '4 x 3 in. Reducing Coupling', 11],
  flange: ['CFPM', '4 x 3 in. Closet Flange', 7],
  'cotee.4': ['COTP', '4 in. 2-Way Cleanout Tee', 33],
  'cotee.3': ['2WCTM', '3 in. 2-Way Cleanout Tee', 26],
  'ta.1-1/2': ['MTAPNJ', '1-1/2 in. Male Trap Adapter', 3],
};

const CU_SIZES = ['1/2', '3/4', '1', '1-1/4'];
const CU_PIPE_FT = [4, 6.5, 8, 12];
// family: [FNW press code, label, placeholder cost at 1/2, 3/4, 1, 1-1/4]
const PRESS_FAMILY = {
  e90: ['5V1276', 'Copper Press 90° Elbow', [3.5, 5.5, 10.5, 16]],
  c: ['5V0276', 'Copper Press Coupling', [3, 4.5, 9, 13]],
  tee: ['5V3276', 'Copper Press Tee', [5, 9, 16, 24]],
  e45: ['5V1476', 'Copper Press 45° Elbow', [4, 6, 11, 17]],
  fpt: ['5V0176', 'Copper Press x FPT Adapter', [5, 8, 14, 22]],
  mpt: ['5V0076', 'Copper Press x MPT Adapter', [4, 7, 12, 20]],
  cap: ['5V5376', 'Copper Press Cap', [6, 8, 12, 18]],
};
const PEX_PIPE_FT = [0.6, 1.1, 2, 3.2];
const PEX_FIT = { e90: [3, 5, 9, 14], c: [2.5, 4, 7, 11], tee: [4, 7, 12, 18], e45: [3, 5, 9, 14], fpt: [6, 9, 14, 20], mpt: [5, 8, 13, 19], cap: [2, 3, 5, 8] };

const GAS_SIZES = ['1/2', '3/4', '1', '1-1/4'];
const GAS_PIPE_FT = [2.5, 3.2, 4.8, 6.5];

// One-off parts: key -> [candidate item number, name, placeholder cost, unit]
const FIXED = {
  'press.dropear': ['FNW5V2076D', '1/2 in. Copper Press x FPT Drop Ear 90° Elbow', 16],
  'press.red.3/4x1/2': ['FNW5V0476FD', '3/4 x 1/2 in. Copper Press Reducer', 3.5],
  'press.red.1x3/4': ['V78152', '1 x 3/4 in. Copper Press Reducing Coupling', 17],
  'press.valve.1/2': ['FNWX432D', '1/2 in. Brass Full Port Press Ball Valve', 28],
  'press.valve.3/4': ['FNWX432F', '3/4 in. Brass Full Port Press Ball Valve', 36],
  'press.valve.1': ['FNWX432G', '1 in. Brass Full Port Press Ball Valve', 51],
  'pex.dropear': ['', '1/2 in. PEX x FPT Drop Ear 90° Elbow', 9],
  'pex.valve.1/2': ['', '1/2 in. PEX Ball Valve', 18],
  'pex.valve.3/4': ['', '3/4 in. PEX Ball Valve', 26],
  'pex.valve.1': ['', '1 in. PEX Ball Valve', 40],
  'sup.clamp.1/2': ['PF34250', '1/2 in. Insulating Pipe Clamp', 0.4],
  'sup.clamp.3/4': ['PF34251', '3/4 in. Insulating Pipe Clamp', 0.4],
  'sup.clamp.1': ['', '1 in. Insulating Pipe Clamp', 0.7],
  'sup.clamp.1-1/4': ['', '1-1/4 in. Insulating Pipe Clamp', 0.9],
  'sup.hanger.small': ['', '1-1/2 to 2 in. DWV Pipe Hanger', 1.2],
  'sup.hanger.large': ['', '3 to 4 in. DWV Pipe Hanger', 2.5],
  'sup.studguard': ['PF530JM', '3 x 1-1/2 in. Steel Stud Guard', 0.3],
  'sup.bracket': ['PFCB20D', '20 in. Copper Bonded Pipe Support Bracket', 6.5],
  'sup.roofjack': ['', 'Roof Flashing for Vent Through Roof', 14],
  'tr.fernco.1-1/2': ['F1056150', '1-1/2 in. Flexible Coupling', 4.5],
  'tr.fernco.2': ['F105622', '2 in. Flexible Coupling with Stainless Band', 4.5],
  'tr.fernco.3': ['F105633', '3 in. Flexible Coupling with Stainless Band', 8],
  'tr.fernco.4': ['F105644', '4 in. Flexible Coupling with Stainless Band', 10],
  'test.cap.1-1/2': ['PFETCJ', '1-1/2 in. Rubber Test Cap', 3],
  'test.cap.2': ['PFETCK', '2 in. Rubber Test Cap', 3],
  'test.cap.3': ['PFETCM', '3 in. Rubber Test Cap', 4],
  'test.cap.4': ['PFETCP', '4 in. Rubber Test Cap', 5],
  'rough.tubwaste': ['', 'Tub Waste and Overflow', 45],
  'rough.showerdrain': ['O42264', '2 in. Shower Drain with Strainer', 15],
  'rough.floordrain': ['', '2 in. Floor Drain', 35],
  'rough.trapprimer': ['PFTPR500', 'Trap Primer Valve', 70],
  'rough.washerbox': ['O37609', 'Washing Machine Supply Box with Valves', 65],
  'rough.icebox': ['', 'Ice Maker Outlet Box with Valve', 30],
  'rough.hosebibb': ['', '1/2 in. Frost-Free Not Required Hose Bibb with Vacuum Breaker', 18],
  'rough.prv.3/4': ['WLFN45BM1DUF', '3/4 in. Pressure Reducing Valve', 225],
  'rough.prv.1': ['', '1 in. Pressure Reducing Valve', 290],
  'rough.extank': ['PFXT5I', '2.1 gal. Thermal Expansion Tank', 55],
  'fin.stop': ['BKTCR19XC', '1/2 x 3/8 in. Compression Angle Stop', 11.5],
  'fin.stop.dual': ['', '1/2 x 3/8 x 3/8 in. Dual Outlet Angle Stop', 19],
  'fin.escutcheon': ['B649', '5/8 in. Shallow Box Escutcheon', 1],
  'fin.supply.lav': ['PFX146324', '3/8 Comp x 1/2 FIP x 20 in. Braided Sink Supply', 7],
  'fin.supply.wc': ['PFX146473', '3/8 Comp x 7/8 x 16 in. Braided Toilet Supply', 6.5],
  'fin.supply.dw': ['', '3/8 Comp x 3/8 Comp x 60 in. Braided Dishwasher Supply', 14],
  'fin.wax': ['PFWRWHXWWB', 'Wax Ring with Horn and Bolt Kit', 8.5],
  'fin.trap.lav': ['PFPTP101', '1-1/4 x 1-1/2 in. Tubular P-Trap', 2.5],
  'fin.trap.sink': ['', '1-1/2 in. Tubular P-Trap', 4],
  'fin.strainer': ['PF1435SS', 'Basket Strainer', 14],
  'fin.tailpiece': ['PFTPP201', '1-1/2 x 16 in. Flanged Tailpiece', 1.6],
  'fin.tailpiece.dw': ['PFTPP402', '1-1/2 x 8 in. Tailpiece with Dishwasher Branch', 1.3],
  'fin.contwaste': ['', '1-1/2 in. Continuous Waste for Double Bowl', 9],
  'fin.whconn': ['BWB0018N', '3/4 x 18 in. Water Heater Connector', 13],
  'fin.whpan': ['', 'Water Heater Drain Pan', 25],
  'fin.whstrap': ['', 'Water Heater Seismic Strap Kit', 30],
  'gas.valve.1/2': ['', '1/2 in. Gas Ball Valve', 14],
  'gas.valve.3/4': ['', '3/4 in. Gas Ball Valve', 18],
  'gas.valve.1': ['', '1 in. Gas Ball Valve', 28],
  'gas.conn': ['JG72316', '1/2 x 36 in. Stainless Gas Connector', 15.5],
  'gas.dripleg': ['', 'Drip Leg (Tee, Nipple and Cap)', 9],
};

// Resolve a part key to { item_no, name, list, unit }. `mat` picks the pipe
// material: { dwv: 'pvc' | 'abs', water: 'copper_press' | 'pex' }.
export function partInfo(key, mat = {}) {
  const [group, fam, size] = splitKey(key);
  if (group === 'dwv') {
    const abs = mat.dwv === 'abs';
    const word = abs ? 'ABS' : 'PVC';
    const prefix = abs ? 'ADWV' : 'PDWV';
    if (fam === 'pipe') {
      const i = DWV_SIZES.indexOf(size);
      return { item_no: `${abs ? 'AP40FCP' : 'P40FCP'}${SIZE_CODE[size]}10`, name: `${size} in. ${word} DWV Pipe`, list: DWV_PIPE_FT[i] * (abs ? 1.2 : 1), unit: 'ft' };
    }
    const oddKey = size ? `${fam}.${size}` : fam;
    if (DWV_ODD[oddKey]) {
      const [code, label, list] = DWV_ODD[oddKey];
      return { item_no: prefix + code, name: `${label.replace(' in. ', ` in. ${word} DWV `)}`, list, unit: 'ea' };
    }
    const f = DWV_FAMILY[fam];
    const i = DWV_SIZES.indexOf(size);
    if (f && i >= 0) return { item_no: `${prefix}${f[0]}${SIZE_CODE[size]}`, name: `${size} in. ${word} DWV ${f[1]}`, list: f[2][i], unit: 'ea' };
  }
  if (group === 'w') {
    const pex = mat.water === 'pex';
    const i = CU_SIZES.indexOf(size);
    if (fam === 'pipe') {
      return pex
        ? { item_no: '', name: `${size} in. PEX-A Pipe`, list: PEX_PIPE_FT[i], unit: 'ft' }
        : { item_no: `LHARD${SIZE_CODE[size]}10`, name: `${size} in. Type L Hard Copper Tube`, list: CU_PIPE_FT[i], unit: 'ft' };
    }
    if (pex && PEX_FIT[fam] && i >= 0) return { item_no: '', name: `${size} in. PEX ${PRESS_FAMILY[fam][1].replace('Copper Press ', '')}`, list: PEX_FIT[fam][i], unit: 'ea' };
    const f = PRESS_FAMILY[fam];
    if (f && i >= 0) return { item_no: `FNW${f[0]}${SIZE_CODE[size]}`, name: `${size} in. ${f[1]}`, list: f[2][i], unit: 'ea' };
    // dropear, valve, reducers: the copper or PEX one-off of the same name
    const tail = `${fam}${size ? `.${size}` : ''}`;
    const fx = FIXED[`${pex ? 'pex' : 'press'}.${tail}`];
    if (fx) return { item_no: fx[0], name: fx[1], list: fx[2], unit: 'ea' };
    // A PEX job never borrows a press part's number or cost.
    const press = FIXED[`press.${tail}`];
    if (press) return { item_no: '', name: press[1].replace('Copper Press', 'PEX').replace('Press', 'PEX'), list: press[2] * 0.7, unit: 'ea' };
  }
  if (group === 'gas' && fam === 'pipe') {
    const i = GAS_SIZES.indexOf(size);
    return { item_no: '', name: `${size} in. Black Steel Gas Pipe`, list: GAS_PIPE_FT[i], unit: 'ft' };
  }
  if (group === 'gas' && fam === 'fittings') return { item_no: '', name: 'Black Steel Fittings, Hangers and Sealant (allowance)', list: 1, unit: 'lot' };
  if (group === 'misc' && fam === 'consumables') return { item_no: '', name: 'Consumables: cement, primer, sand cloth, screws, test plugs (allowance)', list: 1, unit: 'lot' };
  const fx = FIXED[key];
  if (fx) return { item_no: fx[0], name: fx[1], list: fx[2], unit: fx[3] || 'ea' };
  return { item_no: '', name: key, list: 0, unit: 'ea', unknown: true };
}

function splitKey(key) {
  const i = key.indexOf('.');
  const j = key.indexOf('.', i + 1);
  if (j < 0) return [key.slice(0, i), key.slice(i + 1), ''];
  return [key.slice(0, i), key.slice(i + 1, j), key.slice(j + 1)];
}

// Every candidate item number in the catalog, so the server can fetch Jake's
// last cost for all of them in one read.
export function catalogItemNumbers() {
  const out = new Set();
  const add = (p) => { if (p.item_no) out.add(p.item_no); };
  for (const dwv of ['pvc', 'abs']) {
    for (const s of DWV_SIZES) {
      add(partInfo(`dwv.pipe.${s}`, { dwv }));
      for (const f of Object.keys(DWV_FAMILY)) add(partInfo(`dwv.${f}.${s}`, { dwv }));
    }
    for (const k of Object.keys(DWV_ODD)) add(partInfo(`dwv.${k}`, { dwv }));
  }
  for (const s of CU_SIZES) {
    add(partInfo(`w.pipe.${s}`));
    for (const f of Object.keys(PRESS_FAMILY)) add(partInfo(`w.${f}.${s}`));
  }
  for (const k of Object.keys(FIXED)) add({ item_no: FIXED[k][0] });
  return [...out];
}

// ---------------------------------------------------------------------------
// Fixtures. dfu / wsfu / trap are the UPC fixture unit values (Tables 702.1
// and 610.3, private use). `hot` false means cold only. `arm` is the fixture
// drain size, `armFt` / `ventFt` / `stubFt` are the pipe a fixture takes on
// its own before it reaches the group's branch. Parts are [key, qty]; a key
// ending in `@` gets the fixture's arm size, `@v` its vent size.
// Hours are one plumber, by phase.
// ---------------------------------------------------------------------------
export const FIXTURES = {
  toilet: {
    label: 'toilet', dfu: 3, wsfu: 2.5, hot: false, wc: true, arm: '3', vent: '2', armFt: 4, ventFt: 10, stubFt: 4,
    dwv: [['dwv.flange', 1], ['dwv.ls90.3', 1], ['dwv.combo.3', 1], ['dwv.st.3x2', 1], ['dwv.e90.2', 2]],
    water: [['w.tee.1/2', 1], ['w.e90.1/2', 2], ['w.cap.1/2', 1], ['sup.clamp.1/2', 2]],
    trim: [['fin.stop', 1], ['fin.escutcheon', 1], ['fin.supply.wc', 1], ['fin.wax', 1]],
    hours: { dwv: 1, water: 0.5, trim: 1.25 }, trimLine: 'Install toilet',
  },
  lavatory: {
    label: 'vanity sink', dfu: 1, wsfu: 1, hot: true, arm: '1-1/2', vent: '1-1/2', armFt: 7, ventFt: 8, stubFt: 4,
    dwv: [['dwv.st.1-1/2', 1], ['dwv.ta.1-1/2', 1], ['dwv.ls90.1-1/2', 1], ['dwv.e90.1-1/2', 1], ['test.cap.1-1/2', 1], ['sup.studguard', 2]],
    water: [['w.tee.1/2', 2], ['w.e90.1/2', 4], ['w.cap.1/2', 2], ['sup.bracket', 1], ['sup.clamp.1/2', 4]],
    trim: [['fin.stop', 2], ['fin.escutcheon', 3], ['fin.supply.lav', 2], ['fin.trap.lav', 1]],
    hours: { dwv: 0.75, water: 0.5, trim: 2 }, trimLine: 'Install vanity sink and faucet', faucetOnly: 'Install vanity faucet',
  },
  tub_shower: {
    label: 'tub and shower', dfu: 2, wsfu: 4, hot: true, arm: '1-1/2', vent: '1-1/2', armFt: 5, ventFt: 8, stubFt: 7,
    dwv: [['dwv.trap.1-1/2', 1], ['dwv.st.2x1-1/2', 1], ['dwv.ls90.1-1/2', 1], ['dwv.e90.1-1/2', 1], ['rough.tubwaste', 1], ['test.cap.1-1/2', 1]],
    water: [['w.tee.1/2', 2], ['w.e90.1/2', 6], ['w.dropear', 2], ['sup.clamp.1/2', 4]],
    trim: [],
    hours: { dwv: 1.25, water: 1, trim: 1.25 }, trimLine: 'Install tub and shower trim', valve: true,
  },
  bathtub: {
    label: 'bathtub', dfu: 2, wsfu: 4, hot: true, arm: '1-1/2', vent: '1-1/2', armFt: 5, ventFt: 8, stubFt: 6,
    dwv: [['dwv.trap.1-1/2', 1], ['dwv.st.2x1-1/2', 1], ['dwv.ls90.1-1/2', 1], ['dwv.e90.1-1/2', 1], ['rough.tubwaste', 1], ['test.cap.1-1/2', 1]],
    water: [['w.tee.1/2', 2], ['w.e90.1/2', 5], ['w.dropear', 1], ['sup.clamp.1/2', 4]],
    trim: [],
    hours: { dwv: 1.25, water: 1, trim: 2.5 }, trimLine: 'Install bathtub connections and tub filler', valve: true,
  },
  shower: {
    label: 'shower', dfu: 2, wsfu: 2, hot: true, arm: '2', vent: '1-1/2', armFt: 5, ventFt: 8, stubFt: 6,
    dwv: [['dwv.trap.2', 1], ['dwv.st.2', 1], ['dwv.ls90.2', 1], ['dwv.bush.2x1-1/2', 1], ['dwv.e90.1-1/2', 1], ['rough.showerdrain', 1], ['test.cap.2', 1]],
    water: [['w.tee.1/2', 2], ['w.e90.1/2', 5], ['w.dropear', 1], ['sup.clamp.1/2', 4]],
    trim: [],
    hours: { dwv: 1, water: 1, trim: 1.25 }, trimLine: 'Install shower trim', valve: true,
  },
  kitchen_sink: {
    label: 'kitchen sink', dfu: 2, wsfu: 1.5, hot: true, arm: '2', vent: '1-1/2', armFt: 6, ventFt: 8, stubFt: 4,
    dwv: [['dwv.st.2x1-1/2', 1], ['dwv.ta.1-1/2', 1], ['dwv.ls90.2', 1], ['dwv.coa.2', 1], ['dwv.plug.2', 1], ['dwv.e90.1-1/2', 1], ['test.cap.1-1/2', 1], ['sup.studguard', 2]],
    water: [['w.tee.1/2', 2], ['w.e90.1/2', 4], ['w.cap.1/2', 2], ['sup.bracket', 1], ['sup.clamp.1/2', 4]],
    trim: [['fin.stop', 2], ['fin.escutcheon', 3], ['fin.supply.lav', 2], ['fin.trap.sink', 1], ['fin.strainer', 1], ['fin.tailpiece', 1]],
    hours: { dwv: 1.25, water: 0.5, trim: 2 }, trimLine: 'Install kitchen sink and faucet', faucetOnly: 'Install kitchen faucet',
  },
  dishwasher: {
    label: 'dishwasher', dfu: 0, wsfu: 1.5, hot: true, hotOnly: true, noDrain: true, stubFt: 0,
    dwv: [], water: [],
    trim: [['fin.stop.dual', 1], ['fin.supply.dw', 1], ['fin.tailpiece.dw', 1]],
    hours: { dwv: 0, water: 0, trim: 1 }, trimLine: 'Connect dishwasher',
  },
  disposal: {
    label: 'garbage disposal', dfu: 0, wsfu: 0, hot: false, noDrain: true, noWater: true, stubFt: 0,
    dwv: [], water: [], trim: [],
    hours: { dwv: 0, water: 0, trim: 0.75 }, trimLine: 'Connect garbage disposal',
  },
  washer: {
    label: 'washer box', dfu: 3, wsfu: 4, hot: true, arm: '2', vent: '1-1/2', armFt: 8, ventFt: 8, stubFt: 4,
    dwv: [['dwv.trap.2', 1], ['dwv.st.2', 1], ['dwv.ls90.2', 1], ['dwv.bush.2x1-1/2', 1], ['dwv.e90.1-1/2', 1], ['rough.washerbox', 1]],
    water: [['w.tee.1/2', 2], ['w.e90.1/2', 4], ['sup.clamp.1/2', 4]],
    trim: [],
    hours: { dwv: 0.75, water: 0.5, trim: 0.5 }, trimLine: 'Connect washer and trim out washer box',
  },
  laundry_sink: {
    label: 'laundry sink', dfu: 2, wsfu: 1.5, hot: true, arm: '2', vent: '1-1/2', armFt: 6, ventFt: 8, stubFt: 4,
    dwv: [['dwv.st.2x1-1/2', 1], ['dwv.ta.1-1/2', 1], ['dwv.ls90.2', 1], ['dwv.e90.1-1/2', 1], ['test.cap.1-1/2', 1]],
    water: [['w.tee.1/2', 2], ['w.e90.1/2', 4], ['w.cap.1/2', 2], ['sup.bracket', 1], ['sup.clamp.1/2', 4]],
    trim: [['fin.stop', 2], ['fin.escutcheon', 3], ['fin.supply.lav', 2], ['fin.trap.sink', 1]],
    hours: { dwv: 1, water: 0.5, trim: 1.5 }, trimLine: 'Install laundry sink and faucet', faucetOnly: 'Install laundry faucet',
  },
  bar_sink: {
    label: 'bar sink', dfu: 1, wsfu: 1, hot: true, arm: '1-1/2', vent: '1-1/2', armFt: 7, ventFt: 8, stubFt: 4,
    dwv: [['dwv.st.1-1/2', 1], ['dwv.ta.1-1/2', 1], ['dwv.ls90.1-1/2', 1], ['dwv.e90.1-1/2', 1], ['test.cap.1-1/2', 1]],
    water: [['w.tee.1/2', 2], ['w.e90.1/2', 4], ['w.cap.1/2', 2], ['sup.bracket', 1], ['sup.clamp.1/2', 4]],
    trim: [['fin.stop', 2], ['fin.escutcheon', 3], ['fin.supply.lav', 2], ['fin.trap.lav', 1]],
    hours: { dwv: 0.75, water: 0.5, trim: 1.5 }, trimLine: 'Install bar sink and faucet', faucetOnly: 'Install bar faucet',
  },
  floor_drain: {
    label: 'floor drain', dfu: 2, wsfu: 0, hot: false, noWater: true, arm: '2', vent: '1-1/2', armFt: 6, ventFt: 8, stubFt: 0,
    dwv: [['dwv.trap.2', 1], ['dwv.st.2', 1], ['dwv.bush.2x1-1/2', 1], ['rough.floordrain', 1]],
    water: [], trim: [],
    hours: { dwv: 1.25, water: 0, trim: 0.25 }, trimLine: 'Set floor drain strainer',
  },
  hose_bibb: {
    label: 'hose bibb', dfu: 0, wsfu: 2.5, hot: false, noDrain: true, stubFt: 10,
    dwv: [],
    water: [['w.tee.1/2', 1], ['w.e90.1/2', 2], ['w.dropear', 1], ['rough.hosebibb', 1], ['sup.clamp.1/2', 2]],
    trim: [],
    hours: { dwv: 0, water: 0.5, trim: 0.25 }, trimLine: 'Test hose bibbs',
  },
  ice_maker: {
    label: 'ice maker box', dfu: 0, wsfu: 0.5, hot: false, noDrain: true, stubFt: 10,
    dwv: [],
    water: [['w.tee.1/2', 1], ['w.e90.1/2', 2], ['rough.icebox', 1], ['sup.clamp.1/2', 2]],
    trim: [],
    hours: { dwv: 0, water: 0.5, trim: 0.25 }, trimLine: 'Connect refrigerator water line',
  },
  water_heater: {
    label: 'water heater', dfu: 0, wsfu: 0, hot: false, noDrain: true, stubFt: 12, stubSize: '3/4',
    dwv: [],
    water: [['w.valve.3/4', 1], ['w.e90.3/4', 4], ['w.tee.3/4', 1], ['w.fpt.3/4', 2], ['rough.extank', 1], ['sup.clamp.3/4', 4]],
    trim: [['fin.whconn', 2], ['fin.whpan', 1], ['fin.whstrap', 1]],
    hours: { dwv: 0, water: 1, trim: 3 }, trimLine: 'Set and connect water heater',
  },
};

// Aliases the plan reader or Jake's dictation might use.
export const FIXTURE_ALIAS = {
  wc: 'toilet', water_closet: 'toilet', lav: 'lavatory', vanity: 'lavatory', vanity_sink: 'lavatory', sink: 'lavatory',
  tub: 'bathtub', freestanding_tub: 'bathtub', tub_shower_combo: 'tub_shower', walk_in_shower: 'shower',
  clothes_washer: 'washer', washer_box: 'washer', washing_machine: 'washer', utility_sink: 'laundry_sink',
  hose_bib: 'hose_bibb', hosebibb: 'hose_bibb', refrigerator: 'ice_maker', fridge: 'ice_maker', garbage_disposal: 'disposal',
  heater: 'water_heater', tank_water_heater: 'water_heater', wet_bar: 'bar_sink',
};

// Labor that is not a fixture. Hours per foot of run, by pipe size class.
export const RUN_HOURS = {
  dwv: { '1-1/2': 0.04, '2': 0.04, '3': 0.05, '4': 0.06 },
  vent: 0.03,
  water: { '1/2': 0.04, '3/4': 0.04, '1': 0.05, '1-1/4': 0.06 },
  gas: { '1/2': 0.12, '3/4': 0.12, '1': 0.14, '1-1/4': 0.16 },
};
export const FIXED_HOURS = {
  dwvLayoutAndTest: 1.5, waterLayoutAndTest: 1, trimStartup: 1.75, gasTest: 1.5, gasMeter: 1, gasStub: 0.75,
  tieInDrain: 0.75, tieInVent: 0.75, tieInWater: 0.75, ventThroughRoof: 0.5, mainsCleanout: 0.5, prv: 1,
};
// How hard the pipe is to get to. 1.0 is the job the hours were fitted to.
export const ACCESS = {
  open_framing: { factor: 0.9, label: 'open framing' },
  crawlspace: { factor: 1, label: 'crawlspace under a raised house' },
  slab: { factor: 1, label: 'slab on grade, trench by others' },
  finished: { factor: 1.25, label: 'finished walls and ceilings' },
};

// Low-pressure natural gas, schedule 40 pipe, thousands of BTU per hour by
// developed length. The standard half-inch-water-column table; a check, not a
// stamped design.
export const GAS_TABLE = {
  lengths: [10, 20, 30, 40, 50, 60, 80, 100, 150],
  kbtu: { '1/2': [172, 118, 95, 81, 72, 65, 56, 50, 40], '3/4': [360, 247, 199, 170, 151, 137, 117, 104, 83], '1': [678, 466, 374, 320, 284, 257, 220, 195, 157], '1-1/4': [1390, 957, 768, 657, 583, 528, 452, 400, 322] },
};

// Fixture units a copper line carries at 46 to 60 psi, by developed length
// (UPC Table 610.4). Pick the column at or past the length, then the first
// size that carries the load.
export const WATER_TABLE = {
  lengths: [40, 60, 80, 100, 150, 200],
  units: { '1/2': [7, 7, 6, 5, 4, 3], '3/4': [20, 20, 19, 17, 14, 11], '1': [39, 39, 36, 33, 28, 23], '1-1/4': [78, 78, 76, 67, 52, 44] },
};

export const DEFAULT_SETTINGS = { rate: 285, markup: 1.5, markup_small: 2, small_under: 20, minimum: 225, waste: 0.1, consumables_pct: 0.04 };

// ---------------------------------------------------------------------------
// The job, as the plan reader writes it and the engine reads it. This is the
// JSON schema sent to the model as its output format, so every field is
// required and nothing else is allowed.
// ---------------------------------------------------------------------------
const num = { type: 'number' };
const str = { type: 'string' };
const strList = { type: 'array', items: str };
export const JOB_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'job_type', 'stories', 'sqft', 'access', 'dwv_material', 'water_material', 'groups', 'mains', 'gas_runs', 'sheets_read', 'clarifications', 'assumptions'],
  properties: {
    name: { ...str, description: 'Short job name, e.g. "Hunekai St bath and laundry addition".' },
    job_type: { type: 'string', enum: ['new_construction', 'addition', 'remodel'] },
    stories: num,
    sqft: { ...num, description: 'Conditioned floor area in square feet. 0 when unknown.' },
    access: { type: 'string', enum: Object.keys(ACCESS), description: 'How the pipe is reached for most of the job.' },
    dwv_material: { type: 'string', enum: ['pvc', 'abs'] },
    water_material: { type: 'string', enum: ['copper_press', 'pex'] },
    groups: {
      type: 'array',
      description: 'One entry per wet area: a bathroom, the kitchen, the laundry, an outdoor shower.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'floor', 'fixtures', 'drain_run_ft', 'vent_run_ft', 'water_run_ft', 'tie_in_drain', 'tie_in_vent', 'tie_in_water', 'source'],
        properties: {
          name: str,
          floor: { ...num, description: '1 for the ground floor.' },
          fixtures: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['type', 'qty', 'scope', 'note'],
              properties: {
                type: { type: 'string', enum: Object.keys(FIXTURES) },
                qty: num,
                scope: { type: 'string', enum: ['full', 'rough_only', 'trim_only'], description: 'full = rough-in and trim. trim_only = the piping is already there and we only set or connect the fixture. rough_only = we pipe it and someone else sets the fixture.' },
                note: { ...str, description: 'Anything that changes the work: wall-mounted tub filler, handheld, double bowl, by others. Empty when nothing.' },
              },
            },
          },
          drain_run_ft: { ...num, description: 'Feet of drain from this group to the building drain, or to the existing drain it ties into.' },
          vent_run_ft: { ...num, description: 'Feet of vent from this group to the roof or to the existing vent it ties into.' },
          water_run_ft: { ...num, description: 'Feet from this group to the water trunk, or to the existing lines it ties into. One way; the engine doubles it for hot and cold.' },
          tie_in_drain: { ...str, description: 'What existing drain this group ties into, e.g. "existing 3 in. ABS main". Empty for new construction.' },
          tie_in_vent: { ...str, description: 'What existing vent it ties into. Empty when it goes through the roof on its own.' },
          tie_in_water: { ...str, description: 'What existing water lines it ties into. Empty for new construction.' },
          source: { ...str, description: 'Where this came from: sheet and room label, or "scope notes". For distances say "scaled from A2.1", "dimensioned" or "assumed".' },
        },
      },
    },
    mains: {
      type: 'object',
      additionalProperties: false,
      required: ['building_drain_ft', 'sewer_ft', 'water_service_ft', 'trunk_ft', 'prv', 'source'],
      description: 'New construction only. All zeros for an addition or remodel that ties into existing piping.',
      properties: {
        building_drain_ft: { ...num, description: 'Building drain inside the footprint.' },
        sewer_ft: { ...num, description: 'From the building to the sewer lateral or septic tie-in.' },
        water_service_ft: { ...num, description: 'From the meter to the building.' },
        trunk_ft: { ...num, description: 'Hot and cold trunk through the building, one way.' },
        prv: { type: 'boolean', description: 'Pressure reducing valve on the service.' },
        source: str,
      },
    },
    gas_runs: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['appliance', 'kbtu', 'run_ft'],
        properties: { appliance: str, kbtu: { ...num, description: 'Thousands of BTU per hour. 0 when not given.' }, run_ft: { ...num, description: 'Feet from the meter to this appliance.' } },
      },
    },
    sheets_read: { ...strList, description: 'Every sheet looked at, by number and title. Empty when there were no drawings.' },
    clarifications: { ...strList, description: 'Questions for the contractor or owner that change the price. Each one a single plain sentence.' },
    assumptions: { ...strList, description: 'What was assumed because the drawings or notes did not say.' },
  },
};
