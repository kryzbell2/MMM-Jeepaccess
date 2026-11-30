# MMM-Jeepaccess

MagicMirror² module for a Jeep Grand Cherokee 4xe. Uses the *existing, independently installed* `py-uconnect` CLI to read Stellantis cloud vehicle information. **No secrets in `config.js` or in this repository.**

## Dashboard

- Keeps a top-down Trailhawk 4xe outline fixed above rotating telemetry. Fresh pressure at or above the configured threshold lights the corresponding tire green. Low pressure or an explicit Jeep tire warning lights that tire red and shows its reported pressure in PSI when available. Missing or stale tire data leaves the tire muted.
- Rotates through Electric, fuel and mileage, and maintenance when available. Trip A and Trip B are optional. Trip electric share uses reported electric and total distance when both have known units and the total is positive. Energy readings retain their reported units.
- 12V monitoring is enabled by default (`show12v: true`); includes reported battery charge and system voltage. System voltage can reflect active charging. Optional history displays the change in reported charge since the previous report that included charge.
- Pins fresh charging faults, tire pressure warnings and low fuel reports in red above the rotating views. A tire warning stays pinned in red as the report ages. It clears on a newer, fresh pressure at or above the threshold, with an explicit warning-off flag if an OEM warning was active. Expired charging and fuel alerts stay pinned with a neutral “stale, unconfirmed” label. A mirror reload starts a new alert session.
- Pins a separate red update failure message until a successful status read. The last available telemetry stays visible and ages using the original report timestamps.
- Polls the **cached status API only**, every 30 minutes by default. The first module instance to connect sets the server-wide polling interval.
- Uses cached reads exclusively. Automatic DEEPREFRESH and remote operations are unavailable.
- Each mirror has its own credential file. Do not deploy to both mirrors until the Knightdale instance is verified.

The high-voltage battery percentage is now fixed inside the car outline rather than repeated on the rotating Electric page. The Electric page retains charging, cable and electric-range details.

**12V troubleshooting:** If 12V values remain hidden after upgrading, check the *active* MagicMirror `config.js` for `show12v: false` (the original Knightdale config had it). Change it to `true` and restart MagicMirror; `show12v` is no longer disabled by default, but an explicit `false` still overrides it. The parsed live sources are `vehicleInfo.ibs3_soc` (reported 12V charge) and `vehicleInfo.ibs3_vbatt` (voltage), with fallback `vehicleInfo.batteryInfo.batteryVoltage.value`. A `rotateInterval: 0` configuration holds the Electric page and prevents the 12V page from appearing.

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
    show12v: true,
    showTrips: false,
    distanceUnit: "mi",
    tirePressureThresholdPsi: 32,
    oilLifeAdvisoryBelow: null,
    battery12vAdvisoryBelow: null
  }
},
```

For custom paths, set `MMM_JEEPACCESS_CREDENTIALS` and `MMM_JEEPACCESS_UCONNECT` in the MagicMirror server process environment.

| Option | Values and behavior |
| --- | --- |
| `pollInterval` | Cached API poll interval in milliseconds. Default 30 minutes. |
| `staleAfter` | Age when report data is marked stale, in milliseconds. Default two hours. |
| `rotateInterval` | Time on each view in milliseconds. Default 8000. Use 0 to hold the Electric view. |
| `show12v` | Include the 12V view when readings are available. Default true. Existing `show12v: false` overrides the new default. |
| `showTrips` | Include Trip A and Trip B when readings are available. Default false. |
| `distanceUnit` | `"mi"` (default), `"km"`, or `"reported"`. Converts known distance units. |
| `tirePressureThresholdPsi` | Positive number in PSI. Default 32. A pressure strictly below this threshold triggers a tire warning. |
| `oilLifeAdvisoryBelow` | Optional percentage threshold for fresh oil life readings. Default `null` (disabled). |
| `battery12vAdvisoryBelow` | Optional percentage threshold for fresh 12V charge readings. Default `null` (disabled). |

Oil life and 12V advisories appear in their respective views in amber. Low reported 12V charge alone does not establish a battery fault.

### Upgrading from v0.3

- Remove `pressureUnit` from your module config. Tire warning values are always shown in PSI, converted when the report uses kPa or bar.
- Set `showTrips: true` to restore Trip A and Trip B. The Driving range and Tire pressure pages have been removed. Electric range, charging status and cable status remain on the Electric page.
- Set `show12v: true` and use a positive `rotateInterval` to see the 12V page. Voltage comes from `vehicleInfo.ibs3_vbatt` when available, with `vehicleInfo.batteryInfo.batteryVoltage.value` as a fallback. Zero voltage is treated as unavailable. A reported 0% state of charge is displayed.

For an existing Git checkout on the mirror, copy `update-mirror.sh` onto the Pi outside the module directory and run it after applying your desired settings from the config block above. It validates the config syntax, checks for local module changes, and updates to the published dashboard PR branch. It leaves your MagicMirror configuration and credential file intact.

```bash
bash update-mirror.sh
```

Pass your MagicMirror PM2 process name as the first argument to restart it after a successful update. Set `MAGICMIRROR_DIR` if your installation is outside `~/MagicMirror`.

Set `MMM_JEEPACCESS_12V_HISTORY=1` in the MagicMirror **server process environment** to opt in to 12V logging. The helper keeps up to 96 timestamped charge and voltage samples in private `battery-12v-history.json` beside the credentials file, with one sample per new vehicle report. The browser gets only the current readings and the charge change when available. Remove the environment variable to stop logging and remove the private history file separately if you want to clear it.

Check configuration syntax with `node --check ~/MagicMirror/config/config.js`, restart the mirror using your normal process, then look for `Jeep 4xe`.

Run `npm test` to exercise parsing, private history and dashboard rendering with synthetic data.

## Staleness and command safety

Electric data uses `evInfo.timestamp`. Petrol range, fuel, tires, 12V, odometer, trips and maintenance use the general report timestamp. The dashboard displays age in minutes, hours or days and mutes stale measurements. A missing or invalid timestamp makes that report stale. Missing or unsupported telemetry values appear as dashes, and fully unavailable optional views are skipped.

The cached status call is read-only. Report timestamps can stay the same across multiple successful polls.

`credentials.json` is read by the MagicMirror Node helper (server side only); it is mode-checked and never exposed to the client or logged. The client receives only the normalized status fields. Credentials are passed via environment to the existing `uconnect` executable, not as arguments. Avoid uploading `config.js`, environment dumps or terminal histories containing secrets.

## Limitations

- Requires connected-services entitlement and Stellantis availability.
- Update cadence depends on when the vehicle reports to Stellantis.
- Each MagicMirror server uses one vehicle and credential file.
