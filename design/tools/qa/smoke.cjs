const fs = require('fs');
const file = process.argv[2];
const html = fs.readFileSync(file, 'utf8');
const m = html.match(/<script type="text\/x-dc" data-dc-script[^>]*>([\s\S]*?)<\/script>/);
const src = 'class DCLogic { setState(p){ this.state = Object.assign({}, this.state, typeof p === "function" ? p(this.state) : p); } }\n' + m[1] + '\n;Component';
const Component = eval(src);
global.setTimeout = (f) => 0; global.clearTimeout = () => {};

// markup holes: top-level names must exist in renderVals output
const markup = html.slice(0, html.indexOf('<script type="text/x-dc"'));
const aliases = new Set([...markup.matchAll(/as="(\w+)"/g)].map((x) => x[1]));
const tops = new Set([...markup.matchAll(/\{\{\s*([\w$]+)/g)].map((x) => x[1]).filter((n) => !aliases.has(n) && n !== 'true' && n !== 'false'));

const c = new Component();
const D = c.D();
let n = 0, errs = [];
const viewers = D.VIEW.map((v) => v[0]);
const devices = D.DEV.map((d) => d[0]);
const stacks = [
  [], [{ s: 'nav' }], [{ s: 'col', id: 'mics' }], [{ s: 'col', id: 'start' }], [{ s: 'col', id: 'montage' }],
  [{ s: 'mat', id: 'noise' }], [{ s: 'mat', id: 'howclub' }], [{ s: 'course', id: 'first' }], [{ s: 'course', id: 'sound' }, { s: 'lesson', id: 's2' }], [{ s: 'profile' }], [{ s: 'lives' }], [{ s: 'course', id: 'first' }, { s: 'nav', id: 'first' }], [{ s: 'course', id: 'sound' }, { s: 'nav', id: 'sound' }]
];
const call = (fn, label) => { if (typeof fn === 'function') { try { fn(); } catch (e) { errs.push(label + ': ' + e.message); } } };
for (const v of viewers) for (const d of devices) for (const tab of ['home', 'courses', 'materials']) for (const st of stacks) for (const net of ['ok', 'err']) {
  c.state = c.fresh(v, null); c.state.device = d; c.state.net = net; c.state.tab = tab; c.state.stacks = { [tab]: st.slice() };
  try {
    const r = c.renderVals(); n++;
    for (const k of tops) if (!(k in r)) errs.push('missing top ' + k);
    if (r.scr.isNav) { if (!r.nv.secs.length) errs.push('nav empty ' + v); r.nv.anchors.forEach((a) => call(a.go, 'anchor')); r.nv.secs.forEach((s) => { s.rows.forEach((x) => { if (!x.title) errs.push('nav row no title'); }); s.topics.forEach((t) => { if (!t.items.length) errs.push('topic empty ' + t.title); }); }); }
    if (r.scr.isCol && r.co.items.length < 3) errs.push('col items');
    if (r.scr.isHome) for (const sec of r.home) { if (sec.isMats && !sec.items.length) errs.push('home mats empty ' + v); }
    if (r.scr.isMaterials && net === 'ok' && st.length === 0 && r.mb.hasCols !== (v !== 'guest' && v !== 'new')) errs.push('cols ' + v);
    if (r.scr.isHome && r.homeCols.reduce((a, x) => a + x.secs.length, 0) !== r.home.length) errs.push('home split');
  } catch (e) { errs.push([v, d, tab, JSON.stringify(st), net, e.stack.split('\n').slice(0, 3).join(' | ')].join(' ')); }
}

// interaction paths
const fresh = (v) => { c.state = c.fresh(v, null); c.state.device = devices[0]; };
const H = () => c.renderVals().home;
fresh('member'); let r = c.renderVals();
if (!H()[0].isNavCard || !H()[1].isAnn || !H()[2].isCont || !H()[3].isLive) errs.push('member home order ' + H().slice(0, 4).map((x) => Object.keys(x).find((k) => k.startsWith('is'))).join(','));
const nc = H()[0]; if (nc.tiles.map((x) => x.label).join() !== 'Путь,Важное,Эфиры,Чат') errs.push('tiles ' + nc.tiles.map((x) => x.label));
nc.tiles[1].go(); c.componentDidUpdate(); r = c.renderVals(); if (!r.scr.isNav || c.state.navSec !== 'key') errs.push('tile jump');
fresh('member'); H()[0].tiles[2].go(); if (!c.renderVals().scr.isLives) errs.push('tile lives');
fresh('member'); H()[3].lives[0].remind(); if (!c.state.rem.lv1) errs.push('remind');
c.state.sc = 10; c.checkGoal(); if (!c.state.reached) errs.push('goal10');
fresh('member'); if (H()[1].list.length !== 3 || !H()[1].list[0].pin || H()[1].list[0].canClose) errs.push('ann'); H()[1].list[1].close(); if (H()[1].list[1].out !== 'out') errs.push('ann out'); c.annKill('live'); if (H()[1].list.length !== 2) errs.push('ann close'); H()[1].list[1].go();
// pay
fresh('bought'); c.push({ s: 'course', id: 'sound' }); r = c.renderVals(); if (!r.scr.isLand || r.ld.btn !== 'Вступить') errs.push('land club');
r.ld.buy(); r = c.renderVals(); if (!r.scr.isPay || !r.py.isForm || !r.py.hasPeriod || r.hasBottomNav) errs.push('pay form');
r.py.periods[1].pick(); r.py.pay(); if (c.state.pay.st !== 'opening') errs.push('opening'); c.paySet({ st: 'wait' }); c.push({ s: 'ext', id: 'club' }); r = c.renderVals(); if (!r.scr.isExt) errs.push('ext');
c.back(); for (const x of ['wait','check','slow','fail','exp','dup','off']) { c.paySet({ st: x }); r = c.renderVals(); if (!r.py.isStat || !r.py.stTitle) errs.push('stat ' + x); }
c.paySet({ st: 'wait' }); c.state.net = 'err'; if (c.renderVals().py.stTitle !== 'Нет связи') errs.push('off'); c.state.net = 'ok';
c.payTo('checkslow'); if (c.state.pay.st !== 'check') errs.push('check'); c.payAct('home')(); if (!H()[0].isPay || !H()[0].spin) errs.push('strip'); H()[0].go();
c.payTo('ok'); r = c.renderVals(); if (!r.py.isOk || c.state.viewer !== 'member' || r.py.tiles.length !== 4) errs.push('club ok ' + c.state.viewer);
fresh('new'); c.payOpen('club'); c.payTo('ok'); if (c.state.viewer !== 'joined' || c.renderVals().py.tiles[0].label !== 'Клуб') errs.push('joined ok'); c.renderVals().py.startGo(); if (!c.renderVals().scr.isNav) errs.push('club start');
fresh('guest'); c.push({ s: 'course', id: 'first' }); c.renderVals().ld.buy(); c.renderVals().py.pay(); if (!c.renderVals().py.hasErr) errs.push('mail err'); c.renderVals().py.onEmail({ target: { value: 'a@b.example' } }); c.renderVals().py.pay(); c.payTo('ok'); r = c.renderVals(); if (!r.py.isCode) errs.push('code'); r.py.onCode({ target: { value: '123456' } }); c.payTo('ok'); r = c.renderVals(); if (!r.py.isOk || c.state.viewer !== 'bought') errs.push('guest ok'); r.py.startGo(); if (c.renderVals().scr.isCourse !== true) errs.push('course start');
fresh('member'); c.payOpen('club'); if (c.renderVals().py.stTitle !== 'Ты уже в клубе') errs.push('dup');
fresh('lapsed'); if (!H()[0].isLapse || !H()[1].isHero || c.state.viewer !== 'learner') errs.push('lapsed'); H()[0].go(); if (!c.renderVals().scr.isPay) errs.push('lapsed pay');
// nav styles
for (const dv of devices) for (const ns of ['mix','hmenu','float','list']) for (const e of [null, { s: 'course', id: 'sound' }, { s: 'nav', id: 'sound' }, { s: 'lives' }]) for (const tb of ['home','courses','materials']) { fresh('member'); c.state.device = dv; c.state.navStyle = ns; c.state.tab = tb; if (e) c.state.stacks = { [tb]: [e] }; r = c.renderVals(); if (c.layout() === 'd') { if (!r.hasFm) errs.push('fm ' + tb + JSON.stringify(e)); r.fmenu.forEach((x) => { fresh('member'); c.state.device = dv; c.state.tab = tb; if (e) c.state.stacks = { [tb]: [e] }; x.go(); c.renderVals(); }); } }
fresh('member'); r = c.renderVals(); r.goLives(); r = c.renderVals(); if (!r.scr.isLives || r.lv.upcoming.length !== 3 || r.lv.recs.length !== 2) errs.push('lives page ' + r.lv.upcoming.length + '/' + r.lv.recs.length);
r.lv.allRecs(); r = c.renderVals(); if (!r.scr.isMaterials || r.mb.items.length !== 2 || r.mb.hasCols) errs.push('recs filter ' + r.mb.items.length);
fresh('member'); r = c.renderVals(); r.goNav(); r = c.renderVals();
const keys = r.nv.secs.map((x) => x.anchor); if (keys.join() !== 'nv-how,nv-path,nv-key,nv-lives,nv-comm') errs.push('member nav ' + keys);
r.nv.secs[2].rows[1].go(); c.state.sc = 8; c.checkGoal(); r = c.renderVals(); if (!r.scr.isCol || !c.state.reached || !r.co.isMics) errs.push('nav->mics');
fresh('member'); c.goNav(); r = c.renderVals(); r.nv.secs[2].rows[3].go(); if (c.state.tab !== 'materials') errs.push('all topics link');
// joined onboarding
fresh('joined'); c.state.sc = 9; r = c.renderVals();
if (!H()[0].isNavCard || !H()[0].hasCount || H().find((x) => x.isCont)) errs.push('joined home');
H()[0].go(); r = c.renderVals(); if (r.nv.secs[0].anchor !== 'nv-steps') errs.push('joined nav steps');
const st = () => c.navVals({ s: 'nav' }).secs[0].rows;
st()[0].go(); c.back(); st()[1].go(); c.back(); st()[2].go(); c.back(); st()[3].go(); c.checkGoal();
if (!c.onbDone() || !c.state.reached) errs.push('onboarding ' + JSON.stringify(c.state.onb));
c.tabTo('home'); if (H()[0].hasCount) errs.push('navcard after onb');
fresh('joined'); if (c.hasCourse('first') || !c.hasCourse('sound')) errs.push('joined access');
// course nav + lives tab
fresh('member'); c.push({ s: 'course', id: 'first' }); r = c.renderVals(); if (!r.hasCbarNav) errs.push('cbar nav');
r.cbarNav(); r = c.renderVals(); if (r.nv.title !== 'Навигация по курсу' || r.nv.secs.length < 3) errs.push('course nav ' + r.nv.secs.map((x) => x.anchor));
fresh('learner'); c.push({ s: 'course', id: 'first' }); c.state.cseg = { first: 'lives' }; r = c.renderVals(); if (!r.cs.hasLives || r.cs.hasRecs) errs.push('learner course lives');
fresh('member'); c.push({ s: 'course', id: 'sound' }); c.state.cseg = { sound: 'lives' }; r = c.renderVals(); if (!r.cs.hasLives) errs.push('member sound lives');
// marks
fresh('member'); c.tabTo('materials'); r = c.renderVals(); if (!r.mb.cols[0].hasUpd || !r.mb.cols[0].isMics || !r.mb.hasLive) errs.push('col mark/strip');
r.mb.cols[0].go(); c.tabTo('materials'); r = c.renderVals(); if (r.mb.cols[0].hasUpd) errs.push('col mark not cleared');
fresh('member'); c.tabTo('courses'); r = c.renderVals(); if (!r.cl.items.find((x) => x.hasUpd)) errs.push('course upd mark');
// dark
fresh('member'); c.setState({ theme: 'dark' }); fresh('learner'); r = c.renderVals(); if (r.appCls.indexOf('dark') === -1) errs.push('dark persist');
// others
fresh('learner'); c.goNav(); r = c.renderVals(); if (r.nv.title !== 'Навигация') errs.push('learner nav');
fresh('joined'); { const t = H()[0].tiles; if (t.length !== 4 || t[0].cls !== 'cur') errs.push('joined tiles'); t[1].go(); c.back(); if (H()[0].tiles[1].cls !== 'done' || !H()[0].tiles[1].iDone) errs.push('joined tile done'); }
for (const v of ['guest','new']) { fresh(v); if (!H()[0].isHero || H().length !== 2 || H().find((x) => x.isNavCard) || H()[1].items.length < 3) errs.push('public home ' + v); H()[0].go(); fresh(v); c.state.tab = 'materials'; r = c.renderVals(); if (r.mb.items.some((m) => m.lock)) errs.push('public lock ' + v); }
for (const v of ['bought','learner']) { fresh(v); if (H().find((x) => x.isNavCard)) errs.push('nav for ' + v); if (!H()[0].isHero || !H()[1].isNexts || H()[1].rows.length !== 3 || H()[0].tiles.length !== 3) errs.push('course home ' + v); H()[0].go(); fresh(v); H()[1].rows[0].go(); }

fresh('guest'); c.state.tab = 'materials'; r = c.renderVals(); if (r.mb.items.some((m) => m.isNew) || r.mb.hasLive) errs.push('guest');

// Every learner section keeps the same global navigation at each device width.
for (const d of devices) {
  const phone = Number(d) < 600;
  for (const tab of ['home','courses','materials']) {
    fresh('member');
    Object.assign(c.state, { device: d, navStyle: 'hybrid', tab, stacks: {} });
    r = c.renderVals();
    if (!r.hybridHead || r.hasBottomNav !== phone || r.mobileTabs !== phone || Boolean(r.hasSide) === phone)
      errs.push('section navigation ' + d + ' ' + tab);
    if (tab === 'home') {
      r.fmenu.find(x => x.label === 'Мои курсы').go();
      c.renderVals().fmenu.find(x => x.label === 'Обзор').go();
      if (c.renderVals().homeHeading !== 'Главная') errs.push('home overview ' + d);
    }
  }
  c.state.tab = 'courses'; c.state.stacks = { courses: [{ s: 'lesson', id: 's2' }] };
  r = c.renderVals();
  if (r.hasBottomNav !== phone || r.lessonDrawer !== phone || Boolean(r.hasSide) === phone || !phone && !r.cb.rows.length)
    errs.push('lesson navigation ' + d);
}

const uniq = [...new Set(errs)];
console.log('renders', n, 'tops', tops.size, 'errors', uniq.length);
uniq.slice(0, 30).forEach((e) => console.log(' -', e));
process.exit(uniq.length ? 1 : 0);
