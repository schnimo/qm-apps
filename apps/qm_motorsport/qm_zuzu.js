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
 * Puppet: the picture. 16 parts (wing, body, arms and wheel, helmet and its feathers, face, each pupil, lids, scowl,
 *   squint, open beak, light on the visor), his five big reactions with their loose bits, and a little picture over his
 *   head. Each is an image layer of cluster-render sent ONCE; after that only small messages turn, slide and stretch
 *   them, each a second or half of movement planned ahead (PLAN), which the cluster plays itself. Everything hangs on springs: the eyes lead, the
 *   face turns inside the helmet, the helmet follows, the feathers trail; the g-forces, the road, the throttle, the
 *   weather and his own whims pull at them. If the cluster refuses an animation they are set to each place instead.
 *     const P = new Puppet({ log });
 *     P.frame(cr, { target, x, y (his feet), k (scale) }, s, now, { hidden, psst })      each cluster tick
 *     P.drop(cr)  his layers gone;  P.lost()  the renderer went away;  P.refused(op)
 */
const fs = require('fs');
const path = require('path');
const QMSave = require('./qm_save');
const ART = require('./qm_zuzu_art');
const { Canvas } = require('./kit/canvas');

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
// name: [z, what it follows, its own pivot (470 wide figure), picture, mirrored]
const PARTS = {
    wing: [3, 'wing', [150, 285]], body: [4, 'body', FEET], face: [6, 'face', HEAD], pupL: [7, 'eye', [247, 178]], pupR: [7, 'eye', [328, 172]],
    angry: [8, 'face', HEAD], beak: [8, 'face', HEAD], halfL: [9, 'face', HEAD], halfR: [9, 'face', HEAD], shutL: [9, 'face', HEAD], shutR: [9, 'face', HEAD], happy: [9, 'face', HEAD],
    helmet: [10, 'head', HEAD], glare: [11, 'glare', HEAD], earL: [11, 'earL', [173, 124]], arms: [12, 'arms', [371, 360]],
    sleep: [5, 'pose'], z1: [6, 'sleep'], z2: [6, 'sleep'], z3: [6, 'sleep'], steam: [6, 'sleep'], lift: [5, 'pose'], brake: [5, 'pose'], stars: [6, 'brake'], best: [5, 'pose'], conf: [4, 'best'],
    corner: [5, 'pose'], cornerR: [5, 'pose', null, 'corner', true],
};
const NAMES = Object.keys(PARTS), POSES = ['sleep', 'lift', 'corner', 'cornerR', 'brake', 'best'];
const SELF = NAMES.slice(0, NAMES.indexOf('sleep'));       // his everyday self
const MUST = ['wing', 'body', 'face', 'pupL', 'pupR', 'helmet', 'earL', 'arms'];
/*
 * Moves are planned ahead and sent as one animation of several places, not one a tick: the cluster has a small share of
 * its link for animations and every one sent makes it work (1.1.27 sent 130 a second; on the car it lagged and the app
 * restarted). A quiet plan covers PLAN.calm ms, a lively one PLAN.busy; each is replaced a little before it runs out,
 * or at once when something happens.
 */
const PLAN = { step: 90, calm: 1080, busy: 540, spare: 360, gap: 270, most: 45 };     // (gap: least ms between plans; most: animations in any second)
const RAD = Math.PI / 180;

class Spring {
    constructor(k, c) { this.k = k; this.c = c; this.x = 0; this.v = 0; }
    to(t, dt) { for (let i = 0; i < 2; i++) { this.v += ((t - this.x) * this.k - this.v * this.c) * dt / 2; this.x += this.v * dt / 2; } return this.x; }
}
/** Smooth wandering between -1 and 1, never the same twice (n: which wander). */
const SEED = Math.random() * 1000;
function drift(t, n) {
    const h = (i) => { const x = Math.sin((i + n * 57.3 + SEED) * 127.1) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; };
    const i = Math.floor(t), f = t - i, u = f * f * (3 - 2 * f);
    return h(i) * (1 - u) + h(i + 1) * u;
}

/* The little pictures over his head: a heart, a note, a drop, a puff of breath, ! and ?. */
const EM = 84;
function emote(kind) {
    const c = new Canvas(EM, EM);
    c.clear([0, 0, 0, 0]);
    const heart = (r, col) => { c.circle(42 - r * 0.5, 34, r * 0.56, col); c.circle(42 + r * 0.5, 34, r * 0.56, col); c.triangle([[42 - r * 1.02, 34 + r * 0.14], [42 + r * 1.02, 34 + r * 0.14], [42, 34 + r * 1.35]], col); };
    if (kind === 'heart') { heart(29, '#ffffff'); heart(23, '#ff3b4e'); c.circle(33, 28, 4, '#ffb3bb'); }
    if (kind === 'note') [['#ffffff', 5], ['#24478a', 0]].forEach((q) => { const w = q[1], k = q[0]; c.circle(27, 60, 10 + w, k); c.circle(57, 53, 10 + w, k); c.fillRect(32 - w / 2, 22 - w / 2, 5 + w, 38 + w, k); c.fillRect(62 - w / 2, 15 - w / 2, 5 + w, 38 + w, k); c.quad([[32 - w / 2, 22 - w / 2], [67 + w / 2, 14 - w / 2], [67 + w / 2, 25 + w / 2], [32 - w / 2, 33 + w / 2]], k); });
    if (kind === 'drop') [['#ffffff', 5], ['#41b6ff', 0]].forEach((q) => { const w = q[1]; c.circle(42, 52, 15 + w, q[0]); c.triangle([[28.5 - w, 46], [55.5 + w, 46], [42, 14 - w * 1.6]], q[0]); });
    if (kind === 'puff') [[34, 48, 15], [52, 44, 18], [66, 54, 10], [18, 56, 8]].forEach((q) => c.circle(q[0], q[1], q[2], [225, 238, 255, 150]));
    if (kind === '!' || kind === '?') {
        const col = kind === '!' ? '#ff3b4e' : '#ffffff';
        if (kind === '!') { [['#ffffff', 4], [col, 0]].forEach((q) => { const w = q[1]; c.quad([[35 - w, 10 - w], [49 + w, 10 - w], [46 + w, 52 + w], [38 - w, 52 + w]], q[0]); c.circle(42, 66, 6 + w, q[0]); }); } else c.text('?', 42, 68, 72, col, { align: 'center', font: 'bold' });
    }
    return Buffer.from(c.d.buffer, c.d.byteOffset, c.d.byteLength);
}

class Puppet {
    constructor(o) {
        this.log = (o && o.log) || { info() {}, warn() {} };
        this.L = {}; this.em = null; this.plain = false; this.place = ''; this.at = 0; this.loadAt = 0;
        const S = (k, c) => new Spring(k, c);
        // (loose things swing more: the eyes lead, the face follows, then the helmet, the feathers and the wing trail)
        this.S = { head: S(70, 8.5), side: S(55, 9), duck: S(85, 9), faceX: S(150, 17), faceY: S(150, 17), gx: S(420, 34), gy: S(420, 34), pup: S(60, 11), ear: S(130, 5.5), wing: S(110, 6.5), arms: S(90, 11), body: S(45, 8), fat: S(260, 13), slide: S(140, 16) };
        this.gazeTo = [0, 0]; this.gazeAt = 0; this.blinkAt = 0; this.lid = 0; this.act = null; this.actAt = 0; this.actLast = '';
        this.pose = 'base'; this.poseAt = 0; this.bestId = null; this.still = 0; this.planAt = 0; this.planEnd = 0; this.T = null; this.old = null; this.sent = 0; this.secAt = 0; this.mark = ''; this.drops = 0; this.jolt = 0; this.sunAt = 0; this.sun = null; this.emAt = 0; this.weatherAt = 0; this.wasHurt = false; this.wasCheer = false; this.lastR = 0;
    }
    lost() { this.L = {}; this.em = null; this.place = ''; this.T = null; this.planEnd = 0; }
    /** The cluster's service went away while he was on: twice, and he holds still (his poses and blinks stay). */
    cut() { if (this.place && ++this.drops === 2) { this.calm = true; this.log.warn('zuzu: the cluster dropped out twice: he keeps still from here on'); } this.lost(); }
    drop(cr) { NAMES.forEach((n) => { if (this.L[n]) { try { cr.drop(this.L[n].ref); } catch (e) { /* gone */ } } }); if (this.em) { try { cr.drop(this.em.ref); } catch (e) { /* gone */ } } this.lost(); }
    refused(op) { if (op === 'animate' && !this.plain) { this.plain = true; this.log.warn('zuzu: the cluster plays no animations: set step by step'); } }

    /** a part's layer, made and sent once */
    make(cr, n, pl) {
        const P = PARTS[n], a = ART.get(P[3] || n, P[4]);
        if (!a) { this.L[n] = { ref: 0, op: 0, none: true }; return; }
        const pose = POSES.indexOf(n) >= 0 ? n : POSES.indexOf(P[1]) >= 0 ? P[1] : 'base', k = pl.k, q = k / a.k, fig = FIG[pose], w = a.w * q, h = a.h * q;
        const x = Math.round(pl.x + (P[4] ? 470 * k - (a.x + a.w) * q : a.x * q)), y = Math.round(pl.y - fig * k + a.y * q);
        const pv = P[2] || (P[1] === 'pose' ? [235, fig] : [(a.x + a.w / 2) / a.k, (a.y + a.h / 2) / a.k]);
        const ref = cr.image({ target: pl.target, klass: 'overlay', z: P[0], x, y, w: Math.round(w), h: Math.round(h), iw: a.w, ih: a.h, fps: 1, sampling: 'bilinear', opacity: 0,
            px: Math.round(pl.x + pv[0] * k - x), py: Math.round(pl.y - (fig - pv[1]) * k - y) });
        if (!ref) return;
        cr.pixels(ref, null, a.d);
        this.L[n] = { ref, op: 0, to: [0, 0, 0, 1, 1], x, y, anim: {} };
    }
    show(cr, n, op) { const l = this.L[n]; if (l && !l.none && l.op !== op) { if (!l.op) l.back = true; cr.set(l.ref, { opacity: op }); l.op = op; } }
    /** A part along its plan: T = places [turn, x, y, stretch x, stretch y], PLAN.step apart from now on, T[0] where it is. */
    move(cr, l, T) {
        if (!l || l.none || !l.op) return;
        l.back = false;
        const n = T.length - 1, E = this.plain ? T[1] : T[n], f2 = (v) => v.toFixed(2), f4 = (v) => v.toFixed(4);
        // (worth a message only if it is seen: some place on the way off by eps from where the part would stay)
        const moves = (i, eps) => Math.abs(T[0][i] - l.to[i]) > eps || T.some((q) => Math.abs(q[i] - l.to[i]) > eps);
        const go = (prop, f) => {
            this.sent++;
            l.anim[prop] = cr.animate(l.ref, { property: prop, anim: l.anim[prop], keys: T.map((q, i) => (i * PLAN.step) + ':' + f(q)).join(' ') });
        };
        if (moves(0, 0.35)) { if (this.plain) cr.set(l.ref, { rotate: E[0] }); else go('rotate', (q) => f2(q[0])); l.to[0] = E[0]; }
        if (moves(1, 0.7) || moves(2, 0.7)) {
            if (this.plain) cr.set(l.ref, { x: Math.round(l.x + E[1]), y: Math.round(l.y + E[2]) }); else go('translate', (q) => f2(q[1]) + ',' + f2(q[2]) + ',0');
            l.to[1] = E[1]; l.to[2] = E[2];
        }
        if (moves(3, 0.006) || moves(4, 0.006)) {
            if (this.plain) cr.set(l.ref, { sx: E[3], sy: E[4] }); else go('scale', (q) => f4(q[3]) + ',' + f4(q[4]) + ',1');
            l.to[3] = E[3]; l.to[4] = E[4];
        }
    }
    /** Room for another plan this second? (no: he holds the last one's end a moment) */
    room(now) { if (now - this.secAt >= 1000 || now < this.secAt) { this.secAt = now; this.sent = 0; } return this.sent < PLAN.most - 15; }
    /** A plan's rest from now: where it is now, then its later places (for a part just shown, on the plan under way). */
    rest(T, now) {
        const x = clamp((now - this.planAt) / PLAN.step, 0, T.length - 1), i = Math.min(T.length - 2, Math.floor(x)), f = x - i;
        return [T[i].map((v, j) => v + (T[i + 1][j] - v) * f)].concat(T.slice(i + 1));
    }

    /** a little picture pops up over his head, floats and fades */
    pop(kind, now, ms) { if (this.em && now - this.emAt > 1500) { this.emWant = kind; this.emAt = now; this.emMs = ms || 1700; } }
    float(cr, pl, now, on) {
        if (!this.em) {
            const w = Math.round(EM * pl.k * 0.86), x = Math.round(pl.x + 372 * pl.k), y = Math.round(pl.y - 452 * pl.k), ref = cr.image({ target: pl.target, klass: 'overlay', z: 13, x, y, w, h: w, iw: EM, ih: EM, fps: 5, sampling: 'bilinear', opacity: 0 });
            if (!ref) return;
            this.em = { ref, op: 0, to: [0, 0, 0, 1, 1], x, y, anim: {}, kind: '' };
            return;
        }
        const e = this.em, u = (now - this.emAt) / (this.emMs || 1), live = on && this.emWant && u < 1;
        const op = live ? (u > 0.85 ? 0.35 : u > 0.7 ? 0.7 : 1) : 0;
        if (live && e.kind !== this.emWant) { cr.pixels(e.ref, null, emote(this.emWant)); e.kind = this.emWant; }
        if (e.op !== op) { cr.set(e.ref, { opacity: op }); e.op = op; }
        if (!live) { if (u >= 1) this.emWant = ''; return; }
        if (e.at === this.emAt && !this.plain) return;
        e.at = this.emAt;
        const T = [];
        for (let i = 0; i * PLAN.step <= this.emMs; i++) { const v = i * PLAN.step / this.emMs, z = v < 0.12 ? 0.3 + v / 0.12 * 0.9 : v < 0.2 ? 1.2 - (v - 0.12) / 0.08 * 0.2 : 1; T.push([6 * Math.sin(v * 9), 5 * Math.sin(v * 7) * pl.k, -34 * v * pl.k, z, z]); }
        this.move(cr, e, T);
    }

    /** What the drive calls for now: a big reaction (held at least its time), or his everyday self. */
    choose(s, now, o) {
        const g = isNum(s.gLat) ? s.gLat : 0, held = now - this.poseAt, z = s.zuzu || {}, max = s.boostMax || 37;
        const moving = isNum(s.speed) && s.speed > 3;
        this.moving = moving;
        if (moving || !this.still || (isNum(s.rpm) && s.rpm > 1500)) this.still = now;
        const rest = now - this.still, cold = isNum(s.oil) && s.oil < 45, tosleep = cold ? 7000 : 90000;
        const calm = !moving && !z.hurt && !z.cheer && !(s.boost > max * 0.2) && s.gear !== 'R';
        this.drowsy = calm && rest > tosleep - 4500;         // (his lids drop and he nods before he goes)
        if (this.pose === 'best' && held < 2600) return 'best';
        if (this.pose === 'lift' && held < 1100) return 'lift';
        if (isNum(s.bestId) && s.bestId !== this.bestId) { const first = this.bestId == null; this.bestId = s.bestId; if (!first && s.bestId > 0) return 'best'; }
        if (this.bestId == null) this.bestId = 0;
        if (o.psst && this.pose !== 'lift') return 'lift';
        if ((this.pose === 'corner' || this.pose === 'cornerR') && (held < 900 || Math.abs(g) > 0.5)) return this.pose;
        if (Math.abs(g) > 0.75 && moving) return g > 0 ? 'corner' : 'cornerR';
        if (this.pose === 'brake' && (held < 1200 || (s.brake && isNum(s.gLong) && Math.abs(s.gLong) > 0.4))) return 'brake';
        if (s.brake && moving && isNum(s.gLong) && Math.abs(s.gLong) > 0.7) return 'brake';
        return calm && rest > tosleep ? 'sleep' : 'base';
    }

    /** His small doings: one at a time, picked by how he feels, how well he knows you and what the car is doing. */
    whim(s, now) {
        const z = s.zuzu || {}, lv = z.level || 1;
        if (this.act && now - this.act.at > this.act.ms) { this.actLast = this.act.n; this.act = null; this.actAt = now + rnd(900, 4200); }
        if (!this.act && now > this.actAt && !this.drowsy) {
            const bag = ['lookL', 'lookR', 'lookL', 'lookR', 'curious', 'gauge', 'stretch', 'ruffle', 'mirror'];
            if (z.tired) bag.push('yawn', 'yawn', 'nod'); else if (z.sad) bag.push('sigh', 'sigh', 'sigh');
            else { bag.push('chirp', 'smile', 'smile', 'wiggle'); if (lv >= 2) bag.push('wink', 'wink'); if (lv >= 3) bag.push('sing', 'sing'); }
            if (!this.moving) bag.push('tap', 'tap', 'curious');
            let n = bag[Math.floor(Math.random() * bag.length)];
            if (n === this.actLast) n = bag[Math.floor(Math.random() * bag.length)];
            this.start(n, now);
        }
        return this.act;
    }
    start(n, now) {
        this.act = { n, at: now, dir: Math.random() < 0.5 ? -1 : 1, ms: { lookL: rnd(900, 2200), lookR: rnd(900, 2200), mirror: rnd(700, 1200), curious: 2000, gauge: 1300, stretch: 1700, yawn: 2300, nod: 2600, chirp: 1000, wiggle: 1300, sigh: 2300, ruffle: 900, smile: 1900, wink: 1000, sing: 3600, tap: 2200, wake: 2600 }[n] };
        const e = { curious: '?', chirp: 'note', sing: 'note', smile: 'heart', wink: 'heart' }[n];
        if (e && (n !== 'smile' || Math.random() < 0.5)) this.pop(e, now + (n === 'curious' ? 0 : 150));
    }

    frame(cr, pl, s, now, o) {
        // (the link to the cluster is behind: nothing more onto the pile; and set by set, every second tick)
        if (cr.blocked || (this.plain && (this.odd = !this.odd))) return;
        const key = [pl.target, pl.x, pl.y, pl.k].join();
        if (key !== this.place) { if (this.place) this.drop(cr); this.place = key; this.loadAt = now + 600; }
        // his parts one after another, not all at once on the cluster's link; the big reactions after, one every 1.5 s
        if (now >= this.loadAt) {
            const next = NAMES.filter((n) => !this.L[n])[0];
            if (next) { this.make(cr, next, pl); this.loadAt = now + (POSES.indexOf(next) >= 0 ? 1500 : 100); }
        }
        let want = this.choose(s, now, o);
        if (want !== 'base' && (!this.L[want] || this.L[want].none)) want = 'base';
        const S = this.S;
        if (want !== this.pose) {
            this.log.info('zuzu: ' + want);
            const was = this.pose;
            this.planEnd = 0; this.T = null;
            this.pose = want; this.poseAt = now; this.act = null; this.actAt = now + 1500;
            S.fat.x = -0.14; S.fat.v = 1.2;             // (a squash that springs back)
            S.slide.x = want === 'corner' ? 120 : want === 'cornerR' ? -120 : 0; S.slide.v = 0;
            S.duck.v = want === 'brake' ? 0 : -260; if (want === 'brake') S.duck.x = -110;
            S.ear.v += 260; S.wing.v += 160;
            if (was === 'sleep' && want === 'base') this.start('wake', now);
            if (was === 'brake' && want === 'base') { this.start('ruffle', now); }
        }
        const k = pl.k, z = s.zuzu || {}, on = o.hidden ? 0 : 1;
        this.float(cr, pl, now, on && this.pose !== 'sleep' && this.pose !== 'best');
        POSES.forEach((n) => this.show(cr, n, on && this.pose === n ? 1 : 0));
        if (this.pose !== 'base') { SELF.forEach((n) => this.show(cr, n, 0)); this.react(cr, s, on, k, now); return; }
        ['z1', 'z2', 'z3', 'steam', 'stars', 'conf'].forEach((n) => this.show(cr, n, 0));
        if (!MUST.every((n) => this.L[n])) return;

        // --- his everyday self
        this.whim(s, now);
        if (z.hurt && !this.wasHurt) { this.emAt = 0; this.pop('!', now, 2200); this.act = null; this.actAt = now + 6500; }
        if (z.cheer && !this.wasCheer) { this.emAt = 0; this.pop('heart', now, 2600); }
        this.wasHurt = z.hurt; this.wasCheer = z.cheer;
        const amb = s.ambient, speed = isNum(s.speed) ? s.speed : 0;
        if (isNum(amb) && (amb <= 6 || amb >= 36) && now > this.weatherAt) { this.weatherAt = now + rnd(9000, 16000); this.pop(amb <= 6 ? 'puff' : 'drop', now, 2000); }
        if (this.act && this.act.n === 'sing' && !this.act.two && now - this.act.at > this.act.ms / 2) { this.act.two = true; this.pop('note', now); }
        // blinks: every 2 to 6 s, now and then two
        if (now > this.blinkAt) { if (this.blinkAt) this.lid = now; this.blinkAt = now + (Math.random() < 0.2 ? 330 : rnd(1900, 6000) * (z.tired ? 0.6 : 1)); }
        // light passing over his visor: a lamp or a gap in the trees, more often the faster you go
        let glOp = 0;
        if (!this.sun && speed > 15 && now > this.sunAt) { this.sun = { at: now, ms: clamp(26000 / speed, 400, 1100) }; this.planEnd = 0; }
        if (this.sun) { const u = (now - this.sun.at) / this.sun.ms; if (u >= 1) { this.sun = null; this.sunAt = now + rnd(3000, 11000); } else glOp = u > 0.25 && u < 0.75 ? 0.8 : 0.4; }

        // what he does now: which lids, eyes and beak show
        const A = this.aim(s, now, true), v = A.vis;
        // a new plan when this one runs out, or when what he is doing changes
        const mark = [this.act ? this.act.n + this.act.at : '', A.hunt, A.brace, !!z.hurt, !!z.cheer, s.gear === 'R', this.drowsy, Math.round(clamp(isNum(s.gLat) ? s.gLat : 0, -1, 1) * 4), !!s.brake].join();
        const fresh = this.room(now) && (now >= this.planEnd || (mark !== this.mark && now - this.planAt >= PLAN.gap));
        if (fresh && !(this.calm && this.T)) { this.mark = mark; this.plan(s, now, k, A.busy); }
        const want1 = (n) => (!on ? 0 : n === 'glare' ? glOp : v[n] === undefined ? 1 : v[n] ? 1 : 0);
        SELF.forEach((n) => this.show(cr, n, want1(n)));
        SELF.forEach((n) => { const l = this.L[n]; if (l && (this.isNew || l.back || this.plain)) this.move(cr, l, this.rest(this.T[n], now)); });
        this.isNew = false;
    }

    /** What he wants to do at a moment t (now, or ahead for a plan): where his head, eyes, wings and arms aim. */
    aim(s, t, real) {
        const z = s.zuzu || {}, max = s.boostMax || 37, t0 = t / 1000, a = this.act && t - this.act.at <= this.act.ms ? this.act : null, an = a ? a.n : '', p = a ? (t - a.at) / a.ms : 0, bell = Math.sin(Math.PI * clamp(p, 0, 1));
        const speed = isNum(s.speed) ? s.speed : 0, push = isNum(s.boost) ? clamp(s.boost / max, 0, 1) : 0, flat = isNum(s.throttle) && s.throttle > 60;
        const hunt = push > 0.3 && flat, brace = isNum(s.throttle) && s.throttle > 80 && push < 0.3;     // (he knows the boost is coming)
        const freeze = isNum(s.ambient) && s.ambient <= 6;
        let tilt = 2.4 * drift(t0 * 0.45, 1) + 0.8 * drift(t0 * 1.3, 2), side = 3 * drift(t0 * 0.3, 3), down = 2 * drift(t0 * 0.4, 4), turn = 0, nod = 0, busy = false;
        let beak = false, half = z.tired || z.sad, shutL = false, shutR = false, happy = false, flap = 0, ear = 0, arms = 1.2 * drift(t0 * 0.8, 5) * clamp(speed / 60, 0, 1), big = 1, lean = 0;
        if (real && t > this.gazeAt) {
            this.gazeTo = Math.random() < 0.4 ? [0, 0] : [rnd(-5, 5), rnd(-3, 3)]; this.gazeAt = t + rnd(700, 3200);
            if (Math.abs(this.gazeTo[0]) > 3 && Math.random() < 0.35) this.lid = t;       // (a blink often goes with a glance)
        }
        let look = this.gazeTo;
        turn = look[0] * 0.5; nod = look[1] * 0.4;
        const lag = p > 0.09 ? 1 : 0;           // (the eyes go first, the head after)
        if (an === 'lookL') { look = [-6, 0]; turn = -9 * lag; tilt -= 3.5 * lag; side = -6 * lag; }
        if (an === 'lookR') { look = [6, 0]; turn = 9 * lag; tilt += 3.5 * lag; side = 6 * lag; }
        if (an === 'mirror') { look = [6, -5]; turn = 6 * lag; nod = -3 * lag; tilt += 2; }
        if (an === 'gauge') { look = [-6, 2]; turn = -8 * lag; tilt -= 2 * lag; big = 1.1; }
        if (an === 'curious') { tilt += 10 * a.dir * lag; look = [2 * a.dir, -2]; ear = 7; big = 1.15; }
        if (an === 'stretch') { flap = -16 * bell; tilt -= 4 * bell; down = -7 * bell; half = p > 0.3 && p < 0.8; ear = -6 * bell; }
        if (an === 'wiggle') { tilt += 5 * Math.sin(p * 25); flap = 8 * Math.sin(p * 31); lean = 2 * Math.sin(p * 25); }
        if (an === 'ruffle') { tilt += 4.5 * Math.sin(p * 40) * (1 - p); ear = 14 * Math.sin(p * 47) * (1 - p); flap = 10 * Math.sin(p * 43) * (1 - p); shutL = shutR = p < 0.7; }
        if (an === 'chirp') { beak = Math.sin(p * 22) > 0; nod = beak ? -3 : 0; tilt += 3 * a.dir; }
        if (an === 'sing') { beak = Math.sin(p * 30) > -0.2; tilt += 7 * Math.sin(p * 15); side = 5 * Math.sin(p * 15); lean = 1.6 * Math.sin(p * 15); happy = p > 0.1 && p < 0.9; flap = 5 * Math.sin(p * 30) }
        if (an === 'smile') { happy = p > 0.12 && p < 0.88; tilt += 5 * a.dir * bell; beak = p > 0.2 && p < 0.55; down = -3 * bell; }
        if (an === 'wink') { shutL = p > 0.25 && p < 0.65; tilt += -6 * bell; look = [0, 0]; turn = -3 * bell; }
        if (an === 'yawn' || an === 'wake') { beak = p > 0.22 && p < 0.72; shutL = shutR = beak; half = !beak; tilt -= 8 * bell; nod = -4 * bell; if (an === 'wake') { flap = -14 * bell; ear = -8 * bell; } }
        if (an === 'nod' || this.drowsy) { const q = this.drowsy ? (t % 2600) / 2600 : p; shutL = shutR = q > 0.3 && q < 0.75; half = true; nod = shutL ? 7 : 2; down = shutL ? 15 : 3; tilt += shutL ? 6 : 1; ear = shutL ? 5 : 0; look = [0, 4]; }
        if (an === 'sigh') { down = 10 * bell; look = [-2, 5]; nod = 5 * bell; tilt += 4 * bell; ear = 8 * bell; }
        if (an === 'tap') { arms = 1.8 * Math.max(0, Math.sin(p * 44)); tilt += 2.5 * Math.sin(p * 22); turn = 4 * Math.sin(p * 6); }
        if (s.gear === 'R') { look = [6, 0]; turn = 10; tilt += 7; side = 9; big = 1.1; lean = 1.5; half = happy = false; }        // (looking behind)
        if (z.cheer) { tilt += 6 * Math.sin(t0 * 9); flap = 10 * Math.sin(t0 * 12); beak = Math.sin(t0 * 13) > 0; happy = true; down = -6 * Math.abs(Math.sin(t0 * 9)); half = false; busy = true; }
        if (z.hurt) { tilt += 4 * Math.sin(t0 * 15); beak = Math.sin(t0 * 15) > 0; ear = -10; happy = false; busy = true; }
        if (freeze && !hunt && !brace && Math.sin(t0 * 0.9) > 0.75) { side += rnd(-1.6, 1.6); flap += rnd(-3, 3); }       // (a shiver)
        if (brace) { tilt = -5; nod = 2; down = 6; look = [5, 0]; ear = -12; big = 1.25; half = happy = beak = shutL = shutR = false; lean = -1.2; busy = true; }
        if (hunt) { tilt = -3 - 5 * push + rnd(-2.5, 2.5) * push; nod = -1; turn = 3; side = rnd(-2, 2) * push; down = rnd(-4, 4) * push; flap = rnd(-9, 9) * push; ear = -14 * push + rnd(-6, 6) * push; arms = rnd(-1.2, 1.2) * push; half = shutL = shutR = beak = happy = false; lean = -1.5 * push; busy = true; }
        if (/^(wiggle|ruffle|sing|tap|chirp)$/.test(an)) busy = true;
        // the car itself: his head swings out in bends and he steers into them, he dips under braking
        const gl = clamp(isNum(s.gLat) ? s.gLat : 0, -1, 1), brk = s.brake && isNum(s.gLong) ? clamp(Math.abs(s.gLong), 0, 1) : 0;
        tilt -= gl * 12; side -= gl * 11; lean -= gl * 2.2; arms += gl * 5.5; down += brk * 12; nod += brk * 5; ear -= gl * 10;
        const b = t - this.lid;
        if (!happy && real) { if (b < 90 || (b >= 190 && b < 260)) half = true; if (b >= 90 && b < 190) shutL = shutR = true; }
        const angry = hunt || z.hurt, sL = shutL && !happy, sR = shutR && !happy;
        return { tilt, side, down, turn, nod, look, flap, ear, arms, big, lean, hunt, brace, busy,
            vis: { angry: angry && !(sL && sR), pupL: !angry && !happy && !sL, pupR: !angry && !happy && !sR, beak, happy: happy && !angry, halfL: half && !sL && !angry && !happy, halfR: half && !sR && !angry && !happy, shutL: sL, shutR: sR } };
    }

    /** The springs run ahead over the next second or half: every part's places on the way, PLAN.step apart. */
    plan(s, now, k, busy) {
        const S = this.S, keys = Object.keys(S), len = busy ? PLAN.busy : PLAN.calm, N = Math.round((len + PLAN.spare) / PLAN.step), HX = HEAD[0], HY = HEAD[1];
        // (from where the plan under way has him now, not from where it would have ended)
        if (this.T && this.states) { const q = this.states[clamp(Math.round((now - this.planAt) / PLAN.step), 0, this.states.length - 1)]; keys.forEach((n, i) => { S[n].x = q[i * 2]; S[n].v = q[i * 2 + 1]; }); }
        const from = {}; if (this.T) SELF.forEach((n) => { from[n] = this.rest(this.T[n], now)[0]; });
        const speed = isNum(s.speed) ? s.speed : 0, T = {}, states = [], d = PLAN.step / 3000;
        if (speed > 10 && Math.random() < 0.15 + speed / 400) { const j = rnd(20, 70); S.duck.v += j; S.ear.v -= j * 2.2; S.wing.v += j; }       // (the road jolts him)
        SELF.forEach((n) => { T[n] = []; });
        for (let i = 0; i <= N; i++) {
            const at0 = now + i * PLAN.step, A = this.aim(s, at0, false), t = at0 / 1000;
            for (let m = 0; m < 3 && i > 0; m++) {
                S.fat.to(0, d); S.head.to(clamp(A.tilt, -15, 15), d); S.side.to(clamp(A.side, -16, 16), d); S.duck.to(clamp(A.down, -14, 18), d);
                S.faceX.to(clamp(A.turn, -10, 10), d); S.faceY.to(clamp(A.nod, -4, 6), d); S.gx.to(A.look[0], d); S.gy.to(A.look[1], d); S.pup.to(A.big - 1, d);
                S.ear.to(clamp(A.ear - S.head.v * 0.06 - S.duck.v * 0.03, -20, 20), d); S.wing.to(A.flap - S.head.v * 0.03, d); S.arms.to(clamp(A.arms, -4.5, 4.5), d); S.body.to(A.lean + S.head.x * 0.07, d);
            }
            states.push([].concat.apply([], keys.map((n) => [S[n].x, S[n].v])));
            const fat = S.fat.x, h = S.head.x, bd = S.body.x, w = S.wing.x + 1.5 * Math.sin(t * 2.3), br = 0.008 * Math.sin(t * (A.hunt ? 6 : this.drowsy ? 1.3 : 2)), sy = (1 + br) * (1 + fat), sx = 1 - fat * 0.6, up = -(FEET[1] - HY) * (sy - 1);
            // (the body leans on his feet and carries the rest along)
            const sway = Math.sin(bd * RAD) * (FEET[1] - HY), hx = S.side.x + sway, hy = S.duck.x + up, c = Math.cos(h * RAD), q = Math.sin(h * RAD);
            const at = (P, ox, oy, r) => { const x = P[0] - HX + ox, y = P[1] - HY + oy; return [r, (HX + x * c - y * q + hx - P[0]) * k, (HY + x * q + y * c + hy - P[1]) * k, 1, 1]; };
            T.body.push([bd, 0, 0, sx, sy]);
            T.wing.push([w + bd, sway * 0.8 * k, up * 0.9 * k, 1, 1]);
            T.arms.push([S.arms.x, sway * 0.35 * k, up * 0.5 * k, 1, 1]);
            T.helmet.push(at(HEAD, 0, 0, h)); T.earL.push(at(PARTS.earL[2], 0, 0, h + S.ear.x));
            const f = at(HEAD, S.faceX.x, S.faceY.x, h);
            ['face', 'angry', 'beak', 'halfL', 'halfR', 'shutL', 'shutR', 'happy'].forEach((n) => T[n].push(f));
            const L = at(PARTS.pupL[2], S.faceX.x + S.gx.x, S.faceY.x + S.gy.x, 0), R = at(PARTS.pupR[2], S.faceX.x + S.gx.x * 0.55, S.faceY.x + S.gy.x * 0.8, 0);
            L[3] = L[4] = R[3] = R[4] = Math.round((1 + S.pup.x) * 25) / 25;           // (round pupils need no turn)
            T.pupL.push(L); T.pupR.push(R);
            T.glare.push(at(HEAD, -28 + 95 * (this.sun ? clamp((at0 - this.sun.at) / this.sun.ms, 0, 1) : 0), 0, h));
        }
        SELF.forEach((n) => { if (from[n]) T[n][0] = from[n]; });
        this.T = T; this.states = states; this.planAt = now; this.planEnd = now + len; this.isNew = true;
    }

    /** The big reactions: one of the owner's drawings, with its loose bits (the Zs, the steam, the stars, the confetti) alive. */
    react(cr, s, on, k, now) {
        const n = this.pose, S = this.S, u0 = (now - this.poseAt) / 1000, t0 = now / 1000, lim = 40, quick = n !== 'sleep';
        const cyc = (t, o, len) => ((t + o) % len) / len, rise = (v) => (v < 0.12 || v > 0.9 ? 0 : v < 0.25 || v > 0.75 ? 0.5 : 1), zz = n === 'sleep' && on;
        this.show(cr, 'z1', zz ? rise(cyc(t0, 3, 3)) : 0); this.show(cr, 'z2', zz ? rise(cyc(t0, 2.1, 3)) : 0); this.show(cr, 'z3', zz ? rise(cyc(t0, 1.2, 3)) : 0);
        this.show(cr, 'steam', zz ? 1 : 0); this.show(cr, 'stars', n === 'brake' && on ? 1 : 0); this.show(cr, 'conf', n === 'best' && on ? 1 : 0);
        if (((now >= this.planEnd && this.room(now)) || !this.T || !this.T[n]) && !(this.calm && this.T)) {
            const len = quick ? 720 : 1440, N = Math.round((len + PLAN.spare) / PLAN.step), T = { z1: [], z2: [], z3: [], steam: [], stars: [], conf: [] }, d = PLAN.step / 1000, M = T[n] = [], was = this.T && this.T[n] ? this.rest(this.T[n], now)[0] : null;
            if (was && this.states) { const q = this.states[clamp(Math.round((now - this.planAt) / PLAN.step), 0, this.states.length - 1)]; ['fat', 'slide', 'duck'].forEach((m, i) => { S[m].x = q[i * 2]; S[m].v = q[i * 2 + 1]; }); }
            this.states = [];
            for (let i = 0; i <= N; i++) {
                if (i) for (let m = 0; m < 3; m++) { S.fat.to(0, d / 3); S.slide.to(0, d / 3); S.duck.to(0, d / 3); S.head.to(0, d / 3); S.ear.to(0, d / 3); S.wing.to(0, d / 3); S.side.to(0, d / 3); }
                this.states.push([S.fat.x, S.fat.v, S.slide.x, S.slide.v, S.duck.x, S.duck.v]);
                const u = u0 + d * i, t = t0 + d * i, fat = S.fat.x;
                let r = 0, y = 0, sy = 1;
                if (n === 'sleep') { const q = Math.sin(t * 1.4); r = 1.5 * q + 0.8 * drift(t * 0.3, 8); sy = 1 + 0.014 * q; }
                if (n === 'lift') { r = 5 * Math.sin(u * 11) * Math.exp(-u * 1.5); y = -30 * Math.abs(Math.sin(u * 5.5)) * Math.exp(-u * 1.3); }
                if (n === 'best') { r = 4 * Math.sin(u * 6.5); y = -34 * Math.abs(Math.sin(u * 6.5)); sy = 1 + 0.04 * Math.cos(u * 13); }
                if (n === 'corner' || n === 'cornerR') { r = (n === 'corner' ? -1 : 1) * clamp(Math.abs(s.gLat || 0) - 0.5, 0, 0.6) * 8 + 0.6 * Math.sin(t * 13); y = 1.6 * Math.sin(t * 17); }
                if (n === 'brake') { y = S.duck.x; r = 1.2 * Math.sin(u * 9) * Math.exp(-u * 1.5); }
                M.push([r, clamp(S.slide.x, -lim, lim) * k, Math.max(-lim, y) * k, 1 - fat * 0.7, sy * (1 + fat)]);
                [['z1', 0], ['z2', 0.9], ['z3', 1.8]].forEach((q) => { const v = cyc(t, 3 - q[1], 3); T[q[0]].push([0, 9 * Math.sin(v * 5) * k, (14 - 34 * v) * k, 1, 1]); });
                T.steam.push([4 * Math.sin(t * 2.1), 3 * Math.sin(t * 1.7) * k, 3 * Math.sin(t * 1.1) * k, 1, 1]);
                T.stars.push([7 * Math.sin(t * 4), 13 * Math.cos(t * 4) * k, 5 * Math.sin(t * 8) * k, 1, 1]);
                const g = clamp(0.55 + u * 1.6, 0, 1); T.conf.push([5 * Math.sin(u * 2.2), 6 * Math.sin(u * 3) * k, (-46 + 34 * u) * k, g, g]);
            }
            if (was) M[0] = was;
            this.T = T; this.planAt = now; this.planEnd = now + len; this.isNew = true;
        }
        Object.keys(this.T).forEach((q) => { const l = this.L[q]; if (l && (this.isNew || l.back || this.plain)) this.move(cr, l, this.rest(this.T[q], now)); });
        this.isNew = false;
    }
    /** How he feels, in a few words, for the widget. */
    say(s) {
        const z = s.zuzu || {}, p = this.pose, a = this.act ? this.act.n : '';
        if (p === 'best') return 'NEW BEST PULL!!';
        if (p === 'lift') return 'PSSHH!';
        if (p === 'corner' || p === 'cornerR') return 'WHOOOA';
        if (p === 'brake') return 'OOF';
        if (z.say) return z.say;
        if (p === 'sleep') return isNum(s.oil) && s.oil < 45 ? 'COFFEE FIRST...' : 'NAPPING';
        if (isNum(s.boost) && s.boost > (s.boostMax || 37) * 0.3 && s.throttle > 60) return 'HANG ON...';
        if (s.gear === 'R') return 'WATCHING BEHIND';
        if (a === 'wake') return 'I\'M UP, I\'M UP';
        if (a === 'sing') return 'LA LA LAAA';
        if (this.drowsy) return 'EYES... CLOSING...';
        if (isNum(s.oil) && s.oil < 60) return 'STILL COLD, EASY';
        if (isNum(s.ambient) && s.ambient <= 6) return 'BRRR';
        if (isNum(s.ambient) && s.ambient >= 36) return 'AIRCON PLEASE';
        return z.tired ? 'GETTING SLEEPY' : z.sad ? 'A BIT GRUMPY' : z.hearts >= 5 ? 'LOVING THIS' : 'HAPPY';
    }
}
module.exports = { Life, Puppet };
