import { useState } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "@tanstack/react-router";
import { managerChapter } from "./content";
import { Guide, HelpButton } from "./Guide";

/** Help on the dashboard's screens: the managers' guide, open at the chapter of this screen. The tracker never loads
 *  this file, because it has no router. */
export function ManagerHelp() {
  const pathname = useLocation({ select: (place) => place.pathname });
  const [root, setRoot] = useState<Element | null>(null);
  return (
    <>
      <HelpButton onOpen={(button) => setRoot(button.closest(".ah"))} />
      {root &&
        createPortal(
          <Guide
            audience="manager"
            both
            chapter={managerChapter(pathname)}
            onClose={() => setRoot(null)}
          />,
          root,
        )}
    </>
  );
}
