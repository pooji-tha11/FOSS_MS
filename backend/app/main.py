"""FastAPI application entrypoint."""

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.routers.audit_logs import router as audit_logs_router
from app.routers.auth import router as auth_router
from app.routers.members import router as members_router
from app.routers.roles import router as roles_router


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
    """Run startup security validations."""
    validate_startup_security()
    yield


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


@app.get("/api/v1/health")
def health_check() -> dict[str, str]:
    """Basic health check endpoint."""
    return {"status": "ok"}
