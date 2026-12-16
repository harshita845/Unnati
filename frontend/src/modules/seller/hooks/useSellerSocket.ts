import { useEffect, useState, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { useAuth } from '../../../context/AuthContext';
import { getSocketBaseURL, isRealtimeAvailable } from '../../../services/api/config';
import { attachLiveData } from '../../../utils/liveData';

export interface SellerNotification {
    /** STOCK_TRANSFER*: stock sent to this store (only type, transferNumber and items are set) */
    type: 'NEW_ORDER' | 'STATUS_UPDATE' | 'STOCK_TRANSFER' | 'STOCK_TRANSFER_CANCELLED' | 'RETURN_REQUEST';
    /** RETURN_REQUEST only: "Return" or "Replacement", and a ready-to-show summary */
    requestType?: string;
    message?: string;
    orderId: string;
    orderNumber: string;
    status: string;
    paymentStatus: string;
    customer: {
        name: string;
        email: string;
        phone: string;
        address: {
            address: string;
            city: string;
            state?: string;
            pincode: string;
            landmark?: string;
        };
    };
    items: Array<{
        productName: string;
        quantity: number;
        price: number;
        total: number;
        variation?: string;
    }>;
    totalAmount: number;
    timestamp: Date;
}

export const useSellerSocket = (onNotificationReceived?: (notification: SellerNotification) => void) => {
    const { user, token, isAuthenticated } = useAuth();
    const [socket, setSocket] = useState<Socket | null>(null);
    const [isConnected, setIsConnected] = useState(false);
    // Always call the latest handler, not the one captured when the socket was created
    const onNotificationRef = useRef(onNotificationReceived);
    onNotificationRef.current = onNotificationReceived;

    useEffect(() => {
        if (!isAuthenticated || !token || !user || user.userType !== 'Seller') {
            if (socket) {
                socket.disconnect();
                setSocket(null);
            }
            return;
        }

        if (!isRealtimeAvailable()) return;
        const socketUrl = getSocketBaseURL();
        const newSocket = io(socketUrl, {
            auth: { token },
            transports: ['polling', 'websocket'],
            // Keep trying for as long as the seller app is open. It used to give up after 3 tries,
            // so a backend restart or short network drop silently stopped all new-order popups.
            reconnection: true,
            reconnectionAttempts: Infinity,
            reconnectionDelay: 1000,
            reconnectionDelayMax: 10000,
        });

        attachLiveData(newSocket);

        // Coming back to the tab (phone unlocked, laptop woken): reconnect straight away
        const reconnectIfNeeded = () => {
            if (document.visibilityState === 'visible' && !newSocket.connected) newSocket.connect();
        };
        document.addEventListener('visibilitychange', reconnectIfNeeded);
        window.addEventListener('online', reconnectIfNeeded);

        newSocket.on('connect', () => {
            console.log('✅ Seller connected to socket server');
            setIsConnected(true);

            // Join seller room
            newSocket.emit('join-seller-room', user.id);
        });

        newSocket.on('joined-seller-room', (data) => {
            console.log('📦 Joined seller notification room:', data.sellerId);
        });

        newSocket.on('seller-notification', (notification: SellerNotification) => {
            console.log('🔔 New seller notification received:', notification);
            onNotificationRef.current?.(notification);
        });

        newSocket.on('room-join-error', (data) => {
            console.warn('Seller notifications unavailable:', data?.message);
        });

        newSocket.on('disconnect', () => {
            console.log('❌ Seller disconnected from socket server');
            setIsConnected(false);
        });

        setSocket(newSocket);

        return () => {
            document.removeEventListener('visibilitychange', reconnectIfNeeded);
            window.removeEventListener('online', reconnectIfNeeded);
            newSocket.disconnect();
        };
    }, [isAuthenticated, token, user?.id, user?.userType]);

    return { socket, isConnected };
};
