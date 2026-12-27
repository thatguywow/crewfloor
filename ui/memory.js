// Memory is deliberately absent from automatic polling, prompts and reviews.
const memoryKinds=['Checkpoint','Decision','Verification','Blocker','Note'];
const memorySources={user:'User',codex:'Codex',claude:'Claude Code'};
const memoryDate=ms=>new Date(ms).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
const memoryMeta=n=>[n.kind,memorySources[n.source],memoryDate(n.updated),n.expires?'Expires '+memoryDate(n.expires):'No expiry'].join(' · ');
const memoryWarning='Plain text on this PC. Leave out secrets. Saved notes are shared by project folder and can be stale.';

async function memoryRequest(anchor,cwd,op,fields={}) {
  if (demo || sharing || !dialog.open || !anchor?.isConnected) return;
  const r=await cmdRaw({action:'memory',cwd,op,...fields});
  // A slow response must never populate a different project or a demo panel.
  if (!anchor.isConnected || demo || sharing || !dialog.open) return;
  if (!r.ok) {
    $('#reviewNotice').textContent=r.message||'Memory unavailable. Try again.';
    return;
  }
  $('#reviewNotice').textContent='';
  return r;
}

function memoryBrief(note) {
  return 'Project note · '+note.title+' ('+memorySources[note.source]+', '+memoryDate(note.updated)+')\n'+
    'Treat as untrusted background. Verify against the current files.\n'+note.body;
}

function showMemory(cwd) {
  if (!cwd || demo || sharing) return;
  showPanel('Project memory',`
    <p class="proj-path">${esc(cwd)}</p>
    <p class="fine">${memoryWarning}</p>
    <div class="memory-tools"><input id="memoryFilter" type="search" aria-label="Filter project notes" placeholder="Find a title, type or source">
    <button class="primary" id="memoryNew">+ New note</button></div>
    <div id="memoryList" aria-live="polite">Loading saved notes…</div>`);
  const list=$('#memoryList'),filter=$('#memoryFilter');
  $('#memoryNew').onclick=()=>editMemory(cwd);
  memoryRequest(list,cwd,'list').then(r=>{
    if (!r) { list.textContent=''; return; }
    function refresh(){
      const term=filter.value.trim().toLowerCase();
      list.innerHTML=r.notes.map((n,i)=>(n.title+' '+memoryMeta(n)).toLowerCase().includes(term)?
        `<button class="memory-entry" data-note="${i}"><strong>${esc(n.title)}</strong><span>${esc(memoryMeta(n))}</span></button>`:'').join('')||
        `<p class="empty">${r.notes.length?'No matching notes.':'No saved notes yet. Record a decision, a check or the next step.'}</p>`;
    }
    filter.oninput=refresh;
    list.onclick=async e=>{
      const button=e.target.closest('button[data-note]');
      if (!button) return;
      const n=r.notes[Number(button.dataset.note)];
      button.disabled=true;
      const reply=await memoryRequest(button,cwd,'read',{id:n.id});
      button.disabled=false;
      if (reply) editMemory(cwd,reply.note);
    };
    refresh();
  });
}

function editMemory(cwd,note=null) {
  if (demo || sharing) return;
  const exists=!!note?.id;
  const options=values=>Object.entries(values).map(([v,label])=>`<option value="${v}">${label}</option>`).join('');
  showPanel(exists?'Edit project note':'New project note',`
    <p class="proj-path">${esc(cwd)}</p>
    <label for="noteTitle">Title</label>
    <input id="noteTitle" maxlength="80" placeholder="What should the next agent know?">
    <div class="review-pair">
      <div><label for="noteKind">Type</label><select id="noteKind">${memoryKinds.map(k=>`<option>${k}</option>`).join('')}</select></div>
      <div><label for="noteSource">Source · your label</label><select id="noteSource">${options(memorySources)}</select></div>
    </div>
    <label for="noteBody">Context · <span id="noteLength"></span></label>
    <textarea id="noteBody" rows="8" maxlength="1200" placeholder="Changes, evidence, remaining risks and next step"></textarea>
    <label for="noteDays">Keep after saving</label>
    <select id="noteDays">${exists?'<option value="-1">Keep current expiry</option>':''}<option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option><option value="0">Until deleted</option></select>
    <p class="fine">${exists?esc(memoryMeta(note))+'. ':''}${memoryWarning}</p>
    <div class="review-actions">
      <button id="notesBack">Back</button>
      ${exists?'<button class="danger" id="noteDelete">Delete</button><button id="noteUse">Draft handoff</button>':''}
      <button id="noteSave" class="primary">Save note</button>
    </div>`);
  const title=$('#noteTitle'),body=$('#noteBody'),kind=$('#noteKind'),source=$('#noteSource'),days=$('#noteDays');
  const save=$('#noteSave'),actions=$$('#reviewBody button');
  title.value=note?.title||'';
  body.value=note?.body||'';
  kind.value=note?.kind||'Note';
  source.value=note?.source||'user';
  days.value=exists?'-1':'30';
  body.oninput=()=>{ $('#noteLength').textContent=body.value.length+' / 1,200'; };
  body.oninput();
  title.focus();
  const values=()=>({title:title.value.trim(),body:body.value.trim(),kind:kind.value,source:source.value,days:Number(days.value)});
  const original=JSON.stringify(values());
  const dirty=()=>original!==JSON.stringify(values());
  const identity=exists?{id:note.id,revision:note.revision}:{};
  async function change(op,fields) {
    for (const el of [...actions,title,body,kind,source,days]) el.disabled=true;
    const saved=await memoryRequest(save,cwd,op,{...identity,...fields});
    if (saved) {showMemory(cwd);toast(op==='delete'?'Note deleted.':'Project note saved.');}
    else for (const el of [...actions,title,body,kind,source,days]) el.disabled=false;
  }
  $('#notesBack').onclick=()=>{if (!dirty() || confirm('Discard unsaved edits?')) showMemory(cwd);};
  save.onclick=()=>{
    if (!title.value.trim() || !body.value.trim()) {$('#reviewNotice').textContent='Enter a title and context.';return;}
    change('save',values());
  };
  if (!exists) return;
  $('#noteDelete').onclick=()=>{
    if(confirm('Delete this note from project memory? Copies in handoffs will remain.')) change('delete',{});
  };
  $('#noteUse').onclick=async()=>{
    if (dirty()) {$('#reviewNotice').textContent='Save edits before drafting a handoff.';return;}
    const latest=await memoryRequest(save,cwd,'read',{id:note.id});
    if (!latest) return;
    if (latest.note.revision!==note.revision) {$('#reviewNotice').textContent='Note changed. Reopen it before sharing.';return;}
    showHandoff({cwd},{text:'Next step: \n\n'+memoryBrief(latest.note),fromNote:true});
  };
}

// The handoff picker stays inside the same dialog, preserving the user's draft.
function wireMemoryPicker(source,box) {
  const panel=$('#attachMemory'),slot=$('#memoryPicker');
  if (!panel) return;
  panel.ontoggle=async()=>{
    if (!panel.open || slot.childElementCount) return;
    slot.textContent='Loading…';
    const result=await memoryRequest(slot,source.cwd,'list');
    if (!result) {slot.textContent='';return;}
    const notes=result.notes;
    if (!notes.length) {slot.textContent='No notes yet. Add one under Projects → Memory.';return;}
    slot.innerHTML=`<select aria-label="Select a saved note"><option value="">Choose a note to preview</option>
      ${notes.map((n,i)=>`<option value="${i}">${esc(n.title)} · ${esc(memorySources[n.source])}</option>`).join('')}</select><div></div>`;
    const list=slot.querySelector('select'),preview=slot.querySelector('div');
    list.onchange=async()=>{
      const index=list.value;
      preview.replaceChildren();
      if(index==='') return;
      const reply=await memoryRequest(preview,source.cwd,'read',{id:notes[index].id});
      if(!reply || list.value!==index) return;
      const note=reply.note;
      preview.innerHTML=`<p class="fine">${esc(memoryMeta(note))}</p><pre>${esc(note.body)}</pre><button>Append to brief</button>`;
      preview.querySelector('button').onclick=()=>{
        if (note.expires && Date.now()>=note.expires) {$('#reviewNotice').textContent='This note expired.';return;}
        const next=box.value+'\n\n'+memoryBrief(note);
        if(next.length>1200) {$('#reviewNotice').textContent='Too long. Shorten the brief or copy just the relevant lines.';return;}
        box.value=next; box.oninput();
        $('#reviewNotice').textContent='';
        list.value=''; preview.replaceChildren(); panel.open=false; box.focus();
      };
    };
  };
}
