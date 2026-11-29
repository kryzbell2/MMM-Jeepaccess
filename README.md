# MMM-Jeepaccess

MagicMirror² module for a Jeep Grand Cherokee 4xe. Uses the *existing, independently installed* `py-uconnect` CLI to read Stellantis cloud vehicle information. **No secrets in `config.js` or in this repository.**

## v0.1 scope and safety

- Shows HV battery percentage, charging state, plugged-in status and age of EV telemetry.
- Optionally shows reported 12V system voltage (this is voltage, NOT 12V state of charge).
- Flags stale or missing telemetry; a successful read does not imply the battery report is fresh.
- Polls the **cached status API only**, every 30 minutes by default. The first module instance to connect sets the server-wide polling interval.
- **Does NOT issue DEEPREFRESH or any remote commands.** This is intentional; first measure passive update cadence and 12V implications before adding a guarded refresh scheduler.
- Each mirror has its own credential file. Do not deploy to both mirrors until the Knightdale instance is verified.

## Prerequisites (Knightdale Pi)

- MagicMirror² running with Node 18+.
- The Python virtual environment with `py-uconnect` previously installed at `/home/pi/jeep-api-venv/bin/uconnect`.
- A Stellantis/Uconnect account already authorized for the vehicle (the test `uconnect get get_vehicle_info <VIN>` must work).

## Install

Put this directory at `~/MagicMirror/modules/MMM-Jeepaccess/`. No npm dependencies to install.

Create an outside-repository private credential file:

```bash
mkdir -p ~/.config/mmm-jeepaccess
umask 077
nano ~/.config/mmm-jeepaccess/credentials.json
```

Content (replace examples locally; never commit it):

```json
{
  "email": "you@example.com",
  "password": "YOUR_JEEP_PASSWORD",
  "vin": "YOUR_17_CHARACTER_VIN"
}
```

Then:

```bash
chmod 600 ~/.config/mmm-jeepaccess/credentials.json
```

Add this complete module block to the `modules` array of `~/MagicMirror/config/config.js`:

```js
{
  module: "MMM-Jeepaccess",
  position: "top_right",
  header: "Jeep 4xe",
  config: {
    pollInterval: 30 * 60 * 1000,
    staleAfter: 2 * 60 * 60 * 1000,
    show12v: false
  }
},
```

For custom paths, set `MMM_JEEPACCESS_CREDENTIALS` and `MMM_JEEPACCESS_UCONNECT` in the MagicMirror server process environment.

Check configuration syntax with `node --check ~/MagicMirror/config/config.js`, restart the mirror using your normal process, then look for `Jeep 4xe`.

To test the parser without touching the car: `npm test`.

## Staleness and command safety

The EV battery percentage comes from `evInfo.battery.stateOfCharge` and the EV freshness timestamp from `evInfo.timestamp`; the vehicle's regular `timestamp` can be fresh while the EV telemetry is months old. This module **always uses EV timestamps for age**.

The status call is read-only. It does not wake the car, and it does not guarantee a fresh snapshot. If you want one confirmed deep refresh, use the CLI command we tested interactively with your Jeep PIN; don't automate it at short intervals. The module intentionally cannot receive the security PIN from the browser.

`credentials.json` is read by the MagicMirror Node helper (server side only); it is mode-checked and never exposed to the client or logged. The client receives only the normalized status fields. Credentials are passed via environment to the existing `uconnect` executable, not as arguments. Avoid uploading `config.js`, environment dumps or terminal histories containing secrets.

## Limitations

- Requires connected-services entitlement and Stellantis availability.
- Polling does not update the car's remote data; a separate, explicitly enabled refresh mechanism will be needed for near-live monitoring while charging.
- No remote unlock, start, location or other sensitive operations.
- Version 0.1 uses one vehicle and credential file per MagicMirror server.
