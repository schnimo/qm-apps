'use strict';
/**
 * QM Sound Test - step 1 of turbo sounds through the car's speakers (QLD Motorsport).
 *
 * Asks the car's audio manager (GENIVI AudioManager, CommandControl) which sound sources, outputs (sinks) and
 * connections it has, and shows them. Read only: nothing plays, nothing is connected or changed. A separate app so
 * that a car whose software lacks this interface can't affect QLD Motorsport itself.
 *
 * The answer: on the screen, in the log, and as plain text in Settings > Results as QR (a phone photo of it is
 * all Queensland Motorsport needs).
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const { qrLogSheet } = require('./kit/qrlog');

const W = 1600, H = 520;
const AM = 'org.genivi.am.commandinterface.CommandControl';
const GOLD = '#f5b814', CREAM = '#f3ead2', DIM = '#8b8f97', OK = '#3ddc84', WARN = '#ff7a1a', BG = '#0d0e11';

mgu.run({
    async start(ctx) {
        const { ui, log } = ctx;
        let res = { state: 'asking', text: 'Asking the car...', lists: [null, null, null], errors: [], at: 0 };
        let page = 0;
        const firstList = (r) => { if (r && typeof r === 'object') for (const k of Object.keys(r)) if (Array.isArray(r[k])) return r[k]; return null; };
        const idOf = (o) => { if (!o || typeof o !== 'object') return '?'; const k = Object.keys(o).find((x) => /ID$/.test(x)); return k ? o[k] : '?'; };
        const availOf = (o) => { const a = o && o.availability; return a && typeof a === 'object' ? String(a.availability || '').replace(/^A_/, '') : ''; };

        async function check() {
            res = { state: 'asking', text: 'Asking the car...', lists: [null, null, null], errors: [], at: Date.now() };
            render();
            try {
                let gone = '';
                try { const m = JSON.parse(fs.readFileSync(path.join(__dirname, 'kit', 'missing-interfaces.json'), 'utf8')); gone = Object.keys(m).find((k) => k.indexOf(AM) === 0) || ''; } catch (e) { /* none taken out */ }
                if (gone) { res.state = 'warn'; res.text = 'This car has no audio manager for apps (taken out at install: ' + gone + ')'; log.warn('sound test: ' + gone); return render(); }
                if (!ctx.signals || !ctx.signals.proxy || !ctx.signals.call) throw new Error('method calls not available in this kit');
                const p = await ctx.signals.proxy(AM, '1');
                const ask = (m) => ctx.signals.call(p, m, {}, 4000).then((r) => ({ r }), (e) => ({ e: String((e && e.message) || e).slice(0, 120) }));
                const A = [await ask('getListMainSources'), await ask('getListMainSinks'), await ask('getListMainConnections')];
                ['sources', 'outputs', 'connections'].forEach((n, i) => log.info('sound test: ' + n + ' ' + (A[i].e ? 'error ' + A[i].e : JSON.stringify(A[i].r).slice(0, 8000))));
                res.lists = A.map((x) => (x.e ? null : firstList(x.r)));
                res.errors = A.map((x) => x.e || '');
                if (res.lists.every((l) => !l)) { res.state = 'warn'; res.text = 'The audio manager did not answer: ' + (res.errors.find(Boolean) || 'empty replies'); }
                else {
                    const playing = res.lists[2] ? res.lists[2].filter((c) => c && /CONNECTED/.test(String(c.connectionState)) && !/DIS/.test(String(c.connectionState))).length : '?';
                    res.state = 'ok';
                    res.text = 'The audio manager answers: ' + (res.lists[0] ? res.lists[0].length : '?') + ' sources, ' + (res.lists[1] ? res.lists[1].length : '?') + ' outputs, ' + playing + ' playing now';
                }
            } catch (e) {
                res.state = 'warn'; res.text = 'No answer from the audio manager: ' + String((e && e.message) || e).slice(0, 120);
                log.warn('sound test: ' + e);
            }
            return render();
        }

        function rows(list, kind) {
            if (!list) return [];
            return list.map((o) => {
                if (kind === 2) return '#' + idOf(o) + '  source ' + o.sourceID + ' -> output ' + o.sinkID + '  ' + String(o.connectionState || '').replace(/^CS_/, '');
                return '#' + idOf(o) + '  ' + (o.name || '(no name)') + (availOf(o) ? '  · ' + availOf(o) : '');
            });
        }

        function render() {
            const cv = ctx.canvas(W, H).clear(BG);
            cv.text('QM SOUND TEST', 40, 58, 30, GOLD, { font: 'bold', spacing: 0.12 });
            cv.text('Read only: plays nothing, changes nothing', 360, 58, 18, DIM);
            const c = res.state === 'ok' ? OK : res.state === 'warn' ? WARN : DIM;
            cv.fillRect(40, 84, 4, 40, c);
            cv.text(res.text, 60, 112, 22, res.state === 'warn' ? '#ffb27a' : CREAM);
            const cols = [['SOURCES', 0], ['OUTPUTS', 1], ['CONNECTIONS', 2]];
            const per = 8;
            cols.forEach(([h, k], j) => {
                const x = 40 + j * 520, r = rows(res.lists[k], k);
                cv.text(h + (res.lists[k] ? ' (' + res.lists[k].length + ')' : ''), x, 170, 16, DIM, { font: 'bold', spacing: 0.25 });
                if (res.errors[k]) cv.text('error: ' + res.errors[k].slice(0, 44), x, 204, 16, '#ffb27a');
                r.slice(page * per, page * per + per).forEach((line, i) => cv.text(line.slice(0, 46), x, 204 + i * 34, 18, CREAM));
            });
            const pages = Math.max(1, ...res.lists.map((l) => Math.ceil((l ? l.length : 0) / per)));
            if (page >= pages) page = 0;
            cv.text('Page ' + (page + 1) + ' / ' + pages + '   ·   Settings > Results as QR: photo it and send it to Queensland Motorsport', 40, 500, 16, DIM);
            return ui.image('MAIN_GFX', cv);
        }

        function resultsText() {
            const out = ['QM Sound Test ' + ctx.spec.version, res.text];
            ['Sources', 'Outputs', 'Connections'].forEach((h, k) => {
                out.push(h + ':' + (res.errors[k] ? ' error ' + res.errors[k] : ''));
                rows(res.lists[k], k).forEach((l) => out.push(' ' + l));
            });
            return out.join('\n');
        }
        if (ctx.settingsRow) ctx.settingsRow({ label: 'Results as QR', value: 'For a phone camera, as plain text',
            open: () => qrLogSheet({ title: 'Results as QR', plain: true, text: resultsText, app: 'QM Sound Test', version: ctx.spec.version,
                help: ['Point the phone camera at the code:', 'it reads as plain text, no app needed.', 'Several pages: one photo each.'] }) });
        ui.onClick('BTN_ACTION', () => check());
        ui.onClick('BTN_PAGE', () => { page++; return render(); });
        ctx.loop('MAIN', 2, render);
        check().catch((e) => log.warn('sound test: ' + e));
    },
});
