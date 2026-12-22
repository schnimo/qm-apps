'use strict';
/**
 * qm_zuzu.js - Zuzu, Queensland Motorsport's co-pilot: a small parrot who lives in the cluster widget (Settings:
 * Cluster widget design = Zuzu) and reacts to the drive.
 *
 * Life: his life, kept between drives in <dataDir>/zuzu.json (what the driver sees: hearts, energy, a level, a line
 *   on how he feels). He is cared for by looking after the car, never by driving fast: warming the oil up gently and
 *   finishing the turbo cool-down cheer him up and earn points, as do kilometres; revving a cold engine upsets him.
 *   He tires over hours of driving and rests while the car is off. He can't die, and nothing in the car changes.
 *     const L = new Life({ dir, log });  L.feed({ d, cold (bool: over the cold zone), cool ('done' once) }, now)
 *     L.view() -> { level, title, hearts 0..5, energy 0..5, tired, sad, missed, say }
 *
 * Puppet: the picture. His parts (wing, body, head, pupils, lids, scowl, open beak) and his five big reactions are
 *   image layers of cluster-render, each sent ONCE; after that only small messages turn, slide and stretch them, which
 *   the cluster plays itself between two of ours. His head hangs on springs that the car's g-forces, the throttle and
 *   his own whims pull at, so no two minutes look the same. If the cluster refuses an animation the layers are set
 *   to each place instead (10 steps a second).
 *     const P = new Puppet({ log });
 *     P.frame(cr, { target, x, y (his feet), k (scale) }, s, now, { hidden, psst })      each cluster tick
 *     P.drop(cr)  his layers gone;  P.lost()  the renderer went away;  P.refused(op)
 */
const fs = require('fs');
const path = require('path');
const QMSave = require('./qm_save');
const ART = require('./qm_zuzu_art');

const isNum = (x) => typeof x === 'number' && isFinite(x);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const rnd = (a, b) => a + Math.random() * (b - a);

/* ------------------------------------------------------------------ his life */
const LEVELS = [[0, 'HATCHLING'], [40, 'ROOKIE'], [150, 'CO-DRIVER'], [400, 'RACER'], [900, 'CHAMPION'], [2000, 'LEGEND']];
class Life {
    constructor(o) {
        this.log = o.log || { info() {}, warn() {} };
        this.file = o.dir ? path.join(o.dir, 'zuzu.json') : null;
        this.d = { xp: 0, mood: 75, energy: 100, seen: 0 };
        this.last = 0; this.savedAt = 0; this.coldSeen = false; this.hurt = false; this.hurtAt = -1e9; this.saidAt = -1e9; this.word = ''; this.missed = false; this.met = false;
        if (this.file) {
            try {
                const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
                Object.keys(this.d).forEach((k) => { if (isNum(j[k])) this.d[k] = j[k]; });
                this.d.mood = clamp(this.d.mood, 0, 100); this.d.energy = clamp(this.d.energy, 0, 100); this.d.xp = Math.max(0, this.d.xp);
            } catch (e) { /* newly hatched */ }
        }
    }
    save(now) {
        this.savedAt = now;
        if (!this.file) return;
        try { QMSave.write(this.file, JSON.stringify({ v: 1, xp: Math.round(this.d.xp * 10) / 10, mood: Math.round(this.d.mood), energy: Math.round(this.d.energy), seen: this.d.seen })); } catch (e) { this.log.warn('zuzu: not saved: ' + e.message); }
    }
    tell(word, now) { this.word = word; this.saidAt = now; }
    feed(i, now) {
        const d = i.d, D = this.d;
        if (!isNum(d.rpm)) return;
        if (!this.met) {            // the first live data of this start: he slept while the car was off
            this.met = true;
            const away = D.seen && now > D.seen ? (now - D.seen) / 3600e3 : 0;
            D.energy = clamp(D.energy + away * 25, 0, 100);
            if (away > 72) { D.mood = clamp(D.mood - Math.min(25, away / 12), 20, 100); this.missed = true; this.tell('MISSED YOU!', now); }
            this.last = now;
        }
        const dt = (now - this.last) / 1000; this.last = now;
        if (!(dt > 0 && dt < 5)) return;
        const run = d.rpm > 400;
        if (run) D.energy = clamp(D.energy - dt / 144, 0, 100);         // (four hours of driving)
        if (isNum(d.speed) && d.speed > 3) D.xp += d.speed / 3600 * dt * 0.5;         // (a point each 2 km, at any speed)
        D.mood += (70 - D.mood) * dt / 7200;
        // the warm-up: from cold oil to 80 degrees with no cold rev on the way
        if (run && isNum(d.oil)) {
            if (d.oil < 55) this.coldSeen = true;
            if (i.cold && now - this.hurtAt > 15000) { this.hurt = true; this.hurtAt = now; D.mood = clamp(D.mood - 12, 0, 100); this.tell('HEY! I\'M COLD!', now); }
            if (this.coldSeen && d.oil >= 80) {
                this.coldSeen = false;
                if (!this.hurt) { D.mood = clamp(D.mood + 15, 0, 100); D.xp += 10; this.tell('NICE WARM-UP!', now); this.cheer = now; }
                this.hurt = false;
            }
        }
        if (i.cool === 'done') { D.mood = clamp(D.mood + 10, 0, 100); D.xp += 8; this.tell('GOOD COOL-DOWN!', now); this.cheer = now; }
        D.seen = now;
        if (now - this.savedAt > 120000) this.save(now);
    }
    view(now) {
        const D = this.d;
        let n = 0;
        LEVELS.forEach((l, k) => { if (D.xp >= l[0]) n = k; });
        const tired = D.energy < 25, sad = D.mood < 40;
        return { level: n + 1, title: LEVELS[n][1], hearts: clamp(Math.round(D.mood / 20), 0, 5), energy: clamp(Math.ceil(D.energy / 20), 0, 5), tired, sad, missed: this.missed,
            hurt: now - this.hurtAt < 4000, cheer: this.cheer && now - this.cheer < 3000, say: now - this.saidAt < 6000 ? this.word : '' };
    }
}

/* ------------------------------------------------------------------ the puppet */
const FIG = { base: 446, sleep: 492, lift: 450, corner: 483, cornerR: 483, brake: 383, best: 470 };     // each figure's height at 470 wide
const HEAD = [248, 268], FEET = [235, 446];           // what the head turns on, and what he stands on
// name: [z, what it follows, picture, mirrored]
const PARTS = {
    wing: [3, 'wing'], body: [4, 'body'], face: [5, 'head'], pupils: [6, 'eyes'], beak: [7, 'head'], half: [8, 'head'], shut: [9, 'head'], angry: [7, 'head'],
    sleep: [5, 'pose'], lift: [5, 'pose'], corner: [5, 'pose'], cornerR: [5, 'pose', 'corner', true], brake: [5, 'pose'], best: [5, 'pose'],
};
const POSES = ['sleep', 'lift', 'corner', 'cornerR', 'brake', 'best'];
const STEP = 110;           // ms the cluster takes to each new place (a tick is 100)

class Spring {
    constructor(k, c) { this.k = k; this.c = c; this.x = 0; this.v = 0; }
    to(t, dt) { for (let i = 0; i < 4; i++) { this.v += ((t - this.x) * this.k - this.v * this.c) * dt / 4; this.x += this.v * dt / 4; } return this.x; }
}

class Puppet {
    constructor(o) {
        this.log = (o && o.log) || { info() {}, warn() {} };
        this.L = {}; this.plain = false; this.place = ''; this.at = 0; this.loadAt = 0;
        this.head = new Spring(90, 9); this.lean = new Spring(60, 9); this.duck = new Spring(80, 10); this.wing = new Spring(120, 8); this.fat = new Spring(260, 13); this.slide = new Spring(140, 16);
        this.gaze = [0, 0]; this.gazeTo = [0, 0]; this.gazeAt = 0; this.blinkAt = 0; this.lid = 0; this.act = null; this.actAt = 0;
        this.pose = 'base'; this.poseAt = 0; this.mood = ''; this.bestId = null; this.still = 0; this.said = '';
    }
    lost() { this.L = {}; this.place = ''; }
    drop(cr) { Object.keys(this.L).forEach((n) => { try { cr.drop(this.L[n].ref); } catch (e) { /* gone */ } }); this.lost(); }
    refused(op) { if (op === 'animate' && !this.plain) { this.plain = true; this.log.warn('zuzu: the cluster plays no animations: set step by step'); } }

    /** a part's layer, made and sent once; false while it can't be yet */
    make(cr, n, pl) {
        if (this.L[n]) return true;
        const P = PARTS[n], a = ART.get(P[2] || n, P[3]);
        if (!a) return false;
        const k = pl.k, q = k / a.k, fig = P[1] === 'pose' ? FIG[n] : FIG.base, w = a.w * q, h = a.h * q;
        const x = pl.x + (P[3] ? 470 * k - (a.x + a.w) * q : a.x * q), y = pl.y - fig * k + a.y * q;
        const pv = P[1] === 'head' || P[1] === 'eyes' ? [HEAD[0], HEAD[1]] : P[1] === 'wing' ? [150, 285] : P[1] === 'pose' ? [235, fig] : FEET;
        const ref = cr.image({ target: pl.target, klass: 'overlay', z: P[0], x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), iw: a.w, ih: a.h, fps: 1, sampling: 'bilinear', opacity: 0,
            px: Math.round(pl.x + pv[0] * k - Math.round(x)), py: Math.round(pl.y - (fig - pv[1]) * k - Math.round(y)) });
        if (!ref) return false;
        cr.pixels(ref, null, a.d);
        this.L[n] = { ref, op: 0, r: 0, t: [0, 0], s: [1, 1], x: Math.round(x), y: Math.round(y), anim: {} };
        return true;
    }
    show(cr, n, op) { const l = this.L[n]; if (l && l.op !== op) { cr.set(l.ref, { opacity: op }); l.op = op; } }
    move(cr, n, r, tx, ty, sx, sy) {
        const l = this.L[n];
        if (!l || !l.op) return;
        const go = (prop, from, to) => { l.anim[prop] = cr.animate(l.ref, { property: prop, anim: l.anim[prop], keys: '0:' + from + ' ' + STEP + ':' + to }); };
        const f = (x) => x.toFixed(2), f3 = (x) => x.toFixed(4);
        if (Math.abs(r - l.r) > 0.06) { if (this.plain) cr.set(l.ref, { rotate: r }); else go('rotate', f(l.r), f(r)); l.r = r; }
        if (Math.abs(tx - l.t[0]) > 0.25 || Math.abs(ty - l.t[1]) > 0.25) {
            if (this.plain) cr.set(l.ref, { x: Math.round(l.x + tx), y: Math.round(l.y + ty) }); else go('translate', f(l.t[0]) + ',' + f(l.t[1]) + ',0', f(tx) + ',' + f(ty) + ',0');
            l.t = [tx, ty];
        }
        if (Math.abs(sx - l.s[0]) > 0.0015 || Math.abs(sy - l.s[1]) > 0.0015) {
            if (this.plain) cr.set(l.ref, { sx, sy }); else go('scale', f3(l.s[0]) + ',' + f3(l.s[1]) + ',1', f3(sx) + ',' + f3(sy) + ',1');
            l.s = [sx, sy];
        }
    }

    /** What the drive calls for now: a big reaction (held at least its time), or his everyday self. */
    choose(s, now, o) {
        const g = isNum(s.gLat) ? s.gLat : 0, held = now - this.poseAt, z = s.zuzu || {}, max = s.boostMax || 37;
        const moving = isNum(s.speed) && s.speed > 3;
        if (moving || (isNum(s.rpm) && s.rpm > 1500)) this.still = now;
        if (!this.still) this.still = now;
        if (this.pose === 'best' && held < 2600) return 'best';
        if (this.pose === 'lift' && held < 1100) return 'lift';
        if (isNum(s.bestId) && s.bestId !== this.bestId) { const first = this.bestId == null; this.bestId = s.bestId; if (!first && s.bestId > 0) return 'best'; }
        if (this.bestId == null) this.bestId = 0;
        if (o.psst && this.pose !== 'lift') return 'lift';
        if ((this.pose === 'corner' || this.pose === 'cornerR') && (held < 900 || Math.abs(g) > 0.5)) return this.pose;
        if (Math.abs(g) > 0.75 && moving) return g > 0 ? 'corner' : 'cornerR';
        if (this.pose === 'brake' && (held < 1200 || (s.brake && isNum(s.gLong) && Math.abs(s.gLong) > 0.4))) return 'brake';
        if (s.brake && moving && isNum(s.gLong) && Math.abs(s.gLong) > 0.7) return 'brake';
        const cold = isNum(s.oil) && s.oil < 45;
        if (!moving && !z.hurt && !z.cheer && !(s.boost > max * 0.2) && ((cold && now - this.still > 5000) || now - this.still > 90000)) return 'sleep';
        return 'base';
    }

    /** His small doings when nothing happens: one at a time, picked by how he feels, with quiet between. */
    whim(s, now) {
        const z = s.zuzu || {};
        if (this.act && now - this.act.at > this.act.ms) { this.act = null; this.actAt = now + rnd(1200, 5200); }
        if (!this.act && now > this.actAt) {
            const bag = ['lookL', 'lookR', 'lookL', 'lookR', 'curious', 'gauge', 'gauge', 'stretch'];
            if (z.tired) bag.push('yawn', 'yawn', 'nod', 'nod'); else if (!z.sad) bag.push('chirp', 'wiggle');
            if (z.sad) bag.push('sigh', 'sigh');
            const n = bag[Math.floor(Math.random() * bag.length)];
            this.act = { n, at: now, ms: { lookL: rnd(900, 2200), lookR: rnd(900, 2200), curious: 1900, gauge: 1300, stretch: 1500, yawn: 2100, nod: 2600, chirp: 1000, wiggle: 1300, sigh: 2200 }[n], dir: Math.random() < 0.5 ? -1 : 1 };
        }
        return this.act;
    }

    frame(cr, pl, s, now, o) {
        const key = [pl.target, pl.x, pl.y, pl.k].join();
        if (key !== this.place) { if (this.place) this.drop(cr); this.place = key; this.loadAt = now + 600; }
        // his parts one after another, not all at once on the cluster's link; the big reactions after, one every 1.5 s
        if (now >= this.loadAt) {
            const next = Object.keys(PARTS).filter((n) => !this.L[n])[0];
            if (next) { this.make(cr, next, pl); this.loadAt = now + (POSES.indexOf(next) >= 0 ? 1500 : 150); }
        }
        const dt = clamp((now - this.at) / 1000, 0.02, 0.2); this.at = now;
        let want = this.choose(s, now, o);
        if (want !== 'base' && !this.L[want]) want = 'base';
        if (want !== this.pose) {
            this.log.info('zuzu: ' + want);
            this.pose = want; this.poseAt = now; this.act = null; this.actAt = now + 1500;
            this.fat.x = -0.14; this.fat.v = 1.2;             // (a squash that springs back)
            this.slide.x = want === 'corner' ? 120 : want === 'cornerR' ? -120 : 0; this.slide.v = 0;
            this.duck.v = want === 'brake' ? 0 : -260; if (want === 'brake') this.duck.x = -110;
        }
        const u = (now - this.poseAt) / 1000, k = pl.k, z = s.zuzu || {}, max = s.boostMax || 37, t = now / 1000, on = o.hidden ? 0 : 1, base = this.pose === 'base';
        const fat = this.fat.to(0, dt);
        POSES.forEach((n) => this.show(cr, n, on && this.pose === n ? 1 : 0));
        const ready = this.L.wing && this.L.body && this.L.face && this.L.pupils;
        if (!base) {
            ['wing', 'body', 'face', 'pupils', 'beak', 'half', 'shut', 'angry'].forEach((n) => this.show(cr, n, 0));
            const p = this.pose, sl = this.slide.to(0, dt);
            let r = 0, y = 0, sy = 1;
            if (p === 'sleep') { r = 1.6 * Math.sin(t * 1.5); sy = 1 + 0.012 * Math.sin(t * 1.5); }
            if (p === 'lift') { r = 5 * Math.sin(u * 11) * Math.exp(-u * 1.5); y = -30 * Math.abs(Math.sin(u * 5.5)) * Math.exp(-u * 1.3); }
            if (p === 'best') { r = 4 * Math.sin(u * 6.5); y = -34 * Math.abs(Math.sin(u * 6.5)); sy = 1 + 0.04 * Math.cos(u * 13); }
            if (p === 'corner' || p === 'cornerR') { r = (p === 'corner' ? -1 : 1) * clamp(Math.abs(s.gLat || 0) - 0.5, 0, 0.6) * 8; y = rnd(-1.5, 1.5); }
            if (p === 'brake') y = this.duck.to(0, dt);
            const lim = 40;       // (kept on the glass)
            this.move(cr, p, r, clamp(sl, -lim, lim) * k, Math.max(-lim, y) * k, 1 - fat * 0.7, sy * (1 + fat));
            return;
        }
        if (!ready) return;
        // --- his everyday self
        const a = this.whim(s, now), an = a ? a.n : '', p = a ? (now - a.at) / a.ms : 0, bell = Math.sin(Math.PI * clamp(p, 0, 1));
        const push = isNum(s.boost) ? clamp(s.boost / max, 0, 1) : 0, flat = isNum(s.throttle) && s.throttle > 60;
        const hunt = push > 0.3 && flat, brace = isNum(s.throttle) && s.throttle > 80 && push < 0.3;     // (he knows the boost is coming)
        let tilt = 1.3 * Math.sin(t * 0.9) + 0.7 * Math.sin(t * 2.17), look = [0, 0], side = 0, down = 0, beak = false, half = z.tired || z.sad, shut = false, flap = 0;
        if (now > this.gazeAt) { this.gazeTo = Math.random() < 0.45 ? [0, 0] : [rnd(-5, 5), rnd(-3, 3)]; this.gazeAt = now + rnd(500, 2600); }
        look = this.gazeTo;
        if (an === 'lookL') { look = [-7, 0]; tilt -= 4; side = -7; }
        if (an === 'lookR') { look = [7, 0]; tilt += 4; side = 7; }
        if (an === 'gauge') { look = [-7, -2]; tilt -= 2.5; side = -4; }
        if (an === 'curious') { tilt += 9 * a.dir; look = [0, -2]; }
        if (an === 'stretch') { flap = -14 * bell; tilt -= 3 * bell; down = -5 * bell; }
        if (an === 'wiggle') { tilt += 5 * Math.sin(p * 25); flap = 7 * Math.sin(p * 31); }
        if (an === 'chirp') { beak = Math.sin(p * 22) > 0; down = beak ? -4 : 0; tilt += 3 * a.dir; }
        if (an === 'yawn') { beak = p > 0.2 && p < 0.8; shut = beak; tilt -= 7 * bell; }
        if (an === 'nod') { shut = p > 0.25 && p < 0.72; down = shut ? 16 : 0; tilt += shut ? 6 : 0; }
        if (an === 'sigh') { down = 9 * bell; look = [-2, 5]; tilt += 4 * bell; }
        if (z.cheer) { tilt += 5 * Math.sin(t * 9); flap = 9 * Math.sin(t * 16); beak = Math.sin(t * 13) > 0; half = false; }
        if (z.hurt) { tilt += 2.5 * Math.sin(t * 25); beak = Math.sin(t * 15) > 0; }
        if (brace) { tilt -= 5; down = 5; look = [6, 0]; half = false; }
        if (hunt) { tilt = -3 - 5 * push + rnd(-1, 1) * 1.6 * push; look = [3, 0]; side = 0; down = rnd(-1, 1) * 3 * push; flap = rnd(-1, 1) * 7 * push; half = shut = beak = false; }
        // the car itself: his head swings out in bends, dips under braking, lags when it pulls away
        const gl = clamp(isNum(s.gLat) ? s.gLat : 0, -1, 1), brk = s.brake && isNum(s.gLong) ? clamp(Math.abs(s.gLong), 0, 1) : 0;
        tilt -= gl * 13; side -= gl * 12; down += brk * 12;
        // blinks: every 2 to 6 s, now and then two
        if (now > this.blinkAt) { if (this.blinkAt) this.lid = now; this.blinkAt = now + (Math.random() < 0.2 ? 330 : rnd(1900, 6000) * (z.tired ? 0.6 : 1)); }
        const b = now - this.lid;
        if (b < 90 || (b >= 190 && b < 260)) half = true;
        if (b >= 90 && b < 190) shut = true;
        const h = this.head.to(tilt, dt), sd = this.lean.to(side, dt), dn = this.duck.to(down, dt), w = this.wing.to(flap + 1.5 * Math.sin(t * 2.3), dt);
        this.gaze[0] += (look[0] - this.gaze[0]) * 0.6; this.gaze[1] += (look[1] - this.gaze[1]) * 0.6;
        const br = 0.007 * Math.sin(t * (hunt ? 6 : 2)), sy = (1 + br) * (1 + fat), sx = 1 - fat * 0.6, up = -(FEET[1] - HEAD[1]) * (sy - 1), angry = hunt || z.hurt;
        this.show(cr, 'wing', on); this.show(cr, 'body', on); this.show(cr, 'face', on);
        this.show(cr, 'pupils', on && !shut && !angry ? 1 : 0); this.show(cr, 'angry', on && angry && !shut ? 1 : 0);
        this.show(cr, 'half', on && half && !shut && !angry ? 1 : 0); this.show(cr, 'shut', on && shut ? 1 : 0); this.show(cr, 'beak', on && beak ? 1 : 0);
        this.move(cr, 'body', h * 0.08, 0, 0, sx, sy);
        this.move(cr, 'wing', w, 0, up * k, 1, 1);
        const hx = sd * k, hy = (dn + up) * k;
        ['face', 'beak', 'half', 'shut', 'angry'].forEach((n) => this.move(cr, n, h, hx, hy, 1, 1));
        this.move(cr, 'pupils', h, hx + this.gaze[0] * k, hy + this.gaze[1] * k, 1, 1);
    }
    /** How he feels, in a few words, for the widget. */
    say(s) {
        const z = s.zuzu || {}, p = this.pose;
        if (p === 'best') return 'NEW BEST PULL!!';
        if (p === 'lift') return 'PSSHH!';
        if (p === 'corner' || p === 'cornerR') return 'WHOOOA';
        if (p === 'brake') return 'OOF';
        if (z.say) return z.say;
        if (p === 'sleep') return isNum(s.oil) && s.oil < 45 ? 'COFFEE FIRST...' : 'NAPPING';
        if (isNum(s.boost) && s.boost > (s.boostMax || 37) * 0.3 && s.throttle > 60) return 'HANG ON...';
        if (isNum(s.oil) && s.oil < 60) return 'STILL COLD, EASY';
        return z.tired ? 'GETTING SLEEPY' : z.sad ? 'A BIT GRUMPY' : z.hearts >= 5 ? 'LOVING THIS' : 'HAPPY';
    }
}
module.exports = { Life, Puppet };
