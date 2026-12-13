'use strict';
/**
 * QM Cluster Probe - step 1 towards a full QM cluster on iDrive 8 (QLD Motorsport).
 *
 * On iDrive 8 the cluster draws itself; the head unit offers it content in categories (RAMSES DCSM: the cluster
 * shows an offer in its category's place). Four are known (the middle, the widget, the guiding strip, the HUD). The
 * car's own display library (libramses) names every category and content it knows (Ca_..., C_...). This app finds
 * that library, reads those names and, where the library's tables give them, their ids (431CCCDD / 432CCCDD), so
 * Queensland Motorsport can see whether one covers the whole cluster.
 *
 * Read only: it reads files, sends nothing to the cluster and changes nothing. A separate app, so QLD Motorsport
 * itself is never affected. The answer: on the screen, in the log, and as plain text in Settings > Results as QR.
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const { qrLogSheet } = require('./kit/qrlog');

const W = 1600, H = 520;
const GOLD = '#f5b814', CREAM = '#f3ead2', DIM = '#8b8f97', OK = '#3ddc84', WARN = '#ff7a1a', BG = '#0d0e11';
// where the display library may be (iDrive 8: Hmi8's libraries; iDrive 7: HmiMain3D's), searched to a few levels
const ROOTS = ['/usr/lib', '/lib', '/usr/lib64', '/opt', '/usr/share', '/usr/bin', '/usr/sbin'];
const SKIP = /^\/(proc|sys|dev|run|tmp|var|home|mnt|media)(\/|$)/;
const MAX_DEPTH = 7, MAX_DIRS = 8000, MAX_FILES = 12, MAX_SIZE = 80 * 1024 * 1024;
const WANT = /ramses|dcsm/i;
// a name the cluster might use for a picture over all of it
const WHOLE = /full|whole|complete|screen|stag|welcome|start|anim|take|overlay|background|entire|kombi|sport|track|race/i;
const NAME = /(?:Ca|C)_[A-Za-z][A-Za-z0-9_]{1,60}/g;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isId = (v) => v >= 43000000 && v <= 43999999;

/** The library files: depth-first under ROOTS, a few hundred folders a tick (the app stays responsive). */
async function findLibraries(progress) {
    const found = [], seen = new Set();
    let dirs = 0;
    // where it is on both generations (cluster-render's notes): /usr/lib/libramses-shared-lib-wayland-ivi-egl-es-3-0.so.27.0
    // on iDrive 8, .19.0 on iDrive 7; the deep search only when it isn't there
    for (const d of ['/usr/lib', '/lib']) {
        let names = [];
        try { names = fs.readdirSync(d); } catch (e) { continue; }
        dirs++;
        names.filter((n) => WANT.test(n)).forEach((n) => {
            const p = path.join(d, n);
            try { const real = fs.realpathSync(p), rs = fs.statSync(real); if (rs.isFile() && rs.size > 4096 && !found.some((f) => f.real === real)) found.push({ path: p, real, size: rs.size }); } catch (e) { /* gone */ }
        });
    }
    if (found.length) return { found, dirs };
    const stack = ROOTS.map((r) => [r, 0]).reverse();
    while (stack.length && dirs < MAX_DIRS && found.length < MAX_FILES) {
        const [dir, depth] = stack.pop();
        if (SKIP.test(dir) || seen.has(dir)) continue;
        seen.add(dir);
        dirs++;
        let names = [];
        try { names = fs.readdirSync(dir); } catch (e) { continue; }
        for (const n of names) {
            const p = path.join(dir, n);
            let st;
            try { st = fs.lstatSync(p); } catch (e) { continue; }
            if (st.isDirectory()) { if (depth < MAX_DEPTH) stack.push([p, depth + 1]); } else if (WANT.test(n) && (st.isFile() || st.isSymbolicLink())) {
                let real = p;
                try { real = fs.realpathSync(p); } catch (e) { /* as named */ }
                let rs;
                try { rs = fs.statSync(real); } catch (e) { continue; }
                if (rs.isFile() && rs.size > 4096 && !found.some((f) => f.real === real)) found.push({ path: p, real, size: rs.size });
            }
        }
        if (dirs % 200 === 0) { progress(dirs); await sleep(0); }
    }
    return { found, dirs };
}

/** ELF64: load segments (vaddr <-> file offset) and the relocations' (offset, addend) pairs. */
function elf(buf) {
    if (buf.length < 64 || buf.readUInt32BE(0) !== 0x7f454c46 || buf[4] !== 2 || buf[5] !== 1) return null;
    const u64 = (o) => buf.readUInt32LE(o) + buf.readUInt32LE(o + 4) * 4294967296;
    const phoff = u64(0x20), phent = buf.readUInt16LE(0x36), phnum = buf.readUInt16LE(0x38);
    const shoff = u64(0x28), shent = buf.readUInt16LE(0x3a), shnum = buf.readUInt16LE(0x3c);
    const loads = [];
    for (let i = 0; i < phnum; i++) {
        const o = phoff + i * phent;
        if (o + 56 > buf.length) break;
        if (buf.readUInt32LE(o) === 1) loads.push({ off: u64(o + 8), va: u64(o + 16), size: u64(o + 32) });
    }
    const rela = [], data = [];
    for (let i = 0; i < shnum; i++) {
        const o = shoff + i * shent;
        if (o + 64 > buf.length) break;
        const type = buf.readUInt32LE(o + 4), flags = u64(o + 8), off = u64(o + 24), size = u64(o + 32);
        if (type === 4 && off + size <= buf.length) rela.push({ off, size });
        // allocated, not code: where a table of (id, name) could be
        if (type === 1 && (flags & 2) && !(flags & 4) && off + size <= buf.length) data.push({ off, size });
    }
    const toVa = (fo) => { const l = loads.find((s) => fo >= s.off && fo < s.off + s.size); return l ? fo - l.off + l.va : null; };
    const toOff = (va) => { const l = loads.find((s) => va >= s.va && va < s.va + s.size); return l ? va - l.va + l.off : null; };
    return { u64, loads, rela, data, toVa, toOff };
}

/** Every Ca_ / C_ name in a library, with its id where a table next to a pointer to it gives one. */
function scanLibrary(file) {
    const buf = fs.readFileSync(file);
    const names = new Map();                         // name -> { at: [file offsets] }
    const step = 4 * 1024 * 1024;
    for (let s = 0; s < buf.length; s += step) {
        const end = Math.min(buf.length, s + step + 128);
        const str = buf.toString('latin1', s, end);
        let m;
        NAME.lastIndex = 0;
        while ((m = NAME.exec(str))) {
            const at = s + m.index, after = at + m[0].length;
            const before = at > 0 ? buf[at - 1] : 0;
            // a whole C string (or the tail of one): nothing name-like before it, its end at a NUL
            if ((before >= 48 && before <= 57) || (before >= 65 && before <= 90) || (before >= 97 && before <= 122) || before === 95) continue;
            if (after >= buf.length || buf[after] !== 0 || m.index >= step) continue;
            const e = names.get(m[0]) || { at: [] };
            if (e.at.indexOf(at) < 0) e.at.push(at);
            names.set(m[0], e);
        }
    }
    const E = elf(buf);
    let paired = 0;
    if (E) {
        // the names' addresses, then the places that point to them: a RELATIVE relocation's addend (a shared
        // library) or the address written in a data section (a program)
        const byVa = new Map();
        names.forEach((e, n) => e.at.forEach((fo) => { const va = E.toVa(fo); if (va != null) byVa.set(va, n); }));
        const ptrs = [];
        E.rela.forEach((r) => {
            for (let o = r.off; o + 24 <= r.off + r.size; o += 24) {
                const add = E.u64(o + 16);
                if (byVa.has(add)) ptrs.push([E.u64(o), byVa.get(add)]);
            }
        });
        E.data.forEach((d) => {
            for (let o = d.off; o + 8 <= d.off + d.size; o += 8) {
                const v = E.u64(o);
                if (byVa.has(v)) { const va = E.toVa(o); if (va != null) ptrs.push([va, byVa.get(v)]); }
            }
        });
        // an id beside each pointer: tables of (id, name) or (name, id) pairs. A table's entries are side by side, so
        // the pointers are grouped by nearness and each group takes the one place (before / after the pointer) that
        // holds an id for most of its entries (the other side holds the neighbour entry's id, one short)
        const idAt = (pva, d) => {
            const fo = E.toOff(pva);
            if (fo == null || fo + d < 0 || fo + d + 8 > buf.length) return null;
            const lo = buf.readUInt32LE(fo + d), hi = d === -4 ? 0 : buf.readUInt32LE(fo + d + 4);
            return isId(lo) && hi === 0 ? lo : null;
        };
        ptrs.sort((a, b) => a[0] - b[0]);
        // (a pointer both relocated and written in place is found twice: once)
        for (let i = ptrs.length - 1; i > 0; i--) if (ptrs[i][0] === ptrs[i - 1][0]) ptrs.splice(i, 1);
        const groups = [];
        // one table: the same step from entry to entry (a change of step, or a gap, starts the next table)
        ptrs.forEach((p) => {
            const g = groups[groups.length - 1], gap = g ? p[0] - g[g.length - 1][0] : Infinity;
            if (g && gap <= 64 && (g.length < 2 || gap === g[1][0] - g[0][0])) g.push(p); else groups.push([p]);
        });
        groups.forEach((g) => {
            let best = null, bestN = 0;
            [-8, 8, -4, 16, -16].forEach((d) => { const n = g.filter((p) => idAt(p[0], d) != null).length; if (n > bestN) { bestN = n; best = d; } });
            if (best == null) return;
            g.forEach(([pva, n]) => {
                const id = idAt(pva, best);
                if (id == null) return;
                const e = names.get(n);
                e.ids = e.ids || [];
                if (e.ids.indexOf(id) < 0) { e.ids.push(id); paired++; }
            });
        });
    }
    const list = [...names.keys()].map((n) => ({ name: n, ids: (names.get(n).ids || []).sort((a, b) => a - b) }));
    const rank = (x) => (/^Ca_/.test(x.name) ? 0 : /_(IC|HUD|CID|IC2)$|^C_HU_/.test(x.name) ? 1 : 2);
    list.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    return { list, elf: !!E, rela: E ? E.rela.length : 0, paired };
}

mgu.run({
    async start(ctx) {
        const { ui, log } = ctx;
        let res = { state: 'asking', text: 'Searching the car for its display library...', files: [], cats: [], conts: [], other: [], at: 0 };
        let page = 0;

        async function probe() {
            res = { state: 'asking', text: 'Searching the car for its display library...', files: [], cats: [], conts: [], other: [], at: Date.now() };
            render();
            try {
                const { found, dirs } = await findLibraries((n) => { res.text = 'Searching the car for its display library... ' + n + ' folders'; });
                log.info('cluster probe: ' + dirs + ' folders, found ' + JSON.stringify(found.map((f) => f.real + ' ' + f.size)));
                if (!found.length) { res.state = 'warn'; res.text = 'No display library found in ' + dirs + ' folders'; return render(); }
                const all = new Map();
                for (const f of found) {
                    res.text = 'Reading ' + path.basename(f.real) + ' (' + Math.round(f.size / 1048576) + ' MB)...';
                    render();
                    await sleep(50);
                    if (f.size > MAX_SIZE) { res.files.push({ file: f.real, size: f.size, note: 'too big, skipped' }); continue; }
                    let r;
                    try { r = scanLibrary(f.real); } catch (e) { res.files.push({ file: f.real, size: f.size, note: 'unreadable: ' + String(e.message || e).slice(0, 60) }); continue; }
                    res.files.push({ file: f.real, size: f.size, names: r.list.length, paired: r.paired, note: r.elf ? '' : 'not ELF' });
                    log.info('cluster probe: ' + f.real + ': ' + r.list.length + ' names, ' + r.paired + ' ids, rela ' + r.rela);
                    r.list.forEach((x) => {
                        const e = all.get(x.name) || { name: x.name, ids: [] };
                        x.ids.forEach((i) => { if (e.ids.indexOf(i) < 0) e.ids.push(i); });
                        all.set(x.name, e);
                    });
                }
                const list = [...all.values()];
                res.cats = list.filter((x) => /^Ca_/.test(x.name));
                res.conts = list.filter((x) => !/^Ca_/.test(x.name) && /_(IC|HUD|CID|IC2)$|^C_HU_/.test(x.name));
                res.other = list.filter((x) => res.cats.indexOf(x) < 0 && res.conts.indexOf(x) < 0);
                log.info('cluster probe: categories ' + res.cats.map(line).join('; '));
                log.info('cluster probe: contents ' + res.conts.map(line).join('; '));
                const whole = res.cats.filter((x) => WHOLE.test(x.name)).length + res.conts.filter((x) => /_IC$/.test(x.name) && WHOLE.test(x.name)).length;
                res.state = res.cats.length ? 'ok' : 'warn';
                res.text = res.cats.length ? res.cats.length + ' categories, ' + res.conts.length + ' contents found' + (whole ? ' - ' + whole + ' worth a look (gold)' : '')
                    : 'Library read, but no category names in it (' + list.length + ' other names)';
            } catch (e) {
                res.state = 'warn'; res.text = 'Search stopped: ' + String((e && e.message) || e).slice(0, 120);
                log.warn('cluster probe: ' + ((e && e.stack) || e));
            }
            return render();
        }

        const line = (x) => x.name + (x.ids.length ? ' ' + x.ids.join('/') : '');

        function render() {
            const cv = ctx.canvas(W, H).clear(BG);
            cv.text('QM CLUSTER PROBE', 40, 58, 30, GOLD, { font: 'bold', spacing: 0.12 });
            cv.text('Read only: reads the car\'s display library, changes nothing', 400, 58, 18, DIM);
            const c = res.state === 'ok' ? OK : res.state === 'warn' ? WARN : DIM;
            cv.fillRect(40, 84, 4, 40, c);
            cv.text(res.text, 60, 112, 22, res.state === 'warn' ? '#ffb27a' : CREAM);
            const cols = [['CLUSTER / HUD CATEGORIES', res.cats], ['CONTENTS', res.conts], ['FILES READ', null]];
            const per = 8;
            cols.forEach(([h, l], j) => {
                const x = 40 + j * 520;
                cv.text(h + (l ? ' (' + l.length + ')' : ''), x, 170, 16, DIM, { font: 'bold', spacing: 0.25 });
                if (!l) {
                    res.files.slice(0, 8).forEach((f, i) => cv.text((path.basename(f.file) + '  ' + Math.round(f.size / 1048576) + ' MB  ' +
                        (f.note || (f.names + ' names, ' + f.paired + ' ids'))).slice(0, 46), x, 204 + i * 34, 18, CREAM));
                    return;
                }
                l.slice(page * per, page * per + per).forEach((it, i) => cv.text(line(it).slice(0, 44), x, 204 + i * 34, 18, WHOLE.test(it.name) ? GOLD : CREAM));
            });
            const pages = Math.max(1, Math.ceil(Math.max(res.cats.length, res.conts.length) / per));
            if (page >= pages) page = 0;
            cv.text('Page ' + (page + 1) + ' / ' + pages + '   ·   Settings > Results as QR: photo each page and send them to Queensland Motorsport', 40, 500, 16, DIM);
            return ui.image('MAIN_GFX', cv);
        }

        function resultsText() {
            let ver = '';
            try { ver = fs.readFileSync('/proc/version', 'utf8').split(' ').slice(0, 3).join(' '); } catch (e) { /* none */ }
            const out = ['QM Cluster Probe ' + ctx.spec.version + (ctx.ui && ctx.ui.id8 ? ' ID8' : ' ID7') + ' ' + ver, res.text, 'Files:'];
            res.files.forEach((f) => out.push(' ' + f.file + ' ' + f.size + ' ' + (f.note || f.names + 'n ' + f.paired + 'id')));
            out.push('Categories:');
            res.cats.forEach((x) => out.push(' ' + line(x)));
            out.push('Contents:');
            res.conts.forEach((x) => out.push(' ' + line(x)));
            out.push('Other (' + res.other.length + '):');
            res.other.slice(0, 120).forEach((x) => out.push(' ' + line(x)));
            return out.join('\n');
        }
        if (ctx.settingsRow) ctx.settingsRow({ label: 'Results as QR', value: 'For a phone camera, as plain text',
            open: () => qrLogSheet({ title: 'Results as QR', plain: true, text: resultsText, app: 'QM Cluster Probe', version: ctx.spec.version,
                help: ['Point the phone camera at the code:', 'it reads as plain text, no app needed.', 'Several pages: one photo each.'] }) });
        ui.onClick('BTN_ACTION', () => probe());
        ui.onClick('BTN_PAGE', () => { page++; return render(); });
        ctx.loop('MAIN', 2, render);
        probe().catch((e) => log.warn('cluster probe: ' + e));
    },
});
