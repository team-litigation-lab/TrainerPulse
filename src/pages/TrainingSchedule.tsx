import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useStore } from '../store';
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
  if (view === 'Roadmap') return <Roadmap head={head} focus={focus} />;
  return (
    <>
      <div className="page-head">
        {head}
        <div className="row">
          <button className="btn btn-primary" onClick={() => s.openForm('event')}><Plus size={14} /> New Schedule Block</button>
        </div>
      </div>
      <Schedule onRoadmap={(r) => { setFocus({ ...r }); go('Roadmap'); }} />
      <p className="small faint mt">Dashed blocks are Training Roadmap sessions; click one to open it on the roadmap.</p>
    </>
  );
}
