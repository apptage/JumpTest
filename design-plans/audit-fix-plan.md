# Platform audit: fix plan (draft for your agreement)

Status: **draft, nothing built yet.** Based on the full audit of 16 Dec 2026: every section as Admin, then
Developer (hammad khan), QA (Kainat Jabbar), Team Lead (Ahmed Hakim Ali) and Project Manager (Aarij Ahmed)
on staging data, plus read-only checks on production. The Manager role is not tested yet (no Manager account
on staging). Every finding is listed in **section 3 (coverage)** with the stage that fixes it.

**How we work (same as the workload plan):** stage by stage, on a branch, run **locally against the staging
database**, checked on screen for each affected role, shown to you. Nothing goes to staging or production
without your go-ahead. **Current design only** (Home matrix, status words, side panels, Items lists, Facts,
Bars, Pills). No modals. **No existing data is changed by code**; data cleanup (stage 11) only happens item by
item with your OK. Every database change has a migration, a rollback file and a staging test that ends in rollback.

---

## 1. Stages

| Stage | What | Who feels it | Database change |
|---|---|---|---|
| **1** | Notifications work again | Everyone | Yes (one function) |
| **2** | Stuck work reminds people; dead builds get closed | QA, Developers, Leads, Managers | Yes (a daily job) |
| **3** | Progress can't be faked in one click | Leads, PMs, Developers | Small (bulk-completion record) |
| **4** | Developer and QA daily flow | Developers, QA | None |
| **5** | Each role gets its answers: role Homes built on the 95 questions, short side panels | Everyone | None (uses data that exists) |
| **6** | Bugs and builds carry the right information | QA, Developers, Leads | Small (bug fields) |
| **7** | Time tracking you can trust | Everyone who logs time | Small (timer limit) |
| **8** | One clear signal, honest numbers and labels | Everyone | None |
| **9** | Find things, sort them and move around | Everyone | None |
| **10** | Accounts and permissions | Admins, PMs, Leads | Maybe (sign-up approval) |
| **11** | Data cleanup (with the leads, item by item) | Leads, PMs, Admin | Data only, each item approved |
| **12** | Phone screens | Everyone on phones | None |
| **13** | Help and first-time use | New staff, leads | None |
| **14** | Release process and speed | You (and every release) | Records only |
| Later | Estimates, timeline, dependencies, one model for CMS, task comments | Leads, PMs, Managers | To be decided |

Stages 1 and 2 come first: today people are not told about their work at all.

---

## 2. What each stage does

### Stage 1 — Notifications work again
- **Found:** since early August a notification from one person to another is refused by the database and the
  app hides the error. Production: 2,571 in July, 88 in August, none since 12 Nov. The Team Lead's newest alert
  is from 3 Aug. Confirmed with a rolled-back test on staging. The lead has 48 stale unread alerts.
- **Cause:** `notify()` in `src/api.js` saves and reads back in one step; only the recipient may read it.
- **Fix:** a small database function `send_notifications(...)` that saves and returns ids for the phone push
  (who can read notifications doesn't change); `notify()` uses it and shows a message if sending fails.
  Bell list: closes with Escape and on outside click, "Today / Earlier" groups, "Mark all read" kept.
- **Check:** a Developer submits a build on staging → QA tester and Team Lead see it (test data removed after, with your OK).

### Stage 2 — Stuck work reminds people; dead builds get closed
- **Found:** builds waiting 140 days for QA ("Over by 121d"), "Not a bug" decisions waiting 142 days, 90
  re-tests up to 126 days old, sent-back builds untouched for 135 days. One QA tester covers 5 projects alone.
- **Fix:** a daily morning job, one summary notification per person:

| Waiting | Told first | After 2 more working days |
|---|---|---|
| Build past the QA limit | QA tester | Their Team Lead |
| Build with no tester | Team Lead | Manager |
| Decision waiting > 2 working days | Team Lead | Manager |
| Fixed bug not re-tested in 5 days | QA tester | Their Team Lead |
| Sent-back build not resubmitted in 5 days | Developer | Their Team Lead |
| Escalated project with overdue work | Team Lead | Manager |
| QA tester with far more than other testers | Team Lead | Manager |

- **Dead builds:** a build replaced by a newer build of the same project and part, or untouched for 30 days,
  is offered to the lead as "close as abandoned" (one click, with the reason recorded). Nothing closes by itself.

### Stage 3 — Progress can't be faked in one click
- **Found:** "✓ Complete all" on every module (27 on one plan) → 435 tasks marked done in one day on
  production. "Module" in Edit task is free text, so a typo makes a new module.
- **Fix:** "Complete all" opens a side panel listing the open tasks with a required reason, recorded (who,
  when, how many, why); only the project's Lead, PM or Admin see it. Tasks completed this way are marked
  "completed in bulk" and left out of pace and daily work. "Module" becomes a picker of the plan's modules
  (plus "New module…"). A **new module needs a delivery date** (date picker, as in Edit module); existing
modules without one are listed for their lead (stage 11), not blocked.

### Stage 4 — Developer and QA daily flow
- **Found (Developer):** build says "5 open of 28" while the 5 are already fixed, mixed among 23 verified (two
  behind "Show 8 more"); Home still says "fix and resubmit"; no resubmit button on a sent-back build; Builds and
  Bugs open on the whole team's list; read-only task status looks like a dropdown; he can't see his own workload
  status or next delivery.
- **Found (QA):** 90 re-tests opened one by one; screenshot only by file picker (1% of bugs have one);
  "Submit a build" shows on project pages for QA.
- **Fix:** build bug list ordered open → fixed (waiting for QA) → verified (collapsed), count "2 open · 3
  fixed, waiting for QA"; Home "Next up" follows the real state; **"Submit the fixed build"** button pre-filling
  the form; Builds and Bugs open on **Mine** for Developers and QA; read-only status shown as text; paste a
  screenshot (Ctrl/Cmd+V); QA **Verify selected** for several fixed bugs on a build; "Submit a build" hidden for
  QA everywhere; the Developer's Home shows **his own** workload status and next delivery.

### Stage 5 — Each role gets its answers (Homes and side panels)

**The test:** the owner's 95 role questions, rated in [role-questions-review.md](role-questions-review.md).
Today only **17 of 95** are answered on the first screen (Developer 3/15, Lead 3/20, QA 6/20, PM 1/20,
Manager 4/20); 9 get contradictory answers; 11 aren't shown although the data exists; 7 need new data (Later).
**Goal of this stage:** every question that has data is **Direct** or one click from the role's Home, with one
answer everywhere. Re-rated after the stage with the same table.

**Role Homes (current matrix and strip design, content per role):**
- **Developer — "My work":** one ordered list of my tasks and bugs (sent back → blocking bugs → tasks by due date,
  overdue first, priority, blocked tag with its note); my next deadline; my overdue tasks by name; done this week
  (completion dates exist); my hours this week next to the timer; my projects' one-word status. "Mine" filter in
  the plan. (Dev 1, 3, 4, 5, 6, 8, 9, 10, 13)
- **Team Lead:** tasks per person and "working on now" (the column already exists, hidden); blocked people; "not
  updated in 7 days"; completed vs pending team total; delivered this month (builds approved + projects marked
  Done); reopened count; an escalation chip in "Needs you"; chips open exact filtered lists (past QA limit and no
  tester are different lists today). (Lead 5, 7, 9, 10, 13, 14, 17, 18, 19)
- **QA:** pass / fail this week, rejected this month, reopened, developers with the most bugs, builds waiting for
  sign-off, average fix time; QA can open their own reports. (QA 7, 9, 10, 11, 14, 15, 18, 20)
- **Project Manager:** counts at the top (active by status, escalated, delayed, due this week, delivered this
  month); an **Upcoming deliveries** list (next 7 and 30 days, all projects); a people view with Overloaded /
  Available; status pill (On hold / Done) on rows; the "no plan / no dates" gaps the PM can act on. (PM 1–6, 9,
  13, 16, 19)
- **Manager:** org completion rate, Done vs ongoing, deliveries at risk this month as a list, average delivery
  time, team with most reopened; "Escalations" counts only escalated projects (missing leads and QA waits get
  their own line). (Mgr 6, 7, 8, 15, 16, 18, 19)
- **One truth for dates and workload (fixes the 9 contradictions):** project health uses module delivery dates
  and the same bug counts as the panel; "Milestones" merges into "Delivery"; one workload measure (committed
  items) replaces "waiting items / team normal" everywhere, including QA's "Who could help".

**Side panels:**
- **Found (PM and Admin, Otaku Haven):** clicking **any** column (Progress, Delivery, Quality, Flow, Last build)
  opens the **same** panel: 10 fact rows and 6 lists with 21 items, about 2.3 screens tall (1,777px in a 761px
  panel), starting with "Plan" even when you clicked "Quality".
- **Numbers disagree inside one panel:** the header says "4 major bugs open", the body says "Blocking bugs 33
  open". Both are true but mean different things: 2 still with the developer + 2 waiting for the lead's decision
  = 4; plus 29 already fixed and waiting for QA = 33. "Dates: Nothing passed" sits under "Completion risk:
  Late, 3 modules late".
- **Repetition:** each module row repeats the project's own name, "Overdue" and a "Late" tag ("Otaku Haven ·
  Mobile App · Overdue · 3 Jul · 166 days late" + Late); zero rows are shown ("0 this week · 0 later");
  bug rows are all "Fixed · open 127 days", which reads as if nothing was done.
- **No "what to do":** the only buttons are "Open project" and "Open its bugs".
- The same applies to the Team Lead's person and project panels and the Manager/Admin team panels (the team
  workload panel had 6 facts, a 10-person list, an 11-row hours chart and a note).

**One layout for every side panel, every role:**

| Part | Rule | Otaku Haven example |
|---|---|---|
| Header | Name, **one** status, one reason using the same numbers as the body | Otaku Haven · **Late** · 3 modules overdue, oldest 166 days |
| Needs action | Up to 3 lines, each with its button, only things this person can act on | 2 decisions waiting → **Review** · 3 builds past the QA limit (oldest 130 days) → **Open queue** · 3 overdue modules → **Set new dates** |
| The answer to the cell clicked | First, and only that topic | Clicked Quality → **Major bugs 33:** 2 with the developer · 2 waiting for your decision · 29 fixed, waiting for QA |
| Key numbers | At most 4 small figures in one row, zeros hidden | Plan 90% · In QA 3 · Re-tests 66 · Last build 124 days ago |
| Lists | Top 3 each, "Show all" for the rest; no repeated project name; one tag; bugs grouped by where they wait | Authentication · Mobile App · due 3 Jul · **166 days late** |
| Everything else | Under "More details", closed by default | Sent back 1, open modules split, last build date |

- **Target:** the common case fits on one screen without scrolling.
- **Expandable to the left (your request, 16 Dec):** the panel stays on the right; drag its left edge, or press
  an **Expand** button in its header, to widen it to the left (up to about two thirds of the screen) so lists
  and tables get room. Press again (or Esc) to go back. The chosen width is remembered per person. When wide,
  long lists show as small tables (name · status · date · age) instead of stacked rows.
- **One meaning per word:** "open" = still with the developer; "fixed, waiting for QA" is never called open;
  "blocking" = critical + major not yet verified, always shown split by where it waits.
- **Checked for every role's panels:** Developer (build, bug), QA (build, re-test), Team Lead (person, project,
  decisions), PM (project), Manager and Admin (team), on staging, before and after screenshots for you.

### Stage 6 — Bugs and builds carry the right information
- **Found:** bug description is one box (no steps / expected / actual); bug titles like "bug 2" and "not
  working" are possible; the bug's developer is always whoever submitted the build and can't be changed; the
  "Overdue" tab counts every open bug; build versions are free text ("vTank Track Web (14-08-2026)",
  "version: 1.0.7+5"); CMS projects appear in the Submit-a-build list though they don't have builds.
- **Fix:** bug form with **Steps / Expected / Actual** (old bugs keep their one description); title of at
  least 3 words; screenshot required for Critical and Major; the lead can **reassign** a bug's developer;
  "Overdue" means past the 5-day limit, not every open bug; version field checks a simple format (e.g. 1.2.3 or
  1.2.3+45) with a hint, old versions untouched; CMS-only projects left out of Submit a build.

### Stage 7 — Time tracking you can trust
- **Found:** hours reliable only since 8 Dec; "Other" is about half of all timer hours; one person has a 23-hour
  day; as Admin the timer project list is a 128-item dropdown.
- **Fix:** a timer running past 10 hours asks "still working?" and stops at the end of the day if not
  confirmed (hours kept, marked "stopped automatically"); "Other" needs a short note; the project picker becomes
  a searchable list (recent projects first).

### Stage 8 — One clear signal, honest numbers and labels
- **Found:** one row says "Nearly done 90%", "Late", "Needs attention" and "Quiet 124 days" at once; "Delivery:
  Late" next to "Milestones: Nothing due"; team page "Next date" (milestones) vs Home "Next delivery" (module
  dates); Insights shows green "Fewer" bugs when nobody tested; client page shows two totals (157 items vs 188)
  and a passed date without "late"; project grid cards show 6 boxes of numbers; "26 Jun 26*" on every project
  with an unexplained asterisk; filters list options with 0 ("With CMS (0)"); health complains about a Mobile
  date on a project marked Web only (Align Folks); "11 people · 4 teams" for a lead with one team; decisions
  counted as "Fixed, waiting for a check"; "Start module" sounds like starting the work.
- **Also found:** Home rows and plan rows are dense: 5–10 numbers per row with equal weight, and every plan
  task row carries a 5-option status dropdown; the plan's QA filter has 11 statuses.
- **Fix:** each row leads with **one** headline signal by a fixed order (Late → Delivery at risk → At risk →
  Needs attention → the rest), the others in the side panel; one "next date" rule everywhere (milestones only
  inside the project, labelled "Milestone"); Insights says "No testing" instead of "Fewer" when activity drops
  to zero; client page shows one total and marks passed dates as late; grid cards trimmed to progress, health,
  open bugs and latest build; the asterisk explained or removed ("estimated"); filter options with 0 hidden;
  health only uses milestones of the project's own parts; labels corrected; "Start module" → "Start timer on
  module". Same colours mean the same urgency in health, delivery risk and workload. Home rows show the headline number
and one line; the rest moves to the cell's side panel. Plan rows show status as a small pill that turns into a
dropdown only on hover/click for people who can change it; the QA filter is grouped (Not sent · In QA · Passed ·
Failed).

- **Stale / parked state (from the Fable 5.2 review):** today almost everything is red (builds "Over by 121d",
  379 of 539 bugs "Overdue", every QA project "Over the limit", nearly everyone "Overloaded"), so nothing
  stands out. Work untouched for 30+ days becomes **Stale**: it leaves the red counts and shows once per page as
  "N stale items — park or close" (one click to the list). A lead can **park** an item with a reason (kept,
  not counted) or close it. "Overloaded" no longer fires on months-old overdue work alone.

### Stage 9 — Find things, sort them and move around

**Sorting (your request, 16 Dec):** today only Projects has a real sort menu; Bugs offers only "Newest / Oldest
first" (so a developer's critical bug can sit under minor ones); Builds, plan tasks, people and side-panel lists
have no useful order. Every list gets a **relevant default order for the role looking at it**, sortable column
headers, and the chosen order remembered per person.

| List | Default order (most useful first) | Other sorts |
|---|---|---|
| Developer: my bugs | Critical → Major → Minor, then oldest first; sent-back build's bugs on top | Project, age, build |
| Developer: my tasks / "My work" | Sent-back builds → blocking bugs → tasks by module due date (overdue first), then priority | Project, status |
| QA: builds to test | Escalated project → past the QA limit (oldest first) → waiting (oldest first) | Project, developer, submitted |
| QA: re-tests | Critical/Major first, then waited longest; grouped by build | Project, developer |
| Lead: decisions waiting | Waited longest first | Severity, project |
| Lead / PM / Manager: projects | Escalated → Late → Delivery at risk → Needs attention → On track → Quiet/parked last | Name, next delivery date, progress, open bugs, last build |
| Lead / Manager: people | Overloaded → Busy → Light → Available (then name) | Committed items, hours, team |
| Builds list | Needs action now (sent back, past QA limit) → in QA → approved → closed; newest within each | Project, submitted, status, developer |
| Bugs list (lead, PM, admin) | Not verified first: with developer → waiting for decision → fixed, waiting for QA; then severity, then age | Project, developer, tester, age |
| Plan modules | Overdue → due this week (by date) → upcoming (by date) → no date → done | Name, owner, progress |
| Plan tasks inside a module | Blocked → in progress → not started → in QA → completed | Title, owner, priority |
| Side-panel lists | Same rule as the full list they come from (top 3 are the most urgent, not the newest) | — |
| Insights tables | Worst change first ("Slipping"), then the rest | Any column |
| People (Admin) | Role, then name (people who left at the bottom) | Team, last active, open work |

Stale and parked work (untouched 30+ days, see stage 8) sorts to the bottom of every list instead of the top.

**Rest of this stage:**
- **Found:** 15 Excel reports hidden in Settings; search misses plan tasks; project filters and pickers are
  plain 128-item dropdowns; Projects and WBS lead to the same plan; Home and "My team" repeat each other; the
  task title link in the plan is hard to see; the project Settings tab mixes details, QA checklist, members,
  client link and Delete on one long page; the only card action is "Delete project"; no project status filter.
- **Fix:** **Insights → Reports** with **This week / This month / Last month** presets and QA and Developer access to their own reports; search finds plan tasks and modules; searchable pickers for projects (filters,
  timer, submit build); WBS in the sidebar opens the last plan you used inside its project (one place);
  "My team" keeps only what Home doesn't show (the team's projects and people lists); task titles look like
  links; project Settings split into **Details**, **People**, **QA checklist**, **Client link**, **Danger zone**;
  card menu leads with "Mark done" / "Put on hold"; Projects list **Status** filter (Done and Cancelled hidden
  by default).

### Stage 10 — Accounts and permissions
- **Found:** anyone with an @jumppace.com email can create an account from the sign-in page and pick their own
  role (Developer or QA), with no approval; a PM can, company-wide, switch people between Developer and QA,
  change their sign-in email and block their sign-in (by design); "Delete project" also deletes logged time and
  is open to project managers; blocked pages are empty or silently redirect.
- **Also found:** "Delete WBS" (whole plan) and "Delete task" sit in everyday menus next to normal actions;
  there's no archive for plans or tasks.
- **Fix:** new sign-ups wait for an Admin's approval (they can sign in but see "waiting for approval"); PM
  powers as you decide (decision 1); "Delete project" Admin only with a typed confirmation, "Done" /
  "Cancelled" offered first; "Delete WBS" Admin only with a typed confirmation (the plan's tasks, time and bug links are
listed first); "Delete task" asks for a reason and only works on tasks with no time, bugs or builds (otherwise
"Mark as not needed", which keeps history); a clear "You don't have access to this page" message.

### Stage 11 — Data cleanup (each item with your OK)
- **Found:** 530 open modules with no date, 2 of 164 projects with a target date, no project statuses set,
  near-duplicate projects (Friendli / Friendli (PWA), MindOver / Mind Over App (Hybrid), LyfeStyle / LyfeStyle
  App, Chaperon / Chaperone App, Otaku Haven / Otaku Haven - Landing Page), names in mixed case and one account
  with only an email as its name, developers listed on 28 projects (memberships far wider than real work).
- **Fix:** an Admin "Cleanup" list on Home (setup gaps) with one-click links: projects needing a status, modules
  needing a date (per lead), likely duplicates to merge (merge exists), people without a proper name, members
  with no work on a project in 90 days (remove or keep). The app only lists; people decide.

### Stage 12 — Phone screens
- **Found:** project header breaks into a narrow column; plan unusable; Home scrolls sideways. Developer Home
  and build pages are fine.
- **Fix:** header stacks (name, badges, actions); plan rows become cards on narrow screens; bug and build
  pages checked at 375px.

### Stage 13 — Help and first-time use
- **Found:** no onboarding; status words explained only in tooltips; the vocabulary is company-specific (sent
  back, re-test, decisions, tracks, parts, journey).
- **Fix:** a short first-run guide per role (3–4 steps, can be dismissed); one **Help** page explaining every
  status word and colour, linked from each "?"; empty states that say what to do next.

### Stage 14 — Release process and speed
- **Found:** migrations are applied by hand and the history tables stop at 9 Dec on both servers; two access
  migrations (`202612160001_read_scope`, `202612170001_department_manager`) are on staging only; switching tabs
  inside a project or build showed a full-page loading screen locally.
- **Fix:** record applied migrations in the history table on both servers (records only, after checking each
  one is really there); decide the two held migrations (decision 6); measure tab switching on production and fix
  the full-page reload if it's real there.

### Later (needs its own plan)
Module estimates (hours) · timeline view of modules · dependencies between modules · one planning model for CMS
and app projects · task page with comments, attachments, description editing and due date.

**New data for the 7 questions that can't be answered today:** assigned-on date for tasks; hour estimates per
module/task (remaining time, logged vs estimated); expected hours per person (utilisation); a "Waiting for
client" project status; dependencies between modules.

**Nice to have (after the stages):** board view of tasks · plan templates per project type · Slack / WhatsApp
alerts (from the same notifications as stage 1) · scheduled report emails (from the stage 9 reports).

---

## 3. Coverage: every finding and where it's fixed

| # | Finding | Where found | Stage |
|---|---|---|---|
| 1 | Notifications between people fail silently since August | Prod data, staging test, Lead's bell | 1 |
| 2 | 48 stale unread alerts; bell doesn't close with Escape and blocks the page | Lead | 1 |
| 3 | Builds waiting 140 days, decisions 142 days, re-tests 126 days, nobody told | Admin, QA, Lead | 2 |
| 4 | Sent-back builds untouched for months; old builds never closed | Developer, Builds list | 2 |
| 5 | One QA tester alone on 5 projects, no warning | QA | 2 |
| 6 | "Complete all" on every module; 435 tasks done in one day | Admin, Lead, PM, prod data | 3 |
| 7 | Module name is free text in Edit task | Admin | 3 |
| 8 | "5 open" bugs that are actually fixed, buried among verified ones | Developer | 4 |
| 9 | Home says "fix and resubmit" when nothing is left to fix | Developer | 4 |
| 10 | No resubmit button on a sent-back build | Developer | 4 |
| 11 | Builds and Bugs don't open on "Mine" | Developer, QA | 4 |
| 12 | ~~Read-only task status looks like a dropdown~~ Corrected 16 Dec: developers can move unowned tasks to In progress / Blocked (and become the owner); only rows with no other choice now show plain text | Developer | 4 |
| 13 | Developer can't see his own workload status or next delivery | Developer | 4 |
| 14 | Re-tests verified one by one | QA | 4 |
| 15 | Screenshot by file picker only; 1% of bugs have one | QA, prod data | 4, 6 |
| 16 | "Submit a build" shown to QA on project pages | QA | 4 |
| 17 | Bug description is one box; titles like "bug 2" possible | Admin | 6 |
| 18 | Bug's developer can't be reassigned | Admin | 6 |
| 19 | "Overdue" counts every open bug | Admin | 6 |
| 20 | Build versions are free text | Admin | 6 |
| 21 | CMS projects listed in Submit a build | Admin | 6 |
| 22 | Hours unreliable: half "Other", 23-hour days | Prod data | 7 |
| 23 | Timer project list is a 128-item dropdown | Admin | 7, 9 |
| 24 | Many signals on one row (Nearly done + Late + Needs attention + Quiet) | PM | 8 |
| 25 | Delivery vs Milestones columns disagree; team page vs Home next date | PM, Lead | 8 |
| 26 | Insights shows "Fewer bugs" in green when nobody tested | Admin | 8 |
| 27 | Client page: two totals, passed date not marked late | Client page | 8 |
| 28 | Project grid cards show 6 boxes of numbers | Admin | 8 |
| 29 | "26 Jun 26*" on every project, asterisk unexplained | Admin | 8 |
| 30 | Filter options with 0 shown | Developer, Admin | 8 |
| 31 | Health complains about a Mobile date on a Web-only project — **corrected 17 Dec:** its plan really has Mobile App work; the project's parts setting is wrong. Not a health bug: listed for cleanup | Admin (Align Folks) | 11 |
| 32 | "11 people · 4 teams" for a lead with one team; decisions counted as "Fixed" | Lead | 8 |
| 33 | "Start module" sounds like starting the work | QA | 8 |
| 34 | Several status vocabularies with different colours | All | 8, 13 |
| 35 | Reports hidden in Settings | Admin | 9 |
| 36 | Search doesn't find plan tasks | Admin | 9 |
| 37 | 128-item dropdowns for project filters | Admin | 9 |
| 38 | Projects and WBS lead to the same plan; Home and "My team" repeat | Admin, Lead | 9 |
| 39 | Task title link in the plan hard to see | Admin | 9 |
| 40 | Project Settings tab mixes five different things | Admin | 9 |
| 41 | Only card action is "Delete project"; no status filter | Admin | 9, 10 |
| 42 | Open sign-up with self-chosen role, no approval | Sign-in page, database rule | 10 |
| 43 | PM can change emails, roles and block sign-in company-wide | PM | 10 (decision 1) |
| 44 | Delete project also deletes logged time | Admin | 10 |
| 45 | Blocked pages empty or silently redirect | Developer, Lead | 10 |
| 46 | 530 undated modules; 2 projects with a target date; no project statuses | Prod data | 11 |
| 47 | Near-duplicate projects | Builds/Bugs filters | 11 |
| 48 | Names in mixed case; account with only an email as name | People | 11 |
| 49 | Memberships far wider than real work (28 projects per developer) | People, prod data | 11 |
| 50 | Phone: project header, plan, Home | Phone check | 12 |
| 51 | No onboarding or help | All | 13 |
| 52 | Migrations applied by hand, history stops at 9 Dec | Release work | 14 |
| 53 | Two access migrations on staging only | Release work | 14 (decision 6) |
| 54 | Full-page loading screen when switching tabs (seen locally) | Admin | 14 |
| 55 | QA checklist never used (0 items); credentials vault never used; few comments (143 on 2,937 bugs) | Prod data | Decision 7 |
| 56 | No estimates, timeline, dependencies; three planning models (WBS, CMS tasks, journey); task page has no comments | Admin | Later |
| 57 | Manager role not tested | — | Decision 4 |
| 58 | New modules can be created without a delivery date | Admin, Lead | 3 |
| 59 | "Delete WBS" and "Delete task" easy to reach, no archive | Admin, Lead | 10 |
| 60 | Home and plan rows too dense; status dropdown on every plan row; 11 QA statuses in the filter | Admin, PM | 8 |
| 61 | Board view, plan templates, Slack/WhatsApp alerts, scheduled reports missing | Comparison with other tools | Nice to have |
| 62 | Task page: no description editing or due date | Admin | Later |
| 63 | Every column opens the same project panel; panels 2–3 screens long | PM, Admin, Lead | 5 |
| 64 | Numbers disagree inside a panel ("4 major open" vs "33 blocking open"; "Dates: nothing passed" vs "Late") | PM, Admin | 5 |
| 65 | Panel rows repeat the project name, "Overdue" and "Late"; zero rows shown | PM, Admin | 5 |
| 66 | Panels don't say what to do next (only "Open project", "Open its bugs") | All roles | 5 |
| 68 | Everything red, no stale/parked state, so old work drowns today's | Fable review, all roles | 8 |
| 69 | Only 17 of 95 role questions answered on the first screen; 9 contradictory; 11 not shown though data exists | Fable 5.2 review, all roles | 5 (+ Later for 7 needing new data) |
| 67 | Lists have no relevant default order (Bugs only newest/oldest; Builds, plan tasks, people, panel lists unsorted by urgency) | All roles (your note) | 9 |

---

## 4. Decisions needed from you

1. **PM powers over people:** keep (today), limit to Admins, or limit to the PM's own projects' people?
2. **"Complete all":** keep with a required reason (proposed), Lead only, or remove?
3. **Reminders (stage 2):** thresholds as proposed? Managers get the second step?
4. **Manager testing:** an Admin creates a Manager test account on staging.
5. **Delete project:** Admin only with typed confirmation (proposed)?
6. **The two held access migrations:** apply to production, rework, or drop?
7. **Unused features** (QA checklist, credentials vault, comments): promote them (training + make them visible
   where work happens), or remove the ones nobody needs to simplify the app?
8. **Sign-up approval (stage 10):** Admin approval for new accounts, or Admins create every account?

## 5. Not tested in the audit

Saving actions (submitting, starting QA, filing bugs, verifying, approving decisions, assigning), the Manager
role, push notifications on phones, Excel imports, and speed in production. Each stage tests its own saving
actions on staging.
