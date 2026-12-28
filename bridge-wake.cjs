'use strict';
// Wakes an idle Codex chat through Codex's own command, "codex queue" (Codex CLI 0.149 or later).
// Claude Code needs none of this, because it has a background listener. See bridge-turn.cjs.
// Runs once, after something was left for Codex. No service, no polling and no new Codex session.
// Codex receives one fixed notice. It never carries words from the other agent, and the chat keeps its own approval rules.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawn,spawnSync}=require('node:child_process');
const {projectKey}=require('./memory.cjs');
const {pending,transact,autoTables,waitRow,options,idleCodex,wakeProven}=require('./bridge.cjs');
const {under,untold,claimItems,automatic,waitingText}=require('./bridge-turn.cjs');

// Reserve one notice, or return null. At most one unread notice per chat.
function claimQueue(dir,cwd,now=Date.now()) {
  const project=projectKey(cwd), role='codex';
  if (!transact(dir,false,db=>!!db?.prepare('SELECT 1 FROM projects WHERE project=? AND enabled=1').get(project))) return null;
  const waiting=pending(dir,cwd,project,role,now,'items');
  if (!waiting.messages.length && !waiting.tasks.length) return null;
  return transact(dir,false,db=>{
    if (!db?.prepare('SELECT enabled FROM projects WHERE project=?').get(project)?.enabled) return null;
    db.exec(autoTables);
    if (options(db,project).standby==='off' || waitRow(db,project,now)[role] || !under(db,project,role,'wake',now)) return null;
    const chat=idleCodex(db,project,now); // A busy chat hears about it when its own turn ends.
    if (!chat || chat.nudged>=chat.at) return null;
    const fresh=untold(db,project,role,waiting);
    // Until waking has worked here, a run the user approved goes first. Otherwise both could start on one task.
    if (!wakeProven(db)) fresh.tasks=fresh.tasks.filter(item=>!db.prepare('SELECT 1 FROM grants WHERE task=? AND left>0 AND expires>?').get(item.split(':')[1],now));
    if (!fresh.messages.length && !fresh.tasks.length) return null;
    db.prepare('UPDATE threads SET nudged=? WHERE thread=?').run(now,chat.thread);
    return {project,thread:chat.thread,home:chat.home,items:[...fresh.messages,...fresh.tasks],
      text:`${automatic} ${waitingText(claimItems(db,project,role,'wake',fresh,now))} Read it with the crewfloor check tool and handle it now. Your normal approval rules apply. If nothing is waiting any more, just end your turn.`};
  });
}
// Codex refused, so nothing was said. Other ways of telling it must stay open.
function release(dir,claim) {
  transact(dir,false,db=>{
    if (!db) return;
    db.prepare('UPDATE threads SET nudged=0 WHERE thread=?').run(claim.thread);
    for (const item of claim.items) {
      db.prepare("DELETE FROM nudges WHERE project=? AND role='codex' AND item=?").run(claim.project,item);
      db.prepare('DELETE FROM notices WHERE item=?').run(item);
    }
  });
}

// Programs that may be Codex, as [file, first arguments]. Only absolute folders count, never the project folder.
function* programs(env=process.env,platform=process.platform) {
  if (env.CREWFLOOR_CODEX) { yield [process.execPath,[env.CREWFLOOR_CODEX]]; return; } // Tests put a stand-in here.
  const windows=platform==='win32', file=name=>fs.statSync(name,{throwIfNoEntry:false})?.isFile();
  const folders=(env.PATH||env.Path||'').split(windows?';':':').map(p=>p.trim().replace(/^"|"$/g,'')).filter(p=>path.isAbsolute(p));
  if (windows) {
    if (env.APPDATA) folders.push(path.join(env.APPDATA,'npm'));
    if (env.LOCALAPPDATA) folders.push(path.join(env.LOCALAPPDATA,'Programs','codex'));
  } else folders.push('/opt/homebrew/bin','/usr/local/bin',path.join(os.homedir(),'.local','bin'));
  for (const folder of new Set(folders)) {
    const program=path.join(folder,windows?'codex.exe':'codex');
    if (file(program)) yield [program,[]];
    // The npm version starts through a .cmd file, which would need a shell. Run its script directly.
    const script=path.join(folder,'node_modules','@openai','codex','bin','codex.js');
    if (windows && file(script)) yield [process.execPath,[script]];
  }
  if (windows) {
    // The desktop app carries its own copy in a folder whose name changes with every update.
    const shell=path.join(env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    const found=spawnSync(shell,['-NoProfile','-NonInteractive','-Command','(Get-AppxPackage OpenAI.Codex).InstallLocation'],{encoding:'utf8',windowsHide:true,timeout:20000}).stdout||'';
    for (const folder of found.split(/\r?\n/).filter(p=>path.isAbsolute(p))) {
      const program=path.join(folder,'app','resources','codex.exe');
      if (file(program)) yield [program,[]];
    }
  } else if (platform==='darwin') {
    for (const program of ['/Applications/Codex.app/Contents/Resources/codex',path.join(os.homedir(),'Applications/Codex.app/Contents/Resources/codex')]) if (file(program)) yield [program,[]];
  }
}
// True when Codex stored the notice. That is not proof that the chat read it. Its next prompt event is.
function queue(claim,env=process.env) {
  for (const [file,first] of programs(env)) {
    const p=spawnSync(file,[...first,'queue','--thread',claim.thread,'--message',claim.text],
      {cwd:os.homedir(),env:{...env,...claim.home&&{CODEX_HOME:claim.home}},stdio:'ignore',windowsHide:true,timeout:30000});
    if (p.status===0) return true;
    if (p.error?.code==='ETIMEDOUT') return true; // It may be stored. A second copy would be worse than none.
  }
  return false;
}
function wake(dir,cwd,env=process.env) {
  const claim=claimQueue(dir,cwd);
  if (!claim) return null;
  const stored=queue(claim,env);
  if (!stored) release(dir,claim);
  return {stored};
}
// Leaves the caller at once. Finding and starting Codex takes a few seconds.
function wakeSoon(dir,cwd) {
  if (process.env.CREWFLOOR_RUN) return; // Runs the user approved follow their own order.
  try {
    const child=spawn(process.execPath,['--no-warnings',__filename,dir,cwd],{cwd:os.homedir(),detached:true,stdio:'ignore',windowsHide:true});
    child.on('error',()=>{});
    child.unref();
  } catch {}
}

module.exports={claimQueue,release,programs,queue,wake,wakeSoon};
if (require.main===module) {
  const [dir,cwd]=process.argv.slice(2);
  try { if (!process.env.CREWFLOOR_RUN) wake(dir,cwd); } catch { process.exitCode=1; }
}
