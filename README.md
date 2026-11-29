# MMM-Jeepaccess

MagicMirror² module for a Jeep Grand Cherokee 4xe. Uses the *existing, independently installed* `py-uconnect` CLI to read Stellantis cloud vehicle information. **No secrets in `config.js` or in this repository.**

## v0.2 dashboard

- Keeps a top-down Trailhawk 4xe outline fixed above rotating views for traction battery, charging, fuel, range, odometer and tire pressure.
- With `show12v: true`, includes reported 12V charge and voltage when available. These readings describe the reported system state.
- Pins explicit fresh charging faults, tire pressure warnings and low fuel reports in red above the rotating views. A newer, fresh, explicit normal report for the same condition clears the alert. Missing readings and repeat timestamps leave the alert in place. An expired alert stays pinned with a neutral “stale, unconfirmed” label while the dashboard is running. A mirror reload starts a new alert session.
- Pins a separate red update failure message until a successful status read. The last available telemetry stays visible and ages using the original report timestamps.
- Polls the **cached status API only**, every 30 minutes by default. The first module instance to connect sets the server-wide polling interval.
- Uses cached reads exclusively. Automatic DEEPREFRESH and remote operations are unavailable.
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
    rotateInterval: 8 * 1000,
    show12v: true
  }
},
```

For custom paths, set `MMM_JEEPACCESS_CREDENTIALS` and `MMM_JEEPACCESS_UCONNECT` in the MagicMirror server process environment.

Check configuration syntax with `node --check ~/MagicMirror/config/config.js`, restart the mirror using your normal process, then look for `Jeep 4xe`.

Run `npm test` to exercise parsing and dashboard rendering with synthetic data. Set `rotateInterval: 0` to hold the Electric view.

## Staleness and command safety

Electric data uses `evInfo.timestamp`. Fuel, tire, 12V and odometer data use the vehicle report timestamp. Each view displays its source report age. A missing or invalid timestamp makes that report stale. Missing or unsupported measurements are shown as dashes, and fully unavailable optional views are skipped.

The cached status call is read-only. Report timestamps can stay the same across multiple successful polls.

`credentials.json` is read by the MagicMirror Node helper (server side only); it is mode-checked and never exposed to the client or logged. The client receives only the normalized status fields. Credentials are passed via environment to the existing `uconnect` executable, not as arguments. Avoid uploading `config.js`, environment dumps or terminal histories containing secrets.

## Limitations

- Requires connected-services entitlement and Stellantis availability.
- Update cadence depends on when the vehicle reports to Stellantis.
- Each MagicMirror server uses one vehicle and credential file.
