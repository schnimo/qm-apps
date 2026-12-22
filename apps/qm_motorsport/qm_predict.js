'use strict';
/**
 * qm_predict.js - Queensland Motorsport "Boost Predictor": the boost you would get if you floored it now, and how
 * long it would take, learned from this car's own pulls.
 *
 * Learning: each time the throttle goes to 90 % or more in a gear, the rpm, gear and boost at that moment are kept
 * and the boost followed until it stops growing (no 0.03 bar more for 0.7 s, or 6 s). That gives one lesson: the
 * peak it reached and the seconds to 90 % of the way there. Lifting, shifting or missing readings before then
 * throw the lesson away. The last 5 lessons are kept per gear and 500 rpm band; their median is used, so one odd
 * pull changes little.
 *
 * Predicting: from the lessons in this gear within 500 rpm (weighted by nearness), else the gear either side. With
 * boost already part of the way up, the time is shortened by the share of the climb already done. Where this car
 * has no lesson near, there is no prediction (nothing is guessed from other cars). During a stab the prediction made
 * at its start is held, with the time counting down.
 *
 *   const p = new BoostPredictor({ dir, log });      dir null: nothing saved (demo)
 *   p.feed({ rpm, boost (bar), throttle }, gear, now)
 *   p.now()   -> null | { boost (bar), secs, sweet (under 0.7 s to at least 85 % of the best learned), live }
 *   p.count() -> lessons kept;  p.reset()
 * Saved in <dir>/predict.json.
 */
const fs = require('fs');
const path = require('path');
const QMSave = require('./qm_save');

const isNum = (x) => typeof x === 'number' && isFinite(x);
const BAND = 500, KEEP = 5, GROW = 0.03, FLAT_MS = 700, MAX_MS = 6000, GAP_MS = 1500;
const med = (a) => { const s = a.slice().sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };

class BoostPredictor {
    constructor(o) {
        this.log = o.log || { info() {}, warn() {} };
        this.file = o.dir ? path.join(o.dir, 'predict.json') : null;
        this.cells = {};        // 'gear:band' -> [[rpm, boost at the start, peak, seconds], ...]
        this.stab = null; this.pred = null; this.low = false; this.last = 0;
        if (this.file) {
            try {
                const c = JSON.parse(fs.readFileSync(this.file, 'utf8')).cells || {};
                Object.keys(c).forEach((k) => {
                    const ok = Array.isArray(c[k]) ? c[k].filter((q) => Array.isArray(q) && q.length === 4 && q.every(isNum)) : [];
                    if (/^\d+:\d+$/.test(k) && ok.length) this.cells[k] = ok.slice(-KEEP);
                });
            } catch (e) { /* none yet */ }
        }
    }

    count() { return Object.keys(this.cells).reduce((n, k) => n + this.cells[k].length, 0); }

    reset() {
        this.cells = {}; this.stab = null; this.pred = null;
        this.save();
    }

    save() {
        if (!this.file) return;
        try { QMSave.write(this.file, JSON.stringify({ v: 1, cells: this.cells })); } catch (e) { this.log.warn('predict: not saved: ' + e.message); }
    }

    /** { b0, peak, secs } for this gear and rpm, or null where nothing near was learned. */
    lesson(gear, rpm) {
        const at = (g) => {
            let w = 0, b0 = 0, peak = 0, secs = 0;
            const mid = Math.floor(rpm / BAND);
            for (let i = mid - 1; i <= mid + 1; i++) {
                const c = this.cells[g + ':' + i];
                if (!c) continue;
                const near = 1 - Math.abs(med(c.map((q) => q[0])) - rpm) / BAND;
                if (near <= 0) continue;
                w += near; b0 += near * med(c.map((q) => q[1])); peak += near * med(c.map((q) => q[2])); secs += near * med(c.map((q) => q[3]));
            }
            return w > 0 ? { b0: b0 / w, peak: peak / w, secs: secs / w } : null;
        };
        return at(gear) || at(gear + 1) || at(gear - 1);
    }

    predict(gear, rpm, boost) {
        const l = this.lesson(gear, rpm);
        if (!l) return null;
        const left = Math.max(0, Math.min(1.3, (l.peak - boost) / Math.max(0.2, l.peak - l.b0)));
        let best = 0;
        Object.keys(this.cells).forEach((k) => { best = Math.max(best, med(this.cells[k].map((q) => q[2]))); });
        const secs = l.secs * left;
        return { boost: l.peak, secs, sweet: secs < 0.7 && l.peak >= best * 0.85, live: false };
    }

    feed(d, gear, now) {
        const ok = isNum(d.rpm) && isNum(d.boost) && isNum(d.throttle) && isNum(gear) && gear >= 1 && d.rpm >= 1200;
        const gap = now - this.last > GAP_MS || now < this.last;
        this.last = now;
        if (!ok || gap) { this.stab = null; this.pred = null; this.low = ok && d.throttle < 60; return; }
        const s = this.stab;
        if (s) {
            if (gear !== s.gear || d.throttle < 85) { this.stab = null; this.pred = null; this.low = d.throttle < 60; return; }
            const t = now - s.t0;
            s.pts.push([t, d.boost]);
            if (d.boost > s.peak + GROW) { s.peak = d.boost; s.grew = t; }
            if (s.pred) this.pred = { boost: s.pred.boost, secs: Math.max(0, s.pred.secs - t / 1000), sweet: s.pred.sweet, live: true };
            if (t - s.grew >= FLAT_MS || t >= MAX_MS) this.learn(s);
            return;
        }
        if (d.throttle >= 90) {
            // (only a stab from part throttle teaches: one already flat out when the readings start has no start)
            if (this.low) this.stab = { gear, rpm: d.rpm, b0: d.boost, peak: d.boost, grew: 0, t0: now, pts: [[0, d.boost]], pred: this.predict(gear, d.rpm, d.boost) };
            else this.pred = null;
            this.low = false;
            return;
        }
        if (d.throttle < 60) this.low = true;
        this.pred = this.predict(gear, d.rpm, d.boost);
    }

    learn(s) {
        this.stab = null; this.pred = null;
        if (s.peak < 0.3 || s.peak - s.b0 < 0.2) return;        // (no climb to time)
        const goal = s.b0 + (s.peak - s.b0) * 0.9;
        let secs = null;
        for (let i = 1; i < s.pts.length; i++) {
            const a = s.pts[i - 1], b = s.pts[i];
            if (b[1] >= goal) { secs = (a[0] + (b[0] - a[0]) * (b[1] > a[1] ? (goal - a[1]) / (b[1] - a[1]) : 0)) / 1000; break; }
        }
        if (!isNum(secs)) return;
        const r = (x) => Math.round(x * 1000) / 1000, k = s.gear + ':' + Math.floor(s.rpm / BAND);
        this.cells[k] = (this.cells[k] || []).concat([[Math.round(s.rpm), r(s.b0), r(s.peak), r(secs)]]).slice(-KEEP);
        this.log.info('predict: learned gear ' + s.gear + ' from ' + Math.round(s.rpm) + ' rpm: ' + s.peak.toFixed(2) + ' bar in ' + secs.toFixed(2) + ' s' + (s.pred ? ' (predicted ' + s.pred.boost.toFixed(2) + ' in ' + s.pred.secs.toFixed(2) + ')' : ''));
        this.save();
    }

    now() { return this.pred; }
}

module.exports = { BoostPredictor };
