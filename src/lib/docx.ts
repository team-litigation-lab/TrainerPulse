/**
 * A small .docx writer for the blocks of planText.ts: headings, texts, lists, fact tables and tables on US Letter, with page
 * numbers. Word, Google Docs and Pages open it. No library: the parts are zipped by the writer of the .xlsx files.
 */
import type { Block, Line } from './planText';
import { zipStore } from './xlsx';

const NAVY = '0F2148', PALE = 'E8EEFB', FACT = 'F4F7FC', LINE = 'C3CCDA', GRAY = '5E6985', GOLD = 'E8B54A', CREAM = 'FDF4E0';
const WIDTH = 10080; // US Letter with margins of 0.75 inch, in twentieths of a point
// eslint-disable-next-line no-control-regex
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const run = (text: string, look = '') => (text ? `<w:r>${look && `<w:rPr>${look}</w:rPr>`}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>` : '');
/** A line that breaks where the trainer's notes did. */
const runs = (text: string, look = '') => text.split(/\r?\n/).map((t, k) => (k ? `<w:r><w:br/></w:r>${run(t, look)}` : run(t, look))).join('');
const line = (x: Line, look = '') => (typeof x === 'string' ? runs(x, look) : `${run(x[1] ? `${x[0]} ` : x[0], '<w:b/>')}${runs(x[1], look)}`);
const para = (style: string, inner: string, more = '') => `<w:p><w:pPr><w:pStyle w:val="${style}"/>${more}</w:pPr>${inner}</w:p>`;
const border = (side: string, size: number, color: string, space = 0) => `<w:${side} w:val="single" w:sz="${size}" w:space="${space}" w:color="${color}"/>`;

/** A table of facts stays on one page. */
function table(cols: number[], rows: { cells: string[]; head?: boolean }[], facts = false): string {
  const widths = cols.map((c) => Math.round((c * WIDTH) / 100)); widths[widths.length - 1] += WIDTH - widths.reduce((a, b) => a + b, 0);
  const cell = (text: string, k: number, head: boolean | undefined, whole: boolean) => {
    const fill = head ? NAVY : facts && !k ? FACT : '';
    return `<w:tc><w:tcPr><w:tcW w:w="${widths[k]}" w:type="dxa"/>${fill && `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>`}</w:tcPr>${para('Cell', runs(text, head ? '<w:b/><w:color w:val="FFFFFF"/>' : facts && !k ? '<w:b/>' : ''), whole ? '<w:keepNext/>' : '')}</w:tc>`;
  };
  return `<w:tbl><w:tblPr><w:tblW w:w="${WIDTH}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => border(s, 4, LINE)).join('')}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="50" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>`
    + `<w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`
    + rows.map((r, n) => `<w:tr><w:trPr><w:cantSplit/>${r.head ? '<w:tblHeader/>' : ''}</w:trPr>${r.cells.map((t, k) => cell(t, k, r.head, facts && n < rows.length - 1)).join('')}</w:tr>`).join('')
    + `</w:tbl>${para('Gap', '')}`; // two tables in a row would become one
}

const LISTS = { dot: 1, num: 2, box: 3 } as const;
/** `foot`: what stands at the bottom of every page, next to its number. */
export function docxBlob(blocks: Block[], title: string, foot: string): Blob {
  const nums: number[] = []; // every numbered list starts at 1 again: a list of its own each time
  const body = blocks.map((b) => {
    if (b.k === 'title') return para('Title', run(b.text)) + para('Subtitle', run(b.sub));
    if (b.k === 'h') return para(`Heading${b.level}`, `${run(b.text)}${b.tag ? `<w:r><w:tab/></w:r>${run(b.tag, `<w:b w:val="0"/><w:sz w:val="${b.level === 1 ? 20 : 18}"/>`)}` : ''}`);
    if (b.k === 'p') return para(b.tone === 'say' ? 'Say' : b.tone === 'key' ? 'Key' : b.tone === 'quiet' ? 'Quiet' : 'Normal', line(b.text), typeof b.text !== 'string' && !b.text[1] ? '<w:keepNext/>' : '');
    if (b.k === 'facts') return table([21, 79], b.rows.map((r) => ({ cells: r })), true);
    if (b.k === 'table') return table(b.cols, [{ cells: b.head, head: true }, ...b.rows.map((cells) => ({ cells }))]);
    const id = b.mark === 'num' ? 3 + nums.push(1) : LISTS[b.mark];
    return b.items.map((x) => para('ListParagraph', line(x), `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${id}"/></w:numPr>`)).join('');
  }).join('');
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const top = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', pack = 'http://schemas.openxmlformats.org/package/2006';
  const kind = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
  const style = (id: string, name: string, ppr: string, rpr = '', based = 'Normal') => `<w:style w:type="paragraph"${id === 'Normal' ? ' w:default="1"' : ''} w:styleId="${id}"><w:name w:val="${name}"/>${id === 'Normal' ? '' : `<w:basedOn w:val="${based}"/>`}<w:qFormat/><w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
  const gap = (before: number, after: number, lines = 264) => `<w:spacing w:before="${before}" w:after="${after}" w:line="${lines}" w:lineRule="auto"/>`;
  const band = (fill: string) => `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>`, right = `<w:tabs><w:tab w:val="right" w:pos="${WIDTH - 100}"/></w:tabs>`;
  const styles = `${top}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>`
    + style('Normal', 'Normal', gap(0, 100))
    + style('Title', 'Title', gap(0, 40, 240), `<w:b/><w:color w:val="${NAVY}"/><w:sz w:val="40"/>`)
    + style('Subtitle', 'Subtitle', gap(0, 160, 240), `<w:color w:val="${GRAY}"/><w:sz w:val="23"/>`)
    + style('Heading1', 'heading 1', `<w:keepNext/><w:keepLines/>${band(NAVY)}${right}${gap(320, 140, 300)}<w:outlineLvl w:val="0"/>`, '<w:b/><w:color w:val="FFFFFF"/><w:sz w:val="28"/>')
    + style('Heading2', 'heading 2', `<w:keepNext/><w:keepLines/>${band(PALE)}${right}${gap(260, 100, 276)}<w:outlineLvl w:val="1"/>`, `<w:b/><w:color w:val="${NAVY}"/><w:sz w:val="24"/>`)
    + style('Heading3', 'heading 3', `<w:keepNext/><w:keepLines/>${right}${gap(160, 60, 252)}<w:outlineLvl w:val="2"/>`, `<w:b/><w:color w:val="1D3F86"/><w:sz w:val="23"/>`)
    + style('Quiet', 'Quiet', gap(0, 100), `<w:color w:val="${GRAY}"/>`)
    + style('Say', 'Say', `<w:pBdr>${border('left', 18, GOLD, 8)}</w:pBdr>${gap(40, 100)}<w:ind w:left="240"/>`, '<w:i/>')
    + style('Key', 'Key', `<w:keepLines/><w:pBdr>${border('left', 18, GOLD, 6)}</w:pBdr>${band(CREAM)}${gap(60, 140)}<w:ind w:left="180"/>`)
    + style('ListParagraph', 'List Paragraph', gap(0, 50))
    + style('Cell', 'Cell', gap(0, 0, 252), '<w:sz w:val="20"/>')
    + style('Gap', 'Gap', gap(0, 0, 200), '<w:sz w:val="12"/>')
    + style('Footer', 'footer', `<w:tabs><w:tab w:val="right" w:pos="${WIDTH}"/></w:tabs>${gap(0, 0, 240)}`, `<w:color w:val="${GRAY}"/><w:sz w:val="17"/>`)
    + '</w:styles>';
  const list = (id: number, fmt: string, text: string, font = '') => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="460" w:hanging="320"/></w:pPr>${font && `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}" w:hint="eastAsia"/></w:rPr>`}</w:lvl></w:abstractNum>`;
  const numbering = `${top}<w:numbering ${NS}>${list(1, 'bullet', '•')}${list(2, 'decimal', '%1.')}${list(3, 'bullet', '☐', 'MS Gothic')}${[1, 2, 3].map((n) => `<w:num w:numId="${n}"><w:abstractNumId w:val="${n}"/></w:num>`).join('')}`
    + `${nums.map((_, k) => `<w:num w:numId="${k + 4}"><w:abstractNumId w:val="2"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`).join('')}</w:numbering>`;
  const field = (code: string) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
  const files: [string, string][] = [
    ['[Content_Types].xml', `${top}<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${kind}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${kind}.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="${kind}.numbering+xml"/><Override PartName="/word/footer1.xml" ContentType="${kind}.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
    ['_rels/.rels', `${top}<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="${pack}/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`],
    ['docProps/core.xml', `${top}<cp:coreProperties xmlns:cp="${pack}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title><dc:creator>TrainerPulse</dc:creator></cp:coreProperties>`],
    ['word/document.xml', `${top}<w:document ${NS}><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="540" w:footer="540" w:gutter="0"/></w:sectPr></w:body></w:document>`],
    ['word/_rels/document.xml.rels', `${top}<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${rel}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${rel}/numbering" Target="numbering.xml"/><Relationship Id="rId3" Type="${rel}/footer" Target="footer1.xml"/></Relationships>`],
    ['word/styles.xml', styles],
    ['word/numbering.xml', numbering],
    ['word/footer1.xml', `${top}<w:ftr ${NS}>${para('Footer', `${run(foot)}<w:r><w:tab/></w:r>${run('Page ')}${field('PAGE')}${run(' of ')}${field('NUMPAGES')}`)}</w:ftr>`],
  ];
  return new Blob([zipStore(files) as Uint8Array<ArrayBuffer>], { type: `${kind}.document` });
}
