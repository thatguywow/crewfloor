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

const taskText={offered:'Offered',working:'In progress',submitted:'Ready for review',changes:'Changes requested',approved:'Approved',declined:'Declined',cancelled:'Cancelled'};
const openTask=t=>!['approved','declined','cancelled'].includes(t.state);
function taskStatus(t) {
  if (!t.waiting_for) return taskText[t.state]||t.state;
  const who=providerName(t.waiting_for);
  if (t.state==='working') return `${taskText.working} · accepted by ${who}`;
  const pending=t.state==='submitted'?'review pending':'not accepted';
  return `${taskText[t.state]||t.state} · waiting for ${who} · ${t.delivered_at?'delivered '+contactTime(t.delivered_at)+', '+pending:'not delivered yet'}`;
}
function connectionText(source,set,seen,listening) {
  if (listening) return 'Listening for the other agent now';
  const used=seen?' · last used '+contactTime(seen):'';
  // Earlier use is history. It does not show that a session is connected now.
  if (!set) return 'No current Crewfloor entry in this folder'+used;
  if (used) return 'Set up'+used;
  return source==='codex'?'Ready. Restart Codex in this folder. It must be a trusted project':'Ready. Restart Claude Code in this folder and allow the crewfloor server';
}
function contactTime(at) {
  return new Date(at).toLocaleString([],{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
}
function recoveryText(t) {
  if (t.quietWorker) {
    const who=providerName(t.worker);
    const status=`No bridge contact from ${who} in this folder for at least 15 minutes. Work may still be running.`;
    if (['starting','running'].includes(t.run?.status)) return status+' Check the active run before taking action.';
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
    <p>${providerName(t.lead)} leads · ${providerName(t.worker)} works · ${esc(taskStatus(t))}</p>
    ${runStatus(t).map(line=>`<p>${esc(line)}</p>`).join('')}
    ${t.recovery||t.quietWorker?`<p class="fine">${esc(recoveryText(t))}</p>`:''}
    <details><summary>Brief and results</summary><p class="fine">Written by the agents and not verified by Crewfloor.</p>
      <pre>${esc(t.brief)}</pre>${t.result?`<b>Result</b><pre>${esc(t.result)}</pre>`:''}${t.review?`<b>Review</b><pre>${esc(t.review)}</pre>`:''}</details>
    ${openTask(t)?`<div class="review-actions">
      ${t.recovery?.canRemind?`<button data-remind="${i}">Remind ${providerName(t.waiting_for)}</button>`:''}
      ${t.grant?`<button data-revoke="${i}">End approval</button>`:active?'':`<button data-approve="${i}">Approve runs</button>`}
      ${t.state==='submitted'||active?'':`<button data-lead="${i}">Make ${providerName(t.worker)} lead</button>`}
      <button data-cancel-task="${i}">Cancel task</button></div>`:''}</div>`;
}

// Keeps an open panel current. It redraws in place, and only when something visible changed, because agents check in often.
function livePanel(box,{read,html,wire,every,keepOpen=false}) {
  let shown='';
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
    const r=await read();
    if (r && !(quiet && busy())) draw(r);
    else if (!r && !shown) box.textContent='';
  }
  // Runs one user action with every button off, then shows the result.
  async function run(work,note) {
    for (const b of box.querySelectorAll('button')) b.disabled=true;
    const done=await work();
    if (done) {
      shown='';
      await load();
      if (done.notes?.length) alert(done.notes.join('\n'));
      if (note||done.message) toast(note||done.message);
    } else for (const b of box.querySelectorAll('button')) b.disabled=false;
  }
  load();
  const timer=setInterval(()=>{
    if (!box.isConnected || !dialog.open) clearInterval(timer);
    else if (!document.hidden && !busy()) load(true);
  },every);
  return load;
}

const connectNote='Connect adds one entry to .mcp.json and .codex/config.toml in this folder and allows both agents to coordinate here. Existing entries are kept, with a backup. Each provider may still ask you to allow the server once.';
const connectDone='Connected. Restart open Codex and Claude Code sessions in this folder.';

const bridgeRequest=(anchor,cwd,op,fields={})=>panelRequest(anchor,{action:'bridge',cwd,op,...fields});
async function panelRequest(anchor,body) {
  if (demo || sharing || !dialog.open || !anchor?.isConnected) return;
  const r=await cmdRaw(body);
  // A slow response must never act on a different project or a demo panel.
  if (!anchor.isConnected || demo || sharing || !dialog.open) return;
  $('#reviewNotice').textContent=r.ok?'':r.message||'Crewfloor did not answer. Try again.';
  return r.ok?r:undefined;
}

const isLinked=r=>!!(r.enabled && r.configured?.codex && r.configured?.claude);
function bridgeHtml(r) {
  const tasks=r.tasks||[], set=r.configured||{}, linked=isLinked(r);
  return `${r.enabled?['codex','claude'].map(s=>`<p><b>${providerName(s)}</b> · ${esc(connectionText(s,set[s],r.seen?.[s],r.listening?.[s]))}</p>`).join(''):''}
      ${linked?'':`<p class="fine">${connectNote}</p>`}
      <div class="review-actions">${linked?'':'<button id="bridgeConnect" class="primary">Connect Codex and Claude Code</button>'}
        ${r.enabled?'<button id="bridgeRefresh">Refresh</button><button id="bridgeOff">Disconnect</button>':''}</div>
      ${linked?'':'<details class="review-item" id="bridgeSetup"><summary>Set up by hand instead</summary><div></div></details>'}
      ${tasks.map(taskCard).join('')||`<p class="empty">${r.enabled?'No shared tasks yet. Try telling either agent: “Work with '+(r.seen?.claude&&!r.seen?.codex?'Codex':'the other agent')+' on this. You lead and review.”':'Not connected. Nothing is shared.'}</p>`}`;
}

function showBridge(cwd) {
  if (!cwd || demo || sharing) return;
  showPanel('Agent bridge',`
    <p class="proj-path">${esc(cwd)}</p>
    <p class="fine">Codex and Claude Code can share tasks and updates in this folder. Tell either one what you want and who should lead. The other does the work, and the lead reviews it.</p>
    <div id="bridgeBody" aria-live="polite">Loading…</div>`);
  const box=$('#bridgeBody');
  const wire=(r,run)=>{
    const tasks=r.tasks||[], linked=isLinked(r);
    const act=(op,fields={},note)=>run(()=>bridgeRequest(box,cwd,op,fields),note);
    if (!linked) $('#bridgeConnect').onclick=()=>act('connect',{},connectDone);
    if (r.enabled) {
      $('#bridgeRefresh').onclick=()=>load();
      $('#bridgeOff').onclick=()=>{ if (confirm('Disconnect both agents in this folder? Approvals end. Tasks are kept.')) act('disconnect',{},'Disconnected.'); };
    }
    const setup=$('#bridgeSetup');
    if (setup) setup.ontoggle=async()=>{
      const slot=setup.querySelector('div');
      if (!setup.open || slot.childElementCount) return;
      const s=await bridgeRequest(slot,cwd,'setup');
      if (!s) return;
      slot.innerHTML=`<p class="fine">Add the text yourself, restart both sessions, then turn sharing on. Paths are specific to this PC, so keep them out of Git.</p>
        ${r.enabled?'':'<button id="bridgeOn">Turn on without editing files</button>'}
        <b>Codex · .codex/config.toml in the project folder. Codex must trust the project</b><pre>${esc(s.codex)}</pre>
        <b>Claude Code · .mcp.json in the project folder</b><pre>${esc(s.claude)}</pre>`;
      if ($('#bridgeOn')) $('#bridgeOn').onclick=()=>act('enable',{},'Sharing is on for this project.');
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
  const load=livePanel(box,{read:()=>bridgeRequest(box,cwd,'list'),html:bridgeHtml,wire,every:4000});
}

function approveRuns(cwd,t) {
  showPanel('Approve runs',`
    <p class="proj-path">${esc(cwd)}</p>
    <b>${esc(t.title)}</b><pre>${esc(t.brief)}</pre>
    <p class="fine">Crewfloor can start ${providerName(t.waiting_for)} next, then the other provider when the task passes to it. Each run uses that provider's quota or credit and can edit this folder under the usual launch settings. The approval ends after the runs are used, after a failure, or in 24 hours. An unattended run can pass work only if your own provider settings already allow the bridge tools.</p>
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
