// Offline fixture test for scripts/version-bump.js: file edits only, no GitHub API.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {bumpFiles}=require('./version-bump.js');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'ep-version-bump-'));
fs.mkdirSync(path.join(root,'npm/educationperfected'),{recursive:true});
fs.mkdirSync(path.join(root,'installer'),{recursive:true});
fs.mkdirSync(path.join(root,'release'),{recursive:true});
fs.mkdirSync(path.join(root,'scripts'),{recursive:true});
fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({name:'educationperfected',version:'2026.12.7'},null,2)+'\n');
fs.writeFileSync(path.join(root,'package-lock.json'),JSON.stringify({name:'educationperfected',version:'2026.12.7',lockfileVersion:3,packages:{'':{name:'educationperfected',version:'2026.12.7'}}},null,2)+'\n');
fs.writeFileSync(path.join(root,'npm/educationperfected/package.json'),JSON.stringify({name:'educationperfected',version:'2026.12.7'},null,2)+'\n');
fs.writeFileSync(path.join(root,'index.js'),'// V2026 (package version 2026.12.7)\n');
fs.writeFileSync(path.join(root,'installer/install.ps1'),'# Usage: powershell -File install.ps1 [-Version 2026.12.7]   (default: latest release)\n');
fs.writeFileSync(path.join(root,'release/downloadable-beta-policy.md'),'This policy covers stable version `2026.12.7`, without a prerelease suffix.\n');
fs.writeFileSync(path.join(root,'scripts/beta-candidate-test.js'),"assert.equal(stableVersion,'2026.12.7');\n");
fs.writeFileSync(path.join(root,'CHANGELOG.md'),'# Changelog\n\n## v2026.12.7\n\n- Old entry.\n');

const {changed,old}=bumpFiles(root,'2026.12.10','v2026.12.7','o/r');
assert.equal(old,'2026.12.7');
const byName=(a,b)=>a.localeCompare(b);
assert.deepEqual([...changed].sort(byName),['CHANGELOG.md','index.js','installer/install.ps1','npm/educationperfected/package.json','package-lock.json','package.json','release/downloadable-beta-policy.md','scripts/beta-candidate-test.js'].sort(byName),'every versioned file is bumped together');
for(const rel of changed){
  const text=fs.readFileSync(path.join(root,rel),'utf8');
  assert.ok(text.includes('2026.12.10'),rel);
  // CHANGELOG.md keeps the old version in the compare link and past entries.
  if(rel!=='CHANGELOG.md')assert.ok(!text.includes('2026.12.7'),rel+' still references the old version');
}
assert.equal(JSON.parse(fs.readFileSync(path.join(root,'package-lock.json'),'utf8')).packages[''].version,'2026.12.10','lockfile packages[""] tracks the version');
const log=fs.readFileSync(path.join(root,'CHANGELOG.md'),'utf8');
assert.ok(log.startsWith('# Changelog\n\n## v2026.12.10\n\nFull PR list: [v2026.12.7...v2026.12.10](https://github.com/o/r/compare/v2026.12.7...v2026.12.10).'),'changelog entry is prepended with the compare link');
assert.ok(log.includes('## v2026.12.7\n\n- Old entry.'),'existing changelog entries are preserved');

const again=bumpFiles(root,'2026.12.10','v2026.12.10','o/r');
assert.deepEqual(again.changed,[],'a matching version is a no-op');

// A versioned file missing the old version fails loudly instead of shipping a half-bump.
fs.writeFileSync(path.join(root,'index.js'),'// V2026\n');
fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({name:'educationperfected',version:'2026.12.7'},null,2)+'\n');
assert.throws(()=>bumpFiles(root,'2026.12.11','v2026.12.10','o/r'),/index\.js/);
fs.rmSync(root,{recursive:true,force:true});
console.log('Version bump: every versioned file and the CHANGELOG entry update together, a matching version is a no-op, and drift fails loudly.');
