// --- Hit testing & camera ---
function hitTest(mx, my) {
  for (let i = labelBoxes.length - 1; i >= 0; i--) {
    const r = labelBoxes[i];
    if (mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h) return {type:'agent', id:r.id};
  }
  const [cx,cy] = P(cat.x+0.4, cat.y+0.25, 0.25);
  if (Math.hypot(mx - cx, my - cy) < S*1.15) return {type:'cat'};
  for (const b of bodies.values()) {
    const [bx,by] = P(b.x, b.y, 1.05);
    if (Math.hypot(mx - bx, my - by) < S*1.05) return {type:'agent', id:b.a.id};
    if (b.desk < desks.length) {
      const d = desks[b.desk], [dx,dy] = P(d[0], d[1]+0.4, 0.9);
      if (Math.hypot(mx - dx, my - dy) < S*1.05) return {type:'agent', id:b.a.id};
    }
  }
  return null;
}

ov.addEventListener('pointerdown', e => { drag = {x:e.clientX, y:e.clientY, px:panX, py:panY}; moved = false; ov.classList.add('dragging'); });
window.addEventListener('pointermove', e => {
  const r = ov.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
  if (drag) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 4) moved = true;
    if (moved) { panX = drag.px + dx; panY = drag.py + dy; }
    return;
  }
  if (mx >= 0 && my >= 0 && mx <= r.width && my <= r.height) {
    const hit = hitTest(mx, my);
    hoverId = hit && hit.type == 'agent' ? hit.id : null;
    ov.classList.toggle('pointer', !!hit);
  }
});
window.addEventListener('pointerup', e => {
  if (!drag) return;
  const wasMoved = moved; drag = null; ov.classList.remove('dragging');
  if (wasMoved) return;
  const r = ov.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
  if (mx < 0 || my < 0 || mx > r.width || my > r.height) return;
  const hit = hitTest(mx, my);
  if (!hit) return;
  if (hit.type == 'cat') {
    cat.purr = 2.5;
    for (let i = 0; i < 4; i++) hearts.push({x:cat.x+0.2+Math.random()*0.4, y:cat.y+0.1+Math.random()*0.3, z:0.7+i*0.1, life:1});
    if (ac) chime([523,659,784], 0.04);
    toast('Purr... Office cat appreciates the break.');
  } else {
    if (isExpanded()) $('#fullView').click();
    pick(hit.id);
  }
});
ov.addEventListener('wheel', e => { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.12 : 0.89)); }, {passive:false});
function setZoom(z) { zoom = Math.max(0.6, Math.min(2.4, z)); $('#zReset').textContent = Math.round(zoom*100) + '%'; }
$('#zIn').onclick = () => setZoom(zoom * 1.15);
$('#zOut').onclick = () => setZoom(zoom / 1.15);
$('#zReset').onclick = () => { panX = 0; panY = 0; setZoom(1); };

// --- Diff rendering helper ---
function renderDiffHtml(diffText) {
  return String(diffText || '').split(/\r?\n/).map(line => {
    const cls = line.startsWith('+') && !line.startsWith('+++') ? 'diff-line diff-add'
      : line.startsWith('-') && !line.startsWith('---') ? 'diff-line diff-del'
      : line.startsWith('@@') || line.startsWith('diff ') || line.startsWith('---') || line.startsWith('+++') || line.startsWith('## ') ? 'diff-hdr'
      : 'diff-line';
    return `<div class="${cls}">${esc(line)}</div>`;
  }).join('');
}

function buildAskDiffHtml(d) {
  if (!d) return '';
  if (d.oldStr || d.newStr) {
    const fileHdr = d.file ? `<div class="diff-hdr">@@ ${esc(d.file)} @@</div>` : '';
    const dels = String(d.oldStr || '').split(/\r?\n/).map(l => `<div class="diff-line diff-del">- ${esc(l)}</div>`).join('');
    const adds = String(d.newStr || '').split(/\r?\n/).map(l => `<div class="diff-line diff-add">+ ${esc(l)}</div>`).join('');
    return fileHdr + dels + adds;
  }
  if (d.patch) return renderDiffHtml(d.patch);
  if (d.tool==='Write' && !d.content) return '<div class="diff-hdr">Write empty file</div>';
  if (d.content) {
    const fileHdr = d.file ? `<div class="diff-hdr">Write · ${esc(d.file)}</div>` : '';
    return fileHdr + String(d.content).split(/\r?\n/).map(l => `<div class="diff-line diff-add">+ ${esc(l)}</div>`).join('');
  }
  return '';
}
