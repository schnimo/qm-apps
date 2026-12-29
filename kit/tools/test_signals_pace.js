'use strict';
// kit/signals: the timed reads (watch()'s opts.pollMs). A read is not repeated while its answer is out, an overdue one is,
// a little; the pace can be a function; what a field sends by itself saves a read; a field gone quiet is told once; a watch
// shut down asks no more. No SDK, a stand-in native module; Node 8 too:
//   node kit/tools/test_signals_pace.js
const path = require('path'), fs = require('fs'), Module = require('module');
const P = {};            // interface -> its stand-in: { lat: ms or null (never), fail, gets: [when], out, most, push(v) }
const fake = {
    buildProxy: async (cfg) => {
        const s = P[cfg.name];
        return {
            init: async () => {}, subscribeToAvailability: (fn) => { s.av = fn; fn(true); }, isAvailable: () => true,
            subscribe: (o) => { s.push = o.onReceive; }, shutdown: () => { s.down = true; },
            getValue: () => {
                s.gets.push(Date.now()); s.out++; s.most = Math.max(s.most, s.out);
                if (s.lat === null) return new Promise(() => {});
                return new Promise((res, rej) => setTimeout(() => { s.out--; if (s.fail) rej(new Error('no')); else res({ n: ++s.n }); }, s.lat));
            },
        };
    },
};
const readFile = fs.readFileSync;
fs.readFileSync = function (f) {
    const m = /de_test_(\w+)\.json$/.exec(String(f));
    return m ? JSON.stringify({ name: m[1], fields: { value: { getter: true } } }) : readFile.apply(this, arguments);
};
const load = Module._load;
Module._load = function (req, parent, isMain) { return req === 'someip' ? fake : load.call(this, req, parent, isMain); };
const signals = require(path.join(__dirname, '..', 'runtime', 'signals'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0, fails = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.log('FAIL ' + m); } };
const watch = async (name, lat, pollMs, more) => {
    const s = P[name] = { lat, fail: false, gets: [], out: 0, most: 0, n: 0, seen: 0 };
    s.w = await signals.watch('de.test.' + name, '1', { value: () => { s.seen++; } }, null, Object.assign({ pollMs }, more));
    return s;
};
(async () => {
    let pace = 100, quiet = 0;
    const quick = await watch('Quick', 2, 100), slow = await watch('Slow', 1000, 100), lost = await watch('Lost', 2, 100, { onQuiet: () => { quiet++; } });
    const fn = await watch('Fn', 2, () => pace), told = await watch('Told', 2, 100);
    const count = (s, from) => s.gets.filter((t) => t >= from).length;
    let t0 = Date.now();
    const tell = setInterval(() => told.push({ n: 1 }), 40);
    await sleep(1500);
    ok(count(quick, t0) >= 12 && count(quick, t0) <= 17 && quick.most === 1, 'quick answers: read at its pace, one at a time (' + count(quick, t0) + ', ' + quick.most + ')');
    ok(slow.most <= 3 && count(slow, t0) <= 7, 'answers of a second: at most three out (' + slow.most + '), few asked (' + count(slow, t0) + ')');
    ok(count(told, t0) <= 2 && told.seen > 25, 'a field that sends by itself is hardly asked for (' + count(told, t0) + ')');
    clearInterval(tell);
    // the pace follows the function
    pace = 500; await sleep(300); t0 = Date.now(); await sleep(1500);
    ok(count(fn, t0) >= 2 && count(fn, t0) <= 4, 'slower when asked (' + count(fn, t0) + ')');
    pace = 0; await sleep(600); t0 = Date.now(); await sleep(800);
    ok(count(fn, t0) === 0, 'not at all at 0 (' + count(fn, t0) + ')');
    pace = 100; signals.soon(); t0 = Date.now(); await sleep(60);
    ok(count(fn, t0) === 1, 'at once when told (' + count(fn, t0) + ')');
    // answers that never come: one now and then is made up for, a field that gives nothing any more is told once
    lost.lat = null; t0 = Date.now(); await sleep(350); lost.lat = 2; const was = lost.seen; await sleep(500);
    ok(lost.seen > was, 'one lost answer: read again soon');
    lost.lat = null; t0 = Date.now(); await sleep(7000);
    ok(quiet === 0 || quiet === 1, 'told at most once');
    ok(count(lost, t0) <= 12, 'nothing answered: not asked over and over (' + count(lost, t0) + ')');
    lost.fail = true; lost.lat = 1; await sleep(6000);
    ok(quiet === 1, 'gone quiet: told once (' + quiet + ')');
    lost.fail = false; await sleep(2600);
    const back = lost.seen; await sleep(400);
    ok(lost.seen > back, 'back: read at its pace again');
    // the service counts as away, and the word that it is back never comes
    slow.lat = 2; await sleep(1200); slow.av(false); await sleep(50); t0 = Date.now(); await sleep(400);
    ok(count(slow, t0) === 0, 'away: not asked');
    await sleep(2200); t0 = Date.now(); await sleep(400);
    ok(count(slow, t0) >= 3, 'back without a word: read again (' + count(slow, t0) + ')');
    // held back: none, or further apart, and at once again after
    signals.holdPolls(() => Infinity); await sleep(150); t0 = Date.now(); await sleep(700);
    ok(count(quick, t0) === 0, 'held: not read (' + count(quick, t0) + ')');
    const at = quick.seen; quick.push({ n: 1 });
    ok(quick.seen === at + 1, 'held: what the car sends still arrives');
    signals.holdPolls(() => 500); await sleep(100); t0 = Date.now(); await sleep(1600);
    ok(count(quick, t0) >= 2 && count(quick, t0) <= 4, 'held to 500 ms (' + count(quick, t0) + ')');
    signals.holdPolls(() => 0); signals.soon(); t0 = Date.now(); await sleep(800);
    ok(count(quick, t0) >= 6, 'let go: at its pace again (' + count(quick, t0) + ')');
    // shut down
    await quick.w.shutdown(); await sleep(50); t0 = Date.now(); await sleep(400);
    ok(count(quick, t0) === 0 && quick.down, 'shut down: no more reads');
    const r = signals.reads();
    ok(r.n > 50 && r.max >= 900 && r.lost > 0, 'counted (' + JSON.stringify(r) + ')');
    console.log('signals pace: ' + (fails ? fails + ' of ' + n + ' FAILED' : n + ' checks passed'));
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(1); });
