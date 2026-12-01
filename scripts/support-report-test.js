// Fixture coverage for lib/support-report.js: tallies, reason categories only,
// no free text leakage, and a copyable block. No browser, no network.
const assert = require('node:assert/strict');
const { createSupportReport, REASONS, TASK_TYPES, describeUnsupported, describeHandlerStop, isValidDetail, BRANCHES } = require('../lib/support-report');

const empty = createSupportReport();
assert.ok(empty.isEmpty());
assert.match(empty.render('stopped'), /No task types were met/);

const report = createSupportReport();
report.record('text', 'answered');
report.record('text', 'answered');
report.record('choice', 'answered');
report.record('audio', 'refused', 'no-handler');
report.record('audio', 'refused', 'no-handler');
report.record('gaps', 'skipped', 'pre-submit-guard');
assert.ok(TASK_TYPES.has('text') && !TASK_TYPES.has('dog'));
report.record('unsupported', 'refused', 'unsupported-question');
assert.deepEqual(report.snapshot().find(r => r.kind === 'audio'), { kind: 'audio', answered: 0, refused: 2, skipped: 0, reasons: { 'no-handler': 2 } });
const text = report.render('completed');
assert.match(text, /- text: answered 2, refused 0, skipped 0\n/);
assert.match(text, /- audio: answered 0, refused 2, skipped 0 \(reasons: no-handler x2\)/);
assert.match(text, /- gaps: answered 0, refused 0, skipped 1 \(reasons: pre-submit-guard x1\)/);
assert.match(text, /Run ended: completed/);
assert.match(text, /No answers, question text or credentials/);

// Free text in reason or kind never reaches the report.
const leaky = createSupportReport();
leaky.record('What is the French for "dog"? hunter2', 'refused', 'the answer was chien');
const leakyText = leaky.render('password=hunter2');
for (const secret of ['hunter2', 'chien', 'French', 'dog']) assert.ok(!leakyText.includes(secret), `leaked ${secret}`);
assert.match(leakyText, /- unknown: answered 0, refused 1, skipped 0 \(reasons: other x1\)/);
assert.match(leakyText, /Run ended: other/);

assert.throws(() => report.record('text', 'maybe'));
assert.ok(REASONS.has('other'));

// Unsupported shape: branch from a fixed list, never the reason text.
const generic = describeUnsupported({
    kind: 'unsupported',
    reason: 'lesson slide with an unsupported question type (not text, choice, or audio)',
    diagnostic: { modelReadable: true, gameMode: 3, questionType: 9, componentCount: 2, componentTypes: ['FILE_UPLOADER_COMPONENT', 'My secret hunter2'], controls: { inputs: 1, textareas: 0, selects: 0, contentEditable: 0, canvases: 0, buttons: 3 } },
});
assert.deepEqual(generic, { branch: 'generic-slide', game_mode: 'lesson', question_type: 9, component_count: 2, components: ['FILE_UPLOADER_COMPONENT', 'UNLISTED_COMPONENT'], controls: { inputs: 1, textareas: 0, selects: 0, editable: 0, canvases: 0, buttons: 3 }, guard: 'unknown', guard_counts: {}, inventory: [] });
const branchOf = d => describeUnsupported(d).branch;
assert.equal(branchOf({ assessment: true, reason: 'x' }), 'assessment');
assert.equal(branchOf({ dash: true, reason: 'Dash timed sprint round: other answer-bearing components' }), 'dash');
assert.equal(branchOf({ reason: 'Choice answering requires confirmed Smart Lesson practice mode; unknown modes (gameMode 7) are not supported' }), 'unknown-game-mode');
assert.equal(branchOf({ reason: "choice question detected, but EP's answer state could not be read (AngularJS scope unavailable)" }), 'scope-unreadable');
assert.equal(branchOf({ reason: 'Question detection failed: boom' }), 'detection-error');
assert.equal(branchOf({ reason: 'something new', diagnostic: { guard: 'start' } }), 'guard-refusal');
assert.equal(branchOf({ reason: 'something new the user typed: hunter2' }), 'other');
assert.equal(branchOf(null), 'other');
for (const d of [{}, { reason: 5 }, { diagnostic: 'x' }, { diagnostic: { componentTypes: 'nope', controls: [] } }]) assert.ok(isValidDetail(describeUnsupported(d)));
assert.ok(isValidDetail(generic) && BRANCHES.has(generic.branch));
assert.equal(describeUnsupported({ reason: 'x' }).question_type, -1, 'unreadable is -1');
assert.equal(describeUnsupported({ reason: 'x' }).game_mode, 'unknown');
assert.ok(!isValidDetail({ ...generic, components: ['My secret hunter2'] }) && !isValidDetail({ ...generic, controls: { ...generic.controls, inputs: 'lots' } }));
assert.equal(branchOf({ reason: 'choice option metadata is missing or unreadable; no answer was selected' }), 'missing-metadata');
assert.equal(branchOf({ reason: 'Multi-select with lesson inputs: unsafe, unsupported or changed renderer state' }), 'foreign-slide-surfaces');
assert.equal(branchOf({ reason: 'Lesson dropdowns: unsafe, unsupported or changed renderer state' }), 'foreign-dropdown');
assert.equal(branchOf({ reason: 'Lesson dropdowns with number boxes: unsafe, unsupported or changed renderer state' }), 'foreign-dropdown');
assert.equal(branchOf({ reason: 'Lesson textboxes: unsafe, unsupported or changed renderer state' }), 'foreign-textbox');
assert.equal(branchOf({ reason: 'Lesson number boxes: unsafe, unsupported or changed renderer state' }), 'foreign-textbox');
assert.equal(branchOf({ reason: 'question has editable controls outside the multi-select component; answering would submit them blank' }), 'foreign-multiselect');
assert.equal(branchOf({ reason: 'question has editable controls outside the editor; answering would submit them blank' }), 'foreign-formula');
assert.equal(branchOf({ reason: 'some other editable controls refusal' }), 'foreign-controls');
{
    const probe = { gameMode: 3, questionType: 9, componentCount: 1, componentTypes: ['DROPDOWN_COMPONENT'], controls: { inputs: 2, textareas: 0, selects: 4, contentEditable: 0, canvases: 0, buttons: 3 } };
    const d = describeUnsupported({ reason: 'Lesson dropdowns: unsafe, unsupported or changed renderer state', diagnostic: { guard: 'x', domSelectCount: 4 } }, probe);
    assert.deepEqual([d.branch, d.game_mode, d.question_type, d.component_count, d.components, d.controls.selects], ['foreign-dropdown', 'lesson', 9, 1, ['DROPDOWN_COMPONENT'], 4]);
    assert.ok(isValidDetail(d));
    const own = describeUnsupported({ reason: 'x', diagnostic: { gameMode: 1, questionType: 2 } }, probe);
    assert.deepEqual([own.game_mode, own.question_type, own.components], ['classic', 2, ['DROPDOWN_COMPONENT']], 'own fields win, gaps filled');
    assert.ok(isValidDetail(describeUnsupported({ reason: 'x' }, { gameMode: 'evil', componentTypes: ['SECRET'], controls: { inputs: 'a' } })));
    // The per-component inventory rides the probe only: fixed keys, known codes, small integers.
    const inventory = [
        { type: 'DROPDOWN_COMPONENT', marked: 1, multi: -1, options: 6, controls: { inputs: 0, textareas: 0, selects: 2, editable: 0, canvases: 0, buttons: 0 } },
        { type: 'UNLISTED_COMPONENT', marked: -1, multi: -1, options: -1, controls: { inputs: -1, textareas: -1, selects: -1, editable: -1, canvases: -1, buttons: -1 } },
    ];
    const withInv = describeUnsupported({ reason: 'x' }, { ...probe, inventory });
    assert.deepEqual(withInv.inventory, inventory, 'inventory passes through');
    assert.ok(isValidDetail(withInv), 'inventory detail valid');
    const badInv = [
        [{ type: 'SECRET TEXT HERE', marked: 0, multi: 0, options: 0, controls: { inputs: 0, textareas: 0, selects: 0, editable: 0, canvases: 0, buttons: 0 } }],
        [{ type: 'DROPDOWN_COMPONENT', marked: 2, multi: 0, options: 0, controls: { inputs: 0, textareas: 0, selects: 0, editable: 0, canvases: 0, buttons: 0 } }],
        [{ type: 'DROPDOWN_COMPONENT', marked: 0, multi: 0, options: 0, controls: { inputs: 0, textareas: 0, selects: 0, editable: 0, canvases: 0 } }],
        [{ type: 'DROPDOWN_COMPONENT', marked: 0, multi: 0, options: 0, controls: { inputs: 0, textareas: 0, selects: 0, editable: 0, canvases: 0, buttons: 0 }, text: 'x' }],
        new Array(9).fill(inventory[0]),
    ];
    for (const bad of badInv) assert.ok(!isValidDetail(describeUnsupported({ reason: 'x' }, { ...probe, inventory: bad })), 'bad inventory rejected');
    const rr = createSupportReport();
    rr.record('unsupported', 'refused', 'unsupported-question', withInv);
    const rendered = rr.render('completed');
    assert.ok(rendered.includes('component DROPDOWN_COMPONENT: marked 1, multi unknown, options 6, controls'), 'render lists the inventory');
    assert.ok(rendered.includes('selects 2'), 'render lists per-component control counts');
}
const sample = {
    'no-identity': 'lesson text question without a stable identity (contentID/questionIndex missing from EP\'s question state)',
    'translation-mode': 'speaker slide with an unexpected translationMode (5); only Listening (2) and Dictation (3) were captured live',
    'accompanying-component': 'choice slide has other answer-bearing question components; answering one part would submit the rest blank',
    'multiple-components': 'multiple visible choice components; cannot safely associate answer state with one component',
    'renderer-association': 'formula choices lack a unique current renderer-to-option association; stopping instead of guessing',
    'foreign-choice': 'choice slide has editable controls outside the choice component; answering would submit them blank',
    'missing-metadata': 'a correct-marked choice option has no usable text; stopping with incomplete answer metadata',
};
for (const [branch, reason] of Object.entries(sample)) assert.equal(branchOf({ reason }), branch, branch);
assert.equal(branchOf({ reason: 'Question detection failed: no stable identity' }), 'detection-error');
assert.ok(!isValidDetail({ ...generic, branch: 'free text' }) && !isValidDetail({ ...generic, extra: 1 }));
const shaped = createSupportReport();
shaped.record('unsupported', 'refused', 'unsupported-question', { ...generic, branch: 'hunter2' });
assert.equal(shaped.details().length, 0, 'invalid detail is dropped');
shaped.record('unsupported', 'refused', 'unsupported-question', generic);
assert.deepEqual(shaped.details(), [{ kind: 'unsupported', reason: 'unsupported-question', detail: generic }]);
assert.match(shaped.render('stopped'), /unsupported detail: branch generic-slide, game mode lesson, question type 9, components FILE_UPLOADER_COMPONENT, UNLISTED_COMPONENT, guard unknown/);
assert.ok(!shaped.render('stopped').includes('hunter2'));
console.log('support-report-test passed');

// The refusing guard's fixed identifier rides along; anything else is 'unknown'.
assert.equal(describeUnsupported({ reason: 'Lesson dropdowns: x', diagnostic: { guard: 'definitions-select-count' } }).guard, 'definitions-select-count');
for (const bad of ['My secret hunter2', 'Has Caps', 'a'.repeat(41), '', 5, null]) assert.equal(describeUnsupported({ reason: 'x', diagnostic: { guard: bad } }).guard, 'unknown');
assert.ok(isValidDetail(describeUnsupported({ diagnostic: { guard: 'mixed-definition-marking' } })));
assert.ok(!isValidDetail({ ...generic, guard: 'free text with spaces' }));

// Counts the guard computed ride along: numeric fields only, bounded, nothing textual.
const withCounts = describeUnsupported({ reason: 'Lesson dropdowns: x', diagnostic: { guard: 'definitions-select-count', domSelectCount: 3, definitionCount: 8, gameMode: 3, extras: [{ tag: 'input' }], note: 'hunter2', definitions: { total: 8, byType: { dropdown: 3, numberBox: 5 } }, 'bad key': 4, huge: 5000, neg: -1 } });
assert.deepEqual(withCounts.guard_counts, { 'definitions.byType.dropdown': 3, 'definitions.byType.numberBox': 5, 'definitions.total': 8, definitionCount: 8, domSelectCount: 3, huge: 99 });
assert.ok(isValidDetail(withCounts));
assert.ok(!isValidDetail({ ...withCounts, guard_counts: { a: 'hunter2' } }));
const many = describeUnsupported({ diagnostic: Object.fromEntries(Array.from({ length: 30 }, (_, i) => ['c' + i, i])) });
assert.equal(Object.keys(many.guard_counts).length, 12);
const rec = createSupportReport();
rec.record('unsupported', 'refused', 'unsupported-question', withCounts);
assert.match(rec.render('stopped'), /guard definitions-select-count \(definitionCount 8, definitions\.byType\.dropdown 3, /);

// A handler stop carries its content-free reason, phase, guard and indexes.
const stop = describeHandlerStop({ reason: 'unsafe-or-changed-state', selectionDiagnostic: { phase: 'submit-readiness', guard: 'final-state-mismatch', submitState: { visible: true, enabled: false }, dropdownIndex: 1, boxIndex: 2, keyDispatchesReturned: 3, note: 'chien' }, diagnostic: { text: 'hunter2' } }, null);
assert.equal(stop.branch, 'handler-stop');
assert.equal(stop.guard, 'final-state-mismatch');
assert.deepEqual(stop.guard_counts, { 'phase.submitReadiness': 1, 'submitState.visible': 1, 'submitState.enabled': 0, 'reason.unsafeOrChangedState': 1, dropdownIndex: 1, boxIndex: 2, keyDispatchesReturned: 3 });
assert.ok(isValidDetail(stop));
assert.equal(describeHandlerStop({ reason: 'What is the answer: chien!' }, null).guard, 'unknown');
assert.deepEqual(describeHandlerStop({ reason: 'Free Text', selectionDiagnostic: { phase: 'Free text', guard: 'A B' } }, null).guard_counts, {});
assert.equal(describeHandlerStop(null, null).guard, 'unknown');
assert.equal(describeHandlerStop({ diagnostic: { guard: 'changed-before-submit', phase: 'submit' } }, null).guard, 'changed-before-submit');
const stopRep = createSupportReport();
stopRep.record('dropdown-numberbox', 'refused', 'handler-stopped', stop);
assert.equal(stopRep.details().length, 1);
assert.match(stopRep.render('stopped'), /branch handler-stop.*guard final-state-mismatch \(/);
assert.ok(!/chien|hunter2/.test(stopRep.render('stopped')));
// Kebab-case free text is not a code: only the fixed list of handler constants gets through.
assert.equal(describeHandlerStop({ reason: 'answer-chien', diagnostic: { guard: 'what-is-dog', phase: 'the-answer' } }, null).guard, 'unknown');
assert.deepEqual(describeHandlerStop({ reason: 'answer-chien', diagnostic: { guard: 'what-is-dog', phase: 'the-answer' } }, null).guard_counts, {});
// With no guard of its own, a valid reason code names the guard.
assert.equal(describeHandlerStop({ reason: 'inspection-or-dispatch-uncertain' }, null).guard, 'inspection-or-dispatch-uncertain');
assert.match(stopRep.render('stopped'), /handler stop detail: branch handler-stop/);
assert.ok(!/unsupported detail/.test(stopRep.render('stopped')));
for (const guard of ['baseline-changed', 'not-explicit-auto-marked', 'conflicting-activity-marking', 'self-marked-mixed-surfaces', 'self-marked-no-submit']) assert.equal(describeHandlerStop({ diagnostic: { guard } }, null).guard, guard, guard + ' is kept');
console.log('support-report handler-stop passed');
