#!/usr/bin/env node
const readline = require('node:readline');
const { launchProgram, promptCredentials } = require('../index');
const { diagnostic } = require('../lib/diagnostics');

// Handles a line typed while a reflection approval is pending. Returns 'continue', 'break' or null (not an approval line).
async function handleApproval(request, line, command, { output, quit, print }) {
    if (request.phase === 'text' && !['quit', 'exit', 'stop'].includes(command)) {
        if (!require('../lib/reflection-handler').validReflectionText(line)) {
            request.resolve(false);
            output.write('Reflection text not supported; no input.\n');
            return 'continue';
        }
        request.text = line;
        request.phase = 'confirm';
        output.write(`Reflection fill approval for ${request.approval.key}: ${JSON.stringify(line)}. Type yes to fill this response only. No Submit or self-grade will be clicked. Anything else cancels.\n`);
        return 'continue';
    }
    if (request.phase) {
        const approved = request.phase === 'confirm' && command === 'yes';
        request.resolve(approved ? request.text : false);
        output.write(approved ? 'Reflection fill approved for this question only.\n' : 'Reflection fill not approved; no input.\n');
        if (command === 'quit' || command === 'exit') { await quit(); print(); return 'break'; }
        return 'continue';
    }
    return null;
}
async function runCli({ input = process.stdin, output = process.stdout, launch = launchProgram, onBrowserClosed = () => {}, accuracy = {} } = {}) {
    output.write('Opening EducationPerfected. Finish sign-in in the browser.\n');
    output.write('Disclaimer (Last updated: 29 November 2026): independent hobby project, not affiliated with Education Perfect. Automating schoolwork can violate school or service rules and can be detected, marked wrong, or acted on. No warranty, no liability, no promise it keeps working. Students who choose to use this product do so at their own responsibility, and it is not recommended to use it for homework tasks. Use only where you have permission, on your own account,     supervised, and at your own risk. Full text: https://github.com/404-Page-Found/EducationPerfected/blob/main/docs/disclaimer.md\n');
    let terminal = null, controls = null, pendingApproval = null, quitPromise = null;
    const quit = () => {
        if (pendingApproval) { pendingApproval.resolve(false); pendingApproval = null; }
        if (!quitPromise && controls) quitPromise = controls.close().then(() => terminal.close()).catch(error => { quitPromise = null; throw error; });
        return quitPromise || Promise.resolve();
    };
    // A manually closed browser ends the session: drain controls and exit instead of idling.
    const browserGone = () => {
        if (quitPromise || !terminal) return;
        output.write('Browser closed; exiting.\n');
        quit().catch(error => output.write(diagnostic(error, 'Shutdown') + '\n'));
    };
    const requestReflectionText = (approval, onCancel) => new Promise(resolve => {
        if (!terminal || pendingApproval || quitPromise) { resolve(false); return; }
        let unregisterCancel = null;
        const request = { approval, label: 'Reflection fill', phase: 'text', text: null, resolve: null };
        const finish = value => {
            unregisterCancel?.();
            unregisterCancel = null;
            if (pendingApproval === request) pendingApproval = null;
            resolve(value);
        };
        request.resolve = finish;
        pendingApproval = request;
        const cancelRequest = () => {
            if (pendingApproval !== request) return;
            output.write('Reflection fill cancelled; no further input.\n');
            finish(false);
        };
        unregisterCancel = typeof onCancel === 'function' ? onCancel(cancelRequest) : null;
        output.write(`Reflection text required for ${approval.key}. Read the visible question and enter your own single-line response (1-2000 characters). Nothing is typed until you confirm. stop or quit cancels.\n`);
    });
    const recorder = require('../lib/assessment-diagnostics').pageRecorder();
    controls = recorder.attach(await launch({ onBrowserClosed, onBrowserDisconnected: browserGone, reflectionTextProvider: requestReflectionText, accuracy, selectPage: recorder.selectPage }));
    terminal = readline.createInterface({ input, output, terminal: Boolean(input.isTTY && output.isTTY) });
    output.write('Commands: start, stop, status, mode auto, mode semi, accuracy [on|off], delay, delay on, delay off, reports [on|off], refresh, inspect-self-mark, inspect-dash, inspect-components, inspect-assessment, watch-assessment, quit\n');
    const print = () => output.write(JSON.stringify(controls.status()) + '\n');
    require('../lib/assessment-diagnostics').armWatchFromEnv(controls, process.env, output);
    const onSignal = () => { quit().catch(error => output.write(diagnostic(error, 'Shutdown') + '\n')); };
    terminal.on('SIGINT', onSignal);
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);
    process.on('SIGHUP', onSignal);
    print();
    try {
        const handleApprovalLine = (line, command) => handleApproval(pendingApproval, line, command, { output, quit, print });
        const inspectCommand = (label, inspect) => async () => output.write(label + ' ' + JSON.stringify(await inspect()) + '\n');
        const simpleCommands = {
            start: () => controls.start(),
            stop: () => controls.stop(),
            refresh: () => controls.refresh(),
            'inspect-self-mark': inspectCommand('EP_SELF_MARK_INSPECT', () => controls.inspect()),
            'inspect-dash': inspectCommand('EP_DASH_INSPECT', () => controls.inspectDash()),
            'inspect-components': inspectCommand('EP_COMPONENTS_INSPECT', () => controls.inspectComponents()),
            'inspect-assessment': inspectCommand('EP_ASSESSMENT_INSPECT', () => controls.inspectAssessment()),
        };
        const accuracyCommand = async command => {
            const arg = command === 'accuracy' ? '' : command.slice('accuracy '.length);
            if (typeof controls.setAccuracy === 'function') {
                // Show setAccuracy's own validation message (e.g. "Accuracy must be
                // 0-100.") rather than the generic command-failure fallback.
                try { await controls.setAccuracy(arg); }
                catch (e) { output.write(String(e?.message ? e.message : e) + '\n'); return 'continue'; }
            }
            else output.write('Accuracy control unavailable in this session.\n');
        };
        const knobCommand = (key, sliceAt, done) => command => {
            const result = controls[key](command.length === key.length ? undefined : command.slice(sliceAt).trim());
            output.write((result.error ? result.error : done(result)) + '\n');
        };
        const delayCommand = knobCommand('delay', 6, pacing => 'Answer pacing: ' + pacing.delay);
        const reportsCommand = knobCommand('reports', 8, reports => 'Support reports: ' + reports.reports);
        const dispatch = async command => {
            if (Object.hasOwn(simpleCommands, command)) { await simpleCommands[command](); return; }
            if (command === 'status' || command === '') { /* print below */ return; }
            if (command === 'mode auto' || command === 'mode semi') { await controls.mode(command.slice(5)); return; }
            if (command === 'accuracy' || command.startsWith('accuracy ')) return accuracyCommand(command);
            if (command === 'delay' || command.startsWith('delay ')) { delayCommand(command); return; }
            if (command === 'reports' || command.startsWith('reports ')) { reportsCommand(command); return; }
            if (command === 'watch-assessment' || command.startsWith('watch-assessment ')) {
                return require('../lib/assessment-diagnostics').runWatchCommand(controls, command.slice(16), output) ? undefined : 'continue';
            }
            if (command === 'quit' || command === 'exit') { await quit(); print(); return 'break'; }
            output.write('Unknown command. Use start, stop, status, mode auto, mode semi, accuracy [on|off], delay, delay on, delay off, reports [on|off], refresh, inspect-self-mark, inspect-dash, inspect-components, inspect-assessment, watch-assessment or quit.\n');
            return 'continue';
        };
        const INSPECT_COMMANDS = new Set(['inspect-self-mark', 'inspect-dash', 'inspect-components', 'inspect-assessment']);
        // Returns 'break' when the session should stop reading input.
        const processLine = async line => {
            const command = line.trim();
            if (pendingApproval) {
                const handled = await handleApprovalLine(line, command);
                if (handled) return handled;
            }
            try {
                const action = await dispatch(command);
                if (action === 'break' || action === 'continue') return action;
                print();
            } catch {
                output.write(INSPECT_COMMANDS.has(command)
                    ? 'Inspection unavailable. Stop answering and wait for pending controls before read-only inspection.\n'
                    : 'Command failed. Stop the run before mode or word-list changes; inspect the browser if a control failed.\n');
            }
            return undefined;
        };
        for await (const line of terminal) {
            if (await processLine(line) === 'break') break;
        }
    } finally {
        try { await quit(); } finally {
            process.removeListener('SIGINT', onSignal);
            process.removeListener('SIGTERM', onSignal);
            process.removeListener('SIGHUP', onSignal);
        }
    }
}
async function credentialCommand(command, { store, prompt = promptCredentials, output = process.stdout } = {}) {
    store ||= require('../lib/credential-store').createCredentialStore();
    if (command === '--check-credentials') {
        const record = await store.read();
        output.write(record ? 'Saved login is available and its record is valid.\n' : 'No saved login was found.\n');
        return;
    }
    if (command === '--forget-credentials') {
        const removed = await store.remove();
        output.write(removed ? 'Saved login removed from the OS credential store.\n' : 'No saved login was found.\n');
        return;
    }
    const replacing = command === '--save-credentials';
    output.write('Save a login in your OS credential store; nothing is saved in this folder.\n');
    if (replacing) output.write('A login that is already saved is replaced only after you enter a new one.\n');
    // Setup has no browser signal owner. Restore raw input even on SIGTERM.
    const interrupted = signal => {
        if (process.stdin.isTTY && process.stdin.isRaw) process.stdin.setRawMode(false);
        process.exit({ SIGINT: 130, SIGHUP: 129 }[signal] ?? 143);
    };
    const onInt = () => interrupted('SIGINT'), onTerm = () => interrupted('SIGTERM'), onHup = () => interrupted('SIGHUP');
    let record;
    process.on('SIGINT', onInt); process.on('SIGTERM', onTerm); process.on('SIGHUP', onHup);
    try { record = await prompt(undefined, { setup: true }); } finally {
        process.removeListener('SIGINT', onInt); process.removeListener('SIGTERM', onTerm); process.removeListener('SIGHUP', onHup);
    }
    if (!record) { output.write((replacing ? 'Cancelled' : 'Setup cancelled') + '; no login saved.\n'); return; }
    await store.save(record);
    output.write('Login saved in the OS credential store. Run the CLI to sign in.\n');
}
module.exports = { runCli, credentialCommand };
if (require.main === module) {
    const {parseCommand,helpText}=require('../lib/cli-command');
    const parsed=parseCommand(process.argv.slice(2));
    if(parsed.error){console.error(parsed.error);process.exitCode=1;}
    else if(parsed.command==='help')console.log(helpText());
    else if(parsed.command==='version')console.log(require('../package.json').version);
    else if(parsed.command==='accuracy-status'){
        try { console.log(require('../lib/cli-command').accuracyStatusText(process.env)); }
        catch (error) { console.error(String(error?.message ? error.message : error)); process.exitCode=1; }
    }
    else if(['setup','save-credentials','check-credentials','forget-credentials'].includes(parsed.command)){
        (async()=>{
            if(parsed.command==='setup'){
                if(parsed.browserOnly){
                    // Install-time variant: the OS installer presented the
                    // notice, so consent is implied and no login prompt runs.
                    console.log(require('../packaging/download-browser').downloadNotice());
                    await require('../packaging/download-browser').ensureBrowser({consent:async()=>true});
                    console.log('Browser ready. Save a login from the app, or run: educationperfected setup');
                    return;
                }
                await require('../packaging/download-browser').ensureBrowser();
                console.log('Browser ready. Saving a login is optional; leave email empty to skip.');
            }
            await credentialCommand('--'+parsed.command);
        })().catch(()=>{console.error('Setup/credential command failed; no plaintext fallback.');process.exitCode=1;});
    }else if(parsed.command==='run')runCli({accuracy: parsed.accuracy || {}}).catch(error=>{console.error(diagnostic(error,'EducationPerfected CLI'));process.exitCode=1;});
    else {console.error('This command is available in the packaged app only.');process.exitCode=1;}
}
