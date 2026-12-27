/* ============================================================
   TrainerPulse → Google Sheets reports (Legal Support Help branding)
   One Google Sheet just for the trainers: "LSH TrainerPulse — Trainer
   Reports". Each report TrainerPulse sends refreshes its own tabs in that
   sheet (e.g. Attendance Summary, Attendance Log, Red Flags), fully
   formatted in the LSH branding, and TrainerPulse opens it at that tab.
   The sheet is made on the first run in YOUR Drive (folder "TrainerPulse
   Reports"); share it with the trainers from Google Sheets. To use a sheet
   you already have, add the script property REPORT_SHEET_ID = its ID (the
   long part of its link between /d/ and /edit).

   Set up (once, in the Google account that should own the reports):
     1. Go to https://script.google.com → New project. Paste this whole
        file in place of what's there. Click 💾 Save.
     2. In TrainerPulse → Portal Sync & Settings → Google Sheets reports,
        click "Generate report key" and copy the key.
     3. Here: ⚙ Project Settings → Script properties → Add script property:
          Property  TRAINERPULSE_REPORT_KEY   Value  <the key>
     4. Choose the function "testReport" and click ▶ Run. Allow the
        permissions (spreadsheets, Drive). The trainers' sheet is created
        with a sample tab; the log (View → Logs) shows its link.
     5. Deploy → New deployment → ⚙ Select type: Web app.
          Execute as: Me      Who has access: Anyone
        Click Deploy and copy the Web app URL (ends in /exec).
     6. Paste that URL in TrainerPulse → Google Sheets reports → Save.
   Only requests carrying the report key are accepted.
   After editing this script: Deploy → Manage deployments → ✏ → Version:
   New version → Deploy (the URL stays the same).
   ============================================================ */
var FOLDER_NAME = 'TrainerPulse Reports';
var SHEET_NAME = 'LSH TrainerPulse — Trainer Reports';
var BRAND = {
  font: 'IBM Plex Sans',
  navy: '#0f2148', navyMid: '#132a5c', navyDeep: '#081226',
  gold: '#f5c451', orange: '#f97316',
  band: '#f4f6fb', line: '#dbe2ef', ink: '#0f1a33', muted: '#c9d3e8',
};
var GOOD = ['Present', 'Endorsed to Client', 'Endorsed to VLF', 'Resolved', 'Done', 'Completed', 'Deployed', 'On Track', 'Closed', 'Retained', 'Graduated', 'Active', 'Improved', 'Slight Improvement', 'Mitigating', 'Planned'];
var WARN = ['Late', 'Late with Notice', 'Late with Notif', 'Medium', 'In Progress', 'Needs Support', 'Monitoring', 'On Hold', 'OOO', 'Excused', 'Pending', 'Normal',
  'Early Out', 'Tech Issue', 'Power Outage', 'Internet Outage', 'Device Issue', 'Absent with Notice', 'Transferred', 'Transferred to Next Batch', 'Early Out - POC Approved', 'Undertime - POC Approved', 'Sick Leave', 'RL', 'Absent with Notif', 'Still Observed', 'No Change', 'Stayed the Same', 'Watch'];
var BAD = ['Absent', 'NCNS', 'Late without Notice', 'No Response to Job Offer', 'High', 'Critical', 'Urgent', 'At Risk', 'Overdue', 'Escalated', 'Open', 'Dropped', 'Terminated',
  'Undertime - No Approval', 'EOP', 'To Do', 'Declined'];

function doGet() {
  return ContentService.createTextOutput('TrainerPulse reports script is running.');
}

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var key = PropertiesService.getScriptProperties().getProperty('TRAINERPULSE_REPORT_KEY');
    if (!key) return out_({ ok: false, error: 'TRAINERPULSE_REPORT_KEY is not set in the script properties.' });
    if (body.key !== key) return out_({ ok: false, error: 'Wrong report key.' });
    if (body.ping) return out_({ ok: true, ping: true });
    var res = build_(body.report || {});
    return out_({ ok: true, url: res.url, id: res.id });
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message || err) });
  }
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function folder_() {
  var it = DriveApp.getFoldersByName(FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER_NAME);
}

/** The trainers' report sheet: the one in REPORT_SHEET_ID, else made once and remembered. */
function book_(timeZone) {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('REPORT_SHEET_ID');
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) { /* removed or no access: make a new one */ } }
  var ss = SpreadsheetApp.create(SHEET_NAME);
  if (timeZone) ss.setSpreadsheetTimeZone(timeZone);
  DriveApp.getFileById(ss.getId()).moveTo(folder_());
  props.setProperty('REPORT_SHEET_ID', ss.getId());
  ss.getSheets()[0].setName('_tp_blank');
  return ss;
}

/** Writes each section of the report as its own tab, replacing that tab if it is already there. */
function build_(report) {
  var title = report.title || 'TrainerPulse Report';
  var stamp = Utilities.formatDate(new Date(), report.timeZone || Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
  var ss = book_(report.timeZone);
  var sections = report.sections && report.sections.length ? report.sections : [{ name: title, columns: [{ title: 'Note' }], rows: [] }];
  var firstTab = null;
  sections.forEach(function (sec, i) {
    var name = String(sec.name || title).replace(/[\[\]\*\?\/\\:]/g, ' ').slice(0, 90);
    var old = ss.getSheetByName(name);
    var at = old ? old.getIndex() - 1 : ss.getSheets().length;
    var sh = ss.insertSheet(name + ' (new)', at);
    if (old) ss.deleteSheet(old);
    sh.setName(name);
    sheet_(sh, sec, report, title, stamp);
    sh.setTabColor(i % 2 ? BRAND.orange : BRAND.navy);
    if (!firstTab) firstTab = sh;
  });
  var blank = ss.getSheetByName('_tp_blank');
  if (blank && ss.getSheets().length > 1) ss.deleteSheet(blank);
  ss.setActiveSheet(firstTab);
  return { id: ss.getId(), url: ss.getUrl() + '#gid=' + firstTab.getSheetId() };
}

function toDate_(v) {
  var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : v;
}

function sheet_(sh, sec, report, title, stamp) {
  var cols = (sec.columns || []).map(function (c) { return typeof c === 'string' ? { title: c, type: 'text' } : c; });
  if (!cols.length) cols = [{ title: 'Note', type: 'text' }];
  var n = Math.max(cols.length, 3);
  var rows = (sec.rows || []).map(function (r) {
    return cols.map(function (c, j) {
      var v = r[j];
      if (v === null || v === undefined) return '';
      return c.type === 'date' && v ? toDate_(v) : v;
    });
  });
  var HEAD = 5;
  var last = HEAD + Math.max(rows.length, 1);

  // Trim the grid to what is used, then style everything in the brand font.
  if (sh.getMaxColumns() > n) sh.deleteColumns(n + 1, sh.getMaxColumns() - n);
  if (sh.getMaxRows() > last + 2) sh.deleteRows(last + 3, sh.getMaxRows() - last - 2);
  sh.setHiddenGridlines(true);
  sh.getRange(1, 1, sh.getMaxRows(), n).setFontFamily(BRAND.font).setFontColor(BRAND.ink).setFontSize(10).setVerticalAlignment('middle');

  // Row 1: logo + title on navy. Row 2: department, scope, generated time. Row 3: orange rule.
  sh.getRange(1, 1, 2, n).setBackground(BRAND.navy);
  sh.setRowHeight(1, 56);
  if (report.logo) sh.getRange(1, 1).setFormula('=IMAGE("' + report.logo + '", 1)');
  sh.getRange(1, 2, 1, n - 1).merge().setValue(title + (sec.name && sec.name !== title ? '  ·  ' + sec.name : ''))
    .setFontColor('#ffffff').setFontSize(16).setFontWeight('bold');
  sh.getRange(2, 1, 1, n).merge().setValue('LEGAL SUPPORT HELP  ·  TRAINING DEPARTMENT  ·  ' + (report.subtitle || '') + '  ·  Generated ' + stamp)
    .setBackground(BRAND.navyMid).setFontColor(BRAND.muted).setFontSize(9).setFontWeight('bold');
  sh.setRowHeight(2, 24);
  sh.getRange(3, 1, 1, n).setBackground(BRAND.orange);
  sh.setRowHeight(3, 4);
  sh.setRowHeight(4, 10);

  // Header row.
  var head = sh.getRange(HEAD, 1, 1, cols.length);
  head.setValues([cols.map(function (c) { return c.title; })])
    .setBackground(BRAND.navy).setFontColor('#ffffff').setFontWeight('bold').setWrap(true)
    .setBorder(null, null, true, null, null, null, BRAND.gold, SpreadsheetApp.BorderStyle.SOLID_THICK);
  sh.setRowHeight(HEAD, 34);
  sh.setFrozenRows(HEAD);

  if (!rows.length) {
    sh.getRange(HEAD + 1, 1, 1, n).merge().setValue('No records for this range.').setFontStyle('italic').setFontColor('#6b7280');
  } else {
    var body = sh.getRange(HEAD + 1, 1, rows.length, cols.length);
    body.setValues(rows);
    body.setBorder(null, null, true, null, null, true, BRAND.line, SpreadsheetApp.BorderStyle.SOLID);
    for (var r = 0; r < rows.length; r += 2) sh.getRange(HEAD + 2 + r, 1, 1, cols.length).setBackground(r + 1 < rows.length ? BRAND.band : null);
    sh.setRowHeightsForced(HEAD + 1, rows.length, 26);
    var rules = [];
    cols.forEach(function (c, j) {
      var col = sh.getRange(HEAD + 1, j + 1, rows.length, 1);
      if (c.type === 'date') col.setNumberFormat('mmm d, yyyy').setHorizontalAlignment('left');
      else if (c.type === 'percent') col.setNumberFormat('0.0"%"').setHorizontalAlignment('right');
      else if (c.type === 'money') col.setNumberFormat('"' + (report.currency || '$') + '"#,##0').setHorizontalAlignment('right');
      else if (c.type === 'number') col.setNumberFormat('#,##0.##').setHorizontalAlignment('right');
      else if (c.type === 'status') {
        col.setHorizontalAlignment('center').setFontWeight('bold');
        [[GOOD, '#e4f5ea', '#0a7d33'], [WARN, '#fdf1d3', '#9a6300'], [BAD, '#fde7e7', '#c22b2b']].forEach(function (g) {
          g[0].forEach(function (word) {
            rules.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(word).setBackground(g[1]).setFontColor(g[2]).setRanges([col]).build());
          });
        });
      }
    });
    if (rules.length) sh.setConditionalFormatRules(rules);
  }

  // Column widths: fit the content, within limits; long text wraps.
  sh.autoResizeColumns(1, cols.length);
  for (var j = 1; j <= n; j++) {
    var w = sh.getColumnWidth(j) + 24;
    if (j === 1) w = Math.max(w, 120);
    if (w > 340) { w = 340; sh.getRange(HEAD + 1, j, Math.max(rows.length, 1), 1).setWrap(true); }
    sh.setColumnWidth(j, Math.max(w, 96));
  }
  if (rows.length) sh.setRowHeightsForced(HEAD + 1, rows.length, 26);
}

/** Run once from the editor: makes a sample report so Google asks for the permissions. */
function testReport() {
  var res = build_({
    title: 'Sample Report', subtitle: 'All cohorts · setup test', logo: 'https://trainerpulse.legalsupporthelp.workers.dev/lsh-mark.png',
    sections: [{ name: 'Attendance Log', columns: [{ title: 'Date', type: 'date' }, { title: 'Trainee' }, { title: 'Status', type: 'status' }, { title: 'Time In' }, { title: 'Attendance Rate', type: 'percent' }],
      rows: [['2026-12-18', 'Sample Trainee', 'Present', '07:58:12', 100], ['2026-12-18', 'Another Trainee', 'Absent', '', 80]] }],
  });
  Logger.log('Trainer reports sheet: ' + res.url);
}
