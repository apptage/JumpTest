# Workload, delivery dates and escalation: plan (agreed)

Status: **agreed plan, nothing built yet.** Data numbers are read-only checks on production, 15 Dec 2026.

**How we work:** stage by stage. Each stage is built on a branch, run **locally against the staging database**, checked on screen, and shown to you. Nothing goes to staging or production without your go-ahead. **No new screens or styles:** everything uses the current design (Home matrix, status words with icons, side panels with item lists, Facts, Bars, WBS module headers). No modals.

---

## 1. Data we use, and what it's like today

| Data | Source | Today |
|---|---|---|
| **Module delivery date** | The module's date, set with "Edit module". Saved on every task in the module (`wbs_items.estimated_completion_date`); the module's date is the latest of its tasks. | **The source of truth.** 94 of 1,076 modules have one, on 5 projects, and all are in the past (latest 13 Nov). Every module has a single date (none mixed). Free text in mixed formats. |
| Task owners | `assigned_to` (Frontend), `backend_assigned_to` | Filled on many open tasks, often bulk-assigned |
| Who is on a project | `project_members` (lead / developer / qa) | Bloated (one person is on 68 projects), so it only counts on **active** projects |
| Time logs | `time_logs`, `time_log_items` | Reliable since 8 Dec: ~25 people log 6–9 h a working day; none on Sat/Sun |
| Bugs, builds | `bugs`, `releases` | Reliable |
| Project status | — | **Doesn't exist** (needed) |
| Escalation | — | **Doesn't exist** (needed) |

**No change to existing records.** We don't convert or rewrite dates. The only database additions are project status and escalation (§5).

### Reading module dates (in code, no data change)
One strict reader, used everywhere:
- Day first: `25-9-2026`, `03/07/2026` = 3 July, `7/3/2026` = 7 March.
- Month names: `13 Nov 2026`, `9-nov-2026`, plus the typo `26-0ct-2026` (zero for O).
- A date it can't read is **never guessed**. It's listed as "date not readable" so a Team Lead fixes it on the WBS page.

The WBS page's own module date display uses the same reader, so both always agree. (Today it uses the browser's reader, which could take `03/07/2026` as 7 March.)

---

## 2. Definitions

**Active project.** Project status = Active or Escalated. Ignore On hold, Done and Cancelled everywhere in workload.

**Escalated project.** An active project with an escalation flag, an escalation delivery date, a reason, and who escalated it. It's **not** treated as an ordinary active project:
- always listed first, with its badge;
- its date counts as a delivery;
- it feeds the Overloaded rule (below).

**Open module.** A module (project + part + module name) with at least one task not completed.

**A module belongs to a person** if they own (Frontend or Backend) at least one **open** task in it.

**Module timing:**

| State | Rule |
|---|---|
| Overdue | Date passed, module still open |
| Due this week | Date from today to today + 7, still open |
| Upcoming | Date after today + 7, still open |
| No date | Open, no date (or not readable) |
| Done | No open tasks |

**Next delivery (per person).**
- The nearest **upcoming** date (today or later) among their open modules on active projects, and their escalated projects' escalation dates.
- Shows **all** modules due on that date, with project and module names. Example: 19 Dec — Authentication and Profile (Project X).
- It updates by itself when dates or owners change, because it's computed live, never stored.

**Committed work (per person):**

| Role | Counts |
|---|---|
| Developer | Open modules that are **overdue** or **due this week** (each module counts once) + bugs to fix + builds sent back to them |
| QA | Builds to test + bugs to re-test |
| Team Lead | Shown for information (their projects' deliveries and escalations); **not given a workload status**, unless you decide otherwise |

Future modules (Upcoming) never count. Modules with no date don't count, but are listed as "no date" so they get dated.

**Effort.** Hours logged per working day (Mon–Fri) over the last 3 working days:
- Today counts live, including running timers.
- Days over 12 h are flagged as a probable forgotten timer and capped at 12 h in the average.

**Team normal.** The middle value of committed items across the team's Developers (or QA, for QA). This is the same idea Home uses today.

---

## 3. Workload status

Checked **in this order**; the first match wins, so every person gets exactly one status.

| # | Status | Rule |
|---|---|---|
| 1 | **Overloaded** | Any of: an overdue module or a bug past its fix time; 2 or more deliveries this week on **different** projects; on an escalated project **and** committed on another project; committed items over 1.5 × team normal |
| 2 | **Busy** | Has committed work on 2 or more active projects, **or** has committed work and averages 6 h/day or more |
| 3 | **Light** | Has committed work on 1 active project and no delivery this week |
| 4 | **Available** | No committed work |

The hours are a signal, not the decision. If someone has no committed work but logs 8 h/day, they're still **Available**, with a note: "logging 8 h/day on: …", which shows where their time goes. Each status shows its reason in plain words ("2 deliveries this week: Hiked 19 Dec, Otaku 22 Dec").

---

## 4. Daily workload (today, yesterday, the day before)

Per person, the last 3 working days. For each day:
- **Hours logged**, split by project and by kind (task, bug, QA, CMS, other).
- **What they finished:** bugs fixed, bugs verified, builds submitted, builds tested, and tasks completed. Tasks are excluded on days with bulk marking (more than 30 in a day), which are shown as "marked in bulk".

The person's profile gets a date picker for any day.

---

## 5. Database additions (the only ones)

| Addition | What | Who can change it |
|---|---|---|
| Project status | Active / On hold / Done / Cancelled. Pre-filled as **suggested** (activity in the last 60 days → Active), then confirmed by Team Leads. Until then a project with no status counts as Active. | Team Lead, Manager, PM, Admin |
| Escalation | Flag, escalation delivery date, reason, escalated by and when; history kept when it's removed | Team Lead, Manager, PM, Admin |

Each comes with a migration, a rollback file and a staging check, like earlier changes.

---

## 6. Where it shows (current design only)

| Place | What's added | Role |
|---|---|---|
| Home → People matrix | Columns: **Status** (status word + icon), **Next delivery** (date + modules), **Last 3 days** (hours per day). Clicking opens the side panel listing the modules, bugs and builds behind it. | Team Lead |
| Home → Projects matrix | **Escalated** badge + date first; **Next delivery** per project; overdue modules | Team Lead, PM |
| Manager / Admin team panels | Counts per team: available / busy / overloaded, escalated projects, deliveries this week. Click through for names. | Manager, Admin |
| Person profile | Day-by-day hours and finished work | Above them |
| WBS page | Module headers show their state (Overdue / Due this week / Upcoming / No date / Done) and a filter for it | Team Lead, PM |
| Project hub | Status picker; Escalate / Remove escalation in a side panel (date + reason) | Team Lead, Manager, PM, Admin |
| Admin setup gaps | Active projects with no module dates; dates that can't be read; escalations with no date | Admin |

---

## 7. Stages

Each stage is checked locally on staging data before the next one starts.

| Stage | Builds | Database change |
|---|---|---|
| **1** | Strict module date reader + module states on the WBS page + "dates not readable" list | None |
| **2** | Daily workload (last 3 working days, hours + finished work) on Home and the profile | None |
| **3** | Project status + escalation (fields, Project hub actions, badges) | Yes (migration + rollback) |
| **4** | Committed work, Next delivery, workload status on Home (People and Projects) and the team panels | None |
| **5** | Completion risk per module and project, against escalation dates first | None |
| **Later** | Module estimates (estimate vs actual hours) | To be decided |

## 8. Still open
- Team Leads: give them a workload status, or information only? (Plan: information only.)
- Overloaded threshold: 1.5 × team normal. Adjust after we see real numbers in stage 4.
