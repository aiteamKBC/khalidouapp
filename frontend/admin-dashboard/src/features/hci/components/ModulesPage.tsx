import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useInstruments, asLoad, paging } from "../queries/data";
import { AccessBoundary, Panel } from "./HostParts";
import { HciAsyncView, HciContentStatus, HciHeading, HciPager } from "./parts";
const modules = [
  {
    id: "M1",
    title: "Employee profiling",
    description:
      "Career orientation, interests, personality, aspirations, reasoning, English and role competence.",
    codes: "PCO · RIA · BFT · ASP · VER · NVR · LOG · ENG · TEC",
  },
  {
    id: "M2",
    title: "Psychological Development",
    description:
      "Hope, efficacy, resilience and optimism. Mental well-being is optional, privately scoped and requires a care pathway.",
    codes: "PSY · MWB",
  },
  {
    id: "M3",
    title: "Career & Professional Development",
    description:
      "Role clarity, career pathway clarity and perceived internal career opportunities.",
    codes: "RCL · CPC",
  },
  {
    id: "M4",
    title: "Organisational Health",
    description:
      "Job satisfaction, ease of use, usefulness, turnover intention and organisational justice.",
    codes: "JS · PEOU · PU · TI · OJ",
  },
  {
    id: "M5",
    title: "HR & Management Effectiveness",
    description: "Supervisor support and the perceived effectiveness of HR support.",
    codes: "SS · HRE",
  },
];
export function ModulesPage() {
  return (
    <AccessBoundary capability="hci.content.view">
      <ModulesBody />
    </AccessBoundary>
  );
}
function ModulesBody() {
  const [module, setModule] = useState("M1");
  const [page, setPage] = useState(1);
  const selected = modules.find((row) => row.id === module)!;
  const instruments = useInstruments({ module, page, page_size: 25 });
  return (
    <>
      <HciHeading>Assessment modules</HciHeading>
      <p className="hci-text">
        Five source modules, with separate scientific dimensions and reviewed administration. There
        is no combined HCIS employee score.
      </p>
      <div className="hci-cards">
        {modules.map((row) => (
          <button
            key={row.id}
            className="hci-card"
            aria-pressed={module === row.id}
            onClick={() => {
              setModule(row.id);
              setPage(1);
            }}
          >
            <span className="hci-card-title">
              {row.id} · {row.title}
            </span>
            <span className="hci-card-description">{row.description}</span>
          </button>
        ))}
      </div>
      <Panel title={`${selected.id} · ${selected.title}`}>
        <p>{selected.description}</p>
        <p className="hci-helper">Source instruments: {selected.codes}</p>
        {(module === "M4" || module === "M5") && (
          <p className="hci-alert">
            Original sources describe anonymous administration. The owner's work-device policy uses
            confidential, identity-linked responses with continuing screenshots. An explicit
            reviewed adaptation is required before collection.
          </p>
        )}
        <HciAsyncView result={asLoad(instruments)} subject="module instruments">
          {(value) => (
            <>
              {!value.data.length && (
                <p>No source instruments have been imported for this module.</p>
              )}
              <ul className="hci-list">
                {value.data.map((row) => (
                  <li className="hci-panel" key={row.id}>
                    <Link
                      className="hci-link"
                      to="/hci/content/instruments/$instrumentId"
                      params={{ instrumentId: row.id }}
                    >
                      {row.code} · {row.title}
                    </Link>
                    <HciContentStatus state={row.latest_version?.status ?? "no_versions"} />
                    <p>
                      {row.latest_version
                        ? `${row.latest_version.item_count} source questions · ${row.latest_version.label}`
                        : "No version yet"}
                    </p>
                  </li>
                ))}
              </ul>
              <HciPager paging={paging(value.meta, page, setPage)} label="Page navigation" />
            </>
          )}
        </HciAsyncView>
      </Panel>
    </>
  );
}
