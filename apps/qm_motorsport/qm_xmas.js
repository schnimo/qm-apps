'use strict';
/**
 * qm_xmas.js - the Queensland Motorsport Christmas easter egg: tap the QM badge in the page menu 5 times.
 * 7 s, across three screens: Santa's sleigh flies across the head-up display, then the instrument cluster, then
 * lands on the centre screen, where the QM wordmark and MERRY CHRISTMAS come up under a snowy night sky.
 *
 * Plain 2D drawing, the same calls on the kit's recorder (centre screen) and canvas (cluster, HUD): fillRect,
 * circle, quad, fill, polyline, text. e: ms since the start.
 *   TIMES          when each screen has the sleigh
 *   drawSleigh     the sleigh: Santa waving, his sack, two reindeer (Rudolph's nose aglow), legs galloping
 *   drawMain       the centre screen's whole 7 s (sky, snow, hills, the sleigh's landing, the wordmark)
 *   drawHud        the HUD's part (see-through dark: only the sleigh, its sparkles and HO HO HO)
 *   drawCluster    the cluster's part (the popup, 600 x 470: night sky in a frame, the sleigh across it)
 */
const GOLD = '#f5b814', CREAM = '#f4f0e6', RED = '#e5172f';
const MS = 7000;
const TIMES = { hud: [0, 2600], cluster: [2100, 4900], main: [4400, MS] };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const ease = (f) => (f < 0.5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2);
const A = (rgb, a) => [rgb[0], rgb[1], rgb[2], Math.round(clamp(a, 0, 1) * 255)];

/** The sleigh at x, y (the sleigh's back runner end), s: scale, t: ms (animation), al: 0..1 */
function drawSleigh(cv, x, y, s, t, al) {
    al = al == null ? 1 : al;
    const P = (px, py) => [x + px * s, y + py * s];
    const W = (w) => Math.max(1, w * s);
    const c = (rgb) => A(rgb, al);
    // the sparkle trail behind
    for (let i = 0; i < 14; i++) {
        const tx = -18 - i * 11, ty = 8 + Math.sin(t / 120 + i) * 6, r = (3.2 - i * 0.18);
        cv.circle(...P(tx, ty), Math.max(0.6, r * s), A([255, 214, 90], al * (1 - i / 14)));
    }
    // reindeer (two), galloping, ahead of the sleigh on gold harness lines
    for (let i = 1; i >= 0; i--) {
        const bx = 108 + i * 64, by = -8 + Math.sin(t / 140 + i * 1.7) * 4, g = Math.sin(t / 90 + i * 2);
        cv.polyline([P(72, 2), P(bx - 6, by + 2)], W(1.6), c([245, 184, 20]));
        // legs
        [[0, 1], [6, -1], [22, 1], [28, -1]].forEach((l) => {
            const lx = bx + l[0], a = g * 0.6 * l[1];
            cv.polyline([P(lx, by + 8), P(lx + Math.sin(a) * 9, by + 8 + Math.cos(a) * 12)], W(3), c([96, 58, 26]));
        });
        // body, neck, head
        cv.circle(...P(bx + 4, by + 2), 10 * s, c([139, 90, 43]));
        cv.circle(...P(bx + 22, by + 1), 11 * s, c([139, 90, 43]));
        cv.fillRect(...P(bx + 4, by - 8), 18 * s, 18 * s, c([139, 90, 43]));
        cv.circle(...P(bx - 6, by - 2), 3.5 * s, c([245, 240, 230]));                        // tail
        cv.quad([P(bx + 26, by - 6), P(bx + 34, by - 18), P(bx + 40, by - 14), P(bx + 32, by + 2)], c([139, 90, 43]));
        cv.circle(...P(bx + 40, by - 18), 7 * s, c([150, 98, 48]));                          // head
        cv.circle(...P(bx + 42, by - 21), 1.6 * s, c([20, 16, 12]));                         // eye
        // antlers
        cv.polyline([P(bx + 37, by - 24), P(bx + 33, by - 36), P(bx + 27, by - 40)], W(2), c([222, 196, 150]));
        cv.polyline([P(bx + 34, by - 31), P(bx + 39, by - 37)], W(2), c([222, 196, 150]));
        cv.polyline([P(bx + 42, by - 25), P(bx + 44, by - 37), P(bx + 50, by - 41)], W(2), c([222, 196, 150]));
        // the nose: the lead one is Rudolph
        if (i === 1) {
            const glow = 0.5 + 0.5 * Math.sin(t / 110);
            cv.circle(...P(bx + 47, by - 17), (6 + 3 * glow) * s, A([255, 40, 40], al * 0.25));
            cv.circle(...P(bx + 47, by - 17), 3.4 * s, c([255, 50, 50]));
        } else cv.circle(...P(bx + 47, by - 17), 2.6 * s, c([40, 26, 16]));
    }
    // the sleigh: red body with a curl at the back, a gold runner
    cv.quad([P(0, -6), P(62, -6), P(72, 14), P(6, 20)], c([214, 24, 40]));
    cv.circle(...P(2, -6), 8 * s, c([214, 24, 40]));
    cv.fillRect(...P(4, 6), 62 * s, 3 * s, c([245, 184, 20]));
    cv.polyline([P(-6, 28), P(70, 28), P(78, 22), P(80, 16)], W(3), c([245, 184, 20]));
    cv.polyline([P(14, 20), P(14, 28)], W(2.4), c([245, 184, 20]));
    cv.polyline([P(56, 18), P(56, 28)], W(2.4), c([245, 184, 20]));
    // the sack of presents
    cv.circle(...P(16, -14), 14 * s, c([130, 86, 46]));
    cv.fillRect(...P(10, -32), 8 * s, 8 * s, c([61, 220, 132]));
    cv.fillRect(...P(19, -34), 7 * s, 9 * s, c([245, 184, 20]));
    // Santa: red coat, black belt, face, white beard, hat with pompom, waving
    cv.circle(...P(42, -18), 14 * s, c([214, 24, 40]));
    cv.fillRect(...P(29, -16), 26 * s, 4 * s, c([25, 22, 20]));
    cv.fillRect(...P(40, -17), 5 * s, 6 * s, c([245, 184, 20]));
    cv.circle(...P(46, -36), 8 * s, c([242, 200, 160]));
    cv.circle(...P(48, -29), 7.5 * s, c([250, 250, 250]));
    cv.circle(...P(52, -38), 1.3 * s, c([30, 24, 20]));
    cv.quad([P(37, -41), P(55, -41), P(44, -54), P(40, -52)], c([214, 24, 40]));
    cv.polyline([P(43, -53), P(33, -57)], W(4), c([214, 24, 40]));
    cv.circle(...P(32, -57), 4 * s, c([250, 250, 250]));
    cv.fillRect(...P(36, -44), 20 * s, 4.5 * s, c([250, 250, 250]));
    const wave = Math.sin(t / 130) * 7;
    cv.polyline([P(52, -22), P(62, -34 + wave)], W(5), c([214, 24, 40]));
    cv.circle(...P(63, -36 + wave), 4 * s, c([25, 22, 20]));
}

/** Falling snow over w x h; n flakes; al: 0..1 */
function snow(cv, w, h, t, n, al, x0, y0) {
    x0 = x0 || 0; y0 = y0 || 0;
    for (let i = 0; i < n; i++) {
        const sp = 30 + (i * 37) % 50, r = 1.2 + (i % 4) * 0.7;
        const x = x0 + ((i * 137.5) % w + Math.sin(t / 900 + i) * 18 + w) % w;
        const y = y0 + ((i * 89.3) % h + t / 1000 * sp) % h;
        cv.circle(x, y, r, [255, 255, 255, Math.round(255 * al * (0.45 + (i % 3) * 0.2))]);
    }
}
function stars(cv, w, h, t, n, al, x0, y0) {
    for (let i = 0; i < n; i++) {
        const x = (x0 || 0) + (i * 211.7) % w, y = (y0 || 0) + (i * 97.3) % (h * 0.6), tw = 0.4 + 0.6 * Math.abs(Math.sin(t / 400 + i * 1.3));
        cv.circle(x, y, 1 + (i % 3) * 0.5, [255, 246, 214, Math.round(255 * al * tw)]);
    }
}
function sky(cv, x, y, w, h, al) {
    const top = [6, 16, 40], bot = [20, 48, 92], n = 14;
    for (let i = 0; i < n; i++) {
        const f = i / (n - 1), col = [0, 1, 2].map((k) => Math.round(top[k] + (bot[k] - top[k]) * f));
        cv.fillRect(x, y + Math.floor(i * h / n), w, Math.ceil(h / n) + 1, A(col, al));
    }
}

/** The centre screen, W x H, the whole 7 s (e ms). */
function drawMain(cv, W, H, e) {
    const al = clamp(e / 350, 0, 1) * clamp((MS - e) / 450, 0, 1), t = e;
    sky(cv, 0, 0, W, H, 0.97 * al);
    stars(cv, W, H, t, 70, al);
    cv.circle(W - 210, 110, 52, A([255, 248, 220], al * 0.95));                  // the moon
    cv.circle(W - 190, 98, 50, A([16, 38, 78], al));                              // (a crescent)
    // a warm glow where the wordmark comes up (under the hills)
    const g0 = e >= TIMES.main[0] ? clamp((e - TIMES.main[0] - 500) / 700, 0, 1) * al : 0;
    for (let i = 0; i < 8; i++) if (g0 > 0) cv.circle(W / 2, H * 0.5 + 10, 230 - i * 24, A([245, 184, 20], g0 * 0.045));
    // snowy hills, a little town's lights
    cv.fill([[0, H - 90], [W * 0.18, H - 140], [W * 0.38, H - 100], [W * 0.6, H - 150], [W * 0.82, H - 105], [W, H - 135], [W, H], [0, H]], A([226, 236, 250], al));
    cv.fill([[0, H - 50], [W * 0.25, H - 80], [W * 0.5, H - 55], [W * 0.75, H - 85], [W, H - 60], [W, H], [0, H]], A([245, 249, 255], al));
    for (let i = 0; i < 9; i++) cv.fillRect(W * (0.08 + i * 0.1), H - 120 + (i % 3) * 12, 8, 8, A([255, 214, 90], al * (0.6 + 0.4 * Math.sin(t / 300 + i))));
    snow(cv, W, H, t, 90, al * 0.9);
    // before the sleigh comes: HO HO HO and where to look
    if (e < TIMES.main[0]) {
        const f = clamp((e - 300) / 600, 0, 1) * clamp((TIMES.main[0] - e) / 400, 0, 1);
        cv.text('HO HO HO!', W / 2, H / 2 - 10, 72, A([255, 255, 255], f * al), { align: 'center', font: 'bold', spacing: 0.1 });
        cv.text(e < TIMES.cluster[0] ? 'LOOK UP AT THE HEAD-UP DISPLAY' : 'NOW ON YOUR CLUSTER', W / 2, H / 2 + 40, 22, A([245, 184, 20], f * al), { align: 'center', font: 'bold', spacing: 0.3 });
        return;
    }
    // the sleigh swoops in from the left and up over the wordmark, then on out to the right
    const f = clamp((e - TIMES.main[0]) / (MS - TIMES.main[0]), 0, 1);
    const sx = -420 + (W + 600) * ease(f), sy = H * 0.42 - Math.sin(f * Math.PI) * H * 0.22;
    // the wordmark, a gold underline, MERRY CHRISTMAS
    const g = clamp((e - TIMES.main[0] - 500) / 700, 0, 1) * al;
    if (g > 0) {
        const cy = H * 0.5;
        cv.text('QUEENSLAND', W / 2 - 10, cy, 64, A([247, 244, 236], g), { align: 'right', font: 'bold', spacing: 0.06 });
        cv.text('MOTORSPORT', W / 2 + 10, cy, 64, A([245, 184, 20], g), { font: 'bold', spacing: 0.06 });
        cv.quad([[W / 2 - 360, cy + 18], [W / 2 + 370, cy + 18], [W / 2 + 362, cy + 26], [W / 2 - 368, cy + 26]], A([245, 184, 20], g));
        const m = clamp((e - TIMES.main[0] - 1100) / 600, 0, 1) * al;
        if (m > 0) {
            cv.text('MERRY CHRISTMAS', W / 2, cy + 86, 46, A([255, 70, 70], m), { align: 'center', font: 'bold', spacing: 0.2 });
            cv.text('FROM ALL OF US AT QUEENSLAND MOTORSPORT', W / 2, cy + 122, 18, A([244, 240, 230], m), { align: 'center', font: 'bold', spacing: 0.3 });
            // little gold sparkles round the words
            for (let i = 0; i < 16; i++) {
                const a = i / 16 * Math.PI * 2 + t / 700, rx = 420, ry = 110, tw = Math.abs(Math.sin(t / 200 + i));
                cv.circle(W / 2 + Math.cos(a) * rx, cy + 40 + Math.sin(a) * ry, 2 + 2 * tw, A([255, 214, 90], m * tw));
            }
        }
    }
    drawSleigh(cv, sx, sy, 1.55, t, al);
}

/** The HUD's part (w x h, dark is see-through): the sleigh across, sparkles, HO HO HO. */
function drawHud(cv, e) {
    const w = cv.w, h = cv.h;
    cv.clear([0, 0, 0, 0]);
    const f = clamp((e - TIMES.hud[0]) / (TIMES.hud[1] - TIMES.hud[0]), 0, 1);
    if (f <= 0 || f >= 1) return;
    snow(cv, w, h, e, 26, 0.8);
    cv.text('HO HO HO!', w / 2, 34, 26, A([255, 255, 255], Math.sin(f * Math.PI)), { align: 'center', font: 'bold', spacing: 0.1 });
    drawSleigh(cv, -280 + (w + 380) * f, h * 0.62 - Math.sin(f * Math.PI) * 30, 0.62, e, 1);
}

/** The cluster's part (the popup, 600 x 470): a framed night sky, snow, the sleigh across it. */
function drawCluster(cv, e) {
    const w = cv.w, h = cv.h;
    cv.clear([0, 0, 0, 0]);
    const f = clamp((e - TIMES.cluster[0]) / (TIMES.cluster[1] - TIMES.cluster[0]), 0, 1);
    if (f <= 0 || f >= 1) return;
    const al = clamp(f / 0.08, 0, 1) * clamp((1 - f) / 0.08, 0, 1);
    sky(cv, 0, 0, w, h, al);
    stars(cv, w, h, e, 40, al);
    cv.fill([[0, h - 70], [w * 0.3, h - 110], [w * 0.6, h - 80], [w, h - 120], [w, h], [0, h]], A([230, 240, 252], al));
    snow(cv, w, h, e, 50, al);
    cv.text('MERRY CHRISTMAS', w / 2, 60, 34, A([255, 255, 255], al), { align: 'center', font: 'bold', spacing: 0.15 });
    cv.text('QUEENSLAND MOTORSPORT', w / 2, 92, 18, A([245, 184, 20], al), { align: 'center', font: 'bold', spacing: 0.3 });
    drawSleigh(cv, -300 + (w + 420) * f, h * 0.58 - Math.sin(f * Math.PI) * 70, 1.05, e, al);
    cv.strokeRoundRect(1, 1, w - 2, h - 2, 25, 2, A([245, 184, 20], al * 0.6));
}

module.exports = { MS, TIMES, drawSleigh, drawMain, drawHud, drawCluster };
