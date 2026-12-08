import { WorkspaceCard, type WorkspaceLinkSlot } from "./WorkspaceCard";

export interface WorkspaceEntryProps {
  /** Host link to the existing permission-aware HR destination. */
  hrLink: WorkspaceLinkSlot;
  /** Host link to the HCI introduction. */
  hciLink: WorkspaceLinkSlot;
}

export function WorkspaceEntry({ hrLink, hciLink }: WorkspaceEntryProps) {
  return (
    <main id="main-content" tabIndex={-1} className="kh-main">
      <h1 className="kh-title">Choose your workspace</h1>
      <div className="kh-grid">
        <WorkspaceCard kind="hr" link={hrLink} />
        <WorkspaceCard kind="hci" link={hciLink} />
      </div>
    </main>
  );
}
