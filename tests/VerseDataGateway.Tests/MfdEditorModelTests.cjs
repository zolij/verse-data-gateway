const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../../src/VerseDataGateway.Windows/mfd/assets/editor-model.js"), "utf8");
const model = vm.runInNewContext(source + "\nMfdEditorModel;", {});
const tile = (id, extra = {}) => ({ id, field: "a." + id, label: id.toUpperCase(), widget: "value", size: "normal",
  decimals: 2, format: "auto", rules: [], ...extra });
const group = (id, components, extra = {}) => ({ ...tile(id), field: "", widget: "combined", size: "wide", components, ...extra });
let counter = 0;
const makeId = () => "new-" + ++counter;
const plain = value => JSON.parse(JSON.stringify(value));
const ids = list => plain(list.map(item => item.id));
const structure = page => plain(page.tiles.map(item => item.components ? [item.id, ids(item.components)] : item.id));

test("moves cards within a page using final drop indexes", () => {
  const page = { tiles: [tile("a"), tile("b"), tile("c")] };
  model.move(page, "a", null, 2);
  assert.deepEqual(ids(page.tiles), ["b", "c", "a"]);
  model.move(page, "a", null, 0);
  assert.deepEqual(ids(page.tiles), ["a", "b", "c"]);
  assert.equal(model.shift(page, "a", -1), false);
  assert.equal(model.shift(page, "a", 1), true);
  assert.deepEqual(ids(page.tiles), ["b", "a", "c"]);
});

test("moves items into and out of combined cards and removes emptied groups", () => {
  const page = { tiles: [tile("a"), group("g", [tile("x")]), tile("b")] };
  model.move(page, "a", "g", 0);
  assert.deepEqual(structure(page), [["g", ["a", "x"]], "b"]);
  model.move(page, "a", null, 2);
  assert.deepEqual(structure(page), [["g", ["x"]], "b", "a"]);
  model.move(page, "x", null, 0);
  assert.deepEqual(structure(page), ["x", "b", "a"]);
  page.tiles.push(group("h", [tile("y")]));
  assert.throws(() => model.move(page, "h", "h"), /inside itself/);
  page.tiles.push(group("k", [tile("z")]));
  assert.throws(() => model.move(page, "k", "h"), /cannot be placed inside/);
});

test("dropping cards onto each other combines them", () => {
  const page = { tiles: [tile("a", { size: "mini" }), tile("b"), group("g", [tile("x")]), tile("c")] };
  const created = model.combine(page, "b", "a", makeId);
  assert.equal(created.widget, "combined");
  assert.equal(created.label, "A");
  assert.equal(created.size, "wide");
  assert.deepEqual(structure(page), [[created.id, ["a", "b"]], ["g", ["x"]], "c"]);
  model.combine(page, "c", "x", makeId);
  assert.deepEqual(structure(page), [[created.id, ["a", "b"]], ["g", ["x", "c"]]]);
  model.combine(page, created.id, "g", makeId);
  assert.deepEqual(structure(page), [["g", ["x", "c", "a", "b"]]]);
  page.tiles.push(tile("d", { size: "large" }));
  model.combine(page, "g", "d", makeId);
  assert.deepEqual(structure(page), [["g", ["d", "x", "c", "a", "b"]]]);
  assert.equal(model.combine(page, "x", "c", makeId).id, "g");
});

test("groups, splits, duplicates and removes cards with fresh identifiers", () => {
  const page = { tiles: [tile("a", { size: "large" }), tile("b")] };
  const created = model.group(page, "a", makeId);
  assert.equal(created.size, "large");
  assert.throws(() => model.group(page, created.id, makeId), /standalone/);
  model.combine(page, "b", "a", makeId);
  const copy = model.duplicate(page, created.id, makeId);
  assert.notEqual(copy.id, created.id);
  assert.notDeepEqual(ids(copy.components), ids(created.components));
  assert.equal(page.tiles[1], copy);
  model.ungroup(page, copy.id);
  assert.equal(page.tiles.length, 3);
  model.remove(page, "a");
  model.remove(page, "b");
  assert.equal(page.tiles.length, 2);
  assert.ok(!page.tiles.some(item => item.id === created.id));
});

test("enforces page and combined card capacity", () => {
  const full = { tiles: Array.from({ length: 64 }, (_, index) => tile("t" + index)) };
  assert.throws(() => model.insert(full, tile("extra")), /at most 64/);
  assert.throws(() => model.duplicate(full, "t0", makeId), /at most 64/);
  const page = { tiles: [group("g", Array.from({ length: 16 }, (_, index) => tile("c" + index))), tile("a")] };
  assert.throws(() => model.move(page, "a", "g"), /at most 16/);
  assert.throws(() => model.combine(page, "a", "g", makeId), /at most 16/);
  assert.equal(page.tiles.length, 2);
});

test("resizes through the preset sizes", () => {
  const page = { tiles: [tile("a")] };
  model.resize(page, "a", "mini");
  assert.equal(page.tiles[0].size, "mini");
  assert.throws(() => model.resize(page, "a", "huge"), /Unknown/);
  assert.equal(model.step("mini", -1), "mini");
  assert.equal(model.step("mini", 1), "compact");
  assert.equal(model.step("large", 1), "extra-wide");
  assert.equal(model.step("extra-wide", 1), "full");
  assert.equal(model.step("full", 1), "full");
});

test("pages can be added, duplicated, reordered and removed", () => {
  const profile = { pages: [{ id: "p1", name: "One", tiles: [group("g", [tile("x")])], trigger_events: ["E"] }] };
  const copy = model.duplicatePage(profile, "p1", makeId);
  assert.equal(copy.name, "One copy");
  assert.deepEqual(plain(copy.trigger_events), []);
  assert.notEqual(copy.tiles[0].id, "g");
  assert.notEqual(copy.tiles[0].components[0].id, "x");
  const added = model.addPage(profile, makeId);
  assert.equal(added.name, "Page 3");
  assert.equal(model.movePage(profile, 2, 0), true);
  assert.deepEqual(ids(profile.pages), [added.id, "p1", copy.id]);
  assert.equal(model.removePage(profile, copy.id).id, "p1");
  model.removePage(profile, "p1");
  assert.throws(() => model.removePage(profile, added.id), /at least one/);
});

test("history undoes and redoes snapshots and drops redo after a new change", () => {
  const history = model.history(2);
  let state = { value: 1 };
  history.record(state); state = { value: 2 };
  history.record(state); state = { value: 3 };
  assert.deepEqual(plain(history.undo(state)), { value: 2 });
  assert.deepEqual(plain(history.redo({ value: 2 })), { value: 3 });
  history.record(state);
  assert.equal(history.canRedo, false);
  history.record({ value: 4 });
  assert.deepEqual(plain(history.undo({ value: 5 })), { value: 4 });
  assert.deepEqual(plain(history.undo({ value: 4 })), { value: 3 });
  assert.equal(history.undo({ value: 3 }), null);
});
