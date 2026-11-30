// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { retainWebAssets } from "./config/retain-web-assets.ts";

export default defineConfig({
  vite: { plugins: [retainWebAssets()] },
  nitro: {
    // Hostinger runs the regular npm build without the Dockerfile environment.
    // Default to a persistent Node server so its LiteSpeed proxy has an upstream.
    preset: process.env.NITRO_PRESET ?? "node-server",
    output: { dir: process.env.KHALIDUO_OUTPUT_DIR ?? ".output" },
    ...{ buildDir: process.env.KHALIDUO_BUILD_DIR ?? "node_modules/.nitro-khaliduo" },
  },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
});
