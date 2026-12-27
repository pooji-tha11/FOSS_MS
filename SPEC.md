# FOSS Club Management Portal — Functional & Technical Specification

> **Source:** Derived from Stitch project `15541195281600496031` (*FOSS Club Management Portal*, 48 screens) and reconciled with project security, role, and scoping decisions.  
> **Note on Stitch coverage:** 47 of 48 screens were read directly from Stitch HTML exports. Only `Set New Password` (excluded as out-of-scope under Google OAuth) was not downloaded.  
> **Conventions:** Any inferred route, column name/type, or implementation detail not explicitly shown in Stitch is marked `[ASSUMPTION]`.

---

## 1. Purpose

The **FOSS Club Management Portal** is an invite-only internal workspace (with a public showcase landing page) for a student-run Free and Open Source Software (FOSS) club. It centralizes:

- **Public Presence:** Showcasing club principles, featured open-source projects (with license and contributor counts), upcoming events (with external RSVP links), and static policy pages (`Terms`, `Privacy`, `Code of Conduct`).
- **Project & Sprint Delivery:** Organizing club repositories into projects with Kanban boards (`To Do`, `In Progress`, `In Review`, `Done`), backlog grooming, timed sprints with burn-down tracking, and sprint retrospectives with voting and action items.
- **Task Tracking:** Assigning tasks with priorities, story points, labels, subtasks, file attachments, comments, and activity logs, viewable per project or in personal Table and Calendar views.
- **Internal Ticketing & Support:** Allowing members to raise and collaborate on `Help request`, `Resource request`, `Review request`, `Leave or absence`, and `Bug report` (plus admin-triaged `Infra`, `Access`, `Bug`) tickets with threaded replies and status workflows.
- **Member Directory, Notifications & Global Search:** Providing a searchable member directory, individual member profiles, in-app/email notification preferences, and cross-entity global search.
- **Administration & Governance:** Managing invite-only Google OAuth onboarding, mandatory TOTP 2FA, portal/project RBAC, club-wide project/ticket oversight, club settings, and an immutable audit log.

---

## 2. Roles and Permissions

### 2.1 Portal-Wide Roles (2 Roles Only)

There are **only two portal-wide roles**: **`Club Admin`** and **`Member`** (no `Super Admin`, no `Observer`, and no custom roles in v1). New invitations default to **`Member`**.

| Portal Role | Description | Capabilities |
| --- | --- | --- |
| **Club Admin** | Full operational and configuration administrator for the club portal. | Add, edit, disable/suspend, and remove members; send invitations; reset another user's 2FA; manage all projects and tickets; edit `Roles and Permissions` and `Club Settings`; view and export `Audit Log`; access `Admin Dashboard`. |
| **Member** | Standard invited club member. | Access `Member Dashboard`, assigned/visible projects, tasks, sprints/retrospectives, tickets, `Team Directory`, `Member Profile`, `Notifications`, `Global Search`, `Help and Contact`, and own `My Profile and Settings` (profile, TOTP 2FA/backup codes, alert preferences, active sessions). |

### 2.2 Project-Level Roles (3 Roles)

Project-level roles are assigned per project in `Project Settings` (or `Create or Edit Project` / `Edit Member`) and **add permissions inside that specific project on top of the user's portal `Member` role** (for example, a `Project Lead` can create, edit, and start sprints inside their project even though `Member` only has view access to sprints globally). They never override a switched-off `View`: without `View` on `Tasks` or `Sprints`, a member cannot read or change them in any project.

| Project Role | Additional In-Project Capabilities `[ASSUMPTION]` |
| --- | --- |
| **Project Lead** | Manage project settings (`General`, `Project members`, `Workflow`, `Labels`, `Notifications`, `Archive/Delete project`), create/edit/start/complete sprints, finish retrospectives, and manage all tasks in the project. |
| **Maintainer** | Create/edit/delete tasks, manage sprint backlog/board items, triage project-linked tickets, and moderate board/retrospective activity in the project. |
| **Contributor** | View project, create/edit tasks, toggle subtasks, upload task attachments, post comments, and add/vote on retrospective cards in the project. |

### 2.3 Portal Permission Matrix (for *Roles and Permissions* Screen)

- **`Club Admin` permissions are fixed** (full `View`, `Create`, `Edit`, `Delete` on all resources) and **cannot be edited** in the UI or API.
- **`Member` permissions** can be configured by `Club Admin` in *Roles and Permissions*, **except** that `Member` can **never** be granted any `Settings` permissions (`View/Create/Edit/Delete` locked off) or `Create`, `Edit`, or `Delete` rights on `Members` (enforced on both UI and backend).

| Resource | Club Admin *(Fixed / Locked)* | Member *(Configurable within guardrails)* |
| --- | --- | --- |
| **Projects** | View, Create, Edit, Delete | View *(assigned / `club_wide` projects)* |
| **Tasks** | View, Create, Edit, Delete | View, Create, Edit *(own/project tasks)* |
| **Sprints** | View, Create, Edit, Delete | View *(+ retro cards/votes; `Project Lead` adds sprint management per project)* |
| **Tickets** | View, Create, Edit, Delete | View *(see Section 5.3 visibility)*, Create, Edit *(reply / close own)* |
| **Members** | View, Create, Edit, Delete | View *(Directory & Profiles; `Create/Edit/Delete` locked off)* |
| **Reports** | View, Create, Edit, Delete | View *(own dashboard stats)* |
| **Settings** | View, Create, Edit, Delete | **None** *(All CRUD locked off)* |

### 2.4 Admin Safeguard Rules

1. **Seed Script:** A backend seed script reads the initial `Club Admin`'s email from `.env` (`SEED_ADMIN_EMAIL` `[ASSUMPTION]`) and creates the first `Club Admin` account (alongside default `roles`, `role_permissions`, and singleton `club_settings`).
2. **Last Active Admin Protection:** The backend MUST reject any attempt to remove, suspend/disable, or demote to `Member` the **last active `Club Admin`** (`400`/`409` error).
3. **Admin Reset of Another User's 2FA:** A `Club Admin` can reset 2FA for any other user (if they lost both their authenticator device and backup codes). This action:
   - Clears/invalidates the user's `user_totp` secret and all `user_backup_codes`,
   - Revokes **all active `sessions`** for that user (logging them out everywhere),
   - Requires the user to complete mandatory TOTP 2FA setup on their next Google login, and
   - Records an entry in `audit_logs`.
4. **Only-Admin Lockout Recovery:** If the only active `Club Admin` loses both their TOTP device and backup codes, recovery is performed via a **server-side CLI recovery script** (not via the web UI), which resets their 2FA, revokes their sessions, and writes an `audit_logs` entry.

---

## 3. Screens Table

Routes marked `[ASSUMPTION]` are proposed SPA routes. Screens from Stitch that are superseded by Google OAuth / v1 scope are excluded from active routes and listed in **Section 8 (Out-of-Scope Items)**.

| # | Screen (Stitch Title / Added) | Route `[ASSUMPTION]` | Role | Actions |
| --- | --- | --- | --- | --- |
| 1 | **Workspace Loading** | *(Global boot overlay)* | Authenticated | Displays animated progress bar while fetching `/api/v1/auth/me` and initial workspace state. |
| 2 | **Dashboard (Skeleton Loading)** | `/dashboard` *(loading state)* | Member, Club Admin | Renders sidebar/topbar shell with skeleton placeholders while dashboard data loads. |
| 3 | **Public Landing Page** | `/` | Public | Browse About ("How we work"), Featured projects (respecting `Public Project Directory` setting), Upcoming events (external `RSVP` link / `Details`), Footer links (`/terms`, `/privacy`, `/code-of-conduct`, `#contact`), and `Login` CTA (`/login`). |
| 4 | **Terms / Privacy / Code of Conduct** *(Static pages from Landing Footer)* | `/terms`, `/privacy`, `/code-of-conduct` | Public | Static informational policy pages linked from Public Landing Page and Accept Invitation. |
| 5 | **Login** | `/login` | Public | Displays invite-only notice and **`Continue with Google`** OAuth button (password fields and `Remember me` / `Forgot password` removed). |
| 6 | **Login (Error State)** | `/login?error=...` | Public | Displays error banner (e.g., email not invited, Google account mismatch, suspended account) and retry action. |
| 7 | **Accept Invitation** | `/invite/:token` | Invited User | View inviter name and assigned portal role (`Member` by default), accept `Terms` and `Code of Conduct`, click **`Continue with Google`** to bind Google account (email must match invitation). |
| 8 | **Mandatory 2FA Setup** *(Onboarding Step 1, adapted from Profile Security)* | `/onboarding/2fa-setup` | `pending_2fa_setup` Session | Scan TOTP QR code (or copy secret) into authenticator app, verify initial 6-digit TOTP code, view and acknowledge 8 generated single-use `XXXX-XXXX` backup codes, then proceed to Profile Setup Wizard. |
| 9 | **Two-Factor Verification** | `/verify-2fa` | `pending_2fa_verify` Session | Enter 6-digit **authenticator app (TOTP)** code OR switch to `Use a backup code instead` (`XXXX-XXXX`), submit `Verify`, or `Back to login` (email code copy and `Resend code` removed). |
| 10 | **Profile Setup Wizard** | `/onboarding/profile` | Newly Activated Member (post-2FA) | 2-step wizard in Phase 1 (bio, GitHub/GitLab username — displays first-letter initial circle instead of avatar upload; skill tags); Step 3 (`Pick starter projects`) is hidden in Phase 1 and enabled in Phase 2; `Skip for now` or `Finish setup`. |
| 11 | **404 Page Not Found** | `*` | Any | Displays 404 message and `Go home` CTA (`/dashboard` or `/`). |
| 12 | **403 Access Denied** | `/403` | Authenticated | Displays 403 message and `Back to dashboard` CTA. |
| 13 | **500 Server Error** | `/500` | Any | Displays 500 error message and `Try again` reload action. |
| 14 | **Session Expired** | `/session-expired` | Unauthenticated / Expired | Displays timeout message and `Log in again` CTA (`/login`). |
| 15 | **Maintenance** | `/maintenance` | Any | Displays maintenance notice, expected return time (UTC), and external club Telegram link. |
| 16 | **Member Dashboard** | `/dashboard` | Member, Club Admin | View KPIs (`Tasks Due This Week`, `Active Projects`, `Open Tickets`, `Current Sprint Day`), check off `My Tasks Due Soon`, view `Current Sprint` burn-down, `My Projects`, `Open Tickets`, `Announcements`, and topbar `+ Create` menu. |
| 17 | **My Projects** | `/projects` | Member, Club Admin | Search projects, filter by status (`All`, `Active`, `On hold`, `Completed`), toggle Grid/List view, open project detail. |
| 18 | **My Projects (Empty State)** | `/projects` *(empty)* | Member, Club Admin | Displays empty state (`You are not on any project yet`) and `Browse open projects` CTA. |
| 19 | **Project Overview** | `/projects/:projectId` | Member, Club Admin | Navigate tabs (`Overview`, `Board`, `Backlog` [reuses sprint backlog panel], `Sprints`, `Members` [simple member list tab]; `Files`/`Activity` deferred), open external `Repository` link, view KPIs, description, tech/license tags, `Sprint Progress`, `Recent Activity` summary card, and `Members` list. |
| 20 | **Project Board (Kanban)** | `/projects/:projectId/board` | Member, Club Admin | Filter by assignee, label, priority, or keyword; drag-and-drop tasks across `To Do`, `In Progress`, `In Review`, `Done`; `+ Add task` per column; open Task Detail drawer. |
| 21 | **Task Detail (Drawer)** | `/projects/:projectId/board?task=:taskKey` *(Drawer)* | Member, Club Admin | Edit title, status, assignee, reporter, sprint, priority, labels, due date, story points, description; toggle subtasks; upload/download attachments (≤ 10 MB); post comments; view Activity tab; `Delete` or `Save` task. |
| 22 | **Create Task Modal** | *(Modal from Board / Topbar `+ Create`)* | Member, Club Admin | Enter title, description, project, sprint/backlog, assignee(s), priority, labels, due date, story points (`1,2,3,5,8`); toggle `Create another`; submit `Create task`. |
| 23 | **My Tasks** | `/my-tasks` | Member, Club Admin | Switch Table/Calendar view; filter by status (`All`, `To Do`, `In Progress`, `In Review`, `Done`), project, priority, `Due this week`; open Task Detail. |
| 24 | **My Tasks (Calendar View)** | `/my-tasks?view=calendar` | Member, Club Admin | Navigate months (`<`, `Today`, `>`) and inspect tasks by due date with status/project/priority filters. |
| 25 | **Sprints List** | `/sprints` | Member, Club Admin | Filter by project; view `Active sprint`, `Upcoming sprints`, `Completed sprints` with dates, task/point progress, `View board`, and sprint/retro links. |
| 26 | **Sprint Detail and Planning** | `/sprints/:sprintId` | Member, Club Admin *(Edit/Start: Project Lead or Club Admin)* | View burn-down (`Ideal`, `Remaining`, `Capacity`), search backlog tasks, drag tasks between `Backlog` and Sprint, `Edit sprint`, `Start sprint` (also serves `/projects/:projectId/backlog` panel). |
| 27 | **Sprint Retrospective** | `/sprints/:sprintId/retro` | Member, Club Admin *(Finish: Project Lead or Club Admin)* | Add cards to `What went well`, `What to improve`, `Action items` (with owner); upvote cards (3-vote limit); `Finish retro`. |
| 28 | **Tickets List** | `/tickets` | Member, Club Admin | Switch tabs (`Assigned to me`, `Raised by me`, `All visible`), filter by type, status, and priority; open Ticket Detail or `+ New ticket`. |
| 29 | **Create Ticket** | `/tickets/new` | Member, Club Admin | Enter subject, type (`Help request`, `Resource request`, `Review request`, `Leave or absence`, `Bug report`), priority, recipient (`Send to` user — no teams in v1), optional related project/task, `Due by`, description, attachments (≤ 10 MB); `Send ticket`. |
| 30 | **Ticket Detail** | `/tickets/:ticketId` | Requester, Assignee, Project Member *(if project-linked and not `leave_absence`/`access`)*, or Club Admin | View metadata, attachments, `Activity` log, and `Conversation`; reply with attachments. Requesters can view, reply, and `Close` their own ticket, but **cannot** `Approve` or `Reject` it. Only `Club Admin` can approve, reject, or resolve `Leave or absence` and `Access` requests (`[ASSUMPTION]` assignee or `Club Admin` may resolve/reject other ticket types). |
| 31 | **Team Directory** | `/team` `[ASSUMPTION]` | Member, Club Admin | Toggle `Grid` / `List` view, search members, filter by role, skills, and project; view member cards (name, role/title badge, skills, quick mail link) and click through to `Member Profile`. |
| 32 | **Member Profile** | `/team/:userId` | Member, Club Admin | Switch tabs (`Overview`, `Projects`, `Contributions`); view bio, role badge, GitHub/LinkedIn/email links, skills, current projects, sprint completions; `Send ticket` pre-addressed to member. |
| 33 | **My Profile and Settings** | `/profile` | Member, Club Admin | Tabs: `Profile` (first-letter initial circle, name, bio, skills, GitHub/LinkedIn — no avatar upload), `Security` (view mandatory TOTP status, rotate authenticator or regenerate 8 backup codes — **both require verifying a current 2FA code**; `Change password` removed), `Notifications` (Email/In-app alert matrix), `Sessions` (`Log out of this device`). |
| 34 | **Notifications Centre** | `/notifications` | Member, Club Admin | Filter (`All`, `Unread`, `Mentions`), `Mark all as read`, navigate to target item, empty state. |
| 35 | **Global Search Results** | `/search?q=...` | Member, Club Admin | Search across `All`, `Tasks`, `Projects`, `Tickets`, `People` tabs with highlighted matches. |
| 36 | **Help and Contact** | `/help` | Member, Club Admin | Expand FAQ accordions (excluding password-reset FAQ), submit `Message the admins` form, open `Code of Conduct`. |
| 37 | **Admin Dashboard** | `/admin` | Club Admin | View club KPIs, 6-week completed-tasks chart, `Projects at a glance` (`On track`, `At risk`, `Blocked`), `Needs your attention` alerts, and `Recent activity`. |
| 38 | **Members Management** | `/admin/members` | Club Admin | Search by name/email, filter by role (`Club Admin`, `Member`) & status (`Active`, `Invited`, `Suspended`), `Invite member`, bulk `Change role` / `Suspend`, per-row actions (`Edit role`, `Reset 2FA` [replaces `Reset password`], `Suspend`, `Remove`; blocked for last active `Club Admin`). *(`Import CSV` deferred).* |
| 39 | **Invite Member Modal** | *(Modal on `/admin/members`)* | Club Admin | Enter comma/newline-separated emails, select portal role (`Member` default, or `Club Admin`), optional personal message, `Send invitations` (7-day expiry), sent confirmation. *(Project pre-assignment hidden in Phase 1, enabled in Phase 2).* |
| 40 | **Edit Member (Drawer)** | *(Drawer on `/admin/members`)* | Club Admin | Edit portal role (`Member`, `Club Admin`), toggle `Account active`, `Reset 2FA` (logs user out everywhere + audit log), Danger Zone (`Suspend account`, `Remove from club` — guarded for last active `Club Admin`), `Save changes`. *(Project memberships section hidden in Phase 1, enabled in Phase 2).* |
| 41 | **Roles and Permissions** | `/admin/roles` | Club Admin | View `Club Admin` (fixed/locked, read-only) and edit `Member` CRUD switches (`View`, `Create`, `Edit`, `Delete`) per resource, `Save changes` (enforcing guardrails: `Member` cannot be granted `Settings` or `Members` Create/Edit/Delete). *(No `Super Admin`, no `+ New role`).* |
| 42 | **All Projects (Admin)** | `/admin/projects` | Club Admin | Search by name/key, filter (`Active`, `Archived`, `All`), view projects table, click `+ New project`, `Edit`, `Archive`, or `Delete`. |
| 43 | **Create or Edit Project** | `/admin/projects/new` *(and `/admin/projects/:projectId/edit`)* `[ASSUMPTION]` | Club Admin | 3-section form: (1) `Basics` (`Project name`, `Project key`, `Description`, `Repository URL`, `Visibility`: `Club-wide` vs `Invite only`); (2) `Team` (`Project lead`, `Project members` as `Maintainer`/`Contributor`); (3) `Workflow` (`Default sprint length` `1–4 weeks`; custom `Board columns` deferred); `Cancel`, `Save as draft`, or `Create project`. |
| 44 | **Project Settings** | `/projects/:projectId/settings` | Project Lead (own), Club Admin | Edit `General` (name, description), `Project members` (`Project Lead` / `Maintainer` / `Contributor`, `Remove`), view `Workflow` & `Labels` (`Project notifications` toggle deferred), Danger Zone (`Archive project`, `Delete project`). |
| 45 | **All Tickets (Admin)** | `/admin/tickets` | Club Admin | View ticket KPIs (`Open`, `In progress`, `Resolved this week`, `Overdue`), filter by type/status/priority/assignee, bulk `Reassign` or `Close tickets`, single-row `Reassign`. |
| 46 | **Audit Log** | `/admin/audit-log` | Club Admin | Search target/keyword, filter by date range, actor, and action type (`Role & Access`, `Project & Sprint`, `Tickets`, `Club Settings`, `Auth & 2FA`); paginate; `Export CSV`. |
| 47 | **Club Settings** | `/admin/settings` | Club Admin | Edit `Club Identity` (Club Mark upload, Club Name, Portal Slug, Maintainer Contact Email, GitHub Org), `Workspace Defaults` (Sprint Duration `1/2/3 weeks`, Ticket Auto-Close `7/14 days/Never`: closes tickets without activity and tells the requester, except `leave_absence`/`access`; `Public Project Directory` toggle deferred; Default Invite Role fixed to `Member`), `Overdue Ticket Alerts` toggle (reminds the assignee once per overdue ticket), Danger Zone (`Archive Inactive Sprints`). *(`Transfer Ownership` removed; `Webhooks` deferred).* |

*(Note: Stitch screens #6–#8 `Forgot Password`, `Forgot Password (Success)`, and `Set New Password` are excluded from active routes and listed in Section 8.)*

---

## 4. Data Tables (SQLite / SQLAlchemy)

All tables use SQLite with `PRAGMA foreign_keys=ON` and WAL mode. Columns/constraints not literally displayed in Stitch are `[ASSUMPTION]`.

### 4.1 Identity, Access, Invitations & Sessions

| Table | Columns *(Key fields & constraints `[ASSUMPTION]`)* | Purpose |
| --- | --- | --- |
| `roles` | `id` (PK), `name` (unique: `club_admin`, `member`), `display_name`, `created_at` | Stores the 2 portal-wide roles (`Club Admin`, `Member`). |
| `role_permissions` | `id` (PK), `role_id` (FK → `roles.id`), `resource` (`projects`, `tasks`, `sprints`, `tickets`, `members`, `reports`, `settings`), `can_view` (bool), `can_create` (bool), `can_edit` (bool), `can_delete` (bool); unique `(role_id, resource)` | Stores CRUD permission matrix configurable by `Club Admin` in *Roles and Permissions*. |
| `users` | `id` (PK), `public_id` (e.g., `USR-042`, unique), `email` (unique, indexed), `google_sub` (unique, nullable until first OAuth login), `full_name`, `club_title`, `avatar_url`, `bio`, `github_username`, `github_url`, `linkedin_url`, `role_id` (FK → `roles.id`), `status` (`invited`, `active`, `suspended`), `onboarding_completed` (bool), `last_active_at`, `created_at`, `updated_at` | Club members and admins. **No `password_hash` column.** |
| `user_skills` | `id` (PK), `user_id` (FK → `users.id`), `skill_name` (indexed); unique `(user_id, skill_name)` | Member skill tags for onboarding, profiles, and directory filtering. |
| `user_totp` | `user_id` (PK/FK → `users.id`), `secret_encrypted` (Fernet-encrypted base32 secret, nullable when reset), `is_verified` (bool), `last_used_timestep` (int, nullable — prevents TOTP code replay), `verified_at`, `updated_at` | Mandatory TOTP authenticator configuration per user; cleared on admin/CLI 2FA reset. |
| `user_backup_codes` | `id` (PK), `user_id` (FK → `users.id`), `code_hash` (salted hash of `XXXX-XXXX`), `used_at` (nullable), `created_at` | Stores 8 single-use backup codes per user; cleared/regenerated on reset or regeneration. |
| `invitations` | `id` (PK), `email` (indexed), `token_hash` (unique), `role_id` (FK → `roles.id`, defaults to `member`), `invited_by_id` (FK → `users.id`), `personal_message`, `preset_project_ids_json`, `status` (`pending`, `accepted`, `expired`, `revoked`), `expires_at` (default +7 days), `accepted_at`, `created_at` | Invite-only onboarding tokens (*Invite Member Modal* & *Accept Invitation*). |
| `sessions` | `id` (PK), `user_id` (FK → `users.id`), `session_token_hash` (unique, indexed), `auth_stage` (`pending_2fa_setup`, `pending_2fa_verify`, `authenticated`), `user_agent`, `device_label`, `ip_address`, `location_label`, `last_seen_at`, `expires_at`, `revoked_at`, `created_at` | Server-side sessions backing `httpOnly` cookies, *Active sessions*, and global logout on 2FA reset or suspension. |

### 4.2 Projects, Tasks, Sprints & Retrospectives

| Table | Columns *(Key fields & constraints `[ASSUMPTION]`)* | Purpose |
| --- | --- | --- |
| `projects` | `id` (PK), `key` (unique, e.g., `FOSS`, `PYCF`), `name`, `description`, `repo_url`, `license_spdx`, `tech_stack_json`, `visibility` (`club_wide`, `invite_only`), `board_columns_json`, `default_sprint_weeks` (1\|2\|3\|4), `status` (`draft`, `active`, `on_hold`, `completed`, `archived`), `health` (`on_track`, `at_risk`, `blocked`), `is_public_featured` (bool), `lead_id` (FK → `users.id`), `notify_sprint_channel` (bool), `created_at`, `updated_at` | Club projects across Landing, *My Projects*, *All Projects*, *Create/Edit Project*, and *Project Overview*. |
| `project_members` | `id` (PK), `project_id` (FK → `projects.id`), `user_id` (FK → `users.id`), `project_role` (`project_lead`, `maintainer`, `contributor`), `specialty_label`, `joined_at`; unique `(project_id, user_id)` | Project membership and project-level roles (*Project Settings*, *Members* tab). |
| `project_labels` | `id` (PK), `project_id` (FK → `projects.id`), `name`, `color_token`; unique `(project_id, name)` | Per-project labels (`API`, `Backend`, `Docs`, etc.). |
| `sprints` | `id` (PK), `public_id` (e.g., `SPR-014`), `project_id` (FK → `projects.id`), `name`, `goal`, `status` (`planned`, `active`, `completed`, `archived`), `capacity_points` (int), `start_date`, `end_date`, `started_at`, `completed_at`, `created_at` | Sprints (*Sprints List*, *Sprint Detail and Planning*). |
| `tasks` | `id` (PK), `task_key` (unique, e.g., `FOSS-42`), `project_id` (FK → `projects.id`), `sprint_id` (FK → `sprints.id`, nullable for Backlog), `title`, `description_md`, `status` (`backlog`, `todo`, `in_progress`, `in_review`, `done`), `priority` (`high`, `medium`, `low`), `story_points` (int, nullable), `due_date`, `position` (int), `reporter_id` (FK → `users.id`), `assignee_id` (FK → `users.id`, nullable), `created_at`, `updated_at` | Tasks on Kanban Board, Task Detail Drawer, *My Tasks* Table/Calendar, and Sprint Planning. |
| `task_labels` | `task_id` (PK/FK → `tasks.id`), `label_id` (PK/FK → `project_labels.id`) | Many-to-many task labels. |
| `task_subtasks` | `id` (PK), `task_id` (FK → `tasks.id`), `title`, `is_completed` (bool), `position` (int), `created_at` | Subtasks inside Task Detail Drawer. |
| `task_comments` | `id` (PK), `task_id` (FK → `tasks.id`), `author_id` (FK → `users.id`), `body_md`, `created_at`, `updated_at` | Task comments. |
| `attachments` | `id` (PK), `entity_type` (`task`, `ticket`, `ticket_message`), `entity_id` (int), `uploader_id` (FK → `users.id`), `original_filename`, `storage_key` (UUID), `mime_type`, `size_bytes`, `created_at` | Task and ticket attachments (≤ 10 MB). |
| `retro_cards` | `id` (PK), `sprint_id` (FK → `sprints.id`), `author_id` (FK → `users.id`), `column_type` (`went_well`, `to_improve`, `action_item`), `content`, `owner_id` (FK → `users.id`, nullable), `created_at` | Sprint Retrospective cards. |
| `retro_votes` | `card_id` (PK/FK → `retro_cards.id`), `user_id` (PK/FK → `users.id`), `created_at` | Upvotes per user per sprint (max 3 votes per sprint). |

### 4.3 Tickets, Notifications, Events, Settings & Audit Log

| Table | Columns *(Key fields & constraints `[ASSUMPTION]`)* | Purpose |
| --- | --- | --- |
| `tickets` | `id` (PK), `ticket_key` (unique, e.g., `TKT-108`), `subject`, `description_md`, `ticket_type` (`help_request`, `resource_request`, `review_request`, `leave_absence`, `bug_report`, `infra`, `access`), `priority` (`high`, `medium`, `low`), `status` (`open`, `in_progress`, `pending`, `resolved`, `approved`, `rejected`, `closed`), `requester_id` (FK → `users.id`, nullable — set to null when the requester is removed; the ticket is kept), `assignee_id` (FK → `users.id`, nullable), `project_id` (FK → `projects.id`, nullable), `task_id` (FK → `tasks.id`, nullable), `due_date`, `last_activity_at`, `closed_at`, `created_at`, `updated_at` | Internal support, access, review, bug, and leave tickets (no `assignee_team` in v1). |
| `ticket_messages` | `id` (PK), `ticket_id` (FK → `tickets.id`), `author_id` (FK → `users.id`), `body_md`, `created_at` | Conversation thread on *Ticket Detail*. |
| `notifications` | `id` (PK), `user_id` (FK → `users.id`), `category` (`task_assigned`, `sprint_update`, `ticket_reply`, `mention`, `announcement`), `title`, `target_url`, `actor_id` (FK → `users.id`, nullable), `is_read` (bool), `created_at` | In-app notification bell & *Notifications Centre*. |
| `notification_preferences` | `user_id` (PK/FK → `users.id`), `task_assigned_email`, `task_assigned_inapp`, `sprint_email`, `sprint_inapp`, `ticket_email`, `ticket_inapp`, `mention_email`, `mention_inapp`, `announcement_email`, `announcement_inapp` (all bool) | Per-user Email / In-app notification toggles in *My Profile and Settings*. |
| `announcements` | `id` (PK), `author_id` (FK → `users.id`), `title_or_body`, `audience`, `is_pinned` (bool), `created_at` | Pinned announcements on *Member Dashboard* & *Admin Dashboard*. |
| `events` | `id` (PK), `title`, `starts_at`, `ends_at`, `location`, `description`, `rsvp_url` (external URL), `is_public` (bool), `created_at` | Upcoming events shown on *Public Landing Page*. |
| `club_settings` | `id` (PK = 1 singleton), `club_name`, `portal_slug`, `club_mark_url`, `maintainer_contact_email`, `github_org_url`, `default_sprint_weeks` (1\|2\|3), `ticket_auto_close_days` (7\|14\|null), `public_project_directory` (bool), `overdue_ticket_alerts` (bool), `maintenance_mode` (bool), `maintenance_eta_utc`, `updated_at` | Singleton configuration edited by `Club Admin` in *Club Settings*. |
| `audit_logs` | `id` (PK), `actor_id` (FK → `users.id`, nullable for `System` / CLI), `actor_label`, `action_type` (`role_access`, `project_sprint`, `tickets`, `club_settings`, `auth_2fa`), `action_name` (e.g., `Role Updated`, `2FA Reset`, `Invite Sent`), `target_ref`, `summary`, `metadata_json`, `ip_address`, `created_at` | Append-only immutable audit trail (*Audit Log* & *Admin Dashboard*). |

---

## 5. Security Rules

1. **Authentication (Temporary Dev Login in Phase 1; Mandatory Google OAuth + 2FA in Final Phase):**
   - **Final Phase / Pre-Deployment Requirement:** Invite-only Google OAuth 2.0 / OIDC login (PKCE, `state`, `nonce`) and mandatory TOTP 2FA + 8 single-use backup codes are **deferred to Phase 4 (final phase)** and remain **mandatory before production deployment**.
   - **Temporary Dev Login (`ENV=development` only):**
     - During local development (`ENV=development`), `POST /api/v1/auth/dev-login` accepts `{ email, password }` and validates the password against `DEV_LOGIN_PASSWORD` from `.env` (using constant-time comparison).
     - **No passwords are stored in the database or source code.**
     - **Production Safety Guard:** The FastAPI backend MUST refuse to start (`RuntimeError` at startup) if `ENV != "development"` while dev login is enabled (`ENABLE_DEV_LOGIN=true` or `DEV_LOGIN_PASSWORD` is non-empty).
     - Dev login still rejects unknown or `suspended` users (`403`) and creates a server-side `sessions` row with an `httpOnly` cookie.
   - **Google OAuth Rules (Final Phase):**
     - Verified Google `email` (`email_verified == true`) must match either an active `users` row or a valid pending `invitations` row (`expires_at > now()`, `status == 'pending'`).
     - Uninvited Google accounts and `suspended` users are rejected (`403` / redirect to `/login?error=...`), logged in `audit_logs`, and (if suspended) all existing `sessions` are revoked.
     - During invitation acceptance (`/invite/:token`), `google_sub` is bound to the user record, Terms & Code of Conduct acceptance is recorded, and `invitations.status` becomes `accepted`.

2. **Mandatory TOTP 2FA + Backup Codes for Everyone:**
   - Every user MUST enroll in an **authenticator app (TOTP, RFC 6238)** and receive **8 single-use `XXXX-XXXX` backup codes** immediately after their first Google login, **before** accessing the `Profile Setup Wizard` or any portal workspace route.
   - `sessions.auth_stage` enforces progression:
     - `pending_2fa_setup` → only `/api/v1/auth/2fa/setup/*` and `/api/v1/auth/logout` allowed.
     - `pending_2fa_verify` → only `/api/v1/auth/2fa/verify` (accepting TOTP or backup code) and `/api/v1/auth/logout` allowed.
     - `authenticated` → full workspace access (after session ID rotation `[ASSUMPTION]`).
   - 2FA cannot be disabled by any user.
   - **TOTP Anti-Replay & Step-Up Re-Verification:**
     - A TOTP code **cannot be used twice**: `user_totp.last_used_timestep` records the 30-second time step of the last accepted TOTP code, and any submission at `<= last_used_timestep` is rejected.
     - Changing the authenticator app (rotating the TOTP secret) or regenerating backup codes in *My Profile and Settings* **requires submitting a valid current 2FA code** (TOTP or unused backup code).
   - TOTP secrets are stored encrypted with Fernet; backup codes are stored as salted hashes and marked `used_at` atomically on use.
   - 2FA verification endpoints are rate-limited (e.g., 5 attempts / 5 minutes `[ASSUMPTION]`).
   - **2FA Reset & Recovery:**
     - `Club Admin` can reset another user's 2FA via admin UI/API → wipes TOTP & backup codes, revokes all active `sessions` for that user, forces 2FA re-enrollment on next login, and writes an `audit_logs` entry.
     - Last/only `Club Admin` lockout recovery is handled exclusively via a **server-side CLI recovery script** (no web UI bypass).

3. **Backend Role, Ticket & Attachment Authorization:**
   - Every FastAPI route enforces `authenticated` + `active` status and checks `role_permissions` (plus additive `project_members` project-level roles for project-scoped actions `[ASSUMPTION]`) via FastAPI `Depends(...)`.
   - Frontend route/button hiding is strictly UX, never a security boundary.
   - **Permission Matrix Guardrails:** `Club Admin` permissions are immutable; `Member` permissions cannot be edited to include `Settings` (any CRUD) or `Members` (`Create`, `Edit`, `Delete`).
   - Backend enforces the **last active `Club Admin` invariant**: deleting, suspending, or demoting the final active `Club Admin` is rejected at the API/service layer.
   - `audit_logs` is strictly append-only (no `UPDATE` or `DELETE` endpoints).
   - **Ticket Visibility (`"All visible"`) & Action Rules:**
     - `Club Admin` can view all tickets.
     - **`leave_absence` and `access` tickets** (including their attachments) are visible **only** to `requester_id`, `assignee_id`, and `Club Admin`, **even if linked to a project**. Only a `Club Admin` can approve, reject, or resolve `leave_absence` and `access` tickets.
     - For all other ticket types, a `Member` can view a ticket under `"All visible"` (and via `/tickets/:ticketId`) **only if** they are `requester_id`, `assignee_id`, or (when `project_id IS NOT NULL`) a member of that project in `project_members`. (There are no teams in v1.)
     - Ticket requesters can view, reply to, and **close** their own ticket, **but cannot approve or reject it**.
   - **Attachment Download Authorization:**
     - `GET /api/v1/attachments/:id` MUST verify that the caller has read access to the parent `task` (project member, `club_wide` project visibility, or `Club Admin`) or parent `ticket` (using the strict ticket visibility rules above, including `leave_absence` / `access` restriction).

4. **`httpOnly` Cookie Sessions & CSRF Protection:**
   - Session tokens (256-bit CSPRNG, hashed in `sessions.session_token_hash`) are issued solely via `Set-Cookie` (`HttpOnly`, `SameSite=Lax`, `Secure` in production, `Path=/`).
   - No tokens in `localStorage`, `sessionStorage`, or URL query strings.
   - State-changing endpoints (`POST`, `PUT`, `PATCH`, `DELETE`) require CSRF validation (double-submit `X-CSRF-Token` header or strict `Origin` check `[ASSUMPTION]`).
   - Logout, session revocation (*Log out of this device*), suspension, and admin 2FA reset revoke matching `sessions` rows (`revoked_at = now()`).

5. **File Uploads, Markdown & Email Dispatch:**
   - Task and ticket attachments (≤ 10 MB) are validated via magic bytes, stored outside webroot with UUID keys, and served with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff` (avatar upload removed; UI renders a first-letter initial circle). `[ASSUMPTION]`
   - User text is stored as typed (only markdown links with `javascript:`, `vbscript:`, or `data:` URLs are neutralized) and must be rendered as escaped text, never raw HTML; only `http(s)` links are clickable.
   - Emails (invitations, notification alerts) print to stdout/console in development (`ENV=development`) and send via SMTP in production (`ENV=production`). They are sent in the background after the database commit; delivery failures are logged and never fail the request.

---

## 6. Tech Stack

| Layer | Technology | Notes |
| --- | --- | --- |
| **Frontend** | **React + Vite + Tailwind CSS** | Uses Stitch design tokens (`foss-green: #1DB954`, `near-black: #0D0D0D`, `page-bg: #F7F8F7`, `Inter`, `JetBrains Mono`, `Material Symbols Outlined`). |
| **Frontend Routing & Data** `[ASSUMPTION]` | React Router, TanStack Query | SPA routing + server-state fetching with `credentials: 'include'`. |
| **Backend** | **FastAPI** (Python 3.12 `[ASSUMPTION]`) | REST API (`/api/v1/...`), Pydantic v2 schemas, `Depends(...)` auth/RBAC guards, CLI scripts (`seed.py`, `recover_admin_2fa.py`). |
| **Database & ORM** | **SQLite + SQLAlchemy 2.x** (+ Alembic `[ASSUMPTION]`) | SQLite WAL mode + `PRAGMA foreign_keys=ON`. |
| **Auth, 2FA & Email** `[ASSUMPTION]` | `authlib` + `httpx`, `pyotp`, `qrcode`, `cryptography` (Fernet), `aiosmtplib`/`smtplib` | Google OIDC, TOTP + backup codes, encrypted TOTP secrets, console email logger in dev / SMTP in prod. |

---

## 7. Phased Build Plan

| Phase | Scope | Deliverables |
| --- | --- | --- |
| **Phase 1: Foundation, Dev Login, Sessions, Roles & Members** | Core security, dev auth, and administration (Google OAuth & 2FA deferred to Phase 4). | • Temporary email/password dev login (`ENV=development` only, shared `DEV_LOGIN_PASSWORD` from `.env`, startup refusal in production)<br>• `httpOnly` cookie sessions + CSRF + backend `Depends(...)` role/permission checks from the start<br>• Seed script (`admin@test.local`, `member@test.local`, `member2@test.local`, `suspended@test.local`, default roles/permissions, `club_settings`)<br>• `Roles and Permissions` (`Club Admin` fixed; `Member` editable with guardrails), `Members Management`, `Invite Member Modal` & `Edit Member (Drawer)` *(project selection hidden until Phase 2; last-admin guard included)*<br>• `Profile Setup Wizard` *(Step 3 project picker hidden until Phase 2)*, `My Profile and Settings` (Profile, Notifications prefs, Sessions), `Club Settings` (no Transfer Ownership), `Audit Log` |
| **Phase 2: Projects & Tasks** | Core project and Kanban delivery workflows. | • `My Projects` (+ Empty State), `All Projects (Admin)`, `Create or Edit Project`<br>• `Project Overview` (with simple `Members` tab), `Project Settings`<br>• Enable project selection in `Invite Member Modal`, `Edit Member (Drawer)`, and `Profile Setup Wizard`<br>• `Project Board (Kanban)` with drag-and-drop, `Create Task Modal`, `Task Detail (Drawer)` (subtasks, comments, attachments with parent access check)<br>• `My Tasks` (Table and Calendar views) |
| **Phase 3: Tickets** | Internal support, access, review, bug, and leave ticketing. | • `Tickets List` (`Assigned to me`, `Raised by me`, `All visible` — `leave_absence`/`access` restricted to requester, assignee, and `Club Admin`)<br>• `Create Ticket` (with attachments)<br>• `Ticket Detail` (conversation thread, status transitions, activity; only `Club Admin` can approve/reject/resolve `leave_absence` and `access`)<br>• `All Tickets (Admin)` (KPIs, filters, bulk reassign/close) |
| **Phase 4: Google OAuth, 2FA, Sprints, Retros, Notifications & Polish** | Pre-deployment auth/2FA, agile rituals, discovery, dashboards, and public/system pages. | • **Mandatory before deployment:** Invite-only Google OAuth 2.0 login + `Accept Invitation`, mandatory TOTP 2FA setup (`/onboarding/2fa-setup`), 8 hashed backup codes, `/verify-2fa` (with TOTP anti-replay), 2FA step-up rotation, admin 2FA reset, and server-side CLI admin 2FA recovery script; disable/remove temporary dev login<br>• `Sprints List`, `Sprint Detail and Planning` (including `Backlog` project tab reuse), `Sprint Retrospective` (cards, 3-vote limit, action items)<br>• `Notifications Centre` + topbar bell + console/SMTP email alerts<br>• `Global Search Results`, `Team Directory`, `Member Profile`<br>• `Member Dashboard`, `Admin Dashboard`<br>• `Public Landing Page` + static `/terms`, `/privacy`, `/code-of-conduct` pages + `Help and Contact`<br>• `Workspace Loading`, `Dashboard (Skeleton Loading)`, `404`, `403`, `500`, `Session Expired`, `Maintenance` |

---

## 8. Out-of-Scope Items

1. **All Password & Password-Reset Flows:** `Forgot Password`, `Forgot Password (Success)`, `Set New Password`, `Remember me`, `Change password` (*My Profile and Settings*), `Reset password` (*Members Management*), password inputs on `Login` & `Accept Invitation`, and password-reset FAQ on `Help and Contact`.
2. **Email-Based 2FA OTP & `Resend code`:** Replaced strictly by authenticator app (TOTP) and backup codes.
3. **Removed Roles & Ownership Transfer:** `Super Admin`, `Observer`, custom roles (`+ New role`), and `Transfer Ownership` (*Club Settings*).
4. **Deferred / Excluded Admin & Project Features (v2+):**
   - `Teams` / `assignee_team` ticket routing (no teams in v1)
   - `Import CSV` on *Members Management*
   - Matrix / Discord `Webhooks` on *Club Settings*
   - `Files` and `Activity` sub-tabs on *Project Overview / Board*
5. **Self-Service Public Registration & Disableable 2FA:** Uninvited users cannot sign up; no user can turn off 2FA.
6. **Live GitHub/GitLab API Sync & WebSockets:** Repo URLs are metadata links only; UI updates use HTTP requests/refetching rather than WebSockets. `[ASSUMPTION]`
7. **Backend Event RSVP Management:** Event `RSVP` on *Public Landing Page* is an external link.
8. **Mobile Native Apps / Offline Mode:** Responsive web application only (fully responsive and usable from 360 px phones to large desktop screens, with zero horizontal page overflow).

---

## 9. Open Questions

None — all specification ambiguities have been resolved. Remaining `[ASSUMPTION]` markers denote standard engineering defaults (proposed SPA route paths, SQLite column names/types, rate-limit thresholds, and Python/React helper libraries) that can be adjusted during Phase 1 implementation if desired.
