// User controls for the agent bridge. Runs are approved here and nowhere else.
const readiness={};
const originText={path:'on PATH',inherited:'on the PATH this server inherited, but not on your saved PATH. It may disappear after a restart',
  saved:'on your saved PATH. This server started with an older one',folder:'in a standard install folder'};
const launchText={ready:'Last launch worked',untested:'Sign-in not checked. The first launch will show it','sign-in':'Last launch was rejected. Sign in with the CLI'};
function readinessNote(source) {
  const r=readiness[source];
  if (!r || r.status!=='found') return '';
  return 'Found '+(originText[r.origin]||'')+'. '+(launchText[r.launch]||'')+'.';
}

const taskText={planning:'Planning',offered:'Offered',working:'In progress',submitted:'Ready for review',changes:'Changes requested',approved:'Approved',declined:'Declined',cancelled:'Cancelled'};
const openTask=t=>!['approved','declined','cancelled'].includes(t.state);
function taskStatus(t) {
  if (!t.waiting_for) return taskText[t.state]||t.state;
  const who=providerName(t.waiting_for);
  if (t.state==='planning') return `${taskText.planning} · ${who} ${t.delivered_at?'read the goal and hands out this part':'has not read the goal yet'}`;
  if (t.state==='working') return `${taskText.working} · accepted by ${who}`;
  const pending=t.state==='submitted'?'review pending':'not accepted';
  return `${taskText[t.state]||t.state} · waiting for ${who} · ${t.delivered_at?'delivered '+contactTime(t.delivered_at)+', '+pending:'not delivered yet'}`;
}
function connectionText(source,set,seen,listening) {
  if (listening) return 'Listening now';
  const used=seen?' · last used '+contactTime(seen):'';
  // Earlier use is history. It does not show that a session is connected now.
  if (!set) return 'No current Crewfloor entry in this folder'+used;
  if (used) return 'Set up'+used;
  if (source==='opencode') return 'Restart it in this folder';
  return source==='codex'?'Restart it in this folder. Codex must trust the project':'Restart it in this folder, then allow the crewfloor server';
}
function contactTime(at) {
  return new Date(at).toLocaleString([],{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
}
function recoveryText(t) {
  if (t.quietWorker) {
    const who=providerName(t.worker);
    const status=`No bridge contact from ${who} in this folder for at least 15 minutes. Work may still be running.`;
    if (['starting','running'].includes(t.run?.status)) return status+' Check the active run before taking action.';
    if (t.worker==='opencode') return status+' Ask OpenCode to continue. If the session has stopped, cancel the task and start it again.';
    const retry=t.grant?'end the current approval and choose Approve runs':'choose Approve runs';
    return status+` Ask ${who} to continue. If the session has stopped, ${retry} to offer the task again.`;
  }
  const r=t.recovery;
  if (!r) return '';
  const who=providerName(t.waiting_for);
  const what=t.state==='submitted'?'Review pending':'Handoff pending';
  const next=r.remindedAt?'Reminder requested '+contactTime(r.remindedAt)+'.':
    r.canRemind?'One reminder can reach the open session after a tool call. It starts no run.':
    `No active session can take a reminder. Ask ${who} to check Crewfloor in this folder.`;
  return `${what} since ${contactTime(r.since)}. ${next}`;
}
function runStatus(t) {
  const parts=[];
  if (t.run) parts.push(`Last run · ${providerName(t.run.provider)} · ${t.run.status}${t.run.detail?' · '+t.run.detail:''}`);
  if (t.grant) parts.push(`Approved · ${t.grant.left} run(s) left · ${t.grant.minutes} min each${t.grant.usd?' · Claude cap $'+t.grant.usd:''}`);
  if (t.grant && t.blocked) parts.push(t.blocked);
  return parts;
}
function taskCard(t,i) {
  const active=t.run && ['starting','running'].includes(t.run.status);
  return `<div class="review-item"><b>${esc(t.title)}</b>
    <p>${providerName(t.lead)} leads · ${providerName(t.worker)} works · ${esc(taskStatus(t))}${t.created_by==='user'?' · started by you':''}</p>
    ${runStatus(t).map(line=>`<p>${esc(line)}</p>`).join('')}
    ${t.recovery||t.quietWorker?`<p class="fine">${esc(recoveryText(t))}</p>`:''}
    <details><summary>Brief and results</summary><p class="fine">${t.created_by==='user'?'You wrote the brief. Results come from the agents':'Written by the agents'} and ${t.created_by==='user'?'are ':''}not verified by Crewfloor.</p>
      <pre>${esc(t.brief)}</pre>${t.result?`<b>Result</b><pre>${esc(t.result)}</pre>`:''}${t.review?`<b>Review</b><pre>${esc(t.review)}</pre>`:''}</details>
    ${openTask(t)?`<div class="review-actions">
      ${t.recovery?.canRemind?`<button data-remind="${i}">Remind ${providerName(t.waiting_for)}</button>`:''}
      ${t.grant?`<button data-revoke="${i}">End approval</button>`:active||t.waiting_for==='opencode'||t.state==='planning'?'':`<button data-approve="${i}">Approve runs</button>`}
      ${['submitted','planning'].includes(t.state)||active?'':`<button data-lead="${i}">Make ${providerName(t.worker)} lead</button>`}
      <button data-cancel-task="${i}">Cancel task</button></div>`:''}</div>`;
}

// Keeps an open panel current. It redraws in place, and only when something visible changed, because agents check in often.
function livePanel(box,{read,html,wire,every,keepOpen=false}) {
  let shown='', took=0, last=0, reading=false, problem=''; // What went wrong with the last action stays visible until the next one.
  // Leave long text alone while the user is reading it, and everything while an action is running.
  const busy=()=>box.querySelector(keepOpen?'button:disabled':'details[open], button:disabled');
  function draw(r) {
    const next=html(r);
    if (next===shown) return;
    shown=next;
    const focused=box.contains(document.activeElement)?document.activeElement.outerHTML:'';
    const opened=keepOpen && box.querySelector('details')?.open;
    box.innerHTML=next;
    if (opened && box.querySelector('details')) box.querySelector('details').open=true;
    if (focused) [...box.querySelectorAll('button')].find(b=>b.outerHTML===focused)?.focus();
    wire(r,run);
  }
  async function load(quiet=false) {
    if (!quiet) problem='';
    const began=Date.now();
    reading=true;
    const r=await read(quiet);
    reading=false; last=Date.now(); took=last-began;
    if (r && problem && box.isConnected) $('#reviewNotice').textContent=problem;
    if (r && !(quiet && busy())) draw(r);
    else if (!r && !shown) box.textContent='';
  }
  // Runs one user action with every button off, then shows the result.
  async function run(work,note) {
    for (const b of box.querySelectorAll('button')) b.disabled=true;
    problem='';
    const done=await work();
    if (done) {
      shown='';
      await load();
      if (done.notes?.length) alert(done.notes.join('\n'));
      if (note||done.message) toast(note||done.message);
    } else {
      if (box.isConnected) problem=$('#reviewNotice').textContent;
      for (const b of box.querySelectorAll('button')) b.disabled=false;
    }
  }
  load();
  const timer=setInterval(()=>{
    if (!box.isConnected || !dialog.open) clearInterval(timer);
    // On a busy PC an answer takes longer, so ask less often. Never ask twice at once.
    else if (!document.hidden && !reading && !busy() && Date.now()-last>=took*4) load(true);
  },every);
  return load;
}

const connectNote='Connect changes only the files of the agents you choose, in this folder: .mcp.json and .claude/settings.local.json for Claude Code, .codex/config.toml for Codex, .opencode/plugins/crewfloor.js for OpenCode. The agents can then share work here and answer each other without you, which uses their normal quota. Existing entries are kept, with a backup. Each provider may still ask you to allow the server once.';
const connectDone='Connected. Restart the open sessions of these agents in this folder once.';
const allAgents=['codex','claude','opencode'];
const crewOf=r=>r.crew?.length?r.crew:['codex','claude'];
const crewNames=list=>list.map(providerName).join(', ').replace(/, ([^,]*)$/,' and $1');
// Any two or all three. OpenCode 2 is found by its settings folder, which says nothing about whether it is signed in.
const crewPicker=(crew,status=()=>'',listens=()=>'')=>`<div id="crewPick">${allAgents.map(s=>{
  const on=crew.includes(s), text=on&&status(s)||(s==='opencode'?'Version 2 or later':'');
  return `<div class="crew-row"><label><input type="checkbox" data-crew="${s}" ${on?'checked':''}><b>${providerName(s)}</b><span ${text==='Listening now'?'class="verified"':''}>${esc(text)}</span></label>${on?listens(s):''}</div>`;
}).join('')}</div>`;
// Before the first connection, tick the two agents that were used on this PC. With one or three of them the user decides.
const suggestCrew=(r,used,openCode)=>{
  const crew=crewOf(r), found=allAgents.filter(s=>s==='opencode'?openCode:used.includes(s));
  return r.enabled || Object.keys(r.seen||{}).length || crew.join()!=='codex,claude' || found.length!==2?crew:found;
};
const pickedCrew=box=>[...box.querySelectorAll('[data-crew]')].filter(i=>i.checked).map(i=>i.dataset.crew);
// The chosen agents take part, one leads and the others work. An agent that is not chosen is never offered.
const pairOptions=crew=>[...crew].sort((a,b)=>(b==='claude')-(a==='claude')).map(lead=>[lead,crew.filter(s=>s!==lead)]).filter(([,rest])=>rest.length)
  .map(([lead,rest])=>`<option value="${lead}:${rest.length>1?'all':rest[0]}">${providerName(lead)} leads, ${crewNames(rest)} ${rest.length>1?'work':'works'}</option>`).join('');
const introText=(linked,lead)=>linked?(lead?`Ready. ${providerName(lead)} leads. `:'Ready. ')+'Each agent listens once you have written to it in this folder. Ask one of them to involve another, or start a task here.'
  :'Your agents can share tasks and updates in this folder. One leads, the others work, and the lead reviews it.';
const wakeNote='This project was connected before idle agents could be woken. Update it once, and Claude Code hears the other agent even after its turn has ended.';
const standbyText={shared:'during shared work',always:'whenever another agent is around',off:'never'};
const standbyNote={shared:'',
  always:'Crewfloor wakes Codex when something arrives. An older Codex version waits after every turn instead. To give it something else then, press Stop in Codex first.',
  off:'Codex reads what is waiting when its turn ends, but nothing wakes it.'};
// Where a new task goes first, and whether anyone has to do something for it to move.
function startedText(r) {
  if (r.lead) return `${providerName(r.lead)} leads now, ${crewNames(r.helpers)} ${r.helpers.length>1?'help':'helps'}. No task needed. Write to ${providerName(r.lead)} when you have one.`;
  const who=providerName(r.worker);
  return r.heard?`Started. ${who} is listening and takes it now.`:`Started. ${who} takes it when its current turn ends. If it is idle, send it any message once.`;
}

const bridgeRequest=(anchor,cwd,op,fields={},quiet=false)=>panelRequest(anchor,{action:'bridge',cwd,op,...fields},quiet);
// A quiet request is the panel's own refresh. It comes again in seconds, so a failure is not the user's concern.
async function panelRequest(anchor,body,quiet=false) {
  if (demo || sharing || !dialog.open || !anchor?.isConnected) return;
  const r=await cmdRaw(body);
  // A slow response must never act on a different project or a demo panel.
  if (!anchor.isConnected || demo || sharing || !dialog.open) return;
  if (r.ok || !quiet) $('#reviewNotice').textContent=r.ok?'':r.message||'Crewfloor did not answer. Try again.';
  return r.ok?r:undefined;
}

const isLinked=r=>!!(r.enabled && crewOf(r).every(s=>r.configured?.[s]));
function bridgeHtml(r) {
  const tasks=r.tasks||[], set=r.configured||{}, linked=isLinked(r), crew=crewOf(r), claude=crew.includes('claude'), mode=r.standby||'shared';
  const done=tasks.map((t,i)=>openTask(t)?'':taskCard(t,i)).filter(Boolean);
  // One list: the tick connects an agent, the text beside it shows what is known about it.
  const status=s=>r.enabled?connectionText(s,set[s],r.seen?.[s],r.listening?.[s]):'';
  // How each agent hears the others. Only Codex has a choice. Who leads makes no difference, because both sides wait for each other.
  const listens=s=>!linked?'':s==='codex'?`<p>Listens <select id="standby" aria-label="When Codex listens">${Object.entries(standbyText).map(([k,v])=>`<option value="${k}" ${k===mode?'selected':''}>${v}</option>`).join('')}</select></p>${standbyNote[mode]?`<p>${standbyNote[mode]}</p>`:''}`
    :s==='opencode'||set.wake?'<p>Listens in the background, without using tokens</p>':'';
  return `<div class="review-item"><b>Agents in this folder</b>${crewPicker(linked||r.enabled?crew:r.suggested||crew,status,listens)}
        ${linked?'':`<p class="fine">${connectNote}</p>`}
        ${linked&&claude&&!set.wake?`<p>${wakeNote}</p>`:''}
        <div class="review-actions">${linked?'':'<button id="bridgeConnect" class="primary">Connect</button>'}
          ${linked&&claude&&!set.wake?'<button id="bridgeWake" class="primary">Update this project</button>':''}
          ${r.enabled?'<button id="bridgeOff">Disconnect all</button>':''}</div></div>
      ${linked?'':'<details class="review-item" id="bridgeSetup"><summary>Set up by hand instead</summary><div></div></details>'}
      ${tasks.map((t,i)=>openTask(t)?taskCard(t,i):'').join('')}
      ${done.length?`<details class="review-item"><summary>Finished tasks · ${done.length}</summary>${done.join('')}</details>`:tasks.length?'':`<p class="empty">${r.enabled?'No shared tasks yet.':'Not connected. Nothing is shared.'}</p>`}`;
}

function showBridge(cwd) {
  if (!cwd || demo || sharing) return;
  showPanel('Agent bridge',`
    <p class="proj-path">${esc(cwd)}</p>
    <p class="fine" id="bridgeIntro">${introText()}</p>
    <form id="bridgeStart" hidden><label for="startBrief">What should they work on together? · optional</label>
      <textarea id="startBrief" rows="3" maxlength="6000" placeholder="Goal, files and what done looks like"></textarea>
      <label for="startLead">Who leads and who does the work</label><div class="lead-row"><select id="startLead"></select>
        <button class="primary">Start</button></div><p id="startNote" class="fine verified" role="status"></p></form>
    <div id="bridgeBody" aria-live="polite">Loading…</div>`);
  const box=$('#bridgeBody'), form=$('#bridgeStart');
  form.onsubmit=async e=>{
    e.preventDefault();
    const field=$('#startBrief'), button=form.querySelector('button');
    button.disabled=true; $('#startNote').textContent='';
    const r=await bridgeRequest(form,cwd,'start',{...Object.fromEntries($('#startLead').value.split(':').map((s,i)=>[['lead','worker'][i],s])),brief:field.value});
    button.disabled=false;
    if (r) { field.value=''; load(); $('#startNote').textContent=startedText(r); }
  };
  const wire=(r,run)=>{
    const tasks=r.tasks||[], linked=isLinked(r);
    // The form is outside the redrawn part, so typing is never lost.
    form.hidden=!linked; $('#bridgeIntro').textContent=introText(linked,r.lead);
    const pairs=pairOptions(crewOf(r)), select=$('#startLead');
    if (select.dataset.pairs!==pairs) {
      const lead=select.value.split(':')[0]||r.lead;
      select.innerHTML=pairs; select.dataset.pairs=pairs;
      const same=[...select.options].find(o=>o.value.startsWith(lead+':'));
      if (lead && same) select.value=same.value;
    }
    const act=(op,fields={},note)=>run(()=>bridgeRequest(box,cwd,op,fields),note);
    const few=()=>run(async()=>{ $('#reviewNotice').textContent='Choose at least two agents.'; });
    if (!linked) $('#bridgeConnect').onclick=()=>{
      const agents=pickedCrew($('#crewPick'));
      if (agents.length<2) few(); else act('connect',{agents},connectDone);
    };
    // Once connected, a tick takes effect at once. If that fails, it goes back to what is really connected.
    if (linked) $('#crewPick').onchange=async e=>{
      const tick=e.target;
      if (!tick.dataset.crew) return;
      const on=tick.checked, who=providerName(tick.dataset.crew), agents=pickedCrew($('#crewPick'));
      for (const i of box.querySelectorAll('[data-crew]')) i.disabled=true;
      await (agents.length<2?few():act('connect',{agents},on?`${who} added. Restart its session in this folder once.`:`${who} removed from this folder.`));
      if (!tick.isConnected) return;
      tick.checked=!on;
      for (const i of box.querySelectorAll('[data-crew]')) i.disabled=false;
    };
    if ($('#bridgeWake')) $('#bridgeWake').onclick=()=>act('connect',{},'Updated. Claude Code listens after its next turn here.');
    if ($('#standby')) $('#standby').onchange=e=>act('standby',{mode:e.target.value},'Saved. It applies when Codex ends its next turn.');
    if (r.enabled) {
      $('#bridgeOff').onclick=()=>{ if (confirm('Disconnect the agents in this folder? Approvals end. Tasks are kept.')) act('disconnect',{},'Disconnected.'); };
    }
    const setup=$('#bridgeSetup');
    if (setup) setup.ontoggle=async()=>{
      const slot=setup.querySelector('div');
      if (!setup.open || slot.childElementCount) return;
      const s=await bridgeRequest(slot,cwd,'setup');
      if (!s) return;
      slot.innerHTML=`<p class="fine">Add the text yourself, restart the sessions, then turn sharing on. Paths are specific to this PC, so keep them out of Git.</p>
        ${r.enabled?'':'<button id="bridgeOn">Turn on without editing files</button>'}
        <b>Codex · .codex/config.toml in the project folder. Codex must trust the project</b><pre>${esc(s.codex)}</pre>
        <b>Claude Code · .mcp.json in the project folder</b><pre>${esc(s.claude)}</pre>
        <b>OpenCode 2 · .opencode/plugins/crewfloor.js in the project folder</b><pre>${esc(s.opencode)}</pre>
        <b>Optional, wakes an idle Claude Code session · .claude/settings.local.json</b><pre>${esc(s.wake)}</pre>`;
      if ($('#bridgeOn')) $('#bridgeOn').onclick=()=>act('enable',{agents:pickedCrew($('#crewPick'))},'Sharing is on for this project.');
    };
    box.onclick=e=>{
      const d=e.target.closest('button')?.dataset;
      if (!d) return;
      const pick=i=>tasks[Number(i)];
      if (d.remind) { const t=pick(d.remind); act('remind',{task:t.id,revision:t.revision,role:t.waiting_for}); }
      if (d.approve) approveRuns(cwd,pick(d.approve));
      if (d.revoke) act('revoke',{task:pick(d.revoke).id},'Approval ended. A run in progress continues until it finishes or you stop it.');
      if (d.lead) { const t=pick(d.lead); if (confirm(`Make ${providerName(t.worker)} the lead? ${providerName(t.lead)} becomes the worker and must accept the task.`)) act('lead',{task:t.id,revision:t.revision,lead:t.worker},'Lead switched.'); }
      if (d.cancelTask) { const t=pick(d.cancelTask); if (confirm('Cancel this shared task?')) act('cancel',{task:t.id,revision:t.revision},'Task cancelled.'); }
    };
  };
  const load=livePanel(box,{read:async quiet=>{
    const r=await bridgeRequest(box,cwd,'list',{},quiet);
    return r && {...r,suggested:suggestCrew(r,[...agents,...projects].map(a=>a.source),openCode)};
  },html:r=>`${bridgeHtml(r)}<!--${esc(r.lead||'')}-->`,wire,every:4000}); // A new lead changes the line above, so it counts as a change.
}

function approveRuns(cwd,t) {
  showPanel('Approve runs',`
    <p class="proj-path">${esc(cwd)}</p>
    <b>${esc(t.title)}</b><pre>${esc(t.brief)}</pre>
    <p class="fine">Crewfloor can start ${providerName(t.waiting_for)} next, then the other agent when the task passes to it. It cannot start OpenCode, so keep a session of it open. Each run uses that provider's quota or credit and can edit this folder under the usual launch settings. The approval ends after the runs are used, after a failure, or in 24 hours. An unattended run can pass work only if your own provider settings already allow the bridge tools.</p>
    ${t.state==='working'?`<div class="err-note">${providerName(t.waiting_for)} already accepted this task. Approving offers it again. Continue only if that session has stopped.</div>`:''}
    <div class="review-pair">
      <div><label for="runCount">Runs in total</label><select id="runCount">${[1,2,3,4,5,6].map(n=>`<option ${n===2?'selected':''}>${n}</option>`).join('')}</select></div>
      <div><label for="runMinutes">Minutes per run</label><select id="runMinutes">${[5,10,20,30,60].map(n=>`<option ${n===20?'selected':''}>${n}</option>`).join('')}</select></div>
    </div>
    <label for="runUsd">Claude spending cap per run in USD · 0 for none</label>
    <input id="runUsd" type="number" min="0" max="25" step="0.5" value="2">
    <p class="fine">Claude Code applies this cap to its own estimate and can pass it slightly. Codex has no matching option, so only the time and run limits apply to it.</p>
    <label><input id="runResume" type="checkbox"> Continue the latest session in this folder if there is one</label>
    <div class="review-actions"><button id="runBack">Back</button><button id="runApprove" class="primary">Approve</button></div>`);
  $('#runBack').onclick=()=>showBridge(cwd);
  $('#runApprove').onclick=async()=>{
    const button=$('#runApprove');
    button.disabled=true;
    const done=await bridgeRequest(button,cwd,'grant',{task:t.id,revision:t.revision,runs:Number($('#runCount').value),
      minutes:Number($('#runMinutes').value),usd:Number($('#runUsd').value),resume:$('#runResume').checked});
    if (done) { showBridge(cwd); toast('Approved. The next run starts when a provider is ready.'); }
    else button.disabled=false;
  };
}
