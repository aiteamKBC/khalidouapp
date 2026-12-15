import { Link } from "@tanstack/react-router";
import { FileText } from "lucide-react";
import { Button } from "@/components/admin/button";
import { useAssessmentAccess } from "../../queries/access";

/** "Assessment report" for one person (spec 016). HR only; renders nothing for anyone else. */
export function ReportLink({ employeeId }: { employeeId: string }) {
  const access = useAssessmentAccess();
  if (!access.data?.enabled || !access.data.is_hr) return null;
  return (
    <Button size="sm" variant="outline" asChild>
      <Link to="/assessments/people/$employeeId/report" params={{ employeeId }}>
        <FileText className="h-4 w-4" /> Assessment report
      </Link>
    </Button>
  );
}
