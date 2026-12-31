// Switchable reverse proxy between the desktop app and the backend.
//
// Tests drive it over HTTP (POST /__e2e/mode) to make the network "go away"
// (offline), come back (online), or answer every agent call with a fixed
// status code (e.g. 401) to exercise the outbox replay policy.
//
// Run: node lib/proxy-server.ts <listenPort> <targetPort>
import http from "node:http";

const listenPort = Number(process.argv[2]);
const targetPort = Number(process.argv[3]);

type Mode = { kind: "online" } | { kind: "offline" } | { kind: "status"; status: number; pathPrefix: string }
  | { kind: "drop_response"; pathPrefix: string; remaining: number };
let mode: Mode = { kind: "online" };
/** While on: every JSON answer the desktop receives, so a test can read what it was sent. */
let recorded: string[] | null = null;
const counters = { forwarded: 0, dropped: 0, faked: 0, lostResponses: 0 };

const server = http.createServer((req, res) => {
  const url = req.url ?? "/";
  if (url.startsWith("/__e2e/")) {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (req.method === "POST" && url === "/__e2e/mode") {
        mode = JSON.parse(body) as Mode;
      }
      if (req.method === "POST" && url === "/__e2e/record") recorded = JSON.parse(body).on ? [] : null;
      if (req.method === "GET" && url === "/__e2e/record") {
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
        res.end((recorded ?? []).join("\n"));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ mode, counters }));
    });
    return;
  }

  if (mode.kind === "offline") {
    counters.dropped += 1;
    req.socket.destroy();
    return;
  }
  if (mode.kind === "status" && url.startsWith(mode.pathPrefix)) {
    counters.faked += 1;
    req.resume();
    res.writeHead(mode.status, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { code: "E2E_FAKED", message: `Faked ${mode.status} by the E2E proxy` } }));
    return;
  }

  counters.forwarded += 1;
  const upstream = http.request(
    { host: "127.0.0.1", port: targetPort, method: req.method, path: url,
      headers: recorded ? { ...req.headers, "accept-encoding": "identity" } : req.headers },
    (upstreamResponse) => {
      // The server has already handled/committed the request. Lose only its
      // reply, forcing the desktop to retry a transaction that already exists.
      if (mode.kind === "drop_response" && mode.remaining > 0 && url.startsWith(mode.pathPrefix)) {
        mode.remaining -= 1;
        counters.lostResponses += 1;
        upstreamResponse.resume();
        req.socket.destroy();
        return;
      }
      res.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
      upstreamResponse.pipe(res);
      if (recorded && String(upstreamResponse.headers["content-type"]).includes("json")) {
        const into = recorded, parts: Buffer[] = [];
        upstreamResponse.on("data", (part: Buffer) => parts.push(part));
        upstreamResponse.on("end", () => into.push(`${req.method} ${url} ${Buffer.concat(parts).toString("utf8")}`));
      }
    },
  );
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  req.pipe(upstream);
});

server.listen(listenPort, "127.0.0.1", () => {
  console.log(`e2e proxy :${listenPort} -> :${targetPort}`);
});
