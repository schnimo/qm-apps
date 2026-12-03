'use strict';
/**
 * qm_theme7.js - the whole iDrive 7 cluster in Queensland Motorsport's design (setting clusterTheme7), drawn on
 * cluster-render's `panel` target (1920 x 720, over the car's own gauges; iDrive 7 only: iDrive 8 has no panel).
 *
 *   speed dial (left) and rev dial (right), their needles turned by the renderer (effect layers with an animation
 *   each, a few bytes a change); the speed and the gear in the dials' middles; between them the QM badge, the shift
 *   lights, boost (value, bar, peak), lambda and throttle; along the bottom oil, coolant, gearbox and intake air.
 *
 * What is uploaded: the background once at half size (it is all soft gradients), the two dial faces once, and then
 * only the boxes of the readouts that changed (qm_cluster.js push). During a warning, a Check Control message or
 * with a door open the cluster itself takes the panel off screen and shows its own (cluster-render README,
 * "Warnings"); the panel comes back by itself after.
 *
 *   const T = require('./qm_theme7');
 *   T.LAYOUT                         where everything goes (the popups use T.LAYOUT.pop)
 *   T.drawBg(cv) / drawFace(cv, kind, o) / drawSpeed(cv, s) / drawGear(cv, s) / drawCentre(cv, s, flash) /
 *   drawBottom(cv, s)                the pictures, each on its own canvas
 *   T.angle(kind, v, o)              a needle's angle (degrees, clockwise from 12 o'clock)
 *   T.NEEDLE_FS                      the needles' shader
 */
const ART = require('./qm_art');

const GOLD = '#f5b814', CREAM = '#f4f0e6', RED = '#e5172f', ORANGE = '#ff7a1a', DIM = '#9ea2a9', TRACK = '#2a2d33', BLUE = '#5aa9ff', GREEN = '#3ddc84';
const isNum = (x) => typeof x === 'number' && isFinite(x);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const fmt = (v, d) => (isNum(v) ? v.toFixed(d) : '--');
const SK = 0.58;
const seg = (cv, x, y, w, h, c) => { const s = h * SK * 0.5; cv.quad([[x + s, y], [x + w + s, y], [x + w, y + h], [x, y + h]], c); };

const W = 1920, H = 720;
const DIAL = 600, R = 280, SWEEP = 120;              // the faces' size, the scale's radius, +-120 degrees
const LAYOUT = {
    W, H,
    faceL: { x: 90, y: 22, w: DIAL, h: DIAL }, faceR: { x: W - 90 - DIAL, y: 22, w: DIAL, h: DIAL },
    cL: [90 + DIAL / 2, 22 + DIAL / 2], cR: [W - 90 - DIAL / 2, 22 + DIAL / 2],
    hub: 118,                                        // the readout disc's radius in the dials' middles
    centre: { x: 700, y: 40, w: 520, h: 560 },
    bottom: { x: 330, y: 636, w: 1260, h: 76 },
    pop: { x: 660, y: 125, w: 600, h: 470 },         // a popup over the middle column
    needle: { w: 16, len: 262 },
};
LAYOUT.speedBox = { x: LAYOUT.cL[0] - LAYOUT.hub, y: LAYOUT.cL[1] - LAYOUT.hub, w: LAYOUT.hub * 2, h: LAYOUT.hub * 2 };
LAYOUT.gearBox = { x: LAYOUT.cR[0] - LAYOUT.hub, y: LAYOUT.cR[1] - LAYOUT.hub, w: LAYOUT.hub * 2, h: LAYOUT.hub * 2 };

/* a needle: a tapered bar, gold with a cream core, its pivot at the bottom middle (the quad's v 0 is the top) */
const NEEDLE_FS = `#version 100
precision mediump float;
uniform vec4 u_color;
varying vec2 v_uv;
void main() {
    float w = mix(0.35, 1.0, v_uv.y);
    float d = abs(v_uv.x - 0.5) * 2.0;
    float a = clamp((w - d) * 6.0, 0.0, 1.0) * smoothstep(0.0, 0.04, v_uv.y);
    vec3 c = mix(u_color.rgb, vec3(1.0, 0.97, 0.9), clamp(1.0 - d * 2.5, 0.0, 1.0) * 0.55);
    gl_FragColor = vec4(c * a * u_color.a, a * u_color.a);
}`;

/** The scales: speed to 260 km/h (160 mph), revs to the redline plus one or two thousand. */
function scale(kind, o) {
    if (kind === 'speed') return o.mph ? { max: 160, step: 10, label: 20 } : { max: 260, step: 10, label: 20 };
    const red = o.red || 7000, max = Math.max(7, Math.ceil(red / 1000) + 1);
    return { max, step: 0.5, label: 1, red: red / 1000 };
}
function angle(kind, v, o) {
    const sc = scale(kind, o);
    const x = kind === 'speed' ? v : (isNum(v) ? v / 1000 : 0);
    return -SWEEP + clamp(isNum(x) ? x / sc.max : 0, 0, 1) * SWEEP * 2;
}

/* ----------------------------------------------------------------- the background (drawn at half size: 960 x 360) */
function drawBg(cv) {
    const k = cv.w / W;
    cv.clear([6, 7, 9, 255]);
    cv.gradientRect(0, 0, cv.w, cv.h, [[0, [14, 15, 18, 255]], [0.55, [8, 9, 11, 255]], [1, [4, 4, 6, 255]]]);
    // the carbon weave, faint
    for (let y = 0; y < cv.h; y += 3) for (let x = (y / 3) % 2 ? 0 : 3; x < cv.w; x += 6) cv.fillRect(x, y, 3, 1, [255, 255, 255, 5]);
    // a gold glow behind each dial and a softer one behind the middle
    [LAYOUT.cL, LAYOUT.cR].forEach((c) => {
        for (let i = 0; i < 14; i++) cv.arc(c[0] * k, c[1] * k, 0, (R + 40 - i * 6) * k, 0, 360, [245, 184, 20, 3]);
    });
    // slanted gold rails top and bottom, as the app's page frame
    const rail = (y, x0, x1) => seg(cv, x0 * k, y * k, (x1 - x0) * k, 3 * k, [245, 184, 20, 150]);
    rail(16, 720, 1200);
    // the bottom bar's ground
    cv.roundRect(LAYOUT.bottom.x * k, LAYOUT.bottom.y * k, LAYOUT.bottom.w * k, LAYOUT.bottom.h * k, 10 * k, [255, 255, 255, 8]);
}

/* ----------------------------------------------------------------- a dial face (600 x 600, full size) */
function drawFace(cv, kind, o) {
    const sc = scale(kind, o), c = DIAL / 2;
    cv.clear([0, 0, 0, 0]);
    // the bezel: a dark disc, a thin gold rim, an inner ring
    cv.circle(c, c, R + 18, [10, 11, 13, 235]);
    cv.arc(c, c, R + 12, R + 16, -SWEEP - 6, SWEEP + 6, [245, 184, 20, 210]);
    cv.arc(c, c, R + 16, R + 18, SWEEP + 6, 360 - SWEEP - 6, [255, 255, 255, 30]);
    cv.arc(c, c, R - 30, R - 26, -SWEEP, SWEEP, [255, 255, 255, 26]);
    // the red zone (revs)
    if (sc.red) cv.arc(c, c, R - 22, R + 4, angle('rpm', sc.red * 1000, o), SWEEP, [229, 23, 47, 150]);
    // ticks and numbers
    for (let v = 0; v <= sc.max + 1e-6; v += sc.step) {
        const a = -SWEEP + v / sc.max * SWEEP * 2, t = a * Math.PI / 180, major = Math.abs(v / sc.label - Math.round(v / sc.label)) < 1e-6;
        const hot = sc.red && v >= sc.red - 1e-6;
        const r0 = major ? R - 34 : R - 18, r1 = R + 2;
        cv.line(c + Math.sin(t) * r0, c - Math.cos(t) * r0, c + Math.sin(t) * r1, c - Math.cos(t) * r1, major ? 5 : 2.5, hot ? RED : major ? CREAM : [200, 204, 210, 170]);
        if (major) {
            const rn = R - 66, lbl = String(Math.round(v));
            cv.text(lbl, c + Math.sin(t) * rn, c - Math.cos(t) * rn + 14, 38, hot ? RED : CREAM, { align: 'center', font: 'num' });
        }
    }
    // the unit under the scale's gap
    if (kind !== 'speed') cv.text('RPM x1000', c, c + R - 40, 20, DIM, { align: 'center', font: 'bold', spacing: 0.3 });
    // the QM gold slash at the gap
    seg(cv, c - 70, c + R + 2, 140, 6, GOLD);
}

/* ----------------------------------------------------------------- the dials' middles (236 x 236 discs) */
function hubDisc(cv) {
    const c = cv.w / 2;
    cv.clear([0, 0, 0, 0]);
    cv.circle(c, c, c - 1, [12, 13, 16, 255]);
    cv.arc(c, c, c - 6, c - 2, 0, 360, [245, 184, 20, 120]);
}
function drawSpeed(cv, s) {
    hubDisc(cv);
    const c = cv.w / 2, v = isNum(s.speed) ? String(Math.round(s.speed)) : '--';
    cv.text(v, c, c + 30, v.length > 2 ? 84 : 96, CREAM, { align: 'center', font: 'num' });
    cv.text((s.vUnit || 'km/h').toUpperCase(), c, c + 66, 18, GOLD, { align: 'center', font: 'bold', spacing: 0.3 });
}
function drawGear(cv, s, flash) {
    hubDisc(cv);
    const c = cv.w / 2, red = s.red || 7000, shift = isNum(s.rpm) && s.rpm >= red;
    if (shift && flash) cv.circle(c, c, c - 10, [229, 23, 47, 90]);
    cv.text(s.gear || '-', c, c + 44, 128, shift ? RED : GOLD, { align: 'center', font: 'gear' });
    cv.text(isNum(s.rpm) ? String(Math.round(s.rpm / 50) * 50) : '--', c, c + 82, 22, CREAM, { align: 'center', font: 'num' });
}

/* ----------------------------------------------------------------- the middle column (520 x 560) */
function drawCentre(cv, s, flash) {
    const Wc = cv.w, cx = Wc / 2;
    cv.clear([0, 0, 0, 0]);
    // the badge and the wordmark
    const B = ART.get('badge100');
    if (B) cv.blit(B, Math.round(cx - B.w / 2), 4);
    cv.text('QUEENSLAND', cx, 136, 22, CREAM, { align: 'center', font: 'bold', spacing: 0.2 });
    cv.text('MOTORSPORT', cx, 162, 22, GOLD, { align: 'center', font: 'bold', spacing: 0.2 });
    // the shift lights: 12 slanted segments, green - gold - red, all flashing red at the redline
    const red = s.red || 7000, N = 12, gx = 40, gw = Wc - 80, g = 6, sw = (gw - g * (N - 1)) / N;
    const lit = isNum(s.rpm) && s.rpm >= red * 0.6 ? Math.min(N, Math.ceil((s.rpm - red * 0.6) / (red * 0.4) * N)) : 0, shift = isNum(s.rpm) && s.rpm >= red;
    for (let i = 0; i < N; i++) {
        const col = i < 4 ? GREEN : i < 8 ? GOLD : RED;
        seg(cv, gx + i * (sw + g), 186, sw, 18, shift ? (flash ? RED : [70, 20, 24, 255]) : i < lit ? col : TRACK);
    }
    // boost: the value big, the unit, the bar to the limit, the peak
    const max = s.boostMax || 37, b = s.boost, hot = isNum(b) && b > max * 0.89;
    cv.text('BOOST', 40, 248, 16, DIM, { font: 'bold', spacing: 0.3 });
    if (s.demo) { cv.roundRect(Wc - 112, 230, 72, 24, 5, [255, 122, 26, 60]); cv.text('DEMO', Wc - 76, 248, 14, ORANGE, { align: 'center', font: 'bold', spacing: 0.2 }); }
    const bw = cv.text(isNum(b) ? b.toFixed(1) : '--', 36, 340, 96, hot ? RED : GOLD, { font: 'num' });
    cv.text((s.pUnit || 'psi').toUpperCase(), 36 + bw + 8, 340, 22, CREAM, { font: 'bold' });
    cv.text('PEAK ' + fmt(s.peak, 1), Wc - 40, 340, 18, DIM, { align: 'right', font: 'bold', spacing: 0.15 });
    const NB = 20, bx = 40, bww = Wc - 80, bg = 4, bs = (bww - bg * (NB - 1)) / NB, bl = isNum(b) ? Math.round(clamp(b / max, 0, 1) * NB) : 0;
    for (let i = 0; i < NB; i++) { const f = i / NB; seg(cv, bx + i * (bs + bg), 358, bs, 14, i < bl ? (f >= 0.865 ? RED : f >= 0.7 ? ORANGE : GOLD) : TRACK); }
    // lambda and throttle side by side
    const cell = (x, lbl, val, col, frac) => {
        cv.text(lbl, x, 420, 16, DIM, { font: 'bold', spacing: 0.3 });
        cv.text(val, x, 470, 44, col, { font: 'num' });
        cv.roundRect(x, 486, 200, 8, 4, TRACK);
        if (frac > 0) cv.roundRect(x, 486, Math.max(8, 200 * clamp(frac, 0, 1)), 8, 4, col);
    };
    const lam = s.lambda, lamCol = isNum(lam) ? (lam < 0.75 || lam > 1.15 ? ORANGE : CREAM) : CREAM;
    cell(40, 'LAMBDA', fmt(lam, 2), lamCol, isNum(lam) ? (lam - 0.6) / 0.6 : 0);
    cell(Wc - 240, 'THROTTLE', isNum(s.throttle) ? Math.round(s.throttle) + '%' : '--', GOLD, isNum(s.throttle) ? s.throttle / 100 : 0);
    // the ghost of the best pull, when one runs
    if (s.ghost && isNum(s.ghost.delta)) cv.text('GHOST ' + (s.ghost.delta <= 0 ? '-' : '+') + Math.abs(s.ghost.delta).toFixed(2) + ' S', cx, 540, 20, s.ghost.delta <= 0 ? GREEN : '#ff5a4e', { align: 'center', font: 'bold', spacing: 0.2 });
}

/* ----------------------------------------------------------------- the bottom bar (1320 x 76): the temperatures */
function drawBottom(cv, s) {
    cv.clear([0, 0, 0, 0]);
    const T = (c) => (isNum(c) ? (s.T ? s.T(c) : c) : null), u = s.tUnit || '°C';
    const items = [['OIL', s.oil, 60, 125], ['COOLANT', s.coolant, 60, 113], ['GEARBOX', s.gearbox, 40, 120], ['INTAKE', s.iat, -99, 60]];
    const cw = cv.w / items.length;
    items.forEach(([n, v, cold, hot], i) => {
        const x = i * cw + 40;
        const col = !isNum(v) ? CREAM : v >= hot ? RED : v < cold ? BLUE : CREAM;
        seg(cv, x, 14, 4, 48, i % 2 ? [245, 184, 20, 140] : GOLD);
        cv.text(n, x + 18, 34, 15, DIM, { font: 'bold', spacing: 0.3 });
        const vw = cv.text(isNum(v) ? String(Math.round(T(v))) : '--', x + 18, 66, 34, col, { font: 'num' });
        cv.text(u, x + 18 + vw + 4, 66, 15, GOLD, { font: 'bold' });
    });
}

module.exports = { LAYOUT, NEEDLE_FS, scale, angle, drawBg, drawFace, drawSpeed, drawGear, drawCentre, drawBottom };
