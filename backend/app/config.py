"""Application configuration loaded from environment variables."""

from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Runtime settings for the FOSS Club Management Portal."""

    env: str = "production"
    database_url: str = f"sqlite:///{ROOT_DIR / 'backend' / 'data' / 'foss_portal.db'}"
    upload_dir: str = str(ROOT_DIR / "backend" / "uploads")

    secret_key: str = "dev-only-change-me"
    totp_encryption_key: str = "dev-only-change-me"

    google_client_id: str = ""
    google_client_secret: str = ""
    google_redirect_uri: str = "http://localhost:8000/api/v1/auth/google/callback"

    frontend_url: str = "http://localhost:5173"

    seed_admin_email: str = "admin@fossclub.edu"
    seed_admin_name: str = "Club Admin"

    enable_dev_login: bool = False
    dev_login_password: str = ""

    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = "noreply@fossclub.edu"

    model_config = SettingsConfigDict(
        env_file=(str(ROOT_DIR / ".env"), ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()
