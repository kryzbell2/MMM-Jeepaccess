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
const VOLUME = { l: "L", liter: "L", liters: "L", litre: "L", litres: "L", gal: "gal", gallon: "gal", gallons: "gal" };
const ENERGY = { wh: "Wh", kwh: "kWh", "wh/km": "Wh/km", "wh/mi": "Wh/mi",
  "kwh/km": "kWh/km", "kwh/mi": "kWh/mi", "kwh/100km": "kWh/100km",
  "kwh/100mi": "kWh/100mi", "mi/kwh": "mi/kWh", "km/kwh": "km/kWh", mpg: "mpg", "l/100km": "L/100km" };

function reportedMeasurement(record, field, units, fallbackUnit) {
  const reading = record?.[field];
  return measurement(reading?.value ?? reading, reading?.unit ?? record?.[`${field}Unit`] ?? fallbackUnit, units);
}

function tripSummary(trip) {
  const total = reportedMeasurement(trip, "totalDistance", DISTANCE, trip?.distanceUnit);
  const electric = reportedMeasurement(trip, "totalElectricDistance", DISTANCE, trip?.distanceUnit);
  const hybrid = reportedMeasurement(trip, "totalHybridDistance", DISTANCE, trip?.distanceUnit);
  const km = reading => reading.value * (reading.unit === "mi" ? 1.609344 : 1);
  const share = total?.value > 0 && electric ? 100 * km(electric) / km(total) : null;
  return {
    total, electric, hybrid,
    electricPercent: share !== null && share <= 100 ? share : null,
    averageEnergy: reportedMeasurement(trip, "averageEnergyUsed", ENERGY),
    energy: reportedMeasurement(trip, "energyUsed", ENERGY),
  };
}

function normalizeStatus(raw, now = Date.now()) {
  const ev = raw && raw.evInfo && typeof raw.evInfo === "object" ? raw.evInfo : {};
  const battery = ev.battery && typeof ev.battery === "object" ? ev.battery : {};
  const vehicle = raw && raw.vehicleInfo && typeof raw.vehicleInfo === "object" ? raw.vehicleInfo : {};
  const battery12v = vehicle.batteryInfo;
  const ibs3Soc = percent(vehicle.ibs3_soc?.value ?? vehicle.ibs3_soc);
  const fuel = vehicle.fuel;
  const odometer = vehicle.odometer?.odometer;
  const electricRange = battery.distanceToEmpty;
  const fuelRange = fuel?.distanceToEmpty;
  const rangeUnit = electricRange?.unit ?? fuelRange?.unit;
  const chargingStatus = CHARGING_STATES.has(battery.chargingStatus) ? battery.chargingStatus : null;
  const voltage = [
    vehicle.ibs3_vbatt, battery12v?.ibs3_vbatt, raw?.ibs3_vbatt, battery12v?.batteryVoltage?.value,
  ].map(value => finiteNumber(value?.value ?? value)).find(value => value > 0 && value < 30);
  const tyres = Array.isArray(vehicle.tyrePressure) ? vehicle.tyrePressure : [];
  const trips = Array.isArray(vehicle.tripsInfo?.trips) ? vehicle.tripsInfo.trips : [];

  return {
    soc: percent(battery.stateOfCharge),
    pluggedIn: bool(battery.plugInStatus),
    chargingStatus,
    charging: chargingStatus === "CHARGING",
    evTimestamp: reportTime(ev.timestamp, now),
    vehicleTimestamp: reportTime(vehicle.timestamp ?? raw?.timestamp, now),
    receivedAt: now,
    battery12vVoltage: voltage ?? null,
    ibs3Soc,
    battery12vSoc: ibs3Soc
      ?? percent(battery12v?.ibs3_soc?.value ?? battery12v?.ibs3_soc)
      ?? percent(raw?.ibs3_soc?.value ?? raw?.ibs3_soc)
      ?? percent(battery12v?.batteryStateOfCharge?.value ?? battery12v?.batteryStateOfCharge),
    electricRange: measurement(electricRange?.value, electricRange?.unit, DISTANCE),
    fuelRange: measurement(fuelRange?.value, fuelRange?.unit, DISTANCE),
    gasRange: reportedMeasurement(battery, "gasRange", DISTANCE, rangeUnit),
    totalRange: reportedMeasurement(battery, "totalRange", DISTANCE, rangeUnit),
    fuelPercent: percent(fuel?.fuelAmountLevel),
    fuelQuantity: reportedMeasurement(fuel, "fuelAmount", VOLUME),
    fuelLow: bool(fuel?.isFuelLevelLow),
    odometer: measurement(odometer?.value, odometer?.unit, DISTANCE),
    oilLife: percent(vehicle.oilLevel?.oilLevel),
    trips: Object.fromEntries(["TripA", "TripB"].map(name =>
      [name, tripSummary(trips.find(trip => trip?.name === name))]
    )),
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
