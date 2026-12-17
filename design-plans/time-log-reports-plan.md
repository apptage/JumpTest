# Time log reports and unassigned time: plan (for review)

Status: **plan only, nothing built yet.** Numbers are read-only checks on production, 17 Dec 2026.

**How we work:** stage by stage, the same way as before:
- each stage is built on a branch and run **locally against the staging database**;
- it's checked on screen and shown to you;
- nothing goes to staging or production without your go-ahead.

**Design:** no new styles and no modals. Everything reuses the current design: page header with filters, summary line, cards, Bars, Items lists, side panels and the Excel workbook format.

**Not in scope:** attendance, payroll, productivity scores, approvals, or any new way to log time. The timer and manual logs stay exactly as they are.

---

## 1. The data today

| | |
|---|---|
| Time logs | `time_logs`. Every finished log has a person, a project, a date (`log_date`) and hours. Running or paused timers have no hours yet and are left out of every number. |
| Several tasks on one log | `time_log_items`. The log's hours are split evenly across its tasks; the WBS page already counts it this way. |
| Kind of work | `work_type`: WBS task, CMS task, bug, QA testing (a build) or other. "Other" has a category (`work_label`): Backend development, Beta integration, Research, Alpha development, Deployment, General, Support, Code review. |
| Real use | It starts in December: 362 logs, 1,167 h, 23 people. Before that, one person logged about 10–20 entries a month. |
| Unassigned time (all time) | 220 finished logs, **1,161 h**, by 17 people, under Alpha development, Backend development and Beta integration. |
| Who can see a log today | The person who logged it, their project's lead/PM, project members, the project's team, the CMS team, and the Manager (everything). |

**Moving a log today would erase its category.** A database rule clears the category whenever a log changes to a WBS task. The move action (§3) keeps it, so nothing is lost.

---

## 2. Who sees what

Reports never widen access. Each role sees only logs it can already see today, narrowed as below.

| Role | Report covers | Filters | Excel |
|---|---|---|---|
| Admin | Whole company | Team, member, project | Yes |
| Manager | Whole department (same as today) | Team, member, project | Yes |
| Project Manager | Whole department (PMs aren't added to projects; they see every project today) | Team, member, project | Yes |
| Team Lead | Their team's members, and their team's projects | Member, project | Yes |
| Developer, QA | Their own logs only | Project | No |

**"Members with no time logs":** counts Developers and QA in the role's scope who logged nothing in the period. Team Leads are not counted.

---

## 3. Unassigned time and "Move to WBS task"

**Unassigned time** = a finished log under Alpha development, Backend development or Beta integration that isn't linked to a WBS task. All other categories (Research, Bug fixing, QA testing and so on) are reported as normal work and are never called unassigned.

**Why it happens:** the project has a WBS, but the right task isn't in it yet. The developer picks one of these categories so the time is still logged.

**Moving it (manual, by the person who logged it):**
- Only the log's own person can move it. Team Leads, PMs, the Manager and Admins can't.
- Only finished logs can move.
- Only to WBS tasks on the same project that the person can already log time on (the timer's rule).
- They can pick one task or several. Several tasks split the hours evenly, the same as the timer.
- Hours, dates and times never change.
- **The original category is kept.** The log shows "Backend development → moved to Login", with who moved it and when.
- They can **move it back**, and it returns to Backend development as it was.
- If the right task isn't in the WBS yet, the panel says so: "Ask your Team Lead or PM to add the task, then move this time."

**Database (one change, applied as a single file):**
- `time_logs.original_label`: the category before the move. Empty for every log today, so no existing record is changed.
- `time_log_moves`: history of every move and move-back (log, from category, to tasks, who, when). Rows are only ever added.
- `time_log_move_to_wbs(log, tasks[])` and `time_log_move_back(log)`: they check all the rules above, then set the task(s) and keep the category.
- Rollback file in `design-plans/` as usual.

---

## 4. Home

**Developer and QA (DevHome / QaHome):**
- When they have unassigned time, an item in "My work, in order": **"35 h – Not assigned to any WBS task"**.
- It opens a side panel listing those logs, newest first: date, project, category, hours, note.
- Each log has **Move to WBS task**. It lists that project's tasks grouped by module, the same picker as the timer and the build form.
- Moved logs show underneath with **Move back**.

**Team Lead (LeadHome):**
- A "Needs you" chip: **"61 h not on a WBS task · 3 people"**.
- It opens a side panel: each person with hours, projects and the oldest date.
- The note says: "Ask them to move it, or add the missing task to the WBS."
- No move button.

**Project Manager, Manager and Admin (ExecHome):**
- The same item, for the whole department.
- The side panel adds a by-project list, so a PM can see where tasks are missing.
- No move button.

---

## 5. Time reports page (new sidebar item, every role)

**Sidebar:** "Time reports" under Insights. Developers and QA see the Insights group with only this item.

**Header filters (one row):**
- Month picker, default this month, with "Custom dates" beside it.
- Team, member and project, where the role allows.
- Every number follows the filters.

**Summary line:** "December · 1,167 h · 23 people · up 18% on November".

**Cards:**

| Card | Who |
|---|---|
| Total logged hours (with the change on last month) | All |
| People who logged time | Admin, Manager, PM, Team Lead |
| Average hours per person | Admin, Manager, PM, Team Lead |
| Members with no time logs (opens the list) | Admin, Manager, PM, Team Lead |
| Not assigned to a WBS task (opens the list, §4) | All |

**Monthly trend:**
- Hours per month for the last 6 months, as bars (one measure, one axis).
- Hover shows the hours and number of people.

**Three reports, picked with a segmented switch (Teams | Members | Projects):**
- **Teams:** team, members, total hours, average per member, change on last month.
- **Members:** member, team, total hours, hours per week of the month, number of projects, unassigned hours.
- **Projects:** project, total hours, people, WBS hours, other work, unassigned hours.

Developers and QA get one view of their own: month total, weeks, projects, and the last 6 months.

**Every table:**
- sorts on each column;
- has 25 rows a page;
- shows proper loading and empty states ("No time logged in December").

**Drill-down in side panels:** Team → Member → Project → Module → WBS task.
- **Team panel:** its members with hours.
- **Member panel:** hours by week, projects, and the kind of work.
- **Project panel:**
  - members with hours;
  - **Modules**, then the WBS tasks in each, with hours;
  - **Other work** by kind (Research, Bug fixing, QA testing, Deployment and so on);
  - **Not assigned to a WBS task**, with the people who have it.

**Excel export:**
- One workbook for the current filters: Summary, Teams, Members, Projects, Project tasks, Unassigned.
- It uses the same file format as today's Reports.
- The existing "Time Logs" report in Insights → Reports stays as it is.

---

## 6. How the numbers are worked out

**Done in the database, not in the browser:**
- `time_log_report(from, to)` returns hours already grouped by person, team, project, module, WBS task or kind of work, and week.
- It reads with the user's own access (the same rules as today), plus the narrowing in §2.
- The browser never downloads every log.

**Rules:**
- Only finished logs count. The month is set by `log_date`.
- A log on several tasks splits its hours evenly, so the task totals add up to the log.
- A person's team is their current team.
- Moving a log changes only the module and WBS breakdown. Member, team, project and month totals don't change.

**Checking the numbers:**
- A check script compares the report's totals with a plain sum of `time_logs` for each person, project and month, on staging and production.
- It must match to 0.01 h before each stage is shown to you.

---

## 7. Stages

1. **Database:** the move columns, history and RPCs, and the report RPC.
   - Tested on staging inside a rolled-back transaction, then applied to staging after your OK.
   - Plus the totals check.
2. **Move for Developers and QA:** the Home item, the side panel, Move and Move back.
3. **Time reports page:** sidebar item, filters, cards, trend, the three tables and the drill-down panels.
4. **Unassigned time on Home** for Team Lead, PM, Manager and Admin, plus the Excel export.
5. **Help page text, and a final check** as each role.

## 8. Decisions already made

| Question | Decision |
|---|---|
| Who moves time | The person who logged it, only their own finished logs |
| Unassigned categories | Alpha development, Backend development, Beta integration only |
| Matching to tasks | Manual, never automatic |
| Original category | Kept, shown as "→ moved to", can be moved back |
| Manager and PM scope | Whole department |
| Excel | Admin, Manager, PM, Team Lead (their own scope) |
| "No time logs" counts | Developers and QA |
| Where unassigned time shows | Home for every role, and the Time reports page |
