const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "../../src/VerseDataGateway.Windows/mfd/assets/app.js"), "utf8");

function pairingFixture(savedDiagnostics = null) {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      hidden: id === "dashboard",
      value: "",
      textContent: "",
      disabled: false,
      className: "",
      dataset: {},
      attributes: {},
      classList: {
        values: new Set(),
        toggle(name, enabled) { enabled ? this.values.add(name) : this.values.delete(name); },
        contains(name) { return this.values.has(name); }
      },
      parentElement: { className: "" },
      listeners: {},
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(type, callback) { this.listeners[type] = callback; }
    });

    return elements.get(id);
  };
  const values = new Map([["mfd-session-token", "revoked-token"]]);
  if (savedDiagnostics !== null) values.set("mfd-diagnostics", savedDiagnostics);
  const requests = [];
  const sockets = [];
  let resolveResponse;
  const response = new Promise(resolve => { resolveResponse = resolve; });
  let replacedUrl;
  class Socket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.listeners = {};
      sockets.push(this);
    }
    addEventListener(type, callback) { this.listeners[type] = callback; }
    send() {}
    close() {}
  }
  Socket.OPEN = 1;
  const context = {
    document: { getElementById: element },
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key)
    },
    window: { location: { hash: "#pair=123456", pathname: "/", search: "", host: "gateway:8080" } },
    history: { replaceState(_state, _title, url) { replacedUrl = url; } },
    MfdFocus: { init() {} },
    MfdWorkspace: {
      init() {}, start() {}, paint() {}, resetEvents() {}, receive() {}, canLeave: () => true, reset() {}
    },
    MfdDeviceIdentity: { getOrCreate: () => "123e4567-e89b-42d3-a456-426614174000" },
    WebSocket: Socket,
    performance: { now: () => 0 },
    URLSearchParams,
    fetch: (url, options) => {
      requests.push({ url, options });
      return response;
    },
    setInterval() {},
    setTimeout,
    clearTimeout
  };
  vm.runInNewContext(source, context);
  return {
    context, element, values, requests, sockets, response,
    resolveResponse: resolve => resolveResponse(resolve),
    replacedUrl: () => replacedUrl
  };
}

test("diagnostics are opt-in and the preference is remembered", () => {
  const view = pairingFixture();
  const button = view.element("diagnostics-toggle");
  assert.equal(button.attributes["aria-pressed"], "false");
  assert.equal(view.element("dashboard").classList.contains("show-diagnostics"), false);
  button.listeners.click();
  assert.equal(button.attributes["aria-pressed"], "true");
  assert.equal(view.element("dashboard").classList.contains("show-diagnostics"), true);
  assert.equal(view.values.get("mfd-diagnostics"), "on");
  const restored = pairingFixture(view.values.get("mfd-diagnostics"));
  assert.equal(restored.element("dashboard").classList.contains("show-diagnostics"), true);
  assert.equal(restored.element("diagnostics-toggle").attributes["aria-pressed"], "true");
  button.listeners.click();
  assert.equal(view.values.get("mfd-diagnostics"), "off");
});

test("QR pairing replaces a saved revoked session instead of reconnecting with it", async () => {
  const view = pairingFixture();
  assert.equal(view.values.has("mfd-session-token"), false);
  assert.equal(view.replacedUrl(), "/");
  assert.equal(view.requests.length, 1);
  assert.equal(view.requests[0].url, "/api/pair/request");
  assert.equal(JSON.parse(view.requests[0].options.body).code, "123456");
  assert.equal(view.sockets.length, 0);

  view.resolveResponse({
    status: 200,
    ok: true,
    json: async () => ({ session_token: "new-token" })
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(view.values.get("mfd-session-token"), "new-token");
  assert.equal(view.sockets.length, 1);
  assert.equal(view.element("pairing").hidden, true);
  assert.equal(view.element("dashboard").hidden, false);
});

test("profile actions close after selection or Escape", () => {
  const view = pairingFixture();
  const menu = view.element("profile-actions-menu");
  menu.open = true;
  menu.listeners.click({ target: { closest: () => ({}) } });
  assert.equal(menu.open, false);

  let focused = false, prevented = false, stopped = false;
  menu.open = true;
  menu.querySelector = () => ({ focus() { focused = true; } });
  menu.listeners.keydown({
    key: "Escape",
    preventDefault() { prevented = true; },
    stopPropagation() { stopped = true; }
  });
  assert.equal(menu.open, false);
  assert.equal(focused && prevented && stopped, true);
});
