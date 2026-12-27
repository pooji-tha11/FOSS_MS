"""FastAPI application entrypoint."""

from contextlib import asynccontextmanager
import logging

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session as DbSession

from app.config import settings
from app.database import get_db
from app.models import ClubSettings
from app.routers.audit_logs import router as audit_logs_router
from app.routers.attachments import router as attachments_router
from app.routers.auth import router as auth_router
from app.routers.club_settings import router as club_settings_router
from app.routers.dashboards import router as dashboards_router
from app.routers.help import router as help_router
from app.routers.members import router as members_router
from app.routers.notifications import router as notifications_router
from app.routers.profile import router as profile_router
from app.routers.projects import admin_router as admin_projects_router
from app.routers.projects import router as projects_router
from app.routers.roles import router as roles_router
from app.routers.search import router as search_router
from app.routers.sprints import router as sprints_router
from app.routers.tasks import router as tasks_router
from app.routers.team import router as team_router
from app.routers.tickets import admin_router as admin_tickets_router
from app.routers.tickets import router as tickets_router
from app.services.email import finish_pending_emails
from app.services.ticket_upkeep import start_ticket_upkeep, stop_ticket_upkeep


def validate_startup_security() -> None:
    """Refuse to start if temporary dev login is enabled outside development."""
    is_dev = settings.env.strip().lower() == "development"
    dev_login_configured = settings.enable_dev_login or bool(settings.dev_login_password.strip())
    if not is_dev and dev_login_configured:
        raise RuntimeError(
            "Security error: dev login cannot be enabled when ENV is not 'development'."
        )


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Validate configuration, run background ticket upkeep, and finish sending emails on shutdown."""
    validate_startup_security()
    if settings.env.strip().lower() != "development" and not settings.smtp_host:
        logging.getLogger("app.email").warning(
            "SMTP_HOST is not set: invitation and notification emails will not be sent."
        )
    start_ticket_upkeep()
    yield
    stop_ticket_upkeep()
    finish_pending_emails()


app = FastAPI(
    title="FOSS Club Management Portal API",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_url],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(members_router)
app.include_router(roles_router)
app.include_router(audit_logs_router)
app.include_router(profile_router)
app.include_router(club_settings_router)
app.include_router(projects_router)
app.include_router(admin_projects_router)
app.include_router(tasks_router)
app.include_router(attachments_router)
app.include_router(tickets_router)
app.include_router(admin_tickets_router)
app.include_router(sprints_router)
app.include_router(notifications_router)
app.include_router(team_router)
app.include_router(search_router)
app.include_router(dashboards_router)
app.include_router(help_router)


@app.get("/api/v1/health")
def health_check() -> dict[str, str]:
    """Basic health check endpoint."""
    return {"status": "ok"}


@app.get("/api/v1/status")
def system_status(db: DbSession = Depends(get_db)) -> dict:
    """Public maintenance status endpoint used by the SPA shell."""
    cfg = db.get(ClubSettings, 1)
    return {
        "status": "ok",
        "maintenance_mode": bool(cfg.maintenance_mode) if cfg else False,
        "maintenance_eta_utc": (cfg.maintenance_eta_utc or "") if cfg else "",
    }
