/**
 * One rule for names, which are written in many ways: on the Portal and in its course records, in the profile sheet, on
 * Drive folders and on Discord. "Ana Cruz", "Ana Maria Cruz", "CRUZ, ANA" and "Ana Cruz Jr." are all the same person.
 */

/** The words of a name: small letters, no accents or signs, and without what only follows a name, such as Jr. or III. */
export function nameWords(name: unknown): string[] {
  const w = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z]+/).filter(Boolean);
  while (w.length > 2 && /^(jr|sr|ii|iii|iv)$/.test(w[w.length - 1])) w.pop();
  return w;
}

/** The first and the last word of a name: all that two ways of writing it always have in common. */
export function ends(name: unknown): string {
  const w = nameWords(name);
  return w.length ? `${w[0]} ${w[w.length - 1]}` : '';
}

/** Whether a longer text has the first and the last word of a name in it, each as a word of its own: "ana" is not in "Banana". */
export function hasName(text: unknown, name: unknown): boolean {
  const n = nameWords(name), t = new Set(nameWords(text));
  return n.length > 0 && t.has(n[0]) && t.has(n[n.length - 1]);
}

/** A name without what follows it in brackets, after a dash or as a number: "Ana Cruz (Batch 12)". */
export const onlyName = (cell: unknown): string => String(cell || '').replace(/\s*([|([{:;/]|\s[-–—]\s|\bB?\d).*$/i, '');

/** Whether a cell is someone's name and nothing else, but for what may follow a name; also "Cruz, Ana Maria". */
export function isNameOf(cell: unknown, name: unknown): boolean {
  const v = onlyName(cell), i = v.indexOf(',');
  return !!ends(name) && [v, ...(i > 0 ? [v.slice(0, i), `${v.slice(i + 1)} ${v.slice(0, i)}`] : [])].some((x) => ends(x) === ends(name));
}
