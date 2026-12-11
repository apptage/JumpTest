/* The Builds list (ReleasesPage: filter bar + release cards). The home pages
   live in ./home and are re-exported from here. */
import { useState, useEffect, useMemo } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import * as api from '@/api.js';
export { DashboardHome } from './home/index.jsx';
export { CompanyHome, TeamPage, Breadcrumb } from './home/drilldown.jsx';
export { TaskPage } from './home/TaskPage.jsx';
import { card, ghostButton, primaryButton, StatusBadge, TypeBadge, Avatar, CountBadge } from '@/ui.jsx';
import { SkeletonList } from '@shared/dashboard-kit.jsx';
import { StatusAge, EnvBadge, PageHeader, Pager, useDebounced, filterInput, filterSelect, pressable } from '@shared/ui-kit.jsx';
import {
  STATUSES,
  STATUS_ORDER,
  RELEASE_TYPES,
  RELEASE_TYPE_ORDER,
  RELEASE_PLATFORMS,
  formatVersion,
} from '@/constants.js';
import {
  IconFolder,
  IconPackage, IconSearch, IconUpload,
} from '@/icons.jsx';

/* Map each release status onto a house soft-pill tone (dashboard-kit TONES). */
const STATUS_TONE = {
  qa_pending: 'warning',
  qa_in_progress: 'info',
  qa_done: 'info',
  approved: 'success',
  sent_back: 'danger',
  closed: 'neutral',
};

/* Clickable summary chip — doubles as a status quick-filter. */
function StatChip({ label, value, color, active, onClick }) {
  return (
    <button
      onClick={onClick}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderRadius: 12,
        cursor: 'pointer', fontFamily: 'inherit', boxShadow: 'var(--shadow-sm)',
        background: active ? 'var(--brand)' : 'var(--color-background-primary)',
        color: active ? '#fff' : 'var(--color-text-primary)',
        border: `1px solid ${active ? 'var(--brand)' : 'var(--color-border-tertiary)'}`,
      }}
    >
      <span style={{ width: 8, height: 8, borderRadius: 999, background: active ? '#fff' : color, flexShrink: 0 }} />
      <span style={{ fontSize: 13, fontWeight: 600 }}>{label}</span>
      <span className="tnum" style={{ fontSize: 13, fontWeight: 700, color: active ? '#fff' : 'var(--color-text-secondary)' }}>{value}</span>
    </button>
  );
}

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
  canSubmit, onSubmit, onOpen,
}) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const search = useDebounced(q.trim(), 300);
  const scopeKey = scopeProjectIds ? [...scopeProjectIds].sort().join(',') : 'all';
  const ctx = { projectIds: scopeProjectIds, project: projectFilter, platform: platformFilter, type: typeFilter };

  // back to page 1 whenever what's being listed changes
  useEffect(() => { setPage(0); }, [projectFilter, platformFilter, typeFilter, statusFilter, search, scopeKey]);

  // project names are matched here, from the list the app already has
  const searchProjectIds = useMemo(() => {
    const t = search.toLowerCase();
    return t ? projects.filter((p) => p.name.toLowerCase().includes(t)).map((p) => p.id) : [];
  }, [search, projects]);

  const listQ = useQuery({
    queryKey: ['releases', 'page', scopeKey, projectFilter, platformFilter, typeFilter, statusFilter, search, page],
    queryFn: () => api.fetchReleasesPage({ ...ctx, status: statusFilter, search, searchProjectIds, offset: page * RELEASES_PAGE_SIZE, limit: RELEASES_PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });
  const countsQ = useQuery({
    queryKey: ['releases', 'statusCounts', scopeKey, projectFilter, platformFilter, typeFilter],
    queryFn: () => api.fetchReleaseStatusCounts({ ...ctx, statuses: CHIP_STATUSES }),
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

  return (
    <div className="anim-in">
      {/* PageHeaderBar (glass) */}
      <PageHeader
        title="Builds"
        icon={<IconPackage size={18} />}
        subtitle={<>
          Every build across your projects · <strong style={{ color: 'var(--color-text-primary)' }}>{fmt(scopedCount)}</strong> total
          {openBugTotal > 0 && <> · <strong style={{ color: 'var(--danger)' }}>{openBugTotal}</strong> open bug{openBugTotal === 1 ? '' : 's'}</>}
        </>}
        actions={canSubmit && (
          <button style={{ ...primaryButton(false), display: 'inline-flex', alignItems: 'center', gap: 8 }} onClick={onSubmit}>
            <IconUpload size={15} /> Submit a build
          </button>
        )}
      />

      {/* status summary chips (click to filter by status) */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
        {chips.map(([key, label, color]) => (
          <StatChip
            key={key}
            label={label}
            color={color}
            value={fmt(key === 'all' ? scopedCount : counts[key])}
            active={statusFilter === key}
            onClick={() => onStatus(key)}
          />
        ))}
      </div>

      {/* toolbar (the shared .filter-bar): search, dropdown filters, count */}
      <div className="filter-bar">
        <div className="filter-search" style={{ position: 'relative' }}>
          <span style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-tertiary)', pointerEvents: 'none', display: 'inline-flex' }}>
            <IconSearch size={15} />
          </span>
          <input
            type="search"
            value={q}
            placeholder="Search version, project, notes…"
            aria-label="Search releases"
            onChange={(e) => setQ(e.target.value)}
            style={{ ...filterInput, paddingLeft: 34 }}
          />
        </div>
        <FilterBar
          projects={projects}
          projectFilter={projectFilter}
          platformFilter={platformFilter}
          typeFilter={typeFilter}
          statusFilter={statusFilter}
          onProject={onProject}
          onPlatform={onPlatform}
          onType={onType}
          onStatus={onStatus}
          count={loadingFirst ? null : total}
        />
      </div>

      {/* list */}
      {listQ.isError ? (
        <div style={{ ...card, padding: 48, textAlign: 'center' }}>
          <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>Couldn’t load releases</div>
          <div style={{ fontSize: 13, color: 'var(--color-text-tertiary)', marginBottom: 12 }}>{listQ.error?.message}</div>
          <button style={ghostButton} onClick={() => listQ.refetch()}>Try again</button>
        </div>
      ) : loadingFirst ? (
        <SkeletonList rows={5} height={72} card label="Loading releases" />
      ) : rows.length === 0 ? (
        <div style={{ ...card, padding: 48, textAlign: 'center' }}>
          <div style={{ display: 'inline-flex', marginBottom: 12, color: 'var(--color-text-tertiary)' }}><IconPackage size={30} /></div>
          <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>
            {scopedCount === 0 ? 'No releases yet' : 'No releases match your filters'}
          </div>
          <div style={{ fontSize: 13, color: 'var(--color-text-tertiary)' }}>
            {scopedCount === 0 ? 'Submit your first build to get started.' : 'Try clearing a filter or the search box.'}
          </div>
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, opacity: listQ.isPlaceholderData ? 0.6 : 1, transition: 'opacity .15s' }}>
            {rows.map((r) => (
              <ReleaseCard
                key={r.id}
                release={r}
                project={projectsById[r.projectId]}
                openBugs={openBugCountByRelease[r.id] || 0}
                assignedName={r.assignedQa ? profilesById[r.assignedQa]?.name : null}
                onClick={() => onOpen(r.id, r)}
              />
            ))}
          </div>
          <Pager page={page} pageSize={RELEASES_PAGE_SIZE} total={total} onPage={setPage} busy={listQ.isFetching} noun={total === 1 ? 'release' : 'releases'} />
        </>
      )}
    </div>
  );
}

export function FilterBar({
  projects,
  projectFilter,
  platformFilter,
  typeFilter,
  statusFilter,
  onProject,
  onPlatform,
  onType,
  onStatus,
  count,
}) {
  const s = filterSelect;
  // children join the parent .filter-bar row
  return (
    <div style={{ display: 'contents' }}>
      <select aria-label="Project" style={s} value={projectFilter} onChange={(e) => onProject(e.target.value)}>
        <option value="all">All projects</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <select aria-label="Platform" style={s} value={platformFilter} onChange={(e) => onPlatform(e.target.value)}>
        <option value="all">All platforms</option>
        {RELEASE_PLATFORMS.map((pl) => (
          <option key={pl} value={pl}>
            {pl}
          </option>
        ))}
      </select>
      <select aria-label="Release type" style={s} value={typeFilter} onChange={(e) => onType(e.target.value)}>
        <option value="all">All types</option>
        {RELEASE_TYPE_ORDER.map((t) => (
          <option key={t} value={t}>
            {RELEASE_TYPES[t].label}
          </option>
        ))}
      </select>
      <select aria-label="Status" style={s} value={statusFilter} onChange={(e) => onStatus(e.target.value)}>
        <option value="all">All statuses</option>
        {STATUS_ORDER.map((st) => (
          <option key={st} value={st}>
            {STATUSES[st].label}
          </option>
        ))}
      </select>
      {count != null && (
        <span className="filter-count">
          {count.toLocaleString()} release{count === 1 ? '' : 's'}
        </span>
      )}
    </div>
  );
}

/* ================================================================== */
/* Release card                                                       */
/* ================================================================== */

export function ReleaseCard({ release, project, openBugs, assignedName, onClick }) {
  const [hover, setHover] = useState(false);
  const notesPreview = (release.releaseNotes || '').split('\n')[0].trim();
  return (
    <div
      {...pressable(onClick, `Open build ${formatVersion(release.version)}${project ? ` · ${project.name}` : ''}`)}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
      style={{
        ...card,
        padding: 16,
        cursor: 'pointer',
        borderColor: hover ? 'var(--brand)' : 'var(--color-border-tertiary)',
        transform: hover ? 'translateY(-2px)' : 'none',
        boxShadow: hover ? '0 6px 16px -6px rgba(15,23,42,0.18)' : 'none',
        transition: 'border-color .12s ease, transform .15s ease, box-shadow .15s ease',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <TypeBadge type={release.releaseType} />
        <span className="tnum" style={{ fontSize: 14, fontWeight: 600 }}>
          {formatVersion(release.version)}
        </span>
        <StatusBadge status={release.status} />
        <StatusAge release={release} />
        {project && (
          <span
            style={{
              fontSize: 12,
              fontWeight: 500,
              color: 'var(--color-text-secondary)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <IconFolder size={13} />
            {project.name}
          </span>
        )}
        <span
          style={{
            fontSize: 12,
            fontWeight: 600,
            color: 'var(--color-text-secondary)',
            background: 'var(--color-background-secondary)',
            border: '1px solid var(--color-border-tertiary)',
            padding: '1px 8px',
            borderRadius: 999,
          }}
        >
          {release.platform}
        </span>
        <EnvBadge environment={release.environment} />
        {openBugs > 0 && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <CountBadge count={openBugs} />
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--danger)' }}>
              open bug{openBugs === 1 ? '' : 's'}
            </span>
          </span>
        )}
        <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--color-text-tertiary)' }}>
          {assignedName ? `QA: ${assignedName}` : 'Unassigned'}
        </span>

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
          <Avatar name={release.submittedBy} size={28} />
          <div style={{ lineHeight: 1.2, textAlign: 'right' }}>
            <div style={{ fontSize: 12, fontWeight: 600 }}>{release.submittedBy}</div>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
              {release.submittedByRole} · {release.date}
            </div>
          </div>
        </div>
      </div>

      {/* always exactly one line under the header (QA note, else the release
          notes, else a placeholder) so every build card is the same height */}
      <div
        className="clamp-1"
        title={release.qaNote || notesPreview || undefined}
        style={{ marginTop: 8, fontSize: 12, lineHeight: 1.45, color: notesPreview || release.qaNote ? 'var(--color-text-secondary)' : 'var(--color-text-tertiary)' }}
      >
        {release.qaNote ? (
          <><span style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>QA note: </span>{release.qaNote}</>
        ) : notesPreview || 'No release notes'}
      </div>
    </div>
  );
}

