/* Releases + Bugs feature — submit/edit/detail modals, the release detail tabs
   (details / bugs / comments / checklist), and bug threads.
   Moved verbatim out of ReleaseTracker.jsx (Phase 0 mechanical split). */
import { useState, useEffect, useCallback, useRef } from 'react';
import { groupBugs, bugStageLine, BUG_STAGES } from '@shared/bugStages.js';
import { ParkBox } from '@shared/ParkBox.jsx';
import { managesProject } from '@shared/permissions.js';
import * as api from '@/api.js';
import {
  card,
  inputStyle,
  labelStyle,
  ghostButton,
  primaryButton,
  ModalShell,
  SideBox,
  StatusBadge,
  BugStatusBadge,
  DotPill,
  SeverityBadge,
  Avatar,
  CountBadge,
  TypeBadge,
  Info,
} from '@/ui.jsx';
import { Field, sideHead, TagChip, SlaBadge, statusSince, onTabListKeyDown } from '@shared/ui-kit.jsx';
import { BugActions, ProposedCloseBanner, BugTimeline } from '@shared/bug-actions.jsx';
import {
  STATUSES,
  nextStatuses,
  TRANSITION_LABELS,
  isReadOnly,
  SEVERITIES,
  SEVERITY_ORDER,
  BUG_STATUSES,
  BUG_TAGS,
  BUG_FEATURES,
  RELEASE_TYPES,
  RELEASE_TYPE_ORDER,
  RELEASE_COMPONENTS,
  wbsPlatformForRelease,
  partKey,
  samePart,
  ENVIRONMENTS,
  RELEASE_TYPES_BY_PLATFORM,
  platformsForProjectType,
  platformForReleaseType,
  projectTypeLabel,
  projectPartsLabel,
  EDIT_WINDOW_HOURS,
  withinEditWindow,
  linkIssue,
  slaLevel,
  bugSlaLevel,
  humanizeSince,
  formatVersion,
  isSqaTrack,
  isActiveBug,
  wbsTrackLabel,
  WBS_TRACK_ORDER, tint } from '@/constants.js';
import { IconDownload, IconExternal } from '@/icons.jsx';
import { SkeletonList } from '@shared/dashboard-kit.jsx';

/* Inline "add new WBS task" list used inside the Submit modal — each row is a
   title + WBS tab (Original scope, Improvements, Upsell, Support) + module. New
   items are created under the release's WBS platform on that tab, linked, and
   set to In QA on submit. */
function NewTaskList({ title, items, modulesByTrack = {}, tracks = ['scope'], onAdd, onSet, onRemove, requireModule }) {
  return (
    <Field label={title}>
      {items.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 8 }}>
          {items.map((it, i) => {
            const moduleBad = requireModule && it.title.trim() && !it.module.trim();
            const modules = modulesByTrack[it.track || 'scope'] || [];
            const hasModules = modules.length > 0;
            return (
              <div key={i} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  style={{ ...inputStyle, flex: '2 1 180px' }}
                  value={it.title}
                  placeholder="Task title *"
                  onChange={(e) => onSet(i, 'title', e.target.value)}
                />
                {tracks.length > 1 && (
                  <select
                    aria-label="WBS tab"
                    title="Which WBS tab this work belongs to"
                    style={{ ...inputStyle, flex: '1 1 140px' }}
                    value={it.track || 'scope'}
                    onChange={(e) => { onSet(i, 'track', e.target.value); onSet(i, 'module', ''); }}
                  >
                    {tracks.map((t) => <option key={t} value={t}>{wbsTrackLabel(t)}</option>)}
                  </select>
                )}
                {hasModules ? (
                  <select
                    style={{ ...inputStyle, flex: '1 1 120px', borderColor: moduleBad ? 'var(--c-red)' : 'var(--color-border-tertiary)' }}
                    value={it.module}
                    onChange={(e) => {
                      if (e.target.value !== '__new__') return onSet(i, 'module', e.target.value);
                      const name = window.prompt('New module name')?.trim();
                      if (name) onSet(i, 'module', name);
                    }}
                  >
                    <option value="">Module…</option>
                    {modules.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                    {it.module && !modules.includes(it.module) && <option value={it.module}>{it.module}</option>}
                    <option value="__new__">+ New module…</option>
                  </select>
                ) : (
                  // no existing modules (creating a fresh WBS) → free-text module
                  <input
                    style={{ ...inputStyle, flex: '1 1 120px', borderColor: moduleBad ? 'var(--c-red)' : 'var(--color-border-tertiary)' }}
                    value={it.module}
                    placeholder={requireModule ? 'Module *' : 'Module'}
                    onChange={(e) => onSet(i, 'module', e.target.value)}
                  />
                )}
                <button type="button" onClick={() => onRemove(i)} title="Remove" style={{ ...ghostButton, padding: '0 12px', color: 'var(--c-red)', borderColor: tint('var(--c-red)', 27) }}>✕</button>
              </div>
            );
          })}
        </div>
      )}
      <button type="button" onClick={onAdd} style={{ ...ghostButton, padding: '8px 12px', fontSize: 12 }}>+ Add task</button>
      <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginTop: 8 }}>
        Created under this platform on the chosen tab, linked to the release, and set to <strong>In QA</strong>.
      </div>
    </Field>
  );
}

/* 1.2.3, v1.2, 1.0.0+14, 1.0.7 (32), 1.0.0 + 13 */
const VERSION_RE = /^v?\d+(\.\d+){0,3}(\s?[+(]\s?[0-9A-Za-z.]+\)?)?$/;

/* the build form's WBS tasks, grouped by module like the time-log picker:
   a sticky module header with "Select all N", then the module's tasks */
function TaskGroups({ tasks, selected, onToggle, onSet }) {
  const groups = [];
  tasks.forEach((t) => {
    const label = [t.track && t.track !== 'scope' ? wbsTrackLabel(t.track) : '', t.module || 'No module'].filter(Boolean).join(' · ');
    const g = groups.find((x) => x.label === label);
    if (g) g.items.push(t); else groups.push({ label, items: [t] });
  });
  const sel = new Set(selected);
  return (
    <div style={{ border: '1px solid var(--color-border-tertiary)', borderRadius: 10, overflow: 'hidden', background: 'var(--color-background-primary)' }}>
      <div style={{ maxHeight: 320, overflowY: 'auto' }}>
        {groups.map((g) => {
          const n = g.items.filter((t) => sel.has(t.id)).length;
          const all = n === g.items.length;
          return (
            <div key={g.label}>
              <div style={{ position: 'sticky', top: 0, zIndex: 1, display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', fontSize: 11, fontWeight: 700, letterSpacing: '0.03em', textTransform: 'uppercase', color: 'var(--color-text-tertiary)', background: 'var(--color-background-secondary)' }}>
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.label} · {g.items.length}</span>
                {g.items.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      const ids = g.items.map((t) => t.id);
                      onSet(all ? selected.filter((id) => !ids.includes(id)) : [...new Set([...selected, ...ids])]);
                    }}
                    style={{ border: 'none', background: 'none', padding: 0, fontSize: 11, fontWeight: 600, textTransform: 'none', letterSpacing: 0, color: 'var(--brand)', cursor: 'pointer' }}
                  >
                    {all ? 'Clear' : `Select all ${g.items.length}`}
                  </button>
                )}
              </div>
              {g.items.map((t) => {
                const on = sel.has(t.id);
                return (
                  <label key={t.id} className="mgr-row" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 10px', fontSize: 13, cursor: 'pointer', background: on ? 'var(--color-background-secondary)' : undefined }}>
                    <input type="checkbox" checked={on} onChange={() => onToggle(t.id)} style={{ margin: 0, flexShrink: 0 }} />
                    <span style={{ flex: 1, minWidth: 0, fontWeight: on ? 600 : 400 }}>{t.title}</span>
                  </label>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SubmitModal({ projects, sentBackReleases = [], bugs = [], isSubmitting, onClose, onSubmit, variant = 'modal', prefillFrom = null }) {
  const projectById = (id) => projects.find((x) => x.id === id);
  // a sent-back build's "Submit the fixed build" starts from that build (audit stage 4)
  const from = prefillFrom && projects.some((x) => x.id === prefillFrom.projectId) ? prefillFrom : null;
  // CMS-only projects don't get builds (audit stage 6)
  const firstProject = from ? projectById(from.projectId) : (projects.find((p) => p.type !== 'cms') || projects[0]);
  const initPlatform = from?.platform && RELEASE_TYPES_BY_PLATFORM[from.platform]
    ? from.platform
    : firstProject
      ? platformsForProjectType(firstProject.type)[0]
      : 'Mobile';

  const [form, setForm] = useState({
    projectId: firstProject ? firstProject.id : '',
    platform: initPlatform,
    version: '',
    releaseType: from?.releaseType && RELEASE_TYPES_BY_PLATFORM[initPlatform].includes(from.releaseType) ? from.releaseType : RELEASE_TYPES_BY_PLATFORM[initPlatform][0],
    environment: from?.environment || 'Production',
    component: from?.component || 'Web Application',
    componentOther: '',
    linkUrl: '',
    releaseNotes: '',
    additionalNote: '',
    wbsPlatformType: from?.wbsPlatformType || '',
  });
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  // the sent-back build may arrive after the form opens: apply it once when it does
  const appliedFrom = useRef(from?.id || null);
  useEffect(() => {
    if (!from || appliedFrom.current === from.id) return;
    appliedFrom.current = from.id;
    const p = projectById(from.projectId);
    const plat = from.platform && RELEASE_TYPES_BY_PLATFORM[from.platform] ? from.platform : p ? platformsForProjectType(p.type)[0] : 'Mobile';
    setForm((f) => ({
      ...f,
      projectId: from.projectId,
      platform: plat,
      releaseType: from.releaseType && RELEASE_TYPES_BY_PLATFORM[plat].includes(from.releaseType) ? from.releaseType : RELEASE_TYPES_BY_PLATFORM[plat][0],
      environment: from.environment || f.environment,
      component: from.component || f.component,
      wbsPlatformType: from.wbsPlatformType || f.wbsPlatformType,
    }));
  }, [from?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [wbsItems, setWbsItems] = useState([]);
  const [selectedTasks, setSelectedTasks] = useState([]); // item ids
  const [newItems, setNewItems] = useState([]); // inline new tasks: [{title, module, track}]
  const [creatingWbs, setCreatingWbs] = useState(false); // no-WBS branch: user chose "Create WBS"

  const project = projectById(form.projectId);

  // load the project's WBS items once; matching derives from Platform/Component
  useEffect(() => {
    let cancelled = false;
    setSelectedTasks([]);
    if (!project?.wbsEnabled) {
      setWbsItems([]);
      return;
    }
    api
      .fetchWbsItems(project.id)
      .then((list) => !cancelled && setWbsItems(list))
      .catch(() => !cancelled && setWbsItems([]));
    return () => {
      cancelled = true;
    };
  }, [project?.id, project?.wbsEnabled]);

  const toggleTask = (id) =>
    setSelectedTasks((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const platforms = project ? platformsForProjectType(project.type) : ['Mobile'];
  const allowedTypes = RELEASE_TYPES_BY_PLATFORM[form.platform] || RELEASE_TYPE_ORDER;
  // TestFlight builds are distributed through App Store Connect, so their link is
  // optional — only APK / Web require a download link.
  const linkOptional = form.releaseType === 'testflight';
  const linkErr = linkIssue(form.linkUrl, !linkOptional);
  const linkLabel =
    (form.releaseType === 'apk'
      ? 'APK download link'
      : form.releaseType === 'testflight'
      ? 'TestFlight link'
      : 'Web link') + (linkOptional ? ' (optional)' : '');

  function selectProject(id) {
    const p = projectById(id);
    const plats = p ? platformsForProjectType(p.type) : ['Mobile'];
    const platform = plats[0];
    setForm((f) => ({
      ...f,
      projectId: id,
      platform,
      releaseType: RELEASE_TYPES_BY_PLATFORM[platform][0],
    }));
  }

  function selectPlatform(platform) {
    setForm((f) => ({
      ...f,
      platform,
      releaseType: RELEASE_TYPES_BY_PLATFORM[platform][0],
    }));
  }

  // the component value actually stored on a release (web only; '' for mobile)
  const resolvedComponent =
    form.platform === 'Web'
      ? form.component === 'Other'
        ? form.componentOther.trim()
        : form.component
      : '';

  // WBS matching — the platform bucket this release's work belongs to, derived
  // from Platform/Component, matched (case-insensitive) against the project's
  // WBS platform tags.
  const derivedWbsPlatform = wbsPlatformForRelease(form.platform, resolvedComponent);
  const wbsEnabled = !!project?.wbsEnabled;
  const norm = (s) => String(s || '').trim().toLowerCase();
  // design / marketing items aren't built into releases. Work on the extra tabs
  // (improvements / upsell / support) may carry no platform — it can ship in any
  // build, so it's offered on every platform instead of never being linkable.
  // same part by samePart(): a "Web Application" build finds the WBS's "Web App" tasks
  const matchingItems = wbsItems.filter(
    (i) => isSqaTrack(i.track) && derivedWbsPlatform &&
      (samePart(i.platformType, derivedWbsPlatform) || (i.track !== 'scope' && !norm(i.platformType)))
  );
  // the WBS's own name for this part (new tasks join that group, not a new one)
  const wbsPartLabel = matchingItems.find((i) => norm(i.platformType))?.platformType || derivedWbsPlatform;
  // this project's own web parts (from its WBS) that aren't a standard choice:
  // offered as choices, so nobody has to type a name that may not match
  const projectWebParts = [];
  wbsItems.forEach((i) => {
    const name = String(i.platformType || '').trim();
    const k = partKey(name);
    if (!k || k === 'mobileapp' || /mobile/i.test(name)) return;
    if (RELEASE_COMPONENTS.some((c) => samePart(c, name)) || projectWebParts.some((n) => samePart(n, name))) return;
    projectWebParts.push(name);
  });
  const wbsWebParts = [...new Set(wbsItems.map((i) => String(i.platformType || '').trim()).filter((n) => n && !/mobile/i.test(n) && partKey(n) !== 'mobileapp'))];
  const hasMatchingWbs = matchingItems.length > 0;
  // tabs a build can add new work to (SQA-tested ones; support only when it's on)
  const newItemTracks = WBS_TRACK_ORDER.filter((t) => isSqaTrack(t) && (t !== 'support' || project?.ongoingSupport));
  // existing modules under this platform, per tab (for the new-task module picker)
  const modulesByTrack = {};
  matchingItems.forEach((i) => {
    if (!i.module) return;
    const list = (modulesByTrack[i.track] = modulesByTrack[i.track] || []);
    if (!list.includes(i.module)) list.push(i.module);
  });
  // selectable existing tasks: non-milestone, not already in QA/completed
  const wbsTasks = matchingItems.filter(
    (t) => t.type !== 'milestone' && !['in_qa', 'completed'].includes(t.status)
  );
  const validNewItems = newItems.filter((n) => n.title.trim());

  // reset the picker + new-task drafts whenever the target WBS bucket changes
  useEffect(() => {
    setSelectedTasks([]);
    setNewItems([]);
    setCreatingWbs(false);
  }, [derivedWbsPlatform, project?.id]);

  const addNewItem = () => setNewItems((n) => [...n, { title: '', module: '', track: 'scope' }]);
  const setNewItem = (i, k, v) => setNewItems((n) => n.map((it, idx) => (idx === i ? { ...it, [k]: v } : it)));
  const removeNewItem = (i) => setNewItems((n) => n.filter((_, idx) => idx !== i));

  // follow-up detection: open sent-back cycles for this project on the same
  // stream. Mobile = one stream (APK + TestFlight). Web = one stream PER
  // component (Web App / Admin Dashboard / Landing Page / Other), so a web
  // follow-up only supersedes priors of the same component.
  const priorSentBackList = sentBackReleases.filter(
    (r) =>
      r.projectId === form.projectId &&
      r.platform === form.platform &&
      (form.platform !== 'Web' || samePart(r.component, resolvedComponent))
  );
  const priorSentBack = priorSentBackList[0] || null;
  const priorOpenBugs = priorSentBackList.reduce(
    (n, r) => n + bugs.filter((b) => b.releaseId === r.id && b.status !== 'verified').length,
    0
  );
  const priorVersions = priorSentBackList.map((r) => formatVersion(r.version)).join(', ');

  // fixed bugs on this stream that QA hasn't verified yet (any build, any status)
  const [fixedBugs, setFixedBugs] = useState([]);
  useEffect(() => {
    let live = true;
    setFixedBugs([]);
    if (!form.projectId || !form.platform) return undefined;
    api.fetchFixedBugsForStream(form.projectId, form.platform, form.platform === 'Web' ? resolvedComponent : '')
      .then((list) => { if (live) setFixedBugs(list); }, () => {});
    return () => { live = false; };
  }, [form.projectId, form.platform, resolvedComponent]);
  // the ones a sent-back cycle already carries are listed there, not twice
  const priorIds = new Set(priorSentBackList.map((r) => r.id));
  const fixedToRetest = fixedBugs.filter((b) => !bugs.some((x) => x.id === b.id && priorIds.has(x.releaseId)));

  // No new tasks needed (a bug-fix build) when there's a sent-back cycle to follow
  // up, or fixed bugs waiting for QA to re-test — even if every WBS task is done.
  const bugFixEligible = hasMatchingWbs && (priorSentBackList.length > 0 || fixedToRetest.length > 0);
  const isWeb = form.platform === 'Web';
  const componentBad =
    isWeb && form.component === 'Other' && !form.componentOther.trim();

  // WBS section state: 'link' (matching WBS → pick/add), 'create' (no match, user
  // is adding items → creates the WBS), or 'skip' (no match, plain release notes)
  // CMS projects have no WBS: always a plain release with notes
  const isCms = project?.type === 'cms';
  const wbsMode = isCms ? 'skip' : hasMatchingWbs ? 'link' : creatingWbs ? 'create' : 'skip';
  const wbsInvalid =
    wbsMode === 'link'
      ? !bugFixEligible && selectedTasks.length === 0 && validNewItems.length === 0
      : wbsMode === 'create'
      ? validNewItems.length === 0 || validNewItems.some((n) => !n.module.trim())
      : !form.releaseNotes.trim(); // 'skip' → plain release needs notes
  // version (audit stage 6): a number like 1.2.3 or 1.2.3+45 / 1.2.3 (45); required for
  // mobile builds, suggested for web links (one team names web releases by date)
  const versionOk = VERSION_RE.test(form.version.trim());
  const versionBad = !!form.version.trim() && !versionOk && form.platform === 'Mobile';
  const invalid =
    !form.projectId || !form.version.trim() || versionBad || componentBad || !!linkErr || wbsInvalid;

  function submit() {
    if (invalid) return;
    const picked =
      wbsMode === 'link'
        ? wbsTasks.filter((t) => selectedTasks.includes(t.id)).map((t) => ({ id: t.id, name: t.title }))
        : [];
    const newWbsItems =
      wbsMode === 'link' || wbsMode === 'create'
        ? validNewItems.map((n) => ({ title: n.title.trim(), module: n.module.trim(), track: n.track || 'scope' }))
        : [];
    onSubmit({
      ...form,
      component: resolvedComponent,
      wbsPlatformType: wbsPartLabel,
      wbsTasks: picked,
      newWbsItems,
      fixedBugs: picked.length || newWbsItems.length ? [] : fixedToRetest,
    });
  }

  if (projects.length === 0) {
    return (
      <ModalShell onClose={onClose} variant={variant} pageWidth={760} backLabel="Builds" title="Submit a build">
        <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
          No projects exist yet. Ask an admin to create a project first.
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
          <button style={ghostButton} onClick={onClose}>
            Close
          </button>
        </div>
      </ModalShell>
    );
  }

  return (
    <ModalShell onClose={onClose} variant={variant} pageWidth={760} backLabel="Builds" title="Submit a build">
      <Field label="Project">
        <select
          style={inputStyle}
          value={form.projectId}
          onChange={(e) => selectProject(e.target.value)}
        >
          {projects.filter((p) => p.type !== 'cms' || p.id === form.projectId).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({projectPartsLabel(p)})
            </option>
          ))}
        </select>
      </Field>

      {priorSentBack && (
        <div
          style={{
            padding: '12px 12px',
            marginBottom: 12,
            borderRadius: 10,
            fontSize: 12,
            lineHeight: 1.5,
            color: 'var(--tone-warning-fg)',
            background: 'var(--color-background-secondary)',
            border: '1px solid var(--color-border-tertiary)',
          }}
        >
          You have {priorSentBackList.length} open {isWeb ? resolvedComponent : form.platform} QA cycle
          {priorSentBackList.length === 1 ? '' : 's'} (<strong>{priorVersions}</strong>)
          {priorOpenBugs ? <> with {bugStageLine(priorSentBackList.flatMap((r) => bugs.filter((b) => b.releaseId === r.id && b.status !== 'verified')))}</> : null}.
          {' '}Submitting closes {priorSentBackList.length === 1 ? 'it' : 'them all'} and moves those bugs onto this new build
          for QA to re-test.
        </div>
      )}

      {platforms.length > 1 && (
        <Field label="Platform">
          <div style={{ display: 'flex', gap: 8 }}>
            {platforms.map((pl) => {
              const active = form.platform === pl;
              return (
                <button
                  key={pl}
                  onClick={() => selectPlatform(pl)}
                  style={{
                    flex: 1,
                    padding: '8px 12px',
                    fontSize: 13,
                    fontWeight: 600,
                    borderRadius: 'var(--r-input)',
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    color: active ? '#fff' : 'var(--color-text-primary)',
                    background: active ? 'var(--brand)' : 'var(--color-background-primary)',
                    border: `1px solid ${active ? 'var(--brand)' : 'var(--color-border-tertiary)'}`,
                  }}
                >
                  {pl}
                </button>
              );
            })}
          </div>
        </Field>
      )}

      <div style={{ display: 'flex', gap: 16 }}>
        <div style={{ flex: 1 }}>
          <Field label="Version">
            <input
              style={{ ...inputStyle, ...(versionBad ? { borderColor: 'var(--danger)' } : {}) }}
              value={form.version}
              placeholder="e.g. 2.4.3 or 2.4.3+45"
              aria-invalid={versionBad || undefined}
              onChange={(e) => set('version', e.target.value)}
            />
            {form.version.trim() && !versionOk && (
              <div style={{ fontSize: 12, marginTop: 4, color: versionBad ? 'var(--danger)' : 'var(--color-text-tertiary)' }}>
                {versionBad ? 'Use the app’s version number, e.g. 2.4.3 or 2.4.3+45.' : 'Tip: a version number (2.4.3) makes builds easier to tell apart.'}
              </div>
            )}
          </Field>
        </div>
        <div style={{ flex: 1 }}>
          <Field label="Environment">
            <select
              style={inputStyle}
              value={form.environment}
              onChange={(e) => set('environment', e.target.value)}
            >
              {ENVIRONMENTS.map((env) => (
                <option key={env} value={env}>
                  {env}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </div>

      <Field label="Release type">
        <select
          style={inputStyle}
          value={form.releaseType}
          onChange={(e) => set('releaseType', e.target.value)}
        >
          {allowedTypes.map((t) => (
            <option key={t} value={t}>
              {RELEASE_TYPES[t].label}
            </option>
          ))}
        </select>
      </Field>

      {isWeb && (
        <Field label="Component">
          <select style={inputStyle} value={form.component} onChange={(e) => set('component', e.target.value)}>
            {RELEASE_COMPONENTS.filter((c) => c !== 'Other').map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
            {projectWebParts.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
            <option value="Other">Other</option>
          </select>
          {form.component === 'Other' && (
            <input
              style={{ ...inputStyle, marginTop: 8 }}
              value={form.componentOther}
              placeholder="Custom component name"
              onChange={(e) => set('componentOther', e.target.value)}
            />
          )}
        </Field>
      )}

      <Field label={linkLabel}>
        <input
          style={{
            ...inputStyle,
            borderColor:
              form.linkUrl && linkErr ? 'var(--c-red)' : 'var(--color-border-tertiary)',
          }}
          value={form.linkUrl}
          placeholder={
            form.releaseType === 'apk'
              ? 'https://drive.google.com/…  ·  Play Console  ·  S3'
              : 'https://…'
          }
          onChange={(e) => set('linkUrl', e.target.value)}
        />
        <div style={{ fontSize: 12, marginTop: (form.linkUrl && linkErr) || form.releaseType === 'apk' ? 6 : 0, color: 'var(--color-text-tertiary)' }}>
          {form.linkUrl && linkErr ? (
            <span style={{ color: 'var(--c-red)' }}>{linkErr}</span>
          ) : form.releaseType === 'apk' ? (
            'Paste a permanent download link — WeTransfer and other expiring links are not allowed.'
          ) : (
            ''
          )}
        </div>
      </Field>

      {/* WBS platform this release maps to (derived from Platform/Component) */}
      {!isCms && <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: '0 0 16px', padding: '8px 12px', borderRadius: 'var(--r-input)', background: 'var(--color-background-secondary)' }}>
        WBS platform:{' '}
        <strong style={{ color: 'var(--color-text-primary)' }}>{derivedWbsPlatform || '—'}</strong>
        {hasMatchingWbs ? (
          <span style={{ color: 'var(--tone-success-fg)' }}> · matched</span>
        ) : (
          <span style={{ color: 'var(--color-text-tertiary)' }}> · no matching WBS</span>
        )}
        {!hasMatchingWbs && isWeb && wbsWebParts.length > 0 && (
          <div style={{ marginTop: 4, color: 'var(--warning)' }}>
            This project’s WBS has {wbsWebParts.join(', ')}. Pick that part above to link its tasks.
          </div>
        )}
      </div>}

      {wbsMode === 'link' ? (
        <>
          <Field label={`WBS items (${selectedTasks.length} selected)${bugFixEligible ? ' — optional' : ''}`}>
            {bugFixEligible && (
              <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginBottom: 8, lineHeight: 1.5 }}>
                Leave empty for a <strong>bug-fix release</strong>
                {priorSentBack ? <> (fixes carried from v{priorSentBack.version})</> : null}. Select tasks only if this build also completes new WBS work.
                {fixedToRetest.length > 0 && (
                  <div style={{ marginTop: 6 }}>
                    {fixedToRetest.length} fixed bug{fixedToRetest.length === 1 ? '' : 's'} for QA to re-test:{' '}
                    {fixedToRetest.slice(0, 5).map((b) => `${b.title} (v${formatVersion(b.version)})`).join(' · ')}
                    {fixedToRetest.length > 5 ? ` · +${fixedToRetest.length - 5} more` : ''}
                  </div>
                )}
              </div>
            )}
            {wbsTasks.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
                {bugFixEligible
                  ? 'No feature tasks available — submit as a bug-fix release, or add new items below.'
                  : 'No available tasks on this platform — all are already in QA or complete. Add new items below.'}
              </div>
            ) : (
              <TaskGroups tasks={wbsTasks} selected={selectedTasks} onToggle={toggleTask} onSet={setSelectedTasks} />
            )}
          </Field>

          <NewTaskList
            title="Completed work not yet in the WBS (optional)"
            items={newItems}
            modulesByTrack={modulesByTrack}
            tracks={newItemTracks}
            onAdd={addNewItem}
            onSet={setNewItem}
            onRemove={removeNewItem}
          />

          <Field label="Additional note (optional)">
            <textarea
              style={{ ...inputStyle, resize: 'vertical' }}
              rows={2}
              value={form.additionalNote}
              placeholder="Anything QA should know beyond the task list…"
              onChange={(e) => set('additionalNote', e.target.value)}
            />
          </Field>
        </>
      ) : (
        <>
          {/* No matching WBS — offer to create one inline, or continue without */}
          {!isCms && <div style={{ padding: '12px 12px', marginBottom: 12, borderRadius: 10, fontSize: 12, lineHeight: 1.5, color: 'var(--color-text-secondary)', background: 'var(--color-background-secondary)', border: '1px solid var(--color-border-tertiary)' }}>
            <strong>No WBS found for {form.platform}{resolvedComponent ? ` · ${resolvedComponent}` : ''}.</strong>{' '}
            Create a new WBS for it (recommended), or continue without linking WBS items.
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button
                type="button"
                onClick={() => { setCreatingWbs(true); if (newItems.length === 0) addNewItem(); }}
                style={{ ...primaryButton(!derivedWbsPlatform), padding: '8px 12px', fontSize: 12 }}
                disabled={!derivedWbsPlatform}
              >
                Create WBS
              </button>
              <button
                type="button"
                onClick={() => { setCreatingWbs(false); setNewItems([]); }}
                style={{ ...ghostButton, padding: '8px 12px', fontSize: 12, ...(wbsMode === 'skip' ? { borderColor: 'var(--brand)', color: 'var(--brand)' } : {}) }}
              >
                Continue without
              </button>
            </div>
          </div>}

          {wbsMode === 'create' ? (
            <NewTaskList
              title={`New WBS items for ${derivedWbsPlatform}`}
              items={newItems}
              modulesByTrack={modulesByTrack}
              tracks={newItemTracks}
              onAdd={addNewItem}
              onSet={setNewItem}
              onRemove={removeNewItem}
              requireModule
            />
          ) : (
            <Field label="Release notes">
              <textarea
                style={{ ...inputStyle, resize: 'vertical' }}
                rows={4}
                value={form.releaseNotes}
                placeholder="What changed in this release?"
                onChange={(e) => set('releaseNotes', e.target.value)}
              />
            </Field>
          )}
        </>
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button style={ghostButton} onClick={onClose}>
          Cancel
        </button>
        <button
          style={primaryButton(invalid || isSubmitting)}
          disabled={invalid || isSubmitting}
          onClick={submit}
        >
          {isSubmitting ? 'Submitting…' : 'Submit'}
        </button>
      </div>
    </ModalShell>
  );
}

export function EditReleaseModal({ release, project, isSubmitting, onClose, onSave }) {
  const allowedTypes = RELEASE_TYPES_BY_PLATFORM[release.platform] || RELEASE_TYPE_ORDER;
  const [form, setForm] = useState({
    version: release.version,
    environment: release.environment || 'Production',
    releaseType: release.releaseType,
    linkUrl: release.linkUrl || '',
    releaseNotes: release.releaseNotes || '',
  });
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const linkOptional = form.releaseType === 'testflight';
  const linkErr = linkIssue(form.linkUrl, !linkOptional);
  const invalid = !form.version.trim() || !form.releaseNotes.trim() || !!linkErr;
  const linkLabel =
    (form.releaseType === 'apk'
      ? 'APK download link'
      : form.releaseType === 'testflight'
      ? 'TestFlight link'
      : 'Web link') + (linkOptional ? ' (optional)' : '');

  function save() {
    if (invalid) return;
    onSave({
      version: form.version.trim(),
      environment: form.environment,
      release_type: form.releaseType,
      link_url: form.linkUrl.trim(),
      release_notes: form.releaseNotes.trim(),
    });
  }

  return (
    // higher z-index than the release-details modal it opens from, so it stacks
    // in front instead of behind (both otherwise share ModalShell's default 50)
    <ModalShell onClose={onClose} title="Edit release" zIndex={60}>
      <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 16 }}>
        {project ? project.name : 'Project'} · {release.platform} · {formatVersion(release.version)}
      </div>

      <div style={{ display: 'flex', gap: 16 }}>
        <div style={{ flex: 1 }}>
          <Field label="Version">
            <input style={inputStyle} value={form.version} onChange={(e) => set('version', e.target.value)} />
          </Field>
        </div>
        <div style={{ flex: 1 }}>
          <Field label="Environment">
            <select style={inputStyle} value={form.environment} onChange={(e) => set('environment', e.target.value)}>
              {ENVIRONMENTS.map((env) => (
                <option key={env} value={env}>
                  {env}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </div>

      <Field label="Release type">
        <select style={inputStyle} value={form.releaseType} onChange={(e) => set('releaseType', e.target.value)}>
          {allowedTypes.map((t) => (
            <option key={t} value={t}>
              {RELEASE_TYPES[t].label}
            </option>
          ))}
        </select>
      </Field>

      <Field label={linkLabel}>
        <input
          style={{
            ...inputStyle,
            borderColor: form.linkUrl && linkErr ? 'var(--c-red)' : 'var(--color-border-tertiary)',
          }}
          value={form.linkUrl}
          placeholder="https://…"
          onChange={(e) => set('linkUrl', e.target.value)}
        />
        {form.linkUrl && linkErr && (
          <div style={{ fontSize: 12, marginTop: 4, color: 'var(--c-red)' }}>{linkErr}</div>
        )}
      </Field>

      <Field label="Release notes">
        <textarea
          style={{ ...inputStyle, resize: 'vertical' }}
          rows={4}
          value={form.releaseNotes}
          onChange={(e) => set('releaseNotes', e.target.value)}
        />
      </Field>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button style={ghostButton} onClick={onClose}>
          Cancel
        </button>
        <button style={primaryButton(invalid || isSubmitting)} disabled={invalid || isSubmitting} onClick={save}>
          {isSubmitting ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    </ModalShell>
  );
}

/* ================================================================== */
/* Detail modal (tabs: Details / Bugs / Comments / Checklist)         */
/* ================================================================== */

export function DetailModal({
  variant = 'drawer',
  tab: routeTab = null,   // the tab in the address, when shown as a page
  onTab = null,
  release,
  project,
  user,
  isManager,
  canAssignQa = isManager,      // also the department Manager
  canDecideCloses = isManager,  // also the department Manager
  profiles,
  profilesById,
  projectMembers,
  bugs,
  supersedesRelease,
  supersededByRelease,
  checklistItems,
  isSubmitting,
  showToast,
  onClose,
  onOpenRelease = null, // a replaced / replacing build's page
  onStatusUpdate,
  onSaveNote,
  onAssignQa,
  onDelete,
  onEdit,
  onResubmit = null, // sent back → submit the fixed build, pre-filled (audit stage 4)
  onVerifyMany = null, // QA: verify several fixed bugs at once (audit stage 4)
  onAddBug,
  onBugStatus,
  onBugResolve,
  onBugCloseReview,
  onDeleteBug,
  onAddComment,
  onDeleteComment,
}) {
  const [localTab, setLocalTab] = useState('details');
  // as a page the tab lives in the address (/releases/<id>/<tab>)
  const tab = onTab ? routeTab || 'details' : localTab;
  const setTab = onTab || setLocalTab;
  const [note, setNote] = useState(release.qaNote || '');
  const [checks, setChecks] = useState({}); // item_id -> checked

  // a "manager" (Admin anywhere, Team Lead in their own team, or the project's
  // Project Manager) gets full rights
  const isQA = user.role === 'QA' || isManager;
  const canDoQA =
    isManager ||
    (user.role === 'QA' &&
      (!release.assignedQa || release.assignedQa === user.id));
  // developers may edit/delete their own release only within the 8h window.
  // Ownership is by user ID only — never display name (two people can share a name).
  const isOwner = release.submittedById === user.id;
  const ownerWindow = isOwner && withinEditWindow(release);
  const readOnly = isReadOnly(release);
  // A terminal QA outcome (approved / sent back / closed) is locked from BOTH edit
  // and delete: a decided release must not be altered, and its history is preserved.
  const terminal = release.status === 'approved' || release.status === 'sent_back' || readOnly;
  const canEdit = !terminal && (isManager || ownerWindow);
  const canDelete = !terminal && (isManager || ownerWindow);
  const ownerLocked = isOwner && !isManager && !withinEditWindow(release);

  const loadChecks = useCallback(async () => {
    try {
      const rows = await api.fetchReleaseChecklist(release.id);
      const m = {};
      rows.forEach((r) => (m[r.item_id] = r.checked));
      setChecks(m);
    } catch (e) {
      showToast(e.message, 'error');
    }
  }, [release.id, showToast]);

  useEffect(() => {
    loadChecks();
  }, [loadChecks]);

  const allChecked =
    checklistItems.length > 0 &&
    checklistItems.every((it) => checks[it.id]);

  function attemptStatus(newStatus) {
    if (newStatus === 'approved') {
      const blocking = bugs.filter(
        (b) => b.status !== 'verified' && (b.severity === 'critical' || b.severity === 'major')
      ).length;
      if (blocking > 0) {
        showToast(
          `Cannot approve — ${blocking} unresolved Major/Critical bug${blocking === 1 ? '' : 's'} must be verified first.`,
          'error'
        );
        setTab('bugs');
        return;
      }
      if (checklistItems.length > 0 && !allChecked) {
        showToast('Complete the checklist before approving', 'error');
        setTab('checklist');
        return;
      }
    }
    onStatusUpdate(release, newStatus, note);
  }

  async function toggleCheck(itemId, checked) {
    setChecks((c) => ({ ...c, [itemId]: checked }));
    try {
      await api.setReleaseCheck(release.id, itemId, checked);
    } catch (e) {
      showToast(e.message, 'error');
      loadChecks();
    }
  }

  const openBugs = bugs.filter(isActiveBug).length; // not yet Verified, as everywhere else
  // where the bugs wait (audit stage 4): "open" only means "with the developer"
  const stages = groupBugs(bugs);
  const withDev = stages.dev.length;
  const waitingQa = stages.qa.length;
  // QA testers assignable to this release: QA role only (never Admin),
  // limited to the release's project team.
  // QA testers assignable to this release = active QA members of the project
  // (home members + temporary support QAs), never Admins.
  const projectQaIds = new Set(
    (projectMembers || [])
      .filter(
        (m) =>
          m.projectId === release.projectId &&
          api.membershipActive(m) &&
          (m.projectRole === 'qa' || profilesById[m.userId]?.role === 'QA')
      )
      .map((m) => m.userId)
  );
  const qaList = profiles.filter((p) => p.role === 'QA' && projectQaIds.has(p.id));

  const tabBtn = (key, label, badge) => (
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
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        color: tab === key ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
        borderBottom: `2px solid ${tab === key ? 'var(--brand)' : 'transparent'}`,
      }}
    >
      {label}
      {badge ? badge : null}
    </button>
  );

  return (
    /* a drawer, not a centred dialog: you look at one build next to the list it
       came from, and the header with Close stays in view while the body scrolls */
    <ModalShell
      onClose={onClose}
      variant={variant}
      maxWidth={600}
      pageWidth={960}
      backLabel="Builds"
      title={
        <>
          {project && <span>{project.name}</span>}
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 17, fontWeight: 600 }}>{formatVersion(release.version)}</span>
          <StatusBadge status={release.status} />{release.parkedAt && <DotPill color="var(--color-text-tertiary)" label="Parked" />}
        </>
      }
      subtitle={
        <>
          <TypeBadge type={release.releaseType} />
          <span>{release.platform} · {release.environment || 'Production'}</span>
          <span aria-hidden="true">·</span>
          <span style={{ color: withDev ? 'var(--danger)' : undefined }}>{bugs.length ? bugStageLine(bugs) : 'No bugs reported'}</span>
        </>
      }
      right={(release.fileUrl || release.linkUrl) ? (
        <a href={release.fileUrl || release.linkUrl} target="_blank" rel="noreferrer" style={{ ...ghostButton, display: 'inline-flex', alignItems: 'center', gap: 8, textDecoration: 'none' }}>
          {release.releaseType === 'apk' ? <><IconDownload size={15} /> Download APK</> : <><IconExternal size={15} /> Open the build</>}
        </a>
      ) : null}
      side={(
        <BuildFacts
          release={release}
          supersedesRelease={supersedesRelease}
          supersededByRelease={supersededByRelease}
          isAdmin={isManager || canAssignQa}
          qaList={qaList}
          profilesById={profilesById}
          isSubmitting={isSubmitting}
          canEdit={canEdit}
          canDelete={canDelete}
          ownerLocked={ownerLocked}
          onAssignQa={(id) => onAssignQa(release, id)}
          onEdit={() => onEdit(release)}
          onDelete={() => onDelete(release)}
          onOpenRelease={onOpenRelease}
          canResubmit={!!onResubmit && release.status === 'sent_back' && !supersededByRelease && (release.submittedById === user.id || isManager)}
          onResubmit={() => onResubmit(release)}
          bugLine={bugStageLine(bugs)}
          park={(release.parkedAt || !['approved', 'closed'].includes(release.status)) && managesProject(user, project) || release.parkedAt
            ? <ParkBox kind="build" item={release} canPark={managesProject(user, project)} finished={['approved', 'closed'].includes(release.status)} profilesById={profilesById} showToast={showToast} />
            : null}
        />
      )}
    >

      {/* tabs */}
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
        {tabBtn('details', 'Details')}
        {tabBtn(
          'bugs',
          'Bugs',
          bugs.length ? <CountBadge count={withDev || waitingQa || bugs.length} color={withDev ? 'var(--c-red)' : waitingQa ? 'var(--c-amber)' : 'var(--c-slate)'} /> : null
        )}
        {tabBtn('comments', 'Comments')}
        {checklistItems.length > 0 && tabBtn('checklist', 'Checklist')}
      </div>

      {tab === 'details' && (
        <DetailsTab
          release={release}
          supersedesRelease={supersedesRelease}
          supersededByRelease={supersededByRelease}
          bugCount={bugs.length}
          openBugCount={openBugs}
          note={note}
          setNote={setNote}
          isQA={isQA}
          canDoQA={canDoQA}
          canDelete={canDelete}
          canEdit={canEdit}
          ownerLocked={ownerLocked}
          isAdmin={isManager || canAssignQa}
          qaList={qaList}
          profilesById={profilesById}
          isSubmitting={isSubmitting}
          onAttemptStatus={attemptStatus}
          onSaveNote={() => onSaveNote(release, note)}
          onAssignQa={(id) => onAssignQa(release, id)}
          onDelete={() => onDelete(release)}
          onEdit={() => onEdit(release)}
        />
      )}

      {tab === 'bugs' && (
        <BugsTab
          release={release}
          bugs={bugs}
          user={user}
          isQA={isQA}
          isManager={isManager}
          canDecideCloses={canDecideCloses}
          profiles={profiles}
          projectTeamId={project?.teamId}
          wbsEnabled={!!project?.wbsEnabled}
          showToast={showToast}
          isSubmitting={isSubmitting}
          onAddBug={onAddBug}
          onBugStatus={onBugStatus}
          onVerifyMany={onVerifyMany ? (list) => onVerifyMany(release, list) : null}
          onBugResolve={onBugResolve}
          onBugCloseReview={onBugCloseReview}
          onDeleteBug={onDeleteBug}
        />
      )}

      {tab === 'comments' && (
        <CommentsTab
          release={release}
          user={user}
          showToast={showToast}
          onAddComment={onAddComment}
          onDeleteComment={onDeleteComment}
        />
      )}

      {tab === 'checklist' && (
        <ChecklistTab
          items={checklistItems}
          checks={checks}
          canEdit={canDoQA}
          onToggle={toggleCheck}
        />
      )}

    </ModalShell>
  );
}

/* the facts column of a build's page: what it is, who has it, how long it has
   waited, the WBS work it delivers, and Edit / Delete */
function BuildFacts({ release, supersedesRelease, supersededByRelease, isAdmin, qaList, profilesById, isSubmitting, canEdit, canDelete, ownerLocked, onAssignQa, onEdit, onDelete, onOpenRelease, canResubmit = false, onResubmit, bugLine = '', park = null }) {
  const assigned = release.assignedQa ? profilesById[release.assignedQa] : null;
  const [linkedTasks, setLinkedTasks] = useState([]);
  useEffect(() => {
    let cancelled = false;
    api.fetchReleaseTasks(release.id).then((t) => !cancelled && setLinkedTasks(t)).catch(() => {});
    return () => { cancelled = true; };
  }, [release.id]);
  const since = statusSince(release);
  const level = slaLevel(release.status, since);
  const relLink = (r, prefix) => (onOpenRelease
    ? <button type="button" className="lk-crumb-link" style={{ border: 0, background: 'none', padding: 0, font: 'inherit', cursor: 'pointer' }} onClick={() => onOpenRelease(r.id)}>{prefix} {formatVersion(r.version)}</button>
    : <span>{prefix} {formatVersion(r.version)}</span>);
  return (
    <>
      <SideBox title="Build">
        <dl className="ps-facts">
          <dt>Status</dt>
          <dd style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
            <StatusBadge status={release.status} />
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: level === 'over' ? 'var(--danger)' : 'var(--color-text-secondary)', fontWeight: level === 'over' ? 600 : 400 }}>
              <SlaBadge level={level} />{humanizeSince(since)} in this status
            </span>
          </dd>
          <dt>Platform</dt><dd>{release.platform}</dd>
          <dt>Environment</dt><dd>{release.environment || 'Production'}</dd>
          {release.component && <><dt>Component</dt><dd>{release.component}</dd></>}
          <dt>Submitted</dt><dd>{release.submittedBy || '—'}<div className="ps-muted" style={{ fontSize: 12 }}>{release.date}</div></dd>
          <dt>QA tester</dt>
          <dd>
            {isAdmin && qaList.length > 1 ? (
              <select aria-label="QA tester" style={{ ...inputStyle, minHeight: 32, padding: '0 28px 0 10px', fontSize: 13 }} value={release.assignedQa || ''} disabled={isSubmitting} onChange={(e) => onAssignQa(e.target.value)}>
                <option value="">Anyone (unassigned)</option>
                {qaList.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}
              </select>
            ) : assigned ? (
              <>
                {assigned.name}
                {isAdmin && qaList.length === 1 && <div className="ps-muted" style={{ fontSize: 12 }}>The only QA tester on this project</div>}
              </>
            ) : isAdmin && qaList.length === 0 ? (
              <span style={{ color: 'var(--danger)', fontWeight: 600 }}>! No QA tester on this project</span>
            ) : (
              <span className="ps-muted">Anyone</span>
            )}
          </dd>
          {supersedesRelease && <><dt>Replaces</dt><dd>{relLink(supersedesRelease, '↩')}</dd></>}
          {supersededByRelease && <><dt>Replaced by</dt><dd>{relLink(supersededByRelease, '↪')}</dd></>}
        </dl>
      </SideBox>

      {linkedTasks.length > 0 && (
        <SideBox title={`${release.wbsPlatformType ? `${release.wbsPlatformType} · ` : ''}WBS work in this build (${linkedTasks.length})`}>
          <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
            {linkedTasks.map((t) => (
              <li key={t.id} style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                <span aria-hidden="true" style={{ width: 5, height: 5, borderRadius: 999, background: 'var(--brand)', flexShrink: 0, transform: 'translateY(-2px)' }} />
                {t.taskName}
              </li>
            ))}
          </ul>
        </SideBox>
      )}

      {park && <SideBox>{park}</SideBox>}

      {canResubmit && (
        <SideBox title="Sent back by QA">
          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 10 }}>
            {bugLine ? `${bugLine.charAt(0).toUpperCase()}${bugLine.slice(1)}.` : 'No bugs on this build.'} When the fixes are in, submit the new build; its bugs move onto it for QA to re-test.
          </div>
          <button style={{ ...primaryButton(isSubmitting), width: '100%' }} disabled={isSubmitting} onClick={onResubmit}>Submit the fixed build</button>
        </SideBox>
      )}

      {(canEdit || canDelete || ownerLocked) && (
        <SideBox>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {canEdit && <button style={ghostButton} disabled={isSubmitting} onClick={onEdit}>Edit build</button>}
            {canDelete && (
              <button disabled={isSubmitting} onClick={onDelete} style={{ ...ghostButton, color: 'var(--danger)', borderColor: tint('var(--danger)', 27) }}>Delete build</button>
            )}
            {ownerLocked && (
              <span style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
                Editing is closed: a build can only be changed within {EDIT_WINDOW_HOURS}h of submitting it.
              </span>
            )}
          </div>
        </SideBox>
      )}
    </>
  );
}

function DetailsTab({
  release,
  supersedesRelease,
  supersededByRelease,
  bugCount = 0,
  openBugCount = 0,
  note,
  setNote,
  isQA,
  canDoQA,
  canDelete,
  canEdit,
  ownerLocked,
  isAdmin,
  qaList,
  profilesById,
  isSubmitting,
  onAttemptStatus,
  onSaveNote,
  onAssignQa,
  onDelete,
  onEdit,
}) {

  // (QA auto-assignment now happens at release creation, not on open — see
  //  handleCreateRelease. Team Leads / Admins can still reassign manually below.)

  return (
    <>
      <div style={{ marginBottom: 16 }}>
        <div style={labelStyle}>Release notes</div>
        <div style={{ fontSize: 13, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
          {release.releaseNotes || '—'}
        </div>
      </div>


      {/* QA actions */}
      {isQA && (
        <div
          style={{
            borderTop: '0.5px solid var(--color-border-primary)',
            paddingTop: 16,
            marginBottom: 8,
          }}
        >
          <div style={{ ...labelStyle, marginBottom: 8 }}>QA Actions</div>
          {!canDoQA && (
            <div style={{ fontSize: 12, color: 'var(--c-red)', marginBottom: 8 }}>
              This release is assigned to another tester.
            </div>
          )}
          {/* current stage + bug summary */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            <StatusBadge status={release.status} />
            <span style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
              {bugCount} bug{bugCount === 1 ? '' : 's'} reported
              {openBugCount ? ` · ${openBugCount} open` : ''}
            </span>
          </div>
          {/* contextual next-step actions (enforced transitions) */}
          {(() => {
            const steps = isReadOnly(release) ? [] : nextStatuses(release.status);
            if (isReadOnly(release))
              return (
                <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginBottom: 12 }}>
                  This release is closed (superseded) and read-only.
                </div>
              );
            if (steps.length === 0)
              return (
                <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginBottom: 12 }}>
                  {release.status === 'approved'
                    ? 'Approved — no further QA action.'
                    : release.status === 'sent_back'
                      ? 'Sent back to the developer. A follow-up release will supersede this one.'
                      : 'No actions available.'}
                </div>
              );
            return (
              <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
                {steps.map((key) => {
                  // moving the build along is the primary action; the two QA
                  // outcomes keep their meaning: Approve green, Send Back a red outline
                  const look =
                    key === 'approved'
                      ? { color: 'var(--on-status)', background: 'var(--success)', border: '1px solid var(--success)' }
                      : key === 'sent_back'
                        ? { color: 'var(--danger)', background: 'var(--card)', border: `1px solid ${tint('var(--danger)', 45)}` }
                        : { color: 'var(--accent-foreground)', background: 'var(--accent)', border: '1px solid var(--accent)' };
                  return (
                    <button
                      key={key}
                      disabled={isSubmitting || !canDoQA}
                      onClick={() => onAttemptStatus(key)}
                      style={{
                        flex: 1,
                        minWidth: 130,
                        padding: '12px 12px',
                        fontSize: 13,
                        fontWeight: 600,
                        borderRadius: 10,
                        cursor: isSubmitting || !canDoQA ? 'default' : 'pointer',
                        fontFamily: 'inherit',
                        opacity: canDoQA ? 1 : 0.5,
                        ...look,
                      }}
                    >
                      {TRANSITION_LABELS[key] || STATUSES[key].label}
                    </button>
                  );
                })}
              </div>
            );
          })()}
          <label style={labelStyle} htmlFor={`qa-note-${release.id}`}>QA note (optional)</label>
          <textarea
            id={`qa-note-${release.id}`}
            style={{ ...inputStyle, resize: 'vertical', marginBottom: 12 }}
            rows={3}
            value={note}
            disabled={!canDoQA}
            placeholder="Add a note…"
            onChange={(e) => setNote(e.target.value)}
          />
          <button style={ghostButton} disabled={isSubmitting || !canDoQA} onClick={onSaveNote}>
            {isSubmitting ? 'Saving…' : 'Save note'}
          </button>
        </div>
      )}

      {!isQA && release.qaNote && (
        <div
          style={{
            borderTop: '0.5px solid var(--color-border-primary)',
            paddingTop: 16,
          }}
        >
          <div style={labelStyle}>QA note</div>
          <div
            style={{
              padding: '12px 12px',
              background: 'var(--color-background-secondary)',
              border: '0.5px solid var(--color-border-primary)',
              borderRadius: 8,
              fontSize: 13,
              color: 'var(--color-text-secondary)',
              whiteSpace: 'pre-wrap',
            }}
          >
            {release.qaNote}
          </div>
        </div>
      )}

    </>
  );
}

/* ---------- Bugs tab ---------- */

function BugsTab({
  release,
  bugs,
  user,
  isQA,
  isManager = false, // Admin, the project's Team Lead, or its Project Manager
  canDecideCloses = isManager, // …or the department Manager
  profiles,
  projectTeamId,
  wbsEnabled,
  showToast,
  isSubmitting,
  onAddBug,
  onBugStatus,
  onVerifyMany = null,
  onBugResolve,
  onBugCloseReview,
  onDeleteBug,
}) {
  const [show, setShow] = useState(false);
  const [picked, setPicked] = useState(() => new Set()); // fixed bugs QA ticked to verify together
  const [form, setForm] = useState({
    title: '',
    description: '',
    severity: 'major',
    feature: '',
    tags: [],
    wbsTaskId: '',
  });
  const [file, setFile] = useState(null);
  const [commentCounts, setCommentCounts] = useState({});
  const [releaseTasks, setReleaseTasks] = useState([]);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const toggleTag = (t) =>
    setForm((f) => ({
      ...f,
      tags: f.tags.includes(t) ? f.tags.filter((x) => x !== t) : [...f.tags, t],
    }));

  // WBS-enabled: QA reports against the release's linked WBS tasks
  useEffect(() => {
    if (!wbsEnabled) return;
    let cancelled = false;
    api
      .fetchReleaseTasks(release.id)
      .then((t) => !cancelled && setReleaseTasks(t.filter((x) => x.taskId)))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [wbsEnabled, release.id]);

  // Team Leads also develop and submit builds, so they get the developer actions
  // (Start / Mark fixed) too — the app-layer guard (canDevActOn) already authorizes
  // a TL on their own team's release.
  const isDev = user.role === 'Developer' || user.role === 'Team Lead' || user.role === 'Admin';
  // only the project's managers verify a developer's proposed close (isManager prop)
  const readOnly = isReadOnly(release);
  // no new bugs once the release has left the QA gate (approved or closed)
  const noNewBugs = release.status === 'approved' || readOnly;
  const wbsBug = wbsEnabled && releaseTasks.length > 0;
  // a bug a developer can act on (audit stage 6): a title, the steps and what
  // happened. A screenshot helps but is never required (owner's request, 17 Dec 2026).
  const problems = [
    !form.title.trim() ? 'Give the bug a title' : null,
    !(form.steps || '').trim() ? 'Write the steps to reproduce' : null,
    !(form.actual || '').trim() ? 'Say what happened instead' : null,
    wbsBug && !form.wbsTaskId ? 'Pick the task this bug is against' : null,
  ].filter(Boolean);
  const invalid = problems.length > 0;

  // people a developer may tag: same team's QA + Team Lead
  const tagTeamId = user.teamId || projectTeamId || null;
  const taggable = (profiles || []).filter(
    (p) =>
      p.id !== user.id &&
      p.teamId === tagTeamId &&
      (p.role === 'QA' || p.role === 'Team Lead')
  );

  const bugIdsKey = bugs.map((b) => b.id).join(',');
  const refreshCounts = useCallback(async () => {
    try {
      setCommentCounts(await api.fetchBugCommentCounts(bugs.map((b) => b.id)));
    } catch (_) {
      /* non-critical */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bugIdsKey]);

  useEffect(() => {
    refreshCounts();
  }, [refreshCounts]);

  function submit() {
    if (invalid) return;
    // one description, with headed parts (old bugs keep their single description)
    const description = [
      `Steps to reproduce:\n${form.steps.trim()}`,
      (form.expected || '').trim() ? `Expected:\n${form.expected.trim()}` : null,
      `What happened:\n${form.actual.trim()}`,
      (form.description || '').trim() ? `Notes:\n${form.description.trim()}` : null,
    ].filter(Boolean).join('\n\n');
    onAddBug(release, { ...form, description }, file);
    setForm({ title: '', description: '', steps: '', expected: '', actual: '', severity: 'major', feature: '', tags: [], wbsTaskId: '' });
    setFile(null);
    setShow(false);
  }

  return (
    <>
      {noNewBugs && (
        <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginBottom: 12 }}>
          {readOnly
            ? 'This release is closed (superseded). Bugs are shown as they were at close.'
            : 'This release is approved — no new bugs can be filed. Report against a new build.'}
        </div>
      )}
      {isQA && !noNewBugs && (
        <div style={{ marginBottom: 16 }}>
          {!show ? (
            <button style={ghostButton} onClick={() => setShow(true)}>
              + Report a bug
            </button>
          ) : (
            <div
              style={{
                ...card,
                padding: 16,
                background: 'var(--color-background-secondary)',
              }}
              onPaste={(e) => {
                const img = [...(e.clipboardData?.items || [])].find((it) => it.type.startsWith('image/'));
                if (!img) return;
                const blob = img.getAsFile();
                if (!blob) return;
                e.preventDefault();
                const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
                setFile(new File([blob], `screenshot-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${ext}`, { type: blob.type }));
              }}
            >
              <Field label="Title">
                <input
                  style={inputStyle}
                  value={form.title}
                  placeholder="What breaks, and where: e.g. Checkout button does nothing on iOS"
                  onChange={(e) => set('title', e.target.value)}
                />
              </Field>
              <Field label="Steps to reproduce">
                <textarea
                  style={{ ...inputStyle, resize: 'vertical' }}
                  rows={3}
                  value={form.steps || ''}
                  placeholder={'1. Open …\n2. Tap …\n3. …'}
                  onChange={(e) => set('steps', e.target.value)}
                />
              </Field>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
                <Field label="Expected (optional)">
                  <textarea style={{ ...inputStyle, resize: 'vertical' }} rows={2} value={form.expected || ''} placeholder="What should happen" onChange={(e) => set('expected', e.target.value)} />
                </Field>
                <Field label="What happened">
                  <textarea style={{ ...inputStyle, resize: 'vertical' }} rows={2} value={form.actual || ''} placeholder="What happens instead" onChange={(e) => set('actual', e.target.value)} />
                </Field>
              </div>
              <Field label="Notes (optional)">
                <textarea
                  style={{ ...inputStyle, resize: 'vertical' }}
                  rows={2}
                  value={form.description}
                  placeholder="Device, account, anything else"
                  onChange={(e) => set('description', e.target.value)}
                />
              </Field>
              <div style={{ display: 'flex', gap: 12 }}>
                <div style={{ flex: 1 }}>
                  <Field label="Severity">
                    <select style={inputStyle} value={form.severity} onChange={(e) => set('severity', e.target.value)}>
                      {SEVERITY_ORDER.map((s) => (
                        <option key={s} value={s}>
                          {SEVERITIES[s].label}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                {!wbsBug && (
                  <div style={{ flex: 1 }}>
                    <Field label="Feature / Epic">
                      <select style={inputStyle} value={form.feature} onChange={(e) => set('feature', e.target.value)}>
                        <option value="">— none —</option>
                        {BUG_FEATURES.map((ft) => (
                          <option key={ft} value={ft}>
                            {ft}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                )}
              </div>

              {wbsBug ? (
                <Field label="WBS item">
                  <select style={inputStyle} value={form.wbsTaskId} onChange={(e) => set('wbsTaskId', e.target.value)}>
                    <option value="">Select the item this bug is against…</option>
                    {releaseTasks.map((t) => (
                      <option key={t.id} value={t.taskId}>
                        {t.taskName}
                      </option>
                    ))}
                  </select>
                  <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginTop: 4 }}>
                    The bug is linked to this task; the task returns to In Progress until it's resolved &amp; re-verified.
                  </div>
                </Field>
              ) : (
                <Field label="Component tags">
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {BUG_TAGS.map((t) => {
                      const on = form.tags.includes(t);
                      return (
                        <button
                          key={t}
                          type="button"
                          onClick={() => toggleTag(t)}
                          style={{
                            padding: '4px 8px',
                            fontSize: 12,
                            fontWeight: 600,
                            borderRadius: 999,
                            cursor: 'pointer',
                            fontFamily: 'inherit',
                            border: `1px solid ${on ? 'var(--brand)' : 'var(--color-border-tertiary)'}`,
                            background: on ? 'var(--brand-soft)' : 'var(--color-background-primary)',
                            color: on ? 'var(--brand)' : 'var(--color-text-secondary)',
                          }}
                        >
                          {t}
                        </button>
                      );
                    })}
                  </div>
                </Field>
              )}
              <Field label="Screenshot (optional: paste or choose a file)">
                {/* paste with Ctrl/Cmd+V anywhere in this form (audit stage 4) */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => setFile(e.target.files[0] || null)}
                    style={{ fontSize: 12 }}
                  />
                  {file ? (
                    <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                      {file.name || 'Pasted screenshot'} · {Math.max(1, Math.round(file.size / 1024))} KB{' '}
                      <button type="button" onClick={() => setFile(null)} style={{ ...ghostButton, padding: '0 6px', minHeight: 0, fontSize: 12, border: 'none', background: 'transparent', color: 'var(--accent)' }}>Remove</button>
                    </span>
                  ) : (
                    <span style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>or press Ctrl/Cmd+V to paste one</span>
                  )}
                </div>
              </Field>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button style={ghostButton} onClick={() => setShow(false)}>
                  Cancel
                </button>
                {invalid && <span style={{ marginRight: 'auto', alignSelf: 'center', fontSize: 12, color: 'var(--color-text-secondary)' }}>{problems[0]}</span>}
                <button
                  style={primaryButton(invalid || isSubmitting)}
                  disabled={invalid || isSubmitting}
                  onClick={submit}
                >
                  {isSubmitting ? 'Saving…' : 'Add bug'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {bugs.length === 0 ? (
        <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
          No bugs reported.
        </div>
      ) : (
        <>
          <FeatureSummary bugs={bugs} />
          {(() => {
            const renderBug = (bug) => (
              <BugRow
                key={bug.id}
                bug={bug}
                user={user}
                showToast={showToast}
                taggable={taggable}
                commentCount={commentCounts[bug.id] || 0}
                onCommentsChanged={refreshCounts}
                isDev={isDev && !readOnly}
                isQA={isQA && !readOnly}
                isManager={canDecideCloses && !readOnly}
                canDelete={!readOnly && (user.role === 'Admin' || bug.createdById === user.id)}
                isSubmitting={isSubmitting}
                proposerName={
                  bug.resolutionById
                    ? profiles.find((p) => p.id === bug.resolutionById)?.name || ''
                    : ''
                }
                onStatus={(st) => onBugStatus(release, bug, st)}
                onResolve={(res) => onBugResolve(release, bug, res)}
                onCloseReview={(decision) => onBugCloseReview(release, bug, decision)}
                onDelete={() => onDeleteBug(bug)}
              />
            );
            // grouped by where each bug waits, most severe and oldest first (audit stage 4);
            // verified bugs are folded away so the ones needing work come first
            const g = groupBugs(bugs);
            const hints = {
              dev: 'to fix',
              clarify: 'a question is open on them',
              decision: 'the developer proposed closing them; the Team Lead decides',
              qa: 'fixed by the developer; QA re-tests them',
            };
            const carriedNote = (list) => {
              const n = list.filter((b) => b.carriedForward).length;
              return n ? ` · ${n} from a prior build` : '';
            };
            // QA ticks fixed bugs and verifies them together; reopening stays one by one
            const canPick = !!onVerifyMany && isQA && !readOnly;
            const togglePick = (id) => setPicked((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
            const renderPickable = (bug) => (
              <div key={bug.id} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <input type="checkbox" aria-label={`Select ${bug.title} to verify`} checked={picked.has(bug.id)} onChange={() => togglePick(bug.id)} style={{ marginTop: 18 }} />
                <div style={{ flex: 1, minWidth: 0 }}>{renderBug(bug)}</div>
              </div>
            );
            const group = (key, label, list) => {
              if (list.length === 0) return null;
              const pickHere = canPick && key === 'qa';
              const chosen = pickHere ? list.filter((b) => picked.has(b.id)) : [];
              return (
                <div key={key} style={{ marginBottom: 16 }}>
                  <div style={{ ...sideHead, marginBottom: 8, display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                    {label} <span style={{ color: 'var(--color-text-tertiary)', fontWeight: 400 }}>· {list.length}</span>
                    <span style={{ fontSize: 12, color: 'var(--color-text-tertiary)', fontWeight: 400 }}>{hints[key]}{carriedNote(list)}</span>
                    {pickHere && (
                      <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                        <button type="button" style={{ ...ghostButton, minHeight: 28, padding: '0 10px', fontSize: 12 }} onClick={() => setPicked(chosen.length === list.length ? new Set() : new Set(list.map((b) => b.id)))}>
                          {chosen.length === list.length ? 'Clear' : 'Select all'}
                        </button>
                        <button type="button" style={{ ...primaryButton(!chosen.length || isSubmitting), minHeight: 28, padding: '0 10px', fontSize: 12 }} disabled={!chosen.length || isSubmitting}
                          onClick={async () => { await onVerifyMany(chosen); setPicked(new Set()); }}>
                          Verify selected{chosen.length ? ` (${chosen.length})` : ''}
                        </button>
                      </span>
                    )}
                  </div>
                  <BugList list={list} render={pickHere ? renderPickable : renderBug} />
                </div>
              );
            };
            return (
              <>
                {BUG_STAGES.filter((st) => st.key !== 'done').map((st) => group(st.key, st.label, g[st.key]))}
                {g.done.length > 0 && <VerifiedGroup list={g.done} render={renderBug} />}
              </>
            );
          })()}
        </>
      )}
    </>
  );
}

/* verified bugs, folded away until asked for */
function VerifiedGroup({ list, render }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ marginBottom: 16 }}>
      <button type="button" onClick={() => setOpen((v) => !v)} style={{ ...ghostButton, width: '100%', justifyContent: 'space-between', display: 'flex' }} aria-expanded={open}>
        <span>Verified · {list.length}</span>
        <span style={{ color: 'var(--color-text-tertiary)' }}>{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && <div style={{ marginTop: 12 }}><BugList list={list} render={render} /></div>}
    </div>
  );
}

/* A build can carry dozens of bugs; show them 20 at a time. */
const BUG_STEP = 20;
function BugList({ list, render }) {
  const [shown, setShown] = useState(BUG_STEP);
  const left = list.length - shown;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {list.slice(0, shown).map(render)}
      {left > 0 && (
        <button style={{ ...ghostButton, width: '100%' }} onClick={() => setShown((n) => n + BUG_STEP)}>
          Show {Math.min(BUG_STEP, left)} more ({left} left)
        </button>
      )}
    </div>
  );
}

function FeatureSummary({ bugs }) {
  const groups = {};
  bugs.forEach((b) => {
    const key = b.feature || 'Unassigned';
    if (!groups[key]) groups[key] = { total: 0, resolved: 0 };
    groups[key].total += 1;
    if (b.status === 'verified') groups[key].resolved += 1;
  });
  const entries = Object.entries(groups).sort(
    (a, b) => b[1].total - b[1].resolved - (a[1].total - a[1].resolved)
  );
  if (entries.length <= 1 && entries[0]?.[0] === 'Unassigned') return null;
  return (
    <div style={{ ...card, padding: 12, marginBottom: 12 }}>
      <div style={{ ...sideHead, marginBottom: 8 }}>Feature health</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {entries.map(([feat, g]) => {
          const open = g.total - g.resolved;
          return (
            <div key={feat} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ fontSize: 13, fontWeight: 600, flex: '0 0 130px' }}>{feat}</span>
              <div style={{ flex: 1, height: 6, borderRadius: 999, background: 'var(--color-background-secondary)' }}>
                <div
                  style={{
                    width: `${(g.resolved / g.total) * 100}%`,
                    height: '100%',
                    borderRadius: 999,
                    background: 'var(--success)',
                  }}
                />
              </div>
              <span style={{ fontSize: 12, color: 'var(--color-text-secondary)', flex: '0 0 auto' }}>
                {g.total} bug{g.total === 1 ? '' : 's'} · {g.resolved} resolved
                {open > 0 && <span style={{ color: 'var(--danger)', fontWeight: 600 }}> · {open} open</span>}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BugRow({
  bug,
  user,
  showToast,
  taggable,
  commentCount,
  onCommentsChanged,
  isDev,
  isQA,
  isManager,
  canDelete,
  isSubmitting,
  proposerName,
  onStatus,
  onResolve,
  onCloseReview,
  onDelete,
}) {
  const [showThread, setShowThread] = useState(false);

  return (
    <div style={{ ...card, padding: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13, fontWeight: 500, flex: 1 }}>{bug.title}</span>
        {bug.iteration > 1 && (
          <span
            title={`Carried across ${bug.iteration} releases`}
            style={{
              fontSize: 12,
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: 999,
              color: 'var(--brand)',
              background: 'var(--brand-soft)',
            }}
          >
            Carried ×{bug.iteration - 1}
          </span>
        )}
        <SlaBadge
          level={bugSlaLevel(bug.status, bug.createdAt)}
          title="This bug is aging — resolve or escalate"
        />
        <SeverityBadge severity={bug.severity} />
        <BugStatusBadge status={bug.status} />{bug.parkedAt && <DotPill color="var(--color-text-tertiary)" label="Parked" />}
      </div>

      {(bug.feature || bug.tags.length > 0 || (bug.resolution && bug.resolution !== 'Fixed')) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 8 }}>
          {bug.feature && <TagChip label={bug.feature} tone="brand" />}
          {bug.tags.map((t) => (
            <TagChip key={t} label={t} />
          ))}
          {bug.resolution && bug.resolution !== 'Fixed' && (
            <span
              style={{
                fontSize: 12,
                fontWeight: 700,
                padding: '2px 8px',
                borderRadius: 999,
                color: 'var(--tone-warning-fg)',
                background: 'var(--color-background-secondary)',
                border: '1px solid var(--color-border-tertiary)',
              }}
            >
              {bug.resolution}
            </span>
          )}
        </div>
      )}

      {bug.description && (
        <div
          style={{
            fontSize: 12,
            color: 'var(--color-text-secondary)',
            marginTop: 8,
            whiteSpace: 'pre-wrap',
          }}
        >
          {bug.description}
        </div>
      )}
      <div
        style={{
          fontSize: 12,
          color: 'var(--color-text-secondary)',
          marginTop: 8,
        }}
      >
        by {bug.createdBy} · {new Date(bug.createdAt).toLocaleDateString()}
      </div>
      {bug.screenshotUrl && (
        <a
          href={bug.screenshotUrl}
          target="_blank"
          rel="noreferrer"
          style={{ display: 'inline-block', marginTop: 8 }}
        >
          <img
            src={bug.screenshotUrl}
            alt="screenshot"
            style={{
              maxHeight: 120,
              borderRadius: 8,
              border: '0.5px solid var(--color-border-tertiary)',
            }}
          />
        </a>
      )}
      <ProposedCloseBanner bug={bug} proposerName={proposerName} />
      <BugActions
        bug={bug}
        isDev={isDev}
        isQA={isQA}
        isManager={isManager}
        canDelete={canDelete}
        isSubmitting={isSubmitting}
        onStatus={onStatus}
        onResolve={onResolve}
        onCloseReview={onCloseReview}
        onDelete={onDelete}
      />

      <BugTimeline bugId={bug.id} />

      {/* comment thread */}
      <div style={{ marginTop: 12, borderTop: '1px solid var(--color-border-primary)', paddingTop: 12 }}>
        <button
          onClick={() => setShowThread((v) => !v)}
          style={{
            background: 'none',
            border: 'none',
            padding: 0,
            fontSize: 12,
            fontWeight: 600,
            color: 'var(--color-text-secondary)',
            cursor: 'pointer',
            fontFamily: 'inherit',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          {showThread ? 'Hide comments' : 'Comments'}
          {commentCount > 0 && (
            <span
              style={{
                fontSize: 12,
                fontWeight: 700,
                fontFamily: 'var(--font-mono)',
                color: 'var(--color-text-secondary)',
                background: 'var(--color-background-secondary)',
                border: '1px solid var(--color-border-tertiary)',
                borderRadius: 999,
                padding: '0 8px',
                lineHeight: '16px',
              }}
            >
              {commentCount}
            </span>
          )}
        </button>
        {showThread && (
          <BugThread
            bug={bug}
            user={user}
            showToast={showToast}
            taggable={taggable}
            onChanged={onCommentsChanged}
          />
        )}
      </div>
    </div>
  );
}

const MENTION_RE = /(^|\s)@([\p{L}\p{N}_]*)$/u;

function renderCommentBody(text, names) {
  if (!names || names.length === 0) return text;
  const mentionSet = new Set(names.map((n) => '@' + n));
  const esc = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(@(?:${esc.join('|')}))`, 'g');
  return text.split(re).map((part, i) =>
    mentionSet.has(part) ? (
      <span key={i} style={{ color: 'var(--brand)', fontWeight: 600 }}>
        {part}
      </span>
    ) : (
      <span key={i}>{part}</span>
    )
  );
}

function BugThread({ bug, user, showToast, taggable = [], onChanged }) {
  const [comments, setComments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [mentions, setMentions] = useState([]); // selected {id,name,role}
  const [menuQuery, setMenuQuery] = useState(null); // active @query or null
  const taRef = useRef(null);

  const taggableNames = taggable.map((p) => p.name);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setComments(await api.fetchBugComments(bug.id));
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [bug.id, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  function onBodyChange(e) {
    const val = e.target.value;
    setBody(val);
    const caret = e.target.selectionStart ?? val.length;
    const m = val.slice(0, caret).match(MENTION_RE);
    setMenuQuery(m && taggable.length ? m[2].toLowerCase() : null);
  }

  function applyMention(p) {
    const ta = taRef.current;
    const caret = ta ? ta.selectionStart : body.length;
    const upto = body.slice(0, caret);
    const m = upto.match(MENTION_RE);
    if (!m) return;
    const at = caret - m[2].length - 1; // index of '@'
    const insert = `@${p.name} `;
    const next = body.slice(0, at) + insert + body.slice(caret);
    setBody(next);
    setMentions((ms) => (ms.find((x) => x.id === p.id) ? ms : [...ms, p]));
    setMenuQuery(null);
    const pos = at + insert.length;
    setTimeout(() => {
      if (ta) {
        ta.focus();
        ta.setSelectionRange(pos, pos);
      }
    }, 0);
  }

  const suggestions =
    menuQuery == null
      ? []
      : taggable.filter((p) => p.name.toLowerCase().includes(menuQuery));

  async function add() {
    if (!body.trim()) return;
    setBusy(true);
    try {
      await api.createBugComment({
        bug_id: bug.id,
        author_id: user.id,
        author_name: user.name,
        author_role: user.role,
        body: body.trim(),
      });
      // notify only tagged people that are still referenced in the text
      const tagged = mentions.filter((p) => body.includes('@' + p.name));
      await Promise.all(
        tagged.map((p) =>
          api.createNotification({
            user_id: p.id,
            type: 'bug_mention',
            message: `${user.name} mentioned you on bug "${bug.title}"`,
            release_id: bug.releaseId,
          })
        )
      );
      setBody('');
      setMentions([]);
      setMenuQuery(null);
      await load();
      onChanged && onChanged();
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function remove(id) {
    try {
      await api.deleteBugComment(id);
      await load();
      onChanged && onChanged();
    } catch (e) {
      showToast(e.message, 'error');
    }
  }

  return (
    <div style={{ marginTop: 12 }}>
      {loading ? (
        <SkeletonList rows={2} height={40} />
      ) : comments.length === 0 ? (
        <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', marginBottom: 12 }}>
          No comments yet.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 12 }}>
          {comments.map((c) => (
            <div key={c.id} style={{ display: 'flex', gap: 8 }}>
              <Avatar name={c.authorName} size={26} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{c.authorName}</span>
                  <span style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
                    {c.authorRole} · {new Date(c.createdAt).toLocaleString()}
                  </span>
                  {(user.role === 'Admin' || c.authorId === user.id) && (
                    <button
                      onClick={() => remove(c.id)}
                      style={{
                        marginLeft: 'auto',
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        fontSize: 12,
                        color: 'var(--color-text-tertiary)',
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                      }}
                    >
                      Delete
                    </button>
                  )}
                </div>
                <div style={{ fontSize: 13, marginTop: 4, whiteSpace: 'pre-wrap', lineHeight: 1.45 }}>
                  {renderCommentBody(c.body, taggableNames)}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <Avatar name={user.name} size={26} />
        <div style={{ flex: 1, position: 'relative' }}>
          <textarea
            ref={taRef}
            style={{ ...inputStyle, resize: 'vertical' }}
            rows={2}
            value={body}
            placeholder={
              taggable.length ? 'Add a comment… use @ to tag QA / Team Lead' : 'Add a comment…'
            }
            onChange={onBodyChange}
            onKeyDown={(e) => e.key === 'Escape' && setMenuQuery(null)}
          />

          {menuQuery != null && (
            <div
              style={{
                ...card,
                position: 'absolute',
                left: 0,
                right: 0,
                top: '100%',
                marginTop: 4,
                zIndex: 60,
                maxHeight: 180,
                overflowY: 'auto',
                boxShadow: 'var(--shadow-md)',
                padding: 4,
              }}
            >
              {suggestions.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', padding: '8px 12px' }}>
                  No teammates to tag.
                </div>
              ) : (
                suggestions.map((p) => (
                  <div
                    key={p.id}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applyMention(p);
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '8px 8px',
                      borderRadius: 6,
                      cursor: 'pointer',
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--color-background-secondary)')}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                  >
                    <Avatar name={p.name} size={24} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>{p.name}</div>
                      <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>{p.role}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
            <button
              style={primaryButton(!body.trim() || busy)}
              disabled={!body.trim() || busy}
              onClick={add}
            >
              {busy ? 'Saving…' : 'Comment'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- Comments tab ---------- */

function CommentsTab({ release, user, showToast, onAddComment, onDeleteComment }) {
  const [comments, setComments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [body, setBody] = useState('');
  const [replyTo, setReplyTo] = useState(null);
  const [replyBody, setReplyBody] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setComments(await api.fetchComments(release.id));
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [release.id, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  async function add(text, parentId, reset) {
    if (!text.trim()) return;
    const ok = await onAddComment(release, text, parentId);
    if (ok) {
      reset();
      load();
    }
  }

  async function del(id) {
    const ok = await onDeleteComment(id);
    if (ok) load();
  }

  const top = comments.filter((c) => !c.parentId);
  const repliesOf = (id) => comments.filter((c) => c.parentId === id);

  return (
    <>
      <div style={{ marginBottom: 16 }}>
        <textarea
          style={{ ...inputStyle, resize: 'vertical' }}
          rows={2}
          value={body}
          placeholder="Write a comment…"
          onChange={(e) => setBody(e.target.value)}
        />
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
          <button
            style={primaryButton(!body.trim())}
            disabled={!body.trim()}
            onClick={() => add(body, null, () => setBody(''))}
          >
            Comment
          </button>
        </div>
      </div>

      {loading ? (
        <SkeletonList rows={3} height={44} />
      ) : top.length === 0 ? (
        <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
          No comments yet.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {top.map((c) => (
            <div key={c.id}>
              <CommentRow
                c={c}
                user={user}
                onReply={() => {
                  setReplyTo(replyTo === c.id ? null : c.id);
                  setReplyBody('');
                }}
                onDelete={() => del(c.id)}
              />
              <div style={{ marginLeft: 24, marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {repliesOf(c.id).map((r) => (
                  <CommentRow key={r.id} c={r} user={user} onDelete={() => del(r.id)} />
                ))}
                {replyTo === c.id && (
                  <div>
                    <textarea
                      style={{ ...inputStyle, resize: 'vertical' }}
                      rows={2}
                      value={replyBody}
                      placeholder="Reply…"
                      onChange={(e) => setReplyBody(e.target.value)}
                    />
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                      <button style={ghostButton} onClick={() => setReplyTo(null)}>
                        Cancel
                      </button>
                      <button
                        style={primaryButton(!replyBody.trim())}
                        disabled={!replyBody.trim()}
                        onClick={() =>
                          add(replyBody, c.id, () => {
                            setReplyBody('');
                            setReplyTo(null);
                          })
                        }
                      >
                        Reply
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function CommentRow({ c, user, onReply, onDelete }) {
  const canDelete = user.role === 'Admin' || c.authorId === user.id;
  return (
    <div style={{ display: 'flex', gap: 8 }}>
      <Avatar name={c.authorName} role={c.authorRole} size={26} />
      <div style={{ flex: 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 500 }}>{c.authorName}</span>
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
            {c.authorRole} · {new Date(c.createdAt).toLocaleString()}
          </span>
        </div>
        <div style={{ fontSize: 13, marginTop: 2, whiteSpace: 'pre-wrap' }}>
          {c.body}
        </div>
        <div style={{ display: 'flex', gap: 12, marginTop: 4 }}>
          {onReply && (
            <button
              onClick={onReply}
              style={{
                background: 'none',
                border: 'none',
                padding: 0,
                fontSize: 12,
                color: 'var(--brand)',
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              Reply
            </button>
          )}
          {canDelete && (
            <button
              onClick={onDelete}
              style={{
                background: 'none',
                border: 'none',
                padding: 0,
                fontSize: 12,
                color: 'var(--c-red)',
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              Delete
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------- Checklist tab ---------- */

function ChecklistTab({ items, checks, canEdit, onToggle }) {
  const done = items.filter((it) => checks[it.id]).length;
  return (
    <>
      <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 12 }}>
        {done}/{items.length} complete
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {items.map((it) => (
          <label
            key={it.id}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: '12px 12px',
              background: 'var(--color-background-secondary)',
              border: '0.5px solid var(--color-border-primary)',
              borderRadius: 10,
              cursor: canEdit ? 'pointer' : 'default',
            }}
          >
            <input
              type="checkbox"
              checked={!!checks[it.id]}
              disabled={!canEdit}
              onChange={(e) => onToggle(it.id, e.target.checked)}
            />
            <span style={{ fontSize: 13 }}>{it.label}</span>
          </label>
        ))}
      </div>
    </>
  );
}

