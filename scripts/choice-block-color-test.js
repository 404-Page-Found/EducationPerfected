const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const { createServer } = require('./mock-ep');
const { detectQuestion } = require('../lib/detect-question');
const { playChoiceRound } = require('../lib/choice-handler');
const { setup } = require('./choice-renderer-fixture');
async function colorFixture(page, origin, pattern = '@@009900@BODY@@') {
    await setup(page, origin);
    await page.evaluate(pattern => {
        const f = window.mathFixture;
        for (let i = 0; i < f.previews.length; i++) {
            const text = 'Synthetic answer ' + i;
            const template = '[block align="left"\n' + pattern.replaceAll('BODY', text) + '\n]';
            f.comp.Options[i].TextTemplate = template;
            f.metadata.Options[i].TextTemplate = template;
            f.previews[i].renderer.templateString = template;
            f.previews[i].fields.renderGroup.textContent = text;
        }
        window.colorSubmits = 0;
        [...document.querySelectorAll('#sa-navigation-controls button')].find(b => b.textContent.trim() === 'Submit' && b.getClientRects().length).addEventListener('click', event => {
            event.stopImmediatePropagation(); window.colorSubmits++; f.q.questionIndex++;
        }, true);
    }, pattern);
}
(async () => {
    const server = createServer(); await new Promise(r => server.listen(0, '127.0.0.1', r));
    const origin = 'http://127.0.0.1:' + server.address().port; let browser;
    try {
        browser = await puppeteer.launch({ headless: true, executablePath: process.env.HANDLER_EXECUTABLE_PATH || undefined });
        const page = await browser.newPage();
        for (const token of ['1','2','3','4','5','6','7','8','9','abc','ABC','a1B','009900','aBcDeF']) {
            await colorFixture(page, origin, '@@' + token + '@BODY@@');
            const d = await detectQuestion(page);
            assert.equal(d.kind, 'choice', token); assert.equal(d.plainBlock, true); assert.equal(d.representation, 'renderer-template');
            assert.ok(d.correct.every(t => t.includes('@@' + token + '@')));
            assert.equal((await playChoiceRound(page, d, { enter: true, timeout: 1000 })).status, 'advanced');
            assert.deepEqual(await page.evaluate(() => [window.mathFixture.clicks.length, window.colorSubmits]), [1,1]);
            assert.ok(d.correct[0].includes('Synthetic answer 1'));
            assert.equal(await page.evaluate(() => mathFixture.clicks[0]), d.correct[0]);
        }
        // Disjoint spans retain plain text and exact raw answer identity.
        await colorFixture(page, origin, '@@3@Synthetic@@ answer @@abc@BODY@@');
        await page.evaluate(() => mathFixture.previews.forEach((p,i) => p.fields.renderGroup.textContent = 'Synthetic answer Synthetic answer ' + i));
        assert.equal((await detectQuestion(page)).kind, 'choice');
        const invalid = ['BODY@','@BODY','@@BODY@@','@@0@BODY@@','@@a@BODY@@','@@12@BODY@@','@@abcd@BODY@@','@@ggg@BODY@@','@@1234567@BODY@@','@@3@BODY','@@3@@@','@@3@BODY@@@','@@3@BODY@@2@x@@@@',String.raw`\@@3@BODY@@`,'@@3@BODY@','@@3@BODY@@[x]','@@3@BODY@@`x`','@@3@BODY@@<x>','@@3@BODY@@{x}'];
        for (const pattern of invalid) {
            await colorFixture(page, origin, pattern);
            assert.equal((await detectQuestion(page)).kind, 'unsupported', pattern);
            assert.equal(await page.evaluate(() => mathFixture.clicks.length), 0);
        }
        for (const mutation of ['cache','foreign-option','wrong-template','render-text','image','mode','marking','correct-incomplete','final-template-drift','final-render-drift']) {
            await colorFixture(page, origin); const d = await detectQuestion(page); assert.equal(d.kind, 'choice');
            if (!mutation.startsWith('final-')) await page.evaluate(mutation => {
                const f=mathFixture;
                const mutationActions = {
                    'cache': () => { f.q.cachedRenderers={}; },
                    'foreign-option': () => { f.previews[1].option={...f.previews[1].option}; },
                    'wrong-template': () => { f.previews[1].renderer.templateString='foreign'; },
                    'render-text': () => { f.previews[1].fields.renderGroup.textContent='foreign'; },
                    'image': () => { f.previews[1].element.append(document.createElement('img')); },
                    'mode': () => { angular.element().scope().self.model.gameMode=2; },
                    'marking': () => { angular.element().scope().self.sectionData.activityGroup.isAutoMarked=false; },
                    'correct-incomplete': () => { f.previews[1].element.remove();f.component.componentState.displayedOptions.splice(1,1);f.previews.splice(1,1); },
                };
                mutationActions[mutation]?.();
            },mutation);
            let result;
            if(mutation.startsWith('final-')) {
                const original=page.evaluate.bind(page);let injected=false;
                page.evaluate=async (fn,...args)=>{const value=await original(fn,...args);if(!injected&&value?.kind==='choice'){injected=true;await original(m=>{const f=mathFixture;if(m==='final-template-drift')f.previews[1].renderer.templateString='foreign';else f.previews[1].fields.renderGroup.textContent='foreign';},mutation);}return value;};
                try {result=await playChoiceRound(page,d,{enter:true,timeout:300});} finally {page.evaluate=original;}
            } else result=await playChoiceRound(page,d,{enter:true,timeout:300});
            assert.notEqual(result.status,'advanced',mutation);assert.deepEqual(await page.evaluate(()=>[window.mathFixture.clicks.length,window.colorSubmits]),[0,0],mutation);
        }
        const controlMutations = ['missing-field','foreign-field','extra-input','text-input','checkbox','name','id','tabindex','disabled','disabled-fieldset','wrong-parent','render-id','render-parent','inside-render','textarea','select','editable','editable-true','editable-option','editable-group','editable-ancestor','group-input','group-textarea','group-select','group-editable'];
        for (const mutation of controlMutations) {
            await colorFixture(page, origin); const d=await detectQuestion(page); assert.equal(d.kind,'choice');
            await page.evaluate(mutation=>{
                const f=mathFixture,p=f.previews[1],c=p.fields.check,r=p.fields.renderGroup;
                const mutationActions = {
                    'missing-field': () => { delete p.fields.check; },
                    'foreign-field': () => { p.fields.check=f.previews[0].fields.check; },
                    'extra-input': () => { p.element.append(document.createElement('input')); },
                    'text-input': () => { c.type='text'; },
                    'checkbox': () => { c.type='checkbox'; },
                    'name': () => { c.name='foreign'; },
                    'id': () => { c.id='foreign'; },
                    'tabindex': () => { c.tabIndex=0; },
                    'disabled': () => { c.disabled=true; },
                    'disabled-fieldset': () => { const fieldset=document.createElement('fieldset');fieldset.disabled=true;c.parentElement.before(fieldset);fieldset.append(c.parentElement);if(c.disabled || !c.matches(':disabled'))throw new Error('fixture must use inherited disablement'); },
                    'wrong-parent': () => { c.parentElement.id='foreign'; },
                    'render-id': () => { r.id='foreign'; },
                    'render-parent': () => { p.element.append(r); },
                    'inside-render': () => { r.append(c); },
                    'textarea': () => { p.element.append(document.createElement('textarea')); },
                    'select': () => { p.element.append(document.createElement('select')); },
                    'editable-true': () => { p.element.append(Object.assign(document.createElement('span'),{contentEditable:'true'})); },
                    'editable-option': () => { p.element.contentEditable='true'; },
                    'editable-group': () => { f.group.contentEditable='true'; },
                    'editable-ancestor': () => { f.group.parentElement.contentEditable='true'; },
                    'group-input': () => { f.group.append(document.createElement('input')); },
                    'group-textarea': () => { f.group.append(document.createElement('textarea')); },
                    'group-select': () => { f.group.append(document.createElement('select')); },
                    'group-editable': () => { f.group.append(Object.assign(document.createElement('span'),{contentEditable:'true'})); },
                    'editable': () => { p.element.append(Object.assign(document.createElement('span'),{contentEditable:'false'})); },
                };
                mutationActions[mutation]?.();
            },mutation);
            assert.equal((await detectQuestion(page)).kind,'unsupported',mutation);
            assert.notEqual((await playChoiceRound(page,d,{enter:true,timeout:300})).status,'advanced',mutation);
            assert.deepEqual(await page.evaluate(()=>[window.mathFixture.clicks.length,window.colorSubmits]),[0,0],mutation);
        }
        console.log('Block color synthetic: 14 palette/hex auto positives, disjoint spans,19 malformed/unsafe refusals,10 association/context/final-drift +25 exact-radio/foreign-editable guards zero selection/Submit PASS. No live compatibility proof.');
    } finally {if(browser)await browser.close();
    await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
