import { useStore } from '../store';
import Trainees from './Trainees';
import Coaching from './Coaching';
import Flags from './Flags';
import Profiles from './Profiles';

/** One menu item for trainees: the tracker, coaching logs & action plans, and red flags. */
const TABS = [
  ['tracker', 'Tracker', '/trainees'],
  ['coaching', 'Coaching Logs', '/trainees/coaching'],
  ['flags', 'Red Flags', '/trainees/flags'],
  ['profiles', 'Profiles', '/trainees/profiles'],
] as const;

export default function TraineesHub({ tab }: { tab: 'tracker' | 'coaching' | 'flags' | 'profiles' }) {
  const s = useStore();
  const openFlags = s.db.trainee_flags.filter((f) => f.status !== 'Resolved').length;
  return (
    <>
      <div className="hub-tabs no-print" role="tablist">
        {TABS.map(([key, label, path]) => (
          <button key={key} role="tab" aria-selected={tab === key} className={`hub-tab ${tab === key ? 'active' : ''}`} onClick={() => s.navigate(path)}>
            {label}{key === 'flags' && openFlags ? <span className="count">{openFlags}</span> : null}
          </button>
        ))}
      </div>
      {tab === 'tracker' && <Trainees />}
      {tab === 'coaching' && <Coaching />}
      {tab === 'flags' && <Flags />}
      {tab === 'profiles' && <Profiles />}
    </>
  );
}
