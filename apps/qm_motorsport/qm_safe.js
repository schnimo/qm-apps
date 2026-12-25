'use strict';
/**
 * qm_safe.js - nothing that goes wrong in a timer ends Schnimo.
 *
 * The kit ends the app on an uncaught throw (kit/mgu.js: uncaughtException -> exit). On iDrive 8 the car's app
 * manager (MainApp) counts every such end, and three in a row make it uninstall the app and delete its data (the
 * Store's crash-wipe guard saves only the first of those wipes). Car data, settings changes, taps, the knob and the
 * draw loop are already caught by the kit; timers were not: a throw in any setInterval / setTimeout / setImmediate
 * callback (Schnimo's or the kit's) went straight to uncaughtException. install() wraps those three, so such a throw is
 * logged (the same message at most once a minute) and the timer goes on. A promise a callback returns is caught too.
 *
 * And the clock: the head unit sets its own while the app runs (after a start, from the car's or the satellites' time).
 * Set back an hour, everything timed with Date.now() waited for that hour: the screen stood still, the cluster nearly so.
 * install() makes Date.now() go forward only: set back, it goes on from where it was (set ahead, it follows). The time of
 * day is new Date(), which stays the head unit's.
 * Node 8: no spread, no optional chaining.
 *
 *   require('./qm_safe').install()       first thing in main.js, before the kit is loaded
 *   require('./qm_safe').setLog(log)     once the app's log is there (until then: stderr)
 *   require('./qm_safe').guard(where, fn) the same guard for any other callback
 *   require('./qm_safe').longest         { ms, what }: the timer callback that took longest since someone set ms to 0
 *                                        (qm_health.js)
 */
let log = null, installed = false, caught = 0;
const seen = {};
let seenN = 0;

function report(where, e) {
    caught++;
    const msg = String((e && e.stack) || e).split('\n').slice(0, 4).map((s) => s.trim()).join(' | ');
    const key = where + ' ' + msg.slice(0, 240), now = Date.now();
    if (seen[key] && now - seen[key] < 60000) return;
    if (!seen[key] && ++seenN > 200) { Object.keys(seen).forEach((k) => { delete seen[k]; }); seenN = 1; }
    seen[key] = now;
    const line = 'caught in ' + where + ', Schnimo goes on: ' + msg;
    try { if (log) log.error(line); else console.error(line); } catch (e2) { /* nothing to log with */ }
}

function guard(where, fn) {
    if (typeof fn !== 'function') return fn;
    return function () {
        try {
            const r = fn.apply(this, arguments);
            if (r && typeof r.then === 'function' && typeof r.catch === 'function') r.catch((e) => report(where, e));
            return r;
        } catch (e) {
            report(where, e);
            return undefined;
        }
    };
}

const longest = { ms: 0, what: '' };
/** What a callback is, for the log: its name, else the start of its code. */
const nameOf = (fn) => { try { return fn.name || String(fn).replace(/\s+/g, ' ').replace(/^(async )?(function )?\(?[\w, ]*\)? ?(=> ?)?[{(]? ?/, '').slice(0, 48); } catch (e) { return '?'; } };
function timedGuard(where, fn) {
    const g = guard(where, fn);
    return function () {
        const t = process.hrtime();
        try { return g.apply(this, arguments); } finally {
            const d = process.hrtime(t), ms = d[0] * 1e3 + d[1] / 1e6;
            if (ms > longest.ms) { longest.ms = ms; longest.what = ms > 60 ? nameOf(fn) : ''; }
        }
    };
}

function forwardClock() {
    const real = Date.now;
    let last = real.call(Date), off = 0;
    Date.now = function now() {
        const r = real.call(Date);
        if (r < last) {
            off += last - r;
            if (last - r > 1000) { try { if (log) log.info('the head unit set its clock back by ' + Math.round((last - r) / 1000) + ' s: Schnimo goes on as before'); } catch (e) { /* nothing to log with */ } }
        }
        last = r;
        return r + off;
    };
}
function install() {
    if (installed) return;
    installed = true;
    forwardClock();
    let custom = null;
    try { custom = require('util').promisify.custom; } catch (e) { /* older Node */ }
    ['setInterval', 'setTimeout', 'setImmediate'].forEach((name) => {
        const orig = global[name];
        if (typeof orig !== 'function') return;
        const wrapped = function (fn) {
            const args = Array.prototype.slice.call(arguments);
            if (typeof fn === 'function') args[0] = timedGuard(name, fn);
            return orig.apply(this, args);
        };
        if (custom && orig[custom]) wrapped[custom] = orig[custom];      // util.promisify(setTimeout) as before
        global[name] = wrapped;
    });
}

module.exports = {
    install,
    guard,
    longest,
    setLog(l) { log = l || null; },
    caught() { return caught; },
};
