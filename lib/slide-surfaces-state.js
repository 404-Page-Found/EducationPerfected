// Slide orchestrator for the general single-pass rule (design:
// research/general-single-pass-rule.md, 17 November 2026). A slide carrying
// two or more recognised input surfaces is answered only when EVERY surface
// verifies under its own established contract; the slide then fills in one
// pass and Submits once. Single-surface slides fall through to the existing
// readers unchanged.
//
// Routing: a slide with exactly one multi-select surface plus box-family
// inputs is composed by readSlideSurfaces (PR B). Every other slide
// delegates to the existing dropdown-numberbox reader unconditionally,
// preserving its probe, mid-swap re-probe and refusal retagging bit-for-bit:
// this probe's snapshot must never gate that call, because it can beat an
// asynchronously rendering second surface. Single-choice, gaps and highlight
// surfaces join the composition in later PRs; slides carrying them fall
// through to today's per-reader refusals unchanged.
const { readDropdownNumberBox } = require('./dropdown-numberbox-state');
const { readDropdownsInPage } = require('./dropdown-state');
const { readMultiChoiceInPage } = require('./multi-choice-state');
const { readChoiceInPage } = require('./choice-state');
const { readGapsInPage } = require('./gaps-state');
const { readHighlightInPage } = require('./highlight-state');
const { NUMBER_BOX_CONFIG, TEXTBOX_CONFIG, readInputBoxesInPage } = require('./textbox-state');

// Count every recognised input surface in the lesson container. Surface
// selectors mirror the single-surface readers exactly so a surface the
// orchestrator counts is a surface its reader can verify.
function probeAllSurfacesInPage() {
    const shown = el => !!el && !el.hidden && (el.offsetParent !== null || el.getClientRects().length > 0);
    const lesson = document.querySelector('#ep-question-container');
    if (!lesson) return null;
    const choiceGroups = [...lesson.querySelectorAll('div.multi-choice-component')].filter(shown);
    return {
        selects: [...lesson.querySelectorAll('select')].filter(shown).length,
        numberBoxes: [...lesson.querySelectorAll('input.number-box-component')].filter(shown).length,
        textBoxes: [...lesson.querySelectorAll('input.text-box-component')].filter(shown).length,
        gaps: [...lesson.querySelectorAll('.fitg-component.fitg-drag-drop')].filter(shown).length,
        choices: choiceGroups.length,
        multiSelects: choiceGroups.filter(g => g.getAttribute('role') === 'group' || g.classList.contains('multi-select')).length,
        highlights: [...lesson.querySelectorAll('div.highlight-input')].filter(shown).length,
    };
}

// Surface table, in verification order. `count` reads the probe, `type` is
// the component type code other readers allow as a mixed surface.
const SURFACES = [
    { name: 'dropdowns', kind: 'dropdown', type: 'DROPDOWN_COMPONENT', count: p => p.selects,
        read: (page, action, mix) => page.evaluate(readDropdownsInPage, null, action, false, mix) },
    { name: 'numberBoxes', kind: 'numberbox', type: 'NUMBER_BOX_COMPONENT', count: p => p.numberBoxes,
        read: (page, action, mix) => page.evaluate(readInputBoxesInPage, null, action, NUMBER_BOX_CONFIG, mix) },
    { name: 'textBoxes', kind: 'textbox', type: 'TEXT_BOX_COMPONENT', count: p => p.textBoxes,
        read: (page, action, mix) => page.evaluate(readInputBoxesInPage, null, action, TEXTBOX_CONFIG, mix) },
    { name: 'gaps', kind: 'gaps', type: 'FILL_IN_GAPS_COMPONENT', count: p => p.gaps,
        read: (page, action, mix) => page.evaluate(readGapsInPage, null, action, mix) },
    { name: 'highlight', kind: 'highlight', type: 'HIGHLIGHT_COMPONENT', count: p => p.highlights,
        read: (page, action, mix) => page.evaluate(readHighlightInPage, null, action, mix) },
];

function surfaceTypes(probe) {
    return [...SURFACES.filter(surface => surface.count(probe) > 0).map(surface => surface.type), 'MULTICHOICE_COMPONENT'];
}

// Pick a field from a surface read's descriptor, or a default when absent.
const from = (read, pick, fallback) => (read ? pick(read.descriptor) : fallback);

function composable(probe) {
    return (probe.choices === 1 || (probe.choices === 2 && probe.multiSelects === 1))
        && (probe.choices === 2 || probe.selects > 0 || probe.numberBoxes > 0 || probe.textBoxes > 0 || probe.gaps > 0 || probe.highlights > 0);
}

function markingRefusal(probe, markings) {
    return { descriptor: { kind: 'unsupported', reason: 'Multi-select with lesson inputs: unsafe, unsupported or changed renderer state', diagnostic: { kind: 'slide-surfaces-refusal', guard: 'mixed-definition-marking', domSelectCount: probe.selects, domBoxCount: probe.numberBoxes, domTextBoxCount: probe.textBoxes, domMultiSelectCount: probe.multiSelects, markedDefCount: markings.filter(m => m === 1).length, unmarkedDefCount: markings.filter(m => m === 0).length, invalidMarkedDefCount: markings.filter(m => m !== 0 && m !== 1).length } } };
}

// The sibling single-choice surface shares the multi surface's component
// type code, so both choice readers receive the full type set and each
// admits exactly one surface of the opposite mode.
async function readSiblingChoice(page, types) {
    const raw = await page.evaluate(readChoiceInPage, null, null, types);
    if (raw == null || raw.kind !== 'choice' || raw.multi !== false) return { refused: true, raw };
    return { choice: { descriptor: raw } };
}

// A multi-select surface sharing a slide with box-family inputs is composed
// here: each present surface verifies under its own established reader with
// an explicit allow-mix set naming the other present component types, and
// marking must be uniform across the union of definitions (an authored-
// unmarked component is graded like a marked one, so a mixed-marking slide
// has no single answering contract). Every surface refusal refuses the whole
// slide, retagged so the printed diagnostic names the orchestrator.
async function readSlideSurfaces(page, action) {
    const probe = await page.evaluate(probeAllSurfacesInPage);
    if (!probe) return null;
    if (probe.multiSelects !== 1) {
        // No multi-select surface: delegate every slide to the established
        // mixed reader unconditionally, exactly as before this module
        // existed. Its own probe and mid-swap re-probe decide whether a
        // box-family mix is present; this probe's snapshot must never gate
        // that call, because it can beat an asynchronously rendering second
        // surface.
        return readDropdownNumberBox(page, action);
    }
    // Exactly one multi-select surface. Slides also carrying a single-choice
    // group fall through to today's per-reader refusals until that surface
    // joins; a slide with no companion surface belongs to the multi-select
    // reader alone. A probe snapshot can still
    // beat a late-rendering surface: each reader below then refuses on the
    // foreign definitions, failing closed exactly as the single readers do.
    // Two choice groups compose only as exactly one single-choice plus one
    // multi-select surface, each verified by its own reader; any other
    // choice-group count falls through to today's per-reader refusals.
    if (!composable(probe)) return null;
    const types = surfaceTypes(probe);
    const mixFor = own => types.filter(t => t !== own);
    // A surface refusal passes through retagged so the printed diagnostic
    // names the orchestrator that engaged; counts stay content-free. A null
    // read (a surface disappeared mid-probe) stays null so detection falls
    // through to the single-surface readers instead of returning an
    // undefined descriptor.
    const passThrough = result => {
        if (result == null) return null;
        const descriptor = result.descriptor;
        if (descriptor?.kind !== 'unsupported' || descriptor.assessment || !descriptor.diagnostic) return { descriptor };
        return { descriptor: { ...descriptor, diagnostic: { ...descriptor.diagnostic, kind: 'slide-surfaces-refusal', domSelectCount: probe.selects, domBoxCount: probe.numberBoxes, domTextBoxCount: probe.textBoxes, domMultiSelectCount: probe.multiSelects } } };
    };
    const reads = {};
    for (const surface of SURFACES) {
        reads[surface.name] = null;
        if (surface.count(probe) <= 0) continue;
        const read = await surface.read(page, action, mixFor(surface.type));
        if (read?.descriptor?.kind !== surface.kind) return passThrough(read);
        reads[surface.name] = read;
    }
    const { dropdowns, numberBoxes, textBoxes, gaps, highlight } = reads;
    const sibling = probe.choices === 2 ? await readSiblingChoice(page, types) : { choice: null };
    if (sibling.refused) return sibling.raw == null ? null : passThrough({ descriptor: sibling.raw });
    const { choice } = sibling;
    const multi = await page.evaluate(readMultiChoiceInPage, null, action, choice ? types : mixFor('MULTICHOICE_COMPONENT'));
    if (multi?.descriptor?.kind !== 'choice') return passThrough(multi);
    const markings = [dropdowns, numberBoxes, textBoxes, gaps, highlight, choice, multi].flatMap(r => (r ? r.descriptor.markings : []));
    if (new Set(markings).size !== 1) return markingRefusal(probe, markings);
    const parts = [dropdowns, numberBoxes, textBoxes, gaps, highlight, choice, multi].filter(Boolean);
    const descriptor = {
        kind: 'slide-surfaces',
        key: parts.map(r => r.descriptor.key).join('+'),
        autoMarked: true,
        marked: markings[0] === 1,
        surfaces: types,
        dropdownCount: from(dropdowns, d => d.dropdowns.length, 0),
        boxCount: from(numberBoxes, d => d.boxes.length, 0),
        textBoxCount: from(textBoxes, d => d.boxes.length, 0),
        gapCount: from(gaps, d => d.gaps.length, 0),
        highlightTokenCount: from(highlight, d => d.tokenCount, 0),
        choiceOptionCount: from(choice, d => d.options.length, 0),
        choiceSibling: choice !== null,
        multiOptionCount: multi.descriptor.options.length,
        dropdown: from(dropdowns, d => d, null),
        numberBox: from(numberBoxes, d => d, null),
        textBox: from(textBoxes, d => d, null),
        gaps: from(gaps, d => d, null),
        highlight: from(highlight, d => d, null),
        choice: from(choice, d => d, null),
        multi: multi.descriptor,
    };
    return { descriptor };
}

module.exports = { readSlideSurfaces, probeAllSurfacesInPage };
