import sys
out = sys.argv[1]

# glyph: (kind, inner) ; kind 's' stroke, 'f' fill
G = {
 'home': ('s', '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>'),
 'grid': ('s', '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>'),
 'book': ('s', '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>'),
 'back': ('s', '<path d="M19 12H5M11 18l-6-6 6-6"/>'),
 'close': ('s', '<path d="M7 7l10 10M17 7L7 17"/>'),
 'chev': ('s', '<path d="M9 6l6 6-6 6"/>'),
 'down': ('s', '<path d="M6 9l6 6 6-6"/>'),
 'search': ('s', '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>'),
 'filter': ('s', '<path d="M4 6h16M7 12h10M10 18h4"/>'),
 'mark': ('s', '<path d="M6 3.5h12a1 1 0 0 1 1 1V21l-7-4.5L5 21V4.5a1 1 0 0 1 1-1z"/>'),
 'markf': ('f', '<path d="M6 3.5h12a1 1 0 0 1 1 1V21l-7-4.5L5 21V4.5a1 1 0 0 1 1-1z"/>'),
 'dl': ('s', '<path d="M12 4v12M7 11l5 5 5-5M5 20h14"/>'),
 'check': ('s', '<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
 'bell': ('s', '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>'),
 'chat': ('s', '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z"/>'),
 'tg': ('f', '<path d="M21.5 4.2L2.9 11.4c-1.3.5-1.3 1.2-.2 1.6l4.8 1.5 1.8 5.6c.2.6.4.8.9.8.4 0 .6-.2.9-.4l2.3-2.2 4.7 3.5c.9.5 1.5.2 1.7-.8l3.1-14.6c.3-1.3-.5-1.9-1.4-1.6z"/>'),
 'play': ('f', '<path d="M8 5.5v13l11-6.5z"/>'),
 'login': ('s', '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/>'),
 'crown': ('f', '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/>'),
 'lock': ('s', '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
 'warn': ('s', '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9L2.4 17.5A2 2 0 0 0 4.1 20.5h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>'),
 'prog': ('s', '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>'),
 'next': ('s', '<path d="M5 12h14M13 6l6 6-6 6"/>'),
 'cal': ('s', '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M8 3v4M16 3v4M3.5 10h17"/><circle cx="12" cy="15" r="1.6" fill="currentColor" stroke="none"/>'),
 # type glyph options
 'v1': ('f', '<path d="M8 5.5v13l11-6.5z"/>'),
 'v2': ('s', '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9.3v5.4l4.6-2.7z" fill="currentColor"/>'),
 'v3': ('s', '<rect x="3" y="6" width="13" height="12" rx="2.5"/><path d="M16 10.5l5-3v9l-5-3"/>'),
 't1': ('s', '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M8.5 13h7M8.5 17h5"/>'),
 't2': ('s', '<path d="M4 6h16M4 10h16M4 14h16M4 18h10"/>'),
 't3': ('s', '<path d="M4 18L8.5 6 13 18M5.8 14h5.4"/><path d="M19.5 11.5v6.5M19.5 13.2a2.6 2.6 0 1 0 0 3.6"/>'),
 'f1': ('s', '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/><path d="M12 11v6M9.5 14.5L12 17l2.5-2.5"/>'),
 'f2': ('s', '<path d="M20 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.6-8.6a3.4 3.4 0 0 1 4.8 4.8l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9"/>'),
 'f3': ('s', '<rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="M4 9h16M9 9v11"/>'),
 'c1': ('s', '<path d="M4 6h16M4 12h16M4 18h10"/>'),
 'c2': ('s', '<rect x="4" y="9" width="16" height="11" rx="2"/><path d="M6.5 6h11M9 3h6"/>'),
 'c3': ('s', '<path d="M10 6h10M10 12h10M10 18h10"/><path d="M4.5 5l1-.5V8M4 13h2l-2 2h2M4 17.5h2l-1 1 1 1H4"/>'),
 'l1': ('s', '<circle cx="12" cy="12" r="2.2" fill="currentColor"/><path d="M8 8a5.6 5.6 0 0 0 0 8M16 8a5.6 5.6 0 0 1 0 8M5.2 5.2a9.6 9.6 0 0 0 0 13.6M18.8 5.2a9.6 9.6 0 0 1 0 13.6"/>'),
 'l2': ('s', '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M8 3v4M16 3v4M3.5 10h17"/><circle cx="12" cy="15" r="1.8" fill="currentColor" stroke="none"/>'),
 'l3': ('s', '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6"/>'),
 'r1': ('s', '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9.3v5.4l4.6-2.7z" fill="currentColor"/><circle cx="18" cy="5" r="2.6" fill="currentColor" stroke="none"/>'),
 'r2': ('s', '<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2"/>'),
 'r3': ('f', '<path d="M8 5.5v13l11-6.5z"/>'),
 'n1': ('s', '<path d="M4 6h16M4 12h16M4 18h10"/>'),
 'n2': ('s', '<circle cx="12" cy="12" r="9"/><path d="M15.6 8.4l-2.2 5-5 2.2 2.2-5z"/>'),
 'n3': ('s', '<path d="M12 3v18M12 5h7l2 2.5-2 2.5h-7M12 12H5l-2 2.5L5 17h7"/>'),
 'k1': ('s', '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>'),
 'k2': ('s', '<path d="M12 3l9 4.5-9 4.5-9-4.5z"/><path d="M3 12l9 4.5 9-4.5M3 16.5L12 21l9-4.5"/>'),
 'k3': ('s', '<path d="M2.5 9L12 4.5 21.5 9 12 13.5z"/><path d="M6.5 11v5c0 1.7 2.5 3 5.5 3s5.5-1.3 5.5-3v-5M21.5 9v5"/>'),
}

def ic(name, size=22, extra=''):
    k, inner = G[name]
    if k == 'f':
        return f'<svg class="if" width="{size}" height="{size}" viewBox="0 0 24 24" aria-hidden="true"{extra}>{inner}</svg>'
    return f'<svg class="i" width="{size}" height="{size}" viewBox="0 0 24 24" aria-hidden="true"{extra}>{inner}</svg>'

inv = [
 ('Навигация', [('home', 'Главная'), ('grid', 'Курсы'), ('book', 'Знания'), ('back', 'Назад'), ('close', 'Закрыть'), ('chev', 'Дальше'), ('down', 'Раскрыть'), ('next', 'Следующий урок'), ('prog', 'Программа')]),
 ('Действия', [('search', 'Поиск'), ('filter', 'Фильтры'), ('mark', 'Сохранить'), ('markf', 'Сохранено'), ('dl', 'Скачать'), ('check', 'Изучено'), ('bell', 'Напомнить'), ('chat', 'Обсудить'), ('tg', 'Telegram'), ('play', 'Смотреть'), ('login', 'Войти')]),
 ('Статусы', [('crown', 'Клуб'), ('lock', 'Закрыто'), ('warn', 'Ошибка'), ('cal', 'Эфир по расписанию')]),
]

types = [
 ('Видео', ['v1', 'v2', 'v3'], ['Треугольник', 'Экран с play', 'Камера'], 0),
 ('Текст', ['t1', 't2', 't3'], ['Лист со строками', 'Только строки', 'Буквы Aa'], 0),
 ('Шаблон, файл', ['f1', 'f2', 'f3'], ['Лист со стрелкой', 'Скрепка', 'Таблица'], 0),
 ('Подборка', ['c1', 'c2', 'c3'], ['Строки', 'Стопка карточек', 'Нумерованный список'], 0),
 ('Эфир (будет)', ['l1', 'l2', 'l3'], ['Сигнал в эфире', 'Календарь', 'Микрофон'], -1),
 ('Запись эфира', ['r3', 'r1', 'r2'], ['Как видео', 'Видео с точкой записи', 'Звуковая волна'], -1),
 ('Навигатор', ['n1', 'n2', 'n3'], ['Строки', 'Компас', 'Указатель'], 0),
 ('Курс', ['k1', 'k2', 'k3'], ['Сетка', 'Слои', 'Шапочка'], 0),
]

H = []
H.append('''<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<title>Значки платформы</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&amp;family=JetBrains+Mono:wght@400;500&amp;display=swap">
<style>
:root{--bg:oklch(0.965 0.008 112);--card:oklch(0.99 0.004 112);--fg:oklch(0.205 0.014 129);--pri:oklch(0.29 0.018 132);--sec:oklch(0.93 0.012 117);--mut:oklch(0.915 0.01 115);--mfg:oklch(0.47 0.018 128);--acc:oklch(0.66 0.19 39);--acct:oklch(0.53 0.17 39);--accb:oklch(0.56 0.17 39);--accd:oklch(0.76 0.15 45);--bd:oklch(0.86 0.015 118);--ink:oklch(0.25 0.012 128);--inkfg:oklch(0.94 0.008 112);--inkmut:oklch(0.78 0.01 115);--gold:oklch(0.8 0.12 82);--goldbg:oklch(0.94 0.05 88);--goldink:oklch(0.46 0.09 75)}
body{margin:0;font-family:'Manrope',ui-sans-serif,system-ui,sans-serif;color:var(--fg)}
*{box-sizing:border-box}
p,h1,h2,h3{margin:0}
.i{fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
.if{fill:currentColor;stroke:none;flex:none}
.mono{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:11.5px}
.mut{color:var(--mfg)}
.sec{background:var(--card);border:1px solid var(--bd);border-radius:24px;padding:24px 26px;margin-top:28px}
.st{font-size:22px;font-weight:700;letter-spacing:-0.02em}
.sd{font-size:14px;color:var(--mfg);line-height:1.5;margin-top:4px;max-width:900px}
.grp{margin-top:18px}
.gl{font-size:13px;font-weight:700;color:var(--mfg);margin-bottom:8px}
.inv{display:flex;flex-wrap:wrap;gap:8px}
.it{width:118px;height:96px;border-radius:14px;background:var(--bg);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;font-size:12.5px;font-weight:600;text-align:center;line-height:1.2;padding:0 6px}
.trow{display:grid;grid-template-columns:150px repeat(3, 1fr);gap:10px;align-items:stretch;padding:10px 0;border-top:1px solid var(--bd)}
.trow:first-of-type{border-top:0}
.tn{font-size:15px;font-weight:700;align-self:center}
.opt{display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:14px;background:var(--bg);position:relative}
.opt .lab{display:flex;flex-direction:column;gap:2px;font-size:13.5px;font-weight:600}
.opt .lab .mono{font-weight:400}
.opt.now{outline:2px solid var(--pri)}
.cur{position:absolute;right:10px;top:8px;color:var(--pri);font-weight:500}
.pl{width:44px;height:44px;border-radius:12px;display:grid;place-items:center;flex:none;background:var(--sec);color:var(--fg)}
.styles{display:grid;grid-template-columns:repeat(4, 1fr);gap:16px;margin-top:16px}
.sbox{border-radius:18px;background:var(--bg);padding:14px}
.sbt{font-size:15px;font-weight:700}
.rows{background:var(--card);border:1px solid var(--bd);border-radius:16px;padding:0 12px;margin-top:10px}
.row{display:flex;align-items:center;gap:12px;min-height:60px;padding:8px 0;border-top:1px solid var(--bd)}
.row:first-child{border-top:0}
.rt{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
.rtt{font-size:14.5px;font-weight:600;line-height:1.3}
.rts{font-size:12.5px;color:var(--mfg)}
.ink{background:var(--ink);color:var(--accd)}
.gold{background:var(--goldbg);color:var(--goldink)}
.tgc{background:oklch(0.92 0.035 235);color:oklch(0.4 0.1 240)}
.cv{background:oklch(0.9 0.045 30);color:oklch(0.38 0.09 35)}
.cb{background:oklch(0.91 0.035 255);color:oklch(0.36 0.08 255)}
.cg{background:oklch(0.92 0.04 160);color:oklch(0.36 0.07 160)}
.bare{width:24px;height:24px;background:none;border-radius:0}
.marks{display:grid;grid-template-columns:repeat(4, 1fr);gap:16px;margin-top:16px}
.colc{position:relative;width:100%;display:flex;flex-direction:column;border-radius:18px;background:var(--card);border:1px solid var(--bd);overflow:hidden;margin-top:10px}
.colcov{height:84px;display:block}
.colb{display:flex;flex-direction:column;gap:6px;padding:12px 14px 14px}
.colt{font-size:15.5px;font-weight:700;line-height:1.3}
.cols{font-size:12.5px;color:var(--mfg)}
.mdot{width:8px;height:8px;border-radius:50%;background:var(--acc);display:inline-block;flex:none}
.edge{position:absolute;right:10px;top:8px;display:inline-flex;align-items:center;gap:5px;color:var(--acct);font-family:'JetBrains Mono',monospace;font-size:11px;background:var(--card);padding:2px 7px;border-radius:999px}
.edge.onimg{background:rgba(255,255,255,.9)}
.star{color:var(--acc);font-weight:800;margin-left:4px}
.pill{align-self:flex-start;font-size:11.5px;font-weight:700;padding:3px 8px;border-radius:999px;background:var(--goldbg);color:var(--goldink)}
.cornerdot{position:absolute;right:10px;top:10px;width:10px;height:10px;border-radius:50%;background:var(--acc);box-shadow:0 0 0 3px var(--card)}
.pick{display:inline-flex;align-items:center;gap:6px;margin-top:10px;font-size:12.5px;font-weight:700;color:var(--pri);background:var(--sec);border-radius:999px;padding:4px 10px}
</style>
</helmet>
<div style="width: 1700px; box-sizing: border-box; padding: 40px; background: oklch(0.915 0.01 115)">
<p class="mono mut">холст значков · все значки платформы и варианты на выбор</p>
<h1 style="font-size: 34px; letter-spacing: -0.03em; margin-top: 6px">Значки платформы</h1>
<p class="sd" style="font-size: 15px">Линейные, 24 px, толщина 1.8, скругления. Выбирай по строкам: вариант глифа для каждого типа, стиль подачи и метку обновления. Номера, например «Видео 2 · стиль B · метка C», удобно присылать комментарием.</p>
''')

# section 1 inventory
H.append('<div class="sec"><h2 class="st">1. Что уже есть в интерфейсе</h2><p class="sd">Навигация, действия и статусы. Эти значки менять не предлагаю — они стандартные и узнаваемые.</p>')
for gname, items in inv:
    H.append(f'<div class="grp"><div class="gl">{gname}</div><div class="inv">')
    for n, lab in items:
        extra = ' style="color: var(--goldink)"' if n == 'crown' else ''
        H.append(f'<div class="it"><span{extra}>{ic(n)}</span>{lab}</div>')
    H.append('</div></div>')
H.append('</div>')

# section 2 glyph options
H.append('<div class="sec"><h2 class="st">2. Типы контента: глиф на выбор</h2><p class="sd">По три варианта на тип. Рамкой отмечено, что стоит в прототипе сейчас. Запись эфира — это обычный материал, поэтому первый вариант для неё — тот же значок, что у видео, плюс подпись «Запись эфира».</p><div style="margin-top: 14px">')
for tname, opts, labs, now in types:
    H.append(f'<div class="trow"><span class="tn">{tname}</span>')
    for j, (o, lab) in enumerate(zip(opts, labs)):
        cls = 'opt now' if j == now else 'opt'
        tag = '<span class="mono cur">сейчас</span>' if j == now else ''
        H.append(f'<div class="{cls}">{tag}<span class="pl">{ic(o)}</span><span class="lab"><span class="mono mut">{tname.split(" ")[0]} {j+1}</span>{lab}</span></div>')
    H.append('</div>')
H.append('</div></div>')

# section 3 styles
rows = [('v1', 'Эфир: вопросы о монтаже', 'Запись эфира · 31 мин', 'cv'), ('t1', 'Шумодав в браузере', 'Текст · 3 мин', 'cb'), ('c2', 'Микрофоны: что выбрать', 'Подборка · 5 материалов', 'gold'), ('l1', 'Разбор выпусков участников', 'Эфир · чт 4 декабря, 19:00', 'cg'), ('n2', 'Навигатор клуба', 'Где что лежит', 'gold')]
styles = [
 ('A', 'Светлая плашка', 'Как сейчас: нейтральная плашка, клубное — золотом. Спокойно, но типы различаются только формой.', lambda c: 'pl'),
 ('B', 'Цвет по типу', 'У каждого типа свой мягкий цвет. Тип считывается боковым зрением, но экран пестрее.', lambda c: 'pl ' + c),
 ('C', 'Тёмная плашка', 'Графитовая плашка и оранжевый глиф. Строго и в стиле «Продолжить», но тяжелее в длинных списках.', lambda c: 'pl ink'),
 ('D', 'Без плашки', 'Только глиф рядом с текстом. Максимально минималистично, списки становятся плотнее.', lambda c: 'pl bare'),
]
H.append('<div class="sec"><h2 class="st">3. Подача: четыре стиля на одних и тех же строках</h2><p class="sd">Глифы взяты из раздела 2: видео 1, текст 1, подборка 2, эфир 1, навигатор 2. Стиль меняет только плашку.</p><div class="styles">')
for key, title, desc, f in styles:
    H.append(f'<div class="sbox"><span class="mono mut">стиль {key}</span><div class="sbt">{title}</div><p class="sd" style="font-size: 13px">{desc}</p><div class="rows">')
    for g, t, sub, col in rows:
        H.append(f'<div class="row"><span class="{f(col)}">{ic(g, 20)}</span><span class="rt"><span class="rtt">{t}</span><span class="rts">{sub}</span></span></div>')
    H.append('</div></div>')
H.append('</div></div>')

# section 4 update marks
COV = '<svg class="colcov" viewBox="0 0 320 84" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="320" height="84" fill="oklch(0.94 0.05 88)"></rect><rect x="132" y="14" width="22" height="40" rx="11" fill="#fff" stroke="#1d1f1a" stroke-width="2.2"></rect><path d="M126 44a17 17 0 0 0 34 0M143 61v9" fill="none" stroke="#1d1f1a" stroke-width="2.2" stroke-linecap="round"></path><circle cx="196" cy="30" r="6" fill="oklch(0.6 0.18 39)"></circle><path d="M60 52q10-20 20 0t20 0" fill="none" stroke="oklch(0.6 0.18 39)" stroke-width="2.6" stroke-linecap="round"></path></svg>'
marks = [
 ('A', 'Точка в углу', 'Только оранжевая точка. Самое тихое, но без подписи непонятно, новое это или обновлённое.', 'dot'),
 ('B', 'Звёздочка у названия', 'Как «*» в редакторах: «изменено». Минимально, читается в строках и карточках.', 'star'),
 ('C', 'Подпись у края', 'Точка и короткое слово у края: «обновлена», «новое», «новый урок». Понятно без пояснений. Это стоит в прототипе.', 'edge'),
 ('D', 'Плашка (было)', 'Цветная плашка над названием. Заметно, но спорит с названием и обложкой.', 'pill'),
]
H.append('<div class="sec"><h2 class="st">4. Метка обновления</h2><p class="sd">Одна система для курса, подборки и материала. «Новое» — материал вышел недавно и ты его не открывал. «Обновлена» / «новый урок» — в подборку или курс что-то добавили. Метка пропадает, когда открываешь.</p><div class="marks">')
for key, title, desc, kind in marks:
    H.append(f'<div class="sbox"><span class="mono mut">метка {key}</span><div class="sbt">{title}</div><p class="sd" style="font-size: 13px">{desc}</p>')
    # collection card
    H.append('<div class="colc">' + COV)
    if kind == 'dot': H.append('<span class="cornerdot"></span>')
    if kind == 'edge': H.append('<span class="edge onimg"><span class="mdot"></span>обновлена</span>')
    H.append('<span class="colb">')
    if kind == 'pill': H.append('<span class="pill">обновлена</span>')
    star = '<span class="star">*</span>' if kind == 'star' else ''
    H.append(f'<span class="colt">Микрофоны: что выбрать{star}</span><span class="cols">5 материалов</span></span></div>')
    # row
    rtail = ''
    if kind == 'dot': rtail = '<span class="mdot"></span>'
    if kind == 'edge': rtail = '<span class="mono" style="color: var(--acct); display: inline-flex; align-items: center; gap: 5px"><span class="mdot"></span>новый урок</span>'
    pill = '<span class="pill" style="margin-bottom: 2px">новый урок</span>' if kind == 'pill' else ''
    H.append(f'<div class="rows"><div class="row"><span class="pl">{ic("k1", 20)}</span><span class="rt">{pill}<span class="rtt">Свет и кадр{star}</span><span class="rts">Курс · 7 уроков</span></span>{rtail}</div></div></div>')
H.append('</div></div>')

H.append('''</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":1700,"height":2600}}'>
class Component extends DCLogic {
  renderVals() { return {}; }
}
</script>
</body>
</html>
''')
open(out, 'w', encoding='utf-8').write('\n'.join(H))
print('icons written')
