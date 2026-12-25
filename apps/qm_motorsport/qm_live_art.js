'use strict';
/** Live view pictures (Schnimo's own drawings), pre-mixed over the panel colour (#15171b): the turbo
 * (base, the compressor wheel (the drawing's, its 9 blades alike, turned rigidly in the plane of its hand-drawn rim, hub still: sharp in 16 steps a blade, blurred in 8, flat out 1), the hot side glowing in 4 steps, the flow paths, the wastegate (rod sliding, lever turning on its shaft) at 0..100 % in 10 % steps) and
 * the intake manifold with its six port injectors. Each picture: its size and its name (k) in
 * qm_live_pics.js, which holds its pixels; x, y, w, h place a part on its base (base pixels). */
module.exports = {"turbo":{"S":0.46,"base":{"w":860,"h":604,"k":"turbo.base"},"wheel":{"x":196,"y":254,"w":138,"h":137,"frames":[{"w":138,"h":137,"k":"turbo.wheel.frames.0"},{"w":138,"h":137,"k":"turbo.wheel.frames.1"},{"w":138,"h":137,"k":"turbo.wheel.frames.2"},{"w":138,"h":137,"k":"turbo.wheel.frames.3"},{"w":138,"h":137,"k":"turbo.wheel.frames.4"},{"w":138,"h":137,"k":"turbo.wheel.frames.5"},{"w":138,"h":137,"k":"turbo.wheel.frames.6"},{"w":138,"h":137,"k":"turbo.wheel.frames.7"},{"w":138,"h":137,"k":"turbo.wheel.frames.8"},{"w":138,"h":137,"k":"turbo.wheel.frames.9"},{"w":138,"h":137,"k":"turbo.wheel.frames.10"},{"w":138,"h":137,"k":"turbo.wheel.frames.11"},{"w":138,"h":137,"k":"turbo.wheel.frames.12"},{"w":138,"h":137,"k":"turbo.wheel.frames.13"},{"w":138,"h":137,"k":"turbo.wheel.frames.14"},{"w":138,"h":137,"k":"turbo.wheel.frames.15"}],"blur":[{"w":138,"h":137,"k":"turbo.wheel.blur.0"},{"w":138,"h":137,"k":"turbo.wheel.blur.1"},{"w":138,"h":137,"k":"turbo.wheel.blur.2"},{"w":138,"h":137,"k":"turbo.wheel.blur.3"},{"w":138,"h":137,"k":"turbo.wheel.blur.4"},{"w":138,"h":137,"k":"turbo.wheel.blur.5"},{"w":138,"h":137,"k":"turbo.wheel.blur.6"},{"w":138,"h":137,"k":"turbo.wheel.blur.7"}],"blur2":[{"w":138,"h":137,"k":"turbo.wheel.blur2.0"}]},"arm":{"x":478,"y":18,"w":178,"h":137,"frames":[{"w":178,"h":137,"k":"turbo.arm.frames.0"},{"w":178,"h":137,"k":"turbo.arm.frames.1"},{"w":178,"h":137,"k":"turbo.arm.frames.2"},{"w":178,"h":137,"k":"turbo.arm.frames.3"},{"w":178,"h":137,"k":"turbo.arm.frames.4"},{"w":178,"h":137,"k":"turbo.arm.frames.5"},{"w":178,"h":137,"k":"turbo.arm.frames.6"},{"w":178,"h":137,"k":"turbo.arm.frames.7"},{"w":178,"h":137,"k":"turbo.arm.frames.8"},{"w":178,"h":137,"k":"turbo.arm.frames.9"},{"w":178,"h":137,"k":"turbo.arm.frames.10"}]},"at":{"boost":[230,110],"mouth":[40,140],"inlet":[257.6,327.5],"wg":[635,58],"exhaust":[520,45],"shaft":[430,255]},"heat":{"x":330,"y":0,"w":530,"h":604,"levels":[{"w":530,"h":604,"k":"turbo.heat.levels.0"},{"w":530,"h":604,"k":"turbo.heat.levels.1"},{"w":530,"h":604,"k":"turbo.heat.levels.2"},{"w":530,"h":604,"k":"turbo.heat.levels.3"}],"lv":[[0.3,0.8],[0.52,0.92],[0.74,1.04],[0.92,1.18]],"ramp":[[0,40,4,0],[0.35,150,25,5],[0.6,230,70,15],[0.85,255,150,50],[1,255,225,160]]},"flow":{"intake":[[265.3,322.3],45.8,59.2,162],"charge":[[345,152],[290,142],[220,150],[150,170],[95,188],[55,198],[5,206]],"ex":[[[425,545],[432,470],[445,400],[470,345],[515,305],[565,290],[605,296]],[[790,262],[760,252],[730,252],[700,262],[650,282],[610,296]],[[690,335],[660,292],[632,242],[606,190],[582,140],[556,95],[536,62]]],"out":[[536,62],[526,32],[512,2],[496,-30]],"bypass":[[606,190],[618,130],[630,80],[622,40],[606,5],[590,-30]]}},"manifold":{"S":0.7,"base":{"w":749,"h":466,"k":"manifold.base"},"inj":[[341,281,325,353],[428,253,411,316],[502,223,487,285],[575,191,563,253],[638,161,626,220],[699,133,687,190]],"throttle":[129,304],"rail":[[111,410],[146,385],[174,343],[195,308],[223,273],[248,252],[279,246],[717,76]],"map":[175,127]}};

const zlib = require('zlib');
const Pics = require('./qm_pics'), data = Pics.source(require, module, './qm_live_pics');
const cache = {};
function dec(a) {
    try {
        const q = data(a.k), pal = Buffer.from(q[0], 'base64'), idx = zlib.inflateSync(Buffer.from(q[1], 'base64')), d = new Uint8Array(a.w * a.h * 4);
        for (let n = 0, o = 0; n < idx.length; n++, o += 4) { const c = idx[n] * 3; d[o] = pal[c]; d[o + 1] = pal[c + 1]; d[o + 2] = pal[c + 2]; d[o + 3] = 255; }
        return { w: a.w, h: a.h, d };
    } catch (e) { return null; }
}
/** pic(key, a) -> { w, h, d } decoded once (key names the picture), or null. */
module.exports.pic = (key, a) => (cache[key] !== undefined ? cache[key] : (cache[key] = a ? dec(a) : null));
/** the same picture as a job for qm_pics.js: made later, a little at a time */
module.exports.job = (a) => Pics.indexed(a, data);
module.exports.data = data;
/** the decoded pictures let go (decoded again when next drawn) */
module.exports.release = () => { Object.keys(cache).forEach((k) => delete cache[k]); };
