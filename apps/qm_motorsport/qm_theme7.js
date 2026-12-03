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
 * The modern QM cluster (the default): one dark dash, no needles. A rev ring in the middle (fine segments, gold to
 * amber to red, lit by a shader from one number), the gear huge inside it, the speed in the ring's open bottom;
 * boost on an arc hugging the ring's left with its number big beside it, throttle on the right arc with lambda;
 * the temperatures as tiles at the far sides; shift lights across the top.
 * =================================================================================================================== */
const RING = { cx: 960, cy: 368, r0: 252, r1: 292, a0: -135, a1: 135, n: 64 };
const SIDEARC = { r0: 318, r1: 330 };
const M = {
    ring: RING,
    face: { x: 610, y: 18, w: 700, h: 700 },             // the static scale around the ring and the side arcs
    revBox: { x: RING.cx - RING.r1 - 14, y: RING.cy - RING.r1 - 14, w: (RING.r1 + 14) * 2, h: (RING.r1 + 14) * 2 },
    boostBox: { x: RING.cx - SIDEARC.r1 - 12, y: RING.cy - SIDEARC.r1 - 12, w: SIDEARC.r1 + 12 - 60, h: (SIDEARC.r1 + 12) * 2 },
    thrBox: { x: RING.cx + 60, y: RING.cy - SIDEARC.r1 - 12, w: SIDEARC.r1 + 12 - 60, h: (SIDEARC.r1 + 12) * 2 },
    boostArc: { a0: -140, a1: -40 }, thrArc: { a0: 140, a1: 40 },
    gear: { x: 810, y: 196, w: 300, h: 230 },
    revs: { x: 840, y: 430, w: 240, h: 40 },
    speed: { x: 760, y: 544, w: 400, h: 112 },
    leds: { x: 700, y: 14, w: 520, h: 34 },
    boost: { x: 330, y: 230, w: 290, h: 280 },
    lambda: { x: 1300, y: 230, w: 290, h: 280 },
    left: { x: 40, y: 150, w: 270, h: 440 },
    right: { x: 1610, y: 150, w: 270, h: 440 },
    brand: { x: 660, y: 676, w: 600, h: 40 },
    pop: { x: 660, y: 125, w: 600, h: 470 },
};

/** an arc's shader. kind 'rev': segments, unlit ones as a dark track, lit gold - amber - red (from u_red on), a glow,
 *  all red while u_flash. kind 'boost' / 'thr': one continuous bar on a dark track, coloured along its length. */
function arcFS(box, g, kind) {
    const f = (v) => (+v).toFixed(1), seg = kind === 'rev';
    return `#version 100
precision mediump float;
uniform float u_val;
uniform float u_red;
uniform float u_flash;
varying vec2 v_uv;
void main() {
    vec2 p = v_uv * vec2(${f(box.w)}, ${f(box.h)}) - vec2(${f(g.cx - box.x)}, ${f(g.cy - box.y)});
    float r = length(p);
    float ang = degrees(atan(p.x, -p.y));
    float t = (ang - (${f(g.a0)})) / (${f(g.a1 - g.a0)});
    float inT = step(0.0, t) * step(t, 1.0);
    float band = smoothstep(${f(g.r0)} - 1.0, ${f(g.r0)} + 1.0, r) * (1.0 - smoothstep(${f(g.r1)} - 1.0, ${f(g.r1)} + 1.0, r));
    float rf = clamp((r - ${f(g.r0)}) / ${f(g.r1 - g.r0)}, 0.0, 1.0);
    ${seg ? `float idx = floor(t * ${f(g.n)});
    float fr = fract(t * ${f(g.n)});
    float gap = smoothstep(0.12, 0.2, fr) * (1.0 - smoothstep(0.8, 0.88, fr));
    float tt = (idx + 0.5) / ${f(g.n)};
    float lit = max(step(tt, u_val), u_flash);
    vec3 gold = vec3(0.96, 0.72, 0.08), amber = vec3(1.0, 0.45, 0.06), red = vec3(1.0, 0.1, 0.14);
    vec3 c = tt < u_red - 0.14 ? gold : (tt < u_red ? amber : red);
    c = u_flash > 0.5 ? red : c;
    c *= mix(0.78, 1.18, rf);
    vec3 track = vec3(0.10, 0.105, 0.12) + (tt >= u_red ? vec3(0.08, 0.0, 0.01) : vec3(0.0));
    float halo = inT * lit * (1.0 - smoothstep(0.0, 16.0, abs(r - ${f((g.r0 + g.r1) / 2)}) - ${f((g.r1 - g.r0) / 2)})) * 0.22;
    vec3 col = mix(track, c, lit);
    float a = band * gap * inT;
    gl_FragColor = vec4(col * a + c * halo * (1.0 - a), max(a, halo));` : `float lit = step(t, u_val);
    vec3 c0 = ${kind === 'boost' ? 'vec3(0.96, 0.72, 0.08)' : 'vec3(0.93, 0.91, 0.86)'}, c1 = ${kind === 'boost' ? 'vec3(1.0, 0.12, 0.14)' : 'vec3(0.96, 0.72, 0.08)'};
    vec3 c = mix(c0, c1, smoothstep(0.55, 1.0, t)) * mix(0.85, 1.15, rf);
    vec3 col = mix(vec3(0.10, 0.105, 0.12), c, lit);
    float a = band * inT;
    float halo = inT * lit * (1.0 - smoothstep(0.0, 12.0, abs(r - ${f((g.r0 + g.r1) / 2)}) - ${f((g.r1 - g.r0) / 2)})) * 0.3;
    gl_FragColor = vec4(col * a + c * halo * (1.0 - a), max(a, halo));`}
}`;
}
const REV_FS = arcFS(M.revBox, RING, 'rev');
const BOOST_FS = arcFS(M.boostBox, Object.assign({ cx: RING.cx, cy: RING.cy }, SIDEARC, M.boostArc), 'boost');
const THR_FS = arcFS(M.thrBox, Object.assign({ cx: RING.cx, cy: RING.cy }, SIDEARC, M.thrArc), 'thr');

function withA(c, a) { if (typeof c === 'string') { const n = parseInt(c.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255, a]; } return [c[0], c[1], c[2], a]; }

/** the background (half size, 960 x 360): near black, a soft light behind the ring, fine gold lines */
function drawModernBg(cv) {
    const k = cv.w / W;
    cv.clear([5, 6, 8, 255]);
    cv.gradientRect(0, 0, cv.w, cv.h, [[0, [13, 14, 17, 255]], [1, [4, 5, 6, 255]]]);
    for (let i = 0; i < 30; i++) cv.circle(RING.cx * k, RING.cy * k, (RING.r1 + 120 - i * 5) * k, [245, 184, 20, 2]);
    cv.circle(RING.cx * k, RING.cy * k, (RING.r0 - 6) * k, [8, 9, 11, 255]);
    for (let i = 0; i < 18; i++) cv.circle(RING.cx * k, RING.cy * k, (RING.r0 - 10 - i * 8) * k, [255, 255, 255, 2]);
    // the horizon line, fading out to the sides, under everything
    for (let x = 0; x < cv.w; x++) { const d = Math.abs(x - cv.w / 2) / (cv.w / 2); cv.fillRect(x, 668 * k, 1, 1, [245, 184, 20, Math.round(70 * (1 - d * d))]); }
    // vignette
    for (let i = 0; i < 20; i++) cv.strokeRoundRect(i * 2, i * 2, cv.w - i * 4, cv.h - i * 4, 20, 2, [0, 0, 0, 12]);
}

/** the scale around the ring and on the side arcs (700 x 700, full size, static) */
function drawMFace(cv, o) {
    cv.clear([0, 0, 0, 0]);
    const F = M.face, cx = RING.cx - F.x, cy = RING.cy - F.y, sc = scale('rpm', o);
    const P = (a, r) => { const g = a * Math.PI / 180; return [cx + Math.sin(g) * r, cy - Math.cos(g) * r]; };
    // numbers inside the ring, ticks each quarter
    for (let i = 0; i <= sc.max * 4; i++) {
        const t = i / (sc.max * 4), a = RING.a0 + t * (RING.a1 - RING.a0), hot = t * sc.max >= sc.red;
        const q0 = P(a, RING.r0 - 8), q1 = P(a, RING.r0 - (i % 4 ? 15 : 24));
        cv.line(q0[0], q0[1], q1[0], q1[1], i % 4 ? 2 : 3.5, hot ? [229, 23, 47, 230] : i % 4 ? [255, 255, 255, 70] : [244, 240, 230, 200]);
    }
    for (let v = 0; v <= sc.max; v++) {
        const a = RING.a0 + v / sc.max * (RING.a1 - RING.a0), q = P(a, RING.r0 - 50);
        cv.text(String(v), q[0], q[1] + 13, 34, v >= sc.red ? RED : [200, 204, 210, 255], { align: 'center', font: 'num' });
    }
    // the side arcs' end ticks and labels
    const tick = (a, col) => { const q0 = P(a, SIDEARC.r0 - 6), q1 = P(a, SIDEARC.r1 + 6); cv.line(q0[0], q0[1], q1[0], q1[1], 2, col); };
    tick(M.boostArc.a0, [255, 255, 255, 80]); tick(M.boostArc.a1, [229, 23, 47, 200]); tick(M.thrArc.a0, [255, 255, 255, 80]); tick(M.thrArc.a1, [245, 184, 20, 200]);
    const lab = (a, txt, al) => { const q = P(a, SIDEARC.r1 + 22); cv.text(txt, q[0], q[1] + 5, 13, DIM, { align: al, font: 'bold', spacing: 0.3 }); };
    lab(M.boostArc.a1 - 4, 'BOOST', 'right'); lab(M.thrArc.a1 + 4, 'THROTTLE', 'left');
}

function drawLeds(cv, s, flash) {
    cv.clear([0, 0, 0, 0]);
    const red = s.red || 7000, N = 15, r = 9, g = (cv.w - 40) / (N - 1);
    const lit = isNum(s.rpm) && s.rpm >= red * 0.62 ? Math.min(N, Math.ceil((s.rpm - red * 0.62) / (red * 0.38) * N)) : 0, shift = isNum(s.rpm) && s.rpm >= red;
    for (let i = 0; i < N; i++) {
        const x = 20 + i * g, y = cv.h / 2, col = i < 5 ? GREEN : i < 10 ? GOLD : RED;
        const on = shift ? flash : i < lit, c = shift ? '#5aa9ff' : col;
        if (on) cv.circle(x, y, r + 6, withA(c, 60));
        cv.circle(x, y, r, on ? c : [32, 34, 38, 255]);
    }
}
function drawMGear(cv, s, flash) {
    cv.clear([0, 0, 0, 0]);
    const shift = isNum(s.rpm) && s.rpm >= (s.red || 7000), g = s.gear || 'N', size = g.length > 1 ? 150 : 200;
    cv.text(g, cv.w / 2, cv.h / 2 + size * 0.36, size, shift ? (flash ? RED : CREAM) : GOLD, { align: 'center', font: 'gear' });
}
function drawMRevs(cv, s) {
    cv.clear([0, 0, 0, 0]);
    const v = isNum(s.rpm) ? String(Math.round(s.rpm / 50) * 50) : '--';
    const vw = cv.textWidth(v, 28, { font: 'num' }), uw = cv.textWidth('RPM', 13, { font: 'bold', spacing: 0.3 }), x = (cv.w - vw - 8 - uw) / 2;
    cv.text(v, x, 30, 28, CREAM, { font: 'num' });
    cv.text('RPM', x + vw + 8, 30, 13, DIM, { font: 'bold', spacing: 0.3 });
}
function drawMSpeed(cv, s) {
    cv.clear([0, 0, 0, 0]);
    const v = isNum(s.speed) ? String(Math.round(s.speed)) : '--';
    cv.text(v, cv.w / 2, 78, 84, CREAM, { align: 'center', font: 'num' });
    cv.text((s.vUnit || 'km/h').toUpperCase(), cv.w / 2, 104, 16, GOLD, { align: 'center', font: 'bold', spacing: 0.35 });
}
/** a big readout beside the ring: a label, the number, its unit, a line of detail under it */
function bigTile(cv, align, label, val, unit, col, detail) {
    cv.clear([0, 0, 0, 0]);
    const R = align === 'right', x = R ? cv.w - 10 : 10, al = R ? 'right' : 'left';
    seg(cv, R ? cv.w - 60 : 10, 40, 50, 4, GOLD);
    cv.text(label, x, 76, 16, DIM, { align: al, font: 'bold', spacing: 0.35 });
    // the unit after the number: on the right-aligned tile the unit takes the edge and the number sits left of it
    const vw = cv.textWidth(val, 104, { font: 'num' }), uw = unit ? cv.textWidth(unit, 18, { font: 'bold', spacing: 0.2 }) + 8 : 0;
    cv.text(val, R ? x - uw : x, 186, 104, col, { align: al, font: 'num' });
    if (unit) cv.text(unit, R ? x : x + vw + 8, 186, 18, GOLD, { align: al, font: 'bold', spacing: 0.2 });
    detail.forEach((d, i) => cv.text(d[0], x, 228 + i * 26, 16, d[1] || DIM, { align: al, font: 'bold', spacing: 0.15 }));
}
function drawMBoost(cv, s) {
    const max = s.boostMax || 37, b = s.boost, hot = isNum(b) && b > max * 0.89;
    bigTile(cv, 'right', 'BOOST', isNum(b) ? b.toFixed(1) : '--', (s.pUnit || 'psi').toUpperCase(), hot ? RED : CREAM, [['PEAK ' + fmt(s.peak, 1)], s.demo ? ['DEMO', ORANGE] : ['']]);
}
function drawMLambda(cv, s) {
    const l = s.lambda, off = isNum(l) && (l < 0.75 || l > 1.15);
    bigTile(cv, 'left', 'LAMBDA', fmt(l, 2), '', off ? ORANGE : CREAM, [['THROTTLE ' + (isNum(s.throttle) ? Math.round(s.throttle) + '%' : '--')], s.ghost && isNum(s.ghost.delta) ? ['GHOST ' + (s.ghost.delta <= 0 ? '-' : '+') + Math.abs(s.ghost.delta).toFixed(2) + ' S', s.ghost.delta <= 0 ? GREEN : '#ff5a4e'] : ['']]);
}
/** a column of two temperature tiles, each: label, number, a thin bar with the hot end red */
function drawSide(cv, s, side) {
    cv.clear([0, 0, 0, 0]);
    const L = side === 'left', T = (c) => (isNum(c) ? (s.T ? s.T(c) : c) : null), u = s.tUnit || '°C';
    const items = L ? [['OIL', s.oil, 40, 140, 125, 60], ['COOLANT', s.coolant, 40, 130, 113, 60]] : [['GEARBOX', s.gearbox, 20, 140, 120, 40], ['INTAKE AIR', s.iat, -10, 80, 60, -99]];
    items.forEach(([n, v, lo, hi, hot, cold], i) => {
        const y = i * 220, al = L ? 'left' : 'right', x = L ? 20 : cv.w - 20;
        const col = !isNum(v) ? CREAM : v >= hot ? RED : v < cold ? BLUE : CREAM;
        cv.roundRect(0, y + 10, cv.w, 190, 16, [255, 255, 255, 7]);
        cv.fillRect(L ? 0 : cv.w - 4, y + 34, 4, 142, i ? [245, 184, 20, 120] : GOLD);
        cv.text(n, x, y + 52, 15, DIM, { align: al, font: 'bold', spacing: 0.35 });
        const txt = isNum(v) ? String(Math.round(T(v))) : '--', vw = cv.textWidth(txt, 72, { font: 'num' }), uw = cv.textWidth(u, 18, { font: 'bold' }) + 6;
        cv.text(txt, L ? x : x - uw, y + 136, 72, col, { align: al, font: 'num' });
        cv.text(u, L ? x + vw + 6 : x, y + 136, 18, GOLD, { align: al, font: 'bold' });
        // the bar: the track, the value, the hot end marked
        const bx = 20, bw = cv.w - 40, by = y + 160, f = isNum(v) ? clamp((v - lo) / (hi - lo), 0, 1) : 0, hx = bx + bw * clamp((hot - lo) / (hi - lo), 0, 1);
        cv.roundRect(bx, by, bw, 8, 4, [36, 38, 43, 255]);
        cv.roundRect(hx, by, bx + bw - hx, 8, 4, [229, 23, 47, 70]);
        if (f > 0) cv.roundRect(L ? bx : bx + bw * (1 - f), by, Math.max(8, bw * f), 8, 4, col === CREAM ? GOLD : col);
    });
}
function drawBrand(cv) {
    cv.clear([0, 0, 0, 0]);
    const B = ART.get('badge40'), cx = cv.w / 2;
    const tw = cv.textWidth('QUEENSLAND  MOTORSPORT', 16, { font: 'bold', spacing: 0.4 }), x0 = cx - (tw + (B ? B.w + 10 : 0)) / 2;
    if (B) cv.blit(B, Math.round(x0), 0);
    const x1 = x0 + (B ? B.w + 10 : 0), qw = cv.text('QUEENSLAND ', x1, 26, 16, CREAM, { font: 'bold', spacing: 0.4 });
    cv.text('MOTORSPORT', x1 + qw + 6, 26, 16, GOLD, { font: 'bold', spacing: 0.4 });
}

module.exports.MODERN = M;
Object.assign(module.exports, { REV_FS, BOOST_FS, THR_FS, drawModernBg, drawModernFace: drawMFace, drawLeds, drawMGear, drawMRevs, drawMSpeed, drawMBoost, drawMLambda, drawSide, drawBrand });
