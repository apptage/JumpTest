# Does each role get its answers? (95 questions, 16 Dec 2026)

The owner's 95 role questions are the **acceptance test** for the app: a role's screens are done when that person
gets each answer quickly. This file records where the app stands today. Independent review by Fable 5.2 (code +
screenshots from every role), checked against production data (read-only); corrections are marked ✱.

**Verdicts:** **Direct** = on the role's Home, first screen, unambiguous · **Findable** = 2–3 clicks or a filter ·
**Buried** = many clicks or mixed with unrelated info · **Contradictory** = two places, two answers ·
**Not shown** = the data exists but no screen shows it · **No data** = the app doesn't record it.

## Summary: only 17 of 95 are answered on the first screen

| Role | Direct | Findable | Buried | Contradictory | Not shown (data exists) | No data |
|---|---|---|---|---|---|---|
| Developer (15) | 3 | 1 | 5 | 1 | 2 | 3 |
| Team Lead (20) | 3 | 8 | 4 | 2 | 3 | 0 |
| QA (20) | 6 | 7 | 4 | 0 | 3 | 0 |
| Project Manager (20) | 1 | 7 | 6 | 4 | 0 | 2 |
| Manager (20) | 4 | 5 | 4 | 2 | 3 | 2 |
| **Total (95)** | **17** | **28** | **23** | **9** | **11** | **7** |

The PM and the Developer are served worst. Homes answer "how many" and rarely "which ones" or "what next".

## Developer
| # | Question | Today | Why / where |
|---|---|---|---|
| 1 | Tasks assigned to me | Buried | Home shows a count per project; the cell opens the whole-project panel with no task list; the plan has no "Mine" filter |
| 2 | What to prioritise today | Direct | "Next up" (sent back > bugs > tasks); ignores task priority and due dates |
| 3 | Next task deadline | Buried | Dates are loaded but only "N past the date" shows; dates only in plan module headers |
| 4 | Completed this week | Not shown ✱ | Completion dates exist (771 tasks done in 7 days on production); no screen counts them |
| 5 | Still pending | Findable | "N open" per project row, no total |
| 6 | My overdue tasks | Buried | Count only; which tasks isn't shown |
| 7 | How many projects | Direct | One row per project |
| 8 | Status of my projects | Contradictory | Health, "Dates" and "Completion risk" disagree in the panel |
| 9 | Hours this week | Buried | Insights → Daily work, one line per day, no week total |
| 10 | Blocked tasks and why | Not shown | "Blocked" folded into "in progress"; a note exists but no reason field (✱ 0 blocked tasks on production: the status isn't used) |
| 11 | Assigned to me today | No data | No assigned-on date |
| 12 | Bugs assigned to me | Direct | "N bugs to fix" (bugs on builds I submitted) |
| 13 | Highest-priority tasks | Buried | Priority exists per task; a priority sort is written but unused |
| 14 | Estimated time remaining | No data | No hour estimates |
| 15 | Logged vs estimated | No data | Logged time exists, no estimate |

## Team Lead
| # | Question | Today | Why / where |
|---|---|---|---|
| 1 | Active projects | Direct | Counts all team projects, not status Active |
| 2 | Highest workload | Contradictory | Nearly everyone "Overloaded"; two workload measures (committed items vs waiting items) |
| 3 | Lowest workload | Findable | Bottom of the list / Available strip |
| 4 | Who is available | Direct | "Available" strip |
| 5 | Tasks per member | Buried | Column coded but not shown; panel lists only tasks in progress |
| 6 | Members with overdue work | Findable | Workload reason (modules, not tasks) |
| 7 | Delivered this month | Findable | Only builds approved; projects marked Done not counted |
| 8 | Projects at risk | Contradictory | Home "Delivery" vs My team "Health" use different rules |
| 9 | Tasks pending QA | Findable | Builds in QA counted; plan tasks "In QA" not |
| 10 | Who is blocked | Buried | Blocked merged into active |
| 11 | Team time this week | Findable | My team page (7 days) vs Home (3 days) |
| 12 | Most hours this month | Buried | Only the Time Logs Excel export under Settings |
| 13 | Highest completion rate | Not shown ✱ | Completion dates exist; not computed |
| 14 | Completed vs pending | Findable | Per project; no team total |
| 15 | Who needs redistribution | Direct | Overloaded / Available strips (low signal while all are Overloaded) |
| 16 | Status of every project | Findable | Projects toggle / My team page |
| 17 | Reopened tasks | Not shown ✱ | 322 reopen events recorded, never counted |
| 18 | Not updated recently | Not shown | Task "updated" date exists, unused |
| 19 | Escalated items | Findable | Per project ▲, sorted first; no chip in "Needs you" |
| 20 | Weekly team report | Buried | Settings → Reports, dates by hand |

## QA
| # | Question | Today | Why / where |
|---|---|---|---|
| 1 | Assigned to me for QA | Direct | "N builds to test" |
| 2 | Projects waiting for QA approval | Direct | "To test" column |
| 3 | Bugs assigned to me | Direct | "N bugs to re-test" |
| 4 | Bugs still open | Findable | Bugs page header |
| 5 | Resolved this week | Findable | Strip after switching to 7 days |
| 6 | Highest-priority bugs | Findable | Severity filter (bugs have no priority) |
| 7 | Reopened bugs | Not shown ✱ | Recorded (322 events), never counted |
| 8 | Projects with pending testing | Direct | Same rows as Q2 |
| 9 | Passed QA this week | Buried | "Builds tested" doesn't split pass/fail |
| 10 | Failed QA | Buried | Sent-back not on QA Home |
| 11 | Developers with most bugs | Buried | Bugs filter one person at a time |
| 12 | Projects with most bugs | Findable | Row meta / project cards |
| 13 | Waiting for re-test | Direct | Summary and Re-tests column |
| 14 | Average time to resolve a bug | Not shown | Timestamps exist; not computed |
| 15 | Ready for final approval | Findable | Builds → "Waiting for sign-off" (not on QA Home) |
| 16 | Critical / high bugs | Findable | Severity filter |
| 17 | Pending more than 3 days | Findable | "Overdue" tab (limit is 5 days, and it counts every open bug) |
| 18 | Rejected this month | Buried | Sent-back tab is current, not monthly |
| 19 | QA workload this week | Direct | "My queue" strip |
| 20 | QA report this month | Not shown | Exports exist but QA can't reach Reports |

## Project Manager
| # | Question | Today | Why / where |
|---|---|---|---|
| 1 | Active projects I manage | Contradictory | "With open work" vs "active by health" vs status Active |
| 2 | Delayed projects | Contradictory | Delivery vs Milestones vs health |
| 3 | Approaching deadlines | Contradictory | "Due in 7 days" strip uses milestones only |
| 4 | Deliveries this week | Buried | Count cells by eye |
| 5 | Least workload | Buried | PM Home has no people view |
| 6 | Highest workload | Buried | Same |
| 7 | Projects per team | Findable | Group heads (quiet projects excluded) |
| 8 | Team with most projects | Findable | Compare group heads |
| 9 | How many escalated | Findable | ▲ rows, no count |
| 10 | Escalation reasons | Findable | Row → panel |
| 11 | Waiting for client feedback | No data | No such status |
| 12 | Blocked by dependencies | No data | No dependencies |
| 13 | Delivered this month | Buried | Done projects drop off Home |
| 14 | Delivery performance per team | Findable | Insights Teams |
| 15 | Exceeding timelines | Contradictory | Same three date systems |
| 16 | Status of all projects | Findable | Projects page (status pill only inside a project) |
| 17 | Need immediate attention | Direct | Escalated then risk first (low signal: most rows red) |
| 18 | Pending approval | Findable | Flow column |
| 19 | Upcoming client deliveries | Buried | No cross-project list |
| 20 | Weekly status report | Buried | Settings → Reports |

## Manager (from code; no Manager account on staging)
| # | Question | Today | Why / where |
|---|---|---|---|
| 1 | Active projects | Direct | Summary |
| 2 | Best team this month | Findable | Insights Teams |
| 3 | Highest-workload team | Direct | Workload column |
| 4 | Lowest-workload team | Direct | Same |
| 5 | Delivered per team | Findable | Builds approved, not projects |
| 6 | Overall completion rate | Buried | Per team only |
| 7 | Overdue projects | Contradictory | Milestones vs "late or at risk" vs health |
| 8 | Escalated projects | Contradictory | "Escalations" also counts missing leads and QA waits |
| 9 | Team with most escalations | Findable | Workload sub-line |
| 10 | Lead with most projects | Direct | Row "Lead X · M projects" |
| 11 | Lead with best delivery rate | Findable | Insights Teams |
| 12 | Hours this month | Buried | Average hours in a panel; month total only by export |
| 13 | Utilisation rate | No data | No capacity / expected hours |
| 14 | Resources used efficiently | No data | Same |
| 15 | At risk of missing deadlines | Buried | Fifth item of a sub-line |
| 16 | Average delivery time | Not shown | Status-change date exists, unused |
| 17 | This month vs last | Findable | Insights "vs before" |
| 18 | Team with most reopened | Not shown ✱ | Reopens recorded, never counted |
| 19 | Completed vs ongoing projects | Not shown | Done status exists, not counted |
| 20 | Monthly organisation report | Buried | Settings → Reports |

## What the 18 unanswered questions need
- **Just show it (data exists, 11):** tasks completed this week / completion rate (completion dates), reopened
  counts (bug history), not-updated-recently (task updated date), average bug fix time and average delivery time
  (timestamps), Done vs ongoing (project status), QA report access, blocked reason (use the existing note).
- **New data (7):** assigned-on date; hour estimates (and so remaining time, logged vs estimated, utilisation);
  expected hours per person; "waiting for client" status; dependencies between modules.

---

# After stage 5 (16 Dec 2026, re-rated)

Same 95 questions, same verdicts, judged against the rebuilt Homes and panels (branch feat/audit-stage1,
checked on screen on staging as Admin, Team Lead, PM, Developer and QA; **Manager judged from code only**,
there is no Manager account on staging).

## Summary: 49 of 95 answered on the first screen (was 17)

| Role | Direct | Findable | Buried | Contradictory | Not shown | No data |
|---|---|---|---|---|---|---|
| Developer (15) | **8** (was 3) | 4 | 0 | 0 | 0 | 3 |
| Team Lead (20) | **10** (was 3) | 5 | 1 | 1 | 3 | 0 |
| QA (20) | **11** (was 6) | 5 | 1 | 0 | 3 | 0 |
| Project Manager (20) | **11** (was 1) | 6 | 1 | 0 | 0 | 2 |
| Manager (20, code only) | **9** (was 4) | 5 | 2 | 0 | 2 | 2 |
| **Total (95)** | **49** (was 17) | **25** (was 28) | **5** (was 23) | **1** (was 9) | **8** (was 11) | **7** (was 7) |

## What moved, by role
- **Developer** — Direct now: tasks assigned (My work list), next deadline (My workload · next delivery and
  tasks by due date), done this week (strip), overdue tasks (Past the date first), hours this week (period
  switch). Still Findable: pending total, project status (one click, no longer contradictory), blocked
  *reason* (tag shown, reason only in the task note), priority (shown, but the list sorts by date).
- **Team Lead** — Direct now: workload (one measure), tasks per person and who is blocked (Tasks column),
  overdue, team hours (Hours logged + period), escalations (first chip). **Still contradictory: Q8** — the
  My team page "Health" column uses a different rule from Home's Delivery. Still not shown: completion
  rate, reopened tasks, not updated recently. Weekly report still in Settings.
- **QA** — Direct now: resolved this week, passed / failed QA, rejected this month (period + custom),
  ready for final approval (sign-off line). Still not shown: reopened bugs, average fix time, QA's own report.
- **Project Manager** — biggest change (1 → 11): active / escalated / delayed / due this week / delivered
  this month in the summary; Late or at risk, Upcoming deliveries (30 days) and People (overloaded /
  available) lists. Caveat: "active" counts every project with no status (none has one yet).
- **Manager** — Direct now: company plan %, done vs ongoing, escalated projects counted apart, one Delivery
  column. Still not shown: average delivery time, team with most reopened.

## Still open (next stages)
- **Show what the data already holds (8):** reopened counts (Lead 17, QA 7, Manager 18), completion rate per
  person (Lead 13), not updated recently (Lead 18), average bug fix time (QA 14), average delivery time
  (Manager 16), QA's own report (QA 20).
- **One contradiction left:** My team page Health vs Home Delivery (Lead 8).
- **Buried (5):** reports in Settings (Lead 20, PM 20, Manager 20), developers with most bugs (QA 11), hours
  this month (Manager 12) → stage 9 moves reports into Insights with week/month presets.
- **No data (7):** assigned-on date, hour estimates (2), "waiting for client", dependencies, capacity (2).
