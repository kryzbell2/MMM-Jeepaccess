"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { updateBatteryHistory } = require("../lib/battery-history");

test("stores one sample per vehicle report and compares with the last known charge", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jeep-history-"));
  const file = path.join(dir, "battery.json");
  t.after(() => {
    fs.rmSync(file, { force: true });
    fs.rmdirSync(dir);
  });
  const record = (timestamp, soc) => updateBatteryHistory(file, {
    receivedAt: 1000, vehicleTimestamp: timestamp, battery12vSoc: soc, battery12vVoltage: 14.45,
    vin: "private-data",
  });
  assert.equal(record(null, 62), null);
  assert.equal(fs.existsSync(file), false);
  assert.equal(record(100, 62), null);
  assert.equal(record(200, null), null);
  assert.equal(record(300, 56), -6);
  assert.equal(record(300, 56), -6);
  assert.equal(record(250, 80), null);
  const data = fs.readFileSync(file, "utf8");
  assert.deepEqual(JSON.parse(data).map(sample => sample.timestamp), [100, 200, 300]);
  assert.doesNotMatch(data, /private-data|vin/);
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});
