'use strict';
/**
 * qm_exhaust.js - the Schnimo "Exhaust & Tune" page (after the design's Exhaust & Tune screen),
 * on the 1600 x 520 page. What it controls comes from the MGU App Kit's Live Adjustments (MIT): controller.js
 * (the flap's state machine and per-DME adapters), auto.js (Drive mode, hold, the Close rpm guard) and tune.js
 * (MHD map, Max Cooling). Every write also passes qm_guard.js's exact list.
 *
 *   drawExhaust(cv, t, v, acts, G, L)   L = { W (width), bottom, offX } on the full-screen layout
 *     v = { flap: controller.view() (+ selected, note, angle), tune: tune.view(), armed, tuner }
 *     acts = { oem, open, close, drive, map(n), cooling(on) } (functions the taps run)
 */
let mglass_ = null;
const mglass = () => mglass_ || (mglass_ = require('./qm_mglass'));      // (needs this file itself: looked up once, not for every card drawn)
const GOLD = '#f5b814', CREAM = '#f4f0e6', RED = '#e5172f', DIM = '#9ea2a9', TRACK = '#24272c', GREEN = '#3ddc84', ORANGE = '#ff7a1a';
const SK = 0.25;

function panel(cv, x, y, w, h) {
    const k = 22;
    if (mglass().glass(cv, x, y, w, h, k)) return;     // M Sport: deep-blue glass
    cv.fill([[x, y], [x + w - k, y], [x + w, y + k], [x + w, y + h], [x + k, y + h], [x, y + h - k]], '#15171b');
    cv.fillRect(x, y, 96, 3, GOLD);
}
function label(cv, s, x, y, c) { return cv.text(s, x, y, 18, c || DIM, { font: 'bold', spacing: 0.3 }); }
/** A slanted button; on = gold. A tap runs run() (cv.target), unless it is greyed. */
let OFFX = 0;     // local x -> page x for the touch targets (the page rail's transform)
let WX = 0;       // where the state word starts (right of the tips)
function button(cv, x, y, w, h, text, on, run, key, grey) {
    const s = h * SK;
    cv.quad([[x + s, y], [x + w + s, y], [x + w, y + h], [x, y + h]], grey ? '#191b1f' : on ? GOLD : '#1e2126');
    cv.text(text, x + w / 2 + s / 2, y + h / 2 + 7, 19, grey ? '#4a4e55' : on ? '#111111' : CREAM, { align: 'center', font: 'bold', spacing: 0.15 });
    if (run && !grey && typeof cv.target === 'function') cv.target(x + OFFX, y, w + s, h, run, key, 6, s, null, on);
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

    // without MHD the map and Max Cooling can't be used: one MHD card on the right instead of their greyed
    // panels, the flap's panel wider (bigger state word and buttons)
    const mhd = tn.tuner === 'mhd', CARD = 640;

    /* ---- left: the exhaust flap ---- */
    const lx = 24, lw = mhd ? 700 : W - 72 - CARD, lh = bot - top, wide = lw > 760;
    panel(cv, lx, top, lw, lh);
    label(cv, 'EXHAUST FLAP', lx + 24, top + 34);
    tag(cv, v.armed ? 'ARMED' : 'SIMULATED · ARM IN SETTINGS', lx + lw - 24, top + 14, v.armed ? GOLD : ORANGE);
    // the exhaust tips: two chrome tips in the bumper, the butterfly in each turning (0 = shut, 1 = open)
    const a = Math.max(0, Math.min(1, f.angle == null ? 0.18 : f.angle));
    // the drawing of the tips (qm_flap_art.js) where this canvas draws pictures, else the tips drawn in shapes
    // the mode buttons low in the panel, above the note; the picture fills the room above them
    const by = Math.max(top + 282, bot - 128);
    const artR = drawTipsArt(cv, lx + 20, top + 44, 400, Math.min(293, by - 10 - (top + 44)), a, v.allPics);
    if (!artR) drawTips(cv, lx + 24, top + 54, 392, 204, a, t);
    const wx = artR ? artR + 22 : lx + 434;
    WX = wx;
    const state = f.confirmed && f.confirmed !== 'UNKNOWN' ? f.confirmed : f.requested;
    const word = WORD[state] || String(state || '—');
    // the flap's state: an indicator, in the cluster's upright M face
    const ww = cv.textWidth(word, 100, { font: 'num' }) || 1, ws = Math.max(40, Math.min(wide ? 108 : 84, 100 * (lx + lw - 22 - wx) / ww));
    cv.text(word, wx, top + 176, ws, state === 'OPEN' ? GOLD : CREAM, { font: 'num' });
    // a blocked control says so in plain words ('real control blocked: ...' is the controller's log wording)
    const err = f.error ? String(f.error).replace(/^real control blocked:\s*/, '') : '';
    const sub = f.busy ? 'Sending...' : err ? err.charAt(0).toUpperCase() + err.slice(1) : state === 'OEM' ? 'The car controls the flap' : state === 'OPEN' ? 'Held open' : state === 'CLOSED' ? 'Held shut' : '';
    // wrapped to the panel (up to 3 lines), never past its edge
    const sw = lx + lw - 22 - (WX + 4), ss = err ? 17 : 20, lines = [];
    let cur = '';
    sub.split(' ').forEach((wd) => { const tt = cur ? cur + ' ' + wd : wd; if (cur && cv.textWidth(tt, ss) > sw) { lines.push(cur); cur = wd; } else cur = tt; });
    if (cur) lines.push(cur);
    if (lines.length > 3) { lines.length = 3; lines[2] = lines[2].replace(/\s*\S*$/, '') + '…'; }
    lines.forEach((l, i) => cv.text(l, WX + 4, top + 214 + i * (ss + 4), ss, err ? ORANGE : '#cfcbc2'));
    // modes: AUTO (hand back to the car), OPEN, CLOSED, DRIVE MODE (follows the driving mode)
    const sel = f.selected || 'OEM', bw = (lw - 48 - 3 * 14) / 4, bh = wide ? 68 : 60;
    [['AUTO', 'OEM', acts.oem], ['OPEN', 'OPEN', acts.open], ['CLOSED', 'CLOSED', acts.close], ['DRIVE MODE', 'DRIVE', acts.drive]].forEach(([txt, m, run], i) => {
        button(cv, lx + 24 + i * (bw + 14), by - (bh - 60), bw, bh, txt, sel === m, run, 'flap.' + m);
    });
    const note = f.note && f.note.text ? f.note.text : v.armed ? 'Closed · back to the car above the set rpm' : 'Nothing is sent to the car';
    cv.text(note, lx + 24, bot - 22, 17, f.note && f.note.warn ? ORANGE : DIM);

    if (v.mhdFlap) cv.text('MHD setting: ' + (v.mhdFlap === 'OEM' ? 'car' : v.mhdFlap.toLowerCase()), lx + lw - 24, bot - 22, 15, '#34d399', { align: 'right' });

    /* ---- right: MHD map, Max Cooling ---- */
    const rx = lx + lw + 24, rw = W - 24 - rx;
    if (!mhd) { drawMhdCard(cv, rx, top, rw, bot - top, tn, acts); return; }
    const mapH = 170;
    panel(cv, rx, top, rw, mapH);
    label(cv, 'MHD MAP', rx + 24, top + 34);
    // (the note beside the title, its right end kept clear for the EXHAUST / LIGHTS tabs main.js draws there)
    const mn = mhd ? (tn.map ? 'Map ' + tn.map + (tn.mapConfirmed ? ' · live from the engine' + (tn.info && tn.info.name ? ' · ' + tn.info.name : '') : ' accepted by the DME') : 'Tap a map, any time') : 'Turn on MHD in Settings';
    let mt = mn;
    while (mt.length > 12 && cv.textWidth(mt, 15) > rw - 640) mt = mt.replace(/.…?$/, '') + '…';
    cv.text(mt, rx + 150, top + 34, 15, tn.mapConfirmed ? '#34d399' : DIM);
    const tw = (rw - 48 - 3 * 14) / 4;
    for (let n = 1; n <= 4; n++) {
        const x = rx + 24 + (n - 1) * (tw + 14), on = mhd && tn.map === n;
        button(cv, x, top + 62, tw, 76, 'MAP ' + n, on, acts.map ? acts.map(n) : null, 'map.' + n, !mhd || tn.busy);
        const mi = tn.info && tn.info.maps && tn.info.maps[n - 1];       // (an MHD multi-map says each map's fuel and power)
        if (mi) cv.text(mi.fuel.split(' / ')[0] + ' · ' + mi.power + ' %', x + tw / 2 + 9, top + 130, 12, on ? '#111111' : DIM, { align: 'center' });
    }
    const eth = mhd ? v.mhdEth : null, y2 = top + mapH + 16, h2 = bot - y2, cw = eth ? Math.round((rw - 16) * 0.6) : rw, bw2 = Math.min(240, (cw - 62) / 2);
    if (eth) drawFlex(cv, rx + cw + 16, y2, rw - cw - 16, h2, eth);
    panel(cv, rx, y2, cw, h2);
    label(cv, 'MAX COOLING', rx + 24, y2 + 34);
    const cOn = mhd && tn.cooling === 'ON';
    // a fan (turning while on) beside the state: radiator fan and water pump flat out
    fan(cv, rx + 70, y2 + 104, 34, cOn ? Date.now() / 160 : 0.4, cOn ? GOLD : mhd ? CREAM : '#4a4e55');
    cv.text(mhd ? (cOn ? 'ON' : 'OFF') : 'NEEDS MHD', rx + 130, y2 + (mhd ? 122 : 112), mhd ? 52 : 28, cOn ? GOLD : mhd ? CREAM : '#6b6f76', { font: 'num' });      // (an indicator: the M face)
    cv.text(mhd ? 'Fan + water pump flat out · engine running' : 'Fan + water pump flat out', rx + 130, y2 + (mhd ? 146 : 138), 15, DIM);
    const engineOn = typeof tn.rpm === 'number' && tn.rpm > (tn.minCoolingRpm || 500);
    button(cv, rx + 24, y2 + h2 - 76, bw2, 52, 'ON', cOn, acts.cooling ? acts.cooling(true) : null, 'cool.on', !mhd || !engineOn || tn.busy);
    button(cv, rx + 24 + bw2 + 14, y2 + h2 - 76, bw2, 52, 'OFF', mhd && tn.cooling === 'OFF', acts.cooling ? acts.cooling(false) : null, 'cool.off', !mhd || tn.busy);

    if (tn.note) cv.text(String(tn.note).slice(0, 70), rx + 24, top + mapH - 12, 15, tn.noteType === 'warn' ? ORANGE : DIM);
}

/** Flex fuel (MHD, mhd.js): the ethanol the sensor reads, a bar with the tune's own value marked on it, and what that means. */
function drawFlex(cv, x, y, w, h, e) {
    const s = e.sensor, a = e.active, big = s !== null ? s : a, off = a !== null && s !== null && Math.abs(a - s) >= 10, idle = a !== null && a < 1;
    const c = idle ? DIM : off ? ORANGE : '#34d399';
    panel(cv, x, y, w, h);
    label(cv, 'FLEX FUEL', x + 24, y + 34);
    const vw = cv.text(String(Math.round(big)), x + 24, y + 116, 56, CREAM, { font: 'num' });
    cv.text('% E', x + 34 + vw, y + 116, 22, DIM, { font: 'bold' });
    if (s !== null) cv.text('sensor', x + w - 24, y + 34, 15, DIM, { align: 'right' });
    const bx = x + 24, bw = w - 48, by = y + h - 98;
    cv.fillRect(bx, by, bw, 8, '#22252a');
    cv.fillRect(bx, by, Math.max(2, bw * Math.min(1, big / 100)), 8, c);
    if (a !== null && s !== null) cv.fillRect(bx + bw * Math.min(1, a / 100) - 2, by - 7, 4, 22, CREAM);
    cv.text(a === null ? 'Read live from the engine' : idle ? 'This map ignores ethanol' : off ? 'Tune still on E' + Math.round(a) : 'Tune runs on E' + Math.round(a), bx, y + h - 50, 18, c, { font: 'bold' });
    cv.text(off && !idle ? 'Let it blend before a pull' : 'Live from the engine', bx, y + h - 24, 15, DIM);
}

/** A fan (Max Cooling's mark): a ring and five blades, turned by spin (radians). */
function fan(cv, fx, fy, fr, spin, fc) {
    cv.arc(fx, fy, fr, fr + 3, 0, 360, fc);
    for (let i = 0; i < 5; i++) {
        const q = spin + i * Math.PI * 2 / 5, c = Math.cos(q), s2 = Math.sin(q), c2 = Math.cos(q + 0.75), s3 = Math.sin(q + 0.75);
        cv.fill([[fx + c * (fr * 0.2), fy + s2 * (fr * 0.2)], [fx + c * (fr - 5), fy + s2 * (fr - 5)], [fx + c2 * (fr - 7), fy + s3 * (fr - 7)]], fc);
    }
    cv.circle(fx, fy, fr * 0.24, '#15171b'); cv.circle(fx, fy, fr * 0.15, fc);
}

/**
 * Without MHD: one card for what it would add (map switch, Max Cooling) and SET UP MHD, which opens the
 * Tuning software setting (acts.mhdSettings). Its title sits low enough to clear the page's tabs at the top right.
 */
function drawMhdCard(cv, x, y, w, h, tn, acts) {
    panel(cv, x, y, w, h);
    label(cv, 'MHD TOOLS', x + 24, y + 34);
    cv.text('Off · nothing is sent to the car', x + 24, y + 86, 22, CREAM);
    cv.text('For cars flashed with MHD: switch on in Settings', x + 24, y + 114, 16, DIM);
    const rows = [['MAP SWITCH', 'Maps 1-4 from this page or the wheel'], ['MAX COOLING', 'Radiator fan and water pump flat out']];
    const ry = y + 146, rh = Math.min(84, (h - 146 - 104) / 2);
    rows.forEach((r, i) => {
        const yy = ry + i * (rh + 10);
        cv.fillRect(x + 24, yy, w - 48, rh, '#1a1d21');
        const ix = x + 24 + 46, iy = yy + rh / 2;
        if (i === 0) {     // four small map cells
            for (let n = 0; n < 4; n++) {
                const cx = ix - 30 + n * 16, s = 5;
                cv.quad([[cx + s, iy - 12], [cx + 12 + s, iy - 12], [cx + 12, iy + 12], [cx, iy + 12]], n === 1 ? GOLD : '#4a4e55');
            }
        } else fan(cv, ix, iy, 22, 0.4, '#9ea2a9');
        cv.text(r[0], x + 24 + 96, iy - 4, 18, CREAM, { font: 'bold', spacing: 0.2 });
        cv.text(r[1], x + 24 + 96, iy + 20, 15, DIM);
    });
    const bw = w - 48 - 14, bh = 60, by = y + h - 24 - bh;
    button(cv, x + 24, by, bw, bh, 'SET UP MHD', true, acts.mhdSettings || null, 'mhd.setup');
    if (tn.note) cv.text(String(tn.note).slice(0, 60), x + 24, by - 14, 15, tn.noteType === 'warn' ? ORANGE : DIM);
}

/* ---- the exhaust tips (drawn, cel style: flat shades and ink edges, no image) ---- */
const INK = '#0b0b0c';
function ell(cx, cy, rx, ry, rot, n) {
    const c = Math.cos(rot), s = Math.sin(rot), p = [];
    n = n || 32;
    for (let i = 0; i < n; i++) { const q = i / n * Math.PI * 2, x = Math.cos(q) * rx, y = Math.sin(q) * ry; p.push([cx + x * c - y * s, cy + x * s + y * c]); }
    return p;
}
/** One tip at (cx, cy), scale k, butterfly angle a (0 shut .. 1 open). */
function drawTip(cv, cx, cy, k, a, t) {
    const rot = -0.16, c = Math.cos(rot), s = Math.sin(rot), at = (x, y) => [cx + x * c - y * s, cy + x * s + y * c];
    const rx = 78 * k, ry = 60 * k, irx = 65 * k, iry = 49 * k, frx = 59 * k, fry = 44 * k;
    cv.fill(ell(cx + 5 * k, cy + 9 * k, rx + 9 * k, ry + 9 * k, rot), [0, 0, 0, 150]);
    cv.fill(ell(cx, cy, rx + 3.5, ry + 3.5, rot), INK);
    cv.fill(ell(cx, cy, rx, ry, rot), '#c9ced3');
    cv.fill(ell(cx + 1 * k, cy + 4 * k, rx - 4 * k, ry - 4 * k, rot), '#7f878f');
    cv.fill(ell(cx - 2 * k, cy - 3 * k, rx - 8 * k, ry - 8 * k, rot), '#eef1f4');
    cv.fill(ell(cx, cy + 1 * k, rx - 11 * k, ry - 10 * k, rot), '#aab1b8');
    cv.fill(ell(cx, cy, irx + 3, iry + 3, rot), INK);
    cv.fill(ell(cx, cy, irx, iry, rot), '#15171a');
    cv.fill(ell(cx + 3 * k, cy + 3 * k, irx * 0.8, iry * 0.8, rot), '#060708');
    if (a > 0.3) {
        const g = (a - 0.3) / 0.7;     // a glow deep in the pipe, brighter at its middle
        [[0.8, [255, 110, 30], 45], [0.6, [255, 130, 45], 55], [0.4, [255, 165, 80], 70], [0.22, [255, 205, 130], 85]].forEach(([f, col, al]) =>
            cv.fill(ell(cx + 2 * k, cy + 2 * k, irx * f, iry * f, rot), col.concat([Math.round(al * g)])));
    }
    // the shaft, then the butterfly: face-on (wide) when shut, edge-on (thin) when open
    const p0 = at(0, -iry - 3 * k), p1 = at(0, iry + 3 * k);
    cv.line(p0[0], p0[1], p1[0], p1[1], 8 * k, INK);
    cv.line(p0[0], p0[1], p1[0], p1[1], 4 * k, '#9aa2ab');
    const hw = Math.max(2.5 * k, frx * Math.cos(a * Math.PI / 2 * 0.95));
    cv.fill(ell(cx, cy, hw + 3, fry + 3, rot), INK);
    cv.fill(ell(cx, cy, hw, fry, rot), '#9aa2ab');
    const hp = at(-hw * 0.32, 0);
    if (hw > 6 * k) cv.fill(ell(hp[0], hp[1], hw * 0.22, fry * 0.78, rot), '#d7dce1');
    [-1, 1].forEach((d) => { const q = at(0, d * fry); cv.circle(q[0], q[1], 5.5 * k, INK); cv.circle(q[0], q[1], 3.5 * k, '#c9ced3'); });
    // heat haze over an open tip
    if (a > 0.5) {
        const al = Math.round(130 * (a - 0.5) / 0.5), pts = [];
        for (let i = 0; i <= 10; i++) pts.push([cx + Math.sin(i * 0.9 + t * 4) * 5 * k, cy - ry - 8 * k - i * 6 * k]);
        cv.polyline(pts, 3.5 * k, [238, 232, 220, al]);
    }
}
/** The bumper and both tips in the box (x, y, w, h). */
function drawTips(cv, x, y, w, h, a, t) {
    cv.fill([[x, y + 22], [x + w, y + 4], [x + w, y + h - 14], [x, y + h]], '#0f1114');
    cv.line(x + 10, y + 32, x + w - 10, y + 16, 2, '#2a2d33');
    cv.line(x + 16, y + h - 18, x + w - 16, y + h - 30, 5, '#191b1f');
    const k = Math.min(0.96, w / 410);
    drawTip(cv, x + w * 0.25, y + h * 0.56, k, a, t);
    drawTip(cv, x + w * 0.75, y + h * 0.5, k, a, t + 0.6);
}

/* ---- the tips as pictures: Schnimo's own drawing, the flap turning in 6 steps (qm_flap_art.js) ---- */
const ART_ID = 0x514d40;      // pixel image ids: base, then tip 1 frames, tip 2 frames
let artSet = false, lastFlap = [], art_ = null;
/** Draws the tips into the box (x, y, w, h), left-aligned; returns the picture's right edge, or 0 when it can't. */
function drawTipsArt(cv, x, y, w, h, a, all) {
    const gpu = typeof cv.image === 'function', soft = !gpu && typeof cv.drawImage === 'function';
    if (!gpu && !soft) return 0;
    let art;
    try { art = art_ || (art_ = require('./qm_flap_art')); } catch (e) { return 0; }
    const base = gpu ? art.baseImg : art.base();
    if (!base) return 0;
    const n = art.angles.length, deg = a * 88;
    let fi = 0;
    for (let i = 1; i < n; i++) if (Math.abs(art.angles[i] - deg) < Math.abs(art.angles[fi] - deg)) fi = i;
    const k = Math.min(w / base.w, h / base.h), ox = x, oy = y + (h - base.h * k) / 2;
    if (gpu) {
        // (made ready out of the way, qm_pics.js: the open tips first, then each tip's flap; until a flap's step is
        // ready the one shown before stays)
        const M = mglass(), T = [null, art.tip1, art.tip2];
        if (!artSet) {
            M.lazy(ART_ID, base.w, base.h, 'flap.base', art.job(0));
            for (let tip = 1; tip <= 2; tip++) for (let i = 0; i < n; i++) { const f = T[tip].frames[i]; if (f) M.lazy(ART_ID + tip * 16 + i, f.w, f.h, 'flap.' + tip + '.' + i, art.job(tip, i)); }
            artSet = true; lastFlap = [];
        }
        cv.image(ART_ID, ox, oy, base.w * k, base.h * k);
        const put = (tip, i) => { const f = T[tip].frames[i]; if (f) cv.image(ART_ID + tip * 16 + i, ox + T[tip].x * k, oy + T[tip].y * k, f.w * k, f.h * k); };
        for (let tip = 1; tip <= 2; tip++) {
            put(tip, fi);
            if (M.has(ART_ID + tip * 16 + fi)) lastFlap[tip] = fi;
            else if (lastFlap[tip] != null) put(tip, lastFlap[tip]);
            if (all) for (let i = 0; i < n; i++) put(tip, i);
        }
        return ox + base.w * k;
    }
    cv.drawImage(base.d, base.w, base.h, ox, oy, base.w * k, base.h * k);
    for (let tip = 1; tip <= 2; tip++) {
        const f = art.frame(tip, fi);
        if (!f) continue;
        const fx = ox + f.x * k, fy = oy + f.y * k;
        cv.drawImage(f.d, f.w, f.h, fx, fy, f.w * k, f.h * k);
    }
    return ox + base.w * k;
}

/** The valve angle the state asks for (0 shut .. 1 open), as Live Adjustments draws it. */
function targetAngle(v) {
    const s = v.confirmed !== 'UNKNOWN' ? v.confirmed : v.requested;
    return s === 'OPEN' ? 1 : s === 'CLOSED' ? 0 : s === 'OEM' ? 0.18 : 0.5;
}

/** The pictures let go while the screen is hidden (qm_mem.js). */
function release() {
    if (artSet) { const R = require('./kit/record'); for (let i = 0; i < 48; i++) R.dropImage(ART_ID + i); artSet = false; }
    try { require('./qm_flap_art').release(); } catch (e) { /* no pictures */ }
}
module.exports = { release, drawExhaust, targetAngle, drawTips, drawTipsArt };
