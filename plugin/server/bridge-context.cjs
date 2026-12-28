'use strict';
// What a new session should know about earlier work: files that agents changed, the Git state and the user's saved notes.
// Hooks note only the path of a changed file, never its content, and only in projects the user connected.
const fs=require('node:fs');
const path=require('node:path');
const {memory,projectKey,within,agentNames}=require('./memory.cjs');
const {git}=require('./bridge-connect.cjs');

const hour=3600000, editsLast=4*hour, tail=65536, editTools=['Edit','Write','MultiEdit','NotebookEdit','apply_patch'];
const place=(file,cwd)=>path.isAbsolute(file)?path.normalize(file):path.resolve(cwd,file);
// Absolute paths a finished tool call changed. Commands in a shell can change files too, and do not show here.
function editedPaths(event) {
  const x=event.tool_input??{};
  if (!editTools.includes(event.tool_name)) return [];
  const patch=[x.command,x.patch,x.input].flat().filter(v=>typeof v==='string').join('\n');
  const names=event.tool_name==='apply_patch'
    ?[...patch.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+?)\r?$/gm)].map(m=>m[1].trim())
    :[x.file_path,x.notebook_path].filter(v=>typeof v==='string' && v);
  return [...new Set(names.map(name=>place(name,event.cwd)))].slice(0,50);
}
// One short line per file. hook.ps1 writes the same format.
function noteEdits(dir,session,role,files,now=Date.now()) {
  if (!files.length) return;
  const file=path.join(dir,session+'.edits');
  const large=(fs.statSync(file,{throwIfNoEntry:false})?.size??0)>4*tail;
  fs.writeFileSync(file,files.map(name=>JSON.stringify({at:now,role,file:name})+'\n').join(''),{flag:large?'w':'a'});
}
function readTail(file) {
  const fd=fs.openSync(file,'r');
  try {
    const size=fs.fstatSync(fd).size, take=Math.min(size,tail), buffer=Buffer.alloc(take);
    fs.readSync(fd,buffer,0,take,size-take);
    return buffer.toString('utf8');
  } finally { fs.closeSync(fd); }
}
const windows=process.platform==='win32';
// The path of a file below the project, or null. On Mac and Linux the project may be reached through a link, and the
// file may be gone by now. So follow links in its nearest existing folder, but never a link that is the file itself.
function inside(file,project) {
  try {
    let key=projectKey(file);
    if (!windows) {
      let folder=path.dirname(path.normalize(file));
      while (!fs.existsSync(folder)) folder=path.dirname(folder);
      key=path.join(projectKey(folder),path.relative(folder,path.normalize(file)));
    }
    if (key===project || !within(key,project)) return null;
    return (windows?path.normalize(file):key).slice(project.length+1).replaceAll('\\',windows?'/':'\\');
  } catch { return null; }
}
// Latest change of each file in this project, newest first.
function recentEdits(dir,cwd,now=Date.now()) {
  const project=projectKey(cwd), latest=new Map();
  let names=[];
  try { names=fs.readdirSync(dir).filter(n=>n.endsWith('.edits')); } catch {}
  for (const name of names) {
    try {
      const file=path.join(dir,name), age=now-fs.statSync(file).mtimeMs;
      if (age>72*hour) { fs.rmSync(file,{force:true}); continue; }
      for (const line of readTail(file).split('\n')) {
        let edit; try { edit=JSON.parse(line.replace(/^\uFEFF/,'')); } catch { continue; } // The first line may be cut.
        if (!Number.isSafeInteger(edit?.at) || now-edit.at>editsLast || !Object.hasOwn(agentNames,edit.role) || typeof edit.file!=='string') continue;
        const name=inside(edit.file,project), id=edit.role+':'+(windows?name?.toLowerCase():name);
        if (name && !(latest.get(id)?.at>=edit.at)) latest.set(id,{file:name.slice(0,300),agent:edit.role,at:edit.at});
      }
    } catch {}
  }
  return [...latest.values()].sort((a,b)=>b.at-a.at);
}
// Saved by the user in Crewfloor. Titles first, one note at a time after that.
function savedNotes(dir,cwd,now=Date.now()) {
  try { return memory(dir,{op:'list',cwd},now).notes; } catch { return []; }
}
const commitOf=cwd=>git(cwd,'rev-parse','--short','HEAD');
function gitState(cwd) {
  const commit=commitOf(cwd);
  if (!commit) return {};
  // Reading must not take the index lock that a working agent may need, or start a file watcher.
  const status=git(cwd,'--no-optional-locks','-c','core.fsmonitor=false','-c','core.quotepath=false','status','--porcelain','--untracked-files=normal','--','.');
  const files=(status??'').split('\n').filter(Boolean).map(line=>line.replace(/^\s*\S+\s+/,'').replace(/^"(.*)"$/,'$1').slice(0,300));
  const log=git(cwd,'log','-5','--no-show-signature','--format=%h %cr: %s')??'';
  return {branch:git(cwd,'rev-parse','--abbrev-ref','HEAD'),commit,recent_commits:log.split('\n').filter(Boolean).map(line=>line.slice(0,160)),
    // Git can fail or take too long in a large project. That is not the same as no changes.
    ...status===null?{uncommitted:'unknown'}:{uncommitted:files.slice(0,30),uncommitted_count:files.length}};
}
module.exports={editedPaths,noteEdits,recentEdits,savedNotes,commitOf,gitState,editTools};
