// Multiple-choice rounds (Smart Lessons; assessment controls fail closed), one of the question
// handlers dispatched from answerQuestions (issue #33).
//
// The answer source is EP's own client-side question state: detection has
// already extracted the options and the correct answer text(s), so a round is
// "find the one option matching the shipped correct answer, click it, submit,
// advance". Multi-select delegates to playMultiChoiceSelection and selects
// the exact correct displayed set. No dictionary, no guessing: zero or multiple matches stop the run
// and report, per the issue's no-guessing rule.
//
// Live UI checks on 2026-10-30: correct choices can advance automatically;
// incorrect choices retain the round key and reveal Next after a timed lock.
// The full automation has been exercised only against the local fixtures.

const { detectQuestion } = require('./detect-question');
const { readChoiceInPage } = require('./choice-state');
const { playMultiChoiceSelection } = require('./multi-choice-handler');

const CHOICE_OPTION_CSS = 'div.mcq-preview-option';
const MODAL_CSS = 'div[uib-modal-window=modal-window]';
const EXIT_BUTTON_CSS = 'button.exit-button';
const EXIT_CONTINUE_CSS = 'button.continue-button';

/**
 * Picks the option to click. Exact text match first, then a case-insensitive
 * pass (EP's template text and rendered text can differ in case on accented
 * words). Anything but exactly one match is a refusal: the caller stops and
 * reports instead of clicking a guess.
 * @param {string[]} wanted - correct answer texts from EP's question state
 * @param {string[]} options - rendered option texts (click-time, visible only)
 * @returns {{index:number}|{error:string}}
 */
function matchChoiceOption(wanted, options, exactOnly = false) {
    const correct = (wanted || []).filter(t => t !== '');
    if (correct.length === 0) return { error: 'no usable correct-option text could be read from the current question state; its format may be unsupported or not ready' };
    if (!options || options.length === 0) return { error: 'no clickable options rendered' };

    let matches = exactMatchIndexes(correct, options);
    if (matches.length !== 1 && !exactOnly) {
        const folded = foldedMatchIndexes(correct, options);
        if (folded.length === 1) matches = folded;
    }
    if (matches.length === 0) {
        const renderedOptions = options.map(o => '"' + o + '"').join(', ');
        return { error: `no option matches the correct answer "${correct.join('" / "')}" (options: ${renderedOptions})` };
    }
    if (matches.length > 1) {
        return { error: `${matches.length} options match the correct answer "${correct[0]}"; refusing to guess` };
    }
    return { index: matches[0] };
}

// Indexes of options whose text exactly matches a correct answer.
function exactMatchIndexes(correct, options) {
    const matches = [];
    for (let i = 0; i < options.length; i++) {
        if (correct.includes(options[i])) matches.push(i);
    }
    return matches;
}

// Indexes of options matching case-insensitively (EP's template text and
// rendered text can differ in case on accented words).
function foldedMatchIndexes(correct, options) {
    const folded = [];
    for (let i = 0; i < options.length; i++) {
        if (correct.some(w => w.toLocaleLowerCase() === options[i].toLocaleLowerCase())) folded.push(i);
    }
    return folded;
}

// Shared click dance for the ready-handle pattern below: the in-page lookup
// returns {status, element}; only 'ready' earns one trusted click. Lookup
// failures cannot have dispatched a click; once click() is invoked its effect
// is uncertain, even when its promise rejects.
async function invokeReadyHandle(handle) {
    if (!handle) return 'unassociated';
    let elementHandle;
    let clickInvoked = false;
    try {
        const status = await handle.evaluate(result => result.status);
        if (status !== 'ready') return status;
        elementHandle = await handle.getProperty('element');
        const element = elementHandle.asElement();
        if (!element) return 'not-found';
        clickInvoked = true;
        await element.click();
        return 'clicked';
    } catch {
        return clickInvoked ? 'click-failed' : 'lookup-failed';
    } finally {
        if (elementHandle) await elementHandle.dispose().catch(() => {});
        await handle.dispose().catch(() => {});
    }
}

/**
 * The Dash (timed sprint, issue #230) Submit control. The 2026-11-19 live
 * capture recorded exactly one visible button.submit-button on the round;
 * EP's public chunk 171 quiz template renders a real
 * button.submit-button.nice-button.positive-green, disabled until canSubmit.
 * Dash mounts no #sa-navigation-controls bar (that bar is the Smart Lesson
 * shape above), so the Dash submit is the unique visible, enabled
 * button.submit-button bound to the same Dash model and round key. Anything
 * else is a refusal by name, never a guess.
 * @returns {Promise<'clicked'|'not-found'|'lookup-failed'|'click-failed'|'ambiguous'|'unassociated'>}
 */
async function clickDashSubmit(page, descriptor) {
    const handle = await page.evaluateHandle((key) => {
        const shown = el => el && !el.hidden && (el.offsetParent !== null || el.getClientRects().length > 0);
        const modelOf = el => {
            for (let node = el, n = 0; node && n < 8; node = node.parentElement, n++) {
                const a = window.angular?.element(node);
                const scopes = a ? [a.isolateScope?.(), a.scope?.()] : [];
                for (const scope of scopes) {
                    if (scope?.self?.model?._currentQuestion) return scope.self.model;
                }
            }
            return null;
        };
        const group = [...document.querySelectorAll('div.multi-choice-component[role=radiogroup]')].find(shown);
        const model = modelOf(group);
        const q = model?._currentQuestion;
        if (!q || model.isDash !== true || `choice:${q.contentID}:${q.questionIndex}` !== key) return { status: 'unassociated' };
        const candidates = [...document.querySelectorAll('button.submit-button')]
            .filter(b => shown(b) && !b.disabled && !b.matches(':disabled') && modelOf(b) === model);
        if (candidates.length !== 1) return { status: candidates.length ? 'ambiguous' : 'not-found' };
        return { status: 'ready', element: candidates[0] };
    }, descriptor.key).catch(() => null);
    return invokeReadyHandle(handle);
}

/**
 * The SA navigation bar is a sibling of the question, not its descendant.
 * EP's public live bundle (version 1.152.1, inspected 2026-10-30) binds both
 * to the same model under #rhs-container. Its replaced directive root is
 * #sa-navigation-controls. Require that model identity AND the current round
 * before returning a real handle for a trusted click. No page-wide fallback.
 * Source: https://mfe-student-app.educationperfect.com/main/mfe-hashed-assets-171-69df426caed962f89980.js
 * This is static template grounding, not a live submit/advance verification.
 * @returns {Promise<'clicked'|'not-found'|'lookup-failed'|'click-failed'|'ambiguous'|'unassociated'>}
 */
async function clickVisibleButton(page, text, descriptor, requireExplanation = false) {
    const handle = await page.evaluateHandle((label, key, requireExplanation) => {
        const shown = el => el && !el.hidden && (el.offsetParent !== null || el.getClientRects().length > 0);
        const modelOf = el => {
            for (let node = el, n = 0; node && n < 8; node = node.parentElement, n++) {
                const a = window.angular?.element(node);
                // Replaced Angular directives expose their controller on the
                // isolate scope; scope() can return an inherited parent scope.
                const scopes = a ? [a.isolateScope?.(), a.scope?.()] : [];
                for (const scope of scopes) {
                    if (scope?.self?.model?._currentQuestion) return scope.self.model;
                }
            }
            return null;
        };
        const explanation = label === 'Next Question'
            ? [...document.querySelectorAll('#ep-explanation-container')].filter(shown) : [];
        if (requireExplanation && !explanation.length) return { status: 'not-found' };
        if (explanation.length > 1) return { status: 'ambiguous' };
        const question = explanation[0]
            || [...document.querySelectorAll('.multi-choice-component[role=radiogroup]')].find(shown)
            || document.querySelector('#ep-question-container');
        const model = modelOf(question);
        const q = model?._currentQuestion;
        if (!q || model.gameMode !== 3 || `choice:${q.contentID}:${q.questionIndex}` !== key) return { status: 'unassociated' };
        if (explanation.length) {
            const choices = q.questionDef?.Components?.filter(c => c?.ComponentTypeCode === 'MULTICHOICE_COMPONENT');
            if (model.isExplanationDisplayed !== true || choices?.length !== 1
                || ![false, 'false'].includes(choices[0].AllowMultiSelect)) return { status: 'unassociated' };
        }
        const bars = [...document.querySelectorAll('#sa-navigation-controls')].filter(shown)
            .filter(bar => modelOf(bar) === model);
        if (bars.length !== 1) return { status: bars.length ? 'ambiguous' : 'unassociated' };
        const candidates = [...bars[0].querySelectorAll('button')]
            .filter(b => shown(b) && !b.disabled && (b.innerText || '').trim() === label);
        if (candidates.length !== 1) return { status: candidates.length ? 'ambiguous' : 'not-found' };
        return { status: 'ready', element: candidates[0] };
    }, text, descriptor.key, requireExplanation).catch(() => null);
    // Lookup failures cannot have dispatched a click. Once click() is
    // invoked its effect is uncertain, even when its promise rejects.
    return invokeReadyHandle(handle);
}

/**
 * Plays one multiple-choice round from a detected descriptor.
 * @param {import('puppeteer').Page} page
 * @param {object} descriptor - choice descriptor from detectQuestion
 * @param {object} opts
 * @param {boolean} opts.enter - auto mode: submit after selecting, and click
 *   "Next Question" when it appears. Semi-auto selects the option and leaves
 *   BOTH the submission and advancing to the user.
 * @param {number} opts.timeout - ms to wait for the round to resolve after submitting
 * @param {() => boolean} opts.shouldStop - user stop signal (TOGGLE)
 * @param {(msg:string)=>void} [opts.log]
 * @returns {Promise<{status:'advanced'|'complete'|'modal'|'stopped'|'aborted', message?:string}>}
 */
async function playChoiceRound(page, descriptor, opts) {
    const { enter, timeout } = opts;
    const shouldStop = opts.shouldStop || (() => false);
    const log = opts.log || (() => { });
    // Issue #222: intentional human-like mistake (neighboring distractor)
    // when the caller decided this first try should be wrong. Multi-select
    // stays perfect; only single-choice mistakes, which still advance via
    // the normal Next flow and complete the run.
    const intentionalMistake = Boolean(opts.intentionalMistake) && descriptor.multi !== true;

    if (descriptor.multi) return await playMultiRound(page, descriptor, opts, enter, timeout, shouldStop);
    const notAutoMarked = autoMarkedRefusal(descriptor); // fail closed unless explicitly auto-marked
    if (notAutoMarked) return notAutoMarked;

    const mistakeResult = opts.mistakeResult && typeof opts.mistakeResult === 'object' ? opts.mistakeResult : null;
    const selected = await selectChoiceOption(page, descriptor, shouldStop, log, { intentionalMistake, mistakeResult });
    if (selected) {
        if (mistakeResult) mistakeResult.mistake = false;
        return selected;
    }

    if (!enter) {
        log('Option selected; submit it when ready (semi-auto). Nothing else is clicked in semi-auto.');
    } else {
        const failed = await submitChoice(page, descriptor, opts, shouldStop, timeout);
        if (failed) return failed;
    }

    return await waitForChoiceAdvance(page, descriptor, { enter, timeout, shouldStop });
}

// fail closed: only an explicitly auto-marked activity may be answered
function autoMarkedRefusal(descriptor) {
    if (descriptor.autoMarked === true) return null;
    return {
        status: 'stopped',
        reason: 'not-explicit-auto-marked',
        message: descriptor.autoMarked === false
            ? 'This activity is marked manually (self/peer/teacher), not auto-marked by EP; stopping instead of answering.'
            : 'EP did not confirm this activity is auto-marked (the marking field was missing or unreadable); stopping instead of answering.',
    };
}

// Multi-select round: pick every correct option, then advance. A refusal or
// stop result from the selection ends the round without a Submit attempt.
async function playMultiRound(page, descriptor, opts, enter, timeout, shouldStop) {
    const selection = await playMultiChoiceSelection(page, descriptor, opts);
    if (selection) return selection;
    return await waitForChoiceAdvance(page, descriptor, { enter, timeout, shouldStop });
}

// The submit half of a single-choice round. Returns a stop/abort result on
// failure, or null once Submit has been clicked and the round can advance.
async function submitChoice(page, descriptor, opts, shouldStop, timeout) {
    if (shouldStop()) return { status: 'aborted' };
    await opts.beforeSubmit?.(); // human pacing: one randomized wait before Submit (issue #221)
    const submit = await waitForSubmit(page, descriptor, shouldStop, timeout);
    if (submit === 'aborted') return { status: 'aborted' };
    if (submit !== 'clicked') {
        let reason = submit;
        if (submit === 'ambiguous') reason = 'submit-button-ambiguous';
        else if (submit === 'unassociated') reason = 'controls-unassociated';
        else if (submit === 'not-found') reason = 'missing-submit';
        return {
            status: 'stopped',
            reason,
            message: submitFailureMessage(submit, descriptor.dash === true),
        };
    }
    return null;
}

const disposeAll = async handles => { for (const h of handles) await h.dispose().catch(() => { }); };

// Match at CLICK time, not detection time: EP can reorder the options
// between the two without the round key changing, and a stale index would
// click the wrong answer. Returns a refusal or null.
// Re-read round and complete answer association immediately before handles.
async function freshTemplateRefusal(page, descriptor) {
    if (descriptor.representation !== 'renderer-template') return null;
    const fresh = await detectQuestion(page);
    if (fresh?.kind !== 'choice' || fresh.key !== descriptor.key
        || fresh.representation !== descriptor.representation || fresh.associationSignature !== descriptor.associationSignature || fresh.multi !== false
        || fresh.autoMarked !== true || JSON.stringify(fresh.correct) !== JSON.stringify(descriptor.correct)) {
        return { status: 'stopped', reason: 'question-or-state-changed', message: 'Rendered choice state changed before selection; stopping instead of guessing.' };
    }
    return null;
}

async function collectVisibleOptions(page, descriptor) {
    const handles = await page.$$('div.multi-choice-component[role=radiogroup] ' + CHOICE_OPTION_CSS);
    const visibleHandles = [];
    const clickTimeTexts = [];
    for (const handle of handles) {
        const state = await handle.evaluate(readChoiceInPage, descriptor).catch(() => ({ visible: false, text: '' }));
        if (state.visible) {
            visibleHandles.push(handle);
            clickTimeTexts.push(state.text);
        } else {
            await handle.dispose().catch(() => { });
        }
    }
    return { visibleHandles, clickTimeTexts };
}

// The accuracy mistake: a neighboring distractor, only when it is genuinely
// incorrect. Falls back to the correct option; never guesses blind.
function pickMistakeIndex(descriptor, clickTimeTexts, match) {
    try {
        const { pickDistractorIndex } = require('./accuracy');
        const distractor = pickDistractorIndex(clickTimeTexts, match.index);
        // The distractor text must not itself match the shipped correct answer.
        if (distractor === null || distractor === match.index) return null;
        const probe = matchChoiceOption(descriptor.correct, [clickTimeTexts[distractor]], descriptor.representation === 'renderer-template');
        return probe.error ? distractor : null;
    } catch { return null; }
}

// Last look before the click: the chosen option must still read the same.
async function preClickRefusal(handle, descriptor, chosenText, shouldStop) {
    const last = await handle.evaluate(readChoiceInPage, descriptor).catch(() => null);
    if (!last?.visible || last.text !== chosenText) {
        return { status: 'stopped', reason: 'changed-before-click', message: 'Choice association or practice context changed before click; stopping instead of guessing.' };
    }
    return shouldStop() ? { status: 'aborted' } : null;
}

// Keep option reads and disposal sequential: click-time ordering is deliberate.
async function selectChoiceOption(page, descriptor, shouldStop, log, opts = {}) {
    const mistakeResult = opts.mistakeResult && typeof opts.mistakeResult === 'object' ? opts.mistakeResult : null;
    const reportMistake = (value) => { if (mistakeResult) mistakeResult.mistake = value; };
    const refusal = await freshTemplateRefusal(page, descriptor);
    if (refusal) {
        reportMistake(false);
        return refusal;
    }
    const { visibleHandles, clickTimeTexts } = await collectVisibleOptions(page, descriptor);
    // Dispose every handle, report no mistake, and hand back the result.
    const bail = async result => {
        await disposeAll(visibleHandles);
        reportMistake(false);
        return result;
    };
    const match = matchChoiceOption(descriptor.correct, clickTimeTexts, descriptor.representation === 'renderer-template');
    if (match.error) return bail({ status: 'stopped', reason: 'correct-option', message: `Cannot answer this choice question: ${match.error}.` });
    const distractor = opts.intentionalMistake ? pickMistakeIndex(descriptor, clickTimeTexts, match) : null;
    const mistake = distractor !== null;
    const chosenIndex = mistake ? distractor : match.index;
    const chosenText = clickTimeTexts[chosenIndex];
    if (shouldStop()) return bail({ status: 'aborted' });
    const late = await preClickRefusal(visibleHandles[chosenIndex], descriptor, chosenText, shouldStop);
    if (late) return bail(late);
    try {
        await visibleHandles[chosenIndex].click();
    } catch {
        // the option detached between the click-time match and the click (the
        // slide re-rendered): stop and report accurately, never click blind
        return bail({ status: 'stopped', reason: 'target-detached', message: `The option for "${chosenText}" detached before it could be clicked (the slide re-rendered); stopping instead of clicking blind; restarting the run re-detects the slide.` });
    }
    await disposeAll(visibleHandles);
    log(mistake ? `Selected "${chosenText}" (accuracy mistake: neighboring distractor).` : `Selected "${chosenText}".`);
    // Report whether this handler actually selected a distractor so the caller
    // only counts a mistake when the wrong option was truly clicked (a lone
    // option falls back to the correct answer and must not count as wrong).
    reportMistake(mistake);
    return null;
}

// Retry only missing/not-yet-clickable Submit or pre-click lookup failure.
// Never include arbitrary exception payloads in diagnostics. Every probe retains the
// original model/mode/key checks; ambiguity and stale association stop now.
async function waitForSubmit(page, descriptor, shouldStop, timeout) {
    const deadline = Date.now() + Math.min(timeout, 3000);
    let lookupFailed = false;
    while (!shouldStop()) {
        const outcome = descriptor.dash === true
            ? await clickDashSubmit(page, descriptor)
            : await clickVisibleButton(page, 'Submit', descriptor);
        if (outcome === 'lookup-failed') lookupFailed = true;
        else if (outcome !== 'not-found') return outcome;
        if (Date.now() >= deadline) return lookupFailed ? 'lookup-failed' : 'not-found';
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    return 'aborted';
}

function submitFailureMessage(status, dash = false) {
    if (status === 'lookup-failed') return 'The Submit control lookup failed before any click was invoked; stopping after the readiness wait. The control could not be reliably inspected.';
    if (status === 'click-failed') return 'The Submit click could not be confirmed; stopping without retrying because it may already have graded the answer.';
    if (status === 'ambiguous') return 'More than one visible Submit button exists on this choice slide; stopping instead of guessing which grades the answer.';
    if (status === 'unassociated') return dash
        ? 'The Dash round\'s Submit control could not be associated with this question; stopping.'
        : 'The lesson navigation controls could not be associated with this question; stopping.';
    return dash
        ? 'The Dash round\'s Submit button was not found or not enabled after selecting an option; stopping.'
        : 'The choice slide\'s Submit button was not found after selecting an option; stopping.';
}

async function waitForChoiceAdvance(page, descriptor, { enter, timeout, shouldStop }) {
    // Resolve the round: a modal, the task's completion controls, or the
    // question advancing. Correct grading can advance immediately; an
    // explanation can instead require a keyed Next click in auto mode.
    const deadline = enter ? Date.now() + timeout : Infinity;
    let nextClicked = false;
    while (!shouldStop() && Date.now() < deadline) {
        const state = await page.evaluate((modalCss, exitCss, contCss) => {
            const shown = (css) => {
                const el = document.querySelector(css);
                return !!el && !el.hidden && (el.offsetParent !== null || el.getClientRects().length > 0);
            };
            return {
                modal: document.querySelector(modalCss) !== null,
                // the completion controls exist in the DOM on every round (hidden),
                // so only a visible one means the task ended
                complete: shown(exitCss) || shown(contCss),
            };
        }, MODAL_CSS, EXIT_BUTTON_CSS, EXIT_CONTINUE_CSS).catch(() => null);
        if (state === null) return { status: 'aborted' };   // page navigated mid-round
        if (state.modal) return { status: 'modal' };
        if (state.complete) return { status: 'complete' };

        const advance = await checkChoiceAdvance(page, descriptor, enter, nextClicked);
        if (advance.result) return advance.result;
        nextClicked = advance.nextClicked;
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    return shouldStop() ? { status: 'aborted' } : { status: 'stopped', reason: 'navigation-timeout', message: `The choice round did not advance within ${timeout}ms after submitting; stopping.` };
}

async function checkChoiceAdvance(page, descriptor, enter, nextClicked) {
    // A correct answer may advance immediately with no Next control.
    // Prove that transition before looking for controls on the old key;
    // clickVisibleButton still refuses every stale-key click.
    const current = await detectQuestion(page);
    if (current !== null && typeof current.key === 'string' && current.key !== descriptor.key) return { result: { status: 'advanced' }, nextClicked };
    // Explanation mode hides the question renderer, so detection may be null.
    // The button lookup still requires current model/mode/key association and
    // an explicit explanation state before using the explanation container.
    if (descriptor.multi) {
        return { result: null, nextClicked }; // never use Next to skip or recover this round
    }
    // Dash rounds advance on their own after a grade (timed sprint; the
    // captured round has no Next control), so only key-change, modal and
    // completion signals resolve a Dash round.
    if (enter && !nextClicked && descriptor.dash !== true) {
        const next = await clickVisibleButton(page, 'Next Question', descriptor, current?.kind !== 'choice');
        if (next === 'click-failed') return { result: { status: 'stopped', reason: 'click-failed', message: 'The Next Question click could not be confirmed; stopping without retrying.' }, nextClicked };
        if (next === 'unassociated') return { result: { status: 'stopped', reason: 'controls-unassociated', message: 'The lesson navigation controls could not be associated with this question; stopping.' }, nextClicked };
        if (next === 'ambiguous') {
            return { result: { status: 'stopped', reason: 'navigation-ambiguous', message: 'More than one visible "Next Question" button exists; stopping instead of guessing which advances the task.' }, nextClicked };
        }
        nextClicked = next === 'clicked';
    }
    return { result: null, nextClicked };
}

module.exports = { matchChoiceOption, playChoiceRound, selectChoiceOption, clickVisibleButton, clickDashSubmit };
