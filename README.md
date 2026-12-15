# FOSS Club Management Portal

Internal workspace for a student-run FOSS club. 
## Tech Stack

- **Frontend:** React, Vite, Tailwind CSS, React Router
- **Backend:** FastAPI, SQLAlchemy 2.x, SQLite (WAL mode + `PRAGMA foreign_keys=ON`), Alembic
- **Security:** `httpOnly` cookie sessions (`SameSite=Lax`), CSRF double-submit token (`X-CSRF-Token`), database-backed RBAC (`role_permissions`), immutable audit logging (`audit_logs`)
  - *Note:* Google OAuth 2.0 and mandatory TOTP 2FA are scheduled for Phase 4 (mandatory before production deployment). Local development uses a temporary `ENV=development` dev login backed by `DEV_LOGIN_PASSWORD` from `.env`.

## Setup

1. **Create `.env` from `.env.example`:**
   ```bash
   cp .env.example .env
   ```
   Edit `.env` and set your own local values for `SECRET_KEY`, `TOTP_ENCRYPTION_KEY`, `SEED_ADMIN_EMAIL`, and `DEV_LOGIN_PASSWORD` (only valid when `ENV=development`; the backend refuses to start if dev login is enabled when `ENV` is not `development`).

2. **Backend setup, migrations, and seed:**
   ```bash
   cd backend
   python3 -m venv .venv
   .venv/bin/pip install -r requirements.txt
   .venv/bin/alembic upgrade head
   .venv/bin/python seed.py
   ```

3. **Frontend setup:**
   ```bash
   cd frontend
   npm install
   ```

## Run Locally

Start the backend and frontend in separate terminals:

```bash
# Terminal 1 — FastAPI (port 8000)
cd backend
.venv/bin/uvicorn app.main:app --reload --port 8000

# Terminal 2 — Vite dev server (port 5173, proxies /api -> localhost:8000)
cd frontend
npm run dev
```

Open `http://localhost:5173`.

## Test Commands

- **Backend test suite:**
  ```bash
  cd backend
  .venv/bin/python -m unittest discover -s tests -v
  ```
- **Frontend production build check:**
  ```bash
  cd frontend
  npm run build
  ```

## Seeded Development Users (`ENV=development`)

When `ENV=development`, `backend/seed.py` creates these test accounts (plus `SEED_ADMIN_EMAIL` from `.env`). Sign in via `/login` using the shared `DEV_LOGIN_PASSWORD` configured in your local `.env`:

| Email | Portal Role | Status | Purpose |
| --- | --- | --- | --- |
| `admin@test.local` | `Club Admin` | `active` | Admin testing (Members, Roles, Audit Log, Club Settings, Maintenance bypass) |
| `member@test.local` | `Member` | `active` | Standard member testing (Dashboard, Profile, 403 admin guards) |
| `member2@test.local` | `Member` | `active` | Multi-user isolation & IDOR testing |
| `suspended@test.local` | `Member` | `suspended` | Verifies suspended users are blocked from logging in |
