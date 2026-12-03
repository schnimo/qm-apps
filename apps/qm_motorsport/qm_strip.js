'use strict';
/**
 * qm_strip.js - Queensland Motorsport in the climate bar, through IterioDev's Overlays strip (IterioDev/car-apps,
 * tools/iteriodev-overlays: four shortcut slots, 140 x 120 px each, drawn by mgu-render beside CLIMATE MENU).
 *
 *   add(slot)   puts QM into one of the strip's four slots (1-4) through the Overlays control socket
 *               (/run/iteriodev-overlays/ctl.sock, JSON lines, open to every app): op 'targets' gives the apps a
 *               slot can open, op 'slot' sets one. Works with Overlays as it is (1.5.x): the slot shows QM's icon
 *               and a tap opens QM.
 *   live        the slot's picture drawn by QM: the QM badge and name, or one live value (boost, oil, coolant, intake
 *               air, rpm) with a bar, written as a PNG (140 x 120) to /dev/shm/mgu-live/qm_motorsport.png at most
 *               twice a second and only when it changes (tmpfs: nothing written to the flash). Overlays shows it
 *               in QM's slot once it reads live pictures (the change offered to IterioDev: docs in
 *               overlays-live-picture.patch); until then the slot keeps QM's icon.
 */
const fs = require('fs');
const net = require('net');
const path = require('path');
const zlib = require('zlib');
const { Canvas } = require('./kit/canvas');

const CTL = '/run/iteriodev-overlays/ctl.sock';
const LIVE_DIR = process.env.MGU_LIVE_DIR || '/dev/shm/mgu-live';
const APP = 'qm_motorsport';
const DEFAULT_TITLES = ['Media', 'Navigation', 'Phone', 'All apps'];      // (what Overlays puts in its four slots by default)
const W = 140, H = 120;
const GOLD = '#f5b814', CREAM = '#f4f0e6', DIM = '#9ea2a9', RED = '#ff4b4b', TRACK = [255, 255, 255, 34];
const isNum = (x) => typeof x === 'number' && isFinite(x);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/** The Overlays service is there (its control socket). */
const present = () => { try { return fs.statSync(CTL).isSocket(); } catch (e) { return false; } };

/** One request to the Overlays control socket; resolves with the first JSON line that has key (or null). */
function ask(lines, key, ms) {
    return new Promise((res) => {
        let buf = '', done = false;
        const end = (v) => { if (done) return; done = true; try { c.destroy(); } catch (e) { /* closed */ } res(v); };
        const c = net.createConnection(CTL);
        c.setEncoding('utf8');
        c.on('connect', () => lines.forEach((l) => c.write(JSON.stringify(l) + '\n')));
        c.on('data', (d) => {
            buf += d;
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
                const l = buf.slice(0, i); buf = buf.slice(i + 1);
                try { const j = JSON.parse(l); if (!key || j[key] !== undefined) return end(j); } catch (e) { /* not JSON */ }
            }
        });
        c.on('error', () => end(null));
        setTimeout(() => end(null), ms || 3000);
    });
}

/** Put QM in slot n (1-4). Resolves with a short line for the settings page. */
async function add(n, log) {
    if (!present()) return 'Overlays is not installed (IterioDev Overlays, in the Store)';
    const t = await ask([{ op: 'targets' }], 'targets');
    const apps = t && t.targets && t.targets.apps || [];
    const me = apps.find((a) => a.id === APP || a.title === 'Queensland Motorsport');
    if (!me) return 'Overlays did not list this app yet: open it once from All apps, then try again';
    const target = { app: me.id, state: me.state, offset: me.offset || 0 };
    // the slot, and the strip's shortcuts switched on (off, the bar shows only the seat buttons and QM would not show)
    await ask([{ op: 'slot', i: clamp((n | 0) - 1, 0, 3), target }, { op: 'set', settings: { shortcuts: true } }], null, 1500);
    log.info('strip: QM put into Overlays slot ' + n);
    return 'Done: slot ' + n + ' opens Queensland Motorsport';
}

/**
 * Take QM out of the climate bar: every Overlays slot that opens QM goes back to what Overlays puts there by default
 * (Media, Navigation, Phone, All apps, by the slot's place). The other slots, and Overlays itself, stay as they are.
 */
async function remove(log) {
    if (!present()) return 'Overlays is not installed: nothing to remove';
    const st = await ask([{ op: 'get' }], 'state'), t = await ask([{ op: 'targets' }], 'targets');
    const slots = st && st.state && st.state.slots || [], bmw = t && t.targets && t.targets.bmw || [];
    const mine = slots.map((x, i) => (x && x.kind === 'app' && (x.app === APP || x.title === 'Queensland Motorsport') ? i : -1)).filter((i) => i >= 0);
    if (!mine.length) return 'QM is not in the climate bar';
    const lines = [];
    mine.forEach((i) => {
        const d = bmw.find((b) => b.title === DEFAULT_TITLES[i]) || bmw[i];
        if (d) lines.push({ op: 'slot', i, target: { state: d.state, applet: d.applet } }, { op: 'icon', i, icon: null });
    });
    if (!lines.length) return 'Could not reach Overlays';
    await ask(lines, null, 1500);
    log.info('strip: QM taken out of Overlays slot(s) ' + mine.map((i) => i + 1).join(', '));
    return 'Done: QM taken out of slot ' + mine.map((i) => i + 1).join(' and ') + ' (back to ' + mine.map((i) => DEFAULT_TITLES[i]).join(', ') + ')';
}

/* the QM badge (qm_logo.js), scaled down once to fit h px high */
let BADGE = null;
function badge(h) {
    if (BADGE !== null) return BADGE;
    try {
        const L = require('./qm_logo'), src = new Uint8Array(zlib.inflateSync(Buffer.from(L.z, 'base64')));
        const k = h / L.h, w = Math.max(1, Math.round(L.w * k)), d = new Uint8Array(w * h * 4);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const y0 = Math.floor(y / k), y1 = Math.max(y0 + 1, Math.floor((y + 1) / k)), x0 = Math.floor(x / k), x1 = Math.max(x0 + 1, Math.floor((x + 1) / k));
            let r = 0, g = 0, b = 0, a = 0, n = 0;
            for (let yy = y0; yy < Math.min(L.h, y1); yy++) for (let xx = x0; xx < Math.min(L.w, x1); xx++) {
                const i = (yy * L.w + xx) * 4, al = src[i + 3]; r += src[i] * al; g += src[i + 1] * al; b += src[i + 2] * al; a += al; n++;
            }
            const o = (y * w + x) * 4;
            if (a) { d[o] = r / a; d[o + 1] = g / a; d[o + 2] = b / a; d[o + 3] = a / n; }
        }
        BADGE = { w, h, d };
    } catch (e) { BADGE = false; }
    return BADGE || null;
}

/**
 * The slot's picture. what: 'logo' | 'boost' | 'oil' | 'coolant' | 'iat' | 'rpm'; s: the live values (as the cluster gets
 * them: boost in the unit shown, temperatures in degrees C with T() to the unit shown).
 */
function draw(cv, what, s) {
    cv.clear([0, 0, 0, 0]);
    if (what === 'logo') {
        const B = badge(70);
        if (B) cv.blit(B, Math.round((W - B.w) / 2), 6);
        cv.text('QUEENSLAND', W / 2, 94, 12, CREAM, { align: 'center', font: 'bold', spacing: 0.12 });
        cv.text('MOTORSPORT', W / 2, 110, 12, GOLD, { align: 'center', font: 'bold', spacing: 0.12 });
        return;
    }
    const T = (c) => (isNum(c) ? (s.T ? s.T(c) : c) : null);
    const max = s.boostMax || 37, red = s.red || 7000;
    const V = {
        boost: { lbl: 'BOOST', v: s.boost, txt: isNum(s.boost) ? s.boost.toFixed(1) : '--', unit: (s.pUnit || 'psi').toUpperCase(), f: isNum(s.boost) ? s.boost / max : 0, hot: isNum(s.boost) && s.boost > max * 0.89 },
        oil: { lbl: 'OIL', v: s.oil, txt: isNum(s.oil) ? String(Math.round(T(s.oil))) : '--', unit: s.tUnit || '°C', f: isNum(s.oil) ? (s.oil - 40) / 100 : 0, hot: isNum(s.oil) && s.oil >= 125 },
        coolant: { lbl: 'COOLANT', v: s.coolant, txt: isNum(s.coolant) ? String(Math.round(T(s.coolant))) : '--', unit: s.tUnit || '°C', f: isNum(s.coolant) ? (s.coolant - 40) / 80 : 0, hot: isNum(s.coolant) && s.coolant >= 113 },
        iat: { lbl: 'INTAKE', v: s.iat, txt: isNum(s.iat) ? String(Math.round(T(s.iat))) : '--', unit: s.tUnit || '°C', f: isNum(s.iat) ? s.iat / 80 : 0, hot: isNum(s.iat) && s.iat >= 60 },
        rpm: { lbl: 'RPM', v: s.rpm, txt: isNum(s.rpm) ? String(Math.round(s.rpm / 50) * 50) : '--', unit: '', f: isNum(s.rpm) ? s.rpm / red : 0, hot: isNum(s.rpm) && s.rpm >= red },
    }[what] || null;
    if (!V) return;
    // a gold tick and the label, the number big, the unit, a slanted LED bar under it
    cv.fillRect(14, 14, 3, 13, GOLD);
    cv.text(V.lbl, 22, 26, 13, DIM, { font: 'bold', spacing: 0.25 });
    const ns = V.txt.length > 4 ? 34 : 42;
    const nw = cv.text(V.txt, 14, 76, ns, V.hot ? RED : CREAM, { font: 'num' });
    if (V.unit) cv.text(V.unit, 14 + nw + 4, 76, 12, GOLD, { font: 'bold' });
    const N = 10, g = 3, bx = 14, bw = W - 28, sw = (bw - g * (N - 1)) / N, lit = Math.round(clamp(V.f, 0, 1) * N);
    for (let i = 0; i < N; i++) {
        const x = bx + i * (sw + g), f = (i + 1) / N, sl = 3;
        const c = i < lit ? (V.hot || f > 0.9 ? RED : f > 0.7 ? '#ff7a1a' : GOLD) : TRACK;
        cv.quad([[x + sl, 92], [x + sw + sl, 92], [x + sw, 102], [x, 102]], c);
    }
}

/** The live picture: started by main.js; get() -> the cluster's values; settings: stripShow. */
function live(o) {
    const cv = new Canvas(W, H);
    let last = '', timer = null, dirOk = false;
    const file = path.join(LIVE_DIR, APP + '.png');
    function ensureDir() {
        if (dirOk) return true;
        try { fs.mkdirSync(LIVE_DIR); } catch (e) { /* there */ }
        try { fs.chmodSync(LIVE_DIR, 0o1777); } catch (e) { /* not ours: written by another app first */ }
        try { fs.accessSync(LIVE_DIR, fs.constants.W_OK); dirOk = true; } catch (e) { return false; }
        return true;
    }
    function tick() {
        try {
            const what = o.settings.get('stripShow') || 'off';
            if (what === 'off' || !present()) { if (last) { try { fs.unlinkSync(file); } catch (e) { /* gone */ } last = ''; } return; }
            const s = o.get();
            const key = what === 'logo' ? 'logo' : [what, isNum(s[what]) ? (what === 'boost' ? s[what].toFixed(1) : Math.round(what === 'rpm' ? s[what] / 50 : s[what])) : '-', s.pUnit, s.tUnit].join('|');
            if (key === last || !ensureDir()) return;
            draw(cv, what, s);
            const tmp = file + '.' + process.pid + '.tmp';
            fs.writeFileSync(tmp, cv.png());
            fs.renameSync(tmp, file);
            last = key;
        } catch (e) { o.log.warn('strip: ' + (e && e.message || e)); }
    }
    timer = setInterval(tick, 500);
    if (timer.unref) timer.unref();
    return { stop() { clearInterval(timer); } };
}

module.exports = { add, remove, live, draw, present, W, H };
