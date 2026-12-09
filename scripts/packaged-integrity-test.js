const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const {spawnSync, spawn} = require('node:child_process');
const assert = require('node:assert/strict');
const { boundedClose, stopChild } = require('./packaged-test-cleanup');
// Byte offsets of every occurrence of prefix in the file, scanned in chunks.
async function findPrefixOffsets(file,prefix) {
 const matches=[];let carry=Buffer.alloc(0),position=0;
 for await(const chunk of fs.createReadStream(file,{highWaterMark:65536})) {
  const bytes=Buffer.concat([carry,chunk]);let found=bytes.indexOf(prefix);
  while(found!==-1){matches.push(position-carry.length+found);found=bytes.indexOf(prefix,found+1);}
  position+=chunk.length;carry=bytes.subarray(Math.max(0,bytes.length-prefix.length+1));
 }
 return matches;
}
// Fills prefix from the start of the archive and returns the archive size.
function readArchivePrefix(archive,prefix) {
 const archiveFd=fs.openSync(archive,'r');
 try {const size=fs.fstatSync(archiveFd).size;assert.equal(fs.readSync(archiveFd,prefix,0,prefix.length,0),prefix.length);return size;}
 finally {fs.closeSync(archiveFd);}
}
function flipByteAt(file,corruptionOffset) {
 const fd=fs.openSync(file,'r+'),byte=Buffer.alloc(1);
 try {assert.equal(fs.readSync(fd,byte,0,1,corruptionOffset),1);byte[0]^=1;fs.writeSync(fd,byte,0,1,corruptionOffset);}
 finally {fs.closeSync(fd);}
}
const extractionReady=extract=>fs.readdirSync(extract).some(name=>name.startsWith('educationperfected-') && fs.existsSync(path.join(extract,name,'keyring.node')));
async function waitForExtractionCheckpoint(child,extract) {
 const deadline=Date.now()+5000;
 while(!extractionReady(extract)) {
  if(child.exitCode!==null || child.signalCode!==null)throw new Error('Extraction child exited before checkpoint: '+child.exitCode+'/'+child.signalCode);
  if(Date.now()>deadline)throw new Error('Extraction checkpoint timed out');
  await new Promise(resolve=>setTimeout(resolve,1));
 }
}
(async () => {
 if(process.argv.length>2)throw new Error('No executable override arguments accepted');
 const windows = process.platform === 'win32' && process.arch === 'x64';
 if (!(process.platform === 'linux' && ['x64','arm64'].includes(process.arch)) && !windows) throw new Error('No native integrity target for this platform');
 const build=path.resolve(__dirname,windows?'../build/windows-x64':'../build/linux-'+process.arch);
 const executable=path.join(build,windows?'educationperfected.exe':'educationperfected');
 let child,closed;
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ep-package-integrity-'));
 try {
  const copy=path.join(root,windows?'corrupt.exe':'corrupt'), extract=path.join(root,'temp'); fs.mkdirSync(extract);
  fs.copyFileSync(executable,copy);fs.chmodSync(copy,0o700);
  // Find the generated archive inside the SEA asset, never by an EOF offset.
  const archive=path.join(build,'browser.tar.gz');
  const prefix=Buffer.alloc(64),archiveSize=readArchivePrefix(archive,prefix);
  const matches=await findPrefixOffsets(copy,prefix);
  assert.equal(matches.length,1,'Expected one exact browser archive asset prefix');
  const payloadOffset=matches[0];assert.ok(payloadOffset+archiveSize<=fs.statSync(copy).size);
  const hash=require('node:crypto').createHash('sha256');
  for await(const chunk of fs.createReadStream(copy,{start:payloadOffset,end:payloadOffset+archiveSize-1}))hash.update(chunk);
  const manifest=JSON.parse(fs.readFileSync(path.join(build,'manifest.json'),'utf8'));
  assert.equal(hash.digest('hex'),manifest.sha256,'Corruption fixture must target the original browser asset');
  flipByteAt(copy,payloadOffset+archiveSize-1);
  const env={...process.env,TMPDIR:extract};
  if(windows){env.TEMP=extract;env.TMP=extract;}
  const result=spawnSync(copy,[],{env,encoding:'utf8',timeout:20000});
  assert.ifError(result.error);assert.equal(result.status,1);assert.ok(result.stderr.includes('EP_BROWSER_CHECKSUM'),'Must fail at the checksum gate, not native loading, decompression or browser startup');
  assert.deepEqual(fs.readdirSync(extract),[],'Corruption path must clean extracted native asset');
  console.log('Corrupted browser payload rejected before launch, extraction cleaned.');
  // Interrupt during hash/extraction, before handing signal ownership to browser startup.
  if(windows) {
   console.log('Windows native checksum corruption passed; POSIX extraction-signal fixture not run (not Windows console-event proof).');
   return;
  }
  for (const signal of ['SIGTERM','SIGINT','SIGHUP']) {
  child=spawn(executable,[],{env:{...process.env,TMPDIR:extract},stdio:'ignore',detached:process.platform!=='win32'});
  closed=new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})));
  await waitForExtractionCheckpoint(child,extract);
  child.kill(signal);const interrupted=await boundedClose(closed,10000,'Extraction interrupt did not exit');assert.equal(interrupted.code,({SIGINT:130,SIGHUP:129})[signal]??143);assert.equal(interrupted.signal,null);
  assert.deepEqual(fs.readdirSync(extract),[],'Interrupted extraction must be removed');
  console.log('Extraction '+signal+' handled with owned temp cleanup.');
  }
 } finally {try {await stopChild(child,closed);} finally {fs.rmSync(root,{recursive:true,force:true});}}
})().catch(error=>{console.error(error);process.exitCode=1;});
