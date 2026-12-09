// Destructive maintenance requires local per-item confirmation; every prompt
// defaults to No (keeping the item). No native binding is loaded here;
// bootstrap supplies its owned store and cleanup callback.
// Program removal uses the install record (educationperfected-install.json)
// every installer writes next to the executable; old installs without a record
// are detected from the install location and reported as inferred.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {storageRoot,acquireMaintenance}=require('../lib/storage-maintenance');
const {detectInstall,recordPathFor}=require('../lib/install-record');
const {startWindowsUninstallHelper}=require('./uninstall-windows');

const PACKAGE_NAME='educationperfected';
// The only directories the .pkg installer records; recursive removal allowlist.
const PKG_APP_DIRECTORIES=new Set(['/Applications/EducationPerfected.app']);

async function confirmUninstall(input=process.stdin,output=process.stdout,program=null){
 if(!input.isTTY||!output.isTTY)throw new Error('Uninstall requires an interactive terminal');
 output.write('Close every other EducationPerfected copy (including source CLI) and its Chrome window first.\n');
 const rl=require('node:readline').createInterface({input,output});
 // The async iterator buffers pasted multi-line input instead of dropping
 // lines between prompts, and ends (done) on EOF/Ctrl+D: both resolve as No.
 const lines=rl[Symbol.asyncIterator]();
 const ask=async question=>{
  output.write(question);
  const {done,value}=await lines.next();
  return !done&&/^\s*y(es)?\s*$/i.test(value);
 };
 try{
  const login=await ask('Remove the saved login from the OS credential store? [y/N] ');
  const data=await ask('Remove EducationPerfected app data (settings, saved sessions and temporary files)? [y/N] ');
  const browsers=await ask('Remove downloaded browsers (about 200 MB)? [y/N] ');
  const programChoice=program?await ask('Remove the EducationPerfected program itself ('+program+')? [y/N] '):false;
  return {login,data,browsers,program:programChoice};
 }finally{rl.close();}
}

// The Windows setup exe delegates everything to its own Inno uninstaller: it
// removes the program, shortcuts and PATH entry and asks about the saved login
// and app data itself. One confirmation here; the rest is the uninstaller's.
async function confirmInnoUninstall(input=process.stdin,output=process.stdout){
 if(!input.isTTY||!output.isTTY)throw new Error('Uninstall requires an interactive terminal');
 output.write('Close every other EducationPerfected copy (including source CLI) and its Chrome window first.\n');
 const rl=require('node:readline').createInterface({input,output});
 try{
  output.write('Run the EducationPerfected uninstaller now? It removes the program, its Start-menu shortcuts and the PATH entry, then asks about the saved login and app data. [y/N] ');
  const {done,value}=await rl[Symbol.asyncIterator]().next();
  return !done&&/^\s*y(es)?\s*$/i.test(value);
 }finally{rl.close();}
}

function realDirectory(file){const stat=fs.lstatSync(file);return stat.isDirectory()&&!stat.isSymbolicLink();}

// Electron's default userData directory for the desktop app, per OS: where
// builds before the move under ~/.educationperfected kept the app's web data.
function legacyElectronDataDirs({platform,env,home}){
 const name='EducationPerfected';
 if(platform==='win32')return env.APPDATA?[path.join(env.APPDATA,name)]:[];
 if(platform==='darwin')return [path.join(home,'Library','Application Support',name)];
 return [path.join(env.XDG_CONFIG_HOME||path.join(home,'.config'),name)];
}
function safeRuntimeRoot(tmp,own){
 try{
  if(!realDirectory(tmp))return false;
  for(const name of fs.readdirSync(tmp)){
   const file=path.join(tmp,name);
   if(file===own)continue;
   // Safe stale directories are swept by startup before uninstall. Anything
   // remaining may belong to a live/uncertain browser; do not guess.
   return false;
  }
  return true;
 }catch(error){return error.code==='ENOENT';}
}

// What "remove the program" means per install method. null = nothing the CLI
// can safely remove; it prints what it could not remove instead.
const posixFiles=(install,{ownedFiles})=>({kind:'posix-files',files:ownedFiles,detail:'deletes '+ownedFiles.join(', ')});
const packagePlan=(command)=>({kind:'package',command,detail:'runs '+command.join(' ')});
const REMOVAL_PLANS={
 'setup-exe':(install,{platform,executable})=>{
  if(platform!=='win32')return null;
  // Records written before the installer escaped non-ASCII characters came
  // back mangled (ANSI write, UTF-8 read), pointing the handoff at a path
  // that does not exist: the app quit and the uninstaller never started.
  // Inno always places unins000.exe next to the executable, so fall back to
  // it and old installs still uninstall.
  let uninstaller=install.uninstaller&&fs.existsSync(install.uninstaller)?install.uninstaller:null;
  if(!uninstaller){
   const fallback=path.join(path.dirname(executable),'unins000.exe');
   uninstaller=fs.existsSync(fallback)?fallback:null;
  }
  return uninstaller?{kind:'inno',uninstaller}:null;
 },
 'raw-exe':(install,ctx)=>ctx.platform==='win32'
  ?{kind:'helper-files',files:ctx.ownedFiles,pathEntries:install.pathEntries,shortcuts:install.shortcuts,detail:'a background helper removes the executable'+(install.pathEntries.length?' and its PATH entry':'')+' after this program exits'}
  :posixFiles(install,ctx),
 'raw-binary':posixFiles,
 'install-sh':posixFiles,
 npm:(install,{platform})=>platform==='win32'
  ?{kind:'helper-npm',detail:'a background helper runs npm uninstall -g '+PACKAGE_NAME+' after this program exits'}
  :{kind:'npm-direct',detail:'runs npm uninstall -g '+PACKAGE_NAME},
 deb:()=>packagePlan(['sudo','apt','remove',PACKAGE_NAME]),
 rpm:()=>packagePlan(['sudo','rpm','-e',PACKAGE_NAME]),
 // No receipt id means no receipt can be forgotten; without one this is a
 // manual removal, not a null argument to spawn. Recursive removal is
 // restricted to the one app bundle path the .pkg installer records: a
 // writable record must not turn uninstall into arbitrary sudo rm -rf.
 pkg:(install,{ownedFiles})=>install.receipt?{kind:'pkg',files:ownedFiles,directories:(install.directories||[]).filter(directory=>PKG_APP_DIRECTORIES.has(directory)),receipt:install.receipt,detail:'removes the installed files and the desktop app with sudo and forgets the installer receipt'}:null,
};
REMOVAL_PLANS['install-ps1']=REMOVAL_PLANS['raw-exe'];
function removalPlan(install,{platform,executable}){
 const recordFile=fs.existsSync(recordPathFor(executable))?recordPathFor(executable):null;
 const ownedFiles=[...new Set([...install.files,...(recordFile?[recordFile]:[])])];
 const build=Object.hasOwn(REMOVAL_PLANS,install.method)?REMOVAL_PLANS[install.method]:null;
 return build?build(install,{platform,executable,ownedFiles}):null;
}

async function removeLogin(c,store){
 const {output}=c;
   try{await store.remove();output.write('App saved login removed (or none existed).\n');}
   catch{c.incomplete=true;output.write('Saved login removal failed; unlock the native OS credential store and retry.\n');}
}

function removeBrowsers(c,browsers){
 const {output}=c;
  let safe=realDirectory(browsers);
  try{if(safe&&fs.readdirSync(browsers).some(name=>name.endsWith('.lock')||name.startsWith('.download-')))safe=false;}catch{safe=false;}
  if(safe){fs.rmSync(browsers,{recursive:true});output.write('Downloaded browsers removed.\n');}
  else{c.incomplete=true;output.write('Browser downloads retained: a live download lock or an unexpected path. Close every copy and inspect before removing manually: '+browsers+'\n');}
}

function removeSettingsFiles(c,root){
 const {output}=c;
  for(const name of ['config.json','app-setup.json','app-update-result.txt']){
   const file=path.join(root,name);
   try{
    const stat=fs.lstatSync(file);
    if(stat.isFile()&&!stat.isSymbolicLink()){fs.unlinkSync(file);if(name==='config.json')output.write('Saved app settings removed.\n');}
    else{c.incomplete=true;output.write('Unexpected settings path retained for inspection.\n');}
   }catch(error){if(error.code!=='ENOENT'){c.incomplete=true;output.write('Saved app settings could not be removed.\n');}}
  }
}

function removeAppData(c,root){
 const {output}=c;
  const appData=path.join(root,'app-data');
  try{
   const stat=fs.lstatSync(appData);
   if(stat.isDirectory()&&!stat.isSymbolicLink()){fs.rmSync(appData,{recursive:true,maxRetries:3,retryDelay:300});output.write('Desktop app data removed.\n');}
   else{c.incomplete=true;output.write('Unexpected app data path retained for inspection.\n');}
  }catch(error){if(error.code!=='ENOENT'){c.incomplete=true;output.write('Desktop app data could not be fully removed; close the app and retry.\n');}}
}

function removeLegacyData(c,{platform,env,home}){
 const {output}=c;
  for(const legacyDir of legacyElectronDataDirs({platform,env,home})){
   try{
    const stat=fs.lstatSync(legacyDir);
    if(stat.isDirectory()&&!stat.isSymbolicLink()){fs.rmSync(legacyDir,{recursive:true,maxRetries:3,retryDelay:300});output.write('Old desktop app data removed ('+legacyDir+').\n');}
    else{c.incomplete=true;output.write('Unexpected old app data path retained for inspection: '+legacyDir+'\n');}
   }catch(error){if(error.code!=='ENOENT'){c.incomplete=true;output.write('Old desktop app data could not be fully removed: '+legacyDir+'\n');}}
  }
}

async function removeData(c,{root,tmp,ownDirectory,cleanupOwn,platform,env,home}){
 const {output}=c;
  let safe=safeRuntimeRoot(tmp,ownDirectory);
  // Unknown root entries are not recursively deleted, nor followed as links.
  try{if(fs.readdirSync(root).some(name=>!['tmp','browsers','MAINTENANCE.lock','config.json','app-setup.json','app-update-result.txt','app-data'].includes(name)))safe=false;}catch{safe=false;}
  if(!safe){c.incomplete=true;output.write('Live/uncertain runtime files or unknown app data retained. Close all app/browser processes and inspect before retrying.\n');}
 removeSettingsFiles(c,root);
 removeAppData(c,root);
 removeLegacyData(c,{platform,env,home});
  try{await cleanupOwn();}catch{c.incomplete=true;output.write('Owned runtime cleanup failed; retained for inspection.\n');}
  // Only remove empty containers. No recursive root or temp deletion.
  try{fs.rmdirSync(tmp);}catch(error){if(error.code!=='ENOENT')c.incomplete=true;}
}

const PROGRAM_REMOVERS={
 'helper-files':async(c,plan)=>{
  const {pid,log,tmpDir,env,spawnDetached,waitForHelperReady}=c;
  await startWindowsUninstallHelper({pid,mode:'files',log,files:plan.files,pathEntries:plan.pathEntries,shortcuts:plan.shortcuts,tmp:tmpDir,env,spawnDetached,waitReady:waitForHelperReady});
  c.programPending=true;
 },
 'helper-npm':async(c)=>{
  const {pid,log,tmpDir,env,spawnDetached,waitForHelperReady}=c;
  await startWindowsUninstallHelper({pid,mode:'npm',log,tmp:tmpDir,env,spawnDetached,waitReady:waitForHelperReady});
  c.programPending=true;
 },
 'posix-files':async(c,plan)=>{
  const {output}=c;
  let failed=null;
  for(const file of plan.files){try{fs.rmSync(file,{force:true});}catch(error){failed=file;c.incomplete=true;output.write('Could not remove '+file+': '+error.message+'\n');}}
  if(!failed){c.programRemoved=true;output.write('Program removed.\n');}
 },
 'npm-direct':async(c)=>{
  const {output,spawn}=c;
  const result=spawn('npm',['uninstall','-g',PACKAGE_NAME],{stdio:'inherit'});
  if(result.error||result.status!==0){c.incomplete=true;output.write('npm uninstall failed; run it by hand: npm uninstall -g '+PACKAGE_NAME+'\n');}
  else{c.programRemoved=true;output.write('Program removed (npm uninstall -g '+PACKAGE_NAME+').\n');}
 },
 'package':async(c,plan)=>{
  const {output,spawn}=c;
  const result=spawn(plan.command[0],plan.command.slice(1),{stdio:'inherit'});
  if(result.error||result.status!==0){c.incomplete=true;output.write('Package removal failed; run it by hand: '+plan.command.join(' ')+'\n');}
  else{c.programRemoved=true;output.write('Program removed ('+plan.command.join(' ')+').\n');}
 },
 'pkg':async(c,plan)=>{
  const {output,spawn}=c;
  const remove=spawn('sudo',['rm','-rf',...plan.files,...plan.directories],{stdio:'inherit'});
  const forget=remove.error||remove.status!==0?null:spawn('sudo',['pkgutil','--forget',plan.receipt],{stdio:'inherit'});
  if(remove.error||remove.status!==0||(forget&&(forget.error||forget.status!==0))){c.incomplete=true;output.write('Package removal failed; remove the files and forget the receipt by hand: sudo rm -rf '+[...plan.files,...plan.directories].join(' ')+' && sudo pkgutil --forget '+plan.receipt+'\n');}
  else{c.programRemoved=true;output.write('Program removed (files deleted, installer receipt forgotten).\n');}
 },
};

async function runInnoUninstall({plan,confirmInno,output,pid,log,tmpDir,env,spawnDetached,waitForHelperReady}){
 if(!await confirmInno()){
  output.write('Uninstall cancelled; nothing removed.\n');
  return {cancelled:true};
 }
 await startWindowsUninstallHelper({pid,mode:'inno',log,uninstaller:plan.uninstaller,tmp:tmpDir,env,spawnDetached,waitReady:waitForHelperReady});
 output.write('The uninstaller starts after this program exits, so the running program can be removed. Uninstaller log: '+log+'\n');
 return {helperStarted:true};
}

async function uninstallCommand({store,ownDirectory,cleanupOwn,home,executable=process.execPath,platform=process.platform,env=process.env,pid=process.pid,tmpDir=os.tmpdir(),confirm=confirmUninstall,confirmInno=confirmInnoUninstall,waitForHelperReady,output=process.stdout,spawn=require('node:child_process').spawnSync,spawnDetached=(command,args)=>require('./windows-helper-spawn').spawnBackgroundHelper(command,args)}={}){
 const install=detectInstall({executable,platform,env,spawn});
 output.write(install.inferred
  ?'No install record found; detected the install method from the install location: '+install.method+'.\n'
  :'Install method (from its install record): '+install.method+'.\n');
 const plan=removalPlan(install,{platform,executable});
 const log=path.join(tmpDir,'educationperfected-uninstall.log');
 // The setup exe's own uninstaller owns the whole flow, including its prompts.
 if(plan&&plan.kind==='inno')return runInnoUninstall({plan,confirmInno,output,pid,log,tmpDir,env,spawnDetached,waitForHelperReady});
 const choices=await confirm(undefined,undefined,plan?plan.detail:null);
 if(!choices||(!choices.login&&!choices.data&&!choices.browsers&&!choices.program)){output.write('Uninstall cancelled; no app data, browser downloads, saved login or program removed.\n');return {cancelled:true};}
 const root=storageRoot(home),release=acquireMaintenance(root);
 const c={output,spawn,pid,log,tmpDir,env,spawnDetached,waitForHelperReady,incomplete:false,programPending:false,programRemoved:false};
 try{
  // Credential deletion is authorized by the same explicit local confirmation.
  if(choices.login)await removeLogin(c,store);
  const tmp=path.join(root,'tmp'),browsers=path.join(root,'browsers');
  if(choices.browsers&&fs.existsSync(browsers))removeBrowsers(c,browsers);
  if(choices.data)await removeData(c,{root,tmp,ownDirectory,cleanupOwn,platform,env,home});
 }finally{release();}
 return finishUninstall(c,{root,choices,plan,output,log,executable});
}
// Removing the root is best-effort: entries the user chose to keep make it
// non-empty, which is deliberate, not a failure.
async function finishUninstall(c,{root,choices,plan,output,log,executable}){
 try{fs.rmdirSync(root);}catch(error){if(!['ENOENT','ENOTEMPTY','ENOTDIR'].includes(error.code))c.incomplete=true;}
 output.write((c.incomplete?'Uninstall incomplete; retained data remains.':'Requested items removed.')+'\n');
 // Program removal runs last: on Windows a helper waits for this process to
 // exit, so nothing below may need the executable again.
 if(choices.program&&plan){
  const remover=PROGRAM_REMOVERS[plan.kind];
  if(remover)await remover(c,plan);
 }
 if(c.programPending)output.write('The program removal finishes in the background after this program exits. Log: '+log+'\n');
 else if(!plan)output.write('Delete the executable manually: '+executable+'\n');
 // programRemoved is the shutdown signal for callers whose own files were
 // removed: it is independent of retained login/data (incomplete), so a
 // successful program removal is never hidden by an unrelated retention.
 return {incomplete:c.incomplete,programPending:c.programPending,programRemoved:c.programRemoved};
}
module.exports={uninstallCommand,confirmUninstall,confirmInnoUninstall,safeRuntimeRoot,removalPlan,legacyElectronDataDirs};
