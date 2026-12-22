'use strict';
/**
 * qm_hudmenu.js - Schnimo's menu on the head-up display, worked with the steering wheel's right roller.
 *
 * Opened by the Cancel-key shortcut (Settings, Steering wheel: "Holding Cancel does" = Schnimo menu on the HUD). While it
 * is up Schnimo holds the wheel's menu button and right roller from the car (kit/runtime/wheel.js: the car's own list
 * stays shut; needs the Store's Controller gate with its wheel part), so:
 *
 *   roll       up / down the list (Settings: Roller direction, if it runs the wrong way)
 *   press      the roller: do the item (exhaust, MHD map, Max Cooling, log, lights); the result shows, then it closes
 *   MENU       the wheel's menu button: close
 *
 * It closes by itself 10 s after the last input, at once with Stop all, and always gives the wheel back to the car
 * when it closes. It opens only where the wheel can be held (the renderer says so: info.wheel): without the hold the
 * roller's press would also pick in the car's own list, so then the shortcut's line says what is missing instead.
 *
 *   const M = new HudMenu({ wheel: ctx.wheel, log, settings, items: () => [...], fire: (act) => Promise<text>, stopped });
 *   M.open() -> text for the shortcut's line; M.view() -> null or { items, sel, result, busy } (qm_cluster's HUD)
 *   drawHudMenu(cv, view)   the HUD picture (352 x 203 on iDrive 8), dark = see-through
 *
 * items: [{ label, act, on }] (on: true marks what is on now), act 'close' closes.
 */
const GOLD = [245, 184, 20, 255], CREAM = [247, 244, 236, 255], DIM = [200, 210, 221, 255], DARK = [40, 47, 58, 255], GREEN = [61, 220, 132, 255];
// the app's M stripe: blue, violet, red (as on its cards and header)
const M3 = [[47, 116, 255, 255], [122, 72, 214, 255], [255, 43, 61, 255]];
const IDLE_MS = 10000, RESULT_MS = 1600, TICK_MS = 250;

class HudMenu {
    constructor(o) {
        this.wheel = o.wheel || null; this.log = o.log; this.settings = o.settings;
        this.items = o.items; this.fire = o.fire;
        this.stopped = o.stopped || (() => false);
        this.now = o.now || (() => Date.now());
        this.isOpen = false; this.sel = 0; this.lastIn = 0; this.result = null; this.busy = false; this.closeAt = 0;
        this.prev = { menu: false, press: false }; this.timer = null; this.listening = false;
    }

    open() {
        if (this.isOpen) { this.lastIn = this.now(); return 'Schnimo menu is open on the HUD'; }
        if (!this.wheel) return 'the steering wheel can\'t be read here';
        if (this.stopped()) return null;
        if (this.wheel.available() !== true) {
            this.log.info('hud menu: not opened, the wheel can\'t be held (' + (this.wheel.available() === false ? 'no wheel part in the Controller gate' : 'the renderer doesn\'t offer it') + ')');
            return 'HUD menu needs the steering-wheel hold: Controller gate 1.3.0 or later, and a renderer that offers it';
        }
        this.isOpen = true; this.sel = 0; this.result = null; this.busy = false; this.closeAt = 0; this.lastIn = this.now();
        // (opened with the Cancel key, so the menu button and the roller are up: their next press is an edge)
        this.prev = { menu: false, press: false };
        if (!this.listening) { this.listening = true; this.wheel.onInput((e) => { try { this._input(e); } catch (err) { this.log.warn('hud menu: ' + (err && err.message)); } }); }
        this.wheel.hold(true);
        this.timer = setInterval(() => { try { this._tick(); } catch (e) { this.log.warn('hud menu: ' + (e && e.message)); } }, TICK_MS);
        if (this.timer.unref) this.timer.unref();
        this.log.info('hud menu: open');
        return 'Schnimo menu on the HUD';
    }

    close(why) {
        if (!this.isOpen) return;
        this.isOpen = false; this.busy = false; this.closeAt = 0;
        if (this.timer) { clearInterval(this.timer); this.timer = null; }
        try { this.wheel.hold(false); } catch (e) { this.log.warn('hud menu: ' + (e && e.message)); }
        this.log.info('hud menu: closed (' + (why || 'done') + ')');
    }

    list() { const L = this.items() || []; if (this.sel >= L.length) this.sel = Math.max(0, L.length - 1); return L; }

    _input(e) {
        if (!this.isOpen || !e) return;
        const t = this.now();
        // pressed edges only: the car repeats a held button's state
        const menuDown = !!e.menu && !this.prev.menu, pressDown = !!e.press && !this.prev.press;
        this.prev = { menu: !!e.menu, press: !!e.press };
        if (menuDown) { this.close('menu button'); return; }
        if (this.busy || this.closeAt) return;            // (a result showing: nothing moves under it)
        if (e.steps) {
            const L = this.list(), dir = this.settings.get('wheelRoller') === 'reverse' ? -1 : 1;
            const n = Math.max(-3, Math.min(3, e.steps)) * dir;
            this.sel = Math.max(0, Math.min(L.length - 1, this.sel + n));
            this.lastIn = t;
        }
        if (pressDown) { this.lastIn = t; this._do(); }
    }

    _do() {
        const it = this.list()[this.sel];
        if (!it) return;
        if (it.act === 'close') { this.close('closed'); return; }
        this.busy = true; this.result = it.label;
        Promise.resolve().then(() => this.fire(it.act))
            .then((r) => { this.result = r ? String(r) : it.label; })
            .catch((e) => { this.log.warn('hud menu: ' + it.act + ': ' + (e && e.message)); this.result = 'did not work'; })
            .then(() => { this.busy = false; this.closeAt = this.now() + RESULT_MS; });
    }

    _tick() {
        if (!this.isOpen) return;
        const t = this.now();
        if (this.stopped()) this.close('Stop all');
        else if (this.closeAt && t >= this.closeAt) this.close('done');
        else if (!this.busy && !this.closeAt && t - this.lastIn > IDLE_MS) this.close('no input');
    }

    view() {
        if (!this.isOpen) return null;
        return { items: this.list(), sel: this.sel, result: this.busy || this.closeAt ? this.result : null, busy: this.busy };
    }
}

/** the size that fits text in w (down to min) */
function fit(cv, s, size, w, font, min) {
    const tw = cv.textWidth(s, size, { font, spacing: 0.06 });
    return tw <= w ? size : Math.max(min || 12, Math.floor(size * w / tw));
}
/** a slanted bar (the Schnimo cut) */
function bar(cv, x, y, w, h, c) { cv.quad([[x + h * 0.3, y], [x + w + h * 0.3, y], [x + w, y + h], [x, y + h]], c); }
/** the M stripe from x on y: blue len long, then violet and red, slanted */
function stripe(cv, x, y, len, h) {
    const p = (x0, l, c) => cv.quad([[x0 + h * 0.7, y], [x0 + l + h * 0.7, y], [x0 + l, y + h], [x0, y + h]], c);
    p(x, len, M3[0]); p(x + len + 4, Math.round(len * 0.26), M3[1]); p(x + len * 1.26 + 8, Math.round(len * 0.36), M3[2]);
}

/**
 * The menu on the HUD, in the app's look: the M stripe over its title, the item picked big in the middle with the
 * accent bar beside it, the ones above and below it dim, what is on now marked "● ON" in the app's status green, the
 * place in the list top right; a result alone, big, over the M stripe. Dark pixels are see-through.
 */
function drawHudMenu(cv, v) {
    const W = cv.w, H = cv.h;
    cv.clear([0, 0, 0, 0]);
    if (!v) return;
    const cx = W / 2;
    if (v.result) {
        const t = String(v.result).toUpperCase(), z = fit(cv, t, 30, W - 32, 'bold', 14), y = H / 2 + 8;
        cv.text(v.busy ? 'BUSY' : 'DONE', cx, y - z - 10, 12, GOLD, { align: 'center', font: 'bold', spacing: 0.4 });
        cv.text(t, cx, y, z, CREAM, { align: 'center', font: 'bold', spacing: 0.06 });
        const uw = Math.min(W - 40, cv.textWidth(t, z, { font: 'bold', spacing: 0.06 })), sl = Math.round((uw - 20) / 1.62);
        stripe(cv, cx - uw / 2, y + 10, sl, 5);
        return;
    }
    const L = v.items || [], i = v.sel || 0;
    // the head: the M stripe over Schnimo MENU left, where in the list right
    stripe(cv, 12, 4, 24, 3);
    cv.text('MENU', 12, 24, 12, GOLD, { font: 'bold', spacing: 0.4 });
    cv.text((i + 1) + ' / ' + L.length, W - 12, 24, 12, DIM, { align: 'right', font: 'bold', spacing: 0.2 });
    // the one before, the one picked, the one after
    const row = (it, y, big) => {
        if (!it) return;
        const t = String(it.label).toUpperCase(), onW = it.on ? (big ? 52 : 44) : 0;
        const z = big ? fit(cv, t, 28, W - 46 - onW, 'bold', 14) : fit(cv, t, 16, W - 46 - onW, 'bold', 11);
        const x = 30;
        if (big) bar(cv, 12, y - z + 2, 6, z, GOLD);
        cv.text(t, x, y, z, big ? CREAM : DIM, { font: 'bold', spacing: 0.06 });
        // what is on now: "● ON" at the end, as the app's status chips ("● OK")
        if (it.on) {
            const fz = big ? 13 : 11, tw = cv.textWidth('ON', fz, { font: 'bold', spacing: 0.2 }), cy = y - (big ? z * 0.36 : 6);
            cv.text('ON', W - 12, y - (big ? z * 0.36 - fz * 0.36 : 0), fz, GREEN, { align: 'right', font: 'bold', spacing: 0.2 });
            cv.circle(W - 12 - tw - 9, cy, big ? 4.5 : 3.5, GREEN);
        }
    };
    row(L[i - 1], 58, false);
    row(L[i], 108, true);
    row(L[i + 1], 146, false);
    // the hint
    cv.fillRect(12, H - 34, W - 24, 1, DARK);
    cv.text('ROLL · PRESS TO DO · MENU CLOSES', cx, H - 12, 11, DIM, { align: 'center', font: 'bold', spacing: 0.2 });
}

module.exports = { HudMenu, drawHudMenu, IDLE_MS };
