const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const { createServer } = require('./mock-ep');
const { detectQuestion } = require('../lib/detect-question');
const { playChoiceRound } = require('../lib/choice-handler');
const { setup } = require('./choice-renderer-fixture');
(async () => {
    const server = createServer(); await new Promise(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${server.address().port}`;
    let browser;
    try {
        browser = await puppeteer.launch({ headless: true, executablePath: process.env.HANDLER_EXECUTABLE_PATH || undefined });
        const page = await browser.newPage();
        await setup(page, origin);
        const descriptor = await detectQuestion(page);
        assert.equal(descriptor.kind, 'choice'); assert.equal(descriptor.representation, 'renderer-template');
        assert.equal(descriptor.correct.length, 1);
        // DOM and preview order both change; exact element/template association wins.
        await page.evaluate(() => { const f = window.mathFixture; f.group.prepend(f.previews[1].element); f.previews.reverse(); });
        let selected = false;
        const outcome = await playChoiceRound(page, descriptor, { enter: false, timeout: 30, shouldStop: () => selected, log: message => { if (message.startsWith('Selected ')) selected = true; } });
        assert.equal(await page.evaluate(() => window.mathFixture.clicks.length), 1, JSON.stringify(outcome));
        assert.equal(await page.evaluate(() => window.mathFixture.clicks[0]), descriptor.correct[0]);
        // Auto-mode submission still uses the existing keyed controls.
        await setup(page, origin);
        const auto = await detectQuestion(page);
        await page.evaluate(() => {
            const button = [...document.querySelectorAll('#sa-navigation-controls button')].find(b => b.textContent.trim() === 'Submit');
            button.addEventListener('click', event => { event.stopImmediatePropagation(); window.mathFixture.q.questionIndex++; }, true);
        });
        const automatic = await playChoiceRound(page, auto, { enter: true, timeout: 1000, shouldStop: () => false });
        assert.equal(automatic.status, 'advanced', JSON.stringify(automatic));
        assert.equal(await page.evaluate(() => window.mathFixture.clicks.length), 1);
        await setup(page, origin);
        await page.evaluate(() => {
            const f = window.mathFixture;
            f.comp.Options.forEach((o, i) => { o.Correct = i === 1; });
            f.metadata.Options.forEach((o, i) => { o.Correct = i === 1; });
        });
        const booleanDescriptor = await detectQuestion(page);
        assert.equal(booleanDescriptor.kind, 'choice', 'preserve coherent boolean marking');
        const booleanExpected = await page.evaluate(() => window.mathFixture.metadata.Options[1].TextTemplate);
        assert.deepEqual(booleanDescriptor.correct, [booleanExpected]);
        let booleanSelected = false;
        await playChoiceRound(page, booleanDescriptor, { enter: false, timeout: 30, shouldStop: () => booleanSelected,
            log: message => { if (message.startsWith('Selected ')) booleanSelected = true; } });
        assert.deepEqual(await page.evaluate(() => window.mathFixture.clicks), [booleanExpected]);
        // Source-shaped resolution changes template AND marking before render.
        // Deliberately use a different correct option than the raw metadata.
        await setup(page, origin);
        await page.evaluate(() => {
            const f = window.mathFixture;
            f.metadata.Options.forEach((o, i) => {
                o.TextTemplate = `Synthetic sentence with \`resolved_${i}\` units.`;
                o.Correct = i === 2 ? 'true' : 'false';
                f.previews[i].renderer.templateString = o.TextTemplate;
                f.previews[i].correct = i === 2;
            });
            f.comp.Options.forEach(o => { o.Correct = '{syntheticCorrectVariable}'; });
            f.group.prepend(f.previews[2].element);
            f.previews.reverse();
        });
        const resolved = await detectQuestion(page);
        assert.equal(resolved.kind, 'choice');
        assert.match(resolved.correct[0], /resolved_2/);
        let resolvedSelected = false;
        await playChoiceRound(page, resolved, { enter: false, timeout: 30, shouldStop: () => resolvedSelected,
            log: message => { if (message.startsWith('Selected ')) resolvedSelected = true; } });
        assert.deepEqual(await page.evaluate(() => window.mathFixture.clicks), resolved.correct);
        // A group with a formula choice can also contain plain alternatives.
        // This reproduced raw-template/template before the mixed-option fix.
        const mixed = async (correctPlain = true, block = false) => {
            await setup(page, origin);
            await page.evaluate(({ correctPlain, block }) => {
                const f = window.mathFixture;
                const text = block ? '[block\nNone of these\n]' : 'None of these';
                f.comp.Options[0].TextTemplate = text;
                f.metadata.Options[0].TextTemplate = text;
                f.previews[0].renderer.templateString = text;
                const render = f.previews[0].fields.renderGroup;
                render.replaceChildren();
                if (block) { const p = document.createElement('p'); p.textContent = 'None of these'; render.append(p); }
                else render.textContent = text;
                f.metadata.Options.forEach((o, i) => { o.Correct = String(i === (correctPlain ? 0 : 1)); f.previews[i].correct = i === (correctPlain ? 0 : 1); });
                f.group.prepend(f.previews[2].element); f.previews.reverse();
            }, { correctPlain, block });
        };
        for (const [plain, block] of [[true, false], [false, false], [true, true]]) {
            await mixed(plain, block);
            const d = await detectQuestion(page);
            assert.equal(d.kind, 'choice', JSON.stringify(d));
            assert.equal(d.representation, 'renderer-template');
            let selected = false;
            await playChoiceRound(page, d, { enter: false, timeout: 30, shouldStop: () => selected,
                log: message => { if (message.startsWith('Selected ')) selected = true; } });
            assert.deepEqual(await page.evaluate(() => window.mathFixture.clicks), d.correct);
        }
        for (const mutation of ['plain-mismatch', 'plain-loading', 'plain-math', 'plain-image', 'plain-control', 'plain-directive', 'plain-format', 'plain-blank', 'duplicate-plain', 'foreign-plain-option']) {
            await mixed();
            await page.evaluate(mutation => {
                const f = window.mathFixture, p = f.previews.find(p => p.option === f.metadata.Options[0]);
                const mutationActions = {
                    'plain-mismatch': () => { p.fields.renderGroup.textContent = 'Different'; },
                    'plain-loading': () => { p.fields.renderGroup.textContent = ''; },
                    'plain-math': () => { p.fields.renderGroup.innerHTML = '<span class="inline-formula">None of these</span>'; },
                    'plain-image': () => { p.fields.renderGroup.append(document.createElement('img')); },
                    'plain-control': () => { p.fields.renderGroup.append(document.createElement('input')); },
                    'foreign-plain-option': () => { p.option = { ...p.option }; },
                };
                mutationActions[mutation]?.();
                for (const [kind, text] of [['plain-directive', '[image id="unknown"]'], ['plain-format', '**None of these**'], ['plain-blank', ' ']]) {
                    if (mutation === kind) { f.comp.Options[0].TextTemplate = text; f.metadata.Options[0].TextTemplate = text; p.renderer.templateString = text; p.fields.renderGroup.textContent = text; }
                }
                const mutationActions2 = {
                    'duplicate-plain': () => { f.metadata.Options[1].TextTemplate = f.metadata.Options[0].TextTemplate; },
                };
                mutationActions2[mutation]?.();
            }, mutation);
            assert.equal((await detectQuestion(page)).kind, 'unsupported', mutation);
            assert.equal(await page.evaluate(() => window.mathFixture.clicks.length), 0, mutation);
        }
        for (const mutation of ['formula-checkbox', 'formula-text-input', 'formula-disabled', 'formula-name', 'formula-parent', 'formula-foreign-check']) {
            await mixed();
            await page.evaluate(mutation => {
                const f = window.mathFixture, p = f.previews.find(p => p.option === f.metadata.Options[1]), check = p.fields.check;
                const mutationActions3 = {
                    'formula-checkbox': () => { check.type = 'checkbox'; },
                    'formula-text-input': () => { check.type = 'text'; },
                    'formula-disabled': () => { check.disabled = true; },
                    'formula-name': () => { check.name = 'foreign'; },
                    'formula-parent': () => { p.element.append(check); },
                    'formula-foreign-check': () => { p.fields.check = f.previews.find(p => p.option === f.metadata.Options[0]).fields.check; },
                };
                mutationActions3[mutation]?.();
            }, mutation);
            const d = await detectQuestion(page);
            assert.equal(d.kind, 'unsupported', mutation);
            assert.equal(d.diagnostic.check, 'input-binding', mutation);
            assert.equal(await page.evaluate(() => window.mathFixture.clicks.length), 0, mutation);
        }
        // Renderer-category detection can originate outside the option render
        // groups; even then every literal option needs its own exact binding.
        await mixed();
        await page.evaluate(() => {
            const f = window.mathFixture;
            for (const [i, option] of f.metadata.Options.entries()) {
                const p = f.previews.find(p => p.option === option), text = 'Literal alternative ' + i;
                f.comp.Options[i].TextTemplate = text; option.TextTemplate = text;
                p.renderer.templateString = text; p.fields.renderGroup.textContent = text;
            }
            const marker = document.createElement('span'); marker.className = 'katex'; f.group.append(marker);
        });
        assert.equal((await detectQuestion(page)).kind, 'choice');
        await page.evaluate(() => { window.mathFixture.previews[0].fields.renderGroup.textContent = 'Changed'; });
        assert.equal((await detectQuestion(page)).kind, 'unsupported');
        assert.equal(await page.evaluate(() => window.mathFixture.clicks.length), 0);
        for (const mutation of ['plain-text', 'plain-identity', 'plain-marking']) {
            await mixed(); const d = await detectQuestion(page);
            await page.evaluate(mutation => {
                const f = window.mathFixture, p = f.previews.find(p => p.option === f.metadata.Options[0]);
                const mutationActions4 = {
                    'plain-text': () => { p.fields.renderGroup.textContent = 'Changed'; },
                    'plain-identity': () => { p.option = { ...p.option }; },
                    'plain-marking': () => { p.correct = false; },
                };
                mutationActions4[mutation]?.();
            }, mutation);
            const result = await playChoiceRound(page, d, { enter: false, timeout: 20, shouldStop: () => false });
            assert.equal(result.status, 'stopped', mutation);
            assert.equal(await page.evaluate(() => window.mathFixture.clicks.length), 0, mutation);
        }
        for (const loading of ['all-math-missing', 'placeholder-text']) {
            await setup(page, origin);
            await page.evaluate(loading => {
                const f = window.mathFixture;
                for (const preview of f.previews) {
                    preview.element.querySelector('.inline-formula').remove();
                    if (loading === 'placeholder-text') {
                        // Plain backtick templates normalize nonempty and could
                        // match loading text without a raw-template routing gate.
                        const i = f.previews.indexOf(preview);
                        f.comp.Options[i].TextTemplate = `\`x${i}\``;
                        f.metadata.Options[i].TextTemplate = f.comp.Options[i].TextTemplate;
                        preview.renderer.templateString = f.comp.Options[i].TextTemplate;
                        preview.element.append(document.createTextNode(`\`x${i}\``));
                    }
                }
            }, loading);
            assert.equal((await detectQuestion(page)).kind, 'unsupported', loading);
            assert.equal(await page.evaluate(() => window.mathFixture.clicks.length), 0, loading);
        }
        for (const mutation of ['missing-cache','wrong-group','wrong-id','duplicate-component','duplicate-template','changed-correct','missing-preview','duplicate-element','foreign-option','wrong-renderer','wrong-render-group','missing-math','image','unreadable','changed-variable','missing-original','foreign-original','missing-displayed','foreign-displayed','duplicate-displayed','wrong-state-id','wrong-preview-id','wrong-preview-correct','invalid-resolved-correct','duplicate-resolved']) {
            await setup(page, origin);
            await page.evaluate(mutation => {
                const f = window.mathFixture;
                const mutationActions5 = {
                    'missing-cache': () => { delete f.q.cachedRenderers; },
                    'wrong-group': () => { f.component.visualElement = document.body; },
                    'wrong-id': () => { f.component.id = 'foreign'; },
                    'duplicate-component': () => { f.q.cachedRenderers[1].identifiedComponents.baseComponents[f.comp.ComponentID].push(f.component); },
                    'duplicate-template': () => { f.comp.Options[0].TextTemplate = f.comp.Options[1].TextTemplate; },
                    'changed-correct': () => { f.metadata.Options[1].Correct = 'false'; },
                    'missing-preview': () => { f.previews.pop(); },
                    'duplicate-element': () => { f.previews[0].element = f.previews[1].element; },
                    'foreign-option': () => { f.previews[1].option = { ...f.previews[1].option }; },
                    'wrong-renderer': () => { f.previews[1].renderer.templateString = 'other'; },
                    'wrong-render-group': () => { f.previews[1].fields.renderGroup = document.body; },
                    'missing-math': () => { f.previews[1].element.querySelector('.inline-formula').remove(); },
                    'image': () => { f.previews[1].element.append(document.createElement('img')); },
                    'unreadable': () => { delete f.comp.Options[1].TextTemplate; },
                };
                mutationActions5[mutation]?.();
                const state = f.component.componentState;
                const mutationActions6 = {
                    'missing-original': () => { delete state.originalMultiChoiceOptions; },
                    'foreign-original': () => { state.originalMultiChoiceOptions[0] = { ...f.metadata.Options[0] }; },
                    'missing-displayed': () => { delete state.displayedOptions; },
                    'foreign-displayed': () => { state.displayedOptions[0] = { ...f.metadata.Options[0] }; },
                    'duplicate-displayed': () => { state.displayedOptions[0] = state.displayedOptions[1]; },
                    'wrong-state-id': () => { state.componentID = 'foreign'; },
                    'wrong-preview-id': () => { f.previews[1].componentID = 'foreign'; },
                    'wrong-preview-correct': () => { f.previews[1].correct = false; },
                    'invalid-resolved-correct': () => { f.metadata.Options[0].Correct = 'unknown'; },
                    'duplicate-resolved': () => { f.metadata.Options[0].TextTemplate = f.metadata.Options[1].TextTemplate; },
                    'changed-variable': () => { f.metadata.Options[1].TextTemplate += 'resolved variable'; },
                };
                mutationActions6[mutation]?.();
            }, mutation);
            assert.equal((await detectQuestion(page)).kind, 'unsupported', mutation);
            assert.equal(await page.evaluate(() => window.mathFixture.clicks.length), 0, mutation);
        }
        for (const mutation of ['round','template','resolved-template','resolved-marking','graph','marking','multi','detached']) {
            await setup(page, origin); const d = await detectQuestion(page);
            await page.evaluate(mutation => {
                const f = window.mathFixture;
                const mutationActions7 = {
                    'round': () => { f.q.questionIndex++; },
                    'template': () => { f.comp.Options[1].TextTemplate += 'changed'; },
                };
                mutationActions7[mutation]?.();
                if (mutation === 'resolved-template') {
                    f.metadata.Options[0].TextTemplate += 'changed';
                    f.previews[0].renderer.templateString = f.metadata.Options[0].TextTemplate;
                }
                if (mutation === 'resolved-marking') {
                    f.metadata.Options[1].Correct = 'false'; f.previews[1].correct = false;
                    f.metadata.Options[2].Correct = 'true'; f.previews[2].correct = true;
                }
                const mutationActions8 = {
                    'graph': () => { f.component.componentState.originalMultiChoiceOptions[0] = { ...f.metadata.Options[0] }; },
                    'marking': () => { window.angular.element(f.group).scope().self.sectionData.activityGroup.isAutoMarked = false; },
                    'multi': () => { f.comp.AllowMultiSelect = true; },
                    'detached': () => { f.previews[1].element.remove(); },
                };
                mutationActions8[mutation]?.();
            }, mutation);
            const result = await playChoiceRound(page, d, { enter: false, timeout: 20, shouldStop: () => false });
            assert.equal(result.status, 'stopped', mutation);
            assert.equal(await page.evaluate(() => window.mathFixture.clicks.length), 0, mutation);
        }
        console.log('Math choice association: positive exact match despite duplicated rendered math and reordered DOM/previews; auto keyed advance, 2 full-loading-gap refusals, 25 malformed/foreign/stale refusal cases; resolved template+marking exact selection and 8 click-time guards; mixed alternatives: 3 selection positives, 10 plain refusals, 6 formula-radio refusals, 3 click-time guards and 1 all-literal/external-math-marker binding pair passed. Synthetic only.');
    } finally {
        try { await browser?.close(); } finally { server.closeAllConnections(); server.close(); }
    }
})().catch(e => { console.error(e); process.exitCode = 1; });
