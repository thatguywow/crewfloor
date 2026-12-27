// One table drives the floor labels, agent cards, header groups and help legend.
// Icons are strokes on a 12x12 grid, shared by Path2D and inline SVG.
const GROUP = {needs:0,working:1,listening:2,finished:3,quiet:4};
// [dark themes, Studio], used for thin icon strokes on the panel color.
const TONES = {needs:['#ff5d6c','#a53242'],working:['#2ecc71','#146438'],listening:['#6cb0ff','#1f5f9e'],rest:['#9fadc4','#566960'],failed:['#ff8f7a','#8f3a22']};
const STATUS = Object.fromEntries(Object.entries({
  approval:{word:'Needs approval',short:'needs approval',group:'needs',tone:'needs',note:'Waiting for you to approve or deny a request',icon:'M6 1.3l4 1.5v3c0 2.4-1.6 4-4 4.9-2.4-.9-4-2.5-4-4.9v-3z'},
  question:{word:'Has a question',short:'question',group:'needs',tone:'needs',note:'Waiting for your answer',icon:'M3.6 4.1a2.4 2.4 0 1 1 3.7 2c-.9.6-1.3 1-1.3 1.9M6 10.4h.01'},
  stuck:{word:'Stuck',short:'stuck',group:'needs',tone:'needs',note:'Keeps hitting errors and may need your help',icon:'M6 1.6l4.8 8.6H1.2zM6 4.9v1.8M6 8.4h.01'},
  attention:{word:'Needs you',short:'needs you',group:'needs',tone:'needs',note:'Needs your attention',icon:'M6 1.8v5.2M6 10h.01'},
  writing:{word:'Writing',group:'working',tone:'working',note:'Editing files or writing a reply',icon:'M2 10l.6-2.6 5.8-5.8 2 2-5.8 5.8z'},
  running:{word:'Running',group:'working',tone:'working',note:'Running a command or tool',icon:'M2 3l3 3-3 3M6.5 9.5h3.5'},
  reading:{word:'Reading',group:'working',tone:'working',note:'Reading files',icon:'M6 3.2C4.8 2.3 3.2 2.1 1.5 2.3v7c1.7-.2 3.3 0 4.5.9 1.2-.9 2.8-1.1 4.5-.9v-7C8.8 2.1 7.2 2.3 6 3.2zM6 3.2v7'},
  searching:{word:'Searching',group:'working',tone:'working',note:'Searching the web',icon:'M5 1.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7zM7.6 7.6l2.9 2.9'},
  thinking:{word:'Thinking',group:'working',tone:'working',note:'Working out the next step',icon:'M4.4 8.2C3.3 7.5 2.7 6.4 2.7 5.1a3.3 3.3 0 0 1 6.6 0c0 1.3-.6 2.4-1.7 3.1zM4.8 10.6h2.4'},
  delegating:{word:'Delegating',group:'working',tone:'working',note:'Handing work to helper agents',icon:'M1.5 6h2.5L7 2.8h3.5M4 6l3 3.2h3.5'},
  listening:{word:'Listening',group:'listening',tone:'listening',note:'Waiting for the other agent through the bridge',icon:'M2.2 6h.01M4.9 3.6a3.4 3.4 0 0 1 0 4.8M7.6 1.6a6.2 6.2 0 0 1 0 8.8'},
  finished:{word:'Finished',group:'finished',tone:'rest',note:'Finished its turn',icon:'M2 6.4l2.7 2.7L10 3.3'},
  stopped:{word:'Stopped',group:'finished',tone:'rest',note:'Stopped before finishing',icon:'M3 3h6v6H3z'},
  failed:{word:'Failed',group:'finished',tone:'failed',note:'Ended with an error',icon:'M2.8 2.8l6.4 6.4M9.2 2.8l-6.4 6.4'},
  quiet:{word:'Quiet',group:'quiet',tone:'rest',note:'No recent activity',icon:'M9.9 7.3A4.4 4.4 0 1 1 4.7 2.1a3.8 3.8 0 0 0 5.2 5.2z'}
}).map(([key,s])=>[key,Object.freeze({short:'',...s,key,group:GROUP[s.group]})]));
const KIND_STATUS = {type:'writing',run:'running',read:'reading',web:'searching',think:'thinking',delegate:'delegating',quiet:'quiet'};
const REASON_STATUS = {wait:['approval','question','stuck'],done:['finished','stopped','failed']};

// "listening" means a wait is open, perhaps in the background. "awaiting" means the agent does nothing else.
// A request to the user outranks awaiting. Awaiting outranks the rest, because a session
// blocked in a tool call otherwise looks busy, then quiet, or stuck on errors it has left behind.
function agentStatus(a) {
  if (a.job) return jobStatus(a);
  const reason=REASON_STATUS[a.kind]?.includes(a.reason) ? a.reason : '';
  const asks=a.ask||a.requests?.length;
  if (a.kind==='wait' && (asks || !a.awaiting || reason!=='stuck'))
    return STATUS[asks && reason!=='question' ? 'approval' : reason||'attention'];
  if (a.awaiting) return STATUS.listening;
  if (a.kind==='done') return STATUS[reason||'finished'];
  return STATUS[KIND_STATUS[a.kind]||'thinking'];
}
function jobStatus(a) {
  const failed=a.jobStatus==='Failed', needs=a.kind==='wait';
  const base=failed ? STATUS.failed : needs ? STATUS.attention : a.kind!=='done' ? STATUS.reading
    : a.jobStatus==='Report ready' ? STATUS.finished : STATUS.stopped;
  return {...base,short:'',group:needs?GROUP.needs:base.group,tone:needs?'needs':base.tone,
    word:failed?'Failed':needs?'Findings':a.jobStatus==='Report ready'?'Ready':a.jobStatus||base.word};
}
// A session with an open wait is still running, so it must not be restarted as a second process.
const isIdle = a => a.kind==='done' && !a.listening;
// With several open waits nobody knows which session is still open, so none may be started a second time.
const canRestart = a => isIdle(a) && !a.mayListen;
const toneColor = (tone,look) => TONES[tone][look==='loft'?1:0];

const statusSvg = s => `<svg class="st-icon" viewBox="0 0 12 12" aria-hidden="true" style="color:var(--tone-${s.tone})"><path d="${s.icon}"/></svg>`;
const statusPaths = new Map();
function drawStatus(ctx,s,x,y,size,color) {
  if (!statusPaths.has(s.icon)) statusPaths.set(s.icon,new Path2D(s.icon));
  ctx.save();
  ctx.translate(x,y); ctx.scale(size/12,size/12);
  ctx.strokeStyle=color; ctx.lineWidth=1.5; ctx.lineCap=ctx.lineJoin='round';
  ctx.stroke(statusPaths.get(s.icon));
  ctx.restore();
}
const statusLegend = () => Object.values(STATUS).map(s=>`<li title="${s.note}">${statusSvg(s)}<span>${s.word}<span class="vh">. ${s.note}</span></span></li>`).join('');
