'use strict';
/**
 * qm_mglass.js - the M Sport look's panel: deep-blue glass (lit at the top, near black at the foot), a soft blue
 * top line, a faint outline and a short blue accent bar, in the QM cut-corner shape (top right, bottom left) so
 * every page keeps its layout. Each page's panel() calls glass() first: false while QM Gold is the look.
 */
const S = require('./qm_mstyle');
const Motion = require('./qm_motion');
const TOP = [21, 36, 70], FOOT = [7, 11, 22];

function glass(cv, x, y, w, h, k, acc) {
    if (!S.on()) return false;
    rects.push({ cv, x, y, w, h }); if (rects.length > 64) rects.shift();
    k = k == null ? 22 : k;
    if (k <= 0) k = 0.001;
    const L = (yy) => (yy > y + h - k ? x + (yy - (y + h - k)) : x);
    const R = (yy) => (yy < y + k ? x + w - k + (yy - y) : x + w);
    const pts = [[x, y], [x + w - k, y], [x + w, y + k], [x + w, y + h], [x + k, y + h], [x, y + h - k]];
    cv.fill(pts, FOOT.concat(240));
    // the gradient as slices between the edges (breaks at the corners, so the slices follow the cut)
    const ys = [];
    const N = Math.max(12, Math.min(64, Math.round(h / 5)));     // fine steps: no visible bands
    for (let i = 0; i <= N; i++) ys.push(y + (h * i) / N);
    ys.push(y + k, y + h - k); ys.sort((a, b) => a - b);
    for (let i = 0; i < ys.length - 1; i++) {
        const ya = Math.floor(ys[i]), yb = Math.min(y + h, Math.ceil(ys[i + 1]) + 1);
        if (yb <= ya) continue;
        const t = Math.pow(1 - ((ya + yb) / 2 - y) / h, 1.6);
        const c = [0, 1, 2].map((j) => Math.round(FOOT[j] + (TOP[j] - FOOT[j]) * t)).concat(255);
        cv.quad([[L(ya), ya], [R(ya), ya], [R(yb), yb], [L(yb), yb]], c);
    }
    cv.stroke(pts.concat([pts[0]]), 1.2, [120, 165, 235, 34]);
    cv.stroke([[x + 1, y + 1], [x + w - k, y + 1]], 1.5, [150, 195, 255, 60]);
    if (acc !== false) {
        // the M stripe at the top left: blue, violet, red, slanted pieces (a given acc: one bar in that colour)
        const seg = (x0, len, c) => cv.quad([[x0 + 2, y], [x0 + len + 2, y], [x0 + len, y + 3], [x0, y + 3]], c);
        if (acc) seg(x + 10, 60, acc);
        else { seg(x + 10, 40, [47, 116, 255, 255]); seg(x + 54, 10, [122, 72, 214, 255]); seg(x + 68, 14, [255, 43, 61, 255]); }
    }
    return true;
}

/* ---- pictures on glass: QM's drawings are pre-mixed over the old flat panel (#15171b) and draw opaque; on the
 * glass their background is moved, row by row, to the glass colour behind it, so they sit on the panel with no box. ---- */
const rects = [];               // the glass panels drawn lately (newest last): the canvas and the rect in its own units
const BG = [21, 23, 27];
function under(cv, cx, cy) { for (let i = rects.length - 1; i >= 0; i--) { const r = rects[i]; if (r.cv === cv && cx >= r.x && cx < r.x + r.w && cy >= r.y && cy < r.y + r.h) return r; } return null; }
function glassAt(r, yy) {
    const t = Math.pow(Math.max(0, Math.min(1, 1 - (yy - r.y) / r.h)), 1.6);
    return [0, 1, 2].map((j) => FOOT[j] + (TOP[j] - FOOT[j]) * t);
}
/** src RGBA (w x h) drawn at y, dh tall over panel r -> a copy with the background re-keyed to the glass. */
function rekey(src, w, h, y, dh, r) {
    const out = new Uint8Array(src.length);
    for (let row = 0; row < h; row++) {
        const g = glassAt(r, y + (row + 0.5) * dh / h), sh = [g[0] - BG[0], g[1] - BG[1], g[2] - BG[2]];
        for (let i = row * w * 4, e = i + w * 4; i < e; i += 4) {
            const d = Math.max(Math.abs(src[i] - BG[0]), Math.abs(src[i + 1] - BG[1]), Math.abs(src[i + 2] - BG[2]));
            const k = d <= 4 ? 1 : d >= 26 ? 0 : 1 - (d - 4) / 22;
            out[i] = Math.max(0, Math.min(255, Math.round(src[i] + sh[0] * k)));
            out[i + 1] = Math.max(0, Math.min(255, Math.round(src[i + 1] + sh[1] * k)));
            out[i + 2] = Math.max(0, Math.min(255, Math.round(src[i + 2] + sh[2] * k)));
            out[i + 3] = src[i + 3];
        }
    }
    return out;
}
let imgInstalled = false;
function installImages(R, C) {
    if (imgInstalled) return;
    imgInstalled = true;
    // GPU: pictures by id. Keep each id's own pixels; re-send it re-keyed for where it is drawn (only when that changes)
    const SRC = new Map(), KEYED = new Map(), origSet = R.setImage;
    R.setImage = function (id, w, h, data) { SRC.set(id, { w, h, data }); KEYED.delete(id); return origSet.call(this, id, w, h, data); };
    const P = R.Recorder && R.Recorder.prototype;
    if (P && typeof P.image === 'function') {
        const oi = P.image;
        P.image = function (id, x, y, w, h) {
            // a page fading in (qm_motion.js): a picture can't fade (it draws opaque), so it waits until the page is in
            if (Motion.fadeNow(this) < 1) return this;
            const src = SRC.get(id);
            if (src) {
                const r = S.on() ? under(this, x + w / 2, y + h / 2) : null, key = r ? [r.y, r.h, Math.round(y), Math.round(h)].join() : '';
                if ((KEYED.get(id) || '') !== key) {
                    origSet(id, src.w, src.h, r ? rekey(src.data, src.w, src.h, y, h, r) : src.data);
                    if (key) KEYED.set(id, key); else KEYED.delete(id);
                }
            }
            return oi.call(this, id, x, y, w, h);
        };
    }
    // software canvases: the pixels come with the call
    const memo = new WeakMap();
    // (only where the glass was drawn on the same canvas: a replay of recorded frames onto another canvas is left alone)
    [C.Canvas && C.Canvas.prototype, C.ScaledCanvas && C.ScaledCanvas.prototype].forEach((Q) => {
        if (!Q || typeof Q.drawImage !== 'function') return;
        const od = Q.drawImage;
        Q.drawImage = function (src, sw, sh, x, y, w, h) {
            if (Motion.fadeNow(this) < 1) return this;     // (a page fading in: as above)
            const r = S.on() && src && src.length === sw * sh * 4 ? under(this, x + w / 2, y + h / 2) : null;
            if (r) {
                const key = [r.y, r.h, Math.round(y), Math.round(h)].join(), m = memo.get(src);
                let d = m && m.key === key ? m.d : null;
                if (!d) { d = rekey(src, sw, sh, y, h, r); memo.set(src, { key, d }); }
                return od.call(this, d, sw, sh, x, y, w, h);
            }
            return od.call(this, src, sw, sh, x, y, w, h);
        };
    });
}
/** The page's frame (M Sport): a blue line down its left margin, a red one down its right, as the Dash. */
function frame(cv, W, top, bot) { frameX(cv, 11, W - 11, top, bot); }
/** The same frame at given x (the kit's pages: either side of the centred page). */
function frameX(cv, xl, xr, top, bot) {
    if (!S.on()) return;
    [[xl, [47, 116, 255]], [xr, [255, 43, 61]]].forEach(([x, c]) => {
        cv.quad([[x - 4, top + 24], [x + 4, top + 24], [x + 4, bot - 10], [x - 4, bot - 10]], c.concat(34));
        cv.quad([[x - 1.25, top + 24], [x + 1.25, top + 24], [x + 1.25, bot - 10], [x - 1.25, bot - 10]], c.concat(230));
    });
}
module.exports = { glass, installImages, rekey, frame, frameX };
