'use strict';
/**
 * qm_exhaust.js - the Queensland Motorsport "Exhaust & Tune" page (after the design's Exhaust & Tune screen),
 * on the 1600 x 520 page. What it controls comes from the MGU App Kit's Live Adjustments (MIT): controller.js
 * (the flap's state machine and per-DME adapters), auto.js (Drive mode, hold, the Close rpm guard) and tune.js
 * (MHD map, Max Cooling). Every write also passes qm_guard.js's exact list.
 *
 *   drawExhaust(cv, t, v, acts, G, L)   L = { W (width), bottom, offX } on the full-screen layout
 *     v = { flap: controller.view() (+ selected, note, angle), tune: tune.view(), armed, tuner }
 *     acts = { oem, open, close, drive, map(n), cooling(on), pops(on) } (functions the taps run)
 *     v.pops = { pop, quiet }: Pops on demand switches MHD to the burble map (and opens the flap), OFF back
 */
const GOLD = '#f5b814', CREAM = '#f4f0e6', RED = '#e5172f', DIM = '#9ea2a9', TRACK = '#24272c', GREEN = '#3ddc84', ORANGE = '#ff7a1a';
const SK = 0.25;

function panel(cv, x, y, w, h) {
    const k = 22;
    cv.fill([[x, y], [x + w - k, y], [x + w, y + k], [x + w, y + h], [x + k, y + h], [x, y + h - k]], '#15171b');
    cv.fillRect(x, y, 96, 3, GOLD);
}
function label(cv, s, x, y, c) { return cv.text(s, x, y, 18, c || DIM, { font: 'bold', spacing: 0.3 }); }
/** A slanted button; on = gold. A tap runs run() (cv.target), unless it is greyed. */
let OFFX = 0;     // local x -> page x for the touch targets (the page rail's transform)
function button(cv, x, y, w, h, text, on, run, key, grey) {
    const s = h * SK;
    cv.quad([[x + s, y], [x + w + s, y], [x + w, y + h], [x, y + h]], grey ? '#191b1f' : on ? GOLD : '#1e2126');
    cv.text(text, x + w / 2 + s / 2, y + h / 2 + 7, 19, grey ? '#4a4e55' : on ? '#111111' : CREAM, { align: 'center', font: 'bold', spacing: 0.15 });
    if (run && !grey && typeof cv.target === 'function') cv.target(x + OFFX, y, w + s, h, run, key);
}
function tag(cv, text, x, y, c) {
    const w = cv.textWidth(text, 14, { font: 'bold', spacing: 0.2 }) + 28;
    cv.quad([[x - w + 6, y], [x, y], [x - 6, y + 26], [x - w, y + 26]], [c === GOLD ? 245 : 255, c === GOLD ? 184 : 122, c === GOLD ? 20 : 26, 40]);
    cv.text(text, x - w / 2, y + 18, 14, c, { align: 'center', font: 'bold', spacing: 0.2 });
}

const WORD = { OPEN: 'OPEN', CLOSED: 'CLOSED', OEM: 'AUTO', UNKNOWN: '—' };

function drawExhaust(cv, t, v, acts, G, L) {
    L = L || {};
    const T0 = G.TOP, f = v.flap || {}, tn = v.tune || {}, W = L.W || 1600;
    const top = T0 + 18, bot = (L.bottom || G.BOTTOM) - 8;
    OFFX = L.offX || 0;

    /* ---- left: the exhaust flap ---- */
    const lx = 24, lw = 700, lh = bot - top;
    panel(cv, lx, top, lw, lh);
    label(cv, 'EXHAUST FLAP', lx + 24, top + 34);
    tag(cv, v.armed ? 'ARMED' : 'SIMULATED · ARM IN SETTINGS', lx + lw - 24, top + 14, v.armed ? GOLD : ORANGE);
    // the valve: a ring with the butterfly turning (0 = shut, 1 = open)
    const cx = lx + 120, cy = top + 160, r = 84, a = Math.max(0, Math.min(1, f.angle == null ? 0.18 : f.angle));
    cv.circle(cx, cy, r + 8, '#0c0d10');
    cv.arc(cx, cy, r - 6, r + 4, 0, 360, a > 0.6 ? GOLD : '#3a3d44');
    cv.circle(cx, cy, r - 18, '#060708');
    // the butterfly: a disc turning on its vertical axis, face-on (wide) when shut, edge-on (thin) when open
    const hw = 6 + (1 - a) * (r - 28), hh = r - 22, pts = [];
    for (let i = 0; i < 24; i++) { const q = i / 24 * Math.PI * 2; pts.push([cx + Math.cos(q) * hw, cy + Math.sin(q) * hh]); }
    cv.fill(pts, a > 0.6 ? GOLD : '#4a4e55');
    cv.circle(cx, cy, 9, '#111111');
    const state = f.confirmed && f.confirmed !== 'UNKNOWN' ? f.confirmed : f.requested;
    const word = WORD[state] || String(state || '—');
    cv.text(word, lx + 250, top + 182, 104, state === 'OPEN' ? GOLD : CREAM, { font: 'bold' });
    const sub = f.busy ? 'Sending…' : f.error ? String(f.error).slice(0, 48) : state === 'OEM' ? 'The car controls the flap' : state === 'OPEN' ? 'Held open' : state === 'CLOSED' ? 'Held shut' : '';
    cv.text(sub, lx + 254, top + 218, 20, f.error ? ORANGE : '#cfcbc2');
    // modes: AUTO (hand back to the car), OPEN, CLOSED, DRIVE MODE (follows the driving mode)
    const sel = f.selected || 'OEM', bw = (lw - 48 - 3 * 14) / 4, by = top + 270;
    [['AUTO', 'OEM', acts.oem], ['OPEN', 'OPEN', acts.open], ['CLOSED', 'CLOSED', acts.close], ['DRIVE MODE', 'DRIVE', acts.drive]].forEach(([txt, m, run], i) => {
        button(cv, lx + 24 + i * (bw + 14), by, bw, 60, txt, sel === m, run, 'flap.' + m);
    });
    const note = f.note && f.note.text ? f.note.text : v.armed ? 'Close hands back to the car above the rpm set in Settings' : 'Simulated: nothing is sent until Exhaust flap is armed in Settings';
    cv.text(note, lx + 24, bot - 22, 17, f.note && f.note.warn ? ORANGE : DIM);

    /* ---- right: MHD map, Max Cooling, pops & bangs ---- */
    const rx = lx + lw + 24, rw = W - 24 - rx;
    const mhd = tn.tuner === 'mhd';
    const mapH = 170;
    panel(cv, rx, top, rw, mapH);
    label(cv, 'MHD MAP', rx + 24, top + 34);
    // (the note beside the title, its right end kept clear for the EXHAUST / LIGHTS tabs main.js draws there)
    const mn = mhd ? (tn.map ? 'Map ' + tn.map + ' accepted by the DME' : 'Tap a map, any time') : 'Turn on MHD in Settings';
    cv.text(mn, rx + 150, top + 34, 15, DIM);
    const tw = (rw - 48 - 3 * 14) / 4;
    for (let n = 1; n <= 4; n++) {
        const x = rx + 24 + (n - 1) * (tw + 14), on = mhd && tn.map === n;
        button(cv, x, top + 62, tw, 76, 'MAP ' + n, on, acts.map ? acts.map(n) : null, 'map.' + n, !mhd || tn.busy);
    }
    const y2 = top + mapH + 16, h2 = bot - y2, cw = (rw - 16) / 2;
    panel(cv, rx, y2, cw, h2);
    label(cv, 'MAX COOLING', rx + 24, y2 + 34);
    const cOn = mhd && tn.cooling === true;
    cv.text(mhd ? (cOn ? 'ON' : 'OFF') : '—', rx + 24, y2 + 110, 60, cOn ? GOLD : CREAM, { font: 'bold' });
    cv.text(mhd ? 'On only with the engine running' : 'Needs MHD', rx + 24, y2 + 140, 16, DIM);
    const engineOn = typeof tn.rpm === 'number' && tn.rpm > (tn.minCoolingRpm || 500);
    button(cv, rx + 24, y2 + h2 - 76, (cw - 62) / 2, 52, 'ON', cOn, acts.cooling ? acts.cooling(true) : null, 'cool.on', !mhd || !engineOn || tn.busy);
    button(cv, rx + 24 + (cw - 62) / 2 + 14, y2 + h2 - 76, (cw - 62) / 2, 52, 'OFF', mhd && tn.cooling === false, acts.cooling ? acts.cooling(false) : null, 'cool.off', !mhd || tn.busy);

    const px = rx + cw + 16, pm = v.pops || { pop: 2, quiet: 1 };
    panel(cv, px, y2, cw, h2);
    label(cv, 'POPS & BANGS', px + 24, y2 + 34);
    const pOn = mhd && tn.map === pm.pop, pKnown = mhd && (tn.map === pm.pop || tn.map === pm.quiet);
    cv.text(!mhd ? '—' : pOn ? 'ON' : pKnown ? 'OFF' : '—', px + 24, y2 + 110, 60, pOn ? GOLD : CREAM, { font: 'bold' });
    cv.text(!mhd ? 'Needs MHD' : pm.pop === pm.quiet ? 'Pick two different maps in Settings' : 'Map ' + pm.pop + ' on · map ' + pm.quiet + ' off', px + 24, y2 + 140, 16, mhd && pm.pop === pm.quiet ? ORANGE : DIM);
    const pg = !mhd || tn.busy || pm.pop === pm.quiet;
    button(cv, px + 24, y2 + h2 - 76, (cw - 62) / 2, 52, 'ON', pOn, acts.pops ? acts.pops(true) : null, 'pops.on', pg);
    button(cv, px + 24 + (cw - 62) / 2 + 14, y2 + h2 - 76, (cw - 62) / 2, 52, 'OFF', pKnown && !pOn, acts.pops ? acts.pops(false) : null, 'pops.off', pg);
    if (tn.note) cv.text(String(tn.note).slice(0, 70), rx + 24, top + mapH - 12, 15, tn.noteType === 'warn' ? ORANGE : DIM);
}

/** The valve angle the state asks for (0 shut .. 1 open), as Live Adjustments draws it. */
function targetAngle(v) {
    const s = v.confirmed !== 'UNKNOWN' ? v.confirmed : v.requested;
    return s === 'OPEN' ? 1 : s === 'CLOSED' ? 0 : s === 'OEM' ? 0.18 : 0.5;
}

module.exports = { drawExhaust, targetAngle };
