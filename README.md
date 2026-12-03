# Queensland Motorsport apps for iDrive 7 and iDrive 8 (MGU)

Apps for BMW iDrive 7 and iDrive 8 head units, installed with [MGU Store](https://github.com/robertnisipeanu/mgu-store).

## Install (customers)
1. Your car needs root access and MGU Store installed.
2. In the Store: **Settings → Add source** → enter `schnimo/qm-apps`, follow `main`.
3. Install **Queensland Motorsport** from the Store page. Restart the head unit when asked; the tile appears under Apps.

## Apps
| App | id | Status |
|---|---|---|
| Queensland Motorsport | `qm_motorsport` | 0.4.0: Dash page (shift lights, boost to 37 psi, rev counter, lambda / oil / coolant / IAT, g-meter, throttle and braking), Engine, Thermals, Fuel & ignition and Chassis pages, **QM Boost cluster widget**, **QM cluster popups**, **boost light** (ambient) and **QM HUD (experimental)**. Read-only. |

### Cluster widget and HUD
Both draw through **Cluster renderer** (`cluster-render`, from the Store's `robertnisipeanu/idrive-apps` source). Install it from the Store first, then restart the head unit.

- **QM Boost cluster widget**: app Settings → Cluster & HUD → *Cluster widget* = On. Then pick **Cluster renderer** in the instrument cluster's widget menu (the middle of the cluster). After every Cluster renderer update the cluster forgets the pick: pick it again.
- **HUD**: *Head-up display* = On (or *Test grid* to photograph and measure what the glass shows). Choose boost, temperatures and the logo with the HUD switches. Experimental: check BMW's own warnings and pop-ups still show.
- *Boost effects* switches the glow, shake and blow-off flash on the widget.
- **Cluster popups** (on by default, need Cluster renderer): the Queensland Motorsport badge in the middle of the cluster for 4 s once per start (and the wordmark on the HUD), and warnings: overboost (97 % of the boost limit), oil 125 °C+, coolant 113 °C+, revving over 4500 rpm with oil under 60 °C. The cluster shows them by itself and goes back afterwards. Switches: *Cluster: QM logo at start-up*, *Cluster: warnings*, and one per warning.

### Boost light (ambient light)
Off by default. Settings → Ambient light → *Boost light* = On: the interior ambient light changes to the *Boost colour* when boost passes half the boost limit, to the *Peak / shift colour* at 85 % of it or at the shift point (switch *peak colour at the shift point*), and back to your own colour 1.5 s after boost drops. Colours are the numbers of the car's own ambient light menu (1-12), so pick them from that menu. The light changes at most every 1.5 s (the car's limit), only through the setter BMW gives apps (no coding), and never from demo data. Switching it off puts your own colour back.

Every feature has its own switch: cluster widget, HUD (and each HUD item), boost effects, start-up logo, each warning, boost light.

### Safety
The app only reads. `apps/qm_motorsport/qm_guard.js` refuses every diagnostic request except reading services (OBD 01/02/03/06/07/09/0A, UDS 19/22/3E), whatever code asks.

## Build and preview on a PC
Python 3 and Node.js. No car needed for a preview:
```
python3 kit/tools/build.py --preview-only qm_motorsport
node kit/tools/preview.js dist/qm_motorsport preview/out wait=8 render --set demo=on
```

## Credits
- Built on the MGU App Kit, `kit/` (cauliflowermossgrape/idrive7-apps, MIT, see `kit/LICENSE` and `kit/UPSTREAM.md`).
- `apps/qm_motorsport` starts from the kit's M Vitals app (MIT); the QM Dash page and QM Gold theme are in `qm_dash.js`, cluster widget and HUD in `qm_cluster.js`.
- `apps/qm_motorsport/cluster_render_client.js` is cluster-render's client (robertnisipeanu/idrive-apps), **MPL-2.0**, copied unchanged.
- Pedal and brake scaling on iDrive 8 from mfreitas84/id8_motorsportDash (MIT).
- Not made or endorsed by BMW. Use at your own risk.
