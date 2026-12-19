import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { detectModuleFromPath, getModuleAuthToken, getModuleUserData } from "../../../utils/moduleAuth";
import { getStoredStaffList, normalizeStaffMember, setStaffSession, setStoredStaffList, StaffModule } from "../../../utils/staffSession";
import { useAuth } from "../../../context/AuthContext";
import { useAppContext } from "../../../context/AppContext";
import { getStaff as apiGetStaff } from "../../../services/api/admin/adminStaffService";

export default function StaffLogin() {
  const navigate = useNavigate();
  const { login, logout } = useAuth();
  const { config } = useAppContext();
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const moduleType = useMemo(
    () => (detectModuleFromPath() === "seller" ? "seller" : "admin") as StaffModule,
    []
  );

  const handleLogin = async () => {
    if (phone.length !== 10) {
      setError("Phone number must be 10 digits.");
      return;
    }

    setLoading(true);
    setError("");
    // The store's own login is put back only to look up the staff: undone if the number is not staff
    let restoredLogin = false;
    try {
      const moduleToken = getModuleAuthToken(moduleType);
      const moduleUser = getModuleUserData(moduleType);
      if (!moduleToken || !moduleUser) {
        const backupToken = localStorage.getItem(`${moduleType}_staff_base_token`);
        const backupUserRaw = localStorage.getItem(`${moduleType}_staff_base_user`);

        if (backupToken && backupUserRaw) {
          try {
            login(backupToken, JSON.parse(backupUserRaw));
            restoredLogin = true;
          } catch {
            setError(`Please login once using ${moduleType} account, then try staff login.`);
            return;
          }
        } else {
          setError(`Please login once using ${moduleType} account on this browser before staff login.`);
          return;
        }
      }

      let staffList = getStoredStaffList(moduleType);
      try {
        const response = await apiGetStaff();
        if (response.success && Array.isArray(response.data)) {
          staffList = response.data.map((item: any) =>
            normalizeStaffMember({
              id: item._id || item.id,
              name: item.name,
              phone: item.phone,
              role: item.role,
              commission: item.commission ?? 0,
              permissions: item.permissions,
            })
          );
          setStoredStaffList(moduleType, staffList);
        }
      } catch {
        // Keep existing behavior as fallback if API is temporarily unavailable.
      }

      const matchedStaff = staffList.find((staff) => staff.phone === phone);
      if (!matchedStaff) {
        if (restoredLogin) logout();
        setError("No staff found with this phone number.");
        return;
      }

      setStaffSession(moduleType, matchedStaff);
      navigate(`/${moduleType}/pos/orders`, { replace: true });
    } finally {
      setLoading(false);
    }
  };

  const canSubmit = phone.length === 10 && !loading;
  const appLabel = moduleType === "admin" ? "Admin" : "Seller";

  // Same layout and colours as the Unnati admin / seller login pages
  return (
    <div className="login-page-wrapper">
      <div className="login-card">
        <button
          onClick={() => navigate(`/${moduleType}/login`)}
          className="absolute top-4 left-4 z-50 w-8 h-8 sm:w-10 sm:h-10 rounded-full bg-white shadow-md flex items-center justify-center hover:bg-neutral-50 transition-colors"
          aria-label="Back"
        >
          <svg width="18" height="18" className="sm:w-5 sm:h-5" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M15 18L9 12L15 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        <div className="login-video-container">
          <img src="/assets/login/login_banner.png" alt="Staff Portal" className="login-video" />
          <div className="hidden md:block absolute inset-0 bg-gradient-to-r from-transparent to-white/5 pointer-events-none" />
        </div>

        <div className="login-section-container">
          <div className="w-full max-w-sm flex flex-col items-center">
            <div className="flex flex-col items-center mb-6">
              <img
                src={config?.appLogo || "/assets/unnati_logo.png"}
                alt={config?.appName || "Unnati"}
                className="h-16 w-auto object-contain mb-2"
              />
              <h1 className="text-xl font-bold text-neutral-800">Staff Login</h1>
              <p className="text-neutral-500 text-xs mt-0.5">Login with your staff phone number to use POS</p>
            </div>

            <form
              className="w-full space-y-3 px-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (canSubmit) handleLogin();
              }}
            >
              <div>
                <label htmlFor="staff-phone" className="block text-xs font-semibold text-neutral-600 mb-1.5">
                  Phone Number
                </label>
                <div className="flex items-center bg-white border border-neutral-300 rounded-lg overflow-hidden focus-within:border-[var(--primary-color)] transition-colors">
                  <div className="px-3 py-2 sm:py-2.5 text-sm font-medium text-neutral-400 border-r border-neutral-300 bg-white">
                    +91
                  </div>
                  <input
                    id="staff-phone"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                    placeholder="Enter mobile number"
                    className="flex-1 px-3 py-2 sm:py-2.5 text-sm placeholder:text-neutral-400 focus:outline-none bg-white text-black"
                    maxLength={10}
                    disabled={loading}
                    autoFocus
                  />
                </div>
              </div>

              {error && <div className="text-xs text-red-600 bg-red-50 p-2 rounded">{error}</div>}

              <button
                type="submit"
                disabled={!canSubmit}
                className={`w-full py-2 sm:py-2.5 rounded-lg font-semibold text-sm transition-all active:scale-[0.98] ${
                  canSubmit
                    ? "bg-gradient-to-r from-[var(--primary-color)] to-[var(--primary-dark)] text-white hover:shadow-sm"
                    : "bg-neutral-300 text-neutral-500 cursor-not-allowed"
                }`}
              >
                {loading ? "Please wait..." : "Login as Staff"}
              </button>

              <button
                type="button"
                onClick={() => navigate(`/${moduleType}/login`)}
                className="w-full py-2 rounded-lg font-semibold text-xs bg-white border border-[var(--primary-color)]/40 text-[var(--primary-color)] hover:bg-[var(--primary-color)]/5 transition-colors"
              >
                Back to {appLabel} Login
              </button>
            </form>

            <p className="mt-4 text-[9px] sm:text-[10px] text-neutral-500 text-center max-w-sm leading-tight">
              Staff accounts are created by the {appLabel.toLowerCase()} under Manage Staff
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
