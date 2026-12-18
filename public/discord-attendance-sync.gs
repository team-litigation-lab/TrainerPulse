/* ============================================================
   Discord attendance sheet → TrainerPulse
   Sends the trainees' time stamps from the Discord attendance sheet to
   TrainerPulse every 15 minutes. It only READS the sheet: you need view
   access, not ownership, and nothing in the sheet changes.
   TrainerPulse keeps trainees only (names that match a trainee); staff
   rows are ignored.

   Set up (once, signed in to a Google account that can open the sheet):
     1. In TrainerPulse → Attendance → Turn On Auto-Sync, click
        "Create Key & Copy Script". The copied script has the key built in.
     2. Go to https://script.google.com → New project. Select everything
        in the editor, paste, and click 💾 Save.
     3. Choose the function "setUp" and click ▶ Run. Allow the permissions
        Google asks for (read the sheet, connect to TrainerPulse, run on its
        own). It syncs now, then every 15 minutes.
   (Using this file without the button? Put the sheet key from TrainerPulse
   in KEY below, or in a script property named TRAINERPULSE_KEY.)
   "syncNow" syncs at any time; "stopSync" turns the 15-minute sync off.
   The Executions page (left bar) shows each run and what TrainerPulse said.
   ============================================================ */
var KEY = '';                          // filled in by "Create Key & Copy Script"
var SHEET_ID = '1s2919BfaxPvt3y5EeEfuxJeWpvn2Z0NVoo_tAXOfNOs';
var SHEET_GID = 564695155;              // the tab (the #gid= in the sheet's link)
var TRAINERPULSE_URL = 'https://trainerpulse.legalsupporthelp.workers.dev/api/hooks/discord-attendance';
var LAST_ROWS = 3000;                   // the newest rows sent each run (TrainerPulse ignores repeats)
var EVERY_MINUTES = 15;
// Columns are found from the header row. If a header isn't found, write its exact header text here.
var COLUMNS = { name: '', timestamp: '', text: '', role: '' };
var GUESS = {
  name: /^(trainee ?)?(full ?)?name$|display ?name|user ?name|member|author|discord ?name|nickname|^user$/i,
  timestamp: /time ?stamp|date ?time|^date$|^time$|logged ?at|posted|sent/i,
  text: /message|content|^text$|activity|action|remarks|^status$|log ?type|in ?\/ ?out/i,
  role: /^role$|position|designation|^type$|department|^team$/i
};

function setUp() {
  var n = syncNow();
  stopSync();
  ScriptApp.newTrigger('syncNow').timeBased().everyMinutes(EVERY_MINUTES).create();
  Logger.log('Synced ' + n + ' rows. It will sync again every ' + EVERY_MINUTES + ' minutes.');
}
function stopSync() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'syncNow') ScriptApp.deleteTrigger(t); });
}

function syncNow() {
  var key = KEY || PropertiesService.getScriptProperties().getProperty('TRAINERPULSE_KEY');
  if (!key) throw new Error('No key: use "Create Key & Copy Script" in TrainerPulse → Attendance, or add the TRAINERPULSE_KEY script property.');
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheets().filter(function (s) { return s.getSheetId() === SHEET_GID; })[0] || ss.getSheets()[0];
  var tz = ss.getSpreadsheetTimeZone();
  var lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  if (lastRow < 2) return 0;
  var head = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  var col = {};
  Object.keys(GUESS).forEach(function (k) {
    var want = String(COLUMNS[k] || '').trim().toLowerCase();
    for (var i = 0; i < head.length; i++) {
      var h = String(head[i]).trim();
      if (want ? h.toLowerCase() === want : GUESS[k].test(h)) { col[k] = i; break; }
    }
  });
  if (col.name === undefined || col.timestamp === undefined)
    throw new Error('Could not find the name and time stamp columns in: ' + head.join(' | ') + '. Write their headers in COLUMNS at the top.');
  var first = Math.max(2, lastRow - LAST_ROWS + 1);
  var values = sh.getRange(first, 1, lastRow - first + 1, lastCol).getValues();
  var shown = sh.getRange(first, 1, lastRow - first + 1, lastCol).getDisplayValues();
  var rows = [];
  values.forEach(function (v, i) {
    var name = String(shown[i][col.name] || '').trim(), ts = v[col.timestamp];
    if (!name || ts === '' || ts === null) return;
    // A real date/time cell is sent with the sheet's time zone, so TrainerPulse reads the exact moment.
    var stamp = Object.prototype.toString.call(ts) === '[object Date]' ? Utilities.formatDate(ts, tz, "yyyy-MM-dd'T'HH:mm:ssXXX") : String(shown[i][col.timestamp]).trim();
    var row = { name: name, timestamp: stamp };
    if (col.text !== undefined) row.text = String(shown[i][col.text] || '');
    if (col.role !== undefined) row.role = String(shown[i][col.role] || '');
    rows.push(row);
  });
  for (var s = 0; s < rows.length; s += 2000) {
    var res = UrlFetchApp.fetch(TRAINERPULSE_URL, {
      method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + key },
      payload: JSON.stringify({ rows: rows.slice(s, s + 2000) }), muteHttpExceptions: true
    });
    var out = {};
    try { out = JSON.parse(res.getContentText()); } catch (e) {}
    if (res.getResponseCode() !== 200) throw new Error('TrainerPulse said: ' + (out.error || ('HTTP ' + res.getResponseCode())));
    Logger.log('TrainerPulse saved ' + out.saved + ' trainee-day(s); skipped ' + out.skipped_names + ' non-trainee name(s).');
  }
  return rows.length;
}
