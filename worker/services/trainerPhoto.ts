/**
 * A trainer's photo for their own workspace: the one beside their name in "Meet the training team" on LSH Nexus's start
 * page, which is open to everyone. Nothing to upload here: a photo changed or added there shows within a day.
 */
import { NEXUS } from '../../src/lib/util.ts';
import { HttpError, type Store } from '../db.ts';

type Card = { src: string; name: string };
const get = async (url: string) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`LSH Nexus ${r.status}`);
  return r;
};

/** The team there: each photo, and the name beside it. */
export async function teamPhotos(): Promise<Card[]> {
  const cards: Card[] = [];
  await new HTMLRewriter()
    .on('#team .org-card', { element() { cards.push({ src: '', name: '' }); } })
    .on('#team .org-card img', { element(e) { cards[cards.length - 1].src = e.getAttribute('src') || ''; } })
    .on('#team .org-card .org-name', { text(t) { cards[cards.length - 1].name += t.text; } })
    .transform(await get(NEXUS)).arrayBuffer();
  return cards.filter((c) => c.src);
}

const words = (s: string): string[] => s.toLowerCase().match(/\p{L}+/gu) || [];
/**
 * The card of the trainer called this here: by the nickname in quotes there, or by the first name when there is none; a
 * first name next to a nickname counts only together with a last name. Never somebody else's photo: none when two fit.
 */
export function cardOf(cards: Card[], trainer: string): Card | undefined {
  const [called, ...rest] = words(trainer);
  const fit = cards.filter((c) => {
    const name = c.name.replace(/&[lr]dquo;|&quot;/g, '"'), all = words(name), [nick] = words(/[“"](.+?)[”"]/.exec(name)?.[1] || '');
    return !!called && rest.every((w) => all.includes(w)) && (called === (nick || all[0]) || (called === all[0] && rest.length > 0));
  });
  return fit.length === 1 ? fit[0] : undefined;
}

/** The picture itself; the page shows the initials when there is none. */
export async function trainerPhoto(store: Store, id: number): Promise<Response> {
  const t = await store.get('trainers', id);
  if (!t) throw new HttpError(404, 'No such trainer.');
  const none = (seconds: number) => new Response('', { status: 404, headers: { 'Cache-Control': `private, max-age=${seconds}` } });
  try {
    const card = cardOf(await teamPhotos(), t.name);
    if (!card) return none(3600);
    const img = await get(new URL(card.src, NEXUS).href), type = img.headers.get('Content-Type') || '';
    if (!/^image\/(jpeg|png|webp|avif)\b/.test(type)) return none(3600);
    return new Response(img.body, { headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400, stale-while-revalidate=604800' } });
  } catch { return none(60); }
}
