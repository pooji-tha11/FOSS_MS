"""Shared attachment download and delete routes (used by Tasks now and Tickets in Phase 3)."""

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session as DbSession

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.models import Attachment, Project, RolePermission, TaskActivity, User
from app.routers.tasks import _load_task, _require_task_with_action, _serialize_task_detail
from app.services.attachments import build_attachment_download_response, delete_attachment_record
from app.services.auth import log_audit, verify_csrf

router = APIRouter(prefix="/api/v1", tags=["attachments"])


def _require_tasks_view_permission(db: DbSession, user: User) -> None:
    perm = db.scalar(
        select(RolePermission).where(
            RolePermission.role_id == user.role_id,
            RolePermission.resource == "tasks",
        )
    )
    if perm is None or not perm.can_view:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Missing view permission on tasks.",
        )


def can_delete_task_attachment(attachment: Attachment, project: Project, user: User) -> bool:
    """Only the uploader (if contributor+), Maintainers, Project Leads, or Club Admins can delete."""
    if user.role.name == "club_admin":
        return True
    pm = next((m for m in project.members if m.user_id == user.id), None)
    role = pm.project_role if pm else None
    if role in ("project_lead", "maintainer"):
        return True
    if role == "contributor" and attachment.uploader_id == user.id:
        return True
    return False


@router.get("/attachments/{attachment_id}")
def download_attachment(
    attachment_id: int,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
):
    """Download an attachment only after checking access to its parent task or ticket."""
    attachment = db.get(Attachment, attachment_id)
    if attachment is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found.")

    if attachment.entity_type == "task":
        _require_tasks_view_permission(db, user)
        # Enforces project visibility: non-members of invite_only projects receive 404
        _require_task_with_action(db, attachment.entity_id, user, "view")
        return build_attachment_download_response(attachment)

    # Phase 3 tickets / ticket_message authorization will plug in here
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found.")


@router.delete("/attachments/{attachment_id}")
def delete_attachment(
    attachment_id: int,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Delete an attachment (uploader, Maintainer, Project Lead, or Club Admin only)."""
    verify_csrf(request)
    attachment = db.get(Attachment, attachment_id)
    if attachment is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found.")

    if attachment.entity_type == "task":
        # Non-member of invite_only project gets 404 before permission checks
        task, project = _require_task_with_action(db, attachment.entity_id, user, "view")
        if not can_delete_task_attachment(attachment, project, user):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only the uploader, Maintainers, Project Leads, or Admins can delete attachments.",
            )

        filename = attachment.original_filename
        delete_attachment_record(db, attachment)
        db.add(
            TaskActivity(
                task_id=task.id,
                actor_id=user.id,
                actor_label=user.full_name,
                summary=f"removed attachment {filename}",
            )
        )
        log_audit(
            db,
            actor=user,
            actor_label=user.full_name,
            action_type="project_sprint",
            action_name="Attachment Deleted",
            target_ref=f"{task.task_key} · {filename}",
            summary=f"Deleted attachment {filename} from {task.task_key}",
            ip_address=request.client.host if request.client else None,
        )
        db.commit()
        loaded = _load_task(db, task.id)
        return {
            "status": "deleted",
            "attachment_id": attachment_id,
            "task": _serialize_task_detail(loaded, project, user, db=db),
        }

    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found.")
