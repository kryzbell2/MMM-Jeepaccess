"use strict";

const NodeHelper = require("node_helper");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { normalizeStatus } = require("./lib/status");
const { updateBatteryHistory } = require("./lib/battery-history");

const CREDENTIALS = process.env.MMM_JEEPACCESS_CREDENTIALS || path.join(os.homedir(), ".config", "mmm-jeepaccess", "credentials.json");
const BATTERY_HISTORY = process.env.MMM_JEEPACCESS_12V_HISTORY === "1"
  ? path.join(path.dirname(CREDENTIALS), "battery-12v-history.json") : null;
const UCONNECT = process.env.MMM_JEEPACCESS_UCONNECT || path.join(os.homedir(), "jeep-api-venv", "bin", "uconnect");
const MIN_POLL_MS = 10 * 60 * 1000; // Keep account traffic modest.
const MAX_POLL_MS = 24 * 60 * 60 * 1000;

function loadCredentials(file) {
  const stat = fs.statSync(file);
  if (!stat.isFile()) throw new Error("Credentials path is not a file");
  if (process.platform !== "win32") {
    if ((stat.mode & 0o077) !== 0) throw new Error("Credentials file must not be group/world accessible (chmod 600)");
    if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
      throw new Error("Credentials file must be owned by the MagicMirror user");
    }
  }
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const key of ["email", "password", "vin"]) {
    if (typeof parsed[key] !== "string" || !parsed[key].trim()) throw new Error(`Credentials file is missing ${key}`);
  }
  if (!/^[A-HJ-NPR-Z0-9]{17}$/i.test(parsed.vin)) throw new Error("Credentials file contains an invalid VIN");
  return parsed;
}

function safeError(err) {
  // Do not forward stderr, arguments, URLs, the VIN, or secrets to the mirror browser.
  const s = String((err && err.stderr) || "");
  const http = s.match(/HTTP\s+(\d{3})/);
  if (http) return `Jeep API returned HTTP ${http[1]}`;
  if (/name resolution|gaierror|ENOTFOUND|EAI_AGAIN/i.test(s) || ["ENOTFOUND", "EAI_AGAIN"].includes(err && err.code)) return "Network/DNS lookup failed";
  if (err && err.killed) return "Jeep API request timed out";
  return "Jeep API request failed; check the Pi logs and connectivity";
}

module.exports = NodeHelper.create({
  start() {
    this.poller = null;
    this.lastResponse = null;
  },

  stop() {
    if (this.poller) clearInterval(this.poller.timer);
    this.poller = null;
  },

  socketNotificationReceived(notification, payload) {
    if (notification !== "JEEP_START" || !payload) return;
    if (this.poller) {
      if (this.lastResponse) this.sendSocketNotification("JEEP_STATUS", this.lastResponse);
      return;
    }
    const interval = Math.max(MIN_POLL_MS, Math.min(MAX_POLL_MS, Number(payload.pollInterval) || 1800000));
    const inst = { busy: false, timer: null };
    this.poller = inst;
    inst.timer = setInterval(() => this.poll(inst), interval);
    this.poll(inst);
  },

  publish(inst, response) {
    if (this.poller !== inst) return;
    this.lastResponse = response;
    this.sendSocketNotification("JEEP_STATUS", response);
  },

  poll(inst) {
    if (inst.busy) return;
    inst.busy = true;
    let credentials;
    try {
      credentials = loadCredentials(CREDENTIALS);
    } catch (_) {
      inst.busy = false;
      this.publish(inst, { error: "Cannot load Jeep credentials; check the server file and permissions" });
      return;
    }

    const env = {
      ...process.env,
      UCONNECT_BRAND: "JEEP_US",
      UCONNECT_EMAIL: credentials.email,
      UCONNECT_PASSWORD: credentials.password,
    };
    // Read cached cloud status ONLY. No command, wakeup, deep refresh, or PIN.
    execFile(UCONNECT, ["get", "get_vehicle_info", credentials.vin],
      { env, encoding: "utf8", timeout: 60000, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => {
        inst.busy = false;
        if (err) {
          this.publish(inst, { error: safeError(err) });
          return;
        }
        try {
          const raw = JSON.parse(stdout);
          const hasReport = [raw?.evInfo, raw?.vehicleInfo].some(section =>
            section && typeof section === "object" && !Array.isArray(section)
          );
          if (!hasReport) throw new Error("Missing Jeep status report");
          const status = normalizeStatus(raw);
          if (BATTERY_HISTORY) {
            try {
              status.battery12vTrend = updateBatteryHistory(BATTERY_HISTORY, status);
            } catch {
              console.warn("[MMM-Jeepaccess] Could not update private 12V history");
            }
          }
          this.publish(inst, { status });
        } catch (_) {
          this.publish(inst, { error: "Jeep returned an unexpected status payload" });
        }
      }
    );
  },
});
