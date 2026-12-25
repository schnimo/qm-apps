'use strict';
/**
 * savefile.js - a file written whole or not at all, without holding up the app. (Schnimo)
 *
 * The text goes to a temp file beside the file, is flushed to the disk, renamed over the old one, and the folder is
 * flushed after it: a power cut at any moment leaves the old file or the new one, never an empty or half-written one.
 * Flushing takes the head unit's flash tens of milliseconds, several times a file, and done in one go nothing else ran
 * meanwhile (no frame, no reading): here the system's own threads do it.
 *
 *   write(file, text)   soon. A newer text for the same file takes the place of one still waiting. Throws where the
 *                       folder can't be written, as a plain write would; what goes wrong later goes to onError(file, e)
 *   remove(file)        the file gone, after a write of it that is under way
 *   read(file)          its text, one still being written included; throws as fs.readFileSync when there is none
 *   flush()             what is still waiting, written now (the app ends; done by itself on 'exit')
 */
const fs = require('fs');
const path = require('path');

const Q = new Map();            // file -> { has, next, now, busy }; a text of null: remove it
let hooked = false;
const me = module.exports = { write, remove, read, flush, now: writeNow, onError: null };

function write(file, text) {
    fs.accessSync(path.dirname(file), fs.constants.W_OK);
    put(file, Buffer.isBuffer(text) ? text : Buffer.from(String(text), 'utf8'));
}
function remove(file) { put(file, null); }
function read(file) {
    const q = Q.get(file), v = q ? (q.has ? q.next : q.now) : undefined;
    if (v === undefined) return fs.readFileSync(file, 'utf8');
    if (v === null) { const e = new Error('ENOENT: no such file, ' + file); e.code = 'ENOENT'; throw e; }
    return v.toString('utf8');
}
function put(file, v) {
    if (!hooked) { hooked = true; process.on('exit', flush); }
    let q = Q.get(file);
    if (!q) Q.set(file, q = { has: false, next: undefined, now: undefined, busy: false });
    q.has = true; q.next = v;
    if (!q.busy) go(file, q);
}
function go(file, q) {
    if (!q.has) { Q.delete(file); return; }
    const v = q.next;
    q.busy = true; q.has = false; q.now = v; q.next = undefined;
    const end = (e) => {
        if (e && me.onError) { try { me.onError(file, e); } catch (x) { /* a logger's */ } }
        q.busy = false; q.now = undefined;
        go(file, q);
    };
    if (v === null) { fs.unlink(file, (e) => end(e && e.code !== 'ENOENT' ? e : null)); return; }
    const tmp = file + '.' + process.pid + '.tmp', gone = (e) => fs.unlink(tmp, () => end(e));
    fs.open(tmp, 'w', 0o644, (e, fd) => {
        if (e) { end(e); return; }
        const shut = (bad) => fs.close(fd, (e2) => {
            if (bad || e2) { gone(bad || e2); return; }
            fs.rename(tmp, file, (e3) => { if (e3) gone(e3); else folder(path.dirname(file), end); });
        });
        const more = (off) => fs.write(fd, v, off, v.length - off, null, (e2, n) => {
            if (e2) shut(e2);
            else if (off + n < v.length) more(off + n);
            else fs.fsync(fd, shut);
        });
        if (v.length) more(0); else fs.fsync(fd, shut);
    });
}
/** the rename itself on the disk (a folder that can't be opened or flushed: the file is safe, the rename follows with
 *  the system's next flush) */
function folder(dir, cb) {
    fs.open(dir, 'r', (e, d) => { if (e) { cb(null); return; } fs.fsync(d, () => fs.close(d, () => cb(null))); });
}

/** The same at once, in this thread. */
function writeNow(file, text) {
    const buf = Buffer.isBuffer(text) ? text : Buffer.from(String(text), 'utf8'), tmp = file + '.' + process.pid + '.now.tmp';
    try {
        const fd = fs.openSync(tmp, 'w', 0o644);
        try { let o = 0; while (o < buf.length) o += fs.writeSync(fd, buf, o, buf.length - o); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        fs.renameSync(tmp, file);
    } catch (e) {
        try { fs.unlinkSync(tmp); } catch (e2) { /* never made */ }
        throw e;
    }
    try { const d = fs.openSync(path.dirname(file), 'r'); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } } catch (e) { /* as in folder() */ }
}
function flush() {
    Q.forEach((q, file) => {
        const v = q.has ? q.next : q.now;
        q.has = false;
        if (v === undefined) return;
        try { if (v === null) fs.unlinkSync(file); else writeNow(file, v); } catch (e) { /* gone, or read-only */ }
    });
}
