import re,sys
app=open('canvas/project/App.dc.html',encoding='utf-8').read()
helmet=re.search(r'<helmet>([\s\S]*?)</helmet>',app).group(1)
OK='<svg class="i" width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" style="stroke-width: 3"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>'
cols=[
('Работает в прототипе','ok',[
 ('Главная',['Гость и без покупок','Купил курс','Участник клуба','Первые шаги новичка','Клуб закончился','Доска объявлений']),
 ('Учёба',['Каталог курсов','Страница курса','Урок','Навигация по курсу']),
 ('Знания',['Лента, поиск, фильтры','Материал','Подборки','Сохранённое','Навигация клуба','Эфиры и записи']),
 ('Деньги и вход',['Оплата курса и клуба','Все статусы оплаты','Вход по почте и Telegram','Кабинет']),
 ('Везде',['360 и 390','768','1280, 1440, 1920','Светлая и тёмная тема','Медленная сеть и ошибка'])]),
('Нарисовано, не кликается','half',[
 ('Ученик',['Подписка и платежи','Вход: 4 заготовки и ошибки']),
 ('Режим автора',['Правка курса','Редактор урока','Редактор навигации','Редактор подборки','Эфиры','Доска объявлений','Новый материал']),
 ('Кабинет автора',['Обзор','Контент','Ученики','Продажи','Настройки'])]),
('Осталось нарисовать','todo',[
 ('Нужно до запуска',['Письма: код, чек, доступ открыт','Сообщения бота','Нет страницы и нет доступа','Смена почты, удаление аккаунта','Отмена подписки и возврат','Оферта и политика']),
 ('Ученик',['Эфир идёт прямо сейчас','Курс пройден','Список уведомлений']),
 ('Автор',['Первый запуск: пустые экраны','Загрузка и обработка видео','Выдать доступ вручную'])]),
('Решить тебе','ask',[
 ('Сейчас',['Вход: какой вариант','Значки: светлые A или тёмные C']),
 ('При разработке',['Платёжный сервис','Где идут эфиры','Нужны ли домашние задания','Нужны ли комментарии к уроку']),
 ('Отложено',['Лендинг курса','Лендинг клуба'])]),
]
out=''
for t,c,gs in cols:
    g=''.join(f'<div class="sg"><b>{n}</b>'+''.join(f'<span class="si2"><i class="mk {c}">{OK if c=="ok" else ""}</i>{x}</span>' for x in xs)+'</div>' for n,xs in gs)
    out+=f'<div class="sc"><div class="sh2 {c}"><h2>{t}</h2><span>{sum(len(x[1]) for x in gs)}</span></div>{g}</div>'
W=1960; H=int(sys.argv[1]) if len(sys.argv)>1 else 1300
css='''.brd{width:1960px;box-sizing:border-box;padding:48px;background:oklch(0.915 0.01 115);color:var(--fg)}
.brd > h1{font-size:40px;font-weight:800;letter-spacing:-0.035em;margin:0 0 28px}
.sgrid{display:grid;grid-template-columns:repeat(4, 1fr);gap:20px;align-items:start}
.sc{background:var(--card);border:1px solid var(--bd);border-radius:28px;padding:22px 24px 26px}
.sh2{display:flex;align-items:center;justify-content:space-between;padding-bottom:16px;border-bottom:1px solid var(--bd)}
.sh2.ok,.sh2.half{color:var(--fg);font-size:inherit;gap:0;display:flex}.sh2 h2{color:var(--fg);font-size:21px;font-weight:800;letter-spacing:-0.03em;margin:0}
.sh2 span{min-width:38px;height:38px;padding:0 10px;border-radius:19px;display:grid;place-items:center;font-weight:800;font-size:16px;background:var(--sec)}
.sh2.ok span{background:oklch(0.6 0.13 150);color:#fff}.sh2.ask span{background:var(--acc);color:#1d1f1a}.sh2.todo span{background:var(--ink);color:#fff}
.sg{display:flex;flex-direction:column;gap:9px;margin-top:20px}.sg b{font-size:14px;color:var(--mfg);font-weight:700}
.si2{display:flex;align-items:center;gap:11px;font-size:16px;font-weight:600;line-height:1.3}
.mk{width:22px;height:22px;border-radius:50%;flex:none;display:grid;place-items:center;border:2px solid var(--bd)}
.mk.ok{background:oklch(0.6 0.13 150);border-color:transparent;color:#fff}
.mk.half{background:linear-gradient(90deg,var(--gold) 50%,transparent 50%);border-color:var(--gold)}
.mk.ask{border-color:var(--acc)}
'''
html=f'''<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<title>Что готово и что осталось</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>{helmet}<style>{css}</style>
</helmet>
<div class="brd"><h1>Что готово и что осталось</h1><div class="sgrid">{out}</div></div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":{W},"height":{H}}}}}'>
class Component extends DCLogic {{ renderVals() {{ return {{}}; }} }}
</script>
</body>
</html>'''
open('canvas/project/Status.dc.html','w',encoding='utf-8').write(html)
