"use strict";

const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const LIMIT = 96;

function validSample(sample, now) {
  return Number.isFinite(sample?.timestamp) && sample.timestamp > 0 && sample.timestamp <= now
    && (sample.soc === null || (Number.isFinite(sample.soc) && sample.soc >= 0 && sample.soc <= 100))
    && (sample.voltage === null || (Number.isFinite(sample.voltage) && sample.voltage > 0 && sample.voltage < 30))
    && (sample.soc !== null || sample.voltage !== null);
}

function readHistory(file, now) {
  try {
    const info = fs.lstatSync(file);
    if (!info.isFile() || info.size > 64 * 1024 || (process.platform !== "win32" && (info.mode & 0o077))) {
      throw new Error("Invalid history file");
    }
    const samples = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(samples)) throw new Error("Invalid history data");
    return samples.filter(sample => validSample(sample, now))
      .map(({ timestamp, soc, voltage }) => ({ timestamp, soc, voltage }))
      .sort((a, b) => a.timestamp - b.timestamp).slice(-LIMIT);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

function updateBatteryHistory(file, status) {
  const sample = {
    timestamp: status.vehicleTimestamp,
    soc: status.battery12vSoc,
    voltage: status.battery12vVoltage,
  };
  if (!validSample(sample, status.receivedAt)) return null;
  const samples = readHistory(file, status.receivedAt);
  const latest = samples.at(-1);
  if (!latest || sample.timestamp > latest.timestamp) {
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify([...samples, sample].slice(-LIMIT)), { flag: "wx", mode: 0o600 });
      fs.renameSync(temporary, file);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  }
  if (sample.soc === null || sample.timestamp < latest?.timestamp) return null;
  const previous = samples.findLast(item => item.timestamp < sample.timestamp && item.soc !== null);
  return previous ? sample.soc - previous.soc : null;
}

module.exports = { updateBatteryHistory };
