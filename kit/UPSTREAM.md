# Vendored MGU App Kit

Copy of `kit/` from https://github.com/cauliflowermossgrape/idrive7-apps (MIT, see LICENSE here) at commit `0a06fd85908dbe6139d96ba1b423d171d119ce77`, 115 files.
Re-sync with tools/sync_kit.py, then re-apply Schnimo's local changes (3-way merge against the previous upstream commit):

- runtime/display.js: touch-target marks (slant, glow, self, touch; 'touch' targets left out of the controller ring)
- runtime/record.js: target(x, y, w, h, run, key, r, slant, mark)
- runtime/mgu.js: loop(stateName, fps, fn, opts) with opts.gpuFps
- runtime/mgu.js (Schnimo 1.1.12): the start no longer waits for the menu screens' rows and the settings screen when the main screen is a canvas (wireSettings(ctx, rowsSent): handlers at once, values once the rows are sent); a tile tap before initialized() is kept and opened after it
- runtime/renderd.js (Schnimo 1.1.12): the renderer looked for every 0.5 s in the first minute while it was never there (else 3 s)
- runtime/i18n.js (Schnimo 1.1.12): caseLike's small second letter found without \p{Ll} (a plain Node 8 refuses the file)
- runtime/mgu.js: ctx.panic (the Stop all flag, for an app's own Stop all button) and ctx.panicQuiet() (no red Stop all strip on the app's own screens while it holds Stop all for a reason it shows itself)
- runtime/renderd.js: pixel images on a native (mgu-render/1, iterio) connection: message 10 IMAGE (at most 1024 a side) and each frame's op 18 rewritten to `x y w h r id` (nativeImageOps); before, they were dropped there with a warning
- tools/build.py: app.json "internet": true becomes package.json "mguInternet": true (the Store gives the app internet through mgu-uplink)
- runtime/wheel.js, renderd.js wheel(on) / info.wheel, display.js wheel() / wheelAvailable(), mgu.js ctx.wheel (Schnimo 1.1.14): taken from upstream add1c9c by hand (the steering wheel's menu button and right roller held from the HMI for an app's own HUD menu; needs mgu-inputgate 1.3.0's wheel part and a renderer that offers it)
- runtime/diag.js, runtime/condition.js, tools/test_diag_sleep_guard.js (Schnimo 1.1.20): taken whole from upstream 568ac70 (were 91a8036): the sleep guard lets an unavailable ignition signal expire (e9e8674, #315) and sends nothing once the head unit reports sleep or power down, even if the last ignition reading still says on (54af309, #348). No QM changes in these files.
