# Page inventory: what each page uses today (11 Dec 2026)

This is step 1 of the build in `dashboard-redesign-plan.md` §13.6. Paths are under `src/`; RT = `ReleaseTracker.jsx`. The full table with file:line references is in this commit's session notes. The summary below is what the build works from.

## Findings

- **Headers:** five different kinds.
  1. The glass `PageHeader` with an icon tile (Builds, Bugs, Analytics, not-found pages). Now redrawn as the compact `.ps-head`.
  2. `PageToolbar` plus a hand-written h1 (Task, Project, Team).
  3. `PageShell` "← Back" plus an h1 (Build, Bug, Submit, Person).
  4. A custom header (Insights drill, Reports, Client portal).
  5. None (People, Teams, Brands, Settings, Home Exec).

  `DetailPage` exists but nothing uses it.
- **Number rows:** six kinds, all to be checked against the §13.7 rule.
  - `SummaryStrip`: Home Exec, Team page, Task page, Project Overview, WBS.
  - `StatSmall` in `.stat-row`: People (removed in this step), Teams, Brands.
  - `StatCard`→`KpiTile` in `.dash-kpis`: Analytics tabs, CMS overview.
  - `Kpi`/`KpiRow`: the Lead, Developer and QA homes.
  - Hand-made: Insights `QuestionCards`, `MemberDetail stat()`, client `statCard()`.
- **Filters:**
  - Three hand-made chip rows (`StatChip` on Builds, removed in this step; `QuickChip` on Bugs; `CountChips`).
  - Two filter-bar styles (`.filter-bar` and `PageToolbar` selects).
  - No filter was read from the address until this step.
- **Lists:**
  - Cards: Builds (now a table), People (now a table), Bugs, Brands, Reports.
  - Tables: Projects, the project tabs, Home.
  - A custom grid: WBS.
- **Modals still in use:**
  - `EditUserModal` (People now opens it inside the side panel);
  - `EditReleaseModal`;
  - CMS `TaskModal`;
  - `BrandForm`;
  - the WBS import, bulk and share dialogs;
  - `ConfirmDialog` (kept: it confirms destructive actions).

## Order of work

| Step | Pages |
|---|---|
| ✓ | Shared parts: `PageHead`, `StatusTabs`, `FilterRow`, `ListPanel`, `SidePanel`, `useUrlParam`. The glass `PageHeader` is redrawn compact |
| ✓ | Builds list: cards → table, with tabs that add up and filters in the address |
| ✓ | People list: tiles and cards → role tabs, table and side panel |
| next | Bugs list (move the two analysis panels out; `QuickChip` → tabs), Projects (`PageHead`), Teams and Brands (tiles → table and tabs), WBS header |
| then | Record pages on one pattern: Build, Bug, Task, Project, Person |
| then | Forms: Submit, New project, Settings, Brand form, CMS task → side panel or page |
| then | Role homes on the Team matrix |
