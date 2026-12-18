import { useState, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useLocation as useRouterLocation, useNavigate, useNavigationType } from "react-router-dom";
import HomeHero from "./components/HomeHero";
import HomeFlashSaleBanner from "./components/HomeFlashSaleBanner";
import NewArrivalsSection from "./components/NewArrivalsSection";
import LowestPricesEver from "./components/LowestPricesEver";
import CategoryTileSection from "./components/CategoryTileSection";
import ProductCard from "./components/ProductCard";
import BannerSlider from "./components/banners/BannerSlider";
import HomePopup from "./components/banners/HomePopup";
import FlashDealSection from "./components/banners/FlashDealSection";
import PromoStrip from "./components/PromoStrip";
import HomeThreePromoBanners from "./components/banners/HomeThreePromoBanners";
import DealOfTheDay from "./components/banners/DealOfTheDay";
import FeaturedDeal from "./components/banners/FeaturedDeal";
import FirstOrderOfferBanner from "./components/banners/FirstOrderOfferBanner";
import FeaturedCategoriesSection from "./components/FeaturedCategoriesSection";
import ShopByStoreSection from "./components/ShopByStoreSection";
import { getCachedHomeContent, getHomeContent } from "../../services/api/customerHomeService";
import { getHeaderCategoriesPublic } from "../../services/api/headerCategoryService";
import { getCachedProducts, getProducts as getCustomerProducts } from "../../services/api/customerProductService";
import { useLocation } from "../../hooks/useLocation";
import PageLoader from "../../components/PageLoader";
import { useThemeContext } from "../../context/ThemeContext";

interface LazyProductGridProps {
  products: any[];
  gridClassName: string;
  compact?: boolean;
  showStockInfo?: boolean;
  batchSize?: number;
}

function LazyProductGrid({
  products,
  gridClassName,
  compact = false,
  showStockInfo = true,
  batchSize = 8,
}: LazyProductGridProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const displayProducts = isExpanded ? products : products.slice(0, 20);

  const [visibleCount, setVisibleCount] = useState(() => Math.min(batchSize, displayProducts.length));
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // Keep what is already showing and only clamp to the list size. Resetting to the first batch here
  // fought the observer below (10 -> 20 -> 10 ...) and re-rendered the grid on every frame.
  useEffect(() => {
    setVisibleCount((current) => Math.min(Math.max(current, batchSize), displayProducts.length));
  }, [batchSize, displayProducts.length]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || visibleCount >= displayProducts.length) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) {
          return;
        }

        setVisibleCount((current) => Math.min(current + batchSize, displayProducts.length));
      },
      {
        rootMargin: "220px 0px",
        threshold: 0.01,
      }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [batchSize, displayProducts.length, visibleCount]);

  return (
    <div className="flex flex-col items-center w-full">
      <div className={`${gridClassName} w-full`}>
        {displayProducts.slice(0, visibleCount).map((product) => (
          <ProductCard
            key={product.id || product._id}
            product={product}
            categoryStyle={true}
            showBadge={true}
            showPackBadge={false}
            showStockInfo={showStockInfo}
            compact={compact}
          />
        ))}
      </div>
      {visibleCount < displayProducts.length && (
        <div ref={sentinelRef} className="h-16 w-full" aria-hidden="true" />
      )}
      {!isExpanded && products.length > 20 && (
        <div className="w-full flex justify-center mt-6">
          <button
            onClick={() => setIsExpanded(true)}
            className="px-8 py-2.5 bg-white border border-[var(--brand-border,#E9E2D3)] text-[var(--brand-ink,#1C2B20)] hover:bg-[var(--brand-cream-soft,#F6EFE2)] hover:border-[var(--brand-leaf,#5FA82E)] transition-all font-semibold rounded-xl shadow-sm text-sm"
          >
            View More
          </button>
        </div>
      )}
    </div>
  );
}

function injectSellerCategories(data: any) {
  if (!data) return data;
  const finalData = { ...data };
  const sellerCatsStorage = typeof window !== 'undefined' ? localStorage.getItem('seller_own_categories') : null;
  if (sellerCatsStorage) {
    try {
      const sellerCats = JSON.parse(sellerCatsStorage);
      const activeSellerCats = (sellerCats as any[]).filter(
        (c) => c && (c.status === undefined || c.status === 'Active')
      );
      if (activeSellerCats.length > 0) {
        const sellerSection = {
          id: 'seller-categories-section-home',
          title: 'Seller Categories',
          type: 'category',
          displayType: 'category',
          columns: 4,
          data: activeSellerCats.map((c: any) => ({
            id: c._id,
            name: c.name,
            image: c.image,
            categoryId: c._id,
            type: 'category',
            productImages: [c.image],
            itemCount: c.totalSubcategory || 0
          }))
        };
        const existingSections = finalData.homeSections || [];
        finalData.homeSections = [...existingSections, sellerSection];
      }
    } catch (e) {
      console.error("Error parsing seller categories in Home", e);
    }
  }
  return finalData;
}

export default function Home() {
  const navigate = useNavigate();
  const routerLocation = useRouterLocation();
  const navigationType = useNavigationType();
  const { location } = useLocation();
  const { activeCategory, setActiveCategory, currentTheme: theme } = useThemeContext();
  const activeTab = activeCategory;
  const setActiveTab = setActiveCategory;
  const contentRef = useRef<HTMLDivElement>(null);
  const limit = 1000;
  const [currentPage, setCurrentPage] = useState(1);
  const cachedHomeResponse = getCachedHomeContent(undefined, undefined, undefined);
  const cachedTabProductsResponse =
    activeTab && activeTab !== "all"
      ? getCachedProducts({
          headerCategorySlug: activeTab,
          page: currentPage,
          limit,
          latitude: location?.latitude,
          longitude: location?.longitude,
        })
      : null;

  // Handle tab from URL query params (e.g., /?tab=grocery)
  useEffect(() => {
    const searchParams = new URLSearchParams(routerLocation.search);
    const tabParam = searchParams.get("tab");
    if (tabParam && tabParam !== activeCategory) {
      setActiveCategory(tabParam);
    }
  }, [routerLocation.search, activeCategory, setActiveCategory]);

  // Web view: always start Home with "All" selected unless a tab is explicitly requested in URL
  const didInitActiveTabRef = useRef(false);
  useEffect(() => {
    if (didInitActiveTabRef.current) return;
    didInitActiveTabRef.current = true;

    const searchParams = new URLSearchParams(routerLocation.search);
    const tabParam = searchParams.get("tab");
    if (!tabParam && window.innerWidth >= 768 && activeTab !== "all") {
      setActiveTab("all");
    }
  }, [activeTab, setActiveTab, routerLocation.search]);

  // State for dynamic data
  const [loading, setLoading] = useState(!cachedHomeResponse?.data);
  const [error, setError] = useState<string | null>(null);
  const [homeData, setHomeData] = useState<any>(
    cachedHomeResponse?.data || {
      bestsellers: [],
      categories: [],
      homeSections: [],
      shops: [],
      promoBanners: [],
      trending: [],
      cookingIdeas: [],
    }
  );

  // Bestseller entries are category cards (their id is a card id), not products, so never list them here
  const [products, setProducts] = useState<any[]>([]);
  const [tabProducts, setTabProducts] = useState<any[]>(cachedTabProductsResponse?.data || []);
  const [totalPages, setTotalPages] = useState(cachedTabProductsResponse?.pagination?.pages || 1);
  const restoreTimeoutRef = useRef<number | null>(null);
  const didMountRef = useRef(false);

  useEffect(() => {
    // The first request often goes out before the saved location is restored; its answer
    // (no location = no stores) can arrive last and must not replace the located one
    let stale = false;
    const fetchData = async () => {
      try {
        if (!cachedHomeResponse?.data) {
          setLoading(true);
        }
        setError(null);
        const response = await getHomeContent(undefined, location?.latitude, location?.longitude, true, 5 * 60 * 1000, true, location?.city);
        if (stale) return;
        if (response.success && response.data) {
          const finalData = injectSellerCategories(response.data);
          setHomeData(finalData);

          try {
            const allProductsRes = await getCustomerProducts({
              page: 1,
              limit: 24,
              latitude: location?.latitude,
              longitude: location?.longitude,
              city: location?.city,
            });
            if (stale) return;
            setProducts(allProductsRes.success && Array.isArray(allProductsRes.data) ? allProductsRes.data : []);
          } catch (e) {
            console.debug("Failed to fetch popular products:", e);
            setProducts([]);
          }
        } else {
          setError("Failed to load content. Please try again.");
        }
      } catch (error: any) {
        if (stale) return;
        console.error("Failed to fetch home content", error);

        // Provide more specific error messages
        let errorMessage = "Network error. Please check your connection.";

        if (error.code === 'ERR_NETWORK' || error.message === 'Network Error') {
          errorMessage = "Cannot connect to the server. Please ensure the backend server is running and accessible.";
        } else if (error.response) {
          errorMessage = `Server error: ${error.response.status} - ${error.response.data?.message || 'Unknown error'}`;
        } else if (error.request) {
          errorMessage = "No response from server. Please check your internet connection or if the backend is running.";
        }
        setError(errorMessage);
      } finally {
        if (!stale) setLoading(false);
      }
    };

    fetchData();
    return () => {
      stale = true;
    };
  }, [location?.latitude, location?.longitude, location?.city]);

  useEffect(() => {
    return () => {
      if (restoreTimeoutRef.current !== null) {
        window.clearTimeout(restoreTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (navigationType !== "POP" || loading) {
      return;
    }

    const historyRestore = (routerLocation.state as any)?.scrollRestore;
    const effectiveValue =
      historyRestore?.source === "product-card" &&
      historyRestore?.pageKey === `${routerLocation.pathname}${routerLocation.search}`
        ? JSON.stringify(historyRestore)
        : null;

    if (!effectiveValue) {
      return;
    }

    let parsedSnapshot: { mainTop?: number; windowTop?: number; preferredTarget?: "main" | "window" } | null = null;
    try {
      parsedSnapshot = JSON.parse(effectiveValue);
    } catch {
      parsedSnapshot = { mainTop: Number(effectiveValue), windowTop: 0, preferredTarget: "main" };
    }

    const targetMainTop = Number(parsedSnapshot?.mainTop || 0);
    const targetWindowTop = Number(parsedSnapshot?.windowTop || 0);
    const preferredTarget = parsedSnapshot?.preferredTarget || "main";

    let attempts = 0;
    const restore = () => {
      const state = window.history.state?.usr;
      const targetProductId = state?.scrollRestore?.productId;

      if (targetProductId) {
        const productElement = document.getElementById(`product-${targetProductId}`);
        if (productElement) {
          productElement.scrollIntoView({ behavior: 'smooth', block: 'center' });

          // Add highlight effect
          productElement.classList.add('ring-2', 'ring-[var(--customer-primary)]', 'ring-offset-2', 'transition-all');
          setTimeout(() => {
            productElement.classList.remove('ring-2', 'ring-[var(--customer-primary)]', 'ring-offset-2');
          }, 2000);

          // Cleanup restore state
          const currentHistoryState = window.history.state || {};
          const existingUserState = currentHistoryState.usr || {};
          if (existingUserState.scrollRestore) {
            window.history.replaceState(
              {
                ...currentHistoryState,
                usr: { ...existingUserState, scrollRestore: undefined },
              },
              '',
              window.location.href
            );
          }
          restoreTimeoutRef.current = null;
          return;
        }
      }

      const mainElement = document.querySelector("main");
      if (mainElement instanceof HTMLElement) {
        const maxMainTop = Math.max(0, mainElement.scrollHeight - mainElement.clientHeight);
        mainElement.scrollTop = Math.min(targetMainTop, maxMainTop);
      }

      window.scrollTo({
        top: targetWindowTop,
        left: 0,
        behavior: "instant",
      });

      const currentMainTop = mainElement instanceof HTMLElement ? mainElement.scrollTop : 0;
      const mainSettled = Math.abs(currentMainTop - targetMainTop) < 2 || targetMainTop === 0;
      const windowSettled = Math.abs(window.scrollY - targetWindowTop) < 2 || targetWindowTop === 0;
      const settled = preferredTarget === "window" ? windowSettled : mainSettled;

      if (settled || attempts >= 30) {
        const currentHistoryState = window.history.state || {};
        const existingUserState = currentHistoryState.usr || {};
        if (existingUserState.scrollRestore) {
          window.history.replaceState(
            {
              ...currentHistoryState,
              usr: {
                ...existingUserState,
                scrollRestore: undefined,
              },
            },
            '',
            window.location.href
          );
        }
        restoreTimeoutRef.current = null;
        return;
      }

      attempts += 1;
      restoreTimeoutRef.current = window.setTimeout(restore, 120);
    };

    requestAnimationFrame(restore);
  }, [loading, navigationType, routerLocation.pathname, routerLocation.search, homeData, tabProducts.length, products.length]);

  useLayoutEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }

    if (navigationType === "POP" && (routerLocation.state as any)?.scrollRestore?.source === "product-card") {
      return;
    }

    const mainElement = document.querySelector("main");
    if (mainElement instanceof HTMLElement) {
      mainElement.scrollTop = 0;
    }
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [activeTab, navigationType, routerLocation.state]);

  const handleTabChange = (tabId: string) => {
    setCurrentPage(1);
    if (!tabId || tabId === "all") {
      setTabProducts([]);
      setTotalPages(1);
    } else {
      const nextCachedProducts = getCachedProducts({
        headerCategorySlug: tabId,
        page: 1,
        limit,
        latitude: location?.latitude,
        longitude: location?.longitude,
      });
      setTabProducts(nextCachedProducts?.data || []);
      setTotalPages(nextCachedProducts?.pagination?.pages || 1);
    }
    setActiveTab(tabId);
  };

  useEffect(() => {
    let stale = false;
    const loadTabProducts = async () => {
      if (!activeTab || activeTab === "all") {
        setTabProducts([]);
        // Restore default home content
        const defaultHome = getCachedHomeContent(undefined, location?.latitude, location?.longitude, location?.city);
        if (defaultHome?.data) {
          setHomeData(defaultHome.data);
        } else {
          try {
            const response = await getHomeContent(undefined, location?.latitude, location?.longitude, false, 0, true, location?.city);
            if (stale) return;
            if (response.success && response.data) {
              setHomeData(response.data);
            }
          } catch (e) {
            console.debug("Failed to load default home content:", e);
          }
        }
        return;
      }
      try {
        // Fetch products
        const res = await getCustomerProducts({
          headerCategorySlug: activeTab,
          page: currentPage,
          limit: limit,
          latitude: location?.latitude,
          longitude: location?.longitude,
        });
        if (stale) return;
        if ((res as any).success && Array.isArray((res as any).data)) {
          setTabProducts((res as any).data);
          if ((res as any).pagination) {
            setTotalPages((res as any).pagination.pages);
          }
        } else if (!cachedTabProductsResponse?.data) {
          setTabProducts([]);
        }

        // Fetch home content for tab (categories, shops, sections)
        const homeRes = await getHomeContent(activeTab, location?.latitude, location?.longitude, true, 5 * 60 * 1000, true, location?.city);
        if (stale) return;
        if (homeRes.success && homeRes.data) {
          setHomeData((prev: any) => ({
            ...homeRes.data,
            shops: (homeRes.data.shops && homeRes.data.shops.length > 0) ? homeRes.data.shops : (prev?.shops || [])
          }));
        }
      } catch (e) {
        console.error("Failed to load tab data:", e);
        if (!cachedTabProductsResponse?.data) {
          setTabProducts([]);
        }
      }
    };
    void loadTabProducts();
  }, [activeTab, location?.latitude, location?.longitude, location?.city, currentPage]);

  // Re-fetch home content and products in real time whenever an admin updates categories, products, banners, etc.
  useEffect(() => {
    let channel: BroadcastChannel | null = null;
    let refreshTimeout: ReturnType<typeof setTimeout> | null = null;
    let lastRefreshAt = 0;

    const handleContentUpdated = async () => {
      if (refreshTimeout) clearTimeout(refreshTimeout);
      refreshTimeout = setTimeout(async () => {
        lastRefreshAt = Date.now();
        try {
          if (!activeTab || activeTab === "all") {
            const response = await getHomeContent(undefined, location?.latitude, location?.longitude, false, 0, true, location?.city, true);
            if (response.success && response.data) {
              setHomeData(injectSellerCategories(response.data));
            }
            const allProductsRes = await getCustomerProducts({
              page: 1,
              limit: 24,
              latitude: location?.latitude,
              longitude: location?.longitude,
              city: location?.city,
            }, true);
            if (allProductsRes.success && Array.isArray(allProductsRes.data)) {
              setProducts(allProductsRes.data);
            }
          } else {
            const homeRes = await getHomeContent(activeTab, location?.latitude, location?.longitude, false, 0, true, location?.city, true);
            if (homeRes.success && homeRes.data) {
              setHomeData((prev: any) => ({
                ...homeRes.data,
                shops: (homeRes.data.shops && homeRes.data.shops.length > 0) ? homeRes.data.shops : (prev?.shops || [])
              }));
            }
            const res = await getCustomerProducts({
              headerCategorySlug: activeTab,
              page: currentPage,
              limit: limit,
              latitude: location?.latitude,
              longitude: location?.longitude,
            }, true);
            if ((res as any).success && Array.isArray((res as any).data)) {
              setTabProducts((res as any).data);
              if ((res as any).pagination) {
                setTotalPages((res as any).pagination.pages);
              }
            }
          }
        } catch (err) {
          console.debug("Error refreshing home content:", err);
        }
      }, 100);
    };

    // Switching back to this tab used to re-query the whole home page every time, which meant a
    // round of uncached database work for every click between the browser, devtools and the editor.
    // Real changes already arrive over the socket, so focus only refreshes genuinely stale content.
    const handleWindowFocus = () => {
      if (Date.now() - lastRefreshAt > 60_000) handleContentUpdated();
    };

    window.addEventListener("unnati_content_updated", handleContentUpdated);
    window.addEventListener("unnati_categories_updated", handleContentUpdated);
    window.addEventListener("header_categories_updated", handleContentUpdated);
    window.addEventListener("unnati_banners_updated", handleContentUpdated);
    window.addEventListener("unnati_deals_updated", handleContentUpdated);
    window.addEventListener("unnati_promo_updated", handleContentUpdated);
    window.addEventListener("unnati_home_updated", handleContentUpdated);
    window.addEventListener("productUpdated", handleContentUpdated);
    window.addEventListener("unnati_cache_invalidated", handleContentUpdated);
    window.addEventListener("focus", handleWindowFocus);

    try {
      if ("BroadcastChannel" in window) {
        channel = new BroadcastChannel("unnati_api_cache_channel");
        channel.onmessage = (event) => {
          if (
            event.data?.type === "content_updated" ||
            event.data?.type === "categories_updated" ||
            event.data?.type === "header_categories_updated" ||
            event.data?.type === "banners_updated" ||
            event.data?.type === "product_updated" ||
            event.data?.type === "deals_updated" ||
            event.data?.type === "promo_updated" ||
            event.data?.type === "home_updated" ||
            event.data?.pattern
          ) {
            handleContentUpdated();
          }
        };
      }
    } catch {}

    return () => {
      if (refreshTimeout) clearTimeout(refreshTimeout);
      window.removeEventListener("unnati_content_updated", handleContentUpdated);
      window.removeEventListener("unnati_categories_updated", handleContentUpdated);
      window.removeEventListener("header_categories_updated", handleContentUpdated);
      window.removeEventListener("unnati_banners_updated", handleContentUpdated);
      window.removeEventListener("unnati_deals_updated", handleContentUpdated);
      window.removeEventListener("unnati_promo_updated", handleContentUpdated);
      window.removeEventListener("unnati_home_updated", handleContentUpdated);
      window.removeEventListener("productUpdated", handleContentUpdated);
      window.removeEventListener("unnati_cache_invalidated", handleContentUpdated);
      window.removeEventListener("focus", handleWindowFocus);
      if (channel) {
        try { channel.close(); } catch {}
      }
    };
  }, [activeTab, location?.latitude, location?.longitude, location?.city, currentPage, limit]);

  const getFilteredProducts = (tabId: string) => {
    if (tabId === "all") return products;
    // For header categories like Grocery/Beauty, show all products under that category.
    return tabProducts;
  };

  const filteredProducts = useMemo(
    () => getFilteredProducts(activeTab),
    [activeTab, products, tabProducts]
  );

  if (loading && !products.length) {
    return <PageLoader />;
  }

  if (error && !loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] p-4 text-center">
        <div className="w-20 h-20 bg-[var(--customer-primary-alpha-10)] rounded-full flex items-center justify-center mb-4">
          <svg className="w-10 h-10 text-[var(--customer-primary)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </div>
        <h3 className="text-lg font-semibold text-gray-900 mb-2">Oops! Something went wrong</h3>
        <p className="text-gray-600 mb-6 max-w-xs">{error}</p>
        <button
          onClick={() => window.location.reload()}
          className="px-6 py-2 bg-[var(--customer-primary-dark)] text-white rounded-full font-medium hover:bg-[var(--customer-primary-darker)] transition-colors"
        >
          Try Refreshing
        </button>
      </div>
    );
  }

  return (
    <div className="bg-[var(--brand-cream,#FDF9F2)] min-h-screen pb-20 md:pb-0" ref={contentRef}>
      {/* 1. Popup Banner (First Visit) */}
      <HomePopup />

      {/* Hero Header with Gradient and Tabs */}
      <HomeHero activeTab={activeTab} onTabChange={handleTabChange} />

      {/* 2. MAIN SLIDER - White Background */}
      <div
        className="w-full px-4 pt-[22px] pb-[18px] md:px-4 md:pt-0 md:pb-1 mt-0.5 md:mt-1"
      >
          <BannerSlider position="HOME_MAIN_SLIDER" roundedClass="rounded-2xl md:rounded-2xl" activeCategory={activeTab} />
      </div>
      {/* Featured Categories Section */}
      <FeaturedCategoriesSection />

      {/* Flash Sale Slider Banner */}
      <HomeFlashSaleBanner />

      {/* New Arrivals Section */}
      <NewArrivalsSection />

      {/* LOWEST PRICES EVER Section */}
      <LowestPricesEver activeTab={activeTab} products={homeData.lowestPrices} />

      {/* FLASH DEAL Section */}
      <FlashDealSection />

      {/* PROMO STRIP Section (HOUSEFULL SALE / CRAZY DEALS) */}
      <PromoStrip activeTab={activeTab} />

      {/* Main content */}
      <div
        ref={contentRef}
        className="-mt-2 pt-1 space-y-5 md:space-y-8 md:pt-4 pb-12"
        style={{ backgroundColor: 'var(--brand-cream, #FDF9F2)' }}
      >
        {/* Deal of the Day Section */}
        <DealOfTheDay />

        {/* Featured Deals Section: the products picked under Promotion → Featured Deal in admin */}
        <FeaturedDeal />

        {/* Three Promotional Banners Section */}
        <HomeThreePromoBanners />

        {/* Bestsellers Section (Moved here as requested) */}
        {activeTab === "all" && homeData.bestsellers && homeData.bestsellers.length > 0 && (
            <div className="mt-2 md:mt-4">
              <CategoryTileSection
                title="Bestsellers"
                tiles={
                  homeData.bestsellers
                    .slice(0, 6)
                    .map((card: any) => {
                      return {
                        id: card.id,
                        categoryId: card.categoryId,
                        name: card.name || "Category",
                        productImages: card.productImages || [],
                        productCount: card.productCount || 0,
                      };
                    })
                }
                columns={3}
                showProductCount={true}
              />
            </div>
        )}

        {/* First Order Offer (First-time users) */}
        <FirstOrderOfferBanner />
        
        {/* Categories Section for selected Header Category */}
        {activeTab !== "all" && homeData.categories && homeData.categories.length > 0 && (
          <div className="mt-4 mb-2">
            <CategoryTileSection
              title="Shop by Category"
              tiles={homeData.categories.map((c: any) => ({
                id: c._id || c.id,
                name: c.name,
                image: c.image,
                categoryId: c._id || c.id,
                slug: c.slug,
                type: "category",
              }))}
              columns={4}
              showProductCount={false}
            />
          </div>
        )}

        {/* Products Section */}
        <div data-products-section className="mt-6 mb-6 md:mt-8 md:mb-8">
          <div className="flex items-center justify-between mb-3 md:mb-6 px-2 md:px-4 lg:px-4">
            <h2 className="font-display text-lg md:text-2xl font-bold text-[var(--brand-green-deep,#14401F)] tracking-tight capitalize">
              {activeTab === "all" ? "Explore Products" : (activeTab === "grocery" ? "Grocery Items" : `${activeTab} Products`)}
            </h2>
            {activeTab !== "all" && (
              <button
                onClick={() => navigate(`/category/${activeTab}`)}
                className="text-xs md:text-sm font-semibold text-[var(--brand-green,#236B34)] hover:text-[var(--brand-green-dark,#1B5128)] hover:underline flex items-center gap-1"
              >
                View all in category &rarr;
              </button>
            )}
          </div>
          <div className="px-2 md:px-4 lg:px-4">
            {filteredProducts.length > 0 ? (
              <LazyProductGrid
                products={filteredProducts}
                gridClassName="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2 md:gap-4"
                showStockInfo={true}
                batchSize={10}
              />
            ) : (
              <div className="text-center py-12 md:py-16 text-neutral-500">
                <p className="text-lg md:text-xl mb-2">No products found</p>
                <p className="text-sm md:text-base">
                  Try selecting a different category
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Dynamic Home Sections - Render sections created by admin */}
        {homeData.homeSections && homeData.homeSections.length > 0 && (
          <>
            {homeData.homeSections.map((section: any) => {
              const columnCount = Number(section.columns) || 4;

              if (section.displayType === "products" && section.data && section.data.length > 0) {
                const gridClass = {
                  2: "grid-cols-2",
                  3: "grid-cols-2 md:grid-cols-3",
                  4: "grid-cols-2 md:grid-cols-4",
                  6: "grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6",
                  8: "grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
                }[columnCount] || "grid-cols-2 md:grid-cols-4";

                const isCompact = columnCount >= 4;
                const gapClass = columnCount >= 4 ? "gap-2 md:gap-3" : "gap-3 md:gap-4";

                return (
                  <div key={section.id} className="mt-6 mb-6 md:mt-8 md:mb-8">
                    {section.title && (
                      <h2 className="font-display text-lg md:text-2xl font-bold text-[var(--brand-green-deep,#14401F)] mb-3 md:mb-6 px-2 md:px-4 lg:px-4 tracking-tight capitalize">
                        {section.title}
                      </h2>
                    )}
                    <div className="px-2 md:px-4 lg:px-4">
                      <LazyProductGrid
                        products={section.data}
                        gridClassName={`grid ${gridClass} ${gapClass}`}
                        compact={isCompact}
                        showStockInfo={false}
                        batchSize={columnCount >= 6 ? 12 : 8}
                      />
                    </div>
                  </div>
                );
              }

              return (
                <CategoryTileSection
                  key={section.id}
                  title={section.title}
                  tiles={section.data || []}
                  columns={columnCount as 2 | 3 | 4 | 6 | 8}
                  showProductCount={false}
                />
              );
            })}
          </>
        )}

        {/* Shop by Store Section */}
        <ShopByStoreSection
          shops={homeData.shops || []}
          currentCity={location?.city}
        />

        {/* 6. Footer Banner (Configured from Admin Banner Setup) */}
        <div className="w-full px-2 md:px-4 lg:px-4 mt-6 mb-2">
          <BannerSlider position="Footer Banner" roundedClass="rounded-2xl md:rounded-2xl" />
        </div>

      </div>
    </div>
  );
}
