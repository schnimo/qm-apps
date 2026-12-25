'use strict';
/**
 * qm_guard.js - Schnimo's safety gate for diagnostic (UDS / OBD) requests.
 *
 * Every request the app sends to a control unit goes through Diag.send. This wraps it so that only
 * reading services pass: OBD 01 02 03 06 07 09 0A, UDS 19 (read fault memory), 22 (read data by
 * identifier) and 3E (tester present). Anything else (writes, routines, resets, security access,
 * flashing, clearing faults) is refused here with an error and logged, whatever code asks for it.
 * The exhaust & tune page's link (controller.js) gets guard(diag, log, WRITES): on top of the reading
 * services exactly these writes to the engine unit (0x12, a V8's 0x13) pass, and nothing else:
 *   2F 60FD 03 hh ll / 2F 60FD 00   BMW's exhaust flap job (MG1 / DME8): drive / hand back
 *   2F 611E 03 hh ll / 2F 611E 00   the controlled flap (V8 DME8FF)
 *   2F 01 00..03                    MHD map 1-4
 *   2F 02 00..02                    MHD flap: OEM / open / closed
 *   2F 03 00..01                    MHD Max Cooling off / on
 * and, reads only, to 0x12:
 *   23 24 <address> <length>        memory inside AREA: MHD's own settings (mhd.js) and what lies around them (qm_mhdfind.js)
 *   2C 02 F3 01|03 14 (<address> <length>)..., 2C 03 F3 01|03   which bytes inside AREA the identifiers F301 / F303 give,
 *                                   where 23 is refused (mhd.js); kept by the engine unit only until the ignition is off
 *   31 01 02 05 <8 bytes>           the calibration's info text (the tune's name, mhd.js)
 * (No memory writes, other routines, coding, resets or BM3 memory patches.)
 *
 *   require('./qm_guard').guard(diag, log [, WRITES])
 */
const READ = new Set([0x01, 0x02, 0x03, 0x06, 0x07, 0x09, 0x0A, 0x19, 0x22, 0x3E]);

/** The exhaust & tune writes, exactly (target, sid, data bytes). */
const AREA = { from: 0xB0005F00, to: 0xB0006300 };       // (to: not included)
function WRITES(target, sid, data) {
    const t = (target | 0) & 0xFFFF, d = Array.prototype.slice.call(data || []);
    if (t === 0x12 && (sid & 0xFF) === 0x23) {
        const at = ((d[1] << 24) | (d[2] << 16) | (d[3] << 8) | d[4]) >>> 0, n = (d[5] << 8) | d[6];
        return d.length === 7 && d[0] === 0x24 && n >= 1 && n <= 0x100 && at >= AREA.from && at + n <= AREA.to;
    }
    if (t === 0x12 && (sid & 0xFF) === 0x2C) {
        if (d[1] !== 0xF3 || (d[2] !== 0x01 && d[2] !== 0x03)) return false;
        if (d[0] === 0x03) return d.length === 3;
        if (d[0] !== 0x02 || d[3] !== 0x14 || d.length < 9 || (d.length - 4) % 5) return false;
        for (let i = 4; i < d.length; i += 5) {
            const at = ((d[i] << 24) | (d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3]) >>> 0, n = d[i + 4];
            if (!(n >= 1 && n <= 0x40 && at >= AREA.from && at + n <= AREA.to)) return false;
        }
        return true;
    }
    if (t === 0x12 && (sid & 0xFF) === 0x31) return d.length === 11 && d[0] === 0x01 && d[1] === 0x02 && d[2] === 0x05;
    if ((t !== 0x12 && t !== 0x13) || (sid & 0xFF) !== 0x2F) return false;
    const is = (a, b) => d.length === b && d[0] === a[0] && d[1] === a[1];
    if (is([0x60, 0xFD], 5) && d[2] === 0x03) return true;
    if (is([0x60, 0xFD], 3) && d[2] === 0x00) return true;
    if (is([0x61, 0x1E], 5) && d[2] === 0x03) return true;
    if (is([0x61, 0x1E], 3) && d[2] === 0x00) return true;
    if (d.length === 2 && d[0] === 0x01 && d[1] <= 0x03) return true;
    if (d.length === 2 && d[0] === 0x02 && d[1] <= 0x02) return true;
    if (d.length === 2 && d[0] === 0x03 && d[1] <= 0x01) return true;
    return false;
}

function allowed(sid) { return READ.has(sid & 0xFF); }

function guard(diag, log, writes) {
    if (!diag || diag._qmGuarded || typeof diag.send !== 'function') return diag;
    const send = diag.send.bind(diag);
    diag.send = (target, sid, data, opts) => {
        if (!allowed(sid) && !(writes && writes(target, sid, data))) {
            const msg = 'qm_guard: refused service 0x' + (sid & 0xFF).toString(16) + ' to 0x' + ((target | 0) & 0xFFFF).toString(16) + ' (not on the allowed list)';
            try { log.warn(msg); } catch (e) { /* logging */ }
            return Promise.reject(new Error(msg));
        }
        return send(target, sid, data, opts);
    };
    diag._qmGuarded = true;
    return diag;
}

module.exports = { guard, allowed, READ, WRITES };
