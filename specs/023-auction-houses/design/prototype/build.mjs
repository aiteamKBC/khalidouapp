// Bundles the prototype into one self-contained index.html (no server, no network).
// Usage: node build.mjs [path to a frontend/admin-dashboard with node_modules]
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(process.argv[2] ?? join(here, "../../../../frontend/admin-dashboard"));
const require = createRequire(join(app, "package.json"));
const { rolldown } = await import(pathToFileURL(require.resolve("rolldown")).href);
const data = (name, type) =>
  `data:${type};base64,${readFileSync(join(here, "assets", name)).toString("base64")}`;

const bundle = await rolldown({
  input: join(here, "src/main.tsx"),
  platform: "browser",
  resolve: { modules: [join(app, "node_modules")] },
  transform: { jsx: { runtime: "automatic" }, define: { "process.env.NODE_ENV": '"production"' } },
});
const { output } = await bundle.generate({ format: "iife", minify: true });
const css = ["tokens.css", "kit.css", "screens.css", "helpers.css", "kinds.css", "routines.css", "strikes.css", "people.css", "requests.css"]
  .map((name) => readFileSync(join(here, "src", name), "utf8"))
  .join("\n")
  .replace(/asset\(([\w.-]+)\)/g, (_, name) =>
    `url("${data(name, name.endsWith(".png") ? "image/png" : "font/woff2")}")`);
const script = output[0].code.replaceAll("</script", "<\\/script");
writeFileSync(
  join(here, "index.html"),
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Auction houses design</title>
<style>${css}</style>
</head>
<body><div id="root"></div><script>${script}</script></body>
</html>
`,
);
console.log("built index.html");
