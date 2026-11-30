import sys, json
sys.path.insert(0, sys.argv[1])
from common import *
OUT = sys.argv[2]
import json as _j
BH = {k[:-8]: v['h'] for k, v in _j.load(open(OUT + '/canvas.json'))['boards'].items()}
AUTH = ('Константин', 'кабинет автора')

def head(title, right=''):
    return f'<div style="display: flex; align-items: center; gap: 12px; flex-wrap: wrap"><h1 class="h1" style="flex: 1">{title}</h1>{right}</div>'

def kpis(items):
    return '<div class="g4 m2" style="margin-top: 18px">' + ''.join(f'<div class="card kpi"><span class="rts">{a}</span><span class="kv">{b}</span><span class="kd{" neg" if c.startswith("−") else ""}">{c}</span></div>' for a, b, c in items) + '</div>'

# ---------- overview ----------
def overview(dev):
    bars = [38, 44, 41, 52, 49, 58, 61, 57, 66, 72, 69, 80]
    chart = '<div class="bars">' + ''.join(f'<span class="{"hi" if i == len(bars) - 1 else ""}" style="height: {v}%"></span>' for i, v in enumerate(bars)) + '</div><div class="blbl">' + ''.join(f'<span>{m}</span>' for m in ['дек', 'янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя']) + '</div>'
    attn = ''.join(f'<div class="row"><span class="pl {c}">{ic(n, 18)}</span><span class="rt"><span class="rtt">{a}</span><span class="rts">{b}</span></span><span class="link">{l}</span></div>' for n, c, a, b, l in [('edit', 'gold', '2 черновика в «Первом выпуске»', 'Первый дубль, Музыка и паузы', 'Открыть'), ('video', 'ink', 'Эфир 27 ноября без записи', '', 'Прикрепить'), ('chat', 'tg', '3 вопроса к эфиру 4 декабря', '', 'Смотреть')])
    sales = ''.join(f'<div class="row"><span class="av{" gold" if g else ""}">{a}</span><span class="rt"><span class="rtt">{n}</span><span class="rts">{w}</span></span><span class="mono">{t}</span></div>' for a, n, w, t, g in [('М', 'Марина', 'Клуб · месяц', '10:42', True), ('А', 'Аня', 'Курс «Первый выпуск»', 'вчера', False), ('Д', 'Дмитрий', 'Клуб · год', 'вчера', True)])
    lives = ''.join(f'<div class="row"><span style="width: 44px; height: 48px; border-radius: 12px; background: var(--goldbg); display: flex; flex-direction: column; align-items: center; justify-content: center; flex: none"><b style="font-size: 18px">{d}</b><span class="mono" style="color: var(--goldink)">дек</span></span><span class="rt"><span class="rtt">{t}</span><span class="rts">{s}</span></span></div>' for d, t, s in [('4', 'Разбор выпусков участников', 'Клуб · 19:00 · 31 напоминание'), ('5', 'Созвон группы курса', 'Первый выпуск · 18:00')])
    return f'''<div class="pg">{head("Обзор", '<span class="seg" style="flex: none"><span class="segb on" style="padding: 0 12px">Месяц</span><span class="segb" style="padding: 0 12px">Год</span></span>')}
{kpis([("Выручка", "[сумма]", "+12% к октябрю"), ("Участники клуба", "214", "+18 за месяц"), ("Новые ученики", "46", "+9"), ("Ушли из клуба", "5", "−2 к октябрю")])}
<div class="g2" style="margin-top: 16px; align-items: start"><div class="card"><div style="display: flex; justify-content: space-between"><span class="h2">Участники клуба</span><span class="mono mut">12 месяцев</span></div>{chart}</div>
<div><div class="sh" style="margin-top: 0"><h2 class="h2">Требует внимания</h2></div><div class="rows">{attn}</div></div></div>
<div class="g2" style="margin-top: 8px; align-items: start"><div><div class="sh"><h2 class="h2">Последние покупки</h2><span class="link">Все</span></div><div class="rows">{sales}</div></div><div><div class="sh"><h2 class="h2">Ближайшие эфиры</h2><span class="link">Расписание</span></div><div class="rows">{lives}</div></div></div></div>'''

# ---------- content ----------
def content(dev):
    cols = '--cols: 2.2fr 1fr 1fr 1fr auto'
    rows = ''.join(f'<div class="tr" style="{cols}"><span class="tcell"><span class="thumb">{COVER[k]}</span><span class="rt"><span class="rtt">{t}</span><span class="rts only-m">{acc} · {n}</span></span></span><span class="c2 hide-m">{acc}</span><span class="c3 hide-m">{n}</span><span class="c4 hide-m">{u}</span>{st}</div>'
                   for k, t, acc, n, u, st in [('first', 'Первый выпуск', 'По покупке', '128 учеников', '2 черновика', '<span class="badge draft">Есть черновики</span>'),
                                               ('sound', 'Работа со звуком', 'Клуб', '176 учеников', '3 дня назад', '<span class="badge ok">Опубликован</span>'),
                                               ('light', 'Свет и кадр', 'Клуб', '94 ученика', 'вчера · новый урок', '<span class="badge ok">Опубликован</span>'),
                                               ('free', 'Старт за вечер', 'Бесплатно', '512 учеников', 'месяц назад', '<span class="badge ok">Опубликован</span>')])
    mcols = '--cols: 2.2fr 1fr 1fr 1fr auto'
    mats = ''.join(f'<div class="tr" style="{mcols}"><span class="tcell"><span class="pl" style="width: 34px; height: 34px">{ic(k, 17)}</span><span class="rt"><span class="rtt">{t}</span><span class="rts only-m">{tp} · {d}</span></span></span><span class="c2 hide-m">{tp}</span><span class="c3 hide-m">{a}</span><span class="c4 hide-m">{d}</span><span class="ib" style="width: 32px">{ic("more", 18)}</span></div>'
                   for k, t, tp, a, d in [('text', 'Шумодав в браузере', 'Звук', 'Клуб', '28 ноября'), ('video', 'Эфир: вопросы о монтаже', 'Монтаж', 'Клуб', '27 ноября'), ('clip', 'План записи', 'Подготовка', 'Всем', '24 ноября'), ('text', 'Как выбрать микрофон', 'Звук', 'Всем', '18 ноября')])
    return f'''<div class="pg">{head("Контент", '<span class="btn sm acc">' + ic("plus", 16) + 'Создать</span>')}
<div class="chips" style="margin-top: 14px"><span class="chip on">Курсы · 4</span><span class="chip">Знания · 44</span><span class="chip">Подборки · 3</span><span class="chip">Навигация</span><span class="chip">Объявления</span></div>
<div class="sh"><h2 class="h2">Курсы</h2></div>
<div class="tbl"><div class="tr th" style="{cols}"><span>Курс</span><span>Доступ</span><span>Ученики</span><span>Изменён</span><span>Статус</span></div>{rows}</div>
<div class="sh"><h2 class="h2">Знания · последние</h2><span class="inp ph" style="min-height: 40px; width: 220px; max-width: 50%">{ic("search", 16)}Найти</span></div>
<div class="tbl"><div class="tr th" style="{mcols}"><span>Материал</span><span>Тема</span><span>Доступ</span><span>Опубликован</span><span></span></div>{mats}</div></div>'''

# ---------- students ----------
def students(dev):
    cols = '--cols: 1.8fr 1.4fr 1fr 1fr'
    ppl = [('М', 'Марина Кузнецова', 'm•••@mail.ru', ['<span class="badge gold">' + ic('crown', 11) + 'Клуб</span>', '<span class="badge">Первый выпуск</span>'], 62, 'сегодня', True),
           ('А', 'Аня Морозова', 'a•••@yandex.ru', ['<span class="badge">Первый выпуск</span>'], 85, 'вчера', False),
           ('Д', 'Дмитрий Орлов', 'd•••@gmail.com', ['<span class="badge gold">' + ic('crown', 11) + 'Клуб · год</span>'], 24, '3 дня назад', True),
           ('О', 'Ольга', 'o•••@mail.ru', ['<span class="badge line">Бесплатно</span>'], 100, 'неделю назад', False)]
    rows = ''.join(f'<div class="tr" style="{cols}{"; background: var(--sec)" if i == 0 else ""}"><span class="tcell"><span class="av{" gold" if g else ""}">{a}</span><span class="rt"><span class="rtt">{n}</span><span class="rts">{e}</span></span></span><span class="c2" style="display: flex; gap: 6px; flex-wrap: wrap">{"".join(b)}</span><span class="c3 hide-m"><span class="pbar"><span style="width: {p}%"></span></span></span><span class="c4 hide-m">{l}</span></div>' for i, (a, n, e, b, p, l, g) in enumerate(ppl))
    drawer = f'''<div class="card" style="display: flex; flex-direction: column; gap: 12px"><div style="display: flex; gap: 12px; align-items: center"><span class="av gold" style="width: 52px; height: 52px">М</span><span class="rt"><span class="h2">Марина Кузнецова</span><span class="rts">m•••@mail.ru · Telegram привязан</span></span></div>
<div class="rows"><div class="row"><span class="pl gold">{ic("crown", 16)}</span><span class="rt"><span class="rtt">Клуб · месяц</span><span class="rts">С 12 октября · следующее списание 12 декабря</span></span></div><div class="row"><span class="pl">{ic("grid", 16)}</span><span class="rt"><span class="rtt">Первый выпуск</span><span class="rts">Куплен 3 марта · 6 из 14 · урок «Первый дубль»</span></span></div><div class="row"><span class="pl">{ic("grid", 16)}</span><span class="rt"><span class="rtt">Работа со звуком</span><span class="rts">Через клуб · 1 из 8</span></span></div></div>
<div style="display: flex; gap: 8px; flex-wrap: wrap"><span class="btn sm sec">Выдать доступ</span><span class="btn sm sec">Написать в Telegram</span><span class="btn sm line">Вернуть платёж</span></div></div>'''
    return f'''<div class="pg">{head("Ученики", '<span class="btn sm sec">Экспорт</span>')}
<div style="display: flex; gap: 8px; margin-top: 14px; flex-wrap: wrap"><span class="inp ph" style="flex: 1; min-width: 220px">{ic("search", 18)}Имя, почта или Telegram</span></div>
<div class="chips" style="margin-top: 10px"><span class="chip on">Все · 812</span><span class="chip">Клуб · 214</span><span class="chip">Купили курс · 128</span><span class="chip">Бесплатно · 470</span><span class="chip">Ушли из клуба</span></div>
<div class="two" style="margin-top: 16px"><div><div class="tbl"><div class="tr th" style="{cols}"><span>Ученик</span><span>Доступ</span><span>Прогресс</span><span>Был</span></div>{rows}</div></div><div class="aside"><div class="hide-d sh" style="margin-top: 8px"><h2 class="h2">Карточка ученика</h2></div>{drawer}</div></div></div>'''

# ---------- sales ----------
def sales(dev):
    cols = '--cols: 1fr 1.6fr 1.4fr 1fr auto'
    pays = ''.join(f'<div class="tr" style="{cols}"><span class="c4 hide-m">{d}</span><span class="tcell"><span class="rt"><span class="rtt">{n}</span><span class="rts only-m">{w} · {d} · [сумма]</span></span></span><span class="c2 hide-m">{w}</span><span class="c3 hide-m">[сумма]</span>{s}</div>' for d, n, w, s in [('30 ноября', 'Марина', 'Клуб · месяц', '<span class="badge ok">Оплачено</span>'), ('29 ноября', 'Аня', 'Первый выпуск', '<span class="badge ok">Оплачено</span>'), ('29 ноября', 'Игорь', 'Клуб · месяц', '<span class="badge err">Не прошло</span>'), ('28 ноября', 'Дмитрий', 'Клуб · год', '<span class="badge ok">Оплачено</span>')])
    plans = ''.join(f'<div class="row"><span class="pl {c}">{ic(i_, 18)}</span><span class="rt"><span class="rtt">{t}</span><span class="rts">{s}</span></span><span class="link">Изменить</span></div>' for i_, c, t, s in [('crown', 'gold', 'Клуб · месяц', '[цена] · 168 активных'), ('crown', 'gold', 'Клуб · год', '[цена] · 46 активных'), ('grid', '', 'Первый выпуск', '[цена] · навсегда'), ('money', '', 'Промокоды', '2 активных · PODCAST10')])
    return f'''<div class="pg">{head("Продажи", '<span class="seg" style="flex: none"><span class="segb on" style="padding: 0 12px">Ноябрь</span><span class="segb" style="padding: 0 12px">Год</span></span>')}
{kpis([("Выручка", "[сумма]", "+12%"), ("Клуб: продления", "158", "93% продлили"), ("Новые подписки", "21", "+6"), ("Отмены", "5", "−2")])}
<div class="two" style="margin-top: 16px"><div><div class="sh" style="margin-top: 0"><h2 class="h2">Платежи</h2><span class="link">Экспорт</span></div><div class="tbl"><div class="tr th" style="{cols}"><span>Дата</span><span>Кто</span><span>Что</span><span>Сумма</span><span>Статус</span></div>{pays}</div>
<div class="card" style="margin-top: 12px; display: flex; gap: 12px; align-items: center; background: var(--errbg); border-color: transparent"><span class="pl" style="background: var(--card); color: var(--err)">{ic("card", 18)}</span><span class="rt"><span class="rtt">1 продление не прошло</span></span></div></div>
<div class="aside"><div class="sh" style="margin-top: 0"><h2 class="h2">Тарифы и цены</h2></div><div class="rows">{plans}</div><span class="btn sec" style="margin-top: 10px">{ic("plus", 16)}Тариф или промокод</span></div></div></div>'''

# ---------- settings ----------
def settings(dev):
    def grp(title, rows):
        return f'<div class="sh"><h2 class="h2">{title}</h2></div><div class="rows">' + ''.join(f'<div class="row"><span class="pl {c}">{ic(i_, 18)}</span><span class="rt"><span class="rtt">{t}</span><span class="rts">{s}</span></span>{r}</div>' for i_, c, t, s, r in rows) + '</div>'
    ok = '<span class="badge ok">Подключено</span>'
    return f'''<div class="pg narrow">{head("Настройки")}
{grp("Школа", [("home", "", "Название и логотип", "sachkov.dev", '<span class="link">Изменить</span>'), ("ext", "", "Домен", "example.org · тестовый сертификат", ok), ("text", "", "Оферта и политика", "Обновлены 1 ноября", '<span class="link">Открыть</span>')])}
{grp("Telegram", [("tg", "tg", "Бот платформы", "Вход, уведомления, напоминания об эфирах", ok), ("chat", "tg", "Клубный чат", "214 участников · доступ по подписке", ok), ("chat", "tg", "Группа «Первый выпуск»", "38 участников · доступ по покупке", ok)])}
{grp("Оплата", [("card", "", "Платёжный сервис", "Карты и СБП · чеки по 54-ФЗ", ok), ("money", "", "Повторное списание", "Через 3 дня, затем письмо ученику", '<span class="sw on"></span>')])}
{grp("Письма и уведомления", [("bell", "", "Письма о новых материалах", "Раз в неделю · дайджест", '<span class="sw on"></span>'), ("bell", "", "Напоминания об эфирах", "За час, в Telegram", '<span class="sw on"></span>')])}
{grp("Команда", [("users", "", "Константин", "Владелец", ""), ("users", "", "Помощник", "Может публиковать материалы и эфиры", '<span class="link">Права</span>')])}
</div>'''

pages = [
 ('AdminOverview', 'Кабинет автора · обзор', 'кабинет автора · главная', 'Четыре цифры месяца, график участников клуба, «требует внимания» (черновики, эфир без записи, вопросы), последние покупки и ближайшие эфиры. На телефоне — те же блоки столбиком, нижнее меню автора.', ['Суммы — [сумма], цифры — примеры', 'Цвет и шрифты те же, что у учеников'], overview, 0),
 ('AdminContent', 'Контент', 'кабинет автора · курсы и знания', 'Все курсы, материалы, подборки, навигация и объявления в одном разделе. Таблица на компьютере, карточки-строки на телефоне. Править — в режиме автора на самой странице.', ['«Создать»: курс, урок, материал, подборка, эфир, объявление'], content, 1),
 ('AdminStudents', 'Ученики', 'кабинет автора · люди и доступы', 'Поиск и фильтры по доступу (клуб, купили курс, бесплатно, ушли). Карточка ученика: подписка, покупки, прогресс по курсам и действия — выдать доступ, написать, вернуть платёж.', ['Почты скрыты маской', 'На телефоне карточка открывается отдельным экраном'], students, 2),
 ('AdminSales', 'Продажи', 'кабинет автора · платежи и тарифы', 'Выручка, продления, новые подписки и отмены. Список платежей с неудачными списаниями, тарифы клуба, цены курсов и промокоды.', [], sales, 3),
 ('AdminSettings', 'Настройки', 'кабинет автора · школа, Telegram, оплата', 'Название и домен, бот и чаты Telegram (клубный чат по подписке, группы курсов по покупке), платёжный сервис, письма и команда.', [], settings, 4),
]
meta = []
for fid, title, kicker, desc, notes, fn, act in pages:
    body = board(title, kicker, desc, notes, fn, kind='admin', active=act, nav=True, prof=AUTH)
    write(f'{OUT}/{fid}.dc.html', title, body, h=BH.get(fid, 2000))
    meta.append(fid)
print(json.dumps(meta))
