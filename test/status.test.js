"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {normalizeStatus} = require("../lib/status");

test("extracts 4xe high voltage SOC, not 12V batteryInfo", () => {
  const now = 1795970000000;
  const input = {
    vehicleInfo: {batteryInfo: {batteryStateOfCharge: "null", batteryVoltage: {value: "14.525"}}},
    evInfo: {timestamp: 1795713935391, battery: {stateOfCharge: 100, chargingStatus: "CHARGE_COMPLETE", plugInStatus: true}}
  };
  assert.deepEqual(normalizeStatus(input, now), {
    soc:100, chargingStatus:"CHARGE_COMPLETE", pluggedIn:true, charging:false,
    evTimestamp:1795713935391, receivedAt:now, battery12vVoltage:14.525
  });
});

test("rejects missing/invalid SOC and timestamps rather than claiming 0%", () => {
  const status = normalizeStatus({evInfo:{battery:{stateOfCharge:"null"},timestamp:42}}, 1795970000000);
  assert.equal(status.soc, null);
  assert.equal(status.evTimestamp, null);
  assert.equal(status.pluggedIn, null);
});

test("handles empty data", () => {
  const status = normalizeStatus({},1795970000000);
  assert.equal(status.soc, null);
  assert.equal(status.chargingStatus, null);
});
