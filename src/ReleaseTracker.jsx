'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { usePathname, useRouter } from 'next/navigation';
import { pageFromPathname, pathForPage, routeParts, paths } from './navigation.js';
import { supabase, ACCESS_REMOVED_EVENT } from './supabaseClient.js';
import { useUrlParam } from '@shared/useUrlParam.js';
import * as api from './api.js';
import {
  STATUSES,
  STATUS_ORDER,
  nextStatuses,
  TRANSITION_LABELS,
  isReadOnly,
  isActiveStatus,
  isClosedStatus,
  RELEASE_TYPES,
  RELEASE_TYPE_ORDER,
  PROJECT_TYPES,
  projectTypeLabel,
  projectInTeam,
  RELEASE_PLATFORMS,
  platformsForProjectType,
  RELEASE_TYPES_BY_PLATFORM,
  platformForReleaseType,
  wbsPlatformForRelease,
  ENVIRONMENTS,
  EDIT_WINDOW_HOURS,
  withinEditWindow,
  slaLevel,
  bugSlaLevel,
  SLA_COLORS,
  SLA_HOURS,
  BUG_SLA_DAYS,
  humanizeSince,
  linkIssue,
  SEVERITIES,
  SEVERITY_ORDER,
  isBlockingSeverity,
  BUG_STATUSES,
  BUG_STATUS_ORDER,
  RELEASE_COMPONENTS,
  samePart,
  BUG_TAGS,
  BUG_FEATURES,
  BUG_RESOLUTIONS,
  ROLES,
  TEAM_ASSIGNABLE_ROLES,
  ALLOWED_EMAIL_DOMAIN,
  emailDomainOk,
  normalizeVersion,
  formatVersion,
  isActiveBug,
} from './constants.js';
import {
  card,
  inputStyle,
  labelStyle,
  primaryButton,
  ghostButton,
  Logo,
  Wordmark,
  StatusBadge,
  BugStatusBadge,
  SeverityBadge,
  TypeBadge,
  Avatar,
  CountBadge,
  ModalShell,
  Toast,
  CenteredMessage,
  Info, confirmAction } from './ui.jsx';
import {
  HeroIllustration,
  EmptyIllustration,
  IconCode,
  IconShieldCheck,
} from './illustrations.jsx';
import { parseWbsFile } from './wbs.js';
import {
  IconSearch,
  IconClock,
  IconCheck,
  IconBug,
  IconPackage,
  IconFolder,
  IconBell,
  IconPower,
  IconPlus,
  IconChart,
  IconSliders,
  IconUpload,
  IconSmartphone,
  IconGlobe,
  IconDownload,
  IconExternal,
  IconUsers,
  IconGrid,
  IconLayers,
  IconTree,
  IconCog,
} from './icons.jsx';
import {
  greeting,
  Empty,
  PageHeader,
  authLink,
  Field,
  statusSince,
  SlaBadge,
  StatusAge,
  EnvBadge,
  sideHead,
  relativeTime,
  TagChip, TooltipLayer } from '@shared/ui-kit.jsx';
import { WbsPage } from '@features/wbs';
import { InsightsPage } from '@features/analytics/Insights.jsx';
import { TimeReportsPage } from '@features/analytics/TimeReports.jsx';
import { ProjectsTab, UsersTab, TeamsTab } from '@features/admin';
import { TimerProvider } from '@features/timer';
import { BrandsTab } from '@features/brands';
import { SubmitModal, EditReleaseModal, DetailModal } from '@features/releases';
import { AuthScreen, SetPasswordScreen, ConfirmResetScreen } from '@features/auth';
import { BugsPage, BugPage } from '@features/bugs';
import { DashboardHome, ReleasesPage, TeamPage, TaskPage } from '@features/dashboard';
import { ProjectHub } from '@features/project-hub';
import { ReportsSection } from '@features/reports';
import { NavRail, AppHeader, SettingsPage, useNavMode, AppSkeleton } from '@/shell';
import { useAppData } from '@shared/useAppData.js';
import { HelpPage } from '@features/help/index.jsx';
import { FirstRunGuide } from '@features/help/FirstRunGuide.jsx';
import { filterBugs } from '@shared/filters.js';
import { usePush } from '@/push/usePush.js';
import { isPm, managesProject, canCreateProjects, canDeleteProjects, hasOrgScope, isTeamManager, canAssignTester, canDecideBugClose, canSeeInsights } from '@shared/permissions.js';
import { unregisterDevice } from '@/push/pushClient.js';

/* ================================================================== */
/* Root                                                               */
/* ================================================================== */

export default function ReleaseTracker() {
  const pathname = usePathname();
  const router = useRouter();
  const page = pageFromPathname(pathname) ?? 'dashboard';
  // in-app steps taken, so Back on a page returns where the person came from
  // (and to the parent list when they opened the link directly)
  const navDepth = useRef(0);
  useEffect(() => {
    const onPop = () => { navDepth.current = Math.max(0, navDepth.current - 1); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const go = useCallback((path) => { navDepth.current += 1; router.push(path); }, [router]);
  const goBack = useCallback((fallback) => {
    if (navDepth.current > 0) { navDepth.current -= 1; router.back(); } else router.push(fallback);
  }, [router]);
  const setPage = useCallback((next) => go(pathForPage(next)), [go]);

  /* Screens with their own address (refresh and Back keep your place):
       /releases/new                 Submit a build
       /releases/<id>[/<tab>]        a release
       /projecthub/<id>[/<tab>[/…]]  a project and its tab
       /bugs/<id>                    a bug */
  const parts = routeParts(pathname);
  const showSubmit = page === 'releases' && parts[0] === 'new';
  const selectedId = page === 'releases' && parts[0] && parts[0] !== 'new' ? parts[0] : null;
  const releaseTab = selectedId ? parts[1] || 'details' : null;
  const hubProjectId = page === 'projecthub' ? parts[0] || null : null;
  const hubTab = hubProjectId ? parts[1] || null : null;
  const hubSub = hubProjectId ? parts[2] || null : null;
  const bugId = page === 'bugs' ? parts[0] || null : null;
  const teamPageId = page === 'team' ? parts[0] || null : null;
  const taskPageId = page === 'task' ? parts[0] || null : null;
  const analyticsMember = page === 'analytics' && parts[0] === 'person' ? parts[1] || null : null;
  // Insights drill-down: /analytics (company) → /analytics/team/<id> → /analytics/project/<id>
  // → /analytics/person/<id>; any other /analytics/<x> is the top level
  const insightsLevel = page !== 'analytics' ? null
    : !parts[0] ? 'home' : parts[0] === 'team' ? 'team' : parts[0] === 'project' ? 'project' : null;
  const insightsId = insightsLevel === 'team' || insightsLevel === 'project' ? parts[1] || null : null;
  const setSelectedId = useCallback((id) => (id ? go(paths.release(id)) : goBack(paths.releases())), [go, goBack]);
  const setShowSubmit = useCallback((v) => (v ? go(paths.newRelease()) : goBack(paths.releases())), [go, goBack]);
  const setHubProjectId = useCallback((id) => go(id ? paths.project(id) : paths.projects()), [go]);
  const setHistoryProject = useCallback((p) => p && go(paths.project(p.id, 'builds')), [go]);
  // the links a home page can open (src/features/dashboard/home)
  const homeNav = useMemo(() => ({
    go,
    page: setPage,
    project: setHubProjectId,
    team: (id) => go(paths.team(id)),
    person: (id) => go(`/analytics/person/${id}`),
    release: setSelectedId,
  }), [go, setPage, setHubProjectId, setSelectedId]);

  useEffect(() => {
    if (pageFromPathname(pathname) === null && pathname && pathname !== '/') {
      router.replace('/');
    }
  }, [pathname, router]);

  const [authLoading, setAuthLoading] = useState(true);
  const [session, setSession] = useState(null);
  const [user, setUser] = useState(null);
  const [profileMissing, setProfileMissing] = useState(false);
  const [recovery, setRecovery] = useState(false);
  // a reset link's one-time token, waiting for the person to press Continue
  const [pendingResetToken, setPendingResetToken] = useState(null);
  // shown on the sign-in screen, e.g. "that reset link has expired"
  const [authNotice, setAuthNotice] = useState(null);
  // opening the app from Miaro Accounts: true while its one-time code is swapped for a session
  const ssoBusy = useRef(false);

  // server state (projects/releases/bugs/…) is provided by useAppData (React Query) below
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [toast, setToast] = useState(null);

  const urlKey = pathname + (typeof window === 'undefined' ? '' : window.location.search);
  // Builds list filters live in the address (/releases?status=qa_pending&project=…)
  // so a number on Home can open the exact list behind it
  const [projectFilter, setProjectFilter] = useUrlParam('project', 'all', urlKey);
  const [platformFilter, setPlatformFilter] = useUrlParam('platform', 'all', urlKey);
  const [typeFilter, setTypeFilter] = useUrlParam('type', 'all', urlKey);
  const [statusFilter, setStatusFilter] = useUrlParam('status', 'all', urlKey);

  const [editingRelease, setEditingRelease] = useState(null);
  const [newProjectTick, setNewProjectTick] = useState(0); // the header's "New project" opens the form on Projects
  // Sidebar collapse (DS: cookie-persisted + ⌘/Ctrl+B) — persisted in localStorage.
  const [navCollapsed, setNavCollapsed] = useState(() => {
    try { return localStorage.getItem('gq-sidebar') === 'collapsed'; } catch { return false; }
  });
  const toggleNav = () =>
    setNavCollapsed((c) => {
      try { localStorage.setItem('gq-sidebar', c ? 'expanded' : 'collapsed'); } catch { /* ignore */ }
      return !c;
    });
  // full sidebar / icon rail / drawer, by screen width (see useNavMode)
  const navMode = useNavMode();
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => { if (navMode !== 'drawer') setMenuOpen(false); }, [navMode]);
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleNav();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // closing the drawer hands focus back to the menu button that opened it
  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    setTimeout(() => document.querySelector('[aria-controls="app-nav"]')?.focus(), 0);
  }, []);
  const [showNotif, setShowNotif] = useState(false);

  const showToast = useCallback((message, kind = 'success') => {
    setToast({ message, kind });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  /* run an async action with submitting flag + error toast */
  const run = useCallback(
    async (fn, successMsg) => {
      setIsSubmitting(true);
      try {
        const result = await fn();
        if (successMsg) showToast(successMsg);
        return result === undefined ? true : result;
      } catch (e) {
        showToast(e.message || 'Something went wrong', 'error');
        return false;
      } finally {
        setIsSubmitting(false);
      }
    },
    [showToast]
  );

  /* ---- auth session ---- */
  useEffect(() => {
    let ssoCode = null;
    if (typeof window !== 'undefined') {
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      ssoCode = hash.get('sso_code');
      const query = new URLSearchParams(window.location.search);
      const err = hash.get('error') || query.get('error');
      const errCode = hash.get('error_code') || query.get('error_code');
      const tokenHash = query.get('token_hash');
      const clearUrl = () => window.history.replaceState(null, '', window.location.pathname);
      if (ssoCode) {
        ssoBusy.current = true;
        clearUrl();
      } else if (err) {
        // Supabase sends people back with #error=… when a link can't be used
        // (most often: it expired, or it was already used once)
        const expired = errCode === 'otp_expired' || /expired|invalid/i.test(hash.get('error_description') || query.get('error_description') || '');
        setAuthNotice({
          tone: 'error',
          title: expired ? 'That link has expired or was already used' : 'That link didn’t work',
          text: expired
            ? 'Password reset links work once and only for a limited time. Enter your email below and we’ll send you a new one.'
            : (hash.get('error_description') || query.get('error_description') || 'Please request a new link.').replace(/\+/g, ' '),
          mode: 'reset',
        });
        clearUrl();
      } else if (tokenHash && query.get('type') === 'recovery') {
        // scanner-safe reset link: the token is only used when they press Continue
        setPendingResetToken(tokenHash);
        clearUrl();
      } else if (window.location.hash.includes('type=recovery')) {
        // an older-style recovery link (token in the URL hash)
        setRecovery(true);
      }
    }
    const start = async () => {
      if (ssoCode) await signInFromMiaroAccounts(ssoCode);
      const { data } = await supabase.auth.getSession();
      ssoBusy.current = false;
      setSession(data.session);
      setAuthLoading(false);
    };
    // (development runs this effect twice; the second run finds no code and waits for the first)
    if (ssoCode || !ssoBusy.current) start();
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (ssoBusy.current) return; // someone else's old session may still be here
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      setSession(s);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!session) {
      setUser(null);
      setProfileMissing(false);
      return;
    }
    setProfileMissing(false);
    api.ensureProfile(session).then((p) => {
      if (cancelled) return;
      if (p) setUser(p);
      else setProfileMissing(true);
    });
    return () => {
      cancelled = true;
    };
  }, [session]);

  // Cold-start deep-link: the service worker may open a fresh tab at
  // /?release=<id> when a background notification is tapped with no tab open.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const rel = params.get('release');
    if (rel) router.replace(paths.release(rel));
  }, [router]);

  /* ---- server state via React Query ----
     Independent queries (no fragile Promise.all), auto-fetch when a user is
     present, notifications poll every 30s. refetchX() are cache invalidations
     so the existing mutation handlers work unchanged. */
  const {
    projects,
    releases,
    bugs,
    profiles: allProfiles,
    teams,
    projectMembers,
    checklistItems,
    brands,
    notifications,
    loading,
    listsMode,
    refetchReleases,
    refetchBugs,
    refetchProjects,
    refetchProfiles,
    refetchChecklist,
    refetchBrands,
    refetchTeams,
    refetchProjectMembers,
    refetchNotifications,
    resetAll,
  } = useAppData(session, user, showToast);

  /* the action succeeded but its alert couldn't be saved (api.notify) */
  useEffect(() => {
    const onFail = () => showToast('Saved, but the people involved could not be notified. Please tell them directly.', 'error');
    window.addEventListener('miaro:notify-failed', onFail);
    return () => window.removeEventListener('miaro:notify-failed', onFail);
  }, [showToast]);

  /* ---- push notifications (FCM) ---- */
  usePush(user, {
    // app is focused → surface as a toast + refresh the bell
    onForeground: ({ title, body }) => {
      showToast(body || title || 'New notification');
      refetchNotifications();
    },
    // a backgrounded notification was tapped → deep-link to the release/bug
    onOpen: (data) => {
      if (data?.releaseId) {
        setSelectedId(data.releaseId);
        setShowNotif(false);
      }
    },
  });

  /* ---- derived ---- */
  const projectsById = useMemo(() => {
    const m = {};
    projects.forEach((p) => (m[p.id] = p));
    return m;
  }, [projects]);

  // people who left (resigned) stay in profilesById so their names show on
  // old work, but are out of every picker, team and count (profiles)
  const profiles = useMemo(() => allProfiles.filter((p) => !p.leftAt), [allProfiles]);
  const profilesById = useMemo(() => {
    const m = {};
    allProfiles.forEach((p) => (m[p.id] = p));
    return m;
  }, [allProfiles]);

  /* ---- project-membership scoping (app-level) ----
     Non-admins see only projects they're an active member of (home members of
     their team's projects + temporary support grants on other teams' projects).
     Admins see everything. Expired support grants drop out automatically.
     Manager is org-wide read-only (Command Center), so it gets full scope too,
     and a Project Manager manages every project. */
  const adminScope = hasOrgScope(user);
  const myTeamId = user?.teamId ?? null;

  const myProjectIds = useMemo(() => {
    const s = new Set();
    projectMembers.forEach((m) => {
      if (m.userId === user?.id && api.membershipActive(m)) s.add(m.projectId);
    });
    return s;
  }, [projectMembers, user?.id]);

  const scopedProjects = useMemo(() => {
    if (adminScope) return projects;
    // Fallback: a non-admin with no active project memberships (feature not set
    // up / backfill missed them) falls back to team scoping so they are never
    // locked out of their own team's data.
    // a shared project counts for the team doing its CMS part too
    if (myProjectIds.size === 0) return projects.filter((p) => projectInTeam(p, myTeamId));
    return projects.filter((p) => myProjectIds.has(p.id) || projectInTeam(p, myTeamId));
  }, [projects, adminScope, myProjectIds, myTeamId]);
  // the header timer's project list: the person's assigned projects first
  const timerProjects = useMemo(() => {
    const byName = (a, b) => a.name.localeCompare(b.name);
    const mine = scopedProjects.filter((p) => myProjectIds.has(p.id)).sort(byName);
    const rest = scopedProjects.filter((p) => !myProjectIds.has(p.id)).sort(byName);
    return [...mine, ...rest];
  }, [scopedProjects, myProjectIds]);
  // CMS-only projects have no WBS (they use CMS tasks + journey in Project Hub)
  const wbsProjects = useMemo(() => scopedProjects.filter((p) => p.type !== 'cms'), [scopedProjects]);
  const scopedProjectIds = useMemo(
    () => new Set(scopedProjects.map((p) => p.id)),
    [scopedProjects]
  );
  const releaseProjectId = useMemo(() => {
    const m = {};
    releases.forEach((r) => (m[r.id] = r.projectId));
    return m;
  }, [releases]);
  const scopedReleases = useMemo(
    () =>
      adminScope
        ? releases
        : releases.filter((r) => scopedProjectIds.has(r.projectId)),
    [releases, adminScope, scopedProjectIds]
  );
  const scopedBugs = useMemo(
    () =>
      adminScope
        ? bugs
        : bugs.filter((b) => scopedProjectIds.has(releaseProjectId[b.releaseId])),
    [bugs, adminScope, scopedProjectIds, releaseProjectId]
  );

  // Deduped, live bug set — the SAME shared pipeline the Bugs page & Analytics
  // use (excludes carry-forward copies on closed/superseded releases). Dashboard
  // counts must derive from this, never from raw scopedBugs, or the sidebar will
  // over-count every historical carry instance.
  const releaseById = useMemo(() => {
    const m = {};
    releases.forEach((r) => (m[r.id] = r));
    return m;
  }, [releases]);
  const scopedActiveBugs = useMemo(
    () => filterBugs(scopedBugs, {}, { releaseById, projectById: projectsById }),
    [scopedBugs, releaseById, projectsById]
  );
  // 'paged': pages load their own releases and bugs; 'legacy': the migrations
  // aren't applied, so the full lists are loaded and handed down as before
  const legacy = listsMode === 'legacy';
  const paged = listsMode === 'paged';
  const legacyOpenBugTotal = useMemo(
    // "open" = anything not yet Verified (isActiveBug), same as every other page
    () => scopedActiveBugs.filter(isActiveBug).length,
    [scopedActiveBugs]
  );
  const disputedTotal = useMemo(
    () => scopedActiveBugs.filter((b) => b.status === 'disputed').length,
    [scopedActiveBugs]
  );

  // the Releases page pages through releases itself; this is the scope it asks for
  const releasesScopeIds = useMemo(() => (adminScope ? null : [...scopedProjectIds]), [adminScope, scopedProjectIds]);
  const scopeKey = releasesScopeIds ? [...releasesScopeIds].sort().join(',') : 'all';

  // open bugs on live releases, for the Releases page header
  const openBugTotalQ = useQuery({
    queryKey: ['bugs', 'liveCount', 'open', scopeKey],
    queryFn: () => api.countLiveBugs({ projectIds: releasesScopeIds, status: 'active' }),
    enabled: paged,
  });
  const openBugTotal = paged ? openBugTotalQ.data ?? 0 : legacyOpenBugTotal;

  // the release open in the detail window, with its bugs and neighbours
  const detailQ = useQuery({
    queryKey: ['releases', 'detail', selectedId],
    queryFn: () => api.fetchReleaseDetail(selectedId),
    enabled: paged && !!selectedId,
  });
  const detail = paged && detailQ.data && (adminScope || scopedProjectIds.has(detailQ.data.release.projectId)) ? detailQ.data : null;
  // a release that's gone (deleted) or out of scope closes the window
  useEffect(() => {
    if (paged && selectedId && detailQ.isSuccess && !detail) router.replace(paths.releases());
  }, [paged, selectedId, detailQ.isSuccess, detail, router]);

  // my sent-back builds and their bugs, for the Submit window
  const mySentBackQ = useQuery({
    queryKey: ['releases', 'mySentBack', user?.id],
    queryFn: () => api.fetchMySentBack(user.id),
    enabled: paged && showSubmit && !!user?.id,
  });
  // /releases/new?from=<sent-back build>: the submit form starts from that build (audit stage 4)
  const prefillId = page === 'releases' && showSubmit && typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('from') : null;
  const prefillQ = useQuery({
    queryKey: ['releasePrefill', prefillId],
    queryFn: async () => (await api.fetchReleaseDetail(prefillId))?.release || null,
    enabled: !!prefillId,
    staleTime: 60_000,
  });

  // the full lists, only when the migrations aren't applied (legacy); otherwise
  // undefined, and each page loads its own data
  const lr = legacy ? scopedReleases : undefined;
  const lb = legacy ? scopedBugs : undefined;

  const unread = notifications.filter((n) => !n.read).length;
  const selected = paged ? detail?.release || null : scopedReleases.find((r) => r.id === selectedId) || null;

  /* ---- auth actions ---- */
  /* Someone opened the app from Miaro Accounts. If the link can't be used, a
     different person's old session must not open instead, so that is ended too. */
  async function signInFromMiaroAccounts(code) {
    try {
      // this browser may hold another person's push messages (never asks for permission here)
      const { data: old } = await supabase.auth.getSession();
      if (old.session && typeof Notification !== 'undefined' && Notification.permission === 'granted') await unregisterDevice();
      const res = await fetch('/passport/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.tokenHash) throw new Error(body.error || 'The sign-in service didn’t answer.');
      const { error } = await supabase.auth.verifyOtp({ type: 'email', token_hash: body.tokenHash });
      if (error) throw error;
    } catch (e) {
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      setAuthNotice({
        tone: 'error',
        title: 'Couldn’t sign you in from Miaro Accounts',
        text: `${e.message || 'Something went wrong.'} Open this tool again from Miaro Accounts, or sign in below.`,
      });
    }
  }

  // access removed while the page was open: sign out here and say why
  useEffect(() => {
    let done = false;
    const onRemoved = async () => {
      if (done) return;
      done = true;
      setAuthNotice({ tone: 'error', title: 'Your access has been removed', text: 'If you think this is a mistake, ask an Admin.' });
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      setSession(null);
      resetAll();
      done = false;
    };
    window.addEventListener(ACCESS_REMOVED_EVENT, onRemoved);
    return () => window.removeEventListener(ACCESS_REMOVED_EVENT, onRemoved);
  }, [resetAll]);

  async function handleSignIn({ email, password }) {
    await run(async () => {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error?.code === 'user_banned') throw new Error('Your access to this tool has been removed. If you think this is a mistake, ask an Admin.');
      if (error) throw error;
      // Set the session synchronously from the sign-in response instead of
      // waiting for onAuthStateChange — otherwise queries can fire before the
      // JWT is attached and RLS quietly returns empty rows.
      if (data.session) setSession(data.session);
    }, 'Signed in');
  }

  async function handleResetRequest(email) {
    await run(async () => {
      // back to this app (it must be in Supabase → Auth → URL Configuration →
      // Redirect URLs, or Supabase falls back to its Site URL)
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/`,
      });
      if (error) throw error;
    }, 'Reset link sent — check your email.');
  }

  // the person pressed Continue on a reset link: use its one-time token now
  async function handleConfirmReset() {
    setIsSubmitting(true);
    const { data, error } = await supabase.auth.verifyOtp({ type: 'recovery', token_hash: pendingResetToken });
    setIsSubmitting(false);
    setPendingResetToken(null);
    if (error) {
      setAuthNotice({
        tone: 'error',
        title: 'That link has expired or was already used',
        text: 'Password reset links work once and only for a limited time. Enter your email below and we’ll send you a new one.',
        mode: 'reset',
      });
      return;
    }
    if (data?.session) setSession(data.session);
    setRecovery(true);
  }

  async function handleSetPassword(password) {
    const ok = await run(async () => {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
    }, 'Password updated — you are signed in.');
    if (ok) {
      setRecovery(false);
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', window.location.pathname);
      }
    }
  }

  async function handleSignUp({ name, email, password, role }) {
    setIsSubmitting(true);
    // only Developer / QA are allowed at signup; Admin & Team Lead are
    // assigned later by an admin
    const safeRole = role === 'QA' ? 'QA' : 'Developer';
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: { name: name.trim(), role: safeRole },
        // confirmation link returns to wherever the app is running
        // (your Vercel domain in prod, localhost in dev)
        emailRedirectTo: window.location.origin,
      },
    });
    setIsSubmitting(false);
    if (error) return showToast(error.message, 'error');
    // When email confirmation is disabled, sign-up returns a live session —
    // set it immediately (same reasoning as sign-in) so data loads right away.
    if (data.session) setSession(data.session);
    showToast(
      data.session
        ? 'Account created'
        : 'Account created — confirm via email, then sign in.'
    );
  }

  async function handleSignOut() {
    await unregisterDevice(); // stop this browser receiving the prev user's pushes
    await supabase.auth.signOut();
    resetAll();
    navDepth.current = 0;
    router.replace('/');
  }

  /* ---- releases ---- */
  async function handleCreateRelease(form) {
    // TestFlight builds ship through App Store Connect, so their link is optional
    // (same rule as the form); a link that is given is still checked.
    const issue = linkIssue(form.linkUrl, form.releaseType !== 'testflight');
    if (issue) {
      showToast(issue, 'error');
      return;
    }
    const pickedItems = form.wbsTasks || [];       // existing WBS items chosen
    const newWbsItems = form.newWbsItems || [];    // new items to create ({title, module})
    const wbsEnabled = !!projectsById[form.projectId]?.wbsEnabled;
    const extraNote = form.additionalNote?.trim() ? `\n\n${form.additionalNote.trim()}` : '';

    const ok = await run(async () => {
      // Follow-up detection: a new build supersedes EVERY open sent-back cycle
      // on the same platform. Mobile spans both APK/Android and TestFlight/iOS,
      // so a mobile follow-up carries bugs from both; Web spans web releases.
      const newPlatform = form.platform || platformForReleaseType(form.releaseType);
      // web streams are per-component; mobile has no component axis
      const newComponent = newPlatform === 'Web' ? form.component || '' : '';
      const priors = await api.fetchSentBackReleases(
        form.projectId,
        user.id,
        newPlatform,
        newComponent
      );
      const primaryPrior = priors[0] || null;

      // Release notes:
      //  - tasks selected → generated from the tasks (feature release)
      //  - WBS project, no tasks, but prior sent-back cycle(s) → bug-fix release
      //  - otherwise → the manually-entered notes
      const linkedNames = [...pickedItems.map((t) => t.name), ...newWbsItems.map((n) => n.title)];
      let notes;
      if (linkedNames.length) {
        notes = linkedNames.map((n) => `- ${n}`).join('\n') + extraNote;
      } else if (wbsEnabled && priors.length) {
        notes = `Bug fixes for ${priors.map((p) => `v${p.version}`).join(', ')}` + extraNote;
      } else if (wbsEnabled && form.fixedBugs?.length) {
        // no new tasks, but fixed bugs for QA to re-test (they stay on their builds)
        notes = `Bug fixes to re-test:\n${form.fixedBugs.map((b) => `- ${b.title} (v${b.version})`).join('\n')}` + extraNote;
      } else {
        notes = form.releaseNotes.trim();
      }

      // Auto-assign QA AT CREATION: if the project has exactly one eligible QA
      // member, they own this release from the moment it exists — it never shows
      // as Unassigned and no one has to open it first. (TL/Admin can reassign.)
      const projectQaIds = new Set(
        (projectMembers || [])
          .filter(
            (m) =>
              m.projectId === form.projectId &&
              api.membershipActive(m) &&
              (m.projectRole === 'qa' || profilesById[m.userId]?.role === 'QA')
          )
          .map((m) => m.userId)
      );
      const eligibleQas = profiles.filter((p) => p.role === 'QA' && projectQaIds.has(p.id));
      const autoQa = eligibleQas.length === 1 ? eligibleQas[0] : null;
      const nowIso = new Date().toISOString();

      // Reject a duplicate version in the same stream up front (the DB unique
      // index is the hard guard; this gives a friendly message before it fires).
      const normV = normalizeVersion(form.version);
      const dupRel = paged
        ? (await api.fetchStreamVersions(form.projectId, newPlatform, newComponent)).some((v) => normalizeVersion(v) === normV)
        : releases.find(
            (r) =>
              r.projectId === form.projectId &&
              r.platform === newPlatform &&
              (newPlatform !== 'Web' || samePart(r.component, newComponent)) &&
              normalizeVersion(r.version) === normV
          );
      if (dupRel) {
        throw new Error(
          `Version ${formatVersion(form.version)} already exists for this ${newPlatform}${newComponent ? ` · ${newComponent}` : ''} stream — use a different version.`
        );
      }

      const releaseId = await api.createRelease({
        project_id: form.projectId,
        version: normalizeVersion(form.version),
        release_type: form.releaseType,
        platform: form.platform || platformForReleaseType(form.releaseType),
        environment: form.environment || 'Production',
        component: form.component || '',
        file_url: '',
        link_url: form.linkUrl.trim(),
        submitted_by: user.name,
        submitted_by_role: user.role,
        submitted_by_id: user.id,
        date: new Date().toISOString().slice(0, 10),
        release_notes: notes,
        status: 'qa_pending',
        qa_note: '',
        assigned_qa: autoQa ? autoQa.id : null,
        qa_assigned_at: autoQa ? nowIso : null,
        supersedes_release_id: primaryPrior ? primaryPrior.id : null,
        wbs_platform_type: form.wbsPlatformType || null,
      });

      // create any brand-new WBS items declared during submit (under the
      // release's derived WBS platform), then join them to the linked set
      if (newWbsItems.length) {
        const platformType = form.wbsPlatformType || wbsPlatformForRelease(form.platform, form.component);
        for (let i = 0; i < newWbsItems.length; i++) {
          const n = newWbsItems[i];
          const id = await api.createWbsItem(form.projectId, {
            title: n.title,
            module: n.module || '',
            platformType,
            position: 1000 + i,
            track: n.track || 'scope',
          });
          pickedItems.push({ id, name: n.title });
        }
        // creating items turns on WBS for a project that had none. Uses the
        // set_wbs_enabled RPC (SECURITY DEFINER) so a Developer submitter can flip
        // the flag on their team's project even though projects UPDATE is now
        // manager-only under the fixes20 RLS lockdown.
        if (!wbsEnabled) await api.setWbsEnabled(form.projectId);
      }

      if (pickedItems.length) {
        await api.createReleaseTasks(
          releaseId,
          pickedItems.map((t) => ({ taskId: t.id, taskName: t.name }))
        );
        // linked items move to In QA (locked for developers)
        await api.setWbsItemStatus(pickedItems.map((t) => t.id), 'in_qa');
      }

      // the auto-assigned QA gets a personal "assigned to you"; notify the rest
      // of the team's reviewers (QA + Team Lead) that a build needs QA
      if (autoQa && autoQa.id !== user.id) {
        await api.notify([autoQa.id], {
          type: 'qa_assigned',
          title: 'Assigned to you',
          message: `You were auto-assigned to QA ${newPlatform} v${form.version.trim()}`,
          releaseId,
        });
      }
      const teamId = projectsById[form.projectId]?.teamId;
      const reviewers = profiles
        .filter(
          (p) =>
            (p.role === 'QA' || p.role === 'Team Lead') &&
            teamId &&
            p.teamId === teamId &&
            p.id !== user.id &&
            p.id !== autoQa?.id
        )
        .map((p) => p.id);
      await api.notify(reviewers, {
        type: 'release_submitted',
        title: 'New release for QA',
        message: `${user.name} submitted ${newPlatform} v${form.version.trim()} for QA`,
        releaseId,
      });

      // Close every superseded release and MOVE its unresolved bugs onto the
      // new release atomically (one bug = one row — no duplicate carry-forward).
      if (priors.length) {
        const s = await api.moveBugsToRelease(releaseId, priors.map((p) => p.id), user.id);
        const qaIds = new Set(priors.map((p) => p.assignedQa).filter(Boolean));
        for (const qaId of qaIds) {
          await api.createNotification({
            user_id: qaId,
            type: 'release_followup',
            message: `${user.name} submitted a follow-up ${formatVersion(form.version)} for QA — ${s.pendingVerify} fix(es) to verify, ${s.unresolved} still open${s.awaitingLead ? `, ${s.awaitingLead} waiting for the Team Lead` : ''}.`,
            release_id: releaseId,
          });
        }
      }
    }, 'Release submitted');
    if (ok) {
      setShowSubmit(false);
      refetchReleases();
      refetchBugs();
    }
  }

  async function handleEditRelease(release, patch) {
    // keep stored versions bare (no leading "v") so the UI never double-prefixes
    if (patch && patch.version != null) patch.version = normalizeVersion(patch.version);
    const ok = await run(() => api.updateRelease(release.id, patch), 'Release updated');
    if (ok) {
      setEditingRelease(null);
      refetchReleases();
    }
  }

  async function handleReleaseStatus(release, newStatus, qaNote) {
    if (notAuthorized(release, 'qa')) return; // #8 — only assigned QA / team manager
    const now = new Date().toISOString();
    const patch = { status: newStatus, status_changed_at: now };
    if (qaNote != null) patch.qa_note = qaNote;
    if (newStatus === 'approved') patch.qa_completed_at = now;
    const ok = await run(async () => {
      await api.updateRelease(release.id, patch);
      // WBS reconciliation on the terminal QA outcomes. BOTH outcomes use the
      // SAME per-task rule: each linked task is Completed unless it still carries
      // an open blocking bug. A Sent Back release does NOT blanket-fail every task
      // — only the tasks with actual blocking bugs go back to In Progress.
      if (newStatus === 'approved' || newStatus === 'sent_back') {
        const links = (await api.fetchReleaseTasks(release.id)).filter((l) => l.taskId);
        await reconcileWbsItems(links.map((l) => l.taskId));
      }
      // notify the developer who submitted the release of the QA milestone
      const verb = {
        qa_in_progress: 'started QA on',
        qa_done: 'completed QA on',
        approved: 'approved',
        sent_back: 'sent back',
      }[newStatus];
      if (verb && release.submittedById && release.submittedById !== user.id) {
        await api.notify([release.submittedById], {
          type: `release_${newStatus}`,
          title: 'Release update',
          message: `${user.name} ${verb} v${release.version}`,
          releaseId: release.id,
        });
      }
      // Project Managers hear about every QA outcome (approved / sent back)
      if (newStatus === 'approved' || newStatus === 'sent_back') {
        const pms = profiles.filter((p) => isPm(p) && p.id !== user.id && p.id !== release.submittedById).map((p) => p.id);
        await api.notify(pms, {
          type: `release_${newStatus}`,
          title: 'Release update',
          message: `${user.name} ${verb} ${projectsById[release.projectId]?.name || 'a project'} v${release.version}`,
          releaseId: release.id,
        });
      }
    }, 'Release updated');
    if (ok) {
      refetchReleases();
      if (newStatus === 'sent_back') {
        // sent back after the next build was already submitted: the database
        // closed it and moved its open bugs to that newer build
        refetchBugs();
        const nowStatus = await api.fetchReleaseStatus(release.id).catch(() => null);
        if (nowStatus === 'closed') showToast('A newer build was already submitted, so this one is closed and its open bugs moved there.');
      }
    }
  }

  async function handleSaveNote(release, qaNote) {
    const ok = await run(
      () => api.updateRelease(release.id, { qa_note: qaNote }),
      'Note saved'
    );
    if (ok) refetchReleases();
  }

  async function handleAssignQa(release, qaId) {
    const patch = { assigned_qa: qaId || null };
    // stamp the first time a tester is assigned (for cycle-time analytics)
    if (qaId && !release.qaAssignedAt) patch.qa_assigned_at = new Date().toISOString();
    const ok = await run(
      () => api.updateRelease(release.id, patch),
      'Tester assigned'
    );
    if (ok) {
      if (qaId && qaId !== user.id) {
        await api.notify([qaId], {
          type: 'qa_assigned',
          title: 'Assigned to you',
          message: `${user.name} assigned you to QA v${release.version}`,
          releaseId: release.id,
        });
      }
      refetchReleases();
    }
  }

  async function handleDeleteRelease(release) {
    if (!await confirmAction('Delete this release? This cannot be undone.')) return;
    const ok = await run(
      () => api.deleteRelease(release.id),
      'Release deleted'
    );
    if (ok) {
      router.replace(paths.releases());
      refetchReleases();
    }
  }

  /* ---- bugs ---- */
  async function handleAddBug(release, form, file) {
    // A terminal release (approved / closed) has passed or left the QA gate — no
    // new bugs may be filed against it, so its Approved status can't silently
    // contradict the WBS. Report against the follow-up build instead.
    if (release.status === 'approved' || release.status === 'closed') {
      showToast('This release is already ' + (release.status === 'approved' ? 'approved' : 'closed') + ' — file bugs on a new build.', 'error');
      return;
    }
    // Requirement #2 — on a WBS release, every bug MUST link to a task, otherwise
    // reconciliation can't tell which task should stay In Progress. Only enforce
    // when the release actually has linked tasks (bug-fix releases have none).
    if (!form.wbsTaskId && projectsById[release.projectId]?.wbsEnabled) {
      const links = (await api.fetchReleaseTasks(release.id)).filter((l) => l.taskId);
      if (links.length) {
        showToast('Link this bug to a WBS task — every bug on a WBS release must map to a task.', 'error');
        return;
      }
    }
    const ok = await run(async () => {
      let screenshotUrl = '';
      if (file) screenshotUrl = await api.uploadFile('screenshots', file);
      const created = await api.createBug({
        release_id: release.id,
        title: form.title.trim(),
        description: form.description.trim(),
        severity: form.severity,
        screenshot_url: screenshotUrl,
        status: 'open',
        feature: form.feature || null,
        tags: form.tags || [],
        wbs_task_id: form.wbsTaskId || null,
        origin_release_id: release.id,
        created_by: user.name,
        created_by_id: user.id,
      });
      await api.logBugHistory({
        bug_id: created.id,
        release_id: release.id,
        action: 'created',
        new_status: 'open',
        moved_by: user.id,
      });
      // Only a BLOCKING bug (Major/Critical) fails the task back to In Progress;
      // a minor bug is recorded but doesn't block the task from completing at QA.
      if (form.wbsTaskId && isBlockingSeverity(form.severity)) {
        await api.setWbsItemStatus([form.wbsTaskId], 'in_progress');
      }
      // notify the developer who submitted this release
      await api.createNotification({
        user_id: release.submittedById,
        type: 'bug_filed',
        message: `${user.name} filed a bug on v${release.version}: ${form.title.trim()}`,
        release_id: release.id,
      });
    }, 'Bug reported');
    if (ok) refetchBugs();
  }

  // ---- authorization (app-layer; the DB guard is fixes20.sql) ----
  // #8 — QA actions on a release (its bugs + status transitions) are limited to the
  //      release's ASSIGNED QA, plus the team's manager. QA B can't touch QA A's release.
  // #9 — a Team Lead only manages their OWN team's work; Admin manages any team;
  //      a Project Manager manages the projects they're assigned to.
  function isTeamManagerOf(release) {
    return managesProject(user, projectsById[release.projectId]);
  }
  function canQaActOn(release) {
    if (isTeamManagerOf(release)) return true;
    return user.role === 'QA' && (!release.assignedQa || release.assignedQa === user.id);
  }
  // Developer workflow (Start / Mark fixed) belongs to the people building the
  // release — its submitter, or a Developer on the project's team — plus the
  // team's manager (Admin / Team Lead), who can always act. This is deliberately
  // NOT the QA gate: QA verifies/reopens, developers start/fix.
  function canDevActOn(release) {
    if (isTeamManagerOf(release)) return true;
    const project = projectsById[release.projectId];
    const onTeam = !!project?.teamId && project.teamId === (user.teamId ?? null);
    return release.submittedById === user.id || (user.role === 'Developer' && onTeam);
  }
  const notAuthorized = (release, kind) => {
    const ok =
      kind === 'manage' ? isTeamManagerOf(release)
      : kind === 'dev' ? canDevActOn(release)
      : canQaActOn(release);
    if (ok) return false;
    showToast(
      kind === 'manage'
        ? "Only this project's Team Lead, Project Manager or an Admin can do that."
        : kind === 'dev'
          ? "Only a developer on this release's team (or the team lead) can update this."
          : 'Only the QA assigned to this release (or the team lead) can update it.',
      'error'
    );
    return true;
  };

  // Shared, per-task WBS reconciliation — the SINGLE rule used everywhere a task's
  // QA outcome is decided (release Approved/Sent Back, and after a bug is verified).
  // A task is evaluated on its OWN bugs, independent of the overall release status:
  //   • has ≥1 open BLOCKING bug (Major/Critical) → In Progress
  //   • no open blocking bug, on a release QA ruled on → Completed (minor bugs don't block)
  //   • no open blocking bug, never ruled on by QA     → left as it is. Verifying or
  //     deleting a bug must not complete a task SQA hasn't reviewed.
  async function reconcileWbsItems(itemIds) {
    const ids = [...new Set((itemIds || []).filter(Boolean))];
    if (!ids.length) return;
    // fetchBugsByTaskIds returns ACTIVE (non-verified) bugs on non-closed releases
    const active = await api.fetchBugsByTaskIds(ids);
    const blocked = new Set(active.filter((b) => isBlockingSeverity(b.severity)).map((b) => b.wbsTaskId));
    const toProgress = ids.filter((id) => blocked.has(id));
    const decided = await api.fetchQaDecidedTaskIds(ids);
    const toComplete = ids.filter((id) => !blocked.has(id) && decided.has(id));
    if (toProgress.length) await api.setWbsItemStatus(toProgress, 'in_progress');
    if (toComplete.length) await api.setWbsItemStatus(toComplete, 'completed');
  }

  // When a WBS-linked bug is verified, re-evaluate just that task with the shared rule.
  async function reconcileWbsTaskForBug(release, bug) {
    if (!bug.wbsTaskId) return;
    await reconcileWbsItems([bug.wbsTaskId]);
  }

  async function handleBugStatus(release, bug, newStatus) {
    // Gate by WHO owns the transition (not the QA gate for everything):
    //   • Developer — Start (→in_progress) and Mark fixed (→fixed)
    //   • QA / TL   — Verify (→verified) and Reopen (→open)
    //   • Either    — Needs clarification (→disputed)
    const kind =
      newStatus === 'disputed'
        ? (canDevActOn(release) || canQaActOn(release) ? 'ok' : 'qa')
        : ['in_progress', 'fixed'].includes(newStatus)
          ? 'dev'
          : 'qa';
    if (kind !== 'ok' && notAuthorized(release, kind)) return;
    const ok = await run(async () => {
      const patch = { status: newStatus };
      if (newStatus === 'verified') {
        patch.resolution = 'Fixed';
        patch.verified_at = new Date().toISOString();
        patch.verified_by_id = user.id;
      }
      await api.updateBug(bug.id, patch);
      await api.logBugHistory({
        bug_id: bug.id,
        release_id: release.id,
        action:
          { verified: 'approved', fixed: 'fixed', open: 'reopened', disputed: 'qa_failed', in_progress: 'assigned' }[
            newStatus
          ] || newStatus,
        previous_status: bug.status,
        new_status: newStatus,
        moved_by: user.id,
      });
      // Re-sync the WBS task when the bug is verified (may complete the task) OR
      // reopened (was verified → now active again, so the task must leave Completed).
      if (newStatus === 'verified' || (bug.status === 'verified' && ['open', 'in_progress'].includes(newStatus))) {
        await reconcileWbsTaskForBug(release, bug);
      }
      if (newStatus === 'fixed') {
        await api.createNotification({
          user_id: bug.createdById,
          type: 'bug_fixed',
          message: `${user.name} marked bug "${bug.title}" as fixed on v${release.version}`,
          release_id: release.id,
        });
      }
      if (newStatus === 'disputed') {
        // ping the other side that clarification is needed
        const other = bug.createdById === user.id ? release.submittedById : bug.createdById;
        await api.createNotification({
          user_id: other,
          type: 'bug_disputed',
          message: `${user.name} needs clarification on bug "${bug.title}" (v${release.version})`,
          release_id: release.id,
        });
      }
    });
    if (ok) refetchBugs();
  }

  /* QA verifies several fixed bugs on one build together (audit stage 4) */
  async function handleVerifyMany(release, list) {
    if (!list.length || notAuthorized(release, 'qa')) return;
    const ok = await run(async () => {
      for (const bug of list) {
        await api.updateBug(bug.id, { status: 'verified', resolution: 'Fixed', verified_at: new Date().toISOString(), verified_by_id: user.id });
        await api.logBugHistory({ bug_id: bug.id, release_id: release.id, action: 'approved', previous_status: bug.status, new_status: 'verified', moved_by: user.id });
        await reconcileWbsTaskForBug(release, bug);
      }
    }, `${list.length} bug${list.length === 1 ? '' : 's'} verified`);
    if (ok) refetchBugs();
  }

  async function handleBugResolve(release, bug, resolution) {
    // A plain developer's close is a *proposal*: park the bug in `pending_tl`
    // and ask the project's Team Lead to verify. QA / Team Lead / Admin close
    // immediately (they are the verifier).
    const isDevProposal = user.role === 'Developer';
    // a developer may PROPOSE a close on any bug; everyone else (the verifier)
    // must be the assigned QA or the team's manager (#8/#9)
    if (!isDevProposal && notAuthorized(release, 'qa')) return;
    // capture the developer's optional reason up front (outside run(), so the
    // submit spinner doesn't spin behind a blocking prompt)
    const note = isDevProposal
      ? (window.prompt(`Optionally add a reason for marking "${bug.title}" as ${resolution}:`, '') || '').trim()
      : '';
    const ok = await run(async () => {
      if (isDevProposal) {
        await api.updateBug(bug.id, {
          status: 'pending_tl',
          resolution,
          resolution_by_id: user.id,
          resolution_note: note || null,
          resolution_at: new Date().toISOString(),
        });
        await api.logBugHistory({
          bug_id: bug.id,
          release_id: release.id,
          action: 'proposed_close',
          previous_status: bug.status,
          new_status: 'pending_tl',
          moved_by: user.id,
          notes: `${resolution}${note ? `: ${note}` : ''}`,
        });
        const teamId = projectsById[release.projectId]?.teamId;
        // the team's Team Lead and every Project Manager can verify it
        const leads = profiles.filter(
          (p) => (p.role === 'Team Lead' && teamId && p.teamId === teamId) || isPm(p)
        );
        for (const lead of leads) {
          await api.createNotification({
            user_id: lead.id,
            type: 'bug_close_requested',
            message: `${user.name} marked bug "${bug.title}" as ${resolution}${note ? ` — "${note}"` : ''} — needs your verification (v${release.version})`,
            release_id: release.id,
            bug_id: bug.id,
          });
        }
      } else {
        await api.updateBug(bug.id, {
          status: 'verified',
          resolution,
          verified_at: new Date().toISOString(),
          verified_by_id: user.id,
        });
        await api.logBugHistory({
          bug_id: bug.id,
          release_id: release.id,
          action: 'closed',
          previous_status: bug.status,
          new_status: 'verified',
          moved_by: user.id,
          notes: resolution,
        });
        await reconcileWbsTaskForBug(release, bug);
      }
    }, isDevProposal ? 'Sent for Team Lead verification' : 'Bug closed');
    if (ok) refetchBugs();
  }

  // Team Lead approves or rejects a developer's proposed close (`pending_tl`).
  async function handleBugCloseReview(release, bug, decision) {
    // this team's lead, a PM, an Admin or the Manager
    if (!canDecideBugClose(user, projectsById[release.projectId]) && notAuthorized(release, 'manage')) return;
    const ok = await run(async () => {
      if (decision === 'approve') {
        await api.updateBug(bug.id, {
          status: 'verified',
          verified_at: new Date().toISOString(),
          verified_by_id: user.id,
        });
        await api.logBugHistory({
          bug_id: bug.id,
          release_id: release.id,
          action: 'approved',
          previous_status: bug.status,
          new_status: 'verified',
          moved_by: user.id,
          notes: bug.resolution || null,
        });
        await reconcileWbsTaskForBug(release, bug);
        if (bug.resolutionById) {
          await api.createNotification({
            user_id: bug.resolutionById,
            type: 'bug_close_approved',
            message: `${user.name} approved closing "${bug.title}" as ${bug.resolution} (v${release.version})`,
            release_id: release.id,
          });
        }
      } else {
        // reject → it IS a real bug: send it back to the developer to fix
        await api.updateBug(bug.id, {
          status: 'in_progress',
          resolution: '',
          resolution_by_id: null,
        });
        await api.logBugHistory({
          bug_id: bug.id,
          release_id: release.id,
          action: 'rejected',
          previous_status: bug.status,
          new_status: 'in_progress',
          moved_by: user.id,
        });
        // it's a real (re-activated) bug — re-sync the WBS task
        await reconcileWbsTaskForBug(release, bug);
        if (bug.resolutionById) {
          await api.createNotification({
            user_id: bug.resolutionById,
            type: 'bug_close_rejected',
            message: `${user.name} rejected your "${bug.resolution}" decision on "${bug.title}" — please fix it (v${release.version})`,
            release_id: release.id,
          });
        }
      }
    }, decision === 'approve' ? 'Bug closed' : 'Sent back to developer');
    if (ok) refetchBugs();
  }

  async function handleDeleteBug(bug) {
    if (!await confirmAction('Delete this bug?')) return;
    const ok = await run(async () => {
      await api.deleteBug(bug.id);
      // deleting a bug may unblock its WBS task — re-sync it with the shared rule
      if (bug.wbsTaskId) await reconcileWbsItems([bug.wbsTaskId]);
    });
    if (ok) refetchBugs();
  }

  /* ---- comments ---- */
  async function handleAddComment(release, body, parentId) {
    const text = body.trim();
    const ok = await run(() =>
      api.createComment({
        release_id: release.id,
        parent_id: parentId || null,
        author_id: user.id,
        author_name: user.name,
        author_role: user.role,
        body: text,
      })
    );
    // notify @mentions + the release participants (best-effort)
    try {
      const lower = text.toLowerCase();
      const mentionIds = profiles
        .filter((p) => p.id !== user.id && p.name && lower.includes('@' + p.name.toLowerCase()))
        .map((p) => p.id);
      if (mentionIds.length) {
        await api.notify(mentionIds, {
          type: 'mention',
          title: 'You were mentioned',
          message: `${user.name} mentioned you on v${release.version}`,
          releaseId: release.id,
        });
      }
      const participants = [release.submittedById, release.assignedQa].filter(
        (id) => id && id !== user.id && !mentionIds.includes(id)
      );
      if (participants.length) {
        await api.notify(participants, {
          type: 'comment',
          title: 'New comment',
          message: `${user.name} commented on v${release.version}`,
          releaseId: release.id,
        });
      }
    } catch {
      /* notifications are best-effort */
    }
    return ok;
  }
  async function handleDeleteComment(id) {
    return run(() => api.deleteComment(id));
  }

  /* ---- projects + checklist (admin) ---- */
  async function handleCreateProject(p) {
    const ok = await run(async () => {
      const projectId = await api.createProject(p);
      // creator becomes the project's first (home) member so it's visible to them
      // (Admins and Project Managers see every project without a membership)
      if (projectId && user.role !== 'Admin' && !isPm(user)) {
        await api.addProjectMember({
          project_id: projectId,
          user_id: user.id,
          project_role: user.role === 'Team Lead' ? 'lead' : 'developer',
          access_type: 'home',
          granted_by: user.id,
        });
      }
    }, 'Project created');
    if (ok) {
      refetchProjects();
      refetchProjectMembers();
    }
  }
  async function handleUpdateProject(id, patch) {
    const ok = await run(() => api.updateProject(id, patch), 'Project updated');
    if (ok) refetchProjects();
    return ok;
  }
  async function handleDeleteProject(id) {
    const p = projects.find((x) => x.id === id);
    if (
      !await confirmAction({
        title: `Delete ${p?.name ? `"${p.name}"` : 'this project'}?`,
        message: 'Its WBS plan, logged time, QA checklist, members, project info and CMS tasks are removed too. Its builds and bugs stay, without a project. This can\'t be undone.\n\nIf the work is finished or stopped, set the project to Done or Cancelled instead: that keeps its history.',
        confirmLabel: 'Delete project',
        danger: true,
        typeToConfirm: p?.name || null,
      })
    )
      return false;
    const ok = await run(() => api.deleteProject(id), 'Project deleted');
    if (ok) {
      refetchProjects();
      refetchChecklist();
    }
    return ok;
  }
  async function handleAddChecklistItem(projectId, label, position) {
    const ok = await run(() =>
      api.createChecklistItem(projectId, label, position)
    );
    if (ok) refetchChecklist();
  }
  /* ---- project members ---- */
  async function handleAddMember(payload) {
    const ok = await run(
      () => api.addProjectMember({ ...payload, granted_by: user.id }),
      'Member added'
    );
    if (ok) refetchProjectMembers();
  }
  async function handleUpdateMember(id, patch) {
    const ok = await run(() => api.updateProjectMember(id, patch), 'Member updated');
    if (ok) refetchProjectMembers();
  }
  async function handleRemoveMember(id) {
    const ok = await run(() => api.removeProjectMember(id), 'Member removed');
    if (ok) refetchProjectMembers();
  }
  async function handleDeleteChecklistItem(id) {
    const ok = await run(() => api.deleteChecklistItem(id));
    if (ok) refetchChecklist();
  }

  /* ---- teams + members (admin / team lead) ---- */
  async function handleCreateTeam(name) {
    const ok = await run(() => api.createTeam(name), 'Team created');
    if (ok) refetchTeams();
  }
  async function handleDeleteTeam(id) {
    if (
      !await confirmAction(
        'Delete this team? Its members and projects become unassigned (visible only to admins).'
      )
    )
      return;
    const ok = await run(() => api.deleteTeam(id), 'Team deleted');
    if (ok) {
      refetchTeams();
      refetchProfiles();
      refetchProjects();
    }
  }
  async function handleCreateUser(payload) {
    const ok = await run(() => api.adminCreateUser(payload), 'Account created');
    if (ok) refetchProfiles();
    return ok;
  }
  // NOTE: renamed from a second `handleUpdateMember` — it collided with the
  // project-member updater above (1123), shadowing it so ProjectsTab's member-role
  // edits silently called updateProfile. This handles PROFILE (user) updates.
  async function handleUpdateProfile(id, patch) {
    const ok = await run(() => api.updateProfile(id, patch), 'Member updated');
    if (ok) refetchProfiles();
    return ok;
  }

  /* ---- notifications ---- */
  async function handleOpenNotif() {
    setShowNotif((v) => !v);
  }
  async function handleMarkAllRead() {
    await api.markAllNotificationsRead(user.id);
    refetchNotifications();
  }
  async function handleNotifClick(n) {
    if (!n.read) {
      await api.markNotificationRead(n.id);
      refetchNotifications();
    }
    // open what the alert is about: the bug, else the build
    if (n.bugId) {
      go(paths.bug(n.bugId));
      setShowNotif(false);
    } else if (n.releaseId) {
      setSelectedId(n.releaseId);
      setShowNotif(false);
    }
  }

  /* ---- render gates ---- */
  if (authLoading) return <AppSkeleton mode={navMode} />;

  if (pendingResetToken)
    return (
      <>
        <ConfirmResetScreen isSubmitting={isSubmitting} onContinue={handleConfirmReset} onCancel={() => setPendingResetToken(null)} />
        <Toast toast={toast} />
      </>
    );

  if (recovery)
    return (
      <>
        <SetPasswordScreen isSubmitting={isSubmitting} onSetPassword={handleSetPassword} />
        <Toast toast={toast} />
      </>
    );

  if (!session)
    return (
      <>
        <AuthScreen
          key={authNotice ? 'notice' : 'plain'}
          isSubmitting={isSubmitting}
          onSignIn={handleSignIn}
          onSignUp={handleSignUp}
          onResetRequest={async (email) => { await handleResetRequest(email); setAuthNotice(null); }}
          notice={authNotice}
          initialMode={authNotice?.mode || 'signin'}
        />
        <Toast toast={toast} />
      </>
    );

  if (profileMissing)
    return (
      <>
        <CenteredMessage>
          <div style={{ fontWeight: 500, marginBottom: 8 }}>
            No profile for this account
          </div>
          <div style={{ marginBottom: 16 }}>
            Your access may have been removed, or your email isn't confirmed yet.
          </div>
          <button style={ghostButton} onClick={handleSignOut}>
            Sign out
          </button>
        </CenteredMessage>
        <Toast toast={toast} />
      </>
    );

  if (!user) return <AppSkeleton mode={navMode} />;

  // a new account waits for an Admin (audit stage 10): no data until approved
  if (user.pendingApproval)
    return (
      <>
        <CenteredMessage>
          <div style={{ fontWeight: 600, fontSize: 15, color: 'var(--text)', marginBottom: 8 }}>Your account is waiting for approval</div>
          <div style={{ marginBottom: 16, maxWidth: 380, lineHeight: 1.5 }}>
            An Admin will confirm your role and team. You’ll see your work here once they do. If it’s urgent, ask your Team Lead.
          </div>
          <span style={{ display: 'inline-flex', gap: 8 }}>
            <button style={ghostButton} onClick={() => window.location.reload()}>Check again</button>
            <button style={ghostButton} onClick={handleSignOut}>Sign out</button>
          </span>
        </CenteredMessage>
        <Toast toast={toast} />
      </>
    );

  const isAdmin = user.role === 'Admin';
  const isLead = user.role === 'Team Lead';
  const isPmUser = isPm(user);
  // org-wide numbers and reports with a team filter: Admin, Manager, Project Manager
  const isExecutive = hasOrgScope(user);
  const canManage = isAdmin || isLead || isPmUser; // manages projects (Analytics, Manage)
  // the department Manager (every team; each team has its Team Lead)
  const isTeamMgr = isTeamManager(user);
  const canInsights = canSeeInsights(user);
  const canCreate = canCreateProjects(user);
  const canDelete = canDeleteProjects(user);
  const canSeePeople = isAdmin || isLead || isPmUser || isTeamMgr; // the Users / Team page (PMs: edit details only; the Manager: roles and teams)
  const canExportReports = isExecutive || isLead;
  const canSubmit = user.role === 'Developer' || isLead || isAdmin;
  const myTeam = teams.find((t) => t.id === myTeamId) || null;
  const reportProjects = isExecutive
    ? projects
    : isLead && myTeamId
      ? projects.filter((p) => projectInTeam(p, myTeamId))
      : scopedProjects;
  const reportProjectIds = new Set(reportProjects.map((p) => p.id));
  const reportReleases = releases.filter((r) => reportProjectIds.has(r.projectId));
  const reportBugs = bugs.filter((b) => reportProjectIds.has(releaseProjectId[b.releaseId]));

  // manager rights on the selected release (admin everywhere; lead in own team;
  // a PM on their assigned projects)
  const isManagerOfSelected = !!selected && managesProject(user, projectsById[selected.projectId]);
  // a Manager on their teams' builds: assign the tester, decide proposed bug closes
  const canAssignQaOfSelected = !!selected && canAssignTester(user, projectsById[selected.projectId]);
  const canDecideClosesOfSelected = !!selected && canDecideBugClose(user, projectsById[selected.projectId]);

  const teamsById = {};
  teams.forEach((t) => (teamsById[t.id] = t));
  // the people and teams someone works with: everyone for org-wide roles, else their own team
  const myPeople = isExecutive ? profiles : profiles.filter((p) => p.teamId === myTeamId);
  const myTeams = isExecutive ? teams : teams.filter((t) => t.id === myTeamId);
  const visibleProfiles = isAdmin || isPmUser ? profiles : myPeople;
  // the Users page also lists people who left (Admins and Project Managers)
  const usersPageProfiles = isAdmin || isPmUser ? allProfiles : myPeople;
  // reports cover past work too: people who left are listed on their old team, marked (left)
  // (plain values: this is after the early returns, so no hooks here)
  const reportPeople = [
    ...myPeople,
    ...allProfiles.filter((p) => p.leftAt)
      .map((p) => ({ ...p, teamId: p.formerTeamId, name: `${p.name} (left)` }))
      .filter((p) => isExecutive || (p.teamId && p.teamId === myTeamId)),
  ];

  // the Excel reports live in Insights (audit stage 9); Developers and QA get their own
  const reportsNode = (canExportReports || user.role === 'QA' || user.role === 'Developer') ? (
    <ReportsSection
      selfOnly={!canExportReports}
      scopeProjectIds={isExecutive ? null : [...reportProjectIds]}
      user={user}
      isAdmin={isExecutive}
      projects={reportProjects}
      releases={legacy ? reportReleases : undefined}
      bugs={legacy ? reportBugs : undefined}
      profiles={reportPeople}
      teams={myTeams}
      projectMembers={projectMembers}
      projectsById={projectsById}
      profilesById={profilesById}
      showToast={showToast}
    />
  ) : null;

  return (
    <TimerProvider user={user} projects={timerProjects} showToast={showToast}>
        {/* The dark rail is the only chrome — brand, New menu, nav, notifications
            and the profile menu all live in NavRail; there is no top header bar. */}
        <div className="nav-layout">
          {/* AppSidebar — nav only; account + notifications live in AppHeader */}
          <NavRail
            page={page}
            onNavigate={setPage}
            teamName={isAdmin ? null : myTeam?.name}
            brand={brands.find((b) => b.isDefault) || null}
            canManage={canManage}
            canInsights={canInsights}
            canPeople={canSeePeople}
            isAdmin={isAdmin}
            isPm={isPmUser}
            orgView={isExecutive}
            isLead={isLead}
            collapsed={navCollapsed}
            onToggleCollapsed={toggleNav}
            mode={navMode}
            drawerOpen={menuOpen}
            onCloseDrawer={closeMenu}
          />

          <div className="nav-main">
            <AppHeader
              user={user}
              page={page}
              canSubmit={canSubmit}
              canManage={canManage}
              canCreateProject={canCreate}
              isAdmin={isAdmin}
              orgView={isExecutive}
              collapsed={navCollapsed}
              onToggleCollapsed={toggleNav}
              navMode={navMode}
              menuOpen={menuOpen}
              onOpenMenu={() => setMenuOpen(true)}
              unread={unread}
              notifOpen={showNotif}
              notifications={notifications}
              projects={scopedProjects}
              releases={lr}
              bugs={lb}
              searchScopeIds={releasesScopeIds}
              projectsById={projectsById}
              onToggleNotif={handleOpenNotif}
              onNotifClick={handleNotifClick}
              onMarkAllRead={handleMarkAllRead}
              onSubmitClick={() => setShowSubmit(true)}
              onNewProject={() => { go(paths.projects()); setNewProjectTick((n) => n + 1); }}
              onGo={go}
              onOpenProject={(id) => setHubProjectId(id)}
              onInviteUser={() => setPage('users')}
              onOpenRelease={(id) => setSelectedId(id)}
              onNavigate={setPage}
              onSettings={() => setPage('settings')}
              onSignOut={handleSignOut}
            />
        {page === 'dashboard' && (
          <div className="page-area">
            <FirstRunGuide user={user} go={go} />
            <DashboardHome
              user={user}
              teams={teams}
              profiles={profiles}
              projects={scopedProjects}
              scopeProjectIds={isExecutive ? null : releasesScopeIds}
              canSubmit={canSubmit}
              onSubmit={() => setShowSubmit(true)}
              nav={homeNav}
            />
          </div>
        )}

        {page !== 'dashboard' && (
          <div className="page-area anim-in">
            {/* a page this role can't open says so, instead of staying empty (audit stage 10) */}
            {((page === 'team' && !(canManage || isTeamMgr)) || (page === 'analytics' && !canInsights) || (page === 'users' && !canSeePeople) || ((page === 'teams' || page === 'brands') && !isAdmin)) && (
              <section style={{ ...card, padding: 24, maxWidth: 520, margin: '24px auto', textAlign: 'center' }}>
                <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>You don’t have access to this page</div>
                <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginBottom: 14 }}>
                  It’s for {page === 'teams' || page === 'brands' ? 'Admins' : page === 'users' ? 'Admins, Team Leads, Project Managers and the Manager' : 'other roles'}. If you need it, ask {user.role === 'Developer' || user.role === 'QA' ? 'your Team Lead or an Admin' : 'an Admin'}.
                </div>
                <button type="button" style={ghostButton} onClick={() => setPage('dashboard')}>Go to Home</button>
              </section>
            )}
            {page === 'team' && (canManage || isTeamMgr) && (
              <TeamPage
                teamId={teamPageId || myTeamId || teams[0]?.id}
                teams={teams}
                projects={scopedProjects}
                profiles={profiles}
                isAdmin={isAdmin}
                canGoUp={isExecutive}
                onUp={() => setPage('dashboard')}
                onOpenProject={(id) => setHubProjectId(id)}
                onOpenPerson={(id) => go(`/analytics/person/${id}`)}
                onNavigate={setPage}
              />
            )}

            {page === 'task' && (
              <TaskPage
                taskId={taskPageId}
                user={user}
                projectsById={projectsById}
                profilesById={profilesById}
                teams={teams}
                isExecutive={isExecutive}
                isLead={isLead}
                canManageProject={canManage}
                onOpenCompany={() => setPage('dashboard')}
                onOpenTeam={(id) => go(isExecutive ? paths.team(id) : '/team')}
                onOpenProject={(id) => setHubProjectId(id)}
                onOpenPlan={(id) => go(paths.project(id, 'plan'))}
                onOpenRelease={(id) => setSelectedId(id)}
                onOpenBug={(id) => go(paths.bug(id))}
              />
            )}

            {page === 'projecthub' && (
              <ProjectHub
                user={user}
                projects={scopedProjects}
                releases={lr || []}
                bugs={lb || []}
                profiles={profiles}
                projectMembers={projectMembers}
                projectsById={projectsById}
                profilesById={profilesById}
                releaseById={legacy ? releaseById : {}}
                canManage={canManage}
                canCreate={canCreate}
                canDelete={canDelete}
                isSubmitting={isSubmitting}
                showToast={showToast}
                projectId={hubProjectId}
                onSelectProject={setHubProjectId}
                tab={hubTab}
                sub={hubSub}
                onTab={(t, sub) => router.replace(paths.project(hubProjectId, t, sub))}
                onOpenTab={(id, t, sub) => go(paths.project(id, t, sub))}
                onProjectsChanged={refetchProjects}
                teams={teams}
                legacyLists={legacy}
                isAdmin={isAdmin}
                myTeamId={myTeamId}
                teamsById={teamsById}
                checklistItems={checklistItems}
                brands={brands}
                createSignal={newProjectTick}
                onCreateProject={handleCreateProject}
                onUpdateProject={handleUpdateProject}
                onDeleteProject={handleDeleteProject}
                onOpenCompany={isExecutive ? () => setPage('dashboard') : null}
                onOpenTeam={isExecutive || isLead ? (id) => go(isExecutive ? paths.team(id) : '/team') : null}
                onAddChecklistItem={handleAddChecklistItem}
                onDeleteChecklistItem={handleDeleteChecklistItem}
                onOpenBug={(id) => go(paths.bug(id))}
                onOpenRelease={(id) => setSelectedId(id)}
                onSubmit={canSubmit ? () => setShowSubmit(true) : null}
                onAddMember={handleAddMember}
                onUpdateMember={handleUpdateMember}
                onRemoveMember={handleRemoveMember}
              />
            )}

            {page === 'releases' && showSubmit && (
              <SubmitModal
                variant="page"
                projects={scopedProjects}
                sentBackReleases={paged ? mySentBackQ.data?.releases || [] : releases.filter(
                  (r) => r.status === 'sent_back' && r.submittedById === user.id
                )}
                bugs={paged ? mySentBackQ.data?.bugs || [] : bugs}
                isSubmitting={isSubmitting}
                onClose={() => setShowSubmit(false)}
                onSubmit={handleCreateRelease}
                prefillFrom={prefillQ.data || null}
              />
            )}

            {page === 'releases' && selectedId && (
              selected ? (
                <DetailModal
                  key={selected.id}
                  variant="page"
                  tab={releaseTab}
                  onTab={(t) => router.replace(paths.release(selected.id, t))}
                  release={selected}
                  project={projectsById[selected.projectId]}
                  user={user}
                  isManager={isManagerOfSelected}
                  canAssignQa={canAssignQaOfSelected}
                  canDecideCloses={canDecideClosesOfSelected}
                  profiles={profiles}
                  profilesById={profilesById}
                  projectMembers={projectMembers}
                  bugs={paged ? detail.bugs : bugs.filter((b) => b.releaseId === selected.id)}
                  supersedesRelease={paged ? detail.supersedes : releases.find((r) => r.id === selected.supersedesReleaseId) || null}
                  supersededByRelease={paged ? detail.supersededBy : releases.find((r) => r.supersedesReleaseId === selected.id) || null}
                  checklistItems={checklistItems.filter(
                    (c) => c.projectId === selected.projectId
                  )}
                  isSubmitting={isSubmitting}
                  showToast={showToast}
                  onClose={() => setSelectedId(null)}
                  onOpenRelease={(id) => go(paths.release(id))}
                  onStatusUpdate={handleReleaseStatus}
                  onSaveNote={handleSaveNote}
                  onAssignQa={handleAssignQa}
                  onDelete={handleDeleteRelease}
                  onEdit={(r) => setEditingRelease(r)}
                  onResubmit={(r) => go(paths.newRelease(r.id))}
                  onAddBug={handleAddBug}
                  onBugStatus={handleBugStatus}
                  onVerifyMany={handleVerifyMany}
                  onBugResolve={handleBugResolve}
                  onBugCloseReview={handleBugCloseReview}
                  onDeleteBug={handleDeleteBug}
                  onAddComment={handleAddComment}
                  onDeleteComment={handleDeleteComment}
                />
              ) : detailQ.isError ? (
                <PageHeader title="Build not found" subtitle="It may have been deleted, or it is outside your projects." />
              ) : (
                <div style={{ padding: 24, color: 'var(--color-text-tertiary)' }}>Loading release…</div>
              )
            )}

            {page === 'releases' && !showSubmit && !selectedId && (
              <ReleasesPage
                scopeProjectIds={releasesScopeIds}
                user={user}
                openBugTotal={openBugTotal}
                projects={scopedProjects}
                projectsById={projectsById}
                profilesById={profilesById}
                projectFilter={projectFilter}
                platformFilter={platformFilter}
                typeFilter={typeFilter}
                statusFilter={statusFilter}
                onProject={setProjectFilter}
                onPlatform={setPlatformFilter}
                onType={setTypeFilter}
                onStatus={setStatusFilter}
                loading={loading}
                canSubmit={canSubmit}
                onSubmit={() => setShowSubmit(true)}
                onOpen={(id) => setSelectedId(id)}
              />
            )}

            {page === 'bugs' && bugId && (
              <BugPage
                key={bugId}
                bugId={bugId}
                projectsById={projectsById}
                profilesById={profilesById}
                user={user}
                isSubmitting={isSubmitting}
                onClose={() => goBack(paths.bugs())}
                onOpenRelease={(id) => setSelectedId(id)}
                onBugStatus={handleBugStatus}
                onBugResolve={handleBugResolve}
                onBugCloseReview={handleBugCloseReview}
                onDeleteBug={handleDeleteBug}
              />
            )}

            {page === 'bugs' && !bugId && (
              <BugsPage
                onOpenBug={(id) => go(paths.bug(id))}
                scopeProjectIds={releasesScopeIds}
                bugs={lb}
                releases={lr}
                projects={scopedProjects}
                projectsById={projectsById}
                profilesById={profilesById}
                profiles={profiles}
                teams={myTeams}
                isAdmin={isExecutive}
                user={user}
                isSubmitting={isSubmitting}
                onOpenRelease={(id) => setSelectedId(id)}
                onBugStatus={handleBugStatus}
                onBugResolve={handleBugResolve}
                onBugCloseReview={handleBugCloseReview}
                onDeleteBug={handleDeleteBug}
              />
            )}

            {page === 'wbs' && (
              <WbsPage standalone user={user} projects={wbsProjects} releases={lr} bugs={lb} profiles={profiles} showToast={showToast} onProjectsChanged={refetchProjects} />
            )}

            {/* ONE Insights page for every role, on the home's Team matrix:
                /analytics → /analytics/team/<id> → /analytics/project/<id> · /analytics/person/<id>.
                Old /analytics/<tab> links land on the top level. */}
            {page === 'analytics' && canInsights && (
              <InsightsPage
                user={user}
                teams={myTeams}
                profiles={myPeople}
                projects={scopedProjects}
                scopeProjectIds={releasesScopeIds}
                level={analyticsMember ? 'person' : insightsLevel || 'home'}
                id={analyticsMember || insightsId}
                nav={homeNav}
              />
            )}
            {page === 'analytics' && canInsights && !analyticsMember && (insightsLevel || 'home') === 'home' && reportsNode && (
              <div id="reports" style={{ marginTop: 24 }}>{reportsNode}</div>
            )}

            {/* time log reports: every role, scoped in the database (time-log-reports-plan.md §5) */}
            {page === 'timereports' && (
              <TimeReportsPage
                user={user}
                teams={teams}
                profiles={allProfiles}
                projects={projects}
                scopeProjects={scopedProjects}
                nav={homeNav}
              />
            )}

            {page === 'users' && canSeePeople && (
              <>
                <UsersTab
                  scopeProjectIds={releasesScopeIds}
                  currentUser={user}
                  isAdmin={isAdmin}
                  isPm={isPmUser}
                  myTeamId={myTeamId}
                  profiles={usersPageProfiles}
                  teams={teams}
                  teamsById={teamsById}
                  releases={lr}
                  bugs={lb}
                  projectMembers={projectMembers}
                  isSubmitting={isSubmitting}
                  showToast={showToast}
                  onUpdateMember={handleUpdateProfile}
                  onCreateUser={handleCreateUser}
                  refetchProfiles={refetchProfiles}
                />
              </>
            )}

            {page === 'teams' && isAdmin && (
              <>
                <TeamsTab
                  teams={teams}
                  profiles={profiles}
                  projects={projects}
                  isSubmitting={isSubmitting}
                  onCreateTeam={handleCreateTeam}
                  onDeleteTeam={handleDeleteTeam}
                />
              </>
            )}

            {page === 'brands' && isAdmin && (
              <>
                <BrandsTab
                  brands={brands}
                  projects={projects}
                  userId={user.id}
                  showToast={showToast}
                  onChanged={refetchBrands}
                  onProjectsChanged={refetchProjects}
                />
              </>
            )}

            {page === 'help' && <HelpPage user={user} />}
            {page === 'settings' && (
              <SettingsPage
                user={user}
                team={myTeam}
                onSignOut={handleSignOut}
                reports={reportsNode && (
                  <section style={{ ...card, padding: 16 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Reports moved to Insights</div>
                    <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 10 }}>The Excel reports now sit with the numbers they come from.</div>
                    <button type="button" style={ghostButton} onClick={() => setPage('analytics')}>Open Insights → Reports</button>
                  </section>
                )}
              />
            )}
          </div>
        )}

      {editingRelease && (
        <EditReleaseModal
          release={editingRelease}
          project={projectsById[editingRelease.projectId]}
          isSubmitting={isSubmitting}
          onClose={() => setEditingRelease(null)}
          onSave={(patch) => handleEditRelease(editingRelease, patch)}
        />
      )}

        <Toast toast={toast} />
        <TooltipLayer />
          </div>
        </div>
    </TimerProvider>
  );
}

/* ================================================================== */
/* Small bits                                                         */
/* ================================================================== */

