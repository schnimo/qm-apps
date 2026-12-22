'use strict';
/**
 * qm_cyltiming.js - the Misfires tile's other side on the Fuel page (a tap flips it): timing correction per cylinder.
 *
 * The B58's engine unit (DME8FF_R, also B48 / B38) gives each cylinder's ignition angle (22 4A49, 4A4A, 4A4C, 4A4D,
 * 4A4E, 4A4F) and its knock control's mean cylinder-individual retard (22 554C). A cylinder's correction is worked out
 * from them: the mean retard, plus how far the cylinder's own angle is from the cylinders' mean (a cylinder the knock
 * control pulls further sits lower than the others):
 *
 *     corr(i) = (angle(i) - mean of the angles) - mean retard        degrees; negative = timing pulled
 *
 * (A tuner's logger reads the DME's own correction channels from its memory; an app has no safe way to, so this is
 * Schnimo's estimate from the two values the engine unit gives.) It is only judged on load (JUDGE: rpm and pedal): at idle
 * and light load the engine unit sets each cylinder's angle for smooth running, which is not a knock correction. The
 * big number is the most pulled cylinder over the last 10 s on load, so a pull can still be read after lifting.
 *
 *   const T = new CylTiming();  T.feed({ ang: [deg x6], knock: deg }, d, now)    (each new reading; d: rpm, throttle)
 *   T.view(now) -> { corr: [deg | null], judged, worst: { cyl, v } | null, knock }
 *   drawTiming(cv, t, G, x, y, w, h, view, why)
 */
const HOLD_MS = 10000, STALE_MS = 6000;
const JUDGE = { rpm: 2500, pedal: 40 };
const WARN = -0.75, CRIT = -3;
const GREEN = '#2fd27a';

class CylTiming {
    constructor() { this.last = null; this.held = []; }
    /** A reading: r = { ang: [degrees per cylinder, null where it gave none], knock: the mean retard (degrees) or null }. */
    feed(r, d, now) {
        if (!r || !Array.isArray(r.ang)) return;
        const ok = r.ang.filter((v) => typeof v === 'number' && isFinite(v));
        if (!ok.length) return;
        const mean = ok.reduce((a, v) => a + v, 0) / ok.length, kn = typeof r.knock === 'number' && isFinite(r.knock) ? r.knock : 0;
        const corr = r.ang.map((v) => (typeof v === 'number' && isFinite(v) ? Math.round(((v - mean) - kn) * 10) / 10 : null));
        const judged = !!d && typeof d.rpm === 'number' && d.rpm >= JUDGE.rpm && typeof d.throttle === 'number' && d.throttle >= JUDGE.pedal;
        this.last = { t: now, corr, judged, knock: typeof r.knock === 'number' ? r.knock : null };
        if (judged) this.held.push({ t: now, corr });
        while (this.held.length && now - this.held[0].t > HOLD_MS) this.held.shift();
    }
    view(now) {
        const L = this.last;
        if (!L || now - L.t > STALE_MS) return null;
        while (this.held.length && now - this.held[0].t > HOLD_MS) this.held.shift();
        let worst = null;
        this.held.forEach((h) => h.corr.forEach((v, i) => { if (typeof v === 'number' && (!worst || v < worst.v)) worst = { cyl: i + 1, v }; }));
        return { corr: L.corr, judged: L.judged, worst, knock: L.knock };
    }
}

/** A correction as text: one decimal, a plus on an advance, never "-0.0". */
function fmtCorr(v) {
    const r = Math.round(v * 10) / 10;
    return r === 0 ? '0.0' : (r > 0 ? '+' : '') + r.toFixed(1);
}

/**
 * The tile: the most pulled cylinder over the last 10 s on load, big; each cylinder's correction now in a cell along
 * the bottom (as the misfire counts: coloured only while judged). why: the reason when there is nothing to show.
 */
function drawTiming(cv, t, G, x, y, w, h, v, why) {
    const p = G.panel(cv, t, x, y, w, h, 'Cyl timing'), yb = p.y + p.h, big = h > 200 ? 100 : 64;
    const base = y + 52 + big * 0.78, ok = v && Array.isArray(v.corr) && v.corr.some(G.isNum);
    const col = (c) => (c <= CRIT ? t.crit : c <= WARN ? t.warn : t.text);
    if (!ok) {
        cv.text('--', x + 18, base, big, t.dim, { font: 'num' });
        cv.text(why || 'no data', x + 18, yb - G.MARGIN, 22, t.dim);
        return;
    }
    // the most pulled over the last 10 s on load (green while none is pulled), with what it is beside it
    const W = v.worst, has = !!W;
    const bigCol = !has ? t.dim : W.v > WARN ? GREEN : col(W.v);
    // the words beside it keep their size (text much smaller than 20 px draws bigger than it measures): a long number
    // is made smaller instead, so both fit the tile
    const l1 = !has ? 'on load' : W.v > WARN ? 'none pulled' : 'cyl ' + W.cyl, l2 = has ? 'last 10 s' : 'only';
    const sep = has ? 40 : 14, capW = Math.max(cv.textWidth(l1, 22), cv.textWidth(l2, 18)), bs = has ? fmtCorr(W.v) : '--';
    let bsz = big, tw = cv.textWidth(bs, bsz, { font: 'num' });
    const avail = w - 36 - sep - capW;
    if (tw > avail) { bsz = Math.max(32, Math.floor(big * avail / tw)); tw = cv.textWidth(bs, bsz, { font: 'num' }); }
    cv.text(bs, x + 18, base, bsz, bigCol, { font: 'num' });
    if (has) cv.text('°', x + 22 + tw, base - bsz * 0.45, 26, t.dim);
    const cx = x + 18 + tw + sep;
    cv.text(l1, cx, base - big * 0.32, 22, has && W.v <= WARN ? col(W.v) : t.text);
    cv.text(l2, cx, base, 18, t.dim);
    // each cylinder now: "Cyl n" over its correction (dim while not on load: not judged then)
    const corr = v.corr, n = corr.length, gap = 8, cw = (w - 36 - gap * (n - 1)) / n, ch = 74, cy = yb - 12 - ch - G.clamp(yb - Math.round(y + h), 0, 16);
    corr.forEach((c, i) => {
        const cxx = x + 18 + i * (cw + gap), num = G.isNum(c), hit = num && v.judged && c <= WARN;
        cv.roundRect(cxx, cy, cw, ch, 8, G.withAlpha(hit ? (c <= CRIT ? t.crit : t.warn) : t.track, hit ? 0.18 : 0.9));
        cv.text((cw > 84 ? 'Cyl ' : '') + (i + 1), cxx + cw / 2, cy + 26, 22, t.dim, { align: 'center', font: 'bold' });
        const s = num ? fmtCorr(c) : '-', fs = Math.min(28, Math.floor(28 * (cw - 6) / Math.max(1, cv.textWidth(s, 28, { font: 'bold' }))));
        cv.text(s, cxx + cw / 2, cy + ch - 12, fs, !num ? t.dim : !v.judged ? t.dim : hit ? col(c) : t.text, { align: 'center', font: 'bold' });
    });
}

module.exports = { CylTiming, drawTiming, fmtCorr, JUDGE };
