# TrainerPulse

**Training Operations & Calibration Hub** — a centralized dashboard for a VA training team: daily calibration, trainee tracking, coaching logs and action plans, issue flagging, task delegation and scheduling, YTD / end-of-year reporting, and two-way sync with the Company / Trainee Portal.

Design philosophy: **Pulse → Drill Down → Act → Report → Sync.**

## Where it runs

TrainerPulse runs on **Cloudflare Workers** with a **D1** database: https://trainerpulse.legalsupporthelp.workers.dev

- The Worker (`worker/index.ts`) serves the JSON API and the built client (`dist/`).
- **One team password, no accounts.** Anyone on the team enters the shared team password once per device; the device then stays signed in until someone signs it out (*Portal Sync & Settings → Team access*, which lists every signed-in device) or the team password changes. Signing devices out and changing the team password both need the **Lead PIN** (8–12 digits), which only the Leads hold; it can be changed there too. The password is stored only as a PBKDF2 hash; 10 wrong tries from one network address lock it out for 15 minutes. Who's who is picked with *Viewing as* in the sidebar.
- On the first request the Worker creates the tables with just the four trainers (Matt, Mitch, Lei, Mikee) and no other data. Locally, `POST /api/dev/reset` (with `AUTH_DISABLED=1`) loads a full sample data set for trying things out.
- Pushing to `main` redeploys (Cloudflare Workers Builds). To deploy by hand: `npm run deploy`.
- Every pull request gets a preview built from its branch (`previews` in `wrangler.jsonc`). It has no database, so its page only says that it shows no data; the check on the pull request tells whether the branch builds and deploys.

## Local development

```bash
npm install
cp .dev.vars.example .dev.vars   # AUTH_DISABLED=1: skips the sign-in locally only
npm run dev
```

Open http://localhost:5173 (the Worker runs on 8787 with a local D1 database in `.wrangler/`). Delete `.wrangler/state` to start again from an empty database.

## Modules

| Sidebar item | What it does |
| --- | --- |
| **Home** | Daily Pulse Board (What's New / What's Up / What's for Tomorrow, with auto-pulled items), attendance snapshot, At-Risk / Spotlight VAs, urgent directives |
| **Trainee Tracker** | Master table by cohort: Learning Curve, a score out of 5 for every training and their average, action plan and status. Scores come from the courses on the Portal; Litigation, which is not on the Portal yet, and any other training without a Portal score are entered here (4.2, or points such as 186/224). Without a score, a time stamp on a training's days shows the trainee is in it (*Day 1 of 8*). VAs on a refresher are in a group of their own below the batches. Also the attendance matrix, Portal ID links and the slide-over profile drawer (trends, action plans, coaching & feedback, flags) |
| **Trainee Profiles** | One section per batch, newest first, with the training it is on today; the *Batch* dropdown shows one batch alone (it is the same choice as in the top bar). Each batch has a pale heading with an edge in its color, the same color as on the Tracker and the Trainer Calendar. In it, one card per trainee in training; click a batch or a name to fold or open it (*Expand All* / *Collapse All* at the top; each device remembers). Filled from the linked profile sheet (DOPE bird type, VARK style, experience, red flags) with coaching tips, plus the pictures in the trainee's Drive *Requirements* folder (DOPE, VARK, PC Specs, HS Running, MS License). Share both as a **Viewer** with the robot account; they are read every 15 minutes. Link one batch folder; the folders of other batches, and trainee folders kept elsewhere, only need to be shared with the robot and to have the batch ID in their name. IDs and other papers in the folder are never listed or shown |
| **Attendance** | Attendance sheet by cohort (two weeks or a month): exact Time In / Out from the Discord sheet, a mark for every kind of day (Late with or without Notice, Early Out, NCNS, Sick Leave, OOO, outages, …; see *What a day can be*), a list of the days with no Discord time stamp, a **Refreshers** section for VAs who are back for a training, Discord sheet import, CSV export |
| **Coaching Logs** | Filterable check-in logs with *Convert to Action Plan*, personalized action plans with nested milestones, templates, portal publishing and a print summary |
| **Trainee Flags** | Log and track trainee-side issues — Tech Issue, Tools & Access, Compliance, Other — with severity, owner, impact, status and resolution notes |
| **Dept. Operations** | The team's task board (Kanban with drag-and-drop, or table): what the Lead gives out, to one trainer or to all of them at once (one task each), and what a trainer adds here. Trainers' own workspace tasks aren't on it. |
| **Training Schedule** | The Trainer Calendar (Day / Week / Month): every batch's training days fill themselves in, with the day of the training, its hours and who logged in; click one for its log-ins. Trainers' own blocks beside them: click to add, drag to move. Also the Training Roadmap |
| **Personal Workspaces** | Per-trainer dashboard: urgent tasks from the manager, today's agenda and the tasks and events coming up, daily goals, pending tasks & plan check-ins, reminders. A task somebody adds for themselves shows only on their own workspace: nobody else gets it, the Lead included, until its **Show only on my workspace** box is unticked. A task from the Lead shows on the workspace of whoever it is for. `+ Add Trainer` creates a new workspace and adds the trainer everywhere |
| **Survey Summary** | What trainees answered in the training survey, as averages: by question, by trainer, by month and by year, for every batch or one. Trainees fill it in on LSH Nexus or from its link. Who sent it and what they wrote open in a pop-up, with the Lead PIN. The menu shows each trainer how many have come in since they last opened it |
| **YTD Analytics & Reports** | KPI strip, four charts, four exportable report tables (CSV), cost entries, feedback logs, printable EOY report |
| **Common Links** | Curriculum, SOPs & rubrics, management updates with per-trainer "Mark as Read" tracking |
| **Portal Sync & Settings** | Connection settings, sync rule toggles, audit log with retry |

The top bar holds the batch filter, date range (YTD / Q1–Q4 / Custom), global search, the live Portal Sync pill with **Sync Now**, and the Quick Action menu.

## Which training a batch is on

Each batch goes through Foundational, Litigation, Medsum, Settlement, Case Management and EA/PA, one after the other, on working days. *Training Days* on the Attendance page has the days, and the calendar, attendance, expected hours and scores all follow them ([`src/lib/program.ts`](src/lib/program.ts)). A training moves by itself to the day most of the batch started its course on the Portal ([`worker/services/tracks.ts`](worker/services/tracks.ts), after each Portal sync; kept in `cohorts.tracks`). Litigation is still taught from the deck, so it follows Foundational, and a time stamp on its days means the trainee is in it. A start date set by hand always stays, and ends the training before it. When a course is opened more than 20 working days later than planned, the time between counts as a break, not as more days of the training before it (an old batch that comes back for one course, for example).

The Portal's records are only read. Cloudflare's free plan answers "which records are there" 1,000 times a day for the whole account, so TrainerPulse asks once an hour, when someone clicks *Sync Portal*, and when a new trainee comes in (13 requests or so each time); the course records it knows are read on every sync.

## Discord attendance sheet

Trainees' exact time stamps come from the Discord attendance sheet. Only **trainees** are kept: a name must match a trainee's full name or their *Discord Name* (set on the trainee); trainers and staff are skipped, and so is any row whose role column doesn't say trainee. Each trainee's first time stamp of the day (or first log-in message) is Time In; the last log-out message (or the day's last time stamp) is Time Out. A new day is Present, or Late after the start of its expected hours.

Every 15 minutes the app reads two tabs of the sheet: the time stamps tab, which lists only today's log-ins, and the last week of the log tab, which has every log-in and log-out. The app found the time stamps tab by its columns and remembers it. When that tab is empty or can't be opened for a moment, the run goes on with the log alone, which misses nothing. Only when it has had nothing new for three training days (days off don't count) does the app look through every tab for one with newer log-ins: by itself at most every six hours, or at once with *Read Now* in Portal Sync & Settings. A tab with no log-ins in those days, such as an old copy, never takes its place, and a list of an older day changes nothing. Times only widen (earliest log-in, latest log-out); a status or reason a trainer set stays. A training day with no time stamp counts as NCNS by itself, but only for trainees who are on the sheet: never before their batch's first time stamp, nor, for someone who has just joined a batch, for the days before they came. When someone logs out and comes back the same day, the time in between is kept in `attendance_records.sessions` and is not counted.

Two ways in, both needing only **view** access to the sheet:

1. **Import Discord Sheet** on the Attendance page: paste copied cells or upload the sheet's CSV, check the columns and preview, save.
2. **15-minute sync**: [`public/discord-attendance-sync.gs`](public/discord-attendance-sync.gs), a Google Apps Script created in the trainer's own Google account (script.google.com). It reads the sheet and posts to `POST /api/hooks/discord-attendance` with the sheet key from *Portal Sync & Settings → Discord attendance sheet*. Set-up steps are at the top of the script and on that card.

**No time stamp → NCNS, until a trainer says otherwise.** A training day of the last two weeks that counts as NCNS only because there is no time stamp (today once it's past *Flag "no time stamp" after*) shows on Home and on the Attendance page, with the *Change to…* list. Each trainer sees their own cohorts first.

**What a day can be.** One list ([`src/lib/dayMarks.ts`](src/lib/dayMarks.ts)) is behind the grid, the *Change to…* list in a day's pop-up, the color key, the exported sheet and the reports:

| Group | Marks |
| --- | --- |
| Came In | P Present · L Late · LN Late with Notice · LX Late without Notice · EO Early Out |
| Did Not Come In | NC NCNS · SL Sick Leave · AN Absent with Notice · OOO |
| Could Not Work | TI Tech Issue · PO Power Outage · IO Internet Outage · DI Device Issue |
| Left The Training | EC Endorsed to Client · VLF Endorsed to VLF · TB Transferred to Next Batch · NR No Response to Job Offer · EOP · RL |

A late day is only *Late* until a trainer says whether there was notice, with the two buttons in the day's pop-up or in *Today's Watch*. A last log-out more than 5 minutes before the expected end makes the day *Early Out* by itself once it is over; on a day that is also late, only the log-out time changes color. If leaving early was fine, set the day to Present. A log-out around noon on a day that goes on until 5:00 PM is taken for lunch. *OOO* is what the Portal calls Excused: it counts neither for nor against the attendance rate. A day of an outage, a tech or a device issue counts as attended with a log-in, and like OOO without one. Changing a day changes nothing else, and *Clear* brings back what the Discord sheet says.

**Leaving, coming back, moving to the next batch.** The second half of *Change to…* counts from that day on: the training ends (RL, EOP, No Response to Job Offer, Endorsed to Client, Endorsed to VLF, Transferred to Next Batch) or goes on again (*Return to Training*). The days in between are kept in the trainee's history (`trainees.moves`, rules in [`src/lib/moves.ts`](src/lib/moves.ts)), and none of them is ever NCNS. *Return to Training* or *Clear* on the very day someone left takes it back altogether, for a wrong click. Someone *Transferred to Next Batch* waits until the Portal has them in another batch, or until a trainer adds their name to it (*Add Names*) or changes the batch on their record; then they are in training there, and the batch they left keeps their row up to the day they left. For the first day in the new batch nothing is assumed: NCNS counts only once they have logged in there.

**Which day it is.** Every day is a day of the training, in its time zone (US Eastern, the *Sheet time zone* in the settings): the log-ins, what someone does on the Portal, and "today" on every page and in every form, whatever time zone a computer or the server is set to. In Manila it is already the next day from 11 AM or noon Eastern on. In the code that is `trainingZone()` in the Worker and `todayStr()` on the pages.

**Refreshers.** A VA who is back for a training has the status *Refresher* and shows under *Refreshers* on the Attendance page and at the end of the Trainee Tracker, apart from the batches. Nothing is assumed about their attendance: no day is ever NCNS by itself. A training is followed from the day they open its course on the Portal, or from the first day a trainer gives it in *Training Days* on their row; it runs for its usual number of working days, longer while they still work in the course, and ends when they finish it there. On those days their Discord times count, and a day they work in the course is Present; on every other day nothing is kept, as VAs log in for their client work too. Without hours set in *Training Days* nobody is late, no log-out is overtime and no salary hours are counted. Someone the Portal sends for a batch whose training is over comes in as a refresher by itself; otherwise choose *Refresher* in the status menu, or *Add Trainees → Here For*. *Endorsed to Client* ends it; set back to *Refresher* within two weeks, it goes on as it was. The rules are in [`src/lib/refreshers.ts`](src/lib/refreshers.ts), the plan in `trainees.refresher`, saved only through `POST /api/refreshers/:id`.

**Expected hours and overtime.** Foundational runs 8:00 AM–5:00 PM and, from Litigation on, every training 8:00 AM–12:00 PM (Eastern). Which one counts on a day comes from the training the batch is on that day. *Expected Hours* on the Attendance page changes them for every batch or for one batch; *Training Days* changes any training of one batch. A log-out more than 5 minutes past the end (the minutes are set in *Expected Hours*) is overtime. It is red until the Lead, signed in, approves it, then green. The Lead decides in the window that comes up when there is something new, in the list on the Attendance page, or in the day's pop-up; *Approve Extension* on a batch approves a later end ahead of time. Overtime that is not approved is left out of the salary hours. Decisions are rows of `shift_extensions`, saved only through `POST /api/attendance/extensions`; the rules are in [`src/lib/overtime.ts`](src/lib/overtime.ts).

**The sync repairs itself, and pages stay current.** Should the sheet not have been read for 20 minutes, the next open page starts the reading again (at most once in 5 minutes). *Discord Sheet Sync Has Stopped* shows only when that has not helped for 40 minutes, with the reason. A page left open asks the server every two minutes, and at once when someone comes back to it, whether anything has changed (`GET /api/fresh`, a very small request), and loads the data again only then: never while a window is open or someone is typing. After an update, a page nobody has touched for 5 minutes moves on to the new version by itself. Nothing is asked while the page is out of sight, so this stays well inside the free plan.

**Crawlers check it all every hour.** Nine of them read what the app has and compare it with where it came from. None changes a record. They take turns, a few each quarter of an hour. Their last run is listed, with *Run Now*, on *Portal Sync & Settings* (the first six) and at the bottom of *Trainee Profiles* (the last three).

| Crawlers | What they check |
| --- | --- |
| Discord Sheet, Records, App | the sheet can be read and has its columns; two weeks of attendance have no missing days, odd times or days ahead; the app serves every screen |
| Refreshers, Calendar, Tracker | nobody back for a training is assumed absent; each batch's training days fit today and the Portal; every trainee's scores are there, and nobody is left waiting for their next batch |
| Sheet, Profile, App (Trainee Profiles) | the profile sheet's tabs and headings; each saved profile; pictures and photos, a few trainees an hour in turn |

A page says so only when a crawler finds something broken in it (*A Check Found A Problem*, with *Check Again*); what is only worth knowing stays in those lists. One run of the 15-minute job may make 50 requests and ask the database 50 times on the free plan, so what several parts need is read once (`Store.people()`), and look-ups that grow with the number of trainees take turns. The code is in [`attendanceCrawlers.ts`](worker/services/attendanceCrawlers.ts), [`trainingCrawlers.ts`](worker/services/trainingCrawlers.ts) and [`profileCrawlers.ts`](worker/services/profileCrawlers.ts).

## Trainee survey

`/survey` is a page of its own ([`survey.html`](survey.html), [`src/survey/`](src/survey)) that opens without signing in. Trainees say which batch they are in and who trained them, rate each of those trainers on a page of their own, then the training materials, LSH Nexus and the training as a whole. What they have filled in stays in their browser until it is sent.

- **On LSH Nexus** the same page shows inside Nexus's own (`survey.html` in the Training-Portal repository, *Training Survey* in the trainees' menu), with the trainee's batch filled in (`/survey#batch=B010127`). The two pages talk by `postMessage`: `{ trainingSurvey: { height } }` and `{ trainingSurvey: { show } }`, the place to scroll to. There is one survey, so what changes here changes there.
- **The questions** are in [`src/lib/survey.ts`](src/lib/survey.ts), which the page, the server and the results all read. Change the words of a question there at any time; one that asks something else needs an id of its own, or its answers are counted with the old ones.
- **Who reads what:** the dashboard shows only the summary, *Survey Summary*: `GET /api/survey/results` gives every trainer how often each rating was given, by batch and by month. Names and written answers leave the server only with the Lead PIN (`POST /api/survey/answers`); they are in no other answer of the API.
- **New ones** are counted next to *Survey Summary* in the menu, for each trainer on their own: opening the page clears the count (`survey_seen_<trainer>` in the settings keeps the last survey they have seen). An open page shows a new survey within two minutes.
- **The Google Form** that trainees answered before is in the summary too. `POST /api/survey/google-form` (Lead PIN) takes `{ pin, answers: [{ date, batch, name, ratings, comments }] }` and replaces all of them, so the whole list can be sent again when it has grown (an answer that was deleted here is then back). A rating there could be for several trainers, which counts for each of them, or for the training team without a name: that is trainer 0, *Whole Team*. What was written about several trainers at once is kept as `t.useful` and `t.advice`. These answers have ids below zero, so they are never new. Batches from before TrainerPulse are in the page's own dropdown, by their code.
- **Names and Comments** folds by month, with the newest open. Answers that only say "None" or "N/A" are left out there; its CSV file has them.
- **By month and by year:** a survey counts in the month it was sent, by the training days' time zone. The page opens on the newest year with surveys, with a row for each of its months; *All Years* has a row for each year. *Names and Comments* and both CSV files follow what is chosen.
- **Limits**, as anyone with the link can send one: 20 surveys an hour from one address (kept in memory, never with a survey), 120 an hour and 400 a day in all. A survey that is sent twice counts once.

## Portal integration

All portal traffic goes through one abstraction: [`worker/services/portalApi.ts`](worker/services/portalApi.ts).

- **Mock mode (default)** — a simulated portal, so Sync Now, Test Connection, the sync rules and the audit log all work with no credentials. Nothing leaves the app.
- **Live mode** — set `PORTAL_API_MODE` to `live` in `wrangler.jsonc` and deploy.

The Base URL, API token and webhook secret come from *Portal Sync & Settings* (stored server-side; secrets are never sent back to the browser) or from Worker secrets `PORTAL_BASE_URL`, `PORTAL_API_TOKEN`, `PORTAL_WEBHOOK_SECRET` (`npx wrangler secret put …`).

Live mode expects these REST endpoints on the portal (`Authorization: Bearer <token>`); adjust the paths in `LivePortalAdapter` if yours differ:

| Direction | Endpoint |
| --- | --- |
| Inbound | `GET /api/v1/health`, `/cohorts`, `/trainees`, `/assessments`, `/attendance?date=`, `/feedback?since=` |
| Outbound | `POST /api/v1/trainees/deployment-status`, `/action-plans`, `/resources` |

**Webhooks:** the portal can push events to `POST /api/webhooks/portal` with header `x-portal-signature` = hex HMAC-SHA256 of the raw body using the webhook secret. Supported events: `feedback.submitted`, `trainee.upserted`, `assessment.updated`, `attendance.checked_in`.

**Sign-in:** see *Where it runs* above. "Viewing as" starts on the signed-in trainer and can be changed.

## Architecture

```
worker/
  index.ts              Worker: API (bootstrap, CRUD, settings, sync, webhooks, Discord hook), static client
  auth.ts               Team password: hashing, device sessions, sign-out of devices, lockout
  db.ts                 D1 schema (normalized, foreign keys) + data helpers
  seed.ts               Schema creation and sample data (batched)
  discord.ts            Discord sheet import (trainees only)
  services/portalApi.ts Portal adapter interface, mock + live adapters
  services/sync.ts      Two-way sync jobs and audit logging
  services/survey.ts    The trainees' survey: checks and keeps the answers, counts the ratings
src/
  store.tsx             Single client store — every widget reads the same state
  lib/fresh.ts          Keeps an open page current: asks for changes, loads them, moves on to a new version
  lib/attendance.ts     Org attendance statuses, time stamp parsing, trainee matching (shared with the Worker)
  components/forms.tsx  Schema-driven create/edit forms with validation
  theme.css             Every color, light and dark; styles.css uses the names. Dark is for the screen only: prints and saved charts are light
  pages/                One file per module
  survey/               The survey page that trainees open (/survey), built from survey.html
public/discord-attendance-sync.gs  Google Apps Script for the Discord sheet
wrangler.jsonc          Worker, assets and D1 binding
```

Tech: React 18, TypeScript, Vite, Recharts, Cloudflare Workers, D1.
