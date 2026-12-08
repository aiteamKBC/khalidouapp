import type { ReactNode } from "react";
import "../workspace.css";

export function WorkspaceShell({
  children,
  homeLink,
  controls,
}: {
  children: ReactNode;
  homeLink: ReactNode;
  controls: ReactNode;
}) {
  return (
    <div className="khaliduo-workspaces kh-design kh-shell">
      <a className="kh-skip" href="#main-content">
        Skip to content
      </a>
      <header className="kh-header">
        {homeLink}
        <div className="kh-controls">{controls}</div>
      </header>
      {children}
      <footer className="kh-footer">
        <span>Kent Business College · Khaliduo</span>
      </footer>
    </div>
  );
}
