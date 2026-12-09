const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const { createServer } = require('./mock-ep');
const { installHighlightFixture } = require('./highlight-fixture');
const { detectQuestion } = require('../lib/detect-question');
const { playHighlightRound } = require('../lib/highlight-handler');
// All cases share a browser page, so preserve sequential setup/input/assertion order.
const eachSequential = (values, run) => values.reduce((previous, value) => previous.then(() => run(value)), Promise.resolve());
(async () => {
    const server = createServer(); await new Promise(r => server.listen(0, '127.0.0.1', r));
    let browser;
    try {
        browser = await puppeteer.launch({ headless: true, executablePath: process.env.HANDLER_EXECUTABLE_PATH || undefined });
        const page = await browser.newPage(); const origin = 'http://127.0.0.1:' + server.address().port;
        const setup = async (config) => { await page.goto(origin + '/lesson'); await page.evaluate(installHighlightFixture, config || {}); };
        // Happy path: detect, click the two correct tokens once each, one Submit, advance.
        await setup();
        const d = await detectQuestion(page);
        assert.equal(d.kind, 'highlight', JSON.stringify(d));
        assert.equal(d.key, 'highlight:1643503:0');
        assert.deepEqual(d.correct, [1, 2]);
        assert.equal(d.tokenCount, 5);
        assert.deepEqual(d.selected, []);
        assert.equal(d.autoMarked, true);
        const result = await playHighlightRound(page, d, { enter: true, timeout: 300 });
        assert.equal(result.status, 'advanced', JSON.stringify(result));
        assert.deepEqual(await page.evaluate(() => [highlightFixture.clicks, highlightFixture.submits]),
            [[{ index: 1, trusted: true }, { index: 2, trusted: true }], 1]);
        // Single-answer mode: exactly one correct token.
        await setup({ single: true, correct: [2] });
        const single = await detectQuestion(page);
        assert.equal(single.kind, 'highlight'); assert.equal(single.singleAnswer, true);
        assert.equal((await playHighlightRound(page, single, { enter: true, timeout: 300 })).status, 'advanced');
        assert.deepEqual(await page.evaluate(() => [highlightFixture.clicks, highlightFixture.submits]),
            [[{ index: 2, trusted: true }], 1]);
        // Semi-auto: exact set selected, no Submit, stop aborts the wait.
        await setup(); let selected = false;
        assert.equal((await playHighlightRound(page, await detectQuestion(page),
            { enter: false, timeout: 100, log: () => { selected = true; }, shouldStop: () => selected })).status, 'aborted');
        assert.deepEqual(await page.evaluate(() => [highlightFixture.questionElement.userSelectedOptions.slice().sort(), highlightFixture.submits]), [[1, 2], 0]);
        // Detection-level refusals: nothing is clicked or submitted.
        await eachSequential(['gameMode', 'assessment', 'mixed', 'secondHighlight', 'foreignEditable', 'editableInside',
            'wrongType', 'wrongId', 'visualMismatch', 'metadataIdentity', 'noCached', 'ambiguousCached', 'noQuestionElement',
            'elementMismatch', 'wrongState', 'runtimeUnmarked', 'markedInvalid', 'singleAnswerMulti', 'singleAnswerMalformed',
            'correctEmpty', 'correctString', 'correctOutOfRange', 'correctDuplicate', 'correctFloat', 'tokenIdMismatch',
            'hiddenToken', 'classMismatch', 'selectedForeign', 'selectedDuplicate', 'extraHighlightElement', 'reviewMode'], async mutation => {
            await setup(); await page.evaluate(m => {
                const f = highlightFixture;
                const mActions = {
                    'gameMode': () => { f.self.model.gameMode = 1; },
                    'assessment': () => { f.self.model.gameMode = 2; },
                    'mixed': () => { f.q.questionDef.Components.push({ ComponentTypeCode: 'TEXT_BOX_COMPONENT', ComponentID: 'x' }); },
                    'secondHighlight': () => { f.q.questionDef.Components.push({ ComponentTypeCode: 'HIGHLIGHT_COMPONENT', ComponentID: 'y' }); },
                    'foreignEditable': () => { const i = document.createElement('input'); document.querySelector('#ep-question-container').append(i); },
                    'editableInside': () => { const i = document.createElement('input'); f.element.append(i); },
                    'wrongType': () => { f.component.type = 'multichoice'; },
                    'wrongId': () => { f.component.id = 'other'; },
                    'visualMismatch': () => { f.component.visualElement = document.body; },
                    'metadataIdentity': () => { f.state.metadata = structuredClone(f.comp); },
                    'noCached': () => { f.q.cachedRenderers = { 1: { identifiedComponents: { baseComponents: {} } } }; },
                    'ambiguousCached': () => { f.q.cachedRenderers[1].identifiedComponents.baseComponents[f.comp.ComponentID].push(f.component); },
                    'noQuestionElement': () => { f.state.questionElement = null; },
                    'elementMismatch': () => { f.questionElement.element = document.body; },
                    'wrongState': () => { f.questionElement.componentState = {}; },
                    'runtimeUnmarked': () => { f.component.marked = 2; },
                    'markedInvalid': () => { f.comp.Marked = 5; },
                    'singleAnswerMulti': () => { f.comp.SingleAnswerMode = true; },
                    'singleAnswerMalformed': () => { f.comp.SingleAnswerMode = 'yes'; },
                    'correctEmpty': () => { f.comp.CorrectOptions = []; },
                    'correctString': () => { f.comp.CorrectOptions = ['1', '2']; },
                    'correctOutOfRange': () => { f.comp.CorrectOptions = [9]; },
                    'correctDuplicate': () => { f.comp.CorrectOptions = [1, 1]; },
                    'correctFloat': () => { f.comp.CorrectOptions = [1.5]; },
                    'tokenIdMismatch': () => { f.tokens[0].id = 'token-other-0'; },
                    'hiddenToken': () => { f.tokens[0].hidden = true; },
                    'classMismatch': () => { f.tokens[1].classList.add('highlighted'); },
                    'selectedForeign': () => { f.questionElement.userSelectedOptions = [7]; },
                    'selectedDuplicate': () => { f.questionElement.userSelectedOptions = [1, 1]; },
                    'extraHighlightElement': () => { const e = document.createElement('div'); e.className = 'highlight-input'; document.body.append(e); },
                    'reviewMode': () => { f.component.renderingParameters.mode = 2; },
                };
                mActions[m]?.();
            }, mutation);
            const desc = await detectQuestion(page);
            assert.equal(desc.kind, 'unsupported', mutation + ': ' + JSON.stringify(desc));
            if (mutation === 'assessment') assert.equal(desc.assessment, true, mutation);
            assert.deepEqual(await page.evaluate(() => [highlightFixture.clicks.length, highlightFixture.submits]), [0, 0], mutation);
        });
        // Detection passes but the handler refuses: no auto-marking proof or a
        // non-empty initial selection.
        await eachSequential(['manual', 'markingUnknown', 'preselected'], async mutation => {
            await setup(); await page.evaluate(m => {
                const f = highlightFixture;
                const mActions2 = {
                    'manual': () => { f.self.sectionData.activityGroup.isAutoMarked = false; },
                    'markingUnknown': () => { delete f.self.sectionData.activityGroup.isAutoMarked; },
                    'preselected': () => { f.questionElement.userSelectedOptions = [1]; f.tokens[1].classList.add('highlighted'); },
                };
                mActions2[m]?.();
            }, mutation);
            const desc = await detectQuestion(page);
            assert.equal(desc.kind, 'highlight', mutation);
            if (mutation !== 'preselected') assert.notEqual(desc.autoMarked, true, mutation);
            assert.equal((await playHighlightRound(page, desc, { enter: true, timeout: 100 })).status, 'stopped', mutation);
            assert.deepEqual(await page.evaluate(() => [highlightFixture.clicks.length, highlightFixture.submits]), [0, 0], mutation);
        });
        // Mid-play mutations: an uncertain or changed state stops without retry.
        await eachSequential(['identity', 'answer', 'marking', 'ineffective', 'classTamper', 'extraSelection', 'submitReplacement', 'sameKeyNext'], async mutation => {
            await setup(); await page.evaluate(m => {
                const f = highlightFixture;
                const mActions3 = {
                    'ineffective': () => { f.ignoreClicks = true; },
                    'sameKeyNext': () => { f.keepSame = true; },
                };
                mActions3[m]?.();
                f.afterClick = () => {
                    const mActions4 = {
                        'identity': () => { f.q.cachedRenderers[1].identifiedComponents.baseComponents[f.comp.ComponentID] = [{ ...f.component }]; },
                        'answer': () => { f.comp.CorrectOptions = [0, 4]; },
                        'marking': () => { f.self.sectionData.activityGroup.isAutoMarked = false; },
                        'classTamper': () => { f.tokens[1].classList.remove('highlighted'); },
                        'extraSelection': () => { f.questionElement.userSelectedOptions.push(4); f.tokens[4].classList.add('highlighted'); },
                        'submitReplacement': () => { const b = [...document.querySelectorAll('#sa-navigation-controls button')].find(x => x.textContent === 'Submit'); b?.remove(); },
                    };
                    mActions4[m]?.();
                };
            }, mutation);
            const r = await playHighlightRound(page, await detectQuestion(page), { enter: true, timeout: 200 });
            assert.equal(r.status, 'stopped', mutation + ': ' + JSON.stringify(r));
            assert.equal(await page.evaluate(() => highlightFixture.submits), mutation === 'sameKeyNext' ? 1 : 0, mutation);
        });
        // A token covered by overlapping content is refused, never clicked blindly.
        await setup(); await page.evaluate(() => {
            highlightFixture.afterClick = () => {
                const cover = document.createElement('div');
                cover.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.5)';
                document.body.append(cover);
            };
        });
        const covered = await playHighlightRound(page, await detectQuestion(page), { enter: true, timeout: 200 });
        assert.equal(covered.status, 'stopped');
        assert.match(covered.message, /covered/);
        assert.deepEqual(await page.evaluate(() => [highlightFixture.clicks.length, highlightFixture.submits]), [1, 0]);
        // Advancing to an unsupported slide is 'advanced', so the next detection
        // pass reports the unsupported reason instead of a round timeout.
        await setup(); await page.evaluate(() => { highlightFixture.unsupportedNext = true; });
        assert.equal((await playHighlightRound(page, await detectQuestion(page), { enter: true, timeout: 400 })).status, 'advanced');
        assert.equal(await page.evaluate(() => highlightFixture.submits), 1);
        assert.equal((await detectQuestion(page)).kind, 'unsupported');
        // Completion signals: Continue without a next question, and the exit button.
        await setup(); await page.evaluate(() => { highlightFixture.continueOnly = true; });
        assert.equal((await playHighlightRound(page, await detectQuestion(page), { enter: true, timeout: 400 })).status, 'complete');
        await setup(); await page.evaluate(() => { highlightFixture.complete = true; });
        assert.equal((await playHighlightRound(page, await detectQuestion(page), { enter: true, timeout: 400 })).status, 'complete');
        // A wrong-answer modal mid-wait surfaces as 'modal', not a silent retry.
        await setup(); await page.evaluate(() => { highlightFixture.keepSame = true; });
        const modalRun = playHighlightRound(page, await detectQuestion(page), { enter: true, timeout: 600 });
        await new Promise(r => setTimeout(r, 400));
        await page.evaluate(() => {
            const modal = document.createElement('div');
            modal.setAttribute('uib-modal-window', 'modal-window');
            document.body.append(modal);
        });
        assert.equal((await modalRun).status, 'modal');
        console.log('Highlight: trusted per-token exact selection, one Submit, single-answer, semi-auto, covered-token and unsupported-next guards, completion/modal signals, 34 initial refusals and 8 mid-play refusals PASS. Source-derived synthetic only.');
    } finally { if (browser) await browser.close();
    await new Promise(r => server.close(r)); }
})().catch(e => { console.error(e); process.exitCode = 1; });
