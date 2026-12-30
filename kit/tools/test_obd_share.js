'use strict';
/* node kit/tools/test_obd_share.js: qm_share.js sees a tool on the OBD port whatever the pace, lets go, and stays quiet without one */
const assert = require('assert'), path = require('path');
const FILE = path.join(__dirname, '../../apps/qm_motorsport/qm_share.js');
let now = 1e12, o = {}, i = 0, sent = [];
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
        i++; sent.push(s);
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
            await run({}, rate, 400);
            assert(!S.state().shared, say('the tool gone'));
        }
        await run({}, rate, 200);
        assert.strictEqual(await run({ asleep: true }, rate, 130), null, say('the engine unit asleep'));
        await run({}, rate, 300);
        assert(!S.state().shared, say('awake again'));
    }
    // a tool seen: nothing read for five minutes; still there: again
    await run({ busy: 2 }, 0.9, 100);
    assert(S.quiet(), 'a tool seen: quiet');
    sent = []; await run({ busy: 2 }, 0.9, 150);
    assert.strictEqual(sent.length, 0, 'quiet: nothing sent');
    sent = []; await run({ busy: 2 }, 0.9, 1200);
    assert(sent.length > 0 && sent.length < 120 && S.state().shared, 'still there: asked a little every five minutes (' + sent.length + ')');
    S.free();
    assert(!S.quiet() && !S.state().shared, 'the badge tapped: reading again');
    // the switch
    const d = new D(), go = async (t, sid, x) => { sent = []; await d.physical(t, sid, x || [1, 2], 100); return sent.length; };
    o = {}; S.manual(true);
    assert(await go(0x12, 0x22) + await go(0x18, 0x22) + await go(0x12, 0x23) + await go(0x12, 0x2C) + await go(0x12, 0x01) === 0, 'MHD logging: no readings');
    assert(await go(0x12, 0x19) && await go(0x12, 0x22, [0xF1, 0x90]) && await go(0x40, 0x22) && await go(0x12, 0x2F), 'fault codes, identity, the body unit and commands go');
    assert(await go(0x12, 0x22), 'read back right after a command');
    now += 4000;
    assert(!await go(0x12, 0x22) && !S.state().shared, 'then quiet again; other apps are not stopped for it');
    S.manual(false);
    assert(await go(0x12, 0x22), 'switched off: reading');
    now += 20000;
    assert.strictEqual(await run({ busy: 1 }, 1, 60, 0x31), null, 'commands');
    console.log('obd share: ok');
})().catch((e) => { console.error(e.message); process.exit(1); });
