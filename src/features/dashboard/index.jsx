/* The Builds list (ReleasesPage: status tabs, one filter row, a table). The home pages
   live in ./home and are re-exported from here. */
import { useState, useEffect, useMemo } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import * as api from '@/api.js';
export { DashboardHome } from './home/index.jsx';
export { TeamPage, Breadcrumb } from './home/drilldown.jsx';
export { TaskPage } from './home/TaskPage.jsx';
import { ghostButton, primaryButton, StatusBadge, DotPill } from '@/ui.jsx';
import { SkeletonList, DataTable } from '@shared/dashboard-kit.jsx';
import { PageHead, StatusTabs, ListPanel, FilterRow } from '@shared/layout-kit.jsx';
import { Pager, useDebounced, filterSelect, statusSince } from '@shared/ui-kit.jsx';
import { useUrlParam } from '@shared/useUrlParam.js';
import {
  STATUSES,
  SLA_HOURS,
  slaLevel,
  humanizeSince,
  RELEASE_TYPES,
  RELEASE_TYPE_ORDER,
  RELEASE_PLATFORMS,
  formatVersion,
} from '@/constants.js';
import {
  IconUpload,
} from '@/icons.jsx';

/* ================================================================== */
/* ReleasesPage — the dedicated "Releases" section (its own sidebar     */
/* item). Header + clickable status summary + search & filters + list.  */
/* ================================================================== */
const RELEASES_PAGE_SIZE = 20;
const CHIP_STATUSES = ['qa_pending', 'qa_in_progress', 'qa_done', 'approved', 'sent_back'];

/* Loads one page of releases from the database, filtered and counted there.
   scopeProjectIds: the caller's projects, or null for Admins (every project).
   Query keys start with 'releases' / 'bugs' so the app's refetchReleases() and
   refetchBugs() after a change also refresh this page. */
export function ReleasesPage({
  scopeProjectIds, projects, projectsById, profilesById, openBugTotal,
  projectFilter, platformFilter, typeFilter, statusFilter, onProject, onPlatform, onType, onStatus,
  canSubmit, onSubmit, onOpen, user = null,
}) {
  const [q, setQ] = useState('');
  // Developers and QA start on their own builds (audit stage 4); "Team" shows everyone's
  const isDev = user?.role === 'Developer';
  const isQa = user?.role === 'QA';
  const [whose, setWhose] = useUrlParam('whose', (isDev || isQa) ? 'mine' : 'team');
  const mine = whose === 'mine' ? (isDev ? { submittedBy: user.id } : isQa ? { tester: user.id } : null) : null;
  const mineKey = mine ? JSON.stringify(mine) : 'team';
  const [page, setPage] = useState(0);
  const search = useDebounced(q.trim(), 300);
  const scopeKey = scopeProjectIds ? [...scopeProjectIds].sort().join(',') : 'all';
  const ctx = { projectIds: scopeProjectIds, project: projectFilter, platform: platformFilter, type: typeFilter };

  // back to page 1 whenever what's being listed changes
  useEffect(() => { setPage(0); }, [projectFilter, platformFilter, typeFilter, statusFilter, search, scopeKey, mineKey]);

  // project names are matched here, from the list the app already has
  const searchProjectIds = useMemo(() => {
    const t = search.toLowerCase();
    return t ? projects.filter((p) => p.name.toLowerCase().includes(t)).map((p) => p.id) : [];
  }, [search, projects]);

  const listQ = useQuery({
    queryKey: ['releases', 'page', scopeKey, projectFilter, platformFilter, typeFilter, statusFilter, search, page, mineKey],
    queryFn: () => api.fetchReleasesPage({ ...ctx, status: statusFilter, search, searchProjectIds, offset: page * RELEASES_PAGE_SIZE, limit: RELEASES_PAGE_SIZE, mine }),
    placeholderData: keepPreviousData,
  });
  const countsQ = useQuery({
    queryKey: ['releases', 'statusCounts', scopeKey, projectFilter, platformFilter, typeFilter, mineKey],
    queryFn: () => api.fetchReleaseStatusCounts({ ...ctx, statuses: [...CHIP_STATUSES, 'closed'], mine }),
    placeholderData: keepPreviousData,
  });
  const rows = listQ.data?.rows || [];
  const total = listQ.data?.total || 0;
  const pageIds = rows.map((r) => r.id);
  const bugCountsQ = useQuery({
    queryKey: ['bugs', 'openByRelease', pageIds.join(',')],
    queryFn: () => api.fetchOpenBugCountsByRelease(pageIds),
    enabled: pageIds.length > 0,
    placeholderData: keepPreviousData,
  });
  const openBugCountByRelease = bugCountsQ.data || {};
  const counts = countsQ.data?.byStatus || {};
  const scopedCount = countsQ.data?.scopeTotal;

  // a page past the end (e.g. after the last release on it was closed): step back
  useEffect(() => {
    if (listQ.data && !listQ.isPlaceholderData && page > 0 && rows.length === 0) setPage(Math.max(0, Math.ceil(total / RELEASES_PAGE_SIZE) - 1));
  }, [listQ.data, listQ.isPlaceholderData, page, rows.length, total]);

  const chips = [
    ['all', 'All', 'var(--color-text-tertiary)'],
    ...CHIP_STATUSES.map((k) => [k, STATUSES[k].label, STATUSES[k].color]),
  ];
  const fmt = (n) => (n == null ? '…' : n.toLocaleString());
  const loadingFirst = listQ.isPending;

  // "All" lists every build that isn't closed, so its count is the sum of the
  // status tabs after it (counts add up); closed builds have their own tab
  const liveCount = countsQ.data ? CHIP_STATUSES.reduce((n, k) => n + (counts[k] || 0), 0) : null;
  // "in play" = still moving through QA (waiting, in QA, sign-off, sent back).
  // Approved is the end of the line, so it's counted on its own, like Closed.
  const inPlayCount = liveCount == null ? null : liveCount - (counts.approved || 0);
  const tabs = [
    { key: 'all', label: 'All', count: liveCount ?? '…' },
    ...CHIP_STATUSES.map((k) => ({ key: k, label: TAB_LABEL[k] || STATUSES[k].label, count: counts[k] ?? '…' })),
    { key: 'closed', label: 'Closed', count: counts.closed ?? '…' },
  ];

  const columns = [
    {
      label: 'Build',
      render: (r) => {
        const p = projectsById[r.projectId];
        return (
          <span className="ps-cell-2" style={{ maxWidth: 320 }}>
            <span title={(r.qaNote || r.releaseNotes || '').split('\n')[0] || undefined}>
              {p?.name || 'Project'} <span className="tnum" style={{ fontWeight: 500, color: 'var(--color-text-secondary)' }}>{formatVersion(r.version)}</span>
            </span>
            <span>{RELEASE_TYPES[r.releaseType]?.label || r.releaseType} · {r.platform} · {r.environment || 'Production'}</span>
          </span>
        );
      },
    },
    { label: 'Status', render: (r) => <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}><StatusBadge status={r.status} />{r.parkedAt && <DotPill color="var(--color-text-tertiary)" label="Parked" />}</span> },
    { label: 'QA time limit', render: (r) => (r.parkedAt ? <span style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>Parked</span> : <QaClock release={r} />) },
    {
      label: 'Tester',
      hide: 'laptop',
      render: (r) => (r.assignedQa
        ? <span>{profilesById[r.assignedQa]?.name || 'Tester'}</span>
        : ['qa_pending', 'qa_in_progress'].includes(r.status)
          ? <span style={{ color: 'var(--tone-warning-fg)' }}>! No tester</span>
          : <span className="ps-muted">—</span>),
    },
    {
      label: 'Open bugs',
      align: 'right',
      render: (r) => {
        const n = openBugCountByRelease[r.id] || 0;
        return n ? <span style={{ fontWeight: 600, color: 'var(--danger)' }}>{n}</span> : <span className="ps-muted">0</span>;
      },
    },
    {
      label: 'Submitted',
      render: (r) => (
        <span className="ps-cell-2">
          <span style={{ fontWeight: 500 }}>{r.submittedBy}</span>
          <span>{r.date}</span>
        </span>
      ),
    },
  ];

  const emptyText = scopedCount === 0 ? 'No builds yet. Builds appear here when someone submits one.' : 'No builds match these filters. Try another tab or clear the search.';

  return (
    <div className="anim-in">
      <PageHead
        title="Builds"
        context={<>{mine ? 'Yours: ' : null}<strong className="tnum">{fmt(inPlayCount)}</strong> builds in play{counts.approved ? <> · {counts.approved} approved</> : null}{counts.closed ? <> · {counts.closed} closed</> : null}{!mine && openBugTotal > 0 && <> · <strong className="tnum" style={{ color: 'var(--danger)' }}>{openBugTotal}</strong> open bugs</>}</>}
        actions={(
          <>
            {(isDev || isQa) && (
              <div role="group" aria-label="Whose builds" className="seg">
                <button type="button" aria-pressed={!!mine} className={mine ? 'on' : undefined} onClick={() => setWhose('mine')} title={isDev ? 'Builds you submitted' : 'Builds you test'}>Mine</button>
                <button type="button" aria-pressed={!mine} className={!mine ? 'on' : undefined} onClick={() => setWhose('team')}>Team</button>
              </div>
            )}
            {canSubmit && (
              <button style={{ ...primaryButton(false), display: 'inline-flex', alignItems: 'center', gap: 8 }} onClick={onSubmit}>
                <IconUpload size={15} /> Submit a build
              </button>
            )}
          </>
        )}
      />

      <ListPanel
        tabs={<StatusTabs label="Build status" options={tabs} value={statusFilter} onChange={onStatus} />}
        filters={(
          <FilterRow search={{ value: q, onChange: setQ, placeholder: 'Search version, project, notes…' }} count={loadingFirst ? null : `${total.toLocaleString()} build${total === 1 ? '' : 's'}`}>
            <FilterBar
              projects={projects}
              projectFilter={projectFilter}
              platformFilter={platformFilter}
              typeFilter={typeFilter}
              onProject={onProject}
              onPlatform={onPlatform}
              onType={onType}
            />
          </FilterRow>
        )}
        footer={!listQ.isError && !loadingFirst && total > 0 && (
          <Pager inline page={page} pageSize={RELEASES_PAGE_SIZE} total={total} onPage={setPage} busy={listQ.isFetching} noun={total === 1 ? 'build' : 'builds'} />
        )}
      >
        {listQ.isError ? (
          <div style={{ padding: 32, textAlign: 'center' }}>
            <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>Couldn’t load builds</div>
            <div style={{ fontSize: 13, color: 'var(--color-text-tertiary)', marginBottom: 12 }}>{listQ.error?.message}</div>
            <button style={ghostButton} onClick={() => listQ.refetch()}>Try again</button>
          </div>
        ) : loadingFirst ? (
          <div style={{ padding: 12 }}><SkeletonList rows={8} height={36} label="Loading builds" /></div>
        ) : (
          <div style={{ opacity: listQ.isPlaceholderData ? 0.6 : 1, transition: 'opacity .15s' }}>
            <DataTable bare columns={columns} rows={rows} rowKey={(r) => r.id} pageSize={RELEASES_PAGE_SIZE} onRowClick={(r) => onOpen(r.id, r)} empty={emptyText} />
          </div>
        )}
      </ListPanel>
    </div>
  );
}

const TAB_LABEL = {
  closed: 'Closed', qa_pending: 'Waiting for QA', qa_in_progress: 'In QA', qa_done: 'Waiting for sign-off', approved: 'Approved', sent_back: 'Sent back' };
const QA_STEP = { qa_pending: 'to start', qa_in_progress: 'to finish', qa_done: 'to sign off' };

/* How the build stands against the QA time limit (SLA_HOURS) in words:
   "▲ Over by 11d", "! 4h left to start", "20h left to start"; other statuses
   show how long they have been in that status. */
function QaClock({ release }) {
  const since = statusSince(release);
  const limit = SLA_HOURS[release.status];
  if (!limit || !since) return <span className="ps-muted">{humanizeSince(since)} in this status</span>;
  const elapsedMs = Date.now() - new Date(since).getTime();
  const leftMs = limit * 3_600_000 - elapsedMs;
  const short = (ms) => humanizeSince(new Date(Date.now() - ms).toISOString());
  const level = slaLevel(release.status, since);
  if (level === 'over') return <span style={{ color: 'var(--danger)', fontWeight: 600 }}>▲ Over by {short(-leftMs)}</span>;
  if (level === 'warn') return <span style={{ color: 'var(--tone-warning-fg)', fontWeight: 600 }}>! {short(leftMs)} left {QA_STEP[release.status]}</span>;
  return <span>{short(leftMs)} left {QA_STEP[release.status]}</span>;
}

export function FilterBar({ projects, projectFilter, platformFilter, typeFilter, onProject, onPlatform, onType }) {
  const s = filterSelect;
  // children join the parent filter row
  return (
    <>
      <select aria-label="Project" style={s} value={projectFilter} onChange={(e) => onProject(e.target.value)}>
        <option value="all">All projects</option>
        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <select aria-label="Platform" style={s} value={platformFilter} onChange={(e) => onPlatform(e.target.value)}>
        <option value="all">All platforms</option>
        {RELEASE_PLATFORMS.map((pl) => <option key={pl} value={pl}>{pl}</option>)}
      </select>
      <select aria-label="Build type" style={s} value={typeFilter} onChange={(e) => onType(e.target.value)}>
        <option value="all">All types</option>
        {RELEASE_TYPE_ORDER.map((t) => <option key={t} value={t}>{RELEASE_TYPES[t].label}</option>)}
      </select>
    </>
  );
}
