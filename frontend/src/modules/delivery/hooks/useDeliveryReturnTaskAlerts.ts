import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { getReturnTasks, rejectReturnTask, ReturnTask, updateReturnTaskStatus } from '../../../services/api/delivery/deliveryService';

/**
 * "New return pickup" popup for the rider. Tasks arrive over the socket (forwarded by
 * useDeliveryOrderNotifications as a window event) and, as a backup for when the socket was down,
 * from a check every 20 seconds. Each task pops up once; "Later" leaves it in Return Orders.
 */

/** Fired when the rider's return pickups change, so the Return Orders page reloads. */
export const RETURN_TASKS_CHANGED_EVENT = 'delivery-return-tasks-changed';
const SOCKET_EVENT = 'delivery-new-return-task';
const POLL_MS = 20_000;
const SEEN_KEY = 'rider_return_task_popups_seen';

const readSeen = (): string[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
};

const markSeen = (id: string) => {
  try {
    const seen = readSeen().filter((x) => x !== id);
    seen.push(id);
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen.slice(-200)));
  } catch {
    // storage unavailable: a popup may repeat
  }
};

// An assignment id is reused when a pickup is re-offered, so key on id + offer time
const offerKey = (task: Pick<ReturnTask, 'id' | 'createdAt'>) => `${task.id}:${task.createdAt || ''}`;

export const useDeliveryReturnTaskAlerts = () => {
  const { isAuthenticated, user } = useAuth();
  const [queue, setQueue] = useState<ReturnTask[]>([]);
  const queueRef = useRef(queue);
  queueRef.current = queue;

  const enqueue = useCallback((task: ReturnTask) => {
    if (!task?.id || task.status !== 'Assigned') return;
    const key = offerKey(task);
    if (readSeen().includes(key)) return;
    markSeen(key);
    setQueue((q) => (q.some((t) => t.id === task.id) ? q : [...q, task]));
    window.dispatchEvent(new CustomEvent(RETURN_TASKS_CHANGED_EVENT));
  }, []);

  useEffect(() => {
    if (!isAuthenticated || user?.userType !== 'Delivery') return;
    let cancelled = false;
    let running = false;

    const check = async () => {
      if (running || cancelled) return;
      running = true;
      try {
        const tasks = await getReturnTasks();
        if (cancelled) return;
        tasks.filter((t) => t.status === 'Assigned').forEach(enqueue);
        // Drop popups for tasks that were taken away (re-assigned or the request was rejected)
        const stillAssigned = new Set(tasks.filter((t) => t.status === 'Assigned').map((t) => t.id));
        setQueue((q) => q.filter((t) => stillAssigned.has(t.id)));
      } catch {
        // offline: next tick
      } finally {
        running = false;
      }
    };

    const onSocketTask = (e: Event) => enqueue((e as CustomEvent).detail as ReturnTask);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };

    void check();
    const timer = setInterval(check, POLL_MS);
    window.addEventListener(SOCKET_EVENT, onSocketTask);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener(SOCKET_EVENT, onSocketTask);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
    };
  }, [isAuthenticated, user?.userType, user?.id, enqueue]);

  const close = useCallback((id: string) => {
    setQueue((q) => q.filter((t) => t.id !== id));
    window.dispatchEvent(new CustomEvent(RETURN_TASKS_CHANGED_EVENT));
  }, []);

  const accept = useCallback(async (id: string) => {
    const res = await updateReturnTaskStatus(id, 'Accepted');
    close(id);
    return res;
  }, [close]);

  const decline = useCallback(async (id: string) => {
    const res = await rejectReturnTask(id);
    close(id);
    return res;
  }, [close]);

  return { currentTask: queue[0] || null, accept, decline, dismiss: close };
};
