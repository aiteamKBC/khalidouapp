// Spec 019: one line of table text that is cut at the END of its own text,
// in either language, with an optional extra (a tag or a code) that gives way
// first. Contract: contracts.md section 6 (truncation).
//
// - The text sits in its own isolated direction (dir="auto"), so an English
//   name on the Arabic page reads "Synthetic Overv…" and an Arabic name on the
//   English page is cut at its own end too. The cell still follows the page.
// - The extra is shown in full only when text and extra both fit; otherwise it
//   is swapped for `compact` (an icon) or hidden. It stays readable by screen
//   readers either way, so the accessible text is always the full text.
// - Whenever anything is cut or hidden, the full text shows in a tooltip on
//   hover and on keyboard focus (plain text becomes focusable only then).
import {
  cloneElement,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import "./fit-text.css";

const GAP = 6;

export function FitText({
  text,
  tooltip,
  extra,
  compact,
  trigger,
  className,
  textClassName,
}: {
  text: string;
  /** The full text in the tooltip (defaults to `text`), e.g. "Title (CODE)". */
  tooltip?: string;
  /** Gives way first: shown only when it fits beside the whole text. */
  extra?: ReactNode;
  /** What replaces `extra` when it does not fit (an icon); nothing if absent. */
  compact?: ReactNode;
  /** An interactive element (button or link) that holds the text; it becomes the tooltip trigger. */
  trigger?: ReactElement<{ children?: ReactNode }>;
  className?: string;
  textClassName?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLSpanElement>(null);
  const extraBox = useRef<HTMLSpanElement>(null);
  const extraWidth = useRef(0);
  const modeRef = useRef<"full" | "compact">("full");
  const [mode, setMode] = useState<"full" | "compact">("full");
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const measure = () => {
      const b = box.current;
      const m = main.current;
      if (!b || !m) return;
      const e = extraBox.current;
      if (e && modeRef.current === "full") extraWidth.current = e.getBoundingClientRect().width;
      const needed = m.scrollWidth + (e ? extraWidth.current + GAP : 0);
      const next = !e || needed <= b.clientWidth + 0.5 ? "full" : "compact";
      modeRef.current = next;
      setMode(next);
      setCut(m.scrollWidth > m.clientWidth + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (box.current) observer.observe(box.current);
    if (main.current) observer.observe(main.current);
    return () => observer.disconnect();
  }, [text]);

  const needsTip = cut || (extra != null && mode === "compact");
  const span = (
    <span
      ref={main}
      dir="auto"
      className={textClassName ? `asm-fit-text ${textClassName}` : "asm-fit-text"}
      // Plain text is focusable only while something is cut, to show the tooltip.
      tabIndex={!trigger && needsTip ? 0 : undefined}
    >
      {text}
    </span>
  );
  const holder = trigger ? cloneElement(trigger, {}, span) : span;
  return (
    <div ref={box} className={className ? `asm-fit ${className}` : "asm-fit"} data-fit={mode}>
      <TooltipProvider delayDuration={250}>
        <Tooltip open={needsTip && open} onOpenChange={setOpen}>
          <TooltipTrigger asChild>{holder}</TooltipTrigger>
          <TooltipContent className="asm-fit-tip">
            <span dir="auto">{tooltip ?? text}</span>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
      {extra != null ? (
        <span ref={extraBox} className="asm-fit-extra">
          {extra}
        </span>
      ) : null}
      {extra != null && compact != null && mode === "compact" ? (
        <span className="asm-fit-compact" aria-hidden="true">
          {compact}
        </span>
      ) : null}
    </div>
  );
}
