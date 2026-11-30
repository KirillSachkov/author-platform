import re,sys; sys.path.insert(0,'.')
import pay_parts as P
app=open('canvas/project/App.dc.html',encoding='utf-8').read()
helmet=re.search(r'<helmet>([\s\S]*?)</helmet>',app).group(1)
bar='<div class="cbar"><span class="iconbtn"><svg class="i" width="22" height="22" viewBox="0 0 24 24"><path d="M19 12H5M11 18l-6-6 6-6"></path></svg></span><span class="tbt">{{ f.bar }}</span></div>'
def frame(dev,cls,lay,safe):
    isl='<div class="island"></div>' if dev=='d390' else ''
    return f'<div class="dev {cls}"><div class="scr {dev}"><div class="app {lay} {safe} solo">{isl}<div class="safe"></div><div class="main"><div class="scroll"><div class="page cpage">{P.PAY.replace("{{ py.","{{ f.py.")}</div></div>{bar}</div></div></div></div>'
cap='<div class="cap"><b>{{ f.name }}</b><span>{{ f.note }}</span></div>'
logic='''class Component extends DCLogic {'''+P.VIEW_JS+'''
  renderVals() {
    const T = (label, i, cls) => ({ label: label, cls: cls || '', go: () => {}, [i]: true });
    const ct = [T('Группа', 'iChat'), T('Навигация', 'iPath'), T('Знания', 'iBook')], kt = [T('Клуб', 'iDoc', 'cur'), T('Чат', 'iChat'), T('Старт', 'iPath'), T('Эфир', 'iLive')];
    const F = (name, note, id, st, x) => ({ name: name, note: note, bar: '', py: this.payView(Object.assign({ id: id, st: st, email: 'student@example.com', tiles: id === 'club' ? kt : ct, startTitle: 'Как устроен курс' }, x || {})) });
    return {
      a: [F('Курс', 'заказ', 'first', 'form'), F('Клуб', 'месяц или год', 'club', 'form'), F('Ошибка в почте', 'гость', 'first', 'form', { email: 'student@', err: 'Проверь почту' }), F('Нажал «Оплатить»', 'открываем внешний сервис', 'first', 'opening')],
      b: [F('Вернулся, не оплатив', 'статус ждёт сам', 'first', 'wait'), F('Деньги ушли', 'обычно пара секунд', 'first', 'check'), F('Задержка', 'банк долго отвечает', 'first', 'slow'), F('Отказ', 'можно сразу повторить', 'first', 'fail')],
      c: [F('Счёт истёк', 'создаём новый', 'first', 'exp'), F('Пропала сеть', 'обновится само', 'first', 'off'), F('Уже куплено', 'второй раз не берём', 'first', 'dup'), F('Платил гость', 'код вместо пароля', 'first', 'code')],
      e: [F('Курс открыт', 'сразу первый урок', 'first', 'ok'), F('Клуб открыт', 'первые шаги', 'club', 'ok')],
      t: [F('Планшет · заказ', '', 'club', 'form'), F('Планшет · проверка', '', 'club', 'check'), F('Планшет · готово', '', 'club', 'ok')],
      d: [F('Компьютер · заказ', '', 'first', 'form'), F('Компьютер · отказ', '', 'first', 'fail')],
      d2: [F('Компьютер · клуб', '', 'club', 'form'), F('Компьютер · готово', '', 'first', 'ok')] };
  }
}'''
def row(n,f): return f'<div class="rw"><sc-for list="{{{{ {n} }}}}" as="f" hint-placeholder-count="4"><div>{cap}{f}</div></sc-for></div>'
ph=frame('d390','','Lm','s54'); tb=frame('d768','dt','Lt','s24'); ds=frame('d1280','dd','Ld','')
H2=lambda t:f'<h2 class="bh2">{t}</h2>'
body='<div class="brd">'+H2('Заказ')+row('a',ph)+H2('Оплата идёт')+row('b',ph)+H2('Особые случаи')+row('c',ph)+H2('Готово: с чего начать')+row('e',ph)+H2('Планшет')+row('t',tb)+H2('Компьютер')+row('d',ds)+row('d2',ds)+'</div>'
W=2760; H=int(sys.argv[1]) if len(sys.argv)>1 else 6000
css='''.brd{width:2760px;box-sizing:border-box;padding:48px;background:oklch(0.915 0.01 115);color:var(--fg)}
.bh2{font-size:26px;font-weight:700;letter-spacing:-0.03em;margin:64px 0 20px}.bh2:first-child{margin-top:0}
.rw{display:flex;gap:48px;align-items:flex-start;margin-bottom:40px}
.cap{display:flex;gap:10px;align-items:baseline;margin-bottom:12px;min-height:24px}.cap b{font-size:17px}.cap span{font-size:14px;color:var(--mfg)}
.scr.d768{height:760px}.scr.d1280{height:720px}.dev .tbt:empty{display:none}
.brd .app.solo.Ld .page{padding:80px 48px 48px;max-width:none}
'''
html=f'''<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<title>Оплата · все статусы</title>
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
open('canvas/project/Payment.dc.html','w',encoding='utf-8').write(html)
