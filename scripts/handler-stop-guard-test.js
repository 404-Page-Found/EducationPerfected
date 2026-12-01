// Source policy: every round-handler stop site in the choice, multi-select and
// gaps handlers must carry a fixed guard code from lib/handler-stop-codes.js as
// `reason`, so a handler-stop report names the refusing guard instead of
// reporting guard 'unknown' (issues #448, #449). The human messages and every
// stop condition are unchanged by the tagging.
const fs = require('node:fs'), assert = require('node:assert/strict'), path = require('node:path');
const CODES = require('../lib/handler-stop-codes');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'lib', f), 'utf8');

// refuse(message, reason) helpers: every call passes a known code literal.
for (const file of ['gaps-handler.js', 'multi-choice-handler.js', 'highlight-handler.js', 'info-slide-handler.js']) {
    const src = read(file);
    // The helper is defined as `refuse = (message, reason) =>`, never `refuse(`,
    // so every match here is a call site.
    const calls = [...src.matchAll(/refuse\(/g)];
    assert.ok(calls.length >= 5, `${file}: expected the refuse call sites`);
    const tagged = [...src.matchAll(/refuse\([\s\S]+?,\s*'([a-z][a-z0-9-]*)'\s*\)/g)];
    assert.equal(tagged.length, calls.length, `${file}: every refuse call must end with a guard code literal`);
    for (const m of tagged) assert.ok(CODES.has(m[1]), `${file}: unknown guard code ${m[1]}`);
}

// Inline stopped results in the choice handler: every one names a known code
// (a literal, or the submit-status passthrough ternary).
{
    const src = read('choice-handler.js');
    const stops = [...src.matchAll(/\{ status: 'stopped',/g)];
    assert.ok(stops.length >= 5, 'choice-handler.js: expected the stopped result sites');
    for (const m of stops) {
        const rest = src.slice(m.index, m.index + 500);
        assert.ok(/reason: ('[a-z][a-z0-9-]*'|submit === 'ambiguous')/.test(rest), 'choice-handler.js: stopped result missing a reason');
    }
    // Every reason literal (including the ternary's fixed codes) is a known code.
    const reasons = [...src.matchAll(/reason: '([a-z][a-z0-9-]*)'/g)].map(m => m[1]);
    for (const r of reasons) assert.ok(CODES.has(r), `choice-handler.js: unknown guard code ${r}`);
    // The submit-status passthrough maps every remaining status to a fixed code.
    assert.ok(src.includes(": submit === 'not-found' ? 'missing-submit' : submit,"), 'choice-handler.js: submit failure must map every status to a code');
}

// The reflection handler's two stop sites name the family guard codes.
{
    const src = read('reflection-handler.js');
    assert.ok(src.includes("status: 'stopped', reason: 'unsafe-or-changed-state'"), 'reflection refusal names its guard');
    assert.ok(src.includes("status: 'stopped', reason: 'inspection-or-dispatch-uncertain'"), 'reflection catch names its guard');
    const wf = read('working-formula-handler.js');
    assert.ok(wf.includes("refused('round did not advance after Submit; no retry.', 'navigation-timeout')"), 'working-formula advance stop names its guard');
    for (const g of ['target-covered', 'requires-supported-empty-highlight']) assert.ok(CODES.has(g), `handler-stop-codes.js lists ${g}`);
}

// The renderer-association refusal diagnostics name their refusing family.
{
    const choice = read('choice-state.js');
    assert.ok(choice.includes("guard: 'plain-block-association'"), 'plain-block refusal names its guard');
    assert.ok(choice.includes("guard: 'formula-association'"), 'formula refusal names its guard');
    const multi = read('multi-choice-state.js');
    assert.ok(multi.includes("guard: 'renderer-shape'"), 'renderer-shape refusal names its guard');
    for (const g of ['plain-block-association', 'formula-association', 'renderer-shape', 'controls-unassociated']) {
        assert.ok(CODES.has(g), `handler-stop-codes.js lists ${g}`);
    }
}

console.log('handler stop guard tagging passed');
