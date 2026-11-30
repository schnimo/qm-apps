'use strict';
/**
 * qm_guard.js - Queensland Motorsport's safety gate for diagnostic (UDS / OBD) requests.
 *
 * Every request the app sends to a control unit goes through Diag.send. This wraps it so that only
 * reading services pass: OBD 01 02 03 06 07 09 0A, UDS 19 (read fault memory), 22 (read data by
 * identifier) and 3E (tester present). Anything else (writes, routines, resets, security access,
 * flashing, clearing faults) is refused here with an error and logged, whatever code asks for it.
 * A future feature that must write (exhaust flap) gets its own, exact, list of allowed requests.
 *
 *   require('./qm_guard').guard(diag, log)
 */
const READ = new Set([0x01, 0x02, 0x03, 0x06, 0x07, 0x09, 0x0A, 0x19, 0x22, 0x3E]);

function allowed(sid) { return READ.has(sid & 0xFF); }

function guard(diag, log) {
    if (!diag || diag._qmGuarded || typeof diag.send !== 'function') return diag;
    const send = diag.send.bind(diag);
    diag.send = (target, sid, data, opts) => {
        if (!allowed(sid)) {
            const msg = 'qm_guard: refused service 0x' + (sid & 0xFF).toString(16) + ' to 0x' + ((target | 0) & 0xFFFF).toString(16) + ' (read-only app)';
            try { log.warn(msg); } catch (e) { /* logging */ }
            return Promise.reject(new Error(msg));
        }
        return send(target, sid, data, opts);
    };
    diag._qmGuarded = true;
    return diag;
}

module.exports = { guard, allowed, READ };
