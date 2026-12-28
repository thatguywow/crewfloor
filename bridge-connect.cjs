'use strict';
// Adds or removes the bridge entry in one project's own Codex, Claude Code and OpenCode files.
// Runs only for a user action. It never edits user-wide provider settings, trust or approval rules.
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {pathToFileURL}=require('node:url');

const script=path.join(__dirname,'bridge-mcp.cjs');
const files={claude:'.mcp.json',codex:path.join('.codex','config.toml'),wake:path.join('.claude','settings.local.json'),opencode:path.join('.opencode','plugins','crewfloor.js')};
const suffix='.before-agent-office';
const begin='# Crewfloor bridge start', end='# Crewfloor bridge end';
const slashes=s=>process.platform==='win32'?s.replaceAll('\\','/'):s;

// OpenCode loads this file by itself. It brings the tools and the listening, so OpenCode's own settings stay as they are.
const opencodeFile=(cwd,file=path.join(__dirname,'bridge-opencode.mjs'))=>`// Written by Crewfloor. Disconnect in Crewfloor removes it.
import {crewfloor} from ${JSON.stringify(pathToFileURL(file).href)};
export default crewfloor(${JSON.stringify(cwd)});
`;

class ConnectError extends Error {}
function need(ok,reason) { if (!ok) throw new ConnectError(reason); }
const launchArgs=(role,cwd,file=script)=>['--no-warnings',file,'--role',role,'--project',cwd].map(slashes);
const claudeEntry=(cwd,file)=>({command:'node',args:launchArgs('claude',cwd,file)});
// The wait tool holds a call open for up to 25 minutes. Codex stops a call after 60 seconds by default.
// JSON string escapes are also valid in a TOML basic string.
const codexEntry=(cwd,file)=>`[mcp_servers.crewfloor]\ncommand = "node"\nargs = ${JSON.stringify(launchArgs('codex',cwd,file))}\ntool_timeout_sec = 1800\n`;
// Both setup paths must produce the exact block that Connect and Disconnect recognize.
const codexBlock=(cwd,file)=>`${begin}\n${codexEntry(cwd,file)}${end}\n`;

// A background Stop hook in the project's own local settings. It lets an idle Claude Code session hear the other agent.
const wakeScript=slashes(path.join(__dirname,'bridge-turn.cjs'));
const wakeHook={type:'command',command:`node --no-warnings "${wakeScript}" listen`,asyncRewake:true,timeout:29400};
// The client runs this line in a shell, so a path with shell characters cannot be used safely.
const wakeSafe=!/["$`%!\\]/.test(wakeScript);
const wakeText=()=>JSON.stringify({hooks:{Stop:[{hooks:[wakeHook]}]}},null,2);

function read(cwd,name) {
  const file=path.join(cwd,name);
  // A repository could contain links that lead a write somewhere else.
  const parts=name.split(path.sep).map((_,i,all)=>path.join(cwd,...all.slice(0,i+1)));
  for (const part of parts) {
    const stat=fs.lstatSync(part,{throwIfNoEntry:false});
    need(!stat || !stat.isSymbolicLink(),`${name} is a link. Set up this project by hand.`);
    need(!stat || (part===file?stat.isFile():stat.isDirectory()),`${name} is not a normal file. Set up this project by hand.`);
  }
  if (!fs.existsSync(file)) return null;
  need(fs.statSync(file).size<1048576,`${name} is too large to edit safely.`);
  return fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'');
}
const isObject=v=>v!==null && typeof v==='object' && !Array.isArray(v);
const sameJson=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// An entry is ours only if it is what this version writes for this project, or what an earlier version recorded writing here.
// Paths inside the entry prove nothing, because a user can edit those too.
const ourClaude=(entry,cwd,known)=>sameJson(entry,claudeEntry(cwd)) || (!!known && JSON.stringify(entry)===known);
const ourCodex=(block,cwd,known)=>block.trim()===codexEntry(cwd).trim() || (!!known && block.trim()===known.trim());

function parseClaude(before) {
  let config={};
  if (before?.trim()) { try { config=JSON.parse(before); } catch { need(false,'.mcp.json is not valid JSON. Fix it, then connect again.'); } }
  need(isObject(config) && (config.mcpServers===undefined || isObject(config.mcpServers)),'.mcp.json has an unexpected format. Set up this project by hand.');
  const entry=config.mcpServers && Object.hasOwn(config.mcpServers,'crewfloor')?config.mcpServers.crewfloor:undefined;
  return {config,entry};
}
function planClaude(before,cwd,connecting,known) {
  const {config,entry}=parseClaude(before);
  const wanted=claudeEntry(cwd);
  // A current entry with extra options, such as a timeout, already works. Leave it alone.
  if (connecting && isObject(entry) && entry.command===wanted.command && sameJson(entry.args,wanted.args) && entry.disabled!==true) return before;
  need(entry===undefined || ourClaude(entry,cwd,known),'.mcp.json has a crewfloor server that was edited or belongs to something else. Change or remove that entry yourself first.');
  if (connecting) {
    config.mcpServers={...config.mcpServers,crewfloor:wanted};
  } else {
    if (!entry) return before;
    delete config.mcpServers.crewfloor;
    if (!Object.keys(config.mcpServers).length) delete config.mcpServers;
    if (!Object.keys(config).length) return null;
  }
  return JSON.stringify(config,null,2)+'\n';
}

function planWake(before,cwd,connecting,known) {
  let config={};
  if (before?.trim()) { try { config=JSON.parse(before); } catch { need(false,'.claude/settings.local.json is not valid JSON. Fix it, then try again.'); } }
  const hooks=config?.hooks, groups=hooks?.Stop;
  need(isObject(config) && (hooks===undefined || isObject(hooks)) && (groups===undefined || Array.isArray(groups)),'.claude/settings.local.json has an unexpected format. Set up this project by hand.');
  const ours=h=>isObject(h) && h.type==='command' && (h.command===wakeHook.command || (!!known && h.command===known));
  const found=(groups??[]).flatMap(g=>Array.isArray(g?.hooks)?g.hooks.filter(ours):[]);
  if (connecting && (!wakeSafe || (found.length===1 && found[0].command===wakeHook.command && found[0].asyncRewake===true))) return before;
  if (!connecting && !found.length) return before;
  // Drop only our handler. Other hooks stay, also inside the same group.
  const kept=(groups??[]).flatMap(g=>{
    if (!Array.isArray(g?.hooks) || !g.hooks.some(ours)) return [g];
    const rest=g.hooks.filter(h=>!ours(h));
    return rest.length?[{...g,hooks:rest}]:[];
  });
  if (connecting) kept.push({hooks:[{...wakeHook}]});
  const next={...hooks,Stop:kept};
  if (!kept.length) delete next.Stop;
  config.hooks=next;
  if (!Object.keys(next).length) delete config.hooks;
  if (!Object.keys(config).length) return null;
  return JSON.stringify(config,null,2)+'\n';
}

function planOpencode(before,cwd,connecting,known) {
  const text=before?.replaceAll('\r\n','\n')??null;
  if (text===null || !text.trim()) return connecting?opencodeFile(cwd):before;
  if (connecting && text===opencodeFile(cwd)) return before;
  need(text===opencodeFile(cwd) || (!!known && text===known),'.opencode/plugins/crewfloor.js was edited or belongs to something else. Change or remove it yourself first.');
  return connecting?opencodeFile(cwd):null;
}

// Edit only our marked block, so the rest of the file keeps its comments and layout.
function splitCodex(before) {
  const lines=(before??'').split('\n');
  const at=text=>lines.flatMap((line,i)=>line.trim()===text?[i]:[]);
  const starts=at(begin), ends=at(end);
  need(starts.length===ends.length && starts.length<=1 && (!starts.length || starts[0]<ends[0]),'The Crewfloor block in .codex/config.toml was changed. Remove it, then connect again.');
  const block=starts.length?lines.slice(starts[0]+1,ends[0]).join('\n').replaceAll('\r',''):null;
  // A comment does not end a TOML table, so a setting right after our block still belongs to it.
  const next=starts.length?lines.slice(ends[0]+1).find(line=>line.trim() && !line.trim().startsWith('#')):undefined;
  need(!next || next.trim().startsWith('['),'.codex/config.toml has settings added to the Crewfloor block. Move or remove them yourself first.');
  const rest=starts.length?[...lines.slice(0,starts[0]),...lines.slice(ends[0]+1)].join('\n'):before??'';
  need(!/^\s*(\[\s*)?["']?mcp_servers["']?\s*\.\s*["']?crewfloor\b/m.test(rest),'.codex/config.toml already has another server named crewfloor. Rename it first.');
  need(!/^\s*["']?mcp_servers["']?\s*=/m.test(rest),'.codex/config.toml defines servers in a form Crewfloor cannot extend. Set up this project by hand.');
  return {block,rest};
}
function planCodex(before,cwd,connecting,known) {
  const {block,rest}=splitCodex(before);
  need(block===null || ourCodex(block,cwd,known),'The Crewfloor block in .codex/config.toml was edited. Change or remove that block yourself first.');
  if (!connecting) return block===null?before:rest.trim()?rest.trimEnd()+(rest.includes('\r\n')?'\r\n':'\n'):null;
  if (block!==null && block.trim()===codexEntry(cwd).trim()) return before;
  const text=`${rest.trim()?rest.trimEnd().replaceAll('\r\n','\n')+'\n\n':''}${codexBlock(cwd)}`;
  return rest.includes('\r\n')?text.replaceAll('\n','\r\n'):text;
}

function write(cwd,{name,after,backup}) {
  const file=path.join(cwd,name);
  if (after===null) { fs.unlinkSync(file); return; }
  fs.mkdirSync(path.dirname(file),{recursive:true});
  if (backup && !fs.existsSync(file+suffix)) fs.copyFileSync(file,file+suffix,fs.constants.COPYFILE_EXCL);
  const temp=`${file}.${process.pid}.tmp`;
  try { fs.writeFileSync(temp,after,{flag:'wx'}); fs.renameSync(temp,file); }
  finally { fs.rmSync(temp,{force:true}); }
}

function git(cwd,...args) {
  const p=spawnSync('git',['-C',cwd,...args],{encoding:'utf8',windowsHide:true,timeout:1500});
  return p.status===0?p.stdout.trim():null;
}
// These files hold paths from one PC. Keep new ones out of commits without editing the shared .gitignore.
function keepLocal(cwd,names,notes) {
  const prefix=git(cwd,'rev-parse','--show-prefix');
  if (prefix===null) return;
  const lines=[];
  for (const name of names.map(slashes)) {
    if (git(cwd,'ls-files','--error-unmatch','--',name)!==null) notes.push(`${name} is tracked by Git and now contains paths from this PC. Leave that change out of commits.`);
    else if (git(cwd,'check-ignore','-q','--',name)===null) lines.push('/'+(prefix+name).replace(/[\\*?[\]]/g,'\\$&'));
  }
  const target=git(cwd,'rev-parse','--git-path','info/exclude');
  if (!lines.length || !target) return;
  const file=path.resolve(cwd,target);
  const now=fs.existsSync(file)?fs.readFileSync(file,'utf8'):'';
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.appendFileSync(file,`${now && !now.endsWith('\n')?'\n':''}${lines.join('\n')}\n`);
}

// Agents that are not in the list lose their entry, so changing the list later also cleans up.
function change(cwd,known={},agents=[]) {
  need(fs.statSync(cwd,{throwIfNoEntry:false})?.isDirectory(),'Project folder not found.');
  // Check every file before writing any.
  const plans=[['claude',planClaude],['codex',planCodex],['wake',planWake,'claude'],['opencode',planOpencode]].map(([role,plan,agent=role])=>{
    const connecting=agents.includes(agent);
    const before=read(cwd,files[role]);
    const after=plan(before,cwd,connecting,known[role]);
    // A file that holds only our own entry needs no backup.
    return {name:files[role],connecting,before,after,backup:before!==null && after!==before && plan(before,cwd,false,known[role])!==null};
  }).filter(p=>p.before!==p.after);
  const notes=[];
  const added=plans.filter(p=>p.connecting);
  if (added.length) keepLocal(cwd,added.flatMap(p=>p.backup?[p.name,p.name+suffix]:[p.name]),notes);
  for (const p of plans) write(cwd,p);
  return {changed:plans.map(p=>slashes(p.name)),notes};
}
// What connect writes, kept by the caller so a later version can recognize it.
function written(cwd,agents) {
  const all={claude:JSON.stringify(claudeEntry(cwd)),codex:codexEntry(cwd),wake:wakeHook.command,opencode:opencodeFile(cwd)};
  return Object.fromEntries(Object.entries(all).filter(([name])=>agents.includes(name==='wake'?'claude':name)));
}
// Whether each project file has the current entry. This does not show that a client loaded or approved it.
function configured(cwd) {
  const check=work=>{ try { return work(); } catch { return false; } };
  return {
    claude:check(()=>{ const before=read(cwd,files.claude); return before!==null && planClaude(before,cwd,true)===before; }),
    codex:check(()=>{ const before=read(cwd,files.codex); return before!==null && planCodex(before,cwd,true)===before; }),
    opencode:check(()=>{ const before=read(cwd,files.opencode); return !!before && planOpencode(before,cwd,true)===before; }),
    // Optional. Without it the agents still work, but an idle Claude Code session is not woken.
    wake:check(()=>{ const before=read(cwd,files.wake); return wakeSafe && before!==null && planWake(before,cwd,true)===before; })
  };
}

// Whether this project has its own connection files, whichever copy of Crewfloor wrote them. The plugin then stays out of the way.
function present(cwd) {
  const text=name=>{ try { return read(cwd,name)??''; } catch { return ''; } };
  const json=name=>{ try { return JSON.parse(text(name)); } catch { return {}; } };
  return {claude:!!json(files.claude)?.mcpServers?.crewfloor,codex:/^\s*\[mcp_servers\.crewfloor\]/m.test(text(files.codex)),
    wake:[json(files.wake)?.hooks?.Stop].flat().flatMap(g=>g?.hooks??[]).some(h=>h?.asyncRewake===true && /[\\/]bridge-turn\.cjs" listen$/.test(h.command))};
}
module.exports={git,present,connect:(cwd,known,agents=['codex','claude'])=>change(cwd,known,agents),disconnect:(cwd,known)=>change(cwd,known),written,configured,claudeEntry,codexEntry,codexBlock,opencodeFile,wakeText,ConnectError};
