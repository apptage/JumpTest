/* Help (audit stage 13): every status word and colour the app uses, in one place.
   Built from the same lists the app shows, so the words always match. Each
   section has an id, so a "?" anywhere can link straight to it (/help#bugs). */
import { SideBox, StatusBadge, BugStatusBadge, DotPill } from '@/ui.jsx';
import { PageHead } from '@shared/layout-kit.jsx';
import { Pill } from '@shared/dashboard-kit.jsx';
import { STATUS_ORDER, SLA_HOURS, BUG_SLA_DAYS, BUG_STATUSES, SEVERITIES, SEVERITY_ORDER, WBS_STATUSES, WBS_STATUS_ORDER, WBS_TRACKS, WBS_TRACK_ORDER, EDIT_WINDOW_HOURS } from '@/constants.js';
import { HEALTH_LEVELS, HEALTH_RULES } from '@shared/projectHealth.js';
import { WORKLOAD, WORKLOAD_ORDER } from '@shared/workload.js';

const BUILD_MEANS = {
  qa_pending: `Submitted and waiting for a tester to start. Limit: ${SLA_HOURS.qa_pending}h.`,
  qa_in_progress: `A tester is testing it. Limit: ${SLA_HOURS.qa_in_progress}h.`,
  qa_done: `Testing is finished; waiting to be approved or sent back. Limit: ${SLA_HOURS.qa_done}h.`,
  approved: 'Passed QA. A build can only be approved with no open Critical or Major bug.',
  sent_back: 'QA found bugs to fix. The developer fixes them and submits the fixed build.',
  closed: 'Replaced by a newer build. Its unfinished bugs moved onto the new one to be re-tested.',
};
const BUG_MEANS = {
  open: 'Reported and waiting for the developer.',
  in_progress: 'The developer is working on it.',
  fixed: 'The developer says it’s fixed. Waiting for QA to re-test it (a “re-test”).',
  disputed: 'The developer needs more detail from QA before fixing it.',
  pending_tl: 'The developer proposed closing it (not a bug, out of scope or a duplicate). The Team Lead decides: this is a “decision”.',
  verified: 'QA re-tested it and confirmed it’s fixed. Done.',
};
const BUG_ORDER = ['open', 'in_progress', 'disputed', 'pending_tl', 'fixed', 'verified'];
const SEV_MEANS = { critical: 'Stops the app or a main feature. Needs a screenshot.', major: 'A feature works wrongly. Needs a screenshot.', minor: 'Small or cosmetic.' };
const WBS_MEANS = {
  not_started: 'Planned, nobody has started.',
  in_progress: 'Being built.',
  in_qa: 'Built and handed to QA to check.',
  completed: 'Done. On QA tabs only QA (or a lead) marks it Completed.',
  blocked: 'Can’t move until something else happens. Say why in its notes.',
};
const WORKLOAD_MEANS = {
  overloaded: 'More committed work than the team normally carries (1.5× or more), or overdue work.',
  busy: 'Close to the team’s normal load, or something is due within the week.',
  light: 'Less than usual.',
  available: 'Nothing committed right now: can take new work.',
};

const COLOURS = [
  ['risk', '▲', 'Red', 'Over a limit or at risk: act on it first.'],
  ['warn', '!', 'Amber', 'Close to a limit, or needs a look soon.'],
  ['good', '✓', 'Green', 'Fine: on track, passed, clear.'],
  ['neutral', '○', 'Grey', 'Nothing to do, or no data yet.'],
];

const WORDS = [
  ['Sent back', 'A build QA returned with bugs to fix.'],
  ['Re-test', 'A bug marked Fixed, waiting for QA to check it again.'],
  ['Decision', 'A bug the developer proposed closing; the Team Lead approves or rejects it.'],
  ['Overdue', `Bugs still with the developer after ${BUG_SLA_DAYS} days, and plan work past its date.`],
  ['Parked', 'Old work nobody will act on, kept with a reason but left out of the counts and reminders. Any status change brings it back.'],
  ['Left over (↻)', 'A bug carried from an earlier build onto the newer one.'],
  ['Committed work', 'What someone has to deliver now: plan modules due or overdue, bugs to fix, builds sent back; for QA, builds and bugs to test.'],
  ['Escalated', 'A project a lead flagged to management with a date to sort it out by.'],
  ['Parts', 'What a project builds: Web, Mobile and/or CMS. Health and builds follow the parts.'],
  ['Plan (WBS)', 'The project’s list of modules and tasks, split into tabs (below).'],
  ['Period', '7 days, 30 days, 90 days or your own dates: the numbers on Home count what happened in it. Totals waiting now are always shown first.'],
  ['Mine / Team', 'On Bugs and Builds: only your own, or everything in your team.'],
];

const ROLES = [
  ['Developer', 'Home shows your bugs to fix, builds sent back and plan work due. Start a timer on what you work on; submit a build when it’s ready.'],
  ['QA', 'Home shows builds to test and bugs to re-test, oldest first. Report bugs with steps and a screenshot; approve or send back the build.'],
  ['Team Lead', 'Home shows what needs you (decisions, builds past the QA limit, dates passed) and each person’s workload. Set module dates, assign work, park old work.'],
  ['Project Manager', 'Home shows your projects: progress, dates, open bugs and who is busy. Projects and Insights hold the detail.'],
  ['Manager', 'Home shows teams and projects at a glance: progress, workload and performance. Insights holds the reports.'],
  ['Admin', 'Home shows company setup gaps and data to tidy. People, Teams and Brands are yours; only Admins approve new accounts and delete projects.'],
];

// time log reports (design-plans/time-log-reports-plan.md)
const TIME = [
  ['Time reports', 'Insights → Time reports: hours logged in a month or your own dates, by team, member and project, against the period before. Click a row to go down to the module and WBS task.'],
  ['Days', 'Time reports → Days: the hours each person logged on each day of the period. Click a day to see their time logs: the task, project, start and end time and note. Developers and QA see their own days.'],
  ['Who sees what', 'Admins, the Manager and Project Managers see everyone. Team Leads see their team’s people and their team’s projects. Developers and QA see their own time.'],
  ['Not on a WBS task', 'Time logged as Alpha development, Backend development or Beta integration because its task wasn’t in the WBS yet. Research, bug fixing, QA testing and other work count as they are.'],
  ['Move to WBS task', 'Only the person who logged it, from Home, once the task is in the WBS: pick one or more tasks in the same project. Hours and dates don’t change, and the original category is kept.'],
  ['Move back', 'Undoes a move: the time goes back to its original category.'],
  ['Several tasks', 'A log on several tasks shares its hours evenly between them, so task hours add up to the log.'],
  ['No time logs', 'Current Developers and QA with no finished time log in the period.'],
  ['Export .xlsx', 'Admins, the Manager, Project Managers and Team Leads can download what the page shows, with its filters.'],
];

const p = { fontSize: 13, color: 'var(--color-text-secondary)', lineHeight: 1.55, margin: 0 };
const row = { display: 'grid', gridTemplateColumns: 'minmax(120px, 170px) 1fr', gap: '6px 12px', alignItems: 'start', fontSize: 13 };
const means = { color: 'var(--color-text-secondary)', lineHeight: 1.5 };

function List({ items }) {
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {items.map(([k, label, text]) => (
        <div key={k} style={row}>
          <span>{label}</span>
          <span style={means}>{text}</span>
        </div>
      ))}
    </div>
  );
}

export function HelpPage({ user }) {
  return (
    <div className="rec" style={{ maxWidth: 1100 }}>
      <PageHead title="Help" context={<span>What every word and colour means</span>} />
      <div className="help-grid">
        <SideBox title="Colours" id="colours">
          <List items={COLOURS.map(([k, i, name, text]) => [k, <span key={k} className={`hm-st hm-st-${k}`}><i>{i}</i>{name}</span>, text])} />
        </SideBox>

        <SideBox title="What each role sees" id="roles">
          <List items={ROLES.map(([r, text]) => [r, r === user?.role ? <b key={r}>{r} (you)</b> : r, text])} />
        </SideBox>

        <SideBox title="Builds" id="builds">
          <List items={STATUS_ORDER.map((s) => [s, <StatusBadge key={s} status={s} />, BUILD_MEANS[s]])} />
          <p style={{ ...p, marginTop: 12 }}>Close to a limit shows amber, over it red. A developer can edit or delete their own build for {EDIT_WINDOW_HOURS}h after submitting it.</p>
        </SideBox>

        <SideBox title="Bugs" id="bugs">
          <List items={BUG_ORDER.map((s) => [s, <BugStatusBadge key={s} status={s} />, BUG_MEANS[s]])} />
          <div style={{ height: 12 }} />
          <List items={SEVERITY_ORDER.map((s) => [s, <DotPill key={s} color={SEVERITIES[s].color} label={SEVERITIES[s].label} />, SEV_MEANS[s]])} />
          <p style={{ ...p, marginTop: 12 }}>A bug still with the developer after {BUG_SLA_DAYS} days is Overdue.</p>
        </SideBox>

        <SideBox title="Plan (WBS)" id="plan">
          <List items={WBS_STATUS_ORDER.map((s) => [s, <DotPill key={s} color={WBS_STATUSES[s].color} label={WBS_STATUSES[s].label} />, WBS_MEANS[s]])} />
          <div style={{ fontSize: 12, fontWeight: 600, margin: '14px 0 8px' }}>Tabs</div>
          <List items={WBS_TRACK_ORDER.map((t) => [t, WBS_TRACKS[t].label, WBS_TRACKS[t].hint || 'The work agreed with the client at the start.'])} />
        </SideBox>

        <SideBox title="Project health" id="health">
          <List items={HEALTH_RULES.map(([label, rule]) => {
            const lvl = Object.values(HEALTH_LEVELS).find((h) => h.label === label);
            return [label, <Pill key={label} label={label} tone={lvl?.tone || 'neutral'} />, rule];
          })} />
          <p style={{ ...p, marginTop: 12 }}>
            A project’s status is Active, Ongoing support (launched; the team handles the client’s requests and fixes, and the plan gets an Ongoing support tab), On hold, Done or Cancelled. No status yet counts as Active. Active and Ongoing support count in workload, risk and Home; On hold, Done and Cancelled don’t.
          </p>
        </SideBox>

        <SideBox title="Workload" id="workload">
          <List items={WORKLOAD_ORDER.map((k) => [k, <Pill key={k} label={WORKLOAD[k].label} tone={WORKLOAD[k].tone} />, WORKLOAD_MEANS[k]])} />
          <p style={{ ...p, marginTop: 12 }}>Rated for Developers and QA, compared with others in the same team and role. Team Leads and Project Managers are shown for information.</p>
        </SideBox>

        <SideBox title="Time logs and reports" id="time">
          <List items={TIME.map(([w, text]) => [w, <b key={w} style={{ fontWeight: 600 }}>{w}</b>, text])} />
          <p style={{ ...p, marginTop: 12 }}>Only finished time logs count; a running or paused timer has no hours yet. A person’s team is their current team.</p>
        </SideBox>

        <SideBox title="Words we use" id="words">
          <List items={WORDS.map(([w, text]) => [w, <b key={w} style={{ fontWeight: 600 }}>{w}</b>, text])} />
        </SideBox>
      </div>
    </div>
  );
}
