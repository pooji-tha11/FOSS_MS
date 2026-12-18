import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import AppShell from "../components/AppShell.jsx";
import { apiFetch } from "../utils/api.js";
import NotFoundPage from "./NotFoundPage.jsx";

const COLUMNS = [
  {
    key: "went_well",
    title: "What went well",
    badgeClass: "bg-foss-green-tint text-foss-green-hover border-foss-green/30",
  },
  {
    key: "to_improve",
    title: "What to improve",
    badgeClass: "bg-status-amber-tint text-status-amber border-status-amber/30",
  },
  {
    key: "action_item",
    title: "Action items",
    badgeClass: "bg-status-blue-tint text-status-blue border-status-blue/30",
  },
];

function getInitials(name = "") {
  return (
    name
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0].toUpperCase())
      .join("") || "?"
  );
}

export default function SprintRetroPage() {
  const { sprintId } = useParams();

  const [retro, setRetro] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [addingColumn, setAddingColumn] = useState(null);
  const [cardDraft, setCardDraft] = useState("");
  const [ownerIdDraft, setOwnerIdDraft] = useState("");

  const loadRetro = useCallback(async () => {
    setError("");
    try {
      const data = await apiFetch(`/api/v1/sprints/${sprintId}/retro`);
      setRetro(data);
      setNotFound(false);
    } catch (err) {
      if (err.status === 404) {
        setNotFound(true);
      } else {
        setError(err.message || "Could not load sprint retrospective.");
      }
    } finally {
      setLoading(false);
    }
  }, [sprintId]);

  useEffect(() => {
    setLoading(true);
    loadRetro();
  }, [loadRetro]);

  const handleAddCard = async (e, colKey) => {
    e.preventDefault();
    const trimmed = cardDraft.trim();
    if (!trimmed) return;
    setBusy(true);
    setError("");
    try {
      const data = await apiFetch(`/api/v1/sprints/${sprintId}/retro/cards`, {
        method: "POST",
        body: JSON.stringify({
          column_type: colKey,
          content: trimmed,
          owner_id: colKey === "action_item" && ownerIdDraft ? Number(ownerIdDraft) : null,
        }),
      });
      setRetro(data);
      setCardDraft("");
      setOwnerIdDraft("");
      setAddingColumn(null);
    } catch (err) {
      setError(err.message || "Could not add card.");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleVote = async (card) => {
    if (busy || retro?.is_finished || !retro?.capabilities?.can_participate_retro) return;
    setBusy(true);
    setError("");
    try {
      const method = card.user_voted ? "DELETE" : "POST";
      const data = await apiFetch(`/api/v1/sprints/retro/cards/${card.id}/vote`, {
        method,
      });
      setRetro(data);
    } catch (err) {
      setError(err.message || "Could not update vote.");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCard = async (cardId) => {
    if (busy || retro?.is_finished) return;
    setBusy(true);
    setError("");
    try {
      const data = await apiFetch(`/api/v1/sprints/retro/cards/${cardId}`, {
        method: "DELETE",
      });
      setRetro(data);
    } catch (err) {
      setError(err.message || "Could not delete card.");
    } finally {
      setBusy(false);
    }
  };

  const handleFinishRetro = async () => {
    if (busy || !retro?.capabilities?.can_finish_retro) return;
    setBusy(true);
    setError("");
    try {
      const data = await apiFetch(`/api/v1/sprints/${sprintId}/retro/finish`, {
        method: "POST",
      });
      setRetro(data);
      setAddingColumn(null);
    } catch (err) {
      setError(err.message || "Could not finish retrospective.");
    } finally {
      setBusy(false);
    }
  };

  if (notFound) return <NotFoundPage />;

  const sprint = retro?.sprint;
  const project = retro?.project;
  const caps = retro?.capabilities || {};
  const isFinished = Boolean(retro?.is_finished);
  const canParticipate = Boolean(caps.can_participate_retro) && !isFinished;

  return (
    <AppShell
      breadcrumb={sprint ? `Sprints / ${sprint.name} / Retrospective` : "Sprints / Retrospective"}
    >
      <div className="p-6 max-w-[1400px] mx-auto space-y-5">
        {loading && !retro ? (
          <div className="space-y-4 animate-pulse">
            <div className="h-24 rounded bg-skeleton-base" />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-80 rounded bg-skeleton-base" />
              ))}
            </div>
          </div>
        ) : sprint ? (
          <>
            {/* Header */}
            <div className="rounded-md border border-border-subtle bg-surface p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Link
                      to="/sprints"
                      className="inline-flex items-center gap-1 font-label text-label-sm text-muted-text hover:text-on-surface"
                    >
                      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                        arrow_back
                      </span>
                      Sprints
                    </Link>
                    <span className="text-border-subtle">/</span>
                    <Link
                      to={`/sprints/${sprint.id}`}
                      className="font-label text-label-sm text-foss-green-hover hover:underline"
                    >
                      Planning & Burn-down
                    </Link>
                    <span className="rounded-sm border border-border-subtle bg-page-bg px-2 py-0.5 font-mono text-mono-sm text-muted-text">
                      {sprint.public_id}
                    </span>
                  </div>
                  <h1 className="font-headline text-headline-lg text-on-surface">
                    {sprint.name} Retrospective
                  </h1>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  {isFinished ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-page-bg px-3 py-1 font-label text-label-sm text-muted-text">
                      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                        lock
                      </span>
                      Finished (Read-only)
                    </span>
                  ) : (
                    caps.can_participate_retro && (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-foss-green/30 bg-foss-green-tint px-3 py-1 font-label text-label-sm text-foss-green-hover">
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                          thumb_up
                        </span>
                        {retro.votes_remaining} {retro.votes_remaining === 1 ? "vote" : "votes"} left
                      </span>
                    )
                  )}

                  {!isFinished && caps.can_finish_retro && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleFinishRetro}
                      className="rounded bg-charcoal px-4 py-2 font-label text-label-sm font-semibold text-on-dark hover:opacity-90 disabled:opacity-50"
                    >
                      Finish retro
                    </button>
                  )}
                </div>
              </div>
            </div>

            {isFinished && (
              <div className="rounded-sm border border-border-subtle bg-page-bg px-4 py-3 text-body-sm text-muted-text">
                This retrospective has been finished{retro.retro_finished_by_name ? ` by ${retro.retro_finished_by_name}` : ""} and is now read-only. Adding cards and voting are disabled.
              </div>
            )}

            {error && (
              <div className="rounded-sm border border-status-red/30 bg-status-red-tint px-4 py-3 text-body-sm text-status-red">
                {error}
              </div>
            )}

            {/* 3 Retro Columns */}
            <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
              {COLUMNS.map((col) => {
                const colCards = (retro.cards || []).filter((c) => c.column_type === col.key);

                return (
                  <section
                    key={col.key}
                    aria-label={col.title}
                    className="flex flex-col rounded-md border border-border-subtle bg-page-bg p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <h2 className="font-title text-title-md text-on-surface">{col.title}</h2>
                        <span
                          className={`rounded-full border px-2 py-0.5 font-mono text-mono-sm ${col.badgeClass}`}
                        >
                          {colCards.length}
                        </span>
                      </div>

                      {canParticipate && addingColumn !== col.key && (
                        <button
                          type="button"
                          onClick={() => {
                            setAddingColumn(col.key);
                            setCardDraft("");
                            setOwnerIdDraft("");
                          }}
                          className="inline-flex items-center gap-1 rounded border border-border-subtle bg-surface px-2.5 py-1 font-label text-label-sm text-on-surface hover:border-foss-green"
                        >
                          <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                            add
                          </span>
                          Add card
                        </button>
                      )}
                    </div>

                    {addingColumn === col.key && canParticipate && (
                      <form
                        onSubmit={(e) => handleAddCard(e, col.key)}
                        className="rounded border border-foss-green bg-surface p-3 space-y-2.5"
                      >
                        <textarea
                          rows={3}
                          required
                          maxLength={1000}
                          value={cardDraft}
                          onChange={(e) => setCardDraft(e.target.value)}
                          placeholder={`Share feedback for "${col.title}"...`}
                          className="w-full rounded border border-border-subtle bg-page-bg px-3 py-2 text-body-sm text-on-surface focus:border-foss-green focus:outline-none"
                        />
                        {col.key === "action_item" && (
                          <select
                            aria-label="Action item owner"
                            value={ownerIdDraft}
                            onChange={(e) => setOwnerIdDraft(e.target.value)}
                            className="w-full rounded border border-border-subtle bg-surface px-2.5 py-1.5 text-body-sm text-on-surface focus:border-foss-green focus:outline-none"
                          >
                            <option value="">No owner assigned</option>
                            {(project?.members || []).map((m) => (
                              <option key={m.user_id} value={String(m.user_id)}>
                                Owner: {m.full_name}
                              </option>
                            ))}
                          </select>
                        )}
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setAddingColumn(null)}
                            className="rounded border border-border-subtle px-3 py-1 font-label text-label-sm text-muted-text hover:text-on-surface"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={busy || !cardDraft.trim()}
                            className="rounded bg-foss-green px-3 py-1 font-label text-label-sm font-semibold text-on-dark hover:bg-foss-green-hover disabled:opacity-50"
                          >
                            Post
                          </button>
                        </div>
                      </form>
                    )}

                    <div className="space-y-2.5 flex-1">
                      {colCards.length === 0 ? (
                        <div className="rounded border border-dashed border-border-subtle bg-surface/60 px-3 py-6 text-center text-body-sm text-muted-text">
                          No cards in {col.title}.
                        </div>
                      ) : (
                        colCards.map((card) => (
                          <article
                            key={card.id}
                            className="rounded border border-border-subtle bg-surface p-3.5 shadow-sm space-y-3"
                          >
                            <p className="text-body-md text-body-text whitespace-pre-wrap break-words">
                              {card.content}
                            </p>

                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-2.5">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  title={card.author_name}
                                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-page-bg border border-border-subtle font-label text-[10px] font-semibold text-on-surface"
                                >
                                  {getInitials(card.author_name)}
                                </span>
                                {card.owner_name && (
                                  <span className="truncate rounded-sm bg-page-bg px-2 py-0.5 text-[11px] text-muted-text">
                                    Owner: {card.owner_name}
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5">
                                {card.can_delete && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleDeleteCard(card.id)}
                                    aria-label="Delete retro card"
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-sm text-muted-text hover:bg-status-red-tint hover:text-status-red"
                                  >
                                    <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                                      delete
                                    </span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  disabled={busy || !canParticipate}
                                  onClick={() => handleToggleVote(card)}
                                  aria-pressed={card.user_voted}
                                  title={
                                    isFinished
                                      ? "Retro is finished"
                                      : card.user_voted
                                        ? "Remove your vote"
                                        : "Upvote card"
                                  }
                                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-mono-sm transition ${
                                    card.user_voted
                                      ? "border-foss-green bg-foss-green-tint text-foss-green-hover font-semibold"
                                      : "border-border-subtle bg-page-bg text-muted-text hover:border-foss-green hover:text-on-surface"
                                  } disabled:cursor-default`}
                                >
                                  <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                                    thumb_up
                                  </span>
                                  {card.votes_count}
                                </button>
                              </div>
                            </div>
                          </article>
                        ))
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
          </>
        ) : null}
      </div>
    </AppShell>
  );
}
