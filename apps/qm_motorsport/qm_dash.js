'use strict';
/**
 * qm_dash.js - Queensland Motorsport: the "QM Dash" page and the QM Gold theme.
 *
 *   require('./qm_dash').registerTheme(themes)        adds qm_gold to the kit's themes
 *   drawQm(cv, t, d, o)                               draws the page on a 1600 x 520 canvas
 *     o = { G, P, pU, pDec, T, tU, V, vU, red, max, boostMax, gearText }
 */
const QM_GOLD = {
    name: 'QM Gold',
    bg: '#0b0c0e', panelTop: '#1a1d21', panelBottom: '#121417', panelEdge: '#2a2d33',
    tab: '#f4f0e6', track: '#22252a', tick: '#5a5e66', text: '#f4f0e6', dim: '#9ea2a9',
    accent: '#f5b814', accent2: '#ffd24d', ok: '#f5b814', warn: '#ff7a1a', crit: '#e5172f', cold: '#5aa9ff',
    glow: '#f5b81455', stripes: ['#f5b814'], oil: '#f5b814', bar: '#f5b814', sel: '#f5b814', marker: '#f4f0e6',
    ramp: ['#8a6a08', '#f5b814', '#ffd24d'],
    hotRamp: ['#f4f0e6', '#f5b814', '#f5b814', '#ff7a1a', '#e5172f'],
};
function registerTheme(themes) { themes.THEMES.qm_gold = QM_GOLD; }

const SKEW = 10;   // px each LED segment leans to the right (the logo's italic)
function seg(cv, x, y, w, h, c) { cv.quad([[x + SKEW, y], [x + w + SKEW, y], [x + w, y + h], [x, y + h]], c); }

/** Colour of a lit segment by how far along the scale it is (cream -> gold -> orange -> red). */
function segColour(t, f) { return f > 0.86 ? t.crit : f > 0.7 ? t.warn : f > 0.32 ? t.accent : t.text; }

function drawQm(cv, t, d, o) {
    const G = o.G, top = G.TOP, bot = G.BOTTOM;

    /* ---- shift lights across the top of the centre ---- */
    const N = 20, sx = 440, sw = 720, gap = 6, segW = (sw - gap * (N - 1)) / N;
    const rpm = G.isNum(d.rpm) ? G.smooth('qm.rpm', d.rpm) : null;
    const startAt = o.red * 0.6, lit = rpm == null ? 0 : Math.round(G.clamp((rpm - startAt) / (o.red - startAt), 0, 1) * N);
    const flash = rpm != null && rpm >= o.red && (Date.now() % 240) < 120;
    for (let i = 0; i < N; i++) {
        const f = (i + 1) / N, on = flash || i < lit;
        seg(cv, sx + i * (segW + gap), top + 6, segW, 10, on ? (flash ? t.crit : segColour(t, f)) : t.track);
    }

    /* ---- centre: rev counter ---- */
    const cx = 800, cy = 300, R = 196, A0 = -135, A1 = 135;
    const ang = (v) => A0 + (A1 - A0) * G.clamp(v / o.max, 0, 1);
    cv.arc(cx, cy, R - 14, R + 4, A0, A1, t.track);
    cv.arc(cx, cy, R - 14, R + 4, ang(o.red), A1, t.crit + '88');
    if (rpm != null && rpm > 0) cv.arc(cx, cy, R - 14, R + 4, A0, ang(rpm), t.accent, { ramp: t.hotRamp, rampFrom: A0, rampTo: A1 });
    for (let v = 0; v <= o.max; v += 500) {
        const a = ang(v) * Math.PI / 180, major = v % 1000 === 0;
        const r1 = R - (major ? 46 : 32), r2 = R - 22, hot = v >= o.red;
        cv.line(cx + Math.sin(a) * r1, cy - Math.cos(a) * r1, cx + Math.sin(a) * r2, cy - Math.cos(a) * r2, major ? 4 : 2, hot ? t.crit : major ? t.text : t.tick);
        if (major) {
            const rt = R - 68;
            cv.text(String(v / 1000), cx + Math.sin(a) * rt, cy - Math.cos(a) * rt + 10, 28, hot ? t.crit : t.text, { align: 'center', font: 'bold' });
        }
    }
    if (rpm != null) {
        const a = ang(rpm) * Math.PI / 180;
        cv.line(cx + Math.sin(a) * 70, cy - Math.cos(a) * 70, cx + Math.sin(a) * (R - 6), cy - Math.cos(a) * (R - 6), 5, '#ffffff');
    }
    cv.circle(cx, cy, 104, t.bg);
    cv.arc(cx, cy, 102, 106, 0, 360, t.panelEdge);
    const gr = o.gearText(d);
    const gearStr = gr ? (gr.num || gr.letter) : '-';
    cv.text(gearStr, cx, cy + 46, 150, t.accent, { align: 'center', font: 'gear' });
    cv.text('GEAR', cx, cy + 82, 20, t.dim, { align: 'center', font: 'bold', spacing: 0.3 });
    const rw0 = cv.text(rpm == null ? '--' : G.fmt(Math.round(rpm / 10) * 10, 0), cx - 20, bot - 14, 56, t.text, { align: 'center', font: 'num' });
    cv.text('RPM', cx - 20 + rw0 / 2 + 10, bot - 14, 20, t.dim, { font: 'bold' });

    /* ---- left: boost ---- */
    const bp = G.panel(cv, t, 24, top + 28, 392, bot - top - 28, 'Boost');
    const b = o.P(d.boost), bmax = o.boostMax;
    const bs = G.isNum(b) ? G.smooth('qm.boost', b) : null;
    const hot = bs != null && bs >= bmax * 0.86;
    const bw = cv.text(bs == null ? '--' : G.fmt(bs, o.pDec), bp.x + 24, bp.y + 150, 104, hot ? t.crit : bs != null && bs > bmax * 0.3 ? t.accent : t.text, { font: 'num' });
    cv.text(o.pU, bp.x + 32 + bw, bp.y + 150, 28, t.dim);
    // LED bar, segments growing taller to the right
    const BN = 18, bx = bp.x + 24, by = bp.y + 300, bwid = bp.w - 60, bg2 = 5, bsw = (bwid - bg2 * (BN - 1)) / BN;
    for (let i = 0; i < BN; i++) {
        const f = (i + 1) / BN, h = 26 + 66 * (i / (BN - 1)), on = bs != null && bs >= f * bmax - 0.01;
        seg(cv, bx + i * (bsw + bg2), by - h, bsw, h, on ? segColour(t, f) : t.track);
    }
    cv.text('0', bx, by + 30, 20, t.dim, { font: 'bold' });
    cv.text(G.fmt(bmax, 0), bx + bwid, by + 30, 20, t.crit, { align: 'right', font: 'bold' });
    if (G.isNum(o.peakBoost)) cv.text('PEAK ' + G.fmt(o.P(o.peakBoost), o.pDec) + ' ' + o.pU, bp.x + 24, bp.y + bp.h - 24, 22, t.dim, { font: 'bold', spacing: 0.15 });

    /* ---- right: speed + temperatures ---- */
    const rx = 1184, rw = 392;
    const sp = G.panel(cv, t, rx, top + 28, rw, 170, 'Speed');
    const spd = o.V(d.speed);
    const sW = cv.text(spd == null ? '--' : G.fmt(spd, 0), sp.x + 24, sp.y + 128, 96, t.text, { font: 'num' });
    cv.text(o.vU, sp.x + 32 + sW, sp.y + 128, 26, t.dim);
    const temps = [['Oil', d.oil, 120], ['Coolant', d.coolant, 110], ['Gearbox', G.isNum(d.gearbox) ? d.gearbox : d.egs, 115]];
    const ty0 = top + 214, th = (bot - ty0 - 16 * 2) / 3;
    temps.forEach(([label, v, warnAt], i) => {
        const p = G.panel(cv, t, rx, ty0 + i * (th + 16), rw, th, null);
        const ok = G.isNum(v);
        cv.text(label.toUpperCase(), p.x + 24, p.y + p.h / 2 + 9, 22, t.dim, { font: 'bold', spacing: 0.25 });
        const col = !ok ? t.dim : v >= warnAt ? t.crit : v < 50 ? t.cold : t.text;
        const vw = cv.text(ok ? G.fmt(o.T(v), 0) : '--', p.x + p.w - 64, p.y + p.h / 2 + 18, 52, col, { align: 'right', font: 'num' });
        cv.text(o.tU, p.x + p.w - 58, p.y + p.h / 2 + 18, 24, t.dim);
        void vw;
    });
}

module.exports = { registerTheme, drawQm, QM_GOLD };
