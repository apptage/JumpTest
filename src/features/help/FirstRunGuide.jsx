/* First-run guide (audit stage 13): 3–4 steps for the person's role, at the top
   of Home the first time they sign in. Not a pop-up: a card they can read, act
   on, or dismiss. Remembered per person on this device. */
import { useState } from 'react';
import { ghostButton } from '@/ui.jsx';

const STEPS = {
  Developer: [
    ['Your Home is your to-do list', 'Bugs to fix, builds sent back and plan work due, most urgent first.', null],
    ['Time what you work on', 'Start a timer on a task or bug from the timer at the top. It asks if you’re still working after long sessions.', null],
    ['Submit a build when it’s ready', 'Use New → Submit a build. A build sent back has “Submit the fixed build” on its page.', ['/releases', 'Open Builds']],
    ['Not sure what a word means?', 'Help explains every status and colour.', ['/help', 'Open Help']],
  ],
  QA: [
    ['Your Home is your test queue', 'Builds to test and bugs to re-test, oldest first, with the time limits.', null],
    ['Report bugs clearly', 'Title, steps, what you expected and what happened; a screenshot for Critical and Major.', null],
    ['Approve or send back', 'On the build page, once every blocking bug is verified, approve it; otherwise send it back.', ['/releases', 'Open Builds']],
    ['Not sure what a word means?', 'Help explains every status and colour.', ['/help', 'Open Help']],
  ],
  'Team Lead': [
    ['“Needs you” is the top of Home', 'Decisions, builds past the QA limit, re-tests waiting and dates passed. Click any to act.', null],
    ['See who’s busy', 'The People view shows each person’s workload and why. Click a cell for the detail.', null],
    ['Keep plans dated', 'Set module dates in each project’s Plan; health and Next delivery come from them.', ['/projecthub', 'Open Projects']],
    ['Old work nobody will act on?', 'Park it with a reason on its build or bug page: it leaves the counts. Help explains every word.', ['/help', 'Open Help']],
  ],
  'Project Manager': [
    ['Home shows your projects', 'Progress, dates, open bugs and who is busy. The period buttons change what’s counted.', null],
    ['A project’s page has it all', 'Overview, Plan, Team, Time, Builds and Bugs on tabs.', ['/projecthub', 'Open Projects']],
    ['Reports are in Insights', 'Excel reports sit next to the numbers they come from.', ['/analytics', 'Open Insights']],
    ['Not sure what a word means?', 'Help explains every status and colour.', ['/help', 'Open Help']],
  ],
  Manager: [
    ['Home is the overview', 'Teams and projects at a glance: progress, workload and performance.', null],
    ['Insights holds the detail', 'Trends and Excel reports for any period.', ['/analytics', 'Open Insights']],
    ['Not sure what a word means?', 'Help explains every status and colour.', ['/help', 'Open Help']],
  ],
  Admin: [
    ['Home shows setup gaps', 'Teams without a lead or tester, new accounts waiting for approval, and data to tidy.', null],
    ['People, Teams and Brands are yours', 'Approve new accounts, set roles and teams, and mark people who left.', ['/users', 'Open People']],
    ['Not sure what a word means?', 'Help explains every status and colour.', ['/help', 'Open Help']],
  ],
};

const key = (id) => `miaro.guideDone.${id}`;

export function FirstRunGuide({ user, go }) {
  const steps = STEPS[user?.role];
  const [hidden, setHidden] = useState(() => {
    try { return !!localStorage.getItem(key(user?.id)); } catch { return true; }
  });
  if (!steps || hidden) return null;
  const done = () => { try { localStorage.setItem(key(user.id), new Date().toISOString()); } catch { /* private mode */ } setHidden(true); };
  return (
    <section className="frg" aria-label="Getting started">
      <header className="frg-head">
        <div>
          <b>Getting started as {user.role === 'Admin' ? 'an' : 'a'} {user.role}</b>
          <span>{steps.length} things worth knowing. Hide this when you’re done; Help in the menu has the rest.</span>
        </div>
        <button type="button" style={ghostButton} onClick={done}>Got it, hide this</button>
      </header>
      <ol className="frg-steps">
        {steps.map(([title, text, link], i) => (
          <li key={title}>
            <span className="frg-n" aria-hidden="true">{i + 1}</span>
            <div>
              <b>{title}</b>
              <p>{text}</p>
              {link && <button type="button" className="hm-lk" onClick={() => go(link[0])}>{link[1]} →</button>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
