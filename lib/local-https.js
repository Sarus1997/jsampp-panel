"use strict";
// Local certificate authority; trust is deliberately installed manually by the owner.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const cat = (...p) => Buffer.concat(p);
const der = (tag, data) => {
  data = Buffer.from(data);
  let len = data.length;
  const b = [];
  if (len < 128) b.push(len);
  else {
    while (len) {
      b.unshift(len & 255);
      len >>= 8;
    }
    b.unshift(128 + b.length);
  }
  return cat(Buffer.from([tag, ...b]), data);
};
const seq = (...p) => der(0x30, cat(...p)),
  set = (...p) => der(0x31, cat(...p)),
  oct = (x) => der(4, x),
  bits = (x) => der(3, cat(Buffer.from([0]), x)),
  bool = (x) => der(1, [x ? 255 : 0]);
const int = (x) => {
  x = Buffer.from(x);
  while (x.length > 1 && x[0] === 0 && !(x[1] & 128)) x = x.subarray(1);
  return der(2, x[0] & 128 ? cat(Buffer.from([0]), x) : x);
};
const oid = (s) => {
  const a = s.split(".").map(Number),
    out = [a[0] * 40 + a[1]];
  for (let n of a.slice(2)) {
    const v = [n & 127];
    while ((n >>= 7)) v.unshift(128 | (n & 127));
    out.push(...v);
  }
  return der(6, out);
};
const str = (s) => der(12, Buffer.from(s)),
  name = (s) => seq(set(seq(oid("2.5.4.3"), str(s)))),
  alg = seq(oid("1.2.840.113549.1.1.11"), der(5, []));
const time = (d) =>
  der(
    24,
    Buffer.from(
      d
        .toISOString()
        .replace(/[-:T]/g, "")
        .replace(/\.\d{3}/, ""),
    ),
  );
const ext = (id, value, critical = false) =>
  seq(oid(id), ...(critical ? [bool(true)] : []), oct(value));
function pem(label, b) {
  return `-----BEGIN ${label}-----\n${b
    .toString("base64")
    .match(/.{1,64}/g)
    .join("\n")}\n-----END ${label}-----\n`;
}
function pair() {
  return crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
}
function cert({ subject, issuer, publicKey, signer, ca = false, hosts = [] }) {
  const serial = crypto.randomBytes(16);
  serial[0] &= 127;
  serial[0] |= 1;
  const now = Date.now(),
    days = ca ? 1825 : 180;
  const extensions = [
    ext("2.5.29.19", ca ? seq(bool(true), int([0])) : seq(), true),
    ext("2.5.29.15", ca ? der(3, [1, 6]) : der(3, [5, 160]), true),
  ];
  if (!ca) {
    extensions.push(ext("2.5.29.37", seq(oid("1.3.6.1.5.5.7.3.1"))));
    extensions.push(
      ext(
        "2.5.29.17",
        seq(
          ...hosts.map((h) => der(0x82, Buffer.from(h, "ascii"))),
          der(0x87, [127, 0, 0, 1]),
        ),
      ),
    );
  }
  const tbs = seq(
    der(0xa0, int([2])),
    int(serial),
    alg,
    name(issuer),
    seq(time(new Date(now - 86400000)), time(new Date(now + days * 86400000))),
    name(subject),
    publicKey,
    der(0xa3, seq(...extensions)),
  );
  return pem(
    "CERTIFICATE",
    seq(tbs, alg, bits(crypto.sign("sha256", tbs, signer))),
  );
}
const CA = "JSAMPP Local Development CA";
function certificates(root, hosts) {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const caKey = path.join(root, "ca-key.pem"),
    caCert = path.join(root, "ca.pem");
  let key, authority;
  if (fs.existsSync(caKey) || fs.existsSync(caCert)) {
    key = fs.readFileSync(caKey, "utf8");
    authority = fs.readFileSync(caCert, "utf8");
    const parsed = new crypto.X509Certificate(authority);
    if (
      !parsed.checkPrivateKey(crypto.createPrivateKey(key)) ||
      Date.parse(parsed.validTo) < Date.now() + 181 * 86400000
    )
      throw Error(
        "CA invalid or expiring; remove old trust and rotate CA manually",
      );
  } else {
    const p = pair();
    key = p.privateKey;
    authority = cert({
      subject: CA,
      issuer: CA,
      publicKey: p.publicKey,
      signer: key,
      ca: true,
    });
    fs.writeFileSync(caKey, key, { flag: "wx", mode: 0o600 });
    fs.writeFileSync(caCert, authority, { flag: "wx", mode: 0o600 });
  }
  hosts = [...new Set(["localhost", ...hosts])].filter((h) =>
    /^[a-z0-9-]+(?:\.localhost)?$/.test(h),
  );
  const leaf = pair();
  return {
    key: leaf.privateKey,
    cert: cert({
      subject: "localhost",
      issuer: CA,
      publicKey: leaf.publicKey,
      signer: key,
      hosts,
    }),
    ca: authority,
    hosts,
  };
}
class LocalHttps {
  constructor({ root, projects, settings, save, createServer }) {
    Object.assign(this, { root, projects, settings, save, createServer });
    this.server = null;
    this.busy = false;
    this.closing = false;
    this.hosts = [];
    this.port = Number(settings.httpsPort) || 8443;
  }
  status() {
    return {
      enabled: !!this.server,
      port: this.port,
      hosts: this.hosts,
      busy: this.busy,
      ca: fs.existsSync(path.join(this.root, "ca.pem"))
        ? fs.readFileSync(path.join(this.root, "ca.pem"), "utf8")
        : null,
    };
  }
  async enable(port = this.port) {
    if (this.closing) throw Error("HTTPS shutting down");
    port = Number(port);
    if (
      !Number.isInteger(port) ||
      port < 1024 ||
      port > 65535 ||
      port === this.projects.port ||
      port === Number(this.settings.adminPort) ||
      port === Number(this.settings.mariadbPort)
    )
      throw Error("Invalid or conflicting HTTPS port");
    if (this.busy) throw Error("HTTPS busy");
    this.busy = true;
    try {
      const c = certificates(
        this.root,
        this.projects.scan().map((p) => p.host),
      );
      if (this.server) {
        if (port === this.port) {
          this.server.setSecureContext(c);
          this.hosts = c.hosts;
          return this.status();
        }
        await this.server.stop();
        this.server = null;
      }
      const s = this.createServer(port, c);
      await s.start();
      this.server = s;
      this.port = port;
      this.hosts = c.hosts;
      this.settings.httpsPort = port;
      this.settings.httpsEnabled = true;
      this.save();
      return this.status();
    } finally {
      this.busy = false;
    }
  }
  async close() {
    this.closing = true;
    while (this.busy) await new Promise((r) => setTimeout(r, 50));
    await this.disable(false);
  }
  async disable(persist = true) {
    if (this.busy) throw Error("HTTPS busy");
    this.busy = true;
    try {
      if (this.server) await this.server.stop();
      this.server = null;
      this.hosts = [];
      if (persist) {
        this.settings.httpsEnabled = false;
        this.save();
      }
    } finally {
      this.busy = false;
    }
  }
}
module.exports = { LocalHttps, certificates };
