// Fixed repository workflow source only; no YAML execution or external actions.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../.github/workflows/release.yml'),'utf8');
for(const required of [
 'name: Release','workflow_dispatch:','tag:','types: [published]','contents: write','actions: read',
 // Least privilege: nothing at top level; contents: write only where drafts or assets demand it.
 'permissions: {}',
 'releases?per_page=100','--paginate','select(.tag_name == $t)','.draft','.assets | length','GITHUB_REF_NAME','Not Found',
 // Dispatch creates the tag and the empty draft release; neither is saved by hand.
 'gh api "$gitapi/refs" -f ref="refs/tags/$TAG" -f sha="$sha"','refusing to move it',
 '-f tag_name="$TAG" -f target_commitish="$reltarget" -f name="$TAG" -F body=@notes.md -F draft=true','releases/generate-notes','Created draft release',
 'release-bundle-v',
 'sha256sum -c SHA256SUMS','20 payloads + SHA256SUMS','%{redirect_url}',
 'gh release upload "$TAG" -R "$GITHUB_REPOSITORY" -- *','the publish job publishes it next',
 'already has $assets assets; remove them manually to re-attach',
 'gained $assets assets since the run started; refusing to attach','leaving it untouched',
 // The release's own commit drives the build; a branch target is resolved once, never followed.
 'main moving later','does not retarget this run','ref: ${{ needs.plan.outputs.sha }}',
 'package.json at $sha is version','GITHUB_SHA="$RESOLVED_SHA"',
 // Build path: five validated native candidates, byte-identical assembly.
 'build-downloadable','downloadable-candidate-','persist-credentials: false',
 'byte-identical','20 payload files','THIRD-PARTY-NOTICES-$target.zip',
 'educationperfected-windows-x64-setup.exe','retention-days: 90','if-no-files-found: error',
 // The Windows installer embeds the desktop app payload.
 '/DAppPayload=$payload',"Join-Path $out 'app-payload'",
 'attach=true','label=$version-validation.1','draft=$draft',
 // Publishing is the default: a publish job flips the release live only after
 // the attach job verified every file, refuses a release that is missing any
 // of the 21 verified files, and leaves an already published one as it is.
 'publish:','-F draft=false','expected the 21 verified files','already published with $assets assets',
 'Expected 21 assets on $TAG after the upload',
 // npm publication: last job, live releases only, byte-verified tarball,
 // double-publish safe, explicit credentials, recoverable on failure.
 'npm-publish:','id-token: write','NPM_TOKEN','--provenance','--access public',
 'needs: [plan, bundle, attach, publish]',
 'gh release download "$TAG" -R "$GITHUB_REPOSITORY"','already on the registry; skipping publish',
 'Re-run failed jobs','--ignore-scripts npm@12.2.2','vars.NPM_TRUSTED_PUBLISHING',
])assert.ok(source.includes(required),required);
const dispatch=source.split('workflow_dispatch:')[1].split('\n  release:')[0];
assert.ok(!dispatch.split('\n').some(line=>line.trimStart().startsWith('target:')),'dispatch has no target input');
assert.ok(!source.includes('inputs.target'),'dispatch target always comes from the selected branch');
assert.ok(source.includes('sha=$GITHUB_SHA'),'dispatch resolves the selected branch commit once at run start');
assert.ok(source.includes('reltarget=$GITHUB_REF_NAME'),'draft release retains the selected branch name');
assert.ok(!source.includes('not a draft; refusing'),'a zero-asset published release is accepted for recovery');
assert.ok(!source.includes('Save an EMPTY draft release'),'dispatch creates the tag and the empty draft release; no manual draft step');
assert.ok(!source.includes('release/release-notes-'),'release notes are GitHub-generated; no hand-written notes file is bundled');
assert.ok(!source.includes('releases/tags/$TAG'),'the by-tag endpoint 404s on draft releases, the primary path; resolve via the releases list');
assert.ok(!source.includes('releases/tags/'),'no release-by-tag lookups anywhere: drafts are invisible to that endpoint');
for(const line of source.split('\n'))if(/gh release (upload|download|view) /.test(line))assert.ok(line.split(/\|\||\||&&|;/)[0].includes('-R "$GITHUB_REPOSITORY"'),'jobs without a checkout must pass -R "$GITHUB_REPOSITORY" on the gh release command itself: '+line);
assert.ok(!source.includes('--clobber'),'never replaces assets');
assert.doesNotMatch(source,/pull_request_target|git push|gh release create|gh release edit|gh release publish|gh release delete|types: \[created|softprops|ncipollo/);
for(const line of source.split('\n'))if(line.includes('uses:'))assert.match(line,/\/[a-z0-9-]+@[a-f0-9]{40}(?:\s|$)/,'pinned action: '+line);
const isccStep=source.split('      - name: Build the per-user Windows installer')[1].split('      - name:')[0];
for(const define of ['/DAppVersion=$version','/DSourceExe=$src','/DAppPayload=$payload','/DOutputDir=$out'])assert.ok(isccStep.includes(define),'the Release ISCC invocation passes every define installer/windows-setup.iss requires: '+define);
for(const derivation of ['$root = (Get-Location).Path',String.raw`Join-Path $root 'installer\windows-setup.iss'`,"$out = Join-Path $root","$src = Join-Path $out","$payload = Join-Path $out"])assert.ok(isccStep.includes(derivation),'ISCC paths derive from the checkout root, never repo-relative: '+derivation);
assert.doesNotMatch(isccStep,/\/D(SourceExe|AppPayload)=build\\/,'no repo-root-relative /D paths');
assert.ok(source.indexOf('node scripts/beta-candidate.js build-downloadable')<source.indexOf('- name: Build the per-user Windows installer'),'the candidate build lays down app-payload before the installer compiles against it');
assert.ok(source.indexOf('gh release upload "$TAG" -R "$GITHUB_REPOSITORY" -- *')<source.indexOf('-F draft=false'),'the release is published only after its files are attached');
assert.ok(source.indexOf('-F draft=false')<source.indexOf('  npm-publish:'),'npm publication follows the release going live');
assert.ok(require('../package.json').scripts['test:phase3'].includes('release-workflow-policy-test.js'),'wired into test:phase3');
console.log('Release workflow: one button resolves the release commit, creates the tag and the release with GitHub-generated notes when missing, builds and validates from that commit, attaches only to zero-asset releases, refuses any release that has assets, and publishes the release once its files are attached; never moves a tag. npm-publish then puts the byte-verified tarball on the registry once the release is live, skipping versions already published.');
