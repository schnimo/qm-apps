'use strict';
/**
 * mhd.js - what an MHD-tuned DME has set right now (the exhaust flap, the engine map), read from its memory, and the
 * tune's name. Reads only; the commands are in real_adapters.js (flap) and tune.js.
 *
 *   23 24 <address, 4 bytes> 00 01  ->  63 <value>       DME 0x12
 *
 * Some engine units refuse that (7F 23 10, seen on a B58 gen 2). There the bytes are read as MHD's own app does it, through
 * an identifier the engine unit keeps only until the ignition goes off:
 *
 *   2C 02 F3 03 14 <address> 01 <address> 01 ...  ->  6C 02 F3 03      which bytes F303 gives (nothing is written)
 *   22 F3 03                                      ->  62 F3 03 <the bytes>
 *
 * There are four, F300 to F303; MHD's app uses F300 and F302, so F303 is taken for the settings, F301 for the finder
 * (qm_mhdfind.js), each only when free or left over from this app. How this works, and the two ethanol addresses (software
 * 5D55), are from Flex Fuel by Alex Perea (alexpereap/pereaperformance-idrive7-apps, MIT).
 *
 * The addresses are for DME software 5C64 and 5D55, so its software list (22 F1 01) has to name one of the two before
 * anything is read: elsewhere the bytes would mean something else.
 *
 *   31 01 02 05 <the calibration's 8 bytes in 22 F1 01>  ->  71 01 02 05 ...   its info text, the tune's name in the
 *                                                                              last 64 bytes
 *   'b58o1 v2.4 stg1 91_95 - 93 100 - 91 60 - 91 80-1'   an MHD multi-map: the fuel of map 1, then fuel and power in %
 *                                                         of maps 2 to 4
 *   anything else is the name of a single map or of a custom tune's file
 */
const DME = 0x12;
const ADDRESS = { flap: 0xB00060E5, map: 0xB00060FD };
const ETHANOL = { active: 0xB00060C2, sensor: 0xB00060D2 };      // %: what the tune runs on, what the flex fuel sensor says
const HIGHEST = { flap: 2, map: 3, active: 100, sensor: 100 };  // flap 0 OEM, 1 open, 2 closed; map 0..3 = map 1..4
const BLOCK = { from: 0xB00060C0, len: 0x40 };                 // where all four lie
const ETHANOL_ROM = '0800005D55';
const NO_23 = [0x10, 0x11, 0x12, 0x31, 0x33, 0x7E, 0x7F];        // refusals of 23 that stay: read through an identifier
const SLOT = 0xF303, SLOT_FIND = 0xF301;
const MAX_DEFINES = 20, HOUR = 3600000, DEFINE_WAIT = 30000;     // (someone else redefining it must not end in a fight)
const ROM_IDS = ['0800005C64', '0800005D55'];   // class 08 (program) + software id
const TIMEOUT_MS = 1500;
const LIST_AT = 20, ENTRY = 8, CALIBRATION = 0x0D;      // 22 F1 01: 8-byte entries (class, id, version) from byte 20
const NAME_LEN = 64;
const NOT_NOW = [0x21, 0x22];                   // busy, conditions not correct
const FUEL = { 91: '91 oct / 95 RON', 93: '93 oct / 98 RON', 95: '95 oct / 102 RON', a91: 'ACN 91 / C 94' };

const be32 = (a) => [a >>> 24, (a >>> 16) & 0xFF, (a >>> 8) & 0xFF, a & 0xFF];
const mono = () => { const t = process.hrtime(); return t[0] * 1e3 + t[1] / 1e6; };
const fuel = (s) => FUEL[s.split('_')[0]] || s;

/** the tune's name -> { maps: [{ fuel, power }] } (MHD multi-map), { name } or null (no name in it) */
function parseTune(text) {
    const name = text.replace(/\0[^]*$/, '').trim();
    if (name.length < 3 || /[^\x20-\x7e]|^#|___/.test(name)) return null;      // BMW's own info text, or none
    const parts = name.split(' - '), others = parts.slice(1).map((p) => /^(\S+) (\d{1,3})(-\d+)?$/.exec(p));
    if (parts.length === 4 && others.every(Boolean)) {
        return { maps: [{ fuel: fuel(parts[0].split(' ').pop()), power: 100 }].concat(others.map((m) => ({ fuel: fuel(m[1]), power: Number(m[2]) }))) };
    }
    return { name: name.replace(/\.bin$/i, '') };
}

class MhdMemory {
    constructor(link) {
        this.link = link;
        // these reads come round all the time: not each one to the log (it is written to flash, and the QR log holds little)
        if (link.diag) link.diag.hush = (sid, d) => sid === 0x23 || (sid === 0x22 && d[0] === 0xF3);
        this._queue = Promise.resolve();
        this.forget();
    }

    /** the DME may have been flashed since: everything about its software is asked again */
    forget() {
        this.known = null;                      // the DME runs one of ROM_IDS; null: it has not said yet
        this.calibration = null;                // its entry in the software list
        this.info = undefined;                  // what tune() gives
        this.flex = false;                      // software whose ethanol addresses are known
        this.single = false; this.quietBlocks = 0;      // the settings' block refused: one byte at a time
        this.dyn = false;                       // memory reads (23) refused: through an identifier
        this.ready = false;                     // F303 is defined
        this.waitUntil = 0;
        this.romAt = 0;                         // no answer to that: not asked before then
        this.recent = null;                     // { at, v }: the last F303 reply, all its values at once
    }

    /** The tune's name as parseTune() gives it, asked once; undefined: the DME has not said yet. */
    tune() {
        const p = this._queue.then(() => this._tune()).catch((e) => {
            if (this.link.log) this.link.log.warn('MHD tune name: ' + String(e && e.message || e));
        }).then(() => this.info);
        this._queue = p;
        return p;
    }

    async _tune() {
        if (this.info !== undefined || !this.link.available || !(await this._knownRom())) return;
        if (!this.calibration) { this.info = null; return; }
        const r = await this.link.diag.physical(DME, 0x31, [0x01, 0x02, 0x05].concat(this.calibration), TIMEOUT_MS,
            (u) => (u[0] === 0x71 && u[1] === 0x01 && u[2] === 0x02 && u[3] === 0x05) || (u[0] === 0x7F && u[1] === 0x31));
        if (!r || (r[0] === 0x7F && NOT_NOW.indexOf(r[2]) >= 0)) return;
        this.info = r[0] === 0x71 && r.length > NAME_LEN ? parseTune(Buffer.from(r.slice(-NAME_LEN)).toString('latin1')) : null;
        // (never the name itself: a custom file's can hold its owner's name or VIN, and logs get posted)
        if (this.link.log) this.link.log.info('MHD tune: ' + (!this.info ? 'no name' : this.info.maps ? 'multi-map' : 'a name'));
    }

    /** 'flap' | 'map' | 'active' | 'sensor' (ethanol, %) -> its value, or null (no answer, refused, other software, a value out of range). */
    read(name) {
        // one at a time: a 63 reply does not say which address it is for
        const p = this._queue.then(() => this._read(name)).catch((e) => {
            this.link.log && this.link.log.warn('MHD ' + name + ' read: ' + String(e && e.message || e));
            return null;
        });
        this._queue = p;
        return p;
    }

    async _read(name) {
        if (!this.link.available || !(await this._knownRom())) return null;
        const a = ADDRESS[name] || (this.flex ? ETHANOL[name] : null);
        if (!a) return null;
        if (!this.dyn && !this.single) {
            const v = await this._block();
            if (v !== false) return v && v[name] <= HIGHEST[name] ? v[name] : null;
        }
        if (!this.dyn) {
            const r = await this.link.diag.physical(DME, 0x23, [0x24].concat(be32(a), [0x00, 0x01]),
                TIMEOUT_MS, (u) => (u[0] === 0x63 && u.length === 2) || (u[0] === 0x7F && u[1] === 0x23));
            if (r && r[0] === 0x63) return r[1] <= HIGHEST[name] ? r[1] : null;
            if (!r || !this.refused(r[2])) return null;
        }
        const v = await this._settings();
        return v && v[name] !== undefined && v[name] <= HIGHEST[name] ? v[name] : null;
    }

    /** All the settings with one 23 (they lie within BLOCK): { flap, map, active, sensor }, null (no answer) or false (refused: one by one). */
    async _block() {
        const now = mono();
        if (this.recent && now - this.recent.at < 100) return this.recent.v;
        const r = await this.link.diag.physical(DME, 0x23, [0x24].concat(be32(BLOCK.from), [0x00, BLOCK.len]), TIMEOUT_MS,
            (u) => (u[0] === 0x63 && u.length === BLOCK.len + 1) || (u[0] === 0x7F && u[1] === 0x23));
        if (!r) { if (++this.quietBlocks >= 3) this.single = true; return null; }
        if (r[0] === 0x7F) { if (r[2] === 0x21 || r[2] === 0x22) return null; this.single = true; return false; }
        this.quietBlocks = 0;
        const v = {}, all = Object.assign({}, ADDRESS, ETHANOL);
        Object.keys(all).forEach((n) => { v[n] = r[1 + all[n] - BLOCK.from]; });
        this.recent = { at: mono(), v };
        return v;
    }

    /** A refusal of 23: true when it stays, and from then on the identifiers are used. */
    refused(nrc) {
        if (!this.dyn && NO_23.indexOf(nrc) >= 0) {
            this.dyn = true;
            if (this.link.log) this.link.log.info('MHD: memory reads refused (' + nrc.toString(16) + '), reading through identifier F303');
        }
        return this.dyn;
    }

    /** All the settings in one go through F303: { flap, map, active, sensor } or null. */
    async _settings() {
        const now = mono();
        if (this.recent && now - this.recent.at < 100) return this.recent.v;       // (flap and ethanol right after the map: one request)
        if (now < this.waitUntil) return null;
        const names = ['flap', 'map'].concat(this.flex ? ['active', 'sensor'] : []);
        for (let tries = 0; tries < 2; tries++) {
            if (!this.ready && !(await this._define(names))) { this.waitUntil = mono() + DEFINE_WAIT; return null; }
            const r = await this.ask(SLOT);
            if (Array.isArray(r) && r.length === names.length) {
                const v = {};
                names.forEach((n, i) => { v[n] = r[i]; });
                this.recent = { at: mono(), v };
                return v;
            }
            if (r === null) return null;                // no answer: the definition may still be there
            this.ready = false;                         // forgotten (the ignition was off), or somebody else's now
        }
        return null;
    }

    async _define(names) {
        const t = mono(), log = this.link.log;
        this.defs = (this.defs || []).filter((x) => t - x < HOUR);
        if (this.defs.length >= MAX_DEFINES) return false;
        const held = await this.ask(SLOT);
        if (held === null) return false;
        // (as many bytes as asked for, with the flap and the map in range: this app's own from before a restart; else another app's)
        if (Array.isArray(held)) {
            if (held.length === names.length && held[0] <= HIGHEST.flap && held[1] <= HIGHEST.map) { this.ready = true; return true; }
            if (log && !this.told) { this.told = true; log.info('MHD: identifier F303 is in use by another app (' + held.length + ' bytes)'); }
            return false;
        }
        this.defs.push(t);
        const nrc = await this.define(SLOT, names.map((n) => [ADDRESS[n] || ETHANOL[n], 1]));
        this.ready = nrc === 0;
        if (log) log.info('MHD: identifier F303 ' + (this.ready ? 'set for ' + names.join(', ') : 'refused (' + (nrc === null ? 'no answer' : nrc.toString(16)) + ')'));
        return this.ready;
    }

    /** What an identifier gives: its bytes, false (not defined) or null (no answer). */
    async ask(slot, timeout) {
        const hi = slot >> 8, lo = slot & 0xFF;
        for (let i = 0; i < 2; i++) {
            const r = await this.link.diag.physical(DME, 0x22, [hi, lo], timeout || TIMEOUT_MS,
                (u) => (u[0] === 0x62 && u[1] === hi && u[2] === lo) || (u[0] === 0x7F && u[1] === 0x22));
            if (!r) return null;
            if (r[0] === 0x62) return Array.prototype.slice.call(r, 3);
            if (NOT_NOW.indexOf(r[2]) >= 0) return null;
            // (a refusal doesn't say which 22 it is for: only the second one in a row counts)
        }
        return false;
    }

    /** Says which bytes an identifier gives: [[address, length], ...]. 0: done, the refusal's code, or null (no answer). */
    async define(slot, parts) {
        const hi = slot >> 8, lo = slot & 0xFF, d = parts.reduce((p, q) => p.concat(be32(q[0]), [q[1]]), [0x02, hi, lo, 0x14]);
        const r = await this.link.diag.physical(DME, 0x2C, d, TIMEOUT_MS,
            (u) => (u[0] === 0x6C && u[1] === 0x02) || (u[0] === 0x7F && u[1] === 0x2C));
        return !r ? null : r[0] === 0x6C ? 0 : r[2];
    }

    /** Empties an identifier of this app's (a second definition would be added to the first). */
    clear(slot) {
        return this.link.diag.physical(DME, 0x2C, [0x03, slot >> 8, slot & 0xFF], TIMEOUT_MS,
            (u) => (u[0] === 0x6C && u[1] === 0x03) || (u[0] === 0x7F && u[1] === 0x2C));
    }

    async _knownRom() {
        // (no answer: not asked again by the next three reads right after, with every other reading behind them)
        if (this.known === null && mono() >= this.romAt) {
            // (a refusal is not taken: it does not say which 22 it is for, and others are asked at the same time)
            const r = await this.link.diag.physical(DME, 0x22, [0xF1, 0x01], TIMEOUT_MS,
                (u) => u[0] === 0x62 && u[1] === 0xF1 && u[2] === 0x01);
            if (r) {
                const list = Buffer.from(r).toString('hex').toUpperCase();
                this.known = ROM_IDS.some((id) => list.indexOf(id) >= 0);
                this.flex = list.indexOf(ETHANOL_ROM) >= 0;
                for (let i = LIST_AT; i + ENTRY <= r.length; i += ENTRY) if (r[i] === CALIBRATION) this.calibration = Array.prototype.slice.call(r, i, i + ENTRY);
                if (this.known && this.link.log) this.link.log.info('MHD: engine software ' + (this.flex ? '5D55, ethanol known' : '5C64, ethanol not known'));
                if (!this.known && this.link.log) this.link.log.info('MHD: other DME software than 5C64 / 5D55, its settings are not read');
            } else this.romAt = mono() + 8000;
        }
        return this.known;
    }
}

/** The link's one reader, shared by the flap and the map so their reads never overlap. */
function mhdMemory(link) {
    if (!link.mhdMemory) link.mhdMemory = new MhdMemory(link);
    return link.mhdMemory;
}

module.exports = { mhdMemory, parseTune, SLOT_FIND };
