"""Validate a complete quality report against the exact current source contents."""

import argparse
import hashlib
import json
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

# Counts are minimum executed parameter variants for named business contracts,
# not a substitute for assertions. The independent oracle uses action-only
# expected seconds, so changing production logic cannot change its expectations.
CONTRACTS = [
    ("auth-refresh-lost-response", "playwright.xml", "lost refresh response survives document navigation", 1),
    ("auth-refresh-logout-browser", "playwright.xml", "logout while the first refresh response is delayed", 1),
    ("auth-refresh-late-profile", "playwright.xml", "delayed same-account profile refresh keeps the newer pair", 1),
    ("auth-refresh-parallel-retries", "postgres-http.xml", "test_parallel_refresh_retries_return_the_same_child", 1),
    ("auth-refresh-logout-race", "postgres-http.xml", "test_first_refresh_racing_stale_logout_leaves_no_recoverable_child", 1),
    ("auth-refresh-password-races", "postgres-http.xml", "test_refresh_racing_self_password_revocation_cannot_escape", 2),
    ("auth-refresh-retry-key", "backend.xml", "test_recovery_requires_the_original_request_key", 2),
    ("auth-refresh-retry-bound", "backend.xml", "test_refresh_recovery_has_a_fixed_bounded_window", 2),
    ("isolated-test-ports", "e2e-harness.xml", "test service offsets isolate all loopback ports", 1),
    ("workspace-process-ownership", "e2e-harness.xml", "workspace command ownership refuses nested worktrees", 1),
    ("task-points-fractional-shares", "dashboard.xml", "valid fractional splits remain exact", 1),
    ("task-points-kanban-award-history", "task-delivery-browser.xml", "Kanban points, employee testing", 1),
    ("task-points-employee-request", "task-delivery-browser.xml", "employee requests can be approved", 1),
    ("task-points-shared-revisions", "task-delivery-browser.xml", "shared creative work returns", 1),
    ("task-points-optional-creativity", "task-delivery-browser.xml", "optional creativity does not block", 1),
    ("task-points-lost-response", "task-delivery-browser.xml", "lost correction response can retry", 1),
    ("task-points-auction-winner", "task-delivery-browser.xml", "closed team auction respects", 1),
    ("task-points-auction-recovery", "task-delivery-browser.xml", "empty selected auctions can reopen", 1),
    ("task-points-desktop-handoff", "task-delivery-browser.xml", "desktop light default, task badge", 1),
    # Spec 023: auction houses on, then off again on the same data.
    ("auction-houses-sealed-bid-and-reasoned-award", "auction-houses-on-browser.xml", "houses: a published task takes one sealed bid each", 1),
    ("auction-houses-no-other-bid-in-traffic", "auction-houses-on-browser.xml", "houses: nothing an employee's browser receives holds", 1),
    ("auction-houses-bulk-award", "auction-houses-on-browser.xml", "houses: a quantity is divided between bidders", 1),
    ("auction-houses-split-award", "auction-houses-on-browser.xml", "houses: a task in parts is awarded part by part", 1),
    ("auction-houses-routine-next-version", "auction-houses-on-browser.xml", "houses: the next version of a routine is published", 1),
    ("auction-houses-work-taken-back", "auction-houses-on-browser.xml", "houses: work taken back shows who bid before", 1),
    ("auction-houses-strikes-and-ban", "auction-houses-on-browser.xml", "houses: an admin lifts a ban", 1),
    ("auction-houses-dashboard-screens", "auction-houses-on-browser.xml", "houses: every dashboard screen opens clean in", 2),
    ("auction-houses-portal-screens", "auction-houses-on-browser.xml", "houses: every portal screen opens clean in", 2),
    ("auction-houses-long-column", "auction-houses-on-browser.xml", "houses: 150 cards in one column in the", 2),
    ("auction-houses-tracker-long-column", "auction-houses-on-browser.xml", "tracker: 150 cards in one column", 1),
    ("auction-houses-tracker-screens", "auction-houses-on-browser.xml", "tracker: an employee of a house opens every screen", 1),
    ("auction-houses-tracker-no-house", "auction-houses-on-browser.xml", "tracker: an employee in no house has the Work view", 1),
    ("auction-houses-tracker-manager", "auction-houses-on-browser.xml", "tracker: a house manager without a dashboard account", 1),
    ("auction-houses-manager-view", "auction-houses-on-browser.xml", "manage houses: ", 9),
    ("auction-houses-capped-drop", "auction-houses-on-browser.xml", "houses: a card dropped on a capped column stays there", 1),
    ("auction-houses-capped-drop-refused", "auction-houses-on-browser.xml", "houses: a manager who drops a card on a capped column", 1),
    ("auction-houses-column-dark", "auction-houses-on-browser.xml", "houses: the page of a column can be read in the dark", 1),
    ("auction-houses-one-house", "auction-houses-on-browser.xml", "houses: somebody in exactly one house opens its board", 1),
    ("auction-houses-tracker-journey", "auction-houses-on-browser.xml", "houses: one task from the sealed bid in the tracker", 1),
    ("auction-houses-tracker-arabic", "auction-houses-on-browser.xml", "houses: the work screens of the tracker open in Arabic", 1),
    ("auction-houses-leaderboard-month-and-all-time", "auction-houses-on-browser.xml", "houses: last month's leaderboard differs from all time", 1),
    ("auction-houses-place-against-the-average", "auction-houses-on-browser.xml", "houses: a person stands against the average of the house", 1),
    ("auction-houses-helper-declines-and-shares-again", "auction-houses-on-browser.xml", "houses: a helper declines, the shares are set again", 1),
    ("auction-houses-bidding-manager-stays-sealed", "auction-houses-on-browser.xml", "houses: a manager who bids never receives the other bids", 1),
    ("auction-houses-acceptor-screenshots-by-rule", "auction-houses-on-browser.xml", "houses: an acceptor sees the screenshots only where", 1),
    ("auction-houses-files-on-bid-and-delivery", "auction-houses-on-browser.xml", "houses: a file travels with a bid and with a delivery", 1),
    ("auction-houses-rule-from-the-publish-form", "auction-houses-on-browser.xml", "houses: a rule changed while publishing stays with the task", 1),
    ("auction-houses-migrations-up", "postgres-http.xml", "test_auction_migrations_keep_every_old_row_on_the_way_up", 1),
    ("auction-houses-migrations-down-and-up", "postgres-http.xml", "test_auction_migrations_go_down_step_by_step_and_up_again", 1),
    ("auction-houses-migrations-refused", "postgres-http.xml", "test_auction_migrations_refuse_to_go_down_over_house_work", 9),
    ("auction-houses-off-after-upgrade", "postgres-http.xml", "test_old_screens_answer_on_the_upgraded_database_with_the_feature_off", 1),
    ("auction-houses-off-dashboard", "auction-houses-off-browser.xml", "houses off: the dashboard has no entry", 1),
    ("auction-houses-off-routes", "auction-houses-off-browser.xml", "houses off: every route is closed", 1),
    ("auction-houses-off-portal", "auction-houses-off-browser.xml", "houses off: the portal has its old tasks tab", 1),
    ("auction-houses-off-tracker", "auction-houses-off-browser.xml", "houses off: the tracker has no Work screen", 1),
    ("auction-houses-off-points-as-before", "auction-houses-off-browser.xml", "Kanban points, employee testing", 1),
    ("auction-houses-off-offers-as-before", "auction-houses-off-browser.xml", "an invited employee can see the delivery deadline", 1),
    ("auction-houses-off-inbox-as-before", "auction-houses-off-browser.xml", "desktop light default, task badge", 1),
    ("retention-postgres-migration", "postgres-http.xml", "test_postgres_retention_migration_normalizes_90_days_and_enforces_30", 1),
    # Spec 013 review fixes.
    (
        "survey-storage-postgres",
        "postgres-http.xml",
        "test_flag_and_response_use_separate_transactions_and_columns_stay_unlinkable",
        1,
    ),
    ("survey-pause-cap", "backend.xml", "test_cumulative_pause_is_capped_per_window", 1),
    ("survey-questions-wait-for-desktop", "backend.xml", "test_questions_wait_until_his_recently_seen_desktop_confirms", 1),
    ("retention-server-boundary", "backend.xml", "test_retention_keeps_exact_thirty_day_boundary", 1),
    ("retention-server-no-recreation", "backend.xml", "test_expired_capture_cannot_be_reuploaded_or_completed", 4),
    ("retention-local-work-preservation", "desktop.xml", "global image expiry removes old previous-account", 1),
    ("retention-main-clock-safety", "desktop.xml", "main-process maintenance performs real expiry", 1),
    (
        "hr-admin-permitted-form-entry",
        "hci-browser.xml",
        "signed-out HR entry chooses the permitted home after form sign-in",
        1,
    ),
    ("hr-only-admin-entry", "hci-browser.xml", "HR-only admin entry redirects", 6),
    (
        "hr-admin-session-recovery",
        "hci-browser.xml",
        "HR session recovery retains credentials",
        3,
    ),
    (
        "hr-admin-restricted-entry",
        "hci-browser.xml",
        "restricted admin opens its HR profile",
        1,
    ),
    (
        "hr-admin-retired-bookmarks",
        "hci-browser.xml",
        "retired HCI bookmarks still require sign-in",
        1,
    ),
    (
        "hci-safe-weighted-organization-release",
        "postgres-http.xml",
        "test_organization_release_is_weighted_and_only_uses_fully_released_cells",
        5,
    ),
    (
        "hci-objective-source-precision",
        "backend.xml",
        "test_objective_sixty_item_score_preserves_the_source_ratio",
        5,
    ),
    (
        "hci-metadata-does-not-block-tracking-fks",
        "postgres-http.xml",
        "test_postgres_hci_mutex_does_not_block_new_tracking_foreign_keys",
        2,
    ),
    (
        "hci-original-english-five-domains",
        "backend.xml",
        "test_english_compilation_preserves_numbered_ids_tasks_stimuli_and_five_domain_rules",
        1,
    ),
    (
        "hci-technical-publication-coverage",
        "postgres-http.xml",
        "test_incomplete_technical_bank_cannot_be_approved_or_published",
        1,
    ),
    (
        "hci-technical-complete-adjusted-alternate-form",
        "postgres-http.xml",
        "test_expanded_form_preserves_quotas_adjustment_keys_and_alternate_retest",
        1,
    ),
    (
        "hci-actual-valid-respondent-differencing",
        "postgres-http.xml",
        "test_equal_invited_audience_cannot_hide_a_one_person_valid_dimension_difference",
        1,
    ),
    (
        "hci-package-create-idempotency-race",
        "postgres-http.xml",
        "test_postgres_duplicate_package_creation_returns_one_idempotent_result",
        1,
    ),
    (
        "hci-catalog-stack-deactivation",
        "postgres-http.xml",
        "test_deactivated_stack_cannot_be_newly_selected_but_existing_metadata_is_preserved",
        1,
    ),
    (
        "hci-governance-company-config",
        "postgres-http.xml",
        "test_catalog_is_read_only_until_explicit_version_and_company_scoped",
        1,
    ),
    (
        "hci-source-evidence-cas",
        "postgres-http.xml",
        "test_validation_records_and_review_cas_do_not_certify_source",
        1,
    ),
    (
        "hci-report-disclosure-retention",
        "postgres-http.xml",
        "test_release_is_fixed_closed_bounded_private_and_company_scoped",
        1,
    ),
    (
        "hci-package-atomicity",
        "postgres-http.xml",
        "test_plan_idempotent_company_scope_and_atomic_launch",
        1,
    ),
    (
        "hci-source-audio-retention",
        "postgres-http.xml",
        "test_speaking_response_is_encrypted_scoped_idempotent_and_erased",
        1,
    ),
    (
        "hci-shared-development-scope",
        "postgres-http.xml",
        "test_only_explicitly_shared_plan_is_visible_to_its_employee",
        1,
    ),
    (
        "hci-config-concurrency",
        "postgres-http.xml",
        "test_postgres_catalog_sequences_are_serialized_without_seed_writes",
        1,
    ),
    (
        "hci-package-concurrency",
        "postgres-http.xml",
        "test_postgres_package_launch_is_atomic_under_parallel_requests",
        1,
    ),
    (
        "hci-reminder-concurrency",
        "postgres-http.xml",
        "test_postgres_reminder_claims_are_deduplicated_under_parallel_workers",
        1,
    ),
    (
        "hci-privacy-migration-preserves-answers",
        "postgres-http.xml",
        "test_postgres_privacy_migration_preserves_ciphertext_without_inventing_consent",
        1,
    ),
    (
        "hci-linked-capture-consent",
        "postgres-http.xml",
        "test_anonymous_source_adaptation_is_explicit_and_capture_consent_is_recorded",
        1,
    ),
    (
        "hci-source-privacy-provenance",
        "postgres-http.xml",
        "test_original_anonymous_source_cannot_be_silently_relabelled",
        4,
    ),
    (
        "hci-wellbeing-support-before-consent",
        "postgres-http.xml",
        "test_wellbeing_support_is_present_before_voluntary_participation",
        1,
    ),
    (
        "hci-adapted-monthly-fresh-consent",
        "postgres-http.xml",
        "test_adapted_monthly_cycle_keeps_day_ten_and_requires_fresh_consent",
        1,
    ),
    (
        "hci-linked-capture-consent-browser",
        "hci-browser.xml",
        "confidential identity-linked assessment requires acknowledgement of continuing screenshots",
        1,
    ),
    (
        "hci-parallel-alternate-form",
        "postgres-http.xml",
        "test_postgres_parallel_objective_allocations_use_one_unseen_form",
        1,
    ),
    (
        "hci-human-rubric-boundary",
        "postgres-http.xml",
        "test_human_marking_requires_retained_response_and_exact_source_rubric",
        2,
    ),
    (
        "hci-original-tec-role-bank",
        "postgres-http.xml",
        "test_original_tec_uses_common_five_and_one_intact_role_bank",
        2,
    ),
    (
        "hci-employee-delivery",
        "hci-browser.xml",
        "an allocated assessment requires consent, autosaves and submits without leaking source scoring",
        1,
    ),
    (
        "hci-department-specializations",
        "hci-browser.xml",
        "HR membership picker stays bounded and HCI uses the saved employee profile",
        1,
    ),
    (
        "hci-autosave-retry",
        "hci-browser.xml",
        "assessment autosave failure preserves input and retry saves the same local response",
        1,
    ),
    (
        "hci-private-form-integrity",
        "postgres-http.xml",
        "test_public_form_fingerprint_contains_only_participant_material",
        1,
    ),
    (
        "hci-withdrawal-erases-response",
        "postgres-http.xml",
        "test_withdrawal_removes_answers_and_results_and_cannot_restart",
        1,
    ),
    (
        "hci-approved-technical-form",
        "postgres-http.xml",
        "test_expanded_technical_form_checks_approved_stack_and_freezes_exact_blueprint",
        1,
    ),
    (
        "hci-recurring-idempotency",
        "postgres-http.xml",
        "test_explicit_recurrence_creates_exactly_one_new_cohort_cycle_and_can_be_stopped",
        1,
    ),
    (
        "hci-confidential-config-boundary",
        "postgres-http.xml",
        "test_confidential_collection_requires_separate_environment_and_governance",
        1,
    ),
    (
        "hci-joint-blueprint-margins",
        "backend.xml",
        "test_joint_feasibility_cannot_be_proved_by_separate_sufficient_margins",
        1,
    ),
    (
        "hci-postgres-concurrent-profile",
        "postgres-http.xml",
        "test_postgres_parallel_profile_saves_accept_exactly_one_expected_revision",
        1,
    ),
    (
        "hci-postgres-concurrent-version",
        "postgres-http.xml",
        "test_postgres_parallel_version_creation_serializes_the_instrument_sequence",
        1,
    ),
    (
        "shared-hr-profile-cas",
        "postgres-http.xml",
        "test_postgres_shared_hr_profile_serializes_stale_writers_without_shadow_rows",
        1,
    ),
    (
        "shared-hr-profile-migration",
        "postgres-http.xml",
        "test_postgres_shared_profile_migration_preserves_explicit_values_and_hr_membership",
        1,
    ),
    (
        "shared-hr-live-source",
        "postgres-http.xml",
        "test_hr_membership_and_title_changes_are_read_live_without_sync",
        1,
    ),
    (
        "shared-hr-team-privacy",
        "postgres-http.xml",
        "test_partial_team_scope_does_not_invent_primary_or_disclose_hidden_team",
        1,
    ),
    (
        "hci-explicit-authority",
        "postgres-http.xml",
        "test_hci_context_is_small_and_hr_authority_does_not_grant_assessor_access",
        1,
    ),
    (
        "hci-profile-ownership",
        "postgres-http.xml",
        "test_hci_directory_and_detail_apply_team_company_and_capability_boundaries",
        1,
    ),
    (
        "hci-separated-assessor",
        "postgres-http.xml",
        "test_assessor_payload_is_encrypted_bound_to_ownership_and_absent_from_normal_reads",
        1,
    ),
    (
        "hci-immutable-content",
        "postgres-http.xml",
        "test_source_review_publication_and_retirement_preserve_immutable_versions",
        1,
    ),
    (
        "hci-bounded-library",
        "postgres-http.xml",
        "test_library_returns_only_latest_version_with_exact_filters_and_bounded_reads",
        1,
    ),
    (
        "queued-image-owner",
        "desktop.xml",
        "a previous account sessionless screenshot is retained instead of replayed under the next account",
        1,
    ),
    (
        "queued-event-owner",
        "desktop.xml",
        "a previous account heartbeat survives the next account and its 404 cleanup path",
        1,
    ),
    (
        "multi-display-owner",
        "desktop.xml",
        "a multi-display batch cannot continue its network requests after an identity change",
        1,
    ),
    (
        "capture-before-send-durability",
        "desktop.xml",
        "every acquired screenshot is durable before the first network request resolves",
        1,
    ),
    (
        "short-write-durability",
        "desktop.xml",
        "a short disk write cannot acknowledge a snapshot that loses queued work on reopen",
        1,
    ),
    (
        "paid-pause-stale-response",
        "desktop.xml",
        "a late paid-pause resume response cannot replace a newer account session",
        1,
    ),
    (
        "exclusion-only-timesheets",
        "postgres-http.xml",
        "test_exclusion_only_correction_is_authoritative_in_timesheets",
        6,
    ),
    (
        "device-scoped-overnight",
        "postgres-http.xml",
        "test_overnight_timesheets_keep_device_scope",
        2,
    ),
    (
        "legacy-ownership-proof",
        "postgres-http.xml",
        "test_legacy_sync_ownership_only_proves_the_authenticated_employee_device_and_company",
        1,
    ),
    (
        "battery-upload-contract",
        "backend.xml",
        "test_battery_upload_matches_the_desktop_capture_contract",
        1,
    ),
    (
        "server-capture-owner",
        "backend.xml",
        "test_capture_owner_cannot_be_replaced_by_another_signed_in_identity",
        3,
    ),
    (
        "sync-health-is-not-work",
        "postgres-http.xml",
        "test_sync_storage_health_is_metadata_and_never_work_credit",
        1,
    ),
    (
        "legacy-safe-claim",
        "desktop.xml",
        "legacy records require server ownership proof and a late proof cannot reassign them",
        1,
    ),
    (
        "manifest-recovery-owner",
        "desktop.xml",
        "a durable screenshot manifest restores its original owner after losing the queue insertion",
        1,
    ),
    (
        "zero-write-fails-closed",
        "desktop.xml",
        "zero-write cannot replace the last good local snapshot or report a healthy save",
        1,
    ),
    (
        "legacy-queue-fairness",
        "desktop.xml",
        "legacy ownership scanning reaches owned work beyond an unprovable first page",
        1,
    ),
    (
        "legacy-uncommitted-evidence",
        "desktop.xml",
        "legacy uncommitted database evidence is preserved when reopening the accepted snapshot",
        1,
    ),
    (
        "temporarily-locked-media",
        "desktop.xml",
        "a temporarily unreadable queued image remains retryable instead of being deleted",
        1,
    ),
    (
        "lost-notifications",
        "backend.xml",
        "test_employee_day_matches_independent_oracle_when_notifications_are_lost",
        24,
    ),
    (
        "paid-break-and-late-allowance",
        "backend.xml",
        "test_paid_45_minute_breaks_and_15_minute_late_allowance_have_independent_expected_pay",
        28,
    ),
    (
        "overtime-approval",
        "backend.xml",
        "test_overtime_is_visible_but_only_approved_seconds_are_payable",
        3,
    ),
    (
        "subminute-work",
        "backend.xml",
        "test_subminute_transitions_between_checkpoints_preserve_exact_work",
        12,
    ),
    (
        "nested-pause-and-power",
        "backend.xml",
        "test_manual_pause_is_not_work_when_lock_and_sleep_are_nested",
        5,
    ),
    (
        "process-freeze",
        "backend.xml",
        "test_known_nonworking_state_survives_a_frozen_process_without_heartbeats",
        3,
    ),
    (
        "already-locked-startup",
        "backend.xml",
        "test_startup_already_nonworking_does_not_invent_work_before_the_first_capture",
        3,
    ),
    (
        "task-switch-session-boundary",
        "backend.xml",
        "test_task_switch_without_start_notification_still_reconciles_full_state",
        4,
    ),
    (
        "unprovable-legacy-intent",
        "backend.xml",
        "test_legacy_missing_manual_resume_is_reported_for_review_without_inventing_intent",
        1,
    ),
    (
        "unlocated-transitions",
        "backend.xml",
        "test_two_missing_transitions_between_frames_are_reported_as_unlocated_evidence",
        1,
    ),
    (
        "company-isolation",
        "backend.xml",
        "test_attendance_detail_enforces_team_and_company_isolation",
        1,
    ),
    (
        "production-observation-is-complete",
        "backend.xml",
        "test_release_shift_cannot_pass_from_one_employee_or_unresolved_evidence",
        5,
    ),
    (
        "live-evidence-monitoring",
        "backend.xml",
        "test_live_release_evidence_conflict_gets_attention_before_the_shift_ends",
        1,
    ),
    (
        "offline-midnight",
        "backend.xml",
        "test_previous_day_bounded_recovery_credits_the_prior_workday",
        1,
    ),
    (
        "checkpoint-http",
        "postgres-http.xml",
        "test_complete_checkpoint_repairs_missing_start_and_return_in_the_accepting_response",
        4,
    ),
    (
        "checkpoint-admission",
        "postgres-http.xml",
        "test_invalid_state_checkpoint_cannot_modify_the_accepted_ledger",
        6,
    ),
    (
        "device-summary-does-not-erase-other-work",
        "postgres-http.xml",
        "test_device_summary_metadata_commit_cannot_overwrite_the_employee_day",
        2,
    ),
    (
        "off-day-idle-is-not-attendance",
        "backend.xml",
        "test_desktop_today_excludes_idle_on_an_off_day",
        1,
    ),
    (
        "read-only-projections-do-not-write",
        "postgres-http.xml",
        "test_read_only_attendance_does_not_flush_with_an_unrelated_metadata_commit",
        3,
    ),
    (
        "explicit-global-day-upsert",
        "postgres-http.xml",
        "test_explicit_bulk_attendance_write_updates_one_existing_day_without_duplicates",
        1,
    ),
    (
        "closed-ledger-immutability",
        "postgres-http.xml",
        "test_long_admin_reason_closes_and_late_replay_cannot_rewrite_ledger_over_http",
        1,
    ),
    (
        "disk-recovery-and-ack",
        "desktop.xml",
        "durable offline work, events and images survive disk reopen until acknowledgement",
        1,
    ),
    (
        "physical-intent-frame",
        "desktop.xml",
        "all intent/power combinations repeat the actual state, independent of a stale echo",
        1,
    ),
    (
        "secure-sign-in-persistence",
        "desktop.xml",
        "secure enrollment waits for the Windows key file to reach disk",
        1,
    ),
    (
        "signout-during-persistence",
        "desktop.xml",
        "logout during secure-storage persistence cannot resurrect an enrollment",
        1,
    ),
    (
        "stale-session-response",
        "desktop.xml",
        "a late heartbeat for A does not replace the newer session B",
        1,
    ),
    (
        "monotonic-accrual",
        "desktop.xml",
        "timer jitter preserves fractional seconds and a frozen process earns no work",
        1,
    ),
    (
        "recovery-idempotency",
        "desktop.xml",
        "retrying recovery of a 600s local record submits 600 again, never 1200",
        1,
    ),
    (
        "crash-and-server-restart",
        "playwright.xml",
        "server restart and desktop crash retain queued pause facts on disk and replay once",
        1,
    ),
    ("concurrent-redelivery", "playwright.xml", "concurrent redelivery of one ", 2),
    (
        "remote-session-close",
        "playwright.xml",
        "an admin closing the session remotely stops tracking on the desktop",
        1,
    ),
    (
        "employee-summary-query-budget",
        "postgres-http.xml",
        "test_employee_summary_keeps_independent_period_totals_with_a_bounded_query_budget",
        3,
    ),
    (
        "overnight-day-allocation",
        "postgres-http.xml",
        "test_timesheet_splits_one_overnight_session_at_each_local_midnight_without_lost_or_doubled_work",
        4,
    ),
    (
        "personal-timeline-privacy-rollout",
        "postgres-http.xml",
        "test_personal_day_ribbon_rollout_defaults_off_and_never_accepts_another_company",
        2,
    ),
    (
        "local-day-dst-boundaries",
        "postgres-http.xml",
        "test_personal_day_exposes_actual_midnight_bounds_across_cairo_dst",
        3,
    ),
    (
        "personal-ribbon-gaps",
        "dashboard.xml",
        "24-hour ribbon preserves the exact overnight-ticket gap without calling it idle",
        1,
    ),
    (
        "personal-ribbon-paid-rest",
        "dashboard.xml",
        "ribbon keeps paid rest and work during a paid break distinct",
        1,
    ),
    (
        "personal-ribbon-live-evidence",
        "dashboard.xml",
        "an open interval shows only its recorded seconds, without inventing live work",
        1,
    ),
    (
        "employee-cache-identity",
        "dashboard.xml",
        "a pending employee request never displays another identity or company's previous data",
        1,
    ),
    (
        "complete-task-collections",
        "dashboard.xml",
        "a scoped task board loads assignments beyond the first 200 tasks",
        1,
    ),
    (
        "employee-assignment-preview",
        "backend.xml",
        "test_employee_task_preview_finds_assignments_beyond_the_company_first_page",
        1,
    ),
    (
        "complete-project-summary",
        "backend.xml",
        "test_project_summary_counts_all_tasks_and_preserves_subminute_work",
        1,
    ),
    (
        "project-member-privacy",
        "backend.xml",
        "test_project_summary_does_not_expose_names_without_people_access",
        1,
    ),
    (
        "employee-visible-data-only",
        "playwright.xml",
        "employee screenshot entry loads only visible data until another section is opened",
        1,
    ),
    (
        "employee-handoff-loading-privacy",
        "playwright.xml",
        "opening another employee handoff hides the previous workspace until identity is settled",
        1,
    ),
    (
        "personal-ribbon-browser",
        "playwright.xml",
        "personal 24-hour ribbon shows shift, paid break and the exact night ticket while preserving gaps",
        1,
    ),
    (
        "admin-profile-identity",
        "playwright.xml",
        "changing the employee route never shows the previous person while the next profile loads",
        1,
    ),
    (
        "team-roster-scope",
        "playwright.xml",
        "team device and timesheet tabs reuse their own roster and never fetch the company roster",
        1,
    ),
    (
        "project-visible-data-only",
        "playwright.xml",
        "project summaries defer task histories, time metrics and employee choices until a task view opens",
        1,
    ),
    (
        "five-workday-evidence",
        "backend.xml",
        "test_five_day_campaign_cannot_pass_from_partial_or_unhealthy_evidence",
        7,
    ),
    (
        "project-read-capability",
        "backend.xml",
        "test_project_read_surfaces_require_the_project_view_capability",
        14,
    ),
    (
        "project-read-only-mutations",
        "backend.xml",
        "test_project_view_only_cannot_write_through_any_project_task_surface",
        18,
    ),
    (
        "tracking-settings-capability",
        "backend.xml",
        "test_tracking_settings_cannot_bypass_the_settings_view_permission",
        2,
    ),
    (
        "project-read-only-browser",
        "playwright.xml",
        "a project viewer can inspect a task but has no editing controls or write access",
        1,
    ),
    (
        "creation-response-after-commit",
        "backend.xml",
        "test_creation_returns_created_only_after_one_persisted_result",
        6,
    ),
    (
        "portable-attachment-names",
        "backend.xml",
        "test_long_attachment_names_survive_upload_and_download_on_all_server_platforms",
        4,
    ),
    (
        "attachment-commit-boundary",
        "backend.xml",
        "test_attachment_storage_cleans_known_failure_but_preserves_an_accepted_commit_with_a_lost_reply",
        2,
    ),
    (
        "media-durable-acknowledgement",
        "backend.xml",
        "test_media_file_sync_failure_cannot_acknowledge_an_upload_or_replace_the_last_accepted_file",
        1,
    ),
    (
        "historical-task-query-budget",
        "backend.xml",
        "test_task_idle_history_queries_grow_by_month_not_by_employee_day",
        3,
    ),
    (
        "task-idle-paid-break-scope",
        "backend.xml",
        "test_task_idle_keeps_paid_breaks_and_outside_shift_out_of_idle",
        2,
    ),
    (
        "task-idle-local-midnight",
        "backend.xml",
        "test_task_idle_history_keeps_the_next_local_day_of_an_overnight_session",
        2,
    ),
    (
        "task-idle-stale-session",
        "backend.xml",
        "test_stale_open_task_session_ends_at_observed_evidence_instead_of_today",
        1,
    ),
    (
        "task-time-accepted-closed-clock",
        "backend.xml",
        "test_task_time_read_retains_accepted_closed_facts_before_and_after_their_recorded_clock_time",
        2,
    ),
    (
        "hidden-task-work-is-not-read",
        "backend.xml",
        "test_invisible_default_work_does_not_rebuild_unrelated_employee_days",
        2,
    ),
    (
        "selected-task-read-scope",
        "backend.xml",
        "test_task_metrics_can_read_one_task_without_rebuilding_another_tasks_history",
        1,
    ),
    (
        "selected-task-team-access",
        "backend.xml",
        "test_task_metric_selection_cannot_expand_team_access",
        2,
    ),
    (
        "selected-task-browser-scope",
        "playwright.xml",
        "opening one task reads only its time metrics and employee view reads the full authorized set",
        1,
    ),
    (
        "selected-project-read-scope",
        "backend.xml",
        "test_project_metric_selection_does_not_rebuild_another_projects_history",
        1,
    ),
    (
        "project-header-without-roster",
        "backend.xml",
        "test_project_detail_header_has_its_authorized_team_name_without_a_roster_read",
        1,
    ),
    (
        "project-detail-visible-data-only",
        "playwright.xml",
        "project detail overview reads its summary before task histories or the employee directory",
        1,
    ),
    (
        "project-detail-read-only",
        "playwright.xml",
        "project detail grants inspection without People access or editing controls",
        1,
    ),
    (
        "project-detail-retry",
        "playwright.xml",
        "project detail retries a failed summary without replacing its facts with zeroes",
        1,
    ),
    (
        "employee-period-canonical-zero",
        "playwright.xml",
        "employee period cards keep authoritative zeroes and never replace them with larger live or other-period totals",
        1,
    ),
    (
        "employee-period-retry",
        "playwright.xml",
        "failed employee period totals remain unavailable until a successful retry",
        1,
    ),
    (
        "employee-period-seconds",
        "playwright.xml",
        "employee periods add two thirty-second days before formatting a one-minute total",
        1,
    ),
    (
        "employee-period-boundary",
        "dashboard.xml",
        "employee period zeroes stay authoritative across the 26th reporting boundary",
        1,
    ),
    (
        "employee-period-raw-seconds",
        "dashboard.xml",
        "employee periods aggregate raw seconds before displaying rounded daily minutes",
        1,
    ),
    (
        "task-time-raw-seconds",
        "dashboard.xml",
        "task metrics preserve two thirty-second tasks as exactly one minute",
        1,
    ),
    (
        "task-time-ui-consistency",
        "playwright.xml",
        "task time adds two thirty-second tasks exactly once in",
        3,
    ),
    (
        "timesheet-exact-seconds",
        "dashboard.xml",
        "timesheet totals preserve raw seconds across employees and all time categories",
        1,
    ),
    (
        "timesheet-empty-breakdown",
        "dashboard.xml",
        "an empty timesheet has no invented full-width untracked interval",
        1,
    ),
    (
        "timesheet-ui-and-export-seconds",
        "playwright.xml",
        "timesheet totals add raw seconds before rounding across employees",
        1,
    ),
    (
        "timesheet-period-handoff",
        "playwright.xml",
        "timesheet date changes hide previous period totals and prevent stale exports",
        1,
    ),
    (
        "timesheet-unavailable-is-not-zero",
        "playwright.xml",
        "unavailable timesheet totals never masquerade as zero work",
        1,
    ),
    (
        "report-snapshot-scope",
        "backend.xml",
        "test_report_snapshot_reuses_the_same_authorized_rows_and_retains_legacy_summary",
        3,
    ),
    (
        "report-snapshot-team-boundary",
        "backend.xml",
        "test_report_snapshot_cannot_expand_a_team_owners_authorized_scope",
        1,
    ),
    (
        "report-exact-duration",
        "playwright.xml",
        "report duration keeps thirteen minutes instead of rounding to zero hours",
        1,
    ),
    (
        "report-snapshot-failure",
        "playwright.xml",
        "failed report snapshots stay unavailable and cannot export an incomplete report",
        1,
    ),
    (
        "report-view-export-separation",
        "playwright.xml",
        "report viewing permission does not expose the export action",
        1,
    ),
    (
        "report-chart-and-csv-seconds",
        "dashboard.xml",
        "report charts and CSV retain thirteen minutes as original seconds and fractional hours",
        1,
    ),
    (
        "report-filter-without-people-access",
        "backend.xml",
        "test_report_employee_options_work_without_people_directory_access",
        1,
    ),
    (
        "report-filter-scope-and-pagination",
        "backend.xml",
        "test_report_employee_options_are_paginated_and_cannot_expand_team_scope",
        1,
    ),
    (
        "report-postgresql-subminute-contract",
        "postgres-http.xml",
        "test_combined_report_snapshot_preserves_subminute_work_and_legacy_reads_over_http",
        1,
    ),
    (
        "open-tab-deployment-assets",
        "backend.xml",
        "test_previous_lazy_route_and_its_dependency_survive_deployment_over_http",
        1,
    ),
    (
        "bounded-web-asset-retention",
        "backend.xml",
        "test_web_asset_generations_stay_bounded_across_repeated_releases",
        1,
    ),
    # Spec 013 employee assessments.
    ("assessments-anonymous-survey-storage", "backend.xml", "test_anonymous_tables_carry_no_identity_or_time", 1),
    ("assessments-survey-response-unlinked", "backend.xml", "test_anonymous_response_carries_no_identity_and_the_id_is_never_returned", 1),
    ("assessments-code-one-use-bound", "backend.xml", "test_one_code_lists_every_ready_exam_and_none_made_ready_later", 1),
    ("assessments-code-hash-keyed", "backend.xml", "test_code_hash_is_keyed_and_company_bound", 1),
    ("assessments-code-lockout", "backend.xml", "test_wrong_codes_lock_code_entry_per_employee", 1),
    ("assessments-no-exam-device", "backend.xml", "test_no_route_requires_an_exam_device", 1),
    ("assessments-station-token-separate", "backend.xml", "test_portal_and_exam_tokens_are_not_interchangeable", 1),
    ("assessments-keys-never-leak", "backend.xml", "test_journey_auto_release_unlocks_next_level_and_never_leaks_keys", 1),
    ("assessments-leader-key-scope", "backend.xml", "test_leader_sees_keys_only_on_his_own_draft_and_hr_sees_all", 1),
    ("assessments-two-step-approval", "backend.xml", "test_two_step_approval_and_leader_scope", 1),
    ("assessments-plan-data-allowlist", "backend.xml", "test_plan_data_holds_only_allowed_fields_and_never_forbidden_data", 1),
    ("assessments-capture-pause-bounded", "backend.xml", "test_capture_pause_only_while_his_survey_is_open_and_it_expires", 1),
    (
        "assessments-exam-journey-browser",
        "hci-browser.xml",
        "exam journey: request, leader then HR approval, one HR code at /exam",
        1,
    ),
    ("assessments-open-questionnaire-browser", "hci-browser.xml", "open questionnaire: HR rolls it out", 1),
    ("assessments-staff-survey-browser", "hci-browser.xml", "staff survey: anonymous answers, screenshots paused", 1),
    ("assessments-leader-authoring-browser", "hci-browser.xml", "team leader writes, previews and publishes", 1),
    ("assessments-spreadsheet-import-browser", "hci-browser.xml", "spreadsheet import makes a draft", 1),
    ("assessments-development-plan-browser", "hci-browser.xml", "development plan: the leader generates", 1),
    # Spec 014 candidate assessments.
    ("candidates-never-see-results", "backend.xml", "test_two_exams_never_a_result_and_sign_in_closes_after_the_last", 1),
    ("candidates-not-staff", "backend.xml", "test_candidate_is_absent_from_employee_lists_and_lookups", 1),
    ("candidates-not-in-payroll", "backend.xml", "test_draft_payroll_never_includes_a_candidate", 1),
    ("candidates-expiry-keeps-running-exam", "backend.xml", "test_account_expiry_lets_a_running_exam_finish", 1),
    (
        "candidates-browser-journey",
        "hci-browser.xml",
        "candidate: email and password at /exam, two exams with only thank you",
        1,
    ),
]


# The owner deferred the admin HCI workspace. Its archived browser scenarios
# are explicitly unverified, never counted as passed. Backend, employee delivery
# and all HR/tracker contracts remain mandatory.
DEFERRED_HCI_ADMIN_CONTRACTS = [
    (
        "hci-new-browser-modules",
        "hci-browser.xml",
        "all five source modules and new navigation remain readable on mobile",
        1,
    ),
    (
        "hci-new-browser-settings",
        "hci-browser.xml",
        "a configuration can be reviewed, versioned and frozen without creating employee roles",
        1,
    ),
    (
        "hci-new-browser-package-plan",
        "hci-browser.xml",
        "a packaged assessment completes review and shares only agreed development content",
        1,
    ),
    (
        "hci-human-rubric-browser",
        "hci-browser.xml",
        "authorized assessor reviews written responses and preserves the original rubric scale",
        1,
    ),
    (
        "hci-review-matching-preview",
        "hci-browser.xml",
        "a stale question preview cannot authorize review of a newer content revision",
        1,
    ),
    (
        "hci-reconnect-preserves-profile",
        "hci-browser.xml",
        "transient reconnect errors preserve profile edits while authoritative denials block cached data",
        1,
    ),
    (
        "hci-reconnect-preserves-source",
        "hci-browser.xml",
        "transient reconnect errors preserve source edits and question paging cannot discard an open draft",
        1,
    ),
    (
        "hci-browser-cross-tab-identity",
        "hci-browser.xml",
        "a late broad-scope profile response cannot appear after a cross-tab switch to a team lead",
        1,
    ),
    (
        "hci-browser-private-figures",
        "hci-browser.xml",
        "original source figures use an authenticated lazy request and preserve their image orientation",
        1,
    ),
    (
        "hci-browser-profile-conflict",
        "hci-browser.xml",
        "HCI profiles reuse HR identity and reject a stale save without overwriting",
        1,
    ),
    (
        "hci-browser-scope",
        "hci-browser.xml",
        "HCI HR authority does not preload or unlock content and lead identity stays scoped",
        1,
    ),
    (
        "hci-browser-source-review",
        "hci-browser.xml",
        "content preserves original IDs and options, uploads keys separately and publishes an immutable revision",
        1,
    ),
    (
        "hci-browser-source-scale",
        "hci-browser.xml",
        "content editing is lazy and preserves source bounds without fabricating a default scale",
        1,
    ),
]


def business_contracts(folder, *, filenames=None):
    documents = {}
    coverage = []
    for contract, filename, prefix, minimum in CONTRACTS:
        if filenames is not None and filename not in filenames:
            continue
        if filename not in documents:
            documents[filename] = list(
                ET.parse(folder / filename).getroot().iter("testcase")
            )
        cases = [
            case
            for case in documents[filename]
            if case.get("name", "").startswith(prefix)
        ]
        completed = [
            case
            for case in cases
            if not any(
                case.find(tag) is not None for tag in ("skipped", "failure", "error")
            )
        ]
        if len(completed) < minimum or len(completed) != len(cases):
            raise ValueError(
                f"Business contract {contract}: {len(completed)} executed/passed; requires {minimum}, no skipped variants"
            )
        coverage.append(
            {
                "id": contract,
                "passed_variants": len(completed),
                "required_variants": minimum,
            }
        )
    coverage.extend(
        {
            "id": contract,
            "status": "deferred",
            "reason": "Admin HCI workspace postponed; see docs/hr-only-admin.md",
        }
        for contract, _, _, _ in DEFERRED_HCI_ADMIN_CONTRACTS
        if filenames is None
    )
    return coverage


def fingerprint():
    files = subprocess.check_output(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        cwd=ROOT,
    )
    digest = hashlib.sha256()
    for name in sorted(set(files.decode("utf-8").split("\0")) - {""}):
        path = ROOT / name
        digest.update(name.encode("utf-8") + b"\0")
        data = path.read_bytes() if path.is_file() else b"<deleted>"
        # Git/Vite can normalize checked-out text on Windows. Equivalent line
        # endings do not change what was tested or invalidate a clean CI run.
        if b"\0" not in data:
            data = data.replace(b"\r\n", b"\n")
        digest.update(data)
    return digest.hexdigest()


def validate(path):
    report = json.loads(path.read_text(encoding="utf-8"))
    required = {
        "protected-rules",
        "e2e-harness",
        "architecture",
        "backend-static",
        "backend",
        "desktop",
        "desktop-lint",
        "dashboard-types",
        "dashboard",
        "web-asset-build",
        "postgres-contract",
        "playwright",
        "load",
        "stack-stop",
        "process-lifecycle",
        "business-contracts",
        "task-delivery-enable",
        "task-delivery-browser",
        "task-delivery-contracts",
        "auction-houses-on",
        "auction-houses-on-browser",
        "auction-houses-off",
        "auction-houses-off-browser",
        "auction-houses-contracts",
    }
    passed = {
        step["name"]
        for step in report.get("steps", [])
        if step.get("status") == "passed"
    }
    if (
        report.get("status") != "passed"
        or report.get("suite") != "all"
        or not required <= passed
    ):
        raise ValueError(
            "A complete passing all-suite report is required before deployment"
        )
    if report.get("source_fingerprint") != fingerprint():
        raise ValueError(
            "Source changed since the tests; run scripts/test-khaliduo.ps1 -Suite all again"
        )
    business_contracts(path.parent)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    validate(args.report)
    print("Quality report matches current source; all required checks passed.")
