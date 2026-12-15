'use strict';
/**
 * qm_fontswap.js - QM's text in Tektur (qm_font_tek.js, SIL OFL), for this app only.
 *
 * Wraps the kit's fonts.get(), which both drawing and measuring go through (canvas.js, record.js), so
 * every page switches at once and text widths stay right. The kit's own font files are untouched, and
 * other apps (each runs its own copy of the kit) keep theirs.
 *
 * The atlases carry their own family names (qmtek_*) and cache key: the renderer shares glyph atlases
 * between apps by family + size, so reusing 'num' / 'bold' would hand Tektur glyphs to other apps.
 *
 * A string with a character Tektur lacks (box line, check, cross, CJK, Cyrillic ...) is drawn whole in
 * the kit's font, as before.
 *
 *   require('./qm_fontswap').install()      once, at start
 *   require('./qm_fontswap').enable(bool)    switch at run time (a setting)
 */
const zlib = require('zlib');
const Fonts = require('./kit/fonts');

const OK = /^[\x20-\x7e°μµ·–—…×±²³€↑↓→←]*$/;   // what the Tektur atlases hold
let TEK = null, installed = false, enabled = true;
const fams = Object.create(null);

// Tektur runs wider than the kit's fonts: the text families' advances a touch tighter, so lines laid out for the
// kit's font keep inside their boxes (numbers and the gear keep Tektur's own spacing)
const TIGHT = { label: 0.95, light: 0.95, bold: 0.95 };
function tighten(glyphs, k) {
    if (k === 1) return glyphs;
    const out = {};
    Object.keys(glyphs).forEach((c) => { const g = glyphs[c]; out[c] = g.slice(0, 6).concat(g[6] * k); });
    return out;
}
function fam(name) {
    if (fams[name] !== undefined) return fams[name];
    const j = TEK && TEK[name === 'gear_barlow' ? 'gear' : name];
    fams[name] = j ? j.sizes.map((s) => ({
        size: s.size, ascent: s.ascent, descent: s.descent, atlasW: s.atlasW, atlasH: s.atlasH,
        glyphs: tighten(s.glyphs, TIGHT[name] || 1), _alpha: s.alpha, alpha: null, family: j.family, cacheKey: j.cacheKey,
    })) : null;
    return fams[name];
}

function install() {
    if (installed) return;
    try { TEK = require('./qm_font_tek'); } catch (e) { return; }
    installed = true;
    const orig = Fonts.get;
    Fonts.get = function (name, size, text) {
        const f = enabled && (text === undefined || OK.test(String(text))) ? fam(name || 'label') : null;
        if (!f) return orig(name, size, text);
        let best = null;
        for (const x of f) if (x.size >= size && (!best || x.size < best.size)) best = x;
        if (!best) best = f[f.length - 1];
        if (!best.alpha) best.alpha = zlib.inflateSync(Buffer.from(best._alpha, 'base64'));
        return best;
    };
}

function enable(on) { enabled = !!on; }

module.exports = { install, enable };
