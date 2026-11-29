"use strict";

// Map the Uconnect get_vehicle_info response to a minimal, non-sensitive snapshot.
// Crucially, the 4xe high-voltage state of charge lives under evInfo.battery,
// NOT vehicleInfo.batteryInfo (which can contain the string "null").
function finiteNumber(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !/^-?\d+(\.\d+)?$/.test(value.trim()))) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function percent(value) {
  const n = finiteNumber(value);
  return n !== null && n >= 0 && n <= 100 ? n : null;
}

const CHARGING_STATES = new Set([
  "CHARGING", "CHARGE_COMPLETE", "NOT_CHARGING", "CHARGING_STOPPED",
  "CHARGING_SUSPENDED", "CHARGE_SUSPENDED", "ERROR", "FAULT", "CHARGING_ERROR", "CHARGING_FAULT",
]);
const WHEELS = ["FL", "FR", "RL", "RR"];

function reportTime(value, now) {
  const timestamp = finiteNumber(value);
  return timestamp > 1577836800000 && timestamp <= now ? timestamp : null;
}

function bool(value) {
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return null;
}

function measurement(value, unit, units, minimum = 0) {
  const number = finiteNumber(value);
  const normalizedUnit = typeof unit === "string" ? units[unit.toLowerCase()] : null;
  return number !== null && number >= minimum && typeof normalizedUnit === "string"
    ? { value: number, unit: normalizedUnit }
    : null;
}

const DISTANCE = { mi: "mi", km: "km" };
const PRESSURE = { psi: "psi", kpa: "kPa", bar: "bar" };

function normalizeStatus(raw, now = Date.now()) {
  const ev = raw && raw.evInfo && typeof raw.evInfo === "object" ? raw.evInfo : {};
  const battery = ev.battery && typeof ev.battery === "object" ? ev.battery : {};
  const vehicle = raw && raw.vehicleInfo && typeof raw.vehicleInfo === "object" ? raw.vehicleInfo : {};
  const battery12v = vehicle.batteryInfo;
  const fuel = vehicle.fuel;
  const odometer = vehicle.odometer?.odometer;
  const electricRange = battery.distanceToEmpty;
  const fuelRange = fuel?.distanceToEmpty;
  const rangeUnit = electricRange?.unit ?? fuelRange?.unit;
  const chargingStatus = CHARGING_STATES.has(battery.chargingStatus) ? battery.chargingStatus : null;
  const voltage = [
    battery12v?.ibs3_vbatt, vehicle.ibs3_vbatt, raw?.ibs3_vbatt, battery12v?.batteryVoltage?.value,
  ].map(value => finiteNumber(value?.value ?? value)).find(value => value > 0 && value < 30);
  const tyres = Array.isArray(vehicle.tyrePressure) ? vehicle.tyrePressure : [];

  return {
    soc: percent(battery.stateOfCharge),
    pluggedIn: bool(battery.plugInStatus),
    chargingStatus,
    charging: chargingStatus === "CHARGING",
    evTimestamp: reportTime(ev.timestamp, now),
    vehicleTimestamp: reportTime(vehicle.timestamp ?? raw?.timestamp, now),
    receivedAt: now,
    battery12vVoltage: voltage ?? null,
    battery12vSoc: percent(battery12v?.ibs3_soc?.value ?? battery12v?.ibs3_soc)
      ?? percent(vehicle.ibs3_soc?.value ?? vehicle.ibs3_soc)
      ?? percent(raw?.ibs3_soc?.value ?? raw?.ibs3_soc)
      ?? percent(battery12v?.batteryStateOfCharge),
    electricRange: measurement(electricRange?.value, electricRange?.unit, DISTANCE),
    fuelRange: measurement(fuelRange?.value, fuelRange?.unit, DISTANCE),
    gasRange: measurement(battery.gasRange, rangeUnit, DISTANCE),
    totalRange: measurement(battery.totalRange, rangeUnit, DISTANCE),
    fuelPercent: percent(fuel?.fuelAmountLevel),
    fuelLow: bool(fuel?.isFuelLevelLow),
    odometer: measurement(odometer?.value, odometer?.unit, DISTANCE),
    tyres: Object.fromEntries(WHEELS.map(position => {
      const tyre = tyres.find(item => item?.type === position);
      return [position, {
        pressure: measurement(tyre?.pressure?.value, tyre?.pressure?.unit, PRESSURE),
        warning: bool(tyre?.warning),
      }];
    })),
  };
}

module.exports = { normalizeStatus, finiteNumber };
