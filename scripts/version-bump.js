#!/usr/bin/env node
// Bump every versioned file to the tag's version and commit the result through
// the GitHub API, so the Release workflow tags the bumped commit and no
// separate version PR is required. Prints the release commit SHA on stdout
// (the base SHA unchanged when package.json already names the tag's version).
// Usage: node scripts/version-bump.js <tag> <base-sha>
// Env: GH_TOKEN or GITHUB_TOKEN, GITHUB_REPOSITORY (owner/repo).
'use strict';
const fs=require('node:fs'),path=require('node:path');

const AUTHOR={name:'404-Page-Found',email:'139850808+404-Page-Found@users.noreply.github.com'};

// The files the bump touches, relative to the repository root. JSON files get
// their version fields rewritten; text files replace every mention of the old
// version; CHANGELOG.md gains an entry for the new version.
const JSON_FILES=['package.json','package-lock.json','npm/educationperfected/package.json'];
const TEXT_FILES=['index.js','installer/install.ps1','release/downloadable-beta-policy.md','scripts/beta-candidate-test.js'];

function bumpFiles(root,version,prevTag,repo){
  const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
  const old=pkg.version;
  if(old===version)return {changed:[],old};
  const changed=[];
  const writeJson=rel=>{
    const file=path.join(root,rel);
    const data=JSON.parse(fs.readFileSync(file,'utf8'));
    data.version=version;
    if(data.packages?.[''])data.packages[''].version=version;
    fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n');
    changed.push(rel);
  };
  for(const rel of JSON_FILES)writeJson(rel);
  for(const rel of TEXT_FILES){
    const file=path.join(root,rel);
    const text=fs.readFileSync(file,'utf8');
    if(!text.includes(old))throw new Error(`${rel} does not reference the old version ${old}; update the bump list`);
    fs.writeFileSync(file,text.split(old).join(version));
    changed.push(rel);
  }
  const changelogPath=path.join(root,'CHANGELOG.md');
  const changelog=fs.readFileSync(changelogPath,'utf8');
  if(!changelog.startsWith('# Changelog\n'))throw new Error('CHANGELOG.md does not start with "# Changelog"; update the bump list');
  const compare=prevTag?`Full PR list: [${prevTag}...v${version}](https://github.com/${repo}/compare/${prevTag}...v${version}).\n\n`:'';
  const entry=`## v${version}\n\n${compare}- See the [v${version} release notes](https://github.com/${repo}/releases/tag/v${version}) for the change list.\n\n`;
  fs.writeFileSync(changelogPath,`# Changelog\n\n${entry}${changelog.slice('# Changelog\n'.length).replace(/^\n+/,'')}`);
  changed.push('CHANGELOG.md');
  return {changed,old};
}

async function api(repo,token,method,route,body){
  const res=await fetch(`https://api.github.com/repos/${repo}${route}`,{
    method,
    headers:{authorization:`Bearer ${token}`,accept:'application/vnd.github+json','x-github-api-version':'2022-11-28','content-type':'application/json','user-agent':'educationperfected-release-workflow'},
    body:body?JSON.stringify(body):undefined,
  });
  const text=await res.text();
  if(!res.ok)throw new Error(`GitHub API ${method} ${route} failed: ${res.status} ${text.slice(0,300)}`);
  return text?JSON.parse(text):{};
}

async function commitBump(root,repo,token,base,message,files){
  const tree=await Promise.all(files.map(async rel=>{
    const blob=await api(repo,token,'POST','/git/blobs',{content:fs.readFileSync(path.join(root,rel)).toString('base64'),encoding:'base64'});
    return {path:rel,mode:'100644',type:'blob',sha:blob.sha};
  }));
  const baseCommit=await api(repo,token,'GET',`/git/commits/${base}`);
  const newTree=await api(repo,token,'POST','/git/trees',{base_tree:baseCommit.tree.sha,tree});
  const commit=await api(repo,token,'POST','/git/commits',{message,tree:newTree.sha,parents:[base],author:AUTHOR});
  return commit.sha;
}

// The previous release tag, for the CHANGELOG compare link.
async function latestTag(repo,token){
  const tags=await api(repo,token,'GET','/tags?per_page=100');
  const names=tags.map(t=>t.name).filter(n=>/^v\d+\.\d+\.\d+$/.test(n));
  names.sort((a,b)=>{
    const pa=a.slice(1).split('.').map(Number),pb=b.slice(1).split('.').map(Number);
    for(let i=0;i<3;i++)if(pa[i]!==pb[i])return pb[i]-pa[i];
    return 0;
  });
  return names[0]||null;
}

async function main(){
  const [tag,base]=process.argv.slice(2);
  if(!tag||!base)throw new Error('usage: node scripts/version-bump.js <tag> <base-sha>');
  const version=tag.replace(/^v/,'');
  if(!/^\d+\.\d+\.\d+$/.test(version))throw new Error(`tag must be v<three numeric parts>, got ${tag}`);
  const repo=process.env.GITHUB_REPOSITORY;
  const token=process.env.GH_TOKEN||process.env.GITHUB_TOKEN;
  if(!repo||!token)throw new Error('GITHUB_REPOSITORY and GH_TOKEN are required');
  const root=path.join(__dirname,'..');
  const prev=await latestTag(repo,token);
  const {changed,old}=bumpFiles(root,version,prev,repo);
  if(!changed.length){console.log(base);return;}
  // Only log values whose shape is verified; the API response is untrusted data.
  if(!/^\d+\.\d+\.\d+$/.test(old))throw new Error('package.json version is not a version');
  const sha=await commitBump(root,repo,token,base,`Bump version to v${version}`,changed);
  if(!/^[0-9a-f]{40}$/.test(sha))throw new Error('the API returned no commit SHA');
  console.error(`Bumped ${old} -> ${version} in ${changed.length} files; commit ${sha}`);
  console.log(sha);
}

if(require.main===module)main().catch(e=>{console.error(e.message);process.exit(1);});
module.exports={bumpFiles};
