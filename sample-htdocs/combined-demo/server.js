const http = require("node:http");
http
  .createServer((q, r) => {
    if (q.url.startsWith("/api/")) {
      r.setHeader("Content-Type", "application/json");
      return r.end(JSON.stringify({ ok: true, service: "combined" }));
    }
    r.setHeader("Content-Type", "text/html; charset=utf-8");
    r.end(
      '<!doctype html><meta charset="utf-8"><title>Combined demo</title><h1>JSAMPP combined project</h1><p>One Node server serves frontend and backend.</p><a href="/api/health">API health</a>',
    );
  })
  .listen(Number(process.env.PORT || 24102), "127.0.0.1");
