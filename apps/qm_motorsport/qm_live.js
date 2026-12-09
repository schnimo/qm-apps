'use strict';
/**
 * qm_live.js - the Queensland Motorsport "Live view" page: QM's own drawings of the turbo and the intake manifold,
 * moving with the car (in place of the old Engine page). Two tabs, so the app doesn't grow a page per picture:
 *
 *   TURBO  the turbo with its compressor wheel turning with boost and rpm, the wastegate arm swinging 0..100 %,
 *          boost against target, intake air, lambda, rpm and throttle around it
 *   PORT   the intake manifold with the six port injectors firing in order (1-5-3-6-2-4), the injector check,
 *          low and high pressure fuel
 *
 * What the car gives is shown as it is. Two things are not read from the car and are marked so: the wastegate
 * position (EST: worked out from boost against target and the throttle) and the port injection (duty, ethanol,
 * the injector check), which needs the port-injection controller's data (MHD + ReFlex): until it is there, the
 * injectors stand still and the check reads NO DATA. Demo mode shows everything moving.
 *
 *   drawLive(cv, t, d, st, G, L, o)
 *     d   the car's values (boost, boostTarget, iat, lambda, rpm, throttle, lpfp, hpfp; null = none)
 *     st  this page's state, kept by main.js between frames ({ tab: 'turbo' | 'port' })
 *     L   { W (width), bottom, offX } on the full-screen layout (as qm_exhaust.js)
 *     o   { P, pU, pDec, T, tU, demo, port } units, demo mode, the port injection data if any
 *         port = { duty (%), ethanol (%), faults: [cylinders with an open / short circuit] }
 */
const GOLD = '#f5b814', CREAM = '#f4f0e6', RED = '#e5172f', DIM = '#9ea2a9', TRACK = '#24272c', GREEN = '#3ddc84', CYAN = '#22d3ee', ORANGE = '#ff7a1a';
const PANEL = '#15171b', SK = 0.25;
const ID = 0x514e00;          // pixel image ids: +0 turbo, +1 manifold, +0x10 wheel, +0x20 wheel blurred, +0x30 arm
const ORDER = [1, 5, 3, 6, 2, 4];

let OFFX = 0;
const isNum = (v) => typeof v === 'number' && isFinite(v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fmt = (v, d) => (isNum(v) ? v.toFixed(d) : '--');

function panel(cv, x, y, w, h) {
    const k = 22;
    cv.fill([[x, y], [x + w - k, y], [x + w, y + k], [x + w, y + h], [x + k, y + h], [x, y + h - k]], PANEL);
    cv.fillRect(x, y, 96, 3, GOLD);
}
function label(cv, s, x, y, c) { return cv.text(s, x, y, 17, c || DIM, { font: 'bold', spacing: 0.3 }); }
function chip(cv, text, x, y, c) {
    const w = cv.textWidth(text, 13, { font: 'bold', spacing: 0.2 }) + 20;
    cv.quad([[x - w + 5, y], [x, y], [x - 5, y + 22], [x - w, y + 22]], c === GOLD ? [245, 184, 20, 40] : c === CYAN ? [34, 211, 238, 36] : [255, 122, 26, 40]);
    cv.text(text, x - w / 2, y + 16, 13, c, { align: 'center', font: 'bold', spacing: 0.2 });
}
/** A value card: label, the value big with its unit, a line under it; bar = 0..1 (or null) under the value. */
function card(cv, x, y, w, h, o) {
    panel(cv, x, y, w, h);
    label(cv, o.label, x + 20, y + 32);
    if (o.tag) chip(cv, o.tag, x + w - 16, y + 14, o.tagColor || GOLD);
    // from the bottom up: the line under it, the bar, the value (as big as the room between label and bar allows)
    const hasBar = o.bar != null || o.center != null, subY = y + h - 13;
    const by = subY - (o.sub ? 24 : 4) - 6, vy = hasBar ? by - 12 : subY - (o.sub ? 26 : 6);
    const vs = Math.max(34, Math.min(62, vy - (y + 40)));
    const vw = cv.text(o.value, x + 20, vy, vs, o.color || CREAM, { font: 'num' });
    if (o.unit) cv.text(o.unit, x + 26 + vw, vy, Math.min(20, vs * 0.4), DIM, { font: 'bold' });
    if (hasBar) {
        const bx = x + 20, bw = w - 40;
        cv.fillRect(bx, by, bw, 6, TRACK);
        if (o.center != null) {     // centred bar: -1..1 from the middle
            const m = bx + bw / 2, e = clamp(o.center, -1, 1) * bw / 2;
            cv.fillRect(Math.min(m, m + e), by, Math.max(2, Math.abs(e)), 6, o.barColor || GOLD);
            cv.fillRect(m - 1, by - 4, 2, 14, CREAM);
        } else if (isNum(o.bar)) cv.fillRect(bx, by, Math.max(2, clamp(o.bar, 0, 1) * bw), 6, o.barColor || GOLD);
    }
    if (o.sub) cv.text(o.sub, x + 20, subY, 15, o.subColor || DIM);
}

/* ---- the pictures (GPU: sent once by id; software: drawn) ---- */
const sent = {};
function pic(cv, id, key, a, x, y, w, h) {
    let art;
    try { art = require('./qm_live_art'); } catch (e) { return false; }
    const p = art.pic(key, a);
    if (!p) return false;
    if (typeof cv.image === 'function') {
        if (!sent[id]) { require('./kit/record').setImage(ID + id, p.w, p.h, p.d); sent[id] = true; }
        cv.image(ID + id, x, y, w, h);
        return true;
    }
    if (typeof cv.drawImage === 'function') { cv.drawImage(p.d, p.w, p.h, x, y, w, h); return true; }
    return false;
}
function artOf() { try { return require('./qm_live_art'); } catch (e) { return null; } }
/** Fit a base of bw x bh in the box: { x, y, k }. */
function fit(bw, bh, x, y, w, h) { const k = Math.min(w / bw, h / bh); return { x: x + (w - bw * k) / 2, y: y + (h - bh * k) / 2, k }; }

/** The wastegate's position worked out from what the car gives (EST): shut while boost builds to its target,
 * a little open holding it, wide open off boost (the electric wastegate opens at light load). */
function wgEstimate(d) {
    const b = d.boost, tg = d.boostTarget, th = d.throttle;
    if (!isNum(b)) return null;
    if (b < 0.12 && !(isNum(th) && th > 35)) return 70;
    if (isNum(tg) && tg - b > 0.12) return 0;
    if (isNum(tg)) return clamp(12 + (b - tg) * 160 + (isNum(th) && th < 60 ? 15 : 0), 0, 100);
    return clamp(10 + b * 4, 0, 40);
}

function tabs(cv, st, x, y) {
    const items = [['TURBO', 'turbo'], ['PORT', 'port']], bw = 112, h = 32;
    items.forEach((it, i) => {
        const on = st.tab === it[1], xx = x + i * (bw + 12);
        cv.quad([[xx + 8, y], [xx + bw + 8, y], [xx + bw, y + h], [xx, y + h]], on ? GOLD : TRACK);
        cv.text(it[0], xx + bw / 2 + 4, y + 22, 15, on ? '#111111' : CREAM, { align: 'center', font: 'bold', spacing: 0.25 });
        if (typeof cv.target === 'function') cv.target(xx + OFFX, y, bw + 8, h, () => { st.tab = it[1]; }, 'live.tab.' + it[1], 6, 8);
    });
}
/** A leader: a small tag at (tx, ty) with a line to the point (ax, ay) on the picture. */
function leader(cv, tx, ty, ax, ay, lab, val, c, right) {
    const w = Math.max(cv.textWidth(lab, 13, { font: 'bold', spacing: 0.2 }), cv.textWidth(val, 24, { font: 'num' })) + 22, h = 54;
    const x = right ? tx - w : tx;
    const ex = right ? x : x + w, ey = ty + h / 2;
    cv.line(ex, ey, ax, ay, 1.6, [c[0], c[1], c[2], 170]);
    cv.circle(ax, ay, 4, c);
    cv.fillRect(x, ty, w, h, [10, 11, 13, 230]);
    cv.fillRect(x, ty, w, 2, c);
    cv.text(lab, x + 11, ty + 20, 13, DIM, { font: 'bold', spacing: 0.2 });
    cv.text(val, x + 11, ty + 46, 24, CREAM, { font: 'num' });
}

/* ---------------- TURBO ---------------- */
function drawTurbo(cv, t, d, st, o, box, cols) {
    const art = artOf(), now = t;
    const dt = clamp(now - (st.tT || now), 0, 0.2); st.tT = now;
    // the wheel: turns with boost and rpm (a picture of it, not its real speed)
    const b = isNum(d.boost) ? Math.max(0, d.boost) : 0, rpm = isNum(d.rpm) ? d.rpm : 0;
    const rate = rpm > 400 ? 0.5 + b * 2.6 + rpm / 3500 : 0;      // turns a second
    st.wheel = ((st.wheel || 0) + rate * dt) % 1;
    const wgT = wgEstimate(d);
    st.wg = isNum(wgT) ? (isNum(st.wg) ? st.wg + (wgT - st.wg) * Math.min(1, dt * 5) : wgT) : null;
    let F = null;
    if (art) {
        const T = art.turbo, base = T.base;
        F = fit(base.w, base.h, box.x, box.y, box.w, box.h);
        const k = F.k;
        if (pic(cv, 0, 'tb', base, F.x, F.y, base.w * k, base.h * k)) {
            const W = T.wheel, fast = rate > 1.3, n = fast ? W.blur.length : W.frames.length, i = Math.floor(st.wheel * n) % n;
            pic(cv, (fast ? 0x20 : 0x10) + i, (fast ? 'twb' : 'tw') + i, (fast ? W.blur : W.frames)[i], F.x + W.x * k, F.y + W.y * k, W.w * k, W.h * k);
            const A = T.arm, ai = Math.round(clamp(isNum(st.wg) ? st.wg : 0, 0, 100) / 10);
            pic(cv, 0x30 + ai, 'ta' + ai, A.frames[ai], F.x + A.x * k, F.y + A.y * k, A.w * k, A.h * k);
        } else F = null;
    }
    const P = (k) => (F ? [F.x + art.turbo.at[k][0] * F.k, F.y + art.turbo.at[k][1] * F.k] : null);
    // leaders: boost at the compressor's outlet, intake air at its inlet, the wastegate at its arm
    if (F) {
        const pb = P('boost'), pi = P('iat'), pw = P('wg');
        leader(cv, box.x + 4, box.y + 4, pb[0], pb[1], 'BOOST', fmt(o.P(d.boost), o.pDec) + ' ' + o.pU, [245, 184, 20]);
        leader(cv, box.x + 4, box.y + box.h - 58, pi[0], pi[1], 'INTAKE AIR', fmt(o.T(d.iat), 0) + o.tU, [34, 211, 238]);
        leader(cv, box.x + box.w - 4, box.y + 4, pw[0], pw[1], 'WASTEGATE · EST', isNum(st.wg) ? Math.round(st.wg) + ' % open' : '--', [255, 122, 26], true);
    }
    // left: boost, boost against target, intake air
    const [c1, c2] = cols, gap = 12, ch = (c1.h - 2 * gap) / 3;
    const tg = d.boostTarget, diff = isNum(d.boost) && isNum(tg) ? d.boost - tg : null;
    card(cv, c1.x, c1.y, c1.w, ch, { label: 'BOOST', value: fmt(o.P(d.boost), o.pDec), unit: o.pU, color: GOLD, sub: isNum(tg) ? 'target ' + fmt(o.P(tg), o.pDec) + ' ' + o.pU : 'no target from this engine unit' });
    card(cv, c1.x, c1.y + ch + gap, c1.w, ch, { label: 'BOOST VS TARGET', value: isNum(diff) ? (diff >= 0 ? '+' : '') + fmt(o.P(diff) - o.P(0), o.pDec) : '--', unit: isNum(diff) ? o.pU : '',
        color: isNum(diff) && Math.abs(diff) > 0.15 && isNum(tg) && tg > 0.3 ? ORANGE : CREAM, center: isNum(diff) ? diff / 0.5 : null, barColor: isNum(diff) && diff < 0 ? ORANGE : GOLD,
        sub: !isNum(diff) ? '' : Math.abs(diff) <= 0.1 ? 'on target' : diff > 0 ? 'over target' : 'building to target' });
    const iatC = isNum(d.iat) && d.iat > 55 ? ORANGE : CREAM;
    card(cv, c1.x, c1.y + 2 * (ch + gap), c1.w, ch, { label: 'INTAKE AIR (IAT)', value: fmt(o.T(d.iat), 0), unit: o.tU, color: iatC, bar: isNum(d.iat) ? (d.iat + 10) / 80 : null, barColor: iatC === ORANGE ? ORANGE : CYAN, sub: isNum(d.iat) && d.iat > 55 ? 'heat soak: the tune may pull timing' : '' });
    // right: wastegate (estimated), lambda, rpm + throttle
    card(cv, c2.x, c2.y, c2.w, ch, { label: 'WASTEGATE', tag: 'EST', tagColor: ORANGE, value: isNum(st.wg) ? String(Math.round(st.wg)) : '--', unit: '% open', bar: isNum(st.wg) ? st.wg / 100 : null, barColor: ORANGE, sub: 'from boost vs target: not read from the car' });
    const lam = d.lambda, lean = isNum(lam) && lam > 0.92 && b > 0.6;
    card(cv, c2.x, c2.y + ch + gap, c2.w, ch, { label: 'LAMBDA', value: fmt(lam, 2), color: lean ? RED : CREAM, bar: isNum(lam) ? (1.2 - lam) / 0.5 : null, barColor: lean ? RED : GREEN, sub: !isNum(lam) ? '' : lean ? 'lean under boost' : lam < 0.95 ? 'rich: power fuelling' : 'stoich' });
    card(cv, c2.x, c2.y + 2 * (ch + gap), c2.w, ch, { label: 'RPM · THROTTLE', value: isNum(d.rpm) ? String(Math.round(d.rpm / 10) * 10) : '--', unit: isNum(d.throttle) ? Math.round(d.throttle) + ' %' : '', bar: isNum(d.throttle) ? d.throttle / 100 : null });
}

/* ---------------- PORT ---------------- */
function portSim(t, d) {
    // demo: port injection comes in with load (as a ReFlex map does), injector 5 shows an open circuit for a while
    const load = clamp(isNum(d.boost) ? d.boost / 1.7 : 0, 0, 1), c = (t % 24) / 24;
    const duty = Math.min(95, Math.max(0, (load - 0.35) / 0.65) * 58 * 1.18);
    return { duty, ethanol: 42 + Math.sin(t * 0.3) * 0.6, faults: c > 0.15 && c < 0.32 ? [5] : [], demo: true };
}
function drawPort(cv, t, d, st, o, box, cols) {
    const art = artOf();
    const pd = o.port || (o.demo ? portSim(t, d) : null);
    const dt = clamp(t - (st.pT || t), 0, 0.2); st.pT = t;
    const rpm = isNum(d.rpm) ? d.rpm : 0, duty = pd && isNum(pd.duty) ? pd.duty : 0, faults = (pd && pd.faults) || [];
    // the firing cycle: one turn of the order per two crank turns (a picture of it, slowed down to be seen)
    st.cyc = ((st.cyc || 0) + dt * (0.35 + rpm / 4000)) % 1;
    const fired = {};
    ORDER.forEach((cyl, kk) => {
        const len = 0.05 + duty / 100 * 0.12;
        fired[cyl] = duty > 0.5 && faults.indexOf(cyl) < 0 && ((st.cyc - kk / 6 + 1) % 1) < len;
    });
    let F = null;
    if (art) {
        const M = art.manifold, base = M.base;
        F = fit(base.w, base.h, box.x, box.y + 8, box.w, box.h - 8);
        const k = F.k, X = (x) => F.x + x * k, Y = (y) => F.y + y * k;
        if (pic(cv, 1, 'mb', base, F.x, F.y, base.w * k, base.h * k)) {
            // air in at the throttle body (brighter with boost), fuel along the rail (moving with the duty)
            const air = clamp(0.15 + (isNum(d.boost) ? Math.max(0, d.boost) : 0) * 0.45, 0, 0.85);
            const th = M.throttle;
            [[46, 0.25], [32, 0.4], [18, 0.6]].forEach(([r, f]) => cv.circle(X(th[0]), Y(th[1]), r * k * 1.6, [147, 197, 253, Math.round(120 * air * f)]));
            if (pd) {
                const pts = M.rail.map((p) => [X(p[0]), Y(p[1])]);
                st.flow = ((st.flow || 0) + dt * (0.15 + duty / 100 * 0.8)) % 1;
                let tot = 0; const seg = [];
                for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(l); tot += l; }
                const dash = 26 * k * 1.4, step = dash * 2.6;
                for (let s = (st.flow * step) % step; s < tot; s += step) {
                    let a = s, i = 0;
                    while (i < seg.length && a > seg[i]) { a -= seg[i]; i++; }
                    if (i >= seg.length) break;
                    const f = a / seg[i], p0 = pts[i], p1 = pts[i + 1], ux = (p1[0] - p0[0]) / seg[i], uy = (p1[1] - p0[1]) / seg[i];
                    const x0 = p0[0] + (p1[0] - p0[0]) * f, y0 = p0[1] + (p1[1] - p0[1]) * f;
                    cv.line(x0, y0, x0 + ux * dash * 0.45, y0 + uy * dash * 0.45, 3.2, [165, 243, 252, 200]);
                }
            }
            // the injectors: a spray into the runner while one fires, a red ring on one with a fault
            M.inj.forEach((q, i) => {
                const cyl = i + 1, tx = X(q[0]), ty = Y(q[1]), sx = X(q[2]), sy = Y(q[3]);
                if (fired[cyl]) {
                    cv.circle(tx, ty, 13 * k * 1.4, [34, 211, 238, 90]);
                    cv.circle(tx, ty, 6 * k * 1.4, [165, 243, 252, 230]);
                    const s = 1.4 * k;
                    cv.fill([[sx - 4 * s, sy - 28 * s], [sx + 4 * s, sy - 28 * s], [sx + 20 * s, sy + 28 * s], [sx - 20 * s, sy + 28 * s]], [125, 230, 250, 120]);
                    cv.fill([[sx - 2 * s, sy - 28 * s], [sx + 2 * s, sy - 28 * s], [sx + 9 * s, sy + 18 * s], [sx - 9 * s, sy + 18 * s]], [224, 251, 255, 170]);
                }
                if (faults.indexOf(cyl) >= 0) {
                    const on = Math.floor(t * 4) % 2 === 0;
                    cv.circle(tx, ty, 20 * k * 1.4, [229, 23, 47, on ? 70 : 25]);
                    cv.arc(tx, ty, 13 * k * 1.4, 17 * k * 1.4, 0, 360, [239, 68, 68, on ? 255 : 110]);
                }
                cv.text(String(cyl), tx, ty - 22 * k * 1.4, 15, fired[cyl] ? CYAN : faults.indexOf(cyl) >= 0 ? RED : DIM, { align: 'center', font: 'bold' });
            });
        } else F = null;
    }
    const status = !pd ? 'PORT DATA · NEEDS MHD + REFLEX' : faults.length ? 'INJECTOR ' + faults.join(', ') + ' FAULT' : duty > 0.5 ? 'PORT INJECTION ON' : 'READY · DI ONLY';
    chip(cv, status + (pd && pd.demo ? ' · DEMO' : ''), box.x + box.w - 6, box.y + 2, !pd ? ORANGE : faults.length ? ORANGE : duty > 0.5 ? CYAN : GOLD);
    // left: low pressure fuel, high pressure (direct injection rail), boost
    const [c1, c2] = cols, gap = 12, ch = (c1.h - 2 * gap) / 3;
    const fd = o.pU === 'bar' ? 1 : 0;
    const lpLow = isNum(d.lpfp) && d.lpfp < 4.5;
    card(cv, c1.x, c1.y, c1.w, ch, { label: 'LOW PRESSURE FUEL', value: fmt(o.P(d.lpfp), fd), unit: o.pU, color: lpLow ? ORANGE : CREAM, bar: isNum(d.lpfp) ? d.lpfp / 7 : null, barColor: lpLow ? ORANGE : CYAN, sub: lpLow ? 'low: the in-tank pump is behind' : 'in-tank pump' });
    card(cv, c1.x, c1.y + ch + gap, c1.w, ch, { label: 'HIGH PRESSURE · DI RAIL', value: fmt(o.P(d.hpfp), 0), unit: o.pU, bar: isNum(d.hpfp) ? d.hpfp / 350 : null, barColor: CYAN, sub: 'direct injection' });
    card(cv, c1.x, c1.y + 2 * (ch + gap), c1.w, ch, { label: 'BOOST', value: fmt(o.P(d.boost), o.pDec), unit: o.pU, color: GOLD, bar: isNum(d.boost) ? d.boost / 2 : null });
    // right: the injector check, port duty, ethanol
    const hk = ch * 1.35;
    panel(cv, c2.x, c2.y, c2.w, hk);
    label(cv, 'INJECTOR CHECK', c2.x + 20, c2.y + 32);
    const gw = (c2.w - 40 - 2 * 8) / 3, gh = (hk - 48 - 16 - 22) / 2;
    for (let i = 0; i < 6; i++) {
        const cyl = i + 1, gx = c2.x + 20 + (i % 3) * (gw + 8), gy = c2.y + 44 + Math.floor(i / 3) * (gh + 8);
        const bad = faults.indexOf(cyl) >= 0, on = fired[cyl];
        const col = !pd ? DIM : bad ? RED : on ? CYAN : GREEN;
        cv.fillRect(gx, gy, gw, gh, !pd ? '#1a1c20' : bad ? [229, 23, 47, 50] : on ? [34, 211, 238, 45] : '#1a1c20');
        cv.fillRect(gx, gy, gw, 2, col);
        cv.text(String(cyl), gx + 10, gy + gh / 2 + 9, 24, CREAM, { font: 'num' });
        cv.text(!pd ? '—' : bad ? 'OPEN' : on ? 'FIRE' : 'OK', gx + gw - 8, gy + gh / 2 + 6, 13, col, { align: 'right', font: 'bold' });
        if (pd && !bad && !on) {     // a tick
            const tx = gx + gw - 46, ty = gy + gh / 2;
            cv.polyline([[tx - 6, ty], [tx - 2, ty + 4], [tx + 6, ty - 5]], 2.4, GREEN);
        }
    }
    cv.text(!pd ? 'needs the port controller\'s data' : faults.length ? 'Injector ' + faults[0] + ': open circuit · check plug + wiring' : 'All six working', c2.x + 20, c2.y + hk - 12, 14, !pd ? DIM : faults.length ? RED : GREEN);
    const rh = (c2.h - hk - 2 * gap) / 2;
    card(cv, c2.x, c2.y + hk + gap, c2.w, rh, { label: 'PORT DUTY', value: pd ? String(Math.round(duty)) : '--', unit: '%', bar: pd ? duty / 100 : null, barColor: CYAN, color: pd && duty > 85 ? ORANGE : CREAM });
    card(cv, c2.x, c2.y + hk + rh + 2 * gap, c2.w, rh, { label: 'ETHANOL', value: pd && isNum(pd.ethanol) ? String(Math.round(pd.ethanol)) : '--', unit: '% E', bar: pd && isNum(pd.ethanol) ? pd.ethanol / 85 : null, barColor: GREEN });
}

function drawLive(cv, t, d, st, G, L, o) {     // t: seconds (the animations' clock)
    L = L || {};
    const W = L.W || 1600, top = G.TOP + 18, bot = (L.bottom || G.BOTTOM) - 8;
    OFFX = L.offX || 0;
    if (st.tab !== 'port') st.tab = 'turbo';
    const colW = Math.min(330, Math.round(W * 0.19)), lx = 24, cx = lx + colW + 16, cw = W - 2 * cx, rx = W - 24 - colW;
    panel(cv, cx, top, cw, bot - top);
    label(cv, st.tab === 'turbo' ? 'TURBO · LIVE VIEW' : 'PORT INJECTION · LIVE VIEW', cx + 24, top + 34);
    tabs(cv, st, cx + cw - 24 - 2 * 112 - 12 - 8, top + 12);
    const box = { x: cx + 14, y: top + 54, w: cw - 28, h: bot - top - 66 };
    const cols = [{ x: lx, y: top, w: colW, h: bot - top }, { x: rx, y: top, w: colW, h: bot - top }];
    if (st.tab === 'port') drawPort(cv, t, d, st, o, box, cols); else drawTurbo(cv, t, d, st, o, box, cols);
}

module.exports = { drawLive, wgEstimate };
