import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Socket } from 'socket.io-client';
import { notifyContentSync } from './apiCache';

/**
 * Keeps open screens in step with the database. The server sends the topic that changed ("orders",
 * "riders"...) whenever any app saves something; screens using these hooks then quietly reload.
 */
export type ContentTopic = 'categories' | 'products' | 'banners' | 'promo' | 'home' | 'deals' | 'settings';
export type LiveTopic =
  | ContentTopic
  | 'orders'
  | 'returns'
  | 'sellers'
  | 'riders'
  | 'customers'
  | 'wallet'
  | 'ledger'
  | 'stock'
  | 'subscriptions'
  | 'catalog'
  | 'staff'
  | 'support'
  | 'pages';

const DATA_EVENT = 'unnati_data_changed';
const CONTENT_EVENT = 'unnati_content_updated';
const CONTENT_TOPICS = ['categories', 'products', 'banners', 'promo', 'home', 'deals', 'settings'];

export const announceDataChanged = (topics: string[]) =>
  window.dispatchEvent(new CustomEvent(DATA_EVENT, { detail: { topics } }));

// Kept outside: a reconnect may come as a brand-new socket
let wasConnected = false;

/** Pass a logged-in socket: forwards the server's change messages to the open screens. */
export const attachLiveData = (socket: Socket) => {
  socket.on('data-changed', (payload: { topics?: string[] }) => announceDataChanged(payload?.topics || []));
  socket.on('connect', () => {
    // Back after a dropped connection: anything could have changed meanwhile
    if (wasConnected) announceDataChanged(['*']);
    wasConnected = true;
  });
};

let liveRefresh = false;
/** True while a screen is reloading because of a live change: keep the list on screen, no spinner. */
export const isLiveRefresh = () => liveRefresh;

interface Options {
  /** Shortest time between two reloads. Use more for heavy reports. */
  minIntervalMs?: number;
  /** True while the user edits rows in the list: waits, then catches up once */
  paused?: boolean;
}

/**
 * Runs `reload` when one of the topics changes. Hidden tabs wait and reload once when shown again.
 * Inside `reload`, isLiveRefresh() is true until its first `await`.
 */
export const useLiveReload = (topics: LiveTopic[], reload: () => unknown, { minIntervalMs = 2000, paused = false }: Options = {}) => {
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const resumeRef = useRef<() => void>(() => undefined);
  const key = topics.join(',');

  useEffect(() => {
    const wanted = new Set(key.split(','));
    const wantsContent = CONTENT_TOPICS.some((t) => wanted.has(t));
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastRun = 0;
    let waiting = false;

    const run = () => {
      timer = undefined;
      if (document.visibilityState !== 'visible' || pausedRef.current) {
        waiting = true;
        return;
      }
      lastRun = Date.now();
      liveRefresh = true;
      try {
        void reloadRef.current();
      } finally {
        liveRefresh = false;
      }
    };
    const schedule = () => {
      if (timer) return;
      // A small random wait, so hundreds of open apps don't all ask the server in the same instant
      const spread = 200 + Math.random() * 500;
      timer = setTimeout(run, Math.max(spread, lastRun + minIntervalMs - Date.now()));
    };

    const onData = (e: Event) => {
      const changed: string[] = (e as CustomEvent).detail?.topics || [];
      if (changed.some((t) => t === '*' || wanted.has(t))) schedule();
    };
    const onContent = (e: Event) => {
      if (!wantsContent) return;
      const detail = (e as CustomEvent).detail || {};
      const changed: string[] = detail.types || [detail.type || 'all'];
      if (changed.some((t) => t === 'all' || wanted.has(t))) schedule();
    };
    const resume = () => {
      if (document.visibilityState === 'visible' && !pausedRef.current && waiting) {
        waiting = false;
        schedule();
      }
    };
    resumeRef.current = resume;

    window.addEventListener(DATA_EVENT, onData);
    window.addEventListener(CONTENT_EVENT, onContent);
    document.addEventListener('visibilitychange', resume);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener(DATA_EVENT, onData);
      window.removeEventListener(CONTENT_EVENT, onContent);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [key, minIntervalMs]);

  useEffect(() => {
    if (!paused) resumeRef.current();
  }, [paused]);
};

/** The same, as a counter to add to a fetch effect's dependencies. */
export const useLiveTick = (topics: LiveTopic[], options?: Options) => {
  const [tick, setTick] = useState(0);
  // flushSync: the effect runs right away, while isLiveRefresh() is still true
  useLiveReload(topics, () => flushSync(() => setTick((t) => t + 1)), options);
  return tick;
};

/** A phone that slept, or a laptop that was closed, may have missed messages: refresh on return. */
const AWAY_MS = 60_000;
let hiddenSince = 0;
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenSince = Date.now();
    } else if (hiddenSince && Date.now() - hiddenSince > AWAY_MS) {
      hiddenSince = 0;
      announceDataChanged(['*']);
      notifyContentSync('all', false);
    }
  });
}
