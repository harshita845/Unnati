import { useState, useEffect, useCallback, useRef } from 'react'
// @ts-ignore - socket.io-client types may not be available
import { io, Socket } from 'socket.io-client'
import api, { getSocketBaseURL, isRealtimeAvailable } from '../services/api/config'
import { getCurrentModuleToken } from '../utils/moduleAuth'

interface LocationUpdate {
    orderId: string
    location: {
        latitude: number
        longitude: number
        timestamp: Date
    }
    eta: number
    distance: number
    status: string
    timestamp: Date
}

interface TrackingCallbacks {
    onStatusUpdate?: (status: string) => void
    onOtpUpdate?: (data: { deliveryOtp: string; expiresAt?: string | Date }) => void
    onPartnerAccepted?: (partner: any) => void
    onLocationUpdate?: (location: { lat: number; lng: number }, eta: number, distance: number) => void
    onPaymentUpdate?: (data: { paymentStatus: string; paymentMethod?: string }) => void
    /** One store's part was collected (multi-store orders stay in the same status until the last one) */
    onStorePickedUp?: (data: { sellerId: string; storeName: string }) => void
}

interface TrackingData {
    deliveryLocation: { lat: number; lng: number } | null
    eta: number
    distance: number
    status: string
    isConnected: boolean
    lastUpdate: Date | null
    error: string | null
    reconnectAttempts: number
    orderStatus?: string
    deliveryOtp?: string
    deliveryOtpExpiresAt?: string | Date
    deliveryPartner?: any
}

/** When the live socket is unavailable, read the rider's last position this often. */
const POLL_INTERVAL_MS = 10000
/** Order states where there is no rider location left to follow. */
const TRACKING_DONE_STATUSES = ['Delivered', 'Cancelled', 'Rejected', 'Returned', 'delivered', 'cancelled']

const MAX_RECONNECT_ATTEMPTS = 5
const INITIAL_RECONNECT_DELAY = 2000 // 2 seconds

export const useDeliveryTracking = (
    orderId: string | undefined,
    callbacks?: TrackingCallbacks,
    /** The order's status as the page knows it (undefined while the order is still loading). */
    knownOrderStatus?: string
) => {
    const [trackingData, setTrackingData] = useState<TrackingData>({
        deliveryLocation: null,
        eta: 30,
        distance: 0,
        status: 'idle',
        isConnected: false,
        lastUpdate: null,
        error: null,
        reconnectAttempts: 0,
    })

    const callbacksRef = useRef<TrackingCallbacks | undefined>(callbacks)
    callbacksRef.current = callbacks

    const socketRef = useRef<Socket | null>(null)
    const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null)
    const reconnectAttemptsRef = useRef(0)

    const connectSocket = useCallback(() => {
        if (!orderId) return

        // Clear any existing reconnect timeout
        if (reconnectTimeoutRef.current) {
            clearTimeout(reconnectTimeoutRef.current)
            reconnectTimeoutRef.current = null
        }

        if (!isRealtimeAvailable()) return
        const token = getCurrentModuleToken()
        const socket = io(getSocketBaseURL(), {
            auth: {
                token,
            },
            transports: ['polling', 'websocket'],
            reconnection: true,
            reconnectionAttempts: MAX_RECONNECT_ATTEMPTS,
            reconnectionDelay: INITIAL_RECONNECT_DELAY,
            reconnectionDelayMax: 10000,
            timeout: 20000,
        })

        socketRef.current = socket

        socket.on('connect', () => {
            console.log('🔌 Socket connected')
            reconnectAttemptsRef.current = 0
            setTrackingData(prev => ({
                ...prev,
                isConnected: true,
                error: null,
                reconnectAttempts: 0
            }))

            // Subscribe to order tracking
            socket.emit('track-order', orderId)
        })

        socket.on('tracking-started', (data: any) => {
            console.log('📡 Tracking started:', data)
        })

        socket.on('tracking-error', (data: any) => {
            console.error('❌ Tracking error:', data)
            setTrackingData(prev => ({
                ...prev,
                error: data.message || 'Tracking error'
            }))
        })

        socket.on('delivery-boy-accepted', (data: any) => {
            console.log('✅ Delivery boy accepted order:', data)
            const partner = data?.deliveryBoy || data
            setTrackingData(prev => ({
                ...prev,
                isConnected: true,
                deliveryPartner: partner || prev.deliveryPartner,
            }))
            callbacksRef.current?.onPartnerAccepted?.(partner)
        })

        socket.on('order-status-updated', (data: { orderId: string; status: string }) => {
            console.log('📦 Order status updated via socket:', data)
            setTrackingData(prev => ({
                ...prev,
                orderStatus: data.status,
                status: data.status,
            }))
            callbacksRef.current?.onStatusUpdate?.(data.status)
        })

        socket.on('delivery-otp-refreshed', (data: { orderId: string; deliveryOtp: string; expiresAt?: string | Date }) => {
            console.log('🔑 Delivery OTP refreshed via socket:', data)
            setTrackingData(prev => ({
                ...prev,
                deliveryOtp: data.deliveryOtp,
                deliveryOtpExpiresAt: data.expiresAt,
            }))
            callbacksRef.current?.onOtpUpdate?.(data)
        })

        socket.on('order-delivered', (data: any) => {
            console.log('🎉 Order delivered via socket:', data)
            setTrackingData(prev => ({
                ...prev,
                orderStatus: 'Delivered',
                status: 'delivered',
                deliveryLocation: null,
                deliveryOtp: undefined,
            }))
            callbacksRef.current?.onStatusUpdate?.('Delivered')
        })

        socket.on('store-picked-up', (data: { sellerId: string; storeName: string }) => {
            callbacksRef.current?.onStorePickedUp?.(data)
        })

        socket.on('order-payment-updated', (data: any) => {
            console.log('💳 Order payment updated via socket:', data)
            callbacksRef.current?.onPaymentUpdate?.(data)
        })

        socket.on('location-update', (update: LocationUpdate) => {
            console.log('📍 Location update received:', update)

            // Parse timestamp - handle both string and Date objects
            let timestamp: Date;
            if (update.timestamp instanceof Date) {
                timestamp = update.timestamp;
            } else if (typeof update.timestamp === 'string') {
                timestamp = new Date(update.timestamp);
            } else if (update.location?.timestamp) {
                // Fallback to location timestamp if available
                timestamp = update.location.timestamp instanceof Date
                    ? update.location.timestamp
                    : new Date(update.location.timestamp);
            } else {
                // Use current time as fallback
                timestamp = new Date();
            }

            setTrackingData(prev => {
                if (prev.orderStatus === 'Delivered' || prev.status === 'delivered') {
                    return prev
                }
                return {
                    ...prev,
                    deliveryLocation: {
                        lat: update.location.latitude,
                        lng: update.location.longitude,
                    },
                    eta: update.eta,
                    distance: update.distance,
                    status: update.status,
                    lastUpdate: timestamp,
                    error: null,
                }
            })

            callbacksRef.current?.onLocationUpdate?.(
                { lat: update.location.latitude, lng: update.location.longitude },
                update.eta,
                update.distance
            )
        })

        socket.on('disconnect', (reason: any) => {
            console.log('❌ Socket disconnected:', reason)
            setTrackingData(prev => ({ ...prev, isConnected: false }))

            // Attempt reconnection with exponential backoff
            if (reason === 'io server disconnect' || reason === 'io client disconnect') {
                return // Don't auto-reconnect if intentionally disconnected
            }

            attemptReconnect()
        })

        socket.on('connect_error', (error: any) => {
            console.error('Socket connection error:', error)
            setTrackingData(prev => ({
                ...prev,
                isConnected: false,
                error: 'Failed to connect to tracking server'
            }))

            attemptReconnect()
        })

        socket.on('error', (error: any) => {
            console.error('Socket error:', error)
            setTrackingData(prev => ({
                ...prev,
                error: 'Tracking service error'
            }))
        })

        return socket
    }, [orderId])

    const attemptReconnect = useCallback(() => {
        reconnectAttemptsRef.current += 1

        if (reconnectAttemptsRef.current > MAX_RECONNECT_ATTEMPTS) {
            console.log('❌ Max reconnection attempts reached')
            setTrackingData(prev => ({
                ...prev,
                error: 'Unable to connect. Please refresh the page.',
                reconnectAttempts: reconnectAttemptsRef.current
            }))
            return
        }

        const delay = INITIAL_RECONNECT_DELAY * Math.pow(2, reconnectAttemptsRef.current - 1)
        console.log(`🔄 Reconnecting in ${delay}ms (attempt ${reconnectAttemptsRef.current})`)

        setTrackingData(prev => ({
            ...prev,
            reconnectAttempts: reconnectAttemptsRef.current
        }))

        reconnectTimeoutRef.current = setTimeout(() => {
            disconnectSocket()
            connectSocket()
        }, delay)
    }, [connectSocket])

    const disconnectSocket = useCallback(() => {
        if (reconnectTimeoutRef.current) {
            clearTimeout(reconnectTimeoutRef.current)
            reconnectTimeoutRef.current = null
        }

        if (socketRef.current) {
            if (orderId) {
                socketRef.current.emit('stop-tracking', orderId)
            }
            socketRef.current.disconnect()
            socketRef.current = null
        }
    }, [orderId])

    const manualReconnect = useCallback(() => {
        reconnectAttemptsRef.current = 0
        disconnectSocket()
        connectSocket()
    }, [connectSocket, disconnectSocket])

    // Fallback when there's no live socket (serverless hosting, blocked websockets, reconnecting):
    // the rider app still saves its position over HTTP, so read it from the server instead.
    const isFinished =
        TRACKING_DONE_STATUSES.includes(String(trackingData.orderStatus || '')) ||
        TRACKING_DONE_STATUSES.includes(String(knownOrderStatus || ''))
    // Wait until the page has loaded the order, so a finished order is never polled at all
    const orderLoaded = !!knownOrderStatus
    useEffect(() => {
        // Nothing left to track once the order is delivered, cancelled, rejected or returned
        if (!orderId || !orderLoaded || trackingData.isConnected || isFinished) return
        let cancelled = false
        let timer: ReturnType<typeof setInterval> | undefined

        const poll = async () => {
            try {
                const response = await api.get(`/customer/orders/${orderId}/tracking`)
                const data = response.data?.data
                if (cancelled) return
                if (data?.status && TRACKING_DONE_STATUSES.includes(data.status)) {
                    clearInterval(timer)
                    setTrackingData(prev => (prev.orderStatus === data.status ? prev : { ...prev, orderStatus: data.status }))
                    return
                }
                const loc = data?.tracking?.currentLocation
                if (!loc?.latitude || !loc?.longitude) return
                setTrackingData(prev => {
                    if (prev.orderStatus === 'Delivered' || prev.status === 'delivered') return prev
                    return {
                        ...prev,
                        deliveryLocation: { lat: loc.latitude, lng: loc.longitude },
                        eta: data.tracking.eta ?? prev.eta,
                        distance: data.tracking.distance ?? prev.distance,
                        status: data.tracking.status || prev.status,
                        lastUpdate: loc.timestamp ? new Date(loc.timestamp) : new Date(),
                        orderStatus: data.status || prev.orderStatus,
                    }
                })
                callbacksRef.current?.onLocationUpdate?.(
                    { lat: loc.latitude, lng: loc.longitude },
                    data.tracking.eta ?? 0,
                    data.tracking.distance ?? 0
                )
            } catch {
                // offline or server unreachable: try again on the next tick
            }
        }

        timer = setInterval(poll, POLL_INTERVAL_MS)
        poll()
        return () => {
            cancelled = true
            clearInterval(timer)
        }
    }, [orderId, orderLoaded, trackingData.isConnected, isFinished])

    useEffect(() => {
        if (!orderId) return

        const socket = connectSocket()

        return () => {
            if (reconnectTimeoutRef.current) {
                clearTimeout(reconnectTimeoutRef.current)
            }
            disconnectSocket()
        }
    }, [orderId, connectSocket, disconnectSocket])

    return {
        ...trackingData,
        reconnect: manualReconnect,
        disconnect: disconnectSocket,
    }
}
