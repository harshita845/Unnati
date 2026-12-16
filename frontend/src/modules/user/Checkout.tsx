import AppName from "@/components/AppName";
import { useMemo, useState, useEffect } from 'react';
import { useNavigate, useLocation as useRouterLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useCart } from '../../context/CartContext';
import { useOrders } from '../../hooks/useOrders';
import { useLocation as useLocationContext } from '../../hooks/useLocation';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';

// import { products } from '../../data/products'; // Removed
import { OrderAddress, Order } from '../../types/order';
import PartyPopper from './components/PartyPopper';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetClose } from '../../components/ui/sheet';
import WishlistButton from '../../components/WishlistButton';

import { getCoupons, validateCoupon, Coupon as ApiCoupon } from '../../services/api/customerCouponService';
import { getAppConfig, AppConfig, appConfig as defaultAppConfig } from '../../services/configService';
import { getAddresses } from '../../services/api/customerAddressService';
import { getCart as fetchCartForLocation } from '../../services/api/customerCartService';
import { getProducts } from '../../services/api/customerProductService';
import { addToWishlist } from '../../services/api/customerWishlistService';
import { calculateProductPrice, getCartItemVariantSelector, getCartLineUnitPrice } from '../../utils/priceUtils';
import { abandonOnlinePayment, getOrderQuote, initiateOnlineOrder, OrderQuote, verifyOnlinePayment } from '../../services/api/customerOrderService';
import { resolveFirstOrderOfferDiscount } from '../../utils/firstOrderOfferUtils';
import {
  calculateCartRuleDiscount,
  getNextCartRule,
  getRuleRewardLabel,
  getUnlockedCartRules,
} from '../../utils/freeGiftRuleUtils';

// const STORAGE_KEY = 'saved_address'; // Removed

// Similar products helper removed - using API
// import { getActiveFreeGiftRules, getActiveFreeGiftRule } from '../../services/freeGiftService';


export default function Checkout() {
  const { cart, updateQuantity, clearCart, addToCart, removeFromCart, loading: cartLoading, freeGiftRules } = useCart();

  // Helper to get active rule from context
  const getActiveFreeGiftRule = () => freeGiftRules.length > 0 ? freeGiftRules[freeGiftRules.length - 1] : undefined;
  const { addOrder } = useOrders();
  const { location: userLocation } = useLocationContext();
  const { showToast: showGlobalToast } = useToast();
  const { user, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const location = useRouterLocation();
  const [config, setConfig] = useState<AppConfig>(defaultAppConfig);

  useEffect(() => {
    const loadConfig = async () => {
      const cfg = await getAppConfig();
      setConfig(cfg);
    };
    loadConfig();
  }, []);

  const [tipAmount, setTipAmount] = useState<number | null>(null);
  const [customTipAmount, setCustomTipAmount] = useState<number>(0);
  const [showCustomTipInput, setShowCustomTipInput] = useState(false);
  const [savedAddress, setSavedAddress] = useState<OrderAddress | null>(null);
  const [selectedAddress, setSelectedAddress] = useState<OrderAddress | null>(null);
  const [showCouponSheet, setShowCouponSheet] = useState(false);
  const [selectedCoupon, setSelectedCoupon] = useState<ApiCoupon | null>(null);
  const [showPartyPopper, setShowPartyPopper] = useState(false);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [isProcessingPayment, setIsProcessingPayment] = useState(false);
  const [hasAppliedCouponBefore, setHasAppliedCouponBefore] = useState(false);
  const [showOrderSuccess, setShowOrderSuccess] = useState(false);
  const [placedOrderId, setPlacedOrderId] = useState<string | null>(null);
  const [availableCoupons, setAvailableCoupons] = useState<ApiCoupon[]>([]);
  const [isValidatingCoupon, setIsValidatingCoupon] = useState(false);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [validatedDiscount, setValidatedDiscount] = useState<number>(0);
  const [similarProducts, setSimilarProducts] = useState<any[]>([]);
  const [showGstinSheet, setShowGstinSheet] = useState(false);
  const [gstin, setGstin] = useState<string>('');
  const [showCancellationPolicy, setShowCancellationPolicy] = useState(false);
  const [giftPackaging, setGiftPackaging] = useState<boolean>(false);
  // The server prices the cart with the same code that charges the order, so the amount shown on
  // this page is always the amount that will be taken.
  const [quote, setQuote] = useState<OrderQuote | null>(null);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<string>('Razorpay');
  const [isPaymentDropdownOpen, setIsPaymentDropdownOpen] = useState(false);

  // Redirect if empty
  useEffect(() => {
    if (!cartLoading && cart.items.length === 0 && !showOrderSuccess) {
      navigate('/');
    }
  }, [cart.items.length, cartLoading, navigate, showOrderSuccess]);

  // Checkout needs a signed-in customer (addresses, cart and the order are all per account)
  useEffect(() => {
    if (!isAuthenticated) {
      navigate('/login', { replace: true, state: { from: '/checkout' } });
    }
  }, [isAuthenticated, navigate]);

  // Load addresses and coupons
  useEffect(() => {
    if (!isAuthenticated) return;
    const fetchInitialData = async () => {
      try {
        const [addressResponse, couponResponse] = await Promise.all([
          getAddresses(),
          getCoupons()
        ]);

        if (addressResponse.success) {
          const addressList = Array.isArray(addressResponse.data)
            ? addressResponse.data
            : addressResponse.data
              ? [addressResponse.data]
              : [];
          const hasSavedAddresses = addressList.length > 0;
          let mappedAddress: OrderAddress | null = null;

          if (userLocation && userLocation.address) {
            // 1. Try to find a saved address that matches userLocation (the location header)
            let matchedAddr = null;
            if (hasSavedAddresses) {
              matchedAddr = addressList.find((a: any) => {
                if (a.latitude != null && a.longitude != null && userLocation.latitude != null && userLocation.longitude != null) {
                  const latDiff = Math.abs(a.latitude - userLocation.latitude);
                  const lngDiff = Math.abs(a.longitude - userLocation.longitude);
                  return latDiff < 0.001 && lngDiff < 0.001; // within ~100m
                }
                if (a.address && userLocation.address) {
                  const aClean = a.address.toLowerCase().replace(/[^a-z0-9]/g, '');
                  const uClean = userLocation.address.toLowerCase().replace(/[^a-z0-9]/g, '');
                  return aClean.includes(uClean) || uClean.includes(aClean);
                }
                return false;
              });
            }

            if (matchedAddr) {
              mappedAddress = {
                name: matchedAddr.fullName,
                phone: matchedAddr.phone,
                flat: '',
                street: matchedAddr.address,
                city: matchedAddr.city,
                state: matchedAddr.state,
                pincode: matchedAddr.pincode,
                landmark: matchedAddr.landmark || '',
                latitude: matchedAddr.latitude,
                longitude: matchedAddr.longitude,
                id: matchedAddr._id,
                _id: matchedAddr._id
              };
            } else {
              // Construct from userLocation, using name/phone from the default/first saved address if available
              const firstSaved = hasSavedAddresses ? addressList[0] : null;
              mappedAddress = {
                name: firstSaved?.fullName || '',
                phone: firstSaved?.phone || '',
                flat: '',
                street: userLocation.address,
                city: userLocation.city || '',
                state: userLocation.state || '',
                pincode: userLocation.pincode || '',
                landmark: '',
                latitude: userLocation.latitude,
                longitude: userLocation.longitude,
              };
            }
          } else if (hasSavedAddresses) {
            // No userLocation, fall back to default/first saved address
            const defaultAddr = addressList.find((a: any) => a.isDefault) || addressList[0];
            mappedAddress = {
              name: defaultAddr.fullName,
              phone: defaultAddr.phone,
              flat: '',
              street: defaultAddr.address,
              city: defaultAddr.city,
              state: defaultAddr.state,
              pincode: defaultAddr.pincode,
              landmark: defaultAddr.landmark || '',
              latitude: defaultAddr.latitude,
              longitude: defaultAddr.longitude,
              id: defaultAddr._id,
              _id: defaultAddr._id
            };
          }

          if (mappedAddress) {
            setSavedAddress(mappedAddress);
            setSelectedAddress(mappedAddress);
          }
        }

        if (couponResponse.success) {
          const couponList = Array.isArray(couponResponse.data) ? couponResponse.data : [];
          setAvailableCoupons(couponList);
          const preselected = localStorage.getItem('unnati_preselected_coupon');
          if (preselected && couponList.length > 0) {
            const matched = couponList.find(
              (c: ApiCoupon) => c.code.toUpperCase() === preselected.toUpperCase()
            );
            if (matched) {
              setSelectedCoupon(matched);
            }
          }
        }
      } catch (error) {
        console.error('Error loading checkout data:', error);
      }
    };
    fetchInitialData();
  }, [location.key, userLocation, isAuthenticated]);

  // Fetch similar products dynamically
  useEffect(() => {
    const fetchSimilar = async () => {
      const items = (cart?.items || []).filter((item: any) => {
        const p = item?.product;
        return !!p;
      });
      if (items.length === 0) return;

      const cartItem: any = items[0];
      try {
        let response;
        if (cartItem) {
          // Try to fetch by category of the first item
          let catId = '';
          const product = cartItem.product;

          if (!product) return;

          if (product.categoryId) {
            catId = typeof product.categoryId === 'string'
              ? product.categoryId
              : (product.categoryId as any)._id || (product.categoryId as any).id;
          }

          if (catId) {
            response = await getProducts({ category: catId, limit: 10 });
          } else {
            response = await getProducts({ limit: 10, sort: 'popular' });
          }
        } else {
          response = await getProducts({ limit: 10, sort: 'popular' });
        }

        if (response && response.data) {
          // Filter out items already in cart
          const itemsInCartIds = new Set((cart?.items || []).map(i => i.product?.id || i.product?._id).filter(Boolean));
          const filtered = response.data
            .filter((p: any) => !itemsInCartIds.has(p.id || p._id))
            .map((p: any) => {
              const { displayPrice, mrp } = calculateProductPrice(p);
              return {
                ...p,
                id: p._id || p.id,
                name: p.productName || p.name || 'Product',
                imageUrl: p.mainImage || p.imageUrl || p.mainImageUrl || '',
                price: displayPrice,
                mrp: mrp,
                pack: p.pack || p.variations?.[0]?.title || p.variations?.[0]?.name || 'Standard',
              };
            })
            .slice(0, 6);
          setSimilarProducts(filtered);
        }
      } catch (err) {
        console.error("Failed to fetch similar products", err);
      }
    };
    fetchSimilar();
  }, [cart?.items?.length]);

  // Items whose store doesn't deliver to the selected address (e.g. added while browsing another city).
  // The server returns the cart as seen from that address; anything missing there can't be delivered.
  const [deliverableProductIds, setDeliverableProductIds] = useState<Set<string> | null>(null);
  const cartProductKey = (cart?.items || [])
    .map((item: any) => String(item?.product?.id || item?.product?._id || ''))
    .join(',');
  useEffect(() => {
    const lat = Number(selectedAddress?.latitude ?? userLocation?.latitude);
    const lng = Number(selectedAddress?.longitude ?? userLocation?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !cartProductKey) {
      setDeliverableProductIds(null);
      return;
    }
    let cancelled = false;
    fetchCartForLocation({ latitude: lat, longitude: lng })
      .then((res: any) => {
        if (cancelled || !res?.success) return;
        const ids = new Set<string>(
          (res.data?.items || []).map((i: any) => String(i?.product?.id || i?.product?._id || ''))
        );
        setDeliverableProductIds(ids);
      })
      .catch(() => !cancelled && setDeliverableProductIds(null));
    return () => {
      cancelled = true;
    };
  }, [selectedAddress?.latitude, selectedAddress?.longitude, userLocation?.latitude, userLocation?.longitude, cartProductKey]);

  /** Only the parts of a cart line the server needs to price it */
  type QuoteLine = {
    product?: { id?: string; _id?: string };
    variantId?: string;
    variant?: string;
    variation?: string;
    quantity?: number;
    isFreeGift?: boolean;
  };

  // Re-price with the server whenever anything that changes the amount changes
  const tipForQuote = showCustomTipInput ? customTipAmount : (tipAmount || 0);
  const quoteKey = JSON.stringify({
    items: ((cart?.items || []) as QuoteLine[])
      .filter((i) => i?.product)
      .map((i) => [i.product?.id || i.product?._id, i.variantId || i.variant || i.variation, i.quantity, !!i.isFreeGift]),
    coupon: selectedCoupon?.code || '',
    tip: tipForQuote,
    gift: giftPackaging,
    online: selectedPaymentMethod !== 'Cash',
  });
  useEffect(() => {
    const lines = ((cart?.items || []) as QuoteLine[])
      .filter((i) => i?.product)
      .map((i) => ({
        product: { id: String(i.product?.id || i.product?._id || '') },
        variantId: i.variantId,
        variation: i.variant || i.variation,
        quantity: i.quantity || 0,
        isFreeGift: !!i.isFreeGift,
      }));
    if (!isAuthenticated || lines.length === 0) {
      setQuote(null);
      return;
    }
    let stale = false;
    getOrderQuote({
      items: lines,
      paymentMethod: selectedPaymentMethod === 'Cash' ? 'COD' : 'Razorpay',
      couponCode: selectedCoupon?.code,
      tipAmount: tipForQuote,
      giftPackaging,
    })
      .then((q) => !stale && setQuote(q))
      // Fall back to the on-page estimate; the server still decides the real charge
      .catch(() => !stale && setQuote(null));
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteKey, isAuthenticated]);

  // Online gateways the server can actually charge through (it reports which have API keys)
  const gatewayAvailable = (gateway: string) =>
    gateway === 'Razorpay' ? config.paymentGateways?.razorpay !== false
      : gateway === 'Cashfree' ? config.paymentGateways?.cashfree !== false
      : true;
  useEffect(() => {
    if (!gatewayAvailable(selectedPaymentMethod)) setSelectedPaymentMethod('Cash');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.paymentGateways, selectedPaymentMethod]);

  if (cartLoading || ((cart?.items?.length || 0) === 0 && !showOrderSuccess)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white">
        <div className="flex flex-col items-center">
          <div className="w-12 h-12 border-4 border-[var(--customer-primary-dark)] border-t-transparent rounded-full animate-spin mb-4"></div>
          <p className="text-sm font-medium text-neutral-600">
            {cartLoading ? 'Loading checkout...' : 'Redirecting...'}
          </p>
        </div>
      </div>
    );
  }

  const displayItems = (cart?.items || []).filter((item: any) => {
    const p = item?.product;
    return !!p;
  });
  const displayCart = {
    ...cart,
    items: displayItems,
    itemCount: displayItems.reduce((sum, item) => sum + (item.quantity || 0), 0),
    total: displayItems.reduce((sum: number, item: any) => {
      if (item.isFreeGift) return sum;
      if (!item?.product) return sum;
      const q = item.quantity || 0;
      return sum + getCartLineUnitPrice(item) * q;
    }, 0)
  };

  const amountNeededForFreeDelivery = Math.max(0, config.freeDeliveryThreshold - (displayCart.total || 0));

  const itemsTotal = displayItems.reduce((sum: number, item: any) => {
    const p = item?.product;
    if (!p || item.isFreeGift) return sum;
    // For MRp calculation in savings, we still compare MRP vs Tier Price
    const { mrp } = calculateProductPrice(p, getCartItemVariantSelector(item));
    // Determine the effective price we are selling at (this is 'discountedTotal' effectively, but 'Items total' in UI usually means MRP total in Indian e-commerce to show savings, OR it means Selling Price total.
    // Usually:
    // Items Total (MRP): ₹200
    // Savings: -₹50
    // To Pay: ₹150
    //
    // The code below suggests 'itemsTotal' is used to calculate 'savedAmount' = itemsTotal - discountedTotal.
    // So itemsTotal MUST be the MRP total.
    const q = item.quantity || 0;
    return sum + (mrp * q);
  }, 0);

  const discountedTotal = displayCart.total;
  const handlingCharge = config.platformFee || 0;
  const deliveryCharge = displayCart.total >= config.freeDeliveryThreshold ? 0 : config.deliveryFee;

  // Recalculate or use validated discount
  // If we have a selected coupon, we should re-validate if cart total changes,
  // but for simplicity, we'll re-calculate locally if possible or trust the previous validation if acceptable (better to re-validate)
  const subtotalBeforeCoupon = discountedTotal + handlingCharge + deliveryCharge;

  const isFirstTimeCustomer =
    isAuthenticated && user && Number(user.totalOrders || 0) === 0;

  const firstOrderDiscount = resolveFirstOrderOfferDiscount(
    config.firstOrderOffer,
    Boolean(isFirstTimeCustomer),
    subtotalBeforeCoupon
  );

  const cartRuleDiscount = calculateCartRuleDiscount(
    freeGiftRules,
    discountedTotal,
    Math.max(0, subtotalBeforeCoupon - firstOrderDiscount)
  );

  // Local calculation for immediate feedback, relying on backend validation on Apply
  let currentCouponDiscount = 0;
  if (selectedCoupon) {
    // Logic mirrors backend for UI update purposes
    const minimumPurchase = selectedCoupon.minimumPurchase ?? selectedCoupon.minOrderValue;
    const maximumDiscount = selectedCoupon.maximumDiscount ?? selectedCoupon.maxDiscountAmount;
    if (minimumPurchase && subtotalBeforeCoupon < minimumPurchase) {
      // Invalid now
    } else {
      if (String(selectedCoupon.discountType).toLowerCase() === 'percentage') {
        currentCouponDiscount = Math.round((subtotalBeforeCoupon * selectedCoupon.discountValue) / 100);
        if (maximumDiscount && currentCouponDiscount > maximumDiscount) {
          currentCouponDiscount = maximumDiscount;
        }
      } else {
        currentCouponDiscount = selectedCoupon.discountValue;
      }
      currentCouponDiscount = Math.min(currentCouponDiscount, subtotalBeforeCoupon);
    }
  }

  // Calculate tip amount (use custom tip if custom tip input is shown, otherwise use selected tip)
  const finalTipAmount = showCustomTipInput ? customTipAmount : (tipAmount || 0);
  const giftPackagingRate = config.giftPackagingFee ?? 0;
  const giftPackagingFee = giftPackaging ? giftPackagingRate : 0;

  const onlineDiscountConfig = config.onlinePaymentDiscount;
  const onlineDiscountPercentage = onlineDiscountConfig?.enabled ? onlineDiscountConfig.percentage : 0;

  // Base for online discount should be Subtotal + Handling + Delivery + Tip + Gift - First order - Coupon
  const baseTotalForDiscount = Math.max(
    0,
    discountedTotal +
      handlingCharge +
      deliveryCharge +
      finalTipAmount +
      giftPackagingFee -
      firstOrderDiscount -
      cartRuleDiscount -
      currentCouponDiscount
  );

  // Every amount on this page comes from the server's quote once it has loaded
  const amounts = {
    subtotal: quote ? quote.subtotal : discountedTotal,
    mrpTotal: quote ? quote.mrpTotal : itemsTotal,
    handling: quote ? quote.platformFee : handlingCharge,
    delivery: quote ? quote.deliveryFee : deliveryCharge,
    tip: quote ? quote.tipAmount : finalTipAmount,
    gift: quote ? quote.giftPackagingFee : giftPackagingFee,
    firstOrder: quote ? quote.firstOrderDiscount : firstOrderDiscount,
    cartRule: quote ? quote.cartRuleDiscount : cartRuleDiscount,
    coupon: quote ? quote.couponDiscount : currentCouponDiscount,
    online: quote ? quote.onlineDiscount : 0,
    /** What the customer actually pays */
    total: quote ? quote.total : baseTotalForDiscount,
  };
  const grandTotal = amounts.total;

  const getAvailableStockForCartItem = (item: any): number => {
    const product = item?.product;
    if (!product) return 0;

    const rawVariant = item?.variant || item?.variantId || item?.variation;
    const variantLabel = rawVariant != null ? String(rawVariant) : "";
    const normalizedVariantLabel = variantLabel.trim().toLowerCase();
    const variantIdLabel = String((rawVariant as any)?._id || item?.variantId || "").trim().toLowerCase();

    if (Array.isArray(product.variations) && product.variations.length > 0) {
      if (normalizedVariantLabel || variantIdLabel) {
        const matchedVariation = product.variations.find((v: any) => {
          const vId = String(v?._id || "").trim().toLowerCase();
          const vTitle = String(v?.title || "").trim().toLowerCase();
          const vName = String(v?.name || "").trim().toLowerCase();
          const vValue = String(v?.value || "").trim().toLowerCase();
          return (
            (variantIdLabel && vId === variantIdLabel) ||
            (normalizedVariantLabel &&
              (vId === normalizedVariantLabel ||
                vTitle === normalizedVariantLabel ||
                vName === normalizedVariantLabel ||
                vValue === normalizedVariantLabel))
          );
        });

        if (matchedVariation && matchedVariation.stock !== undefined && matchedVariation.stock !== null) {
          return Number(matchedVariation.stock) || 0;
        }
      }
      if (product.variations.length === 1 && product.variations[0]?.stock !== undefined && product.variations[0]?.stock !== null) {
        return Number(product.variations[0].stock) || 0;
      }
    }

    if (product.stock !== undefined && product.stock !== null) {
      return Number(product.stock) || 0;
    }
    if (product.listing?.totalStock !== undefined && product.listing?.totalStock !== null) {
      return Number(product.listing.totalStock) || 0;
    }

    return 0;
  };

  const outOfStockItems = displayItems.filter((item: any) => {
    const qty = Number(item?.quantity) || 0;
    if (qty <= 0) return true;
    const availableStock = getAvailableStockForCartItem(item);
    return availableStock < qty;
  });

  const firstOutOfStockName =
    outOfStockItems[0]?.product?.name ||
    outOfStockItems[0]?.product?.productName ||
    "one or more items";

  const isUndeliverableItem = (item: any) =>
    !!deliverableProductIds &&
    !item?.isFreeGift &&
    !deliverableProductIds.has(String(item?.product?.id || item?.product?._id || ''));
  const undeliverableItems = displayItems.filter(isUndeliverableItem);
  const undeliverableMessage = `${undeliverableItems.length === 1 ? '1 item' : `${undeliverableItems.length} items`} in your cart can't be delivered to this address. Remove ${undeliverableItems.length === 1 ? 'it' : 'them'} to continue.`;

  const handleApplyCoupon = async (coupon: ApiCoupon) => {
    setIsValidatingCoupon(true);
    setCouponError(null);
    try {
      const result = await validateCoupon(coupon.code, subtotalBeforeCoupon);
      if (result.success && result.data?.isValid) {
        const isFirstTime = !hasAppliedCouponBefore;
        setSelectedCoupon(coupon);
        setValidatedDiscount(result.data.discountAmount);
        setShowCouponSheet(false);
        if (isFirstTime) {
          setHasAppliedCouponBefore(true);
          setShowPartyPopper(true);
        }
      } else {
        setCouponError(result.message || 'Invalid coupon');
      }
    } catch (err: any) {
      setCouponError(err.response?.data?.message || 'Failed to apply coupon');
    } finally {
      setIsValidatingCoupon(false);
    }
  };

  const handleRemoveCoupon = () => {
    setSelectedCoupon(null);
    setValidatedDiscount(0);
    setCouponError(null);
    localStorage.removeItem('unnati_preselected_coupon');
  };

  const handleMoveToWishlist = async (product: any) => {
    if (!product?.id && !product?._id) return;

    const productId = product.id || product._id;

    try {
      if (!userLocation?.latitude || !userLocation?.longitude) {
         showGlobalToast('Location is required to move items to wishlist', 'error');
         return;
      }

      // Add to wishlist
      await addToWishlist(productId, userLocation.latitude, userLocation.longitude);
      // Remove from cart
      await removeFromCart(productId);
      // Show success message
      showGlobalToast('Item moved to wishlist');
    } catch (error: any) {
      console.error('Failed to move to wishlist:', error);
      const msg = error.response?.data?.message || 'Failed to move item to wishlist';
      showGlobalToast(msg, 'error');
    }
  };



  const loadScript = (src: string) => {
    return new Promise((resolve) => {
      const script = document.createElement("script");
      script.src = src;
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
  };

  const handleVerifyPayment = async (
      orderId: string,
      payment: { paymentId?: string; razorpayOrderId?: string; razorpaySignature?: string } = {}
  ) => {
      setIsProcessingPayment(true);
      try {
          const response = await verifyOnlinePayment({ orderId, ...payment });
          if (response.success) {
              setPlacedOrderId(orderId);
              clearCart();
              setShowOrderSuccess(true);
          } else {
              alert(response.message || "Payment Verification Failed. Please contact support.");
          }
      } catch (error: any) {
          console.error("Verify Error", error);
          alert(error.response?.data?.message || "Error verifying payment");
      } finally {
          setIsProcessingPayment(false);
      }
  };

  // Payment popup closed without paying: release the reserved stock right away
  const releaseUnpaidOrder = (orderId: string) => {
      abandonOnlinePayment(orderId).catch((error) => console.error("Failed to release unpaid order", error));
  };

  const handlePaymentSelection = async (method: string) => {
    setShowPaymentModal(false);

    if (!selectedAddress || cart.items.length === 0) return;
    if (outOfStockItems.length > 0) {
      showGlobalToast(`"${firstOutOfStockName}" is out of stock. Please update cart first.`, "error");
      return;
    }
    if (undeliverableItems.length > 0) {
      showGlobalToast(undeliverableMessage, "error");
      return;
    }

    // Use user's current location as fallback if address doesn't have coordinates
    const finalLatitude = selectedAddress.latitude ?? userLocation?.latitude;
    const finalLongitude = selectedAddress.longitude ?? userLocation?.longitude;

    const addressWithLocation: OrderAddress = {
      ...selectedAddress,
      latitude: finalLatitude,
      longitude: finalLongitude,
    };

    if (method === 'Cash') {
       await performOrderPlacement('COD');
       return;
    }

    setIsProcessingPayment(true);
    try {
        const orderData = {
            items: cart.items.map((item: any) => {
                const product = item?.product;
                if (!product) return null;
                const activeRule = getActiveFreeGiftRule();
                const isFreeGiftItem = item.isFreeGift;

                // Get the most reliable ID
                const productId = product.id || product._id;
                const qty = item.quantity ?? 0;
                const price = isFreeGiftItem ? 0 : item.price ?? 0;
                const variant = item.variant;

                return {
                    product: { id: productId },
                    quantity: qty,
                    variant: variant,
                    variantId: item.variantId,
                    isFreeGift: isFreeGiftItem || false,
                    price: price,
                    freeGiftReason: isFreeGiftItem && activeRule ? `Cart value ≥ ₹${activeRule.minCartValue}` : undefined
                };
            }).filter((item): item is NonNullable<typeof item> => item !== null),
            address: addressWithLocation,
            fees: {
                platformFee: amounts.handling,
                deliveryFee: amounts.delivery,
            },
            paymentMethod: method,
            couponCode: selectedCoupon?.code,
            gstin: gstin || undefined,
            tipAmount: finalTipAmount,
            giftPackaging: giftPackaging,
            gateway: method
        };

        const response = await initiateOnlineOrder(orderData as any);

        if (response.success) {
            const { gateway, orderId, amount, key, razorpayOrderId, paymentSessionId, isSandbox } = response.data;

            if (gateway === 'Razorpay') {
                const res = await loadScript("https://checkout.razorpay.com/v1/checkout.js");
                if (!res) {
                    alert("Razorpay SDK failed to load");
                    setIsProcessingPayment(false);
                    return;
                }

                let paymentCompleted = false;
                const options = {
                    key: key,
                    amount: amount * 100,
                    currency: "INR",
                    name: "Unnati",
                    description: "Order Payment",
                    order_id: razorpayOrderId,
                    handler: async function (response: any) {
                        paymentCompleted = true;
                        await handleVerifyPayment(orderId, {
                            paymentId: response.razorpay_payment_id,
                            razorpayOrderId: response.razorpay_order_id,
                            razorpaySignature: response.razorpay_signature,
                        });
                    },
                    prefill: {
                        name: savedAddress?.name || "",
                        contact: savedAddress?.phone || ""
                    },
                    theme: {
                        color: "#16a34a"
                    },
                    modal: {
                        ondismiss: function () {
                            if (!paymentCompleted) releaseUnpaidOrder(orderId);
                            setIsProcessingPayment(false);
                        }
                    }
                };
                const rzp1 = new (window as any).Razorpay(options);
                rzp1.on('payment.failed', function (response: any) {
                    // Razorpay keeps the popup open so the customer can retry; stock is released on dismiss
                    console.error('Razorpay Payment Failed:', response.error);
                    showGlobalToast(response.error?.description || 'Payment failed. Please try again.', 'error');
                });
                rzp1.open();
            } else if (gateway === 'Cashfree') {
                const res = await loadScript("https://sdk.cashfree.com/js/v3/cashfree.js");
                if (!res) {
                    alert("Cashfree SDK failed to load");
                    setIsProcessingPayment(false);
                    return;
                }
                const cashfree = new (window as any).Cashfree({
                    mode: isSandbox ? "sandbox" : "production"
                });
                cashfree.checkout({
                    paymentSessionId: paymentSessionId,
                    redirectTarget: "_modal",
                }).then(async (result: any) => {
                     if (result?.error) {
                         // Closed or failed — nothing was charged
                         showGlobalToast(result.error.message || 'Payment was not completed.', 'error');
                         releaseUnpaidOrder(orderId);
                         setIsProcessingPayment(false);
                         return;
                     }
                     // The backend confirms with Cashfree that the order is actually paid
                     await handleVerifyPayment(orderId);
                });
            }
        } else {
             alert(response.message || "Failed to initiate payment");
             setIsProcessingPayment(false);
        }
    } catch (error: any) {
        console.error("Payment Init Error", error);
        alert(error.response?.data?.message || error.message || "Error initiating payment");
        setIsProcessingPayment(false);
    }
  };

  const performOrderPlacement = async (method: string) => {
    if (isProcessingPayment) return;
    // Re-validate just in case
    if (!selectedAddress || cart.items.length === 0) return;
    if (outOfStockItems.length > 0) {
      showGlobalToast(`"${firstOutOfStockName}" is out of stock. Please update cart first.`, "error");
      return;
    }
    if (undeliverableItems.length > 0) {
      showGlobalToast(undeliverableMessage, "error");
      return;
    }
    setIsProcessingPayment(true);

    const finalLatitude = selectedAddress.latitude ?? userLocation?.latitude;
    const finalLongitude = selectedAddress.longitude ?? userLocation?.longitude;

    const addressWithLocation: OrderAddress = {
      ...selectedAddress,
      latitude: finalLatitude,
      longitude: finalLongitude,
    };

    const orderId = `ORD-${Date.now()}-${Math.random().toString(36).substr(2, 6).toUpperCase()}`;

    const order: Order = {
      id: orderId,
      items: cart.items.map((item: any) => {
          const product = item?.product;
          if (!product) return null;
          const activeRule = getActiveFreeGiftRule();
          const isFreeGiftItem = item.isFreeGift;
          const qty = item.quantity ?? 0;
          const price = isFreeGiftItem ? 0 : getCartLineUnitPrice(item);

          return {
              ...item,
              quantity: qty,
              isFreeGift: isFreeGiftItem || false,
              price: price,
              freeGiftReason: isFreeGiftItem && activeRule ? `Cart value ≥ ₹${activeRule.minCartValue}` : undefined
          };
      }).filter((item): item is NonNullable<typeof item> => item !== null),
      totalItems: cart.itemCount,
      subtotal: amounts.subtotal,
      fees: {
        platformFee: amounts.handling,
        deliveryFee: amounts.delivery,
      },
      totalAmount: grandTotal,
      address: addressWithLocation,
      status: 'Placed',
      paymentMethod: method,
      createdAt: new Date().toISOString(),
      tipAmount: finalTipAmount,
      gstin: gstin || undefined,
      couponCode: selectedCoupon?.code || undefined,
      giftPackaging: giftPackaging,
    };

    try {
      const placedId = await addOrder(order);
      if (placedId) {
        setPlacedOrderId(placedId);
        clearCart();
        setShowOrderSuccess(true);
      }
    } catch (error: any) {
      console.error("Order placement failed", error);
      const errorMessage = error.message || error.response?.data?.message || "Failed to place order. Please try again.";
      alert(errorMessage);
    } finally {
      setIsProcessingPayment(false);
    }
  };

  const handlePlaceOrderClick = () => {
    if (!selectedAddress) {
      showGlobalToast("Please select a delivery address.", "error");
      return;
    }
    if (cart.items.length === 0) {
      showGlobalToast("Your cart is empty.", "error");
      return;
    }
    if (outOfStockItems.length > 0) {
      showGlobalToast(`"${firstOutOfStockName}" is out of stock. Please remove it or update quantity to proceed.`, "error");
      return;
    }
    if (undeliverableItems.length > 0) {
      showGlobalToast(undeliverableMessage, "error");
      return;
    }

    // Validate required address fields
    if (!selectedAddress.city || !selectedAddress.pincode) {
      console.error("Address is missing required fields (city or pincode)");
      alert("Please ensure your address has city and pincode.");
      return;
    }

    // Use user's current location as fallback if address doesn't have coordinates
    const finalLatitude = selectedAddress.latitude ?? userLocation?.latitude;
    const finalLongitude = selectedAddress.longitude ?? userLocation?.longitude;

    // Validate that we have location data (either from address or user's current location)
    if (!finalLatitude || !finalLongitude) {
      console.error("Address is missing location data (latitude/longitude) and user location is not available");
      alert("Location is required for delivery. Please ensure your address has location data or enable location access.");
      return;
    }

    if (isProcessingPayment) return;
    
    handlePaymentSelection(selectedPaymentMethod);
  };

  const handleGoToOrders = () => {
    if (placedOrderId) {
      navigate(`/orders/${placedOrderId}`);
    } else {
      navigate('/orders');
    }
  };

  return (
    <div
      className="bg-white min-h-screen flex flex-col checkout-page-container font-sans"
    >

      {/* Party Popper Animation */}
      <PartyPopper
        show={showPartyPopper}
        onComplete={() => setShowPartyPopper(false)}
      />

      {/* Order Success Celebration Page */}
      {showOrderSuccess && (
        <div
          className="fixed inset-0 z-[70] bg-white flex flex-col items-center justify-center h-screen w-screen overflow-hidden"
          style={{ animation: 'fadeIn 0.3s ease-out' }}
        >
          {/* Confetti Background */}
          <div className="absolute inset-0 overflow-hidden pointer-events-none">
            {/* Animated confetti pieces */}
            {[...Array(50)].map((_, i) => (
              <div
                key={i}
                className="absolute w-3 h-3 rounded-sm"
                style={{
                  left: `${Math.random() * 100}%`,
                  top: `-10%`,
                  backgroundColor: ['#22c55e', '#3b82f6', '#f59e0b', 'var(--customer-primary)', '#8b5cf6', '#ec4899'][Math.floor(Math.random() * 6)],
                  animation: `confettiFall ${2 + Math.random() * 2}s linear ${Math.random() * 2}s infinite`,
                  transform: `rotate(${Math.random() * 360}deg)`,
                }}
              />
            ))}
          </div>

          {/* Success Content */}
          <div className="relative z-10 flex flex-col items-center px-6">
            {/* Success Tick Circle */}
            <div
              className="relative mb-8"
              style={{ animation: 'scaleIn 0.5s cubic-bezier(0.34, 1.56, 0.64, 1) 0.2s both' }}
            >
              {/* Outer ring animation */}
              <div
                className="absolute inset-0 w-32 h-32 rounded-full border-4 border-[var(--customer-primary)]"
                style={{
                  animation: 'ringPulse 1.5s ease-out infinite',
                  opacity: 0.3
                }}
              />
              {/* Main circle */}
              <div className="w-32 h-32 bg-gradient-to-br from-[var(--customer-primary)] to-[var(--customer-primary-dark)] rounded-full flex items-center justify-center shadow-2xl">
                <svg
                  className="w-16 h-16 text-white"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  style={{ animation: 'checkDraw 0.5s ease-out 0.5s both' }}
                >
                  <path d="M5 12l5 5L19 7" className="check-path" />
                </svg>
              </div>
              {/* Sparkles */}
              {[...Array(6)].map((_, i) => (
                <div
                  key={i}
                  className="absolute w-2 h-2 bg-yellow-400 rounded-full"
                  style={{
                    top: '50%',
                    left: '50%',
                    animation: `sparkle 0.6s ease-out ${0.3 + i * 0.1}s both`,
                    transform: `rotate(${i * 60}deg) translateY(-80px)`,
                  }}
                />
              ))}
            </div>

            {/* Location Info */}
            <div
              className="text-center"
              style={{ animation: 'slideUp 0.5s ease-out 0.6s both' }}
            >
              <div className="flex items-center justify-center gap-2 mb-2">
                <div className="w-4 h-4 md:w-5 md:h-5 text-[var(--customer-primary)]">
                  <svg viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" />
                  </svg>
                </div>
                <h2 className="text-xl md:text-2xl font-bold text-gray-900">
                  {selectedAddress?.city || "Your Location"}
                </h2>
              </div>
              <p className="text-gray-500 text-xs md:text-base">
                {selectedAddress ? `${selectedAddress.street}, ${selectedAddress.city}` : "Delivery Address"}
              </p>
            </div>

            {/* Order Placed Message */}
            <div
              className="mt-8 md:mt-12 text-center"
              style={{ animation: 'slideUp 0.5s ease-out 0.8s both' }}
            >
              <h3 className="text-2xl md:text-3xl font-bold text-[var(--customer-primary-dark)] mb-1.5 md:mb-2">Order Placed!</h3>
              <p className="text-gray-600 text-xs md:text-base">Your order is on the way</p>
            </div>

            {/* Action Button */}
            <button
              onClick={handleGoToOrders}
              className="mt-8 md:mt-10 bg-[var(--customer-primary-dark)] hover:bg-[var(--customer-primary-darker)] text-white font-semibold py-3 px-8 md:py-4 md:px-12 text-sm md:text-base rounded-xl shadow-lg transition-all hover:shadow-xl hover:scale-105"
              style={{ animation: 'slideUp 0.5s ease-out 1s both' }}
            >
              Track Your Order
            </button>
          </div>
        </div>
      )}
      {/* Header */}
      <div className="sticky top-0 z-50 bg-white border-b border-neutral-200">
        <div className="px-4 md:px-6 lg:px-8 py-2 md:py-3 flex items-center justify-between">
          <button
            onClick={() => navigate(-1)}
            className="flex items-center justify-center p-1.5 text-neutral-700 hover:bg-neutral-100 rounded-full transition-all md:gap-2 md:text-[var(--brand-green,#236B34)] md:bg-[var(--brand-leaf-tint,#EAF5E0)] md:border md:border-[var(--brand-green,#236B34)] md:hover:bg-[var(--brand-leaf-tint,#EAF5E0)]/80 md:shadow-sm md:px-5 md:py-2 md:rounded-xl md:font-bold"
            aria-label="Go back"
          >
            <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-6 h-6 md:w-5 md:h-5 text-neutral-700 md:text-[var(--brand-green,#236B34)]">
              <path d="M19 12H5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M12 19L5 12L12 5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="hidden md:inline text-lg font-bold tracking-wide">Back</span>
          </button>

          {/* Title */}
          <h1 className="text-base font-bold text-neutral-900"></h1>

          {/* Spacer to maintain layout */}
          <div className="w-12 h-7"></div>
        </div>
      </div>

      <div className="flex-1 max-w-6xl mx-auto px-4 md:px-6 lg:px-8 pt-1 pb-6 w-full pb-28 lg:pb-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-8 items-start">
          
          {/* LEFT COLUMN: Address, Cart Items, Tips, GSTIN, Packaging */}
          <div className="lg:col-span-7 space-y-3 lg:space-y-4">
            
            {/* Ordering for someone else */}
            <div className="bg-neutral-50 rounded-xl border border-neutral-200 p-2.5 md:p-3 flex items-center justify-between shadow-sm">
              <span className="text-xs md:text-sm text-neutral-700">Ordering for someone else?</span>
              <button
                onClick={() => navigate('/checkout/address', {
                  state: {
                    editAddress: savedAddress
                  }
                })}
                className="text-xs md:text-sm text-[var(--customer-primary-dark)] font-medium hover:text-[var(--customer-primary-dark)] transition-colors"
              >
                Add details
              </button>
            </div>

            {/* Saved Address Section */}
            {savedAddress && (
              <div className="bg-white rounded-xl border border-neutral-200 p-3 md:p-4 shadow-sm">
                <div className="mb-2 md:mb-3">
                  <h3 className="text-sm md:text-base font-semibold text-neutral-900 mb-0.5">Delivery Address</h3>
                  <p className="text-xs md:text-sm text-neutral-600">Select or edit your saved address</p>
                </div>

                <div
                  className={`border rounded-xl p-3 cursor-pointer transition-all ${selectedAddress ? 'border-[var(--customer-primary-dark)] bg-[var(--customer-primary-alpha-10)]' : 'border-neutral-300 bg-white'
                    }`}
                  onClick={() => setSelectedAddress(savedAddress)}
                >
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-1.5 mb-1 md:mb-1.5">
                        <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${selectedAddress ? 'border-[var(--customer-primary-dark)] bg-[var(--customer-primary-dark)]' : 'border-neutral-400'
                          }`}>
                          {selectedAddress && (
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                              <path d="M20 6L9 17l-5-5" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          )}
                        </div>
                        <span className="text-xs md:text-sm font-semibold text-neutral-900">{savedAddress.name}</span>
                      </div>
                      <p className="text-xs md:text-sm text-neutral-600 mb-0.5">{savedAddress.phone}</p>
                      <p className="text-xs md:text-sm text-neutral-600">
                        {savedAddress.flat}, {savedAddress.street}, {savedAddress.city} - {savedAddress.pincode}
                      </p>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate('/checkout/address', {
                          state: {
                            editAddress: savedAddress
                          }
                        });
                      }}
                      className="text-xs md:text-sm text-[var(--customer-primary-dark)] font-medium ml-2 hover:underline"
                    >
                      Edit
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Main Product Card */}
            <div className="bg-white rounded-xl border border-neutral-200 p-3 md:p-4 shadow-sm">
              {/* Delivery info */}
              <div className="flex items-center gap-1.5 mb-2 pb-2 md:mb-3 md:pb-3 border-b border-neutral-100">
                <div className="w-5 h-5 rounded-full bg-[var(--customer-primary-dark)] flex items-center justify-center flex-shrink-0">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <circle cx="12" cy="12" r="10" stroke="white" strokeWidth="2" />
                    <path d="M12 6v6l4 2" stroke="white" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                </div>
                <span className="text-xs md:text-sm font-semibold text-neutral-900">Delivery in {config.estimatedDeliveryTime}</span>
              </div>

              {/* Cart reward progress (free gifts + discounts) */}
              {(() => {
                const activeRules = freeGiftRules;
                if (activeRules.length === 0) return null;

                const currentTotal = displayCart.total;
                const highestRule = activeRules[activeRules.length - 1];
                const maxTarget = highestRule.minCartValue;
                const nextRule = getNextCartRule(activeRules, currentTotal);
                const unlockedRules = getUnlockedCartRules(activeRules, currentTotal);

                return (
                  <div className="mb-4 p-2.5 md:p-3 bg-gray-50 rounded-xl border border-dashed border-gray-300">
                    <div className="flex justify-between items-center mb-3 md:mb-4">
                      <span className="text-xs md:text-base font-bold text-gray-900">
                        {nextRule
                          ? `Unlock: ${getRuleRewardLabel(nextRule)}`
                          : '🎉 All Rewards Unlocked!'}
                      </span>
                      {nextRule && (
                        <span className="text-[11px] md:text-sm text-gray-600">
                          Add <span className="font-bold text-[var(--customer-primary-dark)]">₹{nextRule.minCartValue - currentTotal}</span> more
                        </span>
                      )}
                    </div>

                    {/* Milestone Bar */}
                    <div className="relative h-14 mb-3 pt-1">
                      <div className="absolute top-3 left-0 right-0 h-1 bg-gray-200 rounded-full z-0"></div>
                      <div
                        className="absolute top-3 left-0 h-1 bg-gradient-to-r from-[var(--customer-primary-light)] to-[var(--customer-primary)] rounded-full z-0 transition-all duration-300"
                        style={{ width: `${Math.min(100, (currentTotal / maxTarget) * 100)}%` }}
                      ></div>

                      {activeRules.map((rule) => {
                        const isUnlocked = currentTotal >= rule.minCartValue;
                        const position = (rule.minCartValue / maxTarget) * 100;
                        const isDiscount = rule.ruleType === 'discount';

                        return (
                          <div
                            key={rule._id || rule.id}
                            className="absolute top-0 flex flex-col items-center z-10"
                            style={{ left: `${position}%`, transform: `translateX(-${position === 100 ? '100' : '50'}%)` }}
                          >
                            <div className={`w-5 h-5 md:w-6 md:h-6 rounded-full border-2 flex items-center justify-center bg-white transition-all duration-300 ${isUnlocked ? 'border-[var(--customer-primary)] text-[var(--customer-primary)] shadow-sm' : 'border-gray-300 text-gray-400'}`}>
                              {isUnlocked ? (
                                <span className="text-[10px] md:text-xs font-bold">✓</span>
                              ) : (
                                <span className="text-[9px] md:text-[10px]">{isDiscount ? '%' : '🎁'}</span>
                              )}
                            </div>
                            <div className="mt-1 text-center">
                              <span className={`text-[10px] md:text-sm font-bold md:font-black px-1.5 py-0.5 rounded bg-white border inline-block shadow-2xs ${isUnlocked ? 'text-[var(--customer-primary-dark)] border-[var(--customer-primary-alpha-20)]' : 'text-neutral-700 border-neutral-200'}`}>
                                ₹{rule.minCartValue}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {unlockedRules.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-gray-200 space-y-1.5">
                        {unlockedRules.map((rule) => (
                          <div key={`unlocked-${rule._id || rule.id}`} className="flex items-center gap-2">
                            {rule.ruleType === 'discount' ? (
                              <div className="w-5 h-5 md:w-6 md:h-6 rounded-full bg-[var(--customer-primary-alpha-10)] text-[var(--customer-primary-dark)] text-[10px] md:text-xs font-bold flex items-center justify-center flex-shrink-0">
                                {rule.discountType === 'percentage' ? '%' : '₹'}
                              </div>
                            ) : rule.giftProduct?.mainImage ? (
                              <img src={rule.giftProduct.mainImage} alt="" className="w-5 h-5 md:w-6 md:h-6 object-cover rounded border border-white shadow-sm flex-shrink-0" />
                            ) : (
                              <div className="w-5 h-5 md:w-6 md:h-6 rounded-full bg-[var(--customer-primary-alpha-10)] text-[10px] md:text-xs flex items-center justify-center flex-shrink-0">🎁</div>
                            )}
                            <span className="text-xs md:text-sm text-neutral-800 font-medium">
                              {rule.ruleType === 'discount' ? (
                                <>
                                  <b className="font-bold text-neutral-900">{getRuleRewardLabel(rule)}</b> applied at ₹{rule.minCartValue}+
                                </>
                              ) : (
                                <>
                                  Free <b className="font-bold text-neutral-900">{rule.giftProduct?.productName || 'gift'}</b> unlocked
                                </>
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {nextRule && (
                      <div className="flex items-center gap-2 mt-2 pt-2 border-t border-gray-200">
                        {nextRule.ruleType === 'discount' ? (
                          <div className="w-5 h-5 md:w-6 md:h-6 rounded-full bg-white border border-gray-300 text-[var(--customer-primary-dark)] text-[10px] md:text-xs font-bold flex items-center justify-center flex-shrink-0">
                            {nextRule.discountType === 'percentage' ? '%' : '₹'}
                          </div>
                        ) : nextRule.giftProduct?.mainImage ? (
                          <img src={nextRule.giftProduct.mainImage} alt="" className="w-5 h-5 md:w-6 md:h-6 object-cover rounded border border-white shadow-sm flex-shrink-0" />
                        ) : null}
                        <span className="text-xs md:text-sm text-neutral-800 font-medium">
                          {nextRule.ruleType === 'discount' ? (
                            <>Get <b className="font-bold text-neutral-900">{getRuleRewardLabel(nextRule)}</b> at ₹{nextRule.minCartValue}</>
                          ) : (
                            <>Get free <b className="font-bold text-neutral-900">{nextRule.giftProduct?.productName}</b> at ₹{nextRule.minCartValue}</>
                          )}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })()}

              <p className="text-xs md:text-sm text-neutral-600 mb-3">Shipment of {displayCart.itemCount || 0} {(displayCart.itemCount || 0) === 1 ? 'item' : 'items'}</p>

              {/* Cart Items */}
              <div className="space-y-4">
                {displayItems.filter(item => item?.product).map((item, index) => {
                  const isFreeGift = item.isFreeGift;
                  const prod = item.product;
                  if (!prod) return null;
                  const availableStock = getAvailableStockForCartItem(item);
                  const isInsufficientStock = !isFreeGift && availableStock < (item.quantity || 0);
                  return (
                    <div key={`${prod?.id || 'product'}-${item.variant || ''}-${index}`} className="flex gap-3 pb-3 border-b border-neutral-100 last:border-0 last:pb-0">
                      {/* Product Image */}
                      <div className="w-14 h-14 bg-neutral-50 rounded-xl flex-shrink-0 overflow-hidden relative border border-neutral-100 flex items-center justify-center p-1">
                        {prod?.imageUrl || prod?.mainImage ? (
                          <img
                            src={prod.imageUrl || prod.mainImage}
                            alt={prod.name}
                            className="max-w-full max-h-full object-contain"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-neutral-400 font-bold">
                            {(prod?.name || '').charAt(0)}
                          </div>
                        )}
                        {isFreeGift && (
                          <div className="absolute top-0 left-0 right-0 bg-[var(--customer-primary)] text-white text-[8px] text-center font-bold">
                            FREE
                          </div>
                        )}
                      </div>

                      {/* Product Info */}
                      <div className="flex-1 min-w-0">
                        <div className="flex justify-between items-start gap-2">
                          <h3 className="text-xs md:text-base font-semibold md:font-bold text-neutral-900 line-clamp-2">
                            {prod?.name || prod?.productName}
                            {isFreeGift && <span className="ml-1 text-[var(--customer-primary-dark)] font-bold text-[10px] md:text-sm">(Free Gift)</span>}
                          </h3>
                          <div className="text-right flex-shrink-0">
                            {isFreeGift ? (
                              <span className="text-xs md:text-base font-bold text-neutral-900">₹0</span>
                            ) : (
                              <div className="flex flex-col items-end">
                                <span className="text-xs md:text-base font-bold text-neutral-900">
                                  ₹{(getCartLineUnitPrice(item) * (item.quantity || 0)).toFixed(2)}
                                </span>
                                {getCartLineUnitPrice(item) < calculateProductPrice(prod, getCartItemVariantSelector(item)).displayPrice && (
                                  <span className="text-[10px] md:text-xs text-[var(--customer-primary-dark)] font-semibold">
                                    Bulk Applied
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                        <p className="text-[11px] md:text-sm text-neutral-500 mt-0.5 md:mt-1">{item.quantity} × {item.variation || prod?.pack}</p>

                        {isInsufficientStock && (
                          <p className="text-xs md:text-sm text-red-600 font-bold mt-1.5 bg-red-50 border border-red-200 px-2.5 py-1 rounded block">
                            ⚠️ Only {availableStock} items left in stock (requested {item.quantity})
                          </p>
                        )}
                        {isUndeliverableItem(item) && (
                          <p className="text-xs md:text-sm text-red-600 font-bold mt-1.5 bg-red-50 border border-red-200 px-2.5 py-1 rounded block">
                            ⚠️ Not available for delivery to this address. Please remove it.
                          </p>
                        )}

                        {!isFreeGift && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              if (prod) handleMoveToWishlist(prod);
                            }}
                            className="text-xs md:text-sm text-[var(--brand-orange,#F97316)] font-semibold md:font-bold mt-1 md:mt-1.5 hover:text-[var(--brand-green,#236B34)] transition-colors block"
                          >
                            Move to wishlist
                          </button>
                        )}

                        {/* Quantity Selector & Remove Button */}
                        <div className="flex items-center justify-between mt-2">
                          {isFreeGift ? (
                            <div className="text-[10px] md:text-xs text-[var(--customer-primary-dark)] font-bold bg-[var(--customer-primary-alpha-10)] px-2 py-0.5 rounded">
                              Standard Qty: 1
                            </div>
                          ) : (
                            <div className="flex items-center justify-between w-24 h-7 md:w-28 md:h-8 bg-white border-2 border-[var(--brand-green,#236B34)] rounded-full px-1.5 md:px-2">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  if (!prod) return;
                                  const vId = item.variantId || (prod as any).variantId || (prod as any).selectedVariant?._id || item.variant;
                                  const vTitle = item.variation || (prod as any).variantTitle || (prod as any).pack;
                                  const pId = prod.id || prod._id || '';
                                  updateQuantity(pId as string, (item.quantity || 1) - 1, vId, vTitle);
                                }}
                                className="w-4 h-4 md:w-5 md:h-5 flex items-center justify-center text-[var(--brand-green,#236B34)] font-black hover:bg-[var(--customer-primary-alpha-10)] rounded-full transition-colors text-xs md:text-sm"
                              >
                                −
                              </button>
                               <input
                                 type="number"
                                 value={item.quantity || 1}
                                 onChange={(e) => {
                                   if (!prod) return;
                                   const val = parseInt(e.target.value, 10);
                                   if (!isNaN(val) && val >= 0) {
                                     const vId = item.variantId || (prod as any).variantId || (prod as any).selectedVariant?._id || item.variant;
                                     const vTitle = item.variation || (prod as any).variantTitle || (prod as any).pack;
                                     const pId = prod.id || prod._id || '';
                                     updateQuantity(pId as string, val, vId, vTitle);
                                   }
                                 }}
                                 onClick={(e) => e.stopPropagation()}
                                 className="w-8 md:w-10 h-5 md:h-6 text-center font-bold text-xs md:text-sm text-[var(--brand-green,#236B34)] bg-transparent outline-none focus:bg-amber-50 rounded [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                 title="Type quantity manually"
                               />
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  if (!prod) return;
                                  const vId = item.variantId || (prod as any).variantId || (prod as any).selectedVariant?._id || item.variant;
                                  const vTitle = item.variation || (prod as any).variantTitle || (prod as any).pack;
                                  const pId = prod.id || prod._id || '';
                                  updateQuantity(pId as string, (item.quantity || 1) + 1, vId, vTitle);
                                }}
                                className="w-4 h-4 md:w-5 md:h-5 flex items-center justify-center text-[var(--customer-primary-dark)] font-black hover:bg-[var(--customer-primary-alpha-10)] rounded-full transition-colors text-xs md:text-sm"
                              >
                                +
                              </button>
                            </div>
                          )}

                          {!isFreeGift && (
                            <button
                              onClick={async (e) => {
                                e.stopPropagation();
                                if (prod) {
                                  const pId = prod.id || prod._id;
                                  try {
                                    await removeFromCart(pId);
                                    showGlobalToast('Item removed from cart');
                                  } catch (error) {
                                    console.error('Failed to remove item:', error);
                                    showGlobalToast('Failed to remove item', 'error');
                                  }
                                }
                              }}
                              className="flex items-center justify-center gap-1 md:gap-1.5 text-xs font-semibold md:font-bold text-red-600 hover:text-red-700 transition-colors bg-red-50/50 hover:bg-red-50 border border-red-200/60 h-7 md:h-8 px-2.5 md:px-3 rounded-lg shadow-sm"
                            >
                              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" className="w-3.5 h-3.5">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
                              </svg>
                              <span>Remove</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Get FREE delivery banner */}
            {amounts.delivery > 0 && (
              <div className="p-3 md:p-4 bg-[var(--customer-primary-alpha-10)] rounded-xl border border-blue-100 shadow-sm">
                <div className="flex items-center gap-2 mb-2">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-blue-600">
                    <path d="M5 13h14M5 13l4-4m-4 4l4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    <circle cx="18" cy="5" r="2" fill="currentColor" />
                  </svg>
                  <div className="flex-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs md:text-sm font-bold text-blue-700">Get FREE delivery</span>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-blue-500">
                        <path d="M9 18l6-6-6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </div>
                    <p className="text-[11px] md:text-xs text-[var(--customer-primary-dark)] mt-0.5">Add products worth ₹{amountNeededForFreeDelivery} more</p>
                  </div>
                </div>
                {/* Progress bar */}
                <div className="w-full h-1.5 bg-[var(--customer-primary-alpha-30)] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[var(--customer-primary-dark)] transition-all duration-300"
                    style={{ width: `${Math.min(100, ((199 - amountNeededForFreeDelivery) / 199) * 100)}%` }}
                  />
                </div>
              </div>
            )}

            {/* Tip your delivery partner */}
            <div className="bg-white rounded-xl border border-neutral-200 p-3 md:p-4 shadow-sm">
              <h3 className="text-xs md:text-base font-semibold md:font-bold text-neutral-900 mb-0.5">Tip your delivery partner</h3>
              <p className="text-[11px] md:text-sm text-neutral-500 mb-2 md:mb-3">Your kindness means a lot! 100% of your tip goes to your delivery partner.</p>

              <div className="flex gap-1.5 overflow-x-auto scrollbar-hide pb-1">
                {[20, 30, 50].map((amt, idx) => {
                  const emoji = idx === 0 ? '😊' : idx === 1 ? '🤩' : '😍';
                  return (
                    <button
                      key={amt}
                      onClick={() => {
                        setTipAmount(amt);
                        setShowCustomTipInput(false);
                      }}
                      className={`flex-shrink-0 px-3 py-1.5 md:px-4 md:py-2 rounded-xl border-2 font-semibold text-xs md:text-sm transition-all ${tipAmount === amt && !showCustomTipInput
                        ? 'border-[var(--customer-primary-dark)] bg-[var(--customer-primary-alpha-10)] text-[var(--customer-primary-dark)]'
                        : 'border-neutral-200 bg-white text-neutral-700 hover:border-neutral-300'
                        }`}
                    >
                      {emoji} ₹{amt}
                    </button>
                  );
                })}
                <button
                  onClick={() => {
                    setShowCustomTipInput(true);
                    setTipAmount(null);
                  }}
                  className={`flex-shrink-0 px-3 py-1.5 md:px-4 md:py-2 rounded-xl border-2 font-semibold text-xs md:text-sm transition-all ${showCustomTipInput
                    ? 'border-[var(--customer-primary-dark)] bg-[var(--customer-primary-alpha-10)] text-[var(--customer-primary-dark)]'
                    : 'border-neutral-200 bg-white text-neutral-700 hover:border-neutral-300'
                    }`}
                >
                  🎁 Custom
                </button>
              </div>

              {/* Custom Tip Input */}
              {showCustomTipInput && (
                <div className="mt-3 flex items-center gap-2">
                  <input
                    type="number"
                    value={customTipAmount || ''}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (val >= 0) setCustomTipAmount(val);
                    }}
                    placeholder="Enter custom tip amount"
                    className="flex-1 px-3 py-1.5 md:py-2 bg-white border-2 border-[var(--customer-primary-dark)] rounded-lg text-xs md:text-sm text-neutral-900 focus:outline-none"
                    min="0"
                  />
                  <button
                    onClick={() => {
                      setShowCustomTipInput(false);
                      setCustomTipAmount(0);
                      setTipAmount(null);
                    }}
                    className="px-3 py-1.5 md:py-2 text-xs md:text-sm font-semibold text-neutral-600 hover:text-neutral-900"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>

            {/* Add GSTIN */}
            <div className="bg-white rounded-xl border border-neutral-200 p-2.5 md:p-3 shadow-sm">
              <button
                onClick={() => setShowGstinSheet(true)}
                className="w-full flex items-center justify-between hover:bg-neutral-50 p-1 rounded-lg transition-colors"
              >
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-[var(--customer-primary-alpha-20)] flex items-center justify-center flex-shrink-0">
                    <span className="text-[var(--customer-primary-dark)] font-bold text-xs md:text-sm">%</span>
                  </div>
                  <div className="text-left">
                    <p className="text-xs md:text-sm font-bold text-neutral-900">Add GSTIN</p>
                    <p className="text-[10px] md:text-xs text-neutral-600">
                      {gstin ? `GSTIN: ${gstin}` : 'Claim GST input credit up to 18% on your order'}
                    </p>
                  </div>
                </div>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-neutral-400">
                  <path d="M9 18l6-6-6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            </div>

            {/* Gift Packaging */}
            <div className="bg-white rounded-xl border border-neutral-200 p-2.5 md:p-3 shadow-sm">
              <button
                onClick={() => setGiftPackaging(!giftPackaging)}
                className={`w-full flex items-center justify-between rounded-lg p-1.5 transition-colors ${
                  giftPackaging
                    ? 'bg-[var(--customer-primary-alpha-10)] border border-[var(--customer-primary-dark)]'
                    : 'bg-neutral-50 border border-transparent hover:bg-neutral-100'
                }`}
              >
                <div className="flex items-center gap-2">
                  <div className={`w-4.5 h-4.5 rounded border flex items-center justify-center flex-shrink-0 ${
                    giftPackaging
                      ? 'border-[var(--customer-primary-dark)] bg-[var(--customer-primary-dark)]'
                      : 'border-neutral-400 bg-white'
                  }`}>
                    {giftPackaging && (
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <path d="M20 6L9 17l-5-5" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )}
                  </div>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-neutral-700 flex-shrink-0">
                    <path d="M20 7h-4V4c0-1.1-.9-2-2-2h-4c-1.1 0-2 .9-2 2v3H4c-1.1 0-2 .9-2 2v11c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V9c0-1.1-.9-2-2-2z" stroke="currentColor" strokeWidth="2" fill="none" />
                  </svg>
                  <div className="text-left">
                    <p className={`text-xs md:text-sm font-semibold ${giftPackaging ? 'text-[var(--customer-primary-dark)]' : 'text-neutral-900'}`}>
                      Gift Packaging
                    </p>
                    <p className="text-[10px] md:text-xs text-neutral-600">
                      {giftPackaging ? `Add ₹${giftPackagingRate} for gift packaging` : `Add ₹${giftPackagingRate} for elegant gift packaging`}
                    </p>
                  </div>
                </div>
                {giftPackaging && (
                  <span className="text-xs md:text-sm font-semibold text-[var(--customer-primary-dark)]">₹{amounts.gift}</span>
                )}
              </button>
            </div>

          </div>

          {/* RIGHT COLUMN: Vouchers, Bill, Payment, Placement (Sticky) */}
          <div className="lg:col-span-5 space-y-6 lg:sticky lg:top-24">
            
            {/* First order offer — auto-applied for eligible customers */}
            {amounts.firstOrder > 0 && (
              <div className="bg-white rounded-xl border border-neutral-200 p-1.5 shadow-sm">
                <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-gradient-to-r from-emerald-50 to-white p-2 md:p-2.5 shadow-sm">
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    <div className="w-6 h-6 md:w-7 md:h-7 rounded-xl bg-emerald-600 flex items-center justify-center flex-shrink-0 shadow-sm">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="md:w-3.5 md:h-3.5">
                        <path d="M20 6 9 17l-5-5" />
                      </svg>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs md:text-sm font-bold text-emerald-900 truncate">
                        {config.firstOrderOffer?.title || 'First order offer'}
                      </p>
                      <p className="text-[10px] md:text-xs text-emerald-800 truncate">
                        Automatically applied · ₹{amounts.firstOrder} {config.firstOrderOffer?.subtitle || 'OFFER'}
                      </p>
                    </div>
                  </div>
                  <span className="text-xs md:text-sm font-bold text-emerald-700 flex-shrink-0">Applied</span>
                </div>
              </div>
            )}

            {/* Coupon Section */}
            <div className="bg-white rounded-xl border border-neutral-200 p-3 md:p-4 shadow-sm">
              <h3 className="text-xs md:text-base font-semibold md:font-bold text-neutral-900 mb-2 md:mb-3">Coupons & Offers</h3>
              {selectedCoupon ? (
                <div className="flex items-center justify-between bg-[var(--customer-primary-alpha-10)] rounded-lg p-2.5 border border-green-200">
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    <div className="w-6 h-6 rounded-full bg-[var(--customer-primary-dark)] flex items-center justify-center flex-shrink-0">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <path d="M20 6L9 17l-5-5" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs md:text-sm font-semibold text-[var(--customer-primary-dark)] truncate">{selectedCoupon?.code}</p>
                      <p className="text-[10px] md:text-xs text-[var(--customer-primary-dark)] truncate">{selectedCoupon?.title}</p>
                    </div>
                  </div>
                  <button
                    onClick={handleRemoveCoupon}
                    className="text-xs md:text-sm text-[var(--customer-primary-dark)] font-medium ml-2 flex-shrink-0 hover:underline"
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setShowCouponSheet(true)}
                  className="w-full flex items-center justify-between bg-neutral-50 rounded-xl p-2.5 md:p-3 border border-neutral-200 hover:bg-neutral-100 transition-colors text-xs md:text-sm font-semibold text-neutral-700"
                >
                  <span className="flex items-center gap-2">
                    🎟️ Apply Coupon / Code
                  </span>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-neutral-500">
                    <path d="M9 18l6-6-6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              )}
            </div>

            {/* Bill details */}
            <div className="bg-white rounded-xl border border-neutral-200 p-3 md:p-4 shadow-sm">
              <h2 className="text-xs md:text-base font-semibold md:font-bold text-neutral-900 mb-2 md:mb-3 pb-1.5 md:pb-2 border-b border-neutral-100">Bill details</h2>

              <div className="space-y-2.5 md:space-y-3">
                {/* Items total */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs md:text-sm text-neutral-700 font-normal">Items total</span>
                    {amounts.mrpTotal - amounts.subtotal > 0 && (
                      <span className="text-[10px] md:text-xs bg-[var(--customer-primary-alpha-20)] text-blue-700 px-1.5 py-0.5 rounded-full font-medium whitespace-nowrap">
                        Saved ₹{(amounts.mrpTotal - amounts.subtotal).toLocaleString("en-IN")}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    {amounts.mrpTotal > amounts.subtotal && (
                      <span className="text-xs md:text-sm text-neutral-500 line-through">₹{amounts.mrpTotal.toLocaleString("en-IN")}</span>
                    )}
                    <span className="text-xs md:text-sm font-medium text-neutral-900">₹{amounts.subtotal.toLocaleString("en-IN")}</span>
                  </div>
                </div>

                {/* Delivery charge */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0 mt-0.5">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-neutral-500 flex-shrink-0">
                      <path d="M1 3h15v13H1zM16 8h4l3 3v5h-7V8z" stroke="currentColor" strokeWidth="2" fill="none" />
                      <circle cx="5.5" cy="18.5" r="1.5" fill="currentColor" />
                      <circle cx="18.5" cy="18.5" r="1.5" fill="currentColor" />
                    </svg>
                    <span className="text-xs md:text-sm text-neutral-700 font-normal whitespace-nowrap">Delivery charge</span>
                  </div>
                  <div className="flex flex-col items-end flex-shrink-0 text-right">
                    <span className={`text-xs md:text-sm font-medium ${amounts.delivery === 0 ? 'text-[var(--customer-primary-dark)]' : 'text-neutral-900'}`}>
                      {amounts.delivery === 0 ? 'FREE' : `₹${amounts.delivery}`}
                    </span>
                    {amounts.delivery > 0 && (
                      <span className="text-[10px] md:text-xs text-[var(--customer-primary-dark)] mt-0.5">
                        Free delivery above ₹{config.freeDeliveryThreshold}
                      </span>
                    )}
                  </div>
                </div>

                {/* Platform Fee */}
                {amounts.handling > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs md:text-sm text-neutral-700 font-normal">Platform Fee</span>
                    <span className="text-xs md:text-sm font-medium text-neutral-900">₹{amounts.handling}</span>
                  </div>
                )}

                {/* First order offer */}
                {amounts.firstOrder > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-emerald-600 flex-shrink-0">
                        <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" stroke="currentColor" strokeWidth="2" fill="none" />
                      </svg>
                      <span className="text-xs md:text-sm text-neutral-700 truncate">First order offer</span>
                    </div>
                    <span className="text-xs md:text-sm font-medium text-[var(--customer-primary-dark)] flex-shrink-0">
                      -₹{amounts.firstOrder.toLocaleString('en-IN')}
                    </span>
                  </div>
                )}

                {/* Cart reward discount */}
                {amounts.cartRule > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-green-600 flex-shrink-0">
                        <path d="M20 6 9 17l-5-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <span className="text-xs md:text-sm text-neutral-700 truncate">Cart reward discount</span>
                    </div>
                    <span className="text-xs md:text-sm font-medium text-[var(--customer-primary-dark)] flex-shrink-0">
                      -₹{amounts.cartRule.toLocaleString('en-IN')}
                    </span>
                  </div>
                )}

                {/* Coupon discount */}
                {amounts.coupon > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap sm:flex-nowrap">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-blue-600 flex-shrink-0">
                        <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <span className="text-xs md:text-sm text-neutral-700">Coupon discount</span>
                      <span className="text-[10px] md:text-xs bg-[var(--customer-primary-alpha-20)] text-[var(--customer-primary-dark)] px-1.5 py-0.5 rounded-full font-medium">
                        {selectedCoupon?.code}
                      </span>
                    </div>
                    <span className="text-xs md:text-sm font-medium text-[var(--customer-primary-dark)] flex-shrink-0">-₹{amounts.coupon.toLocaleString('en-IN')}</span>
                  </div>
                )}

                {/* Tip amount */}
                {amounts.tip > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-yellow-600 flex-shrink-0">
                        <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <span className="text-xs md:text-sm text-neutral-700 truncate">Tip to delivery partner</span>
                    </div>
                    <span className="text-xs md:text-sm font-medium text-neutral-900 flex-shrink-0">₹{amounts.tip}</span>
                  </div>
                )}

                {/* Online Payment Discount Row */}
                {amounts.online > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1 md:gap-1.5 min-w-0">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-emerald-600 flex-shrink-0">
                        <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <span className="text-xs md:text-sm text-neutral-700 whitespace-nowrap">Online Payment Discount</span>
                      <span className="text-[10px] md:text-xs bg-[var(--customer-primary-alpha-20)] text-[var(--customer-primary-dark)] px-1.5 py-0.5 rounded-full font-medium whitespace-nowrap">
                        {onlineDiscountPercentage}% OFFER
                      </span>
                    </div>
                    <span className="text-xs md:text-sm font-medium text-[var(--customer-primary-dark)] flex-shrink-0">-₹{amounts.online.toFixed(2)}</span>
                  </div>
                )}

                {/* Gift Packaging */}
                {giftPackaging && (
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-purple-600 flex-shrink-0">
                        <path d="M20 7h-4V4c0-1.1-.9-2-2-2h-4c-1.1 0-2 .9-2 2v3H4c-1.1 0-2 .9-2 2v11c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V9c0-1.1-.9-2-2-2z" stroke="currentColor" strokeWidth="2" fill="none" />
                      </svg>
                      <span className="text-xs md:text-sm text-neutral-700 truncate">Gift Packaging</span>
                    </div>
                    <span className="text-xs md:text-sm font-medium text-neutral-900 flex-shrink-0">₹{amounts.gift}</span>
                  </div>
                )}

                {/* Grand total */}
                <div className="pt-2 md:pt-3 border-t border-neutral-200 flex items-center justify-between">
                  <span className="text-sm md:text-base font-bold text-neutral-900">Grand total</span>
                  <span className="text-sm md:text-base font-bold text-neutral-900">
                    ₹{grandTotal.toFixed(2)}
                  </span>
                </div>

                {/* Online Payment Discount Incentive */}
                {onlineDiscountPercentage > 0 && selectedPaymentMethod === 'Cash' && (
                  <div className="mt-2 bg-[var(--customer-primary-alpha-10)] rounded-lg p-2 md:p-2.5 border border-dashed border-green-300">
                    <div className="flex items-center gap-2">
                      <div className="w-4 h-4 md:w-5 md:h-5 bg-[var(--customer-primary-alpha-20)] rounded-full flex items-center justify-center flex-shrink-0">
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="md:w-3 md:h-3">
                          <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" stroke="#16a34a" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </div>
                      <p className="text-xs md:text-sm font-semibold text-[var(--customer-primary-dark)]">
                        Save {onlineDiscountPercentage}% extra by paying online!
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Payment Method */}
            <div className="bg-white rounded-xl border border-neutral-200 p-3 md:p-3.5 shadow-sm">
              <h3 className="text-xs md:text-sm font-bold text-neutral-900 mb-2">Payment Method</h3>
              <div className="flex flex-col gap-2">
                {[
                  { id: 'Cash', label: 'Cash on Delivery' },
                  { id: 'Razorpay', label: 'Online Payment' },
                  { id: 'Cashfree', label: 'Cashfree' }
                ].filter((method) => gatewayAvailable(method.id)).map((method) => (
                  <button
                    key={method.id}
                    onClick={() => setSelectedPaymentMethod(method.id)}
                    className={`w-full flex items-center justify-between px-3 md:px-3.5 py-2 md:py-2.5 border rounded-xl transition-all ${
                      selectedPaymentMethod === method.id
                        ? 'border-[var(--customer-primary-dark)] ring-1 ring-[var(--customer-primary-dark)] bg-white'
                        : 'border-neutral-200 bg-white hover:bg-neutral-50'
                    }`}
                  >
                    <span className={`text-xs md:text-sm font-medium ${selectedPaymentMethod === method.id ? 'text-[var(--customer-primary-dark)]' : 'text-neutral-700'}`}>
                      {method.label}
                    </span>
                    {selectedPaymentMethod === method.id && (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <path d="M20 6L9 17l-5-5" stroke="var(--customer-primary-dark)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )}
                  </button>
                ))}
              </div>
            </div>

            {/* Desktop Place Order Button */}
            <div className="hidden lg:block w-full">
              {selectedAddress ? (
                <button
                  onClick={handlePlaceOrderClick}
                  disabled={isProcessingPayment}
                  className={`w-full py-4 px-4 font-bold text-base uppercase tracking-wide transition-colors rounded-xl shadow-md ${cart.items.length > 0 && outOfStockItems.length === 0 && undeliverableItems.length === 0 && !isProcessingPayment
                    ? 'bg-[var(--customer-primary-dark)] text-white hover:bg-[var(--customer-primary-darker)]'
                    : 'bg-neutral-300 text-neutral-500 cursor-not-allowed'
                    }`}
                >
                  {isProcessingPayment ? 'Processing...' : 'Place Order'}
                </button>
              ) : (
                <button
                  onClick={() => navigate('/checkout/address', {
                    state: {
                      editAddress: savedAddress
                    }
                  })}
                  className="w-full bg-[var(--customer-primary-dark)] text-white py-4 px-4 font-bold text-base uppercase tracking-wide hover:bg-[var(--customer-primary-darker)] transition-colors rounded-xl shadow-md"
                >
                  Choose address at next step
                </button>
              )}
            </div>

            {/* Cancellation Policy */}
            <div className="text-center pt-2">
              <button
                onClick={() => setShowCancellationPolicy(true)}
                className="text-xs md:text-sm text-neutral-500 hover:text-neutral-900 transition-colors underline"
              >
                Cancellation Policy
              </button>
            </div>

            {/* Made with love by the app */}
            <div className="w-full flex flex-col items-center justify-center pt-2">
              <div className="flex items-center gap-1.5 text-neutral-500">
                <span className="text-[10px] md:text-xs font-medium">Made with</span>
                <motion.span
                  animate={{ scale: [1, 1.2, 1] }}
                  transition={{ duration: 1.5, repeat: Infinity, repeatDelay: 1 }}
                  className="text-[var(--customer-primary)] text-sm md:text-base"
                >
                  ❤️
                </motion.span>
                <span className="text-[10px] md:text-xs font-medium">by</span>
                <span className="text-[10px] md:text-xs font-semibold text-[var(--customer-primary-dark)]"><AppName /></span>
              </div>
            </div>

          </div>

        </div>
      </div>

      {/* GSTIN Sheet Modal */}
      <Sheet open={showGstinSheet} onOpenChange={setShowGstinSheet}>
        <SheetContent side="bottom" className="max-h-[50vh]">
          <SheetHeader className="text-left">
            <div className="flex items-center justify-between mb-2">
              <SheetTitle className="text-sm md:text-base font-bold text-neutral-900">Add GSTIN</SheetTitle>
              <SheetClose onClick={() => setShowGstinSheet(false)}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </SheetClose>
            </div>
          </SheetHeader>

          <div className="px-4 pb-4 mt-4">
            <div className="mb-4">
              <label className="block text-xs md:text-sm font-medium text-neutral-900 mb-2">
                GSTIN Number
              </label>
              <input
                type="text"
                value={gstin}
                onChange={(e) => {
                  const value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
                  if (value.length <= 15) {
                    setGstin(value);
                  }
                }}
                placeholder="Enter 15-character GSTIN"
                className="w-full px-3 md:px-4 py-2.5 md:py-3 bg-white border-2 border-neutral-300 rounded-lg text-xs md:text-sm text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[var(--customer-primary)] focus:border-[var(--customer-primary)]"
                maxLength={15}
              />
              <p className="text-[10px] md:text-xs text-neutral-500 mt-1">
                Format: 15 characters (e.g., 27AAAAA0000A1Z5)
              </p>
            </div>
            <button
              onClick={() => {
                if (gstin.length === 15) {
                  setShowGstinSheet(false);
                } else {
                  alert('Please enter a valid 15-character GSTIN');
                }
              }}
              className="w-full bg-[var(--customer-primary-dark)] text-white py-2.5 md:py-3 px-4 font-bold text-xs md:text-sm uppercase tracking-wide hover:bg-[var(--customer-primary-darker)] transition-colors rounded-lg"
            >
              Save GSTIN
            </button>
            {gstin && (
              <button
                onClick={() => {
                  setGstin('');
                  setShowGstinSheet(false);
                }}
                className="w-full mt-2 bg-neutral-100 text-neutral-700 py-2 px-4 font-medium text-xs md:text-sm hover:bg-neutral-200 transition-colors rounded-lg"
              >
                Remove GSTIN
              </button>
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* Cancellation Policy Sheet Modal */}
      <Sheet open={showCancellationPolicy} onOpenChange={setShowCancellationPolicy}>
        <SheetContent side="bottom" className="max-h-[85vh]">
          <SheetHeader className="text-left">
            <div className="flex items-center justify-between mb-2">
              <SheetTitle className="text-sm md:text-base font-bold text-neutral-900">Cancellation Policy</SheetTitle>
              <SheetClose onClick={() => setShowCancellationPolicy(false)}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </SheetClose>
            </div>
          </SheetHeader>

          <div className="px-4 pb-4 overflow-y-auto max-h-[calc(85vh-80px)]">
            <div className="space-y-3 md:space-y-4 mt-4 text-xs md:text-sm text-neutral-700">
              <div>
                <h3 className="font-bold text-neutral-900 mb-1.5 md:mb-2">Order Cancellation</h3>
                <p className="mb-2">
                  You can cancel your order before it is confirmed by the seller. Once confirmed, cancellation may not be possible.
                </p>
              </div>

              <div>
                <h3 className="font-bold text-neutral-900 mb-1.5 md:mb-2">Refund Policy</h3>
                <ul className="list-disc list-inside space-y-1 ml-2">
                  <li>Refunds will be processed within 5-7 business days</li>
                  <li>Refund amount will be credited to your original payment method</li>
                  <li>Delivery charges are non-refundable</li>
                </ul>
              </div>

              <div>
                <h3 className="font-bold text-neutral-900 mb-1.5 md:mb-2">Partial Cancellation</h3>
                <p>
                  Partial cancellation of items in an order is not allowed. You can cancel the entire order or contact customer support for assistance.
                </p>
              </div>

              <div>
                <h3 className="font-bold text-neutral-900 mb-1.5 md:mb-2">Contact Support</h3>
                <p>
                  For any cancellation requests or queries, please contact our customer support team{config.contactEmail ? ` at ${config.contactEmail}` : ''}{config.contactPhone ? ` or call ${config.contactPhone}` : ''}.
                </p>
              </div>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      {/* Coupon Sheet Modal */}
      <Sheet open={showCouponSheet} onOpenChange={setShowCouponSheet}>
        <SheetContent side="bottom" className="max-h-[85vh]">
          <SheetHeader className="text-left">
            <div className="flex items-center justify-between mb-2">
              <SheetTitle className="text-sm md:text-base font-bold text-neutral-900">Available Coupons</SheetTitle>
              <SheetClose onClick={() => setShowCouponSheet(false)}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </SheetClose>
            </div>
          </SheetHeader>

          <div className="px-4 pb-4 overflow-y-auto max-h-[calc(85vh-80px)]">
            <div className="space-y-2.5 mt-2">
              {availableCoupons.length === 0 ? (
                <div className="text-center py-8 text-neutral-500">
                  <p className="text-xs md:text-sm">No coupons available at the moment.</p>
                </div>
              ) : (
                availableCoupons.map((coupon) => {
                  const subtotalBeforeCoupon = discountedTotal + handlingCharge + deliveryCharge;
                  const meetsMinOrder = !coupon.minOrderValue || subtotalBeforeCoupon >= coupon.minOrderValue;
                  const isSelected = selectedCoupon?._id === coupon._id;

                  return (
                    <div
                      key={coupon._id}
                      className={`border-2 rounded-lg p-2.5 transition-all ${isSelected
                        ? 'border-[var(--customer-primary-dark)] bg-[var(--customer-primary-alpha-10)]'
                        : meetsMinOrder
                          ? 'border-neutral-200 bg-white'
                          : 'border-neutral-200 bg-neutral-50 opacity-60'
                        }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1">
                            <span className="text-xs font-bold text-[var(--customer-primary-dark)]">{coupon.code}</span>
                            <span className="text-xs font-semibold text-neutral-900">{coupon.title}</span>
                          </div>
                          <p className="text-[10px] text-neutral-600 mb-1">{coupon.description}</p>
                          {coupon.minOrderValue && (
                            <p className="text-[10px] text-neutral-500">
                              Min. order: ₹{coupon.minOrderValue}
                            </p>
                          )}
                        </div>
                        {isSelected ? (
                          <div className="flex items-center gap-1 text-[var(--customer-primary-dark)]">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                              <path d="M20 6L9 17l-5-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                            <span className="text-xs font-medium">Applied</span>
                          </div>
                        ) : (
                          <button
                            onClick={() => meetsMinOrder && handleApplyCoupon(coupon)}
                            disabled={!meetsMinOrder || isValidatingCoupon}
                            className={`px-3 py-1 rounded text-xs font-medium transition-colors ${meetsMinOrder
                              ? 'bg-[var(--customer-primary-dark)] text-white hover:bg-[var(--customer-primary-darker)]'
                              : 'bg-neutral-300 text-neutral-500 cursor-not-allowed'
                              }`}
                          >
                            {isValidatingCoupon ? '...' : 'Apply'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </SheetContent>
      </Sheet>

      {/* Bottom Sticky Button */}
      <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-neutral-200 z-[60] shadow-lg lg:hidden">
        {selectedAddress ? (
          <button
            onClick={handlePlaceOrderClick}
            disabled={isProcessingPayment}
            className={`w-full py-3 px-4 font-bold text-sm md:text-base uppercase tracking-wide transition-colors ${cart.items.length > 0 && outOfStockItems.length === 0 && undeliverableItems.length === 0 && !isProcessingPayment
              ? 'bg-[var(--customer-primary-dark)] text-white hover:bg-[var(--customer-primary-darker)]'
              : 'bg-neutral-300 text-neutral-500 cursor-not-allowed'
              }`}
          >
            {isProcessingPayment ? 'Processing...' : 'Place Order'}
          </button>
        ) : (
          <button
            onClick={() => navigate('/checkout/address', {
              state: {
                editAddress: savedAddress
              }
            })}
            className="w-full bg-[var(--customer-primary-dark)] text-white py-3 px-4 font-bold text-sm md:text-base uppercase tracking-wide hover:bg-[var(--customer-primary-darker)] transition-colors"
          >
            Choose address at next step
          </button>
        )}
      </div>

      {/* PAYMENT MODAL */}
      {showPaymentModal && (
        <div className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4 backdrop-blur-sm">
            <div className="bg-white rounded-xl shadow-xl w-full max-w-sm overflow-hidden animate-scaleIn">
                <div className="bg-gray-800 px-5 py-3.5 text-white flex justify-between items-center">
                    <h3 className="font-semibold text-base">Select Payment Method</h3>
                    <button onClick={() => { setShowPaymentModal(false); setIsProcessingPayment(false); }} className="text-white/80 hover:text-white">✕</button>
                </div>
                <div className="p-5 space-y-3">
                     <div className="text-center mb-4">
                         <p className="text-gray-500 text-xs mb-1">Total Amount</p>
                         <p className="text-2xl font-bold text-gray-900">₹{Math.max(0, grandTotal)}</p>
                     </div>

                     {isProcessingPayment ? (
                        <div className="flex flex-col items-center justify-center py-8">
                            <div className="w-10 h-10 border-4 border-[var(--customer-primary-dark)] border-t-transparent rounded-full animate-spin mb-4"></div>
                            <p className="text-sm font-medium text-gray-600">Processing Payment...</p>
                        </div>
                     ) : (
                        <div className="space-y-2.5">
                            {gatewayAvailable('Razorpay') && (
                            <button
                              onClick={() => handlePaymentSelection('Razorpay')}
                              className="w-full group flex items-center justify-between p-3 border border-gray-200 rounded-xl hover:border-[var(--customer-primary)] hover:bg-[var(--customer-primary-alpha-10)] transition-all text-left"
                            >
                                <div className="flex items-center gap-3">
                                   <div className="w-7 h-7 rounded-full bg-[var(--customer-primary-alpha-20)] flex items-center justify-center text-[var(--customer-primary-dark)] font-bold text-xs">R</div>
                                   <div>
                                       <span className="block font-semibold text-sm text-gray-700 group-hover:text-blue-700">Online Payment</span>
                                       {amounts.online > 0 && (
                                           <span className="text-[10px] bg-[var(--customer-primary-alpha-20)] text-[var(--customer-primary-dark)] px-1.5 py-0.5 rounded font-bold">₹{grandTotal.toFixed(2)} (-₹{amounts.online.toFixed(2)})</span>
                                       )}
                                   </div>
                                </div>
                                <span className="text-gray-300 group-hover:text-[var(--customer-primary)]">→</span>
                            </button>
                            )}

                            {gatewayAvailable('Cashfree') && (
                            <button
                              onClick={() => handlePaymentSelection('Cashfree')}
                              className="w-full group flex items-center justify-between p-3 border border-gray-200 rounded-xl hover:border-purple-500 hover:bg-purple-50 transition-all text-left"
                            >
                                <div className="flex items-center gap-3">
                                   <div className="w-7 h-7 rounded-full bg-purple-100 flex items-center justify-center text-purple-600 font-bold text-xs">C</div>
                                   <div>
                                       <span className="block font-semibold text-sm text-gray-700 group-hover:text-purple-700">Cashfree</span>
                                       {amounts.online > 0 && (
                                           <span className="text-[10px] bg-[var(--customer-primary-alpha-20)] text-[var(--customer-primary-dark)] px-1.5 py-0.5 rounded font-bold">₹{grandTotal.toFixed(2)} (-₹{amounts.online.toFixed(2)})</span>
                                       )}
                                   </div>
                                </div>
                                <span className="text-gray-300 group-hover:text-purple-500">→</span>
                            </button>
                            )}

                             <button
                              onClick={() => handlePaymentSelection('Cash')}
                              className="w-full group flex items-center justify-between p-3 border border-gray-200 rounded-xl hover:border-[var(--customer-primary)] hover:bg-[var(--customer-primary-alpha-10)] transition-all"
                            >
                                <div className="flex items-center gap-3">
                                   <div className="w-7 h-7 rounded-full bg-[var(--customer-primary-alpha-20)] flex items-center justify-center text-[var(--customer-primary-dark)] font-bold text-[10px]">COD</div>
                                   <span className="font-semibold text-sm text-gray-700 group-hover:text-[var(--customer-primary-dark)]">Cash on Delivery</span>
                                </div>
                                <span className="text-gray-300 group-hover:text-[var(--customer-primary)]">→</span>
                            </button>
                         </div>
                     )}
                </div>
            </div>
        </div>
      )}

      {/* Animation Styles */}
      <style>{`
        @keyframes fadeIn {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }

        @keyframes scaleIn {
          from {
            transform: scale(0);
            opacity: 0;
          }
          to {
            transform: scale(1);
            opacity: 1;
          }
        }

        @keyframes checkDraw {
          0% {
            stroke-dasharray: 100;
            stroke-dashoffset: 100;
          }
          100% {
            stroke-dasharray: 100;
            stroke-dashoffset: 0;
          }
        }

        @keyframes ringPulse {
          0% {
            transform: scale(1);
            opacity: 0.3;
          }
          50% {
            transform: scale(1.3);
            opacity: 0;
          }
          100% {
            transform: scale(1);
            opacity: 0;
          }
        }

        @keyframes sparkle {
          0% {
            transform: rotate(var(--rotation, 0deg)) translateY(0) scale(0);
            opacity: 1;
          }
          100% {
            transform: rotate(var(--rotation, 0deg)) translateY(-80px) scale(1);
            opacity: 0;
          }
        }

        @keyframes slideUp {
          from {
            transform: translateY(30px);
            opacity: 0;
          }
          to {
            transform: translateY(0);
            opacity: 1;
          }
        }

        @keyframes confettiFall {
          0% {
            transform: translateY(-10vh) rotate(0deg);
            opacity: 1;
          }
          100% {
            transform: translateY(110vh) rotate(720deg);
            opacity: 0;
          }
        }

        .check-path {
          stroke-dasharray: 100;
          stroke-dashoffset: 0;
        }
      `}</style>
    </div>
  );
}
