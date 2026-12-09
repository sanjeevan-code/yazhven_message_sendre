import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import {
  Compass,
  Settings,
  Menu,
  X,
  Radar,
  Send,
  FileText,
  LogIn,
  LogOut
} from "lucide-react";
import { cn } from "@/lib/utils";
import { WhatsAppLinkModal, type WhatsAppAccountStatus } from "@/components/WhatsAppLinkModal";
import {
  api,
  clearAuthSession,
  getStoredAuthUser,
  setAuthSession,
  type AuthUserSession
} from "@/lib/api";

const NAV_ITEMS = [
  { to: "/", label: "Find Businesses", icon: Compass, end: true },
  { to: "/send-messages", label: "Send Messages", icon: Send },
  { to: "/templates", label: "Templates", icon: FileText },
  { to: "/settings", label: "Settings", icon: Settings }
];

export function AppLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUserSession | null>(() => getStoredAuthUser());
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);
  const [waAccount, setWaAccount] = useState<WhatsAppAccountStatus | null>(null);
  const [waModalOpen, setWaModalOpen] = useState(false);

  async function refreshWaStatus(): Promise<boolean> {
    if (!authUser) {
      setWaAccount(null);
      return false;
    }
    if (waAccount?.id) {
      const res = await api.get(`/self-hosted-whatsapp/accounts/${waAccount.id}/status`);
      const acc = res.data?.account ?? res.data;
      if (acc?.id) {
        setWaAccount(acc);
        return true;
      }
    }
    const listRes = await api.get("/self-hosted-whatsapp/accounts");
    const first = listRes.data?.accounts?.[0] ?? null;
    setWaAccount(first);
    return true;
  }

  useEffect(() => {
    if (!authUser) {
      setWaAccount(null);
      return;
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let errorStreak = 0;

    async function poll() {
      if (cancelled) return;
      let shouldContinue = true;
      try {
        await refreshWaStatus();
        if (!cancelled) {
          errorStreak = 0;
        }
      } catch (err: unknown) {
        const status = (err as { response?: { status?: number } })?.response?.status;
        if (status === 401) {
          shouldContinue = false;
        } else {
          errorStreak += 1;
        }
      }

      if (!cancelled && shouldContinue) {
        const delayMs = Math.min(5000 * Math.pow(2, errorStreak), 30000);
        timerId = setTimeout(poll, delayMs);
      }
    }

    poll();
    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser, waAccount?.id]);

  useEffect(() => {
    const openWa = () => setWaModalOpen(true);
    window.addEventListener("leadflow:open-whatsapp-modal", openWa);
    return () => window.removeEventListener("leadflow:open-whatsapp-modal", openWa);
  }, []);

  useEffect(() => {
    const handler = () => {
      clearAuthSession();
      setAuthUser(null);
      setWaAccount(null);
      setShowLoginModal(true);
    };
    window.addEventListener("leadflow:auth-required", handler);
    return () => window.removeEventListener("leadflow:auth-required", handler);
  }, []);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoggingIn(true);
    setLoginError(null);
    try {
      const res = await api.post("/auth/login", {
        email: loginEmail.trim(),
        password: loginPassword
      });
      setAuthSession(res.data.token, res.data.user);
      setAuthUser(res.data.user);
      setShowLoginModal(false);
      setLoginPassword("");
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        "Invalid credentials";
      setLoginError(msg);
    } finally {
      setLoggingIn(false);
    }
  }

  function handleLogout() {
    clearAuthSession();
    setAuthUser(null);
  }

  return (
    <div className="min-h-screen bg-white text-slate-900 flex">
      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/20 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 w-64 border-r border-slate-200 bg-slate-50/70 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0",
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 bg-white">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-sky-500 text-white flex items-center justify-center">
              <Radar className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-semibold tracking-tight text-slate-900">LeadFlow</div>
              <div className="text-[11px] text-slate-500">Yazhven Technologies</div>
            </div>
          </div>
          <button
            type="button"
            className="lg:hidden p-1 text-slate-500 hover:text-slate-800"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  cn(
                    "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                    isActive
                      ? "bg-sky-50 text-sky-700 border border-sky-200/80"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  )
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 text-xs text-slate-500 space-y-2">
          {authUser ? (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium text-slate-800 truncate">{authUser.name}</p>
                <p className="text-[11px] text-sky-700 font-semibold">{authUser.role}</p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-slate-600 hover:text-slate-900"
              >
                <LogOut className="h-3 w-3" />
                Sign Out
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowLoginModal(true)}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded border border-sky-200 bg-sky-50 px-2.5 py-1.5 font-medium text-sky-800 hover:bg-sky-100"
            >
              <LogIn className="h-3.5 w-3.5" />
              Sign In
            </button>
          )}
          <button
            type="button"
            onClick={() => setWaModalOpen(true)}
            className={cn(
              "w-full flex items-center justify-between rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors",
              waAccount?.status === "CONNECTED"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                : waAccount?.status === "QR_PENDING"
                  ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                  : "border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100"
            )}
          >
            <span className="flex items-center gap-1.5">
              <span
                className={cn(
                  "h-2 w-2 rounded-full",
                  waAccount?.status === "CONNECTED"
                    ? "bg-emerald-500"
                    : waAccount?.status === "QR_PENDING"
                      ? "bg-amber-500"
                      : "bg-rose-500"
                )}
              />
              WhatsApp
            </span>
            <span>
              {waAccount?.status === "CONNECTED"
                ? "Connected"
                : waAccount?.status === "QR_PENDING"
                  ? "Connecting"
                  : "Not linked"}
            </span>
          </button>
          <div className="pt-1 border-t border-slate-200/70">
            <p className="font-medium text-slate-700">Public Data Sources</p>
            <p className="mt-0.5">OpenStreetMap, Overpass API &amp; CSV</p>
          </div>
        </div>
      </aside>

      <WhatsAppLinkModal
        open={waModalOpen}
        onClose={() => setWaModalOpen(false)}
        account={waAccount}
        onRefresh={refreshWaStatus}
      />

      {showLoginModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleLogin}
            className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-5 shadow-xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Sign In to LeadFlow</h2>
              <button
                type="button"
                onClick={() => setShowLoginModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="email"
              required
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              placeholder="Email (e.g. admin@leadflow.local)"
              className="h-9 w-full rounded-md border border-slate-200 px-3 text-sm"
            />
            <input
              type="password"
              required
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
              placeholder="Password"
              className="h-9 w-full rounded-md border border-slate-200 px-3 text-sm"
            />
            {loginError && <p className="text-xs text-rose-600">{loginError}</p>}
            <button
              type="submit"
              disabled={loggingIn}
              className="w-full h-9 rounded-md bg-sky-600 text-white text-sm font-medium hover:bg-sky-700 disabled:opacity-50"
            >
              {loggingIn ? "Signing in..." : "Sign In"}
            </button>
          </form>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 border-b border-slate-200 bg-white px-4 sm:px-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="lg:hidden p-2 rounded-md text-slate-600 hover:bg-slate-100"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="text-sm text-slate-500">
              Internal Business Discovery &amp; Lead Scoring Platform
            </span>
          </div>
          <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-full px-3 py-1">
            <span className="h-2 w-2 rounded-full bg-sky-500" />
            <span>MVP Foundation v0.1</span>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
