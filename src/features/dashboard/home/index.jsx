/* DashboardHome: every role's home on the Team matrix (homes.jsx).
     Admin, Manager, Project Manager  → ExecHome (teams, or projects by team)
     Team Lead                        → LeadHome (my people, or my projects)
     Developer                        → DevHome  (my projects)
     QA                               → QaHome   (projects with my testing)
   nav: { go(path), page(name), project(id), team(id), person(id), release(id) } */
import { ExecHome, LeadHome, DevHome, QaHome } from './homes.jsx';

export function DashboardHome({ user, ...props }) {
  const role = user?.role || 'Developer';
  if (role === 'Admin' || role === 'Manager' || role === 'Project Manager') return <ExecHome user={user} {...props} />;
  if (role === 'Team Lead') return <LeadHome user={user} {...props} />;
  if (role === 'QA') return <QaHome user={user} {...props} />;
  return <DevHome user={user} {...props} />;
}
