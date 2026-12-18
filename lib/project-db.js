"use strict";
const crypto = require("node:crypto");
async function provisionProjectDb(projects, maria, id, role) {
  const p = projects.get(id),
    s = p.config.services.find((x) => x.role === role && x.role !== "frontend");
  if (!s) throw Error("Select backend or combined service");
  if (
    p.error ||
    projects.jobs.get(id)?.children.size ||
    ["starting", "stopping", "running"].includes(projects.jobs.get(id)?.state)
  )
    throw Error("Stop project before provisioning");
  if (s.env.DB_USER || s.env.DB_PASSWORD || s.env.DB_NAME)
    throw Error(
      "Database environment already configured; edit settings manually",
    );
  if (!maria.running) throw Error("Start MariaDB first");
  const hash = crypto
    .createHash("sha256")
    .update(p.dir)
    .digest("hex")
    .slice(0, 16),
    db = "jsampp_" + hash,
    user = "j_" + crypto.randomBytes(10).toString("hex"),
    password = crypto.randomBytes(24).toString("base64url");
  const c = await maria.connect();
  let created = false;
  try {
    await c.query(
      "CREATE DATABASE IF NOT EXISTS `" + db + "` CHARACTER SET utf8mb4",
    );
    await c.query("CREATE USER ?@'127.0.0.1' IDENTIFIED BY ?", [
      user,
      password,
    ]);
    created = true;
    await c.query(
      "GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES ON `" +
      db +
      "`.* TO ?@'127.0.0.1'",
      [user],
    );
    if (JSON.stringify(projects.get(id).config) !== JSON.stringify(p.config))
      throw Error("Project config changed during provisioning");
    projects.save(id, {
      ...p.config,
      services: p.config.services.map((x) =>
        x === s
          ? {
            ...x,
            env: {
              ...x.env,
              DB_HOST: "127.0.0.1",
              DB_PORT: String(maria.port),
              DB_NAME: db,
              DB_USER: user,
              DB_PASSWORD: password,
            },
          }
          : x,
      ),
    });
    return { database: db, user };
  } catch (e) {
    if (created)
      await c.query("DROP USER ?@'127.0.0.1'", [user]).catch(() => { });
    throw e;
  } finally {
    await c.end();
  }
}
module.exports = { provisionProjectDb };
