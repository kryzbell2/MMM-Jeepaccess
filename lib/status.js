"use strict";

// Map the Uconnect get_vehicle_info response to a minimal, non-sensitive snapshot.
// Crucially, the 4xe high-voltage state of charge lives under evInfo.battery,
// NOT vehicleInfo.batteryInfo (which can contain the string "null").
function finiteNumber(value) {
  if (value === null || value === undefined || value === "" || value === "null") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function percent(value) {
  const n = finiteNumber(value);
  return n !== null && n >= 0 && n <= 100 ? n : null;
}

function normalizeStatus(raw, now = Date.now()) {
  const ev = raw && raw.evInfo && typeof raw.evInfo === "object" ? raw.evInfo : {};
  const battery = ev.battery && typeof ev.battery === "object" ? ev.battery : {};
  const vehicle = raw && raw.vehicleInfo && typeof raw.vehicleInfo === "object" ? raw.vehicleInfo : {};
  const timestamp = finiteNumber(ev.timestamp);
  const evTimestamp = timestamp !== null && timestamp > 1577836800000 && timestamp <= now + 300000 ? timestamp : null;
  const pluggedIn = typeof battery.plugInStatus === "boolean" ? battery.plugInStatus : null;
  const chargingStatus = typeof battery.chargingStatus === "string" ? battery.chargingStatus : null;
  const voltage = finiteNumber(vehicle.batteryInfo && vehicle.batteryInfo.batteryVoltage && vehicle.batteryInfo.batteryVoltage.value);
  const soc = percent(battery.stateOfCharge);

  return {
    soc,
    pluggedIn,
    chargingStatus,
    charging: chargingStatus === "CHARGING",
    evTimestamp,
    receivedAt: now,
    battery12vVoltage: voltage !== null && voltage > 0 && voltage < 30 ? voltage : null,
  };
}

module.exports = { normalizeStatus, finiteNumber };
