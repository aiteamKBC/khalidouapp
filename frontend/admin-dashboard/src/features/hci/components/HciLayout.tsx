import { Fragment } from "react";
import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { HciSessionProvider, useHciSession } from "../queries/HciSession";
import { asStableLoad, isRevalidationFailure } from "../queries/data";
import { QueryRefreshNotice } from "./HostParts";
import { hasHci, type HciCapability } from "../model/contracts";
import { HciFrame } from "./HciFrame";
import { HciOverview } from "./HciOverview";
import { HciAsyncView } from "./parts";
import type { HciLinkSlot, HciNavLinkSlot, HciSectionId } from "./types";
import "./hci.css";
import "./host.css";
import "./hci-design.css";

const sections: {
  id: HciSectionId;
  to:
    | "/hci"
    | "/hci/employees"
    | "/hci/departments"
    | "/hci/content"
    | "/hci/access"
    | "/hci/workflows"
    | "/hci/modules"
    | "/hci/calendar"
    | "/hci/reports"
    | "/hci/settings";
  capability?: HciCapability;
}[] = [
  { id: "overview", to: "/hci" },
  { id: "employees", to: "/hci/employees", capability: "hci.profiles.view" },
  { id: "departments", to: "/hci/departments", capability: "hci.departments.view" },
  { id: "content", to: "/hci/content", capability: "hci.content.view" },
  { id: "access", to: "/hci/access", capability: "hci.access.manage" },
  { id: "workflows", to: "/hci/workflows", capability: "hci.campaigns.view" },
  { id: "modules", to: "/hci/modules", capability: "hci.content.view" },
  { id: "calendar", to: "/hci/calendar", capability: "hci.campaigns.view" },
  { id: "reports", to: "/hci/reports", capability: "hci.analytics.view" },
  { id: "settings", to: "/hci/settings", capability: "hci.settings.view" },
];
function HciLayoutBody() {
  const { context, scope } = useHciSession();
  const path = useRouterState({ select: (state) => state.location.pathname });
  const visible = sections.filter(
    (item) => !item.capability || hasHci(context.data, item.capability),
  );
  const links = Object.fromEntries(
    visible.map((item) => [
      item.id,
      ({ current, ...props }) => (
        <Link to={item.to} {...props} aria-current={current ? "page" : undefined} />
      ),
    ]),
  ) as Partial<Record<HciSectionId, HciNavLinkSlot>>;
  const current =
    [...visible]
      .reverse()
      .find(
        (item) => item.to === path || (item.id !== "overview" && path.startsWith(`${item.to}/`)),
      )?.id ?? null;
  return (
    <HciFrame
      current={current}
      navigationKey={path}
      sections={links}
      backLink={(props) => <Link to="/workspace" {...props} />}
      banner={
        isRevalidationFailure(context) ? (
          <QueryRefreshNotice query={context} subject="HCI access" />
        ) : undefined
      }
    >
      <HciAsyncView result={asStableLoad(context)} subject="HCI access">
        {() => (
          <Fragment key={scope}>
            <Outlet />
          </Fragment>
        )}
      </HciAsyncView>
    </HciFrame>
  );
}
export function HciLayout() {
  return (
    <HciSessionProvider>
      <HciLayoutBody />
    </HciSessionProvider>
  );
}
export function HciOverviewPage() {
  const { context } = useHciSession();
  const links = Object.fromEntries(
    sections
      .filter(
        (item) =>
          item.id !== "overview" && item.capability && hasHci(context.data, item.capability),
      )
      .map((item) => [
        item.id,
        (props: Parameters<HciLinkSlot>[0]) => <Link to={item.to} {...props} />,
      ]),
  );
  return <HciOverview sections={links} />;
}
