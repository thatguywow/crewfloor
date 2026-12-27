// --- Commands & API ---
async function cmdRaw(body) {
  if (demo) return demoCmd(body);
  try {
    const r = await fetch('/cmd', { method:'POST', headers:{'X-Office-Token':TOKEN}, body:JSON.stringify(body) });
    if (!r.ok) return { message:r.status===403?'Reconnect from the Start menu or tray.':'Crewfloor request failed · HTTP '+r.status };
    return await r.json();
  } catch(e) { return { message:'Not connected.' }; }
}
async function cmd(body) { return (await cmdRaw(body)).message || 'Done.'; }

function logDemoAct(kind, agent, summary, project='', source='') {
  activity.unshift({ts:new Date().toISOString(), kind, agent, summary, project, source});
  if (activity.length > 60) activity.length = 60;
}

function demoCmd(body) {
  const a = agents.find(x => x.id == body.id);
  if (body.action==='localCheck') {
    const key=body.role+Date.now();
    launches.unshift({key,mode:'local',role:body.role,cwd:body.cwd,source:'local',
      started:new Date().toISOString(),status:'Report ready',report:'Simulated check. No local files were read.',summary:'Demo check',issues:0,checked:1});
    return {ok:true,key};
  }
  if (body.action==='sessionPass' && a) {
    if (body.revoke) demoPasses.delete(a.id);
    else demoPasses.set(a.id,{until:new Date(Date.now()+body.minutes*60000).toISOString(),commands:body.commands});
    logDemoAct('auto',agentName(a),body.revoke?'Session pass revoked':'Session pass enabled',a.project,a.source);
    return {ok:true,message:'Session pass updated in demo.'};
  }
  if (body.action==='review' && a) {
    const job={key:String(Date.now()),started:new Date().toISOString(),target:a.id,cwd:a.cwd,criteria:body.criteria,brief:body.brief,mode:body.mode,source:body.source,status:'Reviewing'};
    launches.unshift(job);
    logDemoAct('review','Overseer','Started '+body.mode+' review',a.project,body.source);
    setTimeout(()=>{
      if (!launches.includes(job)) return;
      job.status='Report ready';
      job.report='Simulated finding · no files were read\n\n'+(a.project==='webapp-api'?
        'High · src/auth.ts, refreshToken\nA second caller returns pendingRefresh before saveToken runs. Verify that every caller receives the saved value.\n\nRegression check\nStart two refreshes together and delay persistence. Assert a single request and a single save before either caller returns.':
        'Medium · hook.ps1, approval queue\nTwo requests in one session can arrive together. Verify that each decision goes to the matching request.\n\nRegression check\nOpen two requests, deny the second, and check that the first stays pending.');
      renderReview(); toast('Demo overseer report ready.');
    },2400);
    return {ok:true,message:'Simulated review started.'};
  }
  if (body.action == 'saveRules') { rules = body.rules || []; return { message:`Saved ${rules.length} rule(s) (demo).`, ok:true }; }
  if (body.action == 'gitDiff' && a) {
    return {
      message:`Loaded demo diff for ${a.project}.`,
      branch:a.branch,
      diff:`## ${a.branch}...origin/${a.branch}\n M src/${(a.files&&a.files[0])||'auth.ts'}\n\n@@ -18,7 +18,9 @@ export async function refreshToken(tok) {\n-  const next = await api.refresh(tok);\n+  if (pendingRefresh) return pendingRefresh;\n+  pendingRefresh = api.refresh(tok).finally(() => pendingRefresh = null);\n+  const next = await pendingRefresh;\n   return saveToken(next);`
    };
  }
  if (body.action == 'openFolder' || body.action == 'openTerminal') return { message:`Demo: would open ${body.action=='openFolder'?'Explorer':'Terminal'} at ${a?a.cwd:'project'}.` };
  if (body.action == 'allow' && a) {
    demoAnswered.add(a.id); a.ask = ''; a.askDetail = null; a.kind = 'run'; a.now = 'Approved — running...';
    logDemoAct('allow', agentName(a), 'Approved tool request (demo)', a.project, a.source);
    render(); return { message:'Approved (demo).' };
  }
  if (body.action == 'deny' && a) {
    demoAnswered.add(a.id); a.ask = ''; a.askDetail = null; a.kind = 'think'; a.now = 'Rethinking after deny';
    logDemoAct('deny', agentName(a), 'Denied: ' + (body.reason || 'Denied'), a.project, a.source);
    render(); return { message:'Denied (demo).' };
  }
  if (body.action == 'rename' && a) {
    if (body.name) demoNames.set(a.id, body.name); else demoNames.delete(a.id);
    if (body.name) a.customName = body.name; else poll();

    render(); return { message:body.name ? `Renamed to ${body.name} (demo).` : 'Reset name (demo).' };
  }
  if (body.action == 'fire' && a) {
    fired.add(a.id);
    logDemoAct('fire', agentName(a), `Fired · shift: ${Math.round((a.tokens||0)/1000)}k tok, ${a.toolCount||0} tools`, a.project, a.source);
    poll(); return { message:'Fired (demo).' };
  }
  if (body.action == 'dismiss' && a) {
    demoDismissed.add(a.id); agents = agents.filter(x => x.id != a.id);
    if (sel == a.id) sel = null;
    logDemoAct('dismiss', agentName(a), `Dismissed · shift: ${Math.round((a.tokens||0)/1000)}k tok`, a.project, a.source);
    render(); return { message:'Dismissed (demo).' };
  }
  if (body.action == 'broadcast') { logDemoAct('broadcast', body.cwd || 'All active', body.text); render(); return { message:'Broadcast queued (demo).' }; }
  if (body.action==='hire') {
    const id = 'demo-'+Date.now();
    const cwd = body.cwd+(body.worktree?'-'+id:'');
    const proj = cwd.split(/[\\/]/).pop();
    launches.unshift({key:id,started:new Date().toISOString(),source:body.source,cwd,agentId:id,status:'Connected'});
    demoHires.push({id,sk:id,src:body.source,proj,cwd,branch:body.worktree?'office/'+id:'main',task:body.text,
      model:body.model||'demo',files:[],tok:0,tools:0,hired:true});
    logDemoAct('hire','New agent',body.text,proj,body.source);
    poll(); changeRoom(projectKey({cwd})); $('#hire').hidden=true;
    return {message:body.worktree?'Hired in a simulated worktree.':'Hired (demo).'};
  }
  if (a && (body.action == 'msg' || body.action == 'resume')) {
    a.queued = true; a.kind = 'think'; a.now = 'Received: ' + body.text.slice(0, 60);
    logDemoAct(body.action, agentName(a), body.text, a.project, a.source);
    render(); return { message:'Queued (demo).' };
  }
  return { message:'Demo: done.' };
}

const ORDERS = {
  harder:'Push harder: re-check your work, run the tests, fix anything weak, and keep going until it is solid.',
  check:'Review what you just did for mistakes and verify it works before going on.',
  tests:'Run the relevant test suite or verification checks right now and summarize any failures.',
  report:'Give me a short status report: what is done, what is left, and anything blocking you.',
  pause:'Pause making new edits and give me a concise recap of what you changed so far.'
};

async function act(d) {
  const a = agents.find(x => x.id == sel); if (!a) return;
  const b = bodies.get(a.id), nm = agentName(a);
  let action = d, text = ORDERS[d] || $('#msg').value.trim();
  if (d == 'fire') { if (!demo && !confirm(`Fire ${nm}? It stops at its next step.`)) return; }
  else if (d == 'dismiss') { if (!demo && !confirm(`Dismiss ${nm} from the office floor until it has new activity?`)) return; }
  else if (d != 'allow' && d != 'deny') {
    if (!text) { $('#out').textContent = 'Type a message first.'; return; }
    if (d == 'switch') text = 'Stop your current task and switch to this instead: ' + text;
    if (canRestart(a)) {
      if (!demo && !confirm(`Restart ${nm} in the background? Close its terminal first.`)) return;
      action = 'resume';
    } else action = 'msg';
  }
  const reply = await cmd({id:a.id, action, text});
  $('#out').textContent = reply; toast(reply);
  if ((d==='fire' && reply.startsWith('Fired')) || (d==='dismiss' && reply.startsWith('Dismissed'))) {
    saveShift(a,d==='fire'?'Fired':'Dismissed'); renderShifts();
  }
  if (d == 'fire' && (demo || reply.startsWith('Fired'))) { fired.add(a.id); if (demo) poll(); }
  if (d == 'dismiss' && reply.startsWith('Dismissed')) { agents = agents.filter(x => x.id != a.id); sel = null; render(); }
  if (d == 'harder' && b) b.boost = t + 5;
  if ((d==='send'||d==='switch') && /^(Queued|Resume requested)/.test(reply)) $('#msg').value='';
  if (reply.startsWith('Resume requested')) {openReview();poll();}
}
$$('[data-do]').forEach(e => e.onclick = () => act(e.dataset.do));

$('#wsFolder').onclick = async () => { if (sel) toast(await cmd({id:sel, action:'openFolder'})); };
$('#wsTerm').onclick = async () => { if (sel) toast(await cmd({id:sel, action:'openTerminal'})); };
$('#wsDiff').onclick = () => showGitDiff(sel);
let diffRequest=0;
async function showGitDiff(id) {
  if (!id) return;
  const request = ++diffRequest, inDemo = demo;
  const modal = $('#diffModal'), content = $('#diffContent');
  const current = () => request===diffRequest && inDemo===demo && !modal.hidden;
  $('#diffTitle').textContent = 'Git Diff';
  content.textContent = 'Reading staged and unstaged changes…';
  content.scrollTop = 0;
  modal.hidden = false;
  const deadline = Date.now()+18000;
  let res = await cmdRaw({id, action:'gitDiff'});
  while (res.pending && current()) {
    if (Date.now() >= deadline) { res={message:'Diff preview timed out. Try again.'}; break; }
    await new Promise(resolve=>setTimeout(resolve,300));
    if (!current()) return;
    res = await cmdRaw({action:'diffResult',key:res.key});
  }
  if (!current()) return;
  $('#diffTitle').textContent = `Git Diff${res.branch ? ' · ' + res.branch : ''}`;
  $('#diffContent').innerHTML = res.diff ? renderDiffHtml(res.diff) : `<div class="diff-line">${esc(res.message || 'No diff available.')}</div>`;
}
$('#diffClose').onclick = () => { $('#diffModal').hidden = true; };
$('#diffModal').onclick = e => { if (e.target.id == 'diffModal') $('#diffModal').hidden = true; };

$('#renameBtn').onclick = async () => {
  const a = agents.find(x => x.id == sel); if (!a) return;
  const next = prompt('Name shown in this office. Leave blank to go back to the crew name.', agentName(a));
  if (next === null) return;
  toast(await cmd({id:a.id, action:'rename', name:next.trim()}));
  if (!demo) poll();
};
$('#ctlClose').onclick = () => { sel = null; render(); };
