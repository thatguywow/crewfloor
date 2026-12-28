'use strict';
// The Setup page's steps, order and wording. No browser, server or provider.
const fs=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const code=fs.readFileSync(require.resolve('../ui/setup.js'),'utf8');
const pure=code.slice(0,code.indexOf('function showSetup'));
const {setupSteps,setupState,setupHtml,setupFolders}=vm.runInNewContext(
  "const providerName=s=>({codex:'Codex',opencode:'OpenCode'})[s]||'Claude Code',esc=s=>String(s??'').replace(/[&<>\"]/g,c=>'&#'+c.charCodeAt(0)+';'),connectNote='CONNECT NOTE';"+pure+'\n({setupSteps,setupState,setupHtml,setupFolders})');

const both=['codex','claude'], label={codex:'Codex',claude:'Claude Code'}, other=p=>p==='codex'?'claude':'codex';
const now=Date.parse('2026-12-27T12:00:00Z'), old=now-3600000;
const provider=(more={})=>({folder:true,ran:true,hooks:'ready',signal:'2026-12-27T01:00:00Z',launch:'unavailable',...more});
const absent=provider({folder:false,ran:false,hooks:'missing',signal:''}), folderOnly=provider({ran:false,hooks:'missing',signal:''});
const node=(more={})=>({state:'ready',version:'24.1.0',path:'C:\\node\\node.exe',clients:'ready',...more});
const noNode=node({state:'missing',version:'',path:'',clients:'missing'});
const linked=(more={})=>({enabled:true,configured:{codex:true,claude:true,wake:true},seen:{codex:old,claude:old},listening:{},...more});
const unlinked={enabled:false,configured:{codex:false,claude:false},seen:{},listening:{}};
const project=(bridge,more={})=>({cwd:'C:\\work\\app',added:false,problem:'',entry:false,bridge,...more});
const state=(more={})=>({node:node(),codex:provider(),claude:provider(),project:project(unlinked),...more});
const joined=(b={},more={})=>state({project:project(linked(b),{entry:true}),...more});

const html=s=>setupHtml(s), steps=s=>setupSteps(s), view=s=>setupState(steps(s));
const text=s=>html(s).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ');
const card=s=>{ const m=/<b>([^<]*)<\/b>\s*<p>([^<]*)<\/p>/.exec(html(s)); return {title:m[1],body:m[2]}; };
const claim=/Both agents are connected/;
// Checked on every state below. The page and the logic must agree, and the main claim needs both agents.
function page(s) {
  const out=html(s), c=card(s), b=s.project?.bridge;
  assert.equal(c.title==='Ready',view(s).ready);
  if (claim.test(out)) assert(b?.enabled && both.every(p=>b.listening[p]||b.seen[p]) && c.title==='Ready');
  if (c.title==='Ready') assert(both.some(p=>s[p].ran));
  assert(out.split('<details').length<=2,'a live redraw keeps only the first expander open');
  assert.equal(out.split('data-act="connect"').length,out.split('CONNECT NOTE').length);
  if (out.includes('data-act="connect"')) assert(out.indexOf('CONNECT NOTE')<out.indexOf('data-act="connect"'));
  assert(!/message below|data-act="copy"/.test(out),'nobody has to carry a message into a chat');
  assert(!/undefined|null|NaN/.test(out));
  return {...c,out,text:text(s)};
}
const nodes={ready:node(),missing:noNode,old:node({state:'old',version:'22.13.0'}),unknown:node({state:'unknown',version:''}),'apps find an old one':node({clients:'old'}),'apps find none':node({clients:'missing'}),'apps unknown':node({clients:'unknown'})};

// One provider is complete, whatever is true of Node.js, the project or the provider that is not there.
for (const p of both) for (const gone of [absent,folderOnly]) for (const [name,n] of Object.entries(nodes)) {
  for (const where of [null,project(unlinked),project(null),project(null,{problem:'Store is busy.'}),project(unlinked,{entry:true}),project(null,{entry:true})]) {
    const s=state({node:n,[other(p)]:gone,project:where}), r=page(s);
    assert.equal(r.title,'Ready',`${p} alone, node ${name}`);
    assert.equal(r.body,`Your ${label[p]} sessions appear on the office floor by themselves. Open one to see it there.`);
    assert.equal(r.text.split(label[other(p)]).length,2,'the missing provider is mentioned once');
    assert(r.text.includes(`${label[other(p)]} has not run on this PC. You can add it later if you want`));
    assert(!/Install|Connect Codex|data-act="(connect|bridge)"/.test(r.out),'nothing to install, connect or send');
    assert(steps(s).every(t=>t.state!=='todo'));
    // A teammate's entry in a cloned repository is mentioned, and asks for nothing.
    assert.equal(/has a Crewfloor entry, but sharing (is off on this PC|could not be checked)/.test(r.text),!!where?.entry);
    assert.equal(page({...s,linked:true}).title,'Ready');
    if (n.state!=='ready') assert.match(r.text,/Only project notes and connecting two agents need it/);
  }
}
// No provider at all. Either one will do, and a settings folder is not a session.
for (const [codex,claude,want] of [[absent,absent,/No session was found on this PC yet/],[folderOnly,absent,/only a settings folder for Codex /],[absent,folderOnly,/only a settings folder for Claude Code /],[folderOnly,folderOnly,/folder for Codex and Claude Code /]]) {
  const r=page(state({codex,claude,node:noNode,project:null}));
  assert.equal(r.title,'Next step');
  assert.equal(r.body,'Open Codex or Claude Code, sign in and start a session. One of them is enough.');
  assert.match(r.text,want);
  assert(!/hooks/i.test(r.out));
}

// Both have run. The connection is offered, never required and never the next step.
for (const [name,n] of Object.entries(nodes)) for (const where of [null,project(unlinked),project(null,{problem:'Store is busy.'})]) {
  const s=state({node:n,project:where}), r=page(s);
  assert.equal(r.title,'Ready',name);
  assert.equal(r.body,'Your Codex and Claude Code sessions appear on the office floor by themselves. Open one to see it there.');
  assert(r.out.includes('Connect Codex and Claude Code · optional'));
  assert.equal(r.out.includes('data-act="connect"'),n.state==='ready' && !!where?.bridge,'Connect is offered only where it can work');
  if (n.state==='missing') assert.match(r.text,/Node\.js 24 was not found\. Only project notes and connecting two agents need it/);
  if (n.state==='ready' && !where) assert.match(r.text,/Choose a project above/);
  if (n.state==='ready' && where && !where.bridge) assert(r.text.includes('Store is busy.') && r.out.includes('Not confirmed'));
}

// With several projects and none chosen, a connection somewhere is unknown and never reported as Ready.
for (const n of Object.values(nodes)) {
  const r=page(state({node:n,project:null,linked:true}));
  assert.deepEqual([r.title,r.body],['Choose a project','Choose a project above to check its connection.']);
  assert(!r.out.includes('data-act="connect"') && !/Install Node/.test(r.text));
}
// Sharing is off, but an entry that Crewfloor does not recognize is there. Say so, without a task.
const stray=page(state({project:project(unlinked,{entry:true})}));
assert(stray.title==='Ready' && stray.text.includes('This project has a Crewfloor entry, but sharing is off on this PC') && stray.out.includes('data-act="connect"'));
// The exact entry that this PC writes is the user's own choice, even after the store was reset.
assert.equal(page(state({project:project({...unlinked,configured:{codex:true,claude:true}},{entry:true})})).body,'Connect Codex and Claude Code in this project.');

// The user connected this project. Now each missing piece is named, and nothing passes without evidence.
assert.equal(page(joined()).body,'Both agents are connected in this project. Give them something to do together in Bridge, or tell one of them what you want and who should lead.');
assert.match(page(joined()).text,/Codex has used the connection\. Last .*Claude Code has used the connection\. Last /);
assert.match(page(joined({listening:{claude:true}})).text,/Claude Code is listening/);
// A project connected by an earlier version works, with one optional click to bring it up to date.
const before=page(joined({configured:{codex:true,claude:true}}));
assert(before.title==='Ready' && before.out.includes('>Update this project<') && !page(joined()).out.includes('data-act="connect"'));
const expect=(s,title,body,known)=>{ const r=page(s); assert.equal(r.title,title); assert.match(r.body,body); if (known) assert.match(r.text,known); assert(r.out.includes('Connection between Codex and Claude Code') && !r.out.includes('· optional</b>')); return r; };
expect(joined({enabled:false}),'Next step',/^Connect Codex and Claude Code/,/Sharing is off in this project/);
expect(joined({configured:{codex:false,claude:false},listening:{}}),'Next step',/^Connect Codex and Claude Code/,/Codex and Claude Code are not set up in this project/);
for (const p of both) {
  const o=other(p), restart=p==='codex'?/^Restart Codex .*trust the project/:/^Restart Claude Code .*allow the crewfloor server/;
  for (const listening of [{},{[p]:true},{[o]:true}]) expect(joined({configured:{[o]:true},listening}),'Next step',/^Connect Codex and Claude Code/,new RegExp(`${label[p]} is not set up in this project`));
  // Two agents that are listening prove more than the files do, but only while sharing is on.
  assert.match(page(joined({configured:{[o]:true},listening:{codex:true,claude:true}})).text,/fine while the agents are listening/);
  expect(joined({enabled:false,configured:{[o]:true},listening:{codex:true,claude:true}}),'Next step',/^Connect Codex and Claude Code/);
  for (const listening of [{},{[o]:true}]) expect(joined({listening,seen:{[o]:old}}),'Next step',restart,new RegExp(`${label[p]} has not used the connection yet`));
  assert.equal(page(joined({listening:{[p]:true},seen:{[o]:old}})).title,'Ready');
  // Contact proves more than a session folder, and a provider that never ran is needed only now.
  for (const gone of [absent,folderOnly]) {
    expect(joined({seen:{[o]:old}},{[p]:gone}),'Next step',new RegExp(`^Open ${label[p]}, sign in`),new RegExp(`${label[p]} has not run on this PC`));
    assert.equal(page(joined({},{[p]:gone})).title,'Ready');
  }
}
// A quiet way out, shown only where Bridge can disconnect and only while something is wrong.
const wayOut=s=>/No longer using them together\? You can disconnect them in Bridge/.test(page(s).text);
assert(wayOut(joined({seen:{codex:old}})) && wayOut(joined({enabled:true,configured:{}, listening:{}})));
assert(!wayOut(joined()) && !wayOut(joined({enabled:false})) && !wayOut(state()));

// Node.js matters once the user has connected, even when it is the reason that the connection cannot be read.
const blind=(n,problem='')=>state({node:n,project:project(null,{entry:true,problem})});
expect(blind(noNode),'Next step',/^Install Node\.js 24/,/connection and project notes need it.*once Node\.js is ready/);
expect(blind(nodes.old),'Next step',/^Update Node\.js to version 24/,/22\.13\.0/);
expect(blind(nodes.unknown),'Not confirmed',/^Node\.js could not be checked/);
const failed=expect(blind(node(),'Store is busy.'),'Not confirmed',/^The connection could not be checked\. Store is busy\.$/);
assert(failed.out.includes('data-act="again"') && !/once Node/.test(failed.out));
expect(joined({seen:{codex:old}},{node:node({clients:'unknown'})}),'Next step',/^Restart Claude Code/,/will use could not be checked/);
assert.equal(page(joined({},{node:node({clients:'unknown'})})).title,'Ready');
assert(!/PATH/.test(page(joined({listening:{}},{node:node({clients:'unknown'})})).text),'unknown is not reported as missing');
for (const clients of ['old','missing']) {
  expect(joined({listening:{codex:true}},{node:node({clients})}),'Next step',clients==='old'?/^Update or remove the older/:/^Reinstall Node\.js/);
  // Agents that are listening now prove more than a guess about their next start, which stays visible as a note.
  assert.match(page(joined({listening:{codex:true,claude:true}},{node:node({clients})})).text,/may fail when you next open the apps/);
}
// With no session on this PC, that comes before the connection.
assert.match(page(joined({listening:{},seen:{}},{codex:absent,claude:absent})).body,/^Open Codex or Claude Code/);

// Hooks are visible and explained, but never the next step. Settings alone do not prove that they run.
for (const p of both) for (const make of [more=>state({[other(p)]:absent,[p]:provider(more)}),more=>state({[p]:provider(more)}),more=>joined({},{[p]:provider(more)})]) {
  for (const [hooks,act] of [['missing','hooks'],['partial','hooks'],['unreadable','config']]) {
    const r=page(make({hooks}));
    assert.equal(r.title,'Ready');
    assert(r.out.includes(`data-act="${act}"`) && /live activity, send messages to a session and answer approvals/.test(r.text));
    assert.equal(/Codex also needs them to go on with shared work/.test(r.text),!!make({}).project.bridge.enabled);
    assert(r.out.indexOf('Hooks are optional')<r.out.indexOf(`data-act="${act}"`),'the reason comes before the action');
    const fold=r.out.indexOf('<details');
    assert(fold<0 || r.out.indexOf(`data-act="${act}"`)<fold);
  }
  const line=more=>steps(make(more)).find(t=>t.part==='hooks' && t.text.startsWith(`${label[p]} hooks`));
  assert.equal(line({signal:''}).state,'unknown');
  assert.match(line({signal:''}).text,/no signal since the settings last changed/);
  assert.equal(line({}).state,'done');
  assert(!/Hooks are optional/.test(page(make({})).text),'no advice when there is nothing left to do');
  const launch=['unavailable','untested','sign-in','ready'].map(v=>steps(make({launch:v})).find(t=>t.part==='more' && t.text.includes(label[p])).text);
  assert.equal(new Set(launch).size,4);
  assert.equal(launch[0],`You start ${label[p]} yourself. To let Crewfloor start it, install its command-line version`);
  assert.match(launch[2],/rejected\. Sign in/);
}

// A third agent counts like the others once it is part of the project, and its absence elsewhere is never mentioned.
{
  const crew=['codex','claude','opencode'], configured={codex:true,claude:true,opencode:true,wake:true}, seen={codex:old,claude:old,opencode:old};
  const three=(b={})=>state({project:project(linked({crew,configured,seen,...b}),{entry:true})});
  assert(view(three()).ready); assert.match(text(three()),/All agents are connected in this project/); assert.match(text(three()),/Connection between Codex, Claude Code and OpenCode/);
  assert.match(text(three({seen:{codex:old,claude:old}})),/Restart OpenCode in this project/); assert(!view(three({seen:{codex:old,claude:old}})).ready);
  assert.match(text(three({configured:{...configured,opencode:false}})),/OpenCode is not set up in this project/);
  const pair=state({codex:absent,project:project(linked({crew:['claude','opencode'],configured:{...configured,codex:false},seen:{claude:old,opencode:old}}),{entry:true})});
  assert(view(pair).ready); assert.match(text(pair),/Both agents are connected/);
  assert(!/OpenCode/.test(text(joined())));
  // With OpenCode on this PC, one other provider is enough to connect, and the user chooses who takes part.
  for (const gone of ['codex','claude','none']) {
    const s=state({opencode:true,...gone==='none'?{}:{[gone]:absent}}), out=html(s);
    assert.equal(page(s).title,'Ready'); assert.match(text(s),/OpenCode has been used on this PC/); assert.match(out,/Connect your agents/); assert.match(out,/data-act="bridge">Choose agents/); assert(!out.includes('data-act="connect"')); assert.equal(out.split('data-act="bridge"').length,2,'one way in');
  }
  assert(!html(state({opencode:true,codex:absent,claude:absent})).includes('Choose agents'),'OpenCode alone has nobody to connect to');
}

// Text from the PC is escaped wherever it appears.
const bad='<img src=x onerror="1">';
for (const s of [blind(node({state:'old',version:bad,path:bad})),blind(node(),bad),state({node:node({version:bad,path:bad})}),state({node:node({state:'old',version:bad})}),state({project:project(null,{problem:bad})}),joined({},{node:node({version:bad,path:bad})})])
  assert(!page(s).out.includes('<img') && page(s).out.includes('&#60;img'));
assert(html(state({project:project(unlinked,{added:true})})).includes('data-act="remove"') && !html(state()).includes('data-act="remove"'));
assert(html(state()).includes('data-act="bridge"') && !html(state({project:null})).includes('data-act="bridge"'));
assert.deepEqual(Array.from(setupFolders([{cwd:'C:\\work\\a'},{cwd:'C:\\work\\a'}],[{cwd:'C:\\work\\b'},{cwd:''},{}])),['C:\\work\\a','C:\\work\\b']);
assert(!/localFolders/.test(code.slice(code.indexOf('function showSetup'))),'the install folder must not be offered as a project');
console.log('Passed setup for one provider, the optional connection, contact as evidence, Node.js, hooks and escaping.');
