import re,sys
app=open('canvas/project/App.dc.html',encoding='utf-8').read()
helmet=re.search(r'<helmet>([\s\S]*?)</helmet>',app).group(1)
def S(p,w=22,c='i',st=''): return f'<svg class="{c}" width="{w}" height="{w}" viewBox="0 0 24 24" aria-hidden="true"{st}>{p}</svg>'
TG='<path d="M21.5 4.2L2.9 11.4c-1.3.5-1.3 1.2-.2 1.6l4.8 1.5 1.8 5.6c.2.6.4.8.9.8.4 0 .6-.2.9-.4l2.3-2.2 4.7 3.5c.9.5 1.5.2 1.7-.8l3.1-14.6c.3-1.3-.5-1.9-1.4-1.6z"></path>'
BACK='<path d="M19 12H5M11 18l-6-6 6-6"></path>'
X='<path d="M7 7l10 10M17 7L7 17"></path>'; OKP='<path d="M5 12.5l4.5 4.5L19 7.5"></path>'
EYE='<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"></path><circle cx="12" cy="12" r="2.8"></circle>'
MAIL='<rect x="3" y="5" width="18" height="14" rx="2.5"></rect><path d="M3.5 7l8.5 6 8.5-6"></path>'
CLOCK='<circle cx="12" cy="12" r="8.5"></circle><path d="M12 7.5V12l3 2"></path>'
OFF='<path d="M4 4l16 16M5 12.5a10 10 0 0 1 4-2.4M19 12.5a10 10 0 0 0-5-2.6M8.5 16a5 5 0 0 1 6 -.6M12 19.5h.01"></path>'
LOCK='<rect x="5" y="11" width="14" height="10" rx="2"></rect><path d="M8 11V7a4 4 0 0 1 8 0v4"></path>'
DEV='<rect x="3" y="4" width="18" height="12" rx="2"></rect><path d="M8 20h8M12 16v4"></path>'
h=lambda t:f'<h1 class="h1">{t}</h1>'
def inp(lab,val='',ph='',err='',right=''):
    v=f'<span>{val}</span>' if val else f'<span class="ph0">{ph}</span>'
    return f'<div class="field"><span class="flab">{lab}</span><span class="inp ainp {"err" if err else ""}">{v}{right}</span>'+(f'<span class="ferr">{err}</span>' if err else '')+'</div>'
b=lambda t,c='btn-acc',ic='':f'<span class="btn {c}">{ic}{t}</span>'
tgb=lambda t='Войти через Telegram',c='btn-pri':b(t,c,S(TG,18,'if'))
link=lambda t:f'<span class="link">{t}</span>'
OR='<div class="or">или</div>'
def code(v='',err=''):
    cells=''.join(f'<span class="cc {"on" if i==len(v) else ""} {"bad" if err else ""}">{v[i] if i<len(v) else ""}</span>' for i in range(6))
    return f'<div class="ccs">{cells}</div>'+(f'<span class="ferr" style="text-align: center">{err}</span>' if err else '')
def ring(p,c='',fill=False): return f'<span class="pring {c}" style="align-self: center">{S(p,34 if not fill else 32,"if" if fill else "i",)}</span>'
sub=lambda t:f'<p class="psub" style="text-align: center; align-self: center">{t}</p>'
subl=lambda t:f'<p class="psub" style="max-width: none; align-self: flex-start">{t}</p>'
hc=lambda t:f'<h1 class="h1" style="text-align: center">{t}</h1>'
MARK='<span class="authmark">s.</span>'
pw=inp('Пароль','••••••••',right=S(EYE,20))
seg=lambda i:'<div class="seg">'+''.join(f'<span class="segb {"on" if k==i else ""}" style="display: grid; place-items: center">{t}</span>' for k,t in enumerate(['Вход','Регистрация']))+'</div>'
QR='<svg viewBox="0 0 21 21" width="168" height="168" shape-rendering="crispEdges" aria-hidden="true">'+''.join(f'<rect x="{x}" y="{y}" width="1" height="1"></rect>' for y in range(21) for x in range(21) if ((x<7 and y<7) or (x>13 and y<7) or (x<7 and y>13)) and ((x%14 in(0,6) and not 7<=x<14) or (y%14 in (0,6)) or (2<=x%14<=4 and 2<=y%14<=4)) or (not((x<8 and y<8) or (x>12 and y<8) or (x<8 and y>12)) and (x*7+y*11+x*y)%3==0))+'</svg>'
# --- screens
E=dict(
 mail=MARK+h('Вход')+inp('Почта',ph='name@example.com')+b('Получить код'),
 mailtg=MARK+h('Вход')+inp('Почта',ph='name@example.com')+b('Получить код')+OR+tgb(),
 code=h('Код из письма')+subl('student@example.com')+code('481')+link('Ещё раз · 0:42'),
 name=h('Как тебя зовут?')+inp('Имя',ph='Имя')+b('Готово'),
 done=ring(OKP,'okr')+hc('Привет, Аня')+b('На Главную','btn-pri'),
 tg=MARK+h('Вход')+tgb(c='btn-acc')+OR+b('По почте','btn-line',S(MAIL,18)),
 tgwait=ring(TG,'spin',True)+hc('Ждём Telegram')+b('Открыть Telegram','btn-acc')+link('Войти по почте'),
 tgmail=h('Почта для чеков')+inp('Почта',ph='name@example.com')+b('Дальше')+link('Позже'),
 pin=h('Вход')+seg(0)+inp('Почта','student@example.com')+pw+b('Войти')+link('Забыл пароль'),
 preg=h('Регистрация')+seg(1)+inp('Имя','Аня')+inp('Почта','student@example.com')+pw+b('Создать кабинет'),
 pforgot=h('Новый пароль')+inp('Почта','student@example.com')+b('Прислать ссылку'),
 psent=ring(MAIL,'mutr')+hc('Проверь почту')+sub('student@example.com')+link('Отправить ещё раз · 0:42'),
 pnew=h('Новый пароль')+inp('Пароль','••••••••',right=S(EYE,20))+b('Сохранить'),
 e1=MARK+h('Вход')+inp('Почта','student@',err='Проверь почту')+b('Получить код')+OR+tgb(),
 e2=h('Код из письма')+subl('student@example.com')+code('481903','Код не подошёл')+link('Ещё раз · 0:12'),
 e3=ring(CLOCK,'mutr')+hc('Код устарел')+b('Прислать новый'),
 e4=ring(LOCK,'mutr')+hc('Слишком много попыток')+sub('Попробуй через 15 минут')+b('Войти через Telegram','btn-line',S(TG,18,'if')),
 e5=ring(TG,'bad',True)+hc('Вход отклонён')+b('Попробовать ещё раз')+link('Войти по почте'),
 e6=ring(OFF,'mutr')+hc('Нет связи')+b('Повторить','btn-line'),
 e7=ring(MAIL,'mutr')+hc('Эта почта уже есть')+b('Войти по коду')+link('Другая почта'),
 e8=ring(DEV,'mutr')+hc('Новое устройство')+sub('Это ты?')+b('Да, это я')+b('Нет, выйти везде','btn-line'),
)
def phone(k,bar=True):
    c=E[k]; mid='center' if k in('done','tgwait','psent','e3','e4','e5','e6','e7','e8') else 'top'
    return f'<div class="dev"><div class="scr d390 sh"><div class="app Lm s54 solo"><div class="island"></div><div class="safe"></div><div class="main"><div class="abk">{S(BACK)}</div><div class="apad {mid}">{c}</div></div></div></div></div>'
def step(n,t,k): return f'<div><div class="cap"><span class="num">{n}</span><b>{t}</b></div>{phone(k)}</div>'
def row(items): return '<div class="rw">'+''.join(step(i+1,t,k) for i,(t,k) in enumerate(items))+'</div>'
def sec(t,n=''): return f'<div class="bsec"><h2 class="bh2">{t}</h2>'+(f'<span class="tagr">{n}</span>' if n else '')+'</div>'
def tablet(k): return f'<div class="dev dt"><div class="scr d768 sht"><div class="app Lt solo"><div class="main"><div class="apad center cardw">{E[k]}</div></div></div></div></div>'
def desk(inner): return f'<div class="dev dd"><div class="scr d1280 shd"><div class="app Ld solo"><div class="main">{inner}</div></div></div></div>'
HDR='<div class="hdr"><span class="logo" style="padding: 0">sachkov<span>.dev</span></span></div>'
d1=desk(HDR+f'<div class="dcenter"><div class="dcard">{E["mailtg"]}</div></div>')
d2=desk(HDR+f'<div class="dcenter"><div class="dcard two"><div class="dl0">{h("Вход")}{inp("Почта",ph="name@example.com")}{b("Получить код")}</div><div class="dq">{QR}<b>Telegram</b></div></div></div>')
ART='<svg viewBox="0 0 320 400" preserveAspectRatio="xMidYMid slice"><rect width="320" height="400" fill="oklch(0.9 0.085 88)"></rect><g transform="translate(64 90) scale(1.2)"><rect x="57" y="14" width="46" height="86" rx="23" fill="#fff" stroke="#1d1f1a" stroke-width="3"></rect><path d="M46 72v10a34 34 0 0 0 68 0V72M80 116v34M60 150h40" fill="none" stroke="#1d1f1a" stroke-width="3" stroke-linecap="round"></path><path d="M57 60h46M70 32h20M67 42h26M67 51h26" stroke="#1d1f1a" stroke-width="2.4" stroke-linecap="round"></path><circle cx="80" cy="79" r="6.5" fill="oklch(0.62 0.19 39)"></circle><path d="M30 46q-12 20 0 42M17 38q-18 28 0 58M130 46q12 20 0 42M143 38q18 28 0 58" fill="none" stroke="oklch(0.62 0.19 39)" stroke-width="3.2" stroke-linecap="round"></path></g></svg>'
d3=desk(f'<div class="split"><div class="spl">{HDR}<div class="dcenter"><div class="dcard flat">{E["pin"]}</div></div></div><div class="spr">{ART}</div></div>')
def bg(n): return '<div class="fakebg">'+'<span class="fb h"></span>'+'<span class="fb c"></span>'*n+'</div>'
d4=desk(f'{HDR}{bg(6)}<div class="scrim"></div><div class="dcenter over"><div class="dcard"><span class="mx">{S(X,20)}</span>{E["mailtg"].replace("Вход</h1>","Сохранить материал</h1>",1)}</div></div>')
sheet=f'<div class="dev"><div class="scr d390 sh"><div class="app Lm s54 solo"><div class="island"></div><div class="main">{bg(3)}<div class="scrim"></div><div class="bsheet"><span class="mx">{S(X,20)}</span>{h("Сохранить материал")}{tgb(c="btn-acc")}{OR}{inp("Почта",ph="name@example.com")}{b("Получить код","btn-pri")}</div></div></div></div></div>'
sheet2=f'<div class="dev"><div class="scr d390 sh"><div class="app Lm s54 solo"><div class="island"></div><div class="main">{bg(3)}<div class="scrim"></div><div class="bsheet"><span class="mx">{S(X,20)}</span>{E["code"]}</div></div></div></div></div>'
sheet3=f'<div class="dev"><div class="scr d390 sh"><div class="app Lm s54 solo"><div class="island"></div><div class="main">{bg(3)}<div class="tst">{S(OKP,18)}Сохранено</div></div></div></div></div>'
body='<div class="brd">'
body+=sec('1 · Код на почту','сейчас в прототипе, вместе с Telegram')+row([('Почта','mailtg'),('Код','code'),('Имя, только первый раз','name'),('Готово','done')])
body+=sec('2 · Сначала Telegram')+row([('Выбор','tg'),('Подтверждение','tgwait'),('Почта для чеков','tgmail'),('Готово','done')])
body+=sec('3 · Почта и пароль')+row([('Вход','pin'),('Регистрация','preg'),('Забыл пароль','pforgot'),('Письмо','psent'),('Новый пароль','pnew')])
body+=sec('4 · Окно поверх страницы','гость нажал «Сохранить»')+'<div class="rw">'+f'<div><div class="cap"><span class="num">1</span><b>Вход</b></div>{sheet}</div><div><div class="cap"><span class="num">2</span><b>Код</b></div>{sheet2}</div><div><div class="cap"><span class="num">3</span><b>Вернулся туда же</b></div>{sheet3}</div></div>'
body+=sec('Что может пойти не так')+'<div class="rw wrap">'+''.join(f'<div><div class="cap"><b>{t}</b></div>{phone(k)}</div>' for t,k in [('Ошибка в почте','e1'),('Неверный код','e2'),('Код устарел','e3'),('Много попыток','e4'),('Telegram: «Это не я»','e5'),('Нет связи','e6'),('Почта уже занята','e7'),('Новое устройство','e8')])+'</div>'
body+=sec('Планшет')+'<div class="rw">'+''.join(f'<div><div class="cap"><b>{t}</b></div>{tablet(k)}</div>' for t,k in [('Код на почту','mailtg'),('Код','code'),('Ждём Telegram','tgwait')])+'</div>'
body+=sec('Компьютер')+'<div class="rw wrap">'+''.join(f'<div><div class="cap"><b>{t}</b></div>{x}</div>' for t,x in [('Карточка по центру',d1),('Почта и QR Telegram',d2),('Две половины',d3),('Окно поверх страницы',d4)])+'</div></div>'
W=2760; H=int(sys.argv[1]) if len(sys.argv)>1 else 8000
css='''.brd{width:2760px;box-sizing:border-box;padding:48px;background:oklch(0.915 0.01 115);color:var(--fg)}
.bsec{display:flex;align-items:baseline;gap:16px;margin:72px 0 20px}.bsec:first-child{margin-top:0}
.bh2{font-size:28px;font-weight:700;letter-spacing:-0.03em;margin:0}
.tagr{font-size:14px;color:var(--mfg)}
.rw{display:flex;gap:48px;align-items:flex-start}.rw.wrap{flex-wrap:wrap}
.cap{display:flex;gap:10px;align-items:center;margin-bottom:12px;min-height:28px}.cap b{font-size:16px}
.num{width:26px;height:26px;border-radius:50%;background:var(--pri);color:var(--card);display:grid;place-items:center;font-size:13px;font-weight:700}
.scr.sh{height:700px}.scr.sht{height:700px}.scr.shd{height:680px}
.abk{position:absolute;left:8px;top:4px;width:44px;height:44px;display:grid;place-items:center;z-index:2}
.apad{position:absolute;inset:0;padding:64px 20px 24px;display:flex;flex-direction:column;gap:14px}
.apad.center{justify-content:center;padding-top:24px}
.apad .authmark{margin-bottom:2px}
.apad.cardw{max-width:420px;margin:0 auto;left:0;right:0}
.ainp{display:flex;align-items:center;justify-content:space-between}
.ph0{color:var(--mfg)}
.ccs{display:grid;grid-template-columns:repeat(6, 1fr);gap:8px}
.cc{height:58px;border-radius:14px;background:var(--card);border:1px solid var(--bd);display:grid;place-items:center;font-size:24px;font-weight:700}
.cc.on{box-shadow:inset 0 0 0 2px var(--acc);border-color:var(--acc)}.cc.bad{border-color:var(--err);color:var(--err)}
.brd .link{justify-content:center}
.brd .psub{margin:-6px 0 2px}
.hdr{position:absolute;left:40px;top:26px;z-index:1}.hdr .logo{color:var(--fg);font-size:22px}.hdr .logo span{color:var(--acct)}
.dcenter{position:absolute;inset:0;display:grid;place-items:center}
.dcenter.over{z-index:4}
.dcard{position:relative;width:420px;background:var(--card);border:1px solid var(--bd);border-radius:28px;padding:32px;display:flex;flex-direction:column;gap:14px}
.dcard.flat{background:none;border:0}
.dcard.two{width:700px;flex-direction:row;gap:40px;align-items:center}
.dl0{flex:1;display:flex;flex-direction:column;gap:14px}
.dq{display:flex;flex-direction:column;align-items:center;gap:14px;padding-left:40px;border-left:1px solid var(--bd)}
.split{position:absolute;inset:0;display:grid;grid-template-columns:1fr 1fr}.spl{position:relative}.spr{position:relative;overflow:hidden;margin:20px 20px 20px 0;border-radius:28px}.spr svg{position:absolute;inset:0;width:100%;height:100%}
.scrim{position:absolute;inset:0;background:rgba(20,20,14,.42);z-index:3}
.mx{position:absolute;right:12px;top:12px;width:44px;height:44px;display:grid;place-items:center;color:var(--mfg)}
.bsheet{position:absolute;left:0;right:0;bottom:0;z-index:4;background:var(--bg);border-radius:28px 28px 0 0;padding:28px 20px 34px;display:flex;flex-direction:column;gap:14px}
.fakebg{position:absolute;inset:0;padding:84px 20px 0;display:grid;grid-template-columns:repeat(auto-fill, minmax(300px, 1fr));gap:18px;align-content:start}
.Ld .fakebg{padding:96px 100px 0}
.fb{border-radius:20px;background:var(--card);border:1px solid var(--bd);height:170px}.fb.h{grid-column:1 / -1;height:36px;width:180px;border:0;background:var(--mut);border-radius:12px}
.tst{position:absolute;left:16px;right:16px;bottom:28px;background:var(--ink);color:#fff;border-radius:16px;padding:16px;display:flex;gap:10px;align-items:center;font-weight:600;z-index:4}
'''
html=f'''<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<title>Вход и регистрация</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>{helmet}<style>{css}</style>
</helmet>
{body}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":{W},"height":{H}}}}}'>
class Component extends DCLogic {{ renderVals() {{ return {{}}; }} }}
</script>
</body>
</html>'''
open('canvas/project/Auth.dc.html','w',encoding='utf-8').write(html)
