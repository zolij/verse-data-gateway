const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../../src/VerseDataGateway.Windows/mfd/assets/presentation.js"), "utf8");
const presentation = vm.runInNewContext(source + "\nMfdPresentation;", {
  Intl: { NumberFormat: class extends Intl.NumberFormat {
    constructor(locale, options) { super(locale ?? "en-US", options); }
  } }
});

test("fraction, already-percent and current/max values produce the same percentage", () => {
  assert.equal(presentation.format(0.75, 2, "percent_fraction"), "75%");
  assert.equal(presentation.format(75, 2, "percent"), "75%");
  assert.equal(presentation.format(150, 2, "percent_max", 200), "75%");
  assert.equal(presentation.format(0.75555, 2, "percent_fraction"), "75.56%");
  assert.equal(presentation.format(0, 2, "percent_fraction"), "0%");
  assert.equal(presentation.format(1, 2, "percent_fraction"), "100%");
  assert.equal(presentation.format(1.2, 2, "percent_fraction"), "120%");
  assert.equal(presentation.format(0.9927, 2, "percent_fraction"), "99.27%");
});

test("missing, invalid and mismatched maxima never produce a false percentage", () => {
  for (const maximum of [null, undefined, 0, -1, NaN, Infinity, "100"])
    assert.equal(presentation.format(75, 2, "percent_max", maximum), "Unavailable");
  for (const value of [null, undefined, NaN, Infinity])
    assert.equal(presentation.format(value, 2, "percent_fraction"), "Unknown");
  assert.equal(presentation.format(1, 2, "percent_max", Number.MIN_VALUE), "Unavailable");
  const current = { value: 150, updated_at: "2026-11-22T10:00:00Z", last_known: false };
  const maximum = { value: 200, updated_at: current.updated_at, last_known: false };
  assert.equal(presentation.maximumValue(current, maximum), 200);
  for (const other of [null, { ...maximum, updated_at: "2026-11-22T09:59:00Z" }, { ...maximum, last_known: true }])
    assert.equal(presentation.format(current.value, 2, "percent_max", presentation.maximumValue(current, other)), "Unavailable");
});

test("lists format each percentage without inventing missing values", () => {
  assert.equal(presentation.format([0.25, 0.5, null, 1], 0, "percent_fraction"), "25% / 50% / Unknown / 100%");
  assert.equal(presentation.format([], 2, "percent_fraction"), "None");
});

test("raw override preserves numbers, large integer strings, booleans and enum labels", () => {
  assert.equal(presentation.format(0.75, 2, "number"), "0.75");
  assert.equal(presentation.format(135.255, 2), "135.26");
  assert.equal(presentation.format("9223372036854775807", 2), "9223372036854775807");
  assert.equal(presentation.format(false, 2), "No");
  assert.equal(presentation.format("VEHICLE_MASTER_MODE_SCM", 2, "number", null, "enum"), "SCM");
  assert.equal(presentation.format("QUANTUM_TRAVEL_STATE_ALIGNING", 2, "number", null, "enum"), "Aligning");
  assert.equal(presentation.format("ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION", 2, "number", null, "enum"), "Quantum Navigation");
  assert.equal(presentation.format("ACTOR_LOCOMOTION_STATE_EVA", 2, "number", null, "enum"), "EVA");
  assert.equal(presentation.format("GAME_STATE_IN_GAME", 2, "number", null, "enum"), "In Game");
});

test("speed format converts m/s to km/h without changing raw values", () => {
  assert.equal(presentation.format(215, 1, "speed_kmh"), "774.0 km/h");
  assert.equal(presentation.format(0, 1, "speed_kmh"), "0.0 km/h");
  assert.equal(presentation.format(-1.25, 2, "speed_kmh"), "-4.50 km/h");
  assert.equal(presentation.format(215, 2, "number"), "215");
  assert.equal(presentation.format(null, 1, "speed_kmh"), "Unknown");
  assert.equal(presentation.format(Infinity, 1, "speed_kmh"), "Unknown");
  assert.equal(presentation.format(Number.MAX_VALUE, 1, "speed_kmh"), "Unavailable");
  assert.equal(presentation.format("215", 1, "speed_kmh"), "Unavailable");
});

test("string fields are preserved and empty strings differ from missing values", () => {
  for (const value of ["ABC_DEF", "RSI", "VEHICLE_MASTER_MODE_SCM", "Mixed Case"])
    assert.equal(presentation.format(value, 2, "number", null, "string"), value);
  assert.equal(presentation.format("", 2, "number", null, "string"), "Empty");
  assert.equal(presentation.format(null, 2, "number", null, "string"), "Unknown");
  assert.equal(presentation.format(["ABC_DEF", ""], 2, "number", null, "string"), "ABC_DEF / Empty");
  assert.equal(presentation.format(["GAME_EVENT_TYPE_ACTOR_SPAWN", "99"], 2, "number", null, "enum"), "Actor Spawn / 99");
});

test("SDK millisecond timestamps display in UTC without losing raw integer strings", () => {
  assert.equal(presentation.format("1735689600123", 2, "timestamp_utc", null, "int64"), "2025-01-01 00:00:00.123 UTC");
  assert.equal(presentation.format("0", 2, "timestamp_utc", null, "int64"), "1970-01-01 00:00:00.000 UTC");
  assert.equal(presentation.format("1735689600123", 2, "number", null, "int64"), "1735689600123");
  for (const value of ["", "1.5", "9223372036854775807", "8640000000000001", NaN, Infinity])
    assert.equal(presentation.format(value, 2, "timestamp_utc", null, "int64"), "Unavailable");
  assert.equal(presentation.format(null, 2, "timestamp_utc", null, "int64"), "Unknown");
});
