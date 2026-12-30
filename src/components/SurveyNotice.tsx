import { useState } from 'react';
import { ClipboardCheck, X } from 'lucide-react';
import { useStore } from '../store';
import type { SurveyNews } from '../lib/survey';
import { fmtStamp, sum } from '../lib/util';

const NAMED = 3; // batches by name; the surveys of the others are counted together
/** Where they are from: "B010127", or "B010127 (2), B020127 (1) and 1 more". */
export function fromBatches({ batches }: SurveyNews): string {
  const named = batches.filter((b) => b.name).slice(0, NAMED), rest = sum(batches.map((b) => b.n)) - sum(named.map((b) => b.n));
  if (!named.length) return 'Another batch';
  return named.map((b) => (batches.length > 1 ? `${b.name}\u00a0(${b.n})` : b.name)).join(', ') + (rest ? ` and ${rest} more` : '');
}

/**
 * The pop-up that tells every trainer that surveys came in: from which batches, and when. Not who sent them or what they
 * say: that opens with the Lead PIN. It stays until Survey Summary is opened or it is closed; closed, it comes back with
 * the next survey. This browser remembers for each trainer up to which survey that was. On Survey Summary itself a short
 * message takes its place.
 */
export function SurveyNotice() {
  const s = useStore(), n = s.newSurveys, news = (s.db as any).survey_news as SurveyNews | undefined;
  const key = `tp_survey_told_${s.me}`;
  const [told, setTold] = useState(0);
  const show = n > 0 && !!news && news.last > Math.max(told, Number(localStorage.getItem(key))) && s.route.split('/')[1] !== 'survey';
  return <div role="status">{show && <Notice n={n} news={news} onClose={() => { localStorage.setItem(key, String(news.last)); setTold(news.last); }} />}</div>;
}

function Notice({ n, news, onClose }: { n: number; news: SurveyNews; onClose: () => void }) {
  const s = useStore();
  const open = () => {
    const chosen = s.filters.cohortId;
    if (chosen !== 'all' && news.batches.some((b) => b.id !== chosen)) s.setFilters({ cohortId: 'all' }); // the page is to show all of them
    s.navigate('/survey');
  };
  return (
    <section className="sv-pop" aria-label="New surveys">
      <span className="ws-ico"><ClipboardCheck size={19} /></span>
      <div>
        <h3>{n === 1 ? 'New Survey' : `${n} New Surveys`}</h3>
        <p>{fromBatches(news)} · <span className="nowrap">{n > 1 && 'last one '}{fmtStamp(news.at)}</span></p>
        <button className="btn btn-primary" onClick={open}>Open Survey Summary</button>
      </div>
      <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
    </section>
  );
}
