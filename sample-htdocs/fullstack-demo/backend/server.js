const http = require("node:http");
http
  .createServer((req, res) => {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(
      JSON.stringify({
        message: "Frontend → JSAMPP → Backend connected",
        time: new Date().toISOString(),
      }),
    );
  })
  .listen(Number(process.env.PORT || 4000), "127.0.0.1");
