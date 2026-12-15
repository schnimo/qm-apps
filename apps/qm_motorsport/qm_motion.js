'use strict';
/**
 * qm_motion.js - how QM moves, the iDrive 8 way: nothing jumps.
 *
 *   - Page changes: the new page eases in, a short slide from the side of the page menu it came from and a fade
 *     (pageIn / dy / fade).
 *   - Fades are done on the colours as they are drawn (qm_mstyle.js's wrapper), never with the renderer's alpha op,
 *     which not every renderer draws: fade(a) ... fade() around anything, nested fades multiply.
 *   - Presses: pulse(key) marks something just pressed; pulseK(key) is how far its pulse has run (0..1, or -1),
 *     for the parts the kit's own press flash doesn't cover (the page menu, the Dash's flip card).
 *   - The welcome sweep: the first time the Dash shows, its gauges sweep up to full and back (sweep()).
 *   - ease(t): the curve all of it uses (ease-out cubic).
 */
const ease = (t) => { t = Math.max(0, Math.min(1, t)); return 1 - Math.pow(1 - t, 3); };
const easeInOut = (t) => { t = Math.max(0, Math.min(1, t)); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };

/* ---- colour fades (applied by qm_mstyle.js's draw wrapper) ---- */
const stack = [];
let alpha = 1;
function fade(a) {
    if (a == null) { alpha = stack.length ? stack.pop() : 1; return; }
    stack.push(alpha);
    alpha = alpha * Math.max(0, Math.min(1, a));
}
function fadeNow() { return alpha; }
/** Runs draw() with everything it draws faded to a. */
function faded(a, draw) { fade(a); try { return draw(); } finally { fade(); } }

/* ---- page transitions ---- */
const PAGE_MS = 280, SLIDE = 24;
let pageKey = null, pageIdx = 0, pageAt = -1e9, pageDir = 0;
/** Call once a frame with the page showing: { a, dy } while it eases in, { a: 1, dy: 0 } after. */
function pageIn(key, idx) {
    if (key !== pageKey) {
        if (pageKey !== null) { pageAt = Date.now(); pageDir = idx > pageIdx ? 1 : idx < pageIdx ? -1 : 0; }
        pageKey = key; pageIdx = idx;
    }
    const k = (Date.now() - pageAt) / PAGE_MS;
    if (k >= 1) return { a: 1, dy: 0 };
    const e = ease(k);
    return { a: 0.2 + 0.8 * e, dy: pageDir * SLIDE * (1 - e) };
}
/** The page's slide right now (logical px, down = +): the pages' transforms add it. */
function dy() { const k = (Date.now() - pageAt) / PAGE_MS; return k >= 1 ? 0 : pageDir * SLIDE * (1 - ease(k)); }
function moving() { return Date.now() - pageAt < PAGE_MS; }

/* ---- press pulses for QM's own parts ---- */
const PULSE_MS = 420;
const pulses = Object.create(null);
function pulse(key) { pulses[key] = Date.now(); }
function pulseK(key) { const t = pulses[key]; if (!t) return -1; const k = (Date.now() - t) / PULSE_MS; return k < 1 ? k : -1; }

/* ---- the welcome sweep (the Dash, once per start) ---- */
const SWEEP_MS = 1500;
let sweepAt = 0;
/** 0..1..0 over the sweep (up fast, a short hold, down), or 0 when done; starts on the first call. */
function sweep() {
    if (!sweepAt) sweepAt = Date.now();
    const k = (Date.now() - sweepAt) / SWEEP_MS;
    if (k >= 1) return 0;
    if (k < 0.42) return easeInOut(k / 0.42);
    if (k < 0.52) return 1;
    return 1 - easeInOut((k - 0.52) / 0.48);
}

module.exports = { ease, easeInOut, fade, fadeNow, faded, pageIn, dy, moving, pulse, pulseK, sweep };
