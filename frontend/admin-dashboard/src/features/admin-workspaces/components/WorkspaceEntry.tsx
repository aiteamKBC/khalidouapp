import { WorkspaceCard, type WorkspaceLinkSlot } from "./WorkspaceCard";
import { LockKeyhole } from "lucide-react";

export interface WorkspaceEntryProps {
  /** Host link to the existing permission-aware HR destination. */
  hrLink: WorkspaceLinkSlot;
  /** Host link to the HCI introduction. */
  hciLink: WorkspaceLinkSlot;
}

export function WorkspaceEntry({ hrLink, hciLink }: WorkspaceEntryProps) {
  return (
    <main id="main-content" tabIndex={-1} className="kh-main">
      <p className="kh-eyebrow">Your Khaliduo workspace</p>
      <h1 className="kh-title">Choose your workspace</h1>
      <p className="kh-entry-lead">Manage the everyday. Make room for development.</p>
      <div className="kh-grid">
        <WorkspaceCard kind="hr" link={hrLink} />
        <WorkspaceCard kind="hci" link={hciLink} />
      </div>
      <div className="kh-entry-note">
        <LockKeyhole size={20} aria-hidden="true" />
        <p>
          <strong>The same people. A shared foundation.</strong>
          <br />
          Both workspaces use the same employee identities. Your access determines what you can view
          and manage.
        </p>
      </div>
    </main>
  );
}
