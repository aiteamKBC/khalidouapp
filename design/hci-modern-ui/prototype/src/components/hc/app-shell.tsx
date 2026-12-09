import { Link, useRouterState } from "@tanstack/react-router";
import {
  Check,
  ChevronsUpDown,
  ClipboardList,
  FlaskConical,
  LayoutDashboard,
  Menu,
  Moon,
  Settings,
  Sun,
  Timer,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

import { AddEmployeeDialog } from "./add-employee-dialog";
import { AssignDrawer } from "./assign-drawer";
import { BrandLogo } from "./brand";
import { useHc } from "./store";

type NavTo = "/" | "/assessments" | "/employees" | "/hr" | "/settings";

interface NavItem {
  to: NavTo;
  label: string;
  icon: LucideIcon;
  exact?: boolean;
}

const HC_NAV: NavItem[] = [
  { to: "/", label: "Overview", icon: LayoutDashboard, exact: true },
  { to: "/assessments", label: "Assessments", icon: ClipboardList },
  { to: "/employees", label: "Employees", icon: Users },
];

const HR_NAV: NavItem[] = [{ to: "/hr", label: "People and work", icon: Timer }];

const WORKSPACES = [
  { id: "hc", to: "/" as const, name: "Human Capital", note: "Assessments and employees" },
  { id: "hr", to: "/hr" as const, name: "HR Manager", note: "Design preview, static sample" },
];

function RailLink({ item, onNavigate }: { item: NavItem; onNavigate?: () => void }) {
  const Icon = item.icon;
  return (
    <Link
      to={item.to}
      activeOptions={{ exact: item.exact ?? false, includeSearch: false }}
      {...(onNavigate ? { onClick: onNavigate } : {})}
      className="group relative flex min-h-11 items-center gap-3 rounded-xl px-3 font-semibold text-rail-muted transition-colors duration-150 hover:bg-rail-active/60 hover:text-rail-foreground aria-[current=page]:bg-rail-active aria-[current=page]:text-rail-foreground"
    >
      <span
        aria-hidden="true"
        className="absolute inset-y-2.5 left-0 w-1 rounded-full bg-rose-soft opacity-0 transition-opacity duration-150 group-aria-[current=page]:opacity-100"
      />
      <Icon aria-hidden="true" className="size-5 shrink-0" />
      {item.label}
    </Link>
  );
}

function Rail({ workspace, onNavigate }: { workspace: "hc" | "hr"; onNavigate?: () => void }) {
  const current = WORKSPACES.find((w) => w.id === workspace) ?? WORKSPACES[0];
  const nav = workspace === "hr" ? HR_NAV : HC_NAV;
  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto bg-rail p-3 text-rail-foreground">
      <Link
        to="/"
        {...(onNavigate ? { onClick: onNavigate } : {})}
        className="rounded-xl px-1 py-1.5 -outline-offset-2"
      >
        <BrandLogo />
      </Link>

      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Workspace: ${current?.name ?? ""}. Switch workspace`}
          className="flex min-h-12 w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-rail-border bg-rail-active/40 px-3 py-1.5 text-left transition-colors duration-150 hover:bg-rail-active"
        >
          <span className="min-w-0 leading-tight">
            <span className="block text-sm text-rail-muted">Workspace</span>
            <span className="block truncate font-semibold">{current?.name}</span>
          </span>
          <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-rail-muted" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64 rounded-xl p-1.5 shadow-raised">
          {WORKSPACES.map((w) => (
            <DropdownMenuItem key={w.id} asChild className="min-h-12 cursor-pointer rounded-lg">
              <Link to={w.to} {...(onNavigate ? { onClick: onNavigate } : {})}>
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block text-[0.9375rem] font-semibold">{w.name}</span>
                  <span className="block text-sm text-muted-foreground">{w.note}</span>
                </span>
                {w.id === workspace ? (
                  <Check aria-label="Current workspace" className="size-4 shrink-0" />
                ) : null}
              </Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <nav aria-label="Primary" className="flex flex-col gap-1">
        {nav.map((item) => (
          <RailLink key={item.to} item={item} {...(onNavigate ? { onNavigate } : {})} />
        ))}
      </nav>

      <nav
        aria-label="Secondary"
        className="mt-auto flex flex-col gap-1 border-t border-rail-border pt-3"
      >
        <RailLink
          item={{ to: "/settings", label: "Settings", icon: Settings }}
          {...(onNavigate ? { onNavigate } : {})}
        />
      </nav>
    </div>
  );
}

export function PreviewLabel({ className }: { className?: string }) {
  return (
    <p
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-sm font-semibold text-muted-foreground",
        className,
      )}
    >
      <FlaskConical aria-hidden="true" className="size-4 shrink-0" />
      Design preview · Sample data
    </p>
  );
}

export function ThemeToggle() {
  const { theme, setTheme } = useHc();
  const dark = theme === "dark";
  return (
    <button
      type="button"
      aria-pressed={dark}
      aria-label="Dark theme"
      onClick={() => setTheme(dark ? "light" : "dark")}
      className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground"
    >
      {dark ? (
        <Sun aria-hidden="true" className="size-5" />
      ) : (
        <Moon aria-hidden="true" className="size-5" />
      )}
    </button>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const workspace = pathname.startsWith("/hr") ? "hr" : "hc";
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);

  useEffect(() => setMenuOpen(false), [pathname]);

  return (
    <div className="min-h-screen">
      <a
        href="#main"
        className="sr-only z-50 rounded-xl bg-primary px-4 py-3 font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to content
      </a>

      <aside className="fixed inset-y-0 left-0 z-30 hidden w-56 lg:block">
        <Rail workspace={workspace} />
      </aside>

      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent
          side="left"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            menuButton.current?.focus();
          }}
          className="w-72 max-w-[88vw] border-0 bg-rail p-0 text-rail-foreground duration-200 data-[state=closed]:duration-150 data-[state=open]:duration-200 [&>button]:right-2 [&>button]:top-2 [&>button]:flex [&>button]:size-11 [&>button]:items-center [&>button]:justify-center [&>button]:rounded-xl [&>button]:text-rail-foreground [&>button]:opacity-100"
        >
          <SheetTitle className="sr-only">Menu</SheetTitle>
          <SheetDescription className="sr-only">Workspace and navigation</SheetDescription>
          <Rail workspace={workspace} onNavigate={() => setMenuOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="lg:pl-56">
        <div className="sticky top-0 z-20 border-b border-border/70 bg-background">
          <div className="mx-auto flex w-full max-w-[76rem] flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1.5 sm:px-6 lg:px-8">
            <button
              ref={menuButton}
              type="button"
              aria-label="Open menu"
              onClick={() => setMenuOpen(true)}
              className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-foreground transition-colors duration-150 hover:bg-accent lg:hidden"
            >
              <Menu aria-hidden="true" className="size-5" />
            </button>
            <p className="min-w-0 flex-1 truncate font-semibold lg:font-normal lg:text-muted-foreground">
              {workspace === "hr" ? "HR Manager" : "Human Capital"}
              <span className="hidden text-muted-foreground lg:inline"> · Khaliduo</span>
            </p>
            <ThemeToggle />
            <PreviewLabel className="order-last sm:order-none" />
          </div>
        </div>

        <main
          id="main"
          key={pathname}
          tabIndex={-1}
          className="page-enter mx-auto w-full max-w-[76rem] px-[min(1rem,4vw)] py-6 outline-hidden sm:px-6 lg:px-8 lg:py-8"
        >
          {children}
        </main>
      </div>

      <AssignDrawer />
      <AddEmployeeDialog />
    </div>
  );
}
