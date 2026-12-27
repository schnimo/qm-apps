'use strict';
/**
 * qm_drag.js - Schnimo's drag timer: 0-100, 100-200, the eighth and the quarter mile (0-60, 60-130 mph), timed by itself.
 *
 * The clock is the car's own speed signal, no GPS: each time is where the speed (or the distance, the speed added up)
 * crosses its mark between two readings. The start is worked out from the first readings of the car moving, as the wheels
 * give no speed for the first moment. Good to about a tenth; the road's slope and a rolling-out foot are not taken off.
 *
 *   const d = new Drag({ dir, log })
 *   d.speed(kmh)             each speed reading as it comes
 *   d.tick(throttle or null[, now, readAt])   about 20 times a second; readAt: when that throttle was read, where it is
 *                            read now and then only (one from before the run says nothing about it)
 *   d.view()                 { live: null | { t, v, dist, from }, ready, runs, best }
 *   d.done()                 the last run saved { id, ... }, for the cluster's pop-up
 * A run: { id, at, roll, t100, t60m, t200 (100-200), t130m (60-130 mph), t201, v201, t402, v402, top, line: [[t, kmh]] }.
 * A standing run begins from standstill with the pedal down; a rolling one with full throttle. It ends at a lift, a speed
 * falling back, a gap in the readings or a minute. Kept in <dir>/drag.json: the last KEEP runs and the best of each time.
 */
const fs = require('fs'), path = require('path');
const QMSave = require('./qm_save');
let mglass_ = null;
const mglass = () => mglass_ || (mglass_ = require('./qm_mglass'));      // (needs this file itself: looked up once, not for every card drawn)
const KEEP = 12, GAP = 1000, MIN_THR = 75, LIFT_THR = 40, LIFT_MS = 1200, MAX_S = 60;
const MPH = 1.609344, EIGHTH = 201.168, QUARTER = 402.336;
const KEYS = ['t100', 't60m', 't200', 't130m', 't201', 't402'];
const num = (v) => typeof v === 'number' && isFinite(v);
const mono = () => { const t = process.hrtime(); return t[0] * 1e3 + t[1] / 1e6; };

class Drag {
    constructor(o) {
        this.log = o.log; this.file = o.dir ? path.join(o.dir, 'drag.json') : null;
        this.data = { runs: [], best: {} };
        this.cur = null; this.last = null; this.stillAt = null; this.thr = null; this.thrT = 0; this.finished = null;
        try { const d = JSON.parse(fs.readFileSync(this.file, 'utf8')); if (d && Array.isArray(d.runs) && d.best) this.data = d; } catch (e) { /* none yet */ }
    }
    reset() { this.data = { runs: [], best: {} }; this.finished = null; this._save(); }
    _save() { if (this.file) try { QMSave.write(this.file, JSON.stringify(this.data)); } catch (e) { this.log.warn('drag: ' + e.message); } }

    tick(throttle, now, readAt) {
        now = now === undefined ? mono() : now;
        const c = this.cur;
        this.thr = num(throttle) && !(c && readAt !== undefined && readAt < c.born) ? throttle : null;
        if (!c) return;
        if (now - this.last.t > GAP) return this._end();                        // the readings stopped
        if (this.thr !== null) {
            if (this.thr >= MIN_THR) c.floored = true;
            if (this.thr < LIFT_THR) { if (!c.lift) c.lift = now; if (now - c.lift > LIFT_MS) this._end(); } else c.lift = 0;
        }
    }

    speed(v, now) {
        if (!num(v) || v < 0 || v > 450) return;
        now = now === undefined ? mono() : now;
        const p = this.last;
        this.last = { t: now, v };
        if (v < 0.5) {
            if (this.cur) this._end();
            if (this.stillAt === null) this.stillAt = now;
            return;
        }
        // the same value again (the timed read of a value already sent): nothing new, and not a moment without acceleration
        if (this.cur && p && v === p.v && now - (this.cur.fresh || 0) < 400) return;
        const still = this.stillAt !== null && now - this.stillAt >= 500;
        this.stillAt = null;
        const c = this.cur;
        if (c) c.fresh = now;
        if (!c) {
            if (still && p) this._begin(false, now, v, p.t);
            else if (v >= 30 && v < 190 && this.thr !== null && this.thr >= 90) this._begin(true, now, v);
            return;
        }
        if (now - p.t > GAP) return this._end();
        if (c.t0 === null) {                                       // standing: the start, once the speed says how hard it goes
            c.raw.push([now, v]);
            if (now - c.raw[0][0] > 2000) { this.cur = null; return; }          // rolling off gently: no run
            if (v < 8 || now - c.raw[0][0] < 60) return;
            // back along the slope of the first readings, not before the last standstill reading
            const a = c.raw[0], k = (v - a[1]) / (now - a[0]);
            c.t0 = k > 0 ? Math.max(a[0] - 400, c.zero, a[0] - a[1] / k) : a[0];
            c.line.push([0, 0]);
            c.raw.forEach((r) => this._step(c, r[0], r[1]));
            c.raw = null;
        } else this._step(c, now, v);
        if (v < c.top - 8 || (now - c.t0) / 1000 > MAX_S) this._end();
    }

    _begin(roll, now, v, zero) {
        this.cur = { roll, born: now, t0: roll ? now : null, raw: roll ? null : [[now, v]], line: roll ? [[0, v]] : [], dist: 0, top: v, r: {}, floored: roll, lift: 0, fresh: now, zero };
    }

    /** One reading: the marks crossed since the one before, each at its place between the two. */
    _step(c, now, v) {
        const t = (now - c.t0) / 1000, p = c.line[c.line.length - 1], dt = t - p[0], r = c.r;
        if (dt <= 0) return;
        const at = (mark) => (p[1] < mark && v >= mark ? p[0] + dt * (mark - p[1]) / (v - p[1]) : null);
        const x100 = at(100), x200 = at(200), x60 = at(60 * MPH), x130 = at(130 * MPH);
        if (x100 !== null && c.x100 === undefined) { c.x100 = x100; if (!c.roll) r.t100 = x100; }
        if (x60 !== null && c.x60 === undefined) { c.x60 = x60; if (!c.roll) r.t60m = x60; }
        if (x200 !== null && c.x100 !== undefined && r.t200 === undefined) r.t200 = x200 - c.x100;
        if (x130 !== null && c.x60 !== undefined && r.t130m === undefined) r.t130m = x130 - c.x60;
        const d1 = c.dist + (p[1] + v) / 7.2 * dt;
        if (!c.roll) [[EIGHTH, '201'], [QUARTER, '402']].forEach((m) => {
            if (c.dist < m[0] && d1 >= m[0]) { const f = (m[0] - c.dist) / (d1 - c.dist); r['t' + m[1]] = p[0] + dt * f; r['v' + m[1]] = p[1] + (v - p[1]) * f; }
        });
        c.dist = d1; c.top = Math.max(c.top, v);
        c.line.push([t, v]);
    }

    _end() {
        const c = this.cur, r = c && c.r;
        this.cur = null;
        // (without the pedal going down it was ordinary driving; a car that sends no pedal: a brisk one counts)
        if (!c || !KEYS.some((k) => num(r[k])) || !(c.floored || (this.thr === null && num(r.t100) && r.t100 < 10))) return;
        const line = c.line.filter((q, i) => i % Math.max(1, Math.ceil(c.line.length / 90)) === 0 || i === c.line.length - 1);
        const run = Object.assign({ id: Date.now(), at: new Date().getTime(), roll: c.roll, top: c.top, line: line.map((q) => [Math.round(q[0] * 100) / 100, Math.round(q[1] * 10) / 10]), news: [] }, r);
        const B = this.data.best;
        KEYS.forEach((k) => { if (num(run[k]) && (!B[k] || run[k] < B[k].t)) { if (B[k]) run.news.push(k); B[k] = { t: run[k], at: run.at, v: run['v' + k.slice(1)] }; } });
        // the run the chart compares with: the quickest quarter mile, else 0-100
        const key = num(run.t402) ? 't402' : 't100', g = this.data.ghost;
        if (!c.roll && num(run[key]) && (!g || (key === 't402' && g.key !== 't402') || (key === g.key && run[key] < g.t))) this.data.ghost = { key, t: run[key], id: run.id, line: run.line };
        this.data.runs.unshift(run);
        this.data.runs.length = Math.min(KEEP, this.data.runs.length);
        this.finished = run;
        this._save();
        this.log.info('drag: ' + KEYS.filter((k) => num(run[k])).map((k) => k + ' ' + run[k].toFixed(2)).join(', ') + ', ' + c.line.length + ' readings');
    }

    done() { return this.finished; }
    /** When the run being timed began (0: none). */
    running() { return this.cur ? this.cur.born : 0; }
    /** A run from standstill with no pedal reading since it began (readAt: when the last one was): it wants one. */
    asks(readAt) { return !!this.cur && !this.cur.roll && this.cur.born > readAt; }
    view() {
        const c = this.cur, l = c && c.line[c.line.length - 1];
        return { live: c && l && c.floored ? { t: Math.max(l[0], (mono() - c.t0) / 1000), v: l[1], dist: c.dist, roll: c.roll, line: c.line } : null, ready: this.stillAt !== null,
            runs: this.data.runs, best: this.data.best, ghost: this.data.ghost || null };
    }
}

/** What the page shows in the demo. */
function demo() {
    const make = (id, k, roll) => {
        const d = new Drag({ dir: null, log: { info() {}, warn() {} } });
        d.speed(0, 0); d.speed(0, 600); d.tick(100, 600);
        for (let t = 0.05; t < 13; t += 0.05) { d.speed(265 * (1 - Math.exp(-t / (6.9 * k))), 600 + t * 1000); d.tick(100, 600 + t * 1000); }
        d._end();
        return Object.assign(d.finished, { id, at: Date.now() - id * 420000 }, roll ? { roll: true } : {});
    };
    const runs = [1.03, 1, 1.07, 1.05].map((k, i) => make(i + 1, k)), best = {};
    runs.forEach((r) => KEYS.forEach((k) => { if (num(r[k]) && (!best[k] || r[k] < best[k].t)) best[k] = { t: r[k], v: r['v' + k.slice(1)] }; }));
    return { live: null, ready: false, runs, best, ghost: { id: 2, line: runs[1].line } };
}

/* ---------------- the page (a tab of Tune) ---------------- */
const GOLD = '#f5b814', CREAM = '#f4f0e6', DIM = '#9ea2a9', GREEN = '#3ddc84', BLUE = '#5aa9ff';
function panel(cv, x, y, w, h) {
    const k = 22;
    if (mglass().glass(cv, x, y, w, h, k)) return;
    cv.fill([[x, y], [x + w - k, y], [x + w, y + k], [x + w, y + h], [x + k, y + h], [x, y + h - k]], '#15171b');
    cv.fillRect(x, y, 96, 3, GOLD);
}
/** The four times shown, in the units picked: [key, name]. */
const marks = (mph) => (mph ? [['t60m', '0-60 MPH'], ['t130m', '60-130 MPH']] : [['t100', '0-100'], ['t200', '100-200']]).concat([['t201', '1/8 MILE'], ['t402', '1/4 MILE']]);

/** ui = { v: view(), mph, state: { sel }, demo } */
function drawDrag(cv, t, G, ui, lay) {
    lay = lay || {};
    const W = lay.W || 1600, top = G.TOP + 18, bot = (lay.bottom || G.BOTTOM) - 8, offX = lay.offX || 0, lx = 24, lw = 700, rx = lx + lw + 24, rw = W - 24 - rx;
    const v = ui.v, st = ui.state, M = marks(ui.mph), sp = (x) => (ui.mph ? x / MPH : x), sU = ui.mph ? 'mph' : 'km/h';
    st.sel = Math.max(0, Math.min(v.runs.length - 1, st.sel || 0));
    const run = v.runs[st.sel] || null, L = v.live;
    panel(cv, lx, top, lw, bot - top);
    panel(cv, rx, top, rw, bot - top);
    cv.text('DRAG TIMES', lx + 26, top + 44, 28, CREAM, { font: 'bold', spacing: 0.1 });
    if (L) cv.text('RUNNING', lx + lw - 34, top + 42, 17, GREEN, { align: 'right', font: 'bold', spacing: 0.2 });
    else if (run) { const d = new Date(run.at), two = (n) => ('0' + n).slice(-2); cv.text((st.sel ? 'RUN ' + (st.sel + 1) : 'LATEST RUN') + ' · ' + two(d.getHours()) + ':' + two(d.getMinutes()), lx + lw - 34, top + 42, 17, DIM, { align: 'right', font: 'bold', spacing: 0.2 }); }
    // four tiles: the time, and the best under it
    const gap = 12, tw = (lw - 52 - gap) / 2, y0 = top + 66, th = (bot - 52 - y0 - gap) / 2;
    if (L) {
        cv.text(L.t.toFixed(1), lx + lw / 2 - 20, y0 + th + 30, 130, CREAM, { align: 'center', font: 'num' });
        cv.text(Math.round(sp(L.v)) + ' ' + sU + (L.roll ? '' : ' · ' + Math.round(L.dist) + ' m'), lx + lw / 2, y0 + th + 84, 28, DIM, { align: 'center', font: 'bold' });
    } else M.forEach((m, i) => {
        const x = lx + 26 + (i % 2) * (tw + gap), y = y0 + Math.floor(i / 2) * (th + gap), b = v.best[m[0]], val = run && num(run[m[0]]) ? run[m[0]] : null, isBest = val !== null && b && val <= b.t + 0.0005;
        cv.fill([[x, y], [x + tw - 10, y], [x + tw, y + 10], [x + tw, y + th], [x, y + th]], '#1b1e23');
        cv.fillRect(x, y, 36, 3, isBest ? GREEN : GOLD);
        cv.text(m[1], x + 18, y + 34, 17, CREAM, { font: 'bold', spacing: 0.15 });
        const vs = Math.min(68, th - 86), w = cv.text(val === null ? '--' : val.toFixed(2), x + 18, y + 46 + vs, vs, val === null ? '#5a5e66' : CREAM, { font: 'num' });
        if (val !== null) cv.text('s', x + 28 + w, y + 46 + vs, 24, DIM, { font: 'bold' });
        const trap = run && run['v' + m[0].slice(1)];
        if (val !== null && num(trap)) cv.text(Math.round(sp(trap)) + ' ' + sU, x + tw - 16, y + 34, 16, DIM, { align: 'right', font: 'bold' });
        cv.text(isBest ? 'YOUR BEST' : b ? 'best ' + b.t.toFixed(2) + ' s' : 'no time yet', x + 18, y + th - 16, 16, isBest ? GREEN : DIM, isBest ? { font: 'bold', spacing: 0.15 } : undefined);
    });
    const ready = v.ready && !L;
    cv.circle(lx + 33, bot - 28, 6, L || ready ? GREEN : DIM);
    cv.text(L ? 'LIFT TO END THE RUN' : ready ? 'READY · FLOOR IT' : 'STOP FULLY, THEN FLOOR IT', lx + 48, bot - 22, 17, L || ready ? GREEN : CREAM, { font: 'bold', spacing: 0.15 });
    cv.text('Track or closed road only', lx + lw - 34, bot - 22, 15, DIM, { align: 'right' });

    // right: speed over time, this run against the best
    cv.text('SPEED', rx + 26, top + 40, 16, DIM, { font: 'bold', spacing: 0.3 });
    const line = L ? L.line : run ? run.line : null, gh = v.ghost && !(run && !L && run.id === v.ghost.id) ? v.ghost.line : null;
    cv.fillRect(rx + 120, top + 33, 16, 4, GOLD); cv.text(L || !st.sel ? 'THIS RUN' : 'RUN ' + (st.sel + 1), rx + 142, top + 40, 13, CREAM, { font: 'bold', spacing: 0.15 });
    if (gh) { cv.fillRect(rx + 250, top + 33, 16, 4, CREAM); cv.text('BEST', rx + 272, top + 40, 13, CREAM, { font: 'bold', spacing: 0.15 }); }
    const rowH = 38, rows = Math.min(4, v.runs.length), listH = rows ? 34 + rows * rowH : 0;
    const px = rx + 62, py = top + 70, pw = rw - 92, ph = bot - py - 40 - listH;
    const all = (line || []).concat(gh || []), tMax = Math.max(5, Math.ceil(all.reduce((m, q) => Math.max(m, q[0]), 0))), stp = ui.mph ? 40 : 50, vMax = Math.max(stp * 2, Math.ceil(all.reduce((m, q) => Math.max(m, sp(q[1])), 0) / stp) * stp);
    for (let k = 0; k <= vMax; k += stp) { const y = py + ph * (1 - k / vMax); cv.fillRect(px, Math.round(y), pw, 1, '#22252a'); cv.text(String(k), px - 10, y + 5, 13, DIM, { align: 'right', font: 'bold' }); }
    const ts = tMax > 24 ? 5 : tMax > 10 ? 2 : 1;
    for (let k = 0; k <= tMax; k += ts) { const x = px + pw * k / tMax; cv.fillRect(Math.round(x), py, 1, ph, '#22252a'); cv.text(k + (k ? '' : ' s'), x, py + ph + 20, 13, DIM, { align: 'center', font: 'bold' }); }
    const plot = (l, c, w) => { if (l && l.length > 1) cv.polyline(l.map((q) => [px + pw * Math.min(1, q[0] / tMax), py + ph * (1 - Math.min(1, sp(q[1]) / vMax))]), w, c); };
    plot(gh, CREAM, 2); plot(line, GOLD, 3.5);
    if (!line) cv.text('Your first run shows here', px + pw / 2, py + ph / 2, 22, DIM, { align: 'center' });
    // the last runs (tap one)
    if (rows) {
        const y1 = bot - listH - 2, cx = (i) => rx + 26 + 120 + (rw - 52 - 120) * (i + 0.5) / 4;
        M.forEach((m, i) => cv.text(m[1], cx(i), y1 + 22, 13, DIM, { align: 'center', font: 'bold', spacing: 0.15 }));
        const from = Math.max(0, Math.min(st.sel - rows + 1, v.runs.length - rows));
        for (let i = 0; i < rows; i++) {
            const n = from + i, r = v.runs[n], y = y1 + 32 + i * rowH, on = n === st.sel;
            cv.fillRect(rx + 20, y, rw - 40, rowH - 5, on ? '#24272c' : '#1a1d21');
            if (on) cv.fillRect(rx + 20, y, 4, rowH - 5, GOLD);
            cv.text(n ? 'Run ' + (n + 1) : 'Latest', rx + 38, y + 22, 16, on ? CREAM : DIM, { font: 'bold' });
            M.forEach((m, k) => { const b = v.best[m[0]], has = num(r[m[0]]); cv.text(has ? r[m[0]].toFixed(2) : '--', cx(k), y + 23, 18, has && b && r[m[0]] <= b.t + 0.0005 ? GREEN : has ? CREAM : '#5a5e66', { align: 'center', font: 'bold' }); });
            if (typeof cv.target === 'function') cv.target(rx + 20 + offX, y, rw - 40, rowH - 5, () => { st.sel = n; }, 'drag.r' + n, 4, 4, null, on);
        }
    }
}

/** The cluster's pop-up for a run: the best thing it timed big, the rest under it. */
function popup(r, mph) {
    const M = marks(mph).filter((m) => num(r[m[0]])), big = M[M.length - 1];
    if (!big) return null;
    const news = r.news.indexOf(big[0]) >= 0, trap = r['v' + big[0].slice(1)];
    const rest = M.slice(0, -1).filter((m) => m[0] !== 't201').map((m) => m[1] + ' ' + r[m[0]].toFixed(2)).concat(num(trap) ? [Math.round(mph ? trap / MPH : trap) + (mph ? ' MPH' : ' KM/H')] : []);
    return { kind: 'warn', icon: 'flag', title: news ? 'NEW BEST' : big[1], value: r[big[0]].toFixed(2), unit: 's', note: (news ? [big[1]] : []).concat(rest).slice(0, 3).join(' · '), colour: news ? GREEN : BLUE };
}
module.exports = { Drag, drawDrag, demo, popup };
