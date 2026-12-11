# Role-based Home dashboards: Stage 1 audit

**Status:** audit only. No code was written for this stage and no data was changed.

**Covered here:**
- **Step 1, audit:** the data that exists, the roles, and how work moves through the system.
- **Step 2, data mapping:** where each requested metric comes from.
- **Step 3, gap analysis:** what the data cannot answer.
- **Step 4, dashboard plan:** the proposed page for each role.

Implementation (steps 5–8) starts only after you approve this, one role at a time.

**Sources read:**
- `supabase/migrations/*.sql`: 33 migrations, covering tables, database functions and access rules.
- `src/api.js`, `src/shared/permissions.js`, `src/constants.js`, `src/ReleaseTracker.jsx`.
- The existing home code: `src/features/dashboard/home/*`, `src/shared/projectHealth.js`.

---

## 1. Audit of the existing system

### 1.1 Data that exists (tables)

| Area | Table | What it holds | Key fields for dashboards |
|---|---|---|---|
| Organisation | `teams` | Teams | name |
| | `profiles` | People | role, team_id, **left_at** (people who left), former_team_id |
| | `brands` | White-label brands for the client portal | — |
| Projects | `projects` | Projects | type (incl. `cms`), team_id, cms_team_id (a 2nd team doing the CMS part), components, start_date, target_completion_date, completion_date, deployment_date, ongoing_support, wbs_enabled, brand_id |
| | `project_members` | Who works on a project | project_role (developer / qa), access_type (home / guest), expires_at |
| | `project_merges` | Projects merged into others | — |
| | `project_resources`, `project_credentials` (+ log) | Links, documents, credentials | — |
| | `client_links` | A share link per project for the client portal | show_open_bugs |
| Plan (WBS) | `wbs_items` | Modules and tasks | type (module / task), status, assigned_to, priority, **estimated_completion_date (stored as text)**, actual_completion_date, track (scope / design / marketing), qa_approved_at / by, updated_at |
| | `wbs_platform_targets` | Per-platform dates | completion_date, deployment_date |
| CMS work | `cms_tasks` | Requests for CMS projects | category, requested_by (AM / PMO / SEO), status, assigned_to, priority, due_date, completed_at |
| | `cms_stages` | CMS project journey (template → launch) | status pending / in_progress / done / skipped |
| Builds | `releases` | Builds submitted to QA | status, submitted_by_id, assigned_qa, qa_assigned_at, status_changed_at, qa_completed_at, closed_at, supersedes_release_id, environment, platform, wbs_platform_type |
| | `release_tasks` | Which WBS tasks a build delivers | task_id |
| | `release_checklist`, `checklist_items` | QA checklist per project and build | — |
| | `comments` | Comments on a build | author, body |
| Bugs | `bugs` | Bugs found on a build | severity, status, created_by_id, wbs_task_id, **bug_key** (same bug across builds), carried_forward, iteration, verified_at / by, resolution_* |
| | `bug_history` | Every bug status change | previous_status → new_status, moved_by, created_at |
| | `bug_comments` | Comments on a bug | — |
| Time | `time_logs` (+ segments, items, bugs) | Time logged by person, project, task, bug or build | worked_ms, started_at / ended_at |
| Messages | `notifications` | Per-person notifications (the bell) | type, read, release_id, bug_id, link |

### 1.2 Status definitions (`src/constants.js` and database checks)

| Object | Statuses | Rules |
|---|---|---|
| **Build** (`releases.status`) | qa_pending → qa_in_progress → qa_done → **approved** / **sent_back**; closed | QA time limit: 24h to start, 72h to test, 48h for sign-off (`SLA_HOURS`) |
| **Bug** (`bugs.status`) | open → in_progress → fixed → verified; disputed ("Needs clarification"); pending_tl (waiting for a Team Lead decision) | Critical and major bugs block approval. Fix time limit is 5 days (`BUG_SLA_DAYS`) |
| **WBS task** (`wbs_items.status`) | not_started, in_progress, in_qa, completed, blocked | A task completes through QA sign-off (`qa_approved_at`) |
| **CMS task** (`cms_tasks.status`) | todo, in_progress, in_review, done, on_hold | — |
| **Project health** (`project_health_facts` + `src/shared/projectHealth.js`) | At risk, Needs attention, On track, Not active | One rule, already used on the Projects list, Company page and Team page |

### 1.3 Roles: what each can see and change

| Role | Sees (app rules) | Can change (database rules) |
|---|---|---|
| Admin | All projects | Everything: people, teams, brands, projects |
| Manager | All projects (`hasOrgScope`) | **Nothing.** Not in `manages_project`, so no project rights; no Insights or People pages |
| Project Manager | All projects | Every project (`manages_project`), create and move projects, edit people's details (except Admins). Never a project member |
| Team Lead | Their team's projects plus projects they are a member of | Their team's projects and plans, Developers and QA on their team, bug decisions |
| Developer | Projects they are a member of, plus their team's | Their tasks, builds, bug fixes, time |
| QA | Projects they are a member of, plus their team's | Testing, bug reports, build sign-off |

> **Important finding:** the database lets **every signed-in user read every project, build, bug and WBS item** (`USING (true)` on the read rules). Who sees what is decided only in the app (`scopedProjects` in `ReleaseTracker.jsx`). Dashboards must use that same scope. No dashboard query may skip it.

### 1.4 How work moves (existing workflows)

- **Build:**
  1. A Developer submits a build.
  2. It waits for a tester. A Team Lead or QA picks one (`assigned_qa`).
  3. QA tests it.
  4. QA marks it done.
  5. Sign-off: **approved**, or **sent back** to the Developer.
- **Bug:**
  1. QA reports it with a severity.
  2. The Developer works on it, then marks it fixed.
  3. QA re-tests it: **verified**, or reopened.
  4. The Developer may instead dispute it ("not a bug", duplicate, out of scope). It then goes to **pending_tl**, and the Team Lead approves or rejects.
- **WBS task:**
  1. Not started → in progress → in QA (delivered in a build) → completed (QA signed off).
  2. A task can also be marked blocked.
- **CMS task:** to do → in progress → in review → done, or put on hold.

### 1.5 What the current data looks like

Counts as the app shows them on the Admin home. These come from **production**: the local server was running with production settings (see section 6).
- 4 teams, 28 people, 170 projects.
- Health: 4 at risk, 8 need attention, 56 on track, **102 not active**.
- 502h logged in the last 7 days.
- 11 builds past the QA time limit, the oldest waiting 168 days.
- 4 builds with no tester.
- **142 bugs open more than 5 days.**
- 4 people with high pending work.

I didn't take exact table counts. Running direct count queries on production with your sign-in was blocked. If you want exact totals per status, you can approve read-only count queries, or run them yourself in the Supabase SQL editor.

**Data-quality points that affect dashboards:**
- **About 60% of projects are "Not active"**, and many builds are months old and still in QA. Company totals mix old work with current work. Dashboards should lead with *active* work and show old work as clean-up.
- **`estimated_completion_date` on WBS tasks is free text**, not a date. Overdue and upcoming counts only work where the text reads as a date.
- **Shared projects:** a project with a `cms_team_id` belongs to two teams. Team totals can therefore add up to more than the company total; this must be shown, not hidden.
- **Carried-forward bugs:** the same bug (`bug_key`) is copied into each new build. Bug counts must count each bug once, on the live build. `countLiveBugs` already does this.
- **Superseded and closed builds** must not count as waiting.
- **People who left** (`left_at`) must not count in workload or headcount.

### 1.6 Calculations that already exist (reuse them, don't duplicate)

| Need | Existing source |
|---|---|
| Project health and its reason | `project_health_facts()` RPC → `src/shared/projectHealth.js` (one rule) |
| Builds, open and resolved bugs per project | `project_summaries()` → `api.fetchProjectSummaries` |
| Builds and bugs for metrics (time window) | `metrics_dataset()` → `useMetricsData` |
| Per-person summaries | `user_summaries()` → `api.fetchUserSummaries` |
| WBS and CMS status counts | `wbs_status_counts()`, `cms_task_counts()` |
| Time logged per person and per project | `user_time_totals()`, `project_time_totals()` |
| Live bug count (no double counting) | `api.countLiveBugs` |
| Build flow, bug flow, first-time pass rate, turnaround, workload, attention lists | `src/features/dashboard/home/metrics.js` (client side, from the data above) |

> **Duplicate rule found:** `metrics.js` still has its own `projectHealth()` fallback alongside the shared health rule. Dashboards must use only the shared rule.

---

## 2. Metric → data source mapping

Legend:

| Mark | Meaning |
|---|---|
| ✅ | Available today, with a clear rule |
| 🟡 | Available, but needs a definition or comes with a caveat |
| ❌ | Not in the data (see gaps, section 3) |

### Admin

| Metric | Source and rule | Status |
|---|---|---|
| Total projects: Active / Completed / On hold | No project status field. Health gives *Not active* (no build in QA, no task in progress, nothing done for 30 days); "completed" and "on hold" don't exist | ❌ (use health levels instead) |
| Total clients | No clients table. `client_links` are share links, `brands` are portal brands | ❌ |
| Total team members | `profiles` without `left_at`, by role | ✅ |
| Overall project completion | WBS tasks completed ÷ total, plus resolved ÷ all bugs (the rule the project page uses). CMS projects use CMS tasks done ÷ total | 🟡 needs one agreed company-level definition |
| Projects at risk or delayed | Shared health rule: At risk / Needs attention, with the reason | ✅ |
| Team workload and availability | Workload = pending builds, bugs, reviews and tasks against the team median (`peopleWorkload`). Time logged from `user_time_totals`. **No capacity or leave data** | 🟡 workload ✅, availability ❌ |
| Open / unresolved bugs | `countLiveBugs` (status not verified, live builds only), by severity | ✅ |
| Projects awaiting approval | No project approval step. Closest existing approvals: builds waiting for sign-off (`qa_done`), bug decisions (`pending_tl`), WBS tasks in QA | 🟡 rename to "Waiting for approval" with those three |
| Team performance overview | Per team: first-time pass rate, days to QA decision, builds approved, open critical / major (`metrics_dataset`, as Insights does), time logged | ✅ |
| Recent activities | `bug_history`, build comments, bug comments, build `status_changed_at` (latest only), time logs. **No history table for builds or WBS tasks** | 🟡 partial |
| Upcoming deadlines | `wbs_platform_targets` (completion / deployment), `projects.target_completion_date`, `cms_tasks.due_date`, WBS estimated dates (text) | 🟡 |
| Budget / resources | No budget data | ❌ |

### Manager

| Metric | Source | Status |
|---|---|---|
| Projects across managed teams | **No link between a Manager and teams.** Managers see the whole company | ❌ scope (see gaps) |
| Active / delayed / completed | Health levels (see Admin) | 🟡 |
| Workload, progress, at risk, open bugs by severity, upcoming deadlines | Same sources as Admin | ✅ / 🟡 |
| Team productivity, team comparison | Per-team metrics as in Insights | ✅ |
| Pending approvals | Build sign-offs, bug decisions, WBS in QA | 🟡 |
| Actions: assign team leads, manage resources | **A Manager has no write rights today** | ❌ (permission change needed) |

### Team Lead ("Lead")

| Metric | Source | Status |
|---|---|---|
| My team's active projects | Team projects with the health rule | ✅ |
| Team members and workload | `profiles` on the team (not left) + `peopleWorkload` + time logged | ✅ |
| Tasks assigned / completed / overdue | `wbs_items` + `cms_tasks` (assigned_to, status, dates). Overdue uses the text date | 🟡 |
| Builds submitted; QA pending / approved / rejected | `releases` by status, team scope, time window | ✅ |
| Open bugs by severity | `countLiveBugs` for team projects | ✅ |
| Member performance | Per person: first-time pass, builds, bugs to fix, time logged (`user_summaries`, `metrics_dataset`) | ✅ |
| Blocked tasks | WBS `blocked`, CMS `on_hold` | ✅ |
| Upcoming deadlines | Platform targets, project target dates, task dates | 🟡 |
| Recent team activity | bug_history and comments on team projects | 🟡 partial |

### Project Manager

| Metric | Source | Status |
|---|---|---|
| "My" active projects | **PMs are never assigned to projects** (by design: `pm_not_a_member`); they see all projects | ❌ "my" scope |
| Completion %, milestones, timelines | WBS completion; milestones = platform targets plus project start / target dates; CMS journey stages | ✅ / 🟡 |
| Tasks done / pending / overdue, blocked | WBS and CMS tasks | ✅ / 🟡 (text dates) |
| Sprint progress | No sprints | ❌ |
| Open bugs by severity; build and release status | `countLiveBugs`, `releases` | ✅ |
| Team workload | `peopleWorkload` across teams | ✅ |
| Client feedback and pending decisions | No client feedback data (the portal is read-only for clients). Pending decisions = bug decisions | ❌ / 🟡 |
| Upcoming deliverables | Platform completion / deployment dates | ✅ |

### Developer

| Metric | Source | Status |
|---|---|---|
| My assigned tasks; in progress; overdue; upcoming | `wbs_items` / `cms_tasks` where assigned_to = me | ✅ (dates 🟡) |
| My open bugs / bugs assigned to me | **Bugs have no assignee.** The owner is the person who submitted the build (`bugOwnerId`) | 🟡 rule exists, no direct assignment |
| Tasks waiting for review | WBS `in_qa`, CMS `in_review` | ✅ |
| Tasks sent back for fixes | Builds `sent_back`; bugs linked to a task (`wbs_task_id`). WBS has no sent-back status | 🟡 |
| Build submission status | `releases` where submitted_by_id = me | ✅ |
| Recent comments and updates | Build comments, bug comments and bug_history on my builds; notifications | ✅ |

### QA

| Metric | Source | Status |
|---|---|---|
| Builds awaiting testing / in QA / approved / sent back | `releases` by status (assigned to me, or with no tester) | ✅ |
| Assigned testing tasks | Builds assigned to me; WBS tasks in QA on those builds (`release_tasks`) | ✅ |
| Open bugs by severity; critical and major unresolved | `countLiveBugs` with severity | ✅ |
| Bugs awaiting verification | Bugs `fixed` | ✅ |
| Reopened bugs | `bug_history` fixed → open; also `iteration > 1` | ✅ |
| Testing progress | Per build: checklist items ticked (`release_checklist`), bugs found. No test cases | 🟡 |
| Upcoming testing deadlines | The QA time limit (24h / 72h / 48h) from `status_changed_at` | ✅ (deadlines come from the time limit, not set dates) |

### Common elements

| Element | Source | Status |
|---|---|---|
| Notifications | `notifications` (the bell already exists) | ✅ |
| My pending actions | Existing attention rules in `metrics.js` (per role) | ✅ |
| Search | `searchReleasesAndBugs` (the header search already exists) | ✅ |
| Quick access to my projects | Scoped projects | ✅ |
| Profile and settings | Existing Account page | ✅ |

---

## 3. Gap analysis: what the data cannot answer today

Each gap needs a decision from you **before** a dashboard shows it. Nothing here is built without your approval, and none of it changes existing data.

| # | Gap | Asked for in | Options |
|---|---|---|---|
| G1 | **No project status** (Active / Completed / On hold) | Admin, Manager | **(a)** Use the existing health levels (Not active ≈ idle) and show no "completed" or "on hold". **(b)** Add a project status field (database change, set by PM / Admin) |
| G2 | **No clients** | Admin, PM | (a) Leave clients out. (b) Add a clients table and link it to projects (database change) |
| G3 | **No budget / cost data** | Admin | Leave it out. Only time logged exists |
| G4 | **Managers have no team scope and no rights** | Manager | (a) Manager = read-only company view (as today). (b) Add a manager→teams link, plus the rights you want (assign leads, manage resources) (database change) |
| G5 | **PMs are not assigned to projects** | PM | (a) PM = all projects, as today. (b) Add a PM → project assignment (database change; reverses the current "PMs are never members" rule) |
| G6 | **No sprints** | PM | Leave it out |
| G7 | **No client feedback** | PM | Leave it out (the client portal is read-only) |
| G8 | **No capacity or leave data**, so no true "availability" | Admin, Manager, Lead | Show workload against the team median and time logged, labelled as such. Not called "availability" |
| G9 | **WBS task dates are text** | All task deadlines | Count only the dates that parse, and show how many tasks have no usable date. A later clean-up could convert the field (database change) |
| G10 | **No history for builds or WBS tasks**; only bugs have a full history | Recent activities | A feed from bug_history, comments and the latest build status change, labelled "Recent bug and build activity". A full feed needs a history table (database change) |
| G11 | **Bugs have no assignee**; the owner is the build's submitter | Developer | Keep the existing rule ("bugs on builds you submitted") and label it that way |
| G12 | **No "projects awaiting approval"** | Admin, Manager | Use "Waiting for approval": build sign-offs, bug decisions, WBS tasks in QA |
| G13 | **Read access is open in the database**; scoping lives in the app | All | Every dashboard query uses the app's scope. Tightening the database rules is a separate security task |
| G14 | **A second health calculation** in `metrics.js` | All | Remove it so only the shared rule is used (code clean-up, no data change) |

---

## 4. Proposed dashboard structure, per role

**One layout for every role**, in this order (the plan from `consistency-plan.md`):

1. **Header:** greeting, role · team, "N items need your attention", and the role's actions.
2. **Key numbers:** one strip. Each number is clickable and opens the matching filtered list.
3. **Needs you:** pending actions, each with its button.
4. **Main work:** the role's main table.
5. **Charts:** only where a trend helps a decision (weekly bugs and builds, health mix).
6. **Upcoming deadlines** and **recent activity.**

All states use the shared parts: loading skeletons, a plain empty message, and an error message with Retry.

### Admin: company visibility and control
- **Numbers:** people (by role) · teams · projects by health · open bugs (critical / major) · builds waiting for a tester · builds past the QA time limit · logged this week.
- **Needs you:** projects at risk · builds past the time limit · teams with builds but no QA · builds with no tester · bugs past 5 days · overloaded people · bug decisions waiting.
- **Main:** projects that need help (health, why, bugs, team) · teams (health mix, workload, this week).
- **Charts:** company bug and build trend (8 weeks) · team comparison (first-time pass, days to decision).
- **Upcoming deadlines:** platform completion / deployment dates in the next 30 days, overdue first.
- **Recent activity:** latest bug status changes and comments.
- **Actions:** Add a person · Manage teams & leads · New project · Insights.

### Manager: monitor teams and project performance (read-only, unless G4 changes it)
- Same as Admin, scoped to G4's decision, **without admin actions**.
- **Actions:** open team, open project, Insights (needs your yes; today Managers have no Insights).

### Team Lead: run the team's daily work
- **Numbers:** tasks in progress · blocked · overdue · decisions for me · builds in QA · sent back · open bugs (blocking) · to re-test · logged this week · people who logged nothing.
- **Needs you:** bug decisions · blocking bugs · builds past the time limit · sent back · no tester · disputed bugs · overdue and blocked tasks · overloaded people (with who is free).
- **Main:** my team's projects (health, plan %, open bugs, activity, next date) · my team (workload, bugs to fix, to test, time).
- **Charts:** where work is waiting · weekly bugs and builds.
- **Upcoming deadlines** and **recent team activity.**
- **Actions:** open WBS (assign tasks) · assign a tester · decide bugs · New project.

### Project Manager: keep projects on track (scope per G5)
- **Numbers:** active projects · at risk / need attention · tasks overdue · blocked · open critical / major · builds waiting · deliverables due in 14 days.
- **Needs you:** at-risk projects · passed or close platform dates · blocked tasks · builds past the time limit.
- **Main:** projects with completion %, next milestone, open bugs and build status.
- **Upcoming deliverables:** platform and project dates.
- **Actions:** New project · open plan (create and assign tasks, update dates) · move a project to a team.

### Developer: assigned work
- **Numbers:** my open tasks · in progress · overdue · blocked · bugs to fix (blocking) · my builds in QA · sent back to me · logged this week.
- **Needs you:** blocking bugs · sent-back builds · overdue tasks · bugs waiting for my reply · due this week.
- **Main:** my tasks · bugs to fix · my builds.
- **Recent activity:** comments and status changes on my builds and bugs.
- **Actions:** Submit a build · start a timer on a task · open a bug to fix or reply.

### QA: testing and quality
- **Numbers:** assigned to me · waiting for a tester · past the time limit · to re-test · reopened · critical / major open on my builds · tested this week · sent back this week.
- **Needs you:** my builds past the time limit · re-tests · disputed bugs I reported · builds with no tester · tested builds waiting for sign-off.
- **Main:** my test queue (oldest first, time left) · bugs to re-test.
- **Charts:** where work is waiting.
- **Actions:** start testing · report a bug · verify or reopen · approve or send back.

---

## 5. Stages from here (revised after your decisions, see section 7)

Each stage is reviewed and approved by you before the next one starts. Database changes go to **staging first**. Production only on your go-ahead.

| Stage | What | Database change? |
|---|---|---|
| **1** | Audit, mapping, gaps, structure | No. **Done** |
| **2** | **Permissions in the database** (section 7.4): every role can only read its own projects' data | Yes: new read rules on staging, tested per role |
| **3** | **Managers and teams** (section 7.3): Admin assigns Managers to teams; Managers get their teams' scope and the rights you approve | Yes: one new table plus rule changes |
| **4** | **Project status Active / Not active** (section 7.1) | No (uses existing build dates) |
| 5 | Shared home layout and the **Developer** home | No |
| 6 | QA home | No |
| 7 | Team Lead home | No |
| 8 | Project Manager home (all projects, section 7.2) | No |
| 9 | Manager home (their teams) and Admin home | No |
| 10 | Check every role: permissions, numbers against the database, empty and error states | No |
| 11 | Staging, then production | Your go-ahead |
| Later | Client feedback inside the WBS (section 7.5) | To be designed |

Stages 2 and 3 come first because every dashboard depends on who may see what. The earlier branch `ui/consistent-role-homes` (local only, never pushed) will be redone to follow this. Nothing from it is merged.

## 6. Found during the audit: the local server points at production

The local preview server (`localhost:5174`, "release-tracker-staging") was already running and **connected to the production database** (`vjbzjgowhdzwomthsmsr`), not staging. All my checks on it only read data: page views and one menu click. **No data was changed.**

Before Stage 2:
1. Restart that server with the staging settings.
2. Sign in there with a staging account.


---

## 7. Your decisions and the designs that follow (11 Dec 2026)

| Gap | Your decision | Section |
|---|---|---|
| G1 Project status | **Needed.** For now: Active / Not active, based on builds in the last 30 days | 7.1 |
| G2, G3 Clients, budget | **Not needed.** Removed from every dashboard | — |
| G4 Managers | **Needed:** Managers are linked to teams and get rights | 7.3 |
| G5 Project Managers | Assigned to **every project** by default, so "my projects" = all projects | 7.2 |
| G6 Sprints | **Not needed** | — |
| G7 Client feedback | Will be added **in the WBS** later | 7.5 |
| G8 Capacity / leave | No change: show workload and time logged, not "availability" | — |
| G13 Permissions | **Needed:** the database must enforce who sees what | 7.4 |

Removed from the role pages in section 4:
- Admin: total clients, budget / resource overview.
- PM: sprint progress, client feedback (until 7.5).

### 7.1 Project status: Active / Not active

- **Rule:** a project is **Active** when at least one build was submitted for it in the last **30 days**. Otherwise it is **Not active**.
- **Source:** `project_summaries()` already returns `latest`, the date of the project's latest build (`max(releases.date)`). **No database change.**
- **Where it shows:**
  - a Status column and filter on the Projects list;
  - the project page header;
  - Active / Not active counts on the Admin, Manager and PM homes;
  - dashboards lead with Active projects.

**Two points to confirm:**

1. **CMS projects have no builds.** Under this rule all of them are Not active. Choices:
   - **(a)** For CMS projects, Active = a CMS task created, updated or completed in the last 30 days. Data exists: `cms_tasks.updated_at` / `completed_at`.
   - **(b)** Keep builds only. Every CMS project shows Not active.
2. **Health already has a "Not active" level.** Today it means nothing in QA, no task in progress and no activity for 30 days. With the new status, two different rules would both say "Not active". Choices:
   - **(a)** Status (Active / Not active by builds) is the one activity rule. Health levels (At risk / Needs attention / On track) apply only to Active projects. Health's own "Not active" level is removed.
   - **(b)** Keep both and rename health's level to "Quiet" so the words don't clash.

### 7.2 Project Managers: every project

- This matches today: a PM sees and manages every project (`manages_project`, `hasOrgScope`). **No change.**
- The PM home's "my projects" = all **Active** projects, sorted by health and next date.

### 7.3 Managers and teams (database change, staging first)

**Today:**
- The `Manager` role sees the whole company.
- It **cannot change anything.** `can_write()` explicitly excludes Managers, and only Admins may change roles.

**Proposed:**

1. **New table `team_managers`:** `team_id`, `manager_id`, `assigned_by`, `created_at`.
   - A Manager can manage several teams.
   - Only Admins add or remove links, on the Teams & leads page.
   - Existing data is untouched.
2. **What a Manager sees:** the projects of their teams (`team_id` or `cms_team_id` in their teams), those teams' people, and the builds, bugs, plans and time on those projects.
   - A Manager with no team sees nothing until an Admin links them.
   - Alternative: until linked, they keep today's company-wide read-only view.
3. **What a Manager can do (please confirm each):**
   - Assign or change the **Team Lead** of their teams.
   - **Move Developers and QA** between their own teams.
   - **Assign a QA tester** to builds on their teams' projects.
   - **Handle escalations:** decide bug decisions waiting for a Team Lead (`pending_tl`) on their teams' projects.
   - Open **Insights** for their teams.
   - Not included unless you say so: create, delete or move projects; edit project plans; anything outside their teams.
4. **Rules that change:**
   - `can_write()` lets Managers write within their scope.
   - New `manages_team(team)`.
   - `enforce_role_change` allows a Manager to make someone Team Lead on their own teams only.

### 7.4 Permissions enforced by the database (staging first)

**Today:** the read rules on projects, builds, bugs, WBS and related tables are `USING (true)`: any signed-in user can read everything. The app filters what is shown.

**Proposed:**

- **One function `can_see_project(project_id)`, mirroring the app's scope exactly:**

  | Who | Can see |
  |---|---|
  | Admin, Project Manager | All projects |
  | Manager | Projects of the teams they manage (7.3) |
  | Team Lead, Developer, QA | Projects they are an **active member** of (`project_members`, honouring `expires_at` for guests), **or** projects of their team (`team_id` or `cms_team_id` = my team) |

- **Read rules replaced with `can_see_project(...)` on:**
  - `projects`, `project_members`, `project_resources`;
  - `releases`, `release_tasks`, `release_checklist`, `comments`;
  - `bugs`, `bug_history`, `bug_comments`;
  - `wbs_items`, `wbs_platform_targets`, `cms_tasks`, `cms_stages`;
  - time logs (already scoped: to be checked).
- **Stays readable by everyone signed in:** `profiles` (names and roles for avatars and assignment) and `teams`.
- **Summary functions:** those that run as the caller (`project_summaries`, `metrics_dataset`, …) follow the new rules automatically. Those that run with owner rights (`project_health_facts`, `user_summaries`, …) get the same check added inside.
- **Client portal:** unchanged. It uses its own token-based functions.
- **Testing on staging:**
  - Sign in as each role.
  - Check that the counts match the app's current scoped counts.
  - Check that another team's project, build or bug cannot be read, even by a direct request.
- **Risk:** someone with no team and no memberships sees nothing. Today the app does the same, so behaviour doesn't change; the database now enforces it.

### 7.5 Client feedback in the WBS (later)

To be designed with you when we reach it, for example a WBS item type or track "Client feedback" with a status and owner. Once it exists, the PM home shows "Client feedback: open / overdue". Not part of the stages above.

### 7.6 Answers confirmed (11 Dec 2026)

- **CMS projects:**
  - A CMS project is **Active** when a CMS task was created, updated or completed in the last 30 days (`cms_tasks.created_at` / `updated_at` / `completed_at`).
  - Every other project is Active when a build was submitted in the last 30 days.
- **Health:**
  - Active / Not active comes **only from the new status**.
  - Health (At risk / Needs attention / On track) is shown for **Active projects only**.
  - Health's own "Not active" level is removed from `projectHealth.js` and `project_health_facts`, in stage 4.
- **Manager rights on the teams they manage (all four confirmed):**
  - Assign or change the Team Lead.
  - Move Developers and QA between their teams.
  - Assign QA testers to builds.
  - Decide escalations: bug decisions waiting for a Team Lead, plus Insights for their teams.
  - Nothing else: no creating, deleting or moving projects, and no editing plans.

### 7.7 Correction: one Manager for the whole department (11 Dec 2026)

- There is **one Manager**, over every team. Each team is run by its Team Lead.
- The team-link design in 7.3 (the `team_managers` table, the "Managers" picker on Teams & leads) was dropped.
- The Manager sees every team. On any team they can:
  - set the Team Lead;
  - move Developers and QA between teams;
  - assign testers;
  - decide bug closes waiting for a Team Lead.
- The Manager can do nothing else.
- Staging: Ahmed Hakim Ali is the Manager, so **Gamma Unit has no Team Lead** until one is set.
