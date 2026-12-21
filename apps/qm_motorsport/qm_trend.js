'use strict';
/**
 * qm_trend.js - Queensland Motorsport: the 5-minute trend under a big value (Thermals, Fuel), drawn so it reads
 * as data and not as the glass streaks behind it: a soft fill that fades down from the line, the line in the
 * colour of each stretch's state (cold, normal, warn, hot), and a lit dot at the value shown now.
 *
 *   trend(cv, t, box, values, opts)          the trace in box { x, y, w, h } (y = its top), values oldest first
 *   statTrend(cv, t, x, y, w, h, g, hist)    the trace where the kit's stat() tile would put its own (g as for stat)
 */
const G = require('./kit/gauges');

const isNum = G.isNum, A = G.withAlpha;

/** The scale: the values' range, at least 5 % of their size (or 1) so a steady value draws a steady line, centred. */
function scale(vals) {
    const mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
    const span = Math.max(mx - mn, Math.abs(mn + mx) / 2 * 0.05, 1), lo = mn - (span - (mx - mn)) / 2;
    return [lo, lo + span];
}

/** At most n points (each the mean of its share of the samples; none read in a share: a gap), so a frame sends
 *  about one point per 5 px and not all 300 seconds. */
function bucket(vals, n) {
    if (!(vals.length > n)) return vals.slice();
    const out = [], k = vals.length / n;
    for (let i = 0; i < n; i++) {
        const a = Math.floor(i * k), e = Math.max(a + 1, Math.floor((i + 1) * k));
        let s = 0, c = 0;
        for (let j = a; j < e; j++) if (isNum(vals[j])) { s += vals[j]; c++; }
        out.push(c ? s / c : null);
    }
    return out;
}

/**
 * The trace. o = { colourOf(v) (a value's colour; default t.accent), now (the value shown: the line ends on it),
 * dot (true), target (values of a second, thin line on the same scale) }.
 */
function trend(cv, t, b, values, o) {
    o = o || {};
    const most = Math.max(24, Math.round(b.w / 6)), vals = bucket(values || [], most), tv = o.target ? bucket(o.target, most) : [];
    if (isNum(o.now)) vals.push(o.now);
    const ok = vals.filter(isNum), tg = tv.filter(isNum);
    if (ok.length < 3 || !(b.w > 20 && b.h > 8)) return false;
    const [lo, hi] = scale(ok.concat(tg));
    const top = b.y + 4, bot = b.y + b.h - 2, X = (i, n) => b.x + (i / Math.max(1, n - 1)) * b.w;
    const Y = (v) => bot - ((v - lo) / (hi - lo)) * (bot - top);
    const colourOf = o.colourOf || (() => t.accent);
    // the points in runs without a gap (a missing reading breaks the line; nothing is made up across it)
    const n = vals.length, runs = [];
    let run = null;
    vals.forEach((v, i) => {
        if (!isNum(v)) { run = null; return; }
        if (!run) runs.push(run = []);
        run.push([X(i, n), Y(v), v]);
    });
    const last = vals[n - 1], endCol = colourOf(isNum(last) ? last : ok[ok.length - 1]);
    // the fill: faint down to the baseline, stronger near the line (two bands under it), in the colour of now
    runs.forEach((r) => {
        if (r.length < 2) return;
        const pts = r.map((p) => [p[0], p[1]]);
        cv.fillUnder(pts, bot, A(endCol, 0.1));
        const under = pts.map((p) => [p[0], Math.min(bot, p[1] + 16)]).reverse();
        cv.fill(pts.concat(under), A(endCol, 0.14), true);
    });
    // a target as a thin line over the fill
    if (tg.length > 2) {
        const m = tv.length, tp = [];
        tv.forEach((v, i) => { if (isNum(v)) tp.push([X(i, m), Y(v)]); });
        if (tp.length > 1) cv.polyline(tp, 1.5, A(t.text, 0.5));
    }
    // the line: each stretch in its state's colour (a run of one colour drawn as one polyline)
    runs.forEach((r) => {
        if (r.length < 2) return;
        let seg = [r[0]], c = colourOf(r[0][2]);
        for (let i = 1; i < r.length; i++) {
            const ci = colourOf(r[i][2]);
            seg.push(r[i]);
            if (ci !== c || i === r.length - 1) {
                cv.polyline(seg.map((p) => [p[0], p[1]]), 3, c);
                seg = [r[i]]; c = ci;
            }
        }
    });
    // now: a lit dot at the line's end
    if (o.dot !== false && isNum(last)) {
        const ex = X(n - 1, n), ey = Y(last);
        cv.circle(ex, ey, 11, A(endCol, 0.22));
        cv.circle(ex, ey, 6.5, endCol);
        cv.circle(ex, ey, 2.6, '#ffffff');
    }
    return true;
}

/**
 * The trace where the kit's stat() puts its own (call stat() with no history, then this): the same box (under
 * the value, over the sub line, following a stretched panel), so a tile looks the same but for the trace.
 */
function statTrend(cv, t, x, y, w, h, g, history) {
    if (!(h > 150)) return false;
    const hb = y + h >= 500 && cv.extra ? h + cv.extra : h;      // (the kit's stretch(): a bottom panel goes on down)
    const size = g.size || Math.min(96, h * 0.42), vy = y + 52 + size * 0.78;
    const hy = y + hb - (g.sub ? G.MARGIN + 28 : G.MARGIN), hh = Math.min(64, h * 0.26, hy - vy - 14);
    if (!(hh > 10)) return false;
    const base = g.color ? t[g.color] || g.color : t.accent;
    // (the line ends on the value as the tile shows it: a reading that moves under its last digit changes nothing drawn)
    const k = Math.pow(10, g.decimals || 0), now = isNum(g.value) ? Math.round(g.value * k) / k : null;
    return trend(cv, t, { x: x + 18, y: hy - hh, w: w - 36 - 10, h: hh }, history, {
        now, colourOf: (v) => G.zoneColor(t, g, v, base),
    });
}

module.exports = { trend, statTrend };
