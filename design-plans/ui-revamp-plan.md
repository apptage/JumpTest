# Portal UI revamp: one layout across every page

Status: proposal, waiting for approval stage by stage. Written 2026-12-11 on `staging` (64a88e9).
Product framing: **a project management tool.** Projects, the plan (WBS), people, workload and time come first. Builds, QA and bugs are one part of a project.

## The standard every page follows

This is the pattern the WBS page now uses (`src/features/wbs/index.jsx`, `.wbs-*` in `app/globals.css`), turned into shared parts.

| # | Rule | Shared part to build once (Stage 0) |
|---|---|---|
| 1 | No big glass title card. The app header already names the page, so the page opens on a compact toolbar. Phones still get a short title, because the header crumb is hidden there. | `PageToolbar` (title on phones only, breadcrumb, primary action, ⋯ menu) |
| 2 | Key numbers go in one summary strip, not rows of big tiles | `SummaryStrip` |
| 3 | Short status lists become clickable count chips that also filter. Use selects only for long lists, and add a search box. | `CountChips` (from `.wbs-chip`) |
| 4 | Lists are tables with column titles, one line per item, aligned columns, sortable where it helps. Row actions go in a ⋯ menu, not loose buttons. No card masonry. | `DataGrid` (from `.wbs-grid`), `ActionMenu` (exists) |
| 5 | Anything substantial opens on a real page or inline, not in a popup | `DetailPage`: full width, breadcrumb, main column plus a side panel |
| 6 | Use the width: no narrow page caps (1560/1040/960/900/820/760 px), small gaps. Laptops drop secondary columns; phones stack. | CSS breakpoints in the shared parts |
| 7 | One look: shared buttons, pills, badges, headings, type sizes and colour tokens. No page-local copies. | Tokens plus the parts above |
| 8 | Every level has a back path: Company › Team › Project › Task / Build / Bug / Person | `Breadcrumb` (exists in `drilldown.jsx`) |
| 9 | **Keep every number shown today. Show useful data the page already loads but hides.** | n/a; each page below lists both |

Quality checks for every stage, from the design skills: information density (critique-information-density), visual hierarchy, proximity and grouping, Hick's law on toolbars, Fitts's law on row actions, responsive layout at 1366 / 1536 / 1920 / 2560 px and on phones, and a self-review before pushing.

---

## Stage 0: Foundation (do first, everything builds on it)
- Build the shared parts above. Move WBS onto them, so WBS stays the reference.
- Remove the `PageHeader` wrappers in `ReleaseTracker.jsx` (People, Teams, Brands) and in `shell/index.jsx:401` (Settings).
- Remove the narrow `maxWidth` caps on drill, task and insights pages.
- **Project-management framing in the shell:**
  - **Nav order:** Home, Projects, Plan (WBS), Time / Workload, then Builds, Bugs, Insights, Admin.
  - **Labels:** use one set everywhere. Today non-org users see "Users / Teams / Analytics / Releases".
  - **"New" menu:** lead with New task / New project, not "Submit release".
  - **App metadata:** `app/layout` still says "Release verification and QA workspace".
- **Delete dead code** (about 1,500 lines; it confuses future work):
  - `AdminView` in `dashboard/home/index.jsx`.
  - `StatCards`, `Sidebar`, `NavRow` and `RightPanel` in `dashboard/index.jsx`.
  - `analytics/index.jsx` (AnalyticsModal, HistoryModal) and `ManagerDashboard.jsx`.
  - The unreachable `BugDetails` drawer in `bugs/index.jsx`.
- Size: about 1–1.5 days.

## Stage 1: Projects (the core of a PM tool)

**Projects list** (`admin/index.jsx` ProjectsTab)
- **Now:**
  - A PageHeader.
  - 6 tiles that count parts ("With Mobile / With Web / App + CMS / Releases"), not health.
  - 4 selects.
  - A card grid.
- **To:**
  - Strip: projects · at risk · needs attention · on track · not active · overdue.
  - Chips: status and parts.
  - A table: Project · Team · Lead · Health + reason · Plan % · Start → Target · Open bugs · Latest build · ⋯.
  - Default sort: health, then deadline.
- **Keep:** name, parts, health, dates, builds submitted, open and resolved bugs, latest build, interfaces, modules, story points, progress and "N still open", team, CMS team, brand, ongoing support, checklist count.
- **Add (already loaded):**
  - The health reason, which is only in a tooltip today.
  - Milestone risk and blocked tasks.
  - The active build.
  - Lead and members.

**Project page header**
- PageHeader → compact title row with the health pill.
- **Tab order:** Overview, Plan, Team, Time, Builds, Bugs, Info, Settings.
- **Primary action:** follows the tab. "Submit build" appears only on the Builds tab.

**Overview tab**
- **Now:** a banner, 5 tiles, then the build card *before* the plan.
- **To:**
  - Strip: plan %, open tasks, blocked, open bugs, hours this week, next deadline.
  - Plan by platform, with the milestone dates.
  - A module table: Module · Done/Total · Blocked · %.
  - The active build after that.
- **Add:**
  - Platform completion and deployment dates.
  - Open-items count.
  - A people and time summary.

**Team tab**
- **To:** a table with Person · Role · Tasks · Active builds · Open bugs · Hours.
- **Keep:** every number in the current icon rows.

**Time tab**
- **To:**
  - An entries table with column titles.
  - Entry details expand inline instead of opening a popup drawer.
  - Keep pauses, source, the split across tasks and bugs, and the note.

**Bugs tab**
- Already a table; add status chips.

**Info tab**
- **To:**
  - The masonry of 9 sections and 3 popups becomes one resources table with category chips.
  - Credentials become a table with Reveal and ⋯ actions.
  - The access log moves inline.
- **Keep:** the 30-second reveal.

Size: about 3 days.

## Stage 2: Home and drill-down

**Company home**
- **To:**
  - Strip of company counts.
  - "Needs you" as a table.
  - Teams table: Team · Lead · People · Projects · At risk · Attention · On track · Not active · health bar · **hours this week**.
  - Drop "Submit release" as the only action.

**Team page**
- **To:**
  - Health chips that filter.
  - Projects table: Project · Health · Reason · Plan % · Open bugs · Next deadline.
  - A people side panel that keeps the 7-day hours and the "nothing logged" flag.

**Task page**
- **To:**
  - Time numbers move into a strip: On task · Fixing bugs · Total · **Estimate vs actual** (the estimate is already loaded and unused).
  - The description moves to the top.
  - Builds and bugs become tables with column titles.
  - "Show all" for entries (today cut at 8) and for history (today cut at 14).

**Personal home** (Lead / Developer / QA)
- **To:**
  - Glass greeting header → toolbar.
  - KPI tiles → strip.
  - Fixed-height panels → tables.
  - Lead it with *my tasks / my team's plan / my time*.
  - Builds and QA move second.
- **Add:**
  - Time logged.
  - Sent-back, blocking and retest counts that are computed but hidden.

Size: about 2.5 days.

## Stage 3: Builds and bugs

**Builds list** (`dashboard/index.jsx` ReleasesPage)
- **To:**
  - Cards → table: Type · Version · Project · Platform · Component · Env · Status · Time in status/SLA · Open bugs · QA · Submitted by/date · ⋯.
  - Drop the Status select; the chips already cover it.
- **Add:**
  - Component.
  - Linked plan tasks.
  - QA turnaround.
  - Follow-up chain.
  - Critical/major count.

**Build detail**
- **To:**
  - 960 px card → full width: tabs on the left, a side panel with meta and QA actions on the right.
  - Breadcrumb.
  - Edit inline (no popup).
  - The bug list as a table that expands to the thread.
- **Add:**
  - Blocking critical/major count next to Approve (today it shows only as an error toast).
  - Checklist x/y.
  - Clickable follow-up versions.
  - "Carried from v…".
  - Linked task status.

**Submit a build**
- **To:**
  - 760 px → form on the left, "what this build closes" on the right.
  - Sticky Submit.
- **Add:**
  - Task status and assignee in the picker.
  - The previous version.
  - Which bugs carry over.

**Bugs list**
- **To:**
  - Cards → table: Sev · Title · Status · SLA · Project · Plan task · Owner · Version · Env · Reporter · Age · ⋯.
  - Make bottlenecks clickable.
- **Add:** linked plan task, assigned developer, carried count.

**Bug page**
- **To:**
  - 820 px → full width with a side panel.
  - Breadcrumb.
  - One primary next step plus ⋯.
- **Add:**
  - Feature, tags, screenshot.
  - Plan task.
  - Resolution note.
  - Verified by/at.
  - The comment thread.
  - The timer button.

Size: about 3.5 days. These are the largest files.

## Stage 4: Insights (one place, one set of numbers)
- **Make Insights the single entry point.**
  - The old "Full analytics" duplicates it: Teams, Projects and People tables.
  - It uses different windows (30 days vs 6 months) and different formulas. "Passed first time" and "approval rate" can disagree.
  - Fix: one period selector and one metric definition.
  - Move the Projects-tab and Workload columns into the Insights tables.
  - Keep Delivery, Quality and Speed as deep dives under the breadcrumb.
- **Insights pages:**
  - Question cards → strip.
  - Add the project-management questions alongside QA:
    - **Is the plan on track?** (plan %, deadlines, health)
    - **Where does time go?** (hours by team, project and person)
  - Show `builds`, `open` and the previous-30-days trend, which are computed but hidden.
- **Person page:**
  - Becomes a real full-width page with breadcrumb.
  - Tables with paging; today the lists are cut at 40 rows inside 220 px boxes.
  - Show team, projects, hours, assigned tasks, plus the pass rate, cycle days, production bugs and carried bugs that are computed but never rendered.
  - Clearly label the period so the numbers match the page you came from.
- **Reports** (now under Settings):
  - Card grid → table grouped as *Projects and plan · People and time · Quality*.
  - Show each report's source/scope text (already written).
  - Move the Resource filter onto the one report that uses it.

Size: about 3 days.

## Stage 5: Admin setup and account

**People**
- **To:**
  - 7 tiles → strip; role counts become chips that replace the Role select.
  - Cards → a sortable table: Name/email · Role · Team · Projects · Hours (7 days / all time) · Builds or reviews · Open bugs / pending · Pass rate · ⋯ (Edit, Mark as left, Remove).
  - The name links to the person page.
  - Edit inline or on a page (no popup).
  - A "No team" chip with a count.
- **Keep:** everything on the card today.

**Teams & leads**
- **To:**
  - A table: Team · Lead (editable inline) · Members · Projects · Active · Not active · ⋯.
- **Add:** member names and per-team hours.

**Brands**
- **To:** a table with light/dark logo thumbnails, name, default, projects, ⋯; the form goes inline.
- **Add:** the square mark and project names.

**Settings**
- **To:** drop the header; reword the SLA card; Reports move to Insights.

**CMS tabs**
- **To:**
  - Overview tiles → strip.
  - Tasks: chips and ⋯; the task opens inline or on a page, not a popup.
  - Show details, channel and created by.

**Timer popover**
- **Add:** "today" and "this week" totals.

Size: about 2.5 days.

## Stage 6: Outside-facing
- **Sign-in:** copy is all release pipeline ("From APK to TestFlight…"); rewrite for project management.
- **Client portal:** lead with plan progress; Releases becomes a secondary tab; table layout.

Size: about 1 day.

---

## How each stage ships
1. Build on `staging` only.
2. Run `next build`.
3. Self-review against the skills listed above.
4. Push to staging; you check it.
5. Production only after your "Yes, push to production".

One stage at a time, in order.
