/**
 * What a day of attendance can be, one list for the grid, the "Change to…" list, the color key, the exported sheet and the
 * reports. A record's status is one of four (Present, Late, Absent, Excused); org_status says which day of that kind it was.
 * Excused is called OOO on every page. It keeps its name in the data, as the Portal sends it.
 */
import { statusForTimeIn } from './attendance';
import type { Row } from './metrics';
import { movesOf } from './moves';
import { minutesLate } from './program';
import { onRefresher, trainingOn } from './refreshers';

/** code and cls: how the grid shows it. name: in the color key, where it says more than the value. */
export type DayMark = { value: string; code: string; cls: string; group: string; name?: string };
const group = (name: string, ...marks: [string, string, string, string?][]): DayMark[] => marks.map(([code, cls, value, full]) => ({ value, code, cls, group: name, name: full }));
export const LEFT = 'Left The Training';
export const DAY_MARKS: DayMark[] = [
  ...group('Came In', ['P', 'P', 'Present'], ['L', 'L', 'Late', 'Late, notice not set yet'], ['LN', 'L', 'Late with Notice'], ['LX', 'LX', 'Late without Notice'], ['EO', 'EO', 'Early Out']),
  ...group('Did Not Come In', ['NC', 'NC', 'NCNS', 'No Call No Show'], ['SL', 'SL', 'Sick Leave'], ['AN', 'AN', 'Absent with Notice'], ['OOO', 'E', 'OOO', 'Out of Office (OOO)']),
  ...group('Could Not Work', ['TI', 'IS', 'Tech Issue'], ['PO', 'IS', 'Power Outage'], ['IO', 'IS', 'Internet Outage'], ['DI', 'IS', 'Device Issue']),
  ...group(LEFT, ['EC', 'EC', 'Endorsed to Client'], ['VLF', 'VL', 'Endorsed to VLF'], ['TB', 'TB', 'Transferred to Next Batch'], ['NR', 'RL', 'No Response to Job Offer'], ['EOP', 'EOP', 'EOP', 'End of Program (EOP)'], ['RL', 'RL', 'RL', 'Resigned / Left (RL)']),
];
/** Days lost to something that failed: they count as attended with a log-in, and as OOO without one. */
export const ISSUES = DAY_MARKS.filter((m) => m.cls === 'IS').map((m) => m.value);

/** The org sheet's and the Portal's words for the same marks. */
const ALSO: Record<string, string> = {
  'Late with Notif': 'Late with Notice', 'Absent with Notif': 'Absent with Notice', Excused: 'OOO',
  'Early Out - POC Approved': 'Early Out', 'Undertime - POC Approved': 'Early Out', 'Undertime - No Approval': 'Early Out',
};
/** One of the four statuses, as every page calls it. */
export const statusName = (status: string) => (status === 'Excused' ? 'OOO' : status);
const known = (value: string) => DAY_MARKS.find((m) => m.value === (ALSO[value] || value));
/** A mark by its value; one that is not in the list is an absence, with its own words. */
export const markNamed = (value: string): DayMark => known(value) || { value, code: 'A', cls: 'A', group: '' };
/** The mark saved for a day; words that are not in the list show as the day's status. */
export const savedMark = (rec: Row): DayMark => (rec.org_status && known(rec.org_status)) || { ...markNamed(rec.status), value: rec.org_status || statusName(rec.status) };
/** The mark of the day someone left on, when it has none of its own. */
export function leavingMark(t: Row | undefined, date: string): DayMark | null {
  const why = t?.exit_date === date ? t.exit_type : movesOf(t).find((m) => m.from === date)?.why;
  return why ? markNamed(why) : null;
}

/** The status a day has with a mark set by hand. */
export function statusWith(value: string, rec: Row | null): string {
  if (value === 'Late with Notice' || value === 'Late without Notice') return 'Late';
  if (value === 'Early Out') return rec?.status === 'Late' ? 'Late' : 'Present';
  if (ISSUES.includes(value)) return rec?.time_in ? 'Present' : 'Excused';
  return value === 'Present' ? 'Present' : value === 'OOO' ? 'Excused' : 'Absent';
}

/**
 * Present or Late, for a log-in: against the start of the training that day (the batch's hours, as set in Training Days)
 * plus the grace minutes; on a day without hours, against the department's "late after" time. A refresher is late only
 * against hours a trainer set for them.
 */
export function arrival(settings: Row, t: Row, c: Row | undefined, date: string, timeIn: string): string {
  const from = trainingOn(t, c, date)?.stage.from;
  if (from) return minutesLate(timeIn, from, Number(settings.late_grace) || 0) > 0 ? 'Late' : 'Present';
  return onRefresher(t, date) ? 'Present' : statusForTimeIn(timeIn, settings.late_after || '');
}
