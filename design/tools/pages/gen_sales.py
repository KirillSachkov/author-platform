import sys
sys.path.insert(0, sys.argv[1])
from common import *
OUT = sys.argv[2]
import json as _j
BH = {k[:-8]: v['h'] for k, v in _j.load(open(OUT + '/canvas.json'))['boards'].items()}
CHK = ic('check', 18)

def back(label):
    return f'<div class="cbar"><span class="ib">{ic("back", 22)}</span><span class="tt">{label}</span></div>'

# ---------- 1. course before purchase ----------
def programme(mods, open_first=True):
    out = ['<div class="rows" style="padding: 4px 14px">']
    for i, (t, n, les) in enumerate(mods):
        out.append(f'<div class="mod"><div class="modh"><span class="mnum">{i+1}</span><span class="rt"><span class="rtt">{t}</span><span class="rts">{n}</span></span>{ic("down" if i or not open_first else "down", 18)}</div>')
        if i == 0 and open_first:
            for j, (lt, kind, free) in enumerate(les):
                tail = '<span class="badge ok" style="margin-left: auto">Смотреть бесплатно</span>' if free else f'<span class="mut" style="margin-left: auto">{ic("lock", 15)}</span>'
                out.append(f'<div class="les">{ic(kind, 17)}<span>{lt}</span>{tail}</div>')
        out.append('</div>')
    out.append('</div>')
    return ''.join(out)

MODS = [('Подготовка', '3 урока · 22 минуты', [('Идея и формат', 'video', True), ('Кто твой слушатель', 'text', False), ('План выпуска', 'video', False)]),
        ('Запись', '3 урока · 28 минут', []), ('Монтаж', '3 урока · 30 минут', []), ('Публикация', '3 урока · 20 минут', [])]

def course_page(kind):
    def r(dev):
        first = kind == 'first'
        title = 'Первый выпуск' if first else 'Работа со звуком'
        promise = 'Запиши и опубликуй свой первый подкаст за две недели — без студии и дорогой техники.' if first else 'Чистый голос без студии: комната, микрофон, обработка и экспорт.'
        facts = [('grid', '4 модуля · 12 уроков'), ('clip', 'Шаблоны и чек-листы'), ('chat', 'Группа курса в Telegram'), ('check', 'Доступ навсегда')] if first else \
                [('grid', '8 уроков'), ('clip', 'Пресеты для голоса'), ('chat', 'Клубный чат'), ('live', 'Эфиры по звуку')]
        if first:
            buy = f'''<div class="card pricec"><span class="mono mut">Курс</span><span class="price">[цена]</span><span class="rts">Один платёж · доступ навсегда</span><span class="btn acc">Купить курс</span><span class="btn line">Посмотреть первый урок</span><ul class="ul" style="margin-top: 4px"><li>{CHK}Все 12 уроков и материалы</li><li>{CHK}Группа курса в Telegram</li><li>{CHK}Прогресс сохраняется в кабинете</li></ul></div>'''
        else:
            buy = f'''<div class="card ink pricec" style="border: 0"><span class="badge gold" style="align-self: flex-start">{ic("crown", 12)}Входит в клуб</span><span class="h2" style="color: var(--inkfg)">Курс открывается вместе с клубом</span><span class="mut" style="font-size: 14px; line-height: 1.5">Ещё 2 курса, база знаний, эфиры каждый четверг и чат участников.</span><span class="price" style="color: var(--inkfg)">[цена] <span style="font-size: 15px; font-weight: 600" class="mut">в месяц</span></span><span class="btn acc">Вступить в клуб</span><span class="link" style="color: var(--accd)">Что ещё в клубе{ic("chev", 16)}</span></div>'''
        main = f'''
<span class="cover">{COVER[kind]}</span>
<div style="display: flex; flex-direction: column; gap: 10px; margin-top: 16px"><h1 class="h1">{title}</h1><p class="lead">{promise}</p><div class="facts">{"".join(f"<span>{ic(a, 17)}{b}</span>" for a, b in facts)}</div></div>
<div class="hide-m hide-d" style="margin-top: 18px">{buy}</div>
<div class="sh"><h2 class="h2">Программа</h2><span class="mono mut">{"12 уроков · 1 час 40 минут" if first else "8 уроков · 1 час 10 минут"}</span></div>
{programme(MODS) if first else programme([("Уроки курса", "8 уроков", [("Что слышит слушатель", "video", True), ("Чистый голос без студии", "video", False), ("Микрофон: выбор и постановка", "video", False), ("Комната перед записью", "clip", False)])])}
<div class="sh"><h2 class="h2">Кому подойдёт</h2></div>
<div class="g3"><div class="card"><span class="rtt">Хочешь начать подкаст</span><p class="rts" style="margin-top: 6px">Идея есть, но непонятно, с чего начать и что купить.</p></div><div class="card"><span class="rtt">Уже записываешь</span><p class="rts" style="margin-top: 6px">Звук и монтаж отнимают слишком много времени.</p></div><div class="card"><span class="rtt">Ведёшь блог или канал</span><p class="rts" style="margin-top: 6px">Нужен второй формат для той же аудитории.</p></div></div>
<div class="sh"><h2 class="h2">Автор</h2></div>
<div class="card" style="display: flex; gap: 14px; align-items: center"><span class="av" style="width: 56px; height: 56px; background: var(--ink); color: var(--inkfg)">К</span><span class="rt"><span class="rtt">Константин Орлов</span><span class="rts">[Пара строк об опыте автора и его подкастах]</span></span></div>
<div class="sh"><h2 class="h2">Вопросы</h2></div>
<div class="faqs"><div class="faq">{"Что если у меня нет микрофона?" if first else "Можно купить курс без клуба?"}{ic("down", 18)}</div><div class="faq">{"Сколько времени нужно в неделю?" if first else "Что будет, если выйти из клуба?"}{ic("down", 18)}</div><div class="faq">Как получить доступ после оплаты?{ic("down", 18)}</div></div>
'''
        return f'''{back("Курсы")}<div class="pg"><div class="two"><div>{main}</div><div class="aside only-d">{buy}</div></div></div>'''
    return r

def sticky(price, btn, sub=''):
    return f'<div class="sticky m"><span class="rt"><span class="rtt" style="font-size: 17px; font-weight: 800">{price}</span><span class="rts">{sub}</span></span><span class="btn acc auto">{btn}</span></div>'

# ---------- 3. club page ----------
def club(dev):
    tiles = [('grid', '3 курса', 'Звук, свет, монтаж — и новые по мере выхода'), ('book', '40+ материалов', 'База знаний: гайды, шаблоны, разборы'), ('live', 'Эфиры', 'Каждый четверг, записи остаются'), ('chat', 'Чат участников', 'Вопросы, разборы выпусков, знакомства')]
    t = ''.join(f'<div class="tile"><span class="pl ink">{ic(a, 20)}</span><span class="tv" style="font-size: 18px">{b}</span><span class="rts" style="color: var(--inkmut)">{c}</span></div>' for a, b, c in tiles)
    cards = ''.join(f'<div class="ccard"><span class="cv">{COVER[k]}</span><span class="cb"><span class="rtt">{n}</span><span class="rts">{m}</span></span></div>' for k, n, m in [('sound', 'Работа со звуком', '8 уроков'), ('light', 'Свет и кадр', '6 уроков'), ('free', 'Старт за вечер', '4 урока · бесплатно')])
    plans = '''<div class="g2"><div class="radio on" style="min-height: 76px"><span class="dot"></span><span class="rt"><span class="rtt">Месяц</span><span class="rts">[цена] в месяц</span></span></div><div class="radio" style="min-height: 76px"><span class="dot"></span><span class="rt"><span class="rtt">Год <span class="badge gold" style="margin-left: 6px">2 месяца в подарок</span></span><span class="rts">[цена] в год</span></span></div></div>'''
    steps = ''.join(f'<div class="row"><span class="stepn">{i}</span><span class="rt"><span class="rtt">{a}</span><span class="rts">{b}</span></span></div>' for i, a, b in [(1, 'Оплати подписку', 'Картой или по СБП, продление можно выключить'), (2, 'Открой навигацию', 'Первые шаги: как всё устроено, с чего начать'), (3, 'Подключи Telegram', 'Чат участников и напоминания об эфирах')])
    return f'''
<div class="ink" style="padding: 24px 0 8px">
  <div class="pg" style="padding-top: 0; padding-bottom: 0">
    <span class="badge gold">{ic("crown", 12)}Клуб</span>
    <h1 class="h1" style="margin-top: 12px; color: var(--inkfg)">Всё для подкаста в одном месте</h1>
    <p class="lead" style="margin-top: 10px; max-width: 640px">Курсы клуба, база знаний, эфиры и люди, которые делают то же, что и ты.</p>
    <div style="display: flex; gap: 10px; margin-top: 18px; flex-wrap: wrap"><span class="btn acc auto">Вступить · [цена] в месяц</span><span class="btn auto" style="background: oklch(0.33 0.014 128); color: var(--inkfg)">Что внутри</span></div>
    <div class="g4 m2" style="margin-top: 22px">{t}</div>
  </div>
</div>
<div class="pg">
  <div class="sh" style="margin-top: 8px"><h2 class="h2">Курсы клуба</h2></div>
  <div class="shelfm">{cards}</div>
  <div class="sh"><h2 class="h2">Как это работает</h2></div>
  <div class="rows">{steps}</div>
  <div class="sh"><h2 class="h2">Тариф</h2></div>
  {plans}
  <div class="card" style="margin-top: 12px; display: flex; gap: 12px; align-items: flex-start"><span class="pl ok">{ic("shield", 20)}</span><span class="rt"><span class="rtt">Купленные курсы остаются твоими</span><span class="rts">Если выйдешь из клуба, курсы клуба закроются, а купленные отдельно — нет. Прогресс сохраняется.</span></span></div>
  <div class="sh"><h2 class="h2">Вопросы</h2></div>
  <div class="faqs"><div class="faq">Как отменить подписку?{ic("down", 18)}</div><div class="faq">Что будет с прогрессом, если выйти?{ic("down", 18)}</div><div class="faq">Можно оплатить сразу за год?{ic("down", 18)}</div></div>
</div>'''

# ---------- 4. checkout ----------
def checkout(dev):
    summary = f'''<div class="card"><div style="display: flex; gap: 12px; align-items: center"><span class="thumb" style="width: 64px; height: 40px">{COVER["club"]}</span><span class="rt"><span class="rtt">Клуб · месяц</span><span class="rts">Продление каждый месяц, отмена в кабинете</span></span></div>
<div style="margin-top: 14px"><div class="sum"><span>Подписка</span><span>[цена]</span></div><div class="sum"><span class="mut">Промокод</span><span class="link">Ввести</span></div><div class="sum tot"><span>К оплате</span><span>[цена]</span></div></div></div>'''
    form = f'''
<div class="field"><span class="flab">Почта для доступа и чека</span><span class="inp">student@example.com<span class="badge ok" style="margin-left: auto">{ic("check", 13)}Вход выполнен</span></span></div>
<div class="sh" style="margin-top: 22px"><h2 class="h2">Способ оплаты</h2></div>
<div style="display: flex; flex-direction: column; gap: 10px"><div class="radio on"><span class="dot"></span>{ic("card", 22)}<span class="rt"><span class="rtt">Банковская карта</span><span class="rts">Visa, Mastercard, МИР</span></span></div><div class="radio"><span class="dot"></span>{ic("qr", 22)}<span class="rt"><span class="rtt">СБП</span><span class="rts">Оплата через приложение банка</span></span></div></div>
<div class="field" style="margin-top: 16px"><span class="flab">Карта</span><span class="inp ph">Номер карты</span><div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px"><span class="inp ph">ММ / ГГ</span><span class="inp ph">CVC</span></div></div>
<div style="display: flex; gap: 12px; align-items: center; margin-top: 16px"><span class="sw on"></span><span class="rts" style="color: var(--fg)">Продлевать автоматически · можно выключить в кабинете</span></div>
'''
    pay = '<span class="btn acc" style="margin-top: 18px">Оплатить [цена]</span><p class="fine" style="margin-top: 10px">Нажимая «Оплатить», ты принимаешь условия оферты. Платёж защищён платёжным сервисом, данные карты мы не храним.</p>'
    return f'''{back("Клуб")}<div class="pg"><h1 class="h1">Оплата</h1>
<div class="two" style="margin-top: 18px"><div><div class="hide-d" style="margin-bottom: 18px">{summary}</div>{form}{pay}</div><div class="aside only-d">{summary}</div></div></div>'''

# ---------- 5. success ----------
def success(dev):
    nexts = [('sign', 'Открой навигацию', 'Первые шаги: как устроен клуб и с чего начать', 'Начать', 'acc'), ('tg', 'Подключи Telegram', 'Чат участников и напоминания об эфирах', 'Подключить', 'sec'), ('live', 'Ближайший эфир', 'чт 4 декабря, 19:00 · разбор выпусков', 'Напомнить', 'sec')]
    rows = ''.join(f'<div class="row"><span class="pl {"gold" if i == 0 else "tg" if n == "tg" else ""}">{ic(n, 20)}</span><span class="rt"><span class="rtt">{a}</span><span class="rts">{b}</span></span><span class="btn sm {c}">{btn}</span></div>' for i, (n, a, b, btn, c) in enumerate(nexts))
    return f'''<div class="pg narrow" style="padding-top: 40px; display: flex; flex-direction: column; align-items: center; text-align: center; gap: 12px">
<span class="okc">{ic("check", 30)}</span><h1 class="h1">Готово, ты в клубе</h1><p class="lead">Доступ открыт. Чек отправили на student@example.com.</p>
<div style="width: 100%; text-align: left; margin-top: 12px"><div class="rows">{rows}</div></div>
<span class="link" style="margin-top: 8px">На главную{ic("chev", 16)}</span></div>'''

# ---------- 6. subscription ----------
def subscription(dev):
    hist = ''.join(f'<div class="row"><span class="pl {"gold" if k == "crown" else ""}">{ic(k, 18)}</span><span class="rt"><span class="rtt">{b}</span><span class="rts">{a}</span></span><span style="font-weight: 700">[цена]</span><span style="color: var(--mfg)">{ic("chev", 16)}</span></div>' for a, b, k in [('12 ноября', 'Клуб · месяц', 'crown'), ('12 октября', 'Клуб · месяц', 'crown'), ('3 марта', 'Первый выпуск', 'grid')])
    b2 = 'background: oklch(0.33 0.014 128); color: var(--inkfg)'
    return f'''{back("Кабинет")}<div class="pg narrow"><h1 class="h1">Подписка</h1>
<div class="card ink" style="margin-top: 18px; border: 0; display: flex; flex-direction: column; gap: 6px; padding: 20px"><span style="color: var(--gold)">{ic("crown", 26)}</span><span style="font-size: 24px; font-weight: 800; letter-spacing: -0.03em; margin-top: 6px">До 12 декабря</span><span class="mut" style="font-size: 15px">[цена] в месяц</span>
<div style="display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px"><span class="btn sm" style="{b2}">Перейти на год</span><span class="btn sm" style="{b2}">Способ оплаты</span></div></div>
<div class="rows" style="margin-top: 12px"><div class="row"><span class="rt"><span class="rtt">Автопродление</span></span><span class="sw on"></span></div></div>
<div class="sh"><h2 class="h2">Мои курсы</h2></div>
<div class="rows"><div class="row"><span class="thumb">{COVER["first"]}</span><span class="rt"><span class="rtt">Первый выпуск</span><span class="rts">Навсегда</span></span>{ic("chev", 16)}</div></div>
<div class="sh"><h2 class="h2">Платежи</h2></div>
<div class="rows">{hist}</div>
</div>'''

pages = [
 ('SalesSubscription', 'Подписка', 'кабинет · клуб и покупки', 'Выключенное автопродление и есть отмена: клуб доработает до даты на карточке. Нажатие на платёж открывает чек. Баннер «Клуб закончился» теперь в прототипе: «Кто зашёл → Клуб закончился».', [], subscription, None),
]
import json
meta = []
for fid, title, kicker, desc, notes, fn, bottom in pages:
    body = board(title, kicker, desc, notes, fn, kind='student', active=0, phone_bottom=bottom, nav=True, prof=('Кабинет', 'Участник клуба'))
    write(f'{OUT}/{fid}.dc.html', title, body, h=BH.get(fid, 2000))
    meta.append((fid, title))
print(json.dumps(meta, ensure_ascii=False))
