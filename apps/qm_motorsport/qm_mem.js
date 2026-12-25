'use strict';
/**
 * qm_mem.js - the app's memory kept under the platform's limit (app.json "memoryKB"): MainApp stops an app that goes
 * over it ("shutdown requested by MainApp", then "exit code 0 rss=227MB": Schnimo 1.2.3 on an M340i, limit 192 MB).
 * Node 8 frees big buffers late, so the memory in use is mostly rubbish not collected yet. Every 5 s: over SOFT, a full
 * collection (at most every 20 s: it takes a moment); still over HARD after it, what can be drawn again is let go too.
 * One that brings little (Node 8 keeps memory it once had) is not repeated for a while: collecting and drawing the
 * pictures again every 20 s is felt as stutter on every page. Only new growth, or over HARD also RETRY, brings the next
 * one; and it waits for a quiet moment (o.quiet() says: no pull running), at most HOLD.
 * And once the app's screen has been hidden for HIDDEN (o.shown() says; the cluster and the HUD go on), o.hidden's
 * functions let its big pictures go, then a collection; o.back() runs when the screen is seen again.
 *   const m = watch({ log, limitMB, release: [fn, ...], shown, hidden: [fn, ...], back, quiet });   m.stop()
 *   m.now(why)   let go of what can be made again and collect now (the head unit's memory is short), at most every 60 s
 */
const EVERY = 5000, GAP = 20000, HIDDEN = 60000, RETRY = 120000, GROWN = 12, HOLD = 30000;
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
    let floor = 0, freed = 0, last = 0, top = 0, told = 0, seen = Date.now(), gone = false, due = 0, asked = -1e9;
    const run = (l) => (l || []).forEach((f) => { try { f(); } catch (e) { log.warn('memory: ' + (e && e.message)); } });
    const timer = setInterval(() => {
        const now = Date.now(), m = rss();
        if (o.shown) {
            if (o.shown() || now < seen) { seen = now; if (gone) { gone = false; if (o.back) o.back(); } } else if (!gone && now - seen >= HIDDEN) {
                gone = true; last = now;
                run(o.hidden);
                const c = collector(); if (c) c();
                log.info('memory: screen hidden, pictures let go: ' + m + ' -> ' + rss() + ' MB');
                return;
            }
        }
        if (m <= soft || (now >= last && (now - last < GAP || ((now - last < RETRY || m <= hard) && m < floor + GROWN)))) { if (m > top) top = m; due = 0; return; }
        if (!due || now < due) due = now;
        if (o.quiet && !o.quiet() && now - due < HOLD) return;
        last = now; due = 0;
        const gc = collector(), t0 = Date.now();
        if (gc) gc();
        let a = rss();
        const m1 = a;
        // (the pictures: again only after growth, when letting them go did not help the last time)
        if (a > hard && (!freed || a > freed + GROWN)) { run(o.release); if (gc) gc(); a = rss(); freed = a > m1 - 8 ? a : 0; }
        floor = a;
        // (the log: the first time, then when it reaches a new high)
        if (!told || m > told + 10) { told = m; log.info('memory: ' + m + ' MB of ' + limit + (gc ? ', ' + a + ' after collecting (' + (Date.now() - t0) + ' ms)' : ', no collector')); }
    }, EVERY);
    if (timer.unref) timer.unref();
    const now = (why) => {
        const t = process.uptime();
        if (t - asked < 60) return;
        asked = t;
        const m = rss(), gc = collector();
        run(gone ? o.hidden : o.release);
        if (gc) gc();
        floor = rss(); last = Date.now();
        log.info('memory: let go (' + why + '): ' + m + ' -> ' + floor + ' MB');
    };
    return { stop: () => clearInterval(timer), rss, now };
}
module.exports = { watch, collector };
