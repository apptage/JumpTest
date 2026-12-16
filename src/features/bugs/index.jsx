/* Bugs feature — the standalone Bugs page: status tabs, one filter row, a table
   of bugs on live builds; a row opens the side panel with the description,
   timeline and the same actions. Filtering is the shared layer. */
import { useState, useMemo, useEffect } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import * as api from '@/api.js';
import { ghostButton, BugStatusBadge, DotPill, SeverityBadge, ModalShell, SideBox } from '@/ui.jsx';
import { PageHeader, TagChip, Pager, useDebounced, filterSelect } from '@shared/ui-kit.jsx';
import { PageHead, StatusTabs, ListPanel, FilterRow, SidePanel } from '@shared/layout-kit.jsx';
import { SkeletonList, DataTable } from '@shared/dashboard-kit.jsx';
import { filterBugs } from '@shared/filters.js';
import { useUrlParam } from '@shared/useUrlParam.js';
import { byUrgency } from '@shared/bugStages.js';
// with the developer → waiting for a decision → clarification → fixed → verified (same as list_bugs 'urgent')
const STAGE_RANK = { open: 0, in_progress: 0, pending_tl: 1, disputed: 2, fixed: 3, verified: 4 };
import { agingBugs, aggregateBugMetrics, bugWorkflow } from '@shared/bugMetrics.js';
import { BugActions, ProposedCloseBanner, BugTimeline } from '@shared/bug-actions.jsx';
import {
  SEVERITIES,
  SEVERITY_ORDER,
  BUG_STATUSES,
  BUG_STATUS_ORDER,
  BUG_TAGS,
  BUG_FEATURES,
  bugSlaLevel,
  formatVersion,
  humanizeSince,
  isReadOnly,
  RELEASE_PLATFORMS,
  isActiveBug,
} from '@/constants.js';
import { managesProject, canDecideBugClose } from '@shared/permissions.js';
import { ParkBox } from '@shared/ParkBox.jsx';
import { StartWorkButton, canTimeBug } from '@features/timer';

const BUGS_PAGE_SIZE = 20;
const NONE = [];

/* The list, chip counts and overdue panel come from the database one page at a
   time (list_bugs). Until that migration is applied, fetchBugsPage returns null
   and the page filters the bugs the app already loaded, as before.
   scopeProjectIds: the caller's projects, or null for Admins. */
export function BugsPage({
  scopeProjectIds = null,
  bugs: bugsProp,       // the loaded lists in legacy mode; undefined otherwise
  releases: releasesProp,
  projects,
  projectsById,
  profilesById,
  profiles,
  teams,
  isAdmin,
  user,
  isSubmitting,
  onOpenRelease,
  onBugStatus,
  onBugResolve,
  onBugCloseReview,
  onDeleteBug,
  onOpenBug = null,
}) {
  const bugs = bugsProp || NONE;
  const releases = releasesProp || NONE;
  const globalRelById = useMemo(() => {
    const m = {};
    releases.forEach((r) => (m[r.id] = r));
    return m;
  }, [releases]);
  const [q, setQ] = useState('');
  const [status, setStatus] = useUrlParam('status', 'all');
  const [sev, setSev] = useUrlParam('severity', 'all');
  const [platform, setPlatform] = useState('all');
  const [tag, setTag] = useState('all');
  const [feature, setFeature] = useState('all');
  const [project, setProject] = useUrlParam('project', 'all');
  const [team, setTeam] = useUrlParam('team', 'all');
  // Developers and QA start on their own bugs (audit stage 4); "Team" shows everyone's
  const isDev = user?.role === 'Developer';
  const isQa = user?.role === 'QA';
  const [developer, setDeveloper] = useUrlParam('developer', isDev ? user.id : 'all');
  const [qa, setQa] = useUrlParam('qa', isQa ? user.id : 'all');
  const mine = (isDev && developer === user.id) || (isQa && qa === user.id);
  const setMine = (on) => {
    if (isDev) setDeveloper(on ? user.id : 'all');
    if (isQa) setQa(on ? user.id : 'all');
  };
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  // the most urgent first by default (audit stage 9); kept in the address
  const [sort, setSort] = useUrlParam('sort', 'urgent');
  const [page, setPage] = useState(0);
  const [quick, setQuick] = useUrlParam('tab', 'all'); // status chip: all | needsDev | awaitingQa | verified | carried | aging
  const [more, setMore] = useState(false);   // secondary filters row

  // Developer filter = actual Developers only (not Team Leads / Admins / the
  // read-only Manager, which the old `role !== 'QA'` test wrongly included).
  const devs = (profiles || []).filter((p) => p.role === 'Developer');
  const qas = (profiles || []).filter((p) => p.role === 'QA');

  // single shared filter pipeline (same functions Analytics uses)
  const search = useDebounced(q, 300);
  const bugFilter = { search, status, severity: sev, platform, tag, feature, project, team, developer, qa, from, to };
  const filterKey = JSON.stringify(bugFilter);
  const scopeKey = scopeProjectIds ? [...scopeProjectIds].sort().join(',') : 'all';
  useEffect(() => { setPage(0); }, [filterKey, quick, sort, scopeKey]);

  const serverQ = useQuery({
    queryKey: ['bugs', 'page', scopeKey, filterKey, quick, sort, page],
    queryFn: () => api.fetchBugsPage({ filters: bugFilter, projectIds: scopeProjectIds, quick, sort, offset: page * BUGS_PAGE_SIZE, limit: BUGS_PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });
  const server = serverQ.data || null;          // null = list_bugs not deployed, or still loading
  const local = serverQ.data === null;          // fall back to filtering the loaded bugs
  const relById = useMemo(() => {
    if (!server) return globalRelById;
    const m = { ...globalRelById };
    server.releases.forEach((r) => (m[r.id] = r));
    return m;
  }, [globalRelById, server]);

  const filtered = filterBugs(bugs, bugFilter, { releaseById: globalRelById, projectById: projectsById }).sort((a, b) =>
    sort === 'urgent'
      ? (STAGE_RANK[a.status] ?? 4) - (STAGE_RANK[b.status] ?? 4) || byUrgency(a, b)
      : sort === 'oldest'
        ? new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
        : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  const metrics = aggregateBugMetrics(filtered);
  // aging = active bugs from the SAME filtered dataset, at/over SLA, oldest first
  const localAging = agingBugs(filtered);
  const agingIds = new Set(localAging.map((b) => b.id));
  const localWf = bugWorkflow(metrics);
  // server mode: the database's counts; the overdue panel lists its 50 oldest
  const wf = server ? { total: server.total, ...server.counts } : localWf;
  // Each bug is a single row now — carried is a plain per-bug flag.
  const carried = server ? server.counts.carried : filtered.filter((b) => b.carriedForward).length;
  const agingCount = server ? server.agingTotal : localAging.length;
  // The status chips narrow the list ON TOP of the dropdown filters; chip counts
  // stay on `filtered` so they don't change while you click between them.
  const QUICK = {
    needsDev: (b) => ['open', 'in_progress', 'disputed'].includes(b.status) && !b.parkedAt,
    awaitingQa: (b) => ['fixed', 'pending_tl'].includes(b.status) && !b.parkedAt,
    parked: (b) => !!b.parkedAt,
    verified: (b) => b.status === 'verified',
    carried: (b) => !!b.carriedForward,
    aging: (b) => agingIds.has(b.id),
  };
  const localListed = quick === 'all' ? filtered : filtered.filter(QUICK[quick] || (() => true));
  const listedCount = server ? server.listed : localListed.length;
  const pageBugs = server ? server.rows : local ? localListed.slice(page * BUGS_PAGE_SIZE, (page + 1) * BUGS_PAGE_SIZE) : [];
  const loadingFirst = serverQ.isPending;
  // a page past the end (e.g. after the last bug on it was verified): step back
  useEffect(() => {
    if (!loadingFirst && !serverQ.isPlaceholderData && page > 0 && pageBugs.length === 0 && listedCount > 0) {
      setPage(Math.ceil(listedCount / BUGS_PAGE_SIZE) - 1);
    }
  }, [loadingFirst, serverQ.isPlaceholderData, page, pageBugs.length, listedCount]);

  // whole-scope denominator (this page's data, no filters) for "X of Y"
  const scopeOpen = server
    ? server.scopeActive
    : aggregateBugMetrics(filterBugs(bugs, {}, { releaseById: globalRelById, projectById: projectsById })).active;

  // human-readable active-filter breadcrumb
  const pName = (id) => profiles.find((p) => p.id === id)?.name || id;
  const crumbs = [];
  if (team !== 'all') crumbs.push((teams || []).find((t) => t.id === team)?.name || 'Team');
  if (project !== 'all') crumbs.push(projectsById[project]?.name || 'Project');
  if (platform !== 'all') crumbs.push(platform);
  if (status !== 'all') crumbs.push(BUG_STATUSES[status]?.label || status);
  if (sev !== 'all') crumbs.push(SEVERITIES[sev]?.label || sev);
  if (tag !== 'all') crumbs.push(tag);
  if (feature !== 'all') crumbs.push(feature);
  if (developer !== 'all') crumbs.push(pName(developer));
  if (qa !== 'all') crumbs.push(pName(qa));
  if (from || to) crumbs.push(`${from || '…'} → ${to || '…'}`);
  if (q.trim()) crumbs.push(`"${q.trim()}"`);

  const fSel = filterSelect;
  const tbBtn = {
    minHeight: 36, padding: '0 12px', fontSize: 13, fontWeight: 600, borderRadius: 12, cursor: 'pointer',
    border: '1px solid var(--border)', background: 'var(--card)', color: 'var(--color-text-primary)', fontFamily: 'var(--font-body)',
  };
  // secondary filters live behind "More filters"; auto-shown while any of them is active
  const secondaryCount = [platform, tag, feature, team, developer, qa].filter((v) => v !== 'all').length + (from ? 1 : 0) + (to ? 1 : 0);
  const showMore = more || secondaryCount > 0;
  const anyFilter = crumbs.length > 0 || quick !== 'all';
  const resetAll = () => {
    setQ(''); setStatus('all'); setSev('all'); setPlatform('all'); setTag('all'); setFeature('all'); setProject('all');
    setTeam('all'); setDeveloper('all'); setQa('all'); setFrom(''); setTo(''); setSort('urgent'); setQuick('all'); setMore(false); setPage(0);
  };

  const [openBugId, setOpenBugId] = useState(null);
  const openBug = openBugId ? pageBugs.find((b) => b.id === openBugId) || null : null;
  const val = (n) => (loadingFirst ? '…' : n);
  const tabs = [
    { key: 'all', label: 'All', count: val(wf.total) },
    { key: 'needsDev', label: 'With the developer', count: val(wf.needsDev) },
    // fixed bugs waiting for QA and closes waiting for the lead's decision (audit stage 8: say both)
    { key: 'awaitingQa', label: 'Waiting for QA or a decision', count: val(wf.awaitingQa) },
    { key: 'verified', label: 'Verified', count: val(wf.verified) },
    { key: 'aging', label: 'Overdue', count: val(agingCount), sep: true },
    { key: 'carried', label: 'Left over from a previous build', count: val(carried) },
    // parked with a reason: kept, out of the counts (audit stage 11); shown only when there are some
    ...((server ? server.counts.parked : filtered.filter((b) => b.parkedAt).length) || quick === 'parked'
      ? [{ key: 'parked', label: 'Parked', count: val(server ? server.counts.parked ?? 0 : filtered.filter((b) => b.parkedAt).length) }]
      : []),
  ];
  const owner = (b) => (b.assignedTo ? profilesById[b.assignedTo]?.name || '' : relById[b.releaseId]?.submittedBy || '');

  const columns = [
    {
      label: 'Bug',
      render: (b) => {
        const rel = relById[b.releaseId];
        const proj = projectsById[rel?.projectId];
        return (
          <span className="ps-cell-2" style={{ maxWidth: 460 }}>
            <span title={b.title}>{b.title}</span>
            <span>{proj?.name || 'Unknown project'}{rel ? ` · v${String(rel.version).replace(/^v+/i, '')} · ${rel.platform}` : ''}{b.feature ? ` · ${b.feature}` : ''}</span>
          </span>
        );
      },
    },
    { label: 'Severity', render: (b) => <SeverityBadge severity={b.severity} /> },
    {
      label: 'Status',
      render: (b) => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <BugStatusBadge status={b.status} />{b.parkedAt && <DotPill color="var(--color-text-tertiary)" label="Parked" />}
          {b.carriedForward && <span title="Left over from a previous build" className="ps-muted" style={{ fontSize: 12 }}>↻</span>}
        </span>
      ),
    },
    {
      label: 'Age',
      render: (b) => {
        const lvl = bugSlaLevel(b.status, b.createdAt);
        const t = humanizeSince(b.createdAt);
        if (lvl === 'over') return <span style={{ color: 'var(--danger)', fontWeight: 600 }} title="Open longer than the agreed limit">▲ {t}</span>;
        if (lvl === 'warn') return <span style={{ color: 'var(--tone-warning-fg)', fontWeight: 600 }}>! {t}</span>;
        return <span>{t}</span>;
      },
    },
    { label: 'Developer', hide: 'laptop', render: (b) => owner(b) || <span className="ps-muted">—</span> },
    { label: 'Reported by', hide: 'laptop', render: (b) => b.createdBy || profilesById[b.createdById]?.name || <span className="ps-muted">—</span> },
  ];

  const ctx = loadingFirst ? '…' : (
    mine
      ? <><strong className="tnum">{listedCount.toLocaleString()}</strong> of your bugs listed (every status) · {scopeOpen.toLocaleString()} still open across the team</>
      : <><strong className="tnum" style={{ color: scopeOpen ? 'var(--danger)' : undefined }}>{scopeOpen.toLocaleString()}</strong> open on live builds · full history in Insights</>
  );

  return (
    <>
      <PageHead
        title="Bugs"
        context={ctx}
        actions={(isDev || isQa) ? (
          <div role="group" aria-label="Whose bugs" className="seg">
            <button type="button" aria-pressed={mine} className={mine ? 'on' : undefined} onClick={() => setMine(true)} title={isDev ? 'Bugs on builds you submitted' : 'Bugs on builds you test'}>Mine</button>
            <button type="button" aria-pressed={!mine} className={!mine ? 'on' : undefined} onClick={() => setMine(false)}>Team</button>
          </div>
        ) : null}
      />

      <ListPanel
        tabs={<StatusTabs label="Bug status" options={tabs} value={quick} onChange={setQuick} />}
        filters={(
          <>
            <FilterRow search={{ value: q, onChange: setQ, placeholder: 'Search bugs or projects…' }} count={loadingFirst ? null : `${listedCount.toLocaleString()} bug${listedCount === 1 ? '' : 's'}`}>
              <select aria-label="Status" style={fSel} value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="all">All statuses</option>
                {BUG_STATUS_ORDER.map((st) => <option key={st} value={st}>{BUG_STATUSES[st].label}</option>)}
              </select>
              <select aria-label="Severity" style={fSel} value={sev} onChange={(e) => setSev(e.target.value)}>
                <option value="all">All severities</option>
                {SEVERITY_ORDER.map((st) => <option key={st} value={st}>{SEVERITIES[st].label}</option>)}
              </select>
              <select aria-label="Project" style={fSel} value={project} onChange={(e) => setProject(e.target.value)}>
                <option value="all">All projects</option>
                {(projects || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <select aria-label="Sort" style={fSel} value={sort} onChange={(e) => setSort(e.target.value)}>
                <option value="urgent">Most urgent first</option>
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
              </select>
              <button type="button" style={tbBtn} onClick={() => setMore((v) => !v)}>
                {showMore ? 'Fewer filters' : `More filters${secondaryCount ? ` (${secondaryCount})` : ''}`}
              </button>
              {anyFilter && <button type="button" style={tbBtn} onClick={resetAll}>Reset</button>}
            </FilterRow>
            {showMore && (
              <div className="ps-filters">
                <select aria-label="Platform" style={fSel} value={platform} onChange={(e) => setPlatform(e.target.value)}>
                  <option value="all">All platforms</option>
                  {RELEASE_PLATFORMS.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
                <select aria-label="Tag" style={fSel} value={tag} onChange={(e) => setTag(e.target.value)}>
                  <option value="all">All tags</option>
                  {BUG_TAGS.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
                <select aria-label="Feature" style={fSel} value={feature} onChange={(e) => setFeature(e.target.value)}>
                  <option value="all">All features</option>
                  {BUG_FEATURES.map((ft) => <option key={ft} value={ft}>{ft}</option>)}
                </select>
                {isAdmin && (
                  <select aria-label="Team" style={fSel} value={team} onChange={(e) => setTeam(e.target.value)}>
                    <option value="all">All teams</option>
                    {(teams || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                )}
                <select aria-label="Developer" style={fSel} value={developer} onChange={(e) => setDeveloper(e.target.value)}>
                  <option value="all">All developers</option>
                  {devs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <select aria-label="QA" style={fSel} value={qa} onChange={(e) => setQa(e.target.value)}>
                  <option value="all">All QA</option>
                  {qas.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <input aria-label="Reported from" style={fSel} type="date" value={from} onChange={(e) => setFrom(e.target.value)} title="Reported from" />
                <input aria-label="Reported to" style={fSel} type="date" value={to} onChange={(e) => setTo(e.target.value)} title="Reported to" />
              </div>
            )}
            {crumbs.length > 0 && <div className="ps-filters ps-muted" style={{ fontSize: 12 }}>Filtered by {crumbs.join(' · ')}</div>}
          </>
        )}
        footer={!serverQ.isError && !loadingFirst && listedCount > 0 && (
          <Pager inline page={page} pageSize={BUGS_PAGE_SIZE} total={listedCount} onPage={setPage} busy={serverQ.isFetching} noun={listedCount === 1 ? 'bug' : 'bugs'} />
        )}
      >
        {serverQ.isError ? (
          <div style={{ padding: 32, textAlign: 'center' }}>
            <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>Couldn’t load bugs</div>
            <div style={{ fontSize: 13, color: 'var(--color-text-tertiary)', marginBottom: 12 }}>{serverQ.error?.message}</div>
            <button style={ghostButton} onClick={() => serverQ.refetch()}>Try again</button>
          </div>
        ) : loadingFirst ? (
          <div style={{ padding: 12 }}><SkeletonList rows={8} height={36} label="Loading bugs" /></div>
        ) : (
          <div style={{ opacity: serverQ.isPlaceholderData ? 0.6 : 1, transition: 'opacity .15s' }}>
            <DataTable bare columns={columns} rows={pageBugs} rowKey={(b) => b.id} pageSize={BUGS_PAGE_SIZE} onRowClick={(b) => setOpenBugId(b.id)} empty={anyFilter ? 'No bugs match these filters. Try another tab or Reset.' : 'No bugs on live builds. Bugs appear here when QA reports one on a build.'} />
          </div>
        )}
      </ListPanel>

      {openBug && (() => {
        const rel = relById[openBug.releaseId];
        const proj = projectsById[rel?.projectId];
        return (
          <SidePanel
            open
            title={openBug.title}
            subtitle={`${proj?.name || 'Unknown project'}${rel ? ` · v${String(rel.version).replace(/^v+/i, '')}` : ''} · reported ${humanizeSince(openBug.createdAt)} ago${openBug.createdBy ? ` by ${openBug.createdBy}` : ''}`}
            onClose={() => setOpenBugId(null)}
            footer={(
              <>
                {proj && isActiveBug(openBug) && canTimeBug(user, rel, proj) && <span style={{ marginRight: 'auto' }}><StartWorkButton projectId={proj.id} work={{ type: 'bug', itemId: openBug.id, title: openBug.title }} /></span>}
                {onOpenBug && <button type="button" style={ghostButton} onClick={() => onOpenBug(openBug.id)}>Open bug page</button>}
                <button type="button" style={ghostButton} onClick={() => onOpenRelease(openBug.releaseId)}>Open build →</button>
              </>
            )}
          >
            <BugDetails
              variant="bare"
              bug={openBug}
              rel={rel}
              proj={proj}
              reporter={openBug.createdBy || profilesById[openBug.createdById]?.name || ''}
              proposerName={openBug.resolutionById ? profilesById[openBug.resolutionById]?.name || '' : ''}
              releasesById={relById}
              user={user}
              isSubmitting={isSubmitting}
              onClose={() => setOpenBugId(null)}
              onBugStatus={onBugStatus}
              onBugResolve={onBugResolve}
              onBugCloseReview={onBugCloseReview}
              onDeleteBug={onDeleteBug}
            />
          </SidePanel>
        );
      })()}
    </>
  );
}

/* a bug's description, timeline and actions — a drawer from the list, or the
   bug's own page (/bugs/<id>) */
function BugDetails({ bug, rel, proj, reporter, proposerName, releasesById, user, isSubmitting, onClose, onOpenRelease = null, variant = 'drawer', onBugStatus, onBugResolve, onBugCloseReview, onDeleteBug, profilesById = {}, onAssign = null, assignErr = '' }) {
  const canAct = !!rel && !isReadOnly(rel) && !!user;
  const isManagerRole = managesProject(user, proj);
  const isDev = canAct && (user?.role === 'Developer' || user?.role === 'Team Lead' || user?.role === 'Admin');
  const isQA = canAct && (user?.role === 'QA' || isManagerRole);
  const isManager = canAct && canDecideBugClose(user, proj); // decides proposed closes
  const canDelete = canAct && (user?.role === 'Admin' || bug.createdById === user?.id);
  const desc = bug.description || '';
  const body = (
    <>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          <SeverityBadge severity={bug.severity} />
          <BugStatusBadge status={bug.status} />
          {bug.feature && <TagChip label={bug.feature} tone="brand" />}
          {(bug.tags || []).map((t) => <TagChip key={t} label={t} />)}
        </div>
        <p style={{ fontSize: 13, lineHeight: 1.6, color: desc ? 'var(--color-text-primary)' : 'var(--color-text-tertiary)', margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {desc || 'No description provided.'}
        </p>
        <ProposedCloseBanner bug={bug} proposerName={proposerName} />
        <BugTimeline bugId={bug.id} releasesById={releasesById} />
        {canAct && (
          <BugActions
            bug={bug}
            isDev={isDev}
            isQA={isQA}
            isManager={isManager}
            canDelete={canDelete}
            isSubmitting={isSubmitting}
            onStatus={(st) => onBugStatus(rel, bug, st)}
            onResolve={(res) => onBugResolve(rel, bug, res)}
            onCloseReview={(dec) => onBugCloseReview(rel, bug, dec)}
            onDelete={() => onDeleteBug(bug)}
          />
        )}
    </>
  );
  const pageBody = (
    <>
        <h2 className="ps-sec-t">What happens</h2>
        <p style={{ fontSize: 14, lineHeight: 1.6, color: desc ? 'var(--color-text-primary)' : 'var(--color-text-tertiary)', margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {desc || 'No description provided.'}
        </p>
        <ProposedCloseBanner bug={bug} proposerName={proposerName} />
        {canAct && (
          <div style={{ marginTop: 16 }}>
            <BugActions
              bug={bug}
              isDev={isDev}
              isQA={isQA}
              isManager={isManager}
              canDelete={canDelete}
              isSubmitting={isSubmitting}
              onStatus={(st) => onBugStatus(rel, bug, st)}
              onResolve={(res) => onBugResolve(rel, bug, res)}
              onCloseReview={(dec) => onBugCloseReview(rel, bug, dec)}
              onDelete={() => onDeleteBug(bug)}
            />
          </div>
        )}
        <div style={{ marginTop: 24, borderTop: '1px solid var(--color-border-tertiary)', paddingTop: 16 }}>
          <BugTimeline bugId={bug.id} releasesById={releasesById} />
        </div>
    </>
  );
  // 'bare': just the content, for the list's side panel
  if (variant === 'bare') return body;
  const lvl = bugSlaLevel(bug.status, bug.createdAt);
  const ver = rel ? formatVersion(rel.version) : '';
  const facts = (
    <SideBox title="Bug">
      <dl className="ps-facts">
        <dt>Status</dt><dd><BugStatusBadge status={bug.status} />{bug.carriedForward && <div className="ps-muted" style={{ fontSize: 12, marginTop: 4 }}>↻ Left over from a previous build</div>}</dd>
        <dt>Severity</dt><dd><SeverityBadge severity={bug.severity} /></dd>
        <dt>Open for</dt>
        <dd style={{ color: lvl === 'over' ? 'var(--danger)' : undefined, fontWeight: lvl === 'over' ? 600 : 400 }}>
          {lvl === 'over' ? '▲ ' : ''}{humanizeSince(bug.createdAt)}{lvl === 'over' ? ' (over the agreed limit)' : ''}
        </dd>
        <dt>Project</dt><dd>{proj?.name || 'Unknown project'}</dd>
        {rel && (
          <>
            <dt>Build</dt>
            <dd>
              {onOpenRelease
                ? <button type="button" className="lk-crumb-link" style={{ border: 0, background: 'none', padding: 0, font: 'inherit', cursor: 'pointer', textAlign: 'left' }} onClick={() => onOpenRelease(bug.releaseId)}>{ver}</button>
                : ver}
              <div className="ps-muted" style={{ fontSize: 12 }}>{rel.platform}{rel.environment ? ` · ${rel.environment}` : ''}</div>
            </dd>
            {/* who fixes it: assigned developer, else the build's submitter; the project's lead can change it (audit stage 6) */}
            <dt>Developer</dt>
            <dd>
              {onAssign && managesProject(user, proj) && !isReadOnly(rel) ? (
                <select
                  aria-label="Who fixes this bug"
                  style={{ ...filterSelect, minWidth: 0, width: '100%' }}
                  value={bug.assignedTo || ''}
                  disabled={isSubmitting}
                  onChange={(e) => onAssign(bug, rel, e.target.value || null)}
                >
                  <option value="">{rel.submittedBy ? `${rel.submittedBy} (submitted the build)` : 'Whoever submitted the build'}</option>
                  {Object.values(profilesById)
                    .filter((p) => (p.role === 'Developer' || p.role === 'Team Lead') && !p.leftAt && p.id !== rel.submittedById && (!proj?.teamId || p.teamId === proj.teamId))
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              ) : (bug.assignedTo ? profilesById[bug.assignedTo]?.name || 'Someone' : rel.submittedBy || '—')}
              {assignErr && <div role="alert" style={{ fontSize: 12, color: 'var(--danger)', marginTop: 4 }}>{assignErr}</div>}
            </dd>
          </>
        )}
        <dt>Reported</dt><dd>{reporter || '—'}<div className="ps-muted" style={{ fontSize: 12 }}>{humanizeSince(bug.createdAt)} ago</div></dd>
        {(bug.feature || (bug.tags || []).length > 0) && (
          <>
            <dt>Tags</dt>
            <dd style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {bug.feature && <TagChip label={bug.feature} tone="brand" />}
              {(bug.tags || []).map((t) => <TagChip key={t} label={t} />)}
            </dd>
          </>
        )}
      </dl>
      {/* park old work with a reason (audit stage 11) */}
      {rel && (bug.parkedAt || bug.status !== 'verified') && (
        <div style={{ marginTop: 10 }}>
          <ParkBox kind="bug" item={bug} canPark={managesProject(user, proj)} finished={bug.status === 'verified'} profilesById={profilesById} />
        </div>
      )}
    </SideBox>
  );
  return (
      <ModalShell
        variant={variant}
        backLabel="Bugs"
        pageWidth={820}
        right={variant === 'page' && onOpenRelease && bug.releaseId ? <button style={ghostButton} onClick={() => onOpenRelease(bug.releaseId)}>Open build →</button> : null}
        maxWidth={560}
        onClose={onClose}
        title={<><span>{bug.title}</span><BugStatusBadge status={bug.status} />{bug.parkedAt && <DotPill color="var(--color-text-tertiary)" label="Parked" />}</>}
        subtitle={<span>{proj?.name || 'Unknown project'}{ver ? ` · ${ver}` : ''} · reported {humanizeSince(bug.createdAt)} ago{reporter ? ` by ${reporter}` : ''}</span>}
        side={variant === 'page' ? facts : null}
      >
        {variant === 'page' ? pageBody : body}
      </ModalShell>
  );
}

/* /bugs/<id>: loads the bug on its own, so a shared or refreshed link works */
export function BugPage({ bugId, projectsById, profilesById, user, isSubmitting, onClose, onOpenRelease, onBugStatus, onBugResolve, onBugCloseReview, onDeleteBug }) {
  const q = useQuery({ queryKey: ['bugs', 'detail', bugId], queryFn: () => api.fetchBugDetail(bugId), enabled: !!bugId });
  const [assignErr, setAssignErr] = useState('');
  if (q.isPending) return <div style={{ padding: 24, color: 'var(--color-text-tertiary)' }}>Loading bug…</div>;
  const d = q.data;
  if (!d) return <PageHeader title="Bug not found" subtitle="It may have been deleted, or it is outside your projects." />;
  const rel = d.release;
  const relById = rel ? { [rel.id]: rel } : {};
  const after = (fn) => async (...a) => { await fn(...a); q.refetch(); };
  return (
    <BugDetails
      variant="page"
      bug={d.bug}
      rel={rel}
      proj={rel ? projectsById[rel.projectId] : null}
      reporter={d.bug.createdBy || profilesById[d.bug.createdById]?.name || ''}
      proposerName={d.bug.resolutionById ? profilesById[d.bug.resolutionById]?.name || '' : ''}
      releasesById={relById}
      user={user}
      isSubmitting={isSubmitting}
      onClose={onClose}
      onOpenRelease={onOpenRelease}
      onBugStatus={after(onBugStatus)}
      onBugResolve={after(onBugResolve)}
      onBugCloseReview={after(onBugCloseReview)}
      onDeleteBug={async (b) => { await onDeleteBug(b); onClose(); }}
      profilesById={profilesById}
      assignErr={assignErr}
      onAssign={async (b, r, id) => {
        setAssignErr('');
        try { await api.setBugDeveloper(b, r, id, user); q.refetch(); } catch (e) { setAssignErr(e.message || 'Could not change the developer'); }
      }}
    />
  );
}
