'use strict';
/**
 * dids.js - read numbers with UDS ReadDataByIdentifier (0x22) over kit/diag.js.
 *
 * DIDs differ between models, so each value has a list of candidates; the first
 * one that answers with a plausible number wins and is tried first next time.
 *
 *   candidate = { ecu, did: 'F40F', bytes: 1, at: 0, factor: 1, offset: -40, min, max }
 *     raw = 'bytes' big-endian bytes from 'at' (0 = first data byte after the DID),
 *     value = raw * factor + offset, outside min..max = not plausible; signed: true = raw is
 *     two's complement (e.g. a torque that can be negative)
 *     bit: k = only bit k of raw (0 or 1), before factor / offset (a status flag)
 *   or { ecu, obd: '0F', ... }: the same PID with OBD service 01 instead of 0x22 F4xx
 *     (for engine units that refuse the F4xx identifiers with NRC 31); 'at' counts from the
 *     first data byte after the PID
 *   const rd = new DidReader(diag, { ecu: 0x12 });
 *   const v = await rd.value('iat', cfg.iat);      // number or null
 *   rd.raws['18:F40F'] -> { t, ok, value, bytes, why }   (for a diagnostics view)
 *   rd.pick.iat        -> index of the candidate that answered last
 *   await rd.monitor(0x12, 0xA2) -> OBD service 06 test results (misfire counts of cylinder 1)
 *   await rd.supported(0x12, 0xA0) -> the monitor ids A1..C0 the unit has, e.g. [0xA1, 0xA2, ...]
 *   await rd.together([c1, c2, ...]) -> (Schnimo) several candidates in one request, where the unit takes that; the
 *                         value() or read() of each after it takes what came instead of asking
 */
const { hex, NRC } = require('./diag');
const MULTI_TOP = 5, GOT_MS = 2000;      // identifiers in one request at most; how long one read ahead is still new
const WAIT_MIN = 800;                    // the least an answer is waited for (_wait())
// (Schnimo) a read's own ways with the link: a busy transport is asked again soon (it used to be after 1, 2, 3 and 4 s, with
// every other reading behind it); a refusal, which can be another app's, waits a moment for the real answer
const READ_OPTS = { retryBaseMs: 150, maxRetries: 5, callTimeoutMs: 4000, pendingTimeoutMs: 3000, errWaitMs: 500, softMs: 350 };

class DidReader {
    constructor(diag, defaults) {
        this.diag = diag;
        this.ecu = defaults && defaults.ecu;
        this.raws = {};
        this.pick = {};
        this.size = {};         // a candidate's key -> how many data bytes its identifier's reply has (once it answered)
        this.got = {};          // key -> { t, uds }: read together with others, not used yet
        this.proved = {};       // key -> true: it has given a good value
        this.lost = {};         // key -> how many times in a row it came to nothing
        this.none = {};         // a value's name -> true: its last read was answered, but with nothing that is one now (out
                                // of range: lambda in a fuel cut); no failure, and no reason to try the other candidates
        this.pace = {};         // unit -> { n, ms, off, more }: how long its answers take, and how much that varies (_wait())
        this.low = {};          // candidates that don't go past the top of another's scale (value())
        this.many = {};         // unit -> { max, top, bad, ok, asked, came }: how many identifiers it takes in one request
    }

    /**
     * How long an answer is waited for. A unit answers at its own pace (the engine unit in about a quarter of a second):
     * one that takes far longer than they do was lost, and waiting out the whole four seconds held up every other reading.
     * A lost one doubles the wait for the next (a tool on the line slows the unit down), an answer ends that. (As TCP
     * reckons its own: the usual time and six times its usual spread.)
     */
    _wait(ecu, most) {
        const p = this.pace[ecu];
        return p && p.n >= 5 ? Math.min(most, Math.max(WAIT_MIN, 2.5 * p.ms, p.ms + 6 * p.off) * p.more) : most;
    }
    _paced(ecu, t0, answered) {
        const p = this.pace[ecu] || (this.pace[ecu] = { n: 0, ms: 0, off: 0, more: 1 }), d = process.hrtime(t0), ms = d[0] * 1e3 + d[1] / 1e6;
        if (!answered) { p.more = Math.min(4, p.more * 2); return; }
        const w = p.n++ ? 0.125 : 1;
        p.more = 1; p.off += (Math.abs(ms - p.ms) * (p.n > 1 ? 1 : 0.5) - p.off) * (p.n > 1 ? 0.25 : 1); p.ms += (ms - p.ms) * w;
    }

    _many(ecu) { return this.many[ecu] || (this.many[ecu] = { max: 2, top: MULTI_TOP, bad: 0, ok: 0, asked: 0, came: 0 }); }
    /** How many identifiers go in one request to this unit now (1: one at a time). */
    most(ecu) { const m = this._many(ecu == null ? this.ecu : ecu); return m.top < 2 ? 1 : m.max; }
    /** Can candidate c go into a request with others: a UDS identifier whose reply's length is known? */
    joins(c) { return !!(c && c.did && !c.obd && this.size[this.key(c)]); }
    /** Has c been read together with others just now, and not been used yet? */
    has(c) { const g = this.got[this.key(c)]; return !!g && Date.now() - g.t < GOT_MS; }

    /**
     * Several identifiers in one request (ISO 14229 lets 0x22 name more than one): the car takes about as long for four
     * values as for one. All of one unit, each read before on its own (joins()). It feels its way: two at first, one more
     * each time all of them came, up to MULTI_TOP; a refusal or an answer that doesn't add up sets the most this unit
     * takes, and one that takes no two is asked one by one as ever. Every identifier's echo and the whole length must
     * fit, else none of it is used. Returns how many came.
     */
    async together(list) {
        const ecu = list.length && list[0].ecu != null ? list[0].ecu : this.ecu, m = this._many(ecu), seen = {}, L = [];
        for (const c of list) {
            const k = this.key(c);
            if (L.length < this.most(ecu) && !seen[k] && this.joins(c) && !this.has(c) && (c.ecu == null ? this.ecu : c.ecu) === ecu) { seen[k] = 1; L.push(c); }
        }
        if (L.length < 2) return 0;
        const ids = L.map((c) => parseInt(c.did, 16)), data = [];
        ids.forEach((d) => data.push(d >> 8, d & 0xFF));
        // (a reply with the first identifier alone is another app's read of it: every app gets every frame)
        const alone = 3 + this.size[this.key(L[0])];
        const accept = (u) => (u[0] === 0x62 && u[1] === data[0] && u[2] === data[1] && u.length !== alone) || (u[0] === 0x7F && u[1] === 0x22);
        let u = null;
        m.asked++;
        const t0 = process.hrtime();
        try { u = await this.diag.physical(ecu, 0x22, data, this._wait(ecu, 1500), accept, READ_OPTS); } catch (e) { return 0; }      // (the transport's trouble, not this)
        if (u) this._paced(ecu, t0, true);
        // (one lost answer, or one refusal, which can be another app's, says little)
        const less = (n) => { if (++m.bad < n) return; m.top = L.length - 1; m.max = Math.min(m.max, m.top); m.bad = 0; };
        if (!u) { less(3); return 0; }
        if (u[0] === 0x7F) { if (u[2] === 0x13 || u[2] === 0x14 || u[2] === 0x31 || u[2] === 0x12) less(2); return 0; }     // (length, too long, range)
        const out = [];
        let at = 1;
        for (let i = 0; i < L.length; i++) {
            const n = this.size[this.key(L[i])];
            if (u[at] !== ids[i] >> 8 || u[at + 1] !== (ids[i] & 0xFF) || at + 2 + n > u.length) { at = -1; break; }
            out.push([0x62, u[at], u[at + 1]].concat(Array.prototype.slice.call(u, at + 2, at + 2 + n)));
            at += 2 + n;
        }
        if (at !== u.length) { L.forEach((c) => { delete this.size[this.key(c)]; }); less(2); return 0; }
        const t = Date.now();
        L.forEach((c, i) => { this.got[this.key(c)] = { t, uds: out[i] }; });
        m.bad = 0; m.ok++; m.came += L.length;
        if (L.length === m.max && m.max < m.top) m.max++;
        return L.length;
    }

    key(c) { return (c.ecu == null ? this.ecu : c.ecu) + ':' + DidReader.label(c); }

    /** What a candidate reads, for keys and the diagnostics views: 'F40F' or 'OBD 0F'. */
    static label(c) { return c.obd ? 'OBD ' + String(c.obd).toUpperCase() : c.did; }

    /** Read one candidate; returns the value or null (reason in raws). */
    async read(c) {
        const ecu = c.ecu == null ? this.ecu : c.ecu, obd = c.obd ? parseInt(c.obd, 16) : null, did = obd === null ? parseInt(c.did, 16) : null;
        const r = { t: Date.now(), ok: false, value: null, bytes: '', why: '' };
        this.raws[this.key(c)] = r;
        // ours: the positive reply for this DID / PID, or a refusal of the same service
        const sid = obd === null ? 0x22 : 0x01;
        const accept = (u) => (obd === null ? u[0] === 0x62 && ((u[1] << 8) | u[2]) === did : u[0] === 0x41 && u[1] === obd) || (u[0] === 0x7F && u[1] === sid);
        let uds;
        const gk = this.key(c), g = this.got[gk];
        if (g) { delete this.got[gk]; if (Date.now() - g.t < GOT_MS) uds = g.uds; }
        if (!uds) {
            const t0 = process.hrtime();
            try {
                uds = await this.diag.physical(ecu, sid, obd === null ? [did >> 8, did & 0xFF] : [obd], this._wait(ecu, c.timeoutMs || 4000), accept, c.diagOpts || READ_OPTS);
            } catch (e) { r.why = String(e.message || e); return null; }
            this._paced(ecu, t0, !!uds);
        }
        if (!uds) { r.why = 'no reply'; return null; }
        r.bytes = uds.map((x) => hex(x)).join(' ');
        if (uds[0] === 0x7F) { r.why = 'NRC ' + hex(uds[2]) + (NRC[uds[2]] ? ' ' + NRC[uds[2]] : ''); return null; }
        if (obd === null) this.size[gk] = uds.length - 3;
        const at = (obd === null ? 3 : 2) + (c.at || 0), n = c.bytes || 1;
        if (uds.length < at + n) { r.why = 'reply too short'; return null; }
        let raw = 0;
        for (let i = 0; i < n; i++) raw = raw * 256 + uds[at + i];
        if (c.signed && raw >= Math.pow(2, 8 * n - 1)) raw -= Math.pow(2, 8 * n);      // two's complement
        if (c.bit != null) raw = (raw >> c.bit) & 1;                                    // one flag of the value
        const v = raw * (c.factor == null ? 1 : c.factor) + (c.offset || 0);
        r.value = v;
        if ((c.min != null && v < c.min) || (c.max != null && v > c.max)) { r.why = 'out of range'; return null; }
        r.ok = true;
        this.proved[gk] = true;
        return v;
    }

    /** Try a value's candidates, starting with the one that worked last. */
    async value(name, list) {
        list = list || [];
        const start = this.pick[name] || 0;
        this.none[name] = false;
        for (let k = 0; k < list.length; k++) {
            const i = (start + k) % list.length;
            const v = await this.read(list[i]), key = this.key(list[i]);
            if (v !== null) { this.pick[name] = i; this.lost[key] = 0; return v; }
            // (Schnimo) one that has given good values: an answer lost, or a refusal, now and then is no reason to go through
            // the others (each of them a request, and those the unit doesn't know the longest wait of all); three in a row are
            if (k || !this.proved[key]) continue;
            if (this.raws[key].why === 'out of range') {
                // (at the very top of what this identifier can count to, "top": one further down the list may go higher)
                if (list[i].top != null && this.raws[key].value >= list[i].top) {
                    for (let j = i + 1; j < list.length; j++) {
                        const kj = this.key(list[j]);
                        if (this.low[kj]) continue;
                        const w = await this.read(list[j]);
                        if (w !== null && w >= list[i].top * 0.98) return w;
                        if (w !== null || /^NRC/.test(this.raws[kj].why)) this.low[kj] = 1;      // (refused, or no higher: not asked again)
                    }
                }
                this.none[name] = true; return null;
            }
            this.lost[key] = (this.lost[key] || 0) + 1;
            if (this.lost[key] % 3) return null;
        }
        return null;
    }

    /**
     * On-board monitor results (OBD service 06, e.g. misfire counts): the test results of one
     * monitor id (mid, e.g. 0xA2 = cylinder 1 misfire) as [{ tid, unit, value, min, max }], or
     * null (reason in raws[key]). Each record in the 0x46 reply is MID TID UaSID value(2) min(2) max(2).
     * With did: true it asks UDS 0x22 F6<mid> instead (engines that only speak UDS); its records
     * have no MID byte.
     */
    async monitor(ecu, mid, did) {
        const uds = await this.ask06(ecu, mid, did), r = this.raws[this.monitorKey(ecu, mid, did)];
        if (!uds) return null;
        const out = DidReader.records06(uds, mid, did);
        if (!out) { r.why = 'no test results'; return null; }
        r.ok = true;
        return out;
    }

    /** The test results in a positive service 06 (or 22 F6xx) reply, as monitor() returns them, or null. */
    static records06(uds, mid, did) {
        const out = [], size = did ? 8 : 9;
        for (let i = did ? 3 : 1; i + size <= uds.length; i += size) {
            const o = did ? i : i + 1;                      // skip the repeated MID in service 06 records
            if (!did && uds[i] !== mid) break;
            out.push({ tid: uds[o], unit: uds[o + 1], value: (uds[o + 2] << 8) | uds[o + 3], min: (uds[o + 4] << 8) | uds[o + 5], max: (uds[o + 6] << 8) | uds[o + 7] });
        }
        return out.length ? out : null;
    }

    /**
     * Which monitor ids the unit supports: mid 0xA0 answers with a bit map of A1..C0 (first byte,
     * top bit = A1). Returns the ids, or null.
     */
    async supported(ecu, mid, did) {
        const uds = await this.ask06(ecu, mid, did), r = this.raws[this.monitorKey(ecu, mid, did)];
        const at = did ? 3 : 2;
        if (!uds) return null;
        if (uds.length < at + 4) { r.why = 'reply too short'; return null; }
        const out = [];
        for (let i = 0; i < 32; i++) if (uds[at + (i >> 3)] & (0x80 >> (i & 7))) out.push(mid + 1 + i);
        r.ok = true;
        return out;
    }

    /** raws key of a monitor id: '18:MID A2', or '18:F6A2' for the UDS form. */
    monitorKey(ecu, mid, did) { return (ecu == null ? this.ecu : ecu) + ':' + (did ? 'F6' : 'MID ') + hex(mid); }

    /** Ask for one monitor id (service 06, or UDS 22 F6xx): the positive reply, or null (reason in raws). */
    async ask06(ecu, mid, did) {
        ecu = ecu == null ? this.ecu : ecu;
        const r = { t: Date.now(), ok: false, value: null, bytes: '', why: '' };
        this.raws[this.monitorKey(ecu, mid, did)] = r;
        const sid = did ? 0x22 : 0x06;
        const accept = (u) => (did ? u[0] === 0x62 && u[1] === 0xF6 && u[2] === mid : u[0] === 0x46 && u[1] === mid) || (u[0] === 0x7F && u[1] === sid);
        let uds;
        // (a lost answer from a unit that does answer: asked once more, as one missing spoils the whole set of cylinders)
        for (let tries = this.pace[ecu] && this.pace[ecu].n >= 5 ? 2 : 1; tries > 0 && !uds; tries--) {
            const t0 = process.hrtime();
            try { uds = await this.diag.physical(ecu, sid, did ? [0xF6, mid] : [mid], this._wait(ecu, 4000), accept, READ_OPTS); } catch (e) { r.why = String(e.message || e); return null; }
            this._paced(ecu, t0, !!uds);
        }
        if (!uds) { r.why = 'no reply'; return null; }
        r.bytes = uds.map((x) => hex(x)).join(' ');
        if (uds[0] === 0x7F) { r.why = 'NRC ' + hex(uds[2]) + (NRC[uds[2]] ? ' ' + NRC[uds[2]] : ''); return null; }
        return uds;
    }
}

module.exports = { DidReader };
