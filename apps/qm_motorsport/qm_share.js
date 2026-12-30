'use strict';
/**
 * qm_share.js - sharing the engine unit with a tool on the OBD port (an MHD or BM3 wireless adapter, a scan tool).
 *
 * The head unit asks the engine unit (DME) through the car's gateway, one request at a time, and every SOME/IP
 * call the app makes (the car's signals too) waits in one queue behind each request (kit/signals.js nativeTick).
 * With an MHD adapter logging on the OBD port the DME answers late or the gateway turns requests away: each of
 * the app's requests then waited up to 8 s for the gateway plus 1 + 2 + 3 + 4 s of retries (kit/diag.js send), the
 * whole app with it. This watches for that and, once it sees it, shares politely:
 *
 *   - reads (UDS 22 / 19, OBD) get no retry ladder and a short wait (1.5 s for the gateway, 1 s for the answer), at
 *     least 300 ms apart, and wait while a command is on its way;
 *   - commands (the flap, MHD maps, the lights) go first, with quick retries (250 ms steps) instead of 1 - 4 s;
 *   - main.js reads only what it cannot get from the car's own signals, and slower (qm_share.state().shared).
 *
 * Reading gently still left holes in the other tool's log (owner, 30 Dec: MHD logs with gaps, whole without Schnimo). So
 * once a tool is seen nothing is read at all (quiet()) for QUIET_MS, then a dozen requests tell whether it is still there;
 * and with the switch "MHD logging" (manual()) nothing until it is switched off. Quiet: no reading of any unit and none of
 * MHD's memory. What still goes: commands (and the reading back of what they did, for 3 s), the Fault codes page, the
 * one-off identity reads (22 F1xx), and the cabin light's own unit.
 *
 * Seen by the share of Schnimo's requests that go wrong, not their number (1.3.7: it asks far less often than it used
 * to, and a tool that made answers go missing was never seen): of those of the last 20 s, or the last 20 if that is
 * longer (2 minutes at most), three in ten or more, a missing or slow answer counting less than a request turned away.
 * Eight in a row missing are the engine unit asleep and start the count afresh; not counted are Schnimo's own scans,
 * its commands or two of its own requests at once. Ends when 60 s have passed and hardly any of the last ones went
 * wrong. A tool that is plugged in but asks nothing leaves no trace and can't be seen. Setting obdShare: auto (default)
 * / on (always) / off (never).
 *
 *   require('./qm_share').install(Diag, settings, log)    once, before any request
 *   require('./qm_share').state()                          { shared, events, asked, since }
 */
const FEWEST = 20, FREE = 12, WINDOW = 20000, OLDEST = 120000, SPAN = 8000, SEEN = 0.3, GONE = 0.12, ASLEEP = 8, CALM = 60000, SLOW = 1500, GAP = 300;
// How much each sign says: a missing or slow answer can be a busy head unit too
const QUIET_MS = 300000, BACK_MS = 3000, BDC = 0x40;
const WEIGHT = { 'turned away': 1, busy: 1, 'no answer': 0.7, 'slow answer': 0.5 };
const ENGINE = new Set([0x12, 0x13]);
const READS = new Set([0x01, 0x02, 0x03, 0x06, 0x07, 0x09, 0x0A, 0x19, 0x22, 0x3E]);

// Schnimo's own scan of every unit, or a command (codes cleared, a function started), keeps the gateway busy for a
// while itself: what is slow or busy then is no sign of another tool
const OWN = 15000, ALL = 0xDF;
const st = { manual: false, quietTill: 0, commandAt: 0, ownTill: 0, open: new Map(), sending: 0, asks: [], sharedSince: 0, commands: 0, lastRead: 0, settings: null, log: null };

function mode() { return st.settings ? (st.settings.get('obdShare') || 'auto') : 'auto'; }
function shared() {
    const m = mode();
    if (m === 'on') return true;
    if (m === 'off') return false;
    return !!st.sharedSince;
}
/** Nothing is read now: the switch, or a tool seen a moment ago. */
function quiet() { return st.manual || (!!st.sharedSince && mode() !== 'off' && Date.now() < st.quietTill); }
function manual(on) { st.manual = !!on; st.asks.length = 0; }
/** The owner says there is no tool (a tap on the badge). */
function free() { st.manual = false; st.sharedSince = 0; st.quietTill = 0; st.asks.length = 0; }
const TOLD = new Set([0x19, 0x03, 0x04]);              // (the Fault codes page: only when it is asked to)
const MEMORY = new Set([0x23, 0x2C, 0x31]);
function kept(target, sid, data) {
    if (!quiet() || Date.now() - st.commandAt < BACK_MS) return false;
    const s = sid & 0xFF, t = target & 0xFF;
    if (t === BDC || TOLD.has(s) || (s === 0x22 && data && data[0] === 0xF1)) return false;
    return READS.has(s) || MEMORY.has(s);
}
/** Schnimo's own requests under way: those waiting for an answer, and sends that are not part of one. */
function inFlight() { let n = st.sending; st.open.forEach((v) => { n += v; }); return n; }
const keyOf = (target, sid, data) => [target & 0xFF, sid & 0xFF].concat(Array.from(data || [])).join(' ');
/** One request answered (why null) or gone wrong: is a tool there, or gone again? */
function asked(why) {
    const now = Date.now(), A = st.asks;
    if (now < st.ownTill) return;
    A.push([now, why]);
    // (the last 20 s or 20 requests, whichever is longer; is a tool gone again: the last minute or 12 requests, however
    // long those took, as little is asked then)
    const span = st.sharedSince ? CALM : WINDOW, few = st.sharedSince ? FREE : FEWEST;
    while ((!st.sharedSince && now - A[0][0] > OLDEST) || (A.length > few && now - A[0][0] > span)) A.shift();
    // (none of the last eight answered: the engine unit has gone to sleep, which says nothing of a tool, before or after)
    if (A.length >= ASLEEP && A.slice(-ASLEEP).every((e) => e[1] === 'no answer')) { A.length = 0; if (st.sharedSince) st.quietTill = now + QUIET_MS; return; }
    if (A.length < few || mode() === 'off') return;
    const part = A.reduce((a, e) => a + (e[1] ? WEIGHT[e[1]] : 0), 0) / A.length;
    if (st.sharedSince) {
        if (now - st.sharedSince < CALM) return;
        if (part > GONE) { st.quietTill = now + QUIET_MS; A.length = 0; return; }        // (still there)
        st.sharedSince = 0;
        if (st.log) st.log.info('obd share: the engine unit is free again, reading at full speed');
    } else if (part >= SEEN && now - A[0][0] >= SPAN) {
        st.sharedSince = now;
        const n = {};
        A.forEach((e) => { if (e[1]) n[e[1]] = (n[e[1]] || 0) + 1; });
        if (st.log) st.log.warn('obd share: another tool is using the engine unit (of ' + A.length + ' requests ' + Object.keys(n).map((k) => n[k] + ' ' + k).join(', ') + '): nothing is read for ' + QUIET_MS / 60000 + ' minutes');
        st.quietTill = now + QUIET_MS; A.length = 0;
    }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function install(Diag, settings, log) {
    st.settings = settings; st.log = log;
    const P = Diag && Diag.prototype;
    if (!P || P._qmShare) return;
    P._qmShare = true;
    const send = P.send, physical = P.physical, functional = P.functional;
    if (functional) P.functional = async function (sid, data, opts) { return kept(ALL, sid, data) ? new Map() : functional.call(this, sid, data, opts); };
    P.send = async function (target, sid, data, opts) {
        const read = READS.has(sid & 0xFF), sh = shared();
        if ((sid & 0xFF) === 0x2F) st.commandAt = Date.now();
        if (read && sh) {
            // commands first; then a gap since the last read so the other tool gets its turns
            const t0 = Date.now();
            while (st.commands > 0 && Date.now() - t0 < 3000) await sleep(50);
            const wait = st.lastRead + GAP - Date.now();
            if (wait > 0) await sleep(wait);
            st.lastRead = Date.now();
            opts = Object.assign({}, opts, { maxRetries: 0, callTimeoutMs: 1500 });
        } else if (!read && sh) opts = Object.assign({ maxRetries: 8, retryBaseMs: 250 }, opts);
        if (!st.sharedSince && (!read || (target & 0xFF) === ALL)) st.ownTill = Date.now() + OWN;
        if (!read) st.commands++;
        const lone = !st.open.get(keyOf(target, sid, data));
        if (lone) st.sending++;
        try { return await send.call(this, target, sid, data, opts); } finally {
            if (!read) st.commands--;
            if (lone) st.sending--;
        }
    };
    P.physical = async function (target, sid, data, timeoutMs, accept, opts) {
        if (kept(target, sid, data)) return null;
        const read = READS.has(sid & 0xFF), t0 = Date.now();
        if (read && shared()) timeoutMs = Math.min(timeoutMs || 4000, 1000);
        const held = typeof this.parked === 'function' && this.parked();       // (the kit's sleep guard holds it: not another tool)
        const key = keyOf(target, sid, data);
        // (another of Schnimo's own under way at either end: they may have met each other)
        const b0 = this.busy || 0, met = inFlight() > 0;
        st.open.set(key, (st.open.get(key) || 0) + 1);
        let r, err = null;
        try { r = await physical.call(this, target, sid, data, timeoutMs, accept, opts); } catch (e) { err = e || new Error('failed'); } finally {
            const n = st.open.get(key) - 1;
            if (n > 0) st.open.set(key, n); else st.open.delete(key);
        }
        if (read && !held && !met && !inFlight()) {
            // (turned away for good, as reads are while sharing, it ends in an error: a sign all the same)
            const away = (this.busy || 0) > b0 || (err && /TEMPORARILY_NOT_ACCEPTED|BUSY/i.test(err.message));
            if (away) asked('turned away');
            else if (!ENGINE.has(target & 0xFF)) { /* another unit's own pace says nothing of the engine unit */ }
            else if (err) { if (/time/i.test(err.message)) asked('no answer'); }
            else asked(!r || !r.length ? 'no answer' : r[0] === 0x7F && r[2] === 0x21 ? 'busy' : Date.now() - t0 > SLOW ? 'slow answer' : null);
        }
        if (err) throw err;
        return r;
    };
}

function state() { return { shared: shared(), events: st.asks.filter((e) => e[1]).length, asked: st.asks.length, since: st.sharedSince, mode: mode(), quiet: quiet(), manual: st.manual }; }

module.exports = { install, state, quiet, manual, free, _st: st };
