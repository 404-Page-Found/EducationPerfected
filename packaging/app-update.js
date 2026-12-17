// In-app update for the installed desktop app. The app downloads the SAME OS
// installer the release publishes (setup exe / pkg / deb / rpm), verifies it
// against the release's SHA256SUMS - the integrity model of packaging/update.js,
// whose selection and verification helpers this reuses - then hands the update
// to that installer and closes. The installer upgrades the app and the CLI
// together under each OS's own privilege model (per-user on Windows, the OS
// installer or package manager elsewhere), so the app never swaps files in
// place against root-owned install locations, which is why the CLI's own
// update command refuses those methods.
// Never tags, uploads or publishes anything; release publication stays a
// separate owner-approved act.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const update = require('./update');
const { shellQuote } = require('./app-maintenance');
const { resolvePowerShell, psLiteral } = require('./uninstall-windows');

// The installer asset each install method updates through. The Windows setup
// exe and the macOS .pkg are per-arch fixed names; the Linux package names
// embed the release version (they come from build-packages.sh).
function installerAssetName({ method, arch = process.arch, version } = {}) {
    if (method === 'setup-exe') return 'educationperfected-windows-x64-setup.exe';
    if (method === 'pkg') return pkgAssetName(arch);
    if (method === 'deb' || method === 'rpm') return linuxPackageAssetName(method, arch, version);
    throw new Error('This install method has no OS installer to update through: ' + method);
}

function pkgAssetName(arch) {
    if (arch !== 'arm64' && arch !== 'x64') throw new Error('Unsupported update architecture ' + arch);
    return 'educationperfected-macos-' + arch + '.pkg';
}

function linuxPackageAssetName(method, arch, version) {
    if (!version) throw new Error('The ' + method + ' asset name needs the release version');
    const names = {
        deb: { x64: `educationperfected_${version}_amd64.deb`, arm64: `educationperfected_${version}_arm64.deb` },
        rpm: { x64: `educationperfected-${version}-1.x86_64.rpm`, arm64: `educationperfected-${version}-1.aarch64.rpm` },
    };
    const name = names[method][arch];
    if (!name) throw new Error('Unsupported update architecture ' + arch);
    return name;
}

// Pick the newest stable release strictly newer than currentVersion and plan
// the installer download from it. Mirrors update.selectUpdatePlan, with the
// installer asset chosen by install method instead of the raw CLI binary.
function planAppUpdate({ method, arch = process.arch, currentVersion, releases, repair = false }) {
    const current = update.parseStableVersion(currentVersion);
    if (!current) throw new Error('Unrecognized current version ' + currentVersion);
    const best = update.latestStableRelease(releases);
    if (!best) return { newer: false, latest: null };
    const comparison = update.compareVersions(best.parsed, current);
    // A CLI-only upgrade can leave the version current but the desktop absent.
    // Allow reinstalling that exact version, never downgrading to an older one.
    if (comparison < 0 || (comparison === 0 && !repair)) return { newer: false, latest: best.parsed.version };
    const tag = best.release.tag_name;
    const name = installerAssetName({ method, arch, version: best.parsed.version });
    const assets = Array.isArray(best.release.assets) ? best.release.assets : [];
    const find = assetName => assets.find(asset => asset && asset.name === assetName && typeof asset.browser_download_url === 'string');
    const asset = find(name), sums = find(update.SUMS_NAME);
    if (!asset) throw new Error('Release ' + tag + ' has no asset ' + name + ' for this install method');
    if (!sums) throw new Error('Release ' + tag + ' has no ' + update.SUMS_NAME);
    return {
        newer: true,
        version: best.parsed.version,
        tag,
        asset: { name, url: update.checkAssetUrl(asset.browser_download_url, tag, name), size: Number.isInteger(asset.size) && asset.size >= 0 ? asset.size : null },
        sums: { name: update.SUMS_NAME, url: update.checkAssetUrl(sums.browser_download_url, tag, update.SUMS_NAME) },
    };
}

const RELEASE_HEADERS = { 'User-Agent': 'educationperfected-update', 'Accept': 'application/vnd.github+json' };

async function fetchAppUpdatePlan({ method, arch = process.arch, currentVersion, fetchImpl = globalThis.fetch } = {}) {
    if (typeof fetchImpl !== 'function') throw new Error('Network fetch unavailable in this Node runtime');
    const response = await fetchImpl(update.RELEASES_API, { headers: RELEASE_HEADERS, signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error('Release check failed (HTTP ' + response.status + ')');
    return planAppUpdate({ method, arch, currentVersion, releases: await response.json() });
}

// Windows installer helper: the running app cannot be replaced, so a
// background helper waits for the app process to exit, runs the verified
// installer silently, records a one-line receipt the next app launch reports,
// then removes the staging directory and itself. The launch mirrors the
// uninstall handoff proven on a real install (#317/#319): a plain Node child
// is not reliably independent of an exiting parent on Windows - the app
// quits for the handoff, the helper never runs a line and no receipt is ever
// written (the reported "the app closes, then nothing") - so a short-lived
// PowerShell launcher starts the real helper through Start-Process, and the
// helper's readiness acknowledgement must arrive before the caller reports
// the handoff and quits.
function windowsInstallerHelperScript({ installer, staging, receipt, version, pid, lock, installDir }) {
    if (!Number.isInteger(pid) || pid <= 0) throw new Error('The installer helper needs the app process id');
    return [
        '$ErrorActionPreference = \'Continue\'',
        '$pkg = ' + psLiteral(installer),
        '$receipt = ' + psLiteral(receipt),
        '$staging = ' + psLiteral(staging),
        'function Receipt($m) { Set-Content -LiteralPath $receipt -Value $m }',
        'function Cleanup() {',
        ...(lock ? ['    Remove-Item -LiteralPath ' + psLiteral(lock) + ' -Force -ErrorAction SilentlyContinue'] : []),
        '    Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue',
        '    Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue',
        '}',
        'if (Get-Process -Id ' + pid + ' -ErrorAction SilentlyContinue) {',
        '    try { Wait-Process -Id ' + pid + ' -Timeout 300 -ErrorAction Stop } catch {',
        '        if (Get-Process -Id ' + pid + ' -ErrorAction SilentlyContinue) { Receipt \'failed app-still-running\'; Cleanup; exit 1 }',
        '    }',
        '}',
        ...(installDir ? [
            // The installer refuses unattended runs without this record; the receipt says why in the app.
            'if (-not (Test-Path -LiteralPath ' + psLiteral(path.join(installDir, 'disclaimer-accepted.txt')) + ')) { Receipt \'failed disclaimer-not-accepted: run the installer once without /SILENT to accept the disclaimer, then update again\'; Cleanup; exit 1 }',
        ] : []),
        // The process handle can outlive the files: give the OS a moment to
        // release the install directory before the installer replaces it.
        'Start-Sleep -Seconds 2',
        'try {',
        '    $p = Start-Process -FilePath $pkg -ArgumentList \'/SILENT\',\'/SUPPRESSMSGBOXES\',\'/NORESTART\' -Wait -PassThru -ErrorAction Stop',
        '    if ($p.ExitCode -eq 0) { Receipt ' + psLiteral('ok ' + version) + ' } else { Receipt \'failed installer-exit-error\' }',
        '} catch { Receipt \'failed installer-exit-error\' }',
        'Cleanup',
        '',
    ].join('\r\n');
}

// stdio is ignored, so spawn success or failure surfaces only through the
// 'spawn'/'error' events. Confirming the launcher actually started before the
// caller reports a handoff (and quits) is what turns a silent no-op into a
// shown error.
function awaitInstallerSpawn(child) {
    if (!child || typeof child.once !== 'function') return Promise.resolve();
    return new Promise((resolve, reject) => {
        const cleanup = () => { clearTimeout(timer); child.removeListener('spawn', onSpawn); child.removeListener('error', onError); };
        const onSpawn = () => { cleanup(); resolve(); };
        const onError = error => {
            cleanup();
            reject(new Error('Could not start the installer helper (' + error.message + '). Nothing was changed.'));
        };
        const timer = setTimeout(() => { cleanup(); resolve(); }, 10000);
        if (typeof timer.unref === 'function') timer.unref();
        child.once('spawn', onSpawn);
        child.once('error', onError);
    });
}

async function waitForInstallerReady(ready, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    while (!fs.existsSync(ready)) {
        if (Date.now() >= deadline) throw new Error('The installer helper did not become ready in time. It may still start after this app closes; if it does not, no files were changed.');
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    fs.unlinkSync(ready);
}

async function startWindowsInstallerHelper({ installer, staging, receipt, version, pid, lock, installDir, env = process.env, spawnDetached, waitReady = waitForInstallerReady }) {
    const helper = staging + '.ps1';
    const ready = helper + '.ready';
    // The BOM matters: Windows PowerShell 5.1 reads a BOM-less .ps1 as ANSI,
    // which mangles non-ASCII characters in install paths.
    // The acknowledgement is written by the actual independent helper, not
    // the short-lived launcher. Keep the app alive until it arrives.
    fs.writeFileSync(helper, '\uFEFF' + 'Set-Content -LiteralPath ' + psLiteral(ready) + " -Value 'ready' -ErrorAction Stop\r\n" + windowsInstallerHelperScript({ installer, staging, receipt, version, pid, lock, installDir }), { mode: 0o700 });
    const powershell = resolvePowerShell(env);
    // Start-Process creates the independent hidden window that a plain Node
    // child lacks. Do not use Node's detached console flag, which fails to
    // run PowerShell on the native lane. EncodedCommand avoids shell/path
    // parsing.
    const argumentsText = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + helper + '"';
    const launch = 'Start-Process -FilePath ' + psLiteral(powershell) + ' -ArgumentList ' + psLiteral(argumentsText) + ' -WindowStyle Hidden -WorkingDirectory ' + psLiteral(path.dirname(staging)) + ' -ErrorAction Stop';
    const encoded = Buffer.from(launch, 'utf16le').toString('base64');
    const child = spawnDetached(powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded]);
    await awaitInstallerSpawn(child);
    await waitReady(ready);
    return helper;
}

// macOS: open the verified .pkg in the OS Installer (it elevates itself and
// installs over /Applications/EducationPerfected.app and /usr/local/bin), and
// remove the staging directory once the Installer window closes.
function macosInstallerCommand({ installer, staging }) {
    return { command: 'sh', args: ['-c', 'open -W "$1"; rm -rf "$2"', 'sh', installer, staging] };
}

// Linux: the package manager replaces the root-owned payload, so the command
// runs through pkexec (the desktop's elevation prompt) when it exists.
function linuxInstallCommand({ method, file }) {
    if (method === 'deb') return ['dpkg', '-i', file];
    if (method === 'rpm') return ['rpm', '-U', file];
    throw new Error('This install method has no Linux package to update through: ' + method);
}

// The install itself runs through spawnSync: the window is
// already in its terminal "installing / closing" state while the desktop's
// password prompt or package manager runs, and the app closes right after a
// successful install.
function detectPkexec(spawnSync) {
    try {
        const result = spawnSync('pkexec', ['--help'], { stdio: 'ignore' });
        return !result.error;
    } catch { return false; }
}

// Download the planned installer, verify it against the release SHA256SUMS
// BEFORE anything is handed off, then start the per-OS handoff. The result
// tells the caller whether the app must close (quitRequired) and, on Linux
// without pkexec, the exact manual command to show.
async function applyAppUpdate(plan, {
    method,
    platform = process.platform,
    arch = process.arch,
    pid = process.pid,
    stagingParent = os.tmpdir(),
    receipt,
    lock,
    installDir,
    fetchImpl = globalThis.fetch,
    env = process.env,
    spawnDetached = (command, args) => require('./windows-helper-spawn').spawnBackgroundHelper(command, args),
    spawnSync = require('node:child_process').spawnSync,
    hasPkexec,
    beforeHandoff = async () => {},
    waitReady,
    write = () => {},
} = {}) {
    const staging = fs.mkdtempSync(path.join(stagingParent, '.educationperfected-app-update-'));
    fs.chmodSync(staging, 0o700);
    let helperOwned = false, keepStaging = false;
    try {
        const staged = await update.stageVerifiedAsset(plan, staging, fetchImpl, RELEASE_HEADERS, write);
        // Linux without desktop elevation never touches the installed files,
        // so the browser session stays open and the window keeps showing the
        // outcome; every real handoff closes the session first.
        if (platform === 'linux' && !(typeof hasPkexec === 'function' ? hasPkexec() : detectPkexec(spawnSync))) {
            const command = linuxInstallCommand({ method, file: staged });
            const manual = 'sudo ' + command.map(shellQuote).join(' ');
            keepStaging = true; // the verified package stays for the manual command
            write('Administrator rights are needed and no desktop elevation tool (pkexec) was found. The verified package is kept at ' + staged + '. Run: ' + manual + ' - then relaunch the app.');
            return { status: 'manual', quitRequired: false, manual, file: staged };
        }
        await beforeHandoff();
        if (platform === 'win32') {
            const outcome = await handoffWindowsInstaller({ staged, staging, receipt, version: plan.version, pid, lock, installDir, env, spawnDetached, waitReady, write });
            helperOwned = true; // staging and the helper script belong to the helper now
            return outcome;
        }
        if (platform === 'darwin') {
            const outcome = handoffMacosInstaller({ staged, staging, version: plan.version, spawnDetached, write });
            helperOwned = true; // the shell removes staging when the Installer closes
            return outcome;
        }
        if (platform === 'linux') {
            const { outcome, keepPackage } = handoffLinuxElevated({ method, staged, version: plan.version, spawnSync, write });
            keepStaging = keepPackage;
            return outcome;
        }
        throw new Error('Unsupported update platform ' + platform + '-' + arch);
    } finally {
        if (!helperOwned && !keepStaging) {
            fs.rmSync(staging, { recursive: true, force: true });
            for (const suffix of ['.cmd', '.ps1', '.cmd.ready', '.ps1.ready']) fs.rmSync(staging + suffix, { force: true });
        }
    }
}

// Windows handoff: an acknowledged independent helper runs the verified
// installer once the app process exits. The caller marks staging helper-owned
// on success; a helper that cannot start or never acknowledges throws here,
// before the app closes, so the failure is shown instead of silent.
async function handoffWindowsInstaller({ staged, staging, receipt, version, pid, lock, installDir, env, spawnDetached, waitReady, write }) {
    if (!receipt) throw new Error('The Windows installer helper needs a receipt path');
    await startWindowsInstallerHelper({ installer: staged, staging, receipt, version, pid, lock, installDir, env, spawnDetached, waitReady });
    // The helper is acknowledged running; mark the handoff in the receipt so
    // a helper that dies before its final receipt still leaves a trace on the
    // next launch (the helper overwrites this with the real outcome). Never
    // fail an acknowledged handoff over the marker.
    try { fs.writeFileSync(receipt, 'installer-started ' + version + '\n', { mode: 0o600 }); } catch { /* the helper's own receipt still follows a real install */ }
    write('The verified installer starts when the app closes and upgrades the app and the CLI together.');
    return { status: 'installer-started', quitRequired: true, version };
}

// macOS handoff: open the verified package in the Installer; its shell
// cleanup removes staging when the Installer closes.
function handoffMacosInstaller({ staged, staging, version, spawnDetached, write }) {
    const handoff = macosInstallerCommand({ installer: staged, staging });
    spawnDetached(handoff.command, handoff.args);
    write('The verified installer package opens in the macOS Installer and upgrades the app and the CLI together.');
    return { status: 'installer-opened', quitRequired: true, version };
}

// Elevated Linux install through pkexec. keepPackage tells the caller to
// leave staging in place for a manual retry after a dismissed/failed prompt.
function handoffLinuxElevated({ method, staged, version, spawnSync, write }) {
    const command = linuxInstallCommand({ method, file: staged });
    const manual = 'sudo ' + command.map(shellQuote).join(' ');
    write('Installing the verified package; the desktop asks for your password.');
    const result = spawnSync('pkexec', command, { stdio: 'ignore' });
    if (result.error || result.status !== 0) {
        // pkexec 126/127: the authentication was dismissed or failed, so the
        // package manager never ran. Any other failure came FROM the package
        // manager, which may have partly installed the update.
        const cancelled = !result.error && (result.status === 126 || result.status === 127);
        write(cancelled
            ? 'The password prompt was dismissed; nothing changed. The verified package is kept at ' + staged + '. Run it by hand: ' + manual
            : 'The package manager reported a failure; the update may be partly installed. The verified package is kept at ' + staged + ' - inspect it with your package manager or run it by hand: ' + manual);
        return { outcome: { status: 'failed', quitRequired: false, manual, file: staged }, keepPackage: true };
    }
    write('Updated to ' + version + '. The app closes now; relaunch it from your applications menu.');
    return { outcome: { status: 'updated', quitRequired: true, version }, keepPackage: false };
}

module.exports = { installerAssetName, planAppUpdate, fetchAppUpdatePlan, applyAppUpdate, windowsInstallerHelperScript, startWindowsInstallerHelper, awaitInstallerSpawn, waitForInstallerReady, macosInstallerCommand, linuxInstallCommand, detectPkexec, RELEASE_HEADERS };
