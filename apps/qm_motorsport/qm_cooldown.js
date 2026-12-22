'use strict';
/**
 * qm_cooldown.js - the turbo cool-down timer.
 *
 * Schnimo keeps a tally of how hard the turbo has been worked: seconds on boost (over 0.7 bar; more for more boost) add
 * to it, gentle driving takes it back off. When the car is put in Park with the engine running and the tally is high
 * enough (about two hard pulls' worth), the countdown starts: the idle time still owed, to the second, on the HUD, in the
 * cluster widget and under the Dash's gear, and once on the cluster as a pop-up. At zero: OK TO SWITCH OFF.
 *
 *   owed (s)    hard driving: + 2.5 s a second x boost / 1.2 bar (0.6 to 1.6); with no boost reading, full throttle
 *               over 4000 rpm counts as hard; gentle driving: - 0.5 s a second; stopped, idling: - 1 s a second;
 *               engine off: - 0.5 s a second (the car's own after-run cooling); at most 150 s
 *   starts      in Park for 3 s (stopped, 2 km/h or less, where the gear can't be read), the engine running, owed
 *               30 s or more; oil 115 C or hotter adds 20 s at that moment. Standing in D (at the lights) shows
 *               nothing, but the idling there still counts off what is owed
 *   ends        owed down to 0 (OK TO SWITCH OFF for 10 s), out of Park or the car moves off (the count kept: it
 *               comes back the next time in Park while 10 s or more are owed), or the engine stops
 *
 * Not from demo data. Settings: coolDown (true / false).
 *
 *   const C = new CoolDown({ settings, log });
 *   C.feed(d, now, park)   d: the car's values (speed km/h, rpm, boost bar, throttle %, oil C, demo); park: true
 *                          in P, false in any other gear, null when the gear can't be read
 *   C.view() -> null | { state: 'counting', left: s, total: s } | { state: 'done' }
 *   C.take() -> null | 'start' | 'done'    once each (the cluster's pop-ups); 'start' once in 2 minutes
 *   C.call() -> null | { word, tone }      the Dash's line under the gear
 */
const HARD_BAR = 0.7, START_S = 30, RESUME_S = 10, MAX_S = 150, HOT_OIL = 115, DONE_MS = 10000, POP_GAP_MS = 120000;
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

class CoolDown {
    constructor(o) {
        this.settings = o.settings; this.log = o.log;
        this.owed = 0; this.state = 'idle'; this.total = 0;
        this.last = 0; this.stillSince = 0; this.offSince = 0; this.doneUntil = 0;
        this.events = []; this.popAt = -Infinity;
        this.begun = false;           // a count has started and not run out: it comes back at the next stop
    }

    on() { return this.settings.get('coolDown') !== false; }

    feed(d, now, park) {
        const dt = this.last ? clamp((now - this.last) / 1000, 0, 1) : 0;
        this.last = now;
        if (!this.on() || !d || d.demo) { this.state = 'idle'; this.events = []; this.begun = false; return; }
        const rpm = num(d.rpm), spd = num(d.speed), boost = num(d.boost), thr = num(d.throttle), oil = num(d.oil);
        // engine off (switched off, or auto start-stop): the countdown goes; the turbo keeps cooling
        if (!(rpm !== null && rpm > 300)) {
            if (!this.offSince) this.offSince = now;
            this.owed = Math.max(0, this.owed - dt * 0.5);
            if (this.state !== 'idle' && now - this.offSince > 3000) { this.state = 'idle'; this.log.info('cooldown: engine off, ' + Math.ceil(this.owed) + ' s were left'); }
            if (this.owed <= 0) this.begun = false;
            return;
        }
        this.offSince = 0;
        // hard work on the turbo
        const hard = boost !== null ? boost >= HARD_BAR : (thr !== null && thr >= 80 && rpm >= 4000);
        if (hard) this.owed = Math.min(MAX_S, this.owed + dt * 2.5 * (boost !== null ? clamp(boost / 1.2, 0.6, 1.6) : 1));
        const stopped = spd !== null && spd <= 2;
        // standing, but not in Park (at the lights in D): nothing shown, the idle still cools
        if (stopped && park === false) {
            this.stillSince = 0;
            if (!hard) this.owed = Math.max(0, this.owed - dt);
            if (this.state !== 'idle') this.state = 'idle';
            return;
        }
        if (!stopped) {
            this.stillSince = 0;
            if (!hard) this.owed = Math.max(0, this.owed - dt * 0.5);
            if (this.owed <= 0) this.begun = false;
            if (this.state !== 'idle') this.state = 'idle';
            return;
        }
        if (!this.stillSince) this.stillSince = now;
        if (this.state === 'idle') {
            if (now - this.stillSince > 3000 && this.owed >= (this.begun ? RESUME_S : START_S)) {
                if (!this.begun && oil !== null && oil >= HOT_OIL) this.owed = Math.min(MAX_S, this.owed + 20);
                if (!this.begun) this.total = Math.ceil(this.owed);
                this.state = 'counting'; this.begun = true;
                this.log.info('cooldown: ' + this.total + ' s of idle owed' + (oil !== null ? ' (oil ' + Math.round(oil) + ' C)' : ''));
                if (now - this.popAt > POP_GAP_MS) { this.popAt = now; this.events.push('start'); }
            } else this.owed = Math.max(0, this.owed - dt);          // stopped, idling, under the mark: it cools too
            return;
        }
        if (this.state === 'counting') {
            this.owed = Math.max(0, this.owed - dt);
            if (this.owed <= 0) { this.state = 'done'; this.begun = false; this.doneUntil = now + DONE_MS; this.events.push('done'); this.log.info('cooldown: done'); }
        } else if (this.state === 'done' && now > this.doneUntil) this.state = 'idle';
    }

    view() {
        if (this.state === 'counting') return { state: 'counting', left: Math.ceil(this.owed), total: Math.max(1, this.total) };
        if (this.state === 'done') return { state: 'done' };
        return null;
    }

    take() { return this.events.shift() || null; }

    call() {
        const v = this.view();
        if (!v) return null;
        return v.state === 'done' ? { word: 'OK TO SWITCH OFF', tone: 'green' } : { word: 'COOL DOWN ' + mmss(v.left), tone: 'blue' };
    }
}

/** seconds as m:ss */
function mmss(s) { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60); }

module.exports = { CoolDown, mmss, START_S, MAX_S };
