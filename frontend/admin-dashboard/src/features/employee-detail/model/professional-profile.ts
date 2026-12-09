export interface ProfessionalProfile {
  id: string;
  department_id: string | null;
  department_name: string | null;
  specialization: string | null;
  seniority: string | null;
  stack: string | null;
  revision: number;
  can_choose_primary_team: boolean;
}
export interface ProfessionalProfileWrite {
  expected_revision: number;
  primary_team_id?: string | null;
  specialization: string | null;
  seniority: string | null;
  stack: string | null;
}
