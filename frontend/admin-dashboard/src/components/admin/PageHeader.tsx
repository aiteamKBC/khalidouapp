import { useAdminText } from "@/i18n/admin-text";
import type { ComponentProps } from "react";
import type { PageHeader as SharedPageHeader } from "@/components/ui/page-header";

export function PageHeader({
  title,
  description,
  actions,
}: ComponentProps<typeof SharedPageHeader>) {
  const tx = useAdminText();
  return (
    <header className="admin-page-header">
      <div className="admin-page-heading">
        <p>{tx("Khaliduo workspace")}</p>
        <h1>{title}</h1>
        {description && <div className="admin-page-description">{description}</div>}
      </div>
      {actions && <div className="admin-page-actions">{actions}</div>}
    </header>
  );
}
