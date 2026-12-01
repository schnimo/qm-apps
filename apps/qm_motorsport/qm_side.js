'use strict';
/**
 * qm_side.js - the design's left page rail: the Queensland Motorsport badge on top, then the pages as icon + name,
 * the open one gold with a glowing gold bar at its left edge. On iDrive 8 the page is centred on a much wider
 * screen; the rail goes in the empty room on its left (main.js works out the room from cv.place), so the pages
 * keep their full width. Drawn by the caller inside its transform (local x 0 = the screen area's left edge).
 *
 *   drawSide(cv, G, { w, top, bottom, items: [{ name, icon }], sel, pick(i), offX })
 *     offX: local x -> the page's x for touch targets (the targets are in page px)
 */
const GOLD = '#f5b814', DIM = '#8c9097', BG = '#08090b';
const BADGE_ID = 0x514d02;
let badgeSet = false;

/** 24 x 24 icon strokes after the design's (a few points each), drawn at (cx, cy) with scale k. */
const ICONS = {
    dash: (cv, P, c) => { cv.polyline(P.arc(12, 16, 8, 180, 360), 2.4, c); cv.line(...P.pt(12, 16), ...P.pt(16, 11), 2.4, c); },
    exhaust: (cv, P, c) => { cv.polyline([P.pt(3, 10), P.pt(14, 10)].concat(P.arc(14, 13, 3, 270, 450)).concat([P.pt(3, 16), P.pt(3, 10)]), 2.4, c); cv.line(...P.pt(17.5, 11), ...P.pt(21, 11), 2.4, c); cv.line(...P.pt(17.5, 15), ...P.pt(21, 15), 2.4, c); },
    engine: (cv, P, c) => { cv.polyline([P.pt(5, 9), P.pt(9, 9), P.pt(10, 7), P.pt(15, 7), P.pt(16, 9), P.pt(19, 9), P.pt(19, 17), P.pt(5, 17), P.pt(5, 9)], 2.4, c); cv.line(...P.pt(2, 11), ...P.pt(2, 15), 2.4, c); cv.line(...P.pt(22, 11), ...P.pt(22, 15), 2.4, c); },
    thermal: (cv, P, c) => { cv.polyline([P.pt(10, 14), P.pt(10, 4)].concat(P.arc(12, 4, 2, 180, 360)).concat([P.pt(14, 14)]), 2.4, c); cv.polyline(P.arc(12, 17, 4, -50, 230), 2.4, c); cv.line(...P.pt(12, 9), ...P.pt(12, 15), 3, c); },
    fuel: (cv, P, c) => { cv.polyline([P.pt(4, 21), P.pt(4, 5), P.pt(13, 5), P.pt(13, 21)], 2.4, c); cv.line(...P.pt(2, 21), ...P.pt(15, 21), 2.4, c); cv.line(...P.pt(4, 11), ...P.pt(13, 11), 2.4, c); cv.polyline([P.pt(13, 9), P.pt(17, 11), P.pt(17, 17), P.pt(19, 17), P.pt(19, 8), P.pt(17, 6)], 2.4, c); },
    chassis: (cv, P, c) => { cv.polyline(P.arc(12, 12, 8, 0, 360), 2.4, c); cv.polyline(P.arc(12, 12, 2.5, 0, 360), 2.4, c); cv.line(...P.pt(12, 4), ...P.pt(12, 9.5), 2.4, c); cv.line(...P.pt(5, 15.5), ...P.pt(10, 13.3), 2.4, c); cv.line(...P.pt(19, 15.5), ...P.pt(14, 13.3), 2.4, c); },
    mix: (cv, P, c) => { cv.polyline(P.arc(12, 14, 6, -30, 210).concat([P.pt(12, 3)]).concat([P.arc(12, 14, 6, -30, -30)[0]]), 2.4, c); },
};
function pen(cx, cy, k) {
    const pt = (x, y) => [cx + (x - 12) * k, cy + (y - 12) * k];
    return {
        pt,
        arc: (x, y, r, a0, a1) => { const out = [], n = Math.max(6, Math.round(Math.abs(a1 - a0) / 15)); for (let i = 0; i <= n; i++) { const a = (a0 + (a1 - a0) * i / n) * Math.PI / 180; out.push(pt(x + Math.cos(a) * r, y + Math.sin(a) * r)); } return out; },
    };
}

function badge(cv, x, y) {
    const em = require('./qm_art').get('badge100');
    if (!em) return 0;
    if (typeof cv.image === 'function') {
        // the image op draws without blending: the badge pre-mixed over the rail's colour
        if (!badgeSet) {
            const b = [8, 9, 11], out = new Uint8Array(em.d.length);
            for (let i = 0; i < out.length; i += 4) { const a = em.d[i + 3] / 255; for (let k = 0; k < 3; k++) out[i + k] = Math.round(em.d[i + k] * a + b[k] * (1 - a)); out[i + 3] = 255; }
            require('./kit/record').setImage(BADGE_ID, em.w, em.h, out); badgeSet = true;
        }
        cv.image(BADGE_ID, x - em.w / 2, y, em.w, em.h);
    } else if (typeof cv.blit === 'function') cv.blit(em, x - em.w / 2, y);
    return em.h;
}

function drawSide(cv, G, o) {
    const w = o.w, top = o.top, bot = o.bottom, cx = w / 2, n = o.items.length;
    cv.fillRect(0, top, w, bot - top, BG);
    cv.fillRect(w - 1, top, 1, bot - top, [255, 255, 255, 18]);
    const bh = badge(cv, cx, top + 12);
    const y0 = top + 12 + bh + 10, ih = Math.min(84, (bot - 8 - y0) / n);
    o.items.forEach((it, i) => {
        const y = y0 + i * ih, on = i === o.sel, c = on ? GOLD : DIM;
        if (on) {
            cv.fillRect(0, y + ih * 0.18, 5, ih * 0.64, GOLD);
            cv.fillRect(5, y + ih * 0.18, 10, ih * 0.64, [245, 184, 20, 40]);
        }
        const k = Math.min(1.5, ih / 50), draw = ICONS[it.icon];
        if (draw) draw(cv, pen(cx, y + ih * 0.38, k), c);
        cv.text(it.name, cx, y + ih * 0.38 + 14 * k + 16, 14, c, { align: 'center', font: 'bold', spacing: 0.25 });
        if (o.pick && typeof cv.target === 'function') cv.target(0 + (o.offX || 0), y, w, ih, () => o.pick(i), 'side.' + i);
    });
}

module.exports = { drawSide, ICONS };
