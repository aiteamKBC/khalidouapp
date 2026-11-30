"""Compatibility exports; company/team authorization lives in the service layer."""
from app.services.team_scope import (
    is_general_admin,
    require_general_admin,
    ensure_team_owner_employee_membership,
    serialize_team,
    get_company_team_or_404,
    ensure_team_access,
    accessible_team_ids_statement,
    employee_ids_for_team_statement,
    accessible_employee_ids_statement,
    apply_employee_scope,
    ensure_employee_access,
)

__all__ = ['is_general_admin', 'require_general_admin', 'ensure_team_owner_employee_membership', 'serialize_team', 'get_company_team_or_404', 'ensure_team_access', 'accessible_team_ids_statement', 'employee_ids_for_team_statement', 'accessible_employee_ids_statement', 'apply_employee_scope', 'ensure_employee_access']
