from pathlib import Path

from fastapi import APIRouter
from fastapi.responses import FileResponse

from app.core.config import settings
from app.core.exceptions import ApiError


router = APIRouter(prefix="/downloads", tags=["downloads"])


@router.get("/windows")
def download_windows_installer():
    return _installer(settings.desktop_installer_path.resolve(), "KhaliduoSetup.exe")


@router.get("/windows/hr")
def download_hr_installer():
    # This file must never enter the employee auto-update allow-list.
    name = "KhaliduoHRSetup.exe"
    return _installer(settings.desktop_installer_path.resolve().parent / name, name)


def _installer(installer_path: Path, filename: str):
    if not installer_path.is_file():
        raise ApiError(
            "INSTALLER_NOT_AVAILABLE",
            "The Khaliduo Windows installer is not available yet.",
            503,
        )

    return FileResponse(
        installer_path,
        media_type="application/vnd.microsoft.portable-executable",
        filename=filename,
        headers={
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )
