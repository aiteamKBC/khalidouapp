import logo from "@/assets/khaliduo-logo.png.asset.json";
import { cn } from "@/lib/utils";

/** The original Khaliduo shield, shown whole and unaltered, with its adjacent wordmark. */
export function BrandLogo({
  tone = "rail",
  size = 40,
}: {
  tone?: "rail" | "surface";
  size?: number;
}) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span
        className={cn(
          "flex shrink-0 items-center justify-center rounded-xl",
          tone === "rail" ? "bg-rail-foreground" : "bg-secondary",
        )}
      >
        <img
          src={logo.url}
          alt="Khaliduo logo"
          width={size}
          height={size}
          fetchPriority="high"
          style={{ width: `${size / 16}rem`, height: `${size / 16}rem` }}
          className="object-contain"
        />
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block text-[1.0625rem] font-bold tracking-tight">Khaliduo</span>
        <span
          className={cn(
            "block whitespace-nowrap text-sm tracking-tight",
            tone === "rail" ? "text-rail-muted" : "text-muted-foreground",
          )}
        >
          Kent Business College
        </span>
      </span>
    </span>
  );
}
