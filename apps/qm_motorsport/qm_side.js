'use strict';
/**
 * qm_side.js - the design's left page rail: the Schnimo badge on top, then the pages as icon + name,
 * the open one gold with a glowing gold bar at its left edge. On iDrive 8 the page is centred on a much wider
 * screen; the rail goes in the empty room on its left (main.js works out the room from cv.place), so the pages
 * keep their full width. Drawn by the caller inside its transform (local x 0 = the screen area's left edge).
 *
 *   drawSide(cv, G, { w, top, bottom, items: [{ name, icon }], sel, focus (the index the controller is on), pick(i), offX, glow })
 *     offX: local x -> the page's x for touch targets (the targets are in page px)
 */
const GOLD = '#f5b814', DIM = '#8c9097', BG = '#08090b';

/** 24 x 24 icon strokes after the design's (a few points each), drawn at (cx, cy) with scale k. */
const ICONS = {
    dash: (cv, P, c) => { cv.polyline(P.arc(12, 16, 8, 180, 360), P.w, c); cv.line(...P.pt(12, 16), ...P.pt(16, 11), P.w, c); },
    // an exhaust: the silencer (a pill) and its tailpipe with a slash-cut tip
    exhaust: (cv, P, c) => { cv.polyline([P.pt(6.5, 8)].concat([P.pt(12, 8)]).concat(P.arc(12, 12, 4, 270, 450)).concat([P.pt(6.5, 16)]).concat(P.arc(6.5, 12, 4, 90, 270)), P.w, c); cv.polyline([P.pt(16, 10.5), P.pt(21, 10.5), P.pt(22.5, 14.5), P.pt(16, 14.5)], P.w, c); },
    engine: (cv, P, c) => { cv.polyline([P.pt(5, 9), P.pt(9, 9), P.pt(10, 7), P.pt(15, 7), P.pt(16, 9), P.pt(19, 9), P.pt(19, 17), P.pt(5, 17), P.pt(5, 9)], P.w, c); cv.line(...P.pt(2, 11), ...P.pt(2, 15), P.w, c); cv.line(...P.pt(22, 11), ...P.pt(22, 15), P.w, c); },
    // a turbo: the compressor housing's snail, its outlet and the wheel's hub
    turbo: (cv, P, c) => { cv.polyline(P.arc(11, 13, 7.5, 0, 270).concat([P.pt(20.5, 5.5), P.pt(20.5, 10), P.pt(18.3, 10)]), P.w, c); cv.polyline(P.arc(11, 13, 2.4, 0, 360), P.w, c); [30, 150, 270].forEach((a) => { const r = a * Math.PI / 180; cv.line(...P.pt(11 + Math.cos(r) * 2.4, 13 + Math.sin(r) * 2.4), ...P.pt(11 + Math.cos(r + 0.7) * 6, 13 + Math.sin(r + 0.7) * 6), P.w * 0.8, c); }); },
    thermal: (cv, P, c) => { cv.polyline([P.pt(10, 14), P.pt(10, 4)].concat(P.arc(12, 4, 2, 180, 360)).concat([P.pt(14, 14)]), P.w, c); cv.polyline(P.arc(12, 17, 4, -50, 230), P.w, c); cv.line(...P.pt(12, 9), ...P.pt(12, 15), P.w * 1.25, c); },
    fuel: (cv, P, c) => { cv.polyline([P.pt(4, 21), P.pt(4, 5), P.pt(13, 5), P.pt(13, 21)], P.w, c); cv.line(...P.pt(2, 21), ...P.pt(15, 21), P.w, c); cv.line(...P.pt(4, 11), ...P.pt(13, 11), P.w, c); cv.polyline([P.pt(13, 9), P.pt(17, 11), P.pt(17, 17), P.pt(19, 17), P.pt(19, 8), P.pt(17, 6)], P.w, c); },
    chassis: (cv, P, c) => { cv.polyline(P.arc(12, 12, 8, 0, 360), P.w, c); cv.polyline(P.arc(12, 12, 2.5, 0, 360), P.w, c); cv.line(...P.pt(12, 4), ...P.pt(12, 9.5), P.w, c); cv.line(...P.pt(5, 15.5), ...P.pt(10, 13.3), P.w, c); cv.line(...P.pt(19, 15.5), ...P.pt(14, 13.3), P.w, c); },
    logger: (cv, P, c) => { cv.polyline([P.pt(3, 17), P.pt(8, 11), P.pt(12, 14), P.pt(17, 7), P.pt(21, 11)], P.w, c); },
    tune: (cv, P, c) => { cv.polyline(P.arc(12, 13, 9, 180, 360), P.w, c); cv.line(...P.pt(12, 13), ...P.pt(17, 7), P.w, c); cv.line(...P.pt(5, 18), ...P.pt(19, 18), P.w, c); cv.polyline([P.pt(7, 21), P.pt(10, 18)], P.w, c); },
    faults: (cv, P, c) => { cv.polyline([P.pt(12, 3), P.pt(22, 20), P.pt(2, 20), P.pt(12, 3)], P.w, c); cv.line(...P.pt(12, 9), ...P.pt(12, 14), P.w * 1.1, c); cv.line(...P.pt(12, 16.5), ...P.pt(12, 17.5), P.w * 1.1, c); },
    settings: (cv, P, c) => {
        cv.polyline(P.arc(12, 12, 3, 0, 360), P.w, c);
        const pts = [];
        for (let i = 0; i < 16; i++) { const a = (i * 22.5 - 11.25) * Math.PI / 180, r = i % 2 ? 6.5 : 9; pts.push(P.pt(12 + Math.cos(a) * r, 12 + Math.sin(a) * r)); }
        pts.push(pts[0]); cv.polyline(pts, P.w * 0.92, c);
    },
    mix: (cv, P, c) => { cv.polyline(P.arc(12, 14, 6, -30, 210).concat([P.pt(12, 3)]).concat([P.arc(12, 14, 6, -30, -30)[0]]), P.w, c); },
};
function pen(cx, cy, k) {
    const pt = (x, y) => [cx + (x - 12) * k, cy + (y - 12) * k];
    return {
        pt, w: Math.max(2.2, 2 * k),     // the stroke grows a little with the icon
        arc: (x, y, r, a0, a1) => { const out = [], n = Math.max(6, Math.round(Math.abs(a1 - a0) / 15)); for (let i = 0; i <= n; i++) { const a = (a0 + (a1 - a0) * i / n) * Math.PI / 180; out.push(pt(x + Math.cos(a) * r, y + Math.sin(a) * r)); } return out; },
    };
}

/**
 * The logo as a layer of filled runs (one row of same-colour pixels each, pre-mixed over the ground's colour): the
 * kit's renderer (mgu-render/1) takes no pixel images, so the picture is drawn as rectangles once, into a layer.
 * em: the logo at the very pixels it takes on the screen. The renderer draws every layer at the screen's own scale
 * (cv.place.scale: s) and puts it down 1:1, whatever cv.xf says, so its runs are recorded in units of 1 / s: each lands
 * on whole pixels, and the logo is em.w pixels wide. (1.2.2 recorded pixels: the logo came out s times too big.)
 * glow (rail): a soft light round the strokes.
 */
const LIGHT = [30, 150, 255];
let mstyle = null;
const railRgb = () => ((mstyle || (mstyle = require('./qm_mstyle'))).on() ? [6, 10, 19] : [8, 9, 11]);      // (the rail's colour as it is shown)
function blur(a, w, h, r) {      // (a box each way, twice)
    for (let q = 0; q < 2; q++) [[w, h, 1, w], [h, w, w, 1]].forEach((p) => {
        const n = p[0], out = new Float32Array(a.length);
        for (let j = 0; j < p[1]; j++) {
            let sum = 0;
            for (let i = -r; i < n; i++) {
                if (i + r < n) sum += a[j * p[3] + (i + r) * p[2]];
                if (i - r - 1 >= 0) sum -= a[j * p[3] + (i - r - 1) * p[2]];
                if (i >= 0) out[j * p[3] + i * p[2]] = sum / (2 * r + 1);
            }
        }
        a = out;
    });
    return a;
}
function logoRuns(em, bg, glow) {
    const out = [], Q = 6, n = em.w * em.h, A = new Float32Array(n);
    for (let i = 0; i < n; i++) A[i] = em.d[i * 4 + 3] / 255;
    const B = glow ? blur(A, em.w, em.h, Math.max(2, Math.round(em.w * 0.035))) : null, px = new Int32Array(n);
    for (let i = 0; i < n; i++) {
        const g = B ? Math.max(0, B[i] - 0.02) * 0.3 : 0, a = A[i];
        if (a < 0.02 && g < 0.008) { px[i] = -1; continue; }
        const c = [0, 1, 2].map((k) => { const v = bg[k] * (1 - g) + LIGHT[k] * g; return Math.min(255, Math.round((em.d[i * 4 + k] * a + v * (1 - a)) / (a > 0.02 ? Q : 2)) * (a > 0.02 ? Q : 2)); });
        px[i] = (c[0] << 16) | (c[1] << 8) | c[2];
    }
    for (let y = 0; y < em.h; y++) for (let x = 0, e; x < em.w; x = e) {
        const c = px[y * em.w + x];
        for (e = x + 1; e < em.w && px[y * em.w + e] === c; e++);
        if (c >= 0) out.push([x, y, e - x, [c >> 16, (c >> 8) & 255, c & 255]]);
    }
    return out;
}
const runsOf = {};
function logoLayer(G, em, bg, glow, s) {
    const key = ['qm.logo', em.w, em.h, bg.join('_'), glow ? 'g' : '', s].join('.');
    return G.layer(key, em.w / s, em.h / s, (c) => (runsOf[key] || (runsOf[key] = logoRuns(em, bg, glow))).forEach((r) => c.fillRect(r[0] / s, r[1] / s, r[2] / s, 1 / s, r[3])));
}
/**
 * The big logo, h screen pixels high with its margin (the Christmas easter egg's night sky, bg) as a layer:
 * { L, w, h } (screen pixels) to blit at a corner given by cv.xf, or null. s: the screen's scale. It can't be drawn
 * smaller or bigger than that: layers ignore the xf's scale.
 */
function bigBadge(G, bg, h, s) {
    const k = h / 130, em = art_().pad(Math.round(152 * k), Math.round(h), Math.round(128 * k));
    return em && { L: logoLayer(G, em, bg, false, s), w: em.w, h: em.h };
}
/** Each row's strokes of the logo [[left, right], ...], for the sweep to stay on them. */
let rows = null, rowsEm = null;
function logoRows(em) {
    if (rows && rowsEm === em) return rows;
    rowsEm = em; rows = [];
    for (let y = 0; y < em.h; y++) {
        const out = [];
        for (let x = 0, l = -1; x <= em.w; x++) {
            const on = x < em.w && em.d[(y * em.w + x) * 4 + 3] > 140;
            if (on && l < 0) l = x;
            if (!on && l >= 0) { out.push([l, x]); l = -1; }
        }
        rows.push(out);
    }
    return rows;
}
/** The glow sweep: a slanted band of light crossing the logo every few seconds (soft edges, bright core), only on its strokes. */
const SWEEP_MS = 4200, PASS_MS = 1100;
function sweep(cv, em, now, s) {
    const t = (now % SWEEP_MS) / PASS_MS;
    if (t > 1) return;
    const ease = t * t * (3 - 2 * t), slope = 0.45, span = em.w + em.h * slope + 40 * s;
    const head = -20 * s + ease * span;           // the band's centre at the logo's top row
    const fade = Math.sin(t * Math.PI);       // in and out
    const bands = [[13 * s, 18], [7 * s, 34], [2.5 * s, 70]];     // [half width, alpha] soft to bright
    logoRows(em).forEach((row, y) => {
        const c = head - y * slope + em.h * slope * 0.5;
        row.forEach((q) => bands.forEach((b) => {
            const a = Math.max(q[0], Math.round(c - b[0])), z = Math.min(q[1], Math.round(c + b[0]));
            if (z > a) cv.fillRect(a, y, z - a, 1, [225, 246, 255, Math.round(b[1] * fade)]);
        }));
    });
}

/** The logo at the rail's top, 84 units wide in a box of 100, at the screen's own pixels (s a unit, oy: the page's top). */
function badge(cv, G, x, y, glow, s, oy) {
    const H = 100, n = Math.round(H * s), em = art_().pad(n, n, Math.round(84 * s));
    if (!em || typeof cv.blit !== 'function' || typeof cv.xf !== 'function') return 0;
    cv.xf(1, Math.round((x - H / 2) * s), Math.round(oy + y * s));       // (the sweep: the screen's own pixels, not the page's units)
    cv.blit(logoLayer(G, em, railRgb(), glow, s), 0, 0);
    if (glow) sweep(cv, em, Date.now(), s);
    cv.xf(s, 0, oy);
    return H;
}

const Motion = require('./qm_motion');
let art__ = null;
const art_ = () => art__ || (art__ = require('./qm_art'));      // (needs this file itself: looked up once, not for every card drawn)
let selFrom = -1, selTo = -1, selAt = 0, selNow = 0;
function drawSide(cv, G, o) {
    const w = o.w, top = o.top, bot = o.bottom, cx = w / 2, n = o.items.length;
    cv.fillRect(0, top, w, bot - top, BG);
    cv.fillRect(w - 1, top, 1, bot - top, [255, 255, 255, 18]);
    const bh = badge(cv, G, cx, top + 10, o.glow !== false, o.s || 1, o.oy || 0);
    // the badge is tapped too (the Christmas easter egg: 5 taps), by touch only: the controller passes it by
    if (o.logoTap && typeof cv.target === 'function') cv.target(cx - w / 2 + 8 + (o.offX || 0), top + 4, w - 16, bh + 12, o.logoTap, 'side.logo', 12, 0, 'touch');
    // icons only, evenly spaced under the badge; the open page: its icon gold, a gold bar at the rail's edge and a
    // soft gold tile behind it; the others a quiet grey
    const chip = o.chip ? 34 : 0;
    const y0 = top + 10 + bh + 14, ih = Math.min(70, (bot - 6 - chip - y0) / n), ts = Math.min(60, ih - 4);
    // a status chip at the rail's foot (OBD SHARED: another tool on the OBD port, qm_share.js)
    if (o.chip) { cv.roundRect(8, bot - 32, w - 16, 26, 6, [255, 122, 26, 46]); cv.text(o.chip, cx, bot - 14, 12, '#ff9a4a', { align: 'center', font: 'bold', spacing: 0.15 }); }
    // the open page's mark (the bar at the edge and the soft tile) glides to a newly picked page (qm_motion.js)
    if (o.sel !== selTo) { selFrom = selTo < 0 ? o.sel : selNow; selTo = o.sel; selAt = Date.now(); }
    const sk = Motion.ease(Motion.since(selAt) / 260);
    selNow = selFrom + (selTo - selFrom) * sk;
    if (selTo >= 0 && selTo < n) {
        const sy = y0 + selNow * ih + ih / 2;
        cv.fillRect(0, sy - ts / 2, 4, ts, GOLD);
        cv.roundRect(cx - ts / 2, sy - ts / 2, ts, ts, 10, [245, 184, 20, 30]);
    }
    o.items.forEach((it, i) => {
        const y = y0 + i * ih, on = i === o.sel, c = on ? GOLD : '#8a8e95', iy = y + ih / 2;
        // a press: a ring spreading from the icon's tile and fading
        const pk = Motion.pulseK('rail.' + i);
        if (pk >= 0) {
            const e = Motion.ease(pk), g = 2 + 9 * e, a = Math.round(200 * (1 - e));
            cv.strokeRoundRect(cx - ts / 2 - g, iy - ts / 2 - g, ts + 2 * g, ts + 2 * g, 10 + g, 2.5, [245, 184, 20, a]);
            cv.roundRect(cx - ts / 2, iy - ts / 2, ts, ts, 10, [245, 184, 20, Math.round(70 * (1 - e))]);
        }
        const foc = i === o.focus, k = Math.min(2.05, ts / 26) * (foc ? 1.14 : 1), draw = ICONS[it.icon];
        if (draw && foc) {
            // the iDrive controller on it: the icon itself lights up, a little bigger, bright, with a glow that follows
            // its own lines (the same strokes, wider and faint, under it)
            const P = pen(cx, iy, k), w0 = P.w;
            [[w0 * 4.2, 0.07], [w0 * 3, 0.12], [w0 * 1.9, 0.22]].forEach((g) => { P.w = g[0]; draw(cv, P, [245, 184, 20, Math.round(255 * g[1])]); });
            P.w = w0 * 1.1;
            draw(cv, P, on ? '#fff3cf' : '#ffffff');
        } else if (draw) draw(cv, pen(cx, iy, k), c);
        // the touch target (the controller's mark is drawn round it): a tile round the icon
        if (o.pick && typeof cv.target === 'function') cv.target(cx - ts / 2 + (o.offX || 0), iy - ts / 2, ts, ts, () => o.pick(i), 'side.' + i, ts / 2, 0, 'self', on);
    });
}

module.exports = { drawSide, ICONS, bigBadge };
