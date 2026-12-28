import type { ReactElement } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ColumnNote } from "../model/column-help";

export function ColumnHelp({
  note,
  children,
  side = "top",
}: {
  note: ColumnNote;
  children: ReactElement;
  side?: "top" | "left";
}) {
  return (
    <Tooltip delayDuration={0} disableHoverableContent>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        side={side}
        sideOffset={6}
        collisionPadding={10}
        className="pointer-events-none z-[80] max-w-[min(19rem,calc(100vw-1.5rem))] rounded-lg border bg-popover px-3 py-2 text-sm leading-6 text-popover-foreground shadow-md data-[state=closed]:hidden data-[state=closed]:animate-none"
      >
        <div dir="rtl" lang="ar" className="text-right">
          <strong className="block">{note[0]}</strong>
          {note[1]}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
