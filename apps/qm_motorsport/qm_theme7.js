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

/* ===================================================================================================================
 * The modern QM cluster (the default): no needles. A gold shield in the middle with a segmented rev arc across its
 * top (the lit segments drawn by a shader from one number: no pixels as the revs move), the gear huge in the middle,
 * speed and revs as numbers, boost and lambda under them; dark side panels with bar gauges: oil, coolant and boost on
 * the left, gearbox, intake air and throttle on the right.
 * =================================================================================================================== */
const M = {
    shield: { x: 420, y: 24, w: 1080, h: 600 },
    arc: { cx: 960, cy: 452, r0: 318, r1: 352, grow: 46, a0: -104, a1: 104, n: 56 },
    revs: { x: 830, y: 226, w: 260, h: 44 },
    gear: { x: 780, y: 262, w: 360, h: 172 },
    speed: { x: 740, y: 430, w: 440, h: 78 },
    boost: { x: 770, y: 506, w: 380, h: 104 },
    left: { x: 70, y: 112, w: 340, h: 500 },
    right: { x: 1510, y: 112, w: 340, h: 500 },
    pop: { x: 660, y: 125, w: 600, h: 470 },
};
// the rev arc's layer: the arc's bounding box
M.arcBox = (() => { const a = M.arc, R = a.r1 + a.grow + 4, s = Math.sin(-a.a0 * Math.PI / 180); return { x: Math.round(a.cx - R * s) - 4, y: a.cy - R, w: Math.round(R * s * 2) + 8, h: Math.round(R - Math.cos(-a.a0 * Math.PI / 180) * a.r0) + 8 }; })();

/* the shield's outline (a stretched hexagon, as a sports car's binnacle), in shield coordinates */
const SHIELD = [[110, 0], [970, 0], [1080, 170], [1010, 600], [70, 600], [0, 170]];
const SHIELD_IN = [[124, 12], [956, 12], [1062, 172], [996, 586], [84, 586], [18, 172]];

/** The rev arc's shader: segment i of n lit while i < u_val * n; red from u_red on; all red while u_flash. */
const REV_FS = (() => {
    const a = M.arc, b = M.arcBox, f = (v) => v.toFixed(1);
    return `#version 100
precision mediump float;
uniform float u_val;
uniform float u_red;
uniform float u_flash;
varying vec2 v_uv;
void main() {
    vec2 p = v_uv * vec2(${f(b.w)}, ${f(b.h)}) - vec2(${f(a.cx - b.x)}, ${f(a.cy - b.y)});
    float r = length(p);
    float ang = degrees(atan(p.x, -p.y));
    float t = (ang - (${f(a.a0)})) / ${f(a.a1 - a.a0)};
    float idx = floor(t * ${f(a.n)});
    float fr = fract(t * ${f(a.n)});
    float rOut = ${f(a.r1)} + t * t * ${f(a.grow)};
    float inR = smoothstep(${f(a.r0)} - 1.0, ${f(a.r0)} + 1.0, r) * (1.0 - smoothstep(rOut - 1.0, rOut + 1.0, r));
    float gap = smoothstep(0.10, 0.16, fr) * (1.0 - smoothstep(0.84, 0.90, fr));
    float inT = step(0.0, t) * step(t, 1.0);
    float lit = step(idx + 0.5, u_val * ${f(a.n)});
    float red = max(step(u_red, (idx + 0.5) / ${f(a.n)}), u_flash);
    float rf = clamp((r - ${f(a.r0)}) / (rOut - ${f(a.r0)}), 0.0, 1.0);
    vec3 dark = mix(vec3(0.04, 0.04, 0.05), vec3(0.16, 0.16, 0.18), rf);
    vec3 hotc = mix(vec3(0.62, 0.02, 0.06), vec3(1.0, 0.16, 0.18), rf);
    vec3 c = mix(dark, hotc, red);
    c += vec3(1.0, 0.85, 0.4) * smoothstep(rOut - 4.0, rOut - 1.0, r) * 0.5;
    float al = inR * gap * inT * max(lit, u_flash);
    gl_FragColor = vec4(c * al, al);
}`;
})();

const YEL = [246, 190, 26, 255], YEL_HI = [255, 216, 80, 255], YEL_LO = [206, 138, 6, 255], INK = [16, 16, 18, 255];
// the dark chin in the shield's lower middle (shield coordinates): speed and the boost plate sit on it
const CHIN = [[340, 404], [740, 404], [776, 588], [304, 588]];

/** the background around the shield (half size, 960 x 360): a deep vignette, a gold floor grid in perspective
 *  under the shield, light streaks out from its sides, a glowing horizon */
function drawModernBg(cv) {
    const k = cv.w / W, cx = W / 2 * k;
    cv.clear([4, 4, 6, 255]);
    cv.gradientRect(0, 0, cv.w, cv.h, [[0, [18, 19, 23, 255]], [0.6, [8, 8, 10, 255]], [1, [3, 3, 4, 255]]]);
    for (let y = 0; y < cv.h; y += 3) for (let x = (y / 3) % 2 ? 0 : 3; x < cv.w; x += 6) cv.fillRect(x, y, 3, 1, [255, 255, 255, 4]);
    // the floor: lines running to a point behind the shield, and cross lines closer together toward it
    const hy = 640 * k, vy = 300 * k;
    for (let i = -14; i <= 14; i++) {
        const xb = cx + i * 150 * k;
        cv.line(cx + (xb - cx) * 0.28, hy, xb, cv.h + 40 * k, 1, [245, 184, 20, Math.max(6, 26 - Math.abs(i))]);
    }
    for (let j = 0; j < 6; j++) { const y = hy + (cv.h - hy) * Math.pow(j / 5, 1.8); cv.fillRect(0, y, cv.w, 1, [245, 184, 20, 16]); }
    // the horizon, glowing
    for (let i = 0; i < 8; i++) cv.fillRect(0, hy - i, cv.w, 1, [245, 184, 20, 14 - i]);
    cv.fillRect(0, hy, cv.w, 1, [245, 184, 20, 90]);
    // light streaks out from the shield's sides
    [[-1, 0], [1, 0]].forEach(([d]) => {
        for (let i = 0; i < 5; i++) {
            const y0 = (150 + i * 70) * k, x0 = cx + d * 560 * k, x1 = cx + d * (900 + i * 30) * k;
            cv.quad([[x0, y0], [x1, y0 - (14 + i * 6) * k * 0.5], [x1, y0 + (2 + i) * k * 0.5], [x0, y0 + 2 * k]], [245, 184, 20, 10]);
        }
    });
    // a soft gold haze behind the shield
    for (let i = 0; i < 14; i++) cv.roundRect((M.shield.x - 40 + i * 3) * k, (M.shield.y - 14 + i * 2) * k, (M.shield.w + 80 - i * 6) * k, (M.shield.h + 28 - i * 4) * k, 70 * k, [245, 184, 20, 4]);
    // vignette
    for (let i = 0; i < 24; i++) cv.strokeRoundRect(i * k * 4, i * k * 4, cv.w - i * k * 8, cv.h - i * k * 8, 30 * k, 4 * k, [0, 0, 0, 10]);
}

/** the shield, static: the gold face with a honeycomb and a gloss, a chrome-gold rim, the dark chin, the scale's
 *  segments and numbers, chevrons in the lower corners (1080 x 600, full size) */
function drawShield(cv, o) {
    const S = M.shield, a = M.arc, ox = -S.x, oy = -S.y, sc = scale('rpm', o);
    cv.clear([0, 0, 0, 0]);
    for (let y = 0; y < cv.h; y += 2) {
        const t = y / cv.h, c = t < 0.35 ? mixc(YEL_HI, YEL, t / 0.35) : mixc(YEL, YEL_LO, (t - 0.35) / 0.65);
        cv.fillRect(0, y, cv.w, 2, [c[0], c[1], c[2], 255]);
    }
    // a honeycomb, faint
    const hs = 22, hh = hs * Math.sqrt(3) / 2;
    for (let row = 0, y = 8; y < cv.h; row++, y += hh) {
        for (let x = (row % 2) * hs * 0.75 - hs; x < cv.w + hs; x += hs * 1.5) {
            const p = []; for (let i = 0; i < 6; i++) { const g = i * Math.PI / 3; p.push([x + Math.cos(g) * hs * 0.5, y + Math.sin(g) * hs * 0.5]); }
            cv.stroke(p.concat([p[0]]), 1, [130, 84, 0, 20]);
        }
    }
    // a gloss: a bright band across the top, a fainter diagonal one
    cv.fill([[124, 12], [956, 12], [800, 120], [280, 120]], [255, 255, 255, 26]);
    cv.fill([[620, 12], [760, 12], [380, 588], [240, 588]], [255, 255, 255, 10]);
    // the chin: dark, a gold edge on top, carbon on it
    cv.fill(CHIN, [18, 18, 21, 255]);
    for (let y = 406; y < 588; y += 3) for (let x = 300 + ((y / 3) % 2 ? 0 : 3); x < 780; x += 6) cv.fillRect(x, y, 3, 1, [255, 255, 255, 6]);
    clip(cv, SHIELD_IN);
    cv.fill([[340, 400], [740, 400], [741, 406], [339, 406]], [245, 184, 20, 255]);
    cv.stroke([[340, 404], [304, 588]], 3, [245, 184, 20, 200]);
    cv.stroke([[740, 404], [776, 588]], 3, [245, 184, 20, 200]);
    // chevrons in the lower corners, black on gold, pointing to the middle
    for (let i = 0; i < 4; i++) {
        const x = 150 + i * 34; cv.fill([[x, 520], [x + 18, 520], [x + 38, 552], [x + 18, 584], [x, 584], [x + 20, 552]], [16, 16, 18, 170 - i * 30]);
        const xr = 930 - i * 34; cv.fill([[xr, 520], [xr - 18, 520], [xr - 38, 552], [xr - 18, 584], [xr, 584], [xr - 20, 552]], [16, 16, 18, 170 - i * 30]);
    }
    // the inner shadow along the edges, then the rim: dark, then chrome gold from light to deep
    for (let i = 0; i < 6; i++) cv.stroke(SHIELD_IN.concat([SHIELD_IN[0]]), 14 - i * 2, [0, 0, 0, 14]);
    cv.stroke(SHIELD.concat([SHIELD[0]]), 12, [22, 22, 26, 255]);
    cv.stroke(SHIELD_IN.concat([SHIELD_IN[0]]), 6, [120, 80, 6, 255]);
    cv.stroke(SHIELD_IN.concat([SHIELD_IN[0]]), 3, [255, 220, 110, 255]);
    cv.stroke([[110, 2], [970, 2]], 2, [255, 240, 190, 200]);
    // the scale: each segment's place, faint (the lit ones are drawn over it), a fine track, minor ticks, numbers
    const cx = a.cx + ox, cy = a.cy + oy;
    const p = (t, r) => { const g = (a.a0 + t * (a.a1 - a.a0)) * Math.PI / 180; return [cx + Math.sin(g) * r, cy - Math.cos(g) * r]; };
    for (let i = 0; i < a.n; i++) {
        const t0 = (i + 0.13) / a.n, t1 = (i + 0.87) / a.n, hot = (i + 0.5) / a.n >= sc.red / sc.max;
        cv.convex([p(t0, a.r0), p(t0, a.r1 + t0 * t0 * a.grow), p(t1, a.r1 + t1 * t1 * a.grow), p(t1, a.r0)], hot ? [200, 20, 34, 80] : [70, 46, 0, 50]);
    }
    cv.arc(cx, cy, a.r0 - 7, a.r0 - 4, a.a0, a.a1, [40, 30, 6, 200]);
    for (let i = 0; i <= sc.max * 4; i++) {
        const t = i / (sc.max * 4), q0 = p(t, a.r0 - 8), q1 = p(t, a.r0 - (i % 4 ? 16 : 24));
        cv.line(q0[0], q0[1], q1[0], q1[1], i % 4 ? 2 : 4, t >= sc.red / sc.max ? [196, 16, 28, 255] : [40, 30, 6, 220]);
    }
    for (let v = 0; v <= sc.max; v++) {
        const t = v / sc.max, q = p(t, a.r0 - 52);
        cv.text(String(v), q[0], q[1] + 17, 46, v >= sc.red ? [196, 16, 28, 255] : INK, { align: 'center', font: 'num' });
    }
}
/** everything outside polygon pts (one span a row) made see-through */
function clip(cv, pts) {
    for (let y = 0; y < cv.h; y++) {
        const yc = y + 0.5, xs = [];
        for (let i = 0; i < pts.length; i++) {
            const p = pts[i], q = pts[(i + 1) % pts.length];
            if ((p[1] <= yc && q[1] > yc) || (q[1] <= yc && p[1] > yc)) xs.push(p[0] + (yc - p[1]) / (q[1] - p[1]) * (q[0] - p[0]));
        }
        xs.sort((u, v) => u - v);
        const x0 = xs.length >= 2 ? Math.max(0, Math.ceil(xs[0])) : cv.w, x1 = xs.length >= 2 ? Math.min(cv.w, Math.floor(xs[xs.length - 1])) : cv.w;
        const row = y * cv.w * 4;
        if (x0 >= x1) { cv.d.fill(0, row, row + cv.w * 4); continue; }
        cv.d.fill(0, row, row + x0 * 4); cv.d.fill(0, row + x1 * 4, row + cv.w * 4);
    }
}
function mixc(a, b, t) { return [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * clamp(t, 0, 1))); }

function drawMGear(cv, s, flash) {
    cv.clear([0, 0, 0, 0]);
    const red = s.red || 7000, shift = isNum(s.rpm) && s.rpm >= red;
    const g = s.gear || 'N', size = g.length > 1 ? 136 : 176, x = cv.w / 2, y = cv.h - 14;
    cv.text(g, x + 8, y + 7, size, [90, 50, 0, 90], { align: 'center', font: 'gear' });           // the shadow
    cv.text(g, x - 2, y - 2, size, [255, 236, 160, 200], { align: 'center', font: 'gear' });      // a light edge
    cv.text(g, x, y, size, shift && flash ? [200, 14, 26, 255] : INK, { align: 'center', font: 'gear' });
    // leaned forward, as a race car's gear: each row moved right by its height over the baseline
    const d = cv.d, rw = cv.w * 4;
    for (let yy = 0; yy < cv.h; yy++) {
        const sh = Math.round((cv.h - yy) * 0.18) - Math.round(cv.h * 0.09);
        if (!sh) continue;
        const row = d.slice(yy * rw, (yy + 1) * rw), o = yy * rw;
        d.fill(0, o, o + rw);
        if (sh > 0) d.set(row.subarray(0, rw - sh * 4), o + sh * 4); else d.set(row.subarray(-sh * 4), o);
    }
}
function drawMSpeed(cv, s) {
    cv.clear([0, 0, 0, 0]);
    const v = isNum(s.speed) ? String(Math.round(s.speed)) : '--', u = (s.vUnit || 'km/h').toUpperCase();
    const vw = cv.textWidth(v, 66, { font: 'num' }), uw = cv.textWidth(u, 18, { font: 'bold', spacing: 0.3 }), x = (cv.w - vw - 10 - uw) / 2;
    cv.text(v, x, 66, 66, CREAM, { font: 'num' });
    cv.text(u, x + vw + 10, 66, 18, GOLD, { font: 'bold', spacing: 0.3 });
}
function drawMRevs(cv, s) {
    cv.clear([0, 0, 0, 0]);
    const v = isNum(s.rpm) ? String(Math.round(s.rpm / 50) * 50) : '--';
    const vw = cv.textWidth(v, 30, { font: 'num' }), uw = cv.textWidth('RPM', 14, { font: 'bold', spacing: 0.3 }), x = (cv.w - vw - 8 - uw) / 2;
    cv.text(v, x, 34, 30, INK, { font: 'num' });
    cv.text('RPM', x + vw + 8, 34, 14, [70, 52, 10, 255], { font: 'bold', spacing: 0.3 });
}
function drawMBoost(cv, s) {
    cv.clear([0, 0, 0, 0]);
    const max = s.boostMax || 37, b = s.boost, hot = isNum(b) && b > max * 0.89, cx = cv.w / 2;
    cv.text('BOOST', 32, 28, 13, GOLD, { font: 'bold', spacing: 0.3 });
    if (s.demo) { cv.roundRect(cx - 32, 13, 64, 20, 4, [255, 122, 26, 50]); cv.text('DEMO', cx, 28, 12, ORANGE, { align: 'center', font: 'bold', spacing: 0.3 }); }
    const bw = cv.text(isNum(b) ? b.toFixed(1) : '--', 30, 72, 44, hot ? '#ff4b4b' : CREAM, { font: 'num' });
    cv.text((s.pUnit || 'psi').toUpperCase(), 30 + bw + 6, 72, 14, DIM, { font: 'bold' });
    const lw = cv.text(fmt(s.lambda, 2), cv.w - 32, 52, 24, CREAM, { align: 'right', font: 'num' });
    cv.text('LAMBDA', cv.w - 32 - lw - 8, 52, 11, DIM, { align: 'right', font: 'bold', spacing: 0.2 });
    cv.text('PEAK ' + fmt(s.peak, 1), cv.w - 32, 74, 13, DIM, { align: 'right', font: 'bold', spacing: 0.15 });
    const N = 22, x0 = 30, ww = cv.w - 60, g = 3, sw = (ww - g * (N - 1)) / N, lit = isNum(b) ? Math.round(clamp(b / max, 0, 1) * N) : 0;
    for (let i = 0; i < N; i++) {
        const f = i / N, col = f >= 0.865 ? RED : f >= 0.7 ? ORANGE : GOLD;
        if (i < lit) seg(cv, x0 + i * (sw + g) - 1, 80, sw + 2, 11, withA(col, 70));
        seg(cv, x0 + i * (sw + g), 82, sw, 7, i < lit ? col : TRACK);
    }
}
function withA(c, a) { if (typeof c === 'string') { const n = parseInt(c.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255, a]; } return [c[0], c[1], c[2], a]; }

/** a side panel: a dark wing, its outer edge slanted as the shield's, a gold rim on the inner side, a header with
 *  the badge, three bar gauges with a glow on the lit cells */
function drawSide(cv, s, side) {
    cv.clear([0, 0, 0, 0]);
    const Wd = cv.w, Hd = cv.h, L = side === 'left';
    const wing = L ? [[60, 0], [Wd, 20], [Wd - 12, Hd], [0, Hd - 30]] : [[0, 20], [Wd - 60, 0], [Wd, Hd - 30], [12, Hd]];
    cv.fill(wing, [34, 35, 40, 255]);
    const inner = L ? [[64, 5], [Wd - 5, 25], [Wd - 16, Hd - 5], [6, Hd - 34]] : [[5, 25], [Wd - 64, 5], [Wd - 6, Hd - 34], [16, Hd - 5]];
    cv.fill(inner, [11, 12, 14, 255]);
    for (let y = 8; y < Hd; y += 3) for (let x = (y / 3) % 2 ? 0 : 3; x < Wd; x += 6) cv.fillRect(x, y, 3, 1, [255, 255, 255, 5]);
    clip(cv, wing);
    // the gold rim on the side toward the shield, and a thin one along the top
    cv.stroke(L ? [[Wd - 3, 22], [Wd - 15, Hd - 2]] : [[3, 22], [15, Hd - 2]], 4, GOLD);
    cv.stroke(L ? [[62, 2], [Wd - 2, 22]] : [[2, 22], [Wd - 62, 2]], 2, [245, 184, 20, 120]);
    // the header: the badge and the name
    const B = ART.get('badge44');
    const hx = L ? 84 : 40;
    if (B) cv.blit(B, hx, 30);
    cv.text(L ? 'QUEENSLAND' : 'MOTORSPORT', hx + (B ? B.w + 12 : 0), 62, 20, L ? CREAM : GOLD, { font: 'bold', spacing: 0.22 });
    const T = (c) => (isNum(c) ? (s.T ? s.T(c) : c) : null), u = s.tUnit || '°C', max = s.boostMax || 37;
    const items = L
        ? [['OIL', s.oil, 40, 140, 125, 60, (v) => String(Math.round(T(v))), u], ['COOLANT', s.coolant, 40, 130, 113, 60, (v) => String(Math.round(T(v))), u], ['BOOST', s.boost, 0, max, max * 0.89, -1, (v) => v.toFixed(1), (s.pUnit || 'psi').toUpperCase()]]
        : [['GEARBOX', s.gearbox, 20, 140, 120, 40, (v) => String(Math.round(T(v))), u], ['INTAKE', s.iat, -10, 80, 60, -99, (v) => String(Math.round(T(v))), u], ['THROTTLE', s.throttle, 0, 100, 999, -1, (v) => String(Math.round(v)), '%']];
    const cw = (Wd - 70) / 3;
    items.forEach(([n, v, lo, hi, hot, cold, txt, unit], i) => {
        const x = 36 + i * cw + cw / 2;
        const col = !isNum(v) ? CREAM : v >= hot ? RED : v < cold ? BLUE : CREAM;
        cv.text(n, x, 104, 13, DIM, { align: 'center', font: 'bold', spacing: 0.2 });
        cv.text(isNum(v) ? txt(v) : '--', x, 146, 38, col, { align: 'center', font: 'num' });
        cv.text(unit, x, 168, 13, GOLD, { align: 'center', font: 'bold' });
        const N = 16, by = Hd - 44, bh = 280, g = 3, ch = (bh - g * (N - 1)) / N, bw = 36, lit = isNum(v) ? Math.round(clamp((v - lo) / (hi - lo), 0, 1) * N) : 0;
        for (let j = 0; j < N; j++) {
            const f = j / N, y = by - (j + 1) * ch - j * g, hotCell = lo + (hi - lo) * (j + 0.5) / N >= hot;
            const c = hotCell ? RED : n === 'BOOST' && f >= 0.7 ? ORANGE : (v < cold && isNum(v)) ? BLUE : GOLD;
            if (j < lit) seg(cv, x - bw / 2 - 3, y - 2, bw + 6, ch + 4, withA(c, 60));
            seg(cv, x - bw / 2, y, bw, ch, j < lit ? c : [36, 38, 43, 255]);
        }
        // the scale beside the bar: a fine line, a tick each quarter
        cv.fillRect(x + bw / 2 + 9, by - bh, 2, bh, [255, 255, 255, 36]);
        for (let q = 0; q <= 4; q++) cv.fillRect(x + bw / 2 + 9, by - bh * q / 4 - 1, 8, 2, [255, 255, 255, 60]);
    });
}

module.exports.MODERN = M;
module.exports.REV_FS = REV_FS;
Object.assign(module.exports, { drawModernBg, drawShield, drawMGear, drawMSpeed, drawMRevs, drawMBoost, drawSide });
