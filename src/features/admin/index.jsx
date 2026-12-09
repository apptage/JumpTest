/* Admin feature — Users / Teams / Projects management (+ project members,
   client links). Moved verbatim out of ReleaseTracker.jsx (Phase 0). */
import { useState, useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@/api.js';
import { useMetricsData } from '@shared/useMetricsData.js';
import { card, inputStyle, labelStyle, ghostButton, primaryButton, Avatar, ModalShell, confirmAction } from '@/ui.jsx';
import { Field, Pager, filterSelect, filterInput, ActionMenu, onTabListKeyDown } from '@shared/ui-kit.jsx';
import { StatSmall, Pill, passColor, SkeletonCards, SkeletonList, Skeleton } from '@shared/dashboard-kit.jsx';
import { computeProjectSummaries, computeUserSummaries, projectSummaryFromCounts } from '@shared/releaseMetrics.js';
import { computeProjectWbsHealth, liveBugs } from '@shared/wbsMetrics.js';
import { useProjectHealth } from '@shared/useProjectHealth.js';
import { HEALTH_RULES_TEXT } from '@shared/projectHealth.js';
import {
  ALLOWED_EMAIL_DOMAIN,
  ROLES,
  STATUSES,
  TEAM_ASSIGNABLE_ROLES,
  formatVersion,
  projectTypeLabel,
  emailDomainOk,
  CMS_KINDS,
  CMS_KIND_ORDER,
  cmsKindLabel, tint,
  PROJECT_PARTS, PROJECT_PART_LABELS, projectParts, partsLabel, typeFromParts, hasCms, hasWbs, isCmsProject, projectInTeam, formatDuration } from '@/constants.js';
import { managesProject, PM_ROLE, canMoveProjectTeam, canDeleteProjects, canDeleteProject, canEditUserDetails } from '@shared/permissions.js';
import { IconGlobe, IconPlus, IconSmartphone, IconLayers, IconSearch } from '@/icons.jsx';

/* the CMS kind picker shown next to Type when the project is a CMS project */
function CmsKindSelect({ value, onChange }) {
  return (
    <select style={inputStyle} value={value || 'website'} onChange={(e) => onChange(e.target.value)}>
      {CMS_KIND_ORDER.map((k) => (
        <option key={k} value={k}>
          {CMS_KINDS[k].label}
        </option>
      ))}
    </select>
  );
}

/* Which parts a project has: Web, Mobile and/or CMS (at least one). */
function PartsPicker({ value, onChange, idPrefix = 'parts' }) {
  const toggle = (k) => {
    const next = value.includes(k) ? value.filter((x) => x !== k) : [...value, k];
    if (next.length) onChange(PROJECT_PARTS.filter((x) => next.includes(x)));
  };
  return (
    <div role="group" aria-label="Project parts" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', minHeight: 40, alignItems: 'center' }}>
      {PROJECT_PARTS.map((k) => (
        <label key={k} htmlFor={`${idPrefix}-${k}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer', padding: '6px 10px', borderRadius: 8, border: '1px solid var(--color-border-primary)', background: value.includes(k) ? 'var(--accent-soft)' : 'transparent' }}>
          <input id={`${idPrefix}-${k}`} type="checkbox" checked={value.includes(k)} onChange={() => toggle(k)} />
          {PROJECT_PART_LABELS[k]}
        </label>
      ))}
    </div>
  );
}
/* the team that usually does CMS work: a team named "CMS", else none */
const defaultCmsTeam = (teams) => (teams || []).find((t) => /\bcms\b/i.test(t.name || ''))?.id || '';
/* what to save for a project's parts */
function partsPatch(parts, cmsKind, cmsTeam) {
  const withCms = parts.includes('cms');
  return {
    components: parts,
    type: typeFromParts(parts),
    platform: partsLabel(parts),
    ...(withCms ? { cms_kind: cmsKind || 'website' } : {}),
    // a CMS-only project's own team does its CMS work; on a shared project the CMS team is chosen
    ...(withCms && parts.length > 1 ? { cms_team_id: cmsTeam || null } : {}),
  };
}

function AdminPanel({
  currentUser,
  isAdmin,
  myTeamId,
  teams,
  profiles,
  projects,
  releases,
  checklistItems,
  isSubmitting,
  showToast,
  onCreateTeam,
  onDeleteTeam,
  onUpdateMember,
  onCreateUser,
  onCreateProject,
  onUpdateProject,
  onDeleteProject,
  onAddChecklistItem,
  onDeleteChecklistItem,
  refetchProfiles,
  onClose,
}) {
  const [tab, setTab] = useState(isAdmin ? 'teams' : 'projects');

  const visibleProjects = isAdmin
    ? projects
    : projects.filter((p) => projectInTeam(p, myTeamId));
  const visibleProfiles = isAdmin
    ? profiles
    : profiles.filter((p) => p.teamId === myTeamId);
  const teamsById = {};
  teams.forEach((t) => (teamsById[t.id] = t));

  const tabBtn = (key, label) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === key}
      tabIndex={tab === key ? 0 : -1}
      onClick={() => setTab(key)}
      style={{
        padding: '8px 12px',
        fontSize: 13,
        fontWeight: tab === key ? 600 : 500,
        cursor: 'pointer',
        background: 'none',
        border: 'none',
        fontFamily: 'inherit',
        marginBottom: -1,
        color: tab === key ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
        borderBottom: `2px solid ${tab === key ? 'var(--brand)' : 'transparent'}`,
      }}
    >
      {label}
    </button>
  );

  return (
    <ModalShell onClose={onClose} title={isAdmin ? 'Manage' : 'Manage team'} maxWidth={680}>
      <div
        role="tablist"
        onKeyDown={onTabListKeyDown}
        style={{
          display: 'flex',
          gap: 4,
          marginBottom: 16,
          borderBottom: '0.5px solid var(--color-border-primary)',
        }}
      >
        {isAdmin && tabBtn('teams', 'Teams')}
        {tabBtn('users', isAdmin ? 'Users' : 'Team members')}
        {tabBtn('projects', 'Projects & Checklists')}
      </div>

      {tab === 'teams' && isAdmin && (
        <TeamsTab
          teams={teams}
          profiles={profiles}
          projects={projects}
          isSubmitting={isSubmitting}
          onCreateTeam={onCreateTeam}
          onDeleteTeam={onDeleteTeam}
        />
      )}

      {tab === 'users' && (
        <UsersTab
          currentUser={currentUser}
          isAdmin={isAdmin}
          myTeamId={myTeamId}
          profiles={visibleProfiles}
          teams={teams}
          teamsById={teamsById}
          isSubmitting={isSubmitting}
          showToast={showToast}
          onUpdateMember={onUpdateMember}
          onCreateUser={onCreateUser}
          refetchProfiles={refetchProfiles}
        />
      )}

      {tab === 'projects' && (
        <ProjectsTab
          isAdmin={isAdmin}
          myTeamId={myTeamId}
          teams={teams}
          teamsById={teamsById}
          projects={visibleProjects}
          releases={releases}
          checklistItems={checklistItems}
          isSubmitting={isSubmitting}
          onCreateProject={onCreateProject}
          onUpdateProject={onUpdateProject}
          onDeleteProject={onDeleteProject}
          onAddChecklistItem={onAddChecklistItem}
          onDeleteChecklistItem={onDeleteChecklistItem}
        />
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
        <button style={ghostButton} onClick={onClose}>
          Close
        </button>
      </div>
    </ModalShell>
  );
}

export function TeamsTab({ teams, profiles, projects, isSubmitting, onCreateTeam, onDeleteTeam }) {
  const [name, setName] = useState('');
  const members = (id) => profiles.filter((p) => p.teamId === id);
  const leadOf = (id) => members(id).find((p) => p.role === 'Team Lead');
  const projCount = (id) => projects.filter((p) => p.teamId === id).length;
  // active / not active: the one project health rule (Not active = no activity for 30 days)
  const teamProjects = projects.filter((p) => p.teamId);
  const healthQ = useProjectHealth(useMemo(() => teamProjects.map((p) => p.id), [projects])); // eslint-disable-line react-hooks/exhaustive-deps
  const known = !healthQ.loading && Object.keys(healthQ.byId).length > 0;
  const activeOf = (list) => list.filter((p) => healthQ.byId[p.id] && healthQ.byId[p.id].key !== 'idle').length;
  const notActiveOf = (list) => list.filter((p) => healthQ.byId[p.id]?.key === 'idle').length;
  function add() {
    if (!name.trim()) return;
    onCreateTeam(name.trim());
    setName('');
  }
  const noLeadCount = teams.filter((t) => !leadOf(t.id)).length;
  return (
    <div>
      {/* KPI header — house hierarchy */}
      <div className="stat-row" style={{ marginBottom: 16 }}>
        <StatSmall label="Teams" value={teams.length} />
        <StatSmall label="People assigned" value={profiles.filter((p) => p.teamId).length} />
        <StatSmall label="Projects" value={teamProjects.length} />
        <StatSmall label="Active projects" value={known ? activeOf(teamProjects) : '…'} color="var(--success)" />
        <StatSmall label="Not active" value={known ? notActiveOf(teamProjects) : '…'} />
        <StatSmall
          label="Without a lead"
          value={noLeadCount}
          color={noLeadCount ? 'var(--danger)' : 'var(--success)'}
        />
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <input aria-label="New team name"
          style={{ ...inputStyle, flex: 1 }}
          value={name}
          placeholder="New team name (e.g. Team B)"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
        />
        <button style={primaryButton(!name.trim() || isSubmitting)} disabled={!name.trim() || isSubmitting} onClick={add}>
          Add team
        </button>
      </div>

      {teams.length === 0 ? (
        <div style={{ fontSize: 13, color: 'var(--color-text-tertiary)' }}>No teams yet.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {teams.map((t) => {
            const lead = leadOf(t.id);
            return (
              <div
                key={t.id}
                className="mgr-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '12px 12px',
                  background: 'var(--color-background-secondary)',
                  border: '0.5px solid var(--color-border-primary)',
                  borderRadius: 10,
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 14, fontWeight: 600 }}>{t.name}</span>
                    {lead ? (
                      <Pill label={`Lead: ${lead.name}`} tone="success" />
                    ) : (
                      <Pill label="No team lead" tone="danger" />
                    )}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 4 }}>
                    {members(t.id).length} member{members(t.id).length === 1 ? '' : 's'} · {projCount(t.id)} project
                    {projCount(t.id) === 1 ? '' : 's'}
                    {known && projCount(t.id) > 0 && (() => {
                      const list = projects.filter((p) => p.teamId === t.id);
                      return (
                        <span title="Not active: nothing in QA, no task in progress and no activity for 30 days">
                          {' · '}<b className="tnum" style={{ color: 'var(--success)' }}>{activeOf(list)}</b> active
                          {' · '}<b className="tnum" style={{ color: 'var(--color-text-primary)' }}>{notActiveOf(list)}</b> not active
                        </span>
                      );
                    })()}
                  </div>
                </div>
                <button
                  onClick={() => onDeleteTeam(t.id)}
                  disabled={isSubmitting}
                  style={{ ...ghostButton, padding: '8px 12px', fontSize: 12, color: 'var(--c-red)', borderColor: tint('var(--c-red)', 27) }}
                >
                  Delete
                </button>
              </div>
            );
          })}
        </div>
      )}
      <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 12, lineHeight: 1.5 }}>
        Assign each team a Team Lead in the Users tab. Team Leads manage their own
        team's projects and members; Developers and QA only see their team's work.
      </div>
    </div>
  );
}

function CreateUserForm({ teams, isSubmitting, onCreateUser }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'Developer',
    teamId: '',
  });
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const domainBad = form.email.trim().length > 0 && !emailDomainOk(form.email);
  const invalid =
    !form.name.trim() ||
    !form.email.trim() ||
    domainBad ||
    form.password.length < 6;

  async function submit() {
    if (invalid) return;
    const ok = await onCreateUser({
      name: form.name.trim(),
      email: form.email.trim(),
      password: form.password,
      role: form.role,
      teamId: form.role === PM_ROLE ? null : form.teamId || null, // a Project Manager has no team
    });
    if (ok) {
      setForm({ name: '', email: '', password: '', role: 'Developer', teamId: '' });
      setOpen(false);
    }
  }

  if (!open) {
    return (
      <div style={{ marginBottom: 8 }}>
        <button
          style={{ ...primaryButton(false), display: 'inline-flex', alignItems: 'center', gap: 8 }}
          onClick={() => setOpen(true)}
        >
          <IconPlus size={15} />
          Create account
        </button>
      </div>
    );
  }

  return (
    <div
      className="anim-in"
      style={{
        ...card,
        padding: 16,
        background: 'var(--color-background-secondary)',
        marginBottom: 8,
      }}
    >
      <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>New account</div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 160px' }}>
          <Field label="Name">
            <input
              style={inputStyle}
              value={form.name}
              placeholder="e.g. Sara Khan"
              onChange={(e) => set('name', e.target.value)}
            />
          </Field>
        </div>
        <div style={{ flex: '1 1 200px' }}>
          <Field label="Email">
            <input
              style={{
                ...inputStyle,
                borderColor: domainBad ? 'var(--danger)' : 'var(--color-border-tertiary)',
              }}
              type="email"
              value={form.email}
              placeholder={`name@${ALLOWED_EMAIL_DOMAIN}`}
              onChange={(e) => set('email', e.target.value)}
            />
          </Field>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 160px' }}>
          <Field label="Temporary password">
            <input
              style={inputStyle}
              type="text"
              value={form.password}
              placeholder="At least 6 characters"
              onChange={(e) => set('password', e.target.value)}
            />
          </Field>
        </div>
        <div style={{ flex: '1 1 120px' }}>
          <Field label="Role">
            <select style={inputStyle} value={form.role} onChange={(e) => set('role', e.target.value)}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div style={{ flex: '1 1 120px' }}>
          <Field label="Team">
            <select style={inputStyle} value={form.role === PM_ROLE ? '' : form.teamId} disabled={form.role === PM_ROLE} title={form.role === PM_ROLE ? 'Project Managers have no team' : 'Team'} onChange={(e) => set('teamId', e.target.value)}>
              <option value="">No team</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </div>
      <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginBottom: 12 }}>
        The account is created already-confirmed (no email sent). Share the
        temporary password with the user.
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button style={ghostButton} onClick={() => setOpen(false)}>
          Cancel
        </button>
        <button
          style={primaryButton(invalid || isSubmitting)}
          disabled={invalid || isSubmitting}
          onClick={submit}
        >
          {isSubmitting ? 'Creating…' : 'Create account'}
        </button>
      </div>
    </div>
  );
}

/* Edit a person's name and login email (Users / Team members). Who may edit whom
   is canEditUserDetails(); the database and the admin-update-user function
   check the same rule. */
function EditUserModal({ person, isSelf, onClose, onSaved, showToast }) {
  const [name, setName] = useState(person.name || '');
  const [email, setEmail] = useState(person.email || '');
  const [saving, setSaving] = useState(false);
  const emailTrim = email.trim();
  const emailChanged = emailTrim.toLowerCase() !== (person.email || '').trim().toLowerCase();
  const emailBad = !emailTrim || !/^[^\s@]+@[^\s@]+$/.test(emailTrim) || (emailChanged && !emailDomainOk(emailTrim));
  const unchanged = name.trim() === (person.name || '').trim() && !emailChanged;
  const invalid = !name.trim() || emailBad || unchanged || saving;

  async function save() {
    if (invalid) return;
    setSaving(true);
    try {
      await api.updateUserDetails(person.id, { name, email: emailTrim }, person.email);
      showToast(emailChanged ? `Details saved · ${isSelf ? 'you' : person.name.split(' ')[0]} now sign${isSelf ? '' : 's'} in with ${emailTrim.toLowerCase()}` : 'Details saved');
      onSaved();
      onClose();
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell
      onClose={onClose}
      title="Edit user details"
      subtitle={`${person.name} · ${person.role}`}
      maxWidth={480}
      footer={(
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button style={ghostButton} onClick={onClose}>Cancel</button>
          <button style={primaryButton(invalid)} disabled={invalid} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      )}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div>
          <label style={labelStyle} htmlFor="edit-user-name">Full name</label>
          <input id="edit-user-name" style={inputStyle} autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
        </div>
        <div>
          <label style={labelStyle} htmlFor="edit-user-email">Email</label>
          <input id="edit-user-email" type="email" style={{ ...inputStyle, borderColor: emailTrim && emailBad ? 'var(--c-red)' : undefined }} value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
          <div style={{ fontSize: 12, marginTop: 4, color: emailTrim && emailBad ? 'var(--c-red)' : 'var(--color-text-tertiary)' }}>
            {emailTrim && emailBad
              ? 'Enter a valid @jumppace.com email address.'
              : emailChanged
              ? `This is also the sign-in email. ${isSelf ? 'You' : 'They'}'ll sign in with the new address; the password stays the same.`
              : 'Also used to sign in.'}
          </div>
        </div>
      </div>
    </ModalShell>
  );
}

export function UsersTab({
  currentUser,
  isAdmin,
  isPm: viewerIsPm = false,
  myTeamId,
  profiles,
  teams,
  teamsById,
  scopeProjectIds = null,
  releases,              // the loaded lists in legacy mode; undefined otherwise
  bugs,
  projectMembers = [],
  isSubmitting,
  showToast,
  onUpdateMember,
  onCreateUser,
  refetchProfiles,
}) {
  const statsQ = useQuery({
    queryKey: ['summaries', 'users', scopeProjectIds ? [...scopeProjectIds].sort().join(',') : 'all'],
    queryFn: () => api.fetchUserSummaries(scopeProjectIds),
    enabled: !releases,
  });
  const [busyId, setBusyId] = useState(null);
  const [editing, setEditing] = useState(null);
  // hours per person come from the database (user_time_totals); until that
  // migration is applied, every log is downloaded and summed as before
  const [timeLogs, setTimeLogs] = useState({ list: [], totals: null, loading: true });
  const userIdsKey = profiles.map((p) => p.id).sort().join(',');
  useEffect(() => {
    let cancelled = false;
    const ids = userIdsKey ? userIdsKey.split(',') : [];
    setTimeLogs((t) => ({ ...t, loading: true }));
    api.fetchUserTimeTotals(ids)
      .then(async (totals) => {
        const list = totals === null ? await api.fetchTimeLogsForUsers(ids) : [];
        if (!cancelled) setTimeLogs({ list, totals, loading: false });
      })
      .catch(() => { if (!cancelled) setTimeLogs({ list: [], totals: null, loading: false }); });
    return () => { cancelled = true; };
  }, [userIdsKey]);
  // projects + hours from memberships and time; build and bug numbers from the
  // loaded lists (legacy) or the database's per-person counts
  const summaries = useMemo(() => {
    const out = computeUserSummaries(profiles, { releases: releases || [], bugs: bugs || [], projectMembers, timeLogs: timeLogs.list });
    if (timeLogs.totals) {
      Object.entries(out).forEach(([uid, s]) => {
        const tt = timeLogs.totals[uid];
        if (!tt) return;
        (tt.projectIds || []).forEach((pid) => s.projects.add(pid));
        s.projectCount = s.projects.size;
        s.hours = Number(tt.hours || 0);
        s.hoursWeek = Number(tt.hoursWeek || 0);
      });
    }
    if (!releases && statsQ.data) {
      Object.entries(out).forEach(([uid, s]) => Object.assign(s, statsQ.data[uid] || {}));
    }
    return out;
  }, [profiles, releases, bugs, projectMembers, timeLogs.list, timeLogs.totals, statsQ.data]);
  const roleOptions = isAdmin ? ROLES : TEAM_ASSIGNABLE_ROLES;

  async function patch(id, p) {
    setBusyId(id);
    await onUpdateMember(id, p);
    setBusyId(null);
  }

  async function setLeft(p, left) {
    const ok = await confirmAction(left ? {
      title: `Mark ${p.name} as left?`,
      message: `${p.name} won't be able to sign in, and comes off their team and projects. Everything they did stays: builds, bugs, logged time and QA decisions. You can restore them later.`,
      confirmLabel: 'Mark as left',
      danger: true,
    } : {
      title: `Restore ${p.name}?`,
      message: `${p.name} will be able to sign in again${p.formerTeamId && teamsById[p.formerTeamId] ? ` and goes back on ${teamsById[p.formerTeamId].name}` : ''}. Add them back to projects from each project's Settings.`,
      confirmLabel: 'Restore',
    });
    if (!ok) return;
    setBusyId(p.id);
    try {
      await api.setPersonLeft(p.id, left);
      showToast(left ? `${p.name} marked as left` : `${p.name} restored`);
      refetchProfiles();
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function removeUser(p) {
    if (
      !await confirmAction({
        title: `Permanently delete ${p.name}?`,
        message: `This also deletes all of their logged time and project memberships, and their builds and bugs lose the link to them. It can't be undone.${p.leftAt ? '' : '\n\nIf they resigned, use Mark as left instead: it keeps their history.'}`,
        confirmLabel: 'Delete permanently',
        danger: true,
      })
    )
      return;
    setBusyId(p.id);
    try {
      await api.adminDeleteUser(p.id);
      showToast('User deleted');
      refetchProfiles();
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      setBusyId(null);
    }
  }

  const selStyle = { ...inputStyle, width: 'auto', padding: '8px 8px', fontSize: 12 };

  const [q, setQ] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [teamFilter, setTeamFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('current'); // current | left | all
  const [visible, setVisible] = useState(15);
  const canMarkLeft = (p) => p.id !== currentUser.id && (isAdmin || (viewerIsPm && p.role !== 'Admin'));
  const leftCount = profiles.filter((p) => p.leftAt).length;
  const current = profiles.filter((p) => !p.leftAt);
  const fSel = filterSelect;

  const term = q.trim().toLowerCase();
  const filteredUsers = profiles.filter(
    (p) =>
      (statusFilter === 'all' || (statusFilter === 'left' ? !!p.leftAt : !p.leftAt)) &&
      (p.name.toLowerCase().includes(term) ||
        (p.email || '').toLowerCase().includes(term)) &&
      (roleFilter === 'all' || p.role === roleFilter) &&
      (teamFilter === 'all' ||
        (teamFilter === 'none' ? !p.teamId : p.teamId === teamFilter || (!!p.leftAt && p.formerTeamId === teamFilter)))
  );
  const pageUsers = filteredUsers.slice(0, visible);

  const roleCount = (r) => current.filter((p) => p.role === r).length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {/* KPI header — role distribution */}
      <div className="stat-row" style={{ marginBottom: 4 }}>
        <StatSmall label="Total" value={current.length} />
        <StatSmall label="Admins" value={roleCount('Admin')} />
        <StatSmall label="Team Leads" value={roleCount('Team Lead')} />
        <StatSmall label="Project Managers" value={roleCount(PM_ROLE)} />
        <StatSmall label="QA" value={roleCount('QA')} />
        <StatSmall label="Developers" value={roleCount('Developer')} />
        {leftCount > 0 && <StatSmall label="Left" value={leftCount} />}
      </div>

      {isAdmin && (
        <CreateUserForm teams={teams} isSubmitting={isSubmitting} onCreateUser={onCreateUser} />
      )}

      {/* search + filters */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
        <input aria-label="Search people"
          style={{ ...inputStyle, flex: '1 1 180px', width: 'auto' }}
          value={q}
          placeholder="Search by name or email…"
          onChange={(e) => {
            setQ(e.target.value);
            setVisible(15);
          }}
        />
        <select aria-label="Role" style={fSel} value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
          <option value="all">All roles</option>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        {(isAdmin || viewerIsPm) && (
          <select aria-label="Team" style={fSel} value={teamFilter} onChange={(e) => setTeamFilter(e.target.value)}>
            <option value="all">All teams</option>
            <option value="none">No team</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        )}
        <select aria-label="Status" style={fSel} value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setVisible(15); }}>
          <option value="current">Current people</option>
          <option value="left">Left{leftCount ? ` (${leftCount})` : ''}</option>
          <option value="all">Everyone</option>
        </select>
        <span
          style={{
            fontSize: 12,
            color: 'var(--color-text-secondary)',
            alignSelf: 'center',
          }}
        >
          {filteredUsers.length} user{filteredUsers.length === 1 ? '' : 's'}
        </span>
      </div>

      {/* member cards — responsive grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12, marginTop: 12 }}>
      {pageUsers.map((p) => {
        const isSelf = p.id === currentUser.id;
        // a team lead may only adjust Developers/QA in their own team
        const leadLocked =
          !isAdmin && (viewerIsPm || p.role === 'Admin' || p.role === 'Team Lead' || p.role === PM_ROLE);
        const roleDisabled = isSelf || leadLocked || busyId === p.id;
        const canEdit = canEditUserDetails(currentUser, p);
        const roleTone = { Admin: 'info', 'Team Lead': 'warning', [PM_ROLE]: 'info', QA: 'success' }[p.role] || 'neutral';
        const fieldLbl = { display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--color-text-tertiary)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.06em' };
        return (
          <div key={p.id} className="mgr-card" style={{ ...card, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <Avatar name={p.name} size={40} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {p.name}
                  {isSelf && <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--color-text-secondary)', marginLeft: 8 }}>(you)</span>}
                </div>
                <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.email}</div>
              </div>
              {p.leftAt ? <Pill label="Left" tone="neutral" /> : <Pill label={p.role} tone={roleTone} />}
            </div>
            {p.leftAt && (
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: -4 }}>
                {p.role} · left on {new Date(p.leftAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
                {p.formerTeamId && teamsById[p.formerTeamId] ? ` · was on ${teamsById[p.formerTeamId].name}` : ''}
              </div>
            )}

            <UserSummary s={summaries[p.id]} role={p.role} hoursLoading={timeLogs.loading} />

            {!p.leftAt && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {isAdmin ? (
                <label style={{ display: 'block', minWidth: 0 }}>
                  <span style={fieldLbl}>Team</span>
                  <select
                    style={{ ...selStyle, width: '100%' }}
                    value={p.teamId || ''}
                    disabled={busyId === p.id || p.role === PM_ROLE}
                    title={p.role === PM_ROLE ? 'Project Managers manage every project and have no team' : 'Team'}
                    onChange={(e) => patch(p.id, { team_id: e.target.value || null })}
                  >
                    <option value="">No team</option>
                    {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </label>
              ) : (
                <div style={{ minWidth: 0 }}>
                  <span style={fieldLbl}>Team</span>
                  <div style={{ fontSize: 13, minHeight: 32, display: 'flex', alignItems: 'center' }}>{p.teamId ? teamsById[p.teamId]?.name : '—'}</div>
                </div>
              )}
              <label style={{ display: 'block', minWidth: 0 }}>
                <span style={fieldLbl}>Role</span>
                <select
                  style={{ ...selStyle, width: '100%' }}
                  value={p.role}
                  disabled={roleDisabled}
                  onChange={(e) => patch(p.id, { role: e.target.value })}
                  title={leadLocked ? 'Only an admin can change this role' : 'Role'}
                >
                  {/* keep the current role visible even if outside a lead's options */}
                  {(roleOptions.includes(p.role) ? roleOptions : [p.role, ...roleOptions]).map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </label>
            </div>}

            {(canEdit || isAdmin || canMarkLeft(p)) && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            {canEdit && !p.leftAt && (
              <button
                onClick={() => setEditing(p)}
                disabled={busyId === p.id}
                style={{ ...ghostButton, padding: '8px 12px', minHeight: 0, fontSize: 12 }}
              >
                Edit details
              </button>
            )}
            {canMarkLeft(p) && (
              <button
                onClick={() => setLeft(p, !p.leftAt)}
                disabled={busyId === p.id}
                title={p.leftAt ? 'Let them sign in again' : 'They resigned: block sign-in, keep their history'}
                style={{ ...ghostButton, padding: '8px 12px', minHeight: 0, fontSize: 12 }}
              >
                {p.leftAt ? 'Restore' : 'Mark as left'}
              </button>
            )}
            {isAdmin && (
              <button
                onClick={() => removeUser(p)}
                disabled={isSelf || busyId === p.id}
                style={{
                  ...ghostButton, padding: '8px 12px', minHeight: 0, fontSize: 12,
                  color: isSelf ? 'var(--color-text-secondary)' : 'var(--danger)',
                  opacity: isSelf ? 0.5 : 1, cursor: isSelf ? 'default' : 'pointer',
                }}
              >
                Remove
              </button>
            )}
            </div>
            )}
          </div>
        );
      })}
      </div>
      {filteredUsers.length === 0 && (
        <div style={{ fontSize: 13, color: 'var(--color-text-tertiary)', padding: '8px 2px' }}>
          No users match.
        </div>
      )}
      {visible < filteredUsers.length && (
        <button
          style={{ ...ghostButton, width: '100%', marginTop: 4 }}
          onClick={() => setVisible((v) => v + 15)}
        >
          Load more ({filteredUsers.length - visible} left)
        </button>
      )}
      <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 8, lineHeight: 1.5 }}>
        {viewerIsPm
          ? 'You can edit anyone’s name and email except an admin’s. Ask an admin to change roles or teams, or to add or remove people.'
          : isAdmin
          ? 'New sign-ups join as Developer. Set each user’s team and role here; one Team Lead per team. Project Managers manage every project and have no team.'
          : 'You can edit your Developers’ and QA’s names and emails, and set them between Developer and QA. Ask an admin to add or remove people.'}
      </div>
      {editing && (
        <EditUserModal
          person={editing}
          isSelf={editing.id === currentUser.id}
          showToast={showToast}
          onSaved={refetchProfiles}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

/* The Projects tab: every project as a card. Anyone can open a project from its
   card; Team Leads and Admins also create and edit projects (Admins delete them), and
   a Project Manager edits the projects they're assigned to; managers also manage
   each one's QA checklist and members from the card (the former Manage Projects
   page). One page of cards at a time; build / bug numbers are fetched for the
   cards on the page, or for the whole filtered list when a status filter or a
   numeric sort needs them.
   releases / bugs: the loaded lists in legacy mode (paged-lists migrations not
   applied); undefined otherwise. filters / onFilters: kept by the caller so the
   search, filters and page survive opening a project and coming back. */
export const PROJECTS_FILTERS = { q: '', type: 'all', team: 'all', status: 'all', sort: 'name', page: 0 };
const PROJECTS_PAGE_SIZE = 24;
const PROJECT_STATUS_FILTERS = [['all', 'Any status'], ['bugs', 'Open bugs'], ['active', 'Active build'], ['idle', 'No active build']];
const PROJECT_SORTS = [['name', 'Name (A–Z)'], ['bugs', 'Most open bugs'], ['recent', 'Latest build'], ['builds', 'Most builds']];

export function ProjectsTab({
  isAdmin,
  canManage = true,
  canCreate = canManage,
  canDelete = isAdmin, // Admins and Project Managers
  user,
  myTeamId,
  teams,
  teamsById,
  projects,
  releases,
  bugs = [],
  checklistItems,
  brands = [],
  profiles,
  projectMembers,
  isSubmitting,
  filters: filtersProp,
  onFilters: onFiltersProp,
  createSignal = 0,
  onOpen,
  onSettings = null,
  onCreateProject,
  onUpdateProject,
  onDeleteProject,
  onAddChecklistItem,
  onDeleteChecklistItem,
  onAddMember,
  onUpdateMember,
  onRemoveMember,
}) {
  const [creating, setCreating] = useState(false);
  // Admins and Project Managers work across teams: they pick a project's team
  const anyTeam = isAdmin || canMoveProjectTeam(user);
  // the header's "New project" opens the form
  useEffect(() => { if (createSignal && canCreate) setCreating(true); }, [createSignal, canCreate]);
  const blankForm = () => ({
    name: '',
    parts: ['mobile'],
    cmsKind: 'website',
    cmsTeam: defaultCmsTeam(teams),
    team: anyTeam ? teams[0]?.id || '' : myTeamId || '',
    brand: '',
  });
  const [form, setForm] = useState(blankForm);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const needsTeam = anyTeam && teams.length > 0;
  const invalid = !form.name.trim() || (needsTeam && !form.team);

  const [localFilters, setLocalFilters] = useState(PROJECTS_FILTERS);
  const f = filtersProp || localFilters;
  const onFilters = onFiltersProp || setLocalFilters;
  const setF = (k, v) => onFilters({ ...f, [k]: v, page: 0 });
  const setPage = (n) => onFilters({ ...f, page: n });
  const teamName = (id) => (id ? teamsById?.[id]?.name || '' : '');

  // 1. filters that only need the project list, sorted by name
  const term = f.q.trim().toLowerCase();
  const metaFiltered = useMemo(() => projects
    .filter((p) => !term || p.name.toLowerCase().includes(term) || teamName(p.teamId).toLowerCase().includes(term))
    .filter((p) => partFilterMatch(p, f.type))
    .filter((p) => f.team === 'all' || (f.team === 'none' ? !p.teamId : projectInTeam(p, f.team)))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [projects, term, f.type, f.team, teamsById]);

  // 2. numbers: the page's projects, or the whole filtered list when ordering needs them
  const needsAll = f.sort !== 'name' || f.status !== 'all';
  const lastPage = (n) => Math.max(0, Math.ceil(n / PROJECTS_PAGE_SIZE) - 1);
  const wantedPage = f.page || 0;
  const namePage = Math.min(wantedPage, lastPage(metaFiltered.length));
  const countIds = useMemo(
    () => (needsAll ? metaFiltered : metaFiltered.slice(namePage * PROJECTS_PAGE_SIZE, (namePage + 1) * PROJECTS_PAGE_SIZE)).map((p) => p.id).sort(),
    [needsAll, metaFiltered, namePage]
  );
  const countsQ = useQuery({
    queryKey: ['releases', 'projectSummaries', countIds.join(',')],
    queryFn: () => api.fetchProjectSummaries(countIds),
    enabled: !releases && countIds.length > 0,
    staleTime: 0, // counted again each time the list is shown
  });
  // undefined = loading; null = not deployed, so count from the loaded lists
  const counts = releases ? null : !countIds.length ? {} : countsQ.isError ? null : countsQ.data;
  const legacySummaries = useMemo(() => (releases ? computeProjectSummaries(releases, bugs || []) : null), [releases, bugs]);
  const legacyActive = useMemo(() => {
    if (!releases) return {};
    const out = {};
    releases.forEach((r) => { // releases come newest first
      const o = (out[r.projectId] = out[r.projectId] || { active: null, latest: '' });
      if (!o.active && r.status !== 'closed') o.active = { version: r.version, platform: r.platform };
      if ((r.date || '') > o.latest) o.latest = r.date || '';
    });
    return out;
  }, [releases]);
  const rowFor = (p) => {
    if (counts !== null) {
      const c = counts?.[p.id];
      return { p, loading: counts === undefined, summary: c?.builds ? projectSummaryFromCounts(c) : null, open: c?.openBugs ?? 0, builds: c?.builds ?? 0, active: c?.active || null, latest: c?.latest || '' };
    }
    const s = legacySummaries?.[p.id] || null;
    return { p, summary: s, open: s?.openBugs ?? 0, builds: s?.builds ?? 0, active: legacyActive[p.id]?.active || null, latest: legacyActive[p.id]?.latest || '' };
  };

  // 3. status filter + sort (need every number), then the page
  const ordering = needsAll && counts === undefined;
  let list = needsAll && !ordering ? metaFiltered.map(rowFor) : null;
  if (list) {
    list = list
      .filter((r) => (f.status === 'bugs' ? r.open > 0 : f.status === 'active' ? !!r.active : f.status === 'idle' ? !r.active : true))
      .sort((a, b) => {
        const byName = a.p.name.localeCompare(b.p.name, undefined, { sensitivity: 'base' });
        if (f.sort === 'bugs') return b.open - a.open || byName;
        if (f.sort === 'builds') return b.builds - a.builds || byName;
        if (f.sort === 'recent') return b.latest.localeCompare(a.latest) || byName;
        return byName;
      });
  }
  const total = ordering ? 0 : list ? list.length : metaFiltered.length;
  const page = list ? Math.min(wantedPage, lastPage(list.length)) : namePage;
  const pageRows = ordering ? [] : list
    ? list.slice(page * PROJECTS_PAGE_SIZE, (page + 1) * PROJECTS_PAGE_SIZE)
    : metaFiltered.slice(page * PROJECTS_PAGE_SIZE, (page + 1) * PROJECTS_PAGE_SIZE).map(rowFor);
  const pageIds = pageRows.map((r) => r.p.id).sort();
  const pageIdsKey = pageIds.join(',');

  // 4. per-card extras for the page: completion (WBS + live bugs), CMS task totals
  const liveFallback = useMemo(() => (releases ? { releases, bugs: bugs || [] } : null), [releases, bugs]);
  const live = useMetricsData({ scopeProjectIds: pageIds, liveOnly: true, enabled: pageIds.length > 0, fallback: liveFallback });
  const healthQ = useProjectHealth(pageIds);
  const wbsQ = useQuery({
    queryKey: ['projectsWbs', pageIdsKey],
    queryFn: () => api.fetchWbsItemsForProjects(pageIdsKey.split(',').filter((id) => pageRows.find((r) => r.p.id === id)?.p.type !== 'cms')),
    enabled: pageIds.length > 0,
    staleTime: 30_000,
  });
  const targetsQ = useQuery({
    queryKey: ['projectsWbsTargets', pageIdsKey],
    queryFn: () => api.fetchWbsPlatformTargetsForProjects(pageIdsKey.split(',').filter((id) => pageRows.find((r) => r.p.id === id)?.p.type !== 'cms')),
    enabled: pageIds.length > 0,
    staleTime: 30_000,
  });
  // per project: the SAME rollup the project page's Overview uses
  // (computeProjectWbsHealth), so interfaces / modules / story points /
  // completion on a card always match the page it opens
  const wbsHealth = useMemo(() => {
    const releaseById = Object.fromEntries(live.releases.map((r) => [r.id, r]));
    const itemsBy = {};
    (wbsQ.data || []).forEach((i) => (itemsBy[i.projectId] = itemsBy[i.projectId] || []).push(i));
    const targetsBy = {};
    (targetsQ.data || []).forEach((t) => (targetsBy[t.projectId] = targetsBy[t.projectId] || []).push(t));
    const bugsBy = {};
    liveBugs(live.bugs, releaseById).forEach((b) => {
      const pid = releaseById[b.releaseId]?.projectId;
      if (pid) (bugsBy[pid] = bugsBy[pid] || []).push(b);
    });
    const out = {};
    const now = Date.now();
    Object.keys(itemsBy).forEach((pid) => { out[pid] = computeProjectWbsHealth(itemsBy[pid], targetsBy[pid] || [], now, bugsBy[pid]); });
    return out;
  }, [wbsQ.data, targetsQ.data, live.bugs, live.releases]);
  const cmsIds = pageRows.filter((r) => hasCms(r.p)).map((r) => r.p.id).sort();
  const cmsQ = useQuery({
    queryKey: ['cmsTaskCounts', cmsIds.join(',')],
    queryFn: () => api.fetchCmsTaskCounts(cmsIds),
    enabled: cmsIds.length > 0,
    staleTime: 0,
  });

  // KPI header
  const allIdsKey = projects.map((p) => p.id).sort().join(',');
  const buildsQ = useQuery({
    queryKey: ['summaries', 'releaseCount', allIdsKey],
    queryFn: () => api.countReleases(allIdsKey ? allIdsKey.split(',') : []),
    enabled: !releases,
  });
  const totalBuilds = releases ? releases.length : buildsQ.data ?? '…';
  const typeCount = (t) => projects.filter((p) => partFilterMatch(p, t)).length;
  const teamIds = [...new Set(projects.map((p) => p.teamId || 'none'))];
  const showTeam = anyTeam || teamIds.length > 1;
  const filtered = f.q.trim() || f.type !== 'all' || f.team !== 'all' || f.status !== 'all';
  const statusCount = (k) => {
    if (!list || k === 'all') return null;
    return metaFiltered.map(rowFor).filter((r) => (k === 'bugs' ? r.open > 0 : k === 'active' ? !!r.active : !r.active)).length;
  };

  const fSel = filterSelect;

  function create() {
    if (invalid) return;
    onCreateProject({
      name: form.name.trim(),
      ...partsPatch(form.parts, form.cmsKind, form.cmsTeam),
      team_id: anyTeam ? form.team || null : myTeamId || null,
      brand_id: form.brand || null,
    });
    setForm(blankForm());
    setCreating(false);
  }

  return (
    <div>
      {/* KPI header — house hierarchy */}
      <div className="stat-row" style={{ marginBottom: 16 }}>
        <StatSmall label="Projects" value={projects.length} />
        <StatSmall label="With Mobile" value={typeCount('mobile')} />
        <StatSmall label="With Web" value={typeCount('web')} />
        <StatSmall label="With CMS" value={typeCount('cms')} />
        <StatSmall label="App + CMS" value={typeCount('shared')} />
        <StatSmall label="Releases" value={totalBuilds} />
      </div>

      {/* header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, gap: 12 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)' }}>
          {ordering ? <Skeleton width={110} height={12} style={{ display: 'inline-block' }} /> : filtered ? `${total} of ${projects.length} projects` : `${projects.length} project${projects.length === 1 ? '' : 's'}`}
        </span>
        {canCreate && (
          <button style={creating ? ghostButton : primaryButton(false)} onClick={() => setCreating((v) => !v)}>
            {creating ? 'Cancel' : '+ New project'}
          </button>
        )}
      </div>

      {/* search + filters (the shared .filter-bar) */}
      <div className="filter-bar">
        <label className="filter-search" style={{ position: 'relative', display: 'block' }}>
          <span style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-tertiary)', display: 'inline-flex', pointerEvents: 'none' }}><IconSearch size={15} /></span>
          <input
            type="search"
            style={{ ...filterInput, paddingLeft: 34 }}
            value={f.q}
            aria-label="Search projects"
            placeholder={showTeam ? 'Search projects or teams…' : 'Search projects…'}
            onChange={(e) => setF('q', e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && total === 1 && pageRows[0] && onOpen) onOpen(pageRows[0].p.id);
              if (e.key === 'Escape') setF('q', '');
            }}
          />
        </label>
        {showTeam && (
          <select style={fSel} aria-label="Team" value={f.team} onChange={(e) => setF('team', e.target.value)}>
            <option value="all">All teams</option>
            <option value="none">No team</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
        <select style={fSel} aria-label="Project parts" value={PART_FILTERS.some(([k]) => k === f.type) ? f.type : 'all'} onChange={(e) => setF('type', e.target.value)}>
          {PART_FILTERS.map(([k, label]) => <option key={k} value={k}>{k === 'all' ? label : `${label} (${typeCount(k)})`}</option>)}
        </select>
        <select style={fSel} aria-label="Status" value={f.status} onChange={(e) => setF('status', e.target.value)}>
          {PROJECT_STATUS_FILTERS.map(([k, label]) => {
            const n = statusCount(k);
            return <option key={k} value={k}>{n == null ? label : `${label} (${n})`}</option>;
          })}
        </select>
        <select style={fSel} aria-label="Sort" value={f.sort} onChange={(e) => setF('sort', e.target.value)}>
          {PROJECT_SORTS.map(([k, label]) => <option key={k} value={k}>Sort: {label}</option>)}
        </select>
        {filtered && (
          <button style={{ ...ghostButton, minHeight: 36, padding: '0 12px', fontSize: 13 }} title="Clear the search and filters" onClick={() => onFilters({ ...PROJECTS_FILTERS, sort: f.sort })}>Clear</button>
        )}
      </div>

      {/* create form (on demand) */}
      {creating && canCreate && (
        <div
          className="anim-in"
          style={{ ...card, padding: 16, background: 'var(--color-background-secondary)', marginBottom: 16, display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}
        >
          <div style={{ flex: '2 1 200px' }}>
            <label style={labelStyle}>Name</label>
            <input
              style={inputStyle}
              value={form.name}
              autoFocus
              placeholder="e.g. Wellbook Mobile"
              onChange={(e) => set('name', e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && create()}
            />
          </div>
          <div style={{ flex: '1 1 250px' }}>
            <label style={labelStyle}>Parts</label>
            <PartsPicker idPrefix="new-parts" value={form.parts} onChange={(v) => set('parts', v)} />
          </div>
          {form.parts.includes('cms') && (
            <div style={{ flex: '1 1 190px' }}>
              <label style={labelStyle}>CMS project type</label>
              <CmsKindSelect value={form.cmsKind} onChange={(v) => set('cmsKind', v)} />
            </div>
          )}
          {form.parts.includes('cms') && form.parts.length > 1 && (
            <div style={{ flex: '1 1 150px' }}>
              <label style={labelStyle}>CMS done by</label>
              <select style={inputStyle} value={form.cmsTeam} onChange={(e) => set('cmsTeam', e.target.value)}>
                <option value="">No team</option>
                {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
          )}
          {anyTeam && (
            <div style={{ flex: '1 1 150px' }}>
              <label style={labelStyle}>Team</label>
              <select style={inputStyle} value={form.team} onChange={(e) => set('team', e.target.value)}>
                <option value="">No team</option>
                {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
          )}
          {brands.length > 0 && (
            <div style={{ flex: '1 1 150px' }}>
              <label style={labelStyle}>Brand</label>
              <BrandSelect brands={brands} value={form.brand} onChange={(v) => set('brand', v)} />
            </div>
          )}
          <button style={primaryButton(invalid || isSubmitting)} disabled={invalid || isSubmitting} onClick={create}>
            Create
          </button>
        </div>
      )}

      {/* cards */}
      {ordering ? (
        <SkeletonCards count={6} height={PROJECT_CARD_HEIGHT} />
      ) : total === 0 ? (
        <div style={{ ...card, padding: 32, textAlign: 'center', fontSize: 13, color: 'var(--color-text-tertiary)' }}>
          {projects.length === 0
            ? canCreate ? 'No projects yet — create your first one above.' : 'You’re not a member of any project yet.'
            : <>No projects match. <button style={{ ...ghostButton, marginLeft: 8, padding: '4px 12px', minHeight: 0, fontSize: 12 }} onClick={() => onFilters({ ...PROJECTS_FILTERS, sort: f.sort })}>Clear filters</button></>}
        </div>
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 16, alignItems: 'stretch' }}>
            {pageRows.map(({ p, summary, loading }) => (
              <ProjectRow
                key={p.id}
                project={p}
                isAdmin={isAdmin}
                canManage={canManage && (!user || managesProject(user, p))}
                canDelete={canDelete && (!user || canDeleteProject(user, p))}
                canMoveTeam={anyTeam}
                user={user}
                teams={teams}
                teamName={teamName(p.teamId) || null}
                brands={brands}
                summary={summary}
                summaryLoading={loading}
                health={healthQ.loading ? undefined : healthQ.byId[p.id] ?? null}
                completion={wbsHealth[p.id]?.completion}
                wbs={wbsHealth[p.id] || null}
                wbsLoading={wbsQ.isPending}
                allProjects={projects}
                cmsCounts={hasCms(p) ? (cmsQ.isError ? null : cmsQ.data ? cmsQ.data[p.id] || { open: 0, done: 0, total: 0 } : undefined) : undefined}
                items={checklistItems.filter((c) => c.projectId === p.id)}
                profiles={profiles}
                members={projectMembers.filter((m) => m.projectId === p.id)}
                isSubmitting={isSubmitting}
                onOpen={onOpen ? () => onOpen(p.id) : null}
                onSettings={onSettings ? () => onSettings(p.id) : null}
                onUpdate={onUpdateProject}
                onDelete={() => onDeleteProject(p.id)}
                onAddItem={(label, pos) => onAddChecklistItem(p.id, label, pos)}
                onDeleteItem={onDeleteChecklistItem}
                onAddMember={onAddMember}
                onUpdateMember={onUpdateMember}
                onRemoveMember={onRemoveMember}
              />
            ))}
          </div>
          <Pager page={page} pageSize={PROJECTS_PAGE_SIZE} total={total} onPage={setPage} busy={countsQ.isFetching} noun={total === 1 ? 'project' : 'projects'} />
        </>
      )}
    </div>
  );
}

/* Brand picker for a project. Empty = follow the workspace's default brand. */
function BrandSelect({ brands, value, onChange }) {
  const fallback = brands.find((b) => b.isDefault);
  return (
    <select style={inputStyle} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{fallback ? `Default (${fallback.name})` : 'Default'}</option>
      {brands.map((b) => (
        <option key={b.id} value={b.id}>
          {b.name}
        </option>
      ))}
    </select>
  );
}

/* Bird's-eye strip on each user tile: projects, hours logged and one role
   metric, with secondary KPIs underneath. QA is measured on reviews and bugs
   filed; everyone else on the builds they submitted. */
function UserSummary({ s, role, hoursLoading }) {
  if (!s) return null;
  const isQa = role === 'QA';
  const cell = (label, value, color) => (
    <div style={{ flex: 1, minWidth: 0, padding: '8px 12px', borderRadius: 10, background: 'var(--color-background-secondary)' }}>
      <div style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 700, color: color || 'var(--color-text-primary)' }}>{value}</div>
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', marginTop: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</div>
    </div>
  );
  const fmtH = (h) => (hoursLoading ? '…' : formatDuration(h));
  const extras = isQa
    ? [
        [`${s.bugsFiled}`, `bug${s.bugsFiled === 1 ? '' : 's'} filed`],
        [`${s.pendingReviews}`, 'pending review' + (s.pendingReviews === 1 ? '' : 's'), s.pendingReviews ? 'var(--warning)' : null],
      ]
    : [
        [`${s.openBugsOnBuilds}`, `open bug${s.openBugsOnBuilds === 1 ? '' : 's'} on builds`, s.openBugsOnBuilds ? 'var(--danger)' : null],
        [s.passRate == null ? '—' : `${s.passRate}%`, 'pass rate', s.passRate == null ? null : passColor(s.passRate)],
      ];
  extras.push([fmtH(s.hoursWeek), 'last 7 days']);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', gap: 8 }}>
        {cell(`Project${s.projectCount === 1 ? '' : 's'}`, s.projectCount)}
        {cell('Time logged', fmtH(s.hours))}
        {isQa ? cell('Builds reviewed', s.reviewed) : cell('Builds submitted', s.builds)}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 10px', fontSize: 12, color: 'var(--color-text-secondary)' }}>
        {extras.map(([v, label, color]) => (
          <span key={label} style={{ whiteSpace: 'nowrap' }}>
            <b style={{ fontWeight: 600, color: color || 'var(--color-text-primary)' }}>{v}</b> {label}
          </span>
        ))}
      </div>
    </div>
  );
}

const EMPTY_SUMMARY = { builds: 0, latest: null, openBugs: 0, resolvedBugs: 0, status: { label: 'No builds', tone: 'neutral' } };
// CMS projects have no builds: their status follows their tasks
function cmsStatus(c) {
  if (!c) return { label: 'CMS', tone: 'info' };
  if (!c.total) return { label: 'No tasks', tone: 'neutral' };
  return c.open ? { label: 'Work ongoing', tone: 'info' } : { label: 'All done', tone: 'success' };
}

/* Bird's-eye strip on each project tile. Fixed rows in a fixed order, so every
   card has the same layout whatever the project holds:
     dates · builds / open bugs / latest build · interfaces / modules / story
     points (WBS) · progress bar · QA status · unit lead + team.
   Numbers come from the same sources as the project page: the project_summaries
   RPC for builds and bugs, computeProjectWbsHealth for the WBS rows.
   isCms: task totals instead of builds / WBS (cmsCounts: undefined = loading, null = unavailable). */
const ROW = { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--color-text-secondary)', minWidth: 0, height: 18, whiteSpace: 'nowrap', overflow: 'hidden' };
const fmtDay = (d) => {
  if (!d) return null;
  const dt = new Date(/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T00:00` : d);
  return Number.isNaN(dt.getTime()) ? null : dt.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
};
// the latest WBS platform Completion milestone, used until a target date is set
const latestMilestone = (wbs) =>
  (wbs?.byPlatform || []).map((p) => p.target?.completionDate).filter(Boolean).sort().pop() || null;

function ProjectSummary({ project, s, wbs, wbsLoading = false, completion, loading = false, isCms = false, cmsCounts, lead, team }) {
  const qa = s.latest ? STATUSES[s.latest.status] : null;
  const cell = (label, value, color, title) => (
    <div title={title || label} style={{ flex: 1, minWidth: 0, padding: '8px', borderRadius: 8, background: 'var(--color-background-secondary)' }}>
      <div className="tnum" style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 700, color: value && value !== '—' ? color : 'var(--color-text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{value}</div>
      {/* two lines at most, same height in every box, so labels are never cut off */}
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', marginTop: 2, lineHeight: 1.25, height: 30, overflow: 'hidden', overflowWrap: 'anywhere' }}>{label}</div>
    </div>
  );
  const dash = <span style={{ color: 'var(--color-text-tertiary)' }}>—</span>;
  const strong = { fontWeight: 600, color: 'var(--color-text-primary)' };

  // dates: the project's own, else created date / latest WBS milestone (marked)
  const start = fmtDay(project.startDate) || fmtDay(project.createdAt);
  const startGuess = !project.startDate;
  const target = fmtDay(project.targetCompletionDate) || fmtDay(latestMilestone(wbs));
  const targetGuess = !project.targetCompletionDate;
  const wbsNum = (n) => (wbsLoading ? '…' : wbs?.hasWbs ? n : '—');
  const pct = completion?.pct ?? null;
  const done = pct === 100;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={ROW}>
        <span>Start <span style={strong} title={startGuess ? 'No start date set — showing when the project was created' : undefined}>{start || '—'}{start && startGuess ? '*' : ''}</span></span>
        <span style={{ color: 'var(--color-text-tertiary)' }}>→</span>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>Est. completion <span style={strong} title={target && targetGuess ? 'No target date set — showing the latest WBS completion milestone' : undefined}>{target || '—'}{target && targetGuess ? '*' : ''}</span></span>
      </div>

      {isCms ? (
        <div style={{ display: 'flex', gap: 8 }}>
          {cell(`Open task${cmsCounts?.open === 1 ? '' : 's'}`, cmsCounts == null ? '…' : cmsCounts.open, 'var(--color-text-primary)')}
          {cell(`Task${cmsCounts?.done === 1 ? '' : 's'} done`, cmsCounts == null ? '…' : cmsCounts.done, 'var(--success)')}
          {cell('Open bugs', loading ? '…' : s.openBugs, 'var(--danger)')}
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 8 }}>
            {cell(`Build${s.builds === 1 ? '' : 's'} submitted`, loading ? '…' : s.builds, 'var(--color-text-primary)')}
            {cell('Open bugs', loading ? '…' : s.openBugs, 'var(--danger)', `${s.openBugs} open · ${s.resolvedBugs} resolved`)}
            {cell('Latest build', loading ? '…' : s.latest ? formatVersion(s.latest.version) : '—', 'var(--color-text-primary)')}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {cell(`Interface${wbs?.byPlatform?.length === 1 ? '' : 's'}`, wbsNum(wbs?.byPlatform?.length), 'var(--color-text-primary)', 'Interfaces (platforms) in the WBS')}
            {cell(`Module${wbs?.byModule?.length === 1 ? '' : 's'}`, wbsNum(wbs?.byModule?.length), 'var(--color-text-primary)', 'Modules in the WBS')}
            {cell(`Story point${wbs?.total === 1 ? '' : 's'}`, wbsNum(wbs?.total), 'var(--color-text-primary)', 'Story points in the WBS, every tab')}
          </div>
        </>
      )}

      {/* progress: the same completion % as the project page (story points + bugs) */}
      <div>
        <div style={{ ...ROW, marginBottom: 4 }}>
          <span style={{ fontWeight: 600 }}>Progress</span>
          {pct != null ? (
            <>
              <span className="tnum" style={{ fontWeight: 600, color: done ? 'var(--success)' : 'var(--color-text-primary)' }}>{pct}%</span>
              {completion.open > 0 && <span style={{ color: 'var(--color-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis' }}>· {completion.open} still open</span>}
            </>
          ) : isCms && cmsCounts?.total ? (
            <span className="tnum" style={strong}>{Math.round((cmsCounts.done / cmsCounts.total) * 100)}% of tasks done</span>
          ) : wbsLoading ? <span style={{ color: 'var(--color-text-tertiary)' }}>…</span> : <span style={{ color: 'var(--color-text-tertiary)' }}>{isCms ? 'No tasks yet' : 'No WBS yet'}</span>}
        </div>
        {(() => {
          const w = pct != null ? pct : isCms && cmsCounts?.total ? Math.round((cmsCounts.done / cmsCounts.total) * 100) : 0;
          return (
            <div role="progressbar" aria-label="Project progress" aria-valuenow={w} aria-valuemin={0} aria-valuemax={100} style={{ height: 6, borderRadius: 999, background: 'var(--color-background-secondary)', overflow: 'hidden' }}>
              <div style={{ width: `${w}%`, height: '100%', borderRadius: 999, background: w === 100 ? 'var(--success)' : 'var(--brand)' }} />
            </div>
          );
        })()}
      </div>

      <div style={ROW}>
        <span style={{ fontWeight: 600 }}>{isCms ? 'Tasks' : 'QA status'}</span>
        {isCms ? (
          cmsCounts == null ? dash : <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{cmsCounts.total} in total</span>
        ) : loading ? (
          <span style={{ color: 'var(--color-text-tertiary)' }}>…</span>
        ) : qa ? (
          <>
            <span style={{ width: 7, height: 7, borderRadius: 999, background: qa.color, flexShrink: 0 }} />
            <span style={{ color: qa.color, fontWeight: 600 }}>{qa.label}</span>
            <span style={{ color: 'var(--color-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              · {formatVersion(s.latest.version) || 'latest build'}
            </span>
          </>
        ) : (
          <span style={{ color: 'var(--color-text-tertiary)' }}>No builds yet</span>
        )}
      </div>

      {/* unit lead + team members */}
      <div style={ROW} title={[lead.length ? `Unit lead: ${lead.map((p) => p.name).join(', ')}` : 'No unit lead', team.length ? `Team: ${team.map((p) => p.name).join(', ')}` : 'No team members'].join('\n')}>
        <span style={{ fontWeight: 600 }}>Lead</span>
        <span style={{ ...strong, overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '45%' }}>{lead.length ? lead.map((p) => p.name).join(', ') : '—'}</span>
        <span style={{ fontWeight: 600, marginLeft: 4 }}>Team</span>
        {team.length ? (
          <span style={{ display: 'inline-flex', alignItems: 'center', minWidth: 0 }}>
            {team.slice(0, 4).map((p, i) => (
              <span key={p.id} style={{ marginLeft: i ? -6 : 0, borderRadius: 999, boxShadow: '0 0 0 2px var(--color-background-primary, #fff)', display: 'inline-flex' }}><Avatar name={p.name} size={18} /></span>
            ))}
            <span style={{ marginLeft: 6, ...strong }}>{team.length}</span>
          </span>
        ) : <span style={{ color: 'var(--color-text-tertiary)' }}>None</span>}
      </div>
    </div>
  );
}

/* Every card is the same height: one-line title and subtitle, the summary strip,
   one line of labels (extra ones fold into "+N") and the buttons pinned at the
   bottom. Nothing on the card expands: Edit and Manage open a modal. */
export const PROJECT_CARD_HEIGHT = 450;
const cardBtn = { padding: '8px 12px', minHeight: 0, fontSize: 12, flex: 1 };

function ProjectRow({
  project,
  isAdmin,
  canManage = true,
  canDelete = isAdmin,
  canMoveTeam = isAdmin,
  user,
  teams,
  teamName,
  brands,
  summary,
  summaryLoading = false,
  health, // the one health rule (undefined = loading, null = unavailable)
  completion,
  wbs = null,
  wbsLoading = false,
  cmsCounts,
  allProjects = [],
  onOpen = null,
  onSettings = null, // the project's Settings page; without it Manage / Edit open popups
  items,
  profiles,
  members,
  isSubmitting,
  onUpdate,
  onDelete,
  onAddItem,
  onDeleteItem,
  onAddMember,
  onUpdateMember,
  onRemoveMember,
}) {
  const [modal, setModal] = useState(null); // null | 'edit' | 'manage'
  const s = summary || EMPTY_SUMMARY;
  const projectBrand = brands.find((b) => b.id === project.brandId);
  // an approved build isn't "on track" for the project while tracked work is open
  const status = s.status?.label === 'On track' && completion?.open > 0
    ? { label: 'Work ongoing', tone: 'info' }
    : s.status || EMPTY_SUMMARY.status;
  const isWeb = project.type === 'web';
  const isCms = isCmsProject(project);          // CMS only
  const sharedCms = !isCms && hasCms(project);  // an app with a CMS part too
  // health from the one rule; the old build-based status only until it's available
  const pill = health ? health : health === undefined ? null
    : isCms ? (cmsCounts !== undefined ? cmsStatus(cmsCounts) : null) : summaryLoading ? null : status;

  // one line of labels; whatever doesn't fit is counted in "+N"
  const tags = [
    { label: teamName || 'No team', tone: teamName ? 'info' : 'neutral' },
    sharedCms && { label: `CMS: ${teams.find((t) => t.id === project.cmsTeamId)?.name || 'no team'}`, tone: 'info' },
    projectBrand && { label: projectBrand.name, tone: 'neutral' },
    project.ongoingSupport && { label: 'Ongoing support', tone: 'info' },
    { label: `${items.length} checklist item${items.length === 1 ? '' : 's'}`, tone: 'neutral' },
  ].filter(Boolean);
  // unit lead = the Team Lead(s) of the project's team; team = its members
  const byId = Object.fromEntries((profiles || []).map((p) => [p.id, p]));
  const lead = project.teamId ? (profiles || []).filter((p) => p.role === 'Team Lead' && p.teamId === project.teamId) : [];
  const team = [...new Map(members.filter(api.membershipActive).map((m) => byId[m.userId]).filter(Boolean).map((p) => [p.id, p])).values()];
  const MAX_TAGS = 3;
  const shownTags = tags.slice(0, MAX_TAGS);
  const moreTags = tags.slice(MAX_TAGS);

  const stop = (fn) => (e) => { e.stopPropagation(); fn(); };

  return (
    <>
      <div
        className={`mgr-card${onOpen ? ' clickable' : ''}`}
        onClick={onOpen || undefined}
        role={onOpen ? 'link' : undefined}
        aria-label={onOpen ? `Open ${project.name}` : undefined}
        style={{ ...card, padding: 16, height: PROJECT_CARD_HEIGHT, boxSizing: 'border-box', overflow: 'hidden', cursor: onOpen ? 'pointer' : 'default', display: 'flex', flexDirection: 'column', gap: 16 }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flexShrink: 0 }}>
          <span style={{ width: 40, height: 40, borderRadius: 12, flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text)', background: 'var(--accent-soft)' }}>
            {isCms ? <IconLayers size={18} /> : isWeb ? <IconGlobe size={18} /> : <IconSmartphone size={18} />}
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div title={project.name} style={{ fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{project.name}</div>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{isCms ? `CMS · ${cmsKindLabel(project.cmsKind)}` : sharedCms ? `${partsLabel(projectParts(project))} · ${cmsKindLabel(project.cmsKind)}` : projectTypeLabel(project.type)}</div>
          </div>
          <span title={pill?.reason ? `${pill.label}: ${pill.reason}\n\n${HEALTH_RULES_TEXT}` : undefined} style={{ flexShrink: 0, minWidth: 0, maxWidth: 140, overflow: 'hidden' }}>{pill && <Pill label={pill.label} tone={pill.tone} />}</span>
        </div>

        <ProjectSummary project={project} s={s} wbs={wbs} wbsLoading={wbsLoading} completion={completion} loading={summaryLoading} isCms={isCms} cmsCounts={cmsCounts} lead={lead} team={team} />

        <div style={{ display: 'flex', gap: 8, flexWrap: 'nowrap', overflow: 'hidden', height: 22, flexShrink: 0 }}>
          {shownTags.map((tg) => <Pill key={tg.label} label={tg.label} tone={tg.tone} />)}
          {moreTags.length > 0 && <span title={moreTags.map((tg) => tg.label).join(' · ')}><Pill label={`+${moreTags.length}`} tone="neutral" /></span>}
        </div>

        {(onOpen || canManage) && (
          <div style={{ display: 'flex', gap: 8, borderTop: '1px solid var(--color-border-primary)', paddingTop: 12, marginTop: 'auto', flexShrink: 0 }}>
            {/* the page's one primary button is "+ New project"; cards use secondary
                buttons, and the rarer actions sit in the ⋯ menu */}
            {onOpen && <button style={{ ...ghostButton, ...cardBtn, fontWeight: 600 }} onClick={stop(onOpen)} title={`Open ${project.name}`}>Open</button>}
            {canManage && (
              <>
                <button style={{ ...ghostButton, ...cardBtn }} onClick={stop(() => (onSettings ? onSettings() : setModal('manage')))} title="Details, QA checklist, members and client link">{onSettings ? 'Settings' : 'Manage'}</button>
                <ActionMenu
                  label={`More actions for ${project.name}`}
                  items={[
                    { label: 'Edit details', onSelect: () => (onSettings ? onSettings() : setModal('edit')), disabled: isSubmitting },
                    canDelete && { label: 'Delete project', onSelect: onDelete, danger: true, disabled: isSubmitting },
                  ]}
                />
              </>
            )}
          </div>
        )}
      </div>

      {modal === 'edit' && canManage && (
        <EditProjectModal project={project} isAdmin={isAdmin} allProjects={allProjects} canMoveTeam={canMoveTeam} teams={teams} brands={brands} isSubmitting={isSubmitting} onUpdate={onUpdate} onClose={() => setModal(null)} />
      )}
      {modal === 'manage' && canManage && (
        <ManageProjectModal
          project={project}
          isAdmin={isAdmin}
          user={user}
          items={items}
          profiles={profiles}
          members={members}
          isSubmitting={isSubmitting}
          onAddItem={onAddItem}
          onDeleteItem={onDeleteItem}
          onAddMember={onAddMember}
          onUpdateMember={onUpdateMember}
          onRemoveMember={onRemoveMember}
          onClose={() => setModal(null)}
        />
      )}
    </>
  );
}

/* Project list filter by parts. 'both' (older saved filters) = Web & Mobile. */
const PART_FILTERS = [
  ['all', 'All parts'],
  ['mobile', 'With Mobile'],
  ['web', 'With Web'],
  ['cms', 'With CMS'],
  ['shared', 'App + CMS'],
  ['cms_only', 'CMS only'],
];
function partFilterMatch(p, key) {
  if (!key || key === 'all') return true;
  const parts = projectParts(p);
  if (key === 'shared') return parts.includes('cms') && parts.length > 1;
  if (key === 'cms_only') return parts.length === 1 && parts[0] === 'cms';
  if (key === 'both') return parts.includes('web') && parts.includes('mobile');
  return parts.includes(key);
}

const MERGE_ROWS = [
  ['cms_tasks', 'CMS task'], ['cms_stages', 'CMS journey step'], ['time_logs', 'time entry'],
  ['new_members', 'member'], ['resources', 'resource'], ['credentials', 'credential'],
  ['client_links', 'client link'], ['checklist', 'checklist item'],
];
/* Admins: fold this CMS project into the app project it belongs to, so the
   product is one project (merge_projects moves everything, then removes this one). */
function MergeIntoSection({ project, allProjects, onDone }) {
  const qc = useQueryClient();
  const [into, setInto] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // the likeliest match first: same first word ("VEVR - Landing Page" → "VEVR")
  const word = (n) => (n || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').trim().split(/\s+/)[0] || '';
  const key = (n) => (n || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const mine = word(project.name);
  const options = useMemo(() => allProjects
    .filter((p) => p.id !== project.id && !isCmsProject(p))
    .map((p) => ({ p, match: word(p.name) === mine || key(project.name).includes(key(p.name)) || key(p.name).includes(key(project.name)) }))
    .sort((a, b) => (b.match - a.match) || a.p.name.localeCompare(b.p.name)), [allProjects, project.id, project.name, mine]);
  const target = allProjects.find((p) => p.id === into);
  const previewQ = useQuery({
    queryKey: ['mergePreview', project.id, into],
    queryFn: () => api.previewProjectMerge(project.id, into),
    enabled: !!into,
    staleTime: 0,
  });
  const pv = previewQ.data;
  const blocked = pv && (pv.stage_clash > 0 || pv.wbs_items > 0 || pv.releases > 0);
  const moving = pv ? MERGE_ROWS.filter(([k]) => pv[k] > 0).map(([k, l]) => `${pv[k]} ${l}${pv[k] === 1 ? '' : 's'}`) : [];

  async function merge() {
    if (!target || !pv || blocked) return;
    if (!await confirmAction(`Merge “${project.name}” into “${target.name}”? ${moving.length ? `${moving.join(', ')} move across, and ` : ''}“${target.name}” gets the CMS part. “${project.name}” is then removed. This can’t be undone.`)) return;
    setBusy(true); setErr('');
    try {
      await api.mergeProjects(project.id, into);
      qc.invalidateQueries();
      onDone();
    } catch (e) {
      setErr(e?.message || 'Merge failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ borderTop: '1px solid var(--color-border-primary)', paddingTop: 16 }}>
      <div style={{ fontSize: 13, fontWeight: 600 }}>Merge into the app project</div>
      <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', margin: '4px 0 8px' }}>
        If this CMS work belongs to a product that already has a project, merge it there: one project, with the CMS team working on its CMS part.
      </div>
      <select aria-label="Merge into" style={inputStyle} value={into} onChange={(e) => setInto(e.target.value)}>
        <option value="">Choose the project…</option>
        {options.map(({ p, match }) => <option key={p.id} value={p.id}>{match ? '★ ' : ''}{p.name} ({partsLabel(projectParts(p))})</option>)}
      </select>
      {into && (
        <div style={{ fontSize: 12, marginTop: 8, color: 'var(--color-text-secondary)' }}>
          {previewQ.isPending ? 'Checking what moves…'
            : previewQ.isError ? <span style={{ color: 'var(--c-red)' }}>{previewQ.error?.message || 'Couldn’t check this merge'}</span>
            : pv.stage_clash > 0 ? <span style={{ color: 'var(--c-red)' }}>Both projects have CMS journey steps. Finish or clear one journey first.</span>
            : blocked ? <span style={{ color: 'var(--c-red)' }}>This project has WBS tasks or builds, so it can’t be merged.</span>
            : <>Moves {moving.length ? moving.join(', ') : 'nothing but the CMS part'}. {pv.members - pv.new_members > 0 ? `${pv.members - pv.new_members} member${pv.members - pv.new_members === 1 ? ' is' : 's are'} already on ${target?.name}. ` : ''}</>}
        </div>
      )}
      {err && <div role="alert" style={{ fontSize: 12, color: 'var(--c-red)', marginTop: 8 }}>{err}</div>}
      <div style={{ marginTop: 8 }}>
        <button style={ghostButton} disabled={!pv || blocked || busy} onClick={merge}>{busy ? 'Merging…' : 'Merge'}</button>
      </div>
    </div>
  );
}

/* Edit a project's name, parts, team and brand. */
export function EditProjectModal({ project, isAdmin = false, allProjects = [], canMoveTeam, teams, brands, isSubmitting, onUpdate, onClose, variant = 'modal' }) {
  const [edit, setEdit] = useState({
    name: project.name,
    parts: projectParts(project),
    cmsKind: project.cmsKind || 'website',
    cmsTeam: project.cmsTeamId || defaultCmsTeam(teams),
    team: project.teamId || '',
    brand: project.brandId || '',
    startDate: project.startDate || '',
    targetDate: project.targetCompletionDate || '',
  });
  const set = (k, v) => setEdit((e) => ({ ...e, [k]: v }));
  const datesBad = !!(edit.startDate && edit.targetDate && edit.targetDate < edit.startDate);
  const invalid = !edit.name.trim() || datesBad || isSubmitting;
  async function save() {
    if (invalid) return;
    const patch = { name: edit.name.trim(), ...partsPatch(edit.parts, edit.cmsKind, edit.cmsTeam) };
    const before = projectParts(project);
    const cmsOnly = edit.parts.length === 1 && edit.parts[0] === 'cms';
    if (cmsOnly && hasWbs(project) && project.wbsEnabled &&
      !await confirmAction('With only the CMS part, this project has no WBS. Its WBS will be hidden (its items are kept). Continue?')) return;
    if (before.includes('cms') && !edit.parts.includes('cms') &&
      !await confirmAction('Without the CMS part, this project’s CMS tasks and journey are hidden (they are kept). Continue?')) return;
    if (canMoveTeam) patch.team_id = edit.team || null;
    if (brands.length) patch.brand_id = edit.brand || null;
    // only sent when changed, so saving other details never depends on the dates migration
    if ((edit.startDate || null) !== (project.startDate || null)) patch.start_date = edit.startDate || null;
    if ((edit.targetDate || null) !== (project.targetCompletionDate || null)) patch.target_completion_date = edit.targetDate || null;
    const ok = await onUpdate(project.id, patch);
    // on the Settings page the form stays open after saving
    if (ok && variant !== 'section') onClose();
  }
  return (
    <ModalShell
      variant={variant}
      onClose={onClose}
      title={variant === 'section' ? 'Project details' : 'Edit project'}
      subtitle={variant === 'section' ? 'Name, parts, team, brand and dates' : project.name}
      maxWidth={520}
      footer={(
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          {variant !== 'section' && <button style={ghostButton} onClick={onClose}>Cancel</button>}
          <button style={primaryButton(invalid)} disabled={invalid} onClick={save}>{isSubmitting ? 'Saving…' : 'Save'}</button>
        </div>
      )}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div>
          <label style={labelStyle} htmlFor="edit-project-name">Name</label>
          <input id="edit-project-name" style={inputStyle} autoFocus value={edit.name} onChange={(e) => set('name', e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
        </div>
        <div>
          <label style={labelStyle}>Parts</label>
          <PartsPicker idPrefix="edit-parts" value={edit.parts} onChange={(v) => set('parts', v)} />
          <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginTop: 4 }}>
            Web and Mobile are planned in the WBS by the project’s team. CMS is tracked as CMS tasks.
          </div>
        </div>
        {edit.parts.includes('cms') && (
          <div style={{ display: 'grid', gridTemplateColumns: edit.parts.length > 1 ? '1fr 1fr' : '1fr', gap: 12 }}>
            <div>
              <label style={labelStyle}>CMS project type</label>
              <CmsKindSelect value={edit.cmsKind} onChange={(v) => set('cmsKind', v)} />
            </div>
            {edit.parts.length > 1 && (
              <div>
                <label style={labelStyle} htmlFor="edit-project-cms-team">CMS done by</label>
                <select id="edit-project-cms-team" style={inputStyle} value={edit.cmsTeam} onChange={(e) => set('cmsTeam', e.target.value)}>
                  <option value="">No team</option>
                  {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </div>
            )}
          </div>
        )}
        {canMoveTeam && (
          <div>
            <label style={labelStyle} htmlFor="edit-project-team">Team</label>
            <select id="edit-project-team" style={inputStyle} value={edit.team} onChange={(e) => set('team', e.target.value)}>
              <option value="">No team</option>
              {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
        )}
        {brands.length > 0 && (
          <div>
            <label style={labelStyle}>Brand</label>
            <BrandSelect brands={brands} value={edit.brand} onChange={(v) => set('brand', v)} />
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div>
            <label style={labelStyle} htmlFor="edit-project-start">Start date</label>
            <input id="edit-project-start" type="date" style={inputStyle} value={edit.startDate} onChange={(e) => set('startDate', e.target.value)} />
          </div>
          <div>
            <label style={labelStyle} htmlFor="edit-project-target">Estimated completion</label>
            <input id="edit-project-target" type="date" style={{ ...inputStyle, borderColor: datesBad ? 'var(--c-red)' : undefined }} value={edit.targetDate} min={edit.startDate || undefined} onChange={(e) => set('targetDate', e.target.value)} />
          </div>
          <div style={{ gridColumn: '1 / -1', fontSize: 12, color: datesBad ? 'var(--c-red)' : 'var(--color-text-tertiary)' }}>
            {datesBad ? 'Estimated completion can’t be before the start date.' : 'Shown on the project card. Left empty, the card uses the created date and the latest WBS completion milestone (marked *).'}
          </div>
        </div>
        {isAdmin && isCmsProject(project) && (
          <MergeIntoSection project={project} allProjects={allProjects} onDone={onClose} />
        )}
      </div>
    </ModalShell>
  );
}

/* A project's QA checklist, members and (Admins) client link. */
export function ManageProjectModal({ project, isAdmin, user, items, profiles, members, isSubmitting, onAddItem, onDeleteItem, onAddMember, onUpdateMember, onRemoveMember, onClose, variant = 'modal' }) {
  const [label, setLabel] = useState('');
  const typeColor = project.type === 'web' ? 'var(--c-amber)' : 'var(--c-green)';
  function addItem() {
    if (!label.trim()) return;
    onAddItem(label.trim(), items.length);
    setLabel('');
  }
  return (
    <ModalShell
      variant={variant}
      onClose={onClose}
      title="Manage project"
      subtitle={project.name}
      maxWidth={720}
      footer={variant === 'section' ? null : <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button style={ghostButton} onClick={onClose}>Done</button></div>}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div>
          <div style={{ ...labelStyle, marginBottom: 8 }}>QA checklist</div>
          {items.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginBottom: 8 }}>
              No checklist items — QA can mark this release complete without a checklist.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
              {items.map((it) => (
                <div key={it.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, padding: '8px 12px', background: 'var(--color-background-secondary)', borderRadius: 8 }}>
                  <span style={{ color: typeColor }}>✓</span>
                  <span style={{ flex: 1 }}>{it.label}</span>
                  <button
                    onClick={() => onDeleteItem(it.id)}
                    style={{ background: 'none', border: 'none', color: 'var(--c-red)', cursor: 'pointer', fontSize: 12, fontFamily: 'inherit' }}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              style={{ ...inputStyle, flex: 1 }}
              value={label}
              placeholder="e.g. Smoke test passed"
              aria-label="New checklist item"
              onChange={(e) => setLabel(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && addItem()}
            />
            <button style={ghostButton} disabled={!label.trim()} onClick={addItem}>Add item</button>
          </div>
        </div>

        <ProjectMembersSection
          project={project}
          profiles={profiles}
          members={members}
          canManage={managesProject(user, project)}
          currentUser={user}
          isSubmitting={isSubmitting}
          onAddMember={onAddMember}
          onUpdateMember={onUpdateMember}
          onRemoveMember={onRemoveMember}
        />

        {managesProject(user, project) && <ClientLinkSection projectId={project.id} />}
      </div>
    </ModalShell>
  );
}

export function ProjectMembersSection({
  project,
  profiles,
  members,
  canManage,
  currentUser,
  isSubmitting,
  onAddMember,
  onUpdateMember,
  onRemoveMember,
}) {
  const [adding, setAdding] = useState(false);
  const [pick, setPick] = useState('');
  const [role, setRole] = useState('developer');
  const [expires, setExpires] = useState('');

  const profileById = useMemo(() => {
    const m = {};
    (profiles || []).forEach((p) => (m[p.id] = p));
    return m;
  }, [profiles]);

  const memberUserIds = new Set(members.map((m) => m.userId));
  // anyone (from any team) who isn't already a member. Admins and Project
  // Managers see every project without being members, so they aren't offered.
  const addable = (profiles || [])
    .filter((p) => p.role !== 'Admin' && p.role !== PM_ROLE && !memberUserIds.has(p.id))
    .sort((a, b) => a.name.localeCompare(b.name));

  const home = members.filter((m) => m.accessType !== 'support');
  const support = members.filter((m) => m.accessType === 'support');

  const active = (m) => !m.expiresAt || new Date(m.expiresAt).getTime() > Date.now();
  const fmt = (iso) => (iso ? new Date(iso).toLocaleDateString() : null);

  function submitAdd() {
    if (!pick) return;
    const picked = profileById[pick];
    // a member from another team is a temporary "support" grant
    const accessType = picked && picked.teamId === project.teamId ? 'home' : 'support';
    onAddMember({
      project_id: project.id,
      user_id: pick,
      project_role: role,
      access_type: accessType,
      expires_at: accessType === 'support' && expires ? new Date(expires).toISOString() : null,
    });
    setPick('');
    setRole('developer');
    setExpires('');
    setAdding(false);
  }

  function extend(m) {
    const base = m.expiresAt && new Date(m.expiresAt) > new Date() ? new Date(m.expiresAt) : new Date();
    base.setDate(base.getDate() + 30);
    onUpdateMember(m.id, { expires_at: base.toISOString() });
  }

  const chip = (text, color) => (
    <span
      style={{
        fontSize: 12,
        fontWeight: 700,
        padding: '1px 8px',
        borderRadius: 999,
        color,
        background: tint(color, 10),
      }}
    >
      {text}
    </span>
  );

  const roleColor = { qa: 'var(--c-indigo)', lead: 'var(--c-amber)', developer: 'var(--c-green)', viewer: 'var(--c-slate)' };

  const memberRow = (m) => {
    const p = profileById[m.userId];
    const expired = !active(m);
    return (
      <div
        key={m.id}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '8px 0',
          borderTop: '1px solid var(--color-border-primary)',
          opacity: expired ? 0.5 : 1,
        }}
      >
        <Avatar name={p?.name || '?'} size={24} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 500 }}>{p?.name || 'Unknown user'}</div>
          <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
            {p?.email}
          </div>
        </div>
        {chip((m.projectRole || 'developer').toUpperCase(), roleColor[m.projectRole] || 'var(--c-slate)')}
        {m.accessType === 'support' &&
          chip(m.expiresAt ? `until ${fmt(m.expiresAt)}` : 'no end date', expired ? 'var(--c-red)' : 'var(--c-violet)')}
        {canManage && (
          <div style={{ display: 'flex', gap: 8 }}>
            {m.accessType === 'support' && (
              <button
                style={{ ...ghostButton, padding: '4px 8px', fontSize: 12 }}
                disabled={isSubmitting}
                onClick={() => extend(m)}
                title="Extend access by 30 days"
              >
                +30d
              </button>
            )}
            <button
              style={{ ...ghostButton, padding: '4px 8px', fontSize: 12, color: 'var(--c-red)', borderColor: tint('var(--c-red)', 27) }}
              disabled={isSubmitting || m.userId === currentUser?.id}
              onClick={() => onRemoveMember(m.id)}
              title={m.userId === currentUser?.id ? "You can't remove yourself" : 'Remove from project'}
            >
              Remove
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div style={{ marginTop: 16, borderTop: '0.5px solid var(--color-border-primary)', paddingTop: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <div style={{ ...labelStyle, margin: 0 }}>
          Members <span style={{ color: 'var(--color-text-tertiary)' }}>· {members.length}</span>
        </div>
        {canManage && (
          <button style={{ ...ghostButton, padding: '4px 12px', fontSize: 12 }} onClick={() => setAdding((v) => !v)}>
            {adding ? 'Cancel' : '+ Add member'}
          </button>
        )}
      </div>

      {adding && (
        <div style={{ ...card, padding: 12, marginBottom: 12, background: 'var(--color-background-secondary)' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div style={{ flex: '2 1 180px' }}>
              <div style={{ ...labelStyle }}>Person (any team)</div>
              <select style={inputStyle} value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">Select…</option>
                {addable.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.role}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ flex: '1 1 110px' }}>
              <div style={{ ...labelStyle }}>Role here</div>
              <select style={inputStyle} value={role} onChange={(e) => setRole(e.target.value)}>
                <option value="developer">Developer</option>
                <option value="qa">QA</option>
                <option value="lead">Lead</option>
                <option value="viewer">Viewer</option>
              </select>
            </div>
          </div>
          {pick && profileById[pick]?.teamId !== project.teamId && (
            <div style={{ marginTop: 8 }}>
              <div style={{ ...labelStyle }}>
                Support access ends <span style={{ color: 'var(--color-text-tertiary)' }}>(blank = no end date)</span>
              </div>
              <input type="date" style={{ ...inputStyle, width: 'auto' }} value={expires} onChange={(e) => setExpires(e.target.value)} />
              <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginTop: 4 }}>
                This person is from another team — they'll get temporary <strong>support</strong> access that expires on this date.
              </div>
            </div>
          )}
          <button style={{ ...primaryButton(!pick), marginTop: 12 }} disabled={!pick || isSubmitting} onClick={submitAdd}>
            Add to project
          </button>
        </div>
      )}

      {members.length === 0 ? (
        <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
          No members yet — only Admins can see this project until members are added.
        </div>
      ) : (
        <>
          {home.map(memberRow)}
          {support.length > 0 && (
            <>
              <div style={{ ...labelStyle, marginTop: 12, marginBottom: 0 }}>
                Support (temporary) <span style={{ color: 'var(--color-text-tertiary)' }}>· {support.length}</span>
              </div>
              {support.map(memberRow)}
            </>
          )}
        </>
      )}
    </div>
  );
}

function ClientLinkSection({ projectId }) {
  const [link, setLink] = useState(undefined); // undefined=loading, null=none
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .fetchClientLink(projectId)
      .then((l) => !cancelled && setLink(l || null))
      .catch(() => !cancelled && setLink(null));
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const url = link ? `${window.location.origin}/?client=${link.token}` : '';

  async function create() {
    setBusy(true);
    try {
      setLink(await api.createClientLink(projectId));
    } finally {
      setBusy(false);
    }
  }
  async function toggle() {
    if (!link) return;
    const v = !link.show_open_bugs;
    await api.updateClientLink(link.id, { show_open_bugs: v });
    setLink({ ...link, show_open_bugs: v });
  }
  async function revoke() {
    if (!link || !await confirmAction('Revoke this client link? The shared URL will stop working.')) return;
    await api.deleteClientLink(link.id);
    setLink(null);
  }
  function copy() {
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--color-border-primary)' }}>
      <div style={{ ...labelStyle, marginBottom: 8 }}>Client portal link</div>
      {link === undefined ? (
        <SkeletonList rows={2} height={40} />
      ) : !link ? (
        <button style={ghostButton} disabled={busy} onClick={create}>
          {busy ? 'Creating…' : 'Create client link'}
        </button>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 8 }}>
            <input readOnly value={url} style={{ ...inputStyle, flex: 1, fontSize: 12 }} onFocus={(e) => e.target.select()} />
            <button style={ghostButton} onClick={copy}>
              {copied ? 'Copied!' : 'Copy'}
            </button>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={link.show_open_bugs} onChange={toggle} />
            Show open bug count to the client
          </label>
          <button
            onClick={revoke}
            style={{ ...ghostButton, marginTop: 12, padding: '4px 12px', fontSize: 12, color: 'var(--c-red)', borderColor: tint('var(--c-red)', 27) }}
          >
            Revoke link
          </button>
        </>
      )}
    </div>
  );
}

