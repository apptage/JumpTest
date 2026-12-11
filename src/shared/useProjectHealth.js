/* Health for a set of projects, from the one rule (projectHealth.js) over the
   database's facts. Query keys start with 'metrics', so a change to a build or
   bug (refetchReleases / refetchBugs) refreshes it.
   → { byId: { [projectId]: health | null }, facts: { [projectId]: facts }, loading, error }
   facts: criticalOpen, majorOpen, overdue[], dueSoon[], inQa, tasksInProgress, lastActivity … */
import { useMemo } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import * as api from '@/api.js';
import { projectHealthMap } from '@shared/projectHealth.js';

const NONE = {};

export function useProjectHealth(projectIds, { enabled = true } = {}) {
  const ids = useMemo(() => (projectIds ? [...new Set(projectIds)].sort() : []), [projectIds]);
  const key = ids.join(',');
  const q = useQuery({
    queryKey: ['metrics', 'projectHealth', key],
    queryFn: () => api.fetchProjectHealthFacts(ids),
    enabled: enabled && ids.length > 0,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
  return useMemo(() => ({
    byId: q.data ? projectHealthMap(q.data) : NONE,
    facts: q.data || NONE,
    loading: enabled && ids.length > 0 && q.isPending,
    error: q.error || null,
  }), [q.data, q.isPending, q.error, enabled, ids.length]);
}
