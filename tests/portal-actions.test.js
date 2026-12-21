"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

test("Portal follows live progress and only offers sharing for ready services", async () => {
  function element() {
    return {
      dataset: {}, value: "", textContent: "", children: [],
      classList: { add() {} }, setAttribute() {}, removeAttribute() {},
      addEventListener(event, fn) { this[event] = fn; },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
    };
  }
  const elements = new Map();
  const el = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const p = {
    name: "demo", id: "demo", state: "stopped", processes: [], shareMode: "prepare", cleaning: false,
    config: { services: [{ framework: "Next.js", role: "app", port: 4000 }] },
  };
  const calls = [];
  const context = {
    document: { getElementById: el, createElement: element, createTextNode: element, querySelectorAll: () => [] },
    window: {}, sessionStorage: { getItem() {} }, location: { hash: "" },
    setInterval() {}, confirm: () => true,
    async fetch(url, options) {
      if (options.body) {
        calls.push([url, JSON.parse(options.body)]);
        p.state = url.endsWith("/stop") ? "stopped" : "starting";
      }
      return { ok: true, json: async () => ({ projects: [structuredClone(p)] }) };
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../portal/portal.js"), "utf8"), context);
  const button = name => el("projects").children[0].children.at(-1).children
    .find(b => b.dataset.focus === "demo-" + name);
  await context.refresh();
  await button("action").click();
  assert.equal(el("message").textContent, "กำลังเริ่ม demo");
  assert.equal(button("action").textContent, "ยกเลิก");
  p.state = "running";
  await context.refresh();
  assert.equal(el("message").textContent, "");
  assert.equal(button("action").textContent, "หยุด");
  assert.equal(button("share"), undefined);
  await button("prepare").click();
  assert.deepEqual(calls.at(-1), ["/portal/api/prepare-share", { id: "demo", trust: true }]);
  p.state = "error";
  await context.refresh();
  assert.equal(el("message").textContent, "");
  await button("prepare").click();
  p.state = "running";
  p.shareMode = "ready";
  await context.refresh();
  assert.equal(button("share").disabled, false);
  assert.equal(button("prepare"), undefined);
  await button("action").click();
  assert.equal(button("action").textContent, "เริ่ม");
  assert.equal(el("message").textContent, "");
});
