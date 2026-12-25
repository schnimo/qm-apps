'use strict';
/**
 * qm_retain.js - a picture drawn again only where it changed.
 *
 * The cluster's widget, the HUD and the guide strip are drawn in JS, pixel by pixel, up to ten times a second, and
 * from one frame to the next only a number or a few LED segments change. Drawing all of it each time was most of what
 * the app did on the head unit. Here a frame's drawing calls are only noted down first and held against the last
 * frame's: where they are the same, in the same order, the picture is the same; round the calls that are new, gone or
 * different (their boxes, measured by the canvas itself) everything is drawn again, clipped to that part. The pixels
 * come out exactly as a whole new drawing (kit/canvas.js clip()).
 *
 *   const k = new Kept(canvas)                 keeps `canvas` up to date
 *   k.draw((cv) => ..., env)  -> [{ x0, y0, x1, y1 }, ...]     the parts drawn again (none: nothing changed)
 *     cv    draws like a Canvas (every drawing call, w, h, hex, textWidth; not .d). Its first call must paint the
 *           whole picture (clear or put), as each frame starts on what the last one left.
 *     env   a string for what the calls don't show (the look, the language): when it changes all of it is drawn
 *
 *   for (const s of inBands(canvas, (cv) => ..., rows)) ...      a big drawing done a band of rows at a time (a
 *                      generator, for qm_pics.js): the calls are noted down once, each band draws those that fall in it
 */
const OPS = ['clear', 'put', 'fillRect', 'gradientRect', 'roundRect', 'strokeRoundRect', 'card', 'rampRect', 'circle', 'arc', 'line', 'convex',
    'quad', 'triangle', 'fill', 'fillPolys', 'stroke', 'polyline', 'fillUnder', 'blit', 'drawImage', 'copyRows', 'text'];
const AHEAD = 400;         // a call is looked for this far on in the last frame's (between them: calls no longer made)
const MAX_PARTS = 16;      // at most this many parts a frame
const SLACK = 2500;        // two parts are drawn as one when that is no more than this many pixels extra

/** Two calls' arguments alike: numbers, strings, lists and plain options by what is in them, a picture only itself. */
function same(a, b) {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a !== a && b !== b;      // (NaN is NaN)
    if (Array.isArray(a)) {
        const n = a.length;
        if (!Array.isArray(b) || b.length !== n) return false;
        for (let i = 0; i < n; i++) { const p = a[i], q = b[i]; if (p !== q && !same(p, q)) return false; }
        return true;
    }
    if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false;
    let n = 0;
    for (const k in a) { n++; if (!same(a[k], b[k])) return false; }
    for (const k in b) n--;      // eslint-disable-line no-unused-vars
    return n === 0;
}
/** A number for a call's arguments, the same for the same ones: told apart by it first, compared in full only then. */
function sum(h, v) {
    if (typeof v === 'number') return (Math.imul(h, 31) + ((v * 256) | 0)) | 0;
    if (typeof v === 'string') { for (let i = 0; i < v.length; i++) h = (Math.imul(h, 31) + v.charCodeAt(i)) | 0; return h; }
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) h = sum(h, v[i]); return h; }
    return (Math.imul(h, 31) + 7) | 0;
}
const areaOf = (d) => (d.x1 - d.x0) * (d.y1 - d.y0);
const union = (a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
/** Pixels drawn for nothing when a and b are drawn as one part. */
const waste = (a, b) => {
    const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
    return areaOf(union(a, b)) - areaOf(a) - areaOf(b) + (w > 0 && h > 0 ? w * h : 0);
};

class Kept {
    constructor(cv) {
        this.cv = cv; this.w = cv.w; this.h = cv.h;
        this.ops = []; this.last = [];
        this.at = 0;                // how far this frame's calls have come in the last one's
        this.parts = [];
        this.env = null; this.all = true;
    }
    get hex() { return this.cv.hex; }
    textWidth(s, size, o) { return this.cv.textWidth(s, size, o); }

    draw(fn, env) {
        const cv = this.cv;
        if (env !== this.env) { this.env = env; this.all = true; }
        if (this.all) this.last.length = 0;
        this.ops.length = 0; this.at = 0; this.parts.length = 0;
        let R = null;
        try {
            fn(this);
            for (let k = this.at; k < this.last.length; k++) this._mark(this.last[k]);      // (the last frame's, no longer made)
            R = this.all ? [{ x0: 0, y0: 0, x1: this.w, y1: this.h }] : this._joined();
            const ops = this.ops, n = ops.length;
            for (let j = 0; j < R.length; j++) {
                const r = R[j];
                cv.clip(r.x0, r.y0, r.x1, r.y1);
                for (let i = 0; i < n; i++) {
                    const o = ops[i];
                    if (o.x0 < r.x1 && o.x1 > r.x0 && o.y0 < r.y1 && o.y1 > r.y0) cv[o.m].apply(cv, o.a);
                }
            }
            this.all = false;
        } catch (e) { this.all = true; throw e; } finally { cv.clip(); }
        const t = this.last; this.last = this.ops; this.ops = t;
        return R;
    }

    _op(m, a) {
        const L = this.last, from = this.at, end = Math.min(L.length, from + AHEAD), h = sum(m.length, a);
        for (let j = from; j < end; j++) {
            const o = L[j];
            if (o.h !== h || o.m !== m || !same(o.a, a)) continue;
            for (let k = from; k < j; k++) this._mark(L[k]);
            this.at = j + 1;
            this.ops.push(o);
            return o.r;
        }
        const b = this.cv.bounds(m, a), o = { m, a, h, r: b.r === this.cv ? this : b.r, x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 };
        this.ops.push(o);
        this._mark(o);
        return o.r;
    }

    /** Call o's box is to be drawn again: joined to a part beside it, else a part of its own. */
    _mark(o) {
        if (this.all || !(o.x1 > o.x0)) return;
        const P = this.parts;
        for (let i = 0; i < P.length; i++) if (waste(P[i], o) <= SLACK) { P[i] = union(P[i], o); return; }
        P.push({ x0: o.x0, y0: o.y0, x1: o.x1, y1: o.y1 });
    }
    _joined() {
        const P = this.parts;
        for (;;) {
            let bi = -1, bj = -1, bw = Infinity;
            for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) { const w = waste(P[i], P[j]); if (w < bw) { bw = w; bi = i; bj = j; } }
            if (bi < 0 || (bw > SLACK && P.length <= MAX_PARTS)) return P.slice();
            P[bi] = union(P[bi], P[bj]); P.splice(bj, 1);
        }
    }
}
function* inBands(cv, fn, rows) {
    const k = new Kept(cv);
    fn(k);
    yield;
    for (let y = 0; y < cv.h; y += rows) {
        cv.clip(0, y, cv.w, y + rows);
        for (let i = 0; i < k.ops.length; i++) { const o = k.ops[i]; if (o.y0 < y + rows && o.y1 > y) cv[o.m].apply(cv, o.a); }
        cv.clip();
        yield;
    }
}
OPS.forEach((m) => { Kept.prototype[m] = function (...a) { return this._op(m, a); }; });

module.exports = { Kept, inBands };
