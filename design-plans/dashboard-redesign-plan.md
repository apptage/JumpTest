# Home dashboards: redesign plan

**Status:** proposal for approval. Nothing in this document is built yet.

**Builds on:**
- `dashboard-audit.md`: the data, the gaps and your decisions.
- The permission work (stages 2–3), which is done on staging.

**Contents:**
1. Research and what we take from it
2. What is wrong with the current home
3. What our data can say (real staging numbers)
4. Information architecture
5. The one page template
6. Each role's home
7. Drill-down: every number opens its records
8. Data sources and rules
9. Visual design system
10. States: loading, empty, error
11. How we will judge it
12. Build order

---

## 1. Research and what we take from it

| Source | Finding | What we do |
|---|---|---|
| Stephen Few, *Information Dashboard Design*; "Why most dashboards fail" | A dashboard is a glanceable, mostly single-screen display. It works through summarisation and exceptions. A bare number means little without a target or trend | The top of each home fits one laptop screen. Every number has context: a change against the previous period, a target or a small trend. The page leads with exceptions, not totals |
| NN/g eye-tracking (F-pattern), progressive disclosure | People scan the top row and then the left edge. Detail belongs one level down | Most important content top-left, then down the left column. Details open on the record's own page, not in the dashboard |
| Asana Portfolios, Linear project updates | Each project carries one health label (on track / at risk / off track) with a reason. Portfolios roll those up | We already have the health rule with a reason. The home rolls it up per team and per company, and always shows the reason |
| Atlassian Jira capacity view | Workload is people (rows) against amount of work, with the over-limit person flagged. Built-in tools count items, not hours | A workload list per person: what is waiting on them, by kind, against the team's normal. Counts, not hours (staging has almost no logged time) |
| Portfolio-dashboard guides (Smartsheet, OpenText, Profit.co, Celoxis) | Health first. Exceptions that need a decision. Drill into the plan. Separate health dimensions (schedule vs quality) | Health split into schedule (dates), quality (blocking bugs) and flow (QA waiting). A decision queue. Every row opens the project |
| Role-based dashboard guidance (SmartSuite) | Design from the role's decisions, not from the data. All roles share one set of source records | One template and one set of rules. Each role's widgets are chosen by the decisions that role makes |
| Enterprise table UX (Pencil & Paper, uxdesign.cc) | Frequent filters visible, rare ones in a menu. Sticky header. Anchored first column. Avoid hiding controls | One table component: sticky header, name column anchored, 2–3 visible filters, row click opens the record |
| Data-visualisation method (loaded skill) | One axis per chart, no dual axes. Stat tile instead of a one-bar chart. A meter list for "ratio per named row". Status colours reserved, always with a label | Rules in §9.3 |

**Sources:**
- Stephen Few: https://blogs.ischool.berkeley.edu/i247s13/files/2013/02/WhyMostDashboardsFail.pdf
- Review of *Information Dashboard Design*: https://uxmatters.com/mt/archives/2007/04/book-review-information-dashboard-design.php
- Tableau research, how people read dashboards: https://www.tableau.com/blog/research-how-do-people-read-dashboards
- Asana portfolios: https://help.asana.com/s/article/portfolio-progress-and-reporting
- Linear project updates: https://linear.app/now/how-we-built-project-updates
- Jira capacity planning: https://www.atlassian.com/software/jira/guides/capacity-planning/overview
- OpenText, PPM dashboards: https://blogs.opentext.com/the-anatomy-of-an-effective-project-and-portfolio-management-dashboard/
- Smartsheet, portfolio dashboards: https://smartsheet.com/content/project-portfolio-dashboards
- SmartSuite, dashboards by role: https://www.smartsuite.com/grc-foundation/design-grc-dashboards-role-board-executive-owner-auditor-operator
- Enterprise data tables: https://uxdesign.cc/designing-efficient-data-tables-for-saas-platforms-9137835475b3

---

## 2. What is wrong with the current home

Admin / Manager home on staging, 11 Dec:
1. **No answer to "what should I do?"** The page is a project list and a team table. It has no decision queue and no actions.
2. **The summary line is a row of plain words and numbers.** It has no grouping, no change over time, no targets, and nothing is clickable.
3. **Half the system is missing.** It says nothing about:
   - builds waiting in QA, or how long they have waited;
   - bug decisions waiting for a Team Lead;
   - people's workload;
   - deadlines, trends or recent activity.
4. **"Needs you" is only project health.** "11 builds past the QA time limit, the oldest waiting 169 days" is far more urgent than "4 major bugs open", and it isn't there.
5. **Nothing shows what is going well.** Good news is information too: builds approved, bugs closed, projects that recovered.
6. **The Team Lead, Developer and QA homes use a different layout from Admin.** That was your original complaint, and it is still true.
7. **Numbers are hard to understand.** For example, "To test", "Health mix" with no legend, and time in "1m 36s".

---

## 3. What our data can say (staging, 11 Dec)

| Area | Numbers |
|---|---|
| Projects | 128: 4 at risk, 8 need attention, 25 on track, 91 not active |
| People | 24 Developers, 5 QA, 3 Team Leads, 1 PM, 1 Manager, 2 Admins |
| Live builds | 19 waiting for QA, 9 in QA, 1 tested and waiting for sign-off, 24 sent back, 75 approved |
| Build alerts | 11 past the QA time limit (oldest 169 days). 1 with no tester |
| First-time pass | 53 of 99 decided builds passed first time (54%, target 75%) |
| Open bugs (live builds) | 199 major, 80 minor, 0 critical |
| Bug stages | 93 open (all older than 5 days), 161 fixed and waiting for QA to re-test, 21 waiting for a Team Lead decision (19 Gamma Unit, 2 Dev Dynasty), 4 needing clarification |
| Plan (WBS tasks) | 2,032 not started, 195 in progress, 218 in QA, 598 completed |
| Plan dates | 2,445 open tasks have no usable date |
| Platform dates | 4 passed (Grantopia, Align Folks, MindOver, Fraime). 0 in the next 30 days |
| CMS tasks | 19 in progress, 88 done |
| Team: Gamma Unit | 15 projects. 83 blocking bugs. 8 builds in QA |
| Team: Dev Dynasty | 14 projects. 100 blocking bugs. 6 builds in QA |
| Team: Unit T | 29 projects. 16 blocking bugs. 14 builds in QA |
| Team: CMS | 70 projects. CMS work only |
| Workload, Gamma Unit | QA Kainat Jabbar: **98** waiting (90 re-tests, 8 builds). Busiest developer: 19 bugs to fix. Others: 0–9 |
| Logged time | ≈ 0 hours on staging in the last 30 days |
| Activity | Bug history only, and quiet in the last 7 days on staging |

**What this tells the design:**
1. **The biggest problem is waiting, not doing.** 161 fixed bugs and 19 builds are waiting on QA. One QA holds 98 items. The dashboards must show where work waits and on whom.
2. **Dates come from platform targets and project dates.** WBS task dates are mostly unusable, so "overdue tasks" is shown only with the count of tasks that have no date beside it.
3. **Time and activity can be empty.** They must never lead a page, and need good empty states.
4. **Health levels are useful but coarse.** We add the reason and the main bottleneck to every flagged project.

---

## 4. Information architecture

### 4.1 One question order for every role

Every home answers the same five questions, in this order and in the same places:

| # | Question | Where on the page |
|---|---|---|
| 1 | What is happening? | **Pulse**: one plain sentence, plus the key numbers |
| 2 | What needs attention, and why? | **Needs you**: the decision and action queue, each item with its reason |
| 3 | What should I do next? | Each Needs-you item has one action button |
| 4 | What is going well? | **Going well**: wins in the period |
| 5 | What's coming? | **Coming up**: dates in the next 14 days, overdue first |

**Altitude rule:** each role sees a problem at its own level.
- The **Team Lead** sees the item and acts on it: "Build X has waited 169 days".
- The **Manager** sees the pattern per team: "Gamma Unit: QA wait high, 1 tester overloaded". The item reaches the Manager only when it is escalated (left too long, or no Team Lead).
- The **Admin** sees the company level and the setup problems.

The same fact is never an action item for two roles at once.

Below these, the role's **main work area** (projects, team, queue) and **trends**.

### 4.2 Navigation (unchanged structure, clearer roles)

```
Home ─ role home (this plan)
│        └ every number / row → the filtered list or the record
Work     Projects · WBS
Delivery Builds · Bugs
Insights deeper analysis (trends, comparisons, people)  ← the home links here, never repeats it
Admin    People · Teams & leads · Brands
```

- **The home is for acting.** It leads with exceptions, needs one screen to start, and links down.
- **Insights is for analysing.** It has the full trends, comparisons and history.
- The home shows at most two small trends and links to Insights for more. This removes today's overlap between Home, Team page and Insights.

### 4.3 Scope and time controls (top right of every home)

| Control | Who gets it | Choices | Default |
|---|---|---|---|
| **Scope** | Admin, Manager, PM | All teams, or one team | All teams |
| **Scope** | Team Lead, Developer, QA | Fixed: their team or their own work. Shown as text, not a control | — |
| **Period** | Everyone | 7 / 30 / 90 days | 30 days |

- Scope and period are kept in the address, so a view can be shared and the browser's Back button works.
- The period drives "Going well", the deltas and the trends. Current-state numbers ("open now") ignore it and say so.

---

## 5. The one page template

> **Decided (11 Dec): B · Team matrix.** Every role's home is one matrix.
> - **Rows** are the things that role is responsible for: teams (Admin, Manager), people and projects (Team Lead), projects (Project Manager), my projects (Developer), my builds (QA).
> - **Columns** are the dimensions that role judges: progress, quality, flow, workload and dates.
> - **Each cell** shows a status word with an icon, one figure, one line of detail, and a meter.
> - **A row** expands in place to the level below it.
> - **A cell** opens the 480px side panel with the detail and that role's action.
> - **Above the matrix:** a one-line summary.
> - **Below the matrix:** a strip with the role's own lists (e.g. Escalations / Needs support / Doing well).
>
> The tile-row layout in §5.1 is replaced. The blocks in §5.2 survive only as the summary line, the strip and the side panel.

### 5.1 Layout

```
┌─────────────────────────────────────────────────────────────────────────┐
│ Good afternoon, Ahmed · Manager · All teams        [Scope ▾][30 days ▾] │  Header
│ 3 projects at risk · 11 builds past QA time · 21 bug decisions waiting   │  Pulse sentence
│                                              [Primary action] [Secondary]│
├─────────────────────────────────────────────────────────────────────────┤
│ ▢ KPI ▢ KPI ▢ KPI ▢ KPI ▢ KPI       (4–6 tiles, one row, each clickable) │  Key numbers
├───────────────────────────────────────────────┬─────────────────────────┤
│ NEEDS YOU (decision/action queue)             │ COMING UP (14 days)     │
│ Urgent ▸ item · why · [action]                │ date · project · what   │
│ Soon   ▸ item · why · [action]                ├─────────────────────────┤
│                                               │ GOING WELL (period)     │
│                                               │ ✓ win · ✓ win           │
├───────────────────────────────────────────────┴─────────────────────────┤
│ MAIN WORK AREA: the role's main table (projects / team / queue)         │
├───────────────────────────────────────────────┬─────────────────────────┤
│ WHERE WORK WAITS (pipeline)                    │ TREND (one small chart) │
├───────────────────────────────────────────────┴─────────────────────────┤
│ RECENT ACTIVITY (bug changes, comments, build decisions)    [See all →] │
└─────────────────────────────────────────────────────────────────────────┘
```

- **Widths:**
  - **≥1280px:** the main column is two-thirds, the side column one-third.
  - **1024–1279px:** Coming up and Going well move below Needs you.
  - **Below 1024px:** one column, in the same order.
- **Above the fold on a 1440×900 laptop:** the header, the key numbers, Needs you and Coming up.

### 5.2 Building blocks (one of each, shared by all roles)

| Block | Description | Rules |
|---|---|---|
| **Header** | Greeting, role · scope, the pulse sentence (auto-written from the top three Needs-you items), scope and period controls, and at most two role actions | The pulse sentence is plain words. No jargon |
| **KPI tile** | Label (plain words), big number, a change line ("▲ 3 vs previous 30 days" or "Target 75%"), and an optional 8-week sparkline | 4–6 per role. The whole tile is a link to the list behind it. One hover line explains how the number is counted |
| **Needs you** | A list grouped Urgent / Soon / For information. Each row: icon, what (with count), why (the rule in plain words), who it's on, and one action button | At most 8 rows shown, then "Show all N". Never empty without saying "Nothing needs you". Shows the rule's threshold, e.g. "QA limit: 24h to start" |
| **Coming up** | Date chip, project, what (platform completion / deployment / project target / CMS due), and days left or overdue | Overdue first, in red with a label |
| **Going well** | Up to 4 lines with a check icon. Examples: builds approved in the period, bugs verified, projects back on track, first-time pass above target | Hidden (not empty) when there are no wins. Then "Coming up" takes the space |
| **Main table** | The shared DataTable: sticky header, first column anchored, 2–3 visible filters, sortable, row → record | Health shown as a coloured label with text. Progress as a thin meter plus % |
| **Where work waits** | A pipeline strip: builds (Waiting for QA → In QA → Sign-off) and bugs (Open → Fixing → Re-test → Decision). Each stage shows its count and its oldest age | The stage with the oldest work is highlighted. Click a stage → the filtered list |
| **Trend** | One small line or column chart, one measure, one axis. Bugs found vs fixed are drawn as two lines on the same count axis | Hover shows exact numbers. "Open in Insights →" for more |
| **Activity** | The latest 8 events: who, what, which record, when | Click → the record. Honest label: "Bug and build activity" (no task history exists) |

---

## 6. Each role's home

Every role gets the same template. Only the content of each block changes.

### 6.0 Thinking as each person

Each widget below is justified by a decision in this table. If a widget serves none of them, it is cut.

#### Admin: runs the platform and the company's delivery
- **First thing when they open it:** "Is anything on fire, and is the setup right?" That means teams without a lead, people without a team, and builds with no tester.
- **Daily decisions:**
  - who joins or leaves;
  - which team owns a project;
  - who leads a team;
  - whether a stuck project needs intervention.
- **Weekly decisions:**
  - Is quality improving (first-time pass)?
  - Is any team overloaded?
- **Does not want:** task-level detail. They drill into a team or project only when a flag says so.

#### Manager (one, whole department): accountable for delivery across all teams
- **First thing:** "How are my teams and projects progressing, is the work spread fairly, and who is doing well or needs support?"
- **Daily decisions:**
  - escalations: bug decisions a lead hasn't made, and a team with no lead;
  - moving a Developer or QA between teams when one is overloaded;
  - assigning a tester when QA is the bottleneck.
- **Weekly decision:** compare teams. Who delivers, who is sent back most, and where work waits.
- **Does not want:** setup screens or per-task lists. They act through people and teams.

#### Team Lead: runs one team's day
- **First thing (stand-up time):**
  - What did my team get through?
  - Who is stuck?
  - What decisions are mine?
- **Daily decisions:**
  - approve or reject proposed bug closes;
  - assign a tester to a waiting build;
  - re-balance work from an overloaded person to a free one;
  - unblock blocked tasks;
  - chase sent-back builds.
- **Weekly decisions:**
  - Are we on track for our platform dates?
  - Is our bug count falling?
- **Does not want:** company numbers or other teams.

#### Project Manager: accountable for dates and scope on every active project
- **First thing:** "Which projects will miss their date, and how far along are they?"
- **Daily decisions:**
  - re-plan or escalate a project whose date has passed or is close;
  - set missing dates;
  - add or assign tasks;
  - move a project to another team.
- **Weekly decisions:**
  - Milestones in the next six weeks: are they realistic?
  - What do I tell the client?
- **Does not want:** people workload in detail (that's the lead's), or setup.

#### Developer: builds features and fixes bugs
- **First thing:** "What should I work on right now?" That means blocking bugs on my builds, then sent-back builds, then my tasks.
- **Daily decisions:**
  - which bug or task next;
  - answer QA's clarification questions;
  - submit a build.
- **Does not want:** anyone else's work.

#### QA: tests builds and verifies fixes
- **First thing:** "What's in my queue, and what's about to break the QA time limit?"
- **Daily decisions:**
  - start testing the oldest build;
  - re-test fixed bugs;
  - report bugs with severity;
  - approve or send back a build.
- **Does not want:** plan progress or other people's workload.

### 6.1 Admin: company overview and control

**Question it answers:** is the company delivering, where is it stuck, and what needs me?

| Block | Content |
|---|---|
| Actions | **New project** · **Add a person** · (menu: Teams & leads, Insights) |
| Key numbers (6) | Active projects (by health: on track / attention / at risk, as one segmented bar) · Builds waiting for QA (oldest age) · Blocking bugs open (critical + major) · First-time pass % (target 75%) · Bug decisions waiting · People (by role, and how many logged no time) |
| Needs you (setup and company-level only) | Teams without a Team Lead · teams with builds but no QA tester · people with no team or no role · projects with no team or no dates · escalations the Manager has left open · projects at risk (count per team, linked). **No** build-by-build or bug-by-bug items: those are the Team Lead's |
| Coming up | Platform completion / deployment and project target dates, company-wide |
| Going well | Builds approved · bugs verified · projects that moved to on track · teams above the 75% first-time pass |
| Main area | **Teams** table: team, lead, people, active projects, health bar, blocking bugs, builds in QA, waiting on QA (re-tests), first-time pass, this period's builds. Click → Team page. Below it, **Projects that need help**: health, project, why, team, next date, blocking bugs |
| Where work waits | Company build pipeline + bug pipeline |
| Trend | Bugs found vs verified per week (8 weeks) |
| Activity | Latest company bug and build activity |

### 6.2 Manager (whole department): progress, workload, performance

**Question it answers:**
- How are my teams and projects progressing?
- Is the work spread fairly?
- Who is doing well, and who needs support?

The Manager does **not** get build-by-build or bug-by-bug items. Those belong to the Team Lead (§6.3). The Manager sees them only as a team's signal, such as "Gamma Unit: QA wait high". An item becomes the Manager's only when it is escalated (see "Escalations" below).

| Block | Content |
|---|---|
| Header | Department · period (7 / 30 / 90 days) · team filter |
| Key numbers (5) | **Delivery:** tasks completed this period vs the previous one, with an 8-week sparkline · **Projects on track:** N of the active ones, with the change · **Builds approved:** this period, with first-time pass % against the 75% target · **Bugs:** closed vs found this period (is the backlog shrinking?) · **Workload balance:** how many people are above twice their team's normal |
| Main area 1: **Team progress** | One row per team: Team Lead · people · active projects · plan progress (meter + % done, tasks completed this period) · builds approved this period · first-time pass % · open blocking bugs (with ▲▼ vs 30 days ago) · workload (busiest vs normal) · health mix (segmented bar). Click → Team page |
| Main area 2: **Project progress** | Active projects only. Project · team · plan progress meter · completed this period · next milestone (date, days left) · health + a short reason. Grouped or filtered by team. Click → project |
| **Who is doing well** | Period wins per person, with the reason. For example: Developer: "6 builds approved first time"; QA: "14 builds tested, 52 bugs verified"; Team Lead: "decisions in under 1 day". Up to 5 people, linked to their profile |
| **Who needs support** | Shown as support, not blame. Examples: overloaded ("Kainat Jabbar: 98 items, team normal 5"); many builds sent back; no activity this period. Action: **Move to another team** or **Open profile** (the Manager's rights) |
| **Workload** | A meter list of people across the department, grouped by team, against their team's normal. This is where the Manager balances teams |
| Escalations (small, top right) | Only what is the Manager's to fix: a team without a Team Lead (Gamma Unit) · bug decisions a Team Lead has left more than 3 days · a team whose QA wait is over the limit for more than a week. Usually short or empty |
| Trend | Tasks completed per week by team (one line per team, at most 4, direct labels) |
| Coming up | Department milestones in the next 14 days |

**Data:**
- Tasks completed: `wbs_items.actual_completion_date`, plus CMS tasks marked done.
- Approvals and first-time pass: `releases`, by submitter and by tester.
- Bugs verified per QA: `bugs.verified_at` / `verified_by_id`.
- Workload: `peopleWorkload`.

All of these exist today; the new `home_summary` function (§8) groups them per team and per person.

### 6.3 Team Lead: today's team execution

**Question it answers:** what is my team doing, who is stuck or overloaded, and what do I unblock first?

| Block | Content |
|---|---|
| Actions | **Submit a build** · **Open plan** (WBS) |
| Key numbers (6) | Tasks in progress (blocked) · Builds in QA (past limit) · Sent back (period) · Blocking bugs open · Re-tests waiting · My decisions waiting |
| Needs you (this is the Team Lead's operational list) | Bug-close decisions waiting for me (Gamma Unit: 19), approve or reject · builds past the QA time limit, oldest first (oldest: 169 days) · fixed bugs waiting for QA to re-test (with the tester's name) · a tester overloaded (Kainat Jabbar: 98 items), with action: **assign another tester** · builds with no tester · sent-back builds · blocked tasks · disputed bugs · project dates passed |
| Coming up | My team's platform and project dates; CMS dues |
| Going well | Builds approved · bugs verified · tasks completed (period) |
| Main area | **My team**: person, role, a workload meter (waiting items vs team normal), and the breakdown (bugs to fix · builds to test · re-tests · tasks in progress), plus logged this period. Click → the person's work |
| Second table | **My team's projects**: health + why, plan progress meter, blocking bugs, build in QA, next date |
| Where work waits | Team build and bug pipeline |
| Trend | Bugs found vs verified per week |
| Activity | Team bug and build activity |

### 6.4 Project Manager: projects on track

**Question it answers:** which projects will miss their dates or quality bar, why, and what do I change?

The PM covers every project (your decision), so the home focuses on **active** projects and **dates**.

| Block | Content |
|---|---|
| Actions | **New project** · **Open plan** |
| Key numbers (5) | Active projects by health · Dates passed (platform/project) · Due in 14 days · Blocking bugs on active projects · Builds waiting for QA on active projects |
| Needs you | Dates passed with % done (e.g. "Grantopia Mobile: deployment passed 4 Sep, 5% done") · at-risk projects · projects with no dates set · blocked tasks · builds past the QA limit |
| Coming up | **Timeline strip**: the next 6 weeks of platform completion / deployment dates as markers on one line, overdue on the left |
| Going well | Projects that moved to on track · platform milestones completed · builds approved |
| Main area | **Active projects**: project, team, health + why, plan progress (done/total, %), next milestone (date + days), blocking bugs, latest build status, client link. Filters: team, health, has date passed |
| Second table | **Deliverables**: platform rows with completion % and both dates |
| Trend | Tasks completed per week (active projects) |
| Client feedback | Later, once it exists in the WBS (§7.5 of the audit). A placeholder is **not** shown |

### 6.5 Developer and QA (same template, smaller)

The same layout, on a personal scope. These replace today's different-looking homes.

| | Developer | QA |
|---|---|---|
| Key numbers | My open tasks · Bugs to fix (blocking) · Sent back to me · My builds in QA · Due this week | My test queue · Past limit · Re-tests · Reopened · Critical/major on my builds |
| Needs you | Blocking bugs · sent-back builds · bugs asking me for clarification · overdue tasks | Builds past limit · re-tests · disputed bugs I reported · unassigned builds |
| Main area | My tasks, bugs to fix, my builds | My queue (oldest first, time left on the QA limit), bugs to re-test |
| Actions | Submit a build · start timer | Start testing · report a bug |

---

## 7. Drill-down: every number opens its records

**Rule:** anything that shows a number is a link to the exact records behind it, with the filter visible on the target page. The target page also gets a "Back to Home" breadcrumb.

**Needed change:** the Builds, Bugs, Projects and WBS pages must read their filters from the address. Today they keep filters only in the page. This is the main piece of plumbing in the build.

Examples:

| From | Opens |
|---|---|
| "Builds past QA limit: 11" | `/releases?status=qa_pending,qa_in_progress,qa_done&overLimit=1&sort=oldest` |
| "Blocking bugs: 199" | `/bugs?severity=critical,major&status=active` |
| "Decisions waiting: 21" | `/bugs?status=pending_tl&team=…` |
| Team row | `/team/<id>` (existing) |
| Project row | the project page (existing) |
| Person row | `/analytics/person/<id>` (existing), with their open items |
| Pipeline stage | the Builds/Bugs list filtered to that stage |
| Coming-up item | the project's plan tab at that platform |

---

## 8. Data sources and rules

No new calculations where one already exists, and no numbers from the browser that the database already gives.

| Widget | Source (existing unless marked) | Rule |
|---|---|---|
| Health counts, reasons | `project_health_facts` → `projectHealth.js` | The one shared rule. Stage 4 adds Active/Not active |
| Builds by stage, ages | `releases` (live: not closed, not superseded) | QA limits from `SLA_HOURS` |
| Bugs by stage/severity | `countLiveBugs`, `list_bugs` | Live builds only, so each bug is counted once |
| First-time pass, turnaround | `metrics_dataset` + `passRate30` / `turnaround30` | Existing |
| Workload | `peopleWorkload` (metrics.js) | Waiting items vs the team median |
| Tasks | `wbs_status_counts`, `cms_task_counts`, open item fetches | Overdue only where the date parses. Shows "N without a date" |
| Coming up | `wbs_platform_targets`, `projects.target_completion_date`, `cms_tasks.due_date` | — |
| Going well | `releases` (approved in period), `bugs.verified_at`, health history **(new: needs a health snapshot, see below)** | — |
| Trends | `weeklyTrend` | 8 weeks |
| Activity | `bug_history`, `comments`, `bug_comments`, `releases.status_changed_at` | Labelled as bug and build activity |
| Logged time | `user_time_totals`, `project_time_totals` | Shown last; empty state when 0 |

**New back-end pieces, all read-only and none changing data:**
1. **One `home_summary(scope, period)` database function.** It returns the home's counts in one call, instead of 6–10 calls. It follows the read rules from stage 2, so each role gets only its own numbers.
2. **"Projects back on track" needs yesterday's health.**
   - Option (a): a small nightly snapshot table.
   - Option (b): drop that line. Recommended: (b) for now.
3. **Address filters** on the list pages (§7).

---

## 9. Visual design system

### 9.1 Foundations (use the existing tokens, tighten their use)

| Element | Rule |
|---|---|
| Spacing | 4/8 grid. 24px between blocks, 16px inside panels |
| Panels | One panel style for every block (`lk-panel`). No card-inside-card |
| Type scale | Page title 22/600 · section title 15/600 · body 13/400 · table 13 · KPI number 28/600 tabular · caption 12 |
| Numbers | Tabular figures, right-aligned in tables |
| Time | "2h 15m", never "1m 36s" for totals. Show "—" when there's no data |
| Surfaces | Neutral background. White panels. One accent colour (the brand indigo) for links, selection and primary buttons only |

### 9.2 Status colours (reserved; always icon + word)

| Meaning | Colour | Icon | Used for |
|---|---|---|---|
| Good | green | ✓ | On track, approved, verified, wins |
| Warning | amber | ! | Needs attention, due soon, waiting |
| Critical | red | ▲ | At risk, overdue, past limit, critical |
| Neutral | gray | ○ | Not active, no data |

These colours are never used for anything else: not for teams, not for categories, not as decoration.

### 9.3 Charts

| Rule | Detail |
|---|---|
| Which chart to use | Stat tile with sparkline for one number. Segmented bar for health mix. Meter list for workload per person. Line chart for weekly trend. Pipeline strip for stages. **No pies, donuts, gauges or dual-axis charts** |
| Lines and bars | One hue per series. 2px lines. Bars with 4px rounded ends. Recessive grid |
| Labels | Hover tooltips. Direct labels on line ends |
| Accessibility | Every chart has a table view or an aria summary |
| How many | At most two charts on any home. More analysis lives in Insights |

### 9.4 Words

- Plain labels a non-technical person understands. Examples:
  - "Waiting for a tester", not "qa_pending".
  - "Bugs QA must re-test", not "fixed".
  - "Decisions waiting for a Team Lead", not "pending_tl".
- Every number has a one-line "how it's counted", shown on hover over its label.

---

## 10. States

| State | Behaviour |
|---|---|
| Loading | Skeletons in the exact shape of each block. The page never jumps |
| Empty | One sentence on what would appear, plus the action that creates it. Example: "No builds waiting. Builds appear here when a developer submits one. [Submit a build]" |
| Error | Per block, not whole-page: "Couldn't load builds. [Retry]". The other blocks still show |
| No access | Blocks the role can't see are not drawn. No "permission denied" boxes |

---

## 11. How we will judge it (acceptance checks per role)

| Role | Within 10 seconds of opening Home, they can say… |
|---|---|
| Admin | how many active projects are healthy, the top 3 problems and who owns them |
| Manager | which team is struggling and why (quality, QA wait, or dates), and the escalations waiting |
| Team Lead | who on the team is overloaded, what is blocked, which decisions are theirs, and what's due |
| PM | which projects will miss dates, how far along they are, and the next milestones |
| Developer / QA | the single next thing to work on |

**Also:**
1. Every number opens its records, and the counts match the list it opens.
2. Every number matches a database check, per role.
3. No layout differences between roles except content.
4. Laptop (1440), small laptop (1280) and tablet (1024) are checked.
5. Loading, empty and error states are checked.

---

## 12. Build order (each step needs your approval; branch only, checked locally on staging)

| Step | What |
|---|---|
| 1 | Shared blocks: Header + pulse, KPI tile, Needs you, Coming up, Going well, Pipeline, Trend, Activity, and their states. Plus address filters on the Builds / Bugs / Projects pages |
| 2 | `home_summary` database function (read-only, staging first) |
| 3 | Team Lead home (biggest gap today) |
| 4 | Manager and Admin homes |
| 5 | PM home |
| 6 | Developer and QA homes on the same template |
| 7 | Per-role number checks, responsive and state checks. Then your review on staging |

Stage 4 of the audit (Active / Not active) is folded into step 2.

---

## 13. The whole application: one page system

You asked that these standards apply to every page, not only Home. This section covers that. Home becomes one of five page types. Every screen in the app is built from the same few parts.

### 13.1 What is inconsistent today (staging, 11 Dec, as Manager)

| Page | Header | Filters | Body | Problems |
|---|---|---|---|---|
| Home | None, only an "Insights" button | None | Summary line + tables | No title; summary words are not grouped |
| Projects | **No title** | Search, three selects, list/grid toggle | Table | Dates column shows "26 Jun 26 → —". Build column is cut off at the right edge |
| Builds | Large icon + title + subtitle | Chips, then a second filter card | **Cards**, not a table | 3 rows visible per screen. Large empty right side. Different from Projects |
| Bugs | Title + subtitle (no icon) | Chips in two rows + filter card | Two analysis panels **above** the list | The list starts below the fold. "Showing 539 of 279" is wrong wording. Analysis repeats Insights |
| WBS | None | Project picker in the top-left | Summary strip + tabs | Different header again. Large blank area while loading |
| People | None | Search + selects | **Grid of cards** with mini tiles | 6 people per screen out of 36. Inline role/team selects on every card |
| Insights, Teams, Brands, Settings, Build detail, Bug detail, Project detail | Each its own | — | — | To be listed in the full inventory in step 1 |

**The root problems:**
1. There is no shared page header.
2. Filters are built four different ways.
3. Some lists are cards and some are tables.
4. Analysis widgets are mixed into work lists.
5. Space is badly used: wide gaps on the right, few rows per screen, and big title blocks.

### 13.2 The five page types

| Type | Used for | Structure |
|---|---|---|
| **A. Home** | Each role's home (§5) | Header → key numbers → Needs you + Coming up → main table → trends |
| **B. List** | Projects, Builds, Bugs, WBS items, People, Teams, Brands | Header → status tabs with counts → one filter bar → table → pagination. Optional side panel for a quick look |
| **C. Record** | Project, Build, Bug, Person, Team, Task | Header with breadcrumb, status, key facts and actions → tabs → content (two-thirds) + facts sidebar (one-third) |
| **D. Analysis** | Insights and its drill pages | Header + scope/period → KPI row → charts in a 2-column grid → tables |
| **E. Form / settings** | Submit a build, New project, Settings, Edit person | Header → single-column form sections (max 720px) → sticky action bar. Full page, never a modal |

### 13.3 Shared parts (one component each)

| Part | Rule |
|---|---|
| **Page header** | One height (56px of content). Breadcrumb · title · one line of context (counts) · actions on the right. **No icon tiles and no subtitles that repeat the title** |
| **Status tabs** | Underlined tabs with counts. They replace today's chip rows and summary tiles. One row; extra items go into "More" |
| **Filter bar** | One row: search (left, grows), 2–3 most-used filters, "More filters" (opens a side panel), saved view, result count on the right ("128 builds"). Active filters appear as removable chips under the bar. Filters are kept in the page address (§7) |
| **Table** | One DataTable everywhere: 40px rows (compact 32px option), sticky header, first column anchored, tabular numbers, row hover actions, bulk-select where people act on many (bugs, tasks), column chooser. Shows 15–20 rows on a laptop instead of 3–6 |
| **Side panel** | A 480px right panel for a quick look or quick edit (person, bug, task) without leaving the list. Replaces inline expansions and modals |
| **Status label** | One label style, icon + word, using the reserved status colours (§9.2) |
| **Empty / loading / error** | As §10, on every page |

### 13.4 Using space well

1. **Content width:**
   - Lists and analysis pages fill the screen width up to 1600px, then centre.
   - Forms cap at 720px.
   - Record pages use two-thirds for content and one-third for facts.
2. **Remove vertical waste:**
   - no hero headers;
   - one filter row instead of chips plus a filter card;
   - status tabs instead of summary tiles.
   
   The list starts within about 180px of the top bar (today it is ~330px on Builds and ~600px on Bugs).
3. **No dead right side:** tables stretch, and cards are not used for list rows. Long text wraps to at most two lines, with the full text on hover.
4. **Density:**
   - 24px between page sections, 16px inside panels, 12px table cell padding;
   - no panel inside a panel.
5. **Analysis belongs in Insights,** not on work lists. "Oldest open problems" and "Needs a decision" move off the Bugs list. On Home they become Needs you; in Insights, the deeper version.
6. **Every block has a job:** if a block doesn't support a decision of the page's user (§6.0), it is removed.

### 13.5 Page-by-page mapping (summary; full inventory in step 1 of the build)

| Page | Type | Main change |
|---|---|---|
| Home (6 roles) | A | §5–6 |
| Projects | B | Add a header. Fix the dates and build columns. Health label with reason. Next milestone column |
| Project detail | C | Same header/tabs/facts sidebar as every record |
| Builds | B | **Cards → table** (build, project, platform, status + time in status, tester, open bugs, submitted by, date). The QA time limit is shown as a time-left label |
| Build detail | C | Header with the decision actions (Approve / Send back / Assign tester) and status; checklist, bugs and comments as tabs |
| Bugs | B | Analysis panels removed (they move to Home/Insights). Tabs: With developer · Re-test · Decision · Verified · All. Bulk actions |
| Bug detail | C (or side panel from the list) | Same record pattern |
| WBS | B with a project picker in the header | Same header. The progress strip becomes the header's context line + a meter. Tree table |
| People | B | **Card grid → table** (name, role, team, open items, logged, pass rate). Role/team are edited in the side panel, not inline on every card |
| Teams, Brands | B | Same list pattern |
| Insights | D | Same header and scope/period controls as Home |
| Settings, Submit build, New project | E | Single-column form pages with a sticky action bar |
| Client view, Login | Own layout | Only the type, colour and spacing tokens are unified |

### 13.6 Build order, updated

The app-wide work slots in **before** the role homes, because the homes are built from these parts:

| Step | What |
|---|---|
| 1 | Full page inventory and shared parts (header, tabs, filter bar, table, side panel, states) |
| 2 | List pages: Builds and People (cards → tables), then Projects, Bugs, WBS, Teams, Brands |
| 3 | Record pages: Build, Bug, Project, Person, Team, Task |
| 4 | Forms and Settings |
| 5 onwards | The home steps from §12 |

Each step is one branch commit, checked locally on staging, with nothing pushed without your go-ahead. **No change to data, workflows, permissions or business rules.** This is layout and presentation only.

### 13.7 No big boxes for a bare count (rule for every page)

**Example: the People page today** (your screenshot). Six large boxes each hold one number and one word: "36 Total", "2 Admins" and so on. They:
- take a full row of the screen;
- tell nothing you can act on;
- can't be clicked;
- leave out the Manager, so 2 + 3 + 1 + 5 + 24 = 35, not 36.

The same pattern is on Home, Insights, CMS, WBS, Project hub, the Task page and the Team page.

**The rule:**
1. **A count that only splits a list is a filter, not a tile.** It goes in the status tabs or the filter bar. For example, the People page becomes:
   `All 36 · Developers 24 · QA 5 · Team Leads 3 · Project Managers 1 · Manager 1 · Admins 2`
   in one 40px row. It is clickable, and it filters the table.
2. **A tile is allowed only if it earns its space.** It needs at least three of these four:
   - a number someone decides on;
   - context: a change vs the last period, a target, or "of N";
   - a breakdown or trend: a segmented bar or sparkline;
   - a drill-down link.
   
   For example, a People tile could read: "**4 people overloaded** · team normal 5 items · Kainat Jabbar 98 · Open list →".
3. **Tile size follows content.** Tiles are at most 96px tall, with no empty padding. Four to six per row, only on Home and Insights. List pages have no tiles at all.
4. **Every number is a link** to the records behind it (§7).
5. **Counts must add up.** Where a total is shown, its parts add to it, or the gap is labelled (e.g. "1 other").

**Fix list:** I'll check every tile row in the app against this rule in step 1 of the build (the full inventory). Each one either becomes a tab or filter, or gains the context it lacks.
