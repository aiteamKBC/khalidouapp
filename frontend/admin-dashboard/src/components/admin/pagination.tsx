import { useAdminText } from "@/i18n/admin-text";
import type { useAdminPagination } from "./useAdminPagination";
import { ChevronLeft, ChevronRight } from "lucide-react";

type Props = ReturnType<typeof useAdminPagination> & { label: string };

export function AdminPagination({
  total,
  page,
  pageCount,
  pageSize,
  onPageChange,
  onPageSizeChange,
  label,
}: Props) {
  const tx = useAdminText();
  const start = total ? (page - 1) * pageSize + 1 : 0;
  const end = Math.min(page * pageSize, total);
  return (
    <nav className="admin-pagination" aria-label={tx("{0} pagination", label)}>
      <p aria-live="polite">
        {start}–{end} {tx("of")} {total} {label.toLowerCase()}
      </p>
      <div className="admin-pagination-controls">
        <label>
          {tx("Rows")}{" "}
          <select
            value={pageSize}
            onChange={(event) => onPageSizeChange(Number(event.target.value))}
            aria-label={tx("{0} rows per page", label)}
          >
            {[10, 15, 25, 50].map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          aria-label={tx("Previous {0} page", label.toLowerCase())}
        >
          <ChevronLeft aria-hidden="true" />
        </button>
        <span>
          {tx("Page")} {page} {tx("of")} {pageCount}
        </span>
        <button
          type="button"
          disabled={page >= pageCount}
          onClick={() => onPageChange(page + 1)}
          aria-label={tx("Next {0} page", label.toLowerCase())}
        >
          <ChevronRight aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}
