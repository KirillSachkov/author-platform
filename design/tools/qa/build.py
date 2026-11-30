import sys, re, json, html as H
src = open(sys.argv[1], encoding='utf-8').read()
out = sys.argv[2]
props = sys.argv[3] if len(sys.argv) > 3 else '{}'
helmet = re.search(r'<helmet>([\s\S]*?)</helmet>', src).group(1)
body = re.search(r'</helmet>([\s\S]*?)</x-dc>', src).group(1)
script = re.search(r'<script type="text/x-dc" data-dc-script[^>]*>([\s\S]*?)</script>', src).group(1)
RUNTIME = r'''
class DCLogic {
  constructor(props){ this.props = props || {}; this.state = {}; }
  setState(p){ const n = typeof p === 'function' ? p(this.state) : p; this.state = Object.assign({}, this.state, n); schedule(); }
}
let comp, tpl, rootEl, pending = false;
function schedule(){ if (pending) return; pending = true; Promise.resolve().then(() => { pending = false; draw(true); }); }
function get(ctx, path){ path = path.trim(); if (path === 'true') return true; if (path === 'false') return false; if (/^-?\d+(\.\d+)?$/.test(path)) return +path; let v = ctx; for (const k of path.split('.')) { if (v == null) return undefined; v = v[k]; } return v; }
function interp(str, ctx){ return str.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, p) => { const v = get(ctx, p); return v == null || v === false ? '' : String(v); }); }
function whole(str){ const m = str.match(/^\{\{\s*([^}]+?)\s*\}\}$/); return m ? m[1] : null; }
const EV = { onclick: 'click', onchange: 'input', onscroll: 'scroll', oninput: 'input' };
function render(node, ctx, parent){
  if (node.nodeType === 3) { parent.appendChild(document.createTextNode(interp(node.nodeValue, ctx))); return; }
  if (node.nodeType !== 1) return;
  const tag = node.tagName.toLowerCase();
  if (tag === 'sc-if') { if (get(ctx, whole(node.getAttribute('value')))) for (const c of node.childNodes) render(c, ctx, parent); return; }
  if (tag === 'sc-for') { const list = get(ctx, whole(node.getAttribute('list'))) || []; const as = node.getAttribute('as'); list.forEach((it) => { const c2 = Object.assign({}, ctx, { [as]: it }); for (const c of node.childNodes) render(c, c2, parent); }); return; }
  const el = node.namespaceURI === 'http://www.w3.org/2000/svg' ? document.createElementNS(node.namespaceURI, node.tagName) : document.createElement(tag);
  for (const a of node.attributes) {
    const name = a.name, w = whole(a.value);
    if (EV[name.toLowerCase()]) { const fn = get(ctx, w); if (typeof fn === 'function') el.addEventListener(EV[name.toLowerCase()], fn); continue; }
    if (name === 'ref') { const fn = get(ctx, w); if (typeof fn === 'function') fn(el); continue; }
    if (w !== null) { const v = get(ctx, w); if (v === false || v == null) continue; if (name === 'value') { el.value = v; } el.setAttribute(name, v === true ? '' : String(v)); continue; }
    el.setAttribute(name, interp(a.value, ctx));
  }
  for (const c of (tag === 'template' ? node.content.childNodes : node.childNodes)) render(c, ctx, el);
  parent.appendChild(el);
}
function draw(again){
  const sc = rootEl.querySelector('.scroll'); const y = sc ? sc.scrollTop : 0;
  const ae = document.activeElement, aCls = ae && ae.tagName === 'INPUT' ? ae.className : null, sel = ae && ae.selectionStart;
  const vals = comp.renderVals();
  const frag = document.createElement('div');
  for (const c of tpl.content.childNodes) render(c, vals, frag);
  rootEl.replaceChildren(...frag.childNodes);
  const sc2 = rootEl.querySelector('.scroll'); if (sc2 && again) sc2.scrollTop = y;
  if (aCls) { const inp = rootEl.querySelector('input.' + aCls.split(' ')[0]); if (inp) { inp.focus(); try { inp.setSelectionRange(sel, sel); } catch (e) {} } }
  if (comp.componentDidUpdate && again) comp.componentDidUpdate();
}
'''
page = f'''<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>viewer</title>{helmet}</head><body>
<div id="root"></div>
<template id="tpl">{body}</template>
<script>
{RUNTIME}
{script}
tpl = document.getElementById('tpl'); rootEl = document.getElementById('root');
comp = new Component({json.loads(props) and props or '{}'});
window.comp = comp;
draw(false);
if (comp.componentDidMount) comp.componentDidMount();
</script></body></html>'''
open(out, 'w', encoding='utf-8').write(page)
print('built', out)
