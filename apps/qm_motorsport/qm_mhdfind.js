'use strict';
/**
 * qm_mhdfind.js - finds where an MHD tune keeps the ReFlex port injection's values in the engine unit's memory.
 *
 * A ReFlex sends its port injection duty, ethanol, auxiliary outputs' duty (a second fuel pump) and injector errors to
 * the engine unit over CAN, and MHD logs them, but where they lie in memory is not published. Schnimo knows two of MHD's
 * own values there (mhd.js: the flap and the map); this reads the memory around them (AREA, reads only, 23 24 <address>
 * <length>; qm_guard.js lets exactly this area through) on a drive and notes which bytes stay still off boost and move
 * with it. Where the engine unit refuses that (mhd.js says so), it is read through the identifier F301 instead.
 *
 * It must not be felt: the engine unit answers one request at a time, about four a second, and the gauges need them. So the
 * area is read in windows, as big as the engine unit takes, ONE request a turn, with a pause between (GAP), and only a
 * window that still needs a sample at the boost of this moment: at idle or on a steady cruise it soon asks for nothing.
 * (1.2.6 to 1.3.0 read the whole area, 16 requests, without a pause: the other values went stale behind it.) The window
 * with MHD's known values comes first. The addresses are for DME software 5C64 / 5D55 (mhd.js asks first), so nothing is read on any other.
 *
 *   const f = new Finder({ log, dir, link: () => link })   f.start()
 *   f.due(now, car) -> true when a request is wanted;   await f.sweep(() => ({ rpm, boost, throttle, speed, lpfp, ethanol }))
 *   f.view() -> { on, state, off, load, needOff, needLoad, file }
 * Done: the likely bytes go to the log (the QR photos) and every kept sweep to <dir>/<stamp>-mhd.csv (Export to USB).
 */
const fs = require('fs'), path = require('path');
const { mhdMemory, SLOT_FIND } = require('./mhd');
const DME = 0x12, AREA = { from: 0xB0005F00, len: 0x400 }, PIECE = 0x40;
const SIZES = [0x100, 0x80, 0x40, 0x20], KNOWN = 0xB00060C0;
const GAP = { off: 2000, mid: 2000, load: 600 }, OFF_EVERY = 5000;           // ms between requests; between two off-boost samples of a window
const NEED_OFF = 4, NEED_MID = 2, NEED_LOAD = 4, PER_STEP = 2, OFF_BAR = 0.05, LOAD_BAR = 0.6, MAX_MS = 2 * 3600000;
const MOVED = 0.2;                       // bar the boost may change during a request
const kindOf = (b) => (b < OFF_BAR ? 'off' : b >= LOAD_BAR ? 'load' : 'mid');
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
    reset() { this.on = false; this.state = 'off'; this.last = 0; this.took = 0; this._split(SIZES[0]); this.defined = null; this.mine = false; this.read = false; this.no = 0; this.file = null; this.t0 = 0; this.miss = 0; }
    get off() { return Math.min.apply(null, this.wins.map((w) => w.off)); }
    get load() { return Math.min.apply(null, this.wins.map((w) => w.load)); }
    start() { this.reset(); this.on = true; this.state = 'waiting'; this.t0 = Date.now(); this.log.info('MHD finder: on'); }
    stop() { if (this.on) { this.on = false; this.state = 'off'; } }

    /** The windows of `size` bytes, the one with MHD's known values first. */
    _split(size) {
        const out = [];
        for (let at = 0; at < AREA.len; at += size) out.push({ from: AREA.from + at, len: size, per: {}, off: 0, offT: 0, mid: 0, load: 0, bad: false });
        this.size = size; this.rows = [];
        this.wins = out.splice(Math.floor((KNOWN - AREA.from) / size), 1).concat(out);
    }

    /** The window a sample at this moment's boost is still wanted for, or null. */
    _next(c, now) {
        if (!c || !num(c.boost) || !num(c.rpm)) return null;
        if (c.rpm < 500) { this.state = 'engine'; return null; }
        const k = kindOf(c.boost), step = Math.round(c.boost * 10);
        const ok = this.wins.filter((w) => !w.bad && (k === 'off' ? w.off < NEED_OFF && now - w.offT >= OFF_EVERY
            : (w.per[step] || 0) < PER_STEP && (k === 'mid' ? w.mid < NEED_MID : w.load < NEED_LOAD)));
        // (through the identifier, a window already defined saves two requests)
        return ok.sort((p, q) => (q === this.defined) - (p === this.defined) || p[k] - q[k])[0] || null;
    }

    due(now, car) {
        if (!this.on) return false;
        if (now - this.t0 > MAX_MS) { this.finish(); return false; }
        return num(car.boost) && now - this.last >= Math.max(GAP[kindOf(car.boost)], 4 * this.took) && !!this._next(car, now);
    }

    async sweep(car) {
        const link = this.o.link();
        if (!link || !link.available) return;
        const mm = mhdMemory(link);
        // in mhd.js's own queue: a 63 reply does not say which address it is for
        const p = mm._queue.then(() => this._sweep(link, mm, car));
        mm._queue = p.catch(() => {});
        const t0 = Date.now();
        // (a fifth of the engine unit's time at most: under boost it took half of it, just when the gauges need it)
        try { await p; } finally { this.last = Date.now(); this.took = Math.min(5000, this.last - t0); }
    }

    async _sweep(link, mm, car) {
        const known = await mm._knownRom();
        if (known === false) { this.on = false; this.state = 'software'; this.log.info('MHD finder: this engine software is not one of the two known, nothing read'); await logSoftware(link, this.log); return; }
        if (known !== true) return;                 // (no answer yet)
        const a = car(), w = this._next(a, Date.now());
        if (!w) return;
        const got = mm.dyn ? await this._window(mm, w) : await this._memory(link, mm, w);
        if (!this.on) return;
        if (got === null) { if (++this.miss >= 20) { this.on = false; this.state = 'silent'; this.log.warn('MHD finder: no answer, stopped'); } return; }
        this.miss = 0;
        if (got === false) return this._smaller(mm, w);
        this.take(a, car(), got, Date.now(), w);
    }

    /** A window's bytes by 23: a Buffer, false (refused) or null (nothing this time). */
    async _memory(link, mm, w) {
        const r = await link.diag.physical(DME, 0x23, [0x24, w.from >>> 24, (w.from >>> 16) & 0xFF, (w.from >>> 8) & 0xFF, w.from & 0xFF, w.len >> 8, w.len & 0xFF], 1200,
            (u) => (u[0] === 0x63 && u.length === w.len + 1) || (u[0] === 0x7F && u[1] === 0x23));
        if (!r) return ++this.no >= 3 && !this.read ? false : null;          // (three times nothing, never an answer: too long for the link?)
        if (r[0] === 0x63) { this.no = 0; this.read = true; return Buffer.from(r.slice(1)); }
        if (r[2] === 0x21 || r[2] === 0x22) return null;                       // busy just now
        // (refused at the length every engine unit that reads memory takes: this one reads none this way)
        if (!this.read && this.size <= PIECE && mm.refused(r[2])) { this._split(SIZES[0]); return null; }
        return false;
    }

    /** A window's bytes through F301: a Buffer, false (try again smaller) or null (nothing this time). */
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
            if (nrc === null || nrc === 0x21 || nrc === 0x22) return null;
            if (nrc !== 0) return false;
            this.defined = w;
        }
        const r = await mm.ask(SLOT_FIND, 1200);
        if (r === false) this.defined = null;                    // (forgotten: the ignition was off)
        if (r === null) return ++this.no >= 3 && !this.read ? false : null;
        if (!r) return null;
        if (r.length !== w.len) return false;
        this.no = 0; this.read = true;
        return Buffer.from(r);
    }

    /** Refused: smaller windows while none has been read yet; later only this one is left out. */
    async _smaller(mm, w) {
        this.no = 0;
        if (mm.dyn) { this.defined = null; await mm.clear(SLOT_FIND); }
        if (this.read) { w.bad = true; this.log.info('MHD finder: ' + w.from.toString(16) + ' refused'); if (this.wins.every((x) => x.bad)) { this.on = false; this.state = 'refused'; } return; }
        const next = SIZES[SIZES.indexOf(this.size) + 1];
        if (!next) { this.on = false; this.state = 'refused'; this.log.info('MHD finder: refused at every length'); return; }
        this.log.info('MHD finder: ' + this.size + ' bytes at once refused, trying ' + next);
        this._split(next);
    }

    /** One window's sample, with the car's values just before (a) and after (b) it. */
    take(a, b, got, now, w) {
        if (!num(b.boost) || Math.abs(a.boost - b.boost) > MOVED) return;      // (moved too much meanwhile to say which boost it belongs to)
        this.state = 'running';
        const boost = (a.boost + b.boost) / 2, step = Math.round(boost * 10), kind = kindOf(boost);
        const buf = Buffer.alloc(AREA.len);
        got.copy(buf, w.from - AREA.from);
        w.per[step] = (w.per[step] || 0) + 1; w[kind]++;
        if (kind === 'off') w.offT = now;
        this.rows.push({ t: now - this.t0, w, kind, boost, rpm: a.rpm, throttle: a.throttle, speed: a.speed, lpfp: a.lpfp, ethanol: a.ethanol, d: buf });
        if (this.wins.every((x) => x.bad || (x.off >= NEED_OFF && x.load >= NEED_LOAD))) this.finish();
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
