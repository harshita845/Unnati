import { useEffect, useRef } from 'react';

/**
 * Fired in the browser when a customer raises a new return / replacement request, so any open
 * requests list reloads by itself instead of staying stale until the page is refreshed.
 */
export const RETURN_REQUESTS_CHANGED_EVENT = 'return-requests-changed';

export const announceReturnRequestsChanged = () => {
  window.dispatchEvent(new CustomEvent(RETURN_REQUESTS_CHANGED_EVENT));
};

/** Run `reload` whenever a new request arrives, and when the user comes back to the tab. */
export const useReloadOnReturnRequests = (reload: () => void) => {
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  useEffect(() => {
    const run = () => reloadRef.current();
    const onVisible = () => {
      if (document.visibilityState === 'visible') run();
    };
    window.addEventListener(RETURN_REQUESTS_CHANGED_EVENT, run);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener(RETURN_REQUESTS_CHANGED_EVENT, run);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
};
