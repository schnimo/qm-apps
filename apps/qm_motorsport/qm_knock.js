'use strict';
/**
 * qm_knock.js - the knock warning: the engine unit's own knock control pulling ignition timing while the car is on load.
 *
 * What is read: 22 554C (DME8FF_R: the knock control's mean cylinder-individual retard, 0.375 degree steps), one short
 * request about twice a second, and only on load (LOAD: revs and pedal), so it costs the link nothing the rest of the
 * time. Its size is used, not its sign: the value is a retard, the knock control never advances past the map.
 * A single reading can be a leftover, so a warning takes two in a row at WARN or over, or one at HARD.
 *
 *   const K = new KnockWatch();   K.wants(d) -> true while it is worth asking (d: rpm, throttle)
 *   K.feed(deg, d, now)           each reading;   K.view(now) -> { deg } for HOLD ms after a warning, else null
 *   K.half(mono) -> true: one reading was over WARN and the second, which decides, is due (AGAIN ms later): it goes first
 */
const LOAD = { rpm: 2000, pedal: 50 };
const WARN = 2.25, HARD = 4.5, HOLD = 4000, PAIR = 2500, AGAIN = 800;
const num = (v) => typeof v === 'number' && isFinite(v);

class KnockWatch {
    constructor() { this.prev = null; this.deg = 0; this.at = null; this.one = 0; }
    /** (on the readings' own clock, which the caller gives with heard()) */
    heard(t) { this.one = this.prev && this.prev.deg >= WARN ? t : 0; }
    half(t) { return this.one > 0 && t - this.one >= AGAIN && t - this.one < PAIR; }
    wants(d) { return !!d && num(d.rpm) && d.rpm >= LOAD.rpm && num(d.throttle) && d.throttle >= LOAD.pedal; }
    feed(v, d, now) {
        if (!num(v) || !this.wants(d)) { this.prev = null; return; }
        const deg = Math.abs(v), p = this.prev;
        this.prev = { deg, t: now };
        if (deg >= HARD || (deg >= WARN && p && p.deg >= WARN && now - p.t <= PAIR)) {
            // (the worst of one episode stays up)
            this.deg = this.view(now) ? Math.max(this.deg, deg) : deg; this.at = now;
        }
    }
    view(now) { return this.at !== null && now >= this.at && now - this.at < HOLD ? { deg: this.deg } : null; }
}
module.exports = { KnockWatch, WARN, HARD, HOLD, LOAD };
