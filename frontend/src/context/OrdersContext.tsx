import {
  useState,
  ReactNode,
  useEffect,
} from "react";
import { useAuth } from "./AuthContext";
import { Order } from "../types/order";
import { createOrder, getMyOrders } from "../services/api/customerOrderService";
import { detectModuleFromPath, isCustomerDisplayPath } from "../utils/moduleAuth";
import { OrdersContext } from "./ordersContext.types";
import { io } from "socket.io-client";
import { getSocketBaseURL, isRealtimeAvailable } from "../services/api/config";
import { attachLiveData, useLiveReload } from "../utils/liveData";

// Type for API response order (with _id from MongoDB)
interface ApiOrder {
  _id?: string;
  id?: string;
  items: Order['items'];
  totalItems: number;
  subtotal: number;
  fees: Order['fees'];
  totalAmount: number;
  address: Order['address'];
  status: Order['status'];
  paymentMethod?: string;
  createdAt: string;
  [key: string]: unknown; // Allow additional properties
}

// Type for API response
interface OrdersApiResponse {
  success: boolean;
  data?: ApiOrder[];
  pagination?: {
    page: number;
    limit: number;
    total: number;
  };
}

// Type for error response
interface ApiError {
  response?: {
    data?: {
      message?: string;
      details?: unknown;
    };
  };
  message?: string;
}

export function OrdersProvider({ children }: { children: ReactNode }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);

  const { isAuthenticated, user, token, updateUser } = useAuth();

  const fetchOrders = async () => {
    // Ensure userType is set - if user is authenticated but userType is missing, assume Customer
    // This handles cases where user was logged in before userType was added to the login flow
    const userType =
      user?.userType || (isAuthenticated && user ? "Customer" : undefined);

    // Customer orders belong to the customer app only (a store / rider / admin login must not ask for them)
    if (!isAuthenticated || userType !== "Customer" || isCustomerDisplayPath() || detectModuleFromPath() !== "user") {
      setLoading(false);
      return;
    }

    try {
      const response = await getMyOrders() as OrdersApiResponse;
      if (response && response.data) {
        const orders: Order[] = response.data.map((o: ApiOrder) => ({
          ...o,
          id: o.id || o._id || '',
        } as Order));
        setOrders(orders);
      }
    } catch (error) {
      console.error("Failed to fetch orders", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Ensure userType is set in user object if missing (for backward compatibility)
    if (isAuthenticated && user && !user.userType && detectModuleFromPath() === "user") {
      const updatedUser = { ...user, userType: "Customer" as const };
      updateUser(updatedUser);
    }

    if (isAuthenticated) {
      fetchOrders();
    } else {
      setOrders([]);
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, user?.userType, user?.id]);

  // The shopper's own live line: the server says when one of their orders or requests changed
  const isShopper = isAuthenticated && (!user?.userType || user.userType === "Customer");
  useEffect(() => {
    if (!isShopper || !token || isCustomerDisplayPath() || detectModuleFromPath() !== "user" || !isRealtimeAvailable()) return;
    const socket = io(getSocketBaseURL(), {
      auth: { token },
      transports: ["polling", "websocket"],
      reconnectionAttempts: Infinity,
      reconnectionDelayMax: 10000,
    });
    attachLiveData(socket);
    // Rooms are lost when the connection drops, so join again on every connect
    socket.on("connect", () => socket.emit("join-customer-room"));
    return () => {
      socket.disconnect();
    };
  }, [isShopper, token]);

  useLiveReload(["orders", "returns"], fetchOrders);

  const addOrder = async (order: Order): Promise<string | undefined> => {
    try {
      // Construct payload
      const payload = {
        address: {
          address: order.address.street || order.address.address || "",
          city: order.address.city,
          state: order.address.state || "",
          pincode: order.address.pincode,
          landmark: order.address.landmark || "",
          latitude: order.address.latitude ?? 0,
          longitude: order.address.longitude ?? 0,
        },
        paymentMethod: order.paymentMethod || "COD",
        items: order.items.map((item) => {
          const prod = item.product;
          // IMPORTANT: Check for existence
          if (!prod) {
             throw new Error('Product is missing in order item');
          }
          const prodId = prod.id || (prod as any)._id || '';
          const qty = item.quantity || 1; // Default to 1 if missing

          return {
            product: {
              id: prodId,
            },
            quantity: qty,
            variant: item.variant !== undefined ? String(item.variant) : undefined,
            variantId: (item as any).variantId,
            isFreeGift: (item as any).isFreeGift,
            price: (item as any).price,
            freeGiftReason: (item as any).freeGiftReason
          };
        }),
        fees: {
          deliveryFee: order.fees?.deliveryFee || 0,
          platformFee: order.fees?.platformFee || 0,
        },
        couponCode: order.couponCode,
        tipAmount: order.tipAmount,
        giftPackaging: order.giftPackaging,
      };

      const response = await createOrder(payload);
      await fetchOrders();

      // Return the created order ID from response
      if (response && response.data) {
        const orderData = response.data as { _id?: string; id?: string };
        return orderData._id || orderData.id;
      }
      return undefined;
    } catch (error: unknown) {
      console.error("Failed to create order", error);
      // Extract and log the actual error message from the backend
      const apiError = error as ApiError;
      if (apiError.response?.data) {
        console.error("Backend error details:", apiError.response.data);
        const errorMessage = apiError.response.data.message || apiError.message || 'Failed to create order';
        const errorDetails = apiError.response.data.details;
        if (errorDetails) {
          console.error("Validation details:", errorDetails);
        }
        // Re-throw with more details
        const enhancedError = new Error(errorMessage) as Error & { details?: unknown };
        enhancedError.details = errorDetails;
        throw enhancedError;
      }
      throw error;
    }
  };

  const getOrderById = (id: string): Order | undefined => {
    return orders.find((order) => order.id === id);
  };

  const fetchOrderById = async (id: string): Promise<Order | undefined> => {
    try {
      const { getOrderById: apiGetOrderById } = await import(
        "../services/api/customerOrderService"
      );
      const response = await apiGetOrderById(id);
      if (response && response.data) {
        const mappedOrder = {
          ...response.data,
          id: response.data._id || response.data.id,
        };
        // Optionally update the orders list
        setOrders((prev) => {
          if (prev.find((o) => o.id === mappedOrder.id)) return prev;
          return [...prev, mappedOrder];
        });
        return mappedOrder;
      }
    } catch (error) {
      console.error("Failed to fetch order by id", error);
    }
    return undefined;
  };

  const updateOrderStatus = async (id: string, status: Order["status"]) => {
    setOrders((prevOrders) =>
      prevOrders.map((order) =>
        (order.id === id || (order as any)._id === id) ? { ...order, status } : order
      )
    );
  };

  return (
    <OrdersContext.Provider
      value={{
        orders,
        addOrder,
        getOrderById,
        fetchOrderById,
        updateOrderStatus,
        loading,
        refreshOrders: fetchOrders,
      }}>
      {children}
    </OrdersContext.Provider>
  );
}
