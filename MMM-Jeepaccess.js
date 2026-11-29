/* global Module */
"use strict";

const JEEP_CHARGE_LABELS = Object.freeze({
  CHARGING: "Charging",
  CHARGE_COMPLETE: "Charge complete",
  NOT_CHARGING: "Not charging",
  CHARGING_STOPPED: "Charging stopped",
  CHARGING_SUSPENDED: "Charging suspended",
  CHARGE_SUSPENDED: "Charging suspended",
  ERROR: "Charging error",
  FAULT: "Charging fault",
  CHARGING_ERROR: "Charging error",
  CHARGING_FAULT: "Charging fault",
});
const JEEP_CHARGE_FAULTS = new Set(["ERROR", "FAULT", "CHARGING_ERROR", "CHARGING_FAULT"]);
const JEEP_WHEELS = Object.freeze({
  FL: "Front left", FR: "Front right", RL: "Rear left", RR: "Rear right",
});

Module.register("MMM-Jeepaccess", {
  defaults: {
    pollInterval: 30 * 60 * 1000,
    staleAfter: 2 * 60 * 60 * 1000,
    rotateInterval: 8000,
    show12v: false,
  },

  start() {
    this.status = null;
    this.readError = false;
    this.alerts = new Map();
    this.rotationStarted = Date.now();
    this.startRedraw();
    this.sendSocketNotification("JEEP_START", { pollInterval: this.config.pollInterval });
  },

  startRedraw() {
    if (this.redrawTimer) return;
    this.redrawTimer = setInterval(() => {
      const now = Date.now();
      const key = this.redrawKey(now);
      if (key !== this.lastRedrawKey) this.updateDom(0);
    }, 1000);
  },

  suspend() {
    clearInterval(this.redrawTimer);
    this.redrawTimer = null;
  },

  resume() {
    this.startRedraw();
    this.updateDom(0);
  },

  getStyles() { return ["MMM-Jeepaccess.css"]; },

  isFresh(timestamp, now) {
    return Number.isFinite(timestamp) && timestamp <= now && now - timestamp <= this.config.staleAfter;
  },

  rotationStep(now) {
    const interval = Number(this.config.rotateInterval);
    return interval > 0 ? Math.floor(Math.max(0, now - this.rotationStarted) / Math.max(1000, interval)) : 0;
  },

  redrawKey(now) {
    const timestamps = [this.status?.evTimestamp, this.status?.vehicleTimestamp];
    for (const alert of this.alerts.values()) {
      if (alert.active) timestamps.push(alert.timestamp);
    }
    return [this.status ? this.rotationStep(now) : 0, ...timestamps.map(timestamp => (
      Number.isFinite(timestamp) ? [Math.floor((now - timestamp) / 60000), this.isFresh(timestamp, now)] : null
    ))].join("|");
  },

  recordAlert(key, label, active, timestamp, now) {
    if (typeof active !== "boolean" || !this.isFresh(timestamp, now)) return;
    const previous = this.alerts.get(key);
    if (previous && timestamp <= previous.timestamp) return;
    this.alerts.set(key, { label, active, timestamp });
  },

  socketNotificationReceived(notification, payload) {
    if (notification !== "JEEP_STATUS" || !payload) return;
    const now = Date.now();
    const status = payload.status;
    if (status) {
      const chargeState = status.chargingStatus;
      const knownState = Object.hasOwn(JEEP_CHARGE_LABELS, chargeState);
      this.recordAlert("charging", JEEP_CHARGE_LABELS[chargeState],
        knownState ? JEEP_CHARGE_FAULTS.has(chargeState) : null, status.evTimestamp, now);
      this.recordAlert("fuel", "Low fuel reported", status.fuelLow, status.vehicleTimestamp, now);
      for (const [position, label] of Object.entries(JEEP_WHEELS)) {
        this.recordAlert(position, `${label} tire pressure warning`,
          status.tyres?.[position]?.warning, status.vehicleTimestamp, now);
      }
      this.status = status;
      this.readError = false;
    }
    if (payload.error) this.readError = true;
    this.updateDom(0);
  },

  telemetryViews(status) {
    const value = (reading, unit = "", precision = 0) => Number.isFinite(reading)
      ? `${Number(reading.toFixed(precision))}${unit}`
      : "—";
    const measured = reading => value(reading?.value, ` ${reading?.unit}`, 1);
    const charge = Object.hasOwn(JEEP_CHARGE_LABELS, status.chargingStatus)
      ? JEEP_CHARGE_LABELS[status.chargingStatus] : "—";
    const views = [
      { title: "Electric", time: status.evTimestamp, rows: [
        ["Battery", value(status.soc, "%")],
        ["Charging", charge],
        ["Cable", status.pluggedIn === true ? "Plugged in" : status.pluggedIn === false ? "Unplugged" : "—"],
        ["Electric range", measured(status.electricRange)],
      ] },
      { title: "Fuel and mileage", time: status.vehicleTimestamp, rows: [
        ["Fuel level", value(status.fuelPercent, "%")],
        ["Fuel range", measured(status.fuelRange)],
        ["Odometer", measured(status.odometer)],
      ] },
      { title: "Driving range", time: status.evTimestamp, rows: [
        ["Gas range", measured(status.gasRange)],
        ["Combined range", measured(status.totalRange)],
      ] },
      { title: "Tire pressure", time: status.vehicleTimestamp, rows: Object.entries(JEEP_WHEELS)
        .map(([position, label]) => [label, measured(status.tyres?.[position]?.pressure)]) },
    ];
    if (this.config.show12v) {
      views.push({ title: "12V system", time: status.vehicleTimestamp, rows: [
        ["Reported charge", value(status.battery12vSoc, "%")],
        ["Voltage", value(status.battery12vVoltage, " V", 1)],
      ] });
    }
    return views.filter((view, index) => index === 0 || view.rows.some(([, reading]) => reading !== "—"));
  },

  getDom() {
    const now = Date.now();
    this.lastRedrawKey = this.redrawKey(now);
    const wrapper = document.createElement("div");
    wrapper.className = "jeepAccess";
    const make = (tag, cls, text = "", parent = wrapper) => {
      const element = document.createElement(tag);
      element.className = cls;
      element.textContent = text;
      parent.appendChild(element);
      return element;
    };

    const outline = make("img", "jeepAccess-outline");
    outline.src = this.file("trailhawk.svg");
    outline.alt = "Jeep Grand Cherokee Trailhawk 4xe outline, front at top";
    outline.width = 106;
    outline.height = 216;

    const activeAlerts = [...this.alerts.values()].filter(alert => alert.active);
    if (this.readError || activeAlerts.length) {
      const panel = make("ul", "jeepAccess-alerts");
      if (this.readError) make("li", "jeepAccess-alert", "Jeep status update failed", panel);
      for (const alert of activeAlerts) {
        if (this.isFresh(alert.timestamp, now)) {
          make("li", "jeepAccess-alert", alert.label, panel);
        } else {
          make("li", "jeepAccess-unconfirmed", `${alert.label} · stale, unconfirmed`, panel);
        }
      }
    }
    if (!this.status) {
      if (!this.readError) make("div", "jeepAccess-age", "Reading Jeep status…");
      return wrapper;
    }

    const views = this.telemetryViews(this.status);
    const index = this.rotationStep(now) % views.length;
    const view = views[index];
    const body = make("section", "jeepAccess-view");
    make("div", "jeepAccess-title", view.title, body);
    const rows = make("dl", "jeepAccess-rows", "", body);
    for (const [label, reading] of view.rows) {
      make("dt", "jeepAccess-label", label, rows);
      make("dd", "jeepAccess-value", reading, rows);
    }
    const age = now - view.time;
    const ageLabel = !Number.isFinite(view.time) || age < 0
      ? "No report time"
      : `${Math.floor(age / 60000)} min ago`;
    const fresh = this.isFresh(view.time, now);
    make("div", "jeepAccess-age", `${fresh ? "Reported" : "Stale ·"} ${ageLabel}`, body);
    return wrapper;
  },
});
