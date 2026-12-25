'use strict';
/**
 * qm_pics.js - the big pictures (the turbo, the manifold, the exhaust tips) made ready out of the screen's way.
 *
 * Each one is unpacked, cleaned and fitted to the glass panel it sits on pixel by pixel: up to a second's work for the
 * head unit. Done when a page was first opened, it stopped everything (cluster and HUD too) for that long. Here it is
 * done a few milliseconds at a time between the frames, and the finished picture is kept in the app's data folder, so
 * from then on it is only read back, by the system's own threads, in a moment.
 *
 *   start({ dir, version, log })   where to keep them (no dir: they are made each time)
 *   get(key, job)      the finished pixels (RGBA), given out once, or null: not ready, ask again with the next frame
 *   ahead(key, job)    have it ready in the data folder, whenever there is nothing better to do
 *     key    says everything the pixels depend on (the app's version is in the folder's name)
 *     job    { size, load(cb), make(got) }: load has the system's threads do what they can (unpacking) and calls
 *            cb(err, got); make(got) is a generator that works in small steps and returns the pixels, `size` bytes
 *   source(require, module, f)   data(name) -> [palette, indices] of a picture in the data file f (qm_live_pics.js ...),
 *                      which is in memory only while there is work (megabytes of text, and once every picture is in the
 *                      data folder it isn't needed at all); called with the asking module's own require and module
 *   steps(gen, done)   anything else done the same way, at once and in small steps: the generator run to its end, then
 *                      done(err)
 *   indexed(a, data)   a job for the picture a { w, h, k: its name } of such a file
 *   inflate(a, data, cb), unpack(a, idx, data)   its parts, for a job that does more with it
 *   atRest(fn)         fn() each time all the work is done (let go what was only needed for it)
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const WANTED = [12, 12], QUIET = [4, 100];      // [ms of work, ms off]: while a page waits for one; else
const MAX_FILES = 160;
const mono = () => { const t = process.hrtime(); return t[0] * 1e3 + t[1] / 1e6; };

let dir = null, log = null, have = null, timer = null, due = 0, seq = 0, rested = true, made = 0, spent = 0;
const E = new Map();           // key -> { key, job, seq, asked, state: look | wait | load | make | ready | bad, gen, px, at }
const rest = [], tasks = [];
const nameOf = (key) => crypto.createHash('sha1').update(key).digest('hex').slice(0, 24) + '.pic';
const wanted = (e, now) => e.asked > 0 && now - e.asked < 1500;

function start(o) {
    log = o.log || null;
    if (!o.dir) return;
    const at = path.join(o.dir, 'pics-' + String(o.version || 0).replace(/[^\w.-]/g, '_'));
    fs.mkdir(at, (e) => {
        if (e && e.code !== 'EEXIST') { have = new Set(); if (log) log.info('pictures: not kept (' + e.code + ')'); kick(); return; }
        fs.readdir(at, (e2, names) => {
            have = new Set((names || []).filter((n) => /\.pic$/.test(n)));
            dir = at;
            if (have.size > MAX_FILES) { have.forEach((n) => fs.unlink(path.join(at, n), () => {})); have.clear(); }
            E.forEach((x) => { if (x.state === 'look') look(x); });
            kick();
        });
    });
    // an earlier version's pictures: removed a while after the start
    const t = setTimeout(() => {
        fs.readdir(o.dir, (e, names) => (names || []).filter((n) => /^pics-/.test(n) && path.join(o.dir, n) !== at).forEach((n) => {
            const d = path.join(o.dir, n);
            fs.readdir(d, (e2, l) => { let k = (l || []).length; const end = () => fs.rmdir(d, () => {}); if (!k) end(); else l.forEach((f) => fs.unlink(path.join(d, f), () => { if (--k === 0) end(); })); });
        }));
    }, 60000);
    if (t.unref) t.unref();
}

function get(key, job) {
    let e = E.get(key);
    if (e && e.state === 'ready') { E.delete(key); return e.px; }
    if (!e) { e = { key, job, seq: ++seq, asked: 0, state: 'look', gen: null, px: null, at: 0 }; E.set(key, e); e.asked = mono(); look(e); }
    e.asked = mono();
    soon(WANTED[1]);
    return null;
}
function ahead(key, job) {
    if (E.has(key) || (have && have.has(nameOf(key)))) return;
    E.set(key, { key, job, seq: ++seq, asked: 0, state: have ? 'wait' : 'look', gen: null, px: null, at: 0 });
    kick();
}

/** On the disk already? Read it (only for a page that waits: one made ahead is done); else it is to be made. */
function look(e) {
    if (!have) { e.state = 'look'; return; }            // (the folder isn't known yet: start() comes back to it)
    const n = nameOf(e.key);
    if (!have.has(n)) { e.state = 'wait'; return; }
    if (!e.asked) { E.delete(e.key); return; }
    e.state = 'read';
    const bad = () => { have.delete(n); if (E.get(e.key) === e) { e.state = 'wait'; kick(); } };
    fs.readFile(path.join(dir, n), (err, b) => {
        if (err || b.length < 8) return bad();
        const k = b.readUInt32LE(0);
        if (b.length < 4 + k || b.toString('utf8', 4, 4 + k) !== e.key) return bad();
        zlib.inflate(b.slice(4 + k), { chunkSize: e.job.size + 64 }, (e2, px) => {
            if (e2 || px.length !== e.job.size) return bad();
            ready(e, px);
        });
    });
}
function ready(e, px) {
    if (E.get(e.key) !== e) return;
    if (!e.asked) { E.delete(e.key); return; }
    e.px = px; e.state = 'ready'; e.gen = null; e.at = mono();
    soon(WANTED[1]);
}
function keep(key, px) {
    if (!dir) return;
    const n = nameOf(key), k = Buffer.from(key, 'utf8'), head = Buffer.allocUnsafe(4 + k.length);
    head.writeUInt32LE(k.length, 0); k.copy(head, 4);
    zlib.deflate(Buffer.from(px.buffer, px.byteOffset, px.length), { level: 1, chunkSize: Math.max(16384, Math.min(262144, px.length >> 1)) }, (e, z) => {
        if (e) return;
        const f = path.join(dir, n), tmp = f + '.' + process.pid + '.tmp';
        fs.writeFile(tmp, Buffer.concat([head, z]), (e2) => {
            if (e2) { fs.unlink(tmp, () => {}); return; }      // (a full or read-only disk: made again next time)
            fs.rename(tmp, f, (e3) => { if (!e3) have.add(n); });
        });
    });
}

/** run() in ms at the latest (one timer: a later one already set gives way). */
function soon(ms) {
    const at = mono() + ms;
    if (timer !== null) { if (due <= at) return; clearTimeout(timer); }
    due = at; timer = setTimeout(run, ms);
    if (timer.unref) timer.unref();
}
const kick = () => soon(0);
function steps(gen, done) { tasks.push({ gen, done }); soon(0); }
/** One step of the oldest task; true while there are any. */
function task() {
    const k = tasks[0];
    let end = false, err = null;
    try { end = k.gen.next().done; } catch (e) { end = true; err = e; }
    if (end) { tasks.shift(); try { k.done(err); } catch (e) { if (log) log.warn('steps: ' + (e && e.stack || e)); } }
}
/** What to work on: what a page on screen waits for, in the order it was asked for; else what was begun; else the next. */
function pick(now) {
    let a = null, b = null, c = null, busy = false;
    E.forEach((e) => {
        if (e.state === 'load' || e.state === 'read' || e.state === 'look') { busy = true; return; }
        if (e.state !== 'wait' && e.state !== 'make') return;
        if (wanted(e, now)) { if (!a || e.seq < a.seq) a = e; } else if (e.state === 'make') { if (!b) b = e; } else if (!c || e.seq < c.seq) c = e;
    });
    return { e: a || b || (busy ? null : c), hurry: !!a, busy };
}
function run() {
    timer = null;
    const t0 = mono();
    while (tasks.length && mono() - t0 < WANTED[0]) task();
    if (tasks.length) { soon(WANTED[1]); return; }
    let q = pick(t0), more = !!q.e;
    const lim = q.hurry ? WANTED : QUIET;
    while (q.e && mono() - t0 < lim[0]) {
        const e = q.e;
        if (e.state === 'wait') {
            e.state = 'load';
            const done = (err, got) => {
                if (E.get(e.key) !== e) return;
                if (err) return fail(e, err);
                try { e.gen = e.job.make(got); e.state = 'make'; } catch (x) { return fail(e, x); }
                kick();
            };
            try { e.job.load(done); } catch (x) { fail(e, x); }
        } else {
            try {
                let s;
                do s = e.gen.next(); while (!s.done && mono() - t0 < lim[0]);
                if (s.done) {
                    const px = s.value;
                    if (!px || px.length !== e.job.size) fail(e, new Error('no pixels'));
                    else { made++; keep(e.key, px); ready(e, px); }
                }
            } catch (x) { fail(e, x); }
        }
        q = pick(mono()); more = !!q.e;
    }
    const now = mono();
    spent += now - t0;
    // one that is ready but that no page came for (the page was left): let go, it is on the disk
    let held = false;
    E.forEach((e) => { if (e.state === 'ready') { if (now - e.asked > 8000 && now - e.at > 8000) E.delete(e.key); else held = true; } else if (e.state === 'bad' && now - e.at > 60000) E.delete(e.key); });
    if (more || q.busy) { rested = false; soon(more ? (q.hurry ? WANTED : QUIET)[1] : 50); } else {
        if (!rested) {
            rested = true;
            rest.forEach((fn) => { try { fn(); } catch (x) { /* nothing to let go */ } });
            if (made && log) log.info('pictures: ' + made + ' made (' + Math.round(spent) + ' ms of work), kept for the next start');
            made = 0; spent = 0;
        }
        if (held) soon(4000);
    }
}
function fail(e, x) {
    e.state = 'bad'; e.at = mono(); e.gen = null;
    if (log) log.warn('pictures: ' + e.key.slice(0, 40) + ': ' + (x && x.message || x));
}

function source(req, mod, file) {
    let all = null;
    rest.push(() => {
        if (!all) return;
        all = null;
        try {
            const f = req.resolve(file), m = req.cache[f], i = mod.children ? mod.children.indexOf(m) : -1;
            delete req.cache[f];
            if (i >= 0) mod.children.splice(i, 1);
        } catch (e) { /* it stays */ }
    });
    return (name) => (all || (all = req(file)))[name];
}
function* unpack(a, idx, data) {
    const pal = Buffer.from(data(a.k)[0], 'base64'), n = a.w * a.h, d = new Uint8Array(n * 4), some = a.w * 16;
    if (!idx || idx.length < n) throw new Error('short picture');
    const part = (p0, p1) => { for (let p = p0, o = p0 * 4; p < p1; p++, o += 4) { const c = idx[p] * 3; d[o] = pal[c]; d[o + 1] = pal[c + 1]; d[o + 2] = pal[c + 2]; d[o + 3] = 255; } };
    for (let p = 0; p < n; p += some) { part(p, Math.min(n, p + some)); yield; }
    return d;
}
const inflate = (a, data, cb) => zlib.inflate(Buffer.from(data(a.k)[1], 'base64'), { chunkSize: a.w * a.h + 64 }, cb);
const indexed = (a, data) => ({ size: a.w * a.h * 4, load: (cb) => inflate(a, data, cb), make: (idx) => unpack(a, idx, data) });
const idle = () => { let k = 0; E.forEach((e) => { if (e.state !== 'ready' && e.state !== 'bad') k++; }); return k === 0; };

module.exports = { start, get, ahead, steps, source, indexed, unpack, inflate, atRest: (fn) => { rest.push(fn); }, idle, _E: E };
