"""Reusable attachment validation, storage, and download helpers (shared by tasks & Phase 3 tickets)."""

import io
import os
from pathlib import Path
import re
from typing import Optional
import unicodedata
from urllib.parse import quote
import uuid
import zipfile

from fastapi import HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session as DbSession, joinedload

from app.config import ROOT_DIR, settings
from app.models import Attachment, User

MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024  # 10 MB
_READ_CHUNK_BYTES = 256 * 1024

BACKEND_DIR = Path(__file__).resolve().parents[2]
WEB_DIR = ROOT_DIR / "frontend"

# Executable signatures that must always be rejected
_EXECUTABLE_PREFIXES = (
    b"\x7fELF",  # ELF Linux binary
    b"MZ",  # DOS / Windows PE executable / DLL
    b"\xfe\xed\xfa\xce",  # Mach-O 32-bit
    b"\xfe\xed\xfa\xcf",  # Mach-O 64-bit
    b"\xce\xfa\xed\xfe",  # Mach-O reverse 32-bit
    b"\xcf\xfa\xed\xfe",  # Mach-O reverse 64-bit
    b"\xca\xfe\xba\xbe",  # Mach-O fat / Java class
    b"\xbe\xba\xfe\xca",  # Mach-O reverse fat
    b"\x00asm",  # WebAssembly binary
    b"dex\n",  # Android DEX
)

# Dangerous HTML / SVG / XML / active-content patterns inside text payloads
_DANGEROUS_TEXT_RE = re.compile(
    r"<\s*(?:!doctype|!entity|html|head|title|body|script|style|iframe|object|"
    r"embed|svg|math|form|link|meta|base|frame|frameset|applet|template)\b"
    r"|<\s*\?xml\b"
    r"|xmlns\s*=\s*['\"]http://www\.w3\.org/2000/svg['\"]"
    r"|\bon(?:load|error|click|dblclick|mousedown|mouseover|focus|blur|submit|"
    r"change|input|keydown|keyup)\s*="
    r"|\b(?:javascript|vbscript)\s*:",
    re.IGNORECASE,
)

# Control characters invalid in plain UTF-8 text (keeps \t, \n, \r)
_BINARY_CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def get_upload_root() -> Path:
    """Resolve attachment storage directory, ensuring it is outside the frontend web folder."""
    raw = Path(settings.upload_dir)
    resolved = raw.resolve() if raw.is_absolute() else (BACKEND_DIR / raw).resolve()
    web_resolved = WEB_DIR.resolve()
    if resolved == web_resolved or web_resolved in resolved.parents:
        raise RuntimeError("UPLOAD_DIR must reside outside the frontend web directory.")
    resolved.mkdir(parents=True, exist_ok=True)
    return resolved


def sanitize_filename(raw_filename: Optional[str]) -> str:
    """Strip path traversal components, control characters, and header-unsafe characters."""
    name = (raw_filename or "").replace("\\", "/")
    base = os.path.basename(name)
    normalized = unicodedata.normalize("NFKC", base)
    # Remove control chars, quotes, and special path/header delimiters
    cleaned = re.sub(r"[\x00-\x1f\x7f\"';/\\]", "", normalized).strip()
    cleaned = re.sub(r"\s+", " ", cleaned).lstrip(".")
    if not cleaned:
        return "attachment"
    if len(cleaned) > 180:
        stem, dot, ext = cleaned.rpartition(".")
        if dot and len(ext) <= 16 and stem:
            cleaned = f"{stem[:180 - len(ext) - 1]}.{ext}"
        else:
            cleaned = cleaned[:180]
    return cleaned


def detect_approved_mime_type(data: bytes) -> str:
    """Inspect file bytes (ignoring filename/extension) and return approved MIME or raise HTTPException."""
    if not data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty.",
        )

    if len(data) > MAX_ATTACHMENT_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="File exceeds the 10 MB maximum attachment size.",
        )

    # 1. Reject executables and shebang scripts first
    if data.startswith(_EXECUTABLE_PREFIXES) or data.lstrip().startswith(b"#!"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Executable files and scripts are not allowed.",
        )

    # 2. Approved raster images (PNG, JPEG, GIF, WebP — never SVG)
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"

    # 3. Approved PDF
    if data.startswith(b"%PDF-"):
        return "application/pdf"

    # 4. Approved ZIP archives
    if data.startswith((b"PK\x03\x04", b"PK\x05\x06")) and zipfile.is_zipfile(io.BytesIO(data)):
        return "application/zip"

    # 5. Approved plain text (strict UTF-8 without NUL/control bytes or HTML/SVG/XML/XSS)
    if b"\x00" not in data:
        try:
            decoded = data.decode("utf-8")
        except UnicodeDecodeError:
            decoded = None

        if decoded is not None and not _BINARY_CONTROL_RE.search(decoded):
            if _DANGEROUS_TEXT_RE.search(decoded):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="HTML, SVG, XML, and script files are not allowed.",
                )
            return "text/plain"

    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Unsupported file type. Allowed by content: PNG, JPEG, GIF, WebP, PDF, ZIP, and plain text.",
    )


async def read_upload_bounded(upload_file: UploadFile) -> bytes:
    """Read an UploadFile up to MAX_ATTACHMENT_BYTES + 1 to enforce the 10 MB cap cleanly."""
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await upload_file.read(_READ_CHUNK_BYTES)
        if not chunk:
            break
        total += len(chunk)
        if total > MAX_ATTACHMENT_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="File exceeds the 10 MB maximum attachment size.",
            )
        chunks.append(chunk)
    return b"".join(chunks)


def store_attachment_bytes(
    db: DbSession,
    *,
    entity_type: str,
    entity_id: int,
    uploader: User,
    raw_bytes: bytes,
    declared_filename: Optional[str],
) -> Attachment:
    """Validate content, sanitize name, write random key outside webroot, and flush Attachment row."""
    mime_type = detect_approved_mime_type(raw_bytes)
    safe_name = sanitize_filename(declared_filename)
    storage_key = uuid.uuid4().hex

    upload_root = get_upload_root()
    target_path = (upload_root / storage_key).resolve()
    if target_path.parent != upload_root:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid storage path.",
        )

    target_path.write_bytes(raw_bytes)
    try:
        record = Attachment(
            entity_type=entity_type,
            entity_id=entity_id,
            uploader_id=uploader.id,
            original_filename=safe_name,
            storage_key=storage_key,
            mime_type=mime_type,
            size_bytes=len(raw_bytes),
        )
        db.add(record)
        db.flush()
        return record
    except Exception:
        target_path.unlink(missing_ok=True)
        raise


def list_entity_attachments(
    db: DbSession, entity_type: str, entity_id: int
) -> list[Attachment]:
    """List attachments for any task, ticket, or ticket_message."""
    return db.scalars(
        select(Attachment)
        .options(joinedload(Attachment.uploader))
        .where(Attachment.entity_type == entity_type, Attachment.entity_id == entity_id)
        .order_by(Attachment.created_at.asc(), Attachment.id.asc())
    ).all()


def get_attachment_file_path(attachment: Attachment) -> Path:
    """Resolve and verify stored file path on disk inside upload root."""
    upload_root = get_upload_root()
    target_path = (upload_root / attachment.storage_key).resolve()
    if target_path.parent != upload_root or not target_path.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Attachment file not found.",
        )
    return target_path


def delete_attachment_record(db: DbSession, attachment: Attachment) -> None:
    """Delete DB row and remove stored file from disk."""
    upload_root = get_upload_root()
    target_path = (upload_root / attachment.storage_key).resolve()
    db.delete(attachment)
    db.flush()
    if target_path.parent == upload_root:
        target_path.unlink(missing_ok=True)


def delete_entity_attachments(db: DbSession, entity_type: str, entity_id: int) -> None:
    """Delete all attachments for an entity (e.g., when a task or ticket is deleted)."""
    items = list_entity_attachments(db, entity_type, entity_id)
    for item in items:
        delete_attachment_record(db, item)


def build_attachment_download_response(attachment: Attachment) -> FileResponse:
    """Build a hardened FileResponse forcing attachment download and nosniff."""
    file_path = get_attachment_file_path(attachment)
    ascii_fallback = (
        attachment.original_filename.encode("ascii", "ignore").decode("ascii").strip()
        or "attachment"
    )
    ascii_fallback = ascii_fallback.replace('"', "").replace("\\", "")
    utf8_name = quote(attachment.original_filename)
    headers = {
        "Content-Disposition": (
            f'attachment; filename="{ascii_fallback}"; filename*=UTF-8\'\'{utf8_name}'
        ),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
    }
    return FileResponse(
        path=str(file_path),
        media_type=attachment.mime_type,
        headers=headers,
    )
