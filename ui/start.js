async function poll() {
  if (busy && !demo) return;
  const loadLive = !demo;
  if (loadLive) busy=true;
  const connEl = $('#conn'), connTxt = $('#connTxt');
  try {
    if (demo) {
      agents = fakeAgents();
      projects = [{source:'claude',cwd:'C:\\Projects\\agent-office'},{source:'codex',cwd:'C:\\Projects\\webapp-api'}];
      connEl.className = 'demo'; connTxt.textContent = HOSTED ? 'Online demo · simulated agents' : 'Demo mode';
    } else {
      if (!TOKEN) throw new Error('pair');
      const r = await fetch('/state',{headers:{'X-Office-Token':TOKEN}});
      if (r.status===403) {
        TOKEN='';
        try { sessionStorage.removeItem('crewfloor.session'); } catch {}
        throw new Error('pair');
      }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (!demo) {
        agents = [].concat(j.agents || []);
        projects = [].concat(j.projects || []);
        activity = [].concat(j.activity || []);
        measureUsage(agents);
        applyWorkflow(j.workflow);
        coverage=j.coverage||[];
        presence=j.presence||{};
        localFolders=[].concat(j.localFolders||[]);
        launches=[].concat(j.launches||[]); integration=j.integration||{}; trayActive=!!j.tray;
        if (j.rules) rules = j.rules;
        if (j.clis) clis = j.clis;
        cliStatus = j.cliStatus||{};
        openCode = !!j.openCode;
        Object.assign(readiness,j.readiness);
        if (!$('#hire').hidden) updateCliWarn();
        if (j.version) $('#ver').textContent = 'v' + j.version;
        lastHook = j.lastHook || null;
        offerSetup();
        connEl.className = '';
        connTxt.textContent = `Live · ${agents.length} in office`;
      }
    }
  } catch(e) {
    if (!demo) { agents = []; connEl.className = 'off'; connTxt.textContent = e.message==='pair'?'Connect · open instructions':e.message.startsWith('HTTP ')?'Server error · '+e.message:'Not connected — run office.ps1'; }
  }
  if (loadLive) busy=false;
  if (loadLive && demo) return;
  if (demo || !connEl.classList.contains('off')) {
    const workers=workerAgents(everyone());
    agents.push(...workers);
    if(!demo && workers.length) connTxt.textContent='Live · '+agents.length+' in office';
  }
  if (roomId && !roomList().some(p=>p.key===roomId)) {roomId=''; bodies.clear();}
  sync(); observeShifts(); render(); checkAlerts();
}

$('#demo').onclick = () => {
  if (HOSTED && demo) { open(REPO,'_blank','noopener'); return; }
  demo = !demo;
  ++diffRequest; $('#hLimit').value='0'; $('#hLimit').disabled=demo; $('#limitNote').hidden=true;
  history.replaceState(null,'',location.pathname+(demo?'#demo':''));
  shifts.length=0; lastKinds.clear(); firstSeen.clear(); shiftVersion++;
  previousLaunches=null;
  $('#actList').replaceChildren(); $('#actList').renderKey=null;
  $('#reviewList').replaceChildren(); delete $('#reviewList').dataset.version;
  $('#reviewBody').replaceChildren();
  observed.clear();caps.clear();
  workflowRevision=-1; coverage=[];watched=[];timeline=[];timeProject='';workflowError='';timeView=demo?'activity':'timeline';
  presence={}; visualRuns=[]; tickets=[]; localFolders=[]; launches=[]; integration={}; trayActive=false; reviewed.clear(); demoPasses.clear(); $('#reviewDialog').close();
  demoHires.length=0; approvalKey=''; appIdx=0;
  $('#hTree').checked=false; $('#treeNote').hidden=true;
  roomId = ''; deck=0;seats=[];rules = []; projects = []; lastHook = null;
  for (const id of ['hire','bcast','rules','diffModal','helpModal']) $('#'+id).hidden=true;
  for (const id of ['appReason','msg','hTask','hCwd','hModel','bMsg','search']) $('#'+id).value='';
  searchTxt=filterSrc=''; filterState=null;
  $$('[data-src]').forEach(x=>x.setAttribute('aria-pressed',!x.dataset.src));
  $('#demo').setAttribute('aria-pressed', demo);
  agents = []; bodies.clear(); fired.clear(); demoAnswered.clear(); demoDismissed.clear(); demoNames.clear(); prevStates = null; sel = null;
  activity = demo ? [{ts:new Date().toISOString(), kind:'hire', agent:'Demo', summary:'Demo started — try inline approval diffs, Night & Studio themes, and the cat!'}] : [];
  panX=panY=0; setZoom(1);
  render(); poll();
};

// Sharing hides the entire label overlay, including pixels left from a prior frame.
let sharing=false;
function setSharing(on) {
  sharing=on;
  if (on) {
    if (dialog.open) dialog.close();
    ++diffRequest;
    $('#diffModal').hidden=$('#helpModal').hidden=true;
    drag=null; hoverId=null;
  }
  $('#toasts').replaceChildren();
  document.body.classList.toggle('sharing',on);
  $('#shareBar').hidden=!on;
  try { sessionStorage.setItem('crewfloor.sharing',on?'1':'0'); } catch {}
  $(on?'#endShare':'#shareFloor').focus();
}
$('#shareFloor').onclick=()=>setSharing(true);
$('#endShare').onclick=()=>{
  if(confirm('Reveal private project details and resume alerts in this tab?')) setSharing(false);
};
try { if(sessionStorage.getItem('crewfloor.sharing')==='1') setSharing(true); } catch {}

startOffice();
requestAnimationFrame(frame);
