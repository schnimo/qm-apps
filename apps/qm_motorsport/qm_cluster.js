'use strict';
/**
 * qm_cluster.js - Queensland Motorsport on the instrument cluster and the head-up display (iDrive 8),
 * through cluster-render (robertnisipeanu/idrive-apps, native/cluster-render; its client,
 * cluster_render_client.js, is MPL-2.0 and copied here unchanged).
 *
 *   - Cluster widget "QM Boost" (setting clusterWidget): one image layer on cluster-render's 'widget' target
 *     (2240 x 896 canvas). The cluster shows it once the driver picks the renderer's entry in its widget menu.
 *     It is drawn inside the safe area of both cluster layouts (layout 4: 630x570 at 805,125; layout 5:
 *     612x527 at 814,170): 600 x 500 at 820,175. Boost to 37 psi on a slanted LED bar, the QM wordmark,
 *     oil / coolant / gearbox temperatures; at high boost the frame glows and shakes, a lift-off from high
 *     boost flashes "PSSHH!" (setting boostFx).
 *   - HUD (setting hud: off / on / test): one image layer on the 'hud' target (353 x 203 on iDrive 8, above
 *     BMW's own speed bar). Shift lights, gear, and optionally boost, temperatures and the QM logo. Dark
 *     pixels are see-through on the glass, so everything is drawn on a transparent background. "test"
 *     draws a grid every 25 px with its coordinates, to photograph and measure the visible window.
 *   - Only the changed boxes of a frame are sent, at most 10 frames a second, nothing when the picture is
 *     the same. Never throws: an uncaught error would end the app.
 *   - The HUD claim (kit hud_claim.js) is held while the HUD shows, so other kit HUD apps give way.
 *
 *   const out = require('./qm_cluster').start(ctx, src)
 *     src.data() -> { rpm, boost (psi or the unit shown), boostMax, pUnit, oil, coolant, gearbox, tUnit,
 *                     T(c), gear (string), red (rpm), demo }
 *   out.status() -> a short line for the log;  out.stop()
 */
const { Canvas } = require('./kit/canvas');
const { HudClaim } = require('./kit/hud_claim');
let ClusterRender = null;
try { ClusterRender = require('./cluster_render_client').ClusterRender; } catch (e) { /* logged at start */ }

const GOLD = '#f5b814', CREAM = '#f4f0e6', RED = '#e5172f', ORANGE = '#ff7a1a', DIM = '#9ea2a9', TRACK = '#2a2d33';
const WIDGET = { x: 820, y: 175, w: 600, h: 500 };     // inside both layouts' safe rects
const HUD_DEFAULT = { w: 353, h: 203 };
const FRAME_MS = 100;
const isNum = (x) => typeof x === 'number' && isFinite(x);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const asBuffer = (u8) => Buffer.from(u8.buffer, u8.byteOffset, u8.length);
const SK = 0.58;
function seg(cv, x, y, w, h, c) { const s = h * SK; cv.quad([[x + s, y], [x + w + s, y], [x + w, y + h], [x, y + h]], c); }
function led(f) { return f > 0.85 ? RED : f > 0.7 ? ORANGE : f > 0.35 ? GOLD : CREAM; }
const fmt = (v, d) => (isNum(v) ? v.toFixed(d) : '--');

/** Bounding box of the pixels that differ between a and b (w x h RGBA), or null. */
function changedBox(a, b, w, h) {
    let x0 = w, x1 = -1, y0 = -1, y1 = -1;
    for (let y = 0; y < h; y++) {
        const row = y * w * 4;
        let l = -1, r = -1;
        for (let i = 0; i < w * 4; i += 4) {
            const p = row + i;
            if (a[p] !== b[p] || a[p + 1] !== b[p + 1] || a[p + 2] !== b[p + 2] || a[p + 3] !== b[p + 3]) { if (l < 0) l = i >> 2; r = i >> 2; }
        }
        if (l < 0) continue;
        if (y0 < 0) y0 = y;
        y1 = y;
        if (l < x0) x0 = l;
        if (r > x1) x1 = r;
    }
    return y1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
/** Changed boxes per horizontal band, so a change at the top and one at the bottom stay two small boxes. */
function changedBoxes(a, b, w, h, bands) {
    const out = [];
    bands.forEach(([y0, y1]) => {
        const r = changedBox(a.subarray(y0 * w * 4, y1 * w * 4), b.subarray(y0 * w * 4, y1 * w * 4), w, y1 - y0);
        if (r) { r.y += y0; out.push(r); }
    });
    return out;
}
function packRects(d, w, rs) {
    let n = 0; rs.forEach((r) => { n += r.w * r.h * 4; });
    const out = Buffer.alloc(n), src = asBuffer(d);
    let off = 0;
    rs.forEach((r) => { for (let y = 0; y < r.h; y++) { src.copy(out, off, ((r.y + y) * w + r.x) * 4, ((r.y + y) * w + r.x + r.w) * 4); off += r.w * 4; } });
    return out;
}

/* ------------------------------------------------------------------ drawing */

/** Cluster widget, 600 x 500. fx = { glow 0..1, shake [dx, dy], psst bool } */
function drawWidget(cv, s, fx) {
    const W = cv.w, H = cv.h, dx = fx.shake[0], dy = fx.shake[1];
    cv.clear([0, 0, 0, 0]);
    // dark panel with cut corners and the gold edge
    const k = 26;
    if (fx.glow > 0) cv.fill([[0, 0], [W - k, 0], [W, k], [W, H], [k, H], [0, H - k]], [245, 184, 20, Math.round(40 * fx.glow)]);
    cv.fill([[4, 4], [W - k - 2, 4], [W - 4, k + 2], [W - 4, H - 4], [k + 2, H - 4], [4, H - k - 2]], [12, 13, 15, 235]);
    cv.fillRect(4, 4, 110, 4, GOLD);
    // wordmark with the chequered flag
    const fx0 = 150 + dx, fy0 = 30 + dy;
    for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) if ((r + c) % 2 === 0) {
        const X = fx0 + c * 10 + (1 - r) * 4, Y = fy0 + r * 10;
        cv.quad([[X + 3, Y], [X + 13, Y - 1], [X + 10, Y + 9], [X, Y + 10]], GOLD);
    }
    const qw = cv.text('QUEENSLAND', 196 + dx, 50 + dy, 24, CREAM, { font: 'bold', spacing: 0.15 });
    const mw = cv.text('MOTORSPORT', 206 + qw + dx, 50 + dy, 24, CREAM, { font: 'bold', spacing: 0.15 });
    cv.quad([[212 + qw + dx, 56 + dy], [208 + qw + mw + dx, 56 + dy], [205 + qw + mw + dx, 60 + dy], [209 + qw + dx, 60 + dy]], GOLD);
    // boost number
    const b = s.boost, max = s.boostMax || 37, hot = isNum(b) && b >= max * 0.85;
    cv.text('BOOST · ' + (s.pUnit || 'psi').toUpperCase(), 40 + dx, 112 + dy, 20, DIM, { font: 'bold', spacing: 0.3 });
    const col = hot ? RED : isNum(b) && b > max * 0.45 ? GOLD : CREAM;
    cv.text(isNum(b) ? (b < 0 ? '-' : '') + Math.abs(b).toFixed(1) : '--', 36 + dx, 236 + dy, 132, col, { font: 'num' });
    if (fx.psst) cv.text('PSSHH!', W - 40 + dx, 112 + dy, 30, CREAM, { align: 'right', font: 'bold', spacing: 0.2 });
    else if (hot) cv.text('MAX BOOST', W - 40 + dx, 112 + dy, 26, RED, { align: 'right', font: 'bold', spacing: 0.2 });
    // LED bar to max, segments growing taller to the right
    const N = 24, bx = 40, by = 336, bw = W - 100, g = 4, sw = (bw - g * (N - 1)) / N;
    for (let i = 0; i < N; i++) {
        const f = (i + 1) / N, on = isNum(b) && b >= f * max - 0.01, h = 22 + 46 * (i / (N - 1));
        if (on && fx.glow > 0.3) seg(cv, bx + i * (sw + g) - 2 + dx, by - h - 2 + dy, sw + 4, h + 4, [245, 184, 20, 60]);
        seg(cv, bx + i * (sw + g) + dx, by - h + dy, sw, h, on ? led(f) : TRACK);
    }
    [0, 10, 20, 30].forEach((v) => cv.text(String(v), bx + v / max * bw + dx, by + 26 + dy, 18, DIM, { font: 'bold' }));
    cv.text(fmt(max, 0), bx + bw + dx, by + 26 + dy, 18, RED, { align: 'right', font: 'bold' });
    // temperatures
    cv.fillRect(40, 384, W - 80, 2, TRACK);
    [['OIL', s.oil, 120], ['COOLANT', s.coolant, 110], ['GEARBOX', s.gearbox, 115]].forEach(([n, v, warn], i) => {
        const x = 40 + i * ((W - 80) / 3);
        cv.text(n, x, 418, 18, DIM, { font: 'bold', spacing: 0.3 });
        const w2 = cv.text(isNum(v) ? fmt(s.T(v), 0) : '--', x, 470, 46, isNum(v) && v >= warn ? RED : CREAM, { font: 'num' });
        cv.text(s.tUnit, x + w2 + 6, 470, 20, DIM);
    });
    if (s.demo) cv.text('DEMO', W - 40, 418, 18, ORANGE, { align: 'right', font: 'bold' });
}

/** HUD, w x h (353 x 203 on iDrive 8), transparent background. */
function drawHud(cv, s, o, flash) {
    const W = cv.w, H = cv.h;
    cv.clear([0, 0, 0, 0]);
    // shift lights
    const N = 10, g = 6, sw = (W - 40 - g * (N - 1)) / N;
    const from = s.red * 0.6, rpm = s.rpm, lit = isNum(rpm) ? Math.round(clamp((rpm - from) / (s.red - from), 0, 1) * N) : 0;
    const shift = isNum(rpm) && rpm >= s.red;
    for (let i = 0; i < N; i++) {
        const on = shift ? flash : i < lit;
        if (on) seg(cv, 18 + i * (sw + g), 10, sw, 12, shift ? RED : led(i / N));
    }
    // gear, big and gold, in the middle
    cv.text(s.gear || '', W / 2, 128, 96, GOLD, { align: 'center', font: 'gear' });
    cv.text(isNum(rpm) ? String(Math.round(rpm / 50) * 50) : '', W / 2, 152, 18, CREAM, { align: 'center', font: 'bold' });
    // boost on the left, temperatures on the right
    if (o.boost) {
        cv.text('BOOST', 14, 62, 15, CREAM, { font: 'bold', spacing: 0.2 });
        const b = s.boost;
        cv.text(isNum(b) ? b.toFixed(1) : '--', 12, 104, 40, isNum(b) && b >= (s.boostMax || 37) * 0.85 ? RED : GOLD, { font: 'num' });
        cv.text(s.pUnit || 'psi', 14, 124, 15, CREAM);
    }
    if (o.temps) {
        [['OIL', s.oil], ['COOL', s.coolant], ['GBOX', s.gearbox]].forEach(([n, v], i) => {
            const y = 62 + i * 30;
            cv.text(n, W - 70, y, 14, CREAM, { align: 'right', font: 'bold' });
            const uw = cv.text('°', W - 10, y, 18, CREAM, { align: 'right' });
            cv.text(isNum(v) ? fmt(s.T(v), 0) : '--', W - 12 - uw, y, 24, CREAM, { align: 'right', font: 'num' });
        });
    }
    if (o.logo) {
        const y = H - 14;
        cv.text('QUEENSLAND MOTORSPORT', W / 2, y, 14, GOLD, { align: 'center', font: 'bold', spacing: 0.2 });
    }
}

/** HUD test pattern: lines every 25 px with their coordinates, a frame round the edge. */
function drawHudTest(cv) {
    const W = cv.w, H = cv.h;
    cv.clear([0, 0, 0, 0]);
    for (let x = 0; x <= W; x += 25) cv.fillRect(Math.min(x, W - 2), 0, 2, H, x % 100 === 0 ? GOLD : [244, 240, 230, 140]);
    for (let y = 0; y <= H; y += 25) cv.fillRect(0, Math.min(y, H - 2), W, 2, y % 100 === 0 ? GOLD : [244, 240, 230, 140]);
    for (let x = 0; x < W; x += 50) for (let y = 0; y < H; y += 50) cv.text(x + ',' + y, x + 4, y + 18, 13, CREAM, { font: 'bold' });
    cv.text(W + 'x' + H, W - 6, H - 6, 16, GOLD, { align: 'right', font: 'bold' });
}

/* ------------------------------------------------------------------ output */

function start(ctx, src) {
    const { settings, log } = ctx;
    let cr = null, timer = null, connected = false, sizes = {}, lastStatus = '';
    const out = {
        widget: { layer: 0, cur: null, prev: null, first: true, key: '' },
        hud: { layer: 0, cur: null, prev: null, first: true, key: '', mode: '' },
    };
    const claim = new HudClaim('qm_motorsport', log);
    // boost effects: blow-off flash after a quick drop from high boost
    const fxs = { peakAt: 0, peak: 0, psstUntil: 0, last: null };

    const safe = (what, fn) => (...a) => { try { return fn(...a); } catch (e) { log.warn('cluster: ' + what + ': ' + (e && e.stack || e)); } };
    const want = () => ({
        widget: settings.get('clusterWidget') === 'on',
        hud: settings.get('hud') || 'off',
    });

    function parseTargets(t) {
        const s = {};
        String(t || '').replace(/([a-z0-9_]+)[^a-z0-9_]{1,3}(\d+)x(\d+)/gi, (m, n, w, h) => { s[n] = { w: +w, h: +h }; return m; });
        return s;
    }

    function connect() {
        if (cr || !ClusterRender) { if (!ClusterRender) log.warn('cluster: no cluster-render client'); return; }
        cr = new ClusterRender('qm_motorsport');
        cr.on('ready', safe('ready', () => {
            connected = true; sizes = parseTargets(cr.targets);
            log.info('cluster: connected to cluster-render (' + cr.backend + ', targets ' + cr.targets + ')');
            out.widget.layer = 0; out.hud.layer = 0; out.widget.first = out.hud.first = true;
        }));
        cr.on('disconnected', safe('disconnected', () => { connected = false; out.widget.layer = 0; out.hud.layer = 0; log.warn('cluster: cluster-render went away, reconnecting'); }));
        cr.on('target', safe('target', (name, state, holder, reason) => { const l = 'target ' + name + ' ' + state + (reason ? ' (' + reason + ')' : ''); if (l !== lastStatus) { lastStatus = l; log.info('cluster: ' + l); } }));
        cr.on('refused', safe('refused', (op, ref, reason) => log.warn('cluster: refused ' + op + ' ' + ref + ': ' + reason)));
        cr.on('error', safe('error', (e) => log.warn('cluster: ' + (e && e.message || e))));
        cr.connect();
    }
    function disconnect() {
        if (!cr) return;
        try { cr.removeAllListeners(); cr.close(); } catch (e) { /* closing */ }
        cr = null; connected = false; out.widget.layer = 0; out.hud.layer = 0;
        claim.hold(false);
        log.info('cluster: off');
    }

    function drop(o) { if (o.layer && cr) { try { cr.drop(o.layer); } catch (e) { /* gone */ } } o.layer = 0; o.first = true; o.key = ''; }

    function push(o, target, draw, key, bands, place) {
        if (!o.layer) {
            const sz = place || { x: 0, y: 0, w: o.cur.w, h: o.cur.h };
            o.layer = cr.image({ target, klass: 'overlay', z: 0, x: sz.x, y: sz.y, w: sz.w, h: sz.h, iw: o.cur.w, ih: o.cur.h, fps: 10, sampling: 'bilinear' });
            o.first = true; o.key = '';
        }
        if (!o.first && key === o.key) return;
        o.key = key;
        draw(o.cur);
        if (o.first) { if (cr.pixels(o.layer, null, asBuffer(o.cur.d))) o.first = false; }
        else {
            const rs = changedBoxes(o.cur.d, o.prev.d, o.cur.w, o.cur.h, bands);
            if (rs.length) cr.pixels(o.layer, rs, packRects(o.cur.d, o.cur.w, rs));
        }
        const t = o.prev; o.prev = o.cur; o.cur = t;
    }

    const tick = safe('frame', () => {
        const w = want();
        if (!w.widget && w.hud === 'off') { disconnect(); return; }
        connect();
        if (!connected) return;
        const s = src.data(), now = Date.now();

        // boost effects
        const fxOn = settings.get('boostFx') !== false;
        if (isNum(s.boost)) {
            if (s.boost > (s.boostMax || 37) * 0.45) { fxs.peak = s.boost; fxs.peakAt = now; }
            if (fxOn && fxs.peak && now - fxs.peakAt < 600 && s.boost < fxs.peak * 0.4) { fxs.psstUntil = now + 900; fxs.peak = 0; }
        }
        const frac = isNum(s.boost) ? clamp((s.boost - (s.boostMax || 37) * 0.4) / ((s.boostMax || 37) * 0.5), 0, 1) : 0;
        const peakNow = fxOn && isNum(s.boost) && s.boost >= (s.boostMax || 37) * 0.85;
        const fx = {
            glow: fxOn ? frac : 0,
            shake: peakNow ? [Math.round(Math.sin(now / 13) * 2), Math.round(Math.cos(now / 17) * 1)] : [0, 0],
            psst: fxOn && now < fxs.psstUntil,
        };

        // cluster widget
        if (w.widget) {
            const o = out.widget;
            if (!o.cur) { o.cur = new Canvas(WIDGET.w, WIDGET.h); o.prev = new Canvas(WIDGET.w, WIDGET.h); }
            const key = [fmt(s.boost, 1), fmt(s.oil, 0), fmt(s.coolant, 0), fmt(s.gearbox, 0), fx.glow.toFixed(2), fx.shake.join(), fx.psst, s.demo, s.pUnit, s.tUnit].join('|');
            push(o, 'widget', (cv) => drawWidget(cv, s, fx), key, [[0, 70], [70, 250], [250, 380], [380, WIDGET.h]], WIDGET);
        } else drop(out.widget);

        // HUD
        if (w.hud !== 'off') {
            const o = out.hud, sz = sizes.hud || HUD_DEFAULT;
            if (!o.cur || o.cur.w !== sz.w || o.cur.h !== sz.h || o.mode !== w.hud) { drop(o); o.cur = new Canvas(sz.w, sz.h); o.prev = new Canvas(sz.w, sz.h); o.mode = w.hud; }
            const opts = { boost: settings.get('hudBoost') !== false, temps: settings.get('hudTemps') !== false, logo: settings.get('hudLogo') !== false };
            const flash = Math.floor(now / 100) % 2 === 0;
            if (w.hud === 'test') push(o, 'hud', drawHudTest, 'test', [[0, sz.h]]);
            else {
                const key = [s.gear, isNum(s.rpm) ? Math.round(s.rpm / 50) : '', fmt(s.boost, 1), fmt(s.oil, 0), fmt(s.coolant, 0), fmt(s.gearbox, 0), isNum(s.rpm) && s.rpm >= s.red ? flash : '', JSON.stringify(opts)].join('|');
                push(o, 'hud', (cv) => drawHud(cv, s, opts, flash), key, [[0, 30], [30, sz.h - 30], [sz.h - 30, sz.h]]);
            }
            claim.hold(true);
        } else { drop(out.hud); claim.hold(false); }
    });

    timer = setInterval(tick, FRAME_MS);
    if (timer.unref) timer.unref();
    settings.onChange(safe('settings', (k) => { if (/^hud|^clusterWidget|^boostFx/.test(k)) { out.hud.key = out.widget.key = ''; } }));
    return {
        stop: () => { clearInterval(timer); disconnect(); },
        status: () => (cr ? (connected ? 'cluster-render connected' : 'connecting to cluster-render') : 'off'),
        // for previews: draw the pictures without a renderer
        _draw: { drawWidget, drawHud, drawHudTest },
    };
}

module.exports = { start, drawWidget, drawHud, drawHudTest, WIDGET };
