'use strict';
/* node kit/tools/test_obd_share.js: qm_share.js sees a tool on the OBD port whatever the pace, lets go, and stays quiet without one */
const assert = require('assert'), path = require('path');
const FILE = path.join(__dirname, '../../apps/qm_motorsport/qm_share.js');
let now = 1e12, o = {}, i = 0;
Date.now = () => now;
global.setTimeout = (f, ms) => { now += ms || 0; setImmediate(f); return 0; };
class D {
    async send(t, s, d, op) {
        if (!o.busy || i % o.busy) return 'NO_ERROR';
        if (op && op.maxRetries === 0) return 'APP_REQUEST_TEMPORARILY_NOT_ACCEPTED';       // (as kit/diag.js: no retry, not counted)
        this.busy = (this.busy || 0) + 1; now += 250;
        return 'NO_ERROR';
    }
    async physical(t, s, d, ms, a, op) {
        i++;
        const v = await this.send(t, s, d, op);
        if (v !== 'NO_ERROR') throw new Error('transport refused: ' + v);
        if (o.asleep || (o.lost && i % o.lost === 0)) { now += ms; return null; }
        now += 230;
        return Buffer.from([0x62, 1]);
    }
}
const S = require(FILE);
S.install(D, { get: () => 'auto' }, null);
const run = async (what, rate, secs, sid) => {
    o = what;
    const d = new D(), end = now + secs * 1000, t0 = now;
    let at = null;
    while (now < end) { const a = now; await d.physical(0x12, sid || 0x22, [1, i % 9], 4000).catch(() => {}); if (S.state().shared && at === null) at = (now - t0) / 1000; now = Math.max(now, a + 1000 / rate); }
    return at;
};
(async () => {
    for (const rate of [0.3, 0.9, 4]) {
        const say = (x) => x + ' at ' + rate + '/s';
        assert.strictEqual(await run({}, rate, 300), null, say('nothing there'));
        assert.strictEqual(await run({ lost: 12, busy: 25 }, rate, 600), null, say('the odd one lost'));
        for (const tool of [{ busy: 2 }, { lost: 2 }]) {
            const at = await run(tool, rate, 300);
            assert(at !== null && at < 140, say('a tool, seen after ' + at));
            assert(S.state().shared, say('the tool still there'));
            await run({}, rate, 200);
            assert(!S.state().shared, say('the tool gone'));
        }
        await run({}, rate, 200);
        assert.strictEqual(await run({ asleep: true }, rate, 130), null, say('the engine unit asleep'));
        await run({}, rate, 300);
        assert(!S.state().shared, say('awake again'));
    }
    assert.strictEqual(await run({ busy: 1 }, 1, 60, 0x31), null, 'commands');
    console.log('obd share: ok');
})().catch((e) => { console.error(e.message); process.exit(1); });
