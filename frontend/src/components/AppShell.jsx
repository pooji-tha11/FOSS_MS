import { useCallback, useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";
import { apiFetch } from "../utils/api.js";
import BrandMark from "./BrandMark.jsx";
import CreateTaskModal from "./CreateTaskModal.jsx";

const MEMBER_NAV = [
  { to: "/dashboard", icon: "dashboard", label: "Dashboard" },
  { to: "/projects", icon: "folder_open", label: "Projects" },
  { to: "/my-tasks", icon: "check_circle", label: "My Tasks" },
  { to: "/sprints", icon: "sprint", label: "Sprints" },
  { to: "/tickets", icon: "confirmation_number", label: "Tickets" },
  { to: "/team", icon: "group", label: "Team Directory" },
  { to: "/notifications", icon: "notifications", label: "Notifications" },
  { to: "/profile", icon: "person", label: "Profile" },
  { to: "/help", icon: "help", label: "Help and Contact" },
];

const ADMIN_NAV = [
  { to: "/admin", icon: "monitoring", label: "Admin Dashboard", end: true },
  { to: "/admin/members", icon: "manage_accounts", label: "Members Management" },
  { to: "/admin/roles", icon: "admin_panel_settings", label: "Roles and Permissions" },
  { to: "/admin/projects", icon: "workspaces", label: "All Projects" },
  { to: "/admin/tickets", icon: "inbox", label: "All Tickets" },
  { to: "/admin/audit-log", icon: "history", label: "Audit Log" },
  { to: "/admin/settings", icon: "settings", label: "Settings" },
];

function getInitials(name = "") {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join("") || "FC";
}

export default function AppShell({ children, breadcrumb }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { projectId } = useParams();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 767px)").matches : false
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [recentNotifications, setRecentNotifications] = useState([]);
  const [searchInput, setSearchInput] = useState(() =>
    location.pathname === "/search"
      ? (new URLSearchParams(location.search).get("q") || "").slice(0, 100)
      : ""
  );

  const sidebarRef = useRef(null);
  const menuBtnRef = useRef(null);
  const closeMobileBtnRef = useRef(null);
  const wasMobileNavOpenRef = useRef(false);

  const isAdmin = user?.role === "club_admin";
  const initials = getInitials(user?.full_name);
  const effectiveCollapsed = isMobileViewport ? false : collapsed;

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const mq = window.matchMedia("(max-width: 767px)");
    const onChange = (e) => {
      setIsMobileViewport(e.matches);
      if (!e.matches) {
        setMobileNavOpen(false);
      }
    };
    setIsMobileViewport(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!isMobileViewport) return undefined;
    if (!mobileNavOpen) {
      if (wasMobileNavOpenRef.current) {
        wasMobileNavOpenRef.current = false;
        menuBtnRef.current?.focus();
      }
      return undefined;
    }

    wasMobileNavOpenRef.current = true;
    const container = sidebarRef.current;
    if (!container) return undefined;

    const getFocusable = () =>
      Array.from(
        container.querySelectorAll(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => {
        const style = window.getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden";
      });

    const initialTarget = closeMobileBtnRef.current || getFocusable()[0];
    if (initialTarget) {
      initialTarget.focus();
    }

    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMobileNavOpen(false);
        return;
      }
      if (e.key !== "Tab") return;

      const focusables = getFocusable();
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];

      if (e.shiftKey) {
        if (document.activeElement === first || !container.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last || !container.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mobileNavOpen, isMobileViewport]);

  useEffect(() => {
    if (location.pathname === "/search") {
      setSearchInput((new URLSearchParams(location.search).get("q") || "").slice(0, 100));
    }
  }, [location.pathname, location.search]);

  function handleGlobalSearchSubmit(e) {
    e.preventDefault();
    const cleaned = searchInput.trim().slice(0, 100);
    if (!cleaned) {
      navigate("/search");
      return;
    }
    navigate(`/search?q=${encodeURIComponent(cleaned)}`);
  }

  const loadNotifications = useCallback(async () => {
    if (!user) return;
    try {
      const data = await apiFetch("/api/v1/notifications?limit=8");
      setRecentNotifications(data.items || []);
      setUnreadCount(data.unread_count ?? 0);
    } catch {
      // Non-blocking topbar indicator
    }
  }, [user]);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications, location.pathname]);

  useEffect(() => {
    const handler = () => {
      loadNotifications();
    };
    window.addEventListener("foss:notifications-updated", handler);
    return () => window.removeEventListener("foss:notifications-updated", handler);
  }, [loadNotifications]);

  async function handleNotifClick(item) {
    setNotifOpen(false);
    if (!item.is_read) {
      try {
        await apiFetch(`/api/v1/notifications/${item.id}/read`, { method: "POST" });
        window.dispatchEvent(new CustomEvent("foss:notifications-updated"));
      } catch {
        // Ignore transient mark-read failure before navigation
      }
    }
    if (item.target_url) {
      navigate(item.target_url);
    }
  }

  async function handleMarkAllRead() {
    try {
      await apiFetch("/api/v1/notifications/read-all", { method: "POST" });
      window.dispatchEvent(new CustomEvent("foss:notifications-updated"));
    } catch {
      // Non-blocking
    }
  }

  async function handleLogout() {
    await logout();
    navigate("/login");
  }

  return (
    <div className="h-[100dvh] w-full flex overflow-hidden overscroll-none bg-page-bg">
      {/* Mobile Drawer Backdrop (< 768px) */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-near-black/50 md:hidden"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Permanent Desktop Sidebar (>= 768px) / Slide-out Drawer (< 768px) */}
      <aside
        ref={sidebarRef}
        role={isMobileViewport && mobileNavOpen ? "dialog" : undefined}
        aria-modal={isMobileViewport && mobileNavOpen ? "true" : undefined}
        aria-label={isMobileViewport && mobileNavOpen ? "Navigation menu" : "Primary sidebar"}
        className={`${
          mobileNavOpen
            ? "fixed inset-y-0 left-0 z-50 flex w-72 max-w-full h-[100dvh] shadow-2xl"
            : "hidden md:flex"
        } ${
          effectiveCollapsed ? "md:w-16" : "md:w-60"
        } md:relative md:z-auto md:h-full shrink-0 bg-near-black text-on-dark flex-col transition-[width] duration-state-change`}
      >
        <div
          className={`h-14 sm:h-16 ${
            effectiveCollapsed ? "px-0.5" : "px-4"
          } shrink-0 flex items-center justify-between border-b border-charcoal`}
        >
          <Link
            to="/dashboard"
            onClick={() => isMobileViewport && setMobileNavOpen(false)}
            className="flex items-center gap-2.5 overflow-hidden"
          >
            <BrandMark size={effectiveCollapsed ? 28 : 32} />
            {!effectiveCollapsed && (
              <span className="font-title text-title-md text-on-dark whitespace-nowrap">
                FOSS Club
              </span>
            )}
          </Link>
          <button
            ref={closeMobileBtnRef}
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation menu"
            className="md:hidden inline-flex items-center justify-center w-8 h-8 rounded-sm text-on-dark-muted hover:text-on-dark hover:bg-charcoal transition-colors duration-state-change"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              close
            </span>
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label="Collapse sidebar"
            className="hidden md:inline-flex items-center justify-center w-8 h-8 rounded-sm text-on-dark-muted hover:text-on-dark hover:bg-charcoal transition-colors duration-state-change"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              dock_to_right
            </span>
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain no-scrollbar px-2 py-3">
          <nav aria-label="Main navigation" className="flex flex-col gap-0.5">
            {MEMBER_NAV.map((item) =>
              item.soon ? (
                <span
                  key={item.to}
                  title={effectiveCollapsed ? item.label : "Coming in next step"}
                  className="flex items-center gap-3 px-3 py-1.5 rounded-sm border-l-2 border-transparent text-on-dark-muted/60 cursor-not-allowed"
                >
                  <span className="material-symbols-outlined text-[20px] shrink-0" aria-hidden="true">
                    {item.icon}
                  </span>
                  {!effectiveCollapsed && (
                    <span className="font-label text-label-lg whitespace-nowrap">{item.label}</span>
                  )}
                </span>
              ) : (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => isMobileViewport && setMobileNavOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-3 px-3 py-1.5 rounded-sm border-l-2 transition-colors duration-state-change ${
                      isActive
                        ? "border-foss-green bg-charcoal text-on-dark"
                        : "border-transparent text-on-dark-muted hover:text-on-dark hover:bg-charcoal"
                    }`
                  }
                >
                  <span className="material-symbols-outlined text-[20px] shrink-0" aria-hidden="true">
                    {item.icon}
                  </span>
                  {!effectiveCollapsed && (
                    <span className="font-label text-label-lg whitespace-nowrap">{item.label}</span>
                  )}
                </NavLink>
              )
            )}

            {isAdmin && (
              <>
                <div className="mt-3 mb-1 px-3">
                  {!effectiveCollapsed && (
                    <span className="font-label text-label-sm text-on-dark-muted uppercase tracking-wider">
                      Admin
                    </span>
                  )}
                </div>
                {ADMIN_NAV.map((item) =>
                  item.soon ? (
                    <span
                      key={item.to}
                      title={effectiveCollapsed ? item.label : "Coming in next step"}
                      className="flex items-center gap-3 px-3 py-1.5 rounded-sm border-l-2 border-transparent text-on-dark-muted/60 cursor-not-allowed"
                    >
                      <span className="material-symbols-outlined text-[20px] shrink-0" aria-hidden="true">
                        {item.icon}
                      </span>
                      {!effectiveCollapsed && (
                        <span className="font-label text-label-lg whitespace-nowrap">{item.label}</span>
                      )}
                    </span>
                  ) : (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={Boolean(item.end)}
                      onClick={() => isMobileViewport && setMobileNavOpen(false)}
                      className={({ isActive }) =>
                        `flex items-center gap-3 px-3 py-1.5 rounded-sm border-l-2 transition-colors duration-state-change ${
                          isActive
                            ? "border-foss-green bg-charcoal text-on-dark"
                            : "border-transparent text-on-dark-muted hover:text-on-dark hover:bg-charcoal"
                        }`
                      }
                    >
                      <span className="material-symbols-outlined text-[20px] shrink-0" aria-hidden="true">
                        {item.icon}
                      </span>
                      {!effectiveCollapsed && (
                        <span className="font-label text-label-lg whitespace-nowrap">{item.label}</span>
                      )}
                    </NavLink>
                  )
                )}
              </>
            )}
          </nav>
        </div>

        {/* Bottom User Card + Log out (elevated slightly above bottom edge) */}
        <div className="shrink-0 px-3 pt-2.5 pb-6 md:pb-8 border-t border-charcoal flex flex-col gap-1.5">
          <div className="flex items-center gap-2.5 px-2 py-1">
            <div className="w-8 h-8 rounded-full bg-foss-green text-on-dark flex items-center justify-center font-label text-label-sm shrink-0">
              {initials}
            </div>
            {!effectiveCollapsed && (
              <div className="min-w-0">
                <p className="font-label text-label-sm text-on-dark truncate">{user?.full_name}</p>
                <p className="font-body text-[11px] text-on-dark-muted truncate">
                  {user?.role_display_name}
                </p>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="flex items-center gap-3 px-3 py-1.5 rounded-sm text-on-dark-muted hover:text-on-dark hover:bg-charcoal transition-colors duration-state-change w-full text-left"
          >
            <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">
              logout
            </span>
            {!effectiveCollapsed && <span className="font-label text-label-sm">Log out</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 min-h-0 h-full w-full flex flex-col">
        {/* White Topbar */}
        <header className="h-14 sm:h-16 bg-surface border-b border-border-subtle px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4 shrink-0 w-full min-w-0">
          <div className="flex items-center gap-2 sm:gap-4 flex-1 min-w-0 max-w-xl">
            <button
              ref={menuBtnRef}
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileNavOpen}
              className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-sm text-on-surface hover:bg-page-bg shrink-0"
            >
              <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
                menu
              </span>
            </button>
            <form onSubmit={handleGlobalSearchSubmit} className="relative flex-1 min-w-0 max-w-sm">
              <span
                className="material-symbols-outlined text-[18px] text-muted-text absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              >
                search
              </span>
              <input
                type="search"
                aria-label="Global search"
                maxLength={100}
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search tasks, sprints, tickets..."
                className="w-full min-w-0 pl-8 sm:pl-9 pr-2.5 sm:pr-3 py-1.5 rounded-sm bg-page-bg border border-border-subtle text-body-sm text-on-surface placeholder:text-muted-text focus:outline-none focus:border-foss-green"
              />
            </form>
            {breadcrumb && (
              <span className="hidden lg:inline-block font-label text-label-sm text-muted-text truncate">
                {breadcrumb}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            {isAdmin && (
              <span className="hidden md:inline-flex items-center px-2.5 py-0.5 rounded-full bg-foss-green-tint text-near-black font-label text-label-sm">
                Club Admin
              </span>
            )}

            <div className="relative">
              <button
                type="button"
                aria-label="Create"
                onClick={() => {
                  setNotifOpen(false);
                  setUserMenuOpen(false);
                  setCreateOpen((o) => !o);
                }}
                className="inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-sm bg-foss-green text-on-dark hover:bg-foss-green-hover transition-colors duration-state-change"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  add
                </span>
                <span className="hidden sm:inline font-label text-label-sm">Create</span>
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  expand_more
                </span>
              </button>
              {createOpen && (
                <div className="absolute right-0 mt-1.5 w-48 bg-surface border border-border-subtle rounded shadow-md py-1 z-30">
                  <button
                    type="button"
                    onClick={() => {
                      setCreateOpen(false);
                      setTaskModalOpen(true);
                    }}
                    className="w-full px-3 py-2 text-left text-body-sm text-on-surface hover:bg-page-bg flex items-center gap-2"
                  >
                    <span className="material-symbols-outlined text-[16px]">task_alt</span>
                    New Task
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreateOpen(false);
                      navigate("/tickets/new");
                    }}
                    className="w-full px-3 py-2 text-left text-body-sm text-on-surface hover:bg-page-bg flex items-center gap-2"
                  >
                    <span className="material-symbols-outlined text-[16px]">confirmation_number</span>
                    New Ticket
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setCreateOpen(false);
                        navigate("/admin/projects/new");
                      }}
                      className="w-full px-3 py-2 text-left text-body-sm text-on-surface hover:bg-page-bg flex items-center gap-2"
                    >
                      <span className="material-symbols-outlined text-[16px]">create_new_folder</span>
                      New Project
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="relative">
              <button
                type="button"
                aria-label="Notifications"
                onClick={() => {
                  setCreateOpen(false);
                  setUserMenuOpen(false);
                  setNotifOpen((prev) => {
                    const next = !prev;
                    if (next) loadNotifications();
                    return next;
                  });
                }}
                className="relative inline-flex items-center justify-center w-9 h-9 rounded-sm text-body-text hover:bg-page-bg"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  notifications
                </span>
                {unreadCount > 0 && (
                  <span className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full bg-foss-green text-on-dark text-[10px] font-mono flex items-center justify-center">
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="fixed inset-x-4 top-14 sm:inset-x-auto sm:top-auto sm:absolute sm:right-0 sm:mt-1.5 sm:w-[360px] sm:max-w-none bg-surface border border-border-subtle rounded shadow-md z-30 overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-border-subtle flex items-center justify-between">
                    <span className="font-label text-label-sm text-on-surface">
                      Notifications
                    </span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={handleMarkAllRead}
                        className="font-label text-[11px] text-foss-green-hover hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>

                  {recentNotifications.length === 0 ? (
                    <div className="px-4 py-6 text-center text-body-sm text-muted-text">
                      You are all caught up
                    </div>
                  ) : (
                    <div className="max-h-80 overflow-y-auto overscroll-contain divide-y divide-border-subtle">
                      {recentNotifications.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleNotifClick(item)}
                          className={`w-full px-3.5 py-2.5 text-left hover:bg-page-bg flex items-start gap-2.5 transition-colors duration-state-change ${
                            item.is_read ? "bg-surface" : "bg-foss-green-tint/30"
                          }`}
                        >
                          <span
                            className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                              item.is_read ? "bg-transparent" : "bg-foss-green"
                            }`}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="font-body text-[12px] text-on-surface line-clamp-2">
                              {item.title}
                            </p>
                            {item.actor_name && (
                              <p className="font-body text-[11px] text-muted-text mt-0.5 truncate">
                                {item.actor_name}
                              </p>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="px-3.5 py-2 border-t border-border-subtle bg-page-bg text-center">
                    <Link
                      to="/notifications"
                      onClick={() => setNotifOpen(false)}
                      className="font-label text-[12px] text-foss-green-hover hover:underline"
                    >
                      View all notifications
                    </Link>
                  </div>
                </div>
              )}
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setCreateOpen(false);
                  setNotifOpen(false);
                  setUserMenuOpen((o) => !o);
                }}
                aria-label="User menu"
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-sm hover:bg-page-bg"
              >
                <div className="w-7 h-7 rounded-full bg-near-black text-on-dark flex items-center justify-center font-label text-[11px]">
                  {initials}
                </div>
                <span className="material-symbols-outlined text-[16px] text-muted-text" aria-hidden="true">
                  expand_more
                </span>
              </button>
              {userMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-48 bg-surface border border-border-subtle rounded shadow-md py-1 z-30">
                  <div className="px-3 py-2 border-b border-border-subtle">
                    <p className="font-label text-label-sm text-on-surface truncate">
                      {user?.full_name}
                    </p>
                    <p className="font-body text-[12px] text-muted-text truncate">{user?.email}</p>
                  </div>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full px-3 py-2 text-left text-body-sm text-status-red hover:bg-status-red-tint flex items-center gap-2"
                  >
                    <span className="material-symbols-outlined text-[16px]">logout</span>
                    Log out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 min-w-0 min-h-0 w-full overflow-y-auto overscroll-contain p-4 sm:p-6">
          <div className="max-w-7xl w-full mx-auto flex flex-col gap-5 sm:gap-6">
            {children}
          </div>
        </main>
      </div>

      <CreateTaskModal
        isOpen={taskModalOpen}
        defaultProjectId={projectId}
        onClose={() => setTaskModalOpen(false)}
      />
    </div>
  );
}
