// Source-grounded read-only inspection of EP's cached multi-select renderer.
// EP public chunk 606 (retrieved 2026-11-04), MCQPreviewOption.select,
// MultiChoiceComponent.{createQuestionVisualElement,onOptionSelected,outputForMarking},
// MultiChoiceComponentState.{selectAndReturnOptions,getIndexIDOfMultiChoiceOption}:
// https://mfe-student-app.educationperfect.com/main/mfe-hashed-assets-606-c22c0eb5e341ef24b769.js
// No lazy getters, renderer creation, answer-state mutation or selection methods.
// A source-derived fixture is NOT a captured/live-verified multi-select slide.
// allowMix is set only by the slide orchestrator: an array of other verified
// component type codes on the same slide (never this reader's own) admits
// those answer-bearing companions and their editable controls, each verified
// by its own contract. The default keeps the single-surface refusals.
function readMultiChoiceInPage(baseline, action, allowMix = false) {
    const shown = el => !!el && !el.hidden && (el.offsetParent !== null || el.getClientRects().length > 0);
    const refuse = (reason, diagnostic) => ({ descriptor: { kind: 'unsupported', reason: 'Multi-select: ' + reason, ...(diagnostic ? { diagnostic: { kind: 'multi-choice-refusal', ...diagnostic } } : {}) } });
    // allowMix containing this reader's own type code names the sibling
    // single-choice surface (same component type, AllowMultiSelect false),
    // verified by the choice reader's own contract. The default keeps the
    // single-surface refusals.
    const siblingChoice = Array.isArray(allowMix) && allowMix.includes('MULTICHOICE_COMPONENT');
    // locateGroup resolves the one visible multi-select surface and its
    // angular self; the NONE sentinel means no multi-select is on the page.
    function locateGroup() {
        const groups = [...document.querySelectorAll('div.multi-choice-component')].filter(shown);
        const multi = groups.filter(g => g.getAttribute('role') === 'group' || g.classList.contains('multi-select'));
        if (!multi.length) return NONE;
        if (multi.length !== 1 || groups.length !== 1 + (siblingChoice ? 1 : 0)) return refuse('ambiguous visible choice components');
        group = multi[0];
        if (group.getAttribute('role') !== 'group' || !group.classList.contains('multi-select')) return refuse('unexpected renderer shape', { guard: 'renderer-shape' });
        for (let n = group, depth = 0; n && depth < 8; n = n.parentElement, depth++) {
            const scope = window.angular?.element(n)?.scope?.();
            if (scope?.self?.model?._currentQuestion) { self = scope.self; break; }
        }
        return null;
    }
    function bindQuestion() {
        model = self?.model; q = model?._currentQuestion;
        if (model?.gameMode === 2) return { descriptor: { kind: 'unsupported', assessment: true, reason: 'Assessment mode is a graded whole-attempt flow that can autosave input and record focus; answering is disabled' } };
        if (!q || model.gameMode !== 3 || !Number.isSafeInteger(q.contentID) || q.contentID <= 0
            || !Number.isSafeInteger(q.questionIndex) || q.questionIndex < 0) return refuse('missing current lesson identity');
        components = q.questionDef?.Components;
        choices = Array.isArray(components) ? components.filter(c => c?.ComponentTypeCode === 'MULTICHOICE_COMPONENT') : [];
        const multis = choices.filter(c => c?.AllowMultiSelect === true);
        if (multis.length !== 1 || choices.length !== 1 + (siblingChoice ? 1 : 0)) return refuse('expected exactly one question component');
        comp = multis[0]; id = comp.ComponentID;
        return null;
    }
    // EP chunk606, checked 9 November 2026: ComponentStateFactory builds a
    // state for every def in questionDef.Components and BaseComponent marks
    // every component MARKED except AnnotatedText (NOT_MARKED) and display
    // types, and Submit grades the whole question. A co-resident
    // answer-bearing component would be submitted blank, so refuse the mix.
    // The legacy TYPE_* math-entry codes are deliberately not deny-listed:
    // chunk606's factory never builds them, TYPE_TEXT_COMPONENT is a legacy
    // display type, and any editable legacy part is still caught by the
    // foreign-editable DOM boundary below. DEPTH_COMPONENT appears in
    // chunk606 only as a WebGL texture constant, never a question component.
    // Canonical companion inventory mirrors lib/companion-components.js
    // (issue #231): recognized EP codes are named, anything unlisted is
    // redacted. Kept local because this reader runs inside page.evaluate and
    // must stay self-contained. Single-line full-code list (vs base-name
    // split elsewhere) to keep mirrors semantically in sync without
    // exact-duplicate blocks; scripts/companion-components-test.js asserts
    // Set equality with the canonical module.
    const knownCodes = new Set('ANNOTATED_QUESTION_COMPONENT ANNOTATED_TEXT_COMPONENT DEPTH_COMPONENT DROPDOWN_COMPONENT FILE_UPLOADER_COMPONENT FILL_IN_GAPS_COMPONENT FORMULA_COMPONENT FREEFORM_WORKING_COMPONENT HIGHLIGHT_COMPONENT LONG_ANSWER_COMPONENT MULTICHOICE_COMPONENT NUMBER_BOX_COMPONENT SCRATCH_PAD_COMPONENT SOUND_COMPONENT SOUND_RECORDER_COMPONENT TEXT_BOX_COMPONENT TYPE_ARROW_COMPONENT TYPE_EQUALS_COMPONENT TYPE_EXPONENT_COMPONENT TYPE_GROUP_COMPONENT TYPE_MATH_ENTITY_COMPONENT TYPE_MATH_FUNCTION_COMPONENT TYPE_MULTI_OPERATOR_COMPONENT TYPE_NUMBER_COMPONENT TYPE_OR_COMPONENT TYPE_SUBSCRIPT_SUPERSCRIPT_COMPONENT TYPE_TEXT_COMPONENT TYPE_UNARY_OPERATOR_COMPONENT WORKING_FORMULA_COMPONENT'.split(' '));
    const formatCode = code => knownCodes.has(code) ? code : 'redacted type';
    const diagnosticCode = code => knownCodes.has(code) ? code : 'UNLISTED_COMPONENT';
    const answerBearingCodes = new Set(['ANNOTATED_QUESTION_COMPONENT', 'DROPDOWN_COMPONENT', 'FILL_IN_GAPS_COMPONENT', 'FORMULA_COMPONENT', 'FREEFORM_WORKING_COMPONENT', 'WORKING_FORMULA_COMPONENT', 'FILE_UPLOADER_COMPONENT', 'HIGHLIGHT_COMPONENT', 'LONG_ANSWER_COMPONENT', 'NUMBER_BOX_COMPONENT', 'TEXT_BOX_COMPONENT', 'SOUND_RECORDER_COMPONENT']);
    // A scratch pad companion is grading-neutral unless marked under EP's
    // own loose check (marked == MARKED): anything else emits a constant
    // 0/0/0 marking payload. chunk606, 19 November 2026.
    const scratchPadAnswerBearing = (c) => {
        if (c?.ComponentTypeCode !== 'SCRATCH_PAD_COMPONENT') return false;
        const e = q.cachedRenderers?.[1]?.identifiedComponents?.baseComponents?.[c.ComponentID];
        return !Array.isArray(e) || e.length !== 1 || e[0]?.id !== c.ComponentID || e[0].type !== 'scratch-pad' || e[0].marked == 1;
    };
    const foreignTypes = Array.isArray(allowMix) ? allowMix.filter(t => t !== 'MULTICHOICE_COMPONENT') : [];
    const autoMarkState = value => {
        if (value === true) return true;
        if (value === false) return false;
        return 'unknown';
    };
    const NONE = {};
    let self, model, q, components, choices, comp, id, group, component, state, metadata,
        raw, options, original, displayed, previews, order, indexes, selected, rows,
        signature, key, descriptor, result;
    // The sibling single-choice surface's radios belong to its own reader;
    // every other foreign control still refuses.
    const mixInputSelector = t => (t === 'TEXT_BOX_COMPONENT' ? 'input.text-box-component' : 'input.number-box-component');
    const foreignControl = el => (siblingChoice && el.matches('div.multi-choice-component input')) || foreignTypes.some(t => t === 'DROPDOWN_COMPONENT'
        ? el.tagName === 'SELECT'
        : (t === 'TEXT_BOX_COMPONENT' || t === 'NUMBER_BOX_COMPONENT')
            && el.matches(mixInputSelector(t)));
    // Fail closed on answer-bearing, marked pad, or unlisted codes (see
    // choice-state.js): known display codes (TYPE_*, DEPTH) stay admitted and
    // are still caught by the foreign-editable DOM boundary below. findIndex
    // (not find) so a falsy component entry still refuses.
    function checkComponents() {
        const multiExtraIndex = Array.isArray(components) ? components.findIndex(c => c !== comp && !choices.includes(c) && (answerBearingCodes.has(c?.ComponentTypeCode) || scratchPadAnswerBearing(c) || !knownCodes.has(c?.ComponentTypeCode)) && !foreignTypes.includes(c?.ComponentTypeCode)) : -1;
        if (multiExtraIndex === -1) return null;
        const code = components[multiExtraIndex]?.ComponentTypeCode;
        return refuse(`question has other answer-bearing components; answering one part would submit the rest blank (unsupported accompanying component: ${formatCode(code)})`, { guard: 'accompanying-component', componentType: diagnosticCode(code) });
    }
    function checkForeignEditable() {
        // The transition DOM can briefly lack the lesson container (the next
        // slide's group can be re-mounted before a fresh container), so fall
        // back to a document-wide scan: the foreign-editable boundary is
        // never silently skipped.
        const lessonRoot = document.querySelector('#ep-question-container') || document;
        const foreignEditable = [...lessonRoot.querySelectorAll('input,textarea,select,[contenteditable]')]
            .filter(el => shown(el) && (el.matches('input,textarea,select') || el.isContentEditable) && !group.contains(el) && !foreignControl(el));
        if (!foreignEditable.length) return null;
        const countAll = selector => [...lessonRoot.querySelectorAll(selector)].filter(shown).length;
        return refuse('question has editable controls outside the multi-select component; answering would submit them blank', {
            guard: 'foreign-editable',
            gameMode: Number.isSafeInteger(model.gameMode) ? model.gameMode : null,
            questionType: Number.isSafeInteger(q.questionType) ? q.questionType : null,
            componentCount: Array.isArray(components) ? components.length : null,
            componentTypes: Array.isArray(components) ? components.slice(0, 20).map(c => diagnosticCode(c?.ComponentTypeCode)) : [],
            controls: {
                inputs: countAll('input'),
                textareas: countAll('textarea'),
                selects: countAll('select'),
                contentEditable: [...lessonRoot.querySelectorAll('[contenteditable]')].filter(el => shown(el) && el.isContentEditable).length,
                canvases: countAll('canvas'),
                buttons: countAll('button'),
            },
        });
    }
    const sameSet = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length
        && new Set(a).size === a.length && new Set(b).size === b.length && a.every(x => b.includes(x));
    const validOptions = a => Array.isArray(a) && a.length > 0 && a.length <= 100
        && a.every(o => typeof o?.TextTemplate === 'string' && o.TextTemplate.trim()
            && typeof o.Correct === 'string' && ['true', 'false'].includes(o.Correct.toLowerCase()))
        && new Set(a.map(o => o.TextTemplate)).size === a.length;
    // The real renderer tests truthiness; accept only explicit boolean true.
    function bindRenderer() {
        if (comp.AllowMultiSelect !== true || typeof id !== 'string' || !id) return refuse('multi-select metadata is not explicit');
        const cached = q.cachedRenderers?.[1]?.identifiedComponents?.baseComponents?.[id];
        if (!Array.isArray(cached) || cached.length !== 1) return refuse('cached component unavailable or ambiguous');
        component = cached[0]; state = component?.componentState; metadata = state?.metadataInstance;
        raw = comp.Options; options = metadata?.Options; original = state?.originalMultiChoiceOptions;
        displayed = state?.displayedOptions; previews = state?.previewOptions;
        return null;
    }
    // Raw Correct may contain unresolved variables; only resolved marking is used.
    function checkOptionSources() {
        if (!Array.isArray(raw) || !raw.length || raw.length > 100
            || raw.some(o => typeof o?.TextTemplate !== 'string' || !o.TextTemplate.trim())
            || component.type !== 'multichoice' || component.id !== id || component.visualElement !== group
            || state?.componentID !== id || metadata?.ComponentID !== id || metadata.AllowMultiSelect !== true
            || !validOptions(options) || options.length !== raw.length || !sameSet(original, options)) return refuse('incomplete resolved option association');
        return null;
    }
    function checkDisplayed() {
        if (!Array.isArray(displayed) || !displayed.length || displayed.length > options.length
            || new Set(displayed).size !== displayed.length || displayed.some(o => !options.includes(o))
            || !Array.isArray(previews) || !sameSet(displayed, previews.map(p => p?.option))) return refuse('incomplete resolved option association');
        const elements = [...group.querySelectorAll('div.mcq-preview-option')];
        if (elements.length !== previews.length || elements.some(el => !shown(el))
            || !sameSet(elements, previews.map(p => p?.element))) return refuse('hidden, missing or foreign option element');
        return null;
    }
    function checkOrder() {
        order = state.optionsOrderUsingOriginalIndexAsID;
        indexes = displayed.map(o => original.indexOf(o));
        if (!Array.isArray(order) || order.length !== indexes.length || order.some((x, i) => x !== indexes[i])) return refuse('displayed option IDs do not match original metadata');
        // Chunk606 leaves _selectedOptions undefined until answer restoration or
        // the first optionSelected event. Treat only that untouched shape as empty,
        // locally, without initializing EP state. The row checks below still require
        // every preview, native checkbox and ARIA value to agree it is unselected.
        const selectedValue = state.selectedOptions;
        selected = selectedValue === undefined ? [] : selectedValue;
        if (!Array.isArray(selected) || new Set(selected).size !== selected.length || selected.some(i => !indexes.includes(i))) return refuse('invalid selected option IDs');
        return null;
    }
    const strip = t => {
        const text = t.replace(/@@[0-9A-Fa-f]{6}@/g, '').replaceAll('@@', '');
        const parts = [];
        let from = 0;
        while (from < text.length) {
            const open = text.indexOf('[', from);
            if (open === -1) break;
            const close = text.indexOf(']', open + 1);
            // An unmatched opening preserves the entire suffix, including nested opens.
            // Never restart the closing-bracket search at every unmatched opening.
            if (close === -1) break;
            parts.push(text.slice(from, open));
            from = close + 1;
        }
        parts.push(text.slice(from));
        return parts.join('').replace(/\s+/g, ' ').trim();
    };
    const renderReady = (option, render) => option.TextTemplate.includes('`')
        ? !!render.querySelector('.katex, math, .inline-formula')
        : !!strip(render.textContent || '') && strip(render.textContent || '') === strip(option.TextTemplate);
    function buildRow(preview) {
        const option = preview.option, element = preview.element, input = preview.fields?.check;
        const index = original.indexOf(option), correct = option.Correct.toLowerCase() === 'true';
        const selectedNow = selected.includes(index), aria = element.getAttribute('aria-selected');
        if (option.PreviewOption !== preview || preview.componentID !== id || preview.correct !== correct
            || preview.allowMulti !== true || preview.editable !== true || typeof preview.isSelected !== 'boolean'
            || preview.isSelected !== selectedNow || preview.renderer?.templateString !== option.TextTemplate
            || !preview.fields?.renderGroup || !element.contains(preview.fields.renderGroup)
            || element.querySelector('img:not(.answer-icon)')) return { refusal: refuse('option marking, selection or renderer state disagrees') };
        if (input?.type !== 'checkbox' || !element.contains(input) || input.checked !== selectedNow
            || (aria !== null && aria !== String(selectedNow)) || (selectedNow && aria !== 'true')) return { refusal: refuse('option marking, selection or renderer state disagrees') };
        const render = preview.fields.renderGroup;
        if (!renderReady(option, render)) return { refusal: refuse(option.TextTemplate.includes('`') ? 'formula renderer not ready' : 'option text renderer not ready') };
        return { row: { id: index, correct, selected: selectedNow, element, preview, option } };
    }
    function buildRows() {
        rows = [];
        for (const preview of previews) {
            const built = buildRow(preview);
            if (built.refusal) return built.refusal;
            rows.push(built.row);
        }
        if (!rows.some(r => r.correct)) return refuse('no displayed correct options');
        return null;
    }
    function finalize() {
        signature = JSON.stringify([raw.map(o => [o.TextTemplate, o.Correct]), options.map(o => [o.TextTemplate, o.Correct]), indexes]);
        key = `choice:${q.contentID}:${q.questionIndex}`;
        if (baseline && (baseline.q !== q || baseline.comp !== comp || baseline.model !== model || baseline.component !== component || baseline.state !== state
            || baseline.metadata !== metadata || baseline.group !== group || baseline.descriptor.key !== key
            || baseline.descriptor.associationSignature !== signature
            || rows.some(r => !baseline.rows.some(b => b.id === r.id && b.element === r.element && b.preview === r.preview && b.option === r.option)))) return refuse('cached question or option identity changed');
        // Under the orchestrator's mix flag this surface contributes its
        // definition's Marked flag so the orchestrator can require uniform
        // marking across every surface, matching the box/dropdown contracts.
        if ((foreignTypes.length || siblingChoice) && comp.Marked !== 0 && comp.Marked !== 1) return refuse('unexpected component marking');
        descriptor = { kind: 'choice', multi: true, representation: 'multi-renderer', key,
            associationSignature: signature, correct: rows.filter(r => r.correct).map(r => r.id).sort((a,b) => a-b),
            options: rows.map(r => ({ id: r.id, selected: r.selected })),
            autoMarked: autoMarkState(self.sectionData?.activityGroup?.isAutoMarked),
            ...((foreignTypes.length || siblingChoice) ? { markings: [comp.Marked] } : {}) };
        result = { descriptor, q, comp, model, component, state, metadata, group, rows };
        return null;
    }
    function applyAction() {
        if (action === 'submit' || action === 'verify') return submitAction();
        if (Number.isSafeInteger(action)) return optionAction();
        return null;
    }
    function submitAction() {
        if (descriptor.autoMarked !== true || rows.some(r => r.selected !== r.correct)) return refuse('selected set is not exactly the current correct set');
        if (action === 'verify') return { final: result };
        const modelOf = el => {
            for (let node = el, n = 0; node && n < 8; node = node.parentElement, n++) {
                const a = window.angular?.element(node);
                for (const scope of a ? [a.isolateScope?.(), a.scope?.()] : []) {
                    if (scope?.self?.model?._currentQuestion) return scope.self.model;
                }
            }
            return null;
        };
        const bars = [...document.querySelectorAll('#sa-navigation-controls')].filter(shown).filter(b => modelOf(b) === model);
        if (bars.length !== 1) return refuse('navigation controls are ambiguous or unassociated');
        const buttons = [...bars[0].querySelectorAll('button')].filter(b => shown(b) && !b.disabled && (b.innerText || '').trim() === 'Submit');
        if (buttons.length !== 1) {
            if (buttons.length > 1) return refuse('Submit is ambiguous');
            return { final: { ...result, readiness: 'not-ready' } };
        }
        result.target = buttons[0];
        return null;
    }
    function optionAction() {
        const row = rows.find(r => r.id === action);
        if (!row || descriptor.autoMarked !== true) return refuse('option no longer associated with auto-marked question');
        result.target = row.element;
        return null;
    }
    const phases = [locateGroup, bindQuestion, checkComponents, checkForeignEditable, bindRenderer,
        checkOptionSources, checkDisplayed, checkOrder, buildRows, finalize, applyAction];
    for (const phase of phases) {
        const outcome = phase();
        if (outcome === NONE) return null;
        if (outcome) return outcome.final === undefined ? outcome : outcome.final;
    }
    return action === 'descriptor' ? { descriptor } : result;
}
module.exports = { readMultiChoiceInPage };
