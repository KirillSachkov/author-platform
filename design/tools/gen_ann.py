import re,sys; sys.path.insert(0,'.')
from ann_parts import *
app=open('canvas/project/App.dc.html',encoding='utf-8').read()
helmet=re.search(r'<helmet>([\s\S]*?)</helmet>',app).group(1)
nav='''<div class="navc"><button class="navch"><span class="navct">Навигация</span>'''+CH+'''</button><div class="navtiles"><button class="navt"><span class="navti"><svg class="i" width="22" height="22" viewBox="0 0 24 24"><path d="M4 19h5v-5h5V9h6"></path><circle cx="20" cy="9" r="1.6" fill="currentColor"></circle></svg></span><span class="navtl">Путь</span></button><button class="navt"><span class="navti"><svg class="i" width="22" height="22" viewBox="0 0 24 24"><rect x="4" y="9" width="16" height="11" rx="2"></rect><path d="M6.5 6h11M9 3h6"></path></svg></span><span class="navtl">Важное</span></button><button class="navt"><span class="navti"><svg class="i" width="22" height="22" viewBox="0 0 24 24"><circle cx="12" cy="12" r="2.2" fill="currentColor"></circle><path d="M8 8a5.6 5.6 0 0 0 0 8M16 8a5.6 5.6 0 0 1 0 8M5.2 5.2a9.6 9.6 0 0 0 0 13.6M18.8 5.2a9.6 9.6 0 0 1 0 13.6"></path></svg></span><span class="navtl">Эфиры</span></button><button class="navt"><span class="navti"><svg class="i" width="22" height="22" viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z"></path></svg></span><span class="navtl">Чат</span></button></div></div>'''
cont='''<div class="contm"><span class="cmi"><svg class="if" width="16" height="16" viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z"></path></svg></span><span class="rt"><span class="mono">Продолжить с 04:12</span><span class="rtitle">Чистый голос без студии</span><span class="rsub">Работа со звуком · Урок 2 из 8</span><span class="cbar2"><span style="width: 37%"></span></span></span>'''+CH+'''</div>'''
X=re.search(r'const X = \{([\s\S]*?)\n    \};',ITEMS_JS).group(1)
X=re.sub(r', go: \(\) => .*? \}(?=,\n)',' }',X+'\n') if False else re.sub(r', go: .*\},$',' },',X,flags=re.M)
logic='''class Component extends DCLogic {
  renderVals() {
    const X = {'''+X+'''
    };
    Object.keys(X).forEach((k) => { X[k].go = () => {}; X[k].close = () => {}; });
    const N = { A: 'Сообщение от автора', B: 'Афиша', C: 'Плакат', D: 'Лента карточек' };
    const S = { A: 'Живой голос, вложение ведёт к делу', B: 'Обложка сверху, текст снизу', C: 'Крупный заголовок и рисунок', D: 'Сразу все объявления, листаются вбок' };
    const mk = (k, ids) => ({ name: k + ' · ' + N[k], sub: S[k], vA: k === 'A', vB: k === 'B', vC: k === 'C', vD: k === 'D', a: X[ids[0]], list: ids.map((i) => X[i]) });
    const L = ['A', 'B', 'C', 'D'], all = ['mics', 'live', 'lesson'];
    const kinds = [['mics', 'live', 'lesson'], ['live', 'mics', 'lesson'], ['lesson', 'live', 'mics'], ['task', 'clive']];
    return { row1: L.map((k) => mk(k, all)), row2: L.map((k) => ({ list: (k === 'D' ? [['task', 'clive'], all] : kinds.slice(1)).map((ids) => mk(k, ids)) })), row3: L.map((k) => mk(k, all)) };
  }
}'''
head=lambda t,s:f'<div class="bhd"><h2 class="h2">{t}</h2><p>{s}</p></div>'
cap='<div class="cap"><b>{{ sec.name }}</b><span>{{ sec.sub }}</span></div>'
body=f'''<div class="brd">
{head('На телефоне, 390','Как это выглядит на Главной участника: навигация, объявление, продолжение.')}
<div class="gr4"><sc-for list="{{{{ row1 }}}}" as="sec" hint-placeholder-count="4"><div>{cap}<div class="fr app Lm">{nav}{MARK}{cont}</div></div></sc-for></div>
{head('Другие поводы','Эфир, новый урок и задание курса. У каждого повода свой цвет и рисунок.')}
<div class="gr4"><sc-for list="{{{{ row2 }}}}" as="col" hint-placeholder-count="4"><div class="fr app Lm"><sc-for list="{{{{ col.list }}}}" as="sec" hint-placeholder-count="3">{MARK}</sc-for></div></sc-for></div>
{head('Тёмная тема','')}
<div class="gr4"><sc-for list="{{{{ row1 }}}}" as="sec" hint-placeholder-count="4"><div class="fr app Lm dark">{nav}{MARK}</div></sc-for></div>
{head('Планшет и компьютер','Те же карточки сами перестраиваются на ширине от 560.')}
<div class="gr2"><sc-for list="{{{{ row3 }}}}" as="sec" hint-placeholder-count="4"><div>{cap}<div class="fr app Ld wide">{nav}{MARK}{cont}</div></div></sc-for></div>
</div>'''
W,H=1800,int(sys.argv[1]) if len(sys.argv)>1 else 2600
css='''
.brd{width:1800px;box-sizing:border-box;padding:48px;background:oklch(0.915 0.01 115);color:var(--fg)}
.bhd{margin:56px 0 20px}.bhd:first-child{margin-top:0}.bhd p{font-size:15px;color:var(--mfg);margin-top:4px}
.gr4{display:grid;grid-template-columns:repeat(4, 390px);gap:48px;align-items:start}
.gr2{display:grid;grid-template-columns:repeat(2, 828px);gap:40px 48px;align-items:start}
.cap{display:flex;flex-direction:column;gap:2px;margin-bottom:12px}.cap b{font-size:17px}.cap span{font-size:14px;color:var(--mfg)}
.fr.app{position:relative;inset:auto;background:var(--bg);border-radius:28px;padding:16px;overflow:hidden}
.fr.app > :first-child{margin-top:0}
'''
html=f'''<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<title>Объявления · варианты</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>{helmet}<style>{css}</style>
</helmet>
{body}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":{W},"height":{H}}}}}'>
{logic}
</script>
</body>
</html>'''
open('canvas/project/Announcements.dc.html','w',encoding='utf-8').write(html)
