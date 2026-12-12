from __future__ import annotations

import io
from dataclasses import dataclass
from pathlib import Path

import docx
import pypdf

from app.errors import ApiError

PDF_MAGIC = b"%PDF-"
ZIP_MAGIC = b"PK"  # DOCX is an OpenXML zip container
ALLOWED_EXTENSIONS = {".pdf", ".docx"}


@dataclass
class ExtractedPage:
    page_number: int
    text: str


@dataclass
class ParsedDocument:
    filename: str
    file_size_bytes: int
    pages: list[ExtractedPage]

    @property
    def full_text(self) -> str:
        return "\n\n".join(p.text for p in self.pages if p.text.strip()).strip()


def validate_upload(filename: str | None, data: bytes, max_upload_mb: int = 10) -> str:
    """Validate extension, non-empty payload, <= 10 MB limit, and magic bytes before extraction."""
    safe_name = Path(filename or "upload.pdf").name.strip() or "upload.pdf"
    ext = Path(safe_name).suffix.lower()

    if ext not in ALLOWED_EXTENSIONS:
        raise ApiError(
            400,
            f"Unsupported file format '{ext or 'unknown'}'. Only .pdf and .docx files are accepted.",
            code="UNSUPPORTED_FILE_TYPE",
            retryable=False,
        )

    if not data:
        raise ApiError(400, "Uploaded file is empty.", code="EMPTY_FILE", retryable=False)

    max_bytes = max_upload_mb * 1024 * 1024
    if len(data) > max_bytes:
        raise ApiError(
            400,
            f"Uploaded file exceeds the {max_upload_mb} MB size limit.",
            code="FILE_TOO_LARGE",
            retryable=False,
        )

    if ext == ".pdf" and not data.startswith(PDF_MAGIC):
        raise ApiError(
            422,
            "Invalid PDF file header. Please upload a non-corrupted PDF document.",
            code="INVALID_PDF_HEADER",
            retryable=False,
        )

    if ext == ".docx" and not data.startswith(ZIP_MAGIC):
        raise ApiError(
            422,
            "Invalid DOCX file header. Please upload a valid Word (.docx) document.",
            code="INVALID_DOCX_HEADER",
            retryable=False,
        )

    return safe_name


def parse_document_bytes(filename: str | None, data: bytes, max_upload_mb: int = 10) -> ParsedDocument:
    safe_name = validate_upload(filename, data, max_upload_mb=max_upload_mb)
    ext = Path(safe_name).suffix.lower()
    pages: list[ExtractedPage] = []

    try:
        if ext == ".pdf":
            reader = pypdf.PdfReader(io.BytesIO(data))
            for idx, page in enumerate(reader.pages, start=1):
                content = (page.extract_text() or "").strip()
                if content:
                    pages.append(ExtractedPage(page_number=idx, text=content))
        else:
            document = docx.Document(io.BytesIO(data))
            paragraphs = [p.text.strip() for p in document.paragraphs if p.text and p.text.strip()]
            for table in document.tables:
                for row in table.rows:
                    cells = [cell.text.strip() for cell in row.cells if cell.text.strip()]
                    if cells:
                        paragraphs.append(" | ".join(cells))
            combined = "\n".join(paragraphs).strip()
            if combined:
                pages.append(ExtractedPage(page_number=1, text=combined))
    except ApiError:
        raise
    except Exception as exc:
        raise ApiError(
            422,
            f"Could not extract readable text from '{safe_name}': {exc}",
            code="CORRUPT_DOCUMENT",
            retryable=False,
        ) from exc

    if not pages or not any(p.text.strip() for p in pages):
        raise ApiError(
            422,
            f"'{safe_name}' contains no extractable text (it may be a scanned image or blank file).",
            code="NO_EXTRACTABLE_TEXT",
            retryable=False,
        )

    return ParsedDocument(filename=safe_name, file_size_bytes=len(data), pages=pages)
