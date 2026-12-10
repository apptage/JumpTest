/* Project Hub — the member-facing planning layer ABOVE releases. One destination
   per project: Overview (health rollup) · Plan (WBS) · Builds · Team · Bugs.
   It plans and links work but never bypasses the QA gate — submit still picks WBS
   tasks into a release, and WBS-done ≠ release-approved, pass-rate ≠ WBS %.

   Reuses existing building blocks: computeProjectWbsHealth / computeCompositeHealth
   (wbsMetrics), computeReleaseMetrics, WbsPage (Plan), ReleaseHistory (Builds),
   ProjectMembersSection (Team) and filterBugs (Bugs). WBS isn't loaded globally, so
   the hub fetches it per-project the same way the Command Center does. */
import { useState, useEffect, useMemo } from 'react';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import * as api from '@/api.js';
import { card, ghostButton, primaryButton, Avatar, StatusBadge, SeverityBadge, CountBadge, inputStyle, confirmAction, ModalShell } from '@/ui.jsx';
import { SubTabs, DataTable, Pill, StatCard, TONES, SkeletonList, Skeleton } from '@shared/dashboard-kit.jsx';
import { relativeTime, StatusAge, PageHeader, Pager } from '@shared/ui-kit.jsx';
import { ProjectInfoTab } from '@features/project-info';
import { computeProjectWbsHealth, computeCompositeHealth, milestoneLabel, liveBugs } from '@shared/wbsMetrics.js';
import { useProjectHealth } from '@shared/useProjectHealth.js';
import { HEALTH_RULES_TEXT } from '@shared/projectHealth.js';
import { computeReleaseMetrics } from '@shared/releaseMetrics.js';
import { filterBugs } from '@shared/filters.js';
import { isActiveBug, isActiveStatus, isClosedStatus, formatVersion, isCmsProject, hasCms, cmsKindLabel, PROJECT_TYPES, projectTypeLabel, formatDuration, logDurationMs, SEVERITIES } from '@/constants.js';
import { CmsOverview, CmsTasksTab, CmsJourneyTab, useCmsData } from '@features/cms';
import { IconPackage, IconBug, IconTree, IconFolder, IconGlobe, IconSmartphone, IconLayers, IconSearch } from '@/icons.jsx';
import { WbsPage } from '@features/wbs';
import { Breadcrumb } from '@features/dashboard/home/drilldown.jsx';
import { ReleaseHistory } from '@features/analytics/ReleaseHistory.jsx';
import { ProjectMembersSection, ProjectsTab, PROJECTS_FILTERS, EditProjectModal, ManageProjectModal } from '@features/admin';
import { managesProject, canMoveProjectTeam } from '@shared/permissions.js';
import { ProjectTimerStrip, StartWorkButton, WorkPicker, workText, WORK_TYPE_LABEL, canTimeBug, canTimeBuild } from '@features/timer';

function HealthDot({ tone = 'neutral', size = 10 }) {
  const t = TONES[tone] || TONES.neutral;
  return <span style={{ width: size, height: size, borderRadius: 999, background: t.fg, display: 'inline-block', flexShrink: 0 }} />;
}

const panelHead = { fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 700, letterSpacing: 'var(--tracking-tight)' };
const panelSub = { fontSize: 12, color: 'var(--color-text-tertiary)', marginTop: 2 };

/* project type with its icon, for the open project's header */
const TYPE_ICON = { web: IconGlobe, mobile: IconSmartphone, both: IconPackage, cms: IconLayers };
function ProjectTypeTag({ type }) {
  const Ico = TYPE_ICON[type] || IconPackage;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>
      <Ico size={14} />
      {projectTypeLabel(type)}
    </span>
  );
}

/* ---- Overview tab ---- */
function OverviewTab({ project, rel, pbugs, wh, wbsLoading, relLoading = false, relFailed = false, wbsFailed = false, totals, openBugs, critical, active, passRate, health, healthLoading = relLoading, profilesById, onOpenRelease, onTab }) {
  const ms = milestoneLabel(wh.milestoneRisk);
  return (
    <div>
      {/* health banner */}
      <div style={{ ...card, padding: 16, marginBottom: 16, display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <HealthDot tone={health.tone} size={14} />
        <div style={{ flex: 1, minWidth: 180 }}>
          <div style={{ fontSize: 16, fontWeight: 700 }}>{healthLoading ? <Skeleton width={120} height={18} /> : relFailed && !health.reason ? 'Health unavailable' : health.label}</div>
          <div title={HEALTH_RULES_TEXT} style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>{health.reason || 'From open critical / major bugs, deadlines and recent activity'}</div>
        </div>
        <Pill label={ms.label} tone={ms.tone} />
      </div>

      {/* KPI row */}
      <div className="dash-kpis" style={{ marginBottom: 16 }}>
        <StatCard label="Project completion" loading={wbsLoading || relLoading} value={wbsLoading || relLoading ? '…' : relFailed || wbsFailed ? '—' : wh.hasWbs ? `${wh.pct}%` : '—'} foot={relFailed || wbsFailed ? 'Couldn’t load' : wh.hasWbs ? `${wh.completion.done}/${wh.completion.total} incl. bugs` : 'NO WBS YET'} />
        <StatCard label="Open bugs" loading={relLoading} tone={critical ? 'danger' : 'neutral'} value={relLoading ? '…' : relFailed ? '—' : totals.openBugs.toLocaleString()} foot={relFailed ? 'Couldn’t load' : `${critical} critical`} />
        <StatCard label="Builds" loading={relLoading} value={relLoading ? '…' : relFailed ? '—' : totals.builds.toLocaleString()} foot="All time" />
        <StatCard label="Pass rate" loading={relLoading} value={relLoading ? '…' : !relFailed && passRate != null ? `${passRate}%` : '—'} foot="Of QA decisions" />
        <StatCard label="Blocked tasks" loading={wbsLoading} tone={wh.blocked ? 'warning' : 'neutral'} value={wbsLoading ? '…' : wbsFailed ? '—' : (wh.blocked || 0).toLocaleString()} foot="Marked blocked in the WBS" />
      </div>

      <div className="dash-mid">
        {/* active build + WBS by platform */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ ...card, padding: 16 }}>
            <div style={panelHead}>Active build</div>
            {relLoading ? (
              <div style={{ marginTop: 12 }}><SkeletonList rows={2} height={40} /></div>
            ) : active ? (
              <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 16, fontWeight: 700 }}>{formatVersion(active.version)}</span>
                <StatusBadge status={active.status} />
                <StatusAge release={active} />
                <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{active.platform}</span>
                <span style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
                  QA: {active.assignedQa ? profilesById[active.assignedQa]?.name || '—' : 'Unassigned'}
                </span>
                <span style={{ flex: 1 }} />
                <button style={ghostButton} onClick={() => onOpenRelease(active.id)}>Open</button>
              </div>
            ) : (
              <div style={{ marginTop: 12, fontSize: 13, color: 'var(--color-text-tertiary)' }}>No active build — everything is closed or approved.</div>
            )}
          </div>

          <div style={{ ...card, padding: 16 }}>
            <div style={panelHead}>WBS by platform</div>
            <div style={panelSub}>Completion vs milestone target</div>
            {wbsLoading ? (
              <div style={{ marginTop: 16 }}><SkeletonList rows={3} height={40} label="Loading the WBS" /></div>
            ) : !wh.hasWbs ? (
              <div style={{ marginTop: 16, fontSize: 13, color: 'var(--color-text-tertiary)' }}>
                No WBS for this project yet. <button style={{ ...ghostButton, padding: '4px 12px', marginLeft: 8 }} onClick={() => onTab('plan')}>Open Plan</button>
              </div>
            ) : (
              <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 16 }}>
                {wh.byPlatform.map((pl) => {
                  const risk = milestoneLabel(pl.risk);
                  return (
                    <div key={pl.platform}>
                      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 8 }}>
                        <span style={{ fontSize: 13, fontWeight: 500 }}>{pl.platform}</span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          {pl.risk && pl.risk !== 'none' && <Pill label={risk.label} tone={risk.tone} />}
                          <span className="tnum" style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>{pl.pct}%</span>
                        </span>
                      </div>
                      <div style={{ height: 6, borderRadius: 999, background: 'var(--color-background-secondary)', overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: `${Math.max(2, pl.pct)}%`, borderRadius: 999, background: 'var(--brand)' }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* WBS by module */}
        <div style={{ ...card, padding: 16 }}>
          <div style={panelHead}>WBS by module</div>
          <div style={panelSub}>Progress per feature area</div>
          {wbsLoading ? (
            <div style={{ marginTop: 16 }}><SkeletonList rows={2} height={40} /></div>
          ) : !wh.hasWbs || wh.byModule.length === 0 ? (
            <div style={{ marginTop: 16, fontSize: 13, color: 'var(--color-text-tertiary)' }}>No modules yet.</div>
          ) : (
            <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 12, maxHeight: 360, overflowY: 'auto' }}>
              {wh.byModule.map((mod) => (
                <div key={mod.module}>
                  <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 4 }}>
                    <span style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{mod.module}</span>
                    <span className="tnum" style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                      {mod.completed}/{mod.total}{mod.blocked ? ` · ${mod.blocked} blocked` : ''}
                    </span>
                  </div>
                  <div style={{ height: 5, borderRadius: 999, background: 'var(--color-background-secondary)', overflow: 'hidden' }}>
                    <div style={{ height: '100%', width: `${Math.max(3, mod.pct)}%`, borderRadius: 999, background: mod.blocked ? 'var(--danger)' : 'var(--brand)' }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---- Team tab: workload strip + full member manager ---- */
function TeamTab({ project, members, profiles, profilesById, wbsItems, rel, pbugs, hoursByUser = {}, canManage, currentUser, isSubmitting, onAddMember, onUpdateMember, onRemoveMember }) {
  const memberRows = members.map((mem) => {
    const prof = profilesById[mem.userId];
    const assigned = wbsItems.filter((i) => i.assignedTo === mem.userId).length;
    const activeBuilds = rel.filter((r) => r.submittedById === mem.userId && isActiveStatus(r.status)).length;
    const openBugs = pbugs.filter((b) => b.createdById === mem.userId && isActiveBug(b)).length;
    // completed time only — an open timer has no hours yet
    const logged = Number(hoursByUser[mem.userId] || 0);
    return { mem, prof, assigned, activeBuilds, openBugs, logged };
  });
  return (
    <div>
      <div style={{ ...card, padding: 16, marginBottom: 16 }}>
        <div style={panelHead}>Workload on this project</div>
        <div style={panelSub}>{isCmsProject(project) ? 'CMS tasks' : 'WBS tasks'} assigned · active builds · open bugs raised</div>
        {memberRows.length === 0 ? (
          <div style={{ marginTop: 16, fontSize: 13, color: 'var(--color-text-tertiary)' }}>No members yet.</div>
        ) : (
          <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {memberRows.map(({ mem, prof, assigned, activeBuilds, openBugs, logged }) => (
              <div key={mem.id} className="mgr-row" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 8px', borderRadius: 8 }}>
                <Avatar name={prof?.name || '—'} size={28} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{prof?.name || 'Unknown'}</div>
                  <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>{prof?.role || mem.projectRole}{mem.accessType === 'support' ? ' · support' : ''}</div>
                </div>
                <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }} title={isCmsProject(project) ? 'CMS tasks assigned' : 'WBS tasks assigned'}><IconTree size={13} /> {assigned}</span>
                <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }} title="Active builds"><IconPackage size={13} /> {activeBuilds}</span>
                <span style={{ fontSize: 12, color: openBugs ? 'var(--danger)' : 'var(--color-text-secondary)' }} title="Open bugs raised"><IconBug size={13} /> {openBugs}</span>
                <span style={{ fontSize: 12, color: 'var(--color-text-secondary)', minWidth: 40, textAlign: 'right' }} title="Time logged">{logged ? formatDuration(logged) : '—'}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <ProjectMembersSection
        project={project}
        profiles={profiles}
        members={members}
        canManage={canManage}
        currentUser={currentUser}
        isSubmitting={isSubmitting}
        onAddMember={onAddMember}
        onUpdateMember={onUpdateMember}
        onRemoveMember={onRemoveMember}
      />
    </div>
  );
}

/* ---- Bugs tab: project-scoped live bug list ---- */
const BUG_TONE = { open: 'danger', in_progress: 'warning', disputed: 'warning', fixed: 'info', pending_tl: 'info', verified: 'success' };
function BugsTab({ projectId, user, bugs, releaseById, projectsById, onOpenRelease }) {
  const rows = filterBugs(bugs, { project: projectId }, { releaseById, projectById: projectsById });
  const columns = [
    { label: 'Bug', render: (b) => <span style={{ fontWeight: 500 }}>{b.title}</span> },
    { label: 'Severity', render: (b) => <SeverityBadge severity={b.severity} /> },
    { label: 'Status', render: (b) => <Pill label={(b.status || '').replace(/_/g, ' ')} tone={BUG_TONE[b.status] || 'neutral'} /> },
    { label: 'Build', render: (b) => (releaseById[b.releaseId] ? `v${formatVersion(releaseById[b.releaseId].version)}` : '—') },
    { label: 'Reported', render: (b) => b.createdBy || '—', thStyle: { whiteSpace: 'nowrap' } },
    { label: 'Age', render: (b) => <span style={{ color: 'var(--color-text-tertiary)' }}>{relativeTime(new Date(b.createdAt).getTime())}</span> },
    // working on the fix: ▶ starts (or switches) the timer on this bug
    { label: 'Time', render: (b) => (isActiveBug(b) && canTimeBug(user, releaseById[b.releaseId], projectsById[projectId]) ? <StartWorkButton projectId={projectId} work={{ type: 'bug', itemId: b.id, title: b.title }} label="Start fix" /> : null) },
  ];
  return (
    <DataTable
      columns={columns}
      rows={rows}
      rowKey={(b) => b.id}
      searchText={(b) => `${b.title} ${b.createdBy || ''}`}
      searchPlaceholder="Search bugs…"
      onRowClick={(b) => b.releaseId && onOpenRelease(b.releaseId)}
    />
  );
}

/* one time entry: a compact line (time · what · who · when); click it for the details */
const fmtClockMs = (ms) => {
  const t = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(t / 3600)}:${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};
const hhmm = (iso, sec = false) => (iso ? new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', ...(sec ? { second: '2-digit' } : {}) }) : '');
const dayLabel = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : '');

function TimeEntry({ log: l, open, onToggle, title, person, wbsItems, bugs, canRemove, onRemove }) {
  const running = l.status === 'running' || l.status === 'paused';
  const ms = running ? api.elapsedMs(l) : logDurationMs(l);
  const fromTimer = l.source === 'timer' && l.startedAt;
  return (
    <div style={{ borderTop: '1px solid var(--color-border-tertiary)' }}>
      <button
        type="button"
        onClick={onToggle}
        aria-haspopup="dialog"
        className="mgr-row"
        title="See details"
        style={{ all: 'unset', boxSizing: 'border-box', width: '100%', cursor: 'pointer', display: 'grid', gridTemplateColumns: '76px minmax(0,1fr) auto 12px', alignItems: 'center', gap: 12, padding: '8px 6px', borderRadius: 6 }}
      >
        {running ? (
          <span className="tnum" style={{ fontSize: 13, fontWeight: 700, color: l.status === 'running' ? 'var(--success)' : 'var(--warning)' }} title={l.status === 'running' ? 'Timer running' : 'Timer paused'}>
            {fmtClockMs(ms)}
          </span>
        ) : (
          <span className="tnum" style={{ fontSize: 14, fontWeight: 700 }}>{formatDuration(null, { ms })}</span>
        )}
        <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13 }}>
          <span style={{ fontWeight: 600 }}>{title}</span>
          <span style={{ color: 'var(--color-text-tertiary)' }}> · {person}</span>
        </span>
        <span className="tnum" style={{ fontSize: 12, color: 'var(--color-text-tertiary)', whiteSpace: 'nowrap' }}>
          {running ? (l.status === 'running' ? 'Running now' : 'Paused') : <>{dayLabel(l.logDate)}{fromTimer && l.endedAt ? ` · ${hhmm(l.startedAt)}–${hhmm(l.endedAt)}` : ''}</>}
        </span>
        <span aria-hidden="true" style={{ fontSize: 16, lineHeight: 1, color: 'var(--color-text-tertiary)' }}>›</span>
      </button>
      {open && (
        <TimeEntryDetails log={l} ms={ms} running={running} title={title} person={person} wbsItems={wbsItems} bugs={bugs} canRemove={canRemove} onRemove={onRemove} onClose={onToggle} />
      )}
    </div>
  );
}

/* the details of one entry, in a side panel */
function TimeEntryDetails({ log: l, ms, running, title, person, wbsItems, bugs = [], canRemove, onRemove, onClose }) {
  const fromTimer = l.source === 'timer' && l.startedAt;
  // the WBS tasks or bugs this one log covers
  const covered = l.workType === 'bug'
    ? (l.bugIds || []).map((id) => bugs.find((b) => b.id === id)).filter(Boolean).map((b) => ({ id: b.id, title: b.title, sub: SEVERITIES[b.severity]?.label }))
    : l.workType === 'wbs'
    ? l.itemIds.map((id) => wbsItems.find((i) => i.id === id)).filter(Boolean).map((t) => ({ id: t.id, title: t.title, sub: t.module }))
    : [];
  const fact = (label, value) => (
    <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--color-background-secondary)', minWidth: 0 }}>
      <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--color-text-tertiary)' }}>{label}</div>
      <div className="tnum" style={{ fontSize: 13, fontWeight: 600, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{value}</div>
    </div>
  );
  const section = { fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 6 };
  return (
    <ModalShell
      variant="drawer"
      maxWidth={440}
      onClose={onClose}
      title={title}
      subtitle={`${WORK_TYPE_LABEL[l.workType] || 'Work'} · ${person}`}
      footer={!running && canRemove ? (
        <button onClick={onRemove} style={{ ...ghostButton, color: 'var(--danger)' }}>Remove entry</button>
      ) : null}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div>
          <div className="tnum" style={{ fontFamily: 'var(--font-display)', fontSize: 32, fontWeight: 700, lineHeight: 1.1 }}>
            {running ? fmtClockMs(ms) : formatDuration(null, { ms })}
          </div>
          <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginTop: 4 }}>
            {running ? (l.status === 'running' ? 'Running now — stop the timer to save it' : 'Paused — stop the timer to save it')
              : ms >= 60000 ? `${(ms / 3600000).toFixed(2)} hours` : 'Time spent'}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: 8 }}>
          {fact('Date', dayLabel(l.logDate))}
          {fact('From – to', fromTimer ? `${hhmm(l.startedAt)} – ${l.endedAt ? hhmm(l.endedAt) : 'now'}` : '—')}
          {fact('Logged with', l.source === 'timer' ? 'Timer' : 'Added by hand')}
          {fact('Paused', l.pausedMs > 0 ? `${formatDuration(null, { ms: l.pausedMs })} (not counted)` : 'No pauses')}
        </div>

        {covered.length > 1 && (
          <div>
            <div style={section}>
              {covered.length} {l.workType === 'bug' ? 'bugs' : 'tasks'}
              <span style={{ fontWeight: 400, color: 'var(--color-text-tertiary)' }}> · time split evenly</span>
            </div>
            <div style={{ border: '1px solid var(--color-border-tertiary)', borderRadius: 10, maxHeight: 260, overflowY: 'auto' }}>
              {covered.map((t, i) => (
                <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 12px', fontSize: 13, borderTop: i ? '1px solid var(--color-border-tertiary)' : 'none' }}>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {t.title || 'Untitled'}
                    {t.sub && <span style={{ color: 'var(--color-text-tertiary)' }}> · {t.sub}</span>}
                  </span>
                  <span className="tnum" style={{ fontSize: 12, color: 'var(--color-text-secondary)', flexShrink: 0 }}>{formatDuration(null, { ms: ms / covered.length })}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div>
          <div style={section}>Note</div>
          <div style={{ fontSize: 13, whiteSpace: 'pre-wrap', color: l.note ? 'inherit' : 'var(--color-text-tertiary)' }}>{l.note || 'No note added.'}</div>
        </div>
      </div>
    </ModalShell>
  );
}

/* ---- Time tab: log hours + per-member rollup (requires fixes21.sql) ---- */
/* logs: the entries on this page. totals: { total, byUser } for the whole project
   (completed time only). pager: { page, pageSize, total, onPage, busy }. */
function TimeTab({ project, projectId, user, wbsItems, bugs = [], logs, totals, pager, loading, profilesById, canManage, onReload, showToast }) {
  const today = new Date().toISOString().slice(0, 10);
  const [hours, setHours] = useState('');
  const [date, setDate] = useState(today);
  const [work, setWork] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState(null);

  // what an entry was spent on: the snapshot title, or the live WBS title for
  // entries logged before work types existed
  const itemLabel = (l) => {
    if (l.workTitle || l.workType !== 'wbs') return workText(l);
    const it = wbsItems.find((i) => i.id === l.wbsItemId);
    return it ? (it.title || it.module || 'Task') : workText(l);
  };

  // Totals count COMPLETED rows only — a running/paused timer has hours = null
  // (the DB writes hours on Stop), so it must not enter the sums.
  const total = Number(totals?.total || 0);
  const byUser = totals?.byUser || {};
  const memberRollup = Object.entries(byUser)
    .map(([uid, h]) => ({ uid, h, name: profilesById[uid]?.name || 'Unknown' }))
    .sort((a, b) => b.h - a.h);

  async function submit() {
    const h = Number(hours);
    if (!h || h <= 0) { showToast?.('Enter hours greater than 0.', 'error'); return; }
    if (h > 24) { showToast?.('A single entry can’t exceed 24 hours.', 'error'); return; }
    if (!work) { showToast?.('Choose what you worked on.', 'error'); return; }
    if (work.type === 'other' && !note.trim()) { showToast?.('Add a short note on what you worked on.', 'error'); return; }
    setBusy(true);
    try {
      await api.createTimeLog({ projectId, work, hours: h, logDate: date, note: note.trim(), userId: user.id });
      setHours(''); setNote(''); setWork(null);
      showToast?.('Time logged');
      await onReload();
    } catch (e) {
      showToast?.(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }
  async function remove(id) {
    const ok = await confirmAction({ message: 'Remove this time entry? Its time comes off the totals.', confirmLabel: 'Remove', danger: true });
    if (!ok) return;
    try { await api.deleteTimeLog(id); setOpenId(null); await onReload(); }
    catch (e) { showToast?.(e.message, 'error'); }
  }

  const fieldLabel = { fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 4, display: 'block' };

  return (
    <div className="dash-mid">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <ProjectTimerStrip projectId={projectId} />
        <div style={{ ...card, padding: 16 }}>
          <div style={panelHead}>Log time</div>
          <div style={panelSub}>Forgot to run the timer? Add the hours by hand against the task, bug or build you worked on.</div>
          <div style={{ marginTop: 16, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: 12 }}>
            <div>
              <label style={fieldLabel}>Hours</label>
              <input style={inputStyle} type="number" min="0" step="0.25" value={hours} placeholder="e.g. 2.5" onChange={(e) => setHours(e.target.value)} />
            </div>
            <div>
              <label style={fieldLabel}>Date</label>
              <input style={inputStyle} type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={fieldLabel} htmlFor="log-time-work">What did you work on?</label>
              <WorkPicker id="log-time-work" project={project} user={user} value={work} onChange={setWork} />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={fieldLabel}>{work?.type === 'other' ? 'Note (required)' : 'Note (optional)'}</label>
              <input style={inputStyle} value={note} placeholder="What did you work on?" onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
          <button style={{ ...primaryButton(busy), marginTop: 16 }} disabled={busy} onClick={submit}>{busy ? 'Logging…' : 'Log time'}</button>
        </div>

        <div style={{ ...card, padding: 16 }}>
          <div style={panelHead}>Entries</div>
          {loading ? (
            <div style={{ marginTop: 12 }}><SkeletonList rows={2} height={36} /></div>
          ) : logs.length === 0 ? (
            <div style={{ marginTop: 12, fontSize: 13, color: 'var(--color-text-tertiary)' }}>No time logged yet. Start the timer or log your first entry above.</div>
          ) : (
            <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column' }}>
              {logs.map((l) => (
                <TimeEntry
                  key={l.id}
                  log={l}
                  open={openId === l.id}
                  onToggle={() => setOpenId((v) => (v === l.id ? null : l.id))}
                  title={itemLabel(l)}
                  person={profilesById[l.userId]?.name || 'Unknown'}
                  wbsItems={wbsItems}
                  bugs={bugs}
                  canRemove={l.userId === user.id || canManage}
                  onRemove={() => remove(l.id)}
                />
              ))}
            </div>
          )}
          {!loading && pager && <Pager {...pager} noun={pager.total === 1 ? 'entry' : 'entries'} />}
        </div>
      </div>

      <div style={{ ...card, padding: 16 }}>
        <div style={panelHead}>Totals</div>
        <div style={panelSub}>Time logged on this project</div>
        <div className="tnum" style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 700, marginTop: 12 }}>{formatDuration(total)}</div>
        <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {memberRollup.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--color-text-tertiary)' }}>No contributors yet.</div>
          ) : memberRollup.map((r) => (
            <div key={r.uid} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <Avatar name={r.name} size={26} />
              <span style={{ flex: 1, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
              <span className="tnum" style={{ fontSize: 13, fontWeight: 700 }}>{formatDuration(r.h)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ================================================================== */
/* ProjectHub — picker + per-project tabbed workspace                  */
/* ================================================================== */
export function ProjectHub({
  user, projects, releases, bugs, profiles, projectMembers,
  projectsById, profilesById, releaseById, canManage, canCreate = canManage, canDelete = false, isSubmitting,
  showToast, onOpenRelease, onSubmit, onAddMember, onUpdateMember, onRemoveMember,
  projectId = null, onSelectProject, onProjectsChanged, teams = [], legacyLists = false,
  // the open tab lives in the address (/projecthub/<id>/<tab>) when these are given
  tab: routeTab = null, sub = null, onTab = null, onOpenTab = null,
  // the project list (the former Manage Projects page)
  isAdmin = false, myTeamId = null, teamsById = {}, checklistItems = [], brands = [], createSignal = 0,
  onCreateProject, onUpdateProject, onDeleteProject, onAddChecklistItem, onDeleteChecklistItem,
  // the drill-down above a project: Company › Team › Project (when given)
  onOpenCompany = null, onOpenTeam = null,
}) {
  // kept here so the search, filters and page survive opening a project and coming back
  const [pickerFilters, setPickerFilters] = useState(PROJECTS_FILTERS);
  // Selection is controlled by the parent so other pages (e.g. Command Center)
  // can deep-link straight to a project. Falls back to local state if no
  // controller is wired.
  const [localSel, setLocalSel] = useState(null);
  const selId = onSelectProject ? projectId : localSel;
  // the open project's own releases and bugs, nothing else
  const projRelQ = useQuery({
    queryKey: ['releases', 'project', selId],
    queryFn: () => api.fetchProjectReleases(selId),
    enabled: !!selId,
  });
  const projBugsQ = useQuery({
    queryKey: ['bugs', 'project', selId],
    queryFn: () => api.fetchProjectBugs(selId),
    enabled: !!selId,
  });
  // the same server-side totals the project cards show (builds, open/resolved
  // bugs), so the card and this page can't disagree. null = RPC not deployed.
  const summaryQ = useQuery({
    queryKey: ['releases', 'projectSummaries', selId || ''],
    queryFn: () => api.fetchProjectSummaries([selId]),
    enabled: !!selId,
    staleTime: 0,
  });
  // the one health rule (same as the project cards and dashboards)
  const healthQ = useProjectHealth(selId ? [selId] : null);
  const setSel = onSelectProject || setLocalSel;
  const [localTab, setLocalTab] = useState('overview');
  const tab = onTab ? routeTab || 'overview' : localTab;
  const setTab = onTab || setLocalTab;
  const [wbs, setWbs] = useState({ items: [], targets: [], loading: false, error: null });
  const [wbsReload, setWbsReload] = useState(0);
  const [timeLogs, setTimeLogs] = useState({ list: [], loading: false });

  const project = selId ? projectsById[selId] : null;
  // manager rights on the open project: Admin, the team's Team Lead, or its Project Manager
  const managesThis = !!project && canManage && managesProject(user, project);
  // isCms: CMS only (no WBS, no builds). withCms: has a CMS part, alone or next to Web / Mobile
  const isCms = isCmsProject(project);
  const withCms = !!project && hasCms(project);
  const cms = useCmsData(withCms ? selId : null);

  useEffect(() => {
    if (!selId || isCms) { setWbs({ items: [], targets: [], loading: false, error: null }); return; }
    let cancelled = false;
    setWbs((w) => ({ ...w, loading: true, error: null }));
    Promise.all([
      api.fetchWbsItemsForProjects([selId]),
      api.fetchWbsPlatformTargetsForProjects([selId]),
    ])
      .then(([items, targets]) => { if (!cancelled) setWbs({ items, targets, loading: false, error: null }); })
      .catch((e) => { if (!cancelled) setWbs({ items: [], targets: [], loading: false, error: e }); });
    return () => { cancelled = true; };
  }, [selId, isCms, wbsReload]);

  // time: totals from the database (project_time_totals) and one page of
  // entries; until that migration is applied, every entry is loaded as before
  const qc = useQueryClient();
  const TIME_PAGE = 20;
  const [timePage, setTimePage] = useState(0);
  useEffect(() => { setTimePage(0); }, [selId]);
  const wantsTime = !!selId && (tab === 'time' || tab === 'team');
  const timeTotalsQ = useQuery({ queryKey: ['timeTotals', selId], queryFn: () => api.fetchProjectTimeTotals(selId), enabled: wantsTime });
  const timeLegacy = timeTotalsQ.data === null;
  const timePageQ = useQuery({
    queryKey: ['timeLogs', selId, timePage],
    queryFn: () => api.fetchTimeLogsPage(selId, { offset: timePage * TIME_PAGE, limit: TIME_PAGE }),
    enabled: !!selId && tab === 'time' && !!timeTotalsQ.data,
    placeholderData: keepPreviousData,
  });
  useEffect(() => {
    if (!selId || !timeLegacy) { setTimeLogs({ list: [], loading: false }); return; }
    let cancelled = false;
    setTimeLogs((t) => ({ ...t, loading: true }));
    api.fetchTimeLogsForProject(selId)
      .then((list) => { if (!cancelled) setTimeLogs({ list, loading: false }); })
      .catch(() => { if (!cancelled) setTimeLogs({ list: [], loading: false }); });
    return () => { cancelled = true; };
  }, [selId, timeLegacy]);
  const legacyTotals = useMemo(() => {
    const byUser = {};
    let total = 0;
    timeLogs.list.filter((l) => l.status === 'completed' && l.hours != null).forEach((l) => { total += l.hours; byUser[l.userId] = (byUser[l.userId] || 0) + l.hours; });
    return { total, byUser };
  }, [timeLogs.list]);
  const timeTotals = timeLegacy ? legacyTotals : timeTotalsQ.data || null;
  const timeRows = timeLegacy ? timeLogs.list.slice(timePage * TIME_PAGE, (timePage + 1) * TIME_PAGE) : timePageQ.data?.rows || [];
  const timeCount = timeLegacy ? timeLogs.list.length : timePageQ.data?.total || 0;
  const timeLoading = timeLegacy ? timeLogs.loading : timeTotalsQ.isPending || timePageQ.isPending;

  const reloadTime = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['timeTotals', selId] }),
      qc.invalidateQueries({ queryKey: ['timeLogs', selId] }),
    ]);
    if (timeLegacy) await api.fetchTimeLogsForProject(selId).then((list) => setTimeLogs({ list, loading: false })).catch(() => {});
  };

  if (!project) {
    return (
      <div className="anim-in" style={{ maxWidth: 1460, margin: '0 auto' }}>
        <PageHeader
          title="Projects"
          icon={<IconFolder size={18} />}
          subtitle={canManage ? 'Open a project to plan work and track builds, or create and manage projects, QA checklists and members.' : 'Open a project to plan work, track builds, and see its health in one place.'}
        />
        <ProjectsTab
          isAdmin={isAdmin}
          canManage={canManage}
          canCreate={canCreate}
          canDelete={canDelete}
          user={user}
          myTeamId={myTeamId}
          teams={teams}
          teamsById={teamsById}
          projects={projects}
          releases={legacyLists ? releases : undefined}
          bugs={legacyLists ? bugs : undefined}
          checklistItems={checklistItems}
          brands={brands}
          profiles={profiles}
          projectMembers={projectMembers}
          isSubmitting={isSubmitting}
          filters={pickerFilters}
          onFilters={setPickerFilters}
          createSignal={createSignal}
          onOpen={(id) => (onOpenTab ? onOpenTab(id, 'overview') : (setSel(id), setTab('overview')))}
          onSettings={onOpenTab ? (id) => onOpenTab(id, 'settings') : null}
          onCreateProject={onCreateProject}
          onUpdateProject={onUpdateProject}
          onDeleteProject={onDeleteProject}
          onAddChecklistItem={onAddChecklistItem}
          onDeleteChecklistItem={onDeleteChecklistItem}
          onAddMember={onAddMember}
          onUpdateMember={onUpdateMember}
          onRemoveMember={onRemoveMember}
        />
      </div>
    );
  }

  // ---- per-project rollup (mirrors Command Center projRows) ----
  const nowMs = Date.now();
  // A failed load must never read as "0 bugs / 95% done": every number that
  // depends on it shows "—" and a banner says what didn't load.
  const loadFailed = [
    projRelQ.isError && 'builds',
    projBugsQ.isError && 'bugs',
    wbs.error && 'the WBS',
  ].filter(Boolean);
  const relLoading = projRelQ.isPending || projBugsQ.isPending;
  const relFailed = projRelQ.isError || projBugsQ.isError;
  const retryLoad = () => {
    if (projRelQ.isError) projRelQ.refetch();
    if (projBugsQ.isError) projBugsQ.refetch();
    if (wbs.error) setWbsReload((n) => n + 1);
    summaryQ.refetch();
  };
  const rel = projRelQ.data || [];
  const pbugs = projBugsQ.data || [];
  const projReleaseById = Object.fromEntries(rel.map((r) => [r.id, r]));
  const wh = computeProjectWbsHealth(wbs.items, wbs.targets, nowMs, liveBugs(pbugs, projReleaseById));
  const openBugs = pbugs.filter(isActiveBug);
  // headline totals: the server summary (same as the project card) when it's
  // available, else counted from the lists just loaded — the same definitions
  const summary = summaryQ.data?.[selId] || null;
  const totals = {
    builds: summary ? summary.builds : rel.length,
    openBugs: summary ? summary.openBugs : openBugs.length,
  };
  const critical = openBugs.filter((b) => b.severity === 'critical').length;
  const active = rel.find((r) => !isClosedStatus(r.status)) || null;
  const m = computeReleaseMetrics(rel, pbugs, { releaseById: projReleaseById });
  const passRate = m.decided ? m.passRate : null;
  // the one rule; the old composite only until the database function is applied
  const health = healthQ.byId[selId]
    || { ...computeCompositeHealth({ wbsPct: wh.hasWbs ? wh.pct : null, openBugs: openBugs.length, critical, passRate, milestoneRisk: wh.milestoneRisk }), reason: null };
  const healthLoading = relLoading || healthQ.loading;
  const members = projectMembers.filter((mm) => mm.projectId === selId);

  const openCmsTasks = cms.tasks.filter((t) => t.status !== 'done').length;
  // CMS work is assigned to the project's members, or its team when it has none
  const memberIds = new Set(members.map((mm) => mm.userId));
  // on a shared project the CMS team works on the CMS part alongside the members
  const cmsTeamId = withCms && !isCms ? project.cmsTeamId : null;
  const assignees = profiles
    .filter((p) => (memberIds.size
      ? memberIds.has(p.id) || (!!cmsTeamId && p.teamId === cmsTeamId)
      : !!p.teamId && (p.teamId === project.teamId || p.teamId === cmsTeamId)))
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const canEditCms = user.role !== 'Manager';

  const tabs = isCms ? [
    ['overview', 'Overview'],
    ['tasks', `Tasks${openCmsTasks ? ` (${openCmsTasks})` : ''}`],
    ['journey', 'Journey'],
    ['info', 'Project info'],
  ] : [
    ['overview', 'Overview'],
    ['info', 'Project info'],
    ['plan', 'Plan (WBS)'],
    ...(withCms ? [
      ['tasks', `CMS tasks${openCmsTasks ? ` (${openCmsTasks})` : ''}`],
      ['journey', 'CMS journey'],
    ] : []),
    ['builds', 'Builds'],
    ['time', 'Time'],
    ['team', `Team${members.length ? ` (${members.length})` : ''}`],
    ['bugs', `Bugs${!relFailed && totals.openBugs ? ` (${totals.openBugs})` : ''}`],
  ];
  // details, parts, checklist, members, client link and merge: one page for the project's managers
  if (managesThis) tabs.push(['settings', 'Settings']);
  // a tab this project doesn't have (e.g. an old link) shows the overview
  const activeTab = tabs.some(([k]) => k === tab) ? tab : 'overview';

  return (
    <div className="anim-in" style={{ maxWidth: 1460, margin: '0 auto' }}>
      {/* breadcrumb + header */}
      {(() => {
        const team = teams.find((t) => t.id === project.teamId) || teams.find((t) => t.id === project.cmsTeamId);
        if (!onOpenCompany && !onOpenTeam) {
          return <button style={{ ...ghostButton, padding: '4px 12px', marginBottom: 16 }} onClick={() => setSel(null)}>← All projects</button>;
        }
        const crumbs = [
          onOpenCompany && { label: 'Company', onClick: onOpenCompany },
          team && { label: team.name, onClick: onOpenTeam ? () => onOpenTeam(team.id) : null },
          !team && onOpenCompany && { label: 'No team', onClick: onOpenTeam ? () => onOpenTeam('none') : null },
          { label: project.name },
        ].filter(Boolean);
        return <div style={{ marginBottom: 16 }}><Breadcrumb items={crumbs} /></div>;
      })()}
      <PageHeader
        icon={<IconPackage size={18} />}
        title={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          {project.name}
          {isCms ? <Pill label={`CMS · ${cmsKindLabel(project.cmsKind)}`} tone="info" /> : <>
            {project.type && <ProjectTypeTag type={project.type} />}
            {withCms && <Pill label={`CMS · ${cmsKindLabel(project.cmsKind)}`} tone="info" />}
          </>}
        </span>}
        subtitle={isCms ? 'Website work, tracked as tasks and a development journey (no WBS)' : <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          {healthLoading ? <Skeleton width={96} height={12} /> : relFailed && !healthQ.byId[selId] ? <span style={{ color: 'var(--color-text-tertiary)' }}>Health unavailable</span> : <span title={health.reason || undefined} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><HealthDot tone={health.tone} />{health.label}</span>}
        </span>}
        actions={<button style={{ ...primaryButton(false) }} onClick={onSubmit}>Submit release</button>}
      />

      <SubTabs tabs={tabs} active={activeTab} onChange={setTab} />

      {loadFailed.length > 0 && (
        <div role="alert" style={{ ...card, padding: '12px 16px', marginBottom: 16, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', borderColor: 'var(--danger)', color: 'var(--danger)' }}>
          <span style={{ flex: 1, minWidth: 200, fontSize: 13 }}>
            Couldn’t load {loadFailed.join(' and ')} for this project, so the numbers that depend on {loadFailed.length === 1 ? 'it' : 'them'} are hidden rather than shown as zero.
          </span>
          <button style={ghostButton} onClick={retryLoad}>Retry</button>
        </div>
      )}

      {isCms && activeTab === 'overview' && (
        <CmsOverview project={project} tasks={cms.tasks} stages={cms.stages} loading={cms.loading} missing={cms.missing} profilesById={profilesById} onTab={setTab} />
      )}
      {withCms && activeTab === 'tasks' && (
        <CmsTasksTab
          project={project} user={user} tasks={cms.tasks} missing={cms.missing} assignees={assignees} profilesById={profilesById}
          canEdit={canEditCms} canManage={managesThis} onReload={cms.reload} showToast={showToast}
        />
      )}
      {withCms && activeTab === 'journey' && (
        <CmsJourneyTab
          project={project} stages={cms.stages} missing={cms.missing} assignees={assignees} profilesById={profilesById}
          canEdit={canEditCms} onReload={cms.reload} showToast={showToast}
        />
      )}
      {!isCms && activeTab === 'overview' && (
        <OverviewTab
          project={project} rel={rel} pbugs={pbugs} wh={wh} wbsLoading={wbs.loading} relLoading={relLoading}
          relFailed={relFailed} wbsFailed={!!wbs.error} totals={totals}
          openBugs={openBugs} critical={critical} active={active} passRate={passRate}
          health={health} healthLoading={healthLoading} profilesById={profilesById} onOpenRelease={onOpenRelease} onTab={setTab}
        />
      )}
      {activeTab === 'info' && (
        <ProjectInfoTab
          project={project}
          user={user}
          isMember={members.some((mm) => mm.userId === user.id)}
          showToast={showToast}
        />
      )}
      {!isCms && activeTab === 'plan' && (
        <WbsPage
          user={user} projects={[project]} releases={rel} bugs={pbugs} profiles={profiles} showToast={showToast} onProjectsChanged={onProjectsChanged}
          sub={sub} onSub={onOpenTab ? (x) => (x ? onOpenTab(selId, 'plan', x) : onTab('plan')) : null}
        />
      )}
      {activeTab === 'builds' && (
        relLoading ? (
          <SkeletonList rows={4} height={64} card label="Loading builds" />
        ) : relFailed ? null : rel.length === 0 ? (
          <div style={{ ...card, padding: 48, textAlign: 'center', color: 'var(--color-text-tertiary)' }}>No builds submitted for this project yet.</div>
        ) : (
          <ReleaseHistory
            releases={rel} projectsById={projectsById} profilesById={profilesById} onRowClick={(r) => onOpenRelease(r.id)}
            // a build in QA: ▶ times the testing
            renderAction={(r) => (['qa_pending', 'qa_in_progress'].includes(r.status) && canTimeBuild(user, r, project)
              ? <StartWorkButton projectId={selId} work={{ type: 'qa', itemId: r.id, title: `Testing ${r.component ? `${r.component} ` : ''}${formatVersion(r.version) || r.version || ''}`.trim() }} label="Start testing" />
              : null)}
          />
        )
      )}
      {activeTab === 'time' && (
        <TimeTab
          project={project}
          projectId={selId} user={user} wbsItems={wbs.items} bugs={pbugs} logs={timeRows} totals={timeTotals} loading={timeLoading}
          pager={{ page: timePage, pageSize: TIME_PAGE, total: timeCount, onPage: setTimePage, busy: timePageQ.isFetching }}
          profilesById={profilesById} canManage={managesThis} onReload={reloadTime} showToast={showToast}
        />
      )}
      {activeTab === 'team' && (
        <TeamTab
          project={project} members={members} profiles={profiles} profilesById={profilesById}
          wbsItems={isCms ? cms.tasks : wbs.items} rel={rel} pbugs={pbugs} hoursByUser={timeTotals?.byUser || {}} canManage={managesThis} currentUser={user}
          isSubmitting={isSubmitting} onAddMember={onAddMember} onUpdateMember={onUpdateMember} onRemoveMember={onRemoveMember}
        />
      )}
      {activeTab === 'bugs' && (
        relLoading ? <SkeletonList rows={4} height={64} card label="Loading bugs" />
          : relFailed ? null
          : <BugsTab projectId={selId} user={user} bugs={pbugs} releaseById={projReleaseById} projectsById={projectsById} onOpenRelease={onOpenRelease} />
      )}
      {activeTab === 'settings' && managesThis && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 760 }}>
          <EditProjectModal
            key={`edit-${project.id}`}
            variant="section"
            project={project}
            isAdmin={isAdmin}
            allProjects={projects}
            canMoveTeam={isAdmin || canMoveProjectTeam(user)}
            teams={teams}
            brands={brands}
            isSubmitting={isSubmitting}
            onUpdate={onUpdateProject}
            onClose={() => setTab('overview')}
          />
          <ManageProjectModal
            variant="section"
            project={project}
            isAdmin={isAdmin}
            user={user}
            items={checklistItems.filter((c) => c.projectId === project.id)}
            profiles={profiles}
            members={projectMembers.filter((m) => m.projectId === project.id)}
            isSubmitting={isSubmitting}
            onAddItem={(label, pos) => onAddChecklistItem(project.id, label, pos)}
            onDeleteItem={onDeleteChecklistItem}
            onAddMember={onAddMember}
            onUpdateMember={onUpdateMember}
            onRemoveMember={onRemoveMember}
            onClose={() => setTab('overview')}
          />
          {canDelete && onDeleteProject && (
            <section aria-labelledby="delete-project-h" style={{ ...card, padding: 16, border: '1px solid color-mix(in srgb, var(--danger) 35%, transparent)', display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 320px', minWidth: 0 }}>
                <div id="delete-project-h" style={{ fontSize: 14, fontWeight: 600, color: 'var(--danger)' }}>Delete project</div>
                <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginTop: 4, lineHeight: 1.5 }}>
                  Removes the WBS plan, logged time, QA checklist, members, project info and CMS tasks. Builds and bugs stay, without a project. This can't be undone.
                </div>
              </div>
              <button
                style={{ ...ghostButton, color: 'var(--danger)', borderColor: 'color-mix(in srgb, var(--danger) 45%, transparent)' }}
                disabled={isSubmitting}
                onClick={async () => { if (await onDeleteProject(project.id)) setSel(null); }}
              >
                Delete project…
              </button>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
