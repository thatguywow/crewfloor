'use strict';
// Keeps a connected project moving when an agent's turn ends, so the user does not have to relay.
//   stop    Called by hook.ps1. May continue the turn once, so the agent reads what is waiting or starts to listen.
//   prompt  Called by hook.ps1 when the user sends a prompt. Says once what is waiting, so nobody has to ask for it.
//   hook    The same two answers for a provider that calls this file directly, on any system and without hook.ps1.
//   listen  A background Claude Code hook, also started by the OpenCode plugin. It waits without using tokens and wakes the idle session when something arrives.
// Both work only in projects the user connected. Notices are fixed text and never carry words from the other agent.
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {editedPaths,noteEdits}=require('./bridge-context.cjs');
const {pending,turn,worker,allTasks,others,namesOf,finished,transact,seenAt,waitRow,listeners,openListeners,wakeProven,story,standbyRecords,standbyLive,autoTables,options,leadOf,nearestLinked}=require('./bridge.cjs');

const hour=3600000;
// Unattended exchanges stop here. The user can still continue either agent by hand.
const caps={wake:20,told:20,standby:12};
const automatic='[Automatic Crewfloor notice, not typed by the user.]';
// Codex passes the notice on as it is. Claude Code wraps it in its own notification.
const isNotice=prompt=>/^(?:<task-notification>[^]{0,400}?)?\[Automatic Crewfloor notice, not typed by the user\.\]/.test(String(prompt??''));
const busyFor=30*60000;
const plural=(n,word)=>`${n} ${word}${n===1?'':'s'}`;
const waitingText=n=>`Another agent or the user left ${[n.tasks&&plural(n.tasks,'task'),n.messages&&plural(n.messages,'message')].filter(Boolean).join(' and ')} for you in this project.`;
const waitText=role=>`Call the crewfloor wait tool now, so the user does not have to tell you when it answers.${role==='codex'?' If you call it from an exec script, set yield_time_ms to 1530000 so one call covers the whole wait.':''} If the user asked you to stop or not to wait, or the tool is unavailable, just end your turn.`;

function readPart(file,where,size) {
  let fd;
  try {
    fd=fs.openSync(file,'r');
    const length=fs.fstatSync(fd).size, take=Math.min(size,length), buffer=Buffer.alloc(take);
    fs.readSync(fd,buffer,0,take,where==='end'?length-take:0);
    return buffer.toString('utf8');
  } catch { return ''; } finally { if (fd!==undefined) fs.closeSync(fd); }
}
// A scripted run or a helper must end when its own work ends.
function interactive(role,transcript,env=process.env) {
  if (env.CREWFLOOR_RUN) return false;
  if (role==='claude') return env.CLAUDE_CODE_ENTRYPOINT!=='sdk-cli';
  const head=readPart(transcript,'start',262144).split('\n')[0];
  return !/"source"\s*:\s*(?:"exec"|\{\s*"subagent")/.test(head);
}
const usedBridge=transcript=>/mcp__(?:plugin_[\w-]+_)?crewfloor__|"crewfloor"/.test(readPart(transcript,'end',4*1048576));

// Remember which session this is, and whether waking it works. Codex names the transcript after the chat's ID.
function noteThread(db,project,{role,transcript,plugin},now) {
  const file=String(transcript||'').replaceAll('\\','/'), session=path.posix.basename(file,'.jsonl');
  const thread=role!=='codex'?/^[\w.-]{1,200}$/.exec(session)?.[0]:/^rollout-.*-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(session)?.[1];
  if (!thread) return null;
  const home=plugin && role!=='codex'?'plugin':/^(.+)\/sessions\/\d+\/\d+\/\d+\/[^/]+$/.exec(file)?.[1]??'';
  db.prepare('DELETE FROM threads WHERE at<?').run(now-30*24*hour);
  db.prepare('INSERT INTO threads(thread,role,project,session,home,at) VALUES(?,?,?,?,?,?) ON CONFLICT DO UPDATE SET project=excluded.project,session=excluded.session,home=excluded.home,at=excluded.at').run(thread,role,project,session,home,now);
  return thread;
}
const nudged=(db,project,role,item)=>!!db.prepare('SELECT 1 FROM nudges WHERE project=? AND role=? AND item=?').get(project,role,item);
const under=(db,project,role,kind,now)=>db.prepare("SELECT count(*) AS n FROM nudges WHERE project=? AND role=? AND kind=? AND at>? AND item LIKE '#%'").get(project,role,kind,now-hour).n<caps[kind];
// The numbered row counts this notice toward its hourly limit.
function mark(db,project,role,kind,items,now) {
  for (const item of [...items,'#'+randomUUID()]) db.prepare('INSERT INTO nudges VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET kind=excluded.kind,at=excluded.at').run(project,role,item,kind,now);
}
// Tell one session about each item once, and keep the dashboard from repeating it.
function claimItems(db,project,role,kind,fresh,now) {
  const items=[...fresh.messages,...fresh.tasks];
  mark(db,project,role,kind,items,now);
  for (const item of items) db.prepare('INSERT OR IGNORE INTO notices VALUES(?,?)').run(item,now);
  return {messages:fresh.messages.length,tasks:fresh.tasks.length};
}
function untold(db,project,role,waiting) {
  const keep=list=>list.filter(item=>!nudged(db,project,role,item));
  return {messages:keep(waiting.messages),tasks:keep(waiting.tasks)};
}

// What to say when a turn ends, or nothing. Each reason is used once per message, task revision or user prompt.
function turnEnd(dir,q,now=Date.now()) {
  const {role,active}=q, cwd=q.project||q.cwd;
  const project=nearestLinked(dir,cwd);
  const wakes=role!=='codex' && ((role==='claude' && project?.wake===true) || !!q.plugin); // Its background hook covers everything but unfinished work.
  if (!project || !interactive(role,q.transcript,q.env)) return {};
  const waiting=pending(dir,project.cwd,project.project,role,now,'items');
  const peers=transact(dir,false,db=>db?others(db,project.project,role):[]);
  const unread=peers.some(peer=>pending(dir,project.cwd,project.project,peer,now,'items').messages.length);
  const joined=q.joined??usedBridge(q.transcript);
  return transact(dir,false,db=>{
    if (!db?.prepare('SELECT enabled FROM projects WHERE project=?').get(project.project)?.enabled) return {};
    db.exec(autoTables);
    db.prepare('DELETE FROM nudges WHERE at<?').run(now-30*24*hour);
    const session=noteThread(db,project.project,q,now);
    // A notice came, the user typed nothing, and a turn ended. So the notice started it.
    if (role!=='codex' && session) db.prepare('UPDATE threads SET woke=? WHERE thread=? AND nudged>woke').run(now,session);
    const id=project.project, say=text=>({reason:`${automatic} ${text}`});
    const tasks=db.prepare(allTasks+' WHERE project=?').all(id).filter(t=>!finished.includes(t.state));
    // Another session of this provider is already listening, so it takes what comes.
    const covered=!!openListeners(db,id,now)[role];
    if (!wakes && !covered && under(db,id,role,'told',now)) {
      const fresh=untold(db,id,role,waiting);
      if (fresh.messages.length+fresh.tasks.length) {
        return say(`${waitingText(claimItems(db,id,role,'told',fresh,now))} Read it with the crewfloor check tool and handle it now. If the user asked you to stop, or the tool is unavailable, just end your turn.`);
      }
    }
    if (joined) {
      const own=tasks.find(t=>t.state==='working' && worker(t)===role && !nudged(db,id,role,`own:${t.id}:${t.revision}`));
      // Parts of the user's goal that nobody works on, while no other part is under way.
      const parts=tasks.filter(t=>t.lead===role), part=parts.every(t=>t.state==='planning') && parts.find(t=>!nudged(db,id,role,`part:${t.id}:${t.revision}`));
      if (!own && part && under(db,id,role,'told',now)) {
        mark(db,id,role,'told',parts.map(t=>`part:${t.id}:${t.revision}`),now);
        return say('A goal from the user still has parts that no agent works on. Call the crewfloor check tool, then hand them out with assign_task or cancel the ones you do not need. If you need the user first, just end your turn.');
      }
      if (own && under(db,id,role,'told',now)) {
        mark(db,id,role,'told',[`own:${own.id}:${own.revision}`],now);
        return say('You accepted a shared task here and have not submitted it. If the work is finished, call the crewfloor submit_task tool. If you need the user, or another session has this task, just end your turn.');
      }
    }
    // A Codex chat that can be woken ends its turn. The user can type in it, and it costs nothing until something arrives.
    if (wakes || covered || (role==='codex' && wakeProven(db)) || !under(db,id,role,'standby',now)) return {};
    const away=t=>turn(t)!==role && [t.lead,worker(t)].includes(role);
    const handed=joined && tasks.find(t=>away(t) && !nudged(db,id,role,`await:${t.id}:${t.revision}`));
    if (handed) {
      mark(db,id,role,'standby',[`await:${handed.id}:${handed.revision}`,'standby'],now);
      return say(`A shared task is waiting for the other agent. ${waitText(role)}`);
    }
    const mode=options(db,id).standby;
    if (mode==='off' || role!=='codex' || !seenAt(db,id,role)) return {};
    // Ended again without anything arriving in between: the user or the agent chose to stop.
    const last=db.prepare("SELECT at FROM nudges WHERE project=? AND role=? AND item='standby'").get(id,role)?.at??0;
    if (active && !db.prepare('SELECT 1 FROM receipts WHERE reader=? AND delivered>=?').get(role,last)) return {};
    const recent=db.prepare('SELECT max(changed) AS at FROM tasks WHERE project=?').get(id).at??0;
    const hears=listeners(db,id,now), peerNear=peers.some(peer=>hears[peer] || (seenAt(db,id,peer) && now-seenAt(db,id,peer)<2*hour));
    // One note from the other agent is not shared work. A task or a reply is.
    const talk=unread?lastMessage(db,role):Math.min(lastMessage(db,role),Math.max(...peers.map(peer=>lastMessage(db,peer))));
    const go=mode==='always'?peerNear:joined && now-Math.max(recent,talk)<hour;
    if (!go) return {};
    mark(db,id,role,'standby',['standby'],now);
    return say(`${tasks.some(away)?'A shared task is still with the other agent':'Nothing is waiting, and this project shares work with the other agent'}. ${waitText(role)}`);
  });
}
// Numbers only. The words are in the tool result, which is marked as unverified.
function storyText(n,peer) {
  const parts=[n.open&&plural(n.open,'open task'),n.done&&`${plural(n.done,'task')} finished this week`,n.edits&&`${plural(n.edits,'file')} changed by ${peer.includes(' and ')?'the others':peer} in the last 4 hours`,n.notes&&plural(n.notes,'saved note')].filter(Boolean);
  return parts.length && `There is earlier work here: ${parts.join(', ')}. If the user's request builds on it, call the crewfloor catch_up tool once before you start. Skip it if the user wants a fresh, independent review.`;
}
// What an agent should know when the user sends a prompt: once per session that it is connected, later only new items.
// This does not use up the notice at the end of the turn, which still follows if the agent did not read them.
function promptStart(dir,q,now=Date.now()) {
  const {role}=q, project=nearestLinked(dir,q.project||q.cwd);
  const session=path.basename(String(q.transcript||'').replaceAll('\\','/'),'.jsonl');
  if (!project || !session || !interactive(role,q.transcript,q.env)) return {};
  const waiting=pending(dir,project.cwd,project.project,role,now,'items');
  return transact(dir,false,db=>{
    if (!db?.prepare('SELECT enabled FROM projects WHERE project=?').get(project.project)?.enabled) return {};
    db.exec(autoTables);
    const id=project.project, known=`session:${session}`, thread=noteThread(db,id,q,now);
    const fresh=Object.fromEntries(Object.entries(waiting).map(([kind,list])=>[kind,list.filter(item=>!nudged(db,id,role,'prompt:'+item))]));
    const chosen=leadOf(db,id), lead=chosen?.lead, told=`lead:${session}:${lead}:${chosen?.at}`;
    const led=lead && !q.auto && !nudged(db,id,role,told); // Crewfloor's own notice does not say who leads.
    const first=!nudged(db,id,role,known), items=[...fresh.messages,...fresh.tasks];
    if (q.auto && thread) db.prepare('UPDATE threads SET woke=? WHERE thread=?').run(now,thread);
    // The user came first, so what follows says nothing about the notice.
    else if (role!=='codex' && thread) db.prepare('UPDATE threads SET nudged=woke WHERE thread=? AND nudged>woke').run(thread);
    if (!first && !items.length && !led) return {};
    mark(db,id,role,'prompt',[known,...led?[told]:[],...items.map(item=>'prompt:'+item)],now);
    if (q.auto) return {}; // The prompt is Crewfloor's own notice, which says all of this.
    const peers=others(db,id,role), peer=namesOf(peers).join(' and ');
    return {context:[automatic,
      first && `This project is connected to ${peer} through the crewfloor tools. When the user wants shared work, use them to hand it over or answer. The user never has to carry messages.${peers.length>1?` Several agents share it, so name the one you mean: ${peers.join(' or ')}.`:''}`,
      led && (lead===role?`The user chose you to lead here. When a request is big enough to share, give ${peer} a part with create_task and review what comes back. Do small things yourself.`
        :`The user chose ${namesOf([lead])[0]} to lead here. Its tasks reach you by themselves. Work the user gives you directly stays yours.`),
      first && storyText(story(db,dir,project.cwd,id,role,now),peer),
      items.length && `${waitingText({messages:fresh.messages.length,tasks:fresh.tasks.length})} Read it with the crewfloor check tool before you start. The user's prompt comes first if they conflict.`].filter(Boolean).join(' ')};
  });
}
const lastMessage=(db,role)=>db.prepare("SELECT max(delivered) AS at FROM receipts WHERE reader=? AND item LIKE 'message:%'").get(role).at??0;

// Only the most recently used idle session takes new work. A busier one gets it when its own turn ends.
function claimWake(dir,me,now=Date.now()) {
  if (standbyRecords(dir,me.project,me.role).some(r=>r.id!==me.id && (standbyLive(r,now) || (r.busy && now-r.at<busyFor)) && (r.started>me.started || (r.started===me.started && r.id>me.id)))) return null;
  const waiting=pending(dir,me.cwd,me.project,me.role,now,'items');
  if (!waiting.messages.length && !waiting.tasks.length) return null;
  return transact(dir,false,db=>{
    if (!db?.prepare('SELECT enabled FROM projects WHERE project=?').get(me.project)?.enabled) return null;
    db.exec(autoTables);
    const seen=seenAt(db,me.project,me.role);
    if (waitRow(db,me.project,now)[me.role] || (seen>me.started+5000 && now-seen<busyFor) || !under(db,me.project,me.role,'wake',now)) return null;
    const fresh=untold(db,me.project,me.role,waiting);
    if (!fresh.messages.length && !fresh.tasks.length) return null;
    if (me.session) db.prepare('UPDATE threads SET nudged=? WHERE thread=?').run(now,me.session);
    return `${automatic} ${waitingText(claimItems(db,me.project,me.role,'wake',fresh,now))} Read it with the crewfloor check tool and handle it now. Your normal approval rules apply. When you finish, end your turn. Crewfloor keeps listening for you.`;
  });
}

// The user's own message from the dashboard. Moving the file first makes sure only one reader gets it.
function takeMessage(base,now=Date.now()) {
  const batch=`${base}.${randomUUID().replaceAll('-','')}.reading`;
  try { fs.renameSync(`${base}.msg`,batch); } catch { return null; }
  try {
    const text=now-fs.statSync(batch).mtimeMs<busyFor?fs.readFileSync(batch,'utf8').replace(/^\uFEFF/,'').trim():'';
    fs.writeFileSync(`${base}.receipt`,JSON.stringify({state:text?'Picked up':'Expired',event:'Stop',at:new Date(now).toISOString()}));
    return text?`The user sent this from their Crewfloor dashboard: ${text}`:null;
  } finally { fs.rmSync(batch,{force:true}); }
}

const timing={poll:2000,probe:5000,beat:20000,look:60000,life:8*hour};
// Whether shared work is with the other agent. The dashboard then shows this session as listening, not just finished.
function handedOver(dir,me) {
  return transact(dir,false,db=>!!db && db.prepare(allTasks+' WHERE project=?').all(me.project).some(t=>turn(t) && turn(t)!==me.role && [t.lead,worker(t)].includes(me.role)));
}
// Resolves with text to wake the session, or null when this listener is no longer needed.
function listen(dir,input,{times=timing,alive=()=>true,signal,plugin=false,role='claude'}={}) {
  const cwd=input.project||input.cwd, project=nearestLinked(dir,cwd);
  const session=path.basename(String(input.transcript_path||''),'.jsonl');
  // A project with its own listener does not need the one from the plugin.
  const ours=p=>!!p && (role!=='claude' || (plugin?!p.wake:true));
  if (!ours(project) || !/^[\w.-]{1,200}$/.test(session)) return Promise.resolve(null);
  const base=path.join(dir,session), file=`${base}.standby`, started=Date.now();
  const me={id:randomUUID(),project:project.project,cwd:project.cwd,role,session,started};
  const save=extra=>{ const temp=`${file}.${process.pid}.tmp`; fs.writeFileSync(temp,JSON.stringify({...me,at:Date.now(),...extra})); fs.renameSync(temp,file); };
  const mine=()=>{ try { return JSON.parse(fs.readFileSync(file,'utf8')).id===me.id; } catch (error) { return error.code!=='ENOENT' && null; } };
  const time=name=>fs.statSync(name,{throwIfNoEntry:false})?.mtimeMs??0;
  // Left behind when the PC stopped.
  for (const name of fs.readdirSync(dir)) if (name.endsWith('.standby') && started-(fs.statSync(path.join(dir,name),{throwIfNoEntry:false})?.mtimeMs??started)>24*hour) fs.rmSync(path.join(dir,name),{force:true});
  save();
  return new Promise(resolve=>{
    let stamp='', beat=started, probed=started, looked=0, errors=0;
    const end=(value,record)=>{
      clearInterval(timer);
      try { if (mine()) { if (record) save(record); else fs.rmSync(file,{force:true}); } } catch {}
      resolve(value);
    };
    const look=()=>{
      try {
        const now=Date.now();
        if (mine()===false) { clearInterval(timer); resolve(null); return; } // A newer turn of this session took over.
        // Any hook event after this one started means that the session is working again.
        if (time(`${base}.event`)>started) {
          const event=fs.readFileSync(`${base}.event`,'utf8').trim();
          if (event==='Interrupt') { end(null); return; }
          if (event && event!=='Stop') { end(null,{busy:true,started:now}); return; }
        }
        if (signal?.aborted || now-started>times.life || fs.existsSync(`${base}.fire`)) { end(null); return; }
        if (now-probed>=times.probe) { probed=now; if (!alive()) { end(null); return; } }
        if (now-beat>=times.beat) {
          beat=now;
          const still=nearestLinked(dir,cwd);
          if (!ours(still) || (role==='claude' && !plugin && !still.wake)) { end(null); return; }
          save();
        }
        const message=fs.existsSync(`${base}.msg`) && takeMessage(base,now);
        if (message) { end(message,{busy:true,started:now}); return; }
        const next=['bridge.sqlite','peer.sqlite'].map(name=>time(path.join(dir,name))).join();
        if (next!==stamp || now-looked>=times.look) {
          stamp=next; looked=now;
          const text=claimWake(dir,me,now);
          if (text) { end(text,{busy:true,started:now}); return; }
          const open=handedOver(dir,me);
          if (open!==me.open) { me.open=open; save(); }
        }
        errors=0;
      } catch { if (++errors>=5) end(null); }
    };
    const timer=setInterval(look,times.poll);
    look();
  });
}

// One provider hook event in, that provider's own answer out. Anything unexpected stays silent. The plugin uses this.
function hook(dir,role,event,env=process.env,now=Date.now()) {
  const name=event.hook_event_name, session=path.basename(String(event.transcript_path||'').replaceAll('\\','/'),'.jsonl');
  if (!namesOf([role])[0] || !['Stop','UserPromptSubmit','PostToolUse','Interrupt'].includes(name) || (event.agent_id && name!=='PostToolUse')) return {};
  if (!/^[\w.-]{1,200}$/.test(session) || !nearestLinked(dir,(role==='claude' && env.CLAUDE_PROJECT_DIR) || event.cwd)) return {};
  // The full app reports this session already, and says the same things.
  if (fs.existsSync(path.join(dir,session+'.hooked'))) return {};
  if (name==='PostToolUse') { noteEdits(dir,session,role,editedPaths(event),now); return {}; } // Helpers count too.
  // Other parts read here whether the session is working or idle.
  fs.writeFileSync(path.join(dir,session+'.event'),name);
  if (name==='Interrupt') return {};
  const q={role,cwd:event.cwd,joined:event.joined,project:role==='claude'?env.CLAUDE_PROJECT_DIR:undefined,transcript:event.transcript_path,active:event.stop_hook_active===true,auto:isNotice(event.prompt),plugin:true,env};
  if (name==='Stop') { const {reason}=turnEnd(dir,q,now); if (reason) fs.writeFileSync(path.join(dir,session+'.event'),'Stop:continue'); return reason?{decision:'block',reason}:{}; }
  if (name==='UserPromptSubmit') { const {context}=promptStart(dir,q,now); return context?{hookSpecificOutput:{hookEventName:name,additionalContext:context}}:{}; }
  return {};
}

module.exports={turnEnd,promptStart,hook,claimWake,listen,interactive,caps,
  // Shared with bridge-wake.cjs.
  isNotice,under,untold,claimItems,automatic,waitingText};
if (require.main===module) {
  const dir=path.join(require('node:os').homedir(),'.agent-office');
  const quit=()=>process.exit(0); // A problem here must never disturb the provider.
  let input;
  try { input=JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF+/,'')); } catch {}
  if (!input || typeof input!=='object') quit();
  const [,,step,kind]=process.argv, direct=step==='stop' || step==='prompt'?input.role:kind;
  if (!['codex','opencode'].includes(direct) && process.env.CLAUDE_PROJECT_DIR) input.project=process.env.CLAUDE_PROJECT_DIR; // The session's own folder. Its cwd can wander.
  const answer={stop:turnEnd,prompt:promptStart}[step];
  if (answer) {
    try { process.stdout.write(JSON.stringify(answer(input.dir||dir,input))); } catch { quit(); }
  } else if (step==='hook') {
    try { process.stdout.write(JSON.stringify(hook(dir,kind,input))); } catch { quit(); }
  } else if (step==='listen') {
    if (input.hook_event_name!=='Stop' || input.agent_id || (kind!=='opencode' && !interactive('claude'))) quit();
    // Windows does not end this process with its client. The closed output pipe shows that the client is gone.
    const gone=new AbortController();
    process.stdout.on('error',()=>gone.abort());
    listen(dir,input,{plugin:kind==='plugin',role:kind==='opencode'?kind:'claude',signal:gone.signal,alive:()=>process.stdout.write(' ') || true}).then(text=>{
      if (!text) quit();
      process.exitCode=2; // Claude Code reads standard error and wakes the session.
      process.stderr.write(text,()=>process.exit(2));
    },quit);
  }
}
