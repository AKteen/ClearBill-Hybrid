import time
import uuid
from pathlib import Path
from urllib.parse import unquote, urlparse

import cloudinary
import cloudinary.uploader
import cloudinary.utils
import httpx

from app.config import CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET, CLOUDINARY_CLOUD_NAME

cloudinary.config(
    cloud_name=CLOUDINARY_CLOUD_NAME,
    api_key=CLOUDINARY_API_KEY,
    api_secret=CLOUDINARY_API_SECRET,
)


def upload_file(file_bytes: bytes, filename: str, folder: str = "clearbill") -> dict:
    suffix = Path(filename).suffix.lower()
    resource_type = "raw" if suffix == ".pdf" else "image"
    stem = Path(filename).stem or "invoice"
    # Raw assets keep their extension inside public_id; image assets get format handled by Cloudinary.
    public_id = f"{uuid.uuid4().hex}_{stem}{suffix}" if resource_type == "raw" else f"{uuid.uuid4().hex}_{stem}"
    result = cloudinary.uploader.upload(
        file_bytes,
        public_id=public_id,
        folder=folder,
        resource_type=resource_type,
        overwrite=False,
    )
    return {
        "url": result["secure_url"],
        "public_id": result["public_id"],
        "resource_type": result.get("resource_type") or resource_type,
    }


def download_stored(invoice: dict) -> bytes:
    url = invoice.get("cloudinary_url") or ""
    parsed = _from_url(url) if url else None

    public_id = invoice.get("cloudinary_public_id")
    resource_type = invoice.get("cloudinary_resource_type")
    url_format = ""

    if parsed:
        parsed_id, parsed_type, url_format = parsed
        if not public_id:
            public_id = parsed_id
        if not resource_type:
            resource_type = parsed_type

    if not public_id:
        raise ValueError("Invoice file is missing")

    file_type = (invoice.get("file_type") or "").lower()
    resource_type = resource_type or ("raw" if file_type == "pdf" else "image")

    if resource_type == "raw":
        download_format = ""
    else:
        normalized = "jpg" if file_type == "jpeg" else file_type
        download_format = url_format or normalized

    signed = cloudinary.utils.private_download_url(
        public_id,
        download_format,
        resource_type=resource_type,
        type="upload",
        expires_at=int(time.time()) + 120,
    )
    response = httpx.get(signed, timeout=30, follow_redirects=True)
    if response.status_code == 404 and url:
        # Fallback for legacy public URLs if signed params differ from stored format
        fallback = httpx.get(url, timeout=30, follow_redirects=True)
        fallback.raise_for_status()
        return fallback.content
    response.raise_for_status()
    return response.content


def download_file(url: str) -> bytes:
    return download_stored({"cloudinary_url": url})


def _from_url(url: str) -> tuple[str, str, str] | None:
    path = unquote(urlparse(url).path).strip("/")
    parts = path.split("/")
    if "upload" not in parts:
        return None
    index = parts.index("upload")
    resource_type = parts[index - 1] if index >= 1 else "image"
    rest = parts[index + 1 :]
    if rest and rest[0].startswith("v") and rest[0][1:].isdigit():
        rest = rest[1:]
    if not rest:
        return None

    joined = "/".join(rest)
    if resource_type != "raw" and "." in rest[-1]:
        base, ext = joined.rsplit(".", 1)
        return base, resource_type, ext.lower()
    return joined, resource_type, ""
