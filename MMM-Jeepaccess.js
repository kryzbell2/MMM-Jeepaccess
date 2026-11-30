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
const JEEP_TIRE_THRESHOLD_PSI = 32;
const JEEP_KPA_PER_PSI = 6.894757293;

function jeepPressurePsi(pressure) {
  if (!Number.isFinite(pressure?.value) || pressure.value < 0) return null;
  if (pressure.unit === "psi") return pressure.value;
  if (pressure.unit === "kPa") return pressure.value / JEEP_KPA_PER_PSI;
  if (pressure.unit === "bar") return pressure.value * 100 / JEEP_KPA_PER_PSI;
  return null;
}

function jeepReportAge(timestamp, now) {
  if (!Number.isFinite(timestamp) || timestamp > now) return "No report time";
  const minutes = Math.floor((now - timestamp) / 60000);
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`;
  const days = Math.floor(minutes / 1440);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

function jeepValue(value, suffix = "", precision = 0) {
  return Number.isFinite(value) ? `${Number(value.toFixed(precision))}${suffix}` : "—";
}

Module.register("MMM-Jeepaccess", {
  defaults: {
    pollInterval: 30 * 60 * 1000,
    staleAfter: 2 * 60 * 60 * 1000,
    tireStaleAfter: 24 * 60 * 60 * 1000,
    rotateInterval: 8000,
    show12v: true,
    showTrips: false,
    distanceUnit: "mi",
    tirePressureThresholdPsi: JEEP_TIRE_THRESHOLD_PSI,
    oilLifeAdvisoryBelow: null,
    battery12vAdvisoryBelow: null,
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

  isFresh(timestamp, now, maxAge = this.config.staleAfter) {
    return Number.isFinite(timestamp) && timestamp <= now && now - timestamp <= maxAge;
  },

  rotationStep(now) {
    const interval = Number(this.config.rotateInterval);
    return interval > 0 ? Math.floor(Math.max(0, now - this.rotationStarted) / Math.max(1000, interval)) : 0;
  },

  redrawKey(now) {
    const vehicleTime = this.status?.vehicleTimestamp;
    const reports = [[this.status?.evTimestamp], [vehicleTime], [vehicleTime, this.config.tireStaleAfter]];
    for (const alert of this.alerts.values()) {
      if (alert.active) reports.push([alert.timestamp, alert.tire ? this.config.tireStaleAfter : undefined]);
    }
    return [this.status ? this.rotationStep(now) : 0, ...reports.map(([timestamp, maxAge]) => (
      [jeepReportAge(timestamp, now), this.isFresh(timestamp, now, maxAge)]
    ))].join("|");
  },

  recordAlert(key, label, active, timestamp, now) {
    if (typeof active !== "boolean" || !this.isFresh(timestamp, now)) return;
    const previous = this.alerts.get(key);
    if (previous && timestamp <= previous.timestamp) return;
    this.alerts.set(key, { label, active, timestamp });
  },

  recordTireAlert(position, label, tire, timestamp, now) {
    if (!this.isFresh(timestamp, now, this.config.tireStaleAfter)) return;
    const previous = this.alerts.get(position);
    if (previous && timestamp <= previous.timestamp) return;
    const psi = jeepPressurePsi(tire?.pressure);
    const configured = this.config.tirePressureThresholdPsi;
    const threshold = Number.isFinite(configured) && configured > 0 ? configured : JEEP_TIRE_THRESHOLD_PSI;
    const oemWarning = tire?.warning ?? previous?.oemWarning ?? false;
    const low = psi !== null && psi < threshold;
    if (psi === null && tire?.warning !== true) return;
    if (previous?.oemWarning && tire?.warning == null && !low) return;
    this.alerts.set(position, {
      label: `${label} tire pressure warning`, active: oemWarning || low, timestamp,
      oemWarning, tire: true, psi, reportedWarning: tire?.warning,
    });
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
        this.recordTireAlert(position, label, status.tyres?.[position], status.vehicleTimestamp, now);
      }
      this.status = status;
      this.readError = false;
    }
    if (payload.error) this.readError = true;
    this.updateDom(0);
  },

  formatMeasurement(reading) {
    if (!reading) return "—";
    const { unit, value } = reading;
    if (unit === "km" && this.config.distanceUnit === "mi") return jeepValue(value / 1.609344, " mi", 1);
    if (unit === "mi" && this.config.distanceUnit === "km") return jeepValue(value * 1.609344, " km", 1);
    return jeepValue(value, ` ${unit}`, 1);
  },

  telemetryViews(status, now) {
    const measured = reading => this.formatMeasurement(reading);
    const vehicleFresh = this.isFresh(status.vehicleTimestamp, now);
    const below = (reading, limit) => vehicleFresh && Number.isFinite(reading)
      && Number.isFinite(limit) && limit >= 0 && limit <= 100 && reading < limit;
    const views = [
      { title: "Electric", time: status.evTimestamp, rows: [
        ["Electric range", measured(status.electricRange)],
      ] },
      { title: "Fuel and mileage", time: status.vehicleTimestamp, rows: [
        ["Fuel level", jeepValue(status.fuelPercent, "%")],
        ["Fuel quantity", measured(status.fuelQuantity)],
        ["Petrol range", measured(status.fuelRange)],
        ["Odometer", measured(status.odometer)],
      ] },
    ];
    if (this.config.show12v) {
      const delta = status.battery12vTrend;
      const trend = Number.isFinite(delta)
        ? `${delta > 0 ? "↑ +" : delta < 0 ? "↓ " : "→ "}${jeepValue(delta, " pp", 1)}` : "—";
      views.push({ title: "12V system", time: status.vehicleTimestamp, rows: [
        ["System voltage", jeepValue(status.battery12vVoltage, " V", 2)],
        ...(Number.isFinite(delta) ? [["Charge vs. prior report", trend]] : []),
      ], advisory: below(status.battery12vSoc, this.config.battery12vAdvisoryBelow)
        ? "12V charge below configured level" : null });
    }
    const tripViews = this.config.showTrips === true ? [["TripA", "Trip A"], ["TripB", "Trip B"]] : [];
    for (const [key, title] of tripViews) {
      const trip = status.trips?.[key];
      if (!trip) continue;
      views.push({ title, time: status.vehicleTimestamp, rows: [
        ["Total distance", measured(trip.total)],
        ["Electric distance", measured(trip.electric)],
        ["Hybrid distance", measured(trip.hybrid)],
        ["Electric share", jeepValue(trip.electricPercent, "%", 1)],
        ...(trip.averageEnergy ? [["Average energy", measured(trip.averageEnergy)]] : []),
        ...(trip.energy ? [["Energy used", measured(trip.energy)]] : []),
      ] });
    }
    views.push({ title: "Maintenance", time: status.vehicleTimestamp, rows: [
      ["Oil life remaining", jeepValue(status.oilLife, "%")],
    ], advisory: below(status.oilLife, this.config.oilLifeAdvisoryBelow)
      ? "Oil life below configured level" : null });
    return views.filter((view, index) => index === 0 || view.advisory || view.rows.some(([, reading]) => reading !== "—"));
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

    const diagram = make("div", "jeepAccess-diagram");
    const vehicle = make("div", "jeepAccess-vehicle", "", diagram);
    const timestamp = this.status?.vehicleTimestamp;
    const tireFresh = this.isFresh(timestamp, now, this.config.tireStaleAfter);
    for (const [position, label] of Object.entries(JEEP_WHEELS)) {
      const tire = this.status?.tyres?.[position];
      const psi = jeepPressurePsi(tire?.pressure);
      const alert = this.alerts.get(position);
      let state = "unknown";
      if (tireFresh && alert?.timestamp === timestamp && alert.psi === psi && alert.reportedWarning === tire?.warning) {
        state = alert.active ? "warning" : "normal";
      }
      const wheel = make("span", `jeepAccess-wheel jeepAccess-wheel-${position} jeepAccess-wheel-${state}`, "", vehicle);
      wheel.setAttribute("role", "img");
      wheel.setAttribute("aria-label", `${label} tire: ${state}`);
      if (state === "warning" && psi !== null) {
        make("span", `jeepAccess-pressure jeepAccess-pressure-${position}`, jeepValue(psi, " PSI", 1), diagram);
      }
    }
    const outline = make("img", "jeepAccess-outline", "", vehicle);
    outline.src = this.file("trailhawk.svg");
    outline.alt = "Jeep Grand Cherokee Trailhawk 4xe outline, front at top";
    outline.width = 106;
    outline.height = 216;

    const evFresh = this.isFresh(this.status?.evTimestamp, now);
    const renderSoc = (className, name, value, fresh, prefix = "") => {
      const known = fresh && Number.isFinite(value);
      const label = known ? jeepValue(value, "%") : "—";
      const style = known ? className : `${className} jeepAccess-socStale`;
      const reading = make("div", style, `${prefix}${label}`, vehicle);
      reading.setAttribute("role", "img");
      reading.title = `${name}: ${known ? label : "unknown"}`;
      reading.setAttribute("aria-label", reading.title);
    };
    renderSoc("jeepAccess-soc", "Traction battery", this.status?.soc, evFresh);
    renderSoc("jeepAccess-soc12v", "12V battery", this.status?.ibs3Soc, this.isFresh(timestamp, now), "12V ");

    let plugState = "muted";
    let plugLabel = "Plug status unknown";
    if (evFresh && this.status?.pluggedIn === false) plugLabel = "Unplugged";
    if (evFresh && this.status?.pluggedIn === true) {
      const charge = this.status.chargingStatus;
      plugLabel = JEEP_CHARGE_LABELS[charge] ? `Plugged in · ${JEEP_CHARGE_LABELS[charge]}` : "Plugged in";
      if (charge === "CHARGING") plugState = "charging";
      if (charge === "CHARGE_COMPLETE") plugState = "complete";
    }
    const plug = make("span", `jeepAccess-plug jeepAccess-plug-${plugState}`, "", diagram);
    plug.setAttribute("role", "img");
    plug.setAttribute("aria-label", plugLabel);
    plug.title = plugLabel;

    const activeAlerts = [...this.alerts.values()].filter(alert => alert.active);
    if (this.readError || activeAlerts.length) {
      const panel = make("ul", "jeepAccess-alerts");
      if (this.readError) make("li", "jeepAccess-alert", "Jeep status update failed", panel);
      for (const alert of activeAlerts) {
        if (this.isFresh(alert.timestamp, now, alert.tire ? this.config.tireStaleAfter : undefined)) {
          make("li", "jeepAccess-alert", alert.label, panel);
        } else if (alert.tire) {
          make("li", "jeepAccess-alert", `${alert.label} · stale (${jeepReportAge(alert.timestamp, now)})`, panel);
        } else {
          make("li", "jeepAccess-unconfirmed", `${alert.label} · stale, unconfirmed`, panel);
        }
      }
    }
    if (!this.status) {
      if (!this.readError) make("div", "jeepAccess-age", "Reading Jeep status…");
      return wrapper;
    }

    const views = this.telemetryViews(this.status, now);
    const index = this.rotationStep(now) % views.length;
    const view = views[index];
    const fresh = this.isFresh(view.time, now);
    const body = make("section", fresh ? "jeepAccess-view" : "jeepAccess-view jeepAccess-viewStale");
    make("div", "jeepAccess-title", view.title, body);
    const rows = make("dl", "jeepAccess-rows", "", body);
    for (const [label, reading] of view.rows) {
      make("dt", "jeepAccess-label", label, rows);
      make("dd", "jeepAccess-value", reading, rows);
    }
    if (view.advisory) make("div", "jeepAccess-advisory", view.advisory, body);
    const ageLabel = jeepReportAge(view.time, now);
    make("div", "jeepAccess-age", `${fresh ? "Reported" : "Stale ·"} ${ageLabel}`, body);
    return wrapper;
  },
});
