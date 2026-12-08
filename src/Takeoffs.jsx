// Takeoffs tab (admin, More sheet): a plan set or a scope list turned into a
// material list, labor hours and estimate lines.
//
// Three parts, top to bottom: what Jake gives it (plans, photos, notes), the
// job as the reader wrote it up (every count and distance editable), and the
// priced result. The reader runs once, on the server (/api/takeoff, op read).
// Everything after that is the engine (api/_lib/takeoff-engine.js) running in
// the browser, so changing a fixture count reprices at once with no model call.
//
// Hours, costs and markup show here and nowhere else. "Create estimate" sends
// only the line name, description and price to the document.
// Rows live in public.takeoffs and files in the private takeoff-plans bucket
// (migration 133, admin only). The price is never stored: it is recomputed
// from the saved job and today's Ferguson costs every time a takeoff opens.

import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from './supabase.js';
import { api } from './apiBase.js';
import { runTakeoff, orderListText } from '../api/_lib/takeoff-engine.js';
import { FIXTURES, ACCESS } from '../api/_lib/takeoff-data.js';

const NAVY = '#0a1628';
const BLUE = '#0070ba';
const BUCKET = 'takeoff-plans';
const MAX_BYTES = 50 * 1024 * 1024;
const money = (v) => `$${Math.round(Number(v) || 0).toLocaleString('en-US')}`;
const card = { background: '#fff', borderRadius: 12, padding: 14, marginBottom: 12, boxShadow: '0 1px 3px rgba(10,22,40,0.08)' };
const label = { fontSize: 11, fontWeight: 700, color: '#667', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 4, display: 'block' };
const input = { width: '100%', boxSizing: 'border-box', border: '1px solid #d5dbe8', borderRadius: 8, padding: '9px 10px', fontSize: 15, color: NAVY, background: '#fff' };
const btn = { background: BLUE, color: '#fff', border: 'none', borderRadius: 10, padding: '11px 14px', fontSize: 15, fontWeight: 700, cursor: 'pointer' };
const ghost = { ...btn, background: '#eef1f8', color: NAVY };
const small = { ...ghost, padding: '6px 10px', fontSize: 12, borderRadius: 8 };
const h2 = { fontSize: 15, fontWeight: 800, color: NAVY, margin: '0 0 10px' };

const JOB_TYPES = [['new_construction', 'New construction'], ['addition', 'Addition'], ['remodel', 'Remodel']];
const SCOPES = [['full', 'Rough + trim'], ['rough_only', 'Rough only'], ['trim_only', 'Trim only']];
const PHASE_NAME = { dwv: 'Drain, waste and vent', water: 'Water', gas: 'Gas', trim: 'Trim' };

const blankGroup = () => ({ name: 'New area', floor: 1, fixtures: [{ type: 'lavatory', qty: 1, scope: 'full', note: '' }], drain_run_ft: 0, vent_run_ft: 0, water_run_ft: 0, tie_in_drain: '', tie_in_vent: '', tie_in_water: '', source: 'added by hand' });
const blankJob = () => ({ name: '', job_type: 'addition', stories: 1, sqft: 0, access: 'open_framing', dwv_material: 'pvc', water_material: 'copper_press', groups: [blankGroup()], mains: { building_drain_ft: 0, sewer_ft: 0, water_service_ft: 0, trunk_ft: 0, prv: false, source: '' }, gas_runs: [], sheets_read: [], clarifications: [], assumptions: [] });

async function authedPost(body) {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new Error('Sign in again.');
  const res = await fetch(api('/api/takeoff'), { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => null);
  if (!out) throw new Error('No answer from the server.');
  return out;
}

// A phone photo can be 12 megapixels and over the model's image limit. Bring
// the long side down to 2,400 px; anything already small is left alone.
async function shrinkImage(file) {
  try {
    const bmp = await createImageBitmap(file);
    const long = Math.max(bmp.width, bmp.height);
    if (long <= 2400 && file.size <= 3 * 1024 * 1024) return file;
    const scale = Math.min(1, 2400 / long);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
    return blob ? new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

function Num({ value, onChange, width = 70, suffix }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <input type="text" inputMode="decimal" value={value === 0 ? '' : String(value ?? '')} placeholder="0"
        onChange={(e) => { const v = e.target.value.replace(/[^0-9.]/g, ''); onChange(v === '' ? 0 : Number(v) || 0); }}
        style={{ ...input, width, padding: '7px 8px', textAlign: 'right' }} />
      {suffix && <span style={{ fontSize: 12, color: '#778' }}>{suffix}</span>}
    </span>
  );
}

function Select({ value, onChange, options, style }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={{ ...input, padding: '8px 8px', ...style }}>
      {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
    </select>
  );
}

const FIXTURE_OPTIONS = Object.entries(FIXTURES).map(([k, f]) => [k, f.label.charAt(0).toUpperCase() + f.label.slice(1)]);
const ACCESS_OPTIONS = Object.entries(ACCESS).map(([k, a]) => [k, a.label.charAt(0).toUpperCase() + a.label.slice(1)]);

function GroupCard({ group, isNew, onChange, onRemove }) {
  const set = (patch) => onChange({ ...group, ...patch });
  const setFx = (i, patch) => set({ fixtures: group.fixtures.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  return (
    <div style={{ border: '1px solid #e3e8f2', borderRadius: 10, padding: 10, marginBottom: 10 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
        <input value={group.name} onChange={(e) => set({ name: e.target.value })} style={{ ...input, fontWeight: 700, flex: 1 }} aria-label="Area name" />
        <span style={{ fontSize: 12, color: '#778' }}>Floor</span>
        <Num value={group.floor} onChange={(v) => set({ floor: Math.max(1, Math.round(v) || 1) })} width={44} />
        <button type="button" style={small} onClick={onRemove}>Remove</button>
      </div>
      {group.fixtures.map((f, i) => (
        <div key={i} style={{ marginBottom: 6 }}>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <Num value={f.qty} onChange={(v) => setFx(i, { qty: Math.round(v) })} width={44} />
            <Select value={f.type} onChange={(v) => setFx(i, { type: v })} options={FIXTURE_OPTIONS} style={{ flex: 1, minWidth: 0 }} />
            <Select value={f.scope || 'full'} onChange={(v) => setFx(i, { scope: v })} options={SCOPES} style={{ width: 118 }} />
            <button type="button" aria-label="Remove fixture" style={{ ...small, padding: '6px 9px' }} onClick={() => set({ fixtures: group.fixtures.filter((_, j) => j !== i) })}>x</button>
          </div>
          <input value={f.note || ''} onChange={(e) => setFx(i, { note: e.target.value })} placeholder="Note: handheld, double bowl, faucet only" style={{ ...input, fontSize: 12, padding: '5px 8px', marginTop: 3, color: '#556' }} />
        </div>
      ))}
      <button type="button" style={small} onClick={() => set({ fixtures: [...group.fixtures, { type: 'lavatory', qty: 1, scope: 'full', note: '' }] })}>+ Fixture</button>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10 }}>
        <span><span style={label}>Drain run</span><Num value={group.drain_run_ft} onChange={(v) => set({ drain_run_ft: v })} suffix="ft" /></span>
        <span><span style={label}>Vent run</span><Num value={group.vent_run_ft} onChange={(v) => set({ vent_run_ft: v })} suffix="ft" /></span>
        <span><span style={label}>Water run</span><Num value={group.water_run_ft} onChange={(v) => set({ water_run_ft: v })} suffix="ft" /></span>
      </div>
      {!isNew && (
        <div style={{ marginTop: 8 }}>
          <span style={label}>Ties into (leave blank for none)</span>
          <input value={group.tie_in_drain || ''} onChange={(e) => set({ tie_in_drain: e.target.value })} placeholder="Drain: existing 3” ABS main" style={{ ...input, fontSize: 13, marginBottom: 4 }} />
          <input value={group.tie_in_vent || ''} onChange={(e) => set({ tie_in_vent: e.target.value })} placeholder="Vent: existing 2” vent in attic" style={{ ...input, fontSize: 13, marginBottom: 4 }} />
          <input value={group.tie_in_water || ''} onChange={(e) => set({ tie_in_water: e.target.value })} placeholder="Water: existing 3/4” copper lines" style={{ ...input, fontSize: 13 }} />
        </div>
      )}
      {group.source && <div style={{ fontSize: 11, color: '#889', marginTop: 6 }}>From: {group.source}</div>}
    </div>
  );
}

function Bullets({ title, items, tone }) {
  if (!items?.length) return null;
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ ...label, color: tone || '#667' }}>{title}</div>
      {items.map((t, i) => <div key={i} style={{ fontSize: 13, color: NAVY, padding: '3px 0 3px 10px', borderLeft: `3px solid ${tone || '#d5dbe8'}`, marginBottom: 4 }}>{t}</div>)}
    </div>
  );
}

function ClientPicker({ clients, onPick, onCancel, busy }) {
  const [q, setQ] = useState('');
  const matches = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = (clients || []).filter((c) => c?.name);
    return (s ? list.filter((c) => c.name.toLowerCase().includes(s)) : list).slice(0, 8);
  }, [q, clients]);
  return (
    <div onClick={onCancel} style={{ position: 'fixed', inset: 0, background: 'rgba(10,22,40,0.55)', zIndex: 1000, display: 'flex', alignItems: 'flex-end' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', width: '100%', maxHeight: '80vh', overflowY: 'auto', borderRadius: '16px 16px 0 0', padding: 16 }}>
        <div style={h2}>Who is this estimate for?</div>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search clients" style={{ ...input, marginBottom: 8 }} />
        {matches.map((c) => (
          <button key={c.id} type="button" disabled={busy} onClick={() => onPick(c)} style={{ ...ghost, display: 'block', width: '100%', textAlign: 'left', marginBottom: 6 }}>{c.name}</button>
        ))}
        {!matches.length && <div style={{ fontSize: 13, color: '#778', padding: 8 }}>No client by that name. Add them in Clients first.</div>}
        <button type="button" style={{ ...ghost, width: '100%', marginTop: 6 }} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function Editor({ row, pricing, clients, onBack, onSaved, onCreateEstimate, onOpenInvoice, onOpenDoc }) {
  const [name, setName] = useState(row.name || '');
  const [notes, setNotes] = useState(row.notes || '');
  const [files, setFiles] = useState(Array.isArray(row.files) ? row.files : []);
  const [job, setJob] = useState(row.job || null);
  const [invoiceId, setInvoiceId] = useState(row.invoice_id || null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [openPhase, setOpenPhase] = useState('');
  const [picking, setPicking] = useState(false);
  const fileRef = useRef(null);
  const dirty = useRef(false);
  const idRef = useRef(row.id);

  const result = useMemo(() => (job ? runTakeoff(job, pricing) : null), [job, pricing]);

  const save = async (patch = {}) => {
    const body = { id: idRef.current, name: (patch.name ?? name).trim() || job?.name || 'Untitled takeoff', notes: patch.notes ?? notes, files: patch.files ?? files, job: patch.job ?? job, invoice_id: patch.invoice_id ?? invoiceId, updated_at: new Date().toISOString() };
    const { data, error: e } = await supabase.from('takeoffs').upsert(body).select('id').single();
    // An RLS-filtered write comes back empty instead of failing. Say so.
    if (e || !data?.id) { setStatus('Not saved'); throw new Error(e?.message || 'The takeoff did not save.'); }
    dirty.current = false;
    setStatus('Saved');
    onSaved();
  };

  // Autosave a moment after the last change.
  useEffect(() => {
    if (!dirty.current) return undefined;
    setStatus('Saving...');
    const t = setTimeout(() => { save().catch((e) => setError(e.message)); }, 1200);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, notes, files, job, invoiceId]);
  const touch = (fn) => (v) => { dirty.current = true; fn(v); };
  const setJobDirty = touch(setJob);

  const addFiles = async (list) => {
    setError('');
    const picked = [...list];
    if (!picked.length) return;
    setBusy('Uploading...');
    try {
      const added = [];
      for (const raw of picked) {
        const pdf = raw.type === 'application/pdf';
        if (!pdf && !/^image\/(jpeg|png|webp)$/.test(raw.type)) throw new Error(`${raw.name}: use a PDF, JPG or PNG.`);
        const f = pdf ? raw : await shrinkImage(raw);
        if (f.size > MAX_BYTES) throw new Error(`${f.name} is over 50 MB. Send only the floor plan, plumbing and site sheets.`);
        const path = `${idRef.current}/${Date.now()}-${f.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80)}`;
        const { error: e } = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type, upsert: false });
        if (e) throw new Error(`${f.name}: ${e.message}`);
        added.push({ path, name: f.name, kind: pdf ? 'pdf' : 'image', size: f.size });
      }
      const next = [...files, ...added];
      dirty.current = true;
      setFiles(next);
    } catch (e) { setError(e.message || String(e)); }
    setBusy('');
    if (fileRef.current) fileRef.current.value = '';
  };

  const removeFile = async (f) => {
    await supabase.storage.from(BUCKET).remove([f.path]).catch(() => {});
    dirty.current = true;
    setFiles(files.filter((x) => x.path !== f.path));
  };

  const read = async () => {
    setError('');
    if (!files.length && !notes.trim()) { setError('Add plans, photos or scope notes first.'); return; }
    setBusy(files.some((f) => f.kind === 'pdf') ? 'Reading the plans. This takes a minute or two...' : 'Writing up the job...');
    try {
      const out = await authedPost({ op: 'read', notes, files: files.filter((f) => f.kind === 'pdf'), images: files.filter((f) => f.kind === 'image'), current: job });
      if (!out.ok) throw new Error(out.error || 'The plans could not be read.');
      setJob(out.job);
      if (!name.trim() && out.job.name) setName(out.job.name);
      await save({ job: out.job, name: name.trim() || out.job.name });
    } catch (e) { setError(e.message || String(e)); }
    setBusy('');
  };

  const createEstimate = async (client) => {
    setBusy('Creating the estimate...');
    setError('');
    try {
      const items = result.lines.map((l) => ({ name: l.name, desc: l.desc, qty: 1, price: l.price, taxable: true, unit: 'ea', discount: 0, discountType: '%' }));
      const doc = await onCreateEstimate({ client, items });
      if (!doc?.id) throw new Error('The estimate was not created.');
      setInvoiceId(doc.id);
      await save({ invoice_id: doc.id });
      setPicking(false);
      setBusy('');
      // The document object, not its id: the app's by-id opener reads the list
      // from before this estimate existed.
      onOpenDoc(doc);
      return;
    } catch (e) { setError(e.message || String(e)); }
    setBusy('');
  };

  const isNew = job?.job_type === 'new_construction';
  const setGroup = (i, g) => setJobDirty({ ...job, groups: job.groups.map((x, j) => (j === i ? g : x)) });

  return (
    <div style={{ padding: '12px 12px 90px', maxWidth: 760, margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
        <button type="button" style={small} onClick={onBack}>Back</button>
        <span style={{ fontSize: 12, color: '#778', flex: 1, textAlign: 'right' }}>{status}</span>
      </div>

      <div style={card}>
        <span style={label}>Job name</span>
        <input value={name} onChange={(e) => touch(setName)(e.target.value)} placeholder="Hunekai St bath addition" style={{ ...input, marginBottom: 10 }} />
        <span style={label}>Scope notes</span>
        <textarea value={notes} onChange={(e) => touch(setNotes)(e.target.value)} rows={5} placeholder={'Paste the contractor\'s scope, or say it the way you would on site:\n2 bath addition on a raised house, tie into the existing 3" ABS about 20 ft away, copper to the existing 3/4 lines, fixtures by owner.'} style={{ ...input, resize: 'vertical', fontFamily: 'inherit' }} />
        <div style={{ marginTop: 10 }}>
          {files.map((f) => (
            <div key={f.path} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: NAVY, marginBottom: 4 }}>
              <span style={{ background: '#eef1f8', borderRadius: 4, padding: '2px 6px', fontSize: 11, fontWeight: 700 }}>{f.kind === 'pdf' ? 'PDF' : 'Photo'}</span>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
              <button type="button" style={small} onClick={() => removeFile(f)}>Remove</button>
            </div>
          ))}
        </div>
        <input ref={fileRef} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" multiple style={{ display: 'none' }} onChange={(e) => addFiles(e.target.files)} />
        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          <button type="button" style={ghost} disabled={!!busy} onClick={() => fileRef.current?.click()}>Add plans or photos</button>
          <button type="button" style={{ ...btn, flex: 1, opacity: busy ? 0.6 : 1 }} disabled={!!busy} onClick={read}>{job ? 'Read again with these notes' : 'Build the takeoff'}</button>
        </div>
        {!job && <button type="button" style={{ ...small, marginTop: 8 }} onClick={() => setJobDirty(blankJob())}>Or enter the fixtures by hand</button>}
        {busy && <div style={{ fontSize: 13, color: BLUE, marginTop: 10, fontWeight: 600 }}>{busy}</div>}
        {error && <div style={{ fontSize: 13, color: '#b00020', marginTop: 10 }}>{error}</div>}
      </div>

      {job && result && (
        <>
          <div style={{ ...card, background: NAVY, color: '#fff' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 }}>
              <span style={{ fontSize: 13, opacity: 0.8 }}>{result.summary.fixtures} fixtures, {result.summary.hours} hours</span>
              <span style={{ fontSize: 26, fontWeight: 800 }}>{money(result.summary.total)}</span>
            </div>
            <div style={{ fontSize: 12, opacity: 0.75, marginTop: 4 }}>
              Materials at cost {money(result.summary.material_cost)}
              {result.summary.fixtures ? `, ${money(result.summary.per_fixture)} per fixture` : ''}
              {result.summary.building_drain ? `. Drain ${result.summary.building_drain}”` : ''}
              {result.summary.water_main ? `, water ${result.summary.water_main}”` : ''}
            </div>
            <div style={{ fontSize: 11, opacity: 0.6, marginTop: 4 }}>Before GET. Hours and costs stay on this screen; the estimate shows prices only.</div>
          </div>

          <div style={card}>
            <div style={h2}>Check before it goes out</div>
            <Bullets title="Flags" items={result.flags} tone="#c77700" />
            <Bullets title="Questions for the contractor" items={result.clarifications} tone={BLUE} />
            <Bullets title="Assumed" items={result.assumptions} />
            {!result.flags.length && !result.clarifications.length && !result.assumptions.length && <div style={{ fontSize: 13, color: '#778' }}>Nothing flagged.</div>}
            {!!result.clarifications.length && (
              <button type="button" style={{ ...small, marginTop: 10 }} onClick={async () => setStatus((await copyText(result.clarifications.map((c, i) => `${i + 1}. ${c}`).join('\n'))) ? 'Questions copied' : 'Could not copy')}>Copy the questions</button>
            )}
            {!!job.sheets_read?.length && <div style={{ fontSize: 11, color: '#889', marginTop: 10 }}>Sheets read: {job.sheets_read.join('; ')}</div>}
          </div>

          <div style={card}>
            <div style={h2}>The job</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
              <Select value={job.job_type} onChange={(v) => setJobDirty({ ...job, job_type: v })} options={JOB_TYPES} style={{ flex: 1, minWidth: 150 }} />
              <Select value={job.access} onChange={(v) => setJobDirty({ ...job, access: v })} options={ACCESS_OPTIONS} style={{ flex: 1, minWidth: 150 }} />
              <Select value={job.water_material} onChange={(v) => setJobDirty({ ...job, water_material: v })} options={[['copper_press', 'Copper, press'], ['pex', 'PEX']]} style={{ flex: 1, minWidth: 130 }} />
              <Select value={job.dwv_material} onChange={(v) => setJobDirty({ ...job, dwv_material: v })} options={[['pvc', 'PVC drain'], ['abs', 'ABS drain']]} style={{ flex: 1, minWidth: 130 }} />
            </div>
            {job.groups.map((g, i) => (
              <GroupCard key={i} group={g} isNew={isNew} onChange={(ng) => setGroup(i, ng)} onRemove={() => setJobDirty({ ...job, groups: job.groups.filter((_, j) => j !== i) })} />
            ))}
            <button type="button" style={small} onClick={() => setJobDirty({ ...job, groups: [...job.groups, blankGroup()] })}>+ Area</button>

            {isNew && (
              <div style={{ marginTop: 12 }}>
                <span style={label}>Mains</span>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {[['building_drain_ft', 'Building drain'], ['sewer_ft', 'Sewer to tie-in'], ['water_service_ft', 'Water service'], ['trunk_ft', 'Water trunk']].map(([k, text]) => (
                    <span key={k}><span style={{ ...label, textTransform: 'none' }}>{text}</span><Num value={job.mains?.[k] || 0} onChange={(v) => setJobDirty({ ...job, mains: { ...job.mains, [k]: v } })} suffix="ft" /></span>
                  ))}
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: NAVY, marginTop: 8 }}>
                  <input type="checkbox" checked={!!job.mains?.prv} onChange={(e) => setJobDirty({ ...job, mains: { ...job.mains, prv: e.target.checked } })} /> Pressure reducing valve
                </label>
              </div>
            )}

            <div style={{ marginTop: 12 }}>
              <span style={label}>Gas</span>
              {(job.gas_runs || []).map((r, i) => {
                const setRun = (patch) => setJobDirty({ ...job, gas_runs: job.gas_runs.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
                return (
                  <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }}>
                    <input value={r.appliance} onChange={(e) => setRun({ appliance: e.target.value })} placeholder="Range" style={{ ...input, flex: 1, minWidth: 110 }} />
                    <Num value={r.kbtu} onChange={(v) => setRun({ kbtu: v })} width={58} suffix="k BTU" />
                    <Num value={r.run_ft} onChange={(v) => setRun({ run_ft: v })} width={54} suffix="ft" />
                    <button type="button" aria-label="Remove gas run" style={{ ...small, padding: '6px 9px' }} onClick={() => setJobDirty({ ...job, gas_runs: job.gas_runs.filter((_, j) => j !== i) })}>x</button>
                  </div>
                );
              })}
              <button type="button" style={small} onClick={() => setJobDirty({ ...job, gas_runs: [...(job.gas_runs || []), { appliance: '', kbtu: 0, run_ft: 0 }] })}>+ Gas appliance</button>
            </div>
          </div>

          <div style={card}>
            <div style={h2}>Estimate lines</div>
            {result.lines.map((l) => (
              <div key={l.phase} style={{ borderBottom: '1px solid #eef1f6', padding: '8px 0' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontWeight: 700, color: NAVY, fontSize: 14 }}>
                  <span>{l.name}</span><span>{money(l.price)}</span>
                </div>
                <div style={{ fontSize: 12, color: '#556', whiteSpace: 'pre-wrap', marginTop: 4 }}>{l.desc}</div>
              </div>
            ))}
            {!result.lines.length && <div style={{ fontSize: 13, color: '#778' }}>Add a fixture to get a price.</div>}
            <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
              {invoiceId
                ? <button type="button" style={{ ...btn, flex: 1 }} onClick={() => onOpenInvoice(invoiceId)}>Open {invoiceId}</button>
                : <button type="button" style={{ ...btn, flex: 1, opacity: result.lines.length && !busy ? 1 : 0.5 }} disabled={!result.lines.length || !!busy} onClick={() => setPicking(true)}>Create estimate</button>}
              {invoiceId && <button type="button" style={ghost} disabled={!!busy} onClick={() => setPicking(true)}>New estimate</button>}
            </div>
            {invoiceId && <div style={{ fontSize: 11, color: '#889', marginTop: 6 }}>Changes here do not rewrite {invoiceId}. Make a new estimate, or edit the lines on the document.</div>}
          </div>

          <div style={card}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
              <div style={{ ...h2, margin: 0 }}>Materials and labor</div>
              <button type="button" style={small} onClick={async () => setStatus((await copyText(orderListText(result))) ? 'Order list copied' : 'Could not copy')}>Copy order list</button>
            </div>
            {result.phases.map((p) => (
              <div key={p.key} style={{ borderTop: '1px solid #eef1f6', padding: '8px 0' }}>
                <button type="button" onClick={() => setOpenPhase(openPhase === p.key ? '' : p.key)} style={{ background: 'none', border: 'none', padding: 0, width: '100%', textAlign: 'left', cursor: 'pointer' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, color: NAVY, fontSize: 14 }}>
                    <span>{PHASE_NAME[p.key]}</span><span>{money(p.price)}</span>
                  </div>
                  <div style={{ fontSize: 12, color: '#667', marginTop: 2 }}>{p.hours} hours, {money(p.labor_sell)} labor. {p.parts.length} parts, {money(p.material_cost)} at cost, {money(p.material_sell)} marked up. {openPhase === p.key ? 'Hide' : 'Show'} parts</div>
                </button>
                {openPhase === p.key && (
                  <div style={{ marginTop: 6 }}>
                    {p.parts.map((x) => (
                      <div key={x.key} style={{ display: 'flex', gap: 8, fontSize: 12, color: NAVY, padding: '3px 0', alignItems: 'baseline' }}>
                        <span style={{ width: 52, textAlign: 'right', flexShrink: 0, fontWeight: 700 }}>{x.qty}{x.unit === 'ft' ? ' ft' : ''}</span>
                        <span style={{ flex: 1, minWidth: 0 }}>{x.name}{x.item_no ? <span style={{ color: '#778' }}> {x.item_no}</span> : null}{x.est ? <span style={{ color: '#c77700', fontWeight: 700 }}> est.</span> : null}</span>
                        <span style={{ flexShrink: 0, color: '#556' }}>{money(x.ext)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
            <div style={{ fontSize: 11, color: '#889', marginTop: 8 }}>Costs are your last Ferguson price for each part. "est." means you have never bought it there, so the cost is a placeholder.{pricing.costs_ok === false ? ' Ferguson costs could not be loaded, so every cost here is a placeholder.' : ''}</div>
          </div>
        </>
      )}

      {picking && <ClientPicker clients={clients} busy={!!busy} onPick={createEstimate} onCancel={() => setPicking(false)} />}
    </div>
  );
}

export default function Takeoffs({ clients, onCreateEstimate, onOpenInvoice, onOpenDoc }) {
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(null);
  const [error, setError] = useState('');
  const [pricing, setPricing] = useState({ costs: {}, settings: {}, costs_ok: null });

  const load = async () => {
    const { data, error: e } = await supabase.from('takeoffs').select('id,name,notes,job,files,invoice_id,updated_at').order('updated_at', { ascending: false }).limit(100);
    if (e) { setError(e.message); setRows([]); return; }
    setRows(data || []);
  };

  useEffect(() => {
    load();
    authedPost({ op: 'costs' }).then((out) => { if (out?.ok) setPricing({ costs: out.costs || {}, settings: out.settings || {}, costs_ok: out.costs_ok }); else setPricing((p) => ({ ...p, costs_ok: false })); }).catch(() => setPricing((p) => ({ ...p, costs_ok: false })));
  }, []);

  if (open) {
    return <Editor key={open.id} row={open} pricing={pricing} clients={clients} onBack={() => { setOpen(null); load(); }} onSaved={() => {}} onCreateEstimate={onCreateEstimate} onOpenInvoice={onOpenInvoice} onOpenDoc={onOpenDoc} />;
  }

  return (
    <div style={{ padding: '12px 12px 90px', maxWidth: 760, margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
        <div style={{ fontSize: 20, fontWeight: 800, color: NAVY }}>Takeoffs</div>
        <button type="button" style={btn} onClick={() => setOpen({ id: crypto.randomUUID(), name: '', notes: '', files: [], job: null, invoice_id: null })}>New takeoff</button>
      </div>
      <div style={{ fontSize: 13, color: '#667', marginBottom: 12 }}>Upload a plan set or paste a scope list. You get the fixture count, a material list with your Ferguson part numbers, labor hours, and estimate lines ready to send.</div>
      {error && <div style={{ fontSize: 13, color: '#b00020', marginBottom: 10 }}>{error}</div>}
      {rows === null && <div style={{ fontSize: 13, color: '#778' }}>Loading...</div>}
      {rows?.length === 0 && !error && <div style={{ ...card, fontSize: 13, color: '#778' }}>No takeoffs yet.</div>}
      {(rows || []).map((r) => {
        const total = r.job ? runTakeoff(r.job, pricing).summary : null;
        return (
          <div key={r.id} onClick={() => setOpen(r)} style={{ ...card, cursor: 'pointer' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
              <span style={{ fontWeight: 700, color: NAVY, fontSize: 15 }}>{r.name || 'Untitled takeoff'}</span>
              {total && <span style={{ fontWeight: 800, color: NAVY }}>{money(total.total)}</span>}
            </div>
            <div style={{ fontSize: 12, color: '#778', marginTop: 4 }}>
              {total ? `${total.fixtures} fixtures` : 'Not built yet'}
              {r.invoice_id ? `, ${r.invoice_id}` : ''}
              {r.updated_at ? `, ${new Date(r.updated_at).toLocaleDateString('en-US', { timeZone: 'Pacific/Honolulu', month: 'short', day: 'numeric' })}` : ''}
            </div>
          </div>
        );
      })}
    </div>
  );
}
