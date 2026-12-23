'use strict';
/**
 * qm_mem.js - the app's memory kept under the platform's limit (app.json "memoryKB"): MainApp stops an app that goes
 * over it ("shutdown requested by MainApp", then "exit code 0 rss=227MB": Schnimo 1.2.3 on an M340i, limit 192 MB).
 * Node 8 frees big buffers late, so the memory in use is mostly rubbish not collected yet. Every 5 s: over SOFT, a full
 * collection (at most every 20 s: it takes a moment); still over HARD, what can be drawn again is let go too.
 *   const m = watch({ log, limitMB, release: [fn, ...] });   m.stop()
 */
const EVERY = 5000, GAP = 20000;
let gcFn;
function collector() {
    if (gcFn !== undefined) return gcFn;
    gcFn = typeof global.gc === 'function' ? global.gc : null;
    if (!gcFn) { try { require('v8').setFlagsFromString('--expose_gc'); const f = require('vm').runInNewContext('gc'); gcFn = typeof f === 'function' ? f : null; } catch (e) { gcFn = null; } }
    return gcFn;
}
const rss = () => Math.round(process.memoryUsage().rss / 1048576);
function watch(o) {
    const log = o.log || { info() {}, warn() {} }, limit = o.limitMB || 192, soft = Math.round(limit * 0.5), hard = Math.round(limit * 0.72);
    let last = 0, top = 0, told = 0;
    const timer = setInterval(() => {
        const now = Date.now(), m = rss();
        if (m <= soft || (now >= last && now - last < GAP)) { if (m > top) top = m; return; }
        last = now;
        const gc = collector(), t0 = Date.now();
        if (m > hard) (o.release || []).forEach((f) => { try { f(); } catch (e) { /* kept */ } });
        if (gc) gc();
        const a = rss();
        // (the log: the first time, then when it reaches a new high)
        if (!told || m > told + 10) { told = m; log.info('memory: ' + m + ' MB of ' + limit + (gc ? ', ' + a + ' after collecting (' + (Date.now() - t0) + ' ms)' : ', no collector')); }
    }, EVERY);
    if (timer.unref) timer.unref();
    return { stop: () => clearInterval(timer), rss };
}
module.exports = { watch, collector };
