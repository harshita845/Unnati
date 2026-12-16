import { useState, useEffect, useCallback, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { useAuth } from '../context/AuthContext';
import { OrderNotificationData } from '../services/api/delivery/deliveryOrderNotificationService';
import { acceptOrder, rejectOrder } from '../services/api/delivery/deliveryOrderNotificationService';
import { getSocketBaseURL, isRealtimeAvailable } from '../services/api/config';
import { getPendingOrders } from '../services/api/delivery/deliveryService';
import { getCurrentModuleToken } from '../utils/moduleAuth';
import { attachLiveData } from '../utils/liveData';

interface NotificationState {
    currentNotification: OrderNotificationData | null;
    notificationQueue: OrderNotificationData[];
    isConnected: boolean;
    error: string | null;
}

// Keep reconnecting for as long as the app is open. It used to give up after 5 tries, so one backend
// restart or a short network drop silently stopped every new-order popup until the page was reloaded.
const MAX_RECONNECT_ATTEMPTS = Infinity;
const INITIAL_RECONNECT_DELAY = 2000;
const MAX_RECONNECT_DELAY = 30000;
/** Backup check for offers the socket missed (it was down, or sockets are off on this hosting). */
const OFFER_POLL_MS = 20000;
/** Only offers this recent pop up; older ones are still in the Pending list. */
const OFFER_MAX_AGE_MS = 60 * 60 * 1000;

export const useDeliveryOrderNotifications = () => {
    const { isAuthenticated, user } = useAuth();
    const [state, setState] = useState<NotificationState>({
        currentNotification: null,
        notificationQueue: [],
        isConnected: false,
        error: null,
    });

    const socketRef = useRef<Socket | null>(null);
    const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const reconnectAttemptsRef = useRef(0);
    /** Offers already popped up this session (from the socket or the backup check), so none repeats. */
    const shownOfferIdsRef = useRef<Set<string>>(new Set());

    /** Show an offer now, or queue it behind the one on screen. Each order pops up once. */
    const enqueueOffer = useCallback((offer: OrderNotificationData) => {
        const id = String(offer.orderId);
        if (shownOfferIdsRef.current.has(id)) return;
        shownOfferIdsRef.current.add(id);
        setState(prev => {
            if (String(prev.currentNotification?.orderId) === id || prev.notificationQueue.some(n => String(n.orderId) === id)) {
                return prev;
            }
            if (prev.currentNotification) {
                return { ...prev, notificationQueue: [...prev.notificationQueue, offer] };
            }
            return { ...prev, currentNotification: offer };
        });
    }, []);

    const connectSocket = useCallback(() => {
        if (!isAuthenticated || user?.userType !== 'Delivery' || !user?.id) {
            return;
        }

        // Clear any existing reconnect timeout
        if (reconnectTimeoutRef.current) {
            clearTimeout(reconnectTimeoutRef.current);
            reconnectTimeoutRef.current = null;
        }

        if (!isRealtimeAvailable()) return;
        const token = getCurrentModuleToken();
        const socket = io(getSocketBaseURL(), {
            auth: {
                token,
            },
            transports: ['polling', 'websocket'],
            reconnection: true,
            reconnectionAttempts: MAX_RECONNECT_ATTEMPTS,
            reconnectionDelay: INITIAL_RECONNECT_DELAY,
            reconnectionDelayMax: MAX_RECONNECT_DELAY,
            timeout: 20000,
        });

        socketRef.current = socket;
        attachLiveData(socket);

        socket.on('connect', () => {
            console.log('🔌 Delivery notification socket connected');
            reconnectAttemptsRef.current = 0;
            setState(prev => ({
                ...prev,
                isConnected: true,
                error: null,
            }));

            // Join delivery notification room
            socket.emit('join-delivery-notifications', user.id);
        });

        socket.on('joined-notifications-room', (data: any) => {
            console.log('✅ Successfully joined notifications room:', data);
        });

        socket.on('connect_error', (error) => {
            console.error('❌ Socket connection error:', error.message);
            setState(prev => ({
                ...prev,
                isConnected: false,
                error: `Connection failed: ${error.message}`,
            }));
        });

        socket.on('disconnect', (reason) => {
            console.warn('⚠️ Socket disconnected:', reason);
            setState(prev => ({
                ...prev,
                isConnected: false,
            }));
        });

        // A return / replacement pickup was offered to this rider: the return-task popup handles it
        socket.on('new-return-task', (task: any) => {
            window.dispatchEvent(new CustomEvent('delivery-new-return-task', { detail: task }));
        });

        // The store/admin finished that return themselves: drop it from the rider's list
        socket.on('return-task-closed', () => {
            window.dispatchEvent(new CustomEvent('delivery-return-tasks-changed'));
        });

        socket.on('new-order', (orderData: OrderNotificationData) => {
            console.log('📦 New order notification received:', orderData);
            enqueueOffer(orderData);
        });

        socket.on('order-accepted', (data: { orderId: string; acceptedBy: string }) => {
            console.log('✅ Order accepted by another delivery boy:', data);

            setState(prev => {
                // If this is the current notification, clear it
                if (prev.currentNotification?.orderId === data.orderId) {
                    // Show next notification from queue if available
                    const nextNotification = prev.notificationQueue[0] || null;
                    return {
                        ...prev,
                        currentNotification: nextNotification,
                        notificationQueue: prev.notificationQueue.slice(1),
                    };
                }
                // Remove from queue if it's there
                return {
                    ...prev,
                    notificationQueue: prev.notificationQueue.filter(
                        notif => notif.orderId !== data.orderId
                    ),
                };
            });
        });

        socket.on('order-rejected-by-all', (data: { orderId: string }) => {
            console.log('❌ All delivery boys rejected order:', data);

            setState(prev => {
                // If this is the current notification, clear it
                if (prev.currentNotification?.orderId === data.orderId) {
                    // Show next notification from queue if available
                    const nextNotification = prev.notificationQueue[0] || null;
                    return {
                        ...prev,
                        currentNotification: nextNotification,
                        notificationQueue: prev.notificationQueue.slice(1),
                    };
                }
                // Remove from queue if it's there
                return {
                    ...prev,
                    notificationQueue: prev.notificationQueue.filter(
                        notif => notif.orderId !== data.orderId
                    ),
                };
            });
        });

        socket.on('disconnect', (reason: any) => {
            console.log('❌ Delivery notification socket disconnected:', reason);
            setState(prev => ({ ...prev, isConnected: false }));

            // Attempt reconnection
            if (reason === 'io server disconnect' || reason === 'io client disconnect') {
                return; // Don't auto-reconnect if intentionally disconnected
            }

            attemptReconnect();
        });

        socket.on('connect_error', (error: any) => {
            console.error('Socket connection error:', error);
            setState(prev => ({
                ...prev,
                isConnected: false,
                error: 'Failed to connect to notification server',
            }));

            attemptReconnect();
        });

        socket.on('error', (error: any) => {
            console.error('Socket error:', error);
            setState(prev => ({
                ...prev,
                error: 'Notification service error',
            }));
        });

        return socket;
    }, [isAuthenticated, user, enqueueOffer]);

    const attemptReconnect = useCallback(() => {
        reconnectAttemptsRef.current += 1;

        if (reconnectAttemptsRef.current > MAX_RECONNECT_ATTEMPTS) {
            console.log('❌ Max reconnection attempts reached');
            setState(prev => ({
                ...prev,
                error: 'Unable to connect. Please refresh the page.',
            }));
            return;
        }

        const delay = Math.min(MAX_RECONNECT_DELAY, INITIAL_RECONNECT_DELAY * Math.pow(2, Math.min(reconnectAttemptsRef.current - 1, 10)));
        console.log(`🔄 Reconnecting in ${delay}ms (attempt ${reconnectAttemptsRef.current})`);

        reconnectTimeoutRef.current = setTimeout(() => {
            disconnectSocket();
            connectSocket();
        }, delay);
    }, [connectSocket]);

    const disconnectSocket = useCallback(() => {
        if (reconnectTimeoutRef.current) {
            clearTimeout(reconnectTimeoutRef.current);
            reconnectTimeoutRef.current = null;
        }

        if (socketRef.current) {
            socketRef.current.disconnect();
            socketRef.current = null;
        }
    }, []);

    const handleAccept = useCallback(async (orderId: string, navigate?: (path: string) => void) => {
        if (!user?.id) {
            return { success: false, message: 'Please log in again' };
        }

        try {
            const result = await acceptOrder(orderId);

            if (result.success) {
                // Clear current notification and show next from queue
                setState(prev => {
                    const nextNotification = prev.notificationQueue[0] || null;
                    return {
                        ...prev,
                        currentNotification: nextNotification,
                        notificationQueue: prev.notificationQueue.slice(1),
                    };
                });

                // Navigate to order detail page
                if (navigate) {
                    navigate(`/delivery/orders/${orderId}`);
                }
            } else if (result.message === 'Order notification not found') {
                // If notification is not found on server (stale), clear it from UI too
                console.warn('⚠️ clearing stale notification:', orderId);
                setState(prev => {
                    const nextNotification = prev.notificationQueue[0] || null;
                    return {
                        ...prev,
                        currentNotification: nextNotification,
                        notificationQueue: prev.notificationQueue.slice(1),
                    };
                });
            }

            return result;
        } catch (error: any) {
            return { success: false, message: error.message || 'Failed to accept order' };
        }
    }, [user]);

    const handleReject = useCallback(async (orderId: string) => {
        if (!user?.id) {
            return { success: false, message: 'Please log in again', allRejected: false };
        }

        // Immediately clear the notification from UI
        setState(prev => {
            const nextNotification = prev.notificationQueue[0] || null;
            return {
                ...prev,
                currentNotification: nextNotification,
                notificationQueue: prev.notificationQueue.slice(1),
            };
        });

        try {
            // Perform the actual rejection in the background
            const result = await rejectOrder(orderId);
            return result;
        } catch (error: any) {
            console.error('Failed to reject order in background:', error);
            return { success: false, message: error.message || 'Failed to reject order', allRejected: false };
        }
    }, [user]);

    const clearCurrentNotification = useCallback(() => {
        setState(prev => {
            const nextNotification = prev.notificationQueue[0] || null;
            return {
                ...prev,
                currentNotification: nextNotification,
                notificationQueue: prev.notificationQueue.slice(1),
            };
        });
    }, []);

    useEffect(() => {
        if (!isAuthenticated || user?.userType !== 'Delivery' || !user?.id) {
            disconnectSocket();
            return;
        }

        connectSocket();

        // Back on the tab (phone unlocked) or back online: reconnect straight away instead of
        // waiting out the retry delay
        const reconnectIfNeeded = () => {
            if (document.visibilityState !== 'visible') return;
            const s = socketRef.current;
            if (!s) {
                reconnectAttemptsRef.current = 0;
                connectSocket();
            } else if (!s.connected) {
                s.connect();
            }
        };
        document.addEventListener('visibilitychange', reconnectIfNeeded);
        window.addEventListener('online', reconnectIfNeeded);

        return () => {
            document.removeEventListener('visibilitychange', reconnectIfNeeded);
            window.removeEventListener('online', reconnectIfNeeded);
            if (reconnectTimeoutRef.current) {
                clearTimeout(reconnectTimeoutRef.current);
            }
            disconnectSocket();
        };
    }, [isAuthenticated, user, connectSocket, disconnectSocket]);

    // Backup for the live popup: every 20 s (and when the rider comes back to the app) look for open
    // offers the socket didn't deliver. Riders already out on a delivery get them too (same as the
    // live push), and can decline.
    useEffect(() => {
        if (!isAuthenticated || user?.userType !== 'Delivery' || !user?.id) return;
        let cancelled = false;
        let running = false;

        const check = async () => {
            if (running || cancelled) return;
            running = true;
            try {
                const pending: any[] = (await getPendingOrders()) || [];
                if (cancelled) return;
                const cutoff = Date.now() - OFFER_MAX_AGE_MS;
                for (const o of pending) {
                    if (cancelled) return;
                    if (o.assigned !== false) continue; // already this rider's, or an older backend
                    const created = o.createdAt ? new Date(o.createdAt).getTime() : NaN;
                    if (!Number.isFinite(created) || created < cutoff) continue;
                    enqueueOffer({
                        orderId: String(o.id),
                        orderNumber: o.orderId,
                        customerName: o.customerName,
                        customerPhone: o.customerPhone,
                        deliveryAddress: o.deliveryAddress || { address: o.address || '', city: '', pincode: '' },
                        total: Number(o.totalAmount) || 0,
                        subtotal: Number(o.subtotal) || 0,
                        shipping: Number(o.shipping) || 0,
                        createdAt: o.createdAt,
                    });
                }
            } catch {
                // offline: try again on the next tick
            } finally {
                running = false;
            }
        };

        const onVisible = () => {
            if (document.visibilityState === 'visible') void check();
        };
        void check();
        const timer = setInterval(check, OFFER_POLL_MS);
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('online', onVisible);
        return () => {
            cancelled = true;
            clearInterval(timer);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('online', onVisible);
        };
    }, [isAuthenticated, user?.id, user?.userType, enqueueOffer]);

    return {
        currentNotification: state.currentNotification,
        notificationQueue: state.notificationQueue,
        isConnected: state.isConnected,
        error: state.error,
        acceptOrder: handleAccept,
        rejectOrder: handleReject,
        clearNotification: clearCurrentNotification,
        socket: socketRef.current,
    };
};

