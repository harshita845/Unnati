import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { login as adminLogin } from '../../../services/api/auth/adminAuthService';
import { useAuth } from '../../../context/AuthContext';
import { useAppContext } from '../../../context/AppContext';

export default function AdminLogin() {
  const navigate = useNavigate();
  const { login } = useAuth();
  const { config } = useAppContext();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const canSubmit = email.trim().length > 0 && password.length > 0 && !loading;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setLoading(true);
    setError("");

    try {
      const response = await adminLogin(email.trim(), password);
      if (response.success && response.data) {
        login(response.data.token, {
          ...response.data.user,
          userType: "Admin",
        });
        navigate("/admin");
      }
    } catch (err: any) {
      setError(
        err.response?.data?.message ||
          (err.code === 'ECONNABORTED' || err.message?.includes('Network Error')
            ? "Couldn't reach the server. Please try again."
            : "Login failed. Please try again.")
      );
    } finally {
      setLoading(false);
    }
  };

  const handleStaffLogin = () => {
    navigate("/admin/staff-login");
  };

  return (
    <div className="login-page-wrapper">
      <div className="login-card">
        {/* Back Button */}
        <button
          onClick={() => navigate(-1)}
          className="absolute top-4 left-4 z-50 w-8 h-8 sm:w-10 sm:h-10 rounded-full bg-white shadow-md flex items-center justify-center hover:bg-neutral-50 transition-colors"
          aria-label="Back"
        >
          <svg width="18" height="18" className="sm:w-5 sm:h-5" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M15 18L9 12L15 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        {/* Banner Image Section */}
        <div className="login-video-container">
          <img
            src="/assets/login/login_banner.png"
            alt="Admin Portal"
            className="login-video"
          />
          {/* Subtle decorative overlay on desktop */}
          <div className="hidden md:block absolute inset-0 bg-gradient-to-r from-transparent to-white/5 pointer-events-none" />
        </div>

        {/* Login Section */}
        <div className="login-section-container">
          <div className="w-full max-w-sm flex flex-col items-center">
            {/* Header / Logo */}
            <div className="flex flex-col items-center mb-6">
              <img
                src={config?.appLogo || "/assets/unnati_logo.png"}
                alt={config?.appName || "Ecommerce"}
                className="h-16 w-auto object-contain mb-2"
              />
              <h1 className="text-xl font-bold text-neutral-800">Admin Login</h1>
              <p className="text-neutral-500 text-xs mt-0.5">Access your admin dashboard</p>
            </div>

            {/* Login Form */}
            <div className="w-full space-y-3 px-4">
              <form onSubmit={handleLogin} className="space-y-3" noValidate>
                <div>
                  <label htmlFor="admin-email" className="block text-xs font-semibold text-neutral-600 mb-1.5">
                    Email
                  </label>
                  <input
                    id="admin-email"
                    type="email"
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Enter email"
                    className="w-full px-3 py-2 sm:py-2.5 text-sm bg-white text-black border border-neutral-300 rounded-lg placeholder:text-neutral-400 focus:outline-none focus:border-[var(--primary-color)] transition-colors"
                    disabled={loading}
                    autoFocus
                  />
                </div>

                <div>
                  <label htmlFor="admin-password" className="block text-xs font-semibold text-neutral-600 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="admin-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter password"
                      className="w-full px-3 py-2 sm:py-2.5 text-sm bg-white text-black border border-neutral-300 rounded-lg placeholder:text-neutral-400 focus:outline-none focus:border-[var(--primary-color)] transition-colors pr-14"
                      disabled={loading}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute inset-y-0 right-0 px-3 text-xs font-medium text-neutral-500 hover:text-neutral-800"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>

                {error && (
                  <div className="text-xs text-red-600 bg-red-50 p-2 rounded">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={!canSubmit}
                  className={`w-full py-2 sm:py-2.5 rounded-lg font-semibold text-sm transition-all active:scale-[0.98] ${canSubmit
                    ? 'bg-gradient-to-r from-[var(--primary-color)] to-[var(--primary-dark)] text-white hover:shadow-sm'
                    : 'bg-neutral-300 text-neutral-500 cursor-not-allowed'
                    }`}
                >
                  {loading ? 'Logging in...' : 'Login'}
                </button>
              </form>

              <button
                onClick={handleStaffLogin}
                className="w-full py-2 rounded-lg font-semibold text-xs bg-white border border-[var(--primary-color)]/40 text-[var(--primary-color)] hover:bg-[var(--primary-color)]/5 transition-colors"
              >
                Staff Login
              </button>
            </div>

            {/* Footer Text */}
            <p className="mt-4 text-[9px] sm:text-[10px] text-neutral-500 text-center max-w-sm leading-tight">
              By continuing, you agree to Ecommerce's Terms of Service and Privacy Policy
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
