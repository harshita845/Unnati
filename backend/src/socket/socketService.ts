import { Server as SocketIOServer } from 'socket.io';
import { Server as HttpServer } from 'http';
import jwt from 'jsonwebtoken';
import { handleOrderAcceptance, handleOrderRejection } from '../services/orderNotificationService';
import Order from '../models/Order';
import DeliveryTracking from '../models/DeliveryTracking';
import { CFD_ALL_ROOM, cfdRoom, findTerminalByKey } from '../modules/customerDisplay/customerDisplayService';

// In-memory cache for order destinations (lat, lng) to avoid DB reads on every update
// Key: orderId, Value: { latitude, longitude }
const orderDestinationsCache = new Map<string, { latitude: number; longitude: number }>();

// Throttler for DB updates
// Key: orderId, Value: last timestamp
const locationUpdateThrottler = new Map<string, number>();

// Haversine formula to calculate distance
const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const R = 6371e3; // Earth's radius in meters
    const φ1 = (lat1 * Math.PI) / 180;
    const φ2 = (lat2 * Math.PI) / 180;
    const Δφ = ((lat2 - lat1) * Math.PI) / 180;
    const Δλ = ((lon2 - lon1) * Math.PI) / 180;

    const a =
        Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
        Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return R * c; // Distance in meters
};

// Calculate ETA (assuming 30 km/h)
const calculateETA = (distanceInMeters: number): number => {
    const averageSpeedKmh = 30;
    const averageSpeedMs = (averageSpeedKmh * 1000) / 60; // meters per minute
    return Math.ceil(distanceInMeters / averageSpeedMs);
};

let globalIO: SocketIOServer | null = null;

export const getSocketIO = () => globalIO;

export const initializeSocket = (httpServer: HttpServer) => {
    const io = new SocketIOServer(httpServer, {
        cors: {
            origin: (origin, callback) => {
                // Allow requests with no origin (like mobile apps or server-to-server)
                if (!origin) return callback(null, true);

                // Normalize origin (remove trailing slash and lowercase)
                const normalizedOrigin = origin.replace(/\/$/, '').toLowerCase();

                // Special case: allow any Unnati.today domain or localhost
                const isUnnatiToday = normalizedOrigin.endsWith("Unnati.today") ||
                                    normalizedOrigin.includes("Unnati.today");

                const isLocalhost = normalizedOrigin.startsWith("http://localhost:") ||
                                   normalizedOrigin.startsWith("http://127.0.0.1:") ||
                                   normalizedOrigin.startsWith("https://localhost:");

                let isVercelAppSocket = false;
                try {
                    const u = new URL(normalizedOrigin);
                    isVercelAppSocket = u.protocol === "https:" && u.hostname.endsWith(".vercel.app");
                } catch {
                    isVercelAppSocket = false;
                }

                if (isUnnatiToday || isLocalhost || isVercelAppSocket) {
                    return callback(null, true);
                }

                // In development, allow any localhost or 127.0.0.1
                if (
                    normalizedOrigin.startsWith('http://localhost:') ||
                    normalizedOrigin.startsWith('http://127.0.0.1:') ||
                    normalizedOrigin.startsWith('https://localhost:')
                ) {
                    return callback(null, true);
                }

                // Production check against FRONTEND_URL
                const frontendUrl = process.env.FRONTEND_URL || "";
                const envOrigins = frontendUrl
                    .split(",")
                    .map((url) => url.trim().replace(/^['"]|['"]$/g, '').replace(/\/$/, '').toLowerCase())
                    .filter(Boolean);

                const isAllowed = envOrigins.some((allowedOrigin) => normalizedOrigin === allowedOrigin);

                if (isAllowed) {
                    return callback(null, true);
                }

                console.warn(`⚠️ Socket.io connection rejected from origin: ${origin}`);
                return callback(null, false);
            },
            methods: ['GET', 'POST'],
            credentials: true,
        },
        // Production-specific Socket.io configuration
        allowEIO3: true,
        pingTimeout: 60000,
        pingInterval: 25000,
        transports: ['websocket', 'polling'], // Keep polling for fallback
        upgradeTimeout: 30000,
        // Add robust connection handling
        connectTimeout: 45000,
        maxHttpBufferSize: 1e8,
    });

    // Authentication middleware
    io.use((socket, next) => {
        const token = socket.handshake.auth.token;

        if (!token) {
            // Allow connection but mark as unauthenticated
            return next();
        }

        try {
            const decoded = jwt.verify(token, process.env.JWT_SECRET as string);
            (socket as any).user = decoded;
            next();
        } catch (error) {
            next(new Error('Authentication error'));
        }
    });

    /**
     * Notification rooms carry order and customer details, so a socket may only join the room of the
     * account in its own login token (the id the client sends is ignored). Returns that id, or null
     * (and tells the client) when the socket isn't logged in as that kind of user.
     */
    const ownRoomId = (socket: any, userType: string, event: string): string | null => {
        const user = socket.user;
        if (user?.userType === userType && user?.userId) return String(user.userId);
        console.warn(`🚫 ${event} refused: socket ${socket.id} is not logged in as ${userType}`);
        socket.emit('room-join-error', { event, message: `Log in as ${userType} to receive these notifications` });
        return null;
    };

    io.on('connection', (socket) => {
        console.log('✅ Socket connected:', socket.id, 'User:', (socket as any).user?.userId || 'Unauthenticated');

        // POS Customer Display screen joins its counter's room (authenticated by the terminal display key)
        socket.on('cfd-join', async (payload: { terminal?: string; key?: string }, ack?: (res: { ok: boolean }) => void) => {
            try {
                const terminal = await findTerminalByKey(payload?.terminal, payload?.key);
                if (!terminal) {
                    ack?.({ ok: false });
                    return;
                }
                socket.join(cfdRoom(terminal.code));
                socket.join(CFD_ALL_ROOM);
                ack?.({ ok: true });
            } catch {
                ack?.({ ok: false });
            }
        });

        // Customer subscribes to order tracking
        socket.on('track-order', async (orderId: string) => {
            const user = (socket as any).user;

            if (!user) {
                console.warn(`⚠️ Unauthenticated socket tried to track order: ${orderId}`);
                socket.emit('tracking-error', { message: 'Authentication required' });
                return;
            }

            try {
                // Verify order belongs to this customer, or user is assigned delivery partner, or admin
                const order = await Order.findById(orderId).select('customer deliveryBoy status deliveryOtp deliveryOtpExpiresAt');

                if (!order) {
                    console.warn(`⚠️ Order not found for tracking: ${orderId}`);
                    socket.emit('tracking-error', { message: 'Order not found' });
                    return;
                }

                const isCustomer = String(order.customer) === String(user.userId);
                const isDeliveryPartner = order.deliveryBoy && String(order.deliveryBoy) === String(user.userId);
                const isAdmin = user.userType === 'Admin';

                if (!isCustomer && !isDeliveryPartner && !isAdmin) {
                    console.warn(`⚠️ User ${user.userId} unauthorized to track order: ${orderId}`);
                    socket.emit('tracking-error', { message: 'Unauthorized' });
                    return;
                }

                console.log(`📦 User ${user.userId} tracking order: ${orderId}`);
                socket.join(`order-${orderId}`);

                // Send acknowledgment
                socket.emit('tracking-started', {
                    orderId,
                    message: 'Live tracking started',
                });

                // Immediately send current order status
                if (order.status) {
                    socket.emit('order-status-updated', {
                        orderId,
                        status: order.status,
                    });
                }

                // Immediately send delivery OTP if active
                if (order.deliveryOtp) {
                    socket.emit('delivery-otp-refreshed', {
                        orderId,
                        deliveryOtp: order.deliveryOtp,
                        expiresAt: order.deliveryOtpExpiresAt,
                    });
                }

                // Immediately send latest live location, distance, and ETA if available
                const tracking = await DeliveryTracking.findOne({ order: orderId });
                if (tracking && tracking.currentLocation?.latitude && tracking.currentLocation?.longitude) {
                    socket.emit('location-update', {
                        orderId,
                        location: tracking.currentLocation,
                        eta: tracking.eta ?? 1,
                        distance: tracking.distance ?? 0,
                        status: tracking.status ?? 'in_transit',
                        timestamp: tracking.currentLocation.timestamp || new Date(),
                    });
                }
            } catch (error) {
                console.error(`❌ Error in track-order for order ${orderId}:`, error);
                socket.emit('tracking-error', { message: 'Internal server error' });
            }
        });

        // Customer unsubscribes from order tracking
        socket.on('stop-tracking', (orderId: string) => {
            console.log(`🛑 Stopped tracking order: ${orderId}`);
            socket.leave(`order-${orderId}`);
        });

        // Delivery partner joins their active deliveries room
        socket.on('join-delivery-room', () => {
            const deliveryPartnerId = ownRoomId(socket, 'Delivery', 'join-delivery-room');
            if (!deliveryPartnerId) return;
            console.log(`🛵 Delivery partner joined: ${deliveryPartnerId}`);
            socket.join(`delivery-${deliveryPartnerId}`);
        });

        // Seller joins their notification room
        socket.on('join-seller-room', () => {
            const normalizedSellerId = ownRoomId(socket, 'Seller', 'join-seller-room');
            if (!normalizedSellerId) return;
            console.log(`🏪 Seller ${normalizedSellerId} joined notifications room`);
            socket.join(`seller-${normalizedSellerId}`);
            socket.join('seller-notifications');

            socket.emit('joined-seller-room', {
                success: true,
                message: 'Successfully joined seller notifications room',
                sellerId: normalizedSellerId
            });
        });

        // Customer joins their own notification room (and the room for customer announcements)
        socket.on('join-customer-room', () => {
            const customerId = ownRoomId(socket, 'Customer', 'join-customer-room');
            if (!customerId) return;
            socket.join(`customer-${customerId}`);
            socket.join('customer-notifications');
            socket.emit('joined-customer-room', { success: true, customerId });
        });

        // Admin joins their notification room
        socket.on('join-admin-room', () => {
            const normalizedAdminId = ownRoomId(socket, 'Admin', 'join-admin-room');
            if (!normalizedAdminId) return;
            console.log(`🛡️ Admin ${normalizedAdminId} joined notifications room`);
            socket.join(`admin-${normalizedAdminId}`);
            socket.join('admin-notifications');

            socket.emit('joined-admin-room', {
                success: true,
                message: 'Successfully joined admin notifications room',
                adminId: normalizedAdminId
            });
        });

        // Delivery boy joins notification room
        socket.on('join-delivery-notifications', () => {
            const normalizedDeliveryBoyId = ownRoomId(socket, 'Delivery', 'join-delivery-notifications');
            if (!normalizedDeliveryBoyId) return;
            console.log(`🔔 Delivery boy ${normalizedDeliveryBoyId} joined notifications room`);

            socket.join('delivery-notifications');
            socket.join(`delivery-${normalizedDeliveryBoyId}`);

            console.log(`✅ Delivery boy ${normalizedDeliveryBoyId} joined rooms: delivery-notifications, delivery-${normalizedDeliveryBoyId}`);

            // Send confirmation that they joined successfully
            socket.emit('joined-notifications-room', {
                success: true,
                message: 'Successfully joined delivery notifications room',
                deliveryBoyId: normalizedDeliveryBoyId
            });
        });

        // Handle order acceptance
        socket.on('accept-order', async (data: { orderId: string; deliveryBoyId: string }) => {
            try {
                // Act as the rider in this socket's login token, never the id the client sends
                const riderId = ownRoomId(socket, 'Delivery', 'accept-order');
                if (!riderId) return socket.emit('accept-order-response', { success: false, message: 'Log in as a delivery partner' });
                console.log(`✅ Delivery boy ${riderId} accepting order ${data?.orderId}`);
                const result = await handleOrderAcceptance(io, data?.orderId, riderId);
                socket.emit('accept-order-response', result);
            } catch (error) {
                console.error('❌ Error in accept-order handler:', error);
                socket.emit('accept-order-response', { success: false, message: 'Internal server error' });
            }
        });

        // Handle order rejection
        socket.on('reject-order', async (data: { orderId: string; deliveryBoyId: string }) => {
            try {
                const riderId = ownRoomId(socket, 'Delivery', 'reject-order');
                if (!riderId) return socket.emit('reject-order-response', { success: false, message: 'Log in as a delivery partner', allRejected: false });
                console.log(`❌ Delivery boy ${riderId} rejecting order ${data?.orderId}`);
                const result = await handleOrderRejection(io, data?.orderId, riderId);
                socket.emit('reject-order-response', result);
            } catch (error) {
                console.error('❌ Error in reject-order handler:', error);
                socket.emit('reject-order-response', { success: false, message: 'Internal server error', allRejected: false });
            }
        });

        // Handle delivery location update (optimized)
        socket.on('update-location', async (data: { orderId: string; latitude: number; longitude: number }) => {
            const { orderId, latitude, longitude } = data;
            const deliveryBoyId = (socket as any).user?.userId;

            if (!deliveryBoyId || !orderId || !latitude || !longitude) return;

            try {
                // 1. Verify Delivery Boy is assigned to this order
                const order = await Order.findOne({ _id: orderId, deliveryBoy: deliveryBoyId }).select('deliveryAddress status');
                if (!order) {
                    console.warn(`⚠️ Unauthorized location update attempt from ${deliveryBoyId} for order ${orderId}`);
                    return;
                }

                // 2. Get Destination (from cache or DB)
                let destination = orderDestinationsCache.get(orderId);

                if (!destination && order.deliveryAddress) {
                    destination = {
                        latitude: order.deliveryAddress.latitude || 0,
                        longitude: order.deliveryAddress.longitude || 0
                    };
                    orderDestinationsCache.set(orderId, destination);

                    // Clear cache after 2 hours (cleanup)
                    setTimeout(() => orderDestinationsCache.delete(orderId), 2 * 60 * 60 * 1000);
                }

                // 3. Calculate Distance & ETA
                let distance = 0;
                let eta = 0;
                let hasDestination = false;
                // An address that was never geocoded is stored as 0,0: no distance rather than thousands of km
                if (destination && destination.latitude && destination.longitude) {
                    hasDestination = true;
                    distance = calculateDistance(latitude, longitude, destination.latitude, destination.longitude);
                    eta = calculateETA(distance);
                }

                // 4. Determine Status (Simplified)
                let status = 'in_transit';
                if (hasDestination && distance < 100) status = 'nearby';
                // Note: We don't change to 'picked_up'/'delivered' here as those are state transitions, not just location updates

                // 5. Broadcast Immediately (Fast Path)
                const locationUpdatePayload = {
                    orderId,
                    location: { latitude, longitude, timestamp: new Date() },
                    eta,
                    distance,
                    status
                };

                io.to(`order-${orderId}`).emit('location-update', locationUpdatePayload);

                // 6. Throttled DB Update (Slow Path)
                const lastUpdate = locationUpdateThrottler.get(orderId) || 0;
                const now = Date.now();

                if (now - lastUpdate > 30000) { // 30 seconds throttle
                    locationUpdateThrottler.set(orderId, now);

                    try {
                        let tracking = await DeliveryTracking.findOne({ order: orderId });

                        if (!tracking) {
                            tracking = new DeliveryTracking({
                                order: orderId,
                                deliveryBoy: deliveryBoyId,
                                latitude,
                                longitude,
                                currentLocation: { latitude, longitude, timestamp: new Date() },
                                route: [{ lat: latitude, lng: longitude }],
                                status: status as any
                            });
                        } else {
                            tracking.currentLocation = { latitude, longitude, timestamp: new Date() };
                            tracking.latitude = latitude;
                            tracking.longitude = longitude;
                            tracking.route.push({ lat: latitude, lng: longitude });
                            if (tracking.route.length > 50) tracking.route = tracking.route.slice(-50);
                            tracking.distance = distance;
                            tracking.eta = eta;
                            // Only update status if it's a spatial status (nearby/in_transit), don't override Delivered/Picked Up
                            if (tracking.status !== 'delivered' && tracking.status !== 'picked_up' && tracking.status !== 'idle') {
                                 tracking.status = status as any;
                            }
                        }
                        await tracking.save();
                    } catch (dbError) {
                         console.error('Error syncing location to DB:', dbError);
                    }
                }
            } catch (err) {
                console.error('Error in socket location update:', err);
            }
        });

        // Handle disconnection
        socket.on('disconnect', (reason) => {
            console.log('❌ Socket disconnected:', socket.id, 'Reason:', reason);
        });

        // Error handling
        socket.on('error', (error) => {
            console.error('Socket error:', error);
        });

        // Handle connection errors
        socket.on('connect_error', (error) => {
            console.error('Socket connection error:', error.message);
        });
    });

    console.log('🔌 Socket.io initialized');
    globalIO = io;
    return io;
};

// Helper function to clear order cache when status changes
export const clearOrderCache = (orderId: string) => {
    orderDestinationsCache.delete(orderId);
    locationUpdateThrottler.delete(orderId);
};

// Helper function to emit location updates
export const emitLocationUpdate = (
    io: SocketIOServer,
    orderId: string,
    data: {
        location: { latitude: number; longitude: number; timestamp: Date };
        eta: number;
        distance: number;
        status: string;
    }
) => {
    io.to(`order-${orderId}`).emit('location-update', {
        orderId,
        ...data,
        timestamp: new Date(),
    });
};

export const notifyContentUpdated = (
    type: 'categories' | 'products' | 'banners' | 'promo' | 'home' | 'deals' | 'settings' | 'all'
) => {
    const io = globalIO;
    if (io) {
        const timestamp = Date.now();
        io.emit('contentUpdated', { type, timestamp });
        if (type === 'categories' || type === 'all') io.emit('categoriesUpdated', { timestamp });
        if (type === 'products' || type === 'all') io.emit('productUpdated', { timestamp });
        if (type === 'banners' || type === 'all') io.emit('bannersUpdated', { timestamp });
        if (type === 'promo' || type === 'all') io.emit('promoUpdated', { timestamp });
        if (type === 'deals' || type === 'all') io.emit('dealsUpdated', { timestamp });
        if (type === 'home' || type === 'all') io.emit('homeUpdated', { timestamp });
    }
};
