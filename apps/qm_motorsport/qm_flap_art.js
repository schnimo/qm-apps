'use strict';
/** The exhaust tips (Schnimo's own drawing): the open tips as the base and each tip's inside with the flap
 * at angles[] degrees (0 shut .. 88 open), pre-mixed over the panel colour (#15171b). Each picture: its size and its name
 * (k) in qm_flap_pics.js, which holds its pixels. */
module.exports = {"angles":[0,18,36,54,72,88],"baseImg":{"w":590,"h":432,"k":"baseImg"},"tip1":{"x":158,"y":175,"w":156,"h":220,"frames":[{"w":156,"h":220,"k":"tip1.frames.0"},{"w":156,"h":220,"k":"tip1.frames.1"},{"w":156,"h":220,"k":"tip1.frames.2"},{"w":156,"h":220,"k":"tip1.frames.3"},{"w":156,"h":220,"k":"tip1.frames.4"},{"w":156,"h":220,"k":"tip1.frames.5"}]},"tip2":{"x":310,"y":181,"w":148,"h":214,"frames":[{"w":148,"h":214,"k":"tip2.frames.0"},{"w":148,"h":214,"k":"tip2.frames.1"},{"w":148,"h":214,"k":"tip2.frames.2"},{"w":148,"h":214,"k":"tip2.frames.3"},{"w":148,"h":214,"k":"tip2.frames.4"},{"w":148,"h":214,"k":"tip2.frames.5"}]}};

const zlib = require('zlib');
const Pics = require('./qm_pics'), data = Pics.source(require, module, './qm_flap_pics');
const cache = {};
function dec(a) {
    try {
        const q = data(a.k), pal = Buffer.from(q[0], 'base64'), idx = zlib.inflateSync(Buffer.from(q[1], 'base64')), d = new Uint8Array(a.w * a.h * 4);
        for (let n = 0, o = 0; n < idx.length; n++, o += 4) { const c = idx[n] * 3; d[o] = pal[c]; d[o + 1] = pal[c + 1]; d[o + 2] = pal[c + 2]; d[o + 3] = 255; }
        return { w: a.w, h: a.h, d };
    } catch (e) { return null; }
}
/*
 * The chrome tips in the drawing had a soft light glow round their lower half (on the ground and on the pipe beside
 * them), which showed as a grey smudge and fringe round the chrome on the dark panel. clean() takes it out, for each
 * tip (its outer rim fitted as an ellipse in the base picture's pixels: centre, full axes, angle):
 *  - beside and below the rim (not above it), up to 12 px out, nothing is lighter than what lies beyond the glow:
 *    the darkest of the picture 13, 17 and 21 px further out along the same direction (as drawn, before cleaning);
 *  - on the ground side (the rim facing down), up to 30 px out, nothing is lighter than the panel colour;
 * both ramped in over 2 px past the rim, so the chrome's own edge stays as drawn, and only ever darker, so another
 * tip's chrome or the bumper next to it is never touched (a pixel at the other tip's rim is left alone too).
 * The flap frames (which cover the tips) get the same, read from the same base, so nothing shows while the flap turns.
 */
const TIPS = [[249.16, 289.17, 168.88, 224.84, 26.24], [386.16, 288.28, 157.64, 213.04, 30.13]].map((t) => {
    const r = t[4] * Math.PI / 180;
    return { ex: t[0], ey: t[1], a: t[2] / 2, b: t[3] / 2, ca: Math.cos(r), sa: Math.sin(r) };
});
const PANEL = [21, 23, 27];
const lum = (d, o) => d[o] * 0.3 + d[o + 1] * 0.59 + d[o + 2] * 0.11;
/** Where (x, y) lies against tip t: rho (1 on the rim), px distance outside, the outward normal and the rim point. */
function place(t, x, y) {
    const X = x - t.ex, Y = y - t.ey, u = X * t.ca + Y * t.sa, v = -X * t.sa + Y * t.ca;
    const rho = Math.sqrt((u / t.a) * (u / t.a) + (v / t.b) * (v / t.b));
    const th = Math.atan2(v, u), rr = 1 / Math.sqrt(Math.pow(Math.cos(th) / t.a, 2) + Math.pow(Math.sin(th) / t.b, 2));
    const phi = Math.atan2(v / t.b, u / t.a);
    let nu = Math.cos(phi) / t.a, nv = Math.sin(phi) / t.b;
    const nn = Math.sqrt(nu * nu + nv * nv); nu /= nn; nv /= nn;
    const bu = t.a * Math.cos(phi), bv = t.b * Math.sin(phi);
    return { rho, phi, dist: (rho - 1) * rr, nx: nu * t.ca - nv * t.sa, ny: nu * t.sa + nv * t.ca, bx: t.ex + bu * t.ca - bv * t.sa, by: t.ey + bu * t.sa + bv * t.ca };
}
let SRC = null;          // the base as drawn: where the far side of the glow is read
const NB = 720;          // angle buckets round a tip
/** For each tip, per angle round its rim: the colour just past the glow (the darkest of the picture 8, 10 and 12 px
 * out, as drawn), smoothed over the neighbouring angles (a median of 9), so the cleaned edge runs smooth. */
let FAR = null;
// (the work in steps, a `yield` after each few rows: a little at a time for qm_pics.js, or at once with whole())
function whole(g) { let q = g.next(); while (!q.done) q = g.next(); return q.value; }
function* farOf() {
    if (FAR || !SRC) return FAR;
    const S = SRC.d, SW = SRC.w, SH = SRC.h, out = [];
    const at = (x, y) => { const X = Math.max(0, Math.min(SW - 1, Math.round(x))), Y = Math.max(0, Math.min(SH - 1, Math.round(y))); return (Y * SW + X) * 4; };
    for (let ti = 0; ti < TIPS.length; ti++) {
        const t = TIPS[ti], raw = [];
        for (let i = 0; i < NB; i++) {
            if (i % 60 === 59) yield;
            const phi = -Math.PI + (2 * Math.PI * (i + 0.5)) / NB;
            let nu = Math.cos(phi) / t.a, nv = Math.sin(phi) / t.b;
            const nn = Math.sqrt(nu * nu + nv * nv); nu /= nn; nv /= nn;
            const nx = nu * t.ca - nv * t.sa, ny = nu * t.sa + nv * t.ca;
            const bu = t.a * Math.cos(phi), bv = t.b * Math.sin(phi), bx = t.ex + bu * t.ca - bv * t.sa, by = t.ey + bu * t.sa + bv * t.ca;
            let best = null, bl = 1e9;
            [8, 10, 12].forEach((sd) => { const o = at(bx + nx * sd, by + ny * sd), l = lum(S, o); if (l < bl) { bl = l; best = [S[o], S[o + 1], S[o + 2], l]; } });
            raw.push(best);
        }
        const med = [];
        for (let i = 0; i < NB; i++) {
            const win = [];
            for (let j = -4; j <= 4; j++) win.push(raw[(i + j + NB) % NB]);
            win.sort((p, q) => p[3] - q[3]);
            med.push(win[4]);
            if (i % 120 === 119) yield;
        }
        out.push(med);
    }
    return (FAR = out);
}
const clean = (img, ox, oy) => whole(cleanSteps(img, ox, oy));
function* cleanSteps(img, ox, oy) {
    if (!img || !SRC || !(yield* farOf())) return img;
    const d = img.d, w = img.w, h = img.h, FR = FAR;
    for (let ti = 0; ti < TIPS.length; ti++) {
        const t = TIPS[ti], other = TIPS[1 - ti], far = FR[ti];
        const y0 = Math.max(0, Math.floor(t.ey - 34 - oy)), y1 = Math.min(h - 1, Math.ceil(t.ey + t.b + 34 - oy));
        const x0 = Math.max(0, Math.floor(t.ex - t.b - 34 - ox)), x1 = Math.min(w - 1, Math.ceil(t.ex + t.b + 34 - ox));
        const row = (py) => {
            for (let px = x0; px <= x1; px++) {
                const X = px + ox, Y = py + oy, q = place(t, X, Y);
                if (q.dist <= 1.5 || q.dist >= 30 || q.ny <= 0) continue;          // the lower half only
                if (place(other, X, Y).dist < 3) continue;                        // the other tip's chrome
                const o = (py * w + px) * 4, L = lum(d, o);
                const ground = Math.max(0, Math.min(1, (q.ny - 0.4) / 0.2));
                const edge = Math.min(1, (q.dist - 1.5) / 2);
                let tgt = null, k = 0;
                if (q.dist < 7) {                                                 // the glow beside the rim (lower sides)
                    const i = Math.max(0, Math.min(NB - 1, Math.floor(((q.phi + Math.PI) / (2 * Math.PI)) * NB)));
                    tgt = far[i].slice(0, 3);
                    k = edge * Math.min(1, q.ny / 0.15) * Math.min(1, (7 - q.dist) / 1.5 + (ground > 0 ? 1 : 0));
                }
                if (ground > 0) {                                                 // on the ground: the panel colour
                    tgt = tgt ? [0, 1, 2].map((c) => tgt[c] + (PANEL[c] - tgt[c]) * ground) : PANEL.slice();
                    k = Math.max(k, edge * ground);
                }
                if (!tgt || k <= 0) continue;
                if (L <= tgt[0] * 0.3 + tgt[1] * 0.59 + tgt[2] * 0.11 + 1) continue;   // only ever darker
                for (let c = 0; c < 3; c++) d[o + c] = Math.round(d[o + c] + (tgt[c] - d[o + c]) * Math.min(1, k));
            }
        };
        for (let py = y0; py <= y1; py++) { row(py); if (py % 2) yield; }
    }
    return img;
}
/*
 * The same pictures as jobs for qm_pics.js: 'base', or a tip's frame. The base as drawn (SRC) is kept between them while
 * there is work, then let go.
 */
Pics.atRest(() => { if (cache.base === undefined) { SRC = null; FAR = null; } });
module.exports.job = (tip, i) => {
    const B = module.exports.baseImg, T = tip ? module.exports['tip' + tip] : null, a = tip ? T.frames[i] : B;
    return {
        size: a.w * a.h * 4,
        load: (cb) => Pics.inflate(a, data, (e, idx) => { if (e || SRC || !tip) cb(e, { idx }); else Pics.inflate(B, data, (e2, b) => cb(e2, { idx, b })); }),
        make: function* (got) {
            const b0 = tip ? got.b : got.idx;
            if (!SRC && b0) { const s = yield* Pics.unpack(B, b0, data); SRC = { w: B.w, h: B.h, d: s }; } else if (!SRC) SRC = dec(B);      // (let go meanwhile)
            const d = yield* Pics.unpack(a, got.idx, data);
            return (yield* cleanSteps({ w: a.w, h: a.h, d }, tip ? T.x : 0, tip ? T.y : 0)).d;
        },
    };
};
/** base() -> { w, h, d }; frame(tip 1|2, i) -> { w, h, d, x, y } (decoded once), or null. */
module.exports.base = () => {
    if (cache.base !== undefined) return cache.base;
    SRC = dec(module.exports.baseImg);
    const b = SRC && { w: SRC.w, h: SRC.h, d: new Uint8Array(SRC.d) };
    return (cache.base = clean(b, 0, 0));
};
module.exports.frame = (tip, i) => {
    const k = tip + ':' + i;
    if (cache[k] !== undefined) return cache[k];
    module.exports.base();      // (the base first: the frames are cleaned against it)
    const T = module.exports['tip' + tip], f = T && T.frames[i] && dec(T.frames[i]);
    return (cache[k] = f ? clean(Object.assign(f, { x: T.x, y: T.y }), T.x, T.y) : null);
};
/** the decoded pictures let go (decoded again when next drawn) */
module.exports.release = () => { Object.keys(cache).forEach((k) => delete cache[k]); SRC = null; FAR = null; };
