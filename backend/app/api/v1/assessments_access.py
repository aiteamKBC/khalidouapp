"""Spec 013: which assessment screens and actions the signed-in admin has."""

from fastapi import APIRouter, Depends

from app.api.assessment_deps import Access
from app.api.hci_cache import no_store
from app.core.responses import success_response
from app.services.assessment_access import access_summary

# Not behind require_assessments_enabled: the sidebar asks whether to show.
router = APIRouter(prefix="/assessments", tags=["assessments"], dependencies=[Depends(no_store)])


@router.get("/access")
def access(access: Access):
    return success_response(access_summary(access))
