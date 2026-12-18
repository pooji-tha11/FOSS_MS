"""Global Search endpoint strictly enforcing module access, ticket privacy, XSS escaping, and caps."""

import html
import re
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import exists, func, or_, select
from sqlalchemy.orm import Session as DbSession, joinedload

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.models import (
    Project,
    ProjectMember,
    Role,
    RolePermission,
    Task,
    Ticket,
    TicketMessage,
    User,
    UserSkill,
)
from app.services.notifications import (
    RESTRICTED_TICKET_TYPES,
    user_can_access_project,
    user_can_access_task,
    user_can_access_ticket,
)

router = APIRouter(prefix="/api/v1/search", tags=["search"])

MAX_QUERY_LENGTH = 100
MAX_RESULTS_PER_TAB = 20
MAX_ALL_RESULTS = 50


def _has_view_permission(db: DbSession, user: User, resource: str) -> bool:
    perm = db.scalar(
        select(RolePermission).where(
            RolePermission.role_id == user.role_id,
            RolePermission.resource == resource,
        )
    )
    if perm is None:
        return True
    return bool(perm.can_view)


def _snippet_around_match(raw_text: str, query: str, max_len: int = 160) -> str:
    text = re.sub(r"\s+", " ", (raw_text or "").strip())
    if not text:
        return ""
    if len(text) <= max_len:
        return text
    if not query:
        return text[: max_len - 3].rstrip() + "..."

    idx = text.lower().find(query.lower())
    if idx == -1:
        return text[: max_len - 3].rstrip() + "..."

    half = max(20, (max_len - len(query)) // 2)
    start = max(0, idx - half)
    end = min(len(text), start + max_len)
    if end - start < max_len and start > 0:
        start = max(0, end - max_len)

    prefix = "..." if start > 0 else ""
    suffix = "..." if end < len(text) else ""
    return f"{prefix}{text[start:end].strip()}{suffix}"


def _build_highlight(text: str, query: str, max_len: Optional[int] = None) -> tuple[list[dict], str]:
    """Return declarative text/match segments plus HTML-escaped <mark> markup."""
    source = _snippet_around_match(text, query, max_len) if max_len else (text or "")
    if not source:
        return [], ""

    q_clean = (query or "").strip()
    if not q_clean:
        escaped = html.escape(source, quote=True)
        return [{"text": source, "match": False}], escaped

    pattern = re.compile(f"({re.escape(q_clean)})", re.IGNORECASE)
    parts = pattern.split(source)
    segments: list[dict] = []
    html_parts: list[str] = []

    for idx, part in enumerate(parts):
        if not part:
            continue
        is_match = idx % 2 == 1
        segments.append({"text": part, "match": is_match})
        safe_part = html.escape(part, quote=True)
        if is_match:
            html_parts.append(f"<mark>{safe_part}</mark>")
        else:
            html_parts.append(safe_part)

    return segments, "".join(html_parts)


@router.get("")
def global_search(
    q: str = "",
    tab: Literal["all", "tasks", "projects", "tickets", "people"] = "all",
    limit: int = Query(default=MAX_RESULTS_PER_TAB, ge=1, le=MAX_RESULTS_PER_TAB),
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Search across Tasks, Projects, Tickets, and People enforcing strict visibility and escaping."""
    q_clean = (q or "").strip()
    if len(q_clean) > MAX_QUERY_LENGTH:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Search query cannot exceed {MAX_QUERY_LENGTH} characters.",
        )

    safe_limit = max(1, min(limit, MAX_RESULTS_PER_TAB))
    if not q_clean:
        return {
            "query": "",
            "tab": tab,
            "counts": {"all": 0, "tasks": 0, "projects": 0, "tickets": 0, "people": 0},
            "items": [],
            "truncated": False,
        }

    pattern = f"%{q_clean.lower()}%"
    is_admin = bool(user.role and user.role.name == "club_admin")

    # 1. Projects (scoped strictly by project access rules + projects:view)
    project_results: list[dict] = []
    if _has_view_permission(db, user, "projects"):
        proj_stmt = select(Project).options(joinedload(Project.members)).where(
            or_(
                func.lower(Project.key).like(pattern),
                func.lower(Project.name).like(pattern),
                func.lower(func.coalesce(Project.description, "")).like(pattern),
            )
        )
        if not is_admin:
            member_proj_ids = select(ProjectMember.project_id).where(ProjectMember.user_id == user.id)
            proj_stmt = proj_stmt.where(
                Project.status != "draft",
                or_(Project.visibility == "club_wide", Project.id.in_(member_proj_ids)),
            )
        raw_projects = (
            db.scalars(proj_stmt.order_by(Project.updated_at.desc(), Project.id.desc()))
            .unique()
            .all()
        )
        for proj in raw_projects:
            if not user_can_access_project(proj, user):
                continue
            title_text = f"{proj.key} · {proj.name}"
            title_segs, title_html = _build_highlight(title_text, q_clean)
            snip_segs, snip_html = _build_highlight(proj.description or "", q_clean, max_len=160)
            project_results.append(
                {
                    "type": "project",
                    "id": proj.id,
                    "title": title_text,
                    "title_segments": title_segs,
                    "highlighted_title": title_html,
                    "snippet": _snippet_around_match(proj.description or "", q_clean, 160),
                    "snippet_segments": snip_segs,
                    "highlighted_snippet": snip_html,
                    "meta": f"{proj.visibility.replace('_', ' ').title()} · {proj.status.title()}",
                    "target_url": f"/projects/{proj.id}",
                }
            )
            if len(project_results) >= MAX_RESULTS_PER_TAB:
                break

    # 2. Tasks (scoped strictly by parent project access + tasks:view)
    task_results: list[dict] = []
    if _has_view_permission(db, user, "tasks"):
        task_stmt = (
            select(Task)
            .join(Project, Task.project_id == Project.id)
            .options(joinedload(Task.project).joinedload(Project.members))
            .where(
                or_(
                    func.lower(Task.task_key).like(pattern),
                    func.lower(Task.title).like(pattern),
                    func.lower(func.coalesce(Task.description_md, "")).like(pattern),
                )
            )
        )
        if not is_admin:
            member_proj_ids = select(ProjectMember.project_id).where(ProjectMember.user_id == user.id)
            task_stmt = task_stmt.where(
                Project.status != "draft",
                or_(Project.visibility == "club_wide", Project.id.in_(member_proj_ids)),
            )
        raw_tasks = (
            db.scalars(task_stmt.order_by(Task.updated_at.desc(), Task.id.desc()))
            .unique()
            .all()
        )
        for task in raw_tasks:
            if task.project is None or not user_can_access_task(db, task, task.project, user):
                continue
            title_text = f"{task.task_key} · {task.title}"
            title_segs, title_html = _build_highlight(title_text, q_clean)
            snip_segs, snip_html = _build_highlight(task.description_md or "", q_clean, max_len=160)
            task_results.append(
                {
                    "type": "task",
                    "id": task.id,
                    "title": title_text,
                    "title_segments": title_segs,
                    "highlighted_title": title_html,
                    "snippet": _snippet_around_match(task.description_md or "", q_clean, 160),
                    "snippet_segments": snip_segs,
                    "highlighted_snippet": snip_html,
                    "meta": f"{task.project.name} · {task.status.replace('_', ' ').title()}",
                    "target_url": f"/projects/{task.project_id}/board?task={task.id}",
                }
            )
            if len(task_results) >= MAX_RESULTS_PER_TAB:
                break

    # 3. Tickets (leave_absence & access NEVER match or highlight for non-requester/assignee/admin)
    ticket_results: list[dict] = []
    if _has_view_permission(db, user, "tickets"):
        msg_match = exists(
            select(TicketMessage.id).where(
                TicketMessage.ticket_id == Ticket.id,
                func.lower(TicketMessage.body_md).like(pattern),
            )
        )
        ticket_stmt = (
            select(Ticket)
            .options(
                joinedload(Ticket.project).joinedload(Project.members),
                joinedload(Ticket.messages),
            )
            .where(
                or_(
                    func.lower(Ticket.ticket_key).like(pattern),
                    func.lower(Ticket.subject).like(pattern),
                    func.lower(func.coalesce(Ticket.description_md, "")).like(pattern),
                    msg_match,
                )
            )
        )
        if not is_admin:
            member_proj_ids = select(ProjectMember.project_id).where(ProjectMember.user_id == user.id)
            ticket_stmt = ticket_stmt.where(
                or_(
                    Ticket.requester_id == user.id,
                    Ticket.assignee_id == user.id,
                    (
                        ~Ticket.ticket_type.in_(RESTRICTED_TICKET_TYPES)
                        & Ticket.project_id.in_(member_proj_ids)
                    ),
                )
            )

        raw_tickets = (
            db.scalars(ticket_stmt.order_by(Ticket.last_activity_at.desc(), Ticket.id.desc()))
            .unique()
            .all()
        )
        for tkt in raw_tickets:
            # Explicit second-line defense against private ticket leakage
            if tkt.ticket_type in RESTRICTED_TICKET_TYPES and not (
                is_admin or tkt.requester_id == user.id or tkt.assignee_id == user.id
            ):
                continue
            if not user_can_access_ticket(db, tkt, user):
                continue

            snippet_source = tkt.description_md or ""
            if q_clean.lower() not in (tkt.subject or "").lower() and q_clean.lower() not in snippet_source.lower():
                matched_msg = next(
                    (m.body_md for m in (tkt.messages or []) if q_clean.lower() in (m.body_md or "").lower()),
                    None,
                )
                if matched_msg:
                    snippet_source = matched_msg

            title_text = f"{tkt.ticket_key} · {tkt.subject}"
            title_segs, title_html = _build_highlight(title_text, q_clean)
            snip_segs, snip_html = _build_highlight(snippet_source, q_clean, max_len=160)
            ticket_results.append(
                {
                    "type": "ticket",
                    "id": tkt.id,
                    "title": title_text,
                    "title_segments": title_segs,
                    "highlighted_title": title_html,
                    "snippet": _snippet_around_match(snippet_source, q_clean, 160),
                    "snippet_segments": snip_segs,
                    "highlighted_snippet": snip_html,
                    "meta": f"{tkt.ticket_type.replace('_', ' ').title()} · {tkt.status.replace('_', ' ').title()}",
                    "target_url": f"/tickets/{tkt.id}",
                }
            )
            if len(ticket_results) >= MAX_RESULTS_PER_TAB:
                break

    # 4. People (active-only for non-admins; matches Team Directory permissions & visibility)
    people_results: list[dict] = []
    if _has_view_permission(db, user, "members"):
        skill_match = exists(
            select(UserSkill.id).where(
                UserSkill.user_id == User.id,
                func.lower(UserSkill.skill_name).like(pattern),
            )
        )
        people_stmt = (
            select(User)
            .join(Role, User.role_id == Role.id)
            .options(joinedload(User.role), joinedload(User.skills))
            .where(
                or_(
                    func.lower(User.full_name).like(pattern),
                    func.lower(User.email).like(pattern),
                    func.lower(func.coalesce(User.club_title, "")).like(pattern),
                    func.lower(func.coalesce(User.bio, "")).like(pattern),
                    func.lower(func.coalesce(User.github_username, "")).like(pattern),
                    skill_match,
                )
            )
        )
        if not is_admin:
            people_stmt = people_stmt.where(User.status == "active")

        raw_people = (
            db.scalars(people_stmt.order_by(User.full_name.asc(), User.id.asc()))
            .unique()
            .all()
        )
        for member in raw_people:
            role_label = member.club_title or (member.role.display_name if member.role else "Member")
            skills_str = ", ".join(s.skill_name for s in (member.skills or []))
            bio_or_skills = member.bio or (f"Skills: {skills_str}" if skills_str else member.email)
            title_text = f"{member.full_name} · {role_label}"
            title_segs, title_html = _build_highlight(title_text, q_clean)
            snip_segs, snip_html = _build_highlight(bio_or_skills, q_clean, max_len=160)
            people_results.append(
                {
                    "type": "person",
                    "id": member.id,
                    "title": title_text,
                    "title_segments": title_segs,
                    "highlighted_title": title_html,
                    "snippet": _snippet_around_match(bio_or_skills, q_clean, 160),
                    "snippet_segments": snip_segs,
                    "highlighted_snippet": snip_html,
                    "meta": f"{member.role.display_name if member.role else 'Member'}"
                    + (f" · {member.status.title()}" if member.status != "active" else ""),
                    "target_url": f"/team/{member.id}",
                }
            )
            if len(people_results) >= MAX_RESULTS_PER_TAB:
                break

    counts = {
        "tasks": len(task_results),
        "projects": len(project_results),
        "tickets": len(ticket_results),
        "people": len(people_results),
    }
    counts["all"] = counts["tasks"] + counts["projects"] + counts["tickets"] + counts["people"]

    if tab == "tasks":
        items = task_results[:safe_limit]
    elif tab == "projects":
        items = project_results[:safe_limit]
    elif tab == "tickets":
        items = ticket_results[:safe_limit]
    elif tab == "people":
        items = people_results[:safe_limit]
    else:
        combined = task_results + project_results + ticket_results + people_results
        items = combined[: min(safe_limit * 3, MAX_ALL_RESULTS)]

    return {
        "query": q_clean,
        "tab": tab,
        "counts": counts,
        "items": items,
        "truncated": (len(items) < counts.get(tab, counts["all"])),
    }
