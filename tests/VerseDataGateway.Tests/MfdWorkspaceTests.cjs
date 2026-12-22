const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");

const assets = path.join(__dirname, "../../src/VerseDataGateway.Windows/mfd/assets");
const source = ["presentation.js", "triggers.js", "presets.js", "editor-model.js", "editor-dnd.js", "editor-library.js",
  "editor-inspector.js", "workspace.js"]
  .map(file => fs.readFileSync(path.join(assets, file), "utf8")).join("\n");
const enter = "GAME_EVENT_TYPE_ACTOR_ENTER_SEAT";
test("offline catalog matches the documented PTU snapshot", () => {
  const docs = fs.readFileSync(path.join(__dirname, "../../docs/GAME-TELEMETRY.md"), "utf8");
  const source = fs.readFileSync(path.join(__dirname, "../../src/VerseDataGateway.Core/GameActionCatalog.cs"), "utf8");
  const documented = docs.split("## Observed action catalogue (not part of the proto)")[1]
    .split("```text")[1].split("```")[0];
  const baseline = source.split('private const string Baseline = """')[1].split('"""')[0];
  const actual = new Map();
  for (const line of baseline.trim().split("\n")) {
    const [group, names] = line.trim().split(": ");
    for (const name of names.split(" ")) actual.set(name, group);
  }
  assert.equal(actual.size, 191);
  for (const input of [documented.replace(/\r?\n/g, "\n"), documented.replace(/\r?\n/g, "\r\n")]) {
    const expected = new Map();
    let category;
    for (const line of input.split(/\r?\n/)) {
      const header = /^(\w+) \(\d+\)$/.exec(line);
      if (header) category = header[1];
      else if (/^  \w+$/.test(line)) expected.set(line.trim(), category);
    }
    assert.deepEqual([...actual].sort(), [...expected].sort());
  }
});
const profile = revision => ({
  schema_version: 1, id: "ship", name: "Ship", revision,
  pages: [
    { id: "flight", name: revision === 1 ? "Flight" : "Updated flight", tiles: [], trigger_events: [] },
    { id: "crew", name: revision === 1 ? "Crew" : "Updated crew", tiles: [], trigger_events: revision === 1 ? [] : [enter] }
  ]
});

async function fixture({ preference = { profile: "ship", page: "flight" }, startEmpty = false, failInitialFields = false, failInitialEvents = false, withAction = false, mappedAction = false, gameUnavailable = false, libraryUnavailable = false, combined = false, twoActions = false, actionsOnly = false, previousLights = false, withContract = false, extraFields = [], extraTiles = [] } = {}) {
  const elements = new Map();
  const sortables = [];
  function element(tag = "div") {
    const queries = new Map();
    const classes = new Set();
    const attributes = new Map();
    const item = {
      tagName: String(tag).toUpperCase(), children: [], dataset: {}, value: "", hidden: false, disabled: false,
      textContent: "", listeners: new Map(), parent: null,
      classList: {
        toggle(name, force = !classes.has(name)) { force ? classes.add(name) : classes.delete(name); return force; },
        add(...names) { for (const name of names) classes.add(name); },
        remove(...names) { for (const name of names) classes.delete(name); },
        contains: name => classes.has(name)
      },
      get className() { return [...classes].join(" "); },
      set className(value) { classes.clear(); for (const name of String(value).split(" ").filter(Boolean)) classes.add(name); },
      append(...items) { for (const child of items) if (child && typeof child === "object") child.parent = this; this.children.push(...items); },
      prepend(...items) { for (const child of items) if (child && typeof child === "object") child.parent = this; this.children.unshift(...items); },
      replaceChildren(...items) { this.children = []; this.append(...items); },
      remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); this.parent = null; },
      get childElementCount() { return this.children.length; },
      get options() { return this.children; },
      get selectedOptions() { return this.children.filter(option => option.value === this.value); },
      setAttribute(name, value) { attributes.set(name, String(value)); },
      getAttribute: name => attributes.get(name) ?? null,
      closest() { return null; },
      focus() {},
      select() {},
      close() { this.open = false; },
      showModal() { this.open = true; },
      addEventListener(type, callback) { this.listeners.set(type, callback); },
      click() { return this.listeners.get("click")?.({ target: this, stopPropagation() {} }); },
      querySelector(selector) {
        if (!queries.has(selector)) queries.set(selector, element());
        return queries.get(selector);
      },
      querySelectorAll() { return []; }
    };
    return item;
  }
  const getElement = id => {
    if (!elements.has(id)) {
      const item = element();
      const choices = {
        "tile-widget": ["value", "status", "list", "action"],
        "tile-format": ["auto", "number", "percent_fraction", "percent", "percent_max"]
      }[id];
      if (choices) item.append(...choices.map(value => Object.assign(element(), { value })));
      elements.set(id, item);
    }
    return elements.get(id);
  };
  let remote = startEmpty ? null : profile(1), poll, failedProfile = false, failedFields = failInitialFields, failedEvents = failInitialEvents, blockedProfile = null, blockedBody = null, blockedAction = null, blockedSave = null, blockedEvents = null, profileReads = 0;
  let eventCatalog = [enter];
  const actionRequests = [];
  const savedBodies = [];
  const exports = [];
  const shieldPower = "vehicle.state.power.shield_generators";
  const shieldLevel = "vehicle.state.shields.level";
  const fields = mappedAction ? [
    { path: shieldPower, repeated: false, numeric: false },
    { path: shieldLevel, repeated: false, numeric: true },
    { path: "vehicle.state.lights_enabled", repeated: false, numeric: false },
    ...["vehicle.state.flight.state.gear", "vehicle.state.master_mode.mode",
      "vehicle.state.flight.settings.advanced_hud_enabled_scm", "vehicle.state.flight.settings.advanced_hud_enabled_nav",
      "vehicle.state.power.weapons", "vehicle.state.power.shield_emitters", "vehicle.state.power.engines"]
      .map(path => ({ path, repeated: false, numeric: false, type: path.endsWith(".gear") || path.endsWith(".mode") ? "enum" : "bool" }))
  ] : [];
  fields.push(...extraFields);
  if (withContract) {
    const field = "actor.state.tracked_contract.details.title";
    fields.push({ path: field, repeated: false, numeric: false, type: "string" });
    remote.pages[0].tiles.push({ id: "14a8e3ae-a346-4d86-bdc0-58d0db8984e4",
      field, label: "Contract", widget: "value", size: "normal", decimals: 2, format: "auto", rules: [] });
  }
  let actionCatalog = mappedAction ? [{
    action_name: "v_power_toggle_shields", category: "spaceship_power", holdable: false,
    fields: [shieldPower, shieldLevel], enabled: true
  }] : withAction ? [{
    action_name: "v_invoke_ping", category: "spaceship_radar", holdable: true, fields: [], enabled: true
  }] : [];
  if (twoActions) actionCatalog.push({
    action_name: "v_other", category: "spaceship_power", holdable: false, fields: [shieldPower], enabled: false
  });
  if (withAction || mappedAction) {
    remote.pages[0].id = "bb2351a5-6dca-41be-a2e4-e7a33bb93503";
    remote.pages[1].id = "f1fc4de5-0b85-459b-9a7c-020da373a053";
    remote.pages[0].tiles.push({
      id: "cf08801a-1e07-4d0d-b84a-b5cf0e616323",
      field: "", label: mappedAction ? "Shields" : "Radar",
      widget: "action", size: "normal", decimals: 2, format: "auto", rules: [],
      action: mappedAction ? "v_power_toggle_shields" : "v_invoke_ping",
      ...(!mappedAction ? { hold_ms: 500 } : {})
    });
    if (combined) {
      const control = remote.pages[0].tiles[0];
      remote.pages[0].tiles = [{
        id: "14a8e3ae-a346-4d86-bdc0-58d0db8984e4", field: "", label: "Shields",
        widget: "combined", size: "wide", decimals: 2, format: "auto", rules: [],
        components: [
          { id: "8bf4dcd1-f27e-48dd-8804-b707b01ec8ba", field: shieldPower, label: "Power",
            widget: "value", size: "normal", decimals: 2, format: "auto", rules: [] },
          control
        ]
      }];
      if (twoActions) remote.pages[0].tiles[0].components.push({
        ...control, id: "092eb896-64a8-457b-8ec6-05c8765c368f", label: "Other", action: "v_other"
      });
      if (actionsOnly) remote.pages[0].tiles[0].components.shift();
    }
    if (previousLights) {
      remote.pages[0].id = "bb2351a5-6dca-41be-a2e4-e7a33bb93503";
      remote.pages[1].id = "f1fc4de5-0b85-459b-9a7c-020da373a053";
      const base = { size: "normal", decimals: 2, format: "auto", rules: [] };
      remote.pages[0].tiles = [{
        ...base, id: "14a8e3ae-a346-4d86-bdc0-58d0db8984e4", field: "", label: "Vehicle lights",
        widget: "combined", size: "wide", components: [
          { ...base, id: "8bf4dcd1-f27e-48dd-8804-b707b01ec8ba",
            field: "vehicle.state.lights_enabled", label: "Vehicle lights", widget: "value" },
          ...["v_lights", "v_lights_on", "v_lights_off"].map((action, index) => ({
            ...base, id: `00000000-0000-4000-8000-00000000000${index + 1}`,
            field: "", label: ["Lights", "Lights On", "Lights Off"][index], widget: "action", action
          }))
        ]
      }];
    }
  }
  if (remote) remote.pages[0].tiles.push(...structuredClone(extraTiles));
  const summaryStatuses = [];
  const response = (status, data, etag = null) => ({
    status, ok: status >= 200 && status < 300,
    headers: { get: () => etag },
    json: async () => structuredClone(data)
  });
  getElement("library-tabs").append(...["templates", "fields", "controls"].map(tab =>
    Object.assign(getElement("library-tab-" + tab), { dataset: { tab } })));
  const documentEvents = new Map();
  let pointedElement = null;
  const document = { getElementById: getElement, createElement: element, querySelector: getElement, querySelectorAll: () => [],
    body: element("body"), elementFromPoint: () => pointedElement,
    addEventListener(type, callback) { documentEvents.set(type, callback); },
    removeEventListener(type) { documentEvents.delete(type); } };
  const workspace = vm.runInNewContext(source + "\nMfdWorkspace;", {
    document,
    window: { addEventListener() {}, confirm: () => true, matchMedia: () => ({ matches: false }) },
    Sortable: { create(target, options) {
      const instance = { target, options, destroyed: false, destroy() { this.destroyed = true; },
        option(name, value) { this.options[name] = value; } };
      sortables.push(instance);
      return instance;
    } },
    localStorage: { getItem: () => preference ? JSON.stringify(preference) : null, setItem() {} },
    MfdFocus: { update() {} }, AbortSignal, TextEncoder, Blob, crypto: webcrypto, CSS: { escape: value => value },
    URL: { createObjectURL: blob => { exports.push(blob); return "blob:test"; }, revokeObjectURL() {} },
    Option: function (text, value) { return Object.assign(element(), { textContent: text, value }); },
    setInterval: callback => { poll = callback; }, setTimeout() {}, clearTimeout() {},
    fetch: async (url, options) => {
      if (url.endsWith("/fields")) {
        if (failedFields) { failedFields = false; return response(503, { message: "Field catalog unavailable" }); }
        return response(200, fields);
      }
      if (url.endsWith("/events")) {
        if (failedEvents) { failedEvents = false; return response(503, { message: "Event catalog unavailable" }); }
        if (blockedEvents) {
          const blocked = blockedEvents;
          blockedEvents = null;
          blocked.started();
          await blocked.wait;
        }
        return response(200, eventCatalog);
      }
      if (url.endsWith("/actions")) return gameUnavailable
        ? response(503, { message: "Game unavailable" }) : response(200, actionCatalog);
      if (url.endsWith("/action-library")) return libraryUnavailable
        ? response(503, { message: "Action library unreadable" }) : response(200, actionCatalog);
      if (url.endsWith("/actions/trigger")) {
        actionRequests.push(JSON.parse(options.body));
        if (blockedAction) {
          const blocked = blockedAction;
          blockedAction = null;
          blocked.started();
          await blocked.wait;
          if (blocked.fail) throw new Error("Connection lost");
        }
        return response(200, { status: "Ok", message: "" });
      }
      if (url.endsWith("/profiles")) {
        if (options.method === "POST") {
          const body = JSON.parse(options.body);
          savedBodies.push(body);
          remote = { ...body, id: "ship", revision: 1 };
          return response(200, remote);
        }
        const etag = '"' + (remote?.revision ?? "empty") + '"';
        const status = options.headers["If-None-Match"] === etag ? 304 : 200;
        summaryStatuses.push(status);
        return response(status, remote ? [{ id: remote.id, name: remote.name, revision: remote.revision }] : [], etag);
      }
      assert.equal(url, "/api/mfd/profiles/ship");
      if (options.method === "PUT") {
        const body = JSON.parse(options.body);
        savedBodies.push(body);
        if (blockedSave) { const blocked = blockedSave; blockedSave = null; blocked.started(); await blocked.wait; }
        remote = { ...body, revision: body.revision + 1 };
        return response(200, remote);
      }
      if (options.method === "DELETE") {
        assert.equal(options.headers["If-Match"], '"' + remote.revision + '"');
        remote = null;
        return response(204, null);
      }
      profileReads++;
      if (failedProfile) {
        failedProfile = false;
        return response(503, { message: "Temporary profile read failure" });
      }
      const data = structuredClone(remote);
      if (blockedProfile) {
        const blocked = blockedProfile;
        blockedProfile = null;
        blocked.started();
        await blocked.wait;
      }
      if (blockedBody) {
        const blocked = blockedBody;
        blockedBody = null;
        return { ...response(200, data), json: async () => {
          blocked.started();
          await blocked.wait;
          return data;
        } };
      }
      return response(200, data);
    }
  });
  workspace.init(() => "test-token", () =>
    workspace.paint({ selected_fields: [], fields: {}, connection_status: "connected" }, true, 0, () => ""));
  await workspace.start();
  assert.equal(getElement("page-title").textContent, startEmpty ? "Your flight deck" : "Flight");
  return {
    workspace, element: getElement, poll: () => poll(), sortables, summaryStatuses, actionRequests, savedBodies, exports,
    document,
    pointAt: card => {
      pointedElement = card;
      card.closest = selector => selector === "#custom-cards > [data-tile-id]" ? card : null;
      card.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 });
      documentEvents.get("pointermove")({ clientX: 50, clientY: 50 });
    },
    setFields: value => { fields.splice(0, fields.length, ...value); },
    failNextFields: () => { failedFields = true; },
    setEvents: value => { eventCatalog = value; },
    failNextEvents: () => { failedEvents = true; },
    reconnect: () => workspace.reconnected(),
    setActions: value => { actionCatalog = value; },
    changeActionCatalog: () => { actionCatalog = actionCatalog.map(action => ({ ...action, mapping_verified: true })); },
    update: () => { remote = profile(2); },
    create: () => { remote = profile(1); },
    failNextProfile: () => { failedProfile = true; },
    profileReads: () => profileReads,
    blockNextSave: () => {
      let started, release;
      const waiting = new Promise(resolve => { started = resolve; });
      const wait = new Promise(resolve => { release = resolve; });
      blockedSave = { started, wait };
      return { waiting, release };
    },
    blockNextProfile: () => {
      let started, release;
      const waiting = new Promise(resolve => { started = resolve; });
      const wait = new Promise(resolve => { release = resolve; });
      blockedProfile = { started, wait };
      return { waiting, release };
    },
    blockNextEvents: () => {
      let started, release;
      const waiting = new Promise(resolve => { started = resolve; });
      const wait = new Promise(resolve => { release = resolve; });
      blockedEvents = { started, wait };
      return { waiting, release };
    },
    blockNextProfileBody: () => {
      let started, release;
      const waiting = new Promise(resolve => { started = resolve; });
      const wait = new Promise(resolve => { release = resolve; });
      blockedBody = { started, wait };
      return { waiting, release };
    },
    blockNextAction: fail => {
      let started, release;
      const waiting = new Promise(resolve => { started = resolve; });
      const wait = new Promise(resolve => { release = resolve; });
      blockedAction = { started, wait, fail };
      return { waiting, release };
    }
  };
}

function find(root, predicate, all = []) {
  for (const child of root?.children ?? []) {
    if (!child || typeof child !== "object") continue;
    if (predicate(child)) all.push(child);
    find(child, predicate, all);
  }
  return all;
}
function libraryItems(view, tab) {
  view.element("library-tab-" + tab).click();
  return find(view.element("library-results"), item => !!item.dataset?.libraryKey);
}
const libraryNotes = view => view.element("library-results").children
  .filter(item => item.className === "library-empty").map(item => item.textContent);
const itemTitle = item => item.children[1].children[0].textContent;
const addItem = item => item.children[2].click();
function presetCard(view, name) {
  const card = libraryItems(view, "templates").find(item => itemTitle(item) === name);
  assert.ok(card, `Missing template: ${name}`);
  return card;
}
const addTemplate = (view, name) => addItem(presetCard(view, name));
const control = (view, name) => find(view.element("tile-settings"), item => item.dataset?.control === name)[0];
function drop(view, list, options) {
  const instance = view.sortables.filter(item => item.target === list && !item.destroyed).at(-1);
  assert.ok(instance, "List is not sortable");
  // Sortable has already placed the item when onEnd fires; the editor reads its index from the siblings.
  if (options.item && options.newDraggableIndex != null) {
    let previous = null;
    for (let index = 0; index < options.newDraggableIndex; index++)
      previous = { dataset: { tileId: `before-${index}` }, previousElementSibling: previous };
    options.item.previousElementSibling = previous;
  }
  instance.options.onEnd(options);
  return new Promise(resolve => setImmediate(resolve));
}

test("action tile sends a bounded command only when online and reports acceptance", async () => {
  const view = await fixture({ withAction: true });
  const card = view.element("custom-cards").children[0];
  const button = card.children[3], feedback = card.children[5];
  const snapshot = { selected_fields: [], fields: {}, connection_status: "connected" };
  view.workspace.paint(snapshot, false, 0, () => "");
  assert.equal(button.disabled, true);
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(button.disabled, false);
  await button.click();
  assert.deepEqual(view.actionRequests, [{ action_name: "v_invoke_ping", hold_ms: 500 }]);
  assert.match(feedback.textContent, /ACCEPTED.*CHECK GAME STATE/);
  view.workspace.paint(snapshot, false, 0, () => "");
  assert.equal(button.disabled, true);
});

test("available controls are re-enabled after a profile operation without another telemetry frame", async () => {
  const view = await fixture({ withAction: true });
  const button = view.element("custom-cards").children[0].children[3];
  assert.equal(button.disabled, false);
  assert.equal(button.title, "");
});

test("live controls and editing remain available if the saved action library fails", async () => {
  const view = await fixture({ withAction: true, libraryUnavailable: true });
  assert.equal(view.element("custom-cards").children[0].children[3].disabled, false);
  await view.element("edit-profile").click();
  assert.equal(itemTitle(libraryItems(view, "controls")[0]), "Invoke Ping");
  assert.match(libraryNotes(view)[0], /unreadable/);
});

test("card settings cannot change the draft while a save is in flight", async () => {
  const view = await fixture({ mappedAction: true, combined: true });
  await view.element("edit-profile").click();
  view.element("custom-cards").children[0].click();
  const name = control(view, "label");
  assert.equal(name.value, "Shields");
  const blocked = view.blockNextSave();
  const pending = view.element("save-profile").click();
  await blocked.waiting;
  name.value = "Changed while saving";
  name.listeners.get("input")();
  blocked.release();
  await pending;
  assert.equal(view.savedBodies[0].pages[0].tiles[0].label, "Shields");
  assert.equal(view.element("custom-cards").children[0].children[0].textContent, "Shields");
});

for (const fail of [false, true]) {
  test(`action feedback survives navigation and polling rebuilds (${fail ? "unknown outcome" : "accepted"})`, async () => {
    const view = await fixture({ withAction: true });
    view.workspace.paint({ selected_fields: [], fields: {}, connection_status: "connected" }, true, 0, () => "");
    const blocked = view.blockNextAction(fail);
    const pending = view.element("custom-cards").children[0].children[3].click();
    await blocked.waiting;
    assert.equal(view.element("custom-cards").children[0].children[5].textContent, "SENDING");
    view.element("page-navigation").children[1].click();
    view.element("page-navigation").children[0].click();
    let card = view.element("custom-cards").children[0];
    assert.equal(card.children[5].textContent, "SENDING");
    assert.equal(card.children[3].disabled, true);
    view.changeActionCatalog();
    await view.poll();
    card = view.element("custom-cards").children[0];
    assert.equal(card.children[5].textContent, "SENDING");
    assert.equal(card.children[3].disabled, true);
    blocked.release();
    await pending;
    assert.match(card.children[5].textContent, fail ? /may have executed.*check the game/ : /ACCEPTED.*CHECK GAME STATE/);
    assert.equal(card.children[5].dataset.detail, fail ? "warning" : "routine");
    view.element("page-navigation").children[1].click();
    view.element("page-navigation").children[0].click();
    card = view.element("custom-cards").children[0];
    assert.match(card.children[5].textContent, fail ? /may have executed.*check the game/ : /ACCEPTED.*CHECK GAME STATE/);
    assert.equal(card.children[3].disabled, false);
    assert.equal(view.actionRequests.length, 1);
  });
}

test("editing can add a game control without triggering it", async () => {
  const view = await fixture({ withAction: true });
  await view.element("edit-profile").click();
  addItem(libraryItems(view, "controls")[0]);
  assert.equal(view.element("custom-cards").children.length, 2);
  assert.equal(control(view, "action").value, "v_invoke_ping");
  await view.element("save-profile").click();
  assert.deepEqual(view.savedBodies[0].pages[0].tiles.map(tile => [tile.widget, tile.action]),
    [["action", "v_invoke_ping"], ["action", "v_invoke_ping"]]);
  assert.deepEqual(view.actionRequests, []);
});

test("known controls remain editable when the game is unavailable", async () => {
  const view = await fixture({ withAction: true, gameUnavailable: true });
  await view.element("edit-profile").click();
  const [known] = libraryItems(view, "controls");
  assert.match(libraryNotes(view)[0], /Game unavailable/);
  addItem(known);
  assert.equal(control(view, "action").value, "v_invoke_ping");
  assert.equal(view.element("custom-cards").children.length, 2);
  assert.deepEqual(view.actionRequests, []);
});

test("the editor keeps mapped controls and telemetry on separate tiles", async () => {
  const view = await fixture({ mappedAction: true });
  await view.element("edit-profile").click();
  addItem(libraryItems(view, "controls")[0]);
  assert.ok(control(view, "action"));
  assert.equal(control(view, "field"), undefined);
  addItem(libraryItems(view, "fields")[0]);
  assert.equal(control(view, "field").value, "vehicle.state.flight.settings.advanced_hud_enabled_nav");
  assert.equal(control(view, "action"), undefined);
  assert.ok(control(view, "widget").options.every(option => option.value !== "action"));
  assert.deepEqual(view.savedBodies, []);
  assert.deepEqual(view.actionRequests, []);
});

test("the editor combines existing tiles and adds a field without triggering controls", async () => {
  const view = await fixture({ mappedAction: true });
  await view.element("edit-profile").click();
  view.element("custom-cards").children[0].click();
  find(view.element("tile-settings"), item => item.textContent === "Make combined card")[0].click();
  let group = view.element("custom-cards").children[0];
  assert.equal(group.dataset.widget, "combined");
  assert.equal(group.children[1].children.length, 1);
  addItem(libraryItems(view, "fields")[0]);
  group = view.element("custom-cards").children[0];
  assert.equal(group.children[1].children.length, 2);
  await view.element("save-profile").click();
  assert.equal(view.savedBodies[0].pages[0].tiles[0].components.length, 2);
  assert.deepEqual(view.actionRequests, []);
});

const extraValue = (id, label) => ({ id: "00000000-0000-4000-8000-00000000000" + id, field: "vehicle.state.shields.level",
  label, widget: "value", size: "normal", decimals: 2, format: "auto", rules: [] });
const ids = cards => cards.map(card => card.dataset.tileId);

test("dragging reorders cards and moves them into combined cards with undo and redo", async () => {
  const view = await fixture({ mappedAction: true, combined: true, extraTiles: [extraValue(1, "Alpha"), extraValue(2, "Beta")] });
  await view.element("edit-profile").click();
  const grid = view.element("custom-cards");
  const [group, alpha, beta] = ids(grid.children);
  await drop(view, grid, { item: { dataset: { tileId: beta } }, from: grid, to: grid, oldDraggableIndex: 2, newDraggableIndex: 0 });
  assert.deepEqual(ids(grid.children), [beta, group, alpha]);
  const components = grid.children[1].children[1];
  assert.equal(components.dataset.parentId, group);
  await drop(view, grid, { item: { dataset: { tileId: alpha } }, from: grid, to: components, oldDraggableIndex: 2, newDraggableIndex: 0 });
  assert.deepEqual(ids(grid.children), [beta, group]);
  assert.equal(grid.children[1].children[1].children[0].dataset.tileId, alpha);
  view.element("undo-edit").click();
  assert.deepEqual(ids(grid.children), [beta, group, alpha]);
  view.element("undo-edit").click();
  assert.deepEqual(ids(grid.children), [group, alpha, beta]);
  assert.equal(view.element("undo-edit").disabled, true);
  view.element("redo-edit").click();
  view.element("redo-edit").click();
  assert.deepEqual(ids(grid.children), [beta, group]);
  await view.element("save-profile").click();
  assert.deepEqual(view.savedBodies[0].pages[0].tiles[1].components.map(item => item.label), ["Alpha", "Power", "Shields"]);
  assert.deepEqual(view.actionRequests, []);
});

test("keyboard moves and removals are undoable", async () => {
  const view = await fixture({ mappedAction: true, extraTiles: [extraValue(1, "Alpha")] });
  await view.element("edit-profile").click();
  const grid = view.element("custom-cards");
  const [control, alpha] = ids(grid.children);
  grid.children[0].listeners.get("keydown")({ key: "ArrowRight", altKey: true, target: grid.children[0], preventDefault() {} });
  assert.deepEqual(ids(grid.children), [alpha, control]);
  grid.children[0].listeners.get("keydown")({ key: "Delete", target: grid.children[0], preventDefault() {} });
  assert.deepEqual(ids(grid.children), [control]);
  assert.equal(view.element("editor-toast").hidden, false);
  assert.match(view.element("toast-message").textContent, /Removed "Alpha"/);
  view.element("toast-undo").click();
  assert.deepEqual(ids(grid.children), [alpha, control]);
  assert.equal(view.element("editor-toast").hidden, true);
});

test("library items can be dropped at a position or into a combined card", async () => {
  const view = await fixture({ mappedAction: true, combined: true });
  await view.element("edit-profile").click();
  const grid = view.element("custom-cards");
  const field = libraryItems(view, "fields").find(item => item.dataset.libraryKey === "field:vehicle.state.lights_enabled");
  const list = field.parent;
  await drop(view, list, { item: { dataset: field.dataset, remove() {} }, from: list, to: grid, newDraggableIndex: 0 });
  assert.equal(grid.children.length, 2);
  assert.equal(grid.children[0].children[0].textContent, "Lights Enabled");
  assert.equal(control(view, "field").value, "vehicle.state.lights_enabled");
  const components = grid.children[1].children[1];
  const action = libraryItems(view, "controls")[0];
  await drop(view, action.parent, { item: { dataset: action.dataset, remove() {} }, from: action.parent, to: components, newDraggableIndex: 1 });
  assert.deepEqual(grid.children[1].children[1].children.map(item => item.dataset.widget), ["value", "action", "action"]);
  const template = presetCard(view, "Vehicle lights");
  await drop(view, template.parent, { item: { dataset: template.dataset, remove() {} }, from: template.parent, to: template.parent });
  assert.equal(grid.children.length, 2);
  assert.deepEqual(view.actionRequests, []);
});

for (const kind of ["card", "library", "page"]) {
  test(`catalog refresh waits for an active ${kind} drag`, async () => {
    const view = await fixture({ mappedAction: true, extraTiles: [extraValue(1, "Alpha")] });
    await view.element("edit-profile").click();
    const grid = view.element("custom-cards"), nav = view.element("page-navigation");
    const source = kind === "library" ? libraryItems(view, "fields")[0].parent : kind === "page" ? nav : grid;
    const instance = view.sortables.filter(item => item.target === source && !item.destroyed).at(-1);
    const item = kind === "library" ? { dataset: source.children[0].dataset, remove() {} } :
      kind === "page" ? nav.children[0] : { dataset: { tileId: grid.children[0].dataset.tileId } };
    instance.options.onStart({ item });
    assert.equal(view.document.body.classList.contains("editor-dragging"), true);
    view.setFields([{ path: "vehicle.state.flight.instruments.speed", numeric: true, repeated: false }]);
    view.changeActionCatalog();
    await view.poll();
    assert.equal(instance.destroyed, false);
    assert.equal(view.document.body.classList.contains("editor-dragging"), true);
    const event = kind === "page" ? { item, oldIndex: 0, newIndex: 1 } : {
      item, from: source, to: grid, oldDraggableIndex: 0, newDraggableIndex: kind === "card" ? 1 : 0
    };
    await drop(view, source, event);
    assert.equal(view.document.body.classList.contains("editor-dragging"), false);
    assert.equal(view.document.body.classList.contains("dragging-from-library"), false);
    assert.equal(instance.destroyed, true);
    if (kind === "card") assert.equal(grid.children[1].dataset.tileId, item.dataset.tileId);
    if (kind === "library") assert.equal(grid.children.length, 3);
    if (kind === "page") assert.match(nav.children[1].textContent, /Flight/);
    assert.ok(libraryItems(view, "fields").some(field =>
      field.dataset.libraryKey === "field:vehicle.state.flight.instruments.speed"));
  });
}

test("a cancelled drag still applies a deferred field catalogue refresh", async () => {
  const view = await fixture({ mappedAction: true });
  await view.element("edit-profile").click();
  const item = libraryItems(view, "fields")[0], list = item.parent;
  const instance = view.sortables.filter(entry => entry.target === list && !entry.destroyed).at(-1);
  const dragged = { dataset: item.dataset, remove() {} };
  instance.options.onStart({ item: dragged });
  view.setFields([{ path: "vehicle.state.flight.instruments.speed", numeric: true, repeated: false }]);
  await view.poll();
  assert.equal(instance.destroyed, false);
  await drop(view, list, { item: dragged, from: list, to: list });
  assert.equal(view.document.body.classList.contains("dragging-from-library"), false);
  assert.ok(libraryItems(view, "fields").some(field =>
    field.dataset.libraryKey === "field:vehicle.state.flight.instruments.speed"));
});

test("full pages accept library drops that combine but roll back a full group", async () => {
  const base = { size: "normal", decimals: 2, format: "auto", rules: [], widget: "value", field: "vehicle.state.shields.level" };
  const group = (id, count) => ({ ...base, id, label: id, field: "", widget: "combined", size: "wide",
    components: Array.from({ length: count }, (_, index) => ({ ...base, id: id + "-" + index, label: "Item" })) });
  const tiles = [group("available", 1), group("full", 16),
    ...Array.from({ length: 61 }, (_, index) => ({ ...base, id: "card-" + index, label: "Card " + index }))];
  const view = await fixture({ mappedAction: true, extraTiles: tiles });
  await view.element("edit-profile").click();
  const grid = view.element("custom-cards");
  assert.equal(grid.children.length, 64);
  async function dropOnto(tab, targetIndex, name) {
    const item = tab === "templates" ? presetCard(view, name) : libraryItems(view, tab)[0];
    const list = item.parent;
    const instance = view.sortables.filter(entry => entry.target === list && !entry.destroyed).at(-1);
    const dragged = { dataset: item.dataset, remove() {} };
    instance.options.onStart({ item: dragged });
    view.pointAt(grid.children[targetIndex]);
    await drop(view, list, { item: dragged, from: list, to: list });
  }
  await dropOnto("fields", 3);
  assert.equal(grid.children.length, 64);
  assert.equal(grid.children[3].children[1].children.length, 2);
  view.element("undo-edit").click();
  await dropOnto("fields", 1);
  assert.equal(grid.children.length, 64);
  assert.equal(grid.children[1].children[1].children.length, 2);
  view.element("undo-edit").click();
  await dropOnto("fields", 2);
  assert.equal(grid.children.length, 64);
  assert.equal(grid.children[2].children[1].children.length, 16);
  assert.match(view.element("editor-error").textContent, /at most 16 items/);
  await dropOnto("templates", 3, "Vehicle lights");
  assert.equal(grid.children.length, 64);
  assert.equal(grid.children[3].children[1].children.length, 3);
});

test("cards resize through the compact and mini sizes", async () => {
  const view = await fixture({ mappedAction: true });
  await view.element("edit-profile").click();
  const card = () => view.element("custom-cards").children[0];
  const tool = label => card().children.at(-1).children.find(item => item.title.startsWith(label));
  card().click();
  assert.equal(card().children.at(-1).className, "card-toolbar");
  tool("Make Shields smaller").click();
  assert.ok(card().classList.contains("size-compact"));
  tool("Make Shields smaller").click();
  assert.ok(card().classList.contains("size-mini"));
  await view.element("save-profile").click();
  assert.equal(view.savedBodies[0].pages[0].tiles[0].size, "mini");
  await view.element("edit-profile").click();
  view.element("custom-cards").children[0].click();
  control(view, "size-large").click();
  assert.ok(card().classList.contains("size-large"));
});

test("combined cards can use the full width and a wrapping horizontal layout", async () => {
  const view = await fixture({ mappedAction: true, combined: true });
  await view.element("edit-profile").click();
  view.element("custom-cards").children[0].click();
  control(view, "size-extra-wide").click();
  assert.ok(view.element("custom-cards").children[0].classList.contains("size-extra-wide"));
  control(view, "size-full").click();
  const layout = control(view, "layout");
  layout.value = "horizontal";
  layout.listeners.get("change")();
  let card = view.element("custom-cards").children[0];
  assert.ok(card.classList.contains("size-full"));
  assert.ok(card.children[1].classList.contains("layout-horizontal"));
  view.element("undo-edit").click();
  assert.ok(!view.element("custom-cards").children[0].children[1].classList.contains("layout-horizontal"));
  view.element("redo-edit").click();
  await view.element("save-profile").click();
  assert.equal(view.savedBodies[0].pages[0].tiles[0].size, "full");
  assert.equal(view.savedBodies[0].pages[0].tiles[0].layout, "horizontal");
  card = view.element("custom-cards").children[0];
  assert.ok(card.classList.contains("size-full"));
  assert.ok(card.children[1].classList.contains("layout-horizontal"));
});

test("pages can be added, reordered and deleted with an undo toast", async () => {
  const view = await fixture({ mappedAction: true });
  await view.element("edit-profile").click();
  view.element("add-page").click();
  const navigation = view.element("page-navigation");
  assert.equal(navigation.children.length, 3);
  assert.equal(view.element("page-title").textContent, "Page 3");
  await drop(view, navigation, { oldIndex: 2, newIndex: 0 });
  assert.match(navigation.children[0].textContent, /Page 3/);
  view.element("delete-page").click();
  assert.equal(navigation.children.length, 2);
  assert.match(view.element("toast-message").textContent, /Deleted page "Page 3"/);
  view.element("toast-undo").click();
  assert.equal(navigation.children.length, 3);
  await view.element("save-profile").click();
  assert.deepEqual(view.savedBodies[0].pages.map(item => item.name), ["Page 3", "Flight", "Crew"]);
});

test("page move buttons reorder the selected page and support undo", async () => {
  const view = await fixture({ mappedAction: true });
  await view.element("edit-profile").click();
  const nav = view.element("page-navigation");
  assert.equal(view.element("move-page-left").disabled, true);
  assert.equal(view.element("move-page-right").disabled, false);
  view.element("move-page-right").click();
  assert.match(nav.children[1].textContent, /Flight/);
  assert.equal(view.element("move-page-right").disabled, true);
  assert.equal(view.element("move-page-left").disabled, false);
  view.element("undo-edit").click();
  assert.match(nav.children[0].textContent, /Flight/);
  view.element("redo-edit").click();
  view.element("move-page-left").click();
  assert.match(nav.children[0].textContent, /Flight/);
});

test("the lights template includes the observed field and controls even if unselected", async () => {
  const view = await fixture({ withAction: true, gameUnavailable: true });
  await view.element("edit-profile").click();
  addTemplate(view, "Vehicle lights");
  const preview = view.element("custom-cards").children[1].children[1].children;
  assert.deepEqual(preview.slice(1).map(item => item.children[0].textContent), ["Toggle"]);
  await view.element("save-profile").click();
  const group = view.savedBodies[0].pages[0].tiles[1];
  assert.equal(group.widget, "combined");
  assert.equal(group.components[0].field, "vehicle.state.lights_enabled");
  assert.deepEqual(group.components.slice(1).map(item => item.action), ["v_lights"]);
  assert.deepEqual(view.actionRequests, []);
});

test("all built-in templates render direct, descriptive controls", async () => {
  const view = await fixture({ mappedAction: true });
  await view.element("edit-profile").click();
  const expected = [
    ["Toggle"], ["Toggle"], ["Toggle"],
    ["Toggle"], ["Cycle"],
    ["Toggle"], ["Toggle"], ["Toggle", "Toggle", "Toggle"]
  ];
  const names = ["Vehicle lights", "Landing gear", "G-safe", "Coupled flight", "Master mode",
    "Advanced HUD", "Flight light amplification", "System power"];
  for (let index = 0; index < expected.length; index++) {
    addTemplate(view, names[index]);
    const group = view.element("custom-cards").children.at(-1);
    const components = group.children[1].children;
    assert.deepEqual(components.filter(item => item.dataset.widget === "action").map(item => item.children[0].textContent), expected[index]);
    assert.ok(components.every(item => !item.className?.includes("instrument size-")));
  }
  await view.element("save-profile").click();
  const actionSets = view.savedBodies[0].pages[0].tiles.slice(1).map(group =>
    group.components.filter(item => item.widget === "action").map(item => item.action));
  assert.deepEqual(actionSets, [
    ["v_lights"], ["v_toggle_landing_system"], ["v_ifcs_toggle_gforce_safety"],
    ["v_ifcs_vector_decoupling_toggle"], ["v_master_mode_cycle"],
    ["v_flight_advanced_hud_toggle"], ["v_light_amplification_toggle"],
    ["v_power_toggle_weapons", "v_power_toggle_shields", "v_power_toggle_thrusters"]
  ]);
  assert.deepEqual(view.actionRequests, []);
});

test("template library explains every template and its shared field requirements", async () => {
  const view = await fixture({ mappedAction: true, extraFields: [
    { path: "actor.vitals.health.current", repeated: false, numeric: true },
    { path: "actor.vitals.health.max", repeated: false, numeric: true }
  ] });
  await view.element("edit-profile").click();
  const cards = libraryItems(view, "templates");
  assert.equal(cards.length, 16);
  const body = card => card.children[1].children;
  for (const card of cards) {
    assert.ok(body(card)[1].textContent);
    assert.match(body(card)[2].textContent, /fields shared on PC/);
    assert.ok(body(card)[3].children[1].children.length);
  }
  assert.match(body(presetCard(view, "Advanced HUD"))[2].textContent, /^3 \/ 3 /);
  assert.match(body(presetCard(view, "System power"))[2].textContent, /^4 \/ 4 /);
  const vitals = presetCard(view, "Actor vitals");
  assert.match(body(vitals)[2].textContent, /^2 \/ 10 /);
  const fields = body(vitals)[3].children[1].children;
  assert.equal(fields.find(item => item.children[1].textContent === "actor.vitals.health.max").children[0].textContent,
    "Health maximum / Shared");
  assert.equal(fields.find(item => item.children[1].textContent === "actor.vitals.oxygen.max").children[0].textContent,
    "Blood oxygen maximum / Not shared");
  addItem(vitals);
  assert.equal(view.element("custom-cards").children.at(-1).children[0].textContent, "Actor vitals");
  assert.match(view.element("workspace-message").textContent, /Added "Actor vitals".*Save/);
  assert.deepEqual(view.actionRequests, []);
});

test("template search includes special fields, descriptions and empty results", async () => {
  const view = await fixture({ mappedAction: true });
  await view.element("edit-profile").click();
  const search = view.element("field-search");
  search.value = "advanced_hud_enabled_nav";
  search.listeners.get("input")();
  assert.ok(presetCard(view, "Advanced HUD"));
  search.value = "blood oxygen maximum";
  search.listeners.get("input")();
  assert.ok(presetCard(view, "Actor vitals"));
  search.value = "does-not-exist";
  search.listeners.get("input")();
  assert.deepEqual(libraryNotes(view), ["No matching templates."]);
  search.value = "Advanced HUD Enabled Nav";
  search.listeners.get("input")();
  assert.equal(libraryItems(view, "templates").length, 0);
  assert.deepEqual(libraryNotes(view), ["No matching templates.", "Found in Fields (1)."]);
});

test("flight templates distinguish availability, activity and master mode spooling", async () => {
  const view = await fixture({ mappedAction: true });
  await view.element("edit-profile").click();
  for (const name of ["G-safe", "Coupled flight", "Master mode"]) addTemplate(view, name);
  await view.element("save-profile").click();
  const groups = view.savedBodies[0].pages[0].tiles.slice(1);
  assert.deepEqual(groups.map(group => group.components.filter(item => item.widget === "value")
    .map(item => [item.field, item.label])), [
    [["vehicle.state.flight.settings.ifcs_g_safe.active", "G-safe"],
      ["vehicle.state.flight.settings.ifcs_g_safe.enabled", "Available"]],
    [["vehicle.state.flight.settings.ifcs_coupled.active", "Coupled flight"],
      ["vehicle.state.flight.settings.ifcs_coupled.enabled", "Available"]],
    [["vehicle.state.master_mode.mode", "Master mode"], ["vehicle.state.master_mode.spooled", "Spooled"]]
  ]);
  assert.deepEqual(view.actionRequests, []);
});

test("SDK telemetry templates add only editable fields without triggering actions", async () => {
  const view = await fixture({ withAction: true, extraFields: [
    { path: "vehicle.state.flight.instruments.boost.output", repeated: false, numeric: true, display_format: "percent_fraction" },
    { path: "vehicle.state.flight.instruments.boost.reserves", repeated: false, numeric: true, display_format: "percent_fraction" }
  ] });
  await view.element("edit-profile").click();
  for (const name of ["Quantum travel", "Thruster boost", "Actor vitals"]) addTemplate(view, name);
  await view.element("save-profile").click();
  const groups = view.savedBodies[0].pages[0].tiles.slice(1);
  assert.deepEqual(groups.map(group => group.label), ["Quantum travel", "Thruster boost", "Actor vitals"]);
  assert.deepEqual(groups.map(group => group.components.map(item => item.field)), [
    ["vehicle.state.quantum_travel.state", "vehicle.state.quantum_travel.spool_ratio",
      "vehicle.state.quantum_travel.calibration_ratio", "vehicle.state.quantum_travel.destination.display_name",
      "vehicle.state.quantum_travel.eta_seconds", "vehicle.state.quantum_travel.remaining_distance_m"],
    ["vehicle.state.flight.instruments.boost.engaged", "vehicle.state.flight.instruments.boost.output",
      "vehicle.state.flight.instruments.boost.reserves", "vehicle.state.flight.instruments.boost.critical"],
    ["actor.vitals.health.current", "actor.vitals.oxygen.current", "actor.vitals.hunger.current",
      "actor.vitals.thirst.current", "actor.vitals.body_temperature.current", "actor.vitals.heart_rate"]
  ]);
  assert.ok(groups.every(group => group.components.every(item => item.widget === "value")));
  assert.deepEqual(groups[1].components.map(item => item.format), ["auto", "number", "number", "auto"]);
  const boost = view.element("custom-cards").children[2].children[1].children;
  const output = "vehicle.state.flight.instruments.boost.output";
  const reserves = "vehicle.state.flight.instruments.boost.reserves";
  view.workspace.paint({ selected_fields: [output, reserves], fields: {
    [output]: { value: 0.75, age_ms: 0, last_known: false },
    [reserves]: { value: 0.5, age_ms: 0, last_known: false }
  } }, true, 0, () => "");
  assert.equal(boost[1].children[1].textContent, "0.75");
  assert.equal(boost[2].children[1].textContent, "0.5");
  assert.deepEqual(groups[2].components.map(item => item.label),
    ["Health", "Blood oxygen", "Hunger", "Hydration", "Temperature (C)", "Heart rate (bpm)"]);
  assert.deepEqual(view.actionRequests, []);
});

test("SDK monitoring templates create editable fields and a shield face list", async () => {
  const facePath = "vehicle.state.shields.faces";
  const expiryPath = "actor.state.tracked_contract.details.ends_at_unix_ms";
  const view = await fixture({ withAction: true, extraFields: [
    { path: facePath, repeated: true, numeric: true, type: "float", display_format: "percent_fraction" },
    { path: expiryPath, repeated: false, numeric: false, type: "int64", display_format: "timestamp_utc" }
  ] });
  await view.element("edit-profile").click();
  for (const name of ["Fuel reserves", "Vehicle condition", "Flight instruments", "Actor environment", "Tracked contract"]) {
    addTemplate(view, name);
  }
  await view.element("save-profile").click();
  const groups = view.savedBodies[0].pages[0].tiles.slice(1);
  assert.deepEqual(groups.map(group => group.components.map(item => [item.field, item.widget])), [
    [["vehicle.state.flight.instruments.hydrogen_fuel", "value"], ["vehicle.state.flight.instruments.quantum_fuel", "value"]],
    [["vehicle.state.health", "value"], ["vehicle.state.shields.level", "value"], [facePath, "list"]],
    [["vehicle.state.flight.instruments.speed", "value"], ["vehicle.state.flight.instruments.altitude", "value"],
      ["vehicle.state.flight.instruments.radar_altitude", "value"], ["vehicle.state.flight.instruments.vertical_speed_indicator", "value"],
      ["vehicle.state.flight.instruments.heading", "value"], ["vehicle.state.flight.instruments.g_meter.current", "value"],
      ["vehicle.state.flight.instruments.g_meter.max", "value"]],
    [["actor.environment.external_temperature", "value"], ["actor.environment.ambient_radiation_rate", "value"],
      ["actor.environment.breathable_atmosphere", "value"], ["actor.vitals.gravity", "value"], ["actor.vitals.pressure", "value"]],
    [["actor.state.tracked_contract.details.title", "value"], ["actor.state.tracked_contract.details.giver_name", "value"],
      ["actor.state.tracked_contract.details.current_objective.text", "value"],
      ["actor.state.tracked_contract.details.objectives_completed", "value"], ["actor.state.tracked_contract.details.objectives_total", "value"],
      [expiryPath, "value"]]
  ]);
  assert.ok(groups.every(group => group.components.every(item =>
    item.format === (item.field === "vehicle.state.flight.instruments.speed" ? "speed_kmh" : "auto"))));
  assert.deepEqual(view.actionRequests, []);
  const card = view.element("custom-cards").children[2].children[1].children[2];
  view.workspace.paint({ selected_fields: [facePath], fields: {
    [facePath]: { value: [0.75, 0.5], age_ms: 0, last_known: false }
  } }, true, 0, () => "now");
  assert.deepEqual(card.children[1].children.map(item => item.textContent), ["Front / 75%", "Back / 50%"]);
  for (const [values, expected] of [
    [[0.5], ["Bubble / 50%"]],
    [[1, 0.75, null, 0.25], ["Front / 100%", "Back / 75%", "Left / Unknown", "Right / 25%"]],
    [[1, 0.5, 0.25], ["100%", "50%", "25%"]]
  ]) {
    view.workspace.paint({ selected_fields: [facePath], fields: {
      [facePath]: { value: values, age_ms: 0, last_known: false }
    } }, true, 0, () => "now");
    assert.deepEqual(card.children[1].children.map(item => item.textContent), expected);
  }
  view.workspace.paint({ selected_fields: [], fields: {} }, true, 0, () => "now");
  assert.equal(card.children[1].textContent, "Not selected");
  const expiry = view.element("custom-cards").children[5].children[1].children[5];
  const snapshot = { selected_fields: [expiryPath], last_frame_age_ms: 0, fields: {
    [expiryPath]: { value: "1735689600123", age_ms: 0, last_known: false }
  } };
  view.workspace.paint(snapshot, true, 0, () => "now");
  assert.equal(expiry.children[1].textContent, "2025-01-01 00:00:00.123 UTC");
  assert.equal(expiry.dataset.state, "live");
  snapshot.fields[expiryPath].value = "9223372036854775807";
  view.workspace.paint(snapshot, true, 0, () => "now");
  assert.equal(expiry.children[1].textContent, "Unavailable");
  assert.match(expiry.children[2].textContent, /INVALID UTC TIMESTAMP/);
  assert.equal(expiry.dataset.state, "unavailable");
});

test("contract details remain current while their revision is confirmed by fresh frames", async () => {
  const view = await fixture({ withContract: true });
  const path = "actor.state.tracked_contract.details.title";
  const field = { value: "Delivery", age_ms: 10000, last_known: false };
  const snapshot = { selected_fields: [path], fields: { [path]: field }, last_frame_age_ms: 100 };
  const card = view.element("custom-cards").children[0];
  view.workspace.paint(snapshot, true, 0, () => "10 s ago");
  assert.equal(card.dataset.state, "live");
  assert.equal(card.children[2].textContent, "CURRENT / RECEIVED 10 s ago");
  field.last_known = true;
  view.workspace.paint(snapshot, true, 0, () => "10 s ago");
  assert.equal(card.dataset.state, "last-known");
  field.last_known = false;
  snapshot.last_frame_age_ms = 2000;
  view.workspace.paint(snapshot, true, 0, () => "10 s ago");
  assert.equal(card.dataset.state, "stale");
});

test("standalone status and value cards keep raw rules and timestamp overrides", async () => {
  const path = "header.game_time_unix_ms";
  const base = { field: path, size: "normal", decimals: 2, format: "auto", rules: [] };
  const timestamp = "1735689600123";
  const view = await fixture({ withAction: true, extraFields: [
    { path, repeated: false, numeric: false, type: "int64", display_format: "timestamp_utc" }
  ], extraTiles: [
    { ...base, id: "00000000-0000-4000-8000-000000000001", label: "Time", widget: "value" },
    { ...base, id: "00000000-0000-4000-8000-000000000002", label: "Raw", widget: "value", format: "number" },
    { ...base, id: "00000000-0000-4000-8000-000000000003", label: "Status", widget: "status",
      rules: [{ value: timestamp, label: "Matched", color: "green" }] }
  ] });
  const [, time, raw, status] = view.element("custom-cards").children;
  const snapshot = { selected_fields: [path], fields: { [path]: { value: timestamp, age_ms: 0, last_known: false } } };
  view.workspace.paint(snapshot, true, 0, () => "now");
  assert.equal(time.children[1].textContent, "2025-01-01 00:00:00.123 UTC");
  assert.equal(raw.children[1].textContent, timestamp);
  assert.equal(status.children[1].textContent, "Matched");
  assert.equal(status.dataset.color, "green");
  snapshot.fields[path].age_ms = 2000;
  view.workspace.paint(snapshot, true, 0, () => "old");
  assert.equal(status.dataset.color, "neutral");
  assert.equal(status.dataset.state, "stale");
});

test("previously saved template controls remain visible and survive editing", async () => {
  const view = await fixture({ mappedAction: true, previousLights: true });
  const components = view.element("custom-cards").children[0].children[1].children;
  assert.deepEqual(components.slice(1).map(item => item.children[0].textContent), ["Toggle", "On", "Off"]);
  await view.element("edit-profile").click();
  await view.element("save-profile").click();
  assert.deepEqual(view.savedBodies[0].pages[0].tiles[0].components.slice(1).map(item => item.action),
    ["v_lights", "v_lights_on", "v_lights_off"]);
  assert.equal(view.savedBodies[0].pages[0].tiles[0].size, "wide");
  assert.equal(view.savedBodies[0].pages[0].tiles[0].layout, undefined);
  assert.deepEqual(view.actionRequests, []);
});

test("landing gear toggle disables during deployment and retraction", async () => {
  const view = await fixture({ mappedAction: true });
  view.setActions([{ action_name: "v_toggle_landing_system", category: "spaceship_movement", enabled: true, holdable: false }]);
  await view.poll();
  await view.element("edit-profile").click();
  addTemplate(view, "Landing gear");
  await view.element("save-profile").click();
  const group = view.element("custom-cards").children[1];
  const button = group.children[1].children[1].children[0];
  const path = "vehicle.state.flight.state.gear";
  const snapshot = { selected_fields: [path], fields: { [path]: { value: "", age_ms: 0, last_known: false } } };
  for (const [state, disabled] of [["RETRACTED", false], ["DEPLOYING", true], ["DEPLOYED", false], ["RETRACTING", true]]) {
    snapshot.fields[path].value = "VEHICLE_COMPONENT_DEPLOYMENT_STATE_" + state;
    view.workspace.paint(snapshot, true, 0, () => "");
    assert.equal(button.disabled, disabled, state);
    if (disabled) assert.match(group.children[2].textContent, /TRANSITION/);
  }
  snapshot.fields[path].value = "VEHICLE_COMPONENT_DEPLOYMENT_STATE_UNSPECIFIED";
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(button.disabled, true);
  assert.equal(button.dataset.observed, "unknown");
  snapshot.fields[path].value = "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED";
  snapshot.fields[path].age_ms = 2000;
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(button.disabled, true);
  assert.equal(button.dataset.observed, "unknown");
});

test("landing gear interlock remains active when a combined card has multiple controls", async () => {
  const path = "vehicle.state.flight.state.gear";
  const base = { size: "normal", decimals: 2, format: "auto", rules: [] };
  const view = await fixture({ mappedAction: true, extraTiles: [{
    ...base, id: "gear-group", field: "", label: "Gear and lights", widget: "combined", size: "wide", components: [
      { ...base, id: "gear-value", field: path, label: "Gear", widget: "value" },
      { ...base, id: "gear-toggle", field: "", label: "Gear toggle", widget: "action", action: "v_toggle_landing_system" },
      { ...base, id: "lights-toggle", field: "", label: "Lights", widget: "action", action: "v_lights" }
    ]
  }] });
  view.setActions(["v_toggle_landing_system", "v_lights"].map(action_name =>
    ({ action_name, category: "test", enabled: true, holdable: false })));
  await view.poll();
  const controls = view.element("custom-cards").children[1].children[1].children;
  const gearButton = controls[1].children[0], lightsButton = controls[2].children[0];
  const snapshot = { selected_fields: [path], fields: { [path]: { value: "", age_ms: 0, last_known: false } } };
  for (const [state, disabled] of [["RETRACTED", false], ["DEPLOYING", true], ["RETRACTING", true], ["DEPLOYED", false]]) {
    snapshot.fields[path].value = "VEHICLE_COMPONENT_DEPLOYMENT_STATE_" + state;
    view.workspace.paint(snapshot, true, 0, () => "");
    assert.equal(gearButton.disabled, disabled, state);
    assert.equal(lightsButton.disabled, false);
    if (disabled) assert.match(gearButton.title, /transition/i);
  }
});

test("advanced HUD shows both independent SDK fields without mirroring its control", async () => {
  const view = await fixture({ mappedAction: true });
  await view.element("edit-profile").click();
  addTemplate(view, "Advanced HUD");
  await view.element("save-profile").click();
  const group = view.element("custom-cards").children[1];
  const [mode, scm, nav, control] = group.children[1].children;
  const master = "vehicle.state.master_mode.mode";
  const scmPath = "vehicle.state.flight.settings.advanced_hud_enabled_scm";
  const navPath = "vehicle.state.flight.settings.advanced_hud_enabled_nav";
  const field = value => ({ value, age_ms: 0, last_known: false });
  const snapshot = { selected_fields: [master, scmPath, navPath], fields: {
    [master]: field("VEHICLE_MASTER_MODE_SCM"), [scmPath]: field(true), [navPath]: field(false)
  } };
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(mode.hidden, false); assert.equal(scm.hidden, false); assert.equal(nav.hidden, false);
  assert.equal(scm.children[1].textContent, "On");
  assert.equal(nav.children[1].textContent, "Off");
  assert.equal(control.children[0].classList.contains("state-toggle"), false);
  snapshot.fields[master].value = "VEHICLE_MASTER_MODE_NAVIGATION";
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(scm.children[1].textContent, "On");
  assert.equal(nav.children[1].textContent, "Off");
  snapshot.fields[master].age_ms = 2000;
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(mode.dataset.state, "stale");
  assert.equal(scm.dataset.state, "live");
  assert.equal(nav.dataset.state, "live");
  snapshot.selected_fields = [scmPath, navPath];
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(mode.children[1].textContent, "Not selected");
  assert.equal(scm.children[1].textContent, "On");
  assert.equal(nav.children[1].textContent, "Off");
});

test("system power mirrors shield generators and shows emitters independently", async () => {
  const view = await fixture({ mappedAction: true });
  await view.element("edit-profile").click();
  addTemplate(view, "System power");
  await view.element("save-profile").click();
  const group = view.element("custom-cards").children[1];
  const [weapons, shields, engines] = group.children[1].children;
  assert.deepEqual([weapons, shields, engines].map(row => row.children[0].textContent), ["Weapons", "Shields", "Engines"]);
  const paths = ["vehicle.state.power.weapons", "vehicle.state.power.shield_generators",
    "vehicle.state.power.shield_emitters", "vehicle.state.power.engines"];
  const snapshot = { selected_fields: paths, fields: Object.fromEntries(paths.map((path, index) =>
    [path, { value: index !== 2, age_ms: 0, last_known: false }])) };
  const [shield, emitter] = shields.children[1].children;
  const shieldToggle = shields.children[2].children[0];
  assert.ok(shieldToggle.classList.contains("state-toggle"));
  assert.equal(emitter.hidden, false);
  for (const [generator, emitterValue] of [[true, true], [false, false], [true, false], [false, true]]) {
    snapshot.fields[paths[1]].value = generator;
    snapshot.fields[paths[2]].value = emitterValue;
    view.workspace.paint(snapshot, true, 0, age => `${age} ms`);
    assert.equal(shield.children[1].textContent, generator ? "On" : "Off");
    assert.equal(emitter.children[1].textContent, emitterValue ? "On" : "Off");
    assert.equal(shield.dataset.state, "live");
    assert.equal(shieldToggle.dataset.observed, generator ? "on" : "off");
  }
  snapshot.fields[paths[1]].age_ms = 1900;
  snapshot.fields[paths[2]].age_ms = 100;
  view.workspace.paint(snapshot, true, 100, age => `${age} ms`);
  assert.equal(shield.dataset.state, "stale");
  assert.equal(shieldToggle.dataset.observed, "unknown");
  assert.equal(shield.children[2].textContent, "STALE / 2000 ms");
  snapshot.fields[paths[1]].age_ms = 0;
  snapshot.fields[paths[2]].last_known = true;
  view.workspace.paint(snapshot, true, 0, age => `${age} ms`);
  assert.equal(shield.dataset.state, "live");
  assert.equal(emitter.dataset.state, "last-known");
  snapshot.fields[paths[2]].last_known = false;
  view.workspace.paint(snapshot, false, 0, age => `${age} ms`);
  assert.equal(shield.dataset.state, "offline");
  snapshot.fields[paths[2]].value = null;
  view.workspace.paint(snapshot, true, 0, age => `${age} ms`);
  assert.equal(emitter.children[1].textContent, "Unknown");
  assert.equal(emitter.dataset.state, "unavailable");
  delete snapshot.fields[paths[2]];
  view.workspace.paint(snapshot, true, 0, age => `${age} ms`);
  assert.equal(emitter.children[1].textContent, "Unknown");
  assert.equal(emitter.children[2].textContent, "No value received");
  snapshot.selected_fields = paths.filter(path => path !== paths[2]);
  view.workspace.paint(snapshot, true, 0, age => `${age} ms`);
  assert.equal(emitter.children[1].textContent, "Not selected");
  assert.equal(shieldToggle.dataset.observed, "off");
  assert.equal(shields.children[2].children[0].disabled, false);
  assert.equal(weapons.children[2].children[0].disabled, true);
  assert.equal(engines.children[2].children[0].disabled, true);
  assert.equal(group.children[2].textContent, "");
});

test("system power preserves explicit shield formats", async () => {
  for (const index of [1, 2]) {
    const view = await fixture({ mappedAction: true });
    await view.element("edit-profile").click();
    addTemplate(view, "System power");
    const editor = view.element("custom-cards").children[1];
    editor.children[1].children[index].click();
    control(view, "format").value = "number";
    control(view, "format").listeners.get("change")();
    await view.element("save-profile").click();
    const components = view.element("custom-cards").children[1].children[1].children;
    assert.equal(components.length, 7);
    const fields = ["vehicle.state.power.shield_generators", "vehicle.state.power.shield_emitters"];
    view.workspace.paint({ selected_fields: fields, fields: Object.fromEntries(fields.map(field =>
      [field, { value: true, age_ms: 0, last_known: false }])) }, true, 0, () => "");
    assert.equal(components[index].children[1].textContent, "Yes");
    assert.equal(components[2].hidden, false);
  }
});

test("built-in boolean states remain distinct from unavailable values", async () => {
  const view = await fixture({ mappedAction: true });
  await view.element("edit-profile").click();
  addTemplate(view, "Vehicle lights");
  await view.element("save-profile").click();
  const group = view.element("custom-cards").children[1];
  const value = group.children[1].children[0].children[0];
  const toggle = group.children[1].children[1].children[0];
  assert.ok(group.children[1].classList.contains("state-control"));
  assert.ok(toggle.classList.contains("state-toggle"));
  assert.match(toggle.getAttribute("aria-describedby"), new RegExp(value.id));
  const path = "vehicle.state.lights_enabled";
  const snapshot = { selected_fields: [path], fields: { [path]: { value: true, age_ms: 0, last_known: false } } };
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(value.textContent, "On");
  assert.equal(toggle.dataset.observed, "on");
  snapshot.fields[path].value = false;
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(value.textContent, "Off");
  assert.equal(toggle.dataset.observed, "off");
  snapshot.fields[path].value = null;
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(value.textContent, "Unknown");
  assert.equal(toggle.dataset.observed, "unknown");
  snapshot.fields[path].value = true;
  snapshot.fields[path].age_ms = 2000;
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(toggle.dataset.observed, "unknown");
  snapshot.fields[path].age_ms = 0;
  view.workspace.paint(snapshot, false, 0, () => "");
  assert.equal(toggle.dataset.observed, "unknown");
  await view.element("edit-profile").click();
  view.element("custom-cards").children[1].children[1].children[0].click();
  control(view, "format").value = "number";
  control(view, "format").listeners.get("change")();
  assert.equal(view.element("editor-error").textContent, "");
  await view.element("save-profile").click();
  snapshot.fields[path].value = true;
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(view.element("custom-cards").children[1].children[1].children[0].children[0].textContent, "Yes");
});

test("the lights switch follows telemetry, not command acceptance", async () => {
  const view = await fixture({ mappedAction: true });
  await view.element("edit-profile").click();
  addTemplate(view, "Vehicle lights");
  await view.element("save-profile").click();
  view.setActions([{ action_name: "v_lights", category: "lights", enabled: true, holdable: false, fields: [] }]);
  await view.poll();
  const toggle = view.element("custom-cards").children[1].children[1].children[1].children[0];
  const path = "vehicle.state.lights_enabled";
  const snapshot = { selected_fields: [path], fields: { [path]: { value: true, age_ms: 0, last_known: false } } };
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(toggle.disabled, false);
  const blocked = view.blockNextAction(false);
  const pending = toggle.click();
  await blocked.waiting;
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(toggle.dataset.observed, "on");
  blocked.release();
  await pending;
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(toggle.dataset.observed, "on");
  snapshot.fields[path].value = false;
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(toggle.dataset.observed, "off");
  assert.equal(view.actionRequests[0].action_name, "v_lights");
});

test("coupled flight describes both SDK flight modes without treating unknown as decoupled", async () => {
  const path = "vehicle.state.flight.settings.ifcs_coupled.active";
  const enabled = "vehicle.state.flight.settings.ifcs_coupled.enabled";
  const view = await fixture({ mappedAction: true, extraFields: [
    { path, repeated: false, numeric: false, type: "bool", display_format: "number" }
  ] });
  await view.element("edit-profile").click();
  addTemplate(view, "Coupled flight");
  await view.element("save-profile").click();
  const components = view.element("custom-cards").children[1].children[1].children;
  const value = components[0].children[0];
  const toggle = components[2].children[0];
  const snapshot = { selected_fields: [path, enabled], fields: {
    [path]: { value: true, age_ms: 0, last_known: false },
    [enabled]: { value: true, age_ms: 0, last_known: false }
  } };
  for (const [input, expected, observed] of [[true, "Coupled / Decoupling off", "off"],
    [false, "Decoupled / Decoupling on", "on"], [null, "Unknown", "unknown"]]) {
    snapshot.fields[path].value = input;
    view.workspace.paint(snapshot, true, 0, () => "");
    assert.equal(value.textContent, expected);
    assert.equal(toggle.dataset.observed, observed);
  }
});

test("IFCS switches require fresh availability and activity", async () => {
  const active = "vehicle.state.flight.settings.ifcs_g_safe.active";
  const enabled = "vehicle.state.flight.settings.ifcs_g_safe.enabled";
  const view = await fixture({ mappedAction: true });
  view.setActions([{ action_name: "v_ifcs_toggle_gforce_safety", category: "flight", enabled: true, holdable: false }]);
  await view.poll();
  await view.element("edit-profile").click();
  addTemplate(view, "G-safe");
  await view.element("save-profile").click();
  const [value, , action] = view.element("custom-cards").children[1].children[1].children;
  const button = action.children[0];
  const snapshot = { selected_fields: [active, enabled], fields: {
    [active]: { value: true, age_ms: 0, last_known: false },
    [enabled]: { value: true, age_ms: 0, last_known: false }
  } };
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(button.disabled, false);
  assert.equal(button.dataset.observed, "on");
  assert.equal(value.children[0].textContent, "Active");
  snapshot.fields[enabled].value = false;
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(button.disabled, true);
  assert.equal(button.dataset.observed, "unknown");
  assert.equal(value.children[0].textContent, "Unavailable");
  await button.click();
  assert.deepEqual(view.actionRequests, []);
  snapshot.fields[enabled].value = true;
  snapshot.fields[enabled].last_known = true;
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(button.disabled, true);
  assert.equal(value.children[0].textContent, "Unknown");
  snapshot.fields[enabled].last_known = false;
  snapshot.fields[active].age_ms = 2000;
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(button.disabled, true);
  assert.equal(button.dataset.observed, "unknown");
  snapshot.selected_fields = [active];
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(button.disabled, true);
  assert.match(button.title, /availability/);
});

test("seat light amplification uses current turret or cockpit context, never stale context", async () => {
  const cockpit = "vehicle.state.flight.settings.flight_light_amplification";
  const turret = "turret.light_amplification";
  const view = await fixture({ mappedAction: true });
  view.setActions([{ action_name: "v_light_amplification_toggle", category: "lights", enabled: true, holdable: false }]);
  await view.poll();
  await view.element("edit-profile").click();
  addTemplate(view, "Flight light amplification");
  await view.element("save-profile").click();
  const [value, action] = view.element("custom-cards").children[1].children[1].children;
  const button = action.children[0];
  const snapshot = { selected_fields: [cockpit, turret], last_frame_age_ms: 0, light_amplification_context: "turret", fields: {
    [cockpit]: { value: false, age_ms: 0, last_known: false },
    [turret]: { value: true, age_ms: 0, last_known: false }
  } };
  view.workspace.paint(snapshot, true, 0, () => "now");
  assert.equal(value.children[0].textContent, "Turret / On");
  assert.equal(button.dataset.observed, "on");
  assert.equal(button.disabled, false);
  snapshot.light_amplification_context = "cockpit";
  view.workspace.paint(snapshot, true, 0, () => "now");
  assert.equal(value.children[0].textContent, "Cockpit / Off");
  assert.equal(button.dataset.observed, "off");
  snapshot.light_amplification_context = "unavailable";
  view.workspace.paint(snapshot, true, 0, () => "now");
  assert.equal(value.children[0].textContent, "Unknown");
  assert.equal(button.disabled, true);
  snapshot.light_amplification_context = "turret";
  snapshot.last_frame_age_ms = 2000;
  view.workspace.paint(snapshot, true, 0, () => "now");
  assert.equal(button.dataset.observed, "unknown");
  snapshot.last_frame_age_ms = 0;
  snapshot.selected_fields = [cockpit];
  view.workspace.paint(snapshot, true, 0, () => "now");
  assert.equal(button.disabled, true);
  assert.match(value.children[1].textContent, /Enable cockpit and turret/);
  assert.deepEqual(view.actionRequests, []);
  await view.element("edit-profile").click();
  view.element("custom-cards").children[1].children[1].children[0].click();
  control(view, "format").value = "number";
  control(view, "format").listeners.get("change")();
  await view.element("save-profile").click();
  snapshot.selected_fields = [cockpit, turret];
  view.workspace.paint(snapshot, true, 0, () => "now");
  assert.equal(view.element("custom-cards").children[1].children[1].children[0].children[0].textContent, "Turret / Yes");
});

test("custom SDK toggle pairs support inverted gimbals and deployment enums", async () => {
  const base = { size: "normal", decimals: 2, format: "auto", rules: [] };
  const group = (id, field, action) => ({
    ...base, id: "group-" + id, field: "", label: id, widget: "combined", size: "wide", components: [
      { ...base, id: "value-" + id, field, label: id + " state", widget: "value" },
      { ...base, id: "action-" + id, field: "", label: id + " toggle", widget: "action", action }
    ]
  });
  const gimbal = "weapons.settings.gimbals_locked";
  const vtol = "vehicle.state.flight.state.vtol";
  const view = await fixture({ mappedAction: true, extraTiles: [
    group("Gimbals", gimbal, "v_weapon_gimbals_state_toggle"), group("VTOL", vtol, "v_vtol_toggle")
  ] });
  view.setActions(["v_weapon_gimbals_state_toggle", "v_vtol_toggle"].map(action_name =>
    ({ action_name, category: "flight", enabled: true, holdable: false })));
  await view.poll();
  const [, gimbalGroup, vtolGroup] = view.element("custom-cards").children;
  const [gimbalValue, gimbalAction] = gimbalGroup.children[1].children;
  const [, vtolAction] = vtolGroup.children[1].children;
  const snapshot = { selected_fields: [gimbal, vtol], fields: {
    [gimbal]: { value: true, age_ms: 0, last_known: false },
    [vtol]: { value: "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYING", age_ms: 0, last_known: false }
  } };
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(gimbalAction.children[0].dataset.observed, "off");
  assert.match(gimbalValue.children[1].textContent, /Gimbals free off/);
  assert.equal(vtolAction.children[0].dataset.observed, "transition");
  assert.equal(vtolAction.children[0].disabled, true);
  snapshot.fields[gimbal].value = false;
  snapshot.fields[vtol].value = "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED";
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(gimbalAction.children[0].dataset.observed, "on");
  assert.match(gimbalValue.children[1].textContent, /Gimbals free on/);
  assert.equal(vtolAction.children[0].dataset.observed, "on");
  assert.equal(vtolAction.children[0].disabled, false);
  snapshot.fields[vtol].value = "VEHICLE_COMPONENT_DEPLOYMENT_STATE_UNSPECIFIED";
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(vtolAction.children[0].disabled, true);
  assert.equal(vtolAction.children[0].dataset.observed, "unknown");
});

test("custom SDK IFCS, weapon and door controls mirror their matching fields", async () => {
  const flight = "vehicle.state.flight.settings.";
  const weapons = "weapons.settings.";
  const cases = [
    ["v_ifcs_vector_decoupling_toggle", flight + "ifcs_coupled.active", "off"],
    ["v_ifcs_toggle_esp", flight + "ifcs_esp.active", "on"],
    ["v_ifcs_gravity_compensation_toggle", flight + "ifcs_gravity_compensation.active", "on"],
    ["v_ifcs_toggle_gforce_safety", flight + "ifcs_g_safe.active", "on"],
    ["v_ifcs_throttle_swap_mode", flight + "ifcs_cruise_mode.active", "on"],
    ["v_ifcs_speed_limiter_toggle", flight + "ifcs_speed_limiter.active", "on"],
    ["v_ifcs_proximity_assist_toggle", flight + "ifcs_proximity_assist.active", "on"],
    ["v_ifcs_stability_toggle", flight + "ifcs_stability.active", "on"],
    ["v_ifcs_core_toggle", flight + "ifcs_core.active", "on"],
    ["v_ifcs_wind_compensation_toggle", flight + "ifcs_wind_compensation.active", "on"],
    ["v_ifcs_command_toggle", flight + "ifcs_command_behaviour.active", "on"],
    ["v_weapon_gimbals_state_toggle", weapons + "gimbals_locked", "off"],
    ["v_weapon_staggered_fire_toggle", weapons + "staggered_fire", "on"],
    ["v_weapon_pip_prec_line_toggle", weapons + "precision_lines", "on"],
    ["v_weapon_pip_combination_type_toggle", weapons + "use_single_pips", "on"],
    ["v_weapon_pip_toggle_lead_lag", weapons + "use_lag_pips", "on"],
    ["v_weapon_pip_fade_toggle", weapons + "use_fading_pips", "on"],
    ["v_weapon_ui_scale_toggle", weapons + "magnified_ui", "on"],
    ["v_toggle_all_doors", "vehicle.state.doors.open_state", "on", "DOOR_OPEN_STATE_OPENED"],
    ["v_toggle_all_doorlocks", "vehicle.state.doors.lock_state", "on", "DOOR_LOCK_STATE_LOCKED"]
  ];
  const base = { size: "normal", decimals: 2, format: "auto", rules: [] };
  const tiles = cases.map(([action, field], index) => ({
    ...base, id: "group-" + index, field: "", label: action, widget: "combined", size: "wide", components: [
      { ...base, id: "value-" + index, field, label: "State", widget: "value" },
      { ...base, id: "action-" + index, field: "", label: "Toggle", widget: "action", action }
    ]
  }));
  const view = await fixture({ mappedAction: true, extraTiles: tiles });
  view.setActions(cases.map(([action_name]) => ({ action_name, category: "test", enabled: true, holdable: false })));
  await view.poll();
  const fields = {};
  for (const [, path, , value = true] of cases) {
    fields[path] = { value, age_ms: 0, last_known: false };
    if (path.endsWith(".active")) fields[path.replace(/\.active$/, ".enabled")] = { value: true, age_ms: 0, last_known: false };
  }
  const snapshot = { selected_fields: Object.keys(fields), fields };
  view.workspace.paint(snapshot, true, 0, () => "");
  const groups = view.element("custom-cards").children.slice(1);
  for (const [index, [action, , expected]] of cases.entries()) {
    const button = groups[index].children[1].children[1].children[0];
    assert.ok(button.classList.contains("state-toggle"), action);
    assert.equal(button.dataset.observed, expected, action);
    assert.equal(button.disabled, false, action);
  }
  fields["vehicle.state.doors.open_state"].value = "DOOR_OPEN_STATE_UNSPECIFIED";
  fields["vehicle.state.doors.lock_state"].value = "DOOR_LOCK_STATE_UNSPECIFIED";
  view.workspace.paint(snapshot, true, 0, () => "");
  for (const group of groups.slice(-2)) {
    const button = group.children[1].children[1].children[0];
    assert.equal(button.dataset.observed, "unknown");
    assert.equal(button.disabled, true);
  }
});

test("all-power control means all nine systems on, never that all are off", async () => {
  const paths = ["powerplants", "engines", "weapons", "coolers", "life_support", "gravity_generators",
    "sensors", "shield_generators", "shield_emitters"].map(name => "vehicle.state.power." + name);
  const base = { size: "normal", decimals: 2, format: "auto", rules: [] };
  const view = await fixture({ mappedAction: true, extraTiles: [{
    ...base, id: "power-group", field: "", label: "Power systems", widget: "combined", size: "wide", components: [
      ...paths.map((field, index) => ({ ...base, id: "power-" + index, field, label: field, widget: "value" })),
      { ...base, id: "all-power", field: "", label: "Toggle power", widget: "action", action: "v_power_toggle" }
    ]
  }] });
  view.setActions([{ action_name: "v_power_toggle", category: "power", enabled: true, holdable: false }]);
  await view.poll();
  const components = view.element("custom-cards").children[1].children[1].children;
  const summary = components[0].children[1];
  const button = components.at(-1).children[0];
  const snapshot = { selected_fields: paths, fields: Object.fromEntries(paths.map(field =>
    [field, { value: true, age_ms: 0, last_known: false }])) };
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(summary.textContent, "All on");
  assert.equal(button.dataset.observed, "on");
  snapshot.fields[paths[2]].value = false;
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(summary.textContent, "Not all on");
  assert.equal(button.dataset.observed, "mixed");
  for (const field of paths) snapshot.fields[field].value = false;
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(summary.textContent, "Not all on");
  assert.equal(button.dataset.observed, "mixed");
  snapshot.fields[paths[0]].last_known = true;
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(summary.textContent, "Unknown");
  assert.equal(button.disabled, true);
});

test("combined controls and telemetry update independently", async () => {
  const view = await fixture({ mappedAction: true, combined: true });
  const group = view.element("custom-cards").children[0];
  const [value, action] = group.children[1].children;
  assert.equal(action.children[0].classList.contains("state-toggle"), true);
  const snapshot = {
    selected_fields: ["vehicle.state.power.shield_generators"],
    fields: { "vehicle.state.power.shield_generators": { value: true, age_ms: 0, last_known: false } }
  };
  view.workspace.paint(snapshot, true, 0, () => "now");
  assert.equal(value.children[1].textContent, "Yes");
  assert.equal(value.children[2].dataset.detail, "routine");
  assert.equal(action.children[0].disabled, false);
  await action.children[0].click();
  assert.equal(view.actionRequests.length, 1);
  assert.match(action.children[2].textContent, /ACCEPTED/);
  assert.equal(action.children[2].dataset.detail, "routine");
  view.workspace.paint(snapshot, false, 0, () => "now");
  assert.equal(action.children[0].disabled, true);
  assert.match(group.children[2].textContent, /CONTROLS.*GAME DISCONNECTED/);
  assert.equal(value.dataset.state, "offline");
  assert.equal(value.children[2].dataset.detail, "warning");
});

test("combined controls show shared and individual unavailability without losing action feedback", async () => {
  const view = await fixture({ mappedAction: true, combined: true, twoActions: true });
  const group = view.element("custom-cards").children[0];
  const [, first, second] = group.children[1].children;
  const snapshot = { selected_fields: [], fields: {} };
  view.workspace.paint(snapshot, false, 0, () => "");
  assert.equal(first.children[1].textContent, "");
  assert.equal(second.children[1].textContent, "");
  assert.match(group.children[2].textContent, /GAME DISCONNECTED/);
  view.workspace.paint(snapshot, true, 0, () => "");
  assert.equal(first.children[0].disabled, false);
  assert.equal(second.children[0].disabled, true);
  assert.match(second.children[1].textContent, /matching field/);
  assert.doesNotMatch(group.children[2].textContent, /GAME DISCONNECTED/);
  await first.children[0].click();
  assert.match(first.children[2].textContent, /ACCEPTED/);
});

test("action-only combined cards retain unknown-outcome feedback after a refresh", async () => {
  const view = await fixture({ mappedAction: true, combined: true, actionsOnly: true });
  let group = view.element("custom-cards").children[0];
  view.workspace.paint({ selected_fields: [], fields: {} }, false, 0, () => "");
  assert.match(group.children[2].textContent, /GAME DISCONNECTED/);
  view.workspace.paint({ selected_fields: [], fields: {} }, true, 0, () => "");
  const blocked = view.blockNextAction(true);
  const pending = group.children[1].children[0].children[0].click();
  await blocked.waiting;
  view.changeActionCatalog();
  await view.poll();
  group = view.element("custom-cards").children[0];
  assert.equal(group.children[1].children[0].children[2].textContent, "SENDING");
  blocked.release();
  await pending;
  assert.match(group.children[1].children[0].children[2].textContent, /may have executed.*check the game/);
});

test("import rejects invalid tile properties before sending them to the PC", async () => {
  const view = await fixture();
  for (const extra of [{ action: "v_lights" }, { unexpected: true }, { layout: "horizontal" }, { format: "speed_kmh" }]) {
    const data = profile(1);
    data.pages[0].id = "bb2351a5-6dca-41be-a2e4-e7a33bb93503";
    data.pages[1].id = "f1fc4de5-0b85-459b-9a7c-020da373a053";
    data.pages[0].tiles = [{ id: "cf08801a-1e07-4d0d-b84a-b5cf0e616323",
      field: "vehicle.state.lights_enabled", label: "Lights", widget: "value",
      size: "normal", decimals: 2, format: "auto", rules: [], ...extra }];
    const file = { size: 100, text: async () => JSON.stringify(data) };
    view.element("import-file").listeners.get("change")({ target: { files: [file] } });
    await new Promise(resolve => setImmediate(resolve));
    assert.match(view.element("workspace-message").textContent, /Invalid tile settings/);
  }
});

test("import accepts horizontal full-width combined cards and rejects invalid layouts", async () => {
  const view = await fixture();
  const data = profile(1);
  data.pages[0].id = "bb2351a5-6dca-41be-a2e4-e7a33bb93503";
  data.pages[1].id = "f1fc4de5-0b85-459b-9a7c-020da373a053";
  data.pages[0].tiles = [{ id: "cf08801a-1e07-4d0d-b84a-b5cf0e616323", field: "", label: "Flight",
    widget: "combined", size: "full", layout: "diagonal", decimals: 2, format: "auto", rules: [],
    components: [{ ...extraValue(1, "Speed"), field: "vehicle.state.flight.instruments.speed", format: "speed_kmh" }] }];
  const submit = async () => {
    view.element("import-file").listeners.get("change")({ target: { files: [{ size: 100, text: async () => JSON.stringify(data) }] } });
    await new Promise(resolve => setImmediate(resolve));
  };
  await submit();
  assert.match(view.element("workspace-message").textContent, /Invalid tile settings/);
  data.pages[0].tiles[0].layout = "horizontal";
  await submit();
  assert.equal(view.savedBodies[0].pages[0].tiles[0].layout, "horizontal");
  assert.equal(view.savedBodies[0].pages[0].tiles[0].size, "full");
  assert.equal(view.savedBodies[0].pages[0].tiles[0].components[0].format, "speed_kmh");
});

test("the only saved profile is selected automatically when there is no saved preference", async () => {
  const view = await fixture({ preference: null });
  assert.equal(view.element("profile-select").value, "ship");
  assert.equal(view.element("page-title").textContent, "Flight");
});

for (const preference of [null, { profile: "ship", page: "flight" }]) {
  test(`automatic selection preserves a new draft during polling (preference: ${!!preference})`, async () => {
    const view = await fixture({ preference, startEmpty: true });
    view.create();
    const blocked = view.blockNextProfile();
    const polling = view.poll();
    await blocked.waiting;
    await view.element("new-profile").click();
    view.element("starter-empty").click();
    await view.element("create-starter").click();
    view.element("profile-name").value = "My new draft";
    view.element("profile-name").listeners.get("input")({ target: view.element("profile-name") });
    blocked.release();
    await polling;
    assert.equal(view.element("profile-select").value, "draft");
    assert.equal(view.element("profile-name").value, "My new draft");
    assert.equal(view.element("page-title").textContent, "My MFD");
    assert.equal(view.element("editor-bar").hidden, false);
    await view.poll();
    assert.equal(view.element("profile-select").value, "draft");
    assert.equal(view.element("profile-name").value, "My new draft");
  });
}

test("starter layouts show missing fields and create an unsaved, editable flight draft", async () => {
  const view = await fixture({ preference: null, startEmpty: true });
  await view.element("new-profile").click();
  assert.match(view.element("starter-contents").textContent, /Flight instruments.*System power/);
  assert.match(view.element("starter-readiness").textContent, /not shared on the PC/);
  assert.ok(view.element("starter-missing").children.some(item => item.textContent.includes("vehicle.state.flight.instruments.speed")));
  assert.equal(view.savedBodies.length, 0);
  await view.element("create-starter").click();
  assert.equal(view.element("profile-name").value, "Flight deck");
  assert.equal(view.element("custom-cards").children.length, 6);
  assert.equal(view.savedBodies.length, 0);
  assert.equal(view.actionRequests.length, 0);
  await view.element("save-profile").click();
  assert.deepEqual(view.savedBodies[0].pages[0].tiles.map(tile => [tile.label, tile.size, tile.layout ?? null]), [
    ["Flight instruments", "full", "horizontal"],
    ["Vehicle condition", "wide", "horizontal"],
    ["Fuel reserves", "normal", "horizontal"],
    ["Landing gear", "compact", null],
    ["Vehicle lights", "compact", null],
    ["System power", "full", null]
  ]);
  assert.deepEqual(view.savedBodies[0].pages[0].tiles[0].components.map(item => item.field), [
    "vehicle.state.flight.instruments.speed", "vehicle.state.flight.instruments.altitude",
    "vehicle.state.flight.instruments.radar_altitude", "vehicle.state.flight.instruments.vertical_speed_indicator",
    "vehicle.state.flight.instruments.heading", "vehicle.state.flight.instruments.g_meter.current",
    "vehicle.state.flight.instruments.g_meter.max"
  ]);
  const speed = view.savedBodies[0].pages[0].tiles[0].components[0];
  assert.equal(speed.format, "speed_kmh");
  assert.equal(speed.decimals, 1);
  view.workspace.paint({ selected_fields: [speed.field], fields: {
    [speed.field]: { value: 215, age_ms: 0, last_known: false }
  } }, true, 0, () => "");
  assert.equal(view.element("custom-cards").children[0].children[1].children[0].children[1].textContent, "774.0 km/h");
  assert.equal(view.actionRequests.length, 0);
});

test("life support and empty starters create the selected layout without sharing fields", async () => {
  for (const [choice, name, count] of [["actor", "Life support", 2], ["empty", "My MFD", 0]]) {
    const view = await fixture({ preference: null, startEmpty: true });
    await view.element("new-profile").click();
    view.element("starter-" + choice).click();
    assert.equal(view.element("starter-" + choice).listeners.has("click"), true);
    await view.element("create-starter").click();
    assert.equal(view.element("profile-name").value, name);
    assert.equal(view.element("custom-cards").children.length, count);
    assert.equal(view.actionRequests.length, 0);
    assert.equal(view.savedBodies.length, 0);
    await view.element("save-profile").click();
    const tiles = view.savedBodies[0].pages[0].tiles;
    assert.deepEqual(tiles.map(tile => [tile.label, tile.size, tile.layout ?? null]), choice === "actor" ? [
      ["Actor vitals", "full", "horizontal"], ["Actor environment", "full", "horizontal"]
    ] : []);
  }
});

test("library templates use content-appropriate editable layouts", async () => {
  const view = await fixture({ mappedAction: true });
  await view.element("edit-profile").click();
  for (const name of ["Quantum travel", "Thruster boost", "Advanced HUD", "G-safe",
    "Flight light amplification", "Tracked contract"]) addTemplate(view, name);
  await view.element("save-profile").click();
  const tiles = view.savedBodies[0].pages[0].tiles.slice(1);
  assert.deepEqual(tiles.map(tile => [tile.label, tile.size, tile.layout ?? null]), [
    ["Quantum travel", "full", "horizontal"], ["Thruster boost", "wide", "horizontal"],
    ["Advanced HUD", "wide", "horizontal"], ["G-safe", "normal", null],
    ["Flight light amplification", "compact", null], ["Tracked contract", "full", "horizontal"]
  ]);
  const hud = tiles.find(tile => tile.label === "Advanced HUD");
  assert.deepEqual(hud.components.map(item => item.field || item.action), [
    "vehicle.state.master_mode.mode", "vehicle.state.flight.settings.advanced_hud_enabled_scm",
    "vehicle.state.flight.settings.advanced_hud_enabled_nav", "v_flight_advanced_hud_toggle"
  ]);
  assert.deepEqual(view.actionRequests, []);
});

test("speed conversion can be edited without misapplying it to another field", async () => {
  const speed = "vehicle.state.flight.instruments.speed";
  const altitude = "vehicle.state.flight.instruments.altitude";
  const view = await fixture({ mappedAction: true, extraFields: [speed, altitude].map(path =>
    ({ path, numeric: true, repeated: false, display_format: "number" })) });
  await view.element("edit-profile").click();
  addTemplate(view, "Flight instruments");
  view.element("custom-cards").children[1].children[1].children[0].click();
  assert.equal(control(view, "format").value, "speed_kmh");
  assert.equal(control(view, "format").options.find(option => option.value === "speed_kmh").disabled, false);
  control(view, "field").value = altitude;
  control(view, "field").listeners.get("change")();
  assert.equal(control(view, "format").value, "auto");
  assert.equal(control(view, "format").options.find(option => option.value === "speed_kmh").disabled, true);
  await view.element("save-profile").click();
  assert.equal(view.savedBodies[0].pages[0].tiles[1].components[0].format, "auto");
});

test("previously saved automatic speed remains in its original units", async () => {
  const speed = "vehicle.state.flight.instruments.speed";
  const view = await fixture({ withAction: true, extraFields: [{ path: speed, numeric: true, repeated: false, display_format: "number" }],
    extraTiles: [{ ...extraValue(1, "Speed (m/s)"), field: speed }] });
  view.workspace.paint({ selected_fields: [speed], fields: {
    [speed]: { value: 215, age_ms: 0, last_known: false }
  } }, true, 0, () => "");
  assert.equal(view.element("custom-cards").children[1].children[1].textContent, "215");
  await view.element("edit-profile").click();
  await view.element("save-profile").click();
  assert.equal(view.savedBodies[0].pages[0].tiles[1].format, "auto");
});

test("starter preview distinguishes fully shared fields and cancellation leaves the current profile intact", async () => {
  const paths = [
    "actor.vitals.health.current", "actor.vitals.health.max", "actor.vitals.oxygen.current", "actor.vitals.oxygen.max",
    "actor.vitals.hunger.current", "actor.vitals.hunger.max", "actor.vitals.thirst.current", "actor.vitals.thirst.max",
    "actor.vitals.body_temperature.current", "actor.vitals.heart_rate", "actor.environment.external_temperature",
    "actor.environment.ambient_radiation_rate", "actor.environment.breathable_atmosphere",
    "actor.vitals.gravity", "actor.vitals.pressure"
  ];
  const view = await fixture({ extraFields: paths.map(path => ({ path, repeated: false, numeric: true })) });
  await view.element("new-profile").click();
  view.element("starter-actor").click();
  assert.match(view.element("starter-readiness").textContent, /All listed fields are shared.*may not provide/);
  assert.equal(view.element("starter-missing-details").hidden, true);
  view.element("cancel-starter").click();
  assert.equal(view.element("profile-select").value, "ship");
  assert.equal(view.element("editor-bar").hidden, true);
  assert.equal(view.savedBodies.length, 0);
});

test("starter preview refreshes shared fields whenever it is opened", async () => {
  const view = await fixture({ preference: null, startEmpty: true });
  const speed = "vehicle.state.flight.instruments.speed";
  await view.element("new-profile").click();
  assert.ok(view.element("starter-missing").children.some(item => item.textContent.includes(speed)));
  view.element("cancel-starter").click();
  view.setFields([{ path: speed, repeated: false, numeric: true }]);
  await view.element("new-profile").click();
  assert.equal(view.element("starter-missing").children.some(item => item.textContent.includes(speed)), false);
  view.element("cancel-starter").click();
  view.setFields([]);
  await view.element("new-profile").click();
  assert.ok(view.element("starter-missing").children.some(item => item.textContent.includes(speed)));
});

test("starter preview reports a field refresh failure without opening stale data", async () => {
  const view = await fixture({ preference: null, startEmpty: true });
  view.failNextFields();
  await view.element("new-profile").click();
  assert.notEqual(view.element("starter-dialog").open, true);
  assert.match(view.element("workspace-message").textContent, /Field catalog unavailable/);
  await view.element("new-profile").click();
  assert.equal(view.element("starter-dialog").open, true);
  assert.equal(view.element("workspace-message").textContent, "");
});

test("initial field and event catalogue failures recover during periodic refresh", async () => {
  const view = await fixture({
    preference: null, startEmpty: true, failInitialFields: true, failInitialEvents: true
  });
  assert.equal(view.element("page-title").textContent, "Your flight deck");
  assert.match(view.element("workspace-message").textContent, /Field catalog unavailable/);
  assert.match(view.element("workspace-message").textContent, /Event catalog unavailable/);

  view.setFields([{ path: "actor.vitals.health.current", repeated: false, numeric: true }]);
  view.setEvents([enter, "GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT"]);
  await view.poll();
  assert.equal(view.element("workspace-message").textContent, "");
  await view.element("new-profile").click();
  view.element("starter-empty").click();
  await view.element("create-starter").click();
  assert.equal(libraryItems(view, "fields").length, 1);
  assert.equal(view.element("trigger-options").children.length, 2);
});

test("catalogue failures are retried and reconnect refresh preserves an unsaved draft", async () => {
  const view = await fixture({ preference: null, startEmpty: true });
  await view.element("new-profile").click();
  view.element("starter-empty").click();
  await view.element("create-starter").click();
  view.element("profile-name").value = "My unsaved draft";
  view.element("profile-name").listeners.get("input")({ target: view.element("profile-name") });

  view.failNextFields();
  view.failNextEvents();
  await view.poll();
  assert.match(view.element("workspace-message").textContent, /Field catalog unavailable/);
  assert.match(view.element("workspace-message").textContent, /Event catalog unavailable/);
  assert.equal(view.element("profile-name").value, "My unsaved draft");
  assert.equal(view.savedBodies.length, 0);

  const firstField = "actor.vitals.health.current";
  const secondField = "vehicle.state.flight.instruments.speed";
  const leave = "GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT";
  view.setFields([{ path: firstField, repeated: false, numeric: true }]);
  view.setEvents([enter, leave]);
  await view.poll();
  assert.equal(libraryItems(view, "fields").length, 1);
  assert.equal(view.element("trigger-options").children.length, 2);
  assert.equal(view.element("workspace-message").textContent, "");
  assert.equal(view.element("profile-name").value, "My unsaved draft");

  view.setFields([{ path: secondField, repeated: false, numeric: true }]);
  view.setEvents([leave]);
  await view.reconnect();
  assert.deepEqual(libraryItems(view, "fields").map(item => item.dataset.libraryKey), ["field:" + secondField]);
  assert.equal(view.element("trigger-options").children.length, 1);
  assert.equal(view.element("profile-name").value, "My unsaved draft");
  assert.equal(view.savedBodies.length, 0);
});

test("catalogue refresh ignores requests completed for a reset session", async () => {
  const previousField = "actor.vitals.health.current";
  const view = await fixture({
    preference: null, startEmpty: true,
    extraFields: [{ path: previousField, repeated: false, numeric: true }]
  });
  view.setFields([{ path: "vehicle.state.flight.instruments.speed", repeated: false, numeric: true }]);
  const blocked = view.blockNextEvents();
  const refreshing = view.reconnect();
  await blocked.waiting;
  view.workspace.reset();
  blocked.release();
  await refreshing;

  assert.equal(view.element("library-results").children.length, 0);
  assert.doesNotMatch(view.element("workspace-message").textContent, /session changed/i);
});

test("catalogue error transitions render and local draft exports remain available", async () => {
  const view = await fixture({ preference: null, startEmpty: true });
  await view.element("new-profile").click();
  view.element("starter-empty").click();
  await view.element("create-starter").click();
  const trigger = view.element("trigger-options").children[0].children[0];
  trigger.checked = true;
  trigger.listeners.get("change")();

  view.failNextFields();
  view.failNextEvents();
  await view.reconnect();
  libraryItems(view, "fields");
  assert.deepEqual(libraryNotes(view), ["Field catalog unavailable: Field catalog unavailable"]);
  assert.equal(view.element("trigger-options").children[0].className, "library-note");

  await view.element("export-draft").click();
  const exported = JSON.parse(await view.exports[0].text());
  assert.deepEqual(exported.pages[0].trigger_events, [enter]);
  await view.element("save-profile").click();
  assert.match(view.element("editor-error").textContent, /Event catalog unavailable/);
  assert.equal(view.savedBodies.length, 0);

  await view.reconnect();
  assert.deepEqual(libraryNotes(view), ["Enable shared fields in gateway settings, then restart collection."]);
  assert.equal(view.element("trigger-options").children[0].className, "trigger-option");
  assert.equal(view.element("workspace-message").textContent, "");
});

test("catalogue refresh preserves existing editor cards", async () => {
  const view = await fixture({ withAction: true, combined: true });
  await view.element("edit-profile").click();
  const originalCard = view.element("custom-cards").children[0];
  assert.ok(originalCard);

  view.setFields([{ path: "actor.vitals.health.current", repeated: false, numeric: true }]);
  await view.reconnect();
  assert.strictEqual(view.element("custom-cards").children[0], originalCard);
});

test("draft save errors remain visible in the editor", async () => {
  const view = await fixture({ preference: null, startEmpty: true });
  await view.element("new-profile").click();
  view.element("starter-empty").click();
  await view.element("create-starter").click();
  view.element("profile-name").listeners.get("input")({ target: { value: "" } });
  await view.element("save-profile").click();
  assert.equal(view.element("editor-error").hidden, false);
  assert.match(view.element("editor-error").textContent, /Invalid profile schema, name or page count/);
  assert.equal(view.element("editor-bar").hidden, false);
  assert.equal(view.savedBodies.length, 0);
});

test("a draft can be exported from the editor without saving it", async () => {
  const view = await fixture({ preference: null, startEmpty: true });
  await view.element("new-profile").click();
  view.element("starter-actor").click();
  await view.element("create-starter").click();
  await view.element("export-draft").click();
  const exported = JSON.parse(await view.exports[0].text());
  assert.equal(exported.name, "Life support");
  assert.equal(exported.pages[0].tiles.length, 2);
  assert.equal(view.savedBodies.length, 0);
  assert.match(view.element("workspace-message").textContent, /Unsaved draft exported/);
});

test("a profile response completing after reset does not restore a previous session", async () => {
  const view = await fixture({ preference: null, startEmpty: true });
  view.create();
  const blocked = view.blockNextProfileBody();
  const polling = view.poll();
  await blocked.waiting;
  view.workspace.reset();
  blocked.release();
  await polling;
  assert.equal(view.element("profile-select").value, "");
  assert.equal(view.element("page-title").textContent, "Your flight deck");
});

test("a failed active-profile fetch is retried on 304 and updates the layout and trigger mappings", async () => {
  const view = await fixture();
  view.workspace.receive({ stream_id: "game", connection_status: "connected", events: [] });
  view.update();
  view.failNextProfile();
  await view.poll();
  assert.match(view.element("workspace-message").textContent, /Temporary profile read failure/);
  assert.equal(view.element("page-title").textContent, "Flight");
  await view.poll();
  assert.deepEqual(view.summaryStatuses, [200, 200, 304]);
  assert.equal(view.profileReads(), 3);
  assert.equal(view.element("page-title").textContent, "Updated flight");
  view.workspace.receive({ stream_id: "game", connection_status: "connected", events: [{ sequence: 1, type: enter }] });
  assert.equal(view.element("page-title").textContent, "Updated crew");
  await view.poll();
  assert.equal(view.profileReads(), 3);
});

test("a profile fetch superseded by page navigation is retried without losing the manual page", async () => {
  const view = await fixture();
  view.update();
  const blocked = view.blockNextProfile();
  const polling = view.poll();
  await blocked.waiting;
  view.element("page-navigation").children[1].click();
  blocked.release();
  await polling;
  assert.equal(view.element("page-title").textContent, "Crew");
  await view.poll();
  assert.deepEqual(view.summaryStatuses, [200, 200, 304]);
  assert.equal(view.profileReads(), 3);
  assert.equal(view.element("page-title").textContent, "Updated crew");
});

test("cached summaries continue warning about a remote revision without overwriting an editing draft", async () => {
  const view = await fixture();
  await view.element("edit-profile").click();
  view.update();
  await view.poll();
  view.element("workspace-message").textContent = "";
  await view.poll();
  assert.deepEqual(view.summaryStatuses, [200, 200, 304]);
  assert.equal(view.profileReads(), 2);
  assert.equal(view.element("page-title").textContent, "Flight");
  assert.equal(view.element("editor-bar").hidden, false);
  assert.equal(view.element("conflict-actions").hidden, false);
  assert.match(view.element("workspace-message").textContent, /draft has not been overwritten/);
});
