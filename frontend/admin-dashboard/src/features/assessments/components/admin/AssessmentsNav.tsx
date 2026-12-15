// Spec 019 part A: two-level Assessments navigation and the language switch.
// Row 1: the groups this admin may see. Row 2: the active group's pages,
// hidden when the group has a single page. Visibility is today's sectionVisible.
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import type { MouseEvent } from "react";
import { canSeeMarking, requestStages, sectionFor, sectionVisible } from "../../model/admin-access";
import {
  badgeCount,
  firstVisibleItem,
  groupForPath,
  itemForPath,
  visibleGroups,
  visibleItems,
  type AdminGroupKey,
  type AdminNavItemKey,
} from "../../model/admin-nav";
import { adminAreaProps, useAdminLanguage, type AdminStrings } from "../../i18n/admin";
import { useAssessmentAccess } from "../../queries/access";
import { useMarkingCount, useRequestCount } from "../../queries/admin-exams";

type Badge = { count: number; label: string } | null;

function useNavBadges(strings: AdminStrings) {
  const access = useAssessmentAccess().data;
  // Same stage logic as the overview: the first stage is the one waiting for this admin.
  const stages = requestStages(access);
  const requests = useRequestCount(
    stages[0]?.stage ?? "leader",
    stages.length > 0 && sectionVisible(access, sectionFor("requests")),
  );
  const marking = useMarkingCount(
    canSeeMarking(access) && sectionVisible(access, sectionFor("marking")),
  );
  const waiting = badgeCount(requests.data);
  const toMark = badgeCount(marking.data);
  const requestsBadge: Badge = waiting
    ? { count: waiting, label: strings.badgeWaiting(waiting) }
    : null;
  const markingBadge: Badge = toMark ? { count: toMark, label: strings.badgeToMark(toMark) } : null;
  return {
    group: { exams: requestsBadge, results: markingBadge } as Partial<Record<AdminGroupKey, Badge>>,
    item: { requests: requestsBadge, marking: markingBadge } as Partial<
      Record<AdminNavItemKey, Badge>
    >,
  };
}

function CountBadge({ badge }: { badge: Badge | undefined }) {
  if (!badge) return null;
  return (
    <span className="asm-nav-badge">
      <span aria-hidden="true">{badge.count}</span>
      <span className="sr-only">{`, ${badge.label}`}</span>
    </span>
  );
}

export function LanguageSwitch() {
  const { language, setLanguage, strings } = useAdminLanguage();
  return (
    <div className="asm-lang" role="group" aria-label={strings.languageSwitch}>
      <button
        type="button"
        lang="en"
        aria-pressed={language === "en"}
        aria-label={strings.languageEnglishName}
        onClick={() => setLanguage("en")}
      >
        {strings.languageEnglish}
      </button>
      <button
        type="button"
        lang="ar"
        aria-pressed={language === "ar"}
        aria-label={strings.languageArabicName}
        onClick={() => setLanguage("ar")}
      >
        {strings.languageArabic}
      </button>
    </div>
  );
}

export function AssessmentsNav() {
  const access = useAssessmentAccess().data;
  const { pathname } = useLocation();
  const { language, strings } = useAdminLanguage();
  const badges = useNavBadges(strings);
  const groups = visibleGroups(access);
  const activeGroup = groupForPath(pathname);
  const activeItem = itemForPath(pathname);
  const items = activeGroup ? visibleItems(access, activeGroup) : [];
  const showGroups = groups.length > 1;
  const navigate = useNavigate();
  const openGroup = (event: MouseEvent<HTMLAnchorElement>, path: string) => {
    // New tab/window and other modified clicks keep the browser's behaviour.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    void navigate({ to: path });
  };
  return (
    <div className="asm-nav2" {...adminAreaProps(language)}>
      <div className="asm-nav2-top">
        {showGroups ? (
          <nav className="asm-groups" aria-label={strings.groupNavLabel}>
            {groups.map((group) => {
              const current = activeGroup?.key === group.key;
              return (
                // A plain anchor, not Link: Link adds aria-current="page" when the
                // group's first page is open, and only the page item may say "page".
                <a
                  key={group.key}
                  href={firstVisibleItem(group, access)!.path}
                  onClick={(event) => openGroup(event, firstVisibleItem(group, access)!.path)}
                  aria-current={current ? "true" : undefined}
                  data-current={current || undefined}
                >
                  {strings.group[group.key]}
                  <CountBadge badge={badges.group[group.key]} />
                </a>
              );
            })}
          </nav>
        ) : (
          <span />
        )}
        <LanguageSwitch />
      </div>
      {activeGroup && items.length > 1 ? (
        <nav className="asm-nav" aria-label={strings.itemNavLabel(strings.group[activeGroup.key])}>
          {items.map((navItem) => {
            const current = activeItem?.key === navItem.key;
            return (
              <Link
                key={navItem.key}
                to={navItem.path}
                activeOptions={{ exact: true, includeSearch: false }}
                aria-current={current ? "page" : undefined}
                data-current={current || undefined}
              >
                {strings.item[navItem.key]}
                <CountBadge badge={badges.item[navItem.key]} />
              </Link>
            );
          })}
        </nav>
      ) : null}
    </div>
  );
}
