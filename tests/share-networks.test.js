"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { shareInterfaces } = require("../lib/website");
const ipv4 = address => ({ family: "IPv4", address, internal: false });
const adapters = {
  "vEthernet (WSL (Hyper-V firewall))": [ipv4("172.24.208.1")],
  "VPN - VPN Client": [ipv4("10.0.0.10")],
  Ethernet: [ipv4("192.168.20.4")],
  "Wi-Fi": [ipv4("192.168.30.16"), { family: "IPv6", address: "fe80::1" }],
};

test("Wi-Fi comes before WSL, VPN and wired addresses, even when listed last", () => {
  const choices = shareInterfaces(adapters);
  assert.deepEqual(choices.map(x => x.address),
    ["192.168.30.16", "192.168.20.4", "127.0.0.1", "172.24.208.1", "10.0.0.10"]);
  assert.equal(choices[0].name, "Wi-Fi");
  assert.equal(choices[3].kind, "virtual");
  assert.equal(shareInterfaces({Ethernet:[ipv4("172.24.208.1")]})[0].kind, "lan");
});

test("loopback is the default with only virtual, public or link-local adapters", () => {
  const choices = shareInterfaces({
    vEthernet: [ipv4("10.20.30.40")],
    disconnected: undefined,
    docker0: [ipv4("172.17.0.1")],
    Ethernet: [ipv4("169.254.0.1"), ipv4("203.0.113.10"), ipv4("0.0.0.0")],
    lo: [{ ...ipv4("127.0.0.1"), internal: true }],
  });
  assert.deepEqual(choices.map(x => x.kind), ["local", "virtual", "virtual", "link", "other"]);
  assert.equal(shareInterfaces({ vEthernet: [ipv4("10.0.0.1")], "Wi-Fi": [ipv4("10.0.0.1")] }).length, 2);
});

test("Portal suggests the LAN IP, warns on WSL, and never silently selects the first legacy IP", async () => {
  const elements = new Map();
  function el(id) {
    if (!elements.has(id)) elements.set(id, {
      textContent: "", value: "", classList: {toggle() {}, remove() {}},
      replaceChildren(...choices) {this.choices = choices; this.value = choices[0]?.value;},
      showModal() {}, addEventListener(event,fn) {this[event] = fn;},
    });
    return elements.get(id);
  }
  const data = {projects:[], shareInterfaces:shareInterfaces(adapters),
    sharing:{id:"demo",url:"http://172.24.208.1:8088/"}};
  const context = {
    document:{getElementById:el,querySelectorAll:()=>[],createElement:()=>({})},
    window:{},location:{hash:""},sessionStorage:{getItem(){}},setInterval(){},
    Option:class { constructor(text,value){this.text=text;this.value=value;} },
    URL, fetch:async()=>({ok:true,json:async()=>data}),
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../portal/portal.js"),"utf8"), context);
  await context.refresh();
  assert.match(el("shared-network").textContent,/WSL.*192\.168\.30\.16/);
  const project = {id:"demo",name:"demo",config:{}};
  context.openShare(project);
  const select = el("share-host");
  assert.equal(select.value,"192.168.30.16");
  assert.match(select.choices[0].text,/Wi-Fi/);
  select.value = "172.24.208.1";
  select.change();
  assert.match(el("share-network").textContent,/WSL.*192\.168\.30\.16/);
  delete data.shareInterfaces;
  data.shareHosts = ["172.24.208.1","192.168.30.16","127.0.0.1"];
  await context.refresh();
  context.openShare(project);
  assert.equal(select.value,"");
});

test("VPN and public route previews stay bound to one LAN share and never query the WAN address", async () => {
  const elements = new Map();
  const el = id => {
    if (!elements.has(id)) elements.set(id, {
      value: "", textContent: "", classList: {toggle() {}},
      replaceChildren() {}, showModal() {this.open=true;},
      addEventListener(event,fn) { this[event]=fn; },
    });
    return elements.get(id);
  };
  const data = {projects:[],shareInterfaces:shareInterfaces(adapters),
    sharing:{id:"demo",url:"http://192.168.30.16:8088/",session:"first"}};
  const requests = [];
  const context = {
    document:{getElementById:el,querySelectorAll:()=>[],createElement:()=>({})},
    window:{},location:{hash:""},sessionStorage:{getItem(){}},setInterval(){},URL,
    fetch:async url => {requests.push(url);return {ok:true,json:async()=>data};},
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../portal/portal.js"),"utf8"), context);
  await context.refresh();
  el("routes-open").click();
  assert.equal(el("vpn-command").textContent,"tailscale set --advertise-routes=192.168.30.16/32");
  assert.equal(el("vpn-url").textContent,data.sharing.url);
  const input = ip => {el("route-wan").value=ip;el("route-wan").input();};
  for(const bad of ["127.0.0.1","10.0.1.1","172.31.2.2","192.168.30.16","100.64.0.1",
      "100.127.255.255","169.254.0.1","203.0.113.1","1.2.3.256","1.1.1.1:443","https://example.org"]) {
    input(bad);
    assert.equal(el("route-result").hidden,true);
    assert.equal(el("route-url").textContent,"");
  }
  input("1.2.3.4");
  assert.equal(el("route-url").textContent,"https://1.2.3.4/");
  assert.match(el("route-rule").textContent,/192\.168\.30\.16:443$/);
  el("route-protocol").value="http";
  el("route-protocol").change();
  el("route-port").value="18088";
  el("route-port").input();
  assert.equal(el("route-url").textContent,"http://1.2.3.4:18088/");
  assert.match(el("route-rule").textContent,/192\.168\.30\.16:8088$/);
  el("route-port").value="65536";
  el("route-port").input();
  assert.equal(el("route-result").hidden,true);
  data.sharing.session="next";
  await context.refresh();
  assert.equal(el("routes-setup").hidden,true);
  assert.ok(requests.every(url=>url==="/portal/api/projects"));
});
