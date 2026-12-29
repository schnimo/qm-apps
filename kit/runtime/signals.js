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

/*
 * (Schnimo) The timed reads (watch()'s opts.pollMs), on one clock for all of an app's watches. Every field used to be asked
 * for at its interface's one pace, whether the last answer had come or not: where the head unit needed longer for them than
 * they took to be asked, the line only grew, every answer came after its reader had given up, and the values stood still
 * for as long as that lasted. Now a field is asked for again when its answer is there; one overdue, and so perhaps lost
 * (by the usual time an answer takes, which grows with the line), once or twice more meanwhile; and never one that has just
 * sent its value by itself. Each has a pace of its own that can change as the app goes: quick while it shows, slow while
 * nobody looks. The paces share one grid, so that the app wakes for all of them together, the slower ones taking turns on it.
 */
const mono = () => { const t = process.hrtime(); return t[0] * 1e3 + t[1] / 1e6; };
const READ_MS = 3000, MIN_POLL_MS = 50, QUIET_MS = 5000, DEAD_MS = 10000, DEAD_POLL_MS = 2000, OVERDUE_MS = 250, MAX_OUT = 3;
const polls = new Set();
/** The reads so far: answered, the ms they took together, the longest, and those never answered. */
const reads = { n: 0, ms: 0, max: 0, lost: 0 };
let usual = 0;                  // how long an answer takes, lately
let clock = null, grid = 125, least = Infinity, fieldNo = 0;
function round() {
    clock = null;
    const now = mono();
    let next = 1000;
    least = Infinity;
    polls.forEach((ask) => { try { next = Math.min(next, ask(now)); } catch (e) { /* that watch's own trouble: the others go on */ } });
    grid = least < Infinity ? least : 125;
    startClock(next);
}
/** Something changed: the paces are asked for again now, not at the next round. */
function soon() { if (clock) { clearTimeout(clock); clock = null; startClock(0); } }
/**
 * (Schnimo) The timed reads of every watch held back, e.g. while the car is locked and left: fn(field) -> 0 (as asked),
 * the ms there must be at least between two reads, or Infinity (none). What the car sends by itself still arrives.
 * The idea is upstream's (cauliflowermossgrape/idrive7-apps a77aa4e, MIT); there, all or nothing.
 */
let hold = null;
const holdPolls = (fn) => { hold = fn; };
function startClock(ms) { if (!clock && polls.size) clock = setTimeout(round, Math.max(5, Math.ceil(ms + 0.5))); }

const watched = new Map();      // interface -> this app's watches on it
/** How many watches this app has on an interface now. */
const watching = (iface) => watched.get(iface) || 0;

/**
 * Build a proxy and subscribe to fields. handlers = { fieldName: fn(value) }.
 * Also does an initial getValue() for fields that have a getter, so values
 * show up without waiting for the next change.
 * opts.pollMs: also re-read those fields that often while the provider is available - for
 * fields a car may not notify (BMW's x_call only ever reads TPMS, it never subscribes).
 * (Schnimo) Or a function, (field) => ms, asked each time round (0: not now). opts.onQuiet(field): a field that has been
 * answering gives nothing any more (for QUIET_MS, with reads unanswered or its service gone): what it last said is old.
 * (Schnimo) A set-up or a subscription that fails is tried again after AGAIN_MS (the head unit's services come up one
 * after another, and a signal lost at the start used to stay away until the app was started again).
 */
const AGAIN_MS = [10000, 20000, 40000, 80000, 160000, 300000, 300000];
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
        const fields = Object.keys(handlers || {}), what = iface.split('.').pop();
        // the fields that have a getter: when each last said something (told: by itself), its reads still out [number, when]
        // and when the last one went, how many came to nothing in a row
        const F = fields.filter((f) => cfg.fields && cfg.fields[f] && cfg.fields[f].getter)
            .map((f) => ({ f, no: fieldNo++, slot: null, ms: 0, at: 0, told: 0, born: mono(), out: [], since: 0, miss: 0, heard: false, quiet: false }));
        const said = (q) => { q.at = mono(); q.miss = 0; q.quiet = false; };
        let no = 0;
        const read = (q) => {
            if (down) return;
            const id = ++no, t = q.since = mono(), r = [id, t];
            q.out.push(r);
            const end = (ok, v) => {
                const i = q.out.indexOf(r);
                if (i < 0) return;                        // (given up meanwhile)
                q.out.splice(i, 1);
                if (!ok) { q.miss++; return; }
                const ms = mono() - t;
                usual += (ms - usual) * 0.1;
                reads.n++; reads.ms += ms; if (ms > reads.max) reads.max = ms;
                // (those sent before this one: lost, or no longer news)
                const n = q.out.length;
                q.out = q.out.filter((x) => x[0] > id); reads.lost += n - q.out.length;
                said(q); q.heard = true;
                handlers[q.f](v);
            };
            let g;
            try { g = Promise.resolve(p.getValue(q.f, READ_MS)); } catch (e) { g = Promise.reject(e); }
            g.then((v) => end(true, v), () => end(false)).catch(() => {});
        };
        const fetchAll = () => F.forEach((q) => { if (!q.out.length) read(q); });
        let askedAt = 0;
        /** What is due now is read; returns the ms until the next is. */
        const ask = (now) => {
            // (away: the word that the service is back can get lost, and its values would stand still until the app is started again)
            if (!res.available && p.isAvailable && now - askedAt >= 2000) {
                askedAt = now;
                if (p.isAvailable()) { res.available = true; setImmediate(fetchAll); }
            }
            const due = [], late = Math.min(READ_MS, Math.max(OVERDUE_MS, 4 * usual));
            let next = 1000;
            F.forEach((q) => {
                const pace = typeof opts.pollMs === 'function' ? opts.pollMs(q.f) : opts.pollMs, held = pace > 0 && hold ? hold(q.f) : 0;
                const want = held === Infinity ? 0 : Math.max(pace, held);
                if (!(want > 0) || (!res.available && !q.heard)) { q.slot = null; return; }       // (not now; not on this car, or not yet)
                // (one that gives nothing, a getter this car doesn't have or a service in trouble: asked now and then)
                const dead = q.miss > 5 && now - (q.at || q.born) > DEAD_MS;
                const ms = Math.max(MIN_POLL_MS, want, dead ? DEAD_POLL_MS : 0), x = now + q.no * grid, slot = Math.floor(x / ms);
                least = Math.min(least, ms); next = Math.min(next, (slot + 1) * ms - x);
                // (neither an answer nor an error, long past the read's own limit: the binding lost it)
                while (q.out.length && now - q.out[0][1] > READ_MS + OVER_MS) { q.out.shift(); q.miss++; reads.lost++; }
                if (slot === q.slot && ms === q.ms) return;
                q.slot = slot; q.ms = ms;
                if (q.heard && !q.quiet && now - q.at > Math.max(QUIET_MS, 3 * ms) && (q.miss > 1 || !res.available)) {
                    q.quiet = true;
                    if (log) log.warn('signals ' + what + '.' + q.f + ': nothing for ' + Math.round((now - q.at) / 1000) + ' s' + (res.available ? '' : ', its service is gone'));
                    if (opts.onQuiet) opts.onQuiet(q.f);
                }
                const free = !q.out.length || (q.out.length < MAX_OUT && now - q.since >= late);
                if (res.available && free && now - Math.max(q.told, q.since) >= ms * 0.6) due.push(q);
            });
            if (due.length) setImmediate(() => due.forEach(read));
            return next;
        };
        // (the timed reads stopped too: they went on asking a proxy that was shut down)
        res.shutdown = () => { down = true; uncount(); clearTimeout(retry); polls.delete(ask); return Promise.resolve().then(() => p.shutdown && p.shutdown()).catch(() => {}); };
        await nativeTick(() => {
            try { return p.subscribeToAvailability((a) => { res.available = !!a; if (a) setImmediate(fetchAll); else askedAt = mono(); }); } catch (e) { return null; /* older binding */ }
        });
        const join = async (list, n) => {
            const missed = [];
            for (const f of list) {
                if (down) return;
                try {
                    const q = F.find((x) => x.f === f);
                    await nativeTick(() => p.subscribe({ name: f, onReceive: (v) => { if (q) { said(q); q.told = q.at; } try { handlers[f](v); } catch (e) { if (log) log.warn(iface + '.' + f + ': ' + e); } } }));
                } catch (e) {
                    missed.push(f);
                    if (log) log.warn('subscribe ' + iface + '.' + f + ': ' + e);
                }
            }
            if (missed.length && n < AGAIN_MS.length) later(n, (m) => join(missed, m));
        };
        await join(fields, 0);
        if (p.isAvailable && p.isAvailable()) { res.available = true; fetchAll(); }
        if (opts && opts.pollMs && !down && F.length) { polls.add(ask); startClock(0); }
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

module.exports = { watch, watching, proxy, call, set, on, onAvailable, loadConfig, hasNative: () => !!someip, stuck: () => stuck, reads: () => reads, soon, holdPolls };
