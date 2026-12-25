'use strict';
/**
 * signals.js - read live vehicle signals over SOME/IP.
 *
 * Interface configs come from the app's own oap_<uid>/someipInterfaces/,
 * which the installer generates from the app's manifest.json with BMW's own
 * generator (kit/tools/oapgen) against the unit's master catalog
 * /etc/oap/someip/someip-interfaces.json - exactly what MainApp does when it
 * installs an app. So any interface/field listed in app.json "signals" is
 * reachable, not just the trimmed MainApp subset.
 *
 *   const sub = await signals.watch('de.bmw.infotainment.vehicle.CDS', '1', {
 *       statusEngineSpeed2: (v) => rpm = v.actualValueRPMEngineCrankshaft,
 *   });
 *   sub.available  // true once the provider (the car) answers
 */
const fs = require('fs');
const path = require('path');

let someip = null;
try { someip = require('someip'); } catch (e) { /* host preview / not installed */ }

const APP_ROOT = path.resolve(__dirname, '..', '..', '..');
const DIRS = [path.join(APP_ROOT, 'someipInterfaces'), path.join(__dirname, '..', '..', 'someipdefs')];

// The native binding deadlocks (main thread stuck on a futex) when buildProxy/
// init run inline inside the app's promise chains next to the SDK's own SOME/IP
// traffic. The SDK always calls them from a fresh setImmediate tick, one at a
// time - do the same.
// Two queues, still one call at a time: method calls and the set-up of a proxy for them (proxy, on, onAvailable:
// the diagnostic link) go before the watch() set-ups waiting. An app that watches ten interfaces queues ~40 of
// those at start, and every UDS request used to wait behind all of them. After URGENT_RUN urgent calls in a row a
// set-up waiting goes next: an app with several UDS readers going at once (Live Data's engine page, Redline's
// knock, gearbox and 12 V) can keep the urgent lane busy without a break, and its signals (rpm, gear) would start
// late or never.
const lanes = [[], []];         // [urgent, set-up]
const URGENT_RUN = 4;
let running = false, urgentRun = 0;
/*
 * (Schnimo) A call the binding never answers, neither way (a service restarted under it), used to hold the queue for good:
 * every reading over the diagnostic link stood still until the app was started again. Each has its own time limit, which
 * the binding keeps; one that is over it by a good margin is given up here, and the next goes.
 */
const SETUP_MS = 20000, OVER_MS = 2000;
let stuck = 0;
function pump() {
    if (running) return;
    const setup = lanes[1].length > 0 && (!lanes[0].length || urgentRun >= URGENT_RUN);
    const job = setup ? lanes[1].shift() : lanes[0].shift();
    if (!job) return;
    urgentRun = setup ? 0 : urgentRun + 1;
    running = true;
    let over = false;
    const next = () => { if (over) return; over = true; clearTimeout(limit); running = false; pump(); };
    const limit = setTimeout(() => { stuck++; job.reject(new Error('no answer from the head unit\'s service (given up)')); next(); }, job.ms);
    setImmediate(() => {
        let p;
        try { p = Promise.resolve(job.fn()); } catch (e) { p = Promise.reject(e); }
        p.then(job.resolve, job.reject).then(next);
    });
}
function nativeTick(fn, urgent, ms) {
    return new Promise((resolve, reject) => { lanes[urgent ? 0 : 1].push({ fn, resolve, reject, ms: ms || SETUP_MS }); pump(); });
}

function loadConfig(iface) {
    const f = iface.replace(/\./g, '_') + '.json';
    for (const d of DIRS) {
        try { return JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')); } catch (e) { /* next */ }
    }
    throw new Error('no SOME/IP config for ' + iface + ' (add it to app.json "signals")');
}

const watched = new Map();      // interface -> this app's watches on it
/** How many watches this app has on an interface now. */
const watching = (iface) => watched.get(iface) || 0;

/**
 * Build a proxy and subscribe to fields. handlers = { fieldName: fn(value) }.
 * Also does an initial getValue() for fields that have a getter, so values
 * show up without waiting for the next change.
 * opts.pollMs: also re-read those fields that often while the provider is available - for
 * fields a car may not notify (BMW's x_call only ever reads TPMS, it never subscribes).
 * (Schnimo) A set-up or a subscription that fails is tried again after AGAIN_MS (the head unit's services come up one
 * after another, and a signal lost at the start used to stay away until the app was started again).
 */
const AGAIN_MS = [10000, 20000, 40000, 80000];
async function watch(iface, instance, handlers, log, opts) {
    const res = { iface, available: false, proxy: null, error: null, shutdown: () => Promise.resolve() };
    if (!someip) { res.error = 'someip native module not available'; return res; }
    // counted from the call on (a watch still being set up counts), until it is shut down or fails
    let counted = true;
    const uncount = () => { if (counted) { counted = false; watched.set(iface, watched.get(iface) - 1); } };
    watched.set(iface, (watched.get(iface) || 0) + 1);
    let down = false, retry = null, cfg = null;
    res.shutdown = () => { down = true; uncount(); clearTimeout(retry); return Promise.resolve(); };
    const later = (n, fn) => { retry = setTimeout(() => { if (!down) fn(n + 1).catch(() => {}); }, AGAIN_MS[n]); if (retry.unref) retry.unref(); };
    const setUp = async (tries) => { try {
        const p = await nativeTick(() => someip.buildProxy(cfg, String(instance)).then((px) => px.init().then(() => px)));
        res.proxy = p; res.error = null;
        if (tries && log) log.info('signals ' + iface + ': set up at the ' + (tries + 1) + '. try');
        let poll = null;
        // (the poll stopped too: it went on asking a proxy that was shut down)
        res.shutdown = () => { down = true; uncount(); clearTimeout(retry); if (poll) { clearInterval(poll); poll = null; } return Promise.resolve().then(() => p.shutdown && p.shutdown()).catch(() => {}); };
        const fields = Object.keys(handlers || {});
        const fetchAll = () => fields.forEach((f) => {
            if (cfg.fields && cfg.fields[f] && cfg.fields[f].getter) {
                p.getValue(f, 3000).then((v) => handlers[f](v)).catch(() => {});
            }
        });
        await nativeTick(() => {
            try { return p.subscribeToAvailability((a) => { res.available = !!a; if (a) setImmediate(fetchAll); }); } catch (e) { return null; /* older binding */ }
        });
        const join = async (list, n) => {
            const missed = [];
            for (const f of list) {
                if (down) return;
                try {
                    await nativeTick(() => p.subscribe({ name: f, onReceive: (v) => { try { handlers[f](v); } catch (e) { if (log) log.warn(iface + '.' + f + ': ' + e); } } }));
                } catch (e) {
                    missed.push(f);
                    if (log) log.warn('subscribe ' + iface + '.' + f + ': ' + e);
                }
            }
            if (missed.length && n < AGAIN_MS.length) later(n, (m) => join(missed, m));
        };
        await join(fields, 0);
        if (p.isAvailable && p.isAvailable()) { res.available = true; fetchAll(); }
        if (opts && opts.pollMs && !down) poll = setInterval(() => { if (res.available) setImmediate(fetchAll); }, opts.pollMs);
    } catch (e) {
        res.error = String(e);
        if (log) log.warn('signals ' + iface + ': ' + e);
        if (!down && tries < AGAIN_MS.length) later(tries, setUp); else uncount();
    } };
    try { cfg = loadConfig(iface); } catch (e) {
        uncount();
        res.error = String(e);
        if (log) log.warn('signals ' + iface + ': ' + e);
        return res;
    }
    await setUp(0);
    return res;
}

/** Call a method on an interface instance (e.g. UDS over InternalTasu). */
async function proxy(iface, instance) {
    if (!someip) throw new Error('someip native module not available');
    const cfg = loadConfig(iface);
    return nativeTick(() => someip.buildProxy(cfg, String(instance)).then((p) => p.init().then(() => p)), true);
}

/** Call a method on a proxy from proxy(); params = the method's argument struct. */
function call(p, method, params, timeoutMs) {
    return nativeTick(() => p.callMethod(method, params || {}, timeoutMs || 5000), true, (timeoutMs || 5000) + OVER_MS);
}

/**
 * Write a field that has a setter (e.g. ConditionBasedServicesLegacy.cBSReset) on a proxy from
 * proxy() or watch().proxy, as BMW's SDK does (_someIpProxy.setValue). value = the field's struct;
 * resolves when the provider took it. Needs "w" in the field's app.json flags, or the installer
 * leaves the setter out of the app's interface config.
 */
function set(p, field, value, timeoutMs) {
    return nativeTick(() => p.setValue(field, value, timeoutMs || 5000), false, (timeoutMs || 5000) + OVER_MS);
}

/** Subscribe to a broadcast/event or field on a proxy from proxy(). */
function on(p, name, fn, log) {
    return nativeTick(() => p.subscribe({ name, onReceive: (v) => { try { fn(v); } catch (e) { if (log) log.warn(name + ': ' + e); } } }), true);
}

/** Availability of a proxy's provider; fn(bool) on every change. */
function onAvailable(p, fn) {
    return nativeTick(() => { try { return p.subscribeToAvailability((a) => fn(!!a)); } catch (e) { return null; } }, true)
        .then(() => { if (p.isAvailable && p.isAvailable()) fn(true); });
}

module.exports = { watch, watching, proxy, call, set, on, onAvailable, loadConfig, hasNative: () => !!someip, stuck: () => stuck };
