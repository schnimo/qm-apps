'use strict';
/**
 * qm_health.js - how Schnimo runs on this head unit: one line in the log now and then, and so in the QR log (whose
 * photographs are all there is to go by when something lags in the car).
 *
 *   health: Dash 14.8/s 9 ms (41) | cluster 6 ms (24) | held 120 ms by render | cpu 31 % | ecu 4.2/s x4 (3 lost, 2 busy) | rss 171 heap 19 MB | gpu 9 ms (22)
 *
 * the page shown with its frames a second, a frame's work in ms (and the worst); the same of the cluster and the HUD; the
 * longest the app was held up in one go, and by what; how much of one processor it uses; the engine unit's answers a
 * second (x4: up to four values in each; answers that never came; requests turned away); its memory; the renderer's own time a frame. Every minute for the first ten, then every five, and at once (at
 * most once a minute) after a minute that went badly.
 *
 *   const h = require('./qm_health').start({ log, page: () => name, gpu: () => stats, ecu: () => ({ n, lost, busy, many }) })
 *   h.timed(part, fn)   fn, its work counted under part ('screen', 'cluster')
 */
const Safe = require('./qm_safe');
const mono = () => { const t = process.hrtime(); return t[0] * 1e3 + t[1] / 1e6; };
const MB = (x) => Math.round((x || 0) / 1048576);
const BAD_HELD = 400, BAD_CPU = 80;

function start(o) {
    const parts = {};
    const ecu = () => (o.ecu ? o.ecu() : { n: 0, lost: 0, busy: 0, many: 1 });
    let t0 = mono(), cpu0 = process.cpuUsage(), ecu0 = ecu(), late = 0, tick = mono(), told = t0, first = t0;
    const timed = (part, fn) => function () {
        const t = mono();
        try { return fn.apply(this, arguments); } finally {
            const ms = mono() - t, p = parts[part] || (parts[part] = { n: 0, ms: 0, max: 0 });
            p.n++; p.ms += ms;
            if (ms > p.max) p.max = ms;
        }
    };
    const line = (now) => {
        const s = (now - t0) / 1000, c = process.cpuUsage(cpu0), m = process.memoryUsage(), out = [], held = Math.max(late, Safe.longest.ms);
        const of = (p) => Math.round(p.ms / Math.max(1, p.n)) + ' ms (' + Math.round(p.max) + ')';
        const S = parts.screen, C = parts.cluster, cpu = (c.user + c.system) / 1e4 / s;
        out.push(S ? (o.page ? o.page() : 'screen') + ' ' + (S.n / s).toFixed(1) + '/s ' + of(S) : 'screen off');
        if (C) out.push('cluster ' + of(C));
        out.push('held ' + Math.round(held) + ' ms' + (held > 60 && Safe.longest.ms >= held - 30 && Safe.longest.what ? ' by ' + Safe.longest.what : ''));
        out.push('cpu ' + Math.round(cpu) + ' %');
        if (o.ecu) {
            const e = ecu(), miss = [[e.lost - ecu0.lost, ' lost'], [e.busy - ecu0.busy, ' busy']].filter((x) => x[0] > 0).map((x) => x[0] + x[1]);
            out.push('ecu ' + ((e.n - ecu0.n) / s).toFixed(1) + '/s' + (e.many > 1 ? ' x' + e.many : '') + (miss.length ? ' (' + miss.join(', ') + ')' : ''));
        }
        out.push('rss ' + MB(m.rss) + ' heap ' + MB(m.heapUsed) + ' MB');
        const g = o.gpu ? o.gpu() : null;
        if (g) out.push('gpu ' + (g.avgUs / 1000).toFixed(0) + ' ms (' + (g.maxUs / 1000).toFixed(0) + ')');
        return { text: 'health: ' + out.join(' | '), bad: held >= BAD_HELD || cpu >= BAD_CPU };
    };
    const reset = (now) => {
        t0 = now; cpu0 = process.cpuUsage(); ecu0 = ecu(); late = 0; Safe.longest.ms = 0; Safe.longest.what = '';
        Object.keys(parts).forEach((k) => delete parts[k]);
    };
    const timer = setInterval(() => {
        const now = mono(), l = now - tick - 200;
        tick = now;
        // (over a minute late: the head unit slept, nobody was held up)
        if (l > late && l < 60000) late = l;
        if (now - t0 < 60000) return;
        const q = line(now), every = now - first < 630000 ? 0 : 299000;
        if (q.bad || now - told >= every) { told = now; o.log.info(q.text); }
        reset(now);
    }, 200);
    if (timer.unref) timer.unref();
    return { timed, stop: () => clearInterval(timer), line: () => line(mono()).text };
}
module.exports = { start };
