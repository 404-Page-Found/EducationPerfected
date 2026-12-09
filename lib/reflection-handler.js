// User-authored Reflection only. Never invent an answer, copy model feedback,
// select a self-grade, retry, or continue to the next question.
const { readReflectionInPage } = require('./reflection-state');
const STOPPED = 'Reflection stopped: changed or unsupported state; no retry.';
function validReflectionText(text) {
    return typeof text === 'string' && text.length <= 2000 && text.trim().length > 0
        && !/[\u0000-\u001f\u007f-\u009f\u00a0\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff<>]/u.test(text);
}
async function playReflectionRound(page, descriptor, opts = {}) {
    const stop = opts.shouldStop || (() => false);
    const refused = () => ({ status: 'stopped', reason: 'unsafe-or-changed-state', message: STOPPED });
    if (stop()) return { status: 'aborted' };
    if (descriptor?.kind !== 'reflection' || descriptor.empty !== true || typeof opts.requestText !== 'function') return refused();
    let baseline, editor;
    try {
        baseline = await page.evaluateHandle(readReflectionInPage, null, undefined);
        if (!await baseline.evaluate((r, d) => JSON.stringify(r?.descriptor) === JSON.stringify(d), descriptor)) return refused();
        // The CLI collects the user's exact text and a separate typed yes before
        // input. Waiting for text never detaches the original question baseline.
        const text = await opts.requestText({ key: descriptor.key });
        if (stop()) return { status: 'aborted' };
        if (!validReflectionText(text)) return refused();
        // Baseline, live text and caret are checked in one synchronous page
        // read, not a snapshot followed by a later caret evaluation.
        const typed = { expected: '' };
        const check = async (focus = false) => await page.evaluate(readReflectionInPage, baseline, { verify: true, expected: typed.expected, focus }) === true;
        if (!await check()) return refused();
        editor = await baseline.getProperty('editor');
        await editor.asElement().focus();
        const interrupted = await typeWithLiveCheck(editor, text, stop, check, typed, refused);
        if (interrupted) return interrupted;
        if (stop()) return { status: 'aborted' };
        return { status: 'reflection-filled' };
    } catch { return { status: 'stopped', reason: 'inspection-or-dispatch-uncertain', message: 'Reflection stopped: input outcome uncertain; no retry.' }; }
    finally { await Promise.all([editor, baseline].filter(Boolean).map(h => h.dispose().catch(() => {}))); }
}
// Types one character at a time, re-verifying baseline, live text and caret
// around each keystroke. Returns a stop result, or null once fully typed.
async function typeWithLiveCheck(editor, text, stop, check, typed, refused) {
    for (const char of text) {
        if (stop()) return { status: 'aborted' };
        if (!await check(true)) return refused();
        if (stop()) return { status: 'aborted' };
        await editor.asElement().type(char);
        typed.expected += char;
        if (!await check(true)) return refused();
    }
    return null;
}
module.exports = { validReflectionText, playReflectionRound };
