'use strict';
/**
 * qm_mhdfind.js - finds where an MHD tune keeps the ReFlex port injection's values in the engine unit's memory.
 *
 * A ReFlex sends its port injection duty, ethanol, auxiliary outputs' duty (a second fuel pump) and injector errors to
 * the engine unit over CAN, and MHD logs them, but where they lie in memory is not published. Schnimo knows two of MHD's
 * own values there (mhd.js: the flap and the map); this reads the memory around them (AREA, reads only, 23 24 <address>
 * <length>; qm_guard.js lets exactly this area through) on a drive and notes which bytes stay still off boost and move
 * with it. Where the engine unit refuses that (mhd.js says so), it is read through the identifier F301 instead, as much of the
 * area at a time as the engine unit takes: each of those windows collects its own sweeps, the one around MHD's known values
 * first. The addresses are for DME software 5C64 / 5D55 (mhd.js asks first), so nothing is read on any other.
 *
 *   const f = new Finder({ log, dir, link: () => link })   f.start()
 *   f.due(now) -> true when a sweep is wanted;   await f.sweep(() => ({ rpm, boost, throttle, speed, lpfp, ethanol }))
 *   f.view() -> { on, state, off, load, needOff, needLoad, file }
 * Done: the likely bytes go to the log (the QR photos) and every kept sweep to <dir>/<stamp>-mhd.csv (Export to USB).
 */
const fs = require('fs'), path = require('path');
const { mhdMemory, SLOT_FIND } = require('./mhd');
const DME = 0x12, AREA = { from: 0xB0005F00, len: 0x400 }, PIECE = 0x40;
const SIZES = [0x400, 0x200, 0x100, 0x80, 0x40, 0x20], KNOWN = 0xB00060C0, BUDGET = 1500;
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
    reset() { this.on = false; this.state = 'off'; this.rows = []; this.last = 0; this.wins = [this._win(AREA.from, AREA.len)]; this.wi = 0; this.size = 0; this.defined = null; this.mine = false; this.no = 0; this.bad = {}; this.file = null; this.t0 = 0; this.miss = 0; }
    _win(from, len) { return { from, len, per: {}, off: 0, load: 0, done: false }; }
    get off() { return Math.min.apply(null, this.wins.map((w) => w.off)); }
    get load() { return Math.min.apply(null, this.wins.map((w) => w.load)); }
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
        if (mm.dyn) return this._sweepId(link, mm, car);
        const a = car(), buf = Buffer.alloc(AREA.len);
        for (let at = 0; at < AREA.len; at += PIECE) {
            if (this.bad[at]) continue;
            const ad = AREA.from + at;
            const r = await link.diag.physical(DME, 0x23, [0x24, ad >>> 24, (ad >>> 16) & 0xFF, (ad >>> 8) & 0xFF, ad & 0xFF, 0x00, PIECE], 800,
                (u) => (u[0] === 0x63 && u.length === PIECE + 1) || (u[0] === 0x7F && u[1] === 0x23));
            if (!r) return this._silent();
            this.miss = 0;
            if (r[0] === 0x7F) {
                if (r[2] === 0x21 || r[2] === 0x22) return;      // busy just now
                // (refused at the first piece: this engine unit reads no memory this way at all)
                if (at === 0 && !Object.keys(this.bad).length && mm.refused(r[2])) return this._sweepId(link, mm, car);
                this.bad[at] = true; this.log.info('MHD finder: ' + ad.toString(16) + ' refused (' + r[2].toString(16) + ')');
                continue;
            }
            Buffer.from(r.slice(1)).copy(buf, at);
        }
        if (Object.keys(this.bad).length * PIECE >= AREA.len) { this.on = false; this.state = 'refused'; return; }
        this.take(a, car(), buf, Date.now());
    }

    _silent() { if (++this.miss >= 20) { this.on = false; this.state = 'silent'; this.log.warn('MHD finder: no answer, stopped'); } }

    /** The windows of `size` bytes, the one with MHD's known values first. */
    _split(size) {
        const out = [];
        for (let at = 0; at < AREA.len; at += size) out.push(this._win(AREA.from + at, size));
        const k = Math.floor((KNOWN - AREA.from) / size);
        this.size = size; this.wi = 0; this.rows = [];
        this.wins = out.splice(k, 1).concat(out);
    }

    /** One window's bytes through F301: a Buffer, false (try again smaller) or null (nothing this time). */
    async _window(mm, w) {
        if (this.defined !== w) {
            if (this.defined === null && !this.mine) {
                const held = await mm.ask(SLOT_FIND, 800);
                if (held === null) return null;
                // (as many bytes as a window has: left over from this finder; a few: another app's values)
                if (held && SIZES.indexOf(held.length) < 0) { this.on = false; this.state = 'taken'; this.log.info('MHD finder: identifier F301 is in use by another app'); return null; }
                if (held) await mm.clear(SLOT_FIND);
                this.mine = true;
            } else await mm.clear(SLOT_FIND);
            this.defined = null;
            const parts = [];
            for (let at = 0; at < w.len; at += PIECE) parts.push([w.from + at, Math.min(PIECE, w.len - at)]);
            const nrc = await mm.define(SLOT_FIND, parts);
            if (nrc === 0x21 || nrc === 0x22) return null;
            if (nrc !== 0) return false;
            this.defined = w;
        }
        const r = await mm.ask(SLOT_FIND, 1200);
        if (r === false) this.defined = null;                    // (forgotten: the ignition was off)
        if (r === null) return ++this.no >= 3 && !w.read ? false : null;
        if (!r) return null;
        if (r.length !== w.len) return false;
        this.no = 0; w.read = true;
        return Buffer.from(r);
    }

    /** The sweep through the identifier: the windows in turn, for BUDGET ms at most. */
    async _sweepId(link, mm, car) {
        if (!this.size) this._split(SIZES[0]);
        const t0 = Date.now();
        do {
            for (let i = 0; i < this.wins.length && this.wins[this.wi].done; i++) this.wi = (this.wi + 1) % this.wins.length;
            const w = this.wins[this.wi], a = car(), got = await this._window(mm, w);
            if (!this.on) return;
            if (got === false) {
                this.no = 0; this.defined = null; await mm.clear(SLOT_FIND);
                const next = w.read ? this.size : SIZES[SIZES.indexOf(this.size) + 1];
                if (!next) { this.on = false; this.state = 'refused'; this.log.info('MHD finder: identifier F301 refused'); return; }
                if (next !== this.size) { this.log.info('MHD finder: ' + this.size + ' bytes at once refused, trying ' + next); this._split(next); }
                return;
            }
            if (got === null) return this._silent();
            this.miss = 0;
            const buf = Buffer.alloc(AREA.len);
            got.copy(buf, w.from - AREA.from);
            this.take(a, car(), buf, Date.now(), w);
            this.wi = (this.wi + 1) % this.wins.length;
        } while (this.on && this.state !== 'engine' && this.wins.length > 1 && Date.now() - t0 < BUDGET);
        this.last = Date.now() - EVERY / 2;             // (the other readings get their turn between)
    }

    /** One sweep of a window (the whole area where memory reads work), with the car's values at its start (a) and end (b). */
    take(a, b, buf, now, w) {
        w = w || this.wins[0];
        if (!num(a.boost) || !num(b.boost) || !num(a.rpm) || a.rpm < 500) { this.state = 'engine'; return; }
        this.state = 'running';
        if (Math.abs(a.boost - b.boost) > 0.35) return;          // (moved too much meanwhile to say which boost it belongs to)
        const boost = (a.boost + b.boost) / 2, step = Math.round(boost * 10), n = w.per[step] || 0;
        const kind = boost < 0.05 ? 'off' : boost >= LOAD_BAR ? 'load' : 'mid';
        if (n < PER_STEP) {
            w.per[step] = n + 1;
            this.rows.push({ t: now - this.t0, w, kind, boost, rpm: a.rpm, throttle: a.throttle, speed: a.speed, lpfp: a.lpfp, ethanol: a.ethanol, d: buf });
            if (kind === 'off') w.off++; else if (kind === 'load') w.load++;
            w.done = w.off >= NEED_OFF && w.load >= NEED_LOAD;
        }
        if (this.wins.every((x) => x.done) || now - this.t0 > MAX_MS) this.finish();
    }

    /** Bytes still off boost and different on it: [{ at, off, lo, hi, r }], the ones that follow boost best first. */
    candidates() {
        return this.wins.reduce((p, w) => p.concat(this._moving(w)), []).sort((p, q) => Math.abs(q.r) - Math.abs(p.r));
    }

    _moving(w) {
        const rows = this.rows.filter((r) => r.w === w), off = rows.filter((r) => r.kind === 'off'), load = rows.filter((r) => r.kind === 'load'), out = [];
        if (off.length < 2 || load.length < 2) return out;
        const X = rows.map((r) => r.boost), mx = X.reduce((p, v) => p + v, 0) / X.length;
        for (let i = w.from - AREA.from; i < w.from - AREA.from + w.len; i++) {
            const o = off.map((r) => r.d[i]), l = load.map((r) => r.d[i]);
            const o0 = Math.min.apply(null, o), o1 = Math.max.apply(null, o), l0 = Math.min.apply(null, l), l1 = Math.max.apply(null, l);
            if (o1 - o0 > 1 || (l0 >= o0 && l1 <= o1)) continue;
            const small = l1 - o1 < 2 && o0 - l0 < 2;        // (a switch, 0 to 1: a pump's relay; only one that goes with boost)
            const Y = rows.map((r) => r.d[i]), my = Y.reduce((p, v) => p + v, 0) / Y.length;
            let xy = 0, xx = 0, yy = 0;
            for (let k = 0; k < X.length; k++) { const p = X[k] - mx, q = Y[k] - my; xy += p * q; xx += p * p; yy += q * q; }
            const cor = xx && yy ? xy / Math.sqrt(xx * yy) : 0;
            if (small && (o1 !== o0 || Math.abs(cor) < 0.45)) continue;
            out.push({ at: AREA.from + i, off: o0, lo: l0, hi: l1, r: cor });
        }
        return out;
    }

    finish() {
        this.on = false; this.state = 'done';
        const c = this.candidates(), hx = (n) => (n >>> 0).toString(16);
        const rows = (r, name) => { for (let i = 0; i < AREA.len; i += 32) { const s = r.d.slice(i, i + 32); if (s.some((b) => b)) this.log.info('MHD ' + name + ' ' + hx(AREA.from + i).slice(4) + ' ' + s.toString('hex')); } };
        const top = this.rows.slice().sort((p, q) => q.boost - p.boost)[0];
        this.wins.forEach((w) => {
            const own = this.rows.filter((r) => r.w === w), off = own.filter((r) => r.kind === 'off')[0], hi = own.sort((p, q) => q.boost - p.boost)[0];
            if (off) rows(off, 'off');
            if (hi && hi.kind === 'load') rows(hi, 'load');
        });
        this.log.info('MHD finder: ' + this.off + ' off boost, ' + this.load + ' on boost, ' + c.length + ' bytes move with it' + (top ? ', top ' + top.boost.toFixed(2) + ' bar at ' + Math.round(top.rpm) : ''));
        for (let i = 0; i < Math.min(48, c.length); i += 6) this.log.info('MHD move ' + c.slice(i, i + 6).map((q) => hx(q.at).slice(4) + ' ' + q.off + '>' + q.lo + '-' + q.hi + ' r' + q.r.toFixed(2)).join(' | '));
        try {
            const d = new Date(), name = d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + '-' + two(d.getHours()) + two(d.getMinutes()) + two(d.getSeconds()) + '-mhd.csv';
            const v = (x, n) => (num(x) ? x.toFixed(n) : '');
            const head = 'ms,kind,bytes,boost_bar,rpm,throttle,speed,lpfp_bar,ethanol,memory_from_' + hx(AREA.from) + '\n';
            try { fs.mkdirSync(this.o.dir); } catch (e) { /* there */ }
            fs.writeFileSync(path.join(this.o.dir, name), head + this.rows.map((r) => [r.t, r.kind, hx(r.w.from).slice(4) + '-' + hx(r.w.from + r.w.len - 1).slice(4), v(r.boost, 3), v(r.rpm, 0), v(r.throttle, 0), v(r.speed, 0), v(r.lpfp, 2), v(r.ethanol, 1), r.d.toString('hex')].join(',')).join('\n') + '\n');
            this.file = name;
        } catch (e) { this.log.warn('MHD finder file: ' + e.message); }
        this.rows = [];
    }

    view() { return { on: this.on, state: this.state, off: Math.min(this.off, NEED_OFF), load: Math.min(this.load, NEED_LOAD), needOff: NEED_OFF, needLoad: NEED_LOAD, file: this.file }; }
}
module.exports = { Finder, logSoftware, AREA, PIECE };
