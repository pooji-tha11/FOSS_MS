import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import { apiFetch } from "../utils/api.js";

const TABS = [
  { key: "all", label: "All" },
  { key: "tasks", label: "Tasks" },
  { key: "projects", label: "Projects" },
  { key: "tickets", label: "Tickets" },
  { key: "people", label: "People" },
];

const MAX_QUERY_LEN = 100;

function typeIcon(type) {
  switch (type) {
    case "task":
      return { icon: "task_alt", label: "Task", badge: "bg-foss-green-tint text-foss-green-hover" };
    case "project":
      return { icon: "folder_open", label: "Project", badge: "bg-status-blue-tint text-status-blue" };
    case "ticket":
      return { icon: "confirmation_number", label: "Ticket", badge: "bg-status-amber-tint text-status-amber" };
    case "person":
      return { icon: "person", label: "Person", badge: "bg-page-bg text-on-surface border border-border-subtle" };
    default:
      return { icon: "search", label: "Result", badge: "bg-page-bg text-muted-text" };
  }
}

function HighlightedText({ segments, fallback }) {
  if (!Array.isArray(segments) || segments.length === 0) {
    return <>{fallback}</>;
  }
  return (
    <>
      {segments.map((seg, idx) =>
        seg.match ? (
          <mark
            key={idx}
            className="bg-foss-green-tint text-on-surface px-0.5 rounded-sm font-medium"
          >
            {seg.text}
          </mark>
        ) : (
          <span key={idx}>{seg.text}</span>
        )
      )}
    </>
  );
}

export default function GlobalSearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQ = (searchParams.get("q") || "").slice(0, MAX_QUERY_LEN);
  const activeTab = TABS.some((t) => t.key === searchParams.get("tab"))
    ? searchParams.get("tab")
    : "all";

  const [inputValue, setInputValue] = useState(initialQ);
  const [results, setResults] = useState([]);
  const [counts, setCounts] = useState({ all: 0, tasks: 0, projects: 0, tickets: 0, people: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [truncated, setTruncated] = useState(false);

  const queryParam = (searchParams.get("q") || "").trim();

  useEffect(() => {
    setInputValue((searchParams.get("q") || "").slice(0, MAX_QUERY_LEN));
  }, [searchParams]);

  const runSearch = useCallback(async () => {
    if (!queryParam) {
      setResults([]);
      setCounts({ all: 0, tasks: 0, projects: 0, tickets: 0, people: 0 });
      setTruncated(false);
      setError("");
      setLoading(false);
      return;
    }
    if (queryParam.length > MAX_QUERY_LEN) {
      setError(`Search query cannot exceed ${MAX_QUERY_LEN} characters.`);
      setResults([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const data = await apiFetch(
        `/api/v1/search?q=${encodeURIComponent(queryParam)}&tab=${encodeURIComponent(activeTab)}`
      );
      setResults(data.items || []);
      setCounts(data.counts || { all: 0, tasks: 0, projects: 0, tickets: 0, people: 0 });
      setTruncated(Boolean(data.truncated));
    } catch (err) {
      setError(err.message || "Could not complete search.");
    } finally {
      setLoading(false);
    }
  }, [queryParam, activeTab]);

  useEffect(() => {
    runSearch();
  }, [runSearch]);

  const handleSubmit = (e) => {
    e.preventDefault();
    const cleaned = inputValue.trim().slice(0, MAX_QUERY_LEN);
    const next = new URLSearchParams();
    if (cleaned) next.set("q", cleaned);
    if (activeTab !== "all") next.set("tab", activeTab);
    setSearchParams(next);
  };

  const handleTabChange = (tabKey) => {
    const next = new URLSearchParams();
    if (queryParam) next.set("q", queryParam.slice(0, MAX_QUERY_LEN));
    if (tabKey !== "all") next.set("tab", tabKey);
    setSearchParams(next);
  };

  return (
    <AppShell breadcrumb="Search">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="space-y-3">
          <h1 className="font-headline text-headline-lg text-on-surface">Global Search</h1>
          <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <span
                className="material-symbols-outlined text-[18px] text-muted-text absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              >
                search
              </span>
              <input
                type="search"
                value={inputValue}
                maxLength={MAX_QUERY_LEN}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder="Search tasks, projects, tickets, or people..."
                className="w-full h-10 pl-9 pr-3 rounded-sm border border-border-subtle bg-surface text-body-md text-on-surface placeholder:text-muted-text focus:outline-none focus:border-foss-green"
              />
            </div>
            <button
              type="submit"
              className="h-10 px-4 rounded-sm bg-foss-green hover:bg-foss-green-hover text-on-dark font-label text-label-sm transition-colors duration-state-change shrink-0"
            >
              Search
            </button>
          </form>
        </div>

        <div className="flex items-center justify-between border-b border-border-subtle gap-4">
          <div className="flex items-center gap-1 overflow-x-auto overscroll-x-contain">
            {TABS.map((tab) => {
              const isActive = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => handleTabChange(tab.key)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-label-sm font-label border-b-2 whitespace-nowrap transition-colors duration-state-change ${
                    isActive
                      ? "border-foss-green text-on-surface"
                      : "border-transparent text-muted-text hover:text-on-surface"
                  }`}
                >
                  <span>{tab.label}</span>
                  {queryParam && (
                    <span className="px-1.5 py-0.5 rounded-full bg-page-bg font-mono text-[11px] text-muted-text">
                      {counts[tab.key] ?? 0}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {queryParam && (
            <span className="hidden sm:inline font-mono text-[12px] text-muted-text shrink-0">
              {counts[activeTab] ?? results.length} result
              {(counts[activeTab] ?? results.length) === 1 ? "" : "s"}
            </span>
          )}
        </div>

        {error && (
          <div className="p-3 rounded-sm bg-status-red-tint border border-status-red/30 text-body-sm text-status-red">
            {error}
          </div>
        )}

        {!queryParam ? (
          <div className="bg-surface border border-border-subtle rounded-md py-16 px-6 text-center">
            <span
              className="material-symbols-outlined text-[36px] text-muted-text"
              aria-hidden="true"
            >
              manage_search
            </span>
            <h2 className="font-headline text-title-md text-on-surface mt-2">
              Search across the portal
            </h2>
            <p className="font-body text-body-sm text-muted-text mt-1">
              Enter keywords above to search accessible tasks, projects, tickets, and active club members.
            </p>
          </div>
        ) : loading ? (
          <div className="bg-surface border border-border-subtle rounded-md divide-y divide-border-subtle">
            {[1, 2, 3].map((row) => (
              <div key={row} className="p-4 space-y-2 animate-pulse">
                <div className="h-4 w-2/3 bg-skeleton-base rounded-sm" />
                <div className="h-3 w-full bg-skeleton-shimmer rounded-sm" />
              </div>
            ))}
          </div>
        ) : results.length === 0 ? (
          <div className="bg-surface border border-border-subtle rounded-md py-16 px-6 text-center">
            <span
              className="material-symbols-outlined text-[36px] text-muted-text"
              aria-hidden="true"
            >
              search_off
            </span>
            <h2 className="font-headline text-title-md text-on-surface mt-2">
              No matches, try fewer words
            </h2>
            <p className="font-body text-body-sm text-muted-text mt-1">
              Check spelling or switch to the All tab to widen your search.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {truncated && (
              <p className="font-body text-[12px] text-muted-text">
                Showing top results. Narrow your query or switch tabs for more specific matches.
              </p>
            )}
            <div className="bg-surface border border-border-subtle rounded-md divide-y divide-border-subtle overflow-hidden">
              {results.map((item) => {
                const meta = typeIcon(item.type);
                return (
                  <Link
                    key={`${item.type}-${item.id}`}
                    to={item.target_url}
                    className="p-4 flex items-start gap-3.5 hover:bg-page-bg transition-colors duration-state-change"
                  >
                    <div
                      className={`w-9 h-9 rounded-sm flex items-center justify-center shrink-0 ${meta.badge}`}
                    >
                      <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                        {meta.icon}
                      </span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-title text-title-md text-on-surface">
                          <HighlightedText segments={item.title_segments} fallback={item.title} />
                        </h3>
                        <span className="font-mono text-[11px] px-2 py-0.5 rounded-full bg-page-bg border border-border-subtle text-muted-text">
                          {meta.label}
                        </span>
                      </div>
                      {item.snippet && (
                        <p className="font-body text-body-sm text-body-text mt-1 line-clamp-2">
                          <HighlightedText segments={item.snippet_segments} fallback={item.snippet} />
                        </p>
                      )}
                      {item.meta && (
                        <p className="font-label text-[12px] text-muted-text mt-1.5">
                          {item.meta}
                        </p>
                      )}
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
