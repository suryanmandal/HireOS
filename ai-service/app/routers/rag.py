from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, UploadFile

from app.config import get_settings
from app.errors import ApiError
from app.rag.ingest import delete_policy_document, ingest_policy_document, list_policy_documents
from app.rag.retriever import RagQueryRequest, RagQueryResponse, query_policy_copilot
from app.services.auth import ALL_ROLES, require_roles
from app.services.rate_limit import check_rate_limit

router = APIRouter(prefix="/api/v1/rag", tags=["rag"])


@router.get(
    "/documents",
    dependencies=[Depends(check_rate_limit), Depends(require_roles(*ALL_ROLES))],
)
def get_policy_documents() -> dict[str, object]:
    return {"documents": list_policy_documents()}


@router.post(
    "/ingest",
    status_code=201,
    dependencies=[Depends(check_rate_limit), Depends(require_roles("recruiter"))],
)
async def ingest_policy(
    file: UploadFile = File(..., description="HR Policy document (.pdf or .docx, <= 10 MB)"),
    uploaded_by: str | None = Form(None, description="Uploader email or identifier"),
) -> dict[str, object]:
    settings = get_settings()
    raw_bytes = await file.read(settings.max_upload_mb * 1024 * 1024 + 1)
    return ingest_policy_document(
        filename=file.filename,
        file_bytes=raw_bytes,
        uploaded_by=uploaded_by,
    )


@router.delete(
    "/documents/{document_id}",
    status_code=204,
    dependencies=[Depends(check_rate_limit), Depends(require_roles("recruiter"))],
)
def remove_policy_document(document_id: str) -> None:
    removed = delete_policy_document(document_id)
    if not removed:
        raise ApiError(404, "Policy document not found", code="DOCUMENT_NOT_FOUND", retryable=False)


@router.post(
    "/query",
    response_model=RagQueryResponse,
    dependencies=[Depends(check_rate_limit), Depends(require_roles(*ALL_ROLES))],
)
def query_policies(body: RagQueryRequest) -> RagQueryResponse:
    return query_policy_copilot(
        question=body.question,
        top_k=body.top_k,
        document_id=body.document_id,
    )
