// Lets OpenCode (version 2) take part in a connected project. OpenCode loads it from .opencode/plugins/crewfloor.js.
// It adds the crewfloor tools, tells the bridge when a session works or rests, and wakes a resting session.
// All decisions are made in bridge-turn.cjs, the same way as for the other agents. Notices are fixed text, never
// words from another agent, and OpenCode keeps its own approval rules. Nothing here starts a session.
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const here=name=>fileURLToPath(new URL(name,import.meta.url));
const label='Crewfloor: something is waiting from another agent or from you';
const ended=['session.execution.succeeded','session.execution.failed','session.execution.interrupted'];

// Runs one step of bridge-turn.cjs in Node, because OpenCode itself may run on something else.
function run(args,input,limit) {
  let child;
  const done=new Promise(resolve=>{
    let out='', err='', timer;
    const finish=code=>{ clearTimeout(timer); resolve({code,out,err}); };
    try { child=spawn('node',['--no-warnings',here('./bridge-turn.cjs'),...args],{windowsHide:true,stdio:['pipe','pipe','pipe']}); }
    catch { finish(null); return; }
    child.on('error',()=>finish(null));
    child.on('close',finish);
    child.stdout.on('data',part=>{ out=(out+part).slice(-65536); });
    child.stderr.on('data',part=>{ err=(err+part).slice(-65536); });
    child.stdin.on('error',()=>{});
    child.stdin.end(JSON.stringify(input));
    if (limit) timer=setTimeout(()=>child.kill(),limit);
  });
  return {done,stop:()=>child?.kill()};
}
const answer=reply=>{ try { return JSON.parse(reply.out); } catch { return {}; } };

export function crewfloor(project) {
  return {id:'crewfloor.bridge',async setup(ctx) {
    const folder=ctx.location.directory, sessions=new Map(), latest=new Map();
    let closed=false;
    // Every folder has its own copy of this plugin, but events may arrive from all of them. A helper works for its lead.
    async function find(id) {
      const known=sessions.get(id);
      if (known) return known;
      let info; try { info=await ctx.session.get({sessionID:id}); } catch { return null; }
      if (!info) return null;
      const session={id,ours:info.location?.directory===folder,helper:!!info.parentID,used:false,woken:false,listener:null};
      return sessions.get(id)??(sessions.set(id,session),session);
    }
    const tell=(session,name,more={})=>run(['hook','opencode'],{hook_event_name:name,cwd:project,transcript_path:session.id+'.jsonl',joined:session.used,...more},8000).done.then(answer);
    async function wake(session,text) {
      if (closed) return;
      session.woken=true;
      const input={sessionID:session.id,text};
      try { await ctx.session.synthetic({...input,description:label}); } catch { session.woken=false; }
    }
    function rest(session) {
      const listener=session.listener=run(['listen','opencode'],{hook_event_name:'Stop',cwd:project,transcript_path:session.id+'.jsonl'});
      listener.done.then(reply=>{
        if (session.listener===listener) session.listener=null;
        // Also when the user was quicker. The notice then joins the turn that is running, so it is never lost.
        if (reply.code===2 && reply.err.trim()) return wake(session,reply.err.trim());
      });
    }
    // A listener ends by itself when it sees that its session works again, and leaves a clean record. This is only a fallback.
    const quiet=session=>{ const old=session.listener; session.listener=null; if (old) setTimeout(old.stop,5000).unref?.(); };
    async function onEvent(event) {
      const session=await find(event.data?.sessionID);
      if (!session?.ours || session.helper || closed) return;
      if (event.type==='session.execution.started') { quiet(session); return; }
      if (!ended.includes(event.type)) return;
      quiet(session);
      // After Esc or an error only the user continues. Waking it could repeat the same error.
      if (event.type!=='session.execution.succeeded') { session.woken=false; await tell(session,'Interrupt'); return; }
      const {reason}=await tell(session,'Stop');
      session.woken=false;
      if (closed || latest.get(session.id)!==event) return; // It already works again.
      if (reason) await wake(session,reason); else rest(session);
    }

    await ctx.mcp.transform(editor=>{
      if (editor.get('crewfloor')) return; // Set up by hand.
      editor.set('crewfloor',{type:'local',command:['node','--no-warnings',here('./bridge-mcp.cjs'),'--role','opencode','--project',project],codemode:false});
    });
    // Before the first step of a turn: what the agent should know. OpenCode marks this hook as experimental.
    try {
      await ctx.session.hook('experimental.step',async event=>{
        if (!event.first) return;
        const session=await find(event.sessionID);
        if (!session?.ours || session.helper) return;
        const reply=await tell(session,'UserPromptSubmit',{prompt:session.woken?'[Automatic Crewfloor notice, not typed by the user.]':''});
        const text=reply.hookSpecificOutput?.additionalContext;
        if (text) event.messages.push({text,description:'Crewfloor: this project is connected'});
      });
    } catch {}
    await ctx.tool.hook('execute.after',async event=>{
      const session=await find(event.sessionID);
      if (!session?.ours) return;
      if (event.tool.startsWith('crewfloor_')) session.used=true;
      if (event.status!=='completed') return;
      const input=event.input??{};
      const helper=session.helper?{agent_id:session.id}:{};
      if ((event.tool==='edit' || event.tool==='write') && typeof input.path==='string') {
        const file=path.resolve(folder,input.path);
        if (fs.existsSync(file)) void tell(session,'PostToolUse',{tool_name:'Write',tool_input:{file_path:file},...helper});
      } else if (event.tool==='patch' && typeof input.patchText==='string') void tell(session,'PostToolUse',{tool_name:'apply_patch',tool_input:{command:input.patchText},cwd:folder,...helper});
    });

    const events=ctx.event.subscribe({types:['session.execution.started',...ended]})[Symbol.asyncIterator]();
    let last=Promise.resolve();
    void (async()=>{
      // One after the other, so a quick start and end cannot overtake each other.
      try { for (;;) { const {done,value}=await events.next(); if (done || closed) return; latest.set(value.data?.sessionID,value); last=last.then(()=>onEvent(value)).catch(()=>{}); } } catch {}
    })();
    return ()=>{ closed=true; for (const session of sessions.values()) session.listener?.stop(); void events.return?.()?.catch?.(()=>{}); };
  }};
}
