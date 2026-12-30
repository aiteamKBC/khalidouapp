// Spec 024: the employee's own questionnaire results as the tracker shows them
// (specs/024-questionnaires/contracts.md section 4). The server sends
// `schema: 1`; fields this version does not know are ignored.

export type OwnTopic = {
  name: string;
  name_ar: string | null;
  score: number | null;
  scale_min: number;
  scale_max: number;
};

export type OwnResult = {
  attempt_id: string;
  title: string;
  title_ar: string | null;
  submitted_at: string | null;
  period: string;
  topics: OwnTopic[];
};

export type OwnTrendTopic = {
  name: string;
  name_ar: string | null;
  scale_min: number;
  scale_max: number;
  points: { period: string; score: number }[];
  change: number | null;
};

export type OwnTrend = {
  instrument_id: string;
  title: string;
  title_ar: string | null;
  topics: OwnTrendTopic[];
};

export type OwnFigure = OwnTopic & { title: string; title_ar: string | null; change: number | null };

export type OwnStatistics = {
  completed_this_month: number;
  due_this_month: number;
  months_in_a_row: number;
  highest: OwnFigure | null;
  lowest: OwnFigure | null;
  rise: OwnFigure | null;
  fall: OwnFigure | null;
};

export type OwnProfilePart = {
  title: string;
  title_ar: string | null;
  submitted_at: string | null;
  topics: OwnTopic[];
};

export const PROFILE_PARTS = ["personality", "interests", "aspiration", "orientation"] as const;
export type ProfilePart = (typeof PROFILE_PARTS)[number];

export type OwnAnalysisBody = {
  overview: string;
  strengths: string[];
  working_style: string;
  suits_him: string[];
  growth_areas: string[];
  next_steps: string[];
  changes: string;
};

export type OwnAnalysis = {
  state: string;
  generated_at: string | null;
  period: string | null;
  bodies: { en?: OwnAnalysisBody; ar?: OwnAnalysisBody };
};

export type OwnResults = {
  results: OwnResult[];
  trends: OwnTrend[];
  statistics: OwnStatistics;
  profile: Record<ProfilePart, OwnProfilePart | null>;
  analysis: OwnAnalysis;
  /** Tests whose company history stopped because they became anonymous. */
  stopped: { period: string; title: string; title_ar: string | null }[];
};
