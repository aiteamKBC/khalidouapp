from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

INSECURE_DEFAULT_SECRET = "change-me-in-development"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_env: str = Field(default="development", alias="APP_ENV")
    app_name: str = Field(default="Khaliduo", alias="APP_NAME")
    employee_day_ribbon_enabled: bool = Field(default=False, alias="EMPLOYEE_DAY_RIBBON_ENABLED")
    # Spec 023. While off, no route, screen or behaviour of the feature exists.
    auction_houses_enabled: bool = Field(default=False, alias="AUCTION_HOUSES_ENABLED")
    database_url: str = Field(default="", alias="DATABASE_URL")
    database_pool_size: int = Field(default=10, alias="DATABASE_POOL_SIZE")
    database_max_overflow: int = Field(default=2, alias="DATABASE_MAX_OVERFLOW")
    database_pool_timeout_seconds: int = Field(default=30, alias="DATABASE_POOL_TIMEOUT_SECONDS")
    api_thread_pool_size: int = Field(default=12, ge=4, le=32, alias="API_THREAD_POOL_SIZE")
    agent_ingestion_concurrency: int = Field(
        default=8,
        ge=1,
        le=24,
        alias="AGENT_INGESTION_CONCURRENCY",
    )
    jwt_secret_key: str = Field(default=INSECURE_DEFAULT_SECRET, alias="JWT_SECRET_KEY")
    jwt_access_token_expire_minutes: int = Field(
        default=30, alias="JWT_ACCESS_TOKEN_EXPIRE_MINUTES"
    )
    jwt_refresh_token_expire_days: int = Field(default=7, alias="JWT_REFRESH_TOKEN_EXPIRE_DAYS")
    device_token_secret: str = Field(default=INSECURE_DEFAULT_SECRET, alias="DEVICE_TOKEN_SECRET")
    salary_encryption_key: str = Field(default="", alias="SALARY_ENCRYPTION_KEY")
    hci_content_storage_path: Path = Field(
        default=Path("./storage/hci-content"), alias="HCI_CONTENT_STORAGE_PATH"
    )
    hci_collection_enabled: bool = Field(default=False, alias="HCI_COLLECTION_ENABLED")
    hci_confidential_collection_enabled: bool = Field(
        default=False, alias="HCI_CONFIDENTIAL_COLLECTION_ENABLED"
    )
    # Spec 013 employee assessments. Off by default: every /assessments and
    # /exam-station route answers 404 until the environment enables it.
    assessments_enabled: bool = Field(default=False, alias="ASSESSMENTS_ENABLED")
    # Spec 024: false pauses the worker's month snapshots, backfill and freezing only.
    questionnaire_months_enabled: bool = True
    # Spec 014 candidate assessments. Off by default and only effective while
    # ASSESSMENTS_ENABLED is on (see app.domain.assessments.candidates).
    candidates_enabled: bool = Field(default=False, alias="CANDIDATES_ENABLED")
    candidate_account_days: int = Field(default=14, ge=1, le=90, alias="CANDIDATE_ACCOUNT_DAYS")
    candidate_code_hours: int = Field(default=8, ge=1, le=24, alias="CANDIDATE_CODE_HOURS")
    candidate_retention_months: int = Field(
        default=6, ge=1, le=36, alias="CANDIDATE_RETENTION_MONTHS"
    )
    # Total screenshot pause per employee per survey window or check-in.
    assessment_capture_pause_cap_minutes: int = Field(
        default=30, ge=1, le=240, alias="ASSESSMENT_CAPTURE_PAUSE_CAP_MINUTES"
    )
    # Backend-only. Never a VITE_* variable, never logged or returned.
    work_support_targets: dict[str, SecretStr] = Field(default_factory=dict, alias="KHALIDUO_WORK_SUPPORT_TARGETS")
    task_draft_key: SecretStr = Field(default=SecretStr(""), alias="KHALIDUO_TASK_DRAFT_KEY")
    openai_api_key: SecretStr = Field(default=SecretStr(""), alias="OPENAI_API_KEY")
    openai_base_url: str = Field(default="https://api.openai.com/v1", alias="OPENAI_BASE_URL")
    # Empty model = plan generation reports "not configured" (owner decision pending).
    openai_plan_model: str = Field(default="", alias="OPENAI_PLAN_MODEL")
    openai_plan_temperature: float = Field(
        default=0.2, ge=0, le=1.5, alias="OPENAI_PLAN_TEMPERATURE"
    )
    openai_plan_timeout_seconds: float = Field(
        default=45, ge=5, le=180, alias="OPENAI_PLAN_TIMEOUT_SECONDS"
    )
    # Owner request 13 Dec (part B): the survey reading has its own model. Empty =
    # the reading shows "not configured". Uses the same key and client as plans.
    openai_survey_model: str = Field(default="", alias="OPENAI_SURVEY_MODEL")
    # Marking of written exam answers. Empty = use OPENAI_PLAN_MODEL; when that is
    # empty too the page shows "not set up" and people mark by hand.
    openai_marking_model: str = Field(default="", alias="OPENAI_MARKING_MODEL")
    # Owner decision 14 Dec: "ai" marking marks written answers in the worker.
    # Each OpenAI call gives up after this many seconds (3 tries per call).
    openai_marking_timeout_seconds: float = Field(
        default=45, ge=5, le=180, alias="OPENAI_MARKING_TIMEOUT_SECONDS"
    )
    # Spec 016: the AI manager summary of an assessment report. Empty = use
    # OPENAI_PLAN_MODEL; when that is empty too the page shows "not set up".
    openai_report_model: str = Field(default="", alias="OPENAI_REPORT_MODEL")
    openai_report_timeout_seconds: float = Field(
        default=90, ge=5, le=180, alias="OPENAI_REPORT_TIMEOUT_SECONDS"
    )
    # Spec 024: the AI personal analysis. Empty = use OPENAI_PLAN_MODEL; when that
    # is empty too the page shows "not set up".
    openai_personal_model: str = Field(default="", alias="OPENAI_PERSONAL_MODEL")
    openai_personal_timeout_seconds: float = Field(
        default=90, ge=5, le=180, alias="OPENAI_PERSONAL_TIMEOUT_SECONDS"
    )
    # Spec 018: bulk result exports. Files live here and are deleted 24 h after
    # they are ready. Up to ASSESSMENT_EXPORT_SYNC_LIMIT people build in the
    # request; more run in the background.
    # Spec 021: an exit from the exam page counts when the page is hidden or
    # loses focus for at least this long; shorter losses are ignored.
    assessment_exit_threshold_seconds: float = Field(
        default=3, ge=1, le=60, alias="ASSESSMENT_EXIT_THRESHOLD_SECONDS"
    )
    # Spec 021: Assessments > Logs entries older than this are deleted.
    assessment_log_retention_days: int = Field(
        default=365, ge=30, le=3650, alias="ASSESSMENT_LOG_RETENTION_DAYS"
    )
    # Spec 022: own-device exams from the tracker (no HR code on the assigned
    # computer). Tickets are single use; trackers below the minimum get none.
    assessment_own_device_min_agent_version: str = Field(
        default="2.0.24", alias="ASSESSMENT_OWN_DEVICE_MIN_AGENT_VERSION"
    )
    assessment_device_ticket_seconds: int = Field(
        default=60, ge=10, le=300, alias="ASSESSMENT_DEVICE_TICKET_SECONDS"
    )
    # The tracker holds its idle alert during an exam for at most the exam's
    # time limit plus this many minutes.
    assessment_exam_hold_grace_minutes: int = Field(
        default=5, ge=0, le=60, alias="ASSESSMENT_EXAM_HOLD_GRACE_MINUTES"
    )
    # Spec 022: job descriptions.
    job_description_reminder_days: int = Field(
        default=3, ge=1, le=60, alias="JOB_DESCRIPTION_REMINDER_DAYS"
    )
    job_description_storage_path: Path = Field(
        default=Path("./storage/job-descriptions"), alias="JOB_DESCRIPTION_STORAGE_PATH"
    )
    assessment_export_storage_path: Path = Field(
        default=Path("./storage/assessment-exports"), alias="ASSESSMENT_EXPORT_STORAGE_PATH"
    )
    assessment_export_sync_limit: int = Field(
        default=25, ge=1, le=200, alias="ASSESSMENT_EXPORT_SYNC_LIMIT"
    )
    assessment_export_ttl_hours: int = Field(
        default=24, ge=1, le=168, alias="ASSESSMENT_EXPORT_TTL_HOURS"
    )
    cors_origins: list[str] = Field(
        default=[
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:5174",
            "http://127.0.0.1:5174",
        ],
        alias="CORS_ORIGINS",
    )
    screenshot_storage_type: str = Field(default="local", alias="SCREENSHOT_STORAGE_TYPE")
    screenshot_storage_path: Path = Field(
        default=Path("./storage/screenshots"), alias="SCREENSHOT_STORAGE_PATH"
    )
    desktop_installer_path: Path = Field(
        default=Path("../frontend/desktop-agent/release-khaliduo/KhaliduoSetup.exe"),
        alias="DESKTOP_INSTALLER_PATH",
    )
    desktop_update_directory: Path = Field(
        default=Path("../frontend/desktop-agent/release-khaliduo"),
        alias="DESKTOP_UPDATE_DIRECTORY",
    )
    screenshot_max_file_size_mb: int = Field(default=10, alias="SCREENSHOT_MAX_FILE_SIZE_MB")
    # Location used to compute Dhuhr/Asr for prayer-anchored breaks (default Tanta).
    prayer_latitude: float = Field(default=30.7865, ge=-66, le=66, alias="PRAYER_LATITUDE")
    prayer_longitude: float = Field(default=31.0004, ge=-180, le=180, alias="PRAYER_LONGITUDE")
    screenshot_max_pixels: int = Field(
        default=80_000_000,
        ge=1,
        alias="SCREENSHOT_MAX_PIXELS",
    )
    screenshot_max_dimension: int = Field(
        default=16_384,
        ge=1,
        alias="SCREENSHOT_MAX_DIMENSION",
    )
    default_screenshot_interval_minutes: int = Field(
        default=10, alias="DEFAULT_SCREENSHOT_INTERVAL_MINUTES"
    )
    default_screenshots_per_interval: int = Field(
        default=1, alias="DEFAULT_SCREENSHOTS_PER_INTERVAL"
    )
    default_idle_threshold_minutes: int = Field(default=15, alias="DEFAULT_IDLE_THRESHOLD_MINUTES")
    default_offline_threshold_minutes: int = Field(
        default=3, alias="DEFAULT_OFFLINE_THRESHOLD_MINUTES"
    )
    # Oldest desktop agent whose reported active/idle counters are trusted across
    # long heartbeat gaps, and the floor below which the heartbeat reports an
    # update-required state. Releases <= 1.1.95 over-counted sleep/hibernate
    # freezes as active work (commit 09a209b); 1.1.96 fixed it with trackingTick.
    required_agent_version: str = Field(default="1.1.96", alias="REQUIRED_AGENT_VERSION")
    # Tell every desktop agent older than the published installer (latest.yml in
    # DESKTOP_UPDATE_DIRECTORY) to update now. Only affects the update-required
    # signal, never counter trust.
    force_latest_agent_update: bool = Field(default=True, alias="FORCE_LATEST_AGENT_UPDATE")
    default_screenshot_retention_days: int = Field(
        default=30, ge=30, le=30, alias="DEFAULT_SCREENSHOT_RETENTION_DAYS"
    )
    screenshot_thumbnail_width: int = Field(default=480, alias="SCREENSHOT_THUMBNAIL_WIDTH")
    screenshot_storage_warning_percent: int = Field(
        default=75, alias="SCREENSHOT_STORAGE_WARNING_PERCENT"
    )
    screenshot_cleanup_interval_hours: int = Field(
        default=6, alias="SCREENSHOT_CLEANUP_INTERVAL_HOURS"
    )

    # Outbound email. Preferred transport: Microsoft Graph (client-credentials
    # app; Exchange Online retired basic SMTP AUTH). Falls back to SMTP if only
    # SMTP_* is set, else logs to console (safe dev default; nothing breaks).
    graph_tenant_id: str = Field(default="", alias="GRAPH_TENANT_ID")
    graph_client_id: str = Field(default="", alias="GRAPH_CLIENT_ID")
    graph_client_secret: str = Field(default="", alias="GRAPH_CLIENT_SECRET")
    graph_sender: str = Field(default="", alias="GRAPH_SENDER")
    smtp_host: str = Field(default="", alias="SMTP_HOST")
    smtp_port: int = Field(default=587, alias="SMTP_PORT")
    smtp_user: str = Field(default="", alias="SMTP_USER")
    smtp_password: str = Field(default="", alias="SMTP_PASSWORD")
    smtp_from: str = Field(default="", alias="SMTP_FROM")
    smtp_use_tls: bool = Field(default=True, alias="SMTP_USE_TLS")
    email_cooldown_minutes: int = Field(default=15, alias="EMAIL_COOLDOWN_MINUTES")
    password_reset_email_cooldown_seconds: int = Field(
        default=30,
        ge=1,
        alias="PASSWORD_RESET_EMAIL_COOLDOWN_SECONDS",
    )
    password_reset_expire_minutes: int = Field(default=30, alias="PASSWORD_RESET_EXPIRE_MINUTES")
    employee_invitation_expire_hours: int = Field(
        default=24, alias="EMPLOYEE_INVITATION_EXPIRE_HOURS"
    )
    email_allowed_recipients: str = Field(default="", alias="EMAIL_ALLOWED_RECIPIENTS")
    email_logo_url: str = Field(default="", alias="EMAIL_LOGO_URL")
    email_support_address: str = Field(default="", alias="EMAIL_SUPPORT_ADDRESS")
    app_public_url: str = Field(default="http://localhost:5174", alias="APP_PUBLIC_URL")
    trusted_proxy_ips: list[str] = Field(default=["127.0.0.1", "::1"], alias="TRUSTED_PROXY_IPS")
    ip_geolocation_url: str = Field(
        default="https://ipwho.is/{ip}",
        alias="IP_GEOLOCATION_URL",
    )
    ip_geolocation_timeout_seconds: float = Field(
        default=2.0,
        ge=0.25,
        le=10.0,
        alias="IP_GEOLOCATION_TIMEOUT_SECONDS",
    )
    ip_geolocation_retry_minutes: int = Field(
        default=15,
        ge=1,
        le=1440,
        alias="IP_GEOLOCATION_RETRY_MINUTES",
    )

    @field_validator("cors_origins", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: str | list[str]) -> list[str]:
        if isinstance(value, list):
            return value
        if not value:
            return []
        return [origin.strip() for origin in value.split(",") if origin.strip()]

    @field_validator("trusted_proxy_ips", mode="before")
    @classmethod
    def parse_trusted_proxy_ips(cls, value: str | list[str]) -> list[str]:
        if isinstance(value, list):
            return value
        if not value:
            return []
        return [address.strip() for address in value.split(",") if address.strip()]

    @model_validator(mode="after")
    def reject_insecure_production_secrets(self) -> "Settings":
        if self.app_env.lower() == "production":
            if self.jwt_secret_key == INSECURE_DEFAULT_SECRET or len(self.jwt_secret_key) < 32:
                raise ValueError(
                    "JWT_SECRET_KEY must be a secret of at least 32 characters in production."
                )
            if (
                self.device_token_secret == INSECURE_DEFAULT_SECRET
                or len(self.device_token_secret) < 32
            ):
                raise ValueError(
                    "DEVICE_TOKEN_SECRET must be a secret of at least 32 characters in production."
                )
            if len(self.salary_encryption_key) < 32:
                raise ValueError(
                    "SALARY_ENCRYPTION_KEY must be at least 32 characters in production."
                )
            if not self.database_url:
                raise ValueError("DATABASE_URL must be configured in production.")
            if not self.cors_origins or "*" in self.cors_origins:
                raise ValueError("CORS_ORIGINS must contain explicit HTTPS origins in production.")
            for origin in self.cors_origins:
                parsed_origin = urlsplit(origin)
                if (
                    parsed_origin.scheme != "https"
                    or not parsed_origin.netloc
                    or parsed_origin.path not in {"", "/"}
                    or parsed_origin.query
                    or parsed_origin.fragment
                ):
                    raise ValueError(
                        "CORS_ORIGINS must contain only explicit HTTPS origins in production."
                    )
            public_url = urlsplit(self.app_public_url)
            if public_url.scheme != "https" or not public_url.netloc:
                raise ValueError("APP_PUBLIC_URL must use HTTPS in production.")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
