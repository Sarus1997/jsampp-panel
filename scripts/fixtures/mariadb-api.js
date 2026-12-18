"use strict";
const http = require("node:http");
const mysql = require("mysql2/promise");

async function start() {
  const db = mysql.createPool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  });
  await db.query("CREATE TABLE todos (title VARCHAR(200) NOT NULL)");

  http.createServer(async (req, res) => {
    if (req.url !== "/api/todos") return res.writeHead(404).end();
    res.setHeader("Content-Type", "application/json");
    try {
      if (req.method === "POST") {
        let body = "";
        for await (const chunk of req) body += chunk;
        const { title } = JSON.parse(body);
        await db.execute("INSERT INTO todos (title) VALUES (?)", [title]);
        return res.writeHead(201).end(JSON.stringify({ ok: true }));
      }
      if (req.method !== "GET") return res.writeHead(405).end();
      const [rows] = await db.query("SELECT title FROM todos");
      res.end(JSON.stringify(rows));
    } catch (error) {
      console.error(error.message);
      res.writeHead(500).end(JSON.stringify({ error: "Test API failed" }));
    }
  }).listen(Number(process.env.PORT), "127.0.0.1");
}

start().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
