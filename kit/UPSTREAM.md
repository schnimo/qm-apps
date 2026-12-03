# Vendored MGU App Kit

Copy of `kit/` from https://github.com/cauliflowermossgrape/idrive7-apps (MIT, see LICENSE here) at commit `4cc115c941c9ae4a844d71162155b63729c057b9`, 115 files.
Re-sync with tools/sync_kit.py, then re-apply QM's local changes (3-way merge against the previous upstream commit):

- runtime/display.js: touch-target marks (slant, glow, self, touch; 'touch' targets left out of the controller ring)
- runtime/record.js: target(x, y, w, h, run, key, r, slant, mark)
- runtime/mgu.js: loop(stateName, fps, fn, opts) with opts.gpuFps
