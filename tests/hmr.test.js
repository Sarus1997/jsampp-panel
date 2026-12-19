const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const { createJsServer } = require("../server-core");

test("Next.js HMR upgrade reaches the managed project with its query intact", async (t) => {
  const upstream = http.createServer();
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const target = upstream.address().port;
  const probe = http.createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));

  let route, received;
  const gateway = createJsServer({
    root: __dirname,
    port,
    projects: {
      route(...args) {
        route = args;
        return { proxy: `http://127.0.0.1:${target}`, prefix: "" };
      },
    },
  });
  t.after(async () => {
    await gateway.stop();
    upstream.close();
  });
  upstream.on("upgrade", (req, socket) => {
    received = req;
    socket.end("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n");
  });
  await gateway.start();
  const host = "portfolio.localhost";
  const path = "/_next/hmr?id=dev";
  const req = http.get({
    host: "127.0.0.1", port, path, timeout: 3000,
    headers: {
      Host: `${host}:${port}`,
      Connection: "Upgrade",
      Upgrade: "websocket",
      Cookie: "jsadmin_sid=private",
    },
  });
  req.on("timeout", () => req.destroy(new Error("Upgrade timed out")));
  req.on("response", (res) => req.destroy(new Error(`HTTP ${res.statusCode}`)));
  const [response, socket] = await once(req, "upgrade");
  socket.destroy();
  assert.equal(response.statusCode, 101);
  assert.deepEqual(route, [host, "/_next/hmr", "http", port]);
  assert.equal(received.url, path);
  assert.equal(received.headers.host, `127.0.0.1:${target}`);
  assert.equal(received.headers.cookie, undefined);
});
