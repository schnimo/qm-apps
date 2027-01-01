'use strict';
/**
 * Schnimo - live race dash for iDrive 8 (MGU), in the Gold theme.
 *
 * Based on M Vitals from the MGU App Kit (cauliflowermossgrape/idrive7-apps, MIT); the Schnimo Dash page
 * and theme are in qm_dash.js.
 *
 * Pages (button "Next page"):
 *   engine  - RPM + boost dials, power/torque bars, speed
 *   thermal - coolant / engine oil / gearbox / ambient with 5-minute traces
 *   fuel    - "Fuel & ignition": intake air temperature, high / low pressure fuel, ignition
 *             timing, misfires per cylinder (read from the DME over UDS / OBD, see
 *             config.dme), intake air above outside temperature
 *   (thermal also: gearbox temperature from the EGS when config.dme.egs has a source)
 *   chassis - friction circle (g-g diagram), tyre pressures + temperatures, xDrive split
 *
 * Signals come straight from the car over SOME/IP (see app.json "signals").
 * With no car attached (the VM, or the unit on the bench) demo data can drive
 * the gauges; a DEMO badge is drawn whenever it does.
 */
// first: a throw in any timer (Schnimo's or the kit's) is logged and Schnimo goes on, never ended by it (qm_safe.js)
const QMSafe = require('./qm_safe');
QMSafe.install();
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const QMSave = require('./qm_save');      // files kept whole through a power cut
const QM = require('./qm_dash');
const QMHold = require('./qm_hold'), hold = QMHold.txt;     // steady numbers: digits change at most every 200 ms (bars stay live)
const QMCluster = require('./qm_cluster');
const QMHudMenu = require('./qm_hudmenu');
const QMCool = require('./qm_cooldown');
const QMStrip = require('./qm_strip');
const QMCabin = require('./qm_cabin');
let cabin = null;
let clusterOut = null;
let tuneBusy = () => false;
let stopAllOn = false;
let hudMenu = null;          // Schnimo's menu on the HUD (qm_hudmenu.js), once the wheel is set up
let coolDown = null;         // the turbo cool-down timer (qm_cooldown.js)
let wheelView = null;             // (the steering-wheel shortcut's state for Settings: qm_wheel.js)
let driveNow = null;              // (the driving mode the car reports: the big cluster widget follows the cluster's layout by it)            // (Stop all pressed in any app of the kit: Schnimo sends nothing to the car meanwhile)      // (set once the tune control exists: the fuel poll holds off while it sends)
const QMAmbient = require('./qm_ambient');
const QMEx = require('./qm_exhaust');
const QMLive = require('./qm_live');
const QMSide = require('./qm_side');
const QMGlass = require('./qm_mglass');      // M Sport glass panels / page frame
const QMMotion = require('./qm_motion');    // page transitions, fades, press pulses, the welcome sweep
const QMLog = require('./qm_logger');
const QMSet = require('./qm_settings');
const QMPull = require('./qm_pull');
const QMPredict = require('./qm_predict');
const QMZuzu = require('./qm_zuzu');
const QMTune = require('./qm_tune');
const QMTrend = require('./qm_trend');
const QMCylT = require('./qm_cyltiming');
const QMKnock = require('./qm_knock');
const QMMis = require('./qm_misfire');
const QMFaults = require('./qm_faults');
const QMLights = require('./qm_lights');
const QMMusic = require('./qm_music');
const QMGuard = require('./qm_guard');
// exhaust flap and MHD tune: the MGU App Kit's Live Adjustments (MIT), unchanged: controller / adapters / auto / tune
const { Controller: FlapController, REFRESH_KEYS: FLAP_KEYS } = require('./controller');
const { TuneControl } = require('./tune');
const { mhdMemory } = require('./mhd');
const QMDrag = require('./qm_drag');
const QMFind = require('./qm_mhdfind');
const { AutoFlap, modeName } = require('./auto');
QM.registerTheme(require('./kit/themes'));
require('./qm_fontswap').install();      // Schnimo's type in the M-cluster style (Michroma + Inter), this app only
const { Program } = require('./program');
const { withAlpha } = require('./kit/canvas');
const G = require('./kit/gauges');
const QMStyle = require('./qm_mstyle');
QMStyle.install(G);                       // the M Sport look (Style setting): colours swapped as drawn
const QMFont = require('./qm_fontswap');
const { t: translate } = require('./kit/i18n');
const Demo = require('./demo');
const Engine = require('./kit/engine');
const { GearGuess, selectionOf } = require('./kit/car');
const { Diag } = require('./kit/diag');
const QMShare = require('./qm_share');
QMShare.install(Diag, null, null);      // (every Diag request watched for an OBD tool sharing the engine unit: qm_share.js)
const { DidReader } = require('./kit/dids');
const TwinDme = require('./kit/twin_dme');

const W = 1600, H = 520;
/*
 * iDrive 8: BMW's change notifications often don't fire on the MGU, so the getters are also read on a timer
 * (as the car-tested iDrive 8 apps do; the paces: paceOf() below). A notification that does arrive is used at once as before.
 */
const POLLED = { CDS: 1, Vehicle2: 1, CDS2: 1, FES: 1, AcceleratorPedal: 1, VehicleStabilizationManagement: 1, TPMS: 1, KombiIF: 1 };
/** What stands still when a signal goes quiet (kit/signals.js onQuiet): taken off, as an old number is worse than none. */
const GONE = { statusEngineSpeed2: ['rpm', 'powerCalc'], statusEngineTemperature: ['coolant', 'oil'], statusCarSpeed2: ['speed', 'gearGuess'],
    statusLongitudinalAccelerationMassCenter: ['gLong'], statusLateralAccelerationMassCenter: ['gLat'], statusSwitchDriveDynamicSport2: ['boostFes'],
    statusVehicleDynamicEngine: ['powerPct', 'torquePct'], statusActualValueTorque2: ['torque', 'powerCalc'] };
/** What the cluster's designs show from the engine unit, and how fresh ({ what: ms }); one not named here: all of it. */
const LTI = { lambda: 1000, throttle: 700, iat: 5000 };
const DESIGN = { classic: LTI, twin: LTI, scope: LTI, race: { lambda: 1000, throttle: 700 }, digital: { lambda: 1000 }, gauge: {}, zuzu: {}, guide: { iat: 5000 } };
const PAGES = ['qm', 'exhaust', 'live', 'thermal', 'fuel', 'logger', 'tune', 'faults'];
const { blend } = require('./blend');
const FUEL = ['iat', 'hpfp', 'lpfp', 'timing', 'boostCtl', 'load'];   // engine unit values read fast on the Fuel & ignition page
/** Target-vs-actual pairs on the Fuel & ignition page: read together, [target, actual] keys of config.dme. */
const PAIR = { boostCtl: ['boostTarget', 'boostActual'], load: ['loadTarget', 'loadActual'] };
/**
 * How old (s) a value read from the engine unit may be and still be shown, by what reads it: older, the reading has stopped
 * (the link lost, another tool on the line), and a number standing still for good is worse than none.
 */
const OLD = { iat: 60, lambda: 10, hpfp: 30, lpfp: 40, timing: 30, boost: 12, boost2: 12, boostCtl: 30, load: 30, wg: 10, wgDuty: 20, ethanol: 180, egs: 120 };
/** The marks of a value past the end of its scale (readPair()), with what reads them: no older than their values either. */
const OVER_KEYS = [['boostTargetOver', 'boostCtl'], ['loadTargetOver', 'load'], ['loadActualOver', 'load']];
const HIST_SEC = 300, CHART_MS = 60000;      // (a chart's point stays until the next, this long at most)
/*
 * Plausible ranges (deg C / bar). A value outside is the car's "no data" marker or a field this
 * car fills differently (a tyre at 255 deg C, a pressure of 0): shown as no data, never drawn.
 */
const TYRE_T = [-40, 150], TYRE_P = [0.5, 6], TYRE_PT = [1, 6];
const RANGE = {
    rpm: [0, 12000], coolant: [-40, 160], oil: [-40, 170], gearbox: [-40, 160], egs: [-40, 160], ambient: [-50, 60], timing: [-64, 64],
    lambda: [0.5, 1.6], throttle: [0, 100],
    boostFes: [-1, 4], boostDme: [-1, 4], boost2: [-1, 4], boostTarget: [-1, 4], boostActual: [-1, 4], loadTarget: [0, 600], loadActual: [0, 600], tFL: TYRE_T, tFR: TYRE_T, tRL: TYRE_T, tRR: TYRE_T,
    pFL: TYRE_P, pFR: TYRE_P, pRL: TYRE_P, pRR: TYRE_P, ptFL: TYRE_PT, ptFR: TYRE_PT, ptRL: TYRE_PT, ptRR: TYRE_PT,
};
/*
 * Fields some cars never fill sit at one number (gearbox oil at 0 deg C): they only count once
 * they have changed by this much. Once seen working the car is remembered (seen.json), so the
 * next start shows them straight away.
 */
// (tyre temperatures are not doubtful any more: with the right scaling a car's "no data" is 65535)
/** boostMax setting -> the boost dial's top in bar, in psi and in kPa */
const BOOST_MAX = { '2.55': [2.55, 37, 255], '2.0': [2, 30, 200], '2.5': [2.5, 36, 250], '3.0': [3, 44, 300], '3.5': [3.5, 50, 350] };
/**
 * Pressure units (values arrive in bar): [factor from bar, label, decimals for boost / LPFP / tyres].
 * kPa reads in whole numbers like psi (1 bar = 100 kPa = 14.5038 psi).
 */
const PRESS = { bar: [1, 'bar', 2, 1, 1], psi: [14.5038, 'psi', 1, 0, 0], kpa: [100, 'kPa', 0, 0, 0] };
// (the EGS reading is a real gearbox unit value, with its own plausible range in config.dme: not held back until it moves,
// which a gearbox idling in P can take a long time to do)
const MOVE = { gearbox: 1, boostFes: 0.03, boostDme: 0.03 };
/** Remembered per car: which groups sent real data (the "Auto" setting shows only those). */
const GROUP = { gearbox: 'gearbox', boostFes: 'boost', boostDme: 'boost', tFL: 'tyreTemp', tFR: 'tyreTemp', tRL: 'tyreTemp', tRR: 'tyreTemp',
    pFL: 'tyres', pFR: 'tyres', pRL: 'tyres', pRR: 'tyres', iat: 'iat', hpfp: 'hpfp', lpfp: 'lpfp', timing: 'timing', egs: 'egs',
    boostTarget: 'boostCtl', boostActual: 'boostCtl', loadTarget: 'load', loadActual: 'load' };
/**
 * "Auto / Show / Hide" setting of each group. Auto: shown once the car / engine unit has sent real
 * data for it (remembered), so values a car doesn't have never take space.
 */
const SHOW = { boost: 'showBoost', gearbox: 'showGearbox', tyres: 'showTyres', tyreTemp: 'showTyreTemp',
    iat: 'showIat', hpfp: 'showHpfp', lpfp: 'showLpfp', timing: 'showTiming', misfire: 'showMisfire', egs: 'showEgs',
    boostCtl: 'showBoostCtl', load: 'showLoad' };
const TYRES = ['FL', 'FR', 'RL', 'RR'];
// gearbox enum: names or wire numbers (G1 = 3 ... G10 = 12, R = 1, N_OR_P = 2), as in kit/car.js
const GEARS = { G1: 1, G2: 2, G3: 3, G4: 4, G5: 5, G6: 6, G7: 7, G8: 8, G9: 9, G10: 10, R: -1, N_OR_P: 0 };
const gearOf = (x) => (typeof x === 'number' ? (x >= 3 && x <= 12 ? x - 2 : x === 1 ? -1 : x === 2 ? 0 : undefined) : GEARS[x]);
// selector position (statusActualStageDrive), names or wire numbers (P = 1, R = 2, N = 3, D = 4), as in kit/car.js
const STAGES = { P: 'P', R: 'R', N: 'N', D: 'D', 1: 'P', 2: 'R', 3: 'N', 4: 'D' };
// MDrive.dataDisplayGearbox: the programme the cluster shows next to the gear (names or wire numbers)
const PROGRAMS = { S_MINUS_PROGRAMM: 'S', M_MINUS_PROGRAMM: 'M', 1: 'S', 2: 'M' };

/**
 * Selector programme (D / S / M / P / R / N) from the gearbox status. Field names differ
 * between cars, so look at every selector-like field: enum names or on/off flags.
 */
function modeOf(o) {
    for (const k of Object.keys(o || {})) {
        if (k === 'statusActualGearDrive' || /StageDrive/.test(k) || !/select|lever|position|program|mode|range|manual|sport|tip/i.test(k)) continue;
        const v = o[k];
        if (v === true || v === 1) { if (/manual|tip/i.test(k)) return 'M'; if (/sport/i.test(k)) return 'S'; continue; }
        const x = String(v).toUpperCase();
        if (/NOT|INACTIVE|INVALID|SIGNAL|UNKNOWN|OFF|NO_/.test(x)) continue;
        if (/MANU|TIPP|^M$|^M_|_M$|^M\d/.test(x)) return 'M';
        if (/SPORT|^S$|_S$|^DS$/.test(x)) return 'S';
        if (/PARK|^P$/.test(x)) return 'P';
        if (/REVERSE|^R$/.test(x)) return 'R';
        if (/NEUTRAL|^N$/.test(x)) return 'N';
        if (/DRIVE|^D$|^D_|_D$/.test(x)) return 'D';
    }
    return null;
}

mgu.run({
    async start(ctx) {
        const { ui, settings, log } = ctx;
        QMSafe.setLog(log);
        const S = (ctx.spec.config && ctx.spec.config.scaling) || {};
        const sc = (k, raw) => {
            const c = S[k];
            if (!c || raw === undefined || raw === null || raw === c.invalid || (c.invalidFrom != null && raw >= c.invalidFrom)) return null;
            return raw * c.factor + (c.offset || 0);
        };

        /*
         * The car's display units (Vehicle.statusNewCurrentUnitsStatusExt, as BMW's x_call reads them):
         * the TPMS sends tyre pressures as 0.1 x raw in the car's pressure unit and tyre temperatures
         * as the car's degrees + 40. A car set to psi / deg F read 41 psi as 4.1 bar (59 psi) and
         * 82 deg F as 82 deg C (180 deg F).
         */
        const carUnits = { press: null, temp: null, psiSeen: false };
        const PRESS_UNITS = { 1: 'BAR', 2: 'KPA', 3: 'PSI' }, TEMP_UNITS = { 1: 'C', 2: 'F' };
        const PRESS_TO_BAR = { BAR: 1, KPA: 0.01, PSI: 1 / 14.5038 };
        const unitName = (map, v) => (map[v] || (Object.values(map).indexOf(v) >= 0 ? v : null));
        /**
         * A tyre pressure in bar. Until the car's unit is known: each unit's plausible tyre pressures
         * lie apart (bar 0.5-6, psi 7-60, kPa 60-600), so only one fits; psi also means deg F.
         */
        const tyreP = (raw) => {
            const v = sc('tyrePress', raw);
            if (v === null) return null;
            const k = PRESS_TO_BAR[carUnits.press];
            if (k) return v * k;
            if (v >= TYRE_P[0] && v <= TYRE_P[1]) return v;
            if (v >= 7 && v < 60) { carUnits.psiSeen = true; return v / 14.5038; }
            if (v >= 60 && v <= 600) return v / 100;
            return v;
        };
        /** A tyre temperature in deg C (the car sends deg F when it is set to Fahrenheit). */
        const tyreT = (raw) => {
            const v = sc('tyreTemp', raw), f = carUnits.temp ? carUnits.temp === 'F' : carUnits.psiSeen;
            return v !== null && f ? (v - 32) * 5 / 9 : v;
        };
        /*
         * g-force: an owner's car read 0.6-0.7 g idling (the sport display showed 0). At a
         * standstill the car's acceleration is 0, so whatever an axis reads then is its offset:
         * learned while the car stands (an average, so a door or a blip hardly counts) and taken
         * off. Parked on a slope, the slope is zeroed too until the next stop.
         */
        const G0 = 9.80665, G_ZERO_MAX = 1;
        const gZero = { gLong: { z: 0, n: 0 }, gLat: { z: 0, n: 0 } };
        let stillSince = 0;
        const standing = () => stillSince > 0 && Date.now() - stillSince > 2000;
        const putG = (k, raw) => {
            const a = sc('accel', raw);
            if (a === null) return;
            const g = a / G0, z = gZero[k];
            if (standing() && Math.abs(g) <= G_ZERO_MAX) { z.n = Math.min(z.n + 1, 50); z.z += (g - z.z) / z.n; }
            put(k, g - z.z);
        };

        /* ---------- live data ---------- */
        let pedalAt = 0, brakeAt = 0;
        // when the throttle was last read from the engine unit (cars that don't send their pedal: needs() below), by the
        // readings' own clock and by the drag timer's
        let thrAt = 0, thrMono = 0;
        const mono = () => { const t = process.hrtime(); return t[0] * 1e3 + t[1] / 1e6; };
        // ms that only go forward, for everything read from the engine unit: the head unit sets its clock while the app runs,
        // and set back an hour it would have kept every reading waiting for that hour (0 is long ago, right from the start)
        const clk = () => mono() + 1e9;
        // the pedal: the car's own signal (asked for several times a second where the car has it) while it comes; one that has
        // stopped is taken over by the engine unit's
        const pedalSent = () => pedalAt > 0 && clk() - pedalAt < 5000;
        /*
         * How much is going on. On load: over LOAD_BAR of boost, or, before that has built, the crankshaft giving LOAD_NM, or
         * the pedal well down. What goes slowly while nothing shows it is quick again at once when the load comes (wake()):
         * the pull report, the drag timer and the knock warning miss nothing with the app closed.
         */
        const LOAD_BAR = 0.25, LOAD_NM = 220, LOAD_THR = 60, LOAD_MS = 2500;
        let loadAt = 0, wake = () => {};
        const loaded = () => loadAt > 0 && clk() - loadAt < LOAD_MS;
        const onLoad = () => { const was = loaded(); loadAt = clk(); if (!was) wake(); };
        /*
         * A lift, by the torque: it falls well under what it just was. A car that doesn't send its pedal has it read from the
         * engine unit now and then only, and a pull went on for a second after the foot was off: now it is read there and then
         * (askPedal(), set below), and less often meanwhile.
         */
        let tqTop = 0, tqTopAt = 0, tqAt = 0, askPedal = () => {};
        const torqueSeen = (v) => {
            const now = clk();
            tqAt = now;
            if (v >= LOAD_NM) onLoad();
            if (v >= tqTop || now - tqTopAt > 4000) { tqTop = v; tqTopAt = now; } else if (tqTop > 150 && v < tqTop * 0.6) { tqTop = v; tqTopAt = now; askPedal(); }
        };
        // when the app's screen was last drawn, the cluster or the HUD last fed, the HUD alone, and which design the cluster shows
        let drawnAt = 0, clusterAt = 0, hudAt = 0, clusterShows = '', flapShut = () => false;
        const thrFresh = () => (pedalAt > 0 && (clk() - pedalAt < 15000 || !thrAt)) || (thrAt > 0 && clk() - thrAt < 6000);
        const live = {}, peak = {}, demoPeak = {}, hist = { coolant: [], oil: [], gearbox: [], egs: [], ambient: [], iat: [], hpfp: [], lpfp: [], iatRise: [], timing: [],
            boostTarget: [], boostActual: [], loadTarget: [], loadActual: [] };
        /*
         * Peak hold: a peak follows new highs, and "peakHold" s after it was last raised it drops back
         * to the current value (0 = until "Reset peaks"). Called per sample and per frame, so it also
         * drops while the car sends nothing new.
         */
        const peakAt = new Map();
        const raise = (o, k, v) => {
            if (!G.isNum(v)) return;
            const at = peakAt.get(o) || peakAt.set(o, {}).get(o), now = Date.now(), hold = settings.get('peakHold') * 1000;
            if (o[k] === undefined || v >= o[k] || (hold > 0 && now - (at[k] || 0) > hold)) { o[k] = v; at[k] = now; }
        };

        // xDrive card: 'auto' shows it once the car has reported all-wheel drive (remembered),
        // so rear-wheel-drive cars never see an empty card
        const AWD_FILE = path.join(ctx.dataDir, 'awd.json');
        let awdSeen = false;
        try { awdSeen = !!JSON.parse(fs.readFileSync(AWD_FILE, 'utf8')).seen; } catch (e) { /* not yet */ }
        const markAwd = () => {
            if (awdSeen) return;
            awdSeen = true; log.info('all-wheel drive detected');
            try { QMSave.write(AWD_FILE, JSON.stringify({ seen: true })); } catch (e) { log.warn('awd save: ' + e); }
        };
        // the misfire counter's reset: the counts per cylinder when Reset was pressed, kept until the engine unit
        // starts a new driving cycle (a count lower than its base) - nothing is cleared in the car
        const MIS_FILE = path.join(ctx.dataDir, 'misfire.json');
        let misBase = null;
        try { misBase = JSON.parse(fs.readFileSync(MIS_FILE, 'utf8')) || null; } catch (e) { /* none */ }
        const saveMisBase = (b) => {
            misBase = b;
            try { if (b) QMSave.write(MIS_FILE, JSON.stringify(b)); else QMSave.remove(MIS_FILE); } catch (e) { /* none to remove */ }
        };
        /** The counts since Reset ({ counts, since } or { counts } this drive), from the engine unit's counts. */
        const misShown = (counts) => {
            if (!Array.isArray(counts) || !counts.length || !misBase) return { counts };
            // more cylinders than at the Reset (a V8's bank 2 from its second engine unit, found later): those
            // count from now on, the Reset stays
            if (Array.isArray(misBase.counts) && misBase.counts.length < counts.length && counts.slice(misBase.counts.length).every(G.isNum)) {
                saveMisBase(Object.assign({}, misBase, { counts: misBase.counts.concat(counts.slice(misBase.counts.length)) }));
            }
            const b = misBase.counts;
            if (b.length !== counts.length || counts.some((c, i) => G.isNum(c) && G.isNum(b[i]) && c < b[i])) {
                log.info('misfire counter: a new driving cycle, the reset is done with');
                saveMisBase(null);
                return { counts };
            }
            return { counts: counts.map((c, i) => (G.isNum(c) ? c - (b[i] || 0) : c)), since: misBase.t };
        };
        // which groups / sources this car has sent real data for (see MOVE, GROUP)
        const SEEN_FILE = path.join(ctx.dataDir, 'seen.json');
        let seen = {};
        try { seen = JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')) || {}; } catch (e) { /* not yet */ }
        const remember = (keys) => {
            const add = keys.filter((x, i) => x && !seen[x] && keys.indexOf(x) === i);
            if (!add.length) return;
            add.forEach((x) => { seen[x] = true; });
            log.info('real data from the car: ' + add.join(', '));
            try { QMSave.write(SEEN_FILE, JSON.stringify(seen)); } catch (e) { log.warn('seen save: ' + e); }
        };
        const bad = {}, first = {}, moved = {};
        /** A MOVE value counts once it changed this session or the car is known to send it. */
        const MOVES = Object.keys(MOVE);
        const trusted = (k) => MOVE[k] == null || !!moved[k] || !!seen[k] || (/^t(FL|FR|RL|RR)$/.test(k) && !!seen.tyreTemp);
        /** The first raw values of the doubtful fields go to the log, to calibrate app.json from. */
        const rawLogged = {};
        const logRaw = (name, raw) => {
            const l = rawLogged[name] || (rawLogged[name] = []);
            if (l.length >= 12) return;
            const key = JSON.stringify(raw);
            if (l.indexOf(key) >= 0) return;
            l.push(key); log.info('raw ' + name + ': ' + key);
        };
        let lastCar = 0, oilCarT = 0;          // oilCarT: last valid oil temperature from the car's own signal
        // xDrive split sources, first one with data wins (see xdriveSplit):
        //   1. BasicDataSet torque split, fresh (< SPLIT_STALE ms), valid qualifier, not 0
        //   2. the drive mode: in 2WD the front axle gets nothing, so 100 % rear
        //   3. none: the bars show no data rather than a made-up number
        const SPLIT_STALE = 10000;
        const SPLIT_OK = (q) => q === undefined || q === null || q === 2 || q === 10 ||
            q === 'SIGNALWERT_IST_GUELTIG' || q === 'SIGNALWERT_IST_GUELTIG__REKALIBRIERUNGSBEDARF';
        let splitAt = 0;
        const xdriveSplit = (d) => {
            if (usingDemo()) return { rear: d.splitRear, from: null };
            const now = Date.now();
            if (G.isNum(live.splitRear) && now - splitAt < SPLIT_STALE) return { rear: live.splitRear, from: null };
            // transfer case: front axle torque against what the gearbox puts out (engine torque x gear ratio)
            if (G.isNum(live.lmvFront) && now - lmvAt < 3000) {
                const nm = live.lmvFront, ratio = xcfg.gearRatios[(live.gear || 0) - 1];
                const input = G.isNum(live.torque) && ratio ? live.torque * ratio : null;
                if (nm <= 5) return { rear: 100, from: 'transfer case: clutch open', nm };
                if (input > 50) return { rear: 100 - Math.max(0, Math.min(100, nm / input * 100)), from: 'transfer case, estimated', nm };
                return { rear: null, from: 'transfer case', nm };
            }
            if (d.awd === '_2WD') return { rear: 100, from: '2WD mode' };
            return { rear: null, from: null };
        };
        const guess = new GearGuess();
        let selOwns = false;     // live.gear / stage came from DataPowerTrain2's gear selection
        let gearLogs = 0, lastModeKey = '';
        const put = (k, v) => {
            if (v === null || v === undefined || !isFinite(v)) return;
            lastCar = Date.now();
            const r = RANGE[k];
            if (r && (v < r[0] || v > r[1])) { bad[k] = v; return; }
            delete bad[k];
            if (MOVE[k] != null) {
                if (first[k] === undefined) first[k] = v;
                else if (!moved[k] && Math.abs(v - first[k]) >= MOVE[k]) { moved[k] = true; remember([GROUP[k], k]); }
            } else if (GROUP[k]) remember([GROUP[k]]);
            live[k] = v;
            if (k === 'torque') torqueSeen(v); else if (k === 'throttle' && v >= LOAD_THR) onLoad();
            if (k === 'boostFes' || k === 'boostDme') { updBoost(); return; }
            raise(peak, k, v);
            if (k === 'rpm' || k === 'torque') {
                // fallback when the car sends no sport-display power: crankshaft torque x speed (engine only)
                if (G.isNum(live.torque) && G.isNum(live.rpm)) live.powerCalc = Math.max(0, live.torque * live.rpm / 9549);
            }
            if (k === 'speed') stillSince = v < 0.5 ? stillSince || Date.now() : 0;
            if ((k === 'rpm' || k === 'speed') && G.isNum(live.rpm) && G.isNum(live.speed)) {
                const g = guess.feed(live.rpm, live.speed);
                // nothing at a standstill: the guess can't tell P, N or D there (it showed "N" in park / in D)
                live.gearGuess = live.speed < 3 ? null : g;
            }
        };
        // engine profile (diesel / petrol): rpm bar end and the Auto redline
        const engine = new Engine({ settings, dataDir: ctx.dataDir, log });
        // S / M from the cluster's programme display, steadied with the setting programSteady (program.js, #193)
        const program = new Program({ steady: () => settings.get('programSteady') === true, onChange: (v) => { live.program = v; } });
        settings.onChange((key) => { if (key === 'programSteady') program.recheck(); });
        let tankLive = null, tankT = 0, handL = null;     // the Fuel mix page's fuel in the tank (drawMix)
        const watches = [
            ['de.bmw.infotainment.vehicle.CDS', {
                statusEngineSpeed2: (v) => put('rpm', sc('rpm', v.actualValueRPMEngineCrankshaft)),
                statusEngineTemperature: (v) => {
                    logRaw('engine temperatures', [v.temperatureEngineDrive, v.temperatureEngineOilDrive]);
                    put('coolant', sc('engineTemp', v.temperatureEngineDrive));
                    const oil = sc('engineTemp', v.temperatureEngineOilDrive);
                    if (oil !== null) { oilCarT = Date.now(); put('oil', oil); }
                },
            }],
            // accelerator pedal: a 12-bit value whose nibbles the getter hands over swapped, 0.025 % a count
            // (calibrated on an iDrive 8 G87 by mfreitas84/id8_motorsportDash, MIT)
            ['de.bmw.powertrain.AcceleratorPedal', {
                AngleAcceleratorPedal: (v) => {
                    const r = v && v.actualValueAngleAcceleratorPedal;
                    if (typeof r !== 'number' || r < 0 || r > 0xfff) return;
                    pedalAt = clk();
                    put('throttle', Math.max(0, Math.min(100, ((((r & 0xff) << 4) | (r >> 8)) / 40))));
                },
            }],
            // brake pedal on / off from the DSC: 16 released, 23 pressed on the G87 (any of the low 3 bits)
            ['de.bmw.chassis.VehicleStabilizationManagement', {
                StabilizationManagement: (v) => {
                    const r = v && v.statusBrakingDriver;
                    if (r === undefined || r === null) return;
                    live.brakeOn = typeof r === 'number' ? (r & 7) !== 0 : /BETAETIGT|ACTIVE|BRAK/i.test(String(r)) && !/NICHT|NOT|INAKTIV/i.test(String(r));
                    brakeAt = Date.now();
                },
            }],
            ['de.bmw.infotainment.vehicle.CDS2', {
                statusLongitudinalAccelerationMassCenter: (v) => {
                    logRaw('longitudinal acceleration' + (standing() ? ' (standing)' : ''), v.longitudinalAccelerationCentreOfGravity);
                    putG('gLong', v.longitudinalAccelerationCentreOfGravity);
                },
                statusLateralAccelerationMassCenter: (v) => {
                    logRaw('lateral acceleration' + (standing() ? ' (standing)' : ''), v.lateralAccelerationCentreOfGravity);
                    putG('gLat', v.lateralAccelerationCentreOfGravity);
                },
            }],
            ['de.bmw.infotainment.vehicle.Vehicle', {
                statusNewCurrentUnitsStatusExt: (v) => {
                    const press = unitName(PRESS_UNITS, v && v.unitOfMeasurementAirPressure), temp = unitName(TEMP_UNITS, v && v.unitOfMeasurementTemperature);
                    if (press === carUnits.press && temp === carUnits.temp) return;
                    carUnits.press = press; carUnits.temp = temp;
                    log.info('car units: pressure ' + (press || '?') + ', temperature ' + (temp || '?'));
                },
            }],
            ['de.bmw.infotainment.vehicle.Vehicle2', Object.assign({ statusCarSpeed2: (v) => { const s = sc('speed', v.speedVehicleCentreOfGravity); put('speed', s); if (drag && s !== null) drag.speed(s); } }, engine.handlers())],
            ['de.bmw.infotainment.drivingexcitement.FES', {
                statusSwitchDriveDynamicSport2: (v) => {
                    logRaw('FES boost', v.displayBoostPressure);
                    logRaw('FES g [lat, long]', [v.displayLateralAcceleration, v.displayLongitudinalAcceleration]);
                    // in the car's pressure unit: 0.01 bar (or 1 kPa) a step, 0.1 psi a step on a car set to psi (issue #186)
                    // (its byte ends at 254: past that it says 255, "no value", and the last one stood there for the rest of the
                    // pull. Now the engine unit's boost takes over until it is back)
                    const b = sc('boost', v.displayBoostPressure);
                    if (b === null) { if (G.isNum(live.boostFes)) { live.boostFes = null; updBoost(); } return; }
                    put('boostFes', G.isNum(b) && carUnits.press === 'PSI' ? b * 10 / 14.5038 : b);
                },
                // the HMI's sport display: power / torque in % of the car's maximum
                statusVehicleDynamicEngine: (v) => { put('powerPct', sc('sportPct', v.displaySportEnginePower)); put('torquePct', sc('sportPct', v.displaySportEngineTorque)); },
                // negative = engine braking (falling rpm): shown as 0
                statusActualValueTorque2: (v) => { const tq = sc('torque', v.actualValueTorqueCrankshaft); put('torque', tq === null ? null : Math.max(0, tq)); },
            }],
            ['de.bmw.infrastructure.VehicleInformation', {
                statusGearboxDrive: (v) => {
                    const g = gearOf(v && v.statusActualGearDrive);
                    if (g !== undefined) { live.gear = g; lastCar = Date.now(); selOwns = false; }
                    live.stage = STAGES[v && v.statusActualStageDrive];
                    live.gearMode = modeOf(v);
                    // field names / values differ per car: log them so the D/S/M detection can be checked
                    const key = JSON.stringify(Object.keys(v || {}).filter((x) => x !== 'statusActualGearDrive').map((x) => [x, v[x]]));
                    if (key !== lastModeKey && gearLogs < 40) { gearLogs++; lastModeKey = key; log.info('gearbox: ' + JSON.stringify(v) + ' -> ' + (live.gearMode || '?')); }
                },
                // this car never sent statusGearboxDrive (2.8.0 logs): P / R / N / gear from here too
                DataPowerTrain2: (v) => {
                    logRaw('gear selection', v && v.statusGearSelectionDrive);
                    const sel = selectionOf(v && v.statusGearSelectionDrive);
                    // no value: a manual sends "R" with reverse in and this otherwise, so that R no longer holds (#209)
                    if (!sel) { if (selOwns) { live.stage = undefined; live.gear = undefined; selOwns = false; } return; }
                    if (sel.stage !== undefined) live.stage = sel.stage;
                    live.gear = sel.gear; lastCar = Date.now(); selOwns = true;
                },
            }],
            ['de.bmw.infrastructure.analytics.BasicDataSet', {
                basicDataSet: (v) => {
                    logRaw('gearbox oil', v.valueTemperatureTransmissionOil);
                    put('gearbox', sc('gearboxTemp', v.valueTemperatureTransmissionOil));
                    // xDrive split: the only signal the car has for it. Taken only when its qualifier
                    // says valid (or the car leaves the qualifier out) and it isn't 0 - a car that
                    // doesn't fill the field sends 0 or 65535; xdriveSplit() then falls back.
                    const rawSplit = v.valueDistributionLongitudinalTorqueRearAxisFrontAxis;
                    const q = v.qualifierValueDistributionLongitudinalTorqueRearAxisFrontAxis;
                    logRaw('torque split [value, qualifier]', [rawSplit, q]);
                    const split = SPLIT_OK(q) ? sc('torqueSplitRear', rawSplit) : null;
                    if (G.isNum(split) && split > 0) { put('splitRear', split); splitAt = Date.now(); }
                    if (G.isNum(split) && split > 1 && split < 97) markAwd();     // torque going to the front axle
                },
            }],
            ['de.bmw.infrastructure.EnvironmentalInformation', { ExteriorTemperature: (v) => put('ambient', sc('ambient', v.temperatureExterior)) }],
            ['de.bmw.infotainment.vehicle.TPMS', {
                statusTyreTemperature: (v) => {
                    logRaw('tyre temperature', [v.actualValueTemperatureTyreFLH, v.actualValueTemperatureTyreFRH, v.actualValueTemperatureTyreRLH, v.actualValueTemperatureTyreRRH]);
                    put('tFL', tyreT(v.actualValueTemperatureTyreFLH)); put('tFR', tyreT(v.actualValueTemperatureTyreFRH));
                    put('tRL', tyreT(v.actualValueTemperatureTyreRLH)); put('tRR', tyreT(v.actualValueTemperatureTyreRRH));
                },
                // 0.1 x raw in the car's pressure unit, >= 65532 invalid (BMW x_call's converter); tyreP makes it bar
                statusTyrePressure: (v) => {
                    logRaw('tyre pressure', [v.actualValuePressureTyreFLH, v.actualValuePressureTyreFRH, v.actualValuePressureTyreRLH, v.actualValuePressureTyreRRH]);
                    if (v && v.actualValuePressureTyreFLH === undefined) logRaw('tyre pressure fields', Object.keys(v));
                    put('pFL', tyreP(v.actualValuePressureTyreFLH)); put('pFR', tyreP(v.actualValuePressureTyreFRH));
                    put('pRL', tyreP(v.actualValuePressureTyreRLH)); put('pRR', tyreP(v.actualValuePressureTyreRRH));
                },
                statusTargetTyrePressure: (v) => {
                    logRaw('target tyre pressure', [v.targetPressureTyreFLH, v.targetPressureTyreFRH, v.targetPressureTyreRLH, v.targetPressureTyreRRH]);
                    put('ptFL', tyreP(v.targetPressureTyreFLH)); put('ptFR', tyreP(v.targetPressureTyreFRH));
                    put('ptRL', tyreP(v.targetPressureTyreRLH)); put('ptRR', tyreP(v.targetPressureTyreRRH));
                },
            }],
            ['de.bmw.infotainment.misc.MDrive', {
                statusMSystem: (v) => {
                    live.awd = v.statusAllWheelSetup; live.awdQual = v.qualifierFunctionAllWheel;
                    if (/^_4WD|SAND/.test(String(live.awd))) markAwd();
                },
                // S / M next to the gear: this car sends no selector programme with the gearbox status
                dataDisplayGearbox: (v) => {
                    logRaw('gear programme', v && v.displayProgramGearbox);
                    program.set(PROGRAMS[v && v.displayProgramGearbox] || null);
                },
            }],
        ];
        // the fuel in the tank for the Fuel mix page, only with it switched on (issue #203)
        if (settings.get('flexBlend') === true) {
            watches.push(['de.bmw.infotainment.KombiIF', {
                statusRangeTankStatus: (v) => { const l = v && Number(v.fluidLevelFuelTank); if (G.isNum(l) && l > 0 && l < 255) { tankLive = l; tankT = Date.now(); } },
            }]);
        }
        log.info('subscribing signals');
        /*
         * How often each of the car's own signals is read (kit/signals.js): quickly where something shows it (a page, the
         * cluster, the HUD, a recording), on load, in a timed run and from standstill in gear, where one may begin; calmly
         * otherwise. All of them at one quick pace, whatever showed, was 57 reads a second for the head unit, day in, day out.
         */
        let showT = 0, showS = null;
        const showing = () => {
            const now = clk();
            if (showS && now - showT < 90) return showS;
            showT = now;
            const on = (t) => now - t < 1500, design = on(clusterAt) ? clusterShows : '', theme = design === 'theme', log1 = !!(logger && (logger.rec || on(loggerSeen)));
            const dash = on(qmSeen) || log1 || theme;
            showS = {
                any: on(drawnAt) || on(clusterAt) || log1, power: dash || design === 'twin' || design === 'scope', g: dash || design === 'zuzu', speed: dash || design === 'zuzu' || on(hudAt),
                run: loaded() || !!(pulls && pulls.active()) || !!(drag && drag.running()), revs: flapShut(),
                go: live.speed < 0.5 && live.rpm > 400 && live.stage !== 'P',
                still: G.isNum(live.speed) && live.speed < 0.5 && (live.stage === 'P' || live.rpm < 300),
            };
            return showS;
        };
        const paceOf = (f) => {
            const s = showing(), busy = s.any || s.run;
            switch (f) {
                case 'statusEngineSpeed2': return busy || s.revs ? 125 : 500;
                case 'AngleAcceleratorPedal': return busy ? 125 : 250;
                case 'statusCarSpeed2': return s.speed || s.run || s.go ? 125 : s.still ? 500 : 250;
                case 'statusSwitchDriveDynamicSport2': return busy ? 125 : s.still ? 1000 : 250;             // (the boost, and the torque: they tell the load)
                case 'statusActualValueTorque2': return s.still && !s.power ? 1000 : 250;
                case 'statusVehicleDynamicEngine': return s.power ? 250 : 2000;
                case 'statusLongitudinalAccelerationMassCenter': case 'statusLateralAccelerationMassCenter': return s.g ? 250 : 2000;
                case 'StabilizationManagement': return s.any ? 250 : 1000;                  // (the brake)
                case 'statusEngineTemperature': return s.any ? 1000 : 2000;
                // tyre values: BMW's own x_call only ever reads them, so a car may not notify them
                case 'statusTyreTemperature': case 'statusTyrePressure': case 'statusTargetTyrePressure': return 10000;
                default: return 30000;                                                       // (the engine's type, the fuel in the tank)
            }
        };
        /** A signal that has stopped answering: what it last said goes, instead of standing there as if it were now. */
        const goneQuiet = (f) => {
            const L = GONE[f] || [];
            L.forEach((k) => { live[k] = null; });
            if (L.indexOf('boostFes') >= 0) updBoost();
            if (L.indexOf('speed') >= 0) stillSince = 0;
        };
        const subs = [], startT = Date.now();
        Promise.all(watches.map(([iface, h]) => ctx.signals.watch(iface, '1', h, log, POLLED[iface.split('.').pop()] ? { pollMs: paceOf, onQuiet: goneQuiet } : undefined)
            .then((s) => { subs.push(s); return s; })))
            .then((all) => log.info('signals: ' + all.map((s) => s.iface.split('.').pop() + (s.error ? '(err)' : '')).join(' ')))
            .catch((e) => log.warn('signals: ' + (e && e.message || e)));      // (one failing must not stop the app)

        const demo = new Demo();
        demo.setRedline(engine.redline());
        engine.onChange(() => demo.setRedline(engine.redline()));
        // Auto: demo only until the car answers - a parked car sends nothing new for minutes, which is not "no car"
        const carPresent = () => lastCar > 0 || subs.some((s) => s.available);
        const usingDemo = () => settings.get('demo') === 'on' || (settings.get('demo') === 'auto' && !carPresent() && Date.now() - startT > 5000);
        /**
         * What the screen shows: the car's values, with doubtful ones (MOVE) left out until they
         * have proven real; demo data as it is.
         */
        const data = () => {
            if (usingDemo()) { QMHold.setCut(false); return demo.sample(); }
            const v = Object.assign({}, live);
            for (let i = 0; i < MOVES.length; i++) { const k = MOVES[i]; if (!moved[k] && !seen[k] && !trusted(k)) v[k] = null; }
            if (!thrFresh()) v.throttle = null;      // (read from the engine unit, and too long ago to say anything)
            const now = clk(), slow = QMShare.state().shared ? 4 : 1;       // (sharing the engine unit with a tool: read far less often)
            for (let i = 0; i < OLD_KEYS.length; i++) { const q = OLD_KEYS[i]; if (v[q[0]] != null && now - (fuelT[q[1]] || 0) > q[2] * slow) v[q[0]] = null; }
            for (let i = 0; i < OVER_KEYS.length; i++) { const q = OVER_KEYS[i]; if (v[q[0]] && now - (fuelT[q[1]] || 0) > OLD[q[1]] * 1000 * slow) v[q[0]] = false; }
            if (boostDme && v.boostDme == null) v.boost = null;
            QMHold.setCut(v.lambda == null && rd.none.lambda && now - (fuelT.lambda || 0) < OLD.lambda * 1000 * slow);
            return v;
        };
        let boostDme = false;      // the boost shown is the engine unit's (not the sport display's)
        /** Boost from the source the setting asks for; Auto: the sport display if it works, else the engine unit. */
        function updBoost() {
            const src = settings.get('boostSource');
            const fes = G.isNum(live.boostFes) ? live.boostFes : null, dmeB = G.isNum(live.boostDme) ? live.boostDme : null;
            const v = src === 'fes' ? fes : src === 'dme' ? dmeB
                : fes !== null && trusted('boostFes') ? fes : dmeB !== null && (trusted('boostDme') || trusted('boostFes')) ? dmeB : null;
            live.boost = v; boostDme = v !== null && (src === 'dme' || !(fes !== null && trusted('boostFes')));
            if (v !== null) raise(peak, 'boost', v);
            if (v > LOAD_BAR) onLoad();
        }
        /** Boost still needed from the engine unit (UDS)? */
        const boostFromDme = () => (dme.boost || []).length > 0 && (settings.get('boostSource') === 'dme'
            || (settings.get('boostSource') !== 'fes' && !(G.isNum(live.boostFes) && trusted('boostFes'))));
        /** Auto / Show / Hide: Auto shows a group once the car has sent real data for it (demo: always). */
        const shown = (g) => { const s = settings.get(SHOW[g]); return s === 'on' || (s !== 'off' && (usingDemo() || !!seen[g])); };
        /** Why a temperature is missing, for its tile. */
        function why(k) {
            if (bad[k] !== undefined) return 'car sends ' + G.fmt(T(bad[k]), 0) + tU() + ' - not a real value';
            if (G.isNum(live[k]) && !trusted(k)) return 'stuck at ' + G.fmt(T(live[k]), 0) + tU() + ' - waiting for it to change';
            return 'no data from the car';
        }

        /* ---------- intake + fuel from the DME (UDS 0x22; candidates in app.json config.dme) ----------
         * Fast (~2/s) while the Fuel & ignition page is on screen, every 5 s otherwise so the history
         * keeps filling. A value the DME refuses is only re-tried every 30 s. */
        const dme = Object.assign({ ecu: 18 }, (ctx.spec.config && ctx.spec.config.dme) || {});
        /*
         * Identifiers with "proof" are known from BMW's list for this engine unit, not from a car: each is read together with
         * the next one in the list, which is, until the two have said the same twice. Until then the known one is shown; one
         * that says something else under boost is dropped.
         */
        const proofs = {};
        async function proofOf(name, v) {
            const L = dme[name] || [], c = L[rd.pick[name] || 0], p = proofs[name] || (proofs[name] = { done: false, same: 0, off: 0 });
            if (!c || !c.proof || p.done || v === null) return v;
            let o = null, k = null;
            for (let j = L.indexOf(c) + 1; j < L.length && !k; j++) {
                if (L[j].proof) continue;
                o = await rd.read(L[j]);
                if (o !== null || !/^NRC/.test(rd.raws[rd.key(L[j])].why)) k = L[j];      // (refused: the next)
            }
            if (!k) { p.done = true; return v; }                 // (nothing else to go by)
            const end = o === null ? rd.raws[rd.key(k)].why === 'out of range' : k.max <= 256 && o >= 254;
            if (end) { if (v > 240) return v; rd.none[name] = true; return null; }      // (the known one is at its end: no more to compare)
            if (o === null) return p.same ? v : null;
            if (Math.abs(o - v) <= 12) { if (++p.same >= 2) { p.done = true; log.info(name + ': ' + DidReader.label(c) + ' says the same as ' + DidReader.label(k) + ', used from now on'); } return v; }
            if (live.boost > 0.3) p.off += 4; else p.off++;
            if (p.off >= 40) {
                p.done = true;
                log.warn(name + ': ' + DidReader.label(c) + ' says ' + v.toFixed(0) + ', ' + DidReader.label(k) + ' ' + o.toFixed(0) + ' kPa: the second is used');
                dme[name] = L.filter((x) => x !== c); rd.pick[name] = 0;
            }
            return o;
        }
        // connect in the background: the screen must not wait for the diagnostic link
        QMShare.install(Diag, settings, log);
        const link = new Diag(ctx.signals, log);
        /*
         * The car locked and left, or the head unit off, for a minute (the diagnostic link's guard, kit/diag.js): its signals
         * are left alone too, as the engine unit is, so that nothing keeps the car from its sleep. Only the revs and the speed
         * are looked at now and then: should the word that someone is back get lost, a running engine or a moving car ends it.
         */
        let carLeft = false;
        const isLeft = () => {
            const r = link.parked() && !(live.rpm > 300 || live.speed > 1);
            if (r !== carLeft) { carLeft = r; log.info('signals: ' + (r ? 'the car is left, resting' : 'the car is in use, reading again')); }
            return r;
        };
        if (ctx.signals.holdPolls) ctx.signals.holdPolls((f) => (!isLeft() ? 0 : f === 'statusEngineSpeed2' || f === 'statusCarSpeed2' ? 10000 : Infinity));
        require('./qm_guard').guard(link, log);         // read-only: refuses any write / routine / reset (qm_guard.js)
        link.quiet = true;
        let answers = 0;
        link.on('frame', (f) => { if (f.ecu === dme.ecu) answers++; });
        link.init();
        const rd = new DidReader(link, { ecu: dme.ecu });
        // a V8 with a second engine unit (0x13, bank 2): its misfire monitors after the master's (kit/twin_dme.js)
        const twin = new TwinDme(link, { dataDir: ctx.dataDir, log, vin: true });
        // a V8's own Auto redline for the tach (6500 an N63, 7200 an M car's S63 / S68), once its engine units are known
        engine.setAuto(twin.redline);
        const letGo = [() => QMGlass.release()];
        require('./qm_pics').start({ dir: ctx.dataDir, version: ctx.spec.version, log });      // the big pictures, made ready out of the way
        const mem = require('./qm_mem').watch({ log, limitMB: 288, release: letGo, shown: () => ui.isVisible('MAIN'),
            quiet: () => { try { return !(pulls && pulls.active()); } catch (e) { return true; } },
            hidden: letGo.concat([() => require('./qm_live').release(), () => require('./qm_exhaust').release(), () => { const g = ctx.display && ctx.display.gpu; if (g && g.freeBuffers) g.freeBuffers(); }]) });
        if (ctx.onMemoryLow) ctx.onMemoryLow((lv) => mem.now(lv));      // (the head unit's apps together are short of it: ours smaller at once)
        const twinRed = setInterval(() => { twin.on(); engine.setAuto(twin.redline); }, 5000);
        if (twinRed.unref) twinRed.unref();
        // xDrive front axle torque from the transfer case unit (config.xdrive), read while the Chassis page is on screen
        const xcfg = Object.assign({ front: [], gearRatios: [] }, (ctx.spec.config && ctx.spec.config.xdrive) || {});
        let chassisSeen = 0, lmvAt = 0;
        let logger = null, loggerSeen = 0, ambient = null, pulls = null, drag = null, dragShown = 0, predictor = null, demoPredictor = null, zuzu = null, demoZuzu = null, zuzuCool = '', faults = null, lights = null;
        let showSet = false;     // the Schnimo settings page open (page menu: SETTINGS)
        const setState = { group: 'Quick settings', page: 0 };     // the Datalogger (set up with the pages below)
        const fuelT = {}, fuelFail = {}, fuelTry = {};
        // [the value, what reads it, how old (ms) it may be]: data() leaves out what is older
        const OLD_KEYS = [];
        Object.keys(OLD).forEach((k) => (PAIR[k] || [k === 'boost' ? 'boostDme' : k]).forEach((v) => OLD_KEYS.push([v, k, OLD[k] * 1000])));
        /*
         * A value that came to nothing three times in a row rests, so it doesn't hold up the others: half a minute where the
         * engine unit never gave it. One that has worked is back after 3 s, then 6, 12, 24: its answers got lost (another
         * app's or a tool's turn on the line), and half a minute without it looked like a dead reading.
         */
        const rests = (k) => {
            const n = fuelFail[k] || 0;
            return n >= 3 && clk() - (fuelTry[k] || 0) < (fuelT[k] ? Math.min(30000, 3000 * Math.pow(2, n - 3)) : 30000);
        };
        let fuelSeen = 0, qmSeen = 0, engineSeen = 0, liveSeen = 0, thermSeen = 0, liveTab = 'turbo';
        let baro = 101.3, baroT = 0;                                       // outside air pressure, kPa
        /*
         * Misfires per cylinder (OBD service 06 monitor results, MIDs A2.. = cylinder 1..; test
         * config.dme.misfire.tid, default 0C = this driving cycle). misMode: which request this engine
         * answers (false = service 06, true = UDS F6xx, null = not found yet); misCyl: cylinders found.
         */
        let misMode = null, misCyl = 0, misEcu = null, misRetryAt = 0;
        const MIS_RETRY_MS = 300000;
        const hx = (n) => n.toString(16).toUpperCase().padStart(2, '0');
        /* One misfire monitor's results from the unit that has them: asked directly (service 06 or UDS F6xx), or, for a
         * unit that only answers OBD requests sent to all units (misMode 'all'), that way and its own reply taken. */
        async function misMonitor(mid) {
            if (misMode !== 'all') return rd.monitor(misEcu, mid, misMode);
            const reps = await link.functional(0x06, [mid], { idleMs: 600, maxMs: 2500 });
            const u = reps.get(misEcu);
            return u && u[0] === 0x46 ? DidReader.records06(u, mid, false) : null;
        }
        /* Which unit and request give the misfire counts: the engine unit (config.dme.misfire.ecu, else the DME) asked
         * directly, then the V8's second unit (on an S63 it has all eight cylinders' monitors and the master none), then
         * UDS F6xx, then service 06 to all units (their lists of monitors, MID A0, say which has cylinder 1's).
         * Nothing found: asked again after MIS_RETRY_MS. */
        async function findMisfire(m) {
            const own = m.ecu == null ? dme.ecu : m.ecu;
            const units = m.ecu == null && own !== TwinDme.SLAVE ? [own, TwinDme.SLAVE] : [own];
            for (const e of units) if (await rd.monitor(e, 0xA2, false)) { misEcu = e; misMode = false; return true; }
            if (await rd.monitor(own, 0xA2, true)) { misEcu = own; misMode = true; return true; }
            const reps = await link.functional(0x06, [0xA0], { idleMs: 800, maxMs: 3000 });
            for (const [e, u] of reps) {
                if (u[0] !== 0x46 || u[1] !== 0xA0 || u.length < 6 || !(u[2] & 0x40)) continue;     // 0x40 = A2, cylinder 1
                let n = 0;
                while (n < 12 && u[2 + ((n + 1) >> 3)] & (0x80 >> ((n + 1) & 7))) n++;
                misEcu = e; misMode = 'all'; misCyl = n;
                log.info('misfire counter: ' + n + ' cylinders at 0x' + hx(e) + ' (OBD to all units)');
                return true;
            }
            return false;
        }
        // the engine's combustions beside its misfires (qm_misfire.js): how many are normal depends on how far it has run
        const misTally = new QMMis.Tally();
        setInterval(() => { misTally.turn(live.rpm, Date.now()); }, 1000).unref();
        // the second engine unit's misfire monitor ids (its own list, MID A0): null = not asked yet, false = it has none
        let misSlave = null, misSlaveT = 0, misSlaveFails = 0;
        const SLAVE_RETRY_MS = 60000;
        /**
         * Bank 2's counts from the second engine unit (0x13) of a twin-unit V8, in its own order, or null.
         * Only the ids its list (MID A0) names are asked (A2.. on its own numbering, or A6.. on the engine's); a unit
         * that doesn't answer is asked again after a minute, so the master's counts never wait for it.
         */
        // (asked only after the master's counts came: whether the second unit answered at all goes to twin.slaveReply(),
        // so a head unit moved from a V8 to a car with one engine unit asks the index again)
        const slaveHeard = (mid) => { const r = rd.raws[rd.monitorKey(TwinDme.SLAVE, mid, misMode)]; heard2(!!(r && r.bytes)); };
        // when the second unit last left a request unanswered (0 = it answers): its misfires, asked with service 06's
        // 4 s wait, are left alone a minute after that, so the master's counts don't wait for a unit that isn't there
        let quiet2T = 0;
        const heard2 = (ok) => { quiet2T = ok ? 0 : Date.now(); twin.slaveReply(ok); };
        async function readSlaveMisfire(tid) {
            if (misSlave === false || (misSlaveFails >= 2 && Date.now() - misSlaveT < SLAVE_RETRY_MS)) return null;
            if (quiet2T && Date.now() - quiet2T < SLAVE_RETRY_MS) return null;
            misSlaveT = Date.now();
            if (misSlave === null) {
                const sup = await rd.supported(TwinDme.SLAVE, 0xA0, misMode);
                slaveHeard(0xA0);
                if (!sup) { misSlaveFails++; return null; }
                const mids = sup.filter((m) => m >= 0xA2 && m < 0xA2 + 12);
                misSlave = mids.length ? mids : false;
                log.info('misfire counter: second engine unit ' + (mids.length ? mids.length + ' cylinders (MID ' + mids.map((m) => m.toString(16).toUpperCase()).join(' ') + ')' : 'has no misfire monitors'));
                if (!misSlave) return null;
            }
            const out = [];
            for (const mid of misSlave) {
                await between();
                const res = await rd.monitor(TwinDme.SLAVE, mid, misMode);
                slaveHeard(mid);
                if (!res) { misSlaveFails++; return null; }
                const tr = res.find((x) => x.tid === tid) || res[0];
                out.push(tr.value >= 65535 ? null : tr.value);
            }
            misSlaveFails = 0;
            return out;
        }
        /*
         * Timing per cylinder (the Misfires tile's other side, qm_cyltiming.js): each cylinder's ignition angle and the knock
         * control's mean retard (config.dme.ignCyl: DME8FF_R 4A49..4A4F, 554C), read only while that side shows on the Fuel
         * page; cylinders past the engine's own count (the misfire monitors' list) are not asked.
         */
        const cylT = new QMCylT.CylTiming();
        let cylView = 'mis', ignLogged = false;
        // the knock warning (qm_knock.js): the mean retard alone, read on load only, while a warning could show
        const knockW = new QMKnock.KnockWatch();
        let mhdTurn = null;      // what is due from MHD's memory (set with the tune, below)
        const knockOn = () => !!(dme.ignCyl && dme.ignCyl.knock) && settings.get('popups') !== false && settings.get('popupKnock') !== false && knockW.wants({ rpm: live.rpm, throttle: thrFresh() ? live.throttle : null });
        const knockCand = () => Object.assign({ at: 0, offset: 0 }, dme.ignCyl.knock);
        const ignOn = () => !!(dme.ignCyl && Array.isArray(dme.ignCyl.dids) && dme.ignCyl.dids.length);
        async function readIgnCyl() {
            const c = dme.ignCyl, n = Math.min(c.dids.length, misCyl || c.dids.length), ang = [];
            const L = c.dids.slice(0, n).map((did) => ({ did, bytes: c.bytes || 2, at: 0, signed: c.signed !== false, factor: c.factor || 0.1, offset: 0, min: c.min, max: c.max }));
            const kn = c.knock ? Object.assign({ at: 0, offset: 0 }, c.knock) : null, all = kn ? L.concat([kn]) : L;
            // (one after the other with nothing in between: the angles are compared with each other)
            for (let i = 0; i < n; i++) {
                if (!rd.has(L[i])) await rd.together(all.slice(i));
                ang.push(await rd.value('ign' + (i + 1), [L[i]]));
            }
            const knock = kn ? await rd.value('ignKnock', [kn]) : null;
            return ang.some(G.isNum) ? { ang, knock } : null;
        }
        /** Why the timing side has nothing, in plain words (the reply codes are in the log). */
        function ignWhy() {
            if (!link.p) return 'no diagnostic link';
            if (!link.available) return 'diagnostic link down';
            const did = ignOn() ? dme.ignCyl.dids[0] : '', r = Object.keys(rd.raws).filter((x) => x.split(':')[1] === did).map((x) => rd.raws[x]);
            if (!r.length) return 'reading...';
            if (r.every((x) => /NRC 31|NRC 11|NRC 12/.test(x.why || ''))) return 'not available on this car';
            return 'no answer from the engine unit';
        }
        async function readMisfire() {
            const counts = await readMasterMisfire();
            if (!counts) return null;
            // the counts came from the second unit itself, or by asking all units: nothing more to add
            if (misEcu !== (dme.misfire && dme.misfire.ecu != null ? dme.misfire.ecu : dme.ecu) || misMode === 'all') return counts;
            // a twin-unit engine whose master lists only its own bank: bank 2's after it (cylinders perBank + 1 ..)
            const m = dme.misfire || {};
            if (m.ecu == null && await twin.detect() && misCyl <= twin.perBank) {
                const more = await readSlaveMisfire(parseInt(m.tid || '0C', 16));
                if (more && more.length) return counts.concat(more);
                // its cylinders known but no answer this time: '-' for them, so the count of cells (and a Reset) stays
                if (Array.isArray(misSlave)) return counts.concat(misSlave.map(() => null));
            }
            return counts;
        }
        async function readMasterMisfire() {
            const m = dme.misfire || {}, tid = parseInt(m.tid || '0C', 16);
            if (misMode === null) {
                if (Date.now() < misRetryAt) return null;
                if (!(await findMisfire(m))) { misRetryAt = Date.now() + MIS_RETRY_MS; return null; }
                if (misMode !== 'all') log.info('misfire counter: at 0x' + hx(misEcu) + (misMode ? ' (UDS F6xx)' : ' (OBD 06)'));
            }
            const ecu = misEcu;
            if (!misCyl && misMode !== 'all') {
                // the engine unit's own list of its misfire monitors (MID A0) gives the cylinder count
                const sup = await rd.supported(ecu, 0xA0, misMode);
                let n = 0;
                while (sup && n < 12 && sup.indexOf(0xA2 + n) >= 0) n++;
                if (n) { misCyl = n; log.info('misfire counter: ' + n + ' cylinders (engine unit list)'); }
            }
            const counts = [];
            for (let c = 0; c < (misCyl || 12); c++) {
                if (c) await between();
                const res = await misMonitor(0xA2 + c);
                if (!res) {
                    // counting without the list: a refusal past cylinder 1 ends the engine; no reply is
                    // a missed round, not the end (it would cut a 6-cylinder short)
                    const r = rd.raws[rd.monitorKey(ecu, 0xA2 + c, misMode)];
                    if (misCyl || !c || !r || !/^NRC/.test(r.why)) return null;
                    break;
                }
                const tr = res.find((x) => x.tid === tid) || res[0];
                counts.push(tr.value >= 65535 ? null : tr.value);
            }
            if (!misCyl) { misCyl = counts.length; log.info('misfire counter: ' + misCyl + ' cylinders (counted)'); }
            return counts.length === misCyl ? counts : null;
        }
        /** Boost from the engine unit: charge / manifold pressure (absolute, kPa) minus outside air pressure. */
        async function readBoost() {
            await freshBaro();
            const m = await proofOf('boost', await rd.value('boost', dme.boost));
            return m === null ? null : (m - baro) / 100;
        }
        /*
         * Bank 2's boost on a twin-unit V8: the second engine unit (0x13) answers the same identifiers for its own
         * bank's turbo. Asked only while the master's SGBD index says two units, and Boost isn't set to Hide; only
         * the identifier bank 1 is read from (one request a round), with a short wait: a second unit that doesn't
         * answer (a head unit moved to another car, the unit asleep) mustn't hold up bank 1's readings.
         */
        const B2_MS = 600;
        const boost2List = (dme.boost || []).map((c) => Object.assign({}, c, { ecu: TwinDme.SLAVE, timeoutMs: B2_MS }));
        const boost2Wanted = () => boost2List.length > 0 && settings.get(SHOW.boost) !== 'off' && twin.on();
        async function readBoost2() {
            if (!await twin.detect()) return null;       // a twin answer kept from another car: not before the index says so
            await freshBaro();
            const c = boost2List[rd.pick.boost || 0];
            const m = await rd.value('boost2', [c]);
            const r = rd.raws[rd.key(c)];
            // the master's boost answered just before (this round, not an earlier one): whether the second unit answered
            // at all (a value or a refusal) goes to twin.slaveReply()
            if (fuelT.boost && fuelT.boost >= (fuelTry.boost || 0) && clk() - fuelT.boost < 3000) heard2(!!(r && r.bytes));
            // its first replies go to the log, to check the second unit's scaling against the master's
            if (r) logRaw('boost bank 2 ' + DidReader.label(c), r.bytes || r.why);
            return m === null ? null : (m - baro) / 100;
        }
        /** Outside air pressure (kPa), read again once a minute: boost = absolute pressure minus it. */
        async function freshBaro() {
            if (clk() - baroT > 60000) { baroT = clk(); const b = await rd.value('baro', dme.baro); if (b !== null) baro = b; }
        }
        /**
         * A target-vs-actual pair (PAIR): { target, actual }, or null while the target doesn't answer.
         * Boost comes as absolute kPa and is turned into bar above the outside air pressure;
         * air charge is in % as the engine unit sends it.
         */
        async function readPair(k) {
            const [tk, ak] = PAIR[k];
            // (a value past the end of its scale, as a big turbo makes them, is "none": the other half still counts)
            let target = await rd.value(tk, dme[tk]);
            const over = target === null && !!rd.none[tk];
            if (target === null && !over) return null;
            // (the boost shown everywhere is the actual one, quicker and with no end at 1.55 bar: not asked for a second time)
            const shownBoost = k === 'boostCtl' && G.isNum(live.boost) ? data().boost : null;
            if (G.isNum(shownBoost)) {
                await freshBaro();
                live[tk + 'Over'] = over;
                return { target: over ? null : (target - baro) / 100, actual: shownBoost };
            }
            let actual = await rd.value(ak, dme[ak]);
            if (k === 'boostCtl') actual = await proofOf(ak, actual);
            live[tk + 'Over'] = over; live[ak + 'Over'] = actual === null && !!rd.none[ak];
            if (k === 'boostCtl') {
                await freshBaro();
                target = target === null ? null : (target - baro) / 100;
                actual = actual === null ? null : (actual - baro) / 100;
            }
            return { target, actual };
        }
        /** Front axle torque from the transfer case (Nm); the raw reply goes to the log once per new value shape. */
        async function readLmv() {
            const v = await rd.value('lmvFront', xcfg.front);
            const c = xcfg.front[rd.pick.lmvFront || 0], r = c && rd.raws[rd.key(c)];
            if (r) logRaw('xDrive transfer case 22 DB32', r.bytes ? r.bytes.split(' ').slice(3, 11).join(' ') : r.why);
            return v;
        }
        /*
         * What is read from the engine unit now, and how often. An engine unit that takes one value a request answers about
         * four a second, so what nobody looks at doesn't take a place in the line:
         *   must    what the page on the screen (its tab) shows, what the cluster's design and the HUD show, a recording, a
         *           pull, and what the warnings, the pull report and the drag timer go by, each at the pace it needs
         *   spare   a point now and then for the charts of the pages not showing, and the misfire count: taken when nothing
         *           else is due (or, on a page that keeps the line full, one now and then in between, STARVED)
         * pollFuel() reads what has waited longest for its turn; more than the engine unit can answer and all of it comes
         * round a little slower, together. With the app closed and the cluster and the HUD off that leaves the pedal (on a car
         * that doesn't send it) every two seconds while it rolls, and the spare ones; the load brings the rest at once.
         */
        const seenNow = (t, now) => now - t < 1500;
        const SPARE = { iat: 20000, hpfp: 20000, lpfp: 20000, timing: 20000, boostCtl: 20000, load: 20000, egs: 30000, misfire: 120000 };
        const STARVED = 2.5, SPARE_GAP = 3000;
        /** { must: { what: ms }, spare: { what: ms } } */
        function needs(now) {
            const w = wants(now);
            // (a tool on the OBD port logging, qm_share.js: all of it slower, and far slower while nothing here needs it quickly)
            if (QMShare.state().shared) { const by = w.slow ? 4 : 1.4; Object.keys(w.must).forEach((k) => { w.must[k] *= by; }); }
            return w;
        }
        function wants(now) {
            const N = {}, S = {}, sharing = QMShare.state().shared, demoOn = usingDemo();
            // (a value set to Hide is not asked for at all)
            const has = (k) => (k === 'misfire' ? !!dme.misfire : (dme[PAIR[k] ? PAIR[k][0] : k] || []).length > 0), want = (k) => settings.get(SHOW[k]) !== 'off' && has(k);
            // (the quick ones quicker still where several come with one request)
            const many = !sharing && rd.most(dme.ecu) > 2, pace = (k, ms) => (many && ms <= 1500 && candsOf(k).length ? ms * 0.55 : ms);
            const add = (o, only) => { Object.keys(o).forEach((k) => { const ms = pace(k, o[k]); if ((only || has)(k) && !(N[k] <= ms)) N[k] = ms; }); };
            const needBoost = boostFromDme(), needB2 = boost2Wanted(), gearboxOk = G.isNum(live.gearbox) && trusted('gearbox'), noPedal = !pedalSent();
            const boost = (ms) => { if (needBoost || needB2) N.boost = Math.min(N.boost || ms, ms); if (needB2) N.boost2 = Math.min(N.boost2 || 2 * ms, 2 * ms); };     // (bank 2 is compared with bank 1 from the same identifier)
            // (no revs from the car just now, but it moves: running)
            const running = G.isNum(live.rpm) ? live.rpm > 400 : live.speed > 3, off = G.isNum(live.rpm) && live.rpm < 300, onFuel = seenNow(fuelSeen, now), onLive = seenNow(liveSeen, now), onDash = seenNow(qmSeen, now), pulling = !!(pulls && pulls.active());
            const onCluster = seenNow(clusterAt, now), logging = !!(logger && (logger.rec || seenNow(loggerSeen, now)));
            const quick = pulling || logging || onFuel || onLive || onDash || seenNow(engineSeen, now) || seenNow(chassisSeen, now);
            if (!sharing || !quick) {
                // the gearbox's own temperature: its tile on Thermals, and wherever the gearbox shows on a car whose signal gives none
                const onTherm = seenNow(thermSeen, now);
                if (onTherm || (!gearboxOk && (onDash || onFuel || onCluster))) add({ egs: onTherm ? 5000 : 10000 }, want);
                if ((dme.oil || []).length && Date.now() - oilCarT > 15000) N.oil = quick || onTherm ? 6000 : 15000;      // (while the car's own signal has none: a 330e sends none)
            }
            if (onDash && !sharing) { add({ iat: 4000, lambda: 600 }); if (noPedal) add({ throttle: 400 }); }
            if (onLive && liveTab === 'port') {
                add({ hpfp: 900, lpfp: 1500, iat: 4000 }, want);
                // (with a port kit the fuel's ethanol content, without one lambda in its place)
                if (settings.get('portInjection') === 'fitted') add({ ethanol: 15000 }); else add({ lambda: 900 }, want);
            } else if (onLive) {
                add({ iat: 4000, lambda: 900, boostCtl: 900 }, want);
                add({ wg: 900, wgDuty: 3000 });
                if (noPedal && !(fuelT.wg && now - fuelT.wg < OLD.wg * 1000)) add({ throttle: 1500 });      // (no reading of the wastegate: its place is worked out, from the pedal too)
            }
            if (onFuel) {
                add({ hpfp: 700, timing: 700, boostCtl: 1200, load: 1500, iat: 4000, lpfp: 3000 }, want);
                if (cylView === 'ign' && ignOn() && !sharing) N.ignCyl = 2500;                // (seven identifiers: only while that side shows)
                if ((cylView !== 'ign' || !misCyl) && !sharing) add({ misfire: 10000 }, want);
            }
            // (the engine unit's boost where the car sends none: what tells the load, and so a pull, with nothing showing)
            if (onDash || onLive || seenNow(engineSeen, now) || logging || pulling) boost(350); else if (needBoost && !off) boost(running ? 2000 : 4000);
            // a recording: its own channels; a pull: all the report and the Tune Analyser go by
            if (logging) {
                const ch = logger.channels(), on = (k) => ch.indexOf(k === 'egs' ? 'gearbox' : k) >= 0 && has(k);
                add({ lambda: 600, timing: 700, hpfp: 800, wg: 1000, lpfp: 1500, iat: 1500 }, on); if (!gearboxOk) add({ egs: 4000 }, on); if (noPedal) add({ throttle: 700 }, on);
            }
            // (an engine unit that takes one value a request answers four a second: during a pull what it is judged by goes
            // first and the page's other values wait, or all of it comes round only every three seconds)
            const lone = pulling && rd.most(dme.ecu) < 2;
            if (lone) ['egs', 'misfire', 'ethanol', 'wgDuty', 'oil'].forEach((k) => { if (N[k]) N[k] *= 6; });
            if (lone && !onFuel && N.iat) N.iat *= 2;
            if (pulling) { add(lone ? { lambda: 500, hpfp: 1200, timing: 650, boostCtl: 1800, wg: 4000, load: 5000, lpfp: 4000, iat: 5000 }
                : { lambda: 500, hpfp: 800, timing: 800, boostCtl: 1200, wg: 1800, load: 3000, lpfp: 2500, iat: 2500 }); if (noPedal) add({ throttle: lone ? 1000 : 700 }); }
            // the transfer case: with the xDrive card on the screen, while the car's own split is missing
            if (!sharing && seenNow(chassisSeen, now) && xcfg.front.length > 0 && settings.get('xdrive') !== 'off' && !(G.isNum(live.splitRear) && Date.now() - splitAt < SPLIT_STALE)) N.lmv = 350;
            // the charts of the pages not showing: nothing with the engine off, during a pull or beside another tool
            if (!sharing && !pulling && !off && !demoOn) Object.keys(SPARE).forEach((k) => { if (!N[k] && want(k)) S[k] = SPARE[k]; });
            const out = { must: N, spare: S, slow: !quick };
            if (demoOn || !running) return out;
            // the cluster: what its design shows, whatever page the screen has, BMW's own map too
            if (onCluster) {
                const q = clusterShows ? DESIGN[clusterShows] || LTI : {};
                Object.keys(q).forEach((k) => { if (k !== 'throttle' || noPedal) add({ [k]: q[k] }); });
            }
            if (sharing) return out;
            // (the pull report and the Tune Analyser go by it too)
            if (knockOn() || (pulling && dme.ignCyl && dme.ignCyl.knock)) N.knock = lone ? 800 : 500;
            /*
             * The throttle on a car that doesn't send its pedal (no AcceleratorPedal service: an M340i with iDrive 8): the
             * pull report, the shift call, the drag timer, the knock warning and the Boost Predictor all go by it, on any page.
             * (The boost and the torque, which the car sends by itself, tell the load; standing, nothing goes by the pedal.)
             */
            if (noPedal) {
                if (loaded() || pulling || (drag && drag.running())) add({ throttle: lone ? 1000 : 800 });
                else if (!(G.isNum(live.speed) && live.speed < 1)) add({ throttle: 2000 });
                // (the torque tells of a lift, and the pedal is read then: the pull's other values have its turns)
                if (lone && now - tqAt < 1500) N.throttle = 2000;
                if (drag && drag.asks(thrMono)) add({ throttle: 200 });       // (none yet since the run began)
            }
            Object.keys(S).forEach((k) => { if (N[k]) delete S[k]; });
            return out;
        }
        /**
         * How late each value is: 1 = due now, 2 = waited twice as long as it should. The latest first: [must, spare].
         * What was read now and then and is suddenly wanted quickly (a pull begins, a page opens) has not been late all that
         * time: while what is there still counts, it is due from then on, LEAD early. So the quick ones go first and come round
         * again before the slow ones, and what has nothing to show, or is too old to, goes before all.
         */
        const upAt = clk(), LEAD = 2500, wasPace = {}, since = {};
        function turns(now) {
            const w = needs(now), N = w.must;
            Object.keys(wasPace).forEach((k) => { if (!N[k]) delete wasPace[k]; });
            Object.keys(N).forEach((k) => { if (!(wasPace[k] <= N[k] * 1.4)) since[k] = now; wasPace[k] = N[k]; });
            const from = (k) => (OLD[k] && fuelT[k] && now - fuelT[k] < OLD[k] * 1000 ? Math.max(fuelTry[k] || 0, since[k] - N[k] - LEAD) : k === 'knock' && knockW.half(now) ? 0 : fuelTry[k] || 0);
            const of = (L, t0) => Object.keys(L).filter((k) => !rests(k)).map((k) => [k, (now - t0(k)) / L[k], L[k]]).sort((a, b) => b[1] - a[1]);
            return [of(N, from), of(w.spare, (k) => fuelTry[k] || upAt - w.spare[k])];       // (a spare one never read yet: due from the start, but behind the rest)
        }
        /** The link is another part's just now: the Fault codes page, the light control, a tune command. */
        // (one that is never done with it, whatever went wrong there, has it for three minutes: every reading waits meanwhile)
        const HELD_MAX = 180000;
        let heldBy = '', heldAt = 0, heldTold = false;
        const linkHeld = () => {
            if (stopAllOn || QMShare.quiet() || (lights && lights.running)) return true;
            const by = faults && faults.busy ? 'the fault scan' : lights && lights.finding ? 'the light finder' : tuneBusy() ? 'a tune command' : '';
            if (by !== heldBy) { heldBy = by; heldAt = clk(); heldTold = false; }
            if (!by) return false;
            if (clk() - heldAt < HELD_MAX) return true;
            if (!heldTold) { heldTold = true; log.warn('engine unit: ' + by + ' not done after ' + HELD_MAX / 60000 + ' minutes, reading on'); }
            return false;
        };
        // the identifier each value is read from now, where that can go into a request with others (kit/dids.js together())
        const candOf = (name) => { const c = (dme[name] || [])[rd.pick[name] || 0]; return c && (c.ecu == null || c.ecu === dme.ecu) && rd.joins(c) ? c : null; };
        const ALONE = { lmv: 1, boost2: 1, misfire: 1, ignCyl: 1, egs: 1 };
        const candsOf = (k) => (ALONE[k] ? [] : k === 'knock' ? [knockCand()].filter((c) => rd.joins(c)) : (k === 'boostCtl' && G.isNum(live.boost) ? ['boostTarget'] : PAIR[k] || [k]).map(candOf).filter(Boolean));
        let lastGood = 0;
        /** One value (or pair, or set) read, checked and shown. */
        async function readKey(k) {
            fuelTry[k] = clk();
            const v = k === 'boost' ? await readBoost() : k === 'boost2' ? await readBoost2() : k === 'misfire' ? await readMisfire() : k === 'ignCyl' ? await readIgnCyl()
                : k === 'lmv' ? await readLmv() : k === 'knock' ? await rd.value('ignKnock', [knockCand()]) : PAIR[k] ? await readPair(k) : await rd.value(k, dme[k]);
            if (k === 'egs' || k === 'timing') { const c = dme[k][rd.pick[k] || 0], r = c && rd.raws[rd.key(c)]; if (r) logRaw(k === 'egs' ? 'EGS' : 'timing', r.bytes || r.why); }
            // the first replies of the target / actual identifiers go to the log, to check their scaling
            if (PAIR[k]) PAIR[k].forEach((x) => { const c = (dme[x] || [])[rd.pick[x] || 0], r = c && rd.raws[rd.key(c)]; if (r) logRaw(x + ' ' + DidReader.label(c), r.bytes || r.why); });
            if (v === null) {
                // (answered, but there is no such value just now, lambda in a fuel cut: nothing to show, and nothing wrong with
                // the reading, which three in a row put off for half a minute: lambda did that after every longer coast)
                if (rd.none[PAIR[k] ? PAIR[k][0] : k]) { fuelT[k] = clk(); fuelFail[k] = 0; if (!PAIR[k]) live[k] = null; if (k === 'boost') { live.boostDme = null; updBoost(); } } else fuelFail[k] = (fuelFail[k] || 0) + 1;
                return;
            }
            fuelT[k] = clk(); fuelFail[k] = 0;
            // (the engine unit answers again after a while without a word: the others don't sit out their rest)
            if (fuelT[k] - lastGood > 4000) Object.keys(fuelFail).forEach((x) => { if (fuelT[x]) fuelFail[x] = 0; });
            lastGood = fuelT[k];
            if (k === 'oil' && Date.now() - oilCarT < 15000) return;      // the car's own value came meanwhile
            if (k === 'throttle') { thrAt = fuelT[k]; thrMono = mono(); put('throttle', Math.min(100, v)); return; }      // (its highest step works out a hair over 100)
            if (k === 'knock') { live.knock = Math.abs(v); if (!knockOn()) return; const was = knockW.at; knockW.feed(v, data(), Date.now()); knockW.heard(knockW.at === was ? fuelT[k] : 0); if (knockW.at !== was) logRaw('knock retard on load', v); return; }
            if (k === 'lmv') { live.lmvFront = v; lmvAt = lastCar = Date.now(); if (v > 20) markAwd(); return; }       // (torque going to the front axle)
            if (k === 'ignCyl') {
                if (!ignLogged) { ignLogged = true; logRaw('ignition per cylinder', v.ang.map((a) => (G.isNum(a) ? a.toFixed(1) : '-')).join(' ') + ' · knock retard ' + v.knock); }
                cylT.feed(v, data(), Date.now()); return;
            }
            if (k === 'misfire') { logRaw('misfires', v); live.misfire = v; misTally.counts(v); lastCar = Date.now(); remember(['misfire']); return; }
            if (PAIR[k]) { if (v.target !== null) put(PAIR[k][0], v.target); else delete live[PAIR[k][0]]; if (v.actual !== null) put(PAIR[k][1], v.actual); else delete live[PAIR[k][1]]; return; }
            put(k === 'boost' ? 'boostDme' : k, v);
        }
        /*
         * One turn: the value that has waited longest, and with it, where the engine unit takes several identifiers in one
         * request, the next ones due soon. Returns how long (ms) until the next is due, 0 = right away.
         */
        let spareAt = 0;
        async function turn(single) {
            const now = clk(), q = turns(now), M = single ? q[0].filter((x) => !SETS[x[0]]) : q[0], E = single ? [] : q[1];
            const must = M.length > 0 && M[0][1] >= 1, spare = E.length > 0 && (must ? E[0][1] >= STARVED && now - spareAt > SPARE_GAP : E[0][1] >= 1);
            const T = spare ? E.slice(0, 1).concat(M, E.slice(1)) : M.concat(E);
            if (spare) spareAt = now;
            if (!T.length) return 250;
            if (T[0][1] < 1) return T.reduce((a, x) => Math.min(a, (1 - x[1]) * x[2]), 250);
            const go = [T[0][0]], most = QMShare.state().shared ? 1 : rd.most(dme.ecu), L = candsOf(T[0][0]);
            if (most > 1 && L.length) {
                for (let i = 1; i < T.length && L.length < most; i++) {
                    const c = T[i][1] > 0.4 ? candsOf(T[i][0]) : [];
                    if (c.length && L.length + c.length <= most) { L.push.apply(L, c); go.push(T[i][0]); }
                }
                // (nothing came of it: the first on its own, the others when it is their turn)
                if (L.length > 1 && !(await rd.together(L))) go.length = 1;
            }
            for (const k of go) await readKey(k);
            return 0;
        }
        // (a set of six or seven requests, a second and a half: what the screen needs meanwhile goes between the misfire counts)
        const SETS = { misfire: 1, ignCyl: 1 };
        async function between() { if (!QMShare.state().shared && !linkHeld()) await turn(true); }
        // (should a turn ever not come to its end, the next begins without it after a minute: nothing else reads the engine unit)
        let turnNo = 0, turnAt = clk(), pollT = null;
        const pollSoon = () => { if (pollT) { clearTimeout(pollT); pollT = setTimeout(pollFuel, 0); } };       // (waiting for the next to be due: look now)
        setInterval(() => {
            if (clk() - turnAt < 60000) return;
            log.warn('engine unit: a reading not finished after a minute, going on with the next');
            turnNo++; turnAt = clk(); pollFuel();
        }, 10000).unref();
        async function pollFuel() {
            pollT = null;
            let wait = 250;
            const mine = turnNo;
            turnAt = clk();
            try {
                const sharing = QMShare.state().shared;
                if (linkHeld()) wait = 500;       // (the transport takes one request at a time)
                else if (link.parked()) wait = 1000;       // (the car locked and left, or the head unit off: nothing goes out, kit/diag.js, and nothing is counted as failed)
                else if (link.available) {
                    const mt = mhdTurn && !sharing && mhdTurn();
                    if (mt) await mt();
                    const due = await turn();
                    wait = due ? Math.max(15, Math.min(250, due)) : sharing ? 150 : 15;         // (a tool on the OBD port has its turns too: qm_share.js)
                }
            } catch (e) { log.warn('engine unit poll: ' + (e && e.stack || e)); wait = 1000; }
            if (mine === turnNo) pollT = setTimeout(pollFuel, wait);
        }
        setTimeout(pollFuel, 1000);
        /** Why a fuel value is missing, for its tile. */
        function fuelWhy(k) {
            if (QMShare.quiet()) return QMShare.state().manual ? 'paused: MHD logging' : 'paused: OBD tool';
            if (!link.p) return 'no diagnostic link';
            if (!link.available) return 'diagnostic link down';
            const r = k === 'misfire' ? Object.keys(rd.raws).filter((x) => /MID A2|F6A2/.test(x)).map((x) => rd.raws[x])
                : (dme[PAIR[k] ? PAIR[k][0] : k] || []).map((c) => rd.raws[rd.key(c)]).filter(Boolean);
            if (!r.length) return 'reading...';
            // plain words on the tile; the reply codes are in the log
            if (r.every((x) => /NRC 31|NRC 11|NRC 12/.test(x.why))) return 'not available on this car';
            if (k === 'misfire' && misMode === null) return 'not available on this car';
            return /NRC|refused|reply/.test(r[0].why) ? 'no reading from the engine unit' : r[0].why || 'no data';
        }

        // 1 Hz history sampler for the thermal traces
        setInterval(() => {
            const d = data();
            const demoOn = usingDemo(), fuelOk = (k) => demoOn || (fuelT[k] && clk() - fuelT[k] < CHART_MS);
            // (a page's own value is gone sooner, OLD: the chart keeps the last point until the next, which on another page takes a while)
            const at = (k) => { const v = demoOn ? d[k] : live[k]; return v == null ? null : v; };
            Object.keys(hist).forEach((k) => {
                let v = d[k] == null ? null : d[k];
                const fk = GROUP[k] && PAIR[GROUP[k]] ? GROUP[k] : k;
                if (FUEL.indexOf(fk) >= 0) v = fuelOk(fk) ? at(k) : null;
                if (k === 'iatRise') v = fuelOk('iat') && G.isNum(at('iat')) && G.isNum(d.ambient) ? at('iat') - d.ambient : null;
                hist[k].push(v); if (hist[k].length > HIST_SEC) hist[k].shift();
            });
        }, 1000);

        /* ---------- units ---------- */
        const T = (c) => (c == null ? null : settings.get('tempUnit') === 'f' ? c * 9 / 5 + 32 : c);
        const tU = () => (settings.get('tempUnit') === 'f' ? '°F' : '°C');
        const pressU = () => PRESS[settings.get('pressUnit')] || PRESS.bar;
        const P = (b) => (b == null ? null : b * pressU()[0]);
        const Pt = P;
        const pU = () => pressU()[1];
        const V = (k) => (k == null ? null : settings.get('speedUnit') === 'mph' ? k * 0.621371 : k);

        /* ---------- drawing ---------- */
        // the app's one look: M Sport (the BMW M cluster's style: M blue / red / white on navy glass, Michroma numbers and Inter text,
        // the plain-white Schnimo badge). The kit theme setting stays hidden and is held on M Sport (a theme picked
        // before, Gold included, is set back).
        const applyStyle = () => {
            QMStyle.enable(true); QMFont.enable(true);
            if (settings.get('theme') !== 'qm_msport') settings.set('theme', 'qm_msport');
        };
        applyStyle();
        settings.onChange((k) => { if (k === 'theme') applyStyle(); });
        // (the Engine page made way for Live view: a page saved as engine opens Live view)
        const pageIdx = (v) => Math.max(0, PAGES.indexOf(v === 'engine' ? 'live' : v));
        let page = pageIdx(settings.get('page'));
        const trail = [];

        const GO = '#2fd27a';

        /** G20-style frame: tab bar with the page names along the top. */
        const TAB_NAMES = () => ['Dash', 'Exhaust & Tune', 'Live view', 'Thermals', 'Fuel & ignition', 'Datalogger', 'Tune Analyser', 'Fault codes'].concat(mixOn() ? ['Fuel mix'] : []);
        const SIDE_ITEMS = () => [['DASH', 'dash'], ['EXHAUST', 'exhaust'], ['LIVE', 'turbo'], ['THERMALS', 'thermal'], ['FUEL', 'fuel'], ['LOGGER', 'logger'], ['TUNE', 'tune'], ['FAULTS', 'faults']]
            .concat(mixOn() ? [['MIX', 'mix']] : []).concat([['SETTINGS', 'settings']]).map((a) => ({ name: a[0], icon: a[1] }));
        /*
         * The design's page rail on the left (qm_side.js), in the room iDrive 8 leaves left of the centred page;
         * null where there is no such room (or setting sideNav off): the tabs along the top then.
         */
        const SIDE_W = 132;
        function sideRoom(cv) {
            if (settings.get('sideNav') === false || settings.get('dashFull') === false) return null;
            if (ctx.display && ctx.display.sheet) return side;     // (the settings open: as it was)
            const pl = cv.place;
            if (!pl || !pl.full || !(pl.scale > 0)) return null;
            const mL = Math.floor(pl.ox / pl.scale);
            if (mL < (ctx.display && ctx.display.headOff ? 60 : 100)) return null;     // (some give, so it doesn't flip back and forth)
            const w = Math.min(SIDE_W, mL), ext = Math.max(0, Math.min(200, cv.extra || 0));
            return { w, mL, s: pl.scale, oy: pl.oy, W: Math.floor(pl.w / pl.scale), bottom: G.BOTTOM + ext };
        }
        const obdBadge = () => { const s = QMShare.state(); return s.manual ? 'MHD LOGGING' : s.shared ? 'OBD SHARED' : ''; };
        let side = null;
        function drawSidePage(cv) {
            if (!side) return;
            cv.xf(side.s, 0, side.oy);
            QMSide.drawSide(cv, G, { s: side.s, oy: side.oy, w: side.w, top: G.TOP, bottom: side.bottom, items: SIDE_ITEMS(), sel: showSet ? pageCount() : page, focus: (function () { const m = /^tgt:side\.(\d+)$/.exec(ctx.display && ctx.display.focusKey || ''); return m ? +m[1] : -1; })(),   // the icon the controller is on (the kit's display keeps it)
                offX: -side.mL, glow: settings.get('logoSweep') !== false, chip: obdBadge(), chipTap: () => { log.info('obd share: badge tapped, reading again'); QMShare.free(); if (settings.get('mhdLog') === true) settings.set('mhdLog', false, 'user'); return render(); },
                pick: (i) => {
                    QMMotion.pulse('rail.' + i);     // the press answers on the icon (qm_side.js)
                    if (i >= pageCount()) { showSet = true; return render(); }   // SETTINGS: the Schnimo settings page
                    showSet = false; page = i; return render();
                } });
            cv.xf();
        }
        function header(cv, t) {
            // with the rail the kit shows no header (app.json "header": false); its tabs come back over the settings
            G.frame(cv, t, TAB_NAMES(), page, [usingDemo() && { text: 'DEMO' }, obdBadge() && { text: obdBadge() }]);
            const compact = !side && TAB_NAMES().length > 6, sh = !!obdBadge();
            // (the tabs fill the header, iDrive 7: with the OBD SHARED badge there is no room left for the Schnimo badge)
            if (!cv.chrome && !(compact && sh)) QM.drawBrand(cv, t, 1576 - (usingDemo() ? 106 : 0) - (sh ? 168 : 0), G, compact);   // (iDrive 7: the badge alone, clear of the tabs)   // the kit's own header (chrome) shows the app's name itself
        }

        /*
         * The sport display's power is checked at rest: a car that sends a high % while it stands with the engine
         * making no torque (an XM, a plug-in hybrid, showed 285 hp parked: its sport display isn't 0-100 % of the
         * engine) doesn't mean what Schnimo reads, so torque x rpm takes over for the drive.
         */
        /*
         * And at the top: 100 % is all the sport display knows, the car's power as BMW sold it (the setting Max power). With
         * more boost than that it stood at 100 % while the engine made more, so once torque x rpm goes well past it, that is
         * shown, from then on and on every later drive.
         */
        let sportRestAt = 0, sportOff = !!seen.powerPast;
        function sportPlausible(d) {
            if (sportOff || usingDemo() || !G.isNum(d.powerPct)) return !sportOff;
            const now = Date.now(), rest = G.isNum(d.speed) && d.speed < 1 && (!G.isNum(d.throttle) || d.throttle < 5) && (!G.isNum(d.torque) || Math.abs(d.torque) < 40);
            if (rest && d.powerPct >= 15) {
                if (!sportRestAt || now < sportRestAt) sportRestAt = now;
                else if (now - sportRestAt > 3000) { sportOff = true; log.info('power: the sport display says ' + Math.round(d.powerPct) + ' % at rest (torque ' + (G.isNum(d.torque) ? Math.round(d.torque) : '-') + ' Nm): torque x rpm used for this drive'); }
            } else sportRestAt = 0;
            return !sportOff;
        }
        /** Power in kW: { kw, calc } (calc = estimated from torque x rpm, no sport-display data). */
        function power(d) {
            if (!sportOff && !usingDemo() && settings.get('powerSource') !== 'calc' && d.powerPct >= 98 && G.isNum(d.powerCalc) && d.powerCalc > 1.08 * settings.get('maxPower')) {
                sportOff = true; remember(['powerPast']);
                log.info('power: the sport display is at its end (' + Math.round(d.powerPct) + ' %), torque x rpm says ' + Math.round(d.powerCalc) + ' kW: that is shown from now on');
            }
            const useSport = settings.get('powerSource') !== 'calc' && G.isNum(d.powerPct) && sportPlausible(d);
            if (useSport) return { kw: d.powerPct / 100 * settings.get('maxPower'), calc: false };
            return { kw: G.isNum(d.powerCalc) ? d.powerCalc : null, calc: true };
        }
        const PW = (kw) => (G.isNum(kw) ? kw * ({ kw: 1, hp: 1.34102, ps: 1.35962 }[settings.get('powerUnit')] || 1) : null);
        const pwU = () => ({ kw: 'kW', hp: 'hp', ps: 'PS' }[settings.get('powerUnit')] || 'kW');
        // torque: the car sends Nm; lb-ft or kgm on request (1 Nm = 0.737562 lb-ft = 1 / 9.80665 kgm)
        const TQ = (nm) => (G.isNum(nm) ? nm * ({ nm: 1, lbft: 0.737562, kgm: 1 / 9.80665 }[settings.get('torqueUnit')] || 1) : null);
        const tqU = () => ({ nm: 'Nm', lbft: 'lb-ft', kgm: 'kgm' }[settings.get('torqueUnit')] || 'Nm');
        /**
         * End of the torque bar. kgm: the "Torque gauge max (kgm only)" setting as it is (40 = a 0-40 kgm bar);
         * its default 100 is the Nm scale's end in kgm (900 Nm = 91.8 kgm, rounded up), as before this setting.
         * Nm / lb-ft: as the original app, 900 Nm in the unit shown, rounded up (the setting is ignored).
         */
        function tqScale() {
            if (settings.get('torqueUnit') === 'kgm') {
                const m = settings.get('maxTorqueKgm') || 100;
                return { max: m, niceMax: false, step: m <= 25 ? 5 : m <= 50 ? 10 : 20 };
            }
            return { max: TQ(900), niceMax: true };
        }

        /**
         * { letter, num, est } for the gear readout, or null without any gear information.
         * P / R / N come from the selector position: the gear field says N_OR_P for both P and N,
         * and while stopped in D (no gear engaged yet) it says N_OR_P too - that shows as D.
         */
        function gearText(d) {
            const st = d.stage, m = d.gearMode || d.program;
            if (st === 'P' || st === 'R' || st === 'N') return { letter: st, num: '', est: false };
            let g = d.gear, est = false;
            if (!G.isNum(g)) { g = d.gearGuess; est = true; }
            const letter = m === 'S' || m === 'M' ? m : 'D';
            if (!G.isNum(g)) return st === 'D' ? { letter, num: '', est: false } : null;
            if (g < 0) return { letter: 'R', num: '', est };
            if (g === 0) return st === 'D' ? { letter, num: '', est } : { letter: m === 'P' ? 'P' : 'N', num: '', est };
            return { letter, num: String(g), est };
        }

        /** Speed + gear card; tall = the full-height card of the Engine page without boost. */
        function speedCard(cv, t, d, x, y, w, h) {
            const tall = h > 300, sz = tall ? 150 : 96, gz = tall ? 230 : 120;
            const p = G.panel(cv, t, x, y, w, h, 'Speed');
            const sp = V(G.hold('speed', d.speed, 1000 / settings.get('speedRate'))), sy = tall ? y + 220 : y + 160;
            const sw = cv.text(G.fmt(sp, 0), x + 22, sy, sz, sp == null ? t.dim : t.text, { font: 'num' });
            cv.text(settings.get('speedUnit') === 'mph' ? 'mph' : 'km/h', x + 30 + sw, sy, tall ? 34 : 26, t.dim);
            // gear: D / S / M + number (R, N, P alone)
            const gr = gearText(d), gy = tall ? p.y + p.h - 30 : y + 162;
            if (gr) {
                const nw = gr.num ? cv.text(gr.num, x + w - 24, gy, gz, t.text, { align: 'right', font: 'gear' }) : 0;
                cv.text(gr.letter, x + w - 28 - nw, gy, gz, gr.letter === 'M' ? t.crit : gr.letter === 'S' ? t.accent : t.dim, { align: 'right', font: 'gear' });
                if (gr.est) cv.text('Est.', x + w - 24, y + 36, 22, t.dim, { align: 'right', font: 'bold', spacing: 0.3 });
            }
        }

        /** The rpm the cold zone starts at while the oil is cold (setting coldZone), or null. */
        function coldZone(oil, red) {
            if (settings.get('coldZone') === false || !G.isNum(oil) || oil >= 80 || !G.isNum(red)) return null;
            const cold = Math.min(engine.value('coldLimit', { diesel: 3000, petrol: 4500 }), red);
            const z = Math.round((cold + (red - cold) * G.clamp((oil - 30) / 50, 0, 1)) / 50) * 50;
            return z < red ? z : null;
        }

        function drawQmPage(cv, t, d) {
            qmSeen = clk();
            // keep the transfer-case (front-axle torque) read alive while the Dash's xDrive card is showing
            if (QM.rightIsXdrive()) chassisSeen = clk();
            if (!usingDemo()) d.brakeOn = Date.now() - brakeAt < 2000 ? live.brakeOn : null;
            const pk = usingDemo() ? demoPeak : peak;
            raise(pk, 'boost', d.boost);
            const pu = settings.get('pressUnit'), bm = BOOST_MAX[settings.get('boostMax')] || BOOST_MAX['2.55'];
            QM.drawQm(cv, t, d, {
                G, P, pU: pU(), pDec: pressU()[2], T, tU: tU(), V, vU: settings.get('speedUnit') === 'mph' ? 'mph' : 'km/h',
                red: engine.redline(), max: engine.scaleMax(), boostMax: pu === 'psi' ? bm[1] : pu === 'kpa' ? bm[2] : bm[0],
                gearText, peakBoost: settings.get('peaks') ? pk.boost : null, xd: xdriveSplit(d), demo: usingDemo(),
                // the upshift call, 3 s; while the turbo cool-down counts, its time (and OK TO SWITCH OFF) in its place
                shiftCall: (coolDown && coolDown.call()) || (pulls && settings.get('pullCoach') !== false ? pulls.call() : null),
                torque: TQ(d.torque), torqueU: tqU(), power: PW(power(d).kw), powerU: pwU(),
                full: settings.get('dashFull') !== false, left: side ? side.w : 0, dy: QMMotion.dy(),
                layout: settings.get('dashLayout'),
            });
        }

        /* ---- Exhaust & Tune (qm_exhaust.js): the flap and the MHD tune ---- */
        const liveRpm = () => (usingDemo() || !G.isNum(live.rpm) ? null : live.rpm);
        const flap = new FlapController(ctx);
        // (Stop all: the flap only ever goes back to the car, whoever asks - a press, the driving-mode link, the hold)
        const setMode0 = flap.setMode.bind(flap);
        flap.setMode = (m) => (stopAllOn && m !== 'OEM' ? Promise.resolve(flap.state) : setMode0(m));
        const tune = new TuneControl(ctx, { rpm: liveRpm });
        tuneBusy = () => tune.busy || !!(flap.state && flap.state.busy);       // (the fuel poll steps aside for a flap command too)
        // MHD's active map and flap setting as the engine unit has them (mhd.js; its own menu changes them too), in the engine
        // unit poll's turn: every 2 s with the Exhaust & Tune page on, every 6 s where the Port tab, the Fuel mix or the menu
        // on the HUD shows them, and once at the start; not while nothing does (up to thirteen requests a time, one byte
        // each on some software). And the finder (qm_mhdfind.js)
        const finder = new QMFind.Finder({ log, dir: path.join(ctx.dataDir, 'logs'), link: () => tune.link });
        let mhdT = 0, mhdSeen = 0, mhdPort = 0, mhdFlap = null, mhdFlapT = 0, mhdNamed = false, mhdEth = null, mhdEthT = 0;
        async function readMhd() {
            mhdT = Date.now();
            await tune.readMap();
            // (software MHD's addresses are not known for: its number to the log, once)
            if (tune.link && mhdMemory(tune.link).known === false && !mhdNamed) { mhdNamed = true; await QMFind.logSoftware(tune.link, log); }
            // (read one byte at a time, that is four requests: what the screen needs goes in between)
            const single = tune.link && mhdMemory(tune.link).single && !mhdMemory(tune.link).dyn, gap = () => (single ? between() : null);
            await gap();
            const m = tune.link && tune.link.available ? await mhdMemory(tune.link).read('flap') : null;
            await gap();
            if (m !== null) { mhdFlap = ['OEM', 'OPEN', 'CLOSED'][m]; mhdFlapT = Date.now(); } else if (Date.now() - mhdFlapT > 30000) mhdFlap = null;
            // (its flex fuel values: the share of ethanol the sensor reads and the one the tune runs on)
            const mm = tune.link && tune.link.available ? mhdMemory(tune.link) : null, active = mm ? await mm.read('active') : null; await gap(); const sensor = mm ? await mm.read('sensor') : null;
            if (active !== null || sensor !== null) {
                if (!mhdEth) log.info('MHD ethanol: tune ' + active + ' %, sensor ' + sensor + ' %');
                mhdEth = { active, sensor }; mhdEthT = Date.now();
            }
        }
        /** MHD's ethanol values while they are fresh: { active, sensor } (either may be null) or null. No sensor and no flex fuel: null. */
        const ethNow = () => {
            if (usingDemo()) return tune.tuner === 'mhd' ? { active: 58, sensor: 60 } : null;
            return tune.tuner === 'mhd' && mhdEth && Date.now() - mhdEthT < 45000 && (mhdEth.active || mhdEth.sensor) ? mhdEth : null;
        };
        /** Why there is no ethanol value with an MHD tune, in plain words (null: nothing to say). */
        const ethWhy = () => {
            const mm = tune.tuner === 'mhd' && tune.link && tune.link.available ? mhdMemory(tune.link) : null;
            if (!mm || mm.known === null) return null;
            if (!mm.known || !mm.flex) return 'not known for this engine software';
            return mhdEth && Date.now() - mhdEthT < 45000 ? 'MHD reports 0 %: no flex fuel' : null;
        };
        mhdTurn = () => {
            const now = Date.now();
            if (stopAllOn || usingDemo() || tune.tuner !== 'mhd' || !tune.link || !tune.link.available || tune.busy) return null;
            // (not during a recording: the link is its own)
            const find = () => { const d = data(); return { rpm: d.rpm, boost: d.boost, throttle: d.throttle, speed: d.speed, lpfp: d.lpfp, ethanol: ethNow() ? ethNow().sensor : d.ethanol }; };
            if (finder.on && !(logger && logger.rec) && finder.due(now, find())) return () => finder.sweep(find).then(() => { if (!finder.on && settings.get('mhdFind')) settings.set('mhdFind', false, 'app'); });
            const every = now - mhdSeen < 1500 ? 2000 : now - mhdPort < 1500 || (hudMenu && hudMenu.view()) ? 6000 : 0;
            return !mhdT || (every && now - mhdT >= every) ? readMhd : null;
        };
        const finderSet = () => { const on = settings.get('mhdFind') === true && settings.get('portInjection') === 'fitted'; if (on && !finder.on) finder.start(); else if (!on) finder.stop(); };
        const autoFlap = new AutoFlap({ controller: flap, get: (k) => settings.get(k), set: (k, v) => settings.set(k, v), rpm: liveRpm, log, onChange: () => {} });
        flapShut = () => autoFlap.desired === 'CLOSED';       // (handed back over a rev limit: the revs quickly)
        let flapAngle = 0.18;
        const flapPress = (mode) => () => (stopAllOn && mode !== 'OEM' ? Promise.resolve() : autoFlap.press(mode)).catch((e) => log.warn('flap: ' + (e && e.message || e)));
        const tuneAct = (fn) => () => (stopAllOn ? Promise.resolve() : fn()).catch((e) => log.warn('tune: ' + (e && e.message || e)));
        const exActs = {
            oem: flapPress('OEM'), open: flapPress('OPEN'), close: flapPress('CLOSED'), drive: flapPress('DRIVE'),
            map: (n) => tuneAct(() => tune.setMap(n)), cooling: (on) => tuneAct(() => tune.setCooling(on)),
            // (no MHD: SET UP MHD opens Settings on the Tuning software choice)
            mhdSettings: () => { showSet = true; setState.group = 'Quick settings'; setState.page = 0; setState.pick = 'tuner'; setState.pickPage = 0; return render(); },
        };
        /*
         * Steering-wheel shortcut (qm_wheel.js, Off unless turned on in Settings): hold the cruise Cancel key and Schnimo
         * switches the exhaust flap or the MHD map, Sport on / back (experimental), starts / stops (or marks) a log, Max
         * Cooling, the cabin light, the boost light, the cluster widget or the HUD. Only while the car's live data is there (ignition on), never
         * while Stop all is on; the flap and the map go through the same presses as the screen's buttons.
         */
        /*
         * Sport on / back (wheel action 'sport', experimental): the car's own driving-mode switch, as its button does
         * (FES fesVehicleDynamicSwitchHMI, the setter the MGU App Kit's eDrive uses for a plug-in hybrid's modes). The
         * mode asked for is written in the form the car reports its modes in (a number, a PHEV_ name or a name), and
         * the way back is the mode the car was in before, exactly as it reported it.
         */
        let fesSub = null, sportBack = null;
        const isSport = (m) => { const n = Number(m); return m != null && (String(m).trim() !== '' && !isNaN(n) ? (n >= 1 && n <= 3) || n === 15 || n === 16 || n === 23 || n === 28 : /SPORT|BOOST/i.test(String(m))); };
        const sportValue = (m) => { const n = Number(m); return m != null && String(m).trim() !== '' && !isNaN(n) ? (n >= 15 ? 15 : 1) : /^PHEV_/.test(String(m)) ? 'PHEV_SPORT_STANDARD' : 'SPORT_DYNAMIC'; };
        async function sportToggle() {
            if (!fesSub || !fesSub.proxy || typeof ctx.signals.set !== 'function') return 'drive mode: not reachable on this car';
            if (driveNow == null) return 'drive mode: the car has not reported one yet';
            // the way back: the mode before; after a restart in Sport (not known), Comfort when the car reports numbers
            const n = Number(driveNow), plain = String(driveNow).trim() !== '' && !isNaN(n) && n >= 1 && n <= 3;
            const on = isSport(driveNow), target = on ? (sportBack != null && !isSport(sportBack) ? sportBack : plain ? 4 : null) : sportValue(driveNow);
            if (target == null) return 'already in Sport (changed by hand: use the car\'s button)';
            if (!on) sportBack = driveNow;
            const before = driveNow;
            await ctx.signals.set(fesSub.proxy, 'fesVehicleDynamicSwitchHMI', {
                operationTargetModeDrivingExperience: target,
                operationSetupStartUpModusDrivingExperience: 'SIGNAL_UNBEFUELLT',
                operationUpdateTargetModusDrivingExperience: 3,
            }, 4000);
            log.info('wheel: drive mode ' + driveNow + ' -> ' + target);
            await new Promise((r) => setTimeout(r, 2500));
            if (isSport(driveNow) !== on) { if (on) sportBack = null; return on ? 'Sport off' : 'Sport on'; }
            return driveNow !== before ? 'the car went to another mode' : 'the car did not change mode';
        }
        const FLAP_NEXT = { flap: { OPEN: 'OEM' }, flapClose: { CLOSED: 'OEM' }, flapCycle: { OEM: 'OPEN', OPEN: 'CLOSED', CLOSED: 'OEM' } };
        const wheelFire = async (action) => {
                if (stopAllOn) return null;
                if (action === 'mhdLog') { const on = settings.get('mhdLog') !== true; settings.set('mhdLog', on, 'user'); return on ? 'MHD logging on: Schnimo reads nothing' : 'MHD logging off'; }
                // (the HUD menu's own items: the exhaust set as picked, an MHD map by number)
                if (/^flap:(OPEN|CLOSED|OEM)$/.test(action)) {
                    const v = action.slice(5);
                    await autoFlap.press(v);
                    return 'exhaust ' + (v === 'OEM' ? 'to the car' : v.toLowerCase());
                }
                if (/^map:[1-4]$/.test(action)) {
                    if (!tune.armed) return 'MHD is off in Settings';
                    const n = +action.slice(4);
                    await tune.setMap(n);
                    return tune.map === n ? 'map ' + n : 'map ' + n + ': ' + (tune.note || 'not taken');
                }
                if (action === 'map') {
                    if (!tune.armed) return 'MHD is off in Settings';
                    await tune.readMap().catch(() => false);      // (it may have been changed in MHD's own menu)
                    const a = +settings.get('wheelMapA') || 1, b = +settings.get('wheelMapB') || 2, n = tune.map === a ? b : a;
                    await tune.setMap(n);
                    return 'map ' + n;
                }
                // the rest: the datalogger, Max Cooling and switches from Settings (each held press flips it)
                if (action === 'log') {
                    if (!logger) return null;
                    if (logger.rec) { logger.stop(); return 'log saved'; }
                    logger.start(); return logger.rec ? 'recording' : 'log could not start';
                }
                if (action === 'logMark') {
                    if (!logger) return null;
                    if (!logger.rec) { logger.start(); return logger.rec ? 'recording' : 'log could not start'; }
                    logger.mark(); return 'marked';
                }
                if (action === 'cooling') {
                    if (!tune.armed) return 'MHD is off in Settings';
                    const on = tune.cooling !== 'ON';
                    await tune.setCooling(on);
                    return 'Max Cooling ' + (on ? 'on' : 'off');
                }
                if (action === 'sport') return sportToggle();
                const FLIP = { boostLight: ['ambientBoost', false, true], clusterWidget: ['clusterWidget', 'off', 'on'], hud: ['hud', 'off', 'on'] };
                if (FLIP[action]) {
                    const [k, off, on] = FLIP[action], now = settings.get(k), next = now === on ? off : on;
                    settings.set(k, next, 'user');
                    return k + ' ' + (next === on ? 'on' : 'off');
                }
                if (action === 'cabin') {     // the cabin light off, or back to the mode it had (one colour the first time)
                    const m = settings.get('cabinMode');
                    if (m && m !== 'off') { settings.set('wheelCabinLast', m, 'app'); settings.set('cabinMode', 'off', 'user'); return 'cabin light off'; }
                    settings.set('cabinMode', settings.get('wheelCabinLast') || 'solid', 'user'); return 'cabin light on';
                }
                const T = FLAP_NEXT[action] || FLAP_NEXT.flap, cur = autoFlap.desired || 'OEM';
                const next = T[cur] || (action === 'flapCycle' ? 'OPEN' : action === 'flapClose' ? 'CLOSED' : 'OPEN');
                await autoFlap.press(next);
                return 'exhaust ' + (next === 'OEM' ? 'to the car' : next.toLowerCase());
        };
        /* Schnimo's menu on the HUD (qm_hudmenu.js): opened by the Cancel-key shortcut (wheelAction hudMenu), worked with the
         * steering wheel's roller; what it offers follows what is set up (MHD only when armed, the log's mark while
         * recording); 'on' marks what is on now */
        const menuItems = () => {
            const L = [], fl = autoFlap.desired || 'OEM';
            L.push({ label: 'Exhaust open', act: 'flap:OPEN', on: fl === 'OPEN' }, { label: 'Exhaust closed', act: 'flap:CLOSED', on: fl === 'CLOSED' },
                { label: 'Exhaust to the car', act: 'flap:OEM', on: fl === 'OEM' });
            if (tune.armed) {
                [1, 2, 3, 4].forEach((n) => L.push({ label: 'MHD map ' + n, act: 'map:' + n, on: tune.map === n }));
                if (tune.tuner === 'mhd') L.push({ label: 'Max Cooling', act: 'cooling', on: tune.cooling === 'ON' });
            }
            if (logger) {
                L.push({ label: logger.rec ? 'Stop the log' : 'Start a log', act: 'log', on: !!logger.rec });
                if (logger.rec) L.push({ label: 'Mark the log', act: 'logMark' });
            }
            L.push({ label: 'MHD logging', act: 'mhdLog', on: settings.get('mhdLog') === true });
            const cm = settings.get('cabinMode');
            L.push({ label: 'Cabin light', act: 'cabin', on: !!cm && cm !== 'off' }, { label: 'Boost light', act: 'boostLight', on: settings.get('ambientBoost') === true });
            L.push({ label: 'Close', act: 'close' });
            return L;
        };
        hudMenu = new QMHudMenu.HudMenu({ wheel: ctx.wheel, log, settings, items: menuItems, fire: wheelFire, stopped: () => stopAllOn });
        const wheel = new (require('./qm_wheel').Wheel)(ctx, {
            stopped: () => stopAllOn || QMShare.quiet(),
            window: () => !usingDemo() && (G.isNum(live.speed) || G.isNum(live.rpm)),
            fire: (action) => (action === 'hudMenu' ? Promise.resolve(hudMenu.open()) : wheelFire(action)),
        });
        wheel.start();
        wheelView = () => wheel.view();
        // the anonymous install count (qm_checkin.js; Settings, System; nothing is sent until the counter is set up)
        require('./qm_checkin').start({ dataDir: ctx.dataDir, settings, log, version: ctx.spec.version, hmi: () => (ctx.ui && ctx.ui.id8 ? 'ID8' : 'ID7') });

        /* ---- Datalogger (qm_logger.js): records in the background, the screen open or not ---- */
        logger = new QMLog.Logger({ dir: ctx.dataDir, settings, log });
        // Pull Report + Ghost (qm_pull.js): full-throttle pulls graded, the best per gear run as a ghost
        pulls = new QMPull.PullCoach({ dir: ctx.dataDir, log });
        // the drag timer (qm_drag.js): fed by the speed signal itself, above
        drag = new QMDrag.Drag({ dir: ctx.dataDir, log });
        if (settings.get('dragReset') === true) { drag.reset(); settings.set('dragReset', false); }
        settings.onChange((k) => { if (k === 'dragReset' && settings.get('dragReset') === true) { drag.reset(); settings.set('dragReset', false); log.info('drag: times cleared'); } });
        // Boost Predictor (qm_predict.js): learned from this car's own pulls; the demo learns apart and saves nothing
        predictor = new QMPredict.BoostPredictor({ dir: ctx.dataDir, log });
        demoPredictor = new QMPredict.BoostPredictor({ dir: null });
        // Zuzu the co-pilot's life (qm_zuzu.js), lived only while he is picked for the cluster; the demo's is not kept
        zuzu = new QMZuzu.Life({ dir: ctx.dataDir, log });
        demoZuzu = new QMZuzu.Life({ dir: null });
        if (settings.get('pullReset') === true) { pulls.reset(); predictor.reset(); settings.set('pullReset', false); }
        // the turbo cool-down: hard driving tallied, the idle time owed counted down once the car stands
        coolDown = new QMCool.CoolDown({ settings, log });
        settings.onChange((k) => { if (k === 'pullReset' && settings.get('pullReset') === true) { pulls.reset(); predictor.reset(); settings.set('pullReset', false); log.info('pull: best pulls cleared'); } });
        /*
         * What the pull report goes by: of the engine unit's values only those read since the pull began (the ones from
         * before it, at part throttle, made a rich pull look lean and called its first timing a knock), and lambda and the
         * timing, which change within half a second as the boost comes, once each, at the moment they were read.
         */
        const PULL_OF = [['iat', 'iat'], ['lambda', 'lambda', 1], ['timing', 'timing', 1], ['knock', 'knock', 1], ['boostTarget', 'boostCtl'], ['boostActual', 'boostCtl'], ['loadTarget', 'load'], ['loadActual', 'load'], ['hpfp', 'hpfp'], ['lpfp', 'lpfp'], ['wg', 'wg'], ['wgDuty', 'wgDuty']];
        const pullUsed = {};
        let pullAt = 0;
        const pullData = (d) => {
            const o = Object.assign({}, d);
            if (!pulls.active()) pullAt = clk();
            PULL_OF.forEach((q) => {
                const at = fuelT[q[1]] || 0;
                if (at <= pullAt || (q[2] && at === pullUsed[q[0]])) o[q[0]] = null; else if (q[2]) pullUsed[q[0]] = at;
            });
            return o;
        };
        const work = () => {
            try {
                const d = data(), now = Date.now(), gr = gearText(d);
                logger.feed(d, gr, now);
                drag.tick(usingDemo() ? null : d.throttle, undefined, pedalSent() ? undefined : thrMono);
                // (only in Park: the selector's P; where the gear can't be read, standing still)
                coolDown.feed(usingDemo() ? { demo: true } : d, now, d.stage === 'P' || (gr && gr.letter === 'P') ? true : d.stage || gr ? false : null);
                // (the red line and, while the oil is cold, the cold zone's start: the upshift call's measure)
                if (settings.get('pullCoach') !== false && !usingDemo()) { const red = engine.redline(); pulls.feed(pullData(d), gr && gr.num != null ? Number(gr.num) : null, now, { red, cold: coldZone(d.oil, red) }); }
                if (settings.get('clusterDesign') === 'zuzu') {
                    const cz = coldZone(d.oil, engine.redline()), cs = (coolDown.view() || {}).state || '';
                    (usingDemo() ? demoZuzu : zuzu).feed({ d, cold: G.isNum(cz) && G.isNum(d.rpm) && d.rpm > cz, cool: cs === 'done' && zuzuCool !== 'done' ? 'done' : '' }, now);
                    zuzuCool = cs;
                }
                if (settings.get('boostPredict') !== false) (usingDemo() ? demoPredictor : predictor).feed(d, gr && gr.num ? Number(gr.num) : null, now);
            } catch (e) { log.warn('logger: ' + e.message); }
        };
        // 20 times a second on load, in a pull or a timed run and while recording; half that while the cluster or a page shows
        // what it works out; four times a second while the car just cruises and nothing shows
        let workT = null;
        const workOn = () => {
            const s = showing();
            workT = setTimeout(() => { try { work(); } finally { workOn(); } }, s.run || logger.rec || clk() - loggerSeen < 1500 || (s.any && usingDemo()) ? 50 : s.any ? 100 : 250);
        };
        workOn();
        askPedal = () => {
            if (pedalSent() || clk() - (fuelTry.throttle || 0) < 300) return;
            fuelTry.throttle = 0; pollSoon();
        };
        // the load came: the pedal is read now where only the engine unit has it, and everything goes at its quick pace
        wake = () => {
            showS = null;
            if (ctx.signals.soon) ctx.signals.soon();
            askPedal();
            if (workT) { clearTimeout(workT); workT = setTimeout(() => { try { work(); } finally { workOn(); } }, 0); }
        };
        function drawSettingsPage(cv, t) {
            const ui = { settings, state: setState, logger, ambient, cabin: cabin ? { status: () => cabin.status(), lookAgain: () => cabin.lookAgain(), found: () => cabin.foundList(), probe: () => cabin.probeLines() } : null, cluster: () => (clusterOut && clusterOut.health ? clusterOut.health() : null), clusterKind: () => (clusterOut && clusterOut.kind ? clusterOut.kind() : ''), wheel: () => (wheelView ? wheelView() : null), running: () => require('./qm_running').scan(), obd: () => { const s = QMShare.state(); return s.manual ? 'MHD logging: Schnimo leaves the engine unit alone' : s.quiet ? 'OBD tool seen: Schnimo leaves the engine unit alone' : s.shared ? 'OBD tool on the port: Schnimo reads gently' : ''; }, stopAll: () => (ctx.panic && ctx.panic.on ? 'ON (from ' + (ctx.panic.by === ctx.spec.id ? 'Schnimo' : ctx.panic.by) + '): press again to resume' : ''), openKit: () => { if (ctx.display && ctx.display.openSettings) ctx.display.openSettings(); } };
            { cv.xf(side.s, side.w * side.s, side.oy + QMMotion.dy() * side.s); QMGlass.frame(cv, Math.max(1600, side.W - side.w), G.TOP, side.bottom); }
            QMSet.drawSettings(cv, t, G, ui, { W: Math.max(1600, side.W - side.w), bottom: side.bottom, offX: side.w - side.mL });
            cv.xf();
        }
        /* ---- Fault codes (qm_faults.js): its own guarded link, opened on first use ---- */
        faults = new QMFaults.FaultScanner({ signals: ctx.signals, log, dataDir: ctx.dataDir });
        const faultState = { page: 0 };
        function drawFaultsPage(cv, t) {
            if (side) {
                { cv.xf(side.s, side.w * side.s, side.oy + QMMotion.dy() * side.s); QMGlass.frame(cv, Math.max(1600, side.W - side.w), G.TOP, side.bottom); }
                QMFaults.drawFaults(cv, t, G, faults, { W: Math.max(1600, side.W - side.w), bottom: side.bottom, offX: side.w - side.mL }, faultState);
                cv.xf();
            } else QMFaults.drawFaults(cv, t, G, faults, null, faultState);
        }
        let tuneSeen = 0;
        const tuneState = { sel: 0 }, tuneTab = { tab: 'pulls' }, dragState = { sel: 0, id: 0 };
        let dragDemo = null;
        /** PULLS | DRAG TIMES, top right of the page (slanted tabs as the rest of the app) */
        function tuneTabs(cv, W, top) {
            const items = [['PULLS', 'pulls', 84], ['DRAG TIMES', 'drag', 124]];
            let x = W - 24 - 22 - 84 - 124 - 20;
            items.forEach((it) => {
                const on = tuneTab.tab === it[1], y = top + 14, h = 32, w = it[2];
                cv.quad([[x + 8, y], [x + w + 8, y], [x + w, y + h], [x, y + h]], on ? '#f5b814' : '#24272c');
                cv.text(it[0], x + w / 2 + 4, y + 22, 14, on ? '#111111' : '#f4f0e6', { align: 'center', font: 'bold', spacing: 0.2 });
                if (typeof cv.target === 'function') cv.target(x + (side ? side.w - side.mL : 0), y, w + 8, h, () => { tuneTab.tab = it[1]; }, 'tune.tab.' + it[1], 6, 8, null, on);
                x += w + 12;
            });
        }
        function drawTunePage(cv, t) {
            tuneSeen = Date.now();
            const W = side ? Math.max(1600, side.W - side.w) : 1600;
            if (tuneTab.tab === 'drag') {
                const v = usingDemo() ? dragDemo || (dragDemo = QMDrag.demo()) : drag.view();
                if (v.runs.length && dragState.id !== v.runs[0].id) { dragState.id = v.runs[0].id; dragState.sel = 0; }
                const ui = { v, mph: settings.get('speedUnit') === 'mph', state: dragState };
                if (side) { cv.xf(side.s, side.w * side.s, side.oy + QMMotion.dy() * side.s); QMGlass.frame(cv, W, G.TOP, side.bottom); }
                QMDrag.drawDrag(cv, t, G, ui, side ? { W, bottom: side.bottom, offX: side.w - side.mL } : null);
                tuneTabs(cv, W, G.TOP + 18);
                if (side) cv.xf();
                return;
            }
            const list = pulls ? pulls.pulls() : [];
            if (list.length && tuneState.id !== list[0].report.id) { tuneState.id = list[0].report.id; tuneState.sel = 0; }    // a new pull: show it
            const ui = { pulls: list, state: tuneState, active: !!(pulls && pulls.active()), P, pU: pU(), T, tU: tU(), oil: data().oil };
            if (side) {
                { cv.xf(side.s, side.w * side.s, side.oy + QMMotion.dy() * side.s); QMGlass.frame(cv, Math.max(1600, side.W - side.w), G.TOP, side.bottom); }
                QMTune.drawTune(cv, t, G, ui, { W: Math.max(1600, side.W - side.w), bottom: side.bottom, offX: side.w - side.mL });
                tuneTabs(cv, W, G.TOP + 18);
                cv.xf();
            } else { QMTune.drawTune(cv, t, G, ui); tuneTabs(cv, W, G.TOP + 18); }
        }
        /** A logged channel's value now as the graph's chips show it: in the app's units, [text, unit]. */
        const TEMPS = ['iat', 'oil', 'coolant', 'gearbox', 'ambient'];
        function logFmt(k, v) {
            if (k === 'boost' || k === 'hpfp' || k === 'lpfp') return [G.fmt(P(v), k === 'boost' ? pressU()[2] : k === 'lpfp' ? pressU()[3] : 0), pU()];
            if (TEMPS.indexOf(k) >= 0) return [G.fmt(T(v), 0), tU()];
            if (k === 'speed') return [G.fmt(V(v), 0), settings.get('speedUnit') === 'mph' ? 'mph' : 'km/h'];
            if (k === 'lambda') return [QMHold.lam(v), ''];
            if (k === 'throttle' || k === 'wg') return [G.fmt(v, 0), '%'];
            if (k === 'timing') return [G.fmt(v, 1), '°'];
            if (k === 'g') return [G.fmt(v, 2), 'g'];
            if (k === 'torque') return [G.fmt(TQ(v), 0), tqU()];
            if (k === 'power') return [G.fmt(PW(v), 0), pwU()];
            return [G.fmt(v, 0), ''];
        }
        function drawLoggerPage(cv, t) {
            loggerSeen = clk();
            if (side) {
                { cv.xf(side.s, side.w * side.s, side.oy + QMMotion.dy() * side.s); QMGlass.frame(cv, Math.max(1600, side.W - side.w), G.TOP, side.bottom); }
                QMLog.drawLogger(cv, t, logger, G, { W: Math.max(1600, side.W - side.w), bottom: side.bottom, offX: side.w - side.mL, fmt: logFmt });
                cv.xf();
            } else QMLog.drawLogger(cv, t, logger, G, { fmt: logFmt });
        }
        /* ---- Lights (qm_lights.js): a tab on the Exhaust page, private property only ---- */
        lights = new QMLights.Lights({ signals: ctx.signals, log, settings,
            stopped: () => stopAllOn,
            parked: () => { const d = data(); if (usingDemo()) return null; return G.isNum(d.speed) ? d.speed < 1 : null; } });
        const exTab = { tab: 'exhaust' };
        const music = new QMMusic.Music({ lights, log, dataDir: ctx.dataDir });
        /** EXHAUST & TUNE | LIGHTS, top right of the page (slanted tabs as the rest of the app) */
        function exTabs(cv, W, top) {
            const items = [['EXHAUST & TUNE', 'exhaust'], ['LIGHTS', 'lights'], ['LIGHT MUSIC', 'music']], bw = [170, 104, 140];
            let x = W - 24 - 22 - bw[0] - bw[1] - bw[2] - 24;
            items.forEach((it, i) => {
                const on = exTab.tab === it[1], y = top + 14, h = 32;
                cv.quad([[x + 8, y], [x + bw[i] + 8, y], [x + bw[i], y + h], [x, y + h]], on ? '#f5b814' : '#24272c');
                cv.text(it[0], x + bw[i] / 2 + 4, y + 22, 14, on ? '#111111' : '#f4f0e6', { align: 'center', font: 'bold', spacing: 0.2 });
                if (typeof cv.target === 'function') cv.target(x + (side ? side.w - side.mL : 0), y, bw[i] + 8, h, () => { exTab.tab = it[1]; if (it[1] !== 'exhaust') lights.ensure(); }, 'ex.tab.' + it[1], 6, 8, null, on);
                x += bw[i] + 12;
            });
        }
        let allPics = false;       // (drawn out of sight to have every picture of the page made ready: warmPages)
        function drawExhaustPage(cv, t) {
            if (exTab.tab !== 'exhaust') {
                if (lights.enabled() && !(lights.lamps && lights.lamps.kind) && !lights.finding) lights.ensure();
                const W = side ? Math.max(1600, side.W - side.w) : 1600, lay = side ? { W, bottom: side.bottom, offX: side.w - side.mL } : null;
                if (side) { cv.xf(side.s, side.w * side.s, side.oy + QMMotion.dy() * side.s); QMGlass.frame(cv, Math.max(1600, side.W - side.w), G.TOP, side.bottom); }
                if (exTab.tab === 'music') QMMusic.drawMusic(cv, t, G, music, lay); else QMLights.drawLights(cv, t, G, lights, lay);
                exTabs(cv, W, G.TOP + 18);
                if (side) cv.xf();
                return;
            }
            const v = flap.view(), tgt = QMEx.targetAngle(v);
            flapAngle += (tgt - flapAngle) * 0.25; if (Math.abs(tgt - flapAngle) < 0.003) flapAngle = tgt;
            v.angle = flapAngle; v.requested = autoFlap.desired; v.selected = autoFlap.selected(); v.note = autoFlap.note();
            mhdSeen = Date.now();
            const ex = { allPics, flap: v, tune: tune.view(), armed: settings.get('arm') === 'on', mhdFlap: tune.tuner === 'mhd' && Date.now() - mhdFlapT < 45000 ? mhdFlap : null, mhdEth: ethNow() };
            if (side) {     // full screen, right of the rail
                { cv.xf(side.s, side.w * side.s, side.oy + QMMotion.dy() * side.s); QMGlass.frame(cv, Math.max(1600, side.W - side.w), G.TOP, side.bottom); }
                QMEx.drawExhaust(cv, t, ex, exActs, G, { W: Math.max(1600, side.W - side.w), bottom: side.bottom, offX: side.w - side.mL });
                exTabs(cv, Math.max(1600, side.W - side.w), G.TOP + 18);
                cv.xf();
            } else { QMEx.drawExhaust(cv, t, ex, exActs, G); exTabs(cv, 1600, G.TOP + 18); }
        }
        // start: detect the engine unit (read-only), then lock its link to the exact flap / MHD writes (qm_guard.js)
        (async () => {
            await flap.start();
            if (flap.link && flap.link.diag) QMGuard.guard(flap.link.diag, log, QMGuard.WRITES);
            await tune.start(flap.link);
            if (flap.link && flap.link.onAvailable) flap.link.onAvailable((on) => flap.refresh().then(() => tune.refresh()).then(() => (on ? autoFlap.linkUp() : null)).catch((e) => log.warn('flap link: ' + e)));
            log.info('exhaust: ' + flap.source + ', ' + flap.adapter.name);
        })().catch((e) => log.warn('exhaust start: ' + (e && e.stack || e)));
        ctx.signals.watch('de.bmw.infotainment.drivingexcitement.FES', '1', {
            statusFESVehicleDynamicSwitchHMI: (s) => { driveNow = s ? s.actualValueModeDrivingExperience : null; const p = autoFlap.driveMode(s && s.actualValueModeDrivingExperience); if (p && p.catch) p.catch(() => {}); },
        // (read too, where the car doesn't tell of a change: the flap follows it, and the full widget the cluster's layout)
        }, log, { pollMs: () => (autoFlap.linkOn || showing().any ? 1000 : 5000) }).then((sub) => { fesSub = sub; }).catch(() => {});
        setInterval(() => { autoFlap.tick().catch((e) => log.warn('flap rpm: ' + e)); }, 250);
        settings.onChange((key) => { if (key === 'mhdFind' || key === 'portInjection') finderSet(); });
        finderSet();
        settings.onChange((key) => Promise.resolve(FLAP_KEYS.indexOf(key) >= 0 && flap.refresh())
            .then(() => key === 'tuner' && tune.refresh()).then(() => autoFlap.settingsChanged(key))
            .catch((e) => log.warn('exhaust settings: ' + e)));

        function qmOpts() {
            const pu = settings.get('pressUnit'), bm = BOOST_MAX[settings.get('boostMax')] || BOOST_MAX['2.55'];
            return {
                G, P, pU: pU(), pDec: pressU()[2], T, tU: tU(), V, vU: settings.get('speedUnit') === 'mph' ? 'mph' : 'km/h',
                red: engine.redline(), max: engine.scaleMax(), boostMax: pu === 'psi' ? bm[1] : pu === 'kpa' ? bm[2] : bm[0],
                gearText, full: settings.get('dashFull') !== false, side: !!side,
            };
        }
        function drawRailsPage(cv, t, d) {
            try { QM.drawRails(cv, t, d, qmOpts()); } catch (e) { log.warn('rails: ' + (e && e.message || e)); }
        }

        /* Live view (qm_live.js): Schnimo's turbo and port-injection drawings moving with the car, in place of the Engine page */
        const liveSt = { tab: 'turbo' };
        /** The engine unit's codes from the last fault scan (its own and the OBD ones), for the Live view's sensors. */
        function engineCodes() {
            const S = faults && faults.last;
            if (!S) return null;
            const codes = (S.pcodes || []).slice();
            S.ecus.forEach((e) => { if (e.addr === 0x12 || e.addr === 0x13) e.dtcs.forEach((x) => codes.push(String(x.code).toUpperCase())); });
            const min = Math.round((Date.now() - S.at) / 60000);
            return { codes, at: S.at, ago: min < 1 ? 'just now' : min < 60 ? min + ' min ago' : Math.round(min / 60) + ' h ago' };
        }
        function drawLivePage(cv, t, d) {
            liveSeen = engineSeen = clk(); liveTab = liveSt.tab;
            const v = d;       // (data() has left out what is too old)
            if (liveSt.tab === 'port') mhdPort = Date.now();
            const o = { allPics, P, pU: pU(), pDec: pressU()[2], T, tU: tU(), baro, demo: usingDemo(), port: null, mhdEth: ethNow(), portFitted: settings.get('portInjection') === 'fitted', find: settings.get('mhdFind') === true && tune.tuner !== 'mhd' ? { state: 'tuner' } : finder.view(), sensorFaults: engineCodes(),
                lpWhy: !G.isNum(v.lpfp) && !usingDemo() ? fuelWhy('lpfp') : null, etWhy: !G.isNum(v.ethanol) && !usingDemo() ? ethWhy() || fuelWhy('ethanol') : null };     // (why the low pressure fuel is missing, as on the Fuel page)
            const now = Date.now() / 1000;
            if (side) {     // full screen, right of the rail
                { cv.xf(side.s, side.w * side.s, side.oy + QMMotion.dy() * side.s); QMGlass.frame(cv, Math.max(1600, side.W - side.w), G.TOP, side.bottom); }
                QMLive.drawLive(cv, now, v, liveSt, G, { W: Math.max(1600, side.W - side.w), bottom: side.bottom, offX: side.w - side.mL }, o);
                cv.xf();
            } else QMLive.drawLive(cv, now, v, liveSt, G, null, o);
        }

        function drawEngine(cv, t, d) {
            engineSeen = clk();
            const red = engine.redline();
            const max = engine.scaleMax();
            const showPk = settings.get('peaks');
            // demo data keeps its own peaks, so they never mix with the car's; raising them every frame
            // also lets a held peak drop back while the car sends nothing new
            const pk = usingDemo() ? demoPeak : peak;
            const pw = power(d), powMax = PW(settings.get('maxPower'));
            ['rpm', 'boost', 'torque'].forEach((k) => raise(pk, k, d[k]));
            raise(pk, 'power', pw.kw);
            // rpm + boost as tach bars (Redline style): theme colour -> red at the redline / warning zone.
            // The room below the page (on the car, with no bar under it): half to the rpm bar, half to the
            // panel under it, which ends at the page's bottom: G.panel adds the room back to it
            const room = G.pageBottom(cv) - G.BOTTOM, half = Math.round(room / 2);
            // the oil cold: from the cold limit (Redline's cold guard) to the redline faded yellow, the limit moving up as
            // the oil warms to 80 °C, as an M car's rev band (#194; setting coldZone)
            const cz = coldZone(d.oil, red);
            G.segBar(cv, t, 24, G.TOP, 1062, 226 + half, {
                label: 'Engine speed', value: d.rpm, unit: 'rpm', decimals: 0, min: 0, max, step: 500, smooth: 24,
                scale: { every: 1000, div: 1000 }, ramp: 'hot', limit: red, marks: [{ value: red, color: 'crit' }].concat(cz ? [{ value: cz, color: 'warn' }] : []),
                zones: cz ? [{ from: cz, to: red, color: 'warn' }] : undefined,
                peak: showPk ? pk.rpm : null,
            });
            // power: the sport display's % x your car's max power (tuned cars: set the tuned max);
            // without sport-display data, torque x rpm. Shown in kW, hp or PS.
            const bars = (x, y, w, gap) => {
                G.bar(cv, t, x, y, w, 92, {
                    label: pw.calc ? 'Power (torque x rpm)' : 'Power', value: PW(pw.kw), unit: pwU(), max: powMax, niceMax: true, ramp: 'hot',
                    peak: showPk && G.isNum(pk.power) ? PW(pk.power) : null, peakText: true,
                });
                G.bar(cv, t, x, y + gap, w, 92, Object.assign({ label: 'Torque', value: TQ(d.torque), unit: tqU(), decimals: settings.get('torqueUnit') === 'kgm' ? 1 : 0, ramp: 'hot', peak: showPk ? TQ(pk.torque) : null, peakText: true }, tqScale()));
            };
            if (shown('boost')) {
                const pu = settings.get('pressUnit'), psi = pu === 'psi', kpa = pu === 'kpa';
                const bmax = BOOST_MAX[settings.get('boostMax')] || BOOST_MAX['2.5'], pmax = psi ? bmax[1] : kpa ? bmax[2] : bmax[0];
                G.segBar(cv, t, 24, G.TOP + 242 + half, 1062, 226 - half, {
                    label: 'Boost', value: P(d.boost), unit: pU(), decimals: pressU()[2], min: 0, max: pmax, smooth: 24,
                    step: psi ? 2 : kpa ? 12.5 : 0.125, scale: { every: psi ? (pmax > 40 ? 10 : 6) : kpa ? 50 : 0.5, decimals: psi || kpa ? 0 : 1 }, ramp: 'hot', limit: pmax * 0.85,
                    marks: [{ value: pmax * 0.85, color: 'warn' }], peak: showPk ? P(pk.boost) : null,
                });
                if (!G.isNum(d.boost) && !usingDemo()) cv.text(boostWhy(), 48, G.pageBottom(cv) - 14, 22, t.dim);
                bank2Boost(cv, t, d, 24, G.TOP + 242 + half, 1062);
                speedCard(cv, t, d, 1110, G.TOP, 466, 190);
                bars(1110, 272 + half, 466, 132 + room - half);
            } else {
                // no boost: power + torque take its place, speed + gear the whole right column
                const p = G.panel(cv, t, 24, G.TOP + 242 + half, 1062, 226 - half, null);
                bars(48, p.y + 14, 1014, p.h - 118);       // torque stays 12 over the panel's bottom
                speedCard(cv, t, d, 1110, G.TOP, 466, G.BOTTOM - G.TOP);
            }
        }
        /**
         * A twin-unit V8's bank 2 boost, left of the bar's own (bank 1) value, once the second engine unit has
         * answered: '--' while it doesn't. In the warning colour when the banks differ by more than 0.2 bar
         * under boost (one turbo making less than the other), bank 1 read from the master's same identifier.
         */
        function bank2Boost(cv, t, d, x, y, w) {
            // (only once the master's boost has proven real, as bank 1's readout from it waits for)
            if (usingDemo() || twin.twin !== true || !fuelT.boost2 || !trusted('boostDme')) return;
            const v = clk() - fuelT.boost2 < 3000 && G.isNum(live.boost2) ? live.boost2 : null;
            const b1 = G.isNum(d.boost) ? d.boost : null, dec = pressU()[2];
            // apart: against bank 1 from the same identifier of the master (the bar may show the sport display's)
            const m1 = fuelT.boost && clk() - fuelT.boost < 3000 && G.isNum(live.boostDme) ? live.boostDme : null;
            const apart = v !== null && m1 !== null && Math.max(v, m1) > 0.3 && Math.abs(v - m1) > 0.2;
            const uw1 = cv.textWidth(' ' + pU(), 26), nw = cv.textWidth(G.fmt(P(b1), dec), 64, { font: 'num' });
            let rx = x + w - 24 - uw1 - nw - 44;
            rx -= cv.text(' ' + pU(), rx, y + 60, 22, t.dim, { align: 'right' });
            rx -= cv.text(hold('m.bank2', G.fmt(P(v), dec)), rx, y + 60, 34, v === null ? t.dim : apart ? t.warn : t.text, { align: 'right', font: 'num' });
            cv.text('Bank 2', rx - 12, y + 60, 22, t.dim, { align: 'right', font: 'bold' });
        }
        /** Why boost is missing (Auto: tells which sources were tried). */
        function boostWhy() {
            const src = settings.get('boostSource');
            const dmeMsg = !link.p ? 'no diagnostic link' : !link.available ? 'diagnostic link down' : fuelFail.boost ? 'engine unit: no boost DID answers' : 'engine unit: reading...';
            if (src === 'fes') return bad.boostFes !== undefined ? 'sport display sends ' + G.fmt(bad.boostFes, 2) + ' - not a real value' : 'no boost from the sport display';
            if (src === 'dme') return dmeMsg;
            return 'sport display: ' + (G.isNum(live.boostFes) ? 'not changing' : 'nothing') + '  ·  ' + dmeMsg;
        }

        /**
         * Boxes for n tiles: 2 per row up to 4 tiles, 3 per row from 5; the last row's tiles share its
         * width. From 7 tiles there are three rows - too low for a graph, so stat() leaves it out.
         */
        function grid(n) {
            const per = n <= 2 ? Math.max(1, n) : n <= 4 ? 2 : n <= 6 ? 3 : 4, rows = Math.ceil(n / per), gap = 16;
            const h = (G.BOTTOM - G.TOP - gap * (rows - 1)) / rows, out = [];
            for (let r = 0; r < rows; r++) {
                const k = Math.min(per, n - r * per), w = (1552 - 24 * (k - 1)) / k;
                for (let c = 0; c < k; c++) out.push({ x: 24 + c * (w + 24), y: G.TOP + r * (h + gap), w, h });
            }
            return out;
        }
        /** min / max of a history for a tile's last line (with the value shown now: the history is sampled, so a
         *  new high or low read since its last sample is in the range too, never "4277, max 4021"). */
        const mm = (h, f, dec, what, now) => {
            const v = h.filter(G.isNum).concat(G.isNum(now) ? [now] : []);
            const wide = v.length && Math.abs(f(Math.max.apply(null, v))) >= 1000;      // (four digits: a shorter label, inside the tile)
            return v.length ? (what || (wide ? '5 min' : 'last 5 min')) + '  ·  min ' + G.fmt(f(Math.min.apply(null, v)), dec) + '  max ' + G.fmt(f(Math.max.apply(null, v)), dec) : (what || 'last 5 min');
        };
        /** Draw the tiles of a page; a page with nothing to show says so. */
        function drawTiles(cv, t, tiles) {
            if (!tiles.length) {
                const p = G.panel(cv, t, 24, G.TOP, 1552, G.BOTTOM - G.TOP, null), dy = Math.round((p.h - (G.BOTTOM - G.TOP)) / 2);
                cv.text('No data from the engine unit yet', 800, 260 + dy, 32, t.dim, { align: 'center', font: 'bold' });
                cv.text('Values show up here once the car answers. Settings: set one to Show to keep it on screen.', 800, 304 + dy, 24, t.dim, { align: 'center' });
                return;
            }
            grid(tiles.length).forEach((b, i) => {
                const g = tiles[i];
                if (g.draw) g.draw(cv, t, b.x, b.y, b.w, b.h);
                else {
                    // the kit's tile with Schnimo's trend in place of its trace (qm_trend.js: fill, state colours, a dot at now)
                    const gg = Object.assign({ size: b.h > 200 ? 100 : 64 }, g, { history: null });
                    G.stat(cv, t, b.x, b.y, b.w, b.h, gg);
                    QMTrend.statTrend(cv, t, b.x, b.y, b.w, b.h, gg, g.history);
                }
            });
        }

        function drawThermal(cv, t, d) {
            thermSeen = clk();
            const oilWarn = settings.get('oilWarn'), unit = tU();
            const tile = (k, label, zones, color, valueColor) => ({
                label, value: T(d[k]), unit, zones, color, valueColor, history: hist[k].map(T),
                sub: d[k] == null ? (usingDemo() ? 'no data' : k === 'egs' && !G.isNum(live.egs) ? fuelWhy('egs') : why(k)) : mm(hist[k], T, 0, null, d[k]),
            });
            drawTiles(cv, t, [
                tile('coolant', 'Coolant', [{ from: T(112), to: 999, color: 'crit' }, { from: -99, to: T(60), color: 'cold' }]),
                tile('oil', 'Engine oil', [{ from: T(oilWarn), to: 999, color: 'crit' }, { from: -99, to: T(70), color: 'cold', tintOnly: true }], 'oil'),
                shown('gearbox') && tile('gearbox', 'Gearbox oil', [{ from: T(120), to: 999, color: 'warn' }, { from: -99, to: T(50), color: 'cold' }]),
                shown('egs') && tile('egs', 'Gearbox (EGS)', [{ from: T(120), to: 999, color: 'warn' }, { from: -99, to: T(50), color: 'cold' }]),
                tile('ambient', 'Ambient', [{ from: -99, to: T(3), color: 'cold' }], '#2fd27a', '#2fd27a'),
            ].filter(Boolean));
        }

        /**
         * The Misfires tile, with timing per cylinder on its other side (where the engine unit has it, config.dme.ignCyl):
         * a tap anywhere on it flips it, as the Dash's G-force / xDrive card; two dots show which side is up. (Reset keeps
         * its own tap: its target is registered first, and the first one under the finger wins.)
         */
        let ignDemoAt = 0;
        function cylTile(cv, t, x, y, w, h, raw, d) {
            const two = ignOn(), now = Date.now();
            if (two && cylView === 'ign') {
                if (usingDemo() && now - ignDemoAt > 200) { ignDemoAt = now; cylT.feed({ ang: d.ignCyl, knock: d.knockMean }, d, now); }
                QMCylT.drawTiming(cv, t, G, x, y, w, h, cylT.view(now), usingDemo() ? 'no data' : ignWhy());
            } else misfireTile(cv, t, x, y, w, h, raw);
            if (!two) return;
            // (in the title row, left of where Reset sits: the same place on both sides)
            const dx = x + w - 18 - 132 - 34, dy = y + 34;
            cv.circle(dx, dy, 4.5, cylView === 'mis' ? '#f5b814' : '#3a3d44');
            cv.circle(dx + 18, dy, 4.5, cylView === 'ign' ? '#f5b814' : '#3a3d44');
            if (typeof cv.target === 'function') {
                cv.target(x, y, w, h, () => { cylView = cylView === 'mis' ? 'ign' : 'mis'; return render(); }, 'fuel.cyl', 6);
            }
        }
        /** Misfires this driving cycle, or since Reset: the total big, each cylinder below (from OBD service 06). */
        function misfireTile(cv, t, x, y, w, h, raw) {
            const p = G.panel(cv, t, x, y, w, h, 'Misfires'), yb = p.y + p.h;       // (a bottom tile's panel goes on down)
            const { counts, since } = misShown(raw);
            const ok = Array.isArray(counts) && counts.some(G.isNum), big = h > 200 ? 64 : 48;
            // the verdict big, the count small under it: a healthy engine counts a few each drive (issue #191)
            const v = ok ? QMMis.judge(counts, misTally.rate()) : null, rate = misTally.rate();
            const col = !ok ? t.dim : v.level === 'ok' ? GO : v.level === 'watch' ? t.warn : t.crit;
            const cellY = yb - 12 - 74 - G.clamp(yb - Math.round(y + h), 0, 16), wy = Math.min(y + 64 + big * 0.78, cellY - 40);       // (the cylinders' cells below: the line and the word above them)
            const word = !ok ? '--' : v.level === 'ok' ? 'NORMAL' : v.cyl ? (v.level === 'bad' ? 'MISFIRE CYL ' : 'WATCH CYL ') + v.cyl : v.level === 'watch' ? 'ABOVE NORMAL' : 'MISFIRING';
            // (placed by textWidth, which measures the face drawn; smaller when it would not fit)
            const ww = cv.textWidth(word, big, { font: 'num' }) || 1, ws = Math.min(big, Math.floor((wy - y - 58) / 0.74), Math.floor(big * (w - 36) / ww));
            cv.text(word, x + 18, wy, ws, col, { font: 'num' });
            const at = since ? new Date(since) : null, pad = (n) => (n < 10 ? '0' : '') + n;
            if (ok) {
                const when = at ? translate('since reset') + ' ' + pad(at.getHours()) + ':' + pad(at.getMinutes()) : translate('this drive');
                const note = v.level === 'ok' && rate > 0 ? 'about 1 in ' + G.fmt(Math.round(1 / rate / 1000) || 1, 0) + ',000' : v.cyl ? 'check its plug + coil' : v.level === 'watch' || v.level === 'bad' ? 'check the plugs + coils' : '';
                let line = !v.show ? when + '  ·  under 15 a cylinder' : v.total + ' ' + when + (note ? '  ·  ' + note : '');
                if (cv.textWidth(line, 20) > w - 36) line = v.show ? v.total + ' ' + when : when;
                cv.text(line, x + 18, wy + 28, 20, t.dim);
            }
            // Reset: the counts from now on (asks once more: Confirm); only while there are counts to reset
            if (ok) {
                G.button(cv, t, x + w - 18 - 132, y + 14, 132, 40, 'Reset', () => {
                    saveMisBase({ counts: raw.slice(), t: Date.now() }); misTally.clear(); misTally.counts(raw);
                    log.info('misfire counter reset at ' + raw.join(', '));
                    return render();
                }, { key: 'misfire', confirm: true });
            }
            if (!ok) { cv.text(usingDemo() ? 'no data' : fuelWhy('misfire'), x + 18, yb - G.MARGIN, 22, t.dim); return; }
            // per cylinder: a cell each along the bottom, "Cyl n" over its count; with room below the page (the
            // panel stretched) up to 16 higher, nearer the other tiles' graphs and lines
            const n = counts.length, gap = 8, cw = (w - 36 - gap * (n - 1)) / n, ch = 74, cy = yb - 12 - ch - G.clamp(yb - Math.round(y + h), 0, 16);
            counts.forEach((c, i) => {
                const cx = x + 18 + i * (cw + gap), hit = v.cyl === i + 1;
                cv.roundRect(cx, cy, cw, ch, 8, withAlpha(hit ? t.warn : t.track, hit ? 0.18 : 0.9));
                cv.text((cw > 84 ? 'Cyl ' : '') + (i + 1), cx + cw / 2, cy + 26, 22, t.dim, { align: 'center', font: 'bold' });
                if (G.isNum(c) && !v.show) { cv.text('OK', cx + cw / 2, cy + ch - 14, 22, GO, { align: 'center', font: 'bold' }); return; }
                const cs = G.isNum(c) ? String(c) : '-', cz = Math.min(34, Math.floor(34 * (cw - 8) / (cv.textWidth(cs, 34, { font: 'num' }) || 1)));
                cv.text(cs, cx + cw / 2, cy + ch - 10, cz, !G.isNum(c) ? t.dim : hit ? t.warn : t.text, { align: 'center', font: 'num' });
            });
        }

        /**
         * Target against actual (boost, air charge): the actual value big, the target beside it, how far
         * under / over it is, and both over the last 5 minutes (target as a thin line). Only judged while
         * the target asks for something (above 'idle'): at idle a gap means nothing.
         */
        function pairTile(cv, t, x, y, w, h, g) {
            const p = G.panel(cv, t, x, y, w, h, g.label), yb = p.y + p.h;          // (a bottom tile's panel goes on down)
            const a = g.actual, tg = g.target, has = G.isNum(a), big0 = h > 200 ? 84 : 56;
            const gap = has && G.isNum(tg) ? a - tg : null, judged = G.isNum(gap) && tg > g.idle;
            const col = !has ? t.dim : !judged || Math.abs(gap) < g.tol ? t.text : gap > 0 ? t.crit : t.warn;
            // target, top right; the big value (and its unit) keeps clear of it, smaller when it would run in
            const r = x + w - 18, ts = h > 200 ? 40 : 30, tStr = hold('pt.t.' + g.label, G.isNum(tg) ? G.fmt(tg, g.decimals) : '--'), aStr = hold('pt.a.' + g.label, has ? G.fmt(a, g.decimals) : '--');
            const tw = Math.max(cv.textWidth(tStr, ts, { font: 'num' }), cv.textWidth(g.targetLabel, 18, { font: 'bold', spacing: 0.3 }));
            const avail = r - tw - 20 - (x + 18), need = cv.textWidth(aStr, big0, { font: 'num' }) + (has ? 8 + cv.textWidth(g.unit, 26) : 0);
            const big = need > avail ? Math.max(28, Math.floor(big0 * avail / need)) : big0;
            const base = y + 52 + big0 * 0.78;
            const vw = cv.text(aStr, x + 18, base, big, col, { font: 'num' });
            if (has) cv.text(g.unit, x + 26 + vw, base, 26, t.dim);
            cv.text(g.targetLabel, r, y + 76, 18, t.dim, { font: 'bold', spacing: 0.3, align: 'right' });
            cv.text(tStr, r, y + 76 + (h > 200 ? 46 : 36), ts, G.isNum(tg) ? t.text : t.dim, { font: 'num', align: 'right' });
            if (h > 200) {
                // both over the last 5 minutes, on one scale
                // (qm_trend.js: the actual with its fill and a dot at now, the target as a thin line, one scale)
                const hx = x + 18, hw = w - 36 - 10, hy = yb - G.MARGIN - 28, hh = Math.min(56, h * 0.24, hy - (y + 122) - 8);   // (under the target's value)
                const k = Math.pow(10, g.decimals || 0), now = has ? Math.round(a * k) / k : null;      // (as shown)
                if (hh > 10) QMTrend.trend(cv, t, { x: hx, y: hy - hh, w: hw, h: hh }, g.histA || [], { now, target: g.histT || [] });
            }
            const sub = !G.isNum(tg) ? g.why : !has ? (g.top ? 'more than its scale can say' : 'target only: the actual value does not answer')
                : !judged ? 'on target' + (G.isNum(gap) ? ' (idle)' : '')
                    : Math.abs(gap) < g.tol ? 'on target  ·  ' + (gap >= 0 ? '+' : '') + G.fmt(gap, g.decimals) + ' ' + g.unit
                        : (gap > 0 ? '+' : '') + G.fmt(gap, g.decimals) + ' ' + g.unit + (gap > 0 ? ' over target' : ' under target');
            cv.text(sub, x + 18, yb - G.MARGIN, 22, judged && Math.abs(gap) >= g.tol ? col : t.dim, { spacing: 0.3 });
        }

        function drawFuel(cv, t, d) {
            fuelSeen = clk();
            const pu = pU(), pd = pressU(), running = G.isNum(d.rpm) && d.rpm > 500;
            const val = (k) => d[k];        // (data() has left out what is too old)
            const dT = (x) => (G.isNum(x) ? (settings.get('tempUnit') === 'f' ? x * 1.8 : x) : null);
            const iatRise = G.isNum(val('iat')) && G.isNum(d.ambient) ? d.iat - d.ambient : null;
            const off = running ? '' : '  ·  engine off';
            drawTiles(cv, t, [
                shown('iat') && { label: 'Intake air (IAT)', value: T(val('iat')), unit: tU(), decimals: 0, history: hist.iat.map(T),
                    zones: [{ from: T(50), to: T(65), color: 'warn' }, { from: T(65), to: 999, color: 'crit' }],
                    sub: G.isNum(val('iat')) ? mm(hist.iat, T, 0, null, val('iat')) : fuelWhy('iat') },
                shown('hpfp') && { label: 'High pressure fuel', value: P(val('hpfp')), unit: pu, decimals: 0, history: hist.hpfp.map(P),
                    zones: running ? [{ from: -99, to: P(20), color: 'crit' }] : [],
                    sub: G.isNum(val('hpfp')) ? mm(hist.hpfp, P, 0, null, val('hpfp')) + off : fuelWhy('hpfp') },
                shown('lpfp') && { label: 'Low pressure fuel', value: P(val('lpfp')), unit: pu, decimals: pd[3], history: hist.lpfp.map(P),
                    zones: running ? [{ from: -99, to: P(3), color: 'crit' }, { from: P(3), to: P(4), color: 'warn' }] : [],
                    sub: G.isNum(val('lpfp')) ? mm(hist.lpfp, P, pd[3], null, val('lpfp')) + off : fuelWhy('lpfp') },
                shown('iat') && { label: 'Intake air above outside', value: dT(iatRise), unit: tU(), decimals: 0, history: hist.iatRise.map(dT),
                    zones: [{ from: dT(25), to: dT(40), color: 'warn' }, { from: dT(40), to: 999, color: 'crit' }],
                    sub: G.isNum(iatRise) ? mm(hist.iatRise, dT, 0, 'heat soak', iatRise) : 'needs IAT + outside temperature' },
                shown('timing') && { label: 'Ignition timing (before TDC)', value: val('timing'), unit: '°', decimals: 1, history: hist.timing,
                    sub: G.isNum(val('timing')) ? mm(hist.timing, (x) => x, 1, null, val('timing')) : fuelWhy('timing') },
                shown('boostCtl') && { draw: (c, th, x, y, w, h) => pairTile(c, th, x, y, w, h, {
                    label: 'Boost: target vs actual', targetLabel: 'Target', actual: P(val('boostActual')), target: P(val('boostTarget')),
                    unit: pu, decimals: pd[2], tol: P(0.15), idle: P(0.2), why: d.boostTargetOver ? 'past the end of its scale' : fuelWhy('boostCtl'),
                    histA: hist.boostActual.map(P), histT: hist.boostTarget.map(P) }) },
                shown('load') && { draw: (c, th, x, y, w, h) => pairTile(c, th, x, y, w, h, {
                    label: 'Air charge vs request', targetLabel: 'Requested', actual: val('loadActual'), target: val('loadTarget'),
                    unit: '%', decimals: 0, tol: 10, idle: 40, why: fuelWhy('load'), top: d.loadActualOver,
                    histA: hist.loadActual, histT: hist.loadTarget }) },
                shown('misfire') && { draw: (c, th, x, y, w, h) => cylTile(c, th, x, y, w, h, usingDemo() ? d.misfire : fuelT.misfire && clk() - fuelT.misfire < 300000 ? live.misfire : null, d) },
            ].filter(Boolean));
        }

        /*
         * Fuel mix (issue #203, with its setting): how much E85 and pump fuel to put in for a target ethanol share. The
         * fuel in the tank is the cluster's (KombiIF, only watched with the setting on), or set by hand without it.
         * What is in the tank now and the target are kept in the settings; Filled in remembers the mix it reached.
         */
        const mixOn = () => settings.get('flexBlend') === true;
        const pageCount = () => PAGES.length + (mixOn() ? 1 : 0);
        const num = (k, d) => (G.isNum(Number(settings.get(k))) ? Number(settings.get(k)) : d);
        function drawMix(cv, t) {
            mhdPort = Date.now();
            const tank = num('tankSize', 60), liveL = G.isNum(tankLive) && Date.now() - tankT < 120000 && tankLive <= tank + 5 ? Math.min(tankLive, tank) : null;
            const nowL = liveL !== null ? liveL : handL !== null ? handL : Math.round(tank / 4);
            const mE = ethNow(), carE = mE && G.isNum(mE.sensor) && mE.sensor > 0 ? mE.sensor : null, nowE = carE !== null ? carE : num('mixNow', 10), target = num('mixTarget', 30), e85 = num('e85Share', 85), pump = num('pumpShare', 10);
            const r = blend({ tank, now: nowL, nowE, target, e85, pump });
            const step = (k, by, lo, hi, d) => () => { settings.set(k, Math.max(lo, Math.min(hi, num(k, d) + by))); return render(); };
            // (the number font has digits only: the unit beside it in the text font)
            const row = (y, label, value, unit, sub, minus, plus, key) => {
                cv.text(label, 44, y + 30, 24, t.text, { font: 'bold' });
                if (sub) cv.text(sub, 44, y + 58, 18, t.dim);
                cv.text(unit, 572, y + 38, 26, t.dim, { align: 'right' });
                cv.text(String(value), 536, y + 38, 40, t.text, { font: 'num', align: 'right' });
                if (minus) G.button(cv, t, 590, y + 4, 64, 52, '-', minus, { key: key + '-' });
                if (plus) G.button(cv, t, 666, y + 4, 64, 52, '+', plus, { key: key + '+' });
            };
            G.panel(cv, t, 24, G.TOP, 744, 468, 'The tank now');
            row(G.TOP + 56, 'Fuel in the tank', Math.round(nowL), 'l', liveL !== null ? 'from the car, of ' + tank + ' l' : 'set by hand (the car sent none), of ' + tank + ' l',
                liveL === null ? () => { handL = Math.max(0, nowL - 5); return render(); } : null,
                liveL === null ? () => { handL = Math.min(tank, nowL + 5); return render(); } : null, 'mix-l');
            row(G.TOP + 156, 'Ethanol in it now', nowE, '%', carE !== null ? 'live from the flex fuel sensor (MHD)' : 'the mix you last filled', carE !== null ? null : step('mixNow', -5, 0, 100, 10), carE !== null ? null : step('mixNow', 5, 0, 100, 10), 'mix-now');
            row(G.TOP + 256, 'Target', target, '%', 'E30 = 30 %', step('mixTarget', -5, 0, 100, 30), step('mixTarget', 5, 0, 100, 30), 'mix-target');
            cv.text('E85 at the pump: ' + e85 + ' % ethanol, pump fuel: ' + pump + ' %, tank ' + tank + ' l (Settings)', 44, G.TOP + 392, 18, t.dim);
            cv.text('E85 is often 70 - 85 % (less in winter): check the station\'s label.', 44, G.TOP + 420, 18, t.dim);
            G.panel(cv, t, 784, G.TOP, 792, 468, 'To fill up' + (r.fill > 0 ? ' (' + Math.round(r.fill) + ' l)' : ''));
            if (r.fill <= 0) cv.text(r.why || 'the tank is full', 808, G.TOP + 120, 28, t.dim, { font: 'bold' });
            else {
                cv.text('E85', 808, G.TOP + 110, 26, t.dim, { font: 'bold', spacing: 0.3 });
                const w1 = cv.text(String(r.e85L.toFixed(1)), 808, G.TOP + 196, 84, t.text, { font: 'num' });
                cv.text('l', 818 + w1, G.TOP + 196, 32, t.dim);
                cv.text('Pump fuel', 1180, G.TOP + 110, 26, t.dim, { font: 'bold', spacing: 0.3 });
                const w2 = cv.text(String(r.pumpL.toFixed(1)), 1180, G.TOP + 196, 84, t.text, { font: 'num' });
                cv.text('l', 1190 + w2, G.TOP + 196, 32, t.dim);
                cv.text('Ends at ' + r.result + ' % ethanol', 808, G.TOP + 262, 28, r.ok ? t.text : t.warn, { font: 'bold' });
                if (!r.ok) cv.text(r.why, 808, G.TOP + 296, 20, t.warn);
                cv.text('Put the E85 in first, it mixes as you fill the rest.', 808, G.TOP + 340, 18, t.dim);
            }
            G.button(cv, t, 808, G.TOP + 380, 340, 60, 'Filled in', () => { settings.set('mixNow', Math.round(r.result)); handL = null; return render(); },
                { primary: true, key: 'mix-filled', busy: r.fill <= 0 });
            cv.text('sets "in it now" to ' + Math.round(r.result) + ' %', 1164, G.TOP + 418, 18, t.dim);
        }

        function drawChassis(cv, t, d) {
            chassisSeen = clk();
            if (G.isNum(d.gLat) && G.isNum(d.gLong)) { trail.push([d.gLat, d.gLong]); if (trail.length > 60) trail.shift(); }
            // xDrive column and tyre card when shown; the g-force card takes the space of hidden ones
            const xd = settings.get('xdrive');
            const showAwd = xd === 'on' || (xd !== 'off' && (awdSeen || usingDemo()));
            const showTyres = shown('tyres'), right = showAwd ? 1196 : 1576;
            const gw = showTyres ? 480 : right - 24;
            // the room below the page (on the car, with no bar under it): the g-g diagram grows into it until its
            // g line ends G.MARGIN over the panel's bottom, as the tyres' and xDrive's last lines; the xDrive bars spread over it
            const room = G.pageBottom(cv) - G.BOTTOM, grow = Math.round(G.toMargin(room, 38) / 2), dx = G.toMargin(room, 28);
            G.panel(cv, t, 24, G.TOP, gw, G.BOTTOM - G.TOP, 'G-force');
            G.gmeter(cv, t, 24 + gw / 2, 258 + grow, 164 + grow, { lat: d.gLat, long: d.gLong, trail, max: 1.5, flipLong: settings.get('flipLong') });
            if (showTyres) drawTyres(cv, t, 528, G.TOP, right - 528, G.BOTTOM - G.TOP, d);
            if (showAwd) {
                const ax = 1220, aw = 356;
                G.panel(cv, t, ax, G.TOP, aw, G.BOTTOM - G.TOP, 'xDrive');
                const AWD = { _4WD_STANDARD: '4WD', _4WD_ALTERNATIV: '4WD SPORT', _2WD: '2WD', AWDSAND: 'SAND' };      // (as the cluster writes it)
                const mode = AWD[d.awd] || '--';
                const hot = d.awdQual === 'FUNKTION_NICHT_VERFUEGBAR_FEHLER';
                cv.text(mode, ax + 24, 160, Math.min(52, Math.floor(52 * (aw - 48) / Math.max(1, cv.textWidth(mode, 52, { font: 'mslant' })))), hot ? t.crit : t.text, { font: 'mslant' });
                if (hot) cv.text('Derated / off', ax + 24, 196, 22, t.crit, { font: 'bold', spacing: 0.3 });
                const sp = xdriveSplit(d), rear = sp.rear;
                G.bar(cv, t, ax + 24, 262 + Math.round(dx / 2), aw - 48, 80, { label: 'Front', value: G.isNum(rear) ? 100 - rear : null, unit: '%', ramp: 'hot' });
                G.bar(cv, t, ax + 24, 392 + dx, aw - 48, 80, { label: 'Rear', value: rear, unit: '%', ramp: 'hot' });
                // where the split came from when it isn't the car's own torque split
                // under the mode: front axle torque and where the split came from, when it isn't the car's own
                const note = G.isNum(sp.nm) ? 'front ' + G.fmt(TQ(sp.nm), 0) + ' ' + tqU() + ' (transfer case)'
                    : sp.from ? 'from ' + sp.from : !G.isNum(rear) ? 'car sends no torque split' : '';
                if (note) cv.text(note, ax + 24, 232, 20, t.dim);
            }
        }

        /** Top-down car with each tyre's pressure (against the car's target) and temperature (when shown). */
        function drawTyres(cv, t, x, y, w, h, d) {
            const temps = shown('tyreTemp');
            const p = G.panel(cv, t, x, y, w, h, 'Tyres');
            const unitP = pU(), dec = pressU()[4];
            const cx = x + w / 2, top = y + 70, bh = h - 100 + G.toMargin(p.h - h, 26), bw = 150;     // rear tyres: G.MARGIN over the panel's real bottom
            // body: rounded shell, windscreen + rear window, FRONT marker
            cv.roundRect(cx - bw / 2, top, bw, bh, 52, withAlpha(t.track, 0.9));
            cv.strokeRoundRect(cx - bw / 2, top, bw, bh, 52, 3, t.tick);
            cv.roundRect(cx - bw / 2 + 18, top + bh * 0.24, bw - 36, 34, 12, withAlpha(t.tick, 0.45));
            cv.roundRect(cx - bw / 2 + 22, top + bh * 0.70, bw - 44, 26, 10, withAlpha(t.tick, 0.35));
            cv.text('Front', cx, top + 36, 20, t.dim, { align: 'center', font: 'bold', spacing: 0.3 });
            const tyw = 34, tyh = 84, big = w > 900;
            const corners = [['FL', -1, top + 30], ['FR', 1, top + 30], ['RL', -1, top + bh - 30 - tyh], ['RR', 1, top + bh - 30 - tyh]];
            for (const [k, side, ty] of corners) {
                const temp = d['t' + k], pr = Pt(d['p' + k]), tgt = Pt(d['pt' + k]);
                // pressure: big, coloured against the target
                let pc = G.isNum(pr) ? t.text : t.dim;
                if (G.isNum(pr) && G.isNum(tgt) && tgt > 0) { const r = pr / tgt; pc = r < 0.85 ? t.crit : r < 0.93 || r > 1.15 ? t.warn : GO; }
                // tyre colour: temperature, or the pressure state when temperatures are hidden
                const tc = !temps ? (G.isNum(pr) ? pc : t.tick) : !G.isNum(temp) ? t.tick : temp < 20 ? t.cold : temp > 105 ? t.crit : temp > 90 ? t.warn : t.accent;
                const tx0 = side < 0 ? cx - bw / 2 - tyw - 8 : cx + bw / 2 + 8;
                cv.roundRect(tx0, ty, tyw, tyh, 10, tc);
                for (let i = 1; i < 4; i++) cv.fillRect(tx0 + 6, ty + i * tyh / 4, tyw - 12, 2, withAlpha(t.bg, 0.35));
                const al = side < 0 ? 'right' : 'left', lx = side < 0 ? tx0 - 26 : tx0 + tyw + 26;
                const ps = hold('tyre.' + side + '.' + Math.round(ty), G.fmt(pr, dec)), size = (big ? 72 : 56) + (temps ? 0 : 16), py = ty + (temps ? 52 : 62);
                const pw = cv.text(ps, lx + (side < 0 ? -cv.textWidth(' ' + unitP, 24) : 0), py, size, pc, { align: al, font: 'num' });
                cv.text(' ' + unitP, side < 0 ? lx : lx + pw, py, 24, t.dim, { align: al });
                cv.text(G.isNum(tgt) ? 'target ' + G.fmt(tgt, dec) : 'no target', lx, py + 30, 22, t.dim, { align: al });
                if (temps) cv.text(G.isNum(temp) ? G.fmt(T(temp), 0) + tU() : '--' + tU(), lx, ty + 118, 30, G.isNum(temp) ? tc : t.dim, { align: al, font: 'bold' });
            }
        }

        /*
         * Pages warmed up ahead: a few seconds after the start each page with big pictures (the Live view's turbo and
         * manifold, the Exhaust page's tips) is drawn once out of sight (clipped to nothing, one every 1.5 s, its buttons
         * not kept, the reads it asks for put back). Its pictures are only asked for: made ready a few milliseconds at a
         * time and kept in the data folder (qm_pics.js), so the page's first view has them in a moment, on this start
         * and every later one.
         */
        const WARM = [[2, 'turbo'], [2, 'port'], [1, 'exhaust']], warm = { i: 0, at: 0 };
        function warmPages(cv, t, d) {
            if (warm.i >= WARM.length || showSet || !side) return;
            const now = Date.now();
            if (now - startT < 8000 || now - warm.at < 1500 || typeof cv.clip !== 'function' || typeof cv.image !== 'function') return;
            const [pg, tab] = WARM[warm.i++];
            warm.at = now;
            const st = pg === 2 ? liveSt : exTab, st0 = Object.assign({}, st), nT = cv.targets ? cv.targets.length : 0;
            const keep = [liveSeen, engineSeen, mhdPort, mhdSeen, flapAngle, liveTab];
            st.tab = tab; allPics = true;
            cv.xf(); cv.clip(0, 0, 0, 0);
            try { QMGlass.makeAhead(() => (pg === 2 ? drawLivePage : drawExhaustPage)(cv, t, d)); } catch (e) { log.warn('warm: ' + (e && e.message)); } finally {
                cv.xf(); cv.noclip();
                if (cv.targets) cv.targets.length = nT;
                allPics = false;
                Object.keys(st).forEach((k) => delete st[k]); Object.assign(st, st0);
                liveSeen = keep[0]; engineSeen = keep[1]; mhdPort = keep[2]; mhdSeen = keep[3]; flapAngle = keep[4]; liveTab = keep[5];
            }
        }
        // (the pages that show the car's values as they come; the others are lists, buttons and saved runs)
        const LIVELY = { 0: 1, 2: 1, 3: 1, 4: 1, 5: 1 };
        async function render() {
            const t = ctx.theme(), d = data();
            const cv = ctx.canvas(W, H).clear(t.bg);
            if (page >= pageCount()) page = 0;
            if (!showSet && LIVELY[page]) drawnAt = clk();
            side = sideRoom(cv);
            // the rail replaces the kit's header row (tabs, Settings), so the page moves up and grows into it
            if (ctx.display && ctx.display.setHeader) ctx.display.setHeader(!side);
            if (showSet && !side) showSet = false;     // (no page menu: the kit's Settings tab)
            // a new page eases in (qm_motion.js): a short slide from the menu's side and a fade, on its colours
            const tr = QMMotion.pageIn(showSet ? 'set' : page + (page === 1 ? ':' + exTab.tab : ''), showSet ? pageCount() : page);
            QMMotion.fade(tr.a, cv);
            try {
                if (showSet) drawSettingsPage(cv, t);
                else {
                    [drawQmPage, drawExhaustPage, drawLivePage, drawThermal, drawFuel, drawLoggerPage, drawTunePage, drawFaultsPage, drawMix][page](cv, t, d);
                    if (page > 2 && page < 5) drawRailsPage(cv, t, d);
                }     // Schnimo side panels in the room beside the M Vitals pages
            } finally { QMMotion.fade(); }
            drawSidePage(cv);
            header(cv, t);
            warmPages(cv, t, d);
            if (!render.n) { render.n = 1; log.info('first frame drawn'); }
            await ui.image('MAIN_GFX', cv);
        }

        ui.onClick('BTN_PAGE', () => { page = (page + 1) % pageCount(); return render(); });
        ui.onClick('BTN_PREV', () => { page = (page + pageCount() - 1) % pageCount(); return render(); });
        ctx.onTab((i) => { showSet = false; page = i; return render(); });
        // Dash: tap the right panel to slide between G-force and xDrive
        ctx.onTap((x, y) => { if (page === 0 && !showSet && QM.hitRight(x, y)) { QM.toggleRight(); return render(); } });
        // every screen refresh (60 fps) with the GPU renderer; 10 fps in software (PNG frames)
        // (30 fps on the GPU renderer: smooth, half the work of 60; while nothing on the page changes, 15 looks a second)
        const health = require('./qm_health').start({ log, page: () => (showSet ? 'Settings' : TAB_NAMES()[page] || 'page ' + page), gpu: () => (ctx.display && ctx.display.gpuStats) || null, ecu: () => ({ n: answers, lost: link.lost || 0, busy: link.busy || 0, many: rd.most(dme.ecu) }), obd: QMShare.state, car: ctx.signals.reads || null });
        ctx.loop('MAIN', 10, health.timed('screen', render), { gpuFps: 30, gpuIdleMs: 60 });
        settings.onChange((k) => {
            if (k === 'maxPower' || k === 'powerSource') { delete peak.power; delete demoPeak.power; }
            if (k === 'boostSource') { delete peak.boost; updBoost(); }
            if (k === 'page') page = pageIdx(settings.get('page'));
        });
        // Schnimo on the cluster (widget) and the HUD: settings clusterWidget / hud (qm_cluster.js)
        const clusterSrc = {
            timed: health.timed,
            // fast: the widget, the HUD, the guide strip or iDrive 7's whole design is on (pop-ups alone don't count); shows: the
            // design (DESIGN's names, 'theme' the whole one, 'guide' the full strip); hud: the HUD is on
            data: (fast, shows, hud) => {
                if (fast) { engineSeen = clusterAt = clk(); clusterShows = shows || ''; if (hud) hudAt = clusterAt; }
                const d = data(), pu = settings.get('pressUnit'), bm = BOOST_MAX[settings.get('boostMax')] || BOOST_MAX['2.55'];
                const gr = gearText(d);
                return {
                    rpm: d.rpm, speed: V(d.speed), vUnit: settings.get('speedUnit') === 'mph' ? 'mph' : 'km/h', boost: P(d.boost), peak: P((usingDemo() ? demoPeak : peak).boost),
                    ghost: pulls && settings.get('pullGhost') !== false ? (function () { const g = pulls.ghost(); return g ? { delta: g.delta, boost: P(g.boost) } : null; })() : null,
                    predict: predictor && settings.get('boostPredict') !== false ? (function () { const q = (usingDemo() ? demoPredictor : predictor).now(); return q ? { boost: P(q.boost), secs: q.secs, sweet: q.sweet, live: q.live } : null; })() : null,
                    gLat: d.gLat, gLong: d.gLong, bestId: pulls && pulls.report() && pulls.report().best ? pulls.report().id : 0,
                    zuzu: zuzu && settings.get('clusterDesign') === 'zuzu' ? (usingDemo() ? demoZuzu : zuzu).view(Date.now()) : null,
                    // the report pops up once you're off the throttle (not mid-run when the gearbox shifts into the next gear)
                    report: pulls && pulls.report() && !pulls.active() && !(G.isNum(d.throttle) && d.throttle > 40) ? Object.assign({}, pulls.report(), { peakP: P(pulls.report().peak), pUnit: pU(), tUnit: tU(), iatDelta: G.isNum(pulls.report().iatRise) ? (tU() === '°F' ? pulls.report().iatRise * 1.8 : pulls.report().iatRise) : null }) : null, boostMax: pu === 'psi' ? bm[1] : pu === 'kpa' ? bm[2] : bm[0], pUnit: pU(),
                    oil: d.oil, coolant: d.coolant, gearbox: G.isNum(d.gearbox) ? d.gearbox : d.egs, T, tUnit: tU(), iat: d.iat, throttle: d.throttle, lambda: d.lambda, brake: !usingDemo() && Date.now() - brakeAt < 2000 ? !!live.brakeOn : false,
                    knock: usingDemo() ? null : knockW.view(Date.now()),
                    shiftCall: pulls && settings.get('pullCoach') !== false ? pulls.call() : null,
                    gear: gr ? (gr.num || gr.letter) : '', red: engine.redline(), demo: usingDemo(), ambient: d.ambient, torque: d.torque, driveName: modeName(driveNow),
                    // (the cluster's Twin dials and Scope: torque comes in Nm, shown in the unit picked; the power as the app's)
                    tqK: TQ(1), tqUnit: tqU(), power: PW(power(d).kw), powerU: pwU(),
                    pDec: pressU()[2],     // (the widget's boost: bar 2 decimals, psi 1, kPa 0)
                };
            },
            // nothing going on: the cluster can look for its pop-ups less often
            calm: () => !showing().run,
            // Schnimo's menu on the HUD while it is open (it takes the HUD)
            hudMenu: () => (hudMenu ? hudMenu.view() : null),
            // the turbo cool-down while it counts (HUD and widget), and its start / done once each (pop-ups)
            cool: () => (coolDown ? coolDown.view() : null),
            // a drag run's time, once, when the run has ended
            dragEvent: () => {
                const r = drag && drag.done();
                if (!r || r.id === dragShown) return null;
                dragShown = r.id;
                return Date.now() - r.id < 30000 ? QMDrag.popup(r, settings.get('speedUnit') === 'mph') : null;
            },
            coolEvent: () => (coolDown ? coolDown.take() : null),
        };
        clusterOut = QMCluster.start(ctx, clusterSrc);
        // the cabin light (qm_cabin.js): any colour on the ambient light modules; nothing sent while it is off
        cabin = new QMCabin.Cabin({ signals: ctx.signals, log, settings, data: () => clusterSrc.data(false) });
        // held while the light show or the fault scan use the body controller's link (one request at a time)
        // (and during a pull, unless it is the boost colour: the pull's data comes first)
        setInterval(() => { if (cabin) cabin.hold('qm', !!((lights && (lights.running || lights.finding)) || (faults && faults.busy) || (pulls && pulls.active() && cabin.mode() !== 'boost'))); }, 500).unref();
        // the climate bar feature is gone: Schnimo taken out of any Overlays slot once, quietly (qm_strip.js)
        setTimeout(() => { QMStrip.cleanup(log); }, 20000).unref();
        setTimeout(() => { QMStrip.cleanup(log); }, 90000).unref();       // (again: Overlays may start after Schnimo)
        // the ambient light follows boost and revs: settings ambientBoost, ambientShift, colours (qm_ambient.js)
        ambient = QMAmbient.start(ctx, {
            data: () => {
                const d = data(), pu = settings.get('pressUnit'), bm = BOOST_MAX[settings.get('boostMax')] || BOOST_MAX['2.55'];
                return { boost: P(d.boost), boostMax: pu === 'psi' ? bm[1] : pu === 'kpa' ? bm[2] : bm[0], rpm: d.rpm, red: engine.redline(), demo: usingDemo() };
            },
        });
        /*
         * Safety (Stop all, the kit's panic.js): pressed in any app of the kit, Schnimo gives the car back - the exhaust
         * flap to the car (OEM), a light show stopped, the cabin light back to the car's colour - and sends nothing
         * more to the car (engine-unit reads, flap, maps) until it is resumed. Schnimo's own STOP ALL button
         * (Settings, Exhaust & Tune) presses it for every app. With an OBD tool seen on the port (qm_share.js) and the
         * setting obdStopOthers on, Schnimo holds Stop all for the other apps so they leave the engine unit alone, and lets
         * go once the tool has gone; Schnimo itself goes on, gently, meanwhile.
         */
        const panic = ctx.panic || null;
        let obdHold = false;
        const mineForObd = (by) => obdHold && by === ctx.spec.id;
        ctx.panicQuiet = () => !!(panic && panic.on && mineForObd(panic.by));
        if (ctx.onPanic) ctx.onPanic((on, by) => {
            if (on && mineForObd(by)) return;                        // our own hold for the OBD tool: Schnimo goes on
            stopAllOn = !!on;
            if (!on) { log.info('stop all ended: Schnimo goes on'); return; }
            log.warn('stop all (from ' + by + '): Schnimo gives the car back');
            autoFlap.press('OEM').catch(() => {});
            if (lights) { try { lights.stop(); } catch (e) { /* stopped */ } }
            if (cabin) { try { if (cabin.lights && cabin.ours) cabin.lights.carColour(); cabin.hold('stopall', true); } catch (e) { /* gone */ } }
        });
        if (ctx.onPanic) ctx.onPanic((on) => { if (!on && cabin) cabin.hold('stopall', false); });
        const stopAllBtn = () => {
            if (settings.get('stopAll') !== true) return;
            settings.set('stopAll', false);
            if (!panic) return;
            if (panic.on) { obdHold = false; panic.set(false); } else { obdHold = false; panic.set(true); }
        };
        /*
         * "MHD logging" (qm_share.js manual()): nothing is read from the car's control units, so that the log of a tool on the
         * OBD port has no holes, until it is switched off or the car is locked and left. The mark in /tmp (gone with a restart of
         * the head unit) keeps it on over a restart of the app alone, in the middle of a log.
         */
        const mhdMark = path.join(process.env.MGU_PANIC_DIR || '/tmp', 'schnimo-mhd-logging');
        const mhdLog = () => {
            const on = settings.get('mhdLog') === true;
            if (on === QMShare.state().manual) return;
            QMShare.manual(on);
            try { if (on) fs.writeFileSync(mhdMark, '1'); else fs.unlinkSync(mhdMark); } catch (e) { /* no mark: off after a restart */ }
            log.info('MHD logging ' + (on ? 'on: nothing is read from the control units' : 'off: reading again'));
        };
        if (settings.get('mhdLog') === true && !fs.existsSync(mhdMark)) settings.set('mhdLog', false, 'app');
        mhdLog();
        settings.onChange((k) => { if (k === 'mhdLog') { mhdLog(); render(); } });
        setInterval(() => {
            if (cabin) cabin.hold('obd', QMShare.quiet());
            if (settings.get('mhdLog') === true && link.parked()) settings.set('mhdLog', false, 'app');
        }, 1000).unref();
        stopAllBtn();
        settings.onChange((k) => { if (k === 'stopAll') stopAllBtn(); });
        setInterval(() => {
            if (!panic) return;
            const want = QMShare.state().shared && settings.get('obdStopOthers') !== 'off';
            if (want && !panic.on) { obdHold = true; panic.set(true); log.warn('obd share: the other apps stopped while the OBD tool uses the engine unit'); }
            else if (!want && obdHold) { obdHold = false; if (panic.on && panic.by === ctx.spec.id) panic.set(false); log.info('obd share: the other apps go on again'); }
        }, 2000).unref();
        log.info('first render');
        const t0 = Date.now();
        render().then(() => log.info('first frame done ' + (Date.now() - t0) + ' ms')).catch((e) => log.warn('first render: ' + e));
    },
});
