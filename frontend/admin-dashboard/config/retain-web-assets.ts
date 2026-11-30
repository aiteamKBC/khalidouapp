import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import type { Plugin } from "vite";

/** Retain files after client output exists, before Nitro compiles its registry. */
export function retainWebAssets(): Plugin {
  return {
    name: "khaliduo:retain-web-assets",
    apply: "build",
    applyToEnvironment: (environment) => environment.name === "nitro",
    buildStart() {
      const previous = process.env.KHALIDUO_PREVIOUS_WEB_OUTPUT;
      if (!previous) return;
      const next = process.env.KHALIDUO_OUTPUT_DIR;
      const python = process.env.KHALIDUO_ASSET_PYTHON;
      if (!next || !python)
        throw new Error("Asset retention requires explicit staged output and Python paths");
      const report = execFileSync(
        python,
        [
          resolve(process.cwd(), "../../scripts/operations/preserve_web_assets.py"),
          "--current-output",
          previous,
          "--next-output",
          next,
        ],
        { encoding: "utf8", windowsHide: true },
      );
      const result = JSON.parse(report);
      console.info(
        `[release] Retained ${result.generations} web asset generations (${result.copied_files} copied files)`,
      );
    },
  };
}
