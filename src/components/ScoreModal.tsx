import { useState } from 'react';
import { Save } from 'lucide-react';
import { http, useStore } from '../store';
import { threshold, trainerName, type Row } from '../lib/metrics';
import { LITIGATION } from '../lib/program';
import { five, readScore, scoreOf, toFive, type Training } from '../lib/scorecard';
import { fmtStamp } from '../lib/util';
import { Modal } from './ui';

/** A score out of 5; red under the passing mark. */
export function Five({ percent }: { percent: number }) {
  const { db } = useStore();
  return <span className={`score ${toFive(percent) < threshold(db) / 20 ? 'low' : ''}`}>{five(percent)}<small>/5</small></span>;
}

/** Enter, change or clear a trainee's score in a training the Portal has no score for. */
export function ScoreModal({ trainee, training, onClose }: { trainee: Row; training: Training; onClose: () => void }) {
  const s = useStore();
  const was = scoreOf(s.db, trainee.id, training.id);
  const before = was ? five(was.percent) : '';
  const [text, setText] = useState(before);
  const [busy, setBusy] = useState(false);
  const percent = readScore(text);
  const ready = percent !== null && text.trim() !== before && !busy;
  const save = async (score: number | null) => {
    setBusy(true);
    try {
      await http('POST', '/api/scores', { trainee_id: trainee.id, course: training.id, score });
      await s.refresh();
      s.toast(score === null ? 'Score cleared' : `${training.short} score saved`);
      onClose();
    } catch (e: any) { s.toast(String(e?.message || e), 'error'); setBusy(false); }
  };
  return (
    <Modal title={`${training.name} Score · ${trainee.full_name}`} onClose={onClose} footer={<>
      {was && <button className="btn btn-danger" disabled={busy} onClick={() => save(null)}>Clear Score</button>}
      <span className="grow" />
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" disabled={!ready} onClick={() => save(percent)}><Save size={14} /> Save</button>
    </>}>
      <div className="modal-body">
        <p className="small muted" style={{ marginBottom: 12 }}>{training.id === LITIGATION ? 'Litigation is not on the Portal yet, so its score is entered here.' : 'The Portal has no score for this training yet. Once it does, the Portal\'s score shows instead.'}</p>
        <label className="field">
          <span>Score out of 5, or points such as 186/224</span>
          <input className="input" autoFocus inputMode="decimal" value={text} placeholder="4.2" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ready && save(percent)} />
        </label>
        <p className="score-read" aria-live="polite">{percent !== null ? <Five percent={percent} /> : text.trim() ? <span className="bad-text">Type it like 4.2 or 186/224.</span> : <span className="faint">—</span>}</p>
        {was?.row.hand_at && <p className="small muted">Entered{was.row.hand_by ? ` by ${trainerName(s.db, was.row.hand_by)}` : ''} on {fmtStamp(was.row.hand_at)}</p>}
      </div>
    </Modal>
  );
}
