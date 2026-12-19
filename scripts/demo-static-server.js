#!/usr/bin/env node
/**
 * Tiny static server for the isolated SAMPLE-MODE demo (used by scripts/demo-local.ps1).
 *   node scripts/demo-static-server.js <rootDir> <port> <apiPort> [bindHost]
 * Serves the built SPA with an SPA fallback and forwards /api/* to 127.0.0.1:<apiPort> (same-origin pages such as
 * /sdk/demo-store.html assume one origin). It never forwards anywhere else; `vite preview` is deliberately not
 * used because it inherits the dev proxy to port 3001.
 */
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const [root, portArg, apiPortArg, bindHost = "127.0.0.1"] = process.argv.slice(2);
const port = Number(portArg);
const apiPort = Number(apiPortArg);
if (!root || !port || !apiPort) {
  console.error("usage: demo-static-server.js <rootDir> <port> <apiPort> [bindHost]");
  process.exit(2);
}
if ([3001, 5173].includes(port) || [3001, 5173].includes(apiPort)) {
  console.error("refusing to use port 3001/5173");
  process.exit(2);
}

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".woff2": "font/woff2",
  ".wasm": "application/wasm", ".onnx": "application/octet-stream", ".txt": "text/plain; charset=utf-8",
};

function insideRoot(base, file) {
  const rel = path.relative(path.resolve(base), path.resolve(file));
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
}

const server = http.createServer((req, res) => {
  if (req.url === "/api" || req.url.startsWith("/api/") || req.url.startsWith("/api?")) {
    const up = http.request(
      { host: "127.0.0.1", port: apiPort, path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${apiPort}` } },
      (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); },
    );
    up.on("error", () => { res.writeHead(502).end(); });
    req.pipe(up);
    return;
  }
  try {
    const url = new URL(req.url, "http://x");
    const rel = decodeURIComponent(url.pathname);
    if (rel.includes("\0")) throw new Error("bad path");
    let file = path.normalize(path.join(root, rel));
    if (!insideRoot(root, file)) { res.writeHead(403).end(); return; }
    let st = fs.existsSync(file) ? fs.statSync(file) : null;
    if (st && st.isDirectory()) {
      file = path.join(file, "index.html");
      st = fs.existsSync(file) ? fs.statSync(file) : null;
    }
    if (!st) {
      if (path.extname(rel)) { res.writeHead(404, { "content-type": "text/plain" }).end("not found"); return; }
      file = path.join(root, "index.html");
    }
    const headers = { "content-type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream" };
    if (/\/sw(-policy)?\.js$/.test(file.replace(/\\/g, "/"))) headers["cache-control"] = "no-cache";
    res.writeHead(200, headers);
    fs.createReadStream(file).pipe(res);
  } catch {
    res.writeHead(400).end();
  }
});
server.on("error", (e) => { console.error(`static server failed: ${e.message}`); process.exit(1); });
server.listen(port, bindHost, () => console.log(`demo SPA on http://${bindHost}:${port} (api -> 127.0.0.1:${apiPort})`));
