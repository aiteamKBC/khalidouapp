import { createFileRoute } from "@tanstack/react-router";
import { BankPage } from "@/features/assessments/components/admin/BankPage";

// Spec 013 L3/H4 test bank; the parent route guards access, the server enforces it.
export const Route = createFileRoute("/_app/assessments/bank/")({ component: BankPage });
