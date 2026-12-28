// Auction houses (spec 023) are off in the ordinary stack, as task points are.
//   node lib/houses.ts on    restarts the disposable backend with the feature and adds its people and work once
//   node lib/houses.ts off   restarts it without the feature; what was added stays, as after a real switch-off
// startBackend and seedHouses use backendEnv's loopback/disposable-database guard.
import { pathToFileURL } from "node:url";
import { killRecorded, loadSecrets, seedHouses, startBackend } from "./stack.ts";

export async function switchHouses(on: boolean) {
  process.env.KHALIDUO_E2E_AUCTION_HOUSES = String(on);
  // Points stay on in both: the release gate runs this after the points stage, and "as before" includes them.
  process.env.KHALIDUO_E2E_TASK_POINTS = "true";
  killRecorded(["backend"]);
  if (on) seedHouses(loadSecrets());
  await startBackend(loadSecrets());
}

if (import.meta.url === pathToFileURL(process.argv[1]!).href) {
  const wanted = process.argv[2];
  if (wanted !== "on" && wanted !== "off") throw new Error("Say on or off: node lib/houses.ts on");
  await switchHouses(wanted === "on");
}
