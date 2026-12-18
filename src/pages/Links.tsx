import { useState } from 'react';
import { BookOpen, ExternalLink, FileCheck2, Megaphone, Pencil, Pin, Plus, Search, UploadCloud } from 'lucide-react';
import { useStore } from '../store';
import { Avatar, Badge, Card, Empty } from '../components/ui';
import { activeTrainers, byId } from '../lib/metrics';
import { relTime } from '../lib/util';

const SECTIONS = [
  ['Curriculum', 'Curriculum & Lesson Plans', BookOpen],
  ['SOP', 'SOPs & Rubrics', FileCheck2],
  ['Management Update', 'Management Updates', Megaphone],
] as const;

export default function Links() {
  const s = useStore();
  const { db } = s;
  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const trainers = activeTrainers(db);
  const stamp = (v: string) => relTime(v.includes('T') ? v : `${v.replace(' ', 'T')}Z`);
  const ack = (resourceId: number, trainerId: number) => {
    const cur = db.resource_acknowledgments.find((a) => a.resource_id === resourceId && a.trainer_id === trainerId);
    return cur
      ? fetch(`/api/resource_acknowledgments/${cur.id}`, { method: 'DELETE' }).then(s.refresh).then(() => s.toast('Marked as unread'))
      : s.create('resource_acknowledgments', { resource_id: resourceId, trainer_id: trainerId }, { toast: 'Marked as read' });
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Common Links</h1>
          <p>The training team's resource vault — curriculum, SOPs, rubrics and management updates.</p>
        </div>
        <div className="row">
          <div className="search" style={{ minWidth: 240 }}>
            <Search size={14} className="lead" />
            <input className="input sm" style={{ width: '100%' }} placeholder="Search resources…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search resources" />
          </div>
          <button className="btn btn-primary" onClick={() => s.openForm('resource')}><Plus size={14} /> Add Resource</button>
        </div>
      </div>

      <div className="col" style={{ gap: 16 }}>
        {SECTIONS.map(([cat, label, Icon]) => {
          const list = db.resources
            .filter((r) => r.category === cat && (!term || `${r.title} ${r.description} ${r.url}`.toLowerCase().includes(term)))
            .sort((a, b) => b.is_pinned - a.is_pinned || a.title.localeCompare(b.title));
          return (
            <Card key={cat} title={label} icon={<Icon size={15} />} actions={<button className="btn btn-sm" onClick={() => s.openForm('resource', { category: cat })}><Plus size={12} /> Add</button>}>
              {!list.length && <Empty>{term ? `No ${label.toLowerCase()} match “${q}”.` : `No ${label.toLowerCase()} yet.`}</Empty>}
              {list.map((r) => {
                const acks = db.resource_acknowledgments.filter((a) => a.resource_id === r.id);
                const mine = acks.some((a) => a.trainer_id === s.me);
                return (
                  <div key={r.id} className="list-item">
                    <div className="grow">
                      <div className="row wrap">
                        {r.is_pinned ? <Pin size={13} style={{ color: 'var(--accent)' }} fill="currentColor" /> : null}
                        <a href={r.url} target="_blank" rel="noreferrer"><b>{r.title}</b> <ExternalLink size={11} /></a>
                        {r.publish_to_portal ? <Badge t="purple"><UploadCloud size={11} /> On trainee portal</Badge> : null}
                        <span className="small faint">updated {stamp(r.updated_at)}</span>
                      </div>
                      {r.description && <div className="small muted">{r.description}</div>}
                      {cat === 'Management Update' && (
                        <div className="row wrap" style={{ marginTop: 6 }}>
                          <span className="small muted">Read by {acks.length}/{trainers.length}:</span>
                          {trainers.map((t) => {
                            const read = acks.some((a) => a.trainer_id === t.id);
                            return <span key={t.id} style={{ opacity: read ? 1 : 0.3 }} title={`${t.name}: ${read ? 'read' : 'not yet read'}`}><Avatar name={t.name} color={t.color_code} /></span>;
                          })}
                        </div>
                      )}
                    </div>
                    {cat === 'Management Update' && (
                      <button className={`btn btn-sm ${mine ? '' : 'btn-primary'}`} onClick={() => ack(r.id, s.me)} title={`Acknowledge as ${byId(db.trainers, s.me)?.name}`}>
                        {mine ? '✓ Read' : 'Mark as Read'}
                      </button>
                    )}
                    <button className="btn btn-sm" title="Edit resource" onClick={() => s.openForm('resource', r)}><Pencil size={13} /> Edit</button>
                  </div>
                );
              })}
            </Card>
          );
        })}
      </div>
    </>
  );
}
