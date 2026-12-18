import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import { apiFetch } from "../utils/api.js";

const FILTER_TABS = [
  { key: "all", label: "All" },
  { key: "unread", label: "Unread" },
  { key: "mentions", label: "Mentions" },
];

function categoryMeta(category) {
  switch (category) {
    case "task_assigned":
      return {
        icon: "task_alt",
        label: "Task assigned",
        badgeClass: "bg-foss-green-tint text-foss-green-hover",
      };
    case "mention":
      return {
        icon: "alternate_email",
        label: "Mention",
        badgeClass: "bg-status-blue-tint text-status-blue",
      };
    case "ticket_reply":
      return {
        icon: "confirmation_number",
        label: "Ticket update",
        badgeClass: "bg-status-amber-tint text-status-amber",
      };
    case "sprint_update":
      return {
        icon: "sprint",
        label: "Sprint update",
        badgeClass: "bg-page-bg text-on-surface border border-border-subtle",
      };
    default:
      return {
        icon: "notifications",
        label: "Notification",
        badgeClass: "bg-page-bg text-muted-text",
      };
  }
}

function formatTimestamp(isoString) {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export default function NotificationsPage() {
  const navigate = useNavigate();
  const [filterBy, setFilterBy] = useState("all");
  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState("");

  const loadNotifications = useCallback(async () => {
    setError("");
    try {
      const data = await apiFetch(
        `/api/v1/notifications?filter_by=${encodeURIComponent(filterBy)}&limit=100`
      );
      setItems(data.items || []);
      setUnreadCount(data.unread_count ?? 0);
    } catch (err) {
      setError(err.message || "Could not load notifications.");
    } finally {
      setLoading(false);
    }
  }, [filterBy]);

  useEffect(() => {
    setLoading(true);
    loadNotifications();
  }, [loadNotifications]);

  useEffect(() => {
    const onUpdated = () => {
      loadNotifications();
    };
    window.addEventListener("foss:notifications-updated", onUpdated);
    return () => window.removeEventListener("foss:notifications-updated", onUpdated);
  }, [loadNotifications]);

  const handleMarkRead = async (notificationId) => {
    setBusyId(notificationId);
    setError("");
    try {
      const data = await apiFetch(`/api/v1/notifications/${notificationId}/read`, {
        method: "POST",
      });
      setUnreadCount(data.unread_count ?? 0);
      setItems((prev) =>
        filterBy === "unread"
          ? prev.filter((item) => item.id !== notificationId)
          : prev.map((item) =>
              item.id === notificationId ? { ...item, is_read: true } : item
            )
      );
      window.dispatchEvent(new CustomEvent("foss:notifications-updated"));
    } catch (err) {
      setError(err.message || "Could not update notification.");
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenNotification = async (item) => {
    if (!item.is_read) {
      try {
        await apiFetch(`/api/v1/notifications/${item.id}/read`, {
          method: "POST",
        });
        window.dispatchEvent(new CustomEvent("foss:notifications-updated"));
      } catch {
        // Still allow navigation even if marking read encounters a transient error
      }
    }
    if (item.target_url) {
      navigate(item.target_url);
    } else {
      loadNotifications();
    }
  };

  const handleMarkAllRead = async () => {
    setMarkingAll(true);
    setError("");
    try {
      await apiFetch("/api/v1/notifications/read-all", { method: "POST" });
      setUnreadCount(0);
      setItems((prev) =>
        filterBy === "unread" ? [] : prev.map((item) => ({ ...item, is_read: true }))
      );
      window.dispatchEvent(new CustomEvent("foss:notifications-updated"));
    } catch (err) {
      setError(err.message || "Could not mark all notifications as read.");
    } finally {
      setMarkingAll(false);
    }
  };

  return (
    <AppShell breadcrumb="Notifications">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="font-headline text-headline-lg text-on-surface">
                Notifications
              </h1>
              {unreadCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-foss-green-tint text-foss-green-hover font-mono text-[11px]">
                  {unreadCount} unread
                </span>
              )}
            </div>
            <p className="font-body text-body-sm text-muted-text mt-1">
              Task assignments, ticket updates, mentions and sprint notifications you have access to.
            </p>
          </div>
          <button
            type="button"
            disabled={unreadCount === 0 || markingAll}
            onClick={handleMarkAllRead}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-sm border border-border-subtle bg-surface text-body-sm font-label text-on-surface hover:bg-page-bg disabled:opacity-50 disabled:cursor-not-allowed transition-colors duration-state-change"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              done_all
            </span>
            {markingAll ? "Marking..." : "Mark all as read"}
          </button>
        </div>

        <div className="flex items-center gap-2 border-b border-border-subtle">
          {FILTER_TABS.map((tab) => {
            const active = filterBy === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilterBy(tab.key)}
                className={`px-3.5 py-2.5 text-label-sm font-label border-b-2 transition-colors duration-state-change ${
                  active
                    ? "border-foss-green text-on-surface"
                    : "border-transparent text-muted-text hover:text-on-surface"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {error && (
          <div className="p-3 rounded-sm bg-status-red-tint border border-status-red/30 text-body-sm text-status-red">
            {error}
          </div>
        )}

        <div className="bg-surface border border-border-subtle rounded-md overflow-hidden">
          {loading ? (
            <div className="divide-y divide-border-subtle">
              {[1, 2, 3].map((row) => (
                <div key={row} className="p-4 flex items-center gap-3 animate-pulse">
                  <div className="w-9 h-9 rounded-full bg-skeleton-base shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 w-3/4 bg-skeleton-base rounded-sm" />
                    <div className="h-3 w-1/3 bg-skeleton-shimmer rounded-sm" />
                  </div>
                </div>
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="py-16 px-6 text-center">
              <div className="w-12 h-12 rounded-full bg-foss-green-tint text-foss-green mx-auto flex items-center justify-center mb-3">
                <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                  notifications_none
                </span>
              </div>
              <h2 className="font-headline text-title-md text-on-surface">
                You are all caught up
              </h2>
              <p className="font-body text-body-sm text-muted-text mt-1">
                {filterBy === "unread"
                  ? "No unread notifications right now."
                  : filterBy === "mentions"
                  ? "No @mentions to show yet."
                  : "Notifications for tasks, sprints, mentions and tickets will appear here."}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border-subtle">
              {items.map((item) => {
                const meta = categoryMeta(item.category);
                return (
                  <div
                    key={item.id}
                    onClick={() => handleOpenNotification(item)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        handleOpenNotification(item);
                      }
                    }}
                    className={`p-4 flex items-start gap-3.5 cursor-pointer transition-colors duration-state-change hover:bg-page-bg ${
                      item.is_read ? "bg-surface" : "bg-foss-green-tint/30"
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${meta.badgeClass}`}
                    >
                      <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                        {meta.icon}
                      </span>
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <p
                          className={`text-body-md ${
                            item.is_read
                              ? "text-body-text font-body"
                              : "text-on-surface font-medium"
                          }`}
                        >
                          {item.title}
                        </p>
                        <div className="flex items-center gap-2 shrink-0">
                          {!item.is_read && (
                            <span
                              className="w-2 h-2 rounded-full bg-foss-green"
                              title="Unread"
                            />
                          )}
                          <span className="font-mono text-[11px] text-muted-text whitespace-nowrap">
                            {formatTimestamp(item.created_at)}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-1.5">
                        <span className="font-label text-[11px] text-muted-text">
                          {meta.label}
                        </span>
                        {item.actor_name && (
                          <span className="font-body text-[12px] text-muted-text">
                            · by {item.actor_name}
                          </span>
                        )}
                      </div>
                    </div>

                    {!item.is_read && (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleMarkRead(item.id);
                        }}
                        className="shrink-0 px-2.5 py-1 rounded-sm border border-border-subtle bg-surface text-[12px] font-label text-body-text hover:bg-page-bg disabled:opacity-50"
                      >
                        {busyId === item.id ? "..." : "Mark as read"}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
