'use strict';
/* node kit/tools/test_pull_report.js: no grade, and no "looks healthy", for a pull whose lambda or timing was not read */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const A = path.join(__dirname, '../../apps/qm_motorsport');
// (./kit of a built app is kit/runtime here)
const M = require('module'), res = M._resolveFilename;
M._resolveFilename = function (q) { arguments[0] = q.indexOf('./kit/') === 0 ? path.join(__dirname, '../runtime', q.slice(6)) : q; return res.apply(this, arguments); };
const { PullCoach } = require(path.join(A, 'qm_pull.js')), { analyse } = require(path.join(A, 'qm_tune.js'));
const pull = (o) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pull-')), pc = new PullCoach({ dir, log: { info() {}, warn() {} } });
    for (let i = 0; i <= 80; i++) {
        const read = i % 5 === 0;       // lambda and the timing come about 4 times a second
        pc.feed(Object.assign({ rpm: 2500 + i * 50, boost: Math.min(1.2, i * 0.06), throttle: 100, speed: 80, iat: o.iat ? 30 + i * 0.25 : 30,
            lambda: read && o.lambda ? (typeof o.lambda === 'number' ? o.lambda : typeof o.lambda === 'function' ? o.lambda(i) : 0.82) : null,
            timing: read && o.timing ? (o.timing === 'drop' && i === 60 ? 2 : 9) : null,
            knock: read && o.knock ? (typeof o.knock === 'function' ? o.knock(i) : 0) : null }), 3, 1e6 + i * 50);
    }
    for (let i = 0; i < 10; i++) pc.feed({ rpm: 6000, throttle: 0, speed: 90 }, 3, 1e6 + 4050 + i * 50);
    const r = pc.report();
    assert.ok(r, 'a report');
    return { r, v: analyse(pc.lastPull().samples).verdict };
};
let t = pull({ lambda: true, timing: true });
assert.deepStrictEqual([t.r.grade, t.r.score, t.r.missing, t.v], ['A', 100, [], 'ok']);
t = pull({});                                       // MHD logging on
assert.deepStrictEqual([t.r.grade, t.r.score, t.r.missing, t.v], [null, null, ['LAMBDA', 'TIMING'], 'none']);
assert.ok(t.r.best && t.r.secs > 3, 'the time and the ghost are kept');
t = pull({ lambda: true }); assert.deepStrictEqual([t.r.grade, t.r.missing, t.v], [null, ['TIMING'], 'none']);
t = pull({ timing: true }); assert.deepStrictEqual([t.r.grade, t.r.missing, t.v], [null, ['LAMBDA'], 'none']);
t = pull({ lambda: 1.0 });                          // a fault found is still named
assert.ok(t.r.grade === null && /LEAN/.test(t.r.notes[0]) && t.v === 'check');
t = pull({ lambda: true, timing: 'drop' }); assert.ok(t.r.grade !== 'A' && /TIMING -7/.test(t.r.notes[0]) && t.v === 'check');
// the knock control's retard does for the timing, and counts
t = pull({ lambda: true, knock: true }); assert.deepStrictEqual([t.r.grade, t.r.missing, t.v], ['A', [], 'ok']);
t = pull({ lambda: true, knock: (i) => (i >= 50 ? 4 : 0) }); assert.ok(t.r.grade !== 'A' && /KNOCK -4/.test(t.r.notes[0]) && t.v === 'check');
t = pull({ lambda: true, timing: true, knock: (i) => (i === 50 ? 3 : 0) }); assert.deepStrictEqual([t.r.grade, t.v], ['A', 'ok']);     // one alone is a leftover
// lean only as it ended: no grade, no failure, and said; lean before the end too: a failure
t = pull({ lambda: (i) => (i >= 80 ? 1.0 : 0.82), timing: true }); assert.ok(t.r.grade === null && !t.r.missing.length && /AS IT ENDED/.test(t.r.notes[0]) && t.v === 'watch', JSON.stringify(t.r));
t = pull({ lambda: (i) => (i >= 65 ? 1.0 : 0.82), timing: true }); assert.ok(/^LEAN 1.00$/.test(t.r.notes[0]) && t.r.grade !== 'A' && t.v === 'check');
console.log('pull report: ok');
