"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const { normalizeStatus } = require("../lib/status");

const source = readFileSync(require.resolve("../MMM-Jeepaccess.js"), "utf8");
const initialTime = 1795970000000;

function dashboard() {
  let now = initialTime;
  let module;
  vm.runInNewContext(source, {
    Module: { register(name, definition) { module = definition; } },
    document: { createElement(tag) {
      return { tag, children: [], appendChild(child) { this.children.push(child); },
        setAttribute(name, value) { this[name] = value; } };
    } },
    Date: { now: () => now },
    setInterval: () => 1,
  });
  Object.assign(module, {
    file: path => path,
    config: { ...module.defaults, rotateInterval: 1000, staleAfter: 4000 },
    sendSocketNotification() {},
    updateDom() {},
  });
  module.start();
  return {
    advance(ms) { now += ms; },
    configure(options) { Object.assign(module.config, options); },
    report({ ev = now, vehicle = now, charge, pluggedIn, tyre, battery12vTrend, ...options } = {}) {
      const status = normalizeStatus({
        timestamp: vehicle,
        evInfo: { timestamp: ev, battery: { stateOfCharge: 100, chargingStatus: charge, plugInStatus: pluggedIn } },
        vehicleInfo: {
          fuel: { fuelAmountLevel: 60 },
          tyrePressure: [{ type: "FL", warning: tyre, pressure: { value: 265, unit: "kPa" } }],
          ...options,
        },
      }, now);
      status.battery12vTrend = battery12vTrend;
      module.socketNotificationReceived("JEEP_STATUS", { status });
    },
    fail() { module.socketNotificationReceived("JEEP_STATUS", { error: "private details" }); },
    dom: () => module.getDom(),
    needsRedraw: () => module.redrawKey(now) !== module.lastRedrawKey,
  };
}

function find(root, className) {
  return (root.className === className ? [root] : []).concat(root.children.flatMap(child => find(child, className)));
}

test("keeps the outline and alert above changing telemetry, with an explicit red alert style", () => {
  const app = dashboard();
  app.configure({ show12v: true });
  assert.equal(find(app.dom(), "jeepAccess-outline")[0].src, "trailhawk.svg");
  app.report({ charge: "CHARGING_FAULT", tyre: true, batteryInfo: { ibs3_soc: 62, ibs3_vbatt: 14.6 } });
  const first = app.dom();
  assert.equal(find(first, "jeepAccess-title")[0].textContent, "Electric");
  assert.equal(find(first, "jeepAccess-alert").length, 2);
  app.advance(1000);
  const second = app.dom();
  assert.equal(JSON.stringify(first.children[0]), JSON.stringify(second.children[0]));
  assert.equal(JSON.stringify(first.children[1]), JSON.stringify(second.children[1]));
  assert.equal(find(second, "jeepAccess-title")[0].textContent, "Fuel and mileage");
  app.advance(1000);
  assert.equal(find(app.dom(), "jeepAccess-title")[0].textContent, "12V system");
  assert.deepEqual(find(app.dom(), "jeepAccess-value").map(node => node.textContent), ["14.6 V"]);
  assert.match(readFileSync(require.resolve("../MMM-Jeepaccess.css"), "utf8"), /\.jeepAccess-alert \{ color: #ff6469/);
});

test("mutes stale tire readings and keeps independently dated report ages", () => {
  const app = dashboard();
  app.configure({ staleAfter: 7200000 });
  app.report({ ev: initialTime - 58 * 60000, vehicle: initialTime - 4339 * 60000 });
  assert.equal(find(app.dom(), "jeepAccess-age")[0].textContent, "Reported 58 min ago");
  assert.equal(find(app.dom(), "jeepAccess-wheel jeepAccess-wheel-FL jeepAccess-wheel-unknown").length, 1);
  assert.doesNotMatch(JSON.stringify(app.dom()), /PSI/);
  app.advance(1000);
  assert.equal(find(app.dom(), "jeepAccess-age")[0].textContent, "Stale · 3 days ago");
  app.advance(1000);
  assert.equal(find(app.dom(), "jeepAccess-age")[0].textContent, "Reported 58 min ago");
});

test("renders converted trip distances, a 12V trend and a separate maintenance advisory", () => {
  const app = dashboard();
  app.configure({ showTrips: true, show12v: true, oilLifeAdvisoryBelow: 35, battery12vAdvisoryBelow: 60, staleAfter: 6000 });
  app.report({
    batteryInfo: { ibs3_soc: 56, ibs3_vbatt: 14.45 }, battery12vTrend: -6,
    tripsInfo: { trips: [{ name: "TripA", totalDistance: { value: 16.09344, unit: "km" },
      totalElectricDistance: { value: 5, unit: "mi" }, energyUsed: { value: 2, unit: "kWh" } }] },
    oilLevel: { oilLevel: 31 }, oilPressure: 0, brakefluidlevelsts: 0,
  });
  app.advance(2000);
  assert.deepEqual(find(app.dom(), "jeepAccess-value").map(node => node.textContent), ["14.45 V", "↓ -6 pp"]);
  assert.equal(find(app.dom(), "jeepAccess-advisory")[0].textContent, "12V charge below configured level");
  app.advance(1000);
  assert.deepEqual(find(app.dom(), "jeepAccess-value").map(node => node.textContent), ["10 mi", "5 mi", "—", "50%", "2 kWh"]);
  app.configure({ distanceUnit: "km" });
  assert.equal(find(app.dom(), "jeepAccess-value")[0].textContent, "16.1 km");
  assert.doesNotMatch(JSON.stringify(app.dom()), /PSI/);
  app.advance(1000);
  assert.equal(find(app.dom(), "jeepAccess-value")[0].textContent, "31%");
  assert.equal(find(app.dom(), "jeepAccess-advisory").length, 1);
  assert.equal(find(app.dom(), "jeepAccess-alerts").length, 0);
  app.advance(5000);
  assert.equal(find(app.dom(), "jeepAccess-title")[0].textContent, "Maintenance");
  assert.equal(find(app.dom(), "jeepAccess-advisory").length, 0);
  assert.equal(find(app.dom(), "jeepAccess-view jeepAccess-viewStale").length, 1);
});

test("requires newer fresh explicit evidence per alert and keeps expired alerts visible", () => {
  const app = dashboard();
  app.configure({ tireStaleAfter: 4000 });
  app.report({ charge: "CHARGING_ERROR", tyre: true });
  app.advance(1000);
  app.report({ charge: "CHARGE_COMPLETE", ev: initialTime, tyre: null });
  assert.equal(find(app.dom(), "jeepAccess-alert").length, 2);
  app.report({ ev: initialTime - 1, charge: "NOT_CHARGING", tyre: null });
  assert.equal(find(app.dom(), "jeepAccess-alert").length, 2);
  app.advance(4000);
  app.report({ ev: initialTime, vehicle: null, charge: "CHARGE_COMPLETE", tyre: false });
  assert.match(find(app.dom(), "jeepAccess-alert")[0].textContent, /Front left.*stale/);
  assert.equal(find(app.dom(), "jeepAccess-unconfirmed").length, 1);
  app.report({ charge: "CHARGE_COMPLETE", tyre: null });
  assert.equal(find(app.dom(), "jeepAccess-alert").length, 1);
  assert.equal(find(app.dom(), "jeepAccess-unconfirmed").length, 0);
  app.report({ charge: "CHARGING_ERROR", ev: initialTime + 1000, tyre: false });
  assert.equal(find(app.dom(), "jeepAccess-alerts").length, 0);
});

test("lights each tire from fresh pressure and OEM warnings, showing PSI only on affected tires", () => {
  const app = dashboard();
  app.configure({ tirePressureThresholdPsi: 34 });
  app.report({ tyrePressure: [
    { type: "FL", pressure: { value: 34, unit: "psi" } },
    { type: "FR", pressure: { value: 220, unit: "kPa" } },
    { type: "RL", pressure: { value: 41, unit: "psi" }, warning: true },
    { type: "RR", pressure: { value: 40, unit: "unknown" } },
  ] });
  const dom = app.dom();
  for (const [position, state] of [["FL", "normal"], ["FR", "warning"], ["RL", "warning"], ["RR", "unknown"]]) {
    assert.equal(find(dom, `jeepAccess-wheel jeepAccess-wheel-${position} jeepAccess-wheel-${state}`).length, 1);
  }
  assert.equal(find(dom, "jeepAccess-pressure jeepAccess-pressure-FR")[0].textContent, "31.9 PSI");
  assert.equal(find(dom, "jeepAccess-pressure jeepAccess-pressure-RL")[0].textContent, "41 PSI");
  assert.doesNotMatch(JSON.stringify(dom), /34 PSI|40 PSI/);
  const css = readFileSync(require.resolve("../MMM-Jeepaccess.css"), "utf8");
  assert.match(css, /\.jeepAccess-wheel-normal \{ color: #57e68c/);
  assert.match(css, /\.jeepAccess-wheel-warning \{ color: #ff6469/);
});

test("pins low-pressure warnings through missing and repeated reports until a newer normal pressure", () => {
  const app = dashboard();
  app.configure({ tireStaleAfter: 4000 });
  const pressure = value => [{ type: "FR", warning: false, pressure: { value, unit: "psi" } }];
  app.report({ tyrePressure: pressure(31.9) });
  app.report({ tyrePressure: pressure(32) });
  assert.equal(find(app.dom(), "jeepAccess-alert").length, 1);
  app.advance(5000);
  app.report({ tyrePressure: [{ type: "FR", warning: false }] });
  const dom = app.dom();
  assert.match(find(dom, "jeepAccess-alert")[0].textContent, /Front right.*stale/);
  assert.equal(find(dom, "jeepAccess-wheel jeepAccess-wheel-FR jeepAccess-wheel-unknown").length, 1);
  app.advance(1000);
  app.report({ tyrePressure: pressure(32) });
  assert.equal(find(app.dom(), "jeepAccess-alerts").length, 0);
  assert.equal(find(app.dom(), "jeepAccess-wheel jeepAccess-wheel-FR jeepAccess-wheel-normal").length, 1);
});

test("omits trips by default, keeps Electric range, and renders 12V fallback with zero SOC when enabled", () => {
  const app = dashboard();
  app.configure({ show12v: false });
  app.report({
    ibs3_vbatt: 0, ibs3_soc: 0, batteryInfo: { batteryVoltage: { value: 14.375 } },
    tripsInfo: { trips: [{ name: "TripA", distanceUnit: "mi", totalDistance: 20 }] },
  });
  assert.ok(find(app.dom(), "jeepAccess-label").some(node => node.textContent === "Electric range"));
  app.advance(2000);
  assert.equal(find(app.dom(), "jeepAccess-title")[0].textContent, "Electric");
  app.configure({ show12v: true });
  assert.equal(find(app.dom(), "jeepAccess-title")[0].textContent, "12V system");
  assert.deepEqual(find(app.dom(), "jeepAccess-value").map(node => node.textContent), ["14.38 V"]);
  app.advance(1000);
  assert.equal(find(app.dom(), "jeepAccess-title")[0].textContent, "Electric");
  app.configure({ showTrips: true });
  assert.equal(find(app.dom(), "jeepAccess-title")[0].textContent, "Trip A");
});

test("stale and missing fields raise no vehicle alert and an API failure clears independently", () => {
  const app = dashboard();
  app.report({ ev: initialTime - 6000, vehicle: null, charge: "CHARGING_ERROR", tyre: true });
  assert.equal(find(app.dom(), "jeepAccess-alerts").length, 0);
  assert.match(find(app.dom(), "jeepAccess-age")[0].textContent, /^Stale/);
  app.fail();
  assert.match(find(app.dom(), "jeepAccess-alert")[0].textContent, /update failed/);
  assert.doesNotMatch(JSON.stringify(app.dom()), /private details/);
  app.report({});
  assert.equal(find(app.dom(), "jeepAccess-alerts").length, 0);
});


test("shows traction SOC inside the stationary Jeep and defaults to showing 12V telemetry", () => {
  const app = dashboard();
  app.report({ ibs3_soc: 56, ibs3_vbatt: 14.45 });
  const initial = app.dom();
  assert.equal(find(initial, "jeepAccess-soc")[0].textContent, "100%");
  assert.equal(find(initial, "jeepAccess-soc")[0]["aria-label"], "Traction battery: 100%");
  assert.equal(find(initial, "jeepAccess-label").some(node => node.textContent === "Battery"), false);
  assert.equal(find(initial, "jeepAccess-title")[0].textContent, "Electric");
  app.advance(2000);
  const rotated = app.dom();
  assert.equal(find(rotated, "jeepAccess-soc")[0].textContent, "100%");
  assert.equal(find(rotated, "jeepAccess-title")[0].textContent, "12V system");
  assert.deepEqual(find(rotated, "jeepAccess-value").map(node => node.textContent), ["14.45 V"]);
  const css = readFileSync(require.resolve("../MMM-Jeepaccess.css"), "utf8");
  assert.match(css, /\.jeepAccess-soc \{/);
});

test("missing or stale traction SOC is never presented as a fresh percentage", () => {
  const app = dashboard();
  assert.equal(find(app.dom(), "jeepAccess-soc jeepAccess-socStale")[0].textContent, "—");
  app.report({});
  app.advance(5000);
  assert.equal(find(app.dom(), "jeepAccess-soc jeepAccess-socStale")[0].textContent, "—");
  assert.equal(find(app.dom(), "jeepAccess-soc jeepAccess-socStale")[0]["aria-label"], "Traction battery: unknown");
});

test("shows fixed IBS3 charge with the details page disabled and uses its own report age", () => {
  const app = dashboard();
  app.configure({ show12v: false });
  app.report({ ibs3_soc: { value: "0" }, batteryInfo: { ibs3_soc: 55 } });
  assert.equal(find(app.dom(), "jeepAccess-soc12v")[0].textContent, "12V 0%");
  app.advance(1000);
  assert.equal(find(app.dom(), "jeepAccess-soc12v")[0].textContent, "12V 0%");
  app.report({ vehicle: initialTime - 4000, ibs3_soc: 64 });
  assert.equal(find(app.dom(), "jeepAccess-soc12v jeepAccess-socStale")[0].textContent, "12V —");
  assert.equal(find(app.dom(), "jeepAccess-soc")[0].textContent, "100%");
  app.report({ ibs3_soc: "null", batteryInfo: { batteryStateOfCharge: 55 } });
  assert.equal(find(app.dom(), "jeepAccess-soc12v jeepAccess-socStale")[0].textContent, "12V —");
});

test("gates the persistent plug colors on both EV fields and EV freshness", () => {
  const app = dashboard();
  for (const [pluggedIn, charge, color, label] of [
    [false, "CHARGING", "muted", "Unplugged"],
    ["true", "CHARGING", "charging", "Plugged in · Charging"],
    [true, "CHARGE_COMPLETE", "complete", "Plugged in · Charge complete"],
    [true, "NOT_CHARGING", "muted", "Plugged in · Not charging"],
    [undefined, "CHARGE_COMPLETE", "muted", "Plug status unknown"],
    [true, "CHARGE_COMPLETE", "complete", "Plugged in · Charge complete"],
  ]) {
    app.report({ pluggedIn, charge });
    assert.equal(find(app.dom(), `jeepAccess-plug jeepAccess-plug-${color}`)[0]["aria-label"], label);
  }
  assert.deepEqual(find(app.dom(), "jeepAccess-label").map(node => node.textContent), ["Electric range"]);
  app.advance(1000);
  assert.equal(find(app.dom(), "jeepAccess-plug jeepAccess-plug-complete").length, 1);
  app.advance(4000);
  assert.equal(find(app.dom(), "jeepAccess-plug jeepAccess-plug-muted")[0]["aria-label"], "Plug status unknown");
});

test("expires tires independently at 24 hours and redraws even with rotation disabled", () => {
  const app = dashboard();
  app.configure({ rotateInterval: 0 });
  app.report({ vehicle: initialTime - 24 * 60 * 60 * 1000, tyrePressure: [
    { type: "FL", warning: true, pressure: { value: 31, unit: "psi" } },
    { type: "FR", pressure: { value: 35, unit: "psi" } },
  ] });
  assert.equal(find(app.dom(), "jeepAccess-wheel jeepAccess-wheel-FR jeepAccess-wheel-normal").length, 1);
  assert.equal(find(app.dom(), "jeepAccess-pressure jeepAccess-pressure-FL")[0].textContent, "31 PSI");
  app.advance(1000);
  assert.ok(app.needsRedraw());
  const dom = app.dom();
  assert.equal(find(dom, "jeepAccess-wheel jeepAccess-wheel-FL jeepAccess-wheel-unknown").length, 1);
  assert.equal(find(dom, "jeepAccess-wheel jeepAccess-wheel-FR jeepAccess-wheel-unknown").length, 1);
  assert.match(find(dom, "jeepAccess-alert")[0].textContent, /Front left.*stale/);
  assert.doesNotMatch(JSON.stringify(dom), /PSI/);
});
