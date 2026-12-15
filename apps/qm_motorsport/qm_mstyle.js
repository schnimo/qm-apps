'use strict';
/**
 * qm_mstyle.js - the M Sport look (BMW M cluster style: M blue on navy, red for the tach side), for QM.
 *
 * QM draws with a small fixed palette (QM gold, neutral greys, warm cream text), much of it written
 * straight into the page modules. Rather than edit every module, the colours are swapped as they are
 * drawn: every draw call of the GPU recorder and the software canvas passes its colour through remap()
 * while the style is on. Status colours (green / orange / white) are kept; red gets the M cluster's.
 * The map has no chains (no target is also a key), so a colour passing twice stays the same.
 *
 * Kit widgets read the theme object (qm_dash.js QM_MSPORT, already in these colours); their cached
 * layers are keyed by the theme's name, so they redraw on a switch. QM's own layers (G.layer) get the
 * style in their key here.
 *
 *   install(G)       once, at start (G = kit gauges)
 *   enable(bool)     M Sport on / off
 *   on()             whether it's on
 *   remap(c)         a colour as the style draws it
 */
const R = require('./kit/record');
const C = require('./kit/canvas');

const MAP = {
    // QM gold -> M blue
    f5b814: '2c8dff', ffd24d: '7cc0ff', ffc21a: '4aa3ff', ffd21e: '4aa3ff', '2e2509': '0b1d3d', '2a230b': '0a1a37', fff3cf: 'd8ebff',
    // warm cream / greys of the text -> cool white / blue greys
    f4f0e6: 'eef4ff', cfcbc2: 'c6d2e6', d9d5cc: 'd3dcec', '9ea2a9': '8fa3c4', '9aa2ab': '8aa0c2', '6b6f76': '5f7394', '5a5e66': '4f6488', '4a4e55': '3f5378',
    // neutral panels and backgrounds -> navy, same lightness steps
    '0b0c0e': '03060c', '0f1114': '060c18', 111111: '081224', '15171b': '0a1630', '17191c': '0b1732', '191b1f': '0c1935', '1a1d21': '0d1b3a',
    '1a1c20': '0d1a38', '1b1e23': '0e1c3c', '1e2126': '10203f', '1f2226': '112241', 121417: '08122a', '22252a': '122443', '24272c': '132646',
    '26292f': '14294b', '2a2d33': '1a3563', '30343b': '1d3a6b', '3a3d44': '23427a',
    // the cold-temperature blue would sit too close to the accent: cyan; red: the M cluster's
    '5aa9ff': '41d6ff', e5172f: 'ff1e3c',
    // the cluster widget / HUD: warm label greys, the warm glow, the bright reds; orange (the warm LED step) -> M violet,
    // so the LED ramps run white, blue, violet, red as the M tricolour
    bdb9b0: 'b9c6da', 121418: '08122a', '8a7a4a': '6f81a3', '8c9097': '8597b4', '2a2208': '0a1a3c', '1b1d21': '0e1c3c', ff5a4e: 'ff3b4e', ff7a1a: 'a04ad8', ff9a4a: 'b77ae6',
};

let enabled = true, installed = false;     // M Sport is the app's one look (main.js holds it on)
const hx = (n) => (n & 255).toString(16).padStart(2, '0');

/**
 * A neutral grey the map doesn't name (panels, tracks, cells, dim text): the same lightness as a navy / blue-grey,
 * more blue the darker it is, as the map's own steps. Black stays black; light greys and colours are left alone.
 */
function cool(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx - mn > 14 || mx > 200 || mx < 3) return null;
    const L = (r + g + b) / 3, k = Math.max(0, Math.min(1, (L - 20) / 120));
    return [Math.round(Math.min(255, L * (0.55 + 0.4 * k))), Math.round(Math.min(255, L * (1 + 0.05 * k))), Math.round(Math.min(255, L * (1.8 - 0.6 * k)))];
}
function remap(c) {
    if (!enabled || c == null) return c;
    if (typeof c === 'string') {
        if (c[0] !== '#' || (c.length !== 7 && c.length !== 9)) return c;
        const k = c.slice(1, 7).toLowerCase();
        if (k === 'ff7a1a' && c.length === 9 && parseInt(c.slice(7), 16) < 128) return '#ff2b3d' + c.slice(7);   // an orange tint: red
        const m = MAP[k];
        if (m) return '#' + m + c.slice(7);
        const g = cool(parseInt(k.slice(0, 2), 16), parseInt(k.slice(2, 4), 16), parseInt(k.slice(4, 6), 16));
        return g ? '#' + hx(g[0]) + hx(g[1]) + hx(g[2]) + c.slice(7) : c;
    }
    if (Array.isArray(c) && c.length >= 3 && typeof c[0] === 'number' && typeof c[1] === 'number') {
        const k = hx(c[0]) + hx(c[1]) + hx(c[2]);
        // orange: an LED step turns M violet, but a see-through orange tint (a warning chip's ground) turns red
        if (k === 'ff7a1a' && c.length > 3 && c[3] < 128) return [255, 43, 61, c[3]];
        const m = MAP[k];
        if (!m) { const g = cool(c[0], c[1], c[2]); return g ? [g[0], g[1], g[2], c.length > 3 ? c[3] : 255] : c; }
        const v = parseInt(m, 16);
        return [(v >> 16) & 255, (v >> 8) & 255, v & 255, c.length > 3 ? c[3] : 255];
    }
    return c;
}
// text: the gold family (and the M blue it becomes) is hard to read as text on navy, so text in it is white;
// other colours go through the map as for shapes
const TEXT_RED = new Set(['ff7a1a', 'ff9a4a', 'ffb27a']);     // warnings (orange): a light M red, readable on navy
const TEXT_WHITE = new Set(['111111', 'f5b814', 'ffd24d', 'ffc21a', 'ffd21e', '2c8dff', '2f74ff', '4aa3ff', '1f6fe0', '3b82e8', '2460e8']);
function textColour(c) {
    if (!enabled || c == null) return c;
    let h = null, a = null;
    if (typeof c === 'string' && c[0] === '#' && (c.length === 7 || c.length === 9)) { h = c.slice(1, 7).toLowerCase(); a = c.length === 9 ? c.slice(7) : ''; }
    else if (Array.isArray(c) && c.length >= 3 && typeof c[0] === 'number') h = hx(c[0]) + hx(c[1]) + hx(c[2]);
    if (h && TEXT_WHITE.has(h)) return typeof c === 'string' ? '#ffffff' + a : [255, 255, 255, c.length > 3 ? c[3] : 255];
    if (h && TEXT_RED.has(h)) return typeof c === 'string' ? '#ff6b78' + a : [255, 107, 120, c.length > 3 ? c[3] : 255];
    return remap(c);
}
// gradient stops ([[pos, colour], ...]) or a ramp (a list of colours)
function stops(st) {
    if (!enabled || !Array.isArray(st)) return st;
    return st.map((s) => (Array.isArray(s) && s.length === 2 && typeof s[0] === 'number' && typeof s[1] !== 'number' ? [s[0], remap(s[1])] : remap(s)));
}

// method -> [colour argument index, kind]
const SPEC = {
    clear: [0], fillRect: [4], roundRect: [5], strokeRoundRect: [6], line: [5], polyline: [2], quad: [1], fill: [1], stroke: [2],
    fillUnder: [2], text: [4, 'text'], convex: [1], triangle: [1], fillPolys: [1],
    gradientRect: [4, 'stops'], card: [5, 'stops'], rampRect: [5, 'stops'], arc: [6, 'arc'],
};

const M = require('./qm_motion');
let depth = 0;
/** A colour (hex, [r,g,b(,a)] or packed) with its alpha times f. */
function fadeCol(c, f) {
    if (c == null) return c;
    let v;
    if (typeof c === 'number') v = R.unpack(c);
    else if (Array.isArray(c) || typeof c === 'string') v = C.rgba(c);
    else return c;
    return [v[0], v[1], v[2], Math.round((v[3] == null ? 255 : v[3]) * f)];
}
function fadeStops(st, f) {
    if (!Array.isArray(st)) return st;
    return st.map((s) => (Array.isArray(s) && s.length === 2 && typeof s[0] === 'number' && typeof s[1] !== 'number' ? [s[0], fadeCol(s[1], f)] : fadeCol(s, f)));
}
function wrap(proto) {
    if (!proto) return;
    Object.keys(SPEC).forEach((name) => {
        const orig = proto[name];
        if (typeof orig !== 'function' || orig.__qmStyle) return;
        const [i, kind] = SPEC[name];
        const fn = function () {
            const f = M.fadeNow(this);
            // nothing to change, or a canvas drawing through another (ScaledCanvas -> Canvas): as it is, once
            if ((!enabled && f >= 1) || depth > 0) return orig.apply(this, arguments);
            const a = Array.prototype.slice.call(arguments);
            if (enabled) {
                if (kind === 'stops') a[i] = stops(a[i]);
                else if (kind === 'text') a[i] = textColour(a[i]);
                else {
                    a[i] = remap(a[i]);
                    if (kind === 'arc' && a[7] && a[7].ramp) a[7] = Object.assign({}, a[7], { ramp: stops(a[7].ramp) });
                }
            }
            if (f < 1) {      // a fade (qm_motion.js): the colour's alpha scaled, as drawn
                if (kind === 'stops') a[i] = fadeStops(a[i], f);
                else {
                    a[i] = fadeCol(a[i], f);
                    if (kind === 'arc' && a[7] && a[7].ramp) a[7] = Object.assign({}, a[7], { ramp: fadeStops(a[7].ramp, f) });
                }
            }
            depth++;
            try { return orig.apply(this, a); } finally { depth--; }
        };
        fn.__qmStyle = true;
        proto[name] = fn;
    });
}

function install(G) {
    if (installed) return;
    installed = true;
    wrap(R.Recorder && R.Recorder.prototype);
    wrap(C.Canvas && C.Canvas.prototype);
    wrap(C.ScaledCanvas && C.ScaledCanvas.prototype);
    // QM's own cached layers: keyed by the style too, so a switch redraws them
    if (G && typeof G.layer === 'function' && !G.layer.__qmStyle) {
        const orig = G.layer;
        G.layer = function (key, w, h, draw, textScale) { return orig.call(this, key + (enabled ? '|ms' : ''), w, h, draw, textScale); };
        G.layer.__qmStyle = true;
    }
    // QM's pictures (turbo, exhaust tips) on the glass panels: their backgrounds keyed to the glass (qm_mglass.js)
    require('./qm_mglass').installImages(R, C);
    // the kit's panels (the pages kept from M Vitals): the M Sport glass under each (qm_mglass.js), via the kit's hook
    if (G && !G.panelUnder) G.panelUnder = (cv, x, y, w, h) => { if (enabled) require('./qm_mglass').glass(cv, x, y, w, h, 0, false); };
}

function enable(v) { enabled = !!v; }
function on() { return enabled; }

module.exports = { install, enable, on, remap, MAP };
