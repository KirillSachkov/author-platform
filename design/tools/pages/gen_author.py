import sys, json
sys.path.insert(0, sys.argv[1]); sys.path.insert(0, sys.argv[1] + '/..')
from common import *
OUT = sys.argv[2]
import json as _j
BH = {k[:-8]: v['h'] for k, v in _j.load(open(OUT + '/canvas.json'))['boards'].items()}
AUTH = ('Константин', 'автор · режим правки')

def abar(changes='3 изменения', btn='Опубликовать'):
    return f'''<div class="abar" style="border-radius: 0; padding: 8px 16px">{ic("edit", 16)}<span>Режим автора</span><span class="sp"></span><span class="seg" style="padding: 3px; flex: none"><span class="segb on" style="min-height: 30px; padding: 0 10px">Правка</span><span class="segb" style="min-height: 30px; padding: 0 10px">Как ученик</span></span></div>
<div style="display: flex; align-items: center; gap: 10px; padding: 8px 16px; border-bottom: 1px solid var(--bd); background: var(--card)"><span class="mono mut" style="flex: 1">{changes} · черновик</span><span class="btn sm acc">{btn}</span></div>'''

def ed(label, inner, style=''):
    return f'<div class="ed" style="{style}"><span class="edl">{label}</span>{inner}</div>'

def st(s):
    return {'pub': '', 'draft': '<span class="badge draft">Черновик</span>', 'hid': '<span class="badge line">Скрыт</span>'}[s]

def erow(kind, title, status, extra=''):
    return f'<div class="erow"><span class="hdl">{ic("drag", 18)}</span><span class="pl" style="width: 34px; height: 34px">{ic(kind, 17)}</span><span class="rt"><span class="rtt" style="font-size: 14.5px">{title}</span>{extra}</span>{st(status)}<span class="ib" style="width: 32px">{ic("more", 18)}</span></div>'

# ---------- course editor ----------
def course(dev):
    mods = [('Подготовка', [('video', 'Идея и формат', 'pub'), ('text', 'Кто твой слушатель', 'pub'), ('video', 'План выпуска', 'pub')]),
            ('Запись', [('video', 'Сценарий без бумажки', 'pub'), ('video', 'Первый дубль', 'draft'), ('text', 'Звук за 10 минут', 'pub')]),
            ('Монтаж', [('video', 'Монтаж за час', 'pub'), ('video', 'Музыка и паузы', 'hid')])]
    prog = ''
    for i, (m, les) in enumerate(mods):
        rows = ''.join(erow(k, t, s) for k, t, s in les)
        prog += f'''<div class="card" style="padding: 10px 14px; margin-top: 10px"><div class="erow" style="border: 0"><span class="hdl">{ic("drag", 18)}</span><span class="mnum">{i+1}</span><span class="rt"><span class="rtt">{m}</span><span class="rts">{len(les)} урока</span></span><span class="ib" style="width: 32px">{ic("more", 18)}</span></div>{rows}<div class="addb" style="margin: 8px 0 4px">{ic("plus", 16)}Урок или материал</div></div>'''
    settings = f'''<div class="card" style="display: flex; flex-direction: column; gap: 14px"><span class="h2">Настройки курса</span>
<div class="field"><span class="flab">Доступ</span><div class="seg"><span class="segb on">По покупке</span><span class="segb">Клуб</span><span class="segb">Бесплатно</span></div></div>
<div class="field"><span class="flab">Цена</span><span class="inp">[цена]</span></div>
<div class="row" style="border: 0; padding: 0; min-height: 0"><span class="pl tg">{ic("chat", 18)}</span><span class="rt"><span class="rtt">Группа курса</span><span class="rts">Telegram · привязана · 38 участников</span></span></div>
<div class="row" style="padding: 10px 0 0"><span class="pl gold">{ic("sign", 18)}</span><span class="rt"><span class="rtt">Навигация по курсу</span><span class="rts">4 раздела</span></span><span class="link">Изменить</span></div>
<div class="row" style="padding: 10px 0 0"><span class="pl">{ic("live", 18)}</span><span class="rt"><span class="rtt">Эфиры курса</span><span class="rts">1 запланирован</span></span><span class="link">Открыть</span></div></div>'''
    main = f'''
{ed("обложка", f'<span class="cover" style="position: relative">{COVER["first"]}</span><div style="display: flex; gap: 8px; margin-top: 8px"><span class="btn sm sec">{ic("image", 16)}Заменить</span><span class="btn sm sec">Подобрать цвет</span></div>')}
{ed("название", '<h1 class="h1">Первый выпуск</h1>', "margin-top: 18px")}
<div class="sh"><h2 class="h2">Программа</h2></div>
{prog}
<div style="display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap"><span class="addb">{ic("plus", 16)}Модуль</span><span class="addb">{ic("clip", 16)}Материал вне модуля</span></div>
<div class="hide-d" style="margin-top: 24px">{settings}</div>'''
    return f'''{abar()}<div class="pg"><div class="two"><div>{main}</div><div class="aside only-d">{settings}</div></div></div>'''

# ---------- lesson editor ----------
def lesson(dev):
    side = f'''<div class="card" style="display: flex; flex-direction: column; gap: 14px"><span class="h2">Настройки урока</span>
<div class="field"><span class="flab">Модуль</span><span class="inp">Запись<span style="margin-left: auto">{ic("down", 16)}</span></span></div>
<div class="field"><span class="flab">Доступ</span><div class="seg"><span class="segb on">Как у курса</span><span class="segb">Открыт всем</span></div></div>
<div class="row" style="border: 0; padding: 0; min-height: 0"><span class="rt"><span class="rtt">Показать в Знаниях</span></span><span class="sw on"></span></div>
<div class="field"><span class="flab">Тема</span><div class="chips"><span class="chip on">Звук</span><span class="chip">Подготовка</span><span class="chip">Монтаж</span></div></div>
<div class="row" style="border: 0; padding: 0; min-height: 0"><span class="rt"><span class="rtt">Кнопка «Обсудить»</span></span><span class="sw on"></span></div></div>'''
    blocks = f'''
<div class="tool" style="margin-top: 14px"><span class="on">Aa</span><span>{ic("heading", 16)}</span><span>{ic("list", 16)}</span><span>!</span><span>{ic("image", 16)}</span><span>{ic("video", 16)}</span><span>{ic("clip", 16)}</span></div>
{ed("текст", '<p style="font-size: 16px; line-height: 1.65">Первый дубль не обязан быть хорошим — он нужен, чтобы услышать себя со стороны. Запиши пять минут без остановки, послушай через день и отметь три места, где хочется перебить самого себя.</p>', "margin-top: 14px")}
{ed("блок «Важно»", '<div style="border-radius: 12px; background: oklch(0.95 0.03 60); padding: 12px 14px; font-size: 15px"><b>Важно.</b> Не правь запись в тот же день.</div>', "margin-top: 14px")}
<div class="addb" style="margin-top: 12px">{ic("plus", 16)}Добавить блок</div>
<div class="sh"><h2 class="h2">Файлы урока</h2></div>
<div class="rows"><div class="row"><span class="pl">{ic("clip", 18)}</span><span class="rt"><span class="rtt">Список проверки звука.pdf</span><span class="rts">PDF · 240 КБ</span></span><span class="ib" style="width: 32px">{ic("more", 18)}</span></div></div>
<div class="addb" style="margin-top: 10px">{ic("upload", 16)}Добавить файл</div>'''
    main = f'''
<div class="field"><span class="flab">Название урока</span><span class="inp" style="font-size: 18px; font-weight: 700">Первый дубль</span></div>
<div class="sh"><h2 class="h2">Видео</h2><span class="link">Заменить</span></div>
<div style="position: relative; border-radius: 18px; overflow: hidden; aspect-ratio: 16 / 9; background: oklch(0.2 0.012 128); display: grid; place-items: center; color: #fff"><span style="width: 56px; height: 56px; border-radius: 50%; background: rgba(255,255,255,.14); display: grid; place-items: center">{ic("play", 22)}</span><span class="mono" style="position: absolute; right: 12px; bottom: 12px; background: rgba(10,10,8,.72); border-radius: 8px; padding: 3px 7px">12:30</span><span class="badge ok" style="position: absolute; left: 12px; top: 12px">Загружено</span></div>
<div style="display: flex; gap: 8px; margin-top: 8px; flex-wrap: wrap"><span class="btn sm sec">{ic("image", 16)}Обложка</span><span class="btn sm sec">Субтитры</span><span class="btn sm sec">Главы</span></div>
{blocks}
<div class="hide-d" style="margin-top: 24px">{side}</div>'''
    top = f'''<div class="cbar"><span class="ib">{ic("back", 22)}</span><span class="tt">Программа</span><span class="mono mut hide-m" style="margin-right: 8px">сохранено · черновик</span><span class="btn sm sec" style="margin-right: 6px">{ic("eye", 16)}<span class="hide-m">Предпросмотр</span></span><span class="btn sm acc">Опубликовать</span></div>'''
    return f'''{top}<div class="pg"><div class="two"><div>{main}</div><div class="aside only-d">{side}</div></div></div>'''

# ---------- navigation editor ----------
def navigation(dev):
    def sec(n, title, items, add='Ссылка'):
        rows = ''.join(f'<div class="erow"><span class="hdl">{ic("drag", 18)}</span><span class="pl" style="width: 34px; height: 34px">{ic(k, 17)}</span><span class="rt"><span class="rtt" style="font-size: 14.5px">{t}</span><span class="rts">{s}</span></span><span class="ib" style="width: 32px">{ic("close", 16)}</span></div>' for k, t, s in items)
        return f'''<div class="card" style="padding: 10px 14px; margin-top: 10px"><div class="erow" style="border: 0"><span class="hdl">{ic("drag", 18)}</span><span class="mnum">{n}</span><span class="rt"><span class="rtt">{title}</span></span><span class="ib" style="width: 32px">{ic("edit", 16)}</span></div>{rows}<div class="addb" style="margin: 8px 0 4px">{ic("plus", 16)}{add}</div></div>'''
    steps = sec('★', 'Первые шаги', [('text', 'Прочитай, как устроен клуб', 'Материал'), ('chat', 'Загляни в клубный чат', 'Telegram'), ('stack', 'Выбери, с чего начать', 'Подборка'), ('live', 'Поставь напоминание об эфире', 'Ближайший эфир')], 'Шаг')
    body = f'''
<div style="display: flex; align-items: center; gap: 12px"><span class="pl gold">{ic("sign", 20)}</span><span class="rt"><h1 class="h1" style="font-size: 26px">Навигация</h1><span class="rts"></span></span></div>
<div class="seg" style="margin-top: 16px; max-width: 420px"><span class="segb on">Клуб</span><span class="segb">Первый выпуск</span><span class="segb">Звук</span></div>
<div class="sh"><h2 class="h2">Онбординг</h2><span class="sw on"></span></div>
{steps}
<div class="sh"><h2 class="h2">Разделы</h2></div>
{sec(1, 'Как устроен клуб', [('text', 'Как устроен клуб', 'Материал · 3 мин')])}
{sec(2, 'Путь: курсы по порядку', [('grid', 'Старт за вечер', 'Курс'), ('grid', 'Первый выпуск', 'Курс'), ('grid', 'Работа со звуком', 'Курс')])}
{sec(3, 'Самое важное', [('stack', 'С чего начать новичку', 'Подборка'), ('video', 'Разбор первых выпусков', 'Запись эфира')])}
<div class="addb" style="margin-top: 12px">{ic("plus", 16)}Раздел</div>'''
    picker = f'''<div class="card" style="display: flex; flex-direction: column; gap: 12px"><span class="h2">Добавить ссылку</span><span class="inp ph">{ic("search", 18)}Найти материал, курс, подборку</span>
<div class="chips"><span class="chip on">Всё</span><span class="chip">Материалы</span><span class="chip">Подборки</span><span class="chip">Курсы</span><span class="chip">Эфиры</span><span class="chip">Тема</span><span class="chip">Чат</span></div>
<div class="rows">{"".join(f'<div class="row"><span class="pl" style="width: 34px; height: 34px">{ic(k, 17)}</span><span class="rt"><span class="rtt" style="font-size: 14.5px">{t}</span><span class="rts">{s}</span></span><span class="ib" style="width: 32px; color: var(--acct)">{ic("plus", 18)}</span></div>' for k, t, s in [("stack", "Микрофоны: что выбрать", "Подборка · 5"), ("text", "Шумодав в браузере", "Материал · Звук"), ("book", "Тема «Монтаж»", "Тема")])}</div></div>'''
    return f'''<div class="cbar"><span class="ib">{ic("back", 22)}</span><span class="tt">Кабинет автора</span><span class="btn sm acc">Опубликовать</span></div><div class="pg"><div class="two"><div>{body}</div><div class="aside only-d">{picker}</div></div></div>'''

# ---------- collection editor ----------
def collection(dev):
    items = [('text', 'Как выбрать микрофон', 'Начни отсюда: три типа микрофонов и когда покупка не нужна'), ('video', 'Микрофон: выбор и постановка', 'Как поставить микрофон — урок из курса'), ('text', 'Шумодав в браузере', 'Если шумит — сначала это, а не новый микрофон')]
    rows = ''.join(f'<div class="card" style="padding: 10px 12px; margin-top: 10px"><div class="erow" style="border: 0"><span class="hdl">{ic("drag", 18)}</span><span class="mnum">{i+1}</span><span class="pl" style="width: 34px; height: 34px">{ic(k, 17)}</span><span class="rt"><span class="rtt" style="font-size: 14.5px">{t}</span></span><span class="ib" style="width: 32px">{ic("close", 16)}</span></div><div class="inp" style="min-height: 44px; font-size: 14px; margin-top: 4px">{c}</div></div>' for i, (k, t, c) in enumerate(items))
    covers = ''.join(f'<span style="width: 64px; height: 40px; border-radius: 10px; background: {c}; {"box-shadow: 0 0 0 2px var(--pri);" if i == 0 else ""}"></span>' for i, c in enumerate(['oklch(0.94 0.05 88)', 'oklch(0.92 0.04 160)', 'oklch(0.91 0.035 255)', 'oklch(0.9 0.045 30)']))
    side = f'''<div class="card" style="display: flex; flex-direction: column; gap: 14px"><span class="h2">Обложка</span><span class="cover" style="aspect-ratio: 16 / 6"><svg viewBox="0 0 320 84" preserveAspectRatio="xMidYMid slice"><rect width="320" height="84" fill="oklch(0.94 0.05 88)"></rect><rect x="138" y="12" width="22" height="40" rx="11" fill="#fff" stroke="#1d1f1a" stroke-width="2.2"></rect><path d="M132 42a17 17 0 0 0 34 0M149 59v10" fill="none" stroke="#1d1f1a" stroke-width="2.2" stroke-linecap="round"></path><circle cx="200" cy="28" r="6" fill="oklch(0.6 0.18 39)"></circle></svg></span><div style="display: flex; gap: 8px; flex-wrap: wrap">{covers}</div><span class="btn sm sec">{ic("upload", 16)}Своя картинка</span>
<div class="row" style="padding: 10px 0 0"><span class="rt"><span class="rtt">Отмечать обновление</span></span><span class="sw on"></span></div>
<div class="row" style="padding: 10px 0 0"><span class="rt"><span class="rtt">Показать в навигации</span></span><span class="sw on"></span></div></div>'''
    main = f'''
<div class="field"><span class="flab">Название</span><span class="inp" style="font-size: 18px; font-weight: 700">Микрофоны: что выбрать</span></div>
<div class="sh"><h2 class="h2">Материалы · 5</h2></div>
{rows}
<div class="addb" style="margin-top: 12px">{ic("plus", 16)}Добавить материал или урок</div>
<div class="hide-d" style="margin-top: 24px">{side}</div>'''
    return f'''<div class="cbar"><span class="ib">{ic("back", 22)}</span><span class="tt">Подборки</span><span class="btn sm sec" style="margin-right: 6px">{ic("eye", 16)}</span><span class="btn sm acc">Опубликовать</span></div><div class="pg"><div class="two"><div>{main}</div><div class="aside only-d">{side}</div></div></div>'''

# ---------- lives & announcements ----------
def lives(dev):
    form = f'''<div class="card" style="display: flex; flex-direction: column; gap: 14px"><span class="h2">Новый эфир</span>
<div class="field"><span class="flab">Тема эфира</span><span class="inp">Звук: ответы на вопросы</span></div>
<div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px"><div class="field"><span class="flab">Дата</span><span class="inp">{ic("cal", 18)}11 декабря</span></div><div class="field"><span class="flab">Время</span><span class="inp">19:00</span></div></div>
<div class="field"><span class="flab">Для кого</span><div class="seg"><span class="segb on">Клуб</span><span class="segb">Курс</span><span class="segb">Все</span></div></div>
<div class="field"><span class="flab">Где</span><span class="inp">{ic("tg", 18)}Трансляция в клубном чате</span></div>
<div class="row" style="border: 0; padding: 0; min-height: 0"><span class="rt"><span class="rtt">Напомнить участникам</span><span class="rts">За час</span></span><span class="sw on"></span></div>
<div class="row" style="border: 0; padding: 0; min-height: 0"><span class="rt"><span class="rtt">Вопросы заранее</span></span><span class="sw on"></span></div>
<span class="btn acc">Запланировать</span></div>'''
    upcoming = ''.join(f'<div class="row"><span style="width: 48px; height: 52px; border-radius: 12px; background: var(--goldbg); display: flex; flex-direction: column; align-items: center; justify-content: center; flex: none"><b style="font-size: 20px">{d}</b><span class="mono" style="color: var(--goldink)">дек</span></span><span class="rt"><span class="rtt">{t}</span><span class="rts">{s}</span></span><span class="ib" style="width: 32px">{ic("more", 18)}</span></div>' for d, t, s in [('4', 'Разбор выпусков участников', 'Клуб · 19:00 · 6 вопросов'), ('5', 'Созвон группы курса', 'Первый выпуск · 18:00')])
    past = f'''<div class="card" style="display: flex; flex-direction: column; gap: 10px; border-color: var(--acc)"><div style="display: flex; gap: 12px; align-items: center"><span class="pl ink">{ic("video", 18)}</span><span class="rt"><span class="rtt">Вопросы о монтаже · 27 ноября</span></span></div>
<div class="drop" style="min-height: 100px">{ic("upload", 22)}<span>Файл или ссылка</span></div>
<div class="chips"><span class="chip on">Монтаж</span><span class="chip">Звук</span><span class="chip">Подготовка</span></div>
<div class="row" style="border: 0; padding: 0; min-height: 0"><span class="rt"><span class="rtt">Опубликовать в Знаниях</span></span><span class="sw on"></span></div><span class="btn pri">Прикрепить запись</span></div>'''
    return f'''<div class="cbar"><span class="ib">{ic("back", 22)}</span><span class="tt">Эфиры</span></div><div class="pg">
<div class="g2" style="margin-top: 4px; align-items: start"><div><div class="sh" style="margin-top: 0"><h2 class="h2">Запланированы</h2></div><div class="rows">{upcoming}</div><div class="sh"><h2 class="h2">Прошли без записи</h2></div>{past}</div><div>{form}</div></div></div>'''

# ---------- announcement board ----------
from ann_parts import ART
PINI = '<path d="M9 3h6l-1 6 4 4H6l4-4z"></path><path d="M12 13v8"></path>'
AC = {'Col': 'oklch(0.9 0.085 88)', 'Task': 'oklch(0.89 0.055 150)', 'Live': 'oklch(0.8 0.115 48)', 'Les': 'oklch(0.88 0.045 230)'}
def acard(k, kick, title, pin=False, foot='', ctl=True):
    art = f'<svg viewBox="0 0 160 160" width="84" height="84" style="display: block; margin: -4px 0 0 -6px">{ART[k]}</svg>'
    c = f'<span style="position: absolute; right: 8px; top: 8px; display: flex; gap: 2px"><span class="ib" style="width: 40px; height: 40px; border-radius: 50%; background: {"#1d1f1a" if pin else "oklch(1 0 0 / .55)"}; color: {"#fff" if pin else "#1d1f1a"}">{svg(PINI, 17)}</span><span class="ib" style="width: 40px; height: 40px; border-radius: 50%; background: oklch(1 0 0 / .55)">{ic("drag", 17)}</span></span>' if ctl else ''
    f = f'<span style="font-size: 12.5px; margin-top: 6px; opacity: .7">{foot}</span>' if foot else ''
    return f'<div style="position: relative; border-radius: 22px; background: {AC[k]}; color: #1d1f1a; padding: 14px; min-height: 200px; display: flex; flex-direction: column; overflow: hidden">{art}{c}<span class="mono" style="margin-top: auto">{kick}</span><span style="font-size: 17px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.2; margin-top: 3px">{title}</span>{f}</div>'
def announcements(dev):
    grid = acard('Col', 'Новая подборка', 'Как выбрать микрофон', True, 'до 7 декабря') + acard('Live', 'Эфир · 4 декабря', 'Разбор выпусков участников', False, 'до 4 декабря') + acard('Les', 'Новый урок', 'Свет и кадр', False, 'до 10 декабря') + f'<div style="border: 1.5px dashed var(--bd); border-radius: 22px; min-height: 200px; display: grid; place-items: center; color: var(--mfg)">{ic("plus", 30)}</div>'
    kinds = ''.join(f'<span style="display: grid; place-items: center; border-radius: 14px; aspect-ratio: 1; background: {AC[k]}; {"box-shadow: 0 0 0 2.5px var(--fg)" if i == 0 else ""}"><svg viewBox="0 0 160 160" width="46" height="46">{ART[k]}</svg></span>' for i, k in enumerate(AC))
    ed2 = f'''<div class="card" style="display: flex; flex-direction: column; gap: 14px"><div style="max-width: 240px">{acard('Col', 'Новая подборка', 'Как выбрать микрофон', ctl=False)}</div>
<div style="display: grid; grid-template-columns: repeat(4, 64px); gap: 10px">{kinds}</div>
<div class="field"><span class="flab">Заголовок</span><span class="inp">Как выбрать микрофон</span></div>
<div class="field"><span class="flab">Подпись</span><span class="inp">Новая подборка</span></div>
<div class="field"><span class="flab">Открывает</span><span class="inp">{ic("stack", 18)}Микрофоны: что выбрать<span style="margin-left: auto">{ic("down", 16)}</span></span></div>
<div class="field"><span class="flab">Кому</span><div class="seg"><span class="segb on">Клуб</span><span class="segb">Курс</span><span class="segb">Все</span></div></div>
<div class="field"><span class="flab">До</span><span class="inp">{ic("cal", 18)}7 декабря</span></div>
<div class="row" style="border: 0; padding: 0; min-height: 0"><span class="rt"><span class="rtt">Закрепить</span></span><span class="sw on"></span></div>
<div class="row" style="border: 0; padding: 0; min-height: 0"><span class="rt"><span class="rtt">Отправить в Telegram</span></span><span class="sw"></span></div>
<span class="btn acc">Опубликовать</span></div>'''
    return f'''<div class="cbar"><span class="ib">{ic("back", 22)}</span><span class="tt">Главная</span></div><div class="pg"><h1 class="h1">Доска объявлений</h1>
<div class="two" style="margin-top: 18px"><div><div class="g3" style="grid-template-columns: repeat(2, minmax(0, 1fr))">{grid}</div></div><div class="aside">{ed2}</div></div></div>'''

# ---------- new material ----------
def material(dev):
    side = f'''<div class="card" style="display: flex; flex-direction: column; gap: 14px"><span class="h2">Публикация</span>
<div class="field"><span class="flab">Доступ</span><div class="seg"><span class="segb on">Клуб</span><span class="segb">Всем</span></div></div>
<div class="field"><span class="flab">Тема</span><div class="chips"><span class="chip on">Звук</span><span class="chip">Монтаж</span><span class="chip">Публикация</span><span class="chip">Подготовка</span><span class="chip">Свет</span></div></div>
<div class="field"><span class="flab">Добавить в подборку</span><span class="inp">{ic("stack", 18)}Микрофоны: что выбрать</span></div>
<div class="row" style="border: 0; padding: 0; min-height: 0"><span class="rt"><span class="rtt">Показать в «Новом»</span></span><span class="sw on"></span></div>
<div class="row" style="border: 0; padding: 0; min-height: 0"><span class="rt"><span class="rtt">Анонс в Telegram</span></span><span class="sw"></span></div>
<span class="btn acc">Опубликовать</span><span class="btn line">Сохранить черновик</span></div>'''
    main = f'''<div class="seg" style="max-width: 460px"><span class="segb">{ic("video", 16)} Видео</span><span class="segb on">{ic("text", 16)} Текст</span><span class="segb">{ic("clip", 16)} Файл</span></div>
<div class="field" style="margin-top: 16px"><span class="flab">Название</span><span class="inp" style="font-size: 18px; font-weight: 700">Шумодав в браузере</span></div>
<div class="field" style="margin-top: 12px"><span class="flab">Обложка</span><div class="drop" style="min-height: 110px">{ic("image", 22)}<span>Перетащи картинку · 16:9</span></div></div>
<div class="tool" style="margin-top: 14px"><span class="on">Aa</span><span>{ic("heading", 16)}</span><span>{ic("list", 16)}</span><span>!</span><span>{ic("image", 16)}</span><span>{ic("video", 16)}</span><span>{ic("clip", 16)}</span></div>
{ed("текст", '<p style="font-size: 16px; line-height: 1.65">Бесплатный, работает с любым микрофоном. Проверил на трёх записях — что вышло и где он начинает портить голос.</p>', "margin-top: 14px")}
<div class="hide-d" style="margin-top: 24px">{side}</div>'''
    return f'''<div class="cbar"><span class="ib">{ic("close", 22)}</span><span class="tt">Новый материал</span><span class="mono mut">черновик</span></div><div class="pg"><div class="two"><div>{main}</div><div class="aside only-d">{side}</div></div></div>'''

pages = [
 ('AuthorCourse', 'Курс в режиме правки', 'режим автора · правка на месте', 'Автор видит ту же страницу курса, что и ученик, но с золотой панелью «Режим автора»: переключатель «Правка / Как видит ученик», счётчик изменений и «Опубликовать». Обложка, название и описание правятся на месте (пунктир), программа — перетаскиванием, у каждого урока статус. Настройки курса — справа на компьютере и под программой на телефоне.', ['Изменения копятся черновиком и публикуются одной кнопкой', 'Метка только у черновиков и скрытых — опубликованные без метки'], course),
 ('AuthorLesson', 'Редактор урока', 'режим автора · урок', 'Название, видео (загрузка, обложка, субтитры, главы), текст блоками (абзац, заголовок, список, «Важно», картинка, видео, файл) и файлы урока. Справа — модуль, доступ, «показать в Знаниях» с темой и кнопка «Обсудить».', ['Автосохранение черновика', 'Предпросмотр = вид ученика'], lesson),
 ('AuthorNavigation', 'Редактор навигации', 'режим автора · навигация клуба и курсов', 'Переключатель: навигация клуба или конкретного курса. Онбординг (первые шаги) включается отдельно. Разделы и ссылки перетаскиваются; ссылка может вести на материал, подборку, курс, эфир, тему в Знаниях или чат.', ['Публикуется сразу всем', 'Дата «обновлена» ставится сама'], navigation),
 ('AuthorCollection', 'Редактор подборки', 'режим автора · подборка', 'Название, описание, упорядоченный список материалов с твоим комментарием к каждому. Обложка — цвет из набора или своя картинка. Звёздочка * появляется сама, когда добавляешь материал.', [], collection),
 ('AuthorLives', 'Эфиры', 'режим автора · расписание', 'Запланировать эфир (тема, время, для кого, где, напоминание, вопросы заранее). Прошедший эфир без записи подсвечен: прикрепить файл или ссылку — и запись станет обычным материалом в Знаниях.', ['Запись эфира = обычный материал'], lives),
 ('AuthorAnnouncements', 'Доска объявлений', 'режим автора · Главная', 'Карточки, которые ученик видит лентой на Главной. Порядок меняется перетаскиванием, закреплённая всегда первая и не закрывается крестиком.', [], announcements),
 ('AuthorMaterial', 'Новый материал', 'режим автора · материал в Знания', 'Тип (видео, текст, файл), название, необязательная обложка, текст блоками. Справа — доступ, тема, подборка, «показать в Новом» и анонс в Telegram.', [], material),
]
meta = []
for fid, title, kicker, desc, notes, fn in pages:
    body = board(title, kicker, desc, notes, fn, kind='student', active=1 if fid in ('AuthorCourse', 'AuthorLesson') else 0 if fid == 'AuthorAnnouncements' else 2, nav=fid == 'AuthorCourse', prof=AUTH)
    write(f'{OUT}/{fid}.dc.html', title, body, h=BH.get(fid, 2000))
    meta.append(fid)
print(json.dumps(meta))
