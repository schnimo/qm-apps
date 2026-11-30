# Queensland Motorsport apps for iDrive 8 (MGU)

Apps for BMW iDrive 8 head units, installed with [MGU Store](https://github.com/robertnisipeanu/mgu-store).

## Install (customers)
1. Your car needs root access and MGU Store installed.
2. In the Store: **Settings → Add source** → enter `[YOUR-GITHUB]/qm-apps`, follow `main`.
3. Install **Queensland Motorsport** from the Store page. Restart the head unit when asked; the tile appears under Apps.

## Apps
| App | id | Status |
|---|---|---|
| Queensland Motorsport | `qm_motorsport` | 0.1.0, QM Dash page (rpm, shift lights, boost to 37 psi, speed, oil / coolant / gearbox temps) + engine, thermal, fuel & ignition and chassis pages. Read-only. |

## Build and preview on a PC
Python 3 and Node.js. No car needed for a preview:
```
python3 kit/tools/build.py --preview-only qm_motorsport
node kit/tools/preview.js dist/qm_motorsport preview/out wait=8 render --set demo=on
```

## Credits
- Built on the MGU App Kit, `kit/` (cauliflowermossgrape/idrive7-apps, MIT, see `kit/LICENSE` and `kit/UPSTREAM.md`).
- `apps/qm_motorsport` starts from the kit's M Vitals app (MIT); the QM Dash page and QM Gold theme are in `qm_dash.js`.
- Not made or endorsed by BMW. Use at your own risk.
