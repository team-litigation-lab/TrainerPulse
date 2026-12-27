import { useState } from 'react';
import { UserPlus } from 'lucide-react';
import { useStore } from '../store';
import { Badge, Modal } from './ui';
import { cohortName, type Row } from '../lib/metrics';
import { todayStr } from '../lib/util';
import { scheduleOf, setRules } from '../lib/program';
import { TRANSFERRED } from '../lib/moves';
import { isRefresher, REFRESHER } from '../lib/refreshers';

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();

/** One name per line, optionally ", email" or a tab and an email after it (pasted from a sheet). */
function parse(text: string): { name: string; email: string }[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const email = (l.match(/[^\s,;\t<>]+@[^\s,;\t<>]+\.[a-z]{2,}/i) || [''])[0];
    const name = l.replace(email, '').replace(/^\d+[.)]\s*/, '').replace(/[,;\t<>]+/g, ' ').replace(/\s+/g, ' ').trim();
    return { name, email };
  }).filter((x) => x.name.length > 1);
}

/** Add a new batch's trainees by pasting their names, so attendance tracks them from day one, or VAs who are back for a refresher. */
export function AddTrainees({ cohortId, refresher, onClose }: { cohortId?: number; refresher?: boolean; onClose: () => void }) {
  const s = useStore();
  const { db } = s;
  const [batch, setBatch] = useState<string>(cohortId ? String(cohortId) : db.cohorts.length ? String([...db.cohorts].sort((a, b) => (b.start_date || '').localeCompare(a.start_date || ''))[0].id) : 'new');
  const [nb, setNb] = useState({ name: '', start_date: todayStr(), lead_trainer_id: String(s.me || db.trainers[0]?.id || '') });
  const [text, setText] = useState('');
  const [back, setBack] = useState(!!refresher);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const isNew = batch === 'new';
  const people = parse(text);
  // Who has a record already keeps it: a VA of this batch who comes back, or someone transferred from the last one.
  const here = (t: Row) => !isNew && t.cohort_id === Number(batch), moving = (t: Row) => !back && !here(t) && t.deployment_status === TRANSFERRED;
  const existing = new Map(db.trainees.filter((t) => here(t) || moving(t)).map((t) => [norm(t.full_name), t]));
  const seen = new Set<string>();
  const rows = people.map((p) => {
    const k = norm(p.name);
    const was = existing.get(k);
    const dup = seen.has(k) || (!!was && !moving(was) && (!back || isRefresher(was)));
    seen.add(k);
    return { ...p, was, dup };
  });
  const toAdd = rows.filter((r) => !r.dup);

  const save = async () => {
    setErr('');
    if (isNew && !nb.name.trim()) return setErr('Give the new batch a name or Batch ID (e.g. B010526).');
    if (isNew && db.cohorts.some((c) => c.name.toLowerCase() === nb.name.trim().toLowerCase())) return setErr('A batch with that name already exists. Pick it from the list instead.');
    if (!toAdd.length) return setErr('Paste at least one new name.');
    setBusy(true);
    let cohort: Row | null | undefined = isNew ? null : db.cohorts.find((c) => c.id === Number(batch));
    if (isNew) {
      setRules(db);
      const end = scheduleOf({ start_date: nb.start_date }).filter((x) => x.end).pop()?.end || null; // last day of the route
      cohort = await s.create('cohorts', { name: nb.name.trim(), external_portal_id: nb.name.trim(), program_track: 'LSH Training Route', start_date: nb.start_date, end_date: end, status: 'Active', lead_trainer_id: Number(nb.lead_trainer_id) || null }, { silent: true });
      if (!cohort) { setBusy(false); return; }
    }
    let n = 0;
    for (const p of toAdd) {
      const ok = p.was ? await s.update('trainees', p.was.id, back ? { deployment_status: REFRESHER } : { cohort_id: cohort!.id }, { silent: true })
        : await s.create('trainees', { cohort_id: cohort!.id, full_name: p.name, email: p.email || null, overall_status: 'On Track', deployment_status: back ? REFRESHER : 'In Training' }, { silent: true });
      if (ok) n++;
    }
    if (back) await s.refresh();
    setBusy(false);
    s.toast(back ? `${n} refresher${n === 1 ? '' : 's'} added` : `${n} trainee${n === 1 ? '' : 's'} added to ${cohort!.name}${isNew ? ' (new batch)' : ''}`);
    onClose();
  };

  return (
    <Modal title="Add Trainees" onClose={onClose} wide footer={<>
      <span className="grow" />
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" onClick={save} disabled={busy || !toAdd.length}><UserPlus size={15} /> {busy ? 'Adding…' : `Add ${toAdd.length || ''} ${back ? 'Refresher' : 'Trainee'}${toAdd.length === 1 ? '' : 's'}`}</button>
    </>}>
      <div className="modal-body">
        <div className="form-grid">
          <label className="field full"><span>Here For</span>
            <select className="input" value={back ? 'refresher' : 'batch'} onChange={(e) => setBack(e.target.value === 'refresher')}>
              <option value="batch">The batch's training</option>
              <option value="refresher">A refresher (a VA who is back for a training)</option>
            </select>
          </label>
          <label className="field full"><span>{back ? 'The Batch They Came From' : 'Batch'}</span>
            <select className="input" value={batch} onChange={(e) => setBatch(e.target.value)}>
              <option value="new">+ New batch…</option>
              {[...db.cohorts].sort((a, b) => (b.start_date || '').localeCompare(a.start_date || '')).map((c) => <option key={c.id} value={c.id}>{c.name}{c.status !== 'Active' ? ` (${c.status})` : ''}</option>)}
            </select>
          </label>
          {isNew && <>
            <label className="field"><span>Batch name / ID</span><input className="input" autoFocus placeholder="e.g. B010526" value={nb.name} onChange={(e) => setNb({ ...nb, name: e.target.value })} /></label>
            <label className="field"><span>First training day</span><input className="input" type="date" value={nb.start_date} onChange={(e) => setNb({ ...nb, start_date: e.target.value })} /></label>
            <label className="field"><span>Lead trainer</span>
              <select className="input" value={nb.lead_trainer_id} onChange={(e) => setNb({ ...nb, lead_trainer_id: e.target.value })}>{db.trainers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
            </label>
          </>}
          <label className="field full"><span>Names, one per line (an email after the name is optional)</span>
            <textarea className="input" rows={8} autoFocus={!isNew} value={text} onChange={(e) => setText(e.target.value)}
              placeholder={'Juan Dela Cruz\nMaria Santos, maria.santos@legalsupporthelp.com\nPaste a column straight from a sheet'} />
          </label>
        </div>
        {rows.length > 0 && (
          <div className="add-preview">
            {rows.map((r, i) => (
              <span key={i} className={`chip ${r.dup ? 'dup' : ''}`} title={r.dup ? 'Already in this list: skipped' : r.email || ''}>{r.name}{r.email && <small> · {r.email}</small>}{r.dup && <Badge t="warn">already added</Badge>}{!r.dup && r.was && moving(r.was) && <Badge t="info">from {cohortName(db, r.was.cohort_id)}</Badge>}</span>
            ))}
          </div>
        )}
        <p className="small muted">{back ? 'They show under Refreshers on the Attendance page. Nothing is tracked until they open a course on the Portal, or you set its first day in Training Days there.' : 'They start as In Training, so attendance, Today\'s Watch and the Discord time stamps track them right away.'} Discord stamps match by name, so use the name they use on Discord.</p>
        {err && <div style={{ color: 'var(--bad)', fontWeight: 700 }}>{err}</div>}
      </div>
    </Modal>
  );
}
