export type Allocation = { employee_id: string; percent: number | string };
export type DeliveryConfig = {
  mode: "direct" | "selected_auction" | "team_auction";
  points: number;
  acceptance_criteria: string;
  complexity: "low" | "medium" | "high";
  creativity_mode: "none" | "required" | "bonus";
  creativity_criteria?: string;
  allocations: Allocation[];
  eligible_employee_ids: string[];
  closes_at?: string;
};
export const emptyDelivery = (): DeliveryConfig => ({
  mode: "direct",
  points: 10,
  acceptance_criteria: "",
  complexity: "medium",
  creativity_mode: "none",
  allocations: [],
  eligible_employee_ids: [],
});
export type Delivery = {
  id: string;
  task_id: string;
  name: string;
  description?: string;
  project_id: string;
  stage: string;
  deadline: string | null;
  mode: DeliveryConfig["mode"];
  points: number;
  agreed_points: number | null;
  own_points: number | null;
  acceptance_criteria: string;
  complexity: string;
  creativity_mode: DeliveryConfig["creativity_mode"];
  creativity_criteria: string | null;
  auction_state: string;
  round: number;
  closes_at: string | null;
  lowest_bid: number | null;
  own_bid: { id: string; points: number; note: string | null; active: boolean } | null;
  allocations: Allocation[];
  submitted_evidence: string | null;
  test_note: string | null;
  tested: boolean;
  creativity_passed: boolean | null;
  bonus_percent: number | null;
  bonus_note: string | null;
  posted_at: string | null;
  can_submit: boolean;
};
export type Bid = {
  id: string;
  employee_id: string;
  employee_name: string | null;
  points: number;
  note: string | null;
  active: boolean;
  submitted_at: string;
};
export type Page<T> = { items: T[]; total: number; page: number; page_size: number };
export type Auction = Pick<
  Delivery,
  | "task_id"
  | "name"
  | "description"
  | "points"
  | "mode"
  | "closes_at"
  | "lowest_bid"
  | "acceptance_criteria"
  | "creativity_mode"
  | "creativity_criteria"
  | "deadline"
> & {
  closed: boolean;
  own_bid: { points: number; note: string | null; active: boolean } | null;
};
export type TaskHistory = Page<{
  task_id: string;
  name: string;
  stage: string;
  points: number | null;
  share_percent: string | null;
  earned_points: number;
  bonus_percent: number | null;
  entries: { id: string; amount: number; reason: string; created_at: string }[];
}> & { balance: number };
