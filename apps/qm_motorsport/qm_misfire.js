'use strict';
/**
 * qm_misfire.js - what the engine unit's misfire counts mean, for the Misfires tile.
 *
 * The counts come from the crankshaft's speed, so a healthy engine collects a few each drive. What tells a fault from
 * that is how many there are for the combustions done, and whether one cylinder has most of them. The limits are Schnimo's
 * own rule of thumb, well under the 1-2 % at which an engine unit sets a fault.
 *
 *   const T = new Tally();   T.turn(rpm, now) about once a second;   T.counts(counts, now) with each reading
 *   judge(counts, T.rate()) -> { level: 'ok' | 'watch' | 'bad', cyl: 1.. or null, total, show: the numbers are worth showing }
 */
const SHOW = 15;                                 // below this in every cylinder: normal, and the tile leaves the numbers out
const ONE_SHARE = 0.6;                           // one cylinder standing out: this share of all
const MANY = 100, LOTS = 500;                    // for all cylinders, while the rate is not known
const RATE_WATCH = 0.001, RATE_BAD = 0.01;       // misfires for each combustion
const OFF_MS = 5000;                             // the engine off this long: the next start begins a new drive
const MIN_FIRED = 20000;                         // combustions before a rate says anything (about 3 minutes' driving)
const num = (v) => typeof v === 'number' && isFinite(v);
const sum = (a) => a.reduce((p, c) => p + (c || 0), 0);

/** Combustions since the counts were first seen (or were reset), and the misfires among them. */
class Tally {
    constructor() { this.drive = 0; this.off = 0; this.clear(); }
    clear() { this.base = null; this.last = 0; this.revs = 0; this.cyl = 6; this.at = null; }
    turn(rpm, now) {
        const dt = this.at === null ? 0 : now - this.at;
        this.at = now;
        if (!num(rpm) || !(dt > 0 && dt < 5000)) return;
        if (rpm <= 300) { this.off += dt; return; }
        // (the turns since the engine was last started, whether the counts were read yet or not)
        if (this.off > OFF_MS) this.drive = 0;
        this.off = 0; this.drive += rpm * dt / 60000;
        if (this.base !== null) this.revs += rpm * dt / 60000;
    }
    counts(c) {
        if (!Array.isArray(c) || !c.length) return;
        const n = sum(c);
        if (this.base !== null && c.length !== this.cyl) this.base = null;       // (a V8's second bank joined: from here on)
        // (fewer than before: a new drive, counted from its start; they are read only now and then while the tile doesn't show)
        if (this.base === null || n < this.last) { const fresh = this.base !== null; this.base = fresh ? 0 : n; this.revs = fresh ? this.drive : 0; }
        this.last = n; this.cyl = c.length;
    }
    rate() { const fired = this.revs * this.cyl / 2; return this.base === null || fired < MIN_FIRED ? null : (this.last - this.base) / fired; }
}

function judge(counts, rate) {
    const total = sum(counts), top = Math.max.apply(null, counts.map((c) => c || 0)), at = counts.indexOf(top);
    if (top < SHOW) return { level: 'ok', cyl: null, total, show: false };
    const known = num(rate), one = counts.length > 1 && top / total >= ONE_SHARE ? at + 1 : null;
    if (known ? rate >= RATE_BAD : total >= LOTS) return { level: 'bad', cyl: one, total, show: true };
    if (one || (known ? rate >= RATE_WATCH : total >= MANY)) return { level: 'watch', cyl: one, total, show: true };
    return { level: 'ok', cyl: null, total, show: true };
}
module.exports = { Tally, judge };
