import { createContext, useContext, useState, ReactNode, useEffect, useRef, useCallback } from 'react';
import { updateStatus, getDeliveryProfile, updateGeneralLocation, getSellersInRadius, getActiveDeliveries, updateDeliveryLocation } from '../../../services/api/delivery/deliveryService';

/** How often the rider's position is sent for each order being delivered. */
const ORDER_LOCATION_PUSH_MS = 8000;
/** How often the list of orders being delivered is refreshed. */
const ACTIVE_ORDERS_REFRESH_MS = 30000;

interface SellerInRange {
  _id: string;
  storeName: string;
  address: string;
  serviceRadiusKm: number;
  distanceFromDeliveryBoy: number;
}

interface DeliveryStatusContextType {
  isOnline: boolean;
  setIsOnline: (status: boolean) => void;
  toggleStatus: () => Promise<void>;
  currentLocation: { latitude: number; longitude: number } | null;
  sellersInRangeCount: number;
  sellersInRange: SellerInRange[];
  locationError: string | null;
  isLoadingSellers: boolean;
  /** Re-read the orders being delivered now (call after accepting / picking up / delivering). */
  refreshActiveDeliveries: () => void;
}

const DeliveryStatusContext = createContext<DeliveryStatusContextType | undefined>(undefined);

export function DeliveryStatusProvider({ children }: { children: ReactNode }) {
  const [isOnline, setIsOnlineLocal] = useState(false);
  const [currentLocation, setCurrentLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const [sellersInRangeCount, setSellersInRangeCount] = useState(0);
  const [sellersInRange, setSellersInRange] = useState<SellerInRange[]>([]);
  const [isLoadingSellers, setIsLoadingSellers] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const lastUpdateTimeRef = useRef<number>(0);
  // Orders this rider is delivering. Their live position goes to the customer from here (not from
  // the order screen) so tracking keeps going whichever screen of the rider app is open.
  const [activeOrderIds, setActiveOrderIds] = useState<string[]>([]);
  const orderWatchIdRef = useRef<number | null>(null);
  const lastOrderPushRef = useRef<number>(0);
  const activeOrderIdsRef = useRef<string[]>([]);
  activeOrderIdsRef.current = activeOrderIds;

  // Fetch initial status
  useEffect(() => {
    const fetchStatus = async () => {
      try {
        const profile = await getDeliveryProfile();
        setIsOnlineLocal(profile.isOnline || false);
      } catch (error) {
        console.error("Failed to fetch initial status", error);
      }
    };
    fetchStatus();
  }, []);

  const refreshActiveDeliveries = useCallback(() => {
    getActiveDeliveries()
      .then((orders) => {
        const ids = orders.map((o) => String(o._id)).sort();
        setActiveOrderIds((prev) => (prev.join() === ids.join() ? prev : ids));
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    refreshActiveDeliveries();
    const timer = setInterval(refreshActiveDeliveries, ACTIVE_ORDERS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [refreshActiveDeliveries]);

  // Live GPS for orders being delivered: runs even if the rider went offline mid-delivery
  useEffect(() => {
    if (!activeOrderIds.length || !navigator.geolocation) return;

    const push = (position: GeolocationPosition, force = false) => {
      const now = Date.now();
      if (!force && now - lastOrderPushRef.current < ORDER_LOCATION_PUSH_MS) return;
      lastOrderPushRef.current = now;
      const { latitude, longitude } = position.coords;
      setCurrentLocation({ latitude, longitude });
      for (const orderId of activeOrderIdsRef.current) {
        updateDeliveryLocation(orderId, latitude, longitude).catch(() => undefined);
      }
    };

    const start = (highAccuracy: boolean) => {
      if (orderWatchIdRef.current !== null) navigator.geolocation.clearWatch(orderWatchIdRef.current);
      orderWatchIdRef.current = navigator.geolocation.watchPosition(
        (position) => push(position),
        (error) => {
          if (highAccuracy && error.code !== error.PERMISSION_DENIED) start(false);
          else if (error.code === error.PERMISSION_DENIED) setLocationError("Location permission denied. Please enable it so the customer can track the delivery.");
        },
        { enableHighAccuracy: highAccuracy, maximumAge: 5000, timeout: 20000 }
      );
    };
    start(true);

    // watchPosition only fires when the device moves: re-send the last fix while standing still
    const keepAlive = setInterval(() => {
      navigator.geolocation.getCurrentPosition((position) => push(position), () => undefined, {
        enableHighAccuracy: false,
        maximumAge: 15000,
        timeout: 10000,
      });
    }, ORDER_LOCATION_PUSH_MS * 2);

    return () => {
      clearInterval(keepAlive);
      if (orderWatchIdRef.current !== null) {
        navigator.geolocation.clearWatch(orderWatchIdRef.current);
        orderWatchIdRef.current = null;
      }
    };
  }, [activeOrderIds]);

  // Location Tracking Logic
  useEffect(() => {
    if (isOnline) {
      startTracking();
    } else {
      stopTracking();
    }

    return () => stopTracking();
  }, [isOnline]);

  const startTracking = (highAccuracy = true) => {
    if (!navigator.geolocation) {
      setLocationError("Geolocation is not supported by your browser");
      return;
    }

    setLocationError(null);
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }

    watchIdRef.current = navigator.geolocation.watchPosition(
      handleLocationUpdate,
      (error) => handleLocationError(error, highAccuracy),
      {
        enableHighAccuracy: highAccuracy,
        maximumAge: 10000, // Allow positions up to 10s old to prevent timeouts
        timeout: 45000, // Increased timeout for better stability
      }
    );
  };

  const stopTracking = () => {
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  };

  const handleLocationUpdate = async (position: GeolocationPosition) => {
    const { latitude, longitude } = position.coords;
    setCurrentLocation({ latitude, longitude });

    // Battery optimization: only update backend every 30 seconds
    const now = Date.now();
    if (now - lastUpdateTimeRef.current > 30000) {
      lastUpdateTimeRef.current = now;
      try {
        // Update general location in backend
        await updateGeneralLocation(latitude, longitude);

        // Get sellers in radius
        setIsLoadingSellers(true);
        const data = await getSellersInRadius(latitude, longitude);
        setSellersInRangeCount(data.count || 0);
        setSellersInRange(data.sellers || []);
      } catch (error) {
        console.error("Failed to update location or fetch sellers in radius", error);
      } finally {
        setIsLoadingSellers(false);
      }
    }
  };

  const handleLocationError = (error: GeolocationPositionError, wasHighAccuracy: boolean = true) => {
    let message = "An unknown error occurred with location services";
    switch (error.code) {
      case error.PERMISSION_DENIED:
        message = "Location permission denied. Please enable it in settings.";
        break;
      case error.POSITION_UNAVAILABLE:
        message = "Location information is unavailable.";
        if (wasHighAccuracy) {
          console.warn("[DeliveryStatusContext] High-accuracy GPS unavailable (kCLErrorLocationUnknown). Falling back to standard accuracy...");
          startTracking(false);
          return;
        }
        break;
      case error.TIMEOUT:
        message = "The request to get user location timed out.";
        if (wasHighAccuracy) {
          console.warn("[DeliveryStatusContext] High-accuracy location timed out. Falling back to standard accuracy...");
          startTracking(false);
          return;
        }
        break;
    }
    setLocationError(message);
    console.warn("[DeliveryStatusContext] Location warning:", message);
  };

  const toggleStatus = async () => {
    const newStatus = !isOnline;
    // Optimistic update
    setIsOnlineLocal(newStatus);
    try {
      await updateStatus(newStatus);
    } catch (error) {
      console.error("Failed to update status", error);
      // Revert on failure
      setIsOnlineLocal(!newStatus);
    }
  };

  const setIsOnline = (status: boolean) => {
    // Direct setting if needed, but prefer toggleStatus for API sync
    setIsOnlineLocal(status);
    updateStatus(status).catch(err => console.error(err));
  };

  return (
    <DeliveryStatusContext.Provider value={{
      isOnline,
      setIsOnline,
      toggleStatus,
      currentLocation,
      sellersInRangeCount,
      sellersInRange,
      locationError,
      isLoadingSellers,
      refreshActiveDeliveries
    }}>
      {children}
    </DeliveryStatusContext.Provider>
  );
}

export function useDeliveryStatus() {
  const context = useContext(DeliveryStatusContext);
  if (context === undefined) {
    throw new Error('useDeliveryStatus must be used within a DeliveryStatusProvider');
  }
  return context;
}

