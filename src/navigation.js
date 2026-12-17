/** App Router paths for the main workspace (Next.js). */
export const APP_PAGES = [
  'dashboard',
  'team',
  'task',
  'projecthub',
  'releases',
  'bugs',
  'wbs',
  'analytics',
  'timereports', // time log reports
  'users',
  'teams',
  'brands',
  'settings',
  'help', // audit stage 13
];

// old links to the retired Manage Projects page open Projects instead
const PAGE_ALIASES = { projects: 'projecthub' };

export function pageFromPathname(pathname) {
  if (!pathname || pathname === '/') return 'dashboard';
  const segment = pathname.replace(/^\//, '').split('/')[0];
  if (PAGE_ALIASES[segment]) return PAGE_ALIASES[segment];
  return APP_PAGES.includes(segment) ? segment : null;
}

export function pathForPage(page) {
  return page === 'dashboard' ? '/' : `/${page}`;
}

/* the segments after the page: /releases/<id>/<tab> → ['<id>', '<tab>'] */
export function routeParts(pathname) {
  return (pathname || '/').split('/').filter(Boolean).slice(1).map((x) => decodeURIComponent(x));
}

/* links to the screens that have their own address */
export const paths = {
  releases: () => '/releases',
  release: (id, tab) => `/releases/${id}${tab && tab !== 'details' ? `/${tab}` : ''}`,
  newRelease: (fromId) => `/releases/new${fromId ? `?from=${encodeURIComponent(fromId)}` : ''}`,
  projects: () => '/projecthub',
  project: (id, tab, sub) => `/projecthub/${id}${tab && tab !== 'overview' ? `/${tab}` : ''}${sub ? `/${sub}` : ''}`,
  team: (id) => `/team/${id}`,
  task: (id) => `/task/${id}`,
  bugs: () => '/bugs',
  bug: (id) => `/bugs/${id}`,
};
