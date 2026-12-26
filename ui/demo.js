// Rich interactive Demo Mode (with inline diff approval!)
const demoHires=[];
function fakeAgents() {
  const r = motion.matches ? 0 : Math.floor(Date.now() / 11000);
  const defs = [
    {id:'demo-lead', sk:'demo-lead', src:'claude', proj:'agent-office', cwd:'C:\\Projects\\agent-office', branch:'feat/v2-hud', model:'claude-sonnet-4-5', task:'Build approval queue & interactive canvas camera', files:['index.html','office.ps1','hook.ps1'], tok:92000, tools:34},
    {id:'demo-sub1', sk:'demo-sub1', src:'claude', sub:true, parent:'demo-lead', proj:'agent-office', cwd:'C:\\Projects\\agent-office', branch:'feat/v2-hud', model:'claude-haiku-4-5', task:'Audit hook.ps1 for PowerShell 5.1 edge cases', files:['hook.ps1','install-hooks.ps1'], tok:31000, tools:14},
    {id:'demo-codex1', sk:'demo-codex1', src:'codex', proj:'agent-office', cwd:'C:\\Projects\\agent-office', branch:'main', model:'o4-mini', task:'Add Playwright smoke test for themes & demo mode', files:['smoke.spec.ts'], tok:68000, tools:22},
    {id:'demo-api1', sk:'demo-api1', src:'codex', proj:'webapp-api', cwd:'C:\\Projects\\webapp-api', branch:'fix/auth-refresh', model:'codex-1', task:'Fix token refresh race condition under concurrent requests', files:['auth.ts','jwt.ts','auth.test.ts'], tok:148000, tools:49},
    {id:'demo-api2', sk:'demo-api2', src:'claude', proj:'webapp-api', cwd:'C:\\Projects\\webapp-api', branch:'feat/webhooks', model:'claude-opus-4-5', task:'Implement webhook retry queue with exponential backoff', files:['webhooks.ts','queue.ts'], tok:176000, tools:61},
    {id:'demo-sub2', sk:'demo-sub2', src:'claude', sub:true, parent:'demo-lead', proj:'agent-office', cwd:'C:\\Projects\\agent-office', branch:'feat/v2-hud', model:'claude-haiku-4-5', task:'Draft README quickstart & roadmap notes', files:['README.md'], tok:19000, tools:7},
    {id:'demo-idle1', sk:'demo-idle1', src:'codex', proj:'webapp-api', cwd:'C:\\Projects\\webapp-api', branch:'main', model:'o4-mini', task:'Update OpenAPI schema descriptions', files:['openapi.yaml'], tok:44000, tools:11},
    {id:'demo-idle2', sk:'demo-idle2', src:'claude', proj:'agent-office', cwd:'C:\\Projects\\agent-office', branch:'main', model:'claude-sonnet-4-5', task:'Triage icon contrast across Studio theme', files:['index.html'], tok:26000, tools:9}
  ];
  const cycle = ['type','run','read','wait','web','think','done','done'];
  return defs.concat(demoHires).map((d,i)=>{
    const rawK = d.hired ? 'think' : d.id == 'demo-api1' ? 'wait' : cycle[(i + r) % cycle.length];
    const k = (rawK == 'wait' && demoAnswered.has(d.id)) ? 'run' : rawK;
    if (k==='done') demoPasses.delete(d.id);
    const isEditAsk = k == 'wait' && d.id == 'demo-api1';
    return {
      id:d.id, sessionKey:d.sk, source:d.src, sub:!!d.sub, parentId:d.parent||'',
      customName:demoNames.get(d.id)||'',hookVersion:'2.2',revision:String(r),
      grant:k!=='done' && Date.parse(demoPasses.get(d.id)?.until)>Date.now()?demoPasses.get(d.id):null,
      project:d.proj, cwd:d.cwd, branch:d.branch, model:d.model, task:d.task,
      kind:k, hooked:true, age:k=='done'?240:3+i*2, tokens:d.tok, toolCount:d.tools,
      errors:d.id=='demo-api2'?1:0, lastError:d.id=='demo-api2'?'AssertionError: expected 3 retries, got 2':'',
      inTok:Math.round(d.tok*.2), cacheTok:Math.round(d.tok*.7), outTok:Math.round(d.tok*.1), contextLimit:200000,
      usageScope:'demo', edits:d.id==='demo-lead'||d.id==='demo-sub1'?['hook.ps1']:[d.files[0]].filter(Boolean),
      files:d.files,
      ask:k=='wait' ? (isEditAsk ? 'Edit: C:\\Projects\\webapp-api\\src\\auth.ts' : 'Bash: git push origin feat/v2-hud') : '',
      askDetail:isEditAsk ? {file:'src/auth.ts', oldStr:'const next = await api.refresh(tok);\nreturn saveToken(next);', newStr:'if (pendingRefresh) return pendingRefresh;\npendingRefresh = api.refresh(tok).finally(() => pendingRefresh = null);\nreturn saveToken(await pendingRefresh);'} : null,
      now:k=='wait' ? 'Wants your approval' : k=='done' ? 'Finished the turn' : `${VERB[k]} · ${d.files[0]||'Starting task'}`,
      log:d.hired?['Starting task']:[`Read  ${d.files[0]}`, `Edit  ${d.files[0]}`, `Run   ${d.src=='codex'?'npm test':'powershell -File check.ps1'}`]
    };
  }).filter(a=>!fired.has(a.id) && !demoDismissed.has(a.id));
}
