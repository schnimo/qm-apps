'use strict';
/**
 * qm_mhdfind.js - finds where an MHD tune keeps the ReFlex port injection's values in the engine unit's memory.
 *
 * A ReFlex sends its port injection duty, ethanol, auxiliary outputs' duty (a second fuel pump) and injector errors to
 * the engine unit over CAN, and MHD logs them, but where they lie in memory is not published. Schnimo knows two of MHD's
 * own values there (mhd.js: the flap and the map); this reads the memory around them (AREA, reads only, 23 24 <address>
 * <length>; qm_guard.js lets exactly this area through) on a drive and notes which bytes stay still off boost and move
 * with it. The addresses are for DME software 5C64 / 5D55 (mhd.js asks first), so nothing is read on any other.
 *
 *   const f = new Finder({ log, dir, link: () => link })   f.start()
 *   f.due(now) -> true when a sweep is wanted;   await f.sweep(() => ({ rpm, boost, throttle, speed, lpfp, ethanol }))
 *   f.view() -> { on, state, off, load, needOff, needLoad, file }
 * Done: the likely bytes go to the log (the QR photos) and every kept sweep to <dir>/<stamp>-mhd.csv (Export to USB).
 */
const fs = require('fs'), path = require('path');
const { mhdMemory } = require('./mhd');
const DME = 0x12, AREA = { from: 0xB0005F00, len: 0x400 }, PIECE = 0x40;
const EVERY = 1500, NEED_OFF = 6, NEED_LOAD = 8, LOAD_BAR = 0.6, PER_STEP = 3, MAX_MS = 30 * 60000;
const num = (v) => typeof v === 'number' && isFinite(v);
const two = (n) => ('0' + n).slice(-2);

/** The engine unit's program and calibration numbers (22 F1 01) to the log: which software it is, for one not known yet. */
async function logSoftware(link, log) {
    const r = await link.diag.physical(DME, 0x22, [0xF1, 0x01], 1500, (u) => u[0] === 0x62 && u[1] === 0xF1 && u[2] === 0x01), out = [];
    if (!r) return;
    for (let i = 20; i + 8 <= r.length; i += 8) if (r[i] === 0x08 || r[i] === 0x0D) out.push(Buffer.from(r.slice(i, i + 8)).toString('hex').toUpperCase());
    log.info('engine software: ' + (out.join(' ') || 'none listed'));
}

class Finder {
    constructor(o) { this.o = o; this.log = o.log; this.reset(); }
    reset() { this.on = false; this.state = 'off'; this.rows = []; this.per = {}; this.last = 0; this.off = 0; this.load = 0; this.bad = {}; this.file = null; this.t0 = 0; this.miss = 0; }
    start() { this.reset(); this.on = true; this.state = 'waiting'; this.t0 = Date.now(); this.log.info('MHD finder: on'); }
    stop() { if (this.on) { this.on = false; this.state = 'off'; } }
    due(now) { return this.on && now - this.last >= EVERY; }

    async sweep(car) {
        this.last = Date.now();
        const link = this.o.link();
        if (!link || !link.available) return;
        const mm = mhdMemory(link);
        // in mhd.js's own queue: a 63 reply does not say which address it is for
        const p = mm._queue.then(() => this._sweep(link, mm, car));
        mm._queue = p.catch(() => {});
        await p;
    }

    async _sweep(link, mm, car) {
        const known = await mm._knownRom();
        if (known === false) { this.on = false; this.state = 'software'; this.log.info('MHD finder: this engine software is not one of the two known, nothing read'); await logSoftware(link, this.log); return; }
        if (known !== true) return;                 // (no answer yet)
        const a = car(), buf = Buffer.alloc(AREA.len);
        for (let at = 0; at < AREA.len; at += PIECE) {
            if (this.bad[at]) continue;
            const ad = AREA.from + at;
            const r = await link.diag.physical(DME, 0x23, [0x24, ad >>> 24, (ad >>> 16) & 0xFF, (ad >>> 8) & 0xFF, ad & 0xFF, 0x00, PIECE], 800,
                (u) => (u[0] === 0x63 && u.length === PIECE + 1) || (u[0] === 0x7F && u[1] === 0x23));
            if (!r) { if (++this.miss >= 20) { this.on = false; this.state = 'silent'; this.log.warn('MHD finder: no answer, stopped'); } return; }
            this.miss = 0;
            if (r[0] === 0x7F) {
                if (r[2] === 0x21 || r[2] === 0x22) return;      // busy just now
                this.bad[at] = true; this.log.info('MHD finder: ' + ad.toString(16) + ' refused (' + r[2].toString(16) + ')');
                continue;
            }
            Buffer.from(r.slice(1)).copy(buf, at);
        }
        if (Object.keys(this.bad).length * PIECE >= AREA.len) { this.on = false; this.state = 'refused'; return; }
        this.take(a, car(), buf, Date.now());
    }

    /** One sweep, with the car's values at its start (a) and end (b). */
    take(a, b, buf, now) {
        if (!num(a.boost) || !num(b.boost) || !num(a.rpm) || a.rpm < 500) { this.state = 'engine'; return; }
        this.state = 'running';
        if (Math.abs(a.boost - b.boost) > 0.35) return;          // (moved too much meanwhile to say which boost it belongs to)
        const boost = (a.boost + b.boost) / 2, step = Math.round(boost * 10), n = this.per[step] || 0;
        const kind = boost < 0.05 ? 'off' : boost >= LOAD_BAR ? 'load' : 'mid';
        if (n < PER_STEP) {
            this.per[step] = n + 1;
            this.rows.push({ t: now - this.t0, kind, boost, rpm: a.rpm, throttle: a.throttle, speed: a.speed, lpfp: a.lpfp, ethanol: a.ethanol, d: buf });
            if (kind === 'off') this.off++; else if (kind === 'load') this.load++;
        }
        if ((this.off >= NEED_OFF && this.load >= NEED_LOAD) || now - this.t0 > MAX_MS) this.finish();
    }

    /** Bytes still off boost and different on it: [{ at, off, lo, hi, r }], the ones that follow boost best first. */
    candidates() {
        const off = this.rows.filter((r) => r.kind === 'off'), load = this.rows.filter((r) => r.kind === 'load'), out = [];
        if (off.length < 2 || load.length < 2) return out;
        const X = this.rows.map((r) => r.boost), mx = X.reduce((p, v) => p + v, 0) / X.length;
        for (let i = 0; i < AREA.len; i++) {
            const o = off.map((r) => r.d[i]), l = load.map((r) => r.d[i]);
            const o0 = Math.min.apply(null, o), o1 = Math.max.apply(null, o), l0 = Math.min.apply(null, l), l1 = Math.max.apply(null, l);
            if (o1 - o0 > 1 || (l0 >= o0 && l1 <= o1)) continue;
            const small = l1 - o1 < 2 && o0 - l0 < 2;        // (a switch, 0 to 1: a pump's relay; only one that goes with boost)
            const Y = this.rows.map((r) => r.d[i]), my = Y.reduce((p, v) => p + v, 0) / Y.length;
            let xy = 0, xx = 0, yy = 0;
            for (let k = 0; k < X.length; k++) { const p = X[k] - mx, q = Y[k] - my; xy += p * q; xx += p * p; yy += q * q; }
            const cor = xx && yy ? xy / Math.sqrt(xx * yy) : 0;
            if (small && (o1 !== o0 || Math.abs(cor) < 0.45)) continue;
            out.push({ at: AREA.from + i, off: o0, lo: l0, hi: l1, r: cor });
        }
        return out.sort((p, q) => Math.abs(q.r) - Math.abs(p.r));
    }

    finish() {
        this.on = false; this.state = 'done';
        const c = this.candidates(), hx = (n) => (n >>> 0).toString(16);
        const rows = (r, name) => { for (let i = 0; i < AREA.len; i += 32) { const s = r.d.slice(i, i + 32); if (s.some((b) => b)) this.log.info('MHD ' + name + ' ' + hx(AREA.from + i).slice(4) + ' ' + s.toString('hex')); } };
        const off = this.rows.filter((r) => r.kind === 'off')[0], top = this.rows.slice().sort((p, q) => q.boost - p.boost)[0];
        if (off) rows(off, 'off');
        if (top && top.kind === 'load') rows(top, 'load');
        this.log.info('MHD finder: ' + this.off + ' off boost, ' + this.load + ' on boost, ' + c.length + ' bytes move with it' + (top ? ', top ' + top.boost.toFixed(2) + ' bar at ' + Math.round(top.rpm) : ''));
        for (let i = 0; i < Math.min(48, c.length); i += 6) this.log.info('MHD move ' + c.slice(i, i + 6).map((q) => hx(q.at).slice(4) + ' ' + q.off + '>' + q.lo + '-' + q.hi + ' r' + q.r.toFixed(2)).join(' | '));
        try {
            const d = new Date(), name = d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + '-' + two(d.getHours()) + two(d.getMinutes()) + two(d.getSeconds()) + '-mhd.csv';
            const v = (x, n) => (num(x) ? x.toFixed(n) : '');
            const head = 'ms,kind,boost_bar,rpm,throttle,speed,lpfp_bar,ethanol,memory_from_' + hx(AREA.from) + '\n';
            try { fs.mkdirSync(this.o.dir); } catch (e) { /* there */ }
            fs.writeFileSync(path.join(this.o.dir, name), head + this.rows.map((r) => [r.t, r.kind, v(r.boost, 3), v(r.rpm, 0), v(r.throttle, 0), v(r.speed, 0), v(r.lpfp, 2), v(r.ethanol, 1), r.d.toString('hex')].join(',')).join('\n') + '\n');
            this.file = name;
        } catch (e) { this.log.warn('MHD finder file: ' + e.message); }
        this.rows = [];
    }

    view() { return { on: this.on, state: this.state, off: Math.min(this.off, NEED_OFF), load: Math.min(this.load, NEED_LOAD), needOff: NEED_OFF, needLoad: NEED_LOAD, file: this.file }; }
}
module.exports = { Finder, logSoftware, AREA, PIECE };
