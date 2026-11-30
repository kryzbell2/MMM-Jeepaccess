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
  const { soc, chargingStatus, pluggedIn, charging, evTimestamp, receivedAt, battery12vVoltage } = normalizeStatus(input, now);
  assert.deepEqual({ soc, chargingStatus, pluggedIn, charging, evTimestamp, receivedAt, battery12vVoltage }, {
    soc:100, chargingStatus:"CHARGE_COMPLETE", pluggedIn:true, charging:false,
    evTimestamp:1795713935391, receivedAt:now, battery12vVoltage:14.525
  });
});

test("normalizes the reported 12V signals and independently timestamped vehicle telemetry", () => {
  const now = 1795970000000;
  const input = {
    timestamp: now - 5000,
    vin: "synthetic-private-value",
    evInfo: {
      timestamp: now - 7000,
      battery: {
        stateOfCharge: "0", chargingStatus: "NOT_CHARGING",
        distanceToEmpty: { unit: "mi", value: "0" }, gasRange: "140", totalRange: "140",
      },
    },
    vehicleInfo: {
      batteryInfo: { ibs3_soc: "62", ibs3_vbatt: { value: "14.6" }, batteryStateOfCharge: "null" },
      fuel: { fuelAmountLevel: "32.5", isFuelLevelLow: false, distanceToEmpty: { value: "140", unit: "mi" } },
      odometer: { odometer: { value: "12000.4", unit: "mi" } },
      tyrePressure: [
        { type: "FL", pressure: { value: "35", unit: "psi" }, warning: false },
        { type: "RL", pressure: { value: "null", unit: "kPa" }, warning: true },
      ],
    },
  };
  const status = normalizeStatus(input, now);
  assert.equal(status.soc, 0);
  assert.equal(status.evTimestamp, now - 7000);
  assert.equal(status.vehicleTimestamp, now - 5000);
  assert.equal(status.battery12vSoc, 62);
  assert.equal(status.battery12vVoltage, 14.6);
  assert.equal(status.fuelPercent, 32.5);
  assert.equal(status.fuelLow, false);
  assert.deepEqual(status.electricRange, { value: 0, unit: "mi" });
  for (const range of [status.gasRange, status.totalRange, status.fuelRange]) {
    assert.deepEqual(range, { value: 140, unit: "mi" });
  }
  assert.deepEqual(status.odometer, { value: 12000.4, unit: "mi" });
  assert.deepEqual(status.tyres.FL, { pressure: { value: 35, unit: "psi" }, warning: false });
  assert.deepEqual(status.tyres.RL, { pressure: null, warning: true });
  assert.deepEqual(status.tyres.RR, { pressure: null, warning: null });
  assert.doesNotMatch(JSON.stringify(status), /vin|synthetic-private-value/);
});

test("rejects future times, malformed values and unknown states without turning them into zeroes", () => {
  const now = 1795970000000;
  const status = normalizeStatus({
    timestamp: now + 1000,
    evInfo: { timestamp: now + 1000, battery: { stateOfCharge: false, chargingStatus: "secret-like-value" } },
    vehicleInfo: {
      fuel: { fuelAmountLevel: " ", isFuelLevelLow: 1 },
      odometer: { odometer: { value: 100, unit: "secret-like-value" } },
    },
  }, now);
  for (const field of ["evTimestamp", "vehicleTimestamp", "soc", "fuelPercent", "fuelLow", "chargingStatus", "odometer"]) {
    assert.equal(status[field], null, field);
  }
  assert.doesNotMatch(JSON.stringify(status), /secret-like-value/);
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

test("prefers live IBS voltage, falls back to a positive battery voltage, and preserves zero charge", () => {
  const vehicleInfo = {
    ibs3_vbatt: 14.45, ibs3_soc: 56,
    batteryInfo: { batteryVoltage: { value: 14.375 }, batteryStateOfCharge: { value: 0 } },
  };
  const primary = normalizeStatus({ vehicleInfo });
  assert.equal(primary.battery12vVoltage, 14.45);
  assert.equal(primary.battery12vSoc, 56);
  const fallback = normalizeStatus({ vehicleInfo: { ...vehicleInfo, ibs3_vbatt: 0, ibs3_soc: "null" } });
  assert.equal(fallback.battery12vVoltage, 14.375);
  assert.equal(fallback.battery12vSoc, 0);
  const unavailable = normalizeStatus({ vehicleInfo: { ibs3_vbatt: 0 } });
  assert.equal(unavailable.battery12vVoltage, null);
  assert.equal(unavailable.battery12vSoc, null);
});

test("parses independent trips, reported fuel quantity and oil life without exposing diagnostic codes", () => {
  const status = normalizeStatus({
    evInfo: { battery: { totalRange: { value: 300, unit: "km" } } },
    vehicleInfo: {
      ibs3_soc: 56, ibs3_vbatt: 14.45,
      fuel: { fuelAmount: { value: 25, unit: "liters" }, distanceToEmpty: { value: 200, unit: "km" } },
      oilLevel: { oilLevel: 31 },
      oilPressure: 0, brakefluidlevelsts: 0,
      tripsInfo: { trips: [
        { name: "TripA", totalDistance: { value: 100, unit: "km" },
          totalElectricDistance: { value: 50, unit: "km" }, totalHybridDistance: 50, distanceUnit: "km",
          averageEnergyUsed: { value: 20, unit: "kWh/100km" }, energyUsed: 7 },
        { name: "TripB", totalDistance: { value: 0, unit: "mi" }, totalElectricDistance: 0, distanceUnit: "mi" },
      ] },
    },
  });
  assert.equal(status.battery12vSoc, 56);
  assert.equal(status.battery12vVoltage, 14.45);
  assert.deepEqual(status.fuelQuantity, { value: 25, unit: "L" });
  assert.deepEqual(status.fuelRange, { value: 200, unit: "km" });
  assert.deepEqual(status.totalRange, { value: 300, unit: "km" });
  assert.equal(status.gasRange, null);
  assert.equal(status.oilLife, 31);
  assert.deepEqual(status.trips.TripA.hybrid, { value: 50, unit: "km" });
  assert.equal(status.trips.TripA.electricPercent, 50);
  assert.deepEqual(status.trips.TripA.averageEnergy, { value: 20, unit: "kWh/100km" });
  assert.equal(status.trips.TripA.energy, null);
  assert.equal(status.trips.TripB.electricPercent, null);
  assert.equal(status.trips.TripB.total.value, 0);
  assert.doesNotMatch(JSON.stringify(status), /oilPressure|brakefluidlevelsts/);
});
