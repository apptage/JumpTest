/* A list filter kept in the page address (?status=qa_pending&project=…), so a
   link from Home opens the exact list behind a number, a refresh keeps it and
   the address can be shared. The default value is never written to the URL. */
import { useCallback, useEffect, useState } from 'react';

const read = (key) => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(key));

/* syncKey: pass the pathname, so an in-app link (router.push) to this page with
   other filters is picked up too, not only Back/Forward */
export function useUrlParam(key, fallback, syncKey) {
  const [value, setValue] = useState(() => read(key) ?? fallback);

  useEffect(() => { setValue(read(key) ?? fallback); }, [key, fallback, syncKey]);

  // Back/Forward, or a link to the same page with other filters
  useEffect(() => {
    const sync = () => setValue(read(key) ?? fallback);
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [key, fallback]);

  const set = useCallback((next) => {
    setValue(next);
    const url = new URL(window.location.href);
    if (next == null || next === fallback || next === '') url.searchParams.delete(key);
    else url.searchParams.set(key, next);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }, [key, fallback]);

  return [value, set];
}
