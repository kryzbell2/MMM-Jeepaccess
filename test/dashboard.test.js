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
      return { tag, children: [], appendChild(child) { this.children.push(child); } };
    } },
    Date: { now: () => now },
    setInterval: () => 1,
  });
  Object.assign(module, {
    file: path => path,
    config: { ...module.defaults, rotateInterval: 1000, staleAfter: 4000, show12v: true },
    sendSocketNotification() {},
    updateDom() {},
  });
  module.start();
  return {
    advance(ms) { now += ms; },
    report({ ev = now, vehicle = now, charge, tyre, ...options } = {}) {
      const status = normalizeStatus({
        timestamp: vehicle,
        evInfo: { timestamp: ev, battery: { stateOfCharge: 100, chargingStatus: charge } },
        vehicleInfo: {
          fuel: { fuelAmountLevel: 60 },
          tyrePressure: [{ type: "FL", warning: tyre, pressure: { value: 36, unit: "psi" } }],
          ...options,
        },
      }, now);
      module.socketNotificationReceived("JEEP_STATUS", { status });
    },
    fail() { module.socketNotificationReceived("JEEP_STATUS", { error: "private details" }); },
    dom: () => module.getDom(),
  };
}

function find(root, className) {
  return (root.className === className ? [root] : []).concat(root.children.flatMap(child => find(child, className)));
}

test("keeps the outline and alert above changing telemetry, with an explicit red alert style", () => {
  const app = dashboard();
  assert.equal(app.dom().children[0].src, "trailhawk.svg");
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
  assert.equal(find(app.dom(), "jeepAccess-title")[0].textContent, "Tire pressure");
  app.advance(1000);
  assert.equal(find(app.dom(), "jeepAccess-title")[0].textContent, "12V system");
  assert.deepEqual(find(app.dom(), "jeepAccess-value").map(node => node.textContent), ["62%", "14.6 V"]);
  assert.match(readFileSync(require.resolve("../MMM-Jeepaccess.css"), "utf8"), /\.jeepAccess-alert \{ color: #ff6469/);
});

test("requires newer fresh explicit evidence per alert and keeps expired alerts visible", () => {
  const app = dashboard();
  app.report({ charge: "CHARGING_ERROR", tyre: true });
  app.advance(1000);
  app.report({ charge: "CHARGE_COMPLETE", ev: initialTime, tyre: null });
  assert.equal(find(app.dom(), "jeepAccess-alert").length, 2);
  app.report({ ev: initialTime - 1, charge: "NOT_CHARGING", tyre: null });
  assert.equal(find(app.dom(), "jeepAccess-alert").length, 2);
  app.advance(4000);
  app.report({ ev: initialTime, vehicle: null, charge: "CHARGE_COMPLETE", tyre: false });
  assert.equal(find(app.dom(), "jeepAccess-alert").length, 0);
  assert.equal(find(app.dom(), "jeepAccess-unconfirmed").length, 2);
  app.report({ charge: "CHARGE_COMPLETE", tyre: null });
  assert.equal(find(app.dom(), "jeepAccess-unconfirmed").length, 1);
  app.report({ charge: "CHARGING_ERROR", ev: initialTime + 1000, tyre: false });
  assert.equal(find(app.dom(), "jeepAccess-alerts").length, 0);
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
