/**
 * A trainee's photo, taken from their resume in Google Drive (read-only, with the robot account): a Photo link,
 * else a Resume link, else a file shared with the robot whose name has the trainee's first and last name.
 * PDFs give their largest roughly-square JPEG (or 8-bit RGB/gray image, re-encoded as PNG); Word files give their
 * largest picture; Google Docs are exported to PDF first.
 */
import { accessToken, parseSaKey } from './googleSheet.ts';
import { isPrivatePaper, testOf, words } from './requirements.ts';

export const driveIdOf = (link: string) => /\/d\/([\w-]{20,})/.exec(link)?.[1] || /[?&]id=([\w-]{20,})/.exec(link)?.[1] || '';
type Img = { bytes: Uint8Array; type: string };

async function g(url: string, token: string): Promise<Response> {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`Google Drive ${r.status}`);
  return r;
}
const inflate = async (b: Uint8Array, fmt: 'deflate' | 'deflate-raw') => new Uint8Array(await new Response(new Blob([b as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream(fmt))).arrayBuffer());
const deflate = async (b: Uint8Array) => new Uint8Array(await new Response(new Blob([b as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function png(w: number, h: number, colorType: number, idat: Uint8Array): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length), dv = new DataView(out.buffer);
    dv.setUint32(0, data.length); out.set(new TextEncoder().encode(type), 4); out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length))); return out;
  };
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = colorType;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}

/** The best photo-like image inside a PDF. */
export async function photoFromPdf(pdf: Uint8Array): Promise<Img | null> {
  const s = new TextDecoder('latin1').decode(pdf);
  const cands: { w: number; h: number; start: number; len: number; kind: string; colors: number; pred: boolean }[] = [];
  const re = /\/Subtype\s*\/Image/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const from = s.lastIndexOf('<<', m.index), st = s.indexOf('stream', m.index);
    if (from < 0 || st < 0 || st - from > 4000) continue;
    const dict = s.slice(from, st);
    const num = (k: string) => Number(new RegExp(`/${k}\\s+(\\d+)`).exec(dict)?.[1] || 0);
    const w = num('Width'), h = num('Height');
    let start = st + 6; if (s[start] === '\r') start++; if (s[start] === '\n') start++;
    const lenM = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
    const len = lenM ? Number(lenM[1]) : s.indexOf('endstream', start) - start;
    const kind = /DCTDecode/.test(dict) ? 'jpeg' : /FlateDecode/.test(dict) && !/\/Filter\s*\[[^\]]*\/\w+\s+\/\w+/.test(dict) && num('BitsPerComponent') === 8 && /DeviceRGB|DeviceGray/.test(dict) && !/\/Indexed/.test(dict) ? 'flate' : '';
    if (!kind || w < 60 || h < 60 || len <= 0) continue;
    cands.push({ w, h, start, len, kind, colors: /DeviceGray/.test(dict) ? 1 : 3, pred: /\/Predictor\s+1[0-5]/.test(dict) });
  }
  // a portrait or square picture, the biggest first
  cands.sort((a, b) => score(b) - score(a));
  for (const c of cands.filter((x) => x.h / x.w >= 0.75 && x.h / x.w <= 2)) {
    const raw = pdf.subarray(c.start, c.start + c.len);
    if (c.kind === 'jpeg') return { bytes: raw.slice(), type: 'image/jpeg' };
    try {
      let px = await inflate(raw, 'deflate');
      const row = c.w * c.colors;
      let lines: Uint8Array;
      if (c.pred) lines = px; // already PNG scanlines with a filter byte each
      else { lines = new Uint8Array((row + 1) * c.h); for (let y = 0; y < c.h; y++) lines.set(px.subarray(y * row, (y + 1) * row), y * (row + 1) + 1); }
      if (lines.length < (row + 1) * c.h) continue;
      px = await deflate(lines.subarray(0, (row + 1) * c.h));
      return { bytes: png(c.w, c.h, c.colors === 3 ? 2 : 0, px), type: 'image/png' };
    } catch { /* try the next */ }
  }
  return null;
}
const score = (c: { w: number; h: number }) => { const r = c.h / c.w; return c.w * c.h * (r >= 0.7 && r <= 1.8 ? 3 : r >= 0.5 && r <= 2.2 ? 1 : 0.1); };

/** The largest picture in a .docx (a zip: word/media/*). */
export async function photoFromDocx(zip: Uint8Array): Promise<Img | null> {
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let eocd = -1; for (let i = zip.length - 22; i >= Math.max(0, zip.length - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return null;
  let p = dv.getUint32(eocd + 16, true); const n = dv.getUint16(eocd + 10, true);
  const pics: { off: number; method: number; csize: number; usize: number; name: string }[] = [];
  for (let i = 0; i < n && dv.getUint32(p, true) === 0x02014b50; i++) {
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
    const nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(zip.subarray(p + 46, p + 46 + nl));
    if (/^word\/media\/.+\.(jpe?g|png)$/i.test(name)) pics.push({ off, method, csize, usize, name });
    p += 46 + nl + el + cl;
  }
  pics.sort((a, b) => b.usize - a.usize);
  for (const best of pics.slice(0, 8)) {
    const data = best.off + 30 + dv.getUint16(best.off + 26, true) + dv.getUint16(best.off + 28, true);
    const raw = zip.subarray(data, data + best.csize);
    const bytes = best.method === 8 ? await inflate(raw, 'deflate-raw') : raw.slice();
    const size = imageSize(bytes);
    if (size && size.h / size.w >= 0.75 && size.h / size.w <= 2 && size.w >= 60) return { bytes, type: /png$/i.test(best.name) ? 'image/png' : 'image/jpeg' };
  }
  return null;
}

/** Finds and reads the trainee's photo. Returns null when there is none to find. */
export async function traineePhoto(settings: Record<string, string>, fullName: string, links: { photo?: string; resume?: string }): Promise<Img | null> {
  if (!settings.google_sa_key) return null;
  const token = await accessToken(parseSaKey(settings.google_sa_key));
  const ids = [driveIdOf(links.photo || ''), driveIdOf(links.resume || '')].filter(Boolean);
  if (!ids.length) {
    // a file shared with the robot account whose name holds the trainee's first and last name
    const parts = fullName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^A-Za-z]+/).filter(Boolean);
    if (parts.length < 2) return null;
    const q = `name contains '${parts[0].replace(/'/g, "\\'")}' and name contains '${parts[parts.length - 1].replace(/'/g, "\\'")}' and trashed = false and mimeType != 'application/vnd.google-apps.spreadsheet' and mimeType != 'application/vnd.google-apps.folder'`;
    const list = await (await g(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType)&pageSize=20&supportsAllDrives=true&includeItemsFromAllDrives=true&corpora=allDrives`, token)).json<any>();
    const files = (list.files || []) as { id: string; name: string; mimeType: string }[];
    // a resume or CV first, then a photo, then anything else
    ids.push(...files.filter((f) => rank(f.name) < 2).sort((a, b) => rank(a.name) - rank(b.name)).map((f) => f.id));
  }
  for (const id of ids.slice(0, 4)) {
    try {
      const meta = await (await g(`https://www.googleapis.com/drive/v3/files/${id}?fields=mimeType,size&supportsAllDrives=true`, token)).json<any>();
      const mt = String(meta.mimeType || '');
      if (Number(meta.size || 0) > 15_000_000) continue;
      if (/^image\/(png|jpe?g|gif|webp)$/.test(mt)) return { bytes: new Uint8Array(await (await g(`https://www.googleapis.com/drive/v3/files/${id}?alt=media&supportsAllDrives=true`, token)).arrayBuffer()), type: mt }; // a linked photo is used as it is
      const url = mt === 'application/vnd.google-apps.document' ? `https://www.googleapis.com/drive/v3/files/${id}/export?mimeType=application/pdf` : `https://www.googleapis.com/drive/v3/files/${id}?alt=media&supportsAllDrives=true`;
      const bytes = new Uint8Array(await (await g(url, token)).arrayBuffer());
      const img = bytes[0] === 0x25 && bytes[1] === 0x50 ? await photoFromPdf(bytes) : bytes[0] === 0x50 && bytes[1] === 0x4b ? await photoFromDocx(bytes) : null;
      if (img) return img;
    } catch { /* next file */ }
  }
  return null;
}
/** Width and height of a JPEG or PNG. */
export function imageSize(b: Uint8Array): { w: number; h: number } | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b[0] === 0x89 && b[1] === 0x50) return { w: dv.getUint32(16), h: dv.getUint32(20) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const mk = b[i + 1];
      if (mk >= 0xc0 && mk <= 0xcf && mk !== 0xc4 && mk !== 0xc8 && mk !== 0xcc) return { h: dv.getUint16(i + 5), w: dv.getUint16(i + 7) };
      i += 2 + dv.getUint16(i + 2);
    }
  }
  return null;
}
/** Never an ID or another private paper, nor a picture of a test result: only a resume, then a photo. */
export const rank = (name: string) => (isPrivatePaper(name) || testOf(name) ? 9 : /\bresume|\bcv\b|curriculum|hoja de vida/i.test(words(name)) ? 0 : /\b(photo|picture|pic|headshot)\b|\b2 ?x ?2\b/i.test(words(name)) ? 1 : 2);
