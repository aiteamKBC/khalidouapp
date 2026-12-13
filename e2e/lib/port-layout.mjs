/** Test services remain on loopback; an offset lets workspaces coexist. */
export function portLayout(raw = "0") {
  if (!/^\d{1,4}$/.test(raw) || Number(raw) > 5000) {
    throw new Error(
      "KHALIDUO_E2E_PORT_OFFSET must be an integer from 0 to 5000",
    );
  }
  const offset = Number(raw);
  return {
    offset,
    db: 55432 + offset,
    api: 8010 + offset,
    proxy: 8011 + offset,
    web: 5175 + offset,
    toxiproxyApi: 8477 + offset,
    toxiproxy: 8012 + offset,
    dead: 59999 + offset,
  };
}

/** An ancestor workspace name is not ownership of a nested worktree. */
export function ownsWorkspaceCommand(commandLine, root) {
  const normalize = (value) =>
    String(value).replaceAll("\\", "/").replaceAll("\0", " ").toLowerCase();
  const command = normalize(commandLine);
  const base = normalize(root).replace(/\/$/, "");
  return [
    "/backend",
    "/frontend/admin-dashboard/node_modules/vite/bin/vite.js",
    "/e2e/lib/proxy-server.ts",
    "/e2e/.runtime/web-output/server/index.mjs",
    "/e2e/.tools/toxiproxy-server.exe",
    "/e2e/.tools/toxiproxy-server",
  ].some((suffix) => {
    const token = base + suffix;
    for (
      let at = command.indexOf(token);
      at >= 0;
      at = command.indexOf(token, at + 1)
    ) {
      const end = at + token.length;
      if (
        (at === 0 || /[\s"'=]/.test(command[at - 1])) &&
        (end === command.length || /[\s"']/.test(command[end]))
      )
        return true;
    }
    return false;
  });
}
