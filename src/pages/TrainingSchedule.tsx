import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useStore } from '../store';
import { CheckBar } from '../components/ModuleHealth';
import { Seg } from '../components/ui';
import type { Row } from '../lib/metrics';
import Roadmap from './Roadmap';
import { Schedule } from './Operations';

const VIEWS = ['Roadmap', 'Trainer Calendar'] as const;

/** One schedule: the training roadmap by month and each trainer's calendar, sharing one page. */
export default function TrainingSchedule({ view }: { view: (typeof VIEWS)[number] }) {
  const s = useStore();
  const [focus, setFocus] = useState<Row | null>(null);
  const go = (v: (typeof VIEWS)[number]) => s.navigate(v === 'Roadmap' ? '/roadmap' : '/schedule');
  const head = (
    <div>
      <div className="eyebrow">Planning</div>
      <h1>Training Schedule</h1>
      <div className="mt"><Seg options={VIEWS} value={view} onChange={go} /></div>
    </div>
  );
  if (view === 'Roadmap') return <Roadmap head={head} focus={focus} onFocused={() => setFocus(null)} />;
  return (
    <>
      <div className="page-head">
        {head}
        <div className="row">
          <button className="btn btn-primary" onClick={() => s.openForm('event')}><Plus size={14} /> New Schedule Block</button>
        </div>
      </div>
      <CheckBar of={['Calendar Crawler']} />
      <Schedule onRoadmap={(r) => { setFocus({ ...r }); go('Roadmap'); }} />
      <p className="small muted mt">Each batch's training days fill in by themselves: from its Training Days (Attendance), and from the Portal, where a training starts the day most of the batch starts its course. A new batch's first day is Orientation, and Foundational counts from the next training day. Litigation is taught from the deck, so it follows Foundational; a time stamp on those days means the trainee is in Litigation. Dashed blocks are Training Roadmap sessions.</p>
    </>
  );
}
