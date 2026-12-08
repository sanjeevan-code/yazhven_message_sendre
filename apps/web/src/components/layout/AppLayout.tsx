import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import {
  LayoutDashboard,
  Compass,
  Building2,
  Tags,
  History,
  Settings,
  Menu,
  X,
  Radar,
  Send,
  FileText,
  Image as ImageIcon,
  MessageSquare,
  Smartphone,
  LogIn,
  LogOut
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  api,
  clearAuthSession,
  getStoredAuthUser,
  setAuthSession,
  type AuthUserSession
} from "@/lib/api";

const NAV_ITEMS = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/discovery", label: "Lead Discovery", icon: Compass },
  { to: "/businesses", label: "All Businesses", icon: Building2 },
  { to: "/categories", label: "Business Categories", icon: Tags },
  { to: "/campaigns", label: "Campaigns", icon: Send },
  { to: "/templates", label: "Message Templates", icon: FileText },
  { to: "/media", label: "Media Library", icon: ImageIcon },
  { to: "/whatsapp-messaging", label: "WhatsApp Messaging", icon: Smartphone },
  { to: "/whatsapp-settings", label: "WhatsApp Cloud API", icon: MessageSquare },
  { to: "/history", label: "Search History", icon: History },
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

  useEffect(() => {
    const handler = () => setShowLoginModal(true);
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
          <div className="pt-1 border-t border-slate-200/70">
            <p className="font-medium text-slate-700">Public Data Sources</p>
            <p className="mt-0.5">OpenStreetMap, Overpass API &amp; CSV</p>
          </div>
        </div>
      </aside>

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
