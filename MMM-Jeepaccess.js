/* global Module */
"use strict";

Module.register("MMM-Jeepaccess", {
  defaults: {
    pollInterval: 30 * 60 * 1000,
    staleAfter: 2 * 60 * 60 * 1000,
    show12v: false,
  },

  start() {
    this.status = null;
    this.error = null;
    this.lastChecked = null;
    this.sendSocketNotification("JEEP_START", {
      pollInterval: this.config.pollInterval,
    });
    this.redrawTimer = setInterval(() => this.updateDom(0), 60000);
  },

  suspend() { if (this.redrawTimer) { clearInterval(this.redrawTimer); this.redrawTimer = null; } },
  resume() { if (!this.redrawTimer) this.redrawTimer = setInterval(() => this.updateDom(0), 60000); this.updateDom(0); },

  getStyles() { return ["MMM-Jeepaccess.css"]; },

  socketNotificationReceived(notification, payload) {
    if (notification !== "JEEP_STATUS" || !payload) return;
    this.lastChecked = Date.now();
    if (payload.status) { this.status = payload.status; this.error = null; }
    if (payload.error) this.error = payload.error;
    this.updateDom(250);
  },

  getDom() {
    const wrapper = document.createElement("div");
    wrapper.className = "jeepAccess";
    const make = (tag, cls, value, parent = wrapper) => {
      const element = document.createElement(tag);
      element.className = cls;
      element.textContent = value;
      parent.appendChild(element);
      return element;
    };

    if (!this.status) {
      make("div", "dimmed small", this.error || "Reading Jeep status…");
      return wrapper;
    }

    const status = this.status;
    const validSoc = Number.isFinite(status.soc);
    const ageMs = Number.isFinite(status.evTimestamp) ? Date.now() - status.evTimestamp : Infinity;
    const stale = ageMs > this.config.staleAfter || ageMs < -300000;
    const headline = make("div", "jeepAccess-headline", validSoc ? `${Math.round(status.soc)}%` : "—%");
    if (stale) headline.classList.add("jeepAccess-stale");

    const bar = make("div", "jeepAccess-track", "");
    const fill = make("div", "jeepAccess-fill", "", bar);
    fill.style.width = validSoc ? `${Math.max(0, Math.min(100, status.soc))}%` : "0%";
    if (stale) fill.classList.add("jeepAccess-fillStale");

    const statuses = {
      CHARGING: "Charging", CHARGE_COMPLETE: "Charge complete",
      NOT_CHARGING: "Not charging", CHARGING_STOPPED: "Charging stopped",
      CHARGING_SUSPENDED: "Charging suspended", CHARGE_SUSPENDED: "Charging suspended",
    };
    const text = statuses[status.chargingStatus] || (status.charging ? "Charging" : "Status unavailable");
    const plugged = status.pluggedIn === true ? " · plugged in" : status.pluggedIn === false ? " · unplugged" : "";
    make("div", "jeepAccess-state", text + plugged);

    let age = "No EV timestamp";
    if (Number.isFinite(ageMs) && ageMs >= 0) {
      const m = Math.floor(ageMs / 60000);
      age = m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`;
    }
    make("div", "jeepAccess-age dimmed small", `${stale ? "STALE · " : "Updated "}${age}`);
    if (this.config.show12v && Number.isFinite(status.battery12vVoltage)) {
      make("div", "jeepAccess-voltage dimmed small", `12V system: ${status.battery12vVoltage.toFixed(1)} V`);
    }
    if (this.error) make("div", "jeepAccess-error small", "Update failed; showing last known reading");
    return wrapper;
  },
});
