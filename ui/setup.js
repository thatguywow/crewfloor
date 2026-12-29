// The Setup page shows what is known about this PC and one project, and names one next action.
// It reports evidence only. Unknown stays unknown, and checking changes nothing.
// One provider is enough. Connecting two is a separate choice, so it only counts after the user made it.
const setupProviders=['codex','claude'];
const setupNames=list=>list.map(providerName).join(', ').replace(/, ([^,]*)$/,' and $1');
// The agents of the chosen project. OpenCode can be one of them, but this page checks only the first two on this PC.
const setupCrew=b=>b?.crew?.length?b.crew:setupProviders;
// The user chose to connect if sharing is on or the project files hold the entry that this PC writes. Any other entry may
// come from a teammate. It counts only while the connection cannot be read, and only if there are two agents to connect.
const setupChosen=s=>{ const b=s.project?.bridge; return !!(b?b.enabled||b.configured.codex||b.configured.claude||b.configured.opencode:s.project?.entry && setupPair(s)); };
// Two agents to connect. OpenCode counts once its folders exist here.
const setupPair=s=>setupProviders.filter(p=>s[p].ran).length+(s.opencode?1:0)>1;

// Pure, so the order and wording can be tested without a browser.
// Required steps come first, in the order a user meets them. Optional ones never block readiness.
// "text" is what is known. "next" is what to do about it.
function setupSteps(s) {
  const steps=[], add=(part,state,text,more={})=>steps.push({part,state,text,...more});
  const optional=true, again={action:'again',label:'Check again'};
  const n=s.node, b=s.project?.bridge, chosen=setupChosen(s);
  const crew=setupCrew(b), all=crew.length>2?'All agents':'Both agents';
  const ran=setupProviders.filter(p=>s[p].ran), folders=setupProviders.filter(p=>s[p].folder);

  if (!ran.length) add('pc','todo',`No session was found on this PC yet${folders.length?`. There is only a settings folder for ${setupNames(folders)}`:''}`,
    {next:'Open Codex or Claude Code, sign in and start a session. One of them is enough'});
  for (const p of ran) add('pc','done',`${providerName(p)} has run on this PC`);
  if (s.opencode) add('pc','done','OpenCode has been used on this PC. Its version and sign-in are not checked',{optional});
  for (const p of ran) {
    const v=s[p], name=providerName(p);
    if (v.hooks==='unreadable') add('hooks','todo',`${name} hook settings could not be read. Fix the ${p==='codex'?'hooks.json':'settings.json'} file`,{optional,action:'config',provider:p,label:'Open file'});
    else if (v.hooks!=='ready') add('hooks','todo',`${name} hooks are ${v.hooks==='partial'?'incomplete':'not set up'}`,{optional,action:'hooks',label:'Set up hooks'});
    else if (v.signal) add('hooks','done',`${name} hooks have run on this PC. Last signal ${setupTime(v.signal)}`,{optional});
    else add('hooks','unknown',`${name} hooks are set up, with no signal since the settings last changed. ${p==='codex'?'In Codex, review and trust them under Settings, Hooks or with /hooks':'Restart open sessions'}`,{optional});
  }
  if (ran.length===1 && !chosen) add('pc','info',`${setupNames(setupProviders.filter(p=>!s[p].ran))} has not run on this PC. You can add it later if you want`,{optional});

  if (chosen) {
    if (n.state==='ready') add('bridge','done',`Node.js ${n.version}${n.path?' at '+n.path:''}`);
    else if (n.state==='missing') add('bridge','todo','Node.js 24 was not found. The connection and project notes need it',{next:'Install Node.js 24 from nodejs.org, then reopen Codex and Claude Code'});
    else if (n.state==='old') add('bridge','todo',`Node.js${n.version?' '+n.version:''} at ${n.path} is too old. The connection and project notes need version 24`,{next:'Update Node.js to version 24, then reopen Codex and Claude Code'});
    else add('bridge','unknown','Node.js could not be checked',again);
    // The two apps start the bridge with the node on their own PATH. The saved PATH only predicts their next start,
    // so two agents that are listening now outrank it. They also outrank the check of the project files.
    const working=b?.enabled && crew.every(p=>b.listening[p]);
    if (n.state==='ready' && n.clients==='unknown') add('bridge','unknown','The Node.js that Codex and Claude Code will use could not be checked',{optional:!!(b?.enabled && crew.every(p=>b.listening[p]||b.seen[p])),...again});
    else if (n.state==='ready' && n.clients!=='ready') {
      const [why,fix]=n.clients==='old'?['An older Node.js comes first on your PATH, and Codex and Claude Code will probably use it','Update or remove the older Node.js, then reopen Codex and Claude Code']
        :['Node.js was not found on your PATH, so Codex and Claude Code may not find it','Reinstall Node.js with the PATH option, then reopen Codex and Claude Code'];
      add('bridge',working?'info':'todo',working?`Works now, but may fail when you next open the apps. ${why}. ${fix}`:why,{optional:!!working,next:fix});
    }
    const gone=crew.filter(p=>b && !b.configured[p]);
    if (!b) add('bridge','unknown',n.state==='ready'?`The connection could not be checked. ${s.project.problem||''}`.trim():'The connection can be checked once Node.js is ready',again);
    else if (!working && !(b.enabled && !gone.length)) {
      add('bridge','todo',gone.length?`${setupNames(gone)} ${gone.length>1?'are':'is'} not set up in this project`:'Sharing is off in this project',
        {next:`Connect ${setupNames(crew)} in this project`,action:'connect',label:'Connect'});
    } else {
      if (gone.length) add('bridge','info','The project files differ from what Connect writes. That is fine while the agents are listening',{optional});
      else add('bridge','done',`${all} are set up in this project`);
      // Starting a client is contact with the bridge. It proves that the connection works, not that the agent is open now.
      for (const p of crew) {
        const name=providerName(p), seen=b.seen[p];
        if (b.listening[p]) add('bridge','done',`${name} is listening`);
        else if (seen) add('bridge','done',`${name} has used the connection. Last ${setupTime(seen)}`);
        else if (s[p] && !s[p].ran) add('bridge','todo',`${name} has not run on this PC`,{next:`Open ${name}, sign in and start a session in this project`});
        else add('bridge','todo',`${name} has not used the connection yet`,
          {next:p==='codex'?'Restart Codex in this project and trust the project if it asks':p==='opencode'?'Restart OpenCode in this project':'Restart Claude Code in this project and allow the crewfloor server if it asks'});
      }
      if (!gone.length && crew.includes('claude') && !b.configured.wake) add('bridge','info','Claude Code cannot hear the other agent after its turn ends, because this project was connected before that was possible',{optional,action:'connect',label:'Update this project'});
    }
  } else {
    // Some project is connected, so its state is not known until the user picks it.
    const pair=setupPair(s), pick=!s.project && s.linked && pair;
    if (pick) add('bridge','unknown','A project on this PC has a connection, but no project is chosen',{title:'Choose a project',next:'Choose a project above to check its connection'});
    // An offer, never a task. It appears only when there are two agents to connect.
    const entry=s.project?.entry && `This project has a Crewfloor entry, but sharing ${b?'is off on this PC':'could not be checked'}`;
    const offer=pair && !pick, use='Only project notes and connecting two agents need it';
    const part=offer && n.state!=='ready'?'offer':'more';
    if (n.state==='ready') add(part,'done',`Node.js ${n.version}${n.path?' at '+n.path:''}. ${use}`,{optional});
    else if (n.state==='unknown') add(part,'unknown',`Node.js could not be checked. ${use}`,{optional,...again});
    else add(part,'info',`${n.state==='old'?`Node.js${n.version?' '+n.version:''} is too old`:'Node.js 24 was not found'}. ${use}. You can get it from nodejs.org`,{optional});
    if (offer && n.state==='ready') {
      if (!s.project) add('offer','info','Choose a project above to check its connection, or to connect them there',{optional});
      else if (!b) add('offer','unknown',`The connection could not be checked. ${s.project.problem||''}`.trim(),{optional,...again});
      else add('offer','info',entry||'Not connected in this project',{optional,...s.opencode?{action:'bridge',label:'Choose agents'}:{action:'connect',label:'Connect'}});
    } else if (entry) add('more','info',entry,{optional});
  }
  for (const p of ran) {
    const name=providerName(p);
    add('more','info',{unavailable:`You start ${name} yourself. To let Crewfloor start it, install its command-line version`,
      'sign-in':`The last time Crewfloor started ${name}, sign-in was rejected. Sign in with its command-line version`,
      ready:`The last time Crewfloor started ${name}, it ran.${chosen?' Whether it may use the connection unattended is not confirmed':''}`}[s[p].launch]
      ||`Crewfloor found the ${name} command line. Sign-in is not confirmed`,{optional});
  }
  return steps;
}
function setupTime(at) { return new Date(at).toLocaleString([],{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}); }
// Ready needs positive evidence for every required step. Anything unknown is not ready.
function setupState(steps) {
  const required=steps.filter(s=>!s.optional), next=required.find(s=>s.state==='todo')||required.find(s=>s.state==='unknown')||required.find(s=>s.state!=='done')||null;
  return {ready:required.length>0 && !next,next};
}

const setupMarks={done:['✓','Done'],todo:['○','To do'],unknown:['?','Not confirmed'],info:['·','Note']};
function setupHtml(s) {
  const steps=setupSteps(s), {ready,next}=setupState(steps), chosen=setupChosen(s), ran=setupProviders.filter(p=>s[p].ran);
  const end=t=>t.replace(/\.$/,'')+'.';
  // Say what Connect writes before the button.
  const line=t=>`${t.action==='connect'?`<p class="fine">${connectNote}</p>`:''}<p><span role="img" aria-label="${setupMarks[t.state][1]}" title="${setupMarks[t.state][1]}">${setupMarks[t.state][0]}</span> ${esc(t.text)}${
    t.action?` <button data-act="${t.action}"${t.provider?` data-provider="${t.provider}"`:''}>${esc(t.label)}</button>`:''}</p>`;
  const lines=part=>steps.filter(t=>t.part===part).map(line).join('');
  const bridge=lines('bridge'), offer=lines('offer'), more=lines('more'), hooks=lines('hooks');
  // Only one <details>. A live redraw keeps just the first one open.
  return `<div class="review-item"><b>${ready?'Ready':next.title||(next.state==='unknown'?'Not confirmed':'Next step')}</b>
      <p>${!ready?esc(end(next.next||next.text)):chosen?`${setupCrew(s.project?.bridge).length>2?'All agents':'Both agents'} are connected in this project. Give them something to do together in Bridge, or tell one of them what you want and who should lead.`
        :`Your ${setupNames(ran)} sessions appear on the office floor by themselves. Open one to see it there.`}</p></div>
    ${bridge?`<div class="review-item"><b>Connection between ${setupNames(setupCrew(s.project?.bridge))}</b>${bridge}
      ${!ready && s.project?.bridge?.enabled?'<p class="fine">No longer using them together? You can disconnect them in Bridge.</p>':''}</div>`:''}
    <div class="review-item"><b>This PC</b>${lines('pc')}
      ${steps.some(t=>t.part==='hooks' && t.state!=='done')?'<p class="fine">Hooks are optional. With them you see live activity, send messages to a session and answer approvals here.'+(chosen?' Codex also needs them to go on with shared work by itself.':'')+'</p>':''}${hooks}</div>
    ${offer?`<div class="review-item"><b>Connect ${s.opencode?'your agents':'Codex and Claude Code'} · optional</b>
      <p>Lets ${s.opencode?'them':'the two'} share tasks and messages in one project. Skip this if you use them separately.</p>${offer}</div>`:''}
    ${more?`<details class="review-item"><summary>More details · optional</summary>${more}</details>`:''}
    <div class="review-actions">${s.project?.added?'<button data-act="remove">Remove folder</button>':''}${s.project && (chosen||(setupPair(s)&&!s.opencode))?'<button data-act="bridge">Open Bridge</button>':''}<button data-act="again">Check again</button></div>`;
}

// Only folders the user works in. The server also knows its own install folder, which is never a project to connect.
const setupFolders=(projects,agents)=>[...new Set([...projects,...agents].map(p=>p.cwd).filter(c=>/^[A-Za-z]:[\\/]./.test(c||'')))];

function showSetup(cwd='') {
  if (sharing) return;
  if (demo) return toast(HOSTED?'Setup checks your own PC once Crewfloor is installed.':'Leave demo mode to check this PC.');
  const folders=setupFolders(projects,agents);
  if (cwd && !folders.includes(cwd)) folders.push(cwd);
  if (!cwd) cwd=folders.length===1?folders[0]:'';
  showPanel('Setup',`
    <label for="setupProject">Project</label>
    <select id="setupProject"><option value="">Choose a project</option>${folders.map(f=>`<option ${f===cwd?'selected':''}>${esc(f)}</option>`).join('')}</select>
    <label for="setupFolder">Add a folder · in File Explorer, right-click it and choose Copy as path</label>
    <div class="memory-tools"><input id="setupFolder" placeholder="C:\\work\\my-app" autocomplete="off"><button id="setupAdd">Add folder</button></div>
    <div id="setupBody" aria-live="polite">Checking…</div>`);
  $('#setupProject').onchange=e=>showSetup(e.target.value);
  const box=$('#setupBody'), input=$('#setupFolder'), addButton=$('#setupAdd');
  addButton.onclick=async()=>{
    addButton.disabled=true;
    const r=await panelRequest(addButton,{action:'addFolder',cwd:input.value});
    if (!r) { addButton.disabled=false; return; }
    toast(r.message);
    poll();
    showSetup(r.cwd);
  };
  input.onkeydown=e=>{ if (e.key==='Enter' && !addButton.disabled) addButton.click(); };
  const wire=(s,run)=>{
    box.onclick=async e=>{
      const d=e.target.closest('button')?.dataset;
      if (!d?.act) return;
      const send=(action,more={})=>panelRequest(box,{action,...more});
      if (d.act==='again') load();
      if (d.act==='bridge') showBridge(cwd);
      if (d.act==='hooks') run(()=>send('repairHooks'));
      if (d.act==='config') cmd({action:'viewHookConfig',source:d.provider}).then(toast);
      if (d.act==='connect') run(()=>bridgeRequest(box,cwd,'connect'),connectDone);
      if (d.act==='remove' && confirm('Remove this folder from Crewfloor? Its files are not touched.')) {
        const r=await send('removeFolder',{cwd});
        if (r) { toast(r.message); await poll(); showSetup(); }
      }
    };
  };
  const load=livePanel(box,{read:quiet=>panelRequest(box,{action:'setup',...(cwd?{cwd}:{})},quiet),html:setupHtml,wire,every:6000,keepOpen:true});
}
$('#setup').onclick=()=>showSetup();

// Open once by itself, only for someone who has nothing in Crewfloor yet.
let setupOffered=false;
function offerSetup() {
  if (setupOffered || demo || sharing || dialog.open) return;
  setupOffered=true;
  try {
    if (localStorage.getItem('setupSeen')) return;
    localStorage.setItem('setupSeen','1');
  } catch { return; }
  if (!agents.length && !projects.length) showSetup();
}
