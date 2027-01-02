from fastapi import APIRouter

from app.api.v1 import (
    activity,
    agent,
    agent_assessment_notifications,
    agent_capture_pause,
    agent_retired,
    agent_exams,
    assessments_access,
    assessments_candidates,
    assessments_content,
    assessments_corrections,
    assessments_exam,
    assessments_exports,
    assessments_insights,
    assessments_logs,
    assessments_open,
    assessments_plans,
    assessments_report_downloads,
    assessments_reports,
    assessments_rules,
    assessments_schedules,
    assessments_team_placement,
    auction_houses,
    exam_station,
    questionnaire_results,
    attendance,
    auction_focus,
    auction_lots,
    auction_performance,
    auction_requests,
    auction_reviews,
    work_flow,
    task_workspace,
    auction_routines,
    auction_rounds,
    auction_shares,
    auction_strikes,
    auction_tasks,
    audit,
    auth,
    dashboard,
    devices,
    deductions,
    downloads,
    terminal_checks,
    terminal_roster,
    terminal_pairs,
    employee_auth,
    employee_portal,
    employees,
    employee_profiles,
    employee_profile_page,
    health,
    hci_foundation,
    hci_profiles,
    hci_content,
    hci_delivery,
    hci_governance,
    hci_media,
    hci_workspace,
    job_descriptions,
    leave_requests,
    meetings,
    people,
    payroll,
    cycle_review,
    notifications,
    reports,
    screenshots,
    sessions,
    settings,
    shift_reschedules,
    teams,
    time_adjustments,
    timesheets,
    updates,
    users,
)

api_router = APIRouter()
api_router.include_router(terminal_checks.router)
api_router.include_router(terminal_roster.router)
api_router.include_router(terminal_pairs.router)
api_router.include_router(employee_profiles.router)
# Spec 022 Profile and HR queue; before employees/people so their literal paths win.
api_router.include_router(employee_profile_page.portal_router)
api_router.include_router(employee_profile_page.agent_router)
api_router.include_router(employee_profile_page.admin_router)
api_router.include_router(hci_foundation.router)
api_router.include_router(hci_profiles.router)
api_router.include_router(hci_content.router)
api_router.include_router(hci_delivery.router)
api_router.include_router(hci_governance.router)
api_router.include_router(hci_media.router)
api_router.include_router(hci_workspace.router)
# Spec 013 employee assessments (feature-flagged; see contracts.md).
api_router.include_router(assessments_access.router)
api_router.include_router(assessments_exam.router)
# Spec 020 part 3: corrections to a released result (HR only).
api_router.include_router(assessments_corrections.router)
api_router.include_router(exam_station.router)
api_router.include_router(assessments_open.router)
api_router.include_router(agent_retired.router)
api_router.include_router(agent_capture_pause.router)
api_router.include_router(agent_exams.router)
api_router.include_router(agent_assessment_notifications.router)
api_router.include_router(assessments_content.router)
api_router.include_router(assessments_plans.router)
# Owner request 13 Dec, part C: "Who is this for?" assignment rules.
api_router.include_router(assessments_rules.router)
# Spec 024: questionnaire schedules, calendar and care details.
api_router.include_router(assessments_schedules.router)
# Spec 024: primary teams, monthly company insights and team analysis (HR only).
api_router.include_router(assessments_team_placement.router)
api_router.include_router(assessments_insights.router)
# Spec 024: own questionnaire results (portal, desktop app, HR tab), personal analysis, AI criteria.
api_router.include_router(questionnaire_results.router)
# Spec 014 candidate assessments (CANDIDATES_ENABLED; see its contracts.md).
api_router.include_router(assessments_candidates.router)
# Spec 016 assessment report and AI manager summary (HR only).
api_router.include_router(assessments_reports.router)
# Spec 016: assessment report and survey insights downloads (PDF / HTML).
api_router.include_router(assessments_report_downloads.router)
# Spec 018: bulk export of assessment results (HR only).
api_router.include_router(assessments_exports.router)
# Spec 021: Assessments > Logs (HR only), problem reports and exam-page errors.
api_router.include_router(assessments_logs.router)
# Spec 022: job descriptions (HR, employee portal and tracker mirror).
api_router.include_router(job_descriptions.router)
api_router.include_router(job_descriptions.portal_router)
api_router.include_router(job_descriptions.agent_router)
# Spec 023: auction houses (AUCTION_HOUSES_ENABLED).
api_router.include_router(auction_requests.router)
api_router.include_router(auction_requests.portal_router)
api_router.include_router(auction_requests.agent_router)
api_router.include_router(work_flow.router)
api_router.include_router(work_flow.portal)
api_router.include_router(work_flow.owner_settings)
api_router.include_router(work_flow.integration)
api_router.include_router(task_workspace.router)
api_router.include_router(task_workspace.settings)
api_router.include_router(auction_reviews.router)
api_router.include_router(auction_reviews.portal_router)
api_router.include_router(auction_reviews.agent_router)
api_router.include_router(auction_rounds.router)
api_router.include_router(auction_rounds.portal_router)
api_router.include_router(auction_rounds.agent_router)
api_router.include_router(auction_lots.router)
api_router.include_router(auction_routines.router)
api_router.include_router(auction_strikes.router)
api_router.include_router(auction_performance.router)
api_router.include_router(auction_performance.portal_router)
api_router.include_router(auction_performance.agent_router)
api_router.include_router(auction_shares.router)
api_router.include_router(auction_shares.portal_router)
api_router.include_router(auction_shares.agent_router)
api_router.include_router(auction_tasks.router)
api_router.include_router(auction_tasks.portal_router)
api_router.include_router(auction_tasks.agent_router)
api_router.include_router(auction_houses.router)
api_router.include_router(downloads.router)
api_router.include_router(updates.router)
api_router.include_router(agent.router)
api_router.include_router(employee_auth.router)
api_router.include_router(employee_portal.router)
api_router.include_router(deductions.router)
api_router.include_router(auth.router)
api_router.include_router(people.router)
api_router.include_router(payroll.router)
api_router.include_router(cycle_review.router)
api_router.include_router(teams.router)
api_router.include_router(dashboard.router)
api_router.include_router(users.router)
api_router.include_router(sessions.router)
api_router.include_router(activity.router)
api_router.include_router(attendance.router)
api_router.include_router(audit.router)
api_router.include_router(employees.router)
api_router.include_router(screenshots.router)
api_router.include_router(devices.router)
api_router.include_router(notifications.router)
api_router.include_router(auction_focus.router)
api_router.include_router(time_adjustments.router)
api_router.include_router(meetings.router)
api_router.include_router(leave_requests.router)
api_router.include_router(timesheets.router)
api_router.include_router(reports.router)
api_router.include_router(settings.router)
api_router.include_router(shift_reschedules.router)
api_router.include_router(health.router, tags=["health"])
