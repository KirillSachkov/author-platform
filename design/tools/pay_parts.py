import re
app=open('tools/pay_source.html',encoding='utf-8').read()
def S(p,w=22,cls='i',st=''): return f'<svg class="{cls}" width="{w}" height="{w}" viewBox="0 0 24 24" aria-hidden="true"{st}>{p}</svg>'
def sif(v,inner): return f'<sc-if value="{{{{ {v} }}}}" hint-placeholder-val="{{{{ false }}}}">{inner}</sc-if>'
FIRSTCOV=re.search(r'cs\.isFirst \}\}" hint-placeholder-val="\{\{ false \}\}">(<svg.*?</svg>)</sc-if>',app,re.S).group(1)
CLUBCOV='<svg viewBox="0 0 320 140" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect x="-100" y="-100" width="520" height="340" fill="oklch(0.25 0.012 128)"></rect><path d="M110 92l14-34 18 20 18-30 18 30 18-20 14 34z" fill="oklch(0.8 0.12 82)"></path><rect x="110" y="96" width="100" height="10" rx="3" fill="oklch(0.8 0.12 82)"></rect><circle cx="62" cy="40" r="5" fill="oklch(0.66 0.19 39)"></circle><circle cx="262" cy="46" r="7" fill="oklch(0.66 0.19 39)"></circle></svg>'
CH=S('<path d="M9 6l6 6-6 6"></path>',18)
COV=sif('py.isFirst',FIRSTCOV)+sif('py.isClub',CLUBCOV)
tiles=re.search(r'<div class="navtiles">.*?</sc-for></div>',app,re.S).group(0).replace('{{ sec.tiles }}','{{ py.tiles }}')
ICON=(sif('py.iCard',S('<rect x="2.5" y="5" width="19" height="14" rx="2.5"></rect><path d="M2.5 10h19M6 15h4"></path>',34))
 +sif('py.iBank',S('<path d="M3 10l9-6 9 6M5 10v8M10 10v8M14 10v8M19 10v8M3 20h18"></path>',34))
 +sif('py.iClock',S('<circle cx="12" cy="12" r="8.5"></circle><path d="M12 7.5V12l3 2"></path>',34))
 +sif('py.iX',S('<path d="M7 7l10 10M17 7L7 17"></path>',34,'i',' style="stroke-width: 2.4"'))
 +sif('py.iOff',S('<path d="M4 4l16 16M5 12.5a10 10 0 0 1 4-2.4M19 12.5a10 10 0 0 0-5-2.6M8.5 16a5 5 0 0 1 6 -.6M2 9a15 15 0 0 1 4-2.6M22 9a15 15 0 0 0-10-3.6M12 19.5h.01"></path>',34))
 +sif('py.iOk',S('<path class="okp" d="M5 12.5l4.5 4.5L19 7.5"></path>',40,'i',' style="stroke-width: 2.6"')))
STEPS='<div class="pstp" role="img" aria-label="{{ py.stepLabel }}"><span class="{{ py.s1 }}"></span><span class="{{ py.s2 }}"></span><span class="{{ py.s3 }}"></span></div>'
ORDER='<div class="pord"><span class="pcov">'+COV+'</span><div class="pot"><span class="rt"><b>{{ py.title }}</b><span>{{ py.sub }}</span></span><span class="ppr">[цена]</span></div></div>'
FORM=('<div class="pform"><h1 class="h1">{{ py.formTitle }}</h1>'
 +sif('py.hasPeriod','<div class="pper"><sc-for list="{{ py.periods }}" as="o" hint-placeholder-count="2"><button class="pperb {{ o.cls }}" aria-pressed="{{ o.on }}" onClick="{{ o.pick }}"><span class="pdot"></span><b>{{ o.label }}</b><span>[цена]</span></button></sc-for></div>')
 +'<label class="field"><span class="flab">Почта</span><input class="inp payinp {{ py.emailCls }}" type="email" inputmode="email" autocomplete="email" placeholder="name@example.com" value="{{ py.email }}" onChange="{{ py.onEmail }}"></label>'
 +sif('py.hasErr','<span class="ferr" role="alert">{{ py.err }}</span>')
 +'<button class="v4 {{ py.busyCls }}" onClick="{{ py.pay }}">'+sif('py.busy','<span class="pspin" aria-hidden="true"></span>')+'{{ py.payLabel }}</button><p class="fine">Оплачивая, ты принимаешь <u>оферту</u></p></div>')
STAT=('<div class="pstat" role="status" aria-live="polite"><span class="pring {{ py.ring }}">'+ICON+'</span><h1 class="h1">{{ py.stTitle }}</h1>'
 +sif('py.hasSub','<p class="psub">{{ py.stSub }}</p>')
 +sif('py.hasBtn','<button class="btn {{ py.btnCls }}" onClick="{{ py.go }}">{{ py.btn }}</button>')
 +sif('py.hasLink','<button class="link" onClick="{{ py.linkGo }}">{{ py.link }}</button>')+'</div>')
CODE=('<div class="pstat"><span class="pring okr">'+ICON+'</span><h1 class="h1">Оплачено</h1><p class="psub">Код из письма на {{ py.email }}</p><input class="inp codeinp paycode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="······" value="{{ py.code }}" onChange="{{ py.onCode }}" aria-label="Код из письма"><button class="link" onClick="{{ py.resend }}">Отправить ещё раз</button></div>')
OK=('<div class="pstat pokw"><span class="pring okr">'+ICON+'</span><h1 class="h1">{{ py.okTitle }}</h1>'
 +sif('py.isFirst','<button class="pstart" onClick="{{ py.startGo }}"><span class="pcov">'+FIRSTCOV+'<span class="pplay">'+S('<path d="M8 5.5v13l11-6.5z"></path>',22,'if')+'</span></span><span class="pot"><span class="rt"><span class="mono">Урок 1</span><b>{{ py.startTitle }}</b></span>'+CH+'</span></button>')
 +'<div class="navc"><div class="pnh">{{ py.nextTitle }}</div>'+tiles+'</div>'
 +sif('py.isClub','<button class="v4" onClick="{{ py.startGo }}">Начать</button>')
 +'<button class="link" onClick="{{ py.home }}">На Главную</button></div>')
PAY='<div class="payp {{ py.gridCls }}">'+STEPS+'<div class="paygrid {{ py.gridCls }}"><div class="paym">'+sif('py.isForm',FORM)+sif('py.isStat',STAT)+sif('py.isCode',CODE)+sif('py.isOk',OK)+'</div>'+sif('py.hasOrder','<div class="paya">'+ORDER+'</div>')+'</div></div>'
LAND='<div class="landw"><span class="mono">внешняя страница</span><h1 class="h1">{{ ld.title }}</h1><button class="btn btn-acc" onClick="{{ ld.buy }}">{{ ld.btn }}</button></div>'
EXT='<div class="landw"><span class="mono">платёжный сервис</span><h1 class="h1">[цена]</h1><button class="btn btn-acc" onClick="{{ ex.ok }}">Оплатить</button><div class="extb"><button class="btn btn-line" onClick="{{ ex.slow }}">Банк думает долго</button><button class="btn btn-line" onClick="{{ ex.fail }}">Банк отклонил</button><button class="btn btn-line" onClick="{{ ex.back }}">Вернуться без оплаты</button><button class="btn btn-line" onClick="{{ ex.exp }}">Счёт истёк</button></div></div>'
PSTRIP='<button class="pstrip {{ sec.cls }}" onClick="{{ sec.go }}">'+sif('sec.spin','<span class="pspin" aria-hidden="true"></span>')+sif('sec.bad',S('<path d="M7 7l10 10M17 7L7 17"></path>',18))+sif('sec.ok',S('<path d="M5 12.5l4.5 4.5L19 7.5"></path>',18))+'<span class="rt"><b>{{ sec.title }}</b><span>{{ sec.text }}</span></span>'+CH+'</button>'
LAPSE='<div class="lapse">'+S('<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"></path>',20,'if')+'<b>Клуб закончился</b><button class="btn sm btn-acc" onClick="{{ sec.go }}">Продлить</button></div>'
CSS='''
/* payment */
.app.solo .main,.app.solo.Lt .main,.app.solo.Ld .main{left:0}
.payp{container-type:inline-size;max-width:980px;margin:0 auto}
.paygrid{display:flex;flex-direction:column;gap:20px}
.paya{order:-1}
.paygrid.st .paya{order:1}
.paygrid.st .pord{display:flex;align-items:center;border-radius:18px}
.paygrid.st .pcov{width:84px;flex:none;aspect-ratio:auto;height:68px}
.paygrid.st .pot{flex:1;min-width:0}
.paygrid.st .pot b{font-size:15.5px}.paygrid.st .ppr{font-size:16px}
.payp.one{max-width:620px}
.pokw .navtiles{grid-template-columns:repeat(auto-fit, minmax(64px, 1fr))}
.paym{min-width:0}
.pstp{display:flex;gap:6px;margin:6px 0 22px}
.pstp span{flex:1;height:5px;border-radius:5px;background:var(--mut);position:relative;overflow:hidden}
.pstp .done{background:var(--pri)}.pstp .bad{background:var(--err)}.pstp .good{background:oklch(0.6 0.13 150)}
.pstp .cur{background:oklch(0.87 0.06 45)}
.pstp .cur::after{content:"";position:absolute;inset:0;width:45%;border-radius:5px;background:var(--acc)}
.pstp .run::after{animation:prun 1.3s ease-in-out infinite}
@keyframes prun{from{transform:translateX(-110%)}to{transform:translateX(240%)}}
.pord{border-radius:22px;background:var(--card);border:1px solid var(--bd);overflow:hidden}
.pcov{display:block;aspect-ratio:16 / 6;overflow:hidden;position:relative}
.pcov svg{display:block;width:100%;height:100%}
.pot{display:flex;align-items:center;gap:12px;padding:14px 16px}
.pot b{font-size:17px;letter-spacing:-0.02em;line-height:1.25}
.pot .rt > span:not(.mono){font-size:13.5px;color:var(--mfg)}
.ppr{font-size:19px;font-weight:800;letter-spacing:-0.02em;flex:none}
.pform{display:flex;flex-direction:column;gap:14px}
.pform .v4{margin-top:4px}
.pform .fine,.pstat .fine{text-align:center}
.pform .ferr{margin-top:-6px}
.pper{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.pperb{display:grid;grid-template-columns:auto 1fr;align-items:center;gap:2px 10px;padding:13px 14px;border-radius:16px;background:var(--card);border:1px solid var(--bd);min-height:68px}
.pperb > span:last-child{grid-column:2;font-size:14px;color:var(--mfg)}
.pperb.on{box-shadow:inset 0 0 0 1.5px var(--fg);border-color:var(--fg)}
.pdot{width:18px;height:18px;border-radius:50%;border:2px solid var(--bd)}
.pperb.on .pdot{border:6px solid var(--acc)}
.pspin{width:18px;height:18px;border-radius:50%;border:2.5px solid currentColor;border-right-color:transparent;animation:pspin .9s linear infinite;flex:none}
@keyframes pspin{to{transform:rotate(360deg)}}
.v4.busy{opacity:.75;pointer-events:none}
.pstat{display:flex;flex-direction:column;align-items:center;text-align:center;gap:12px;padding:18px 0 8px}
.pstat .btn,.pstat .v4{max-width:360px;margin-top:8px}
.psub{font-size:15.5px;color:var(--mfg);line-height:1.5;max-width:340px;overflow-wrap:anywhere}
.pring{position:relative;width:96px;height:96px;border-radius:50%;display:grid;place-items:center;background:var(--card);border:1px solid var(--bd);color:var(--fg);margin-bottom:6px}
.pring.spin::after,.pring.wait::after{content:"";position:absolute;inset:-5px;border-radius:50%;border:3.5px solid var(--acc);border-top-color:transparent;border-left-color:transparent;animation:pspin 1.1s linear infinite}
.pring.wait::after{border-color:transparent;border-top-color:var(--acc);animation-duration:2.4s}
.pring.bad{background:oklch(0.94 0.04 27);color:var(--err);border-color:transparent}
.pring.mutr{background:var(--sec);border-color:transparent}
.pring.okr{background:oklch(0.6 0.13 150);color:#fff;border-color:transparent;animation:ppop .45s cubic-bezier(.2,1.6,.4,1)}
@keyframes ppop{from{transform:scale(.5)}to{transform:none}}
.okp{stroke-dasharray:26;animation:pdraw .5s .15s ease-out backwards}
@keyframes pdraw{from{stroke-dashoffset:26}to{stroke-dashoffset:0}}
.paycode{max-width:260px;text-align:center;font-size:24px;letter-spacing:.35em}
.pokw .navc{width:100%;text-align:left;margin:0;padding-top:4px}
.pnh{font-size:17px;font-weight:700;letter-spacing:-0.02em;padding:10px 4px 4px}
.pstart{display:block;width:100%;border-radius:22px;background:var(--card);border:1px solid var(--bd);overflow:hidden;text-align:left;margin-top:8px}
.pstart .mono{color:var(--acct)}
.pplay{position:absolute;right:14px;bottom:14px;width:48px;height:48px;border-radius:50%;background:#1d1f1a;color:#fff;display:grid;place-items:center}
.landw{max-width:420px;margin:0 auto;min-height:440px;display:flex;flex-direction:column;justify-content:center;gap:16px;text-align:center}
.landw .mono{color:var(--mfg)}
.extb{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:20px;padding-top:20px;border-top:1px dashed var(--bd)}
.extb .btn{font-size:13px;padding:6px 8px;line-height:1.25}
.pstrip{display:flex;align-items:center;gap:14px;width:100%;margin-top:12px;min-height:62px;padding:10px 16px;border-radius:18px;background:var(--card);border:1px solid var(--bd)}
.pstrip b{font-size:15px;font-weight:700}.pstrip .rt span{font-size:13px;color:var(--mfg)}
.pstrip .pspin{color:var(--acc)}.pstrip.bad > svg:first-child{color:var(--err)}.pstrip.ok > svg:first-child{color:oklch(0.55 0.13 150)}
.lapse{display:flex;align-items:center;gap:12px;margin-top:8px;padding:10px 10px 10px 16px;border-radius:18px;background:var(--goldbg);color:var(--goldink);min-height:62px}
.lapse b{flex:1;font-size:16px;color:var(--fg)}
.app.Ld .lapse,.app.Ld .pstrip{max-width:820px}
@media (prefers-reduced-motion: reduce){.pspin,.pring::after,.pring,.okp,.pstp span::after{animation:none !important}}
@container (min-width:660px){
.paygrid.two{display:grid;grid-template-columns:minmax(0, 1fr) clamp(240px, 34cqi, 340px);gap:clamp(28px, 5cqi, 48px);align-items:start}
.paygrid.two .paya,.paygrid.two.st .paya{order:0}
.paygrid.two.st .pord{display:block;border-radius:22px}.paygrid.two.st .pcov{width:auto;height:auto}.paygrid.two.st .pot b{font-size:17px}.paygrid.two.st .ppr{font-size:19px}
.paygrid.two .pcov{aspect-ratio:16 / 9}
.paygrid.one{max-width:620px;margin:0 auto}
.pstat{padding-top:34px}
.pform .h1,.pstat .h1{font-size:34px}
}
@container (min-width:540px){.pstart{display:grid;grid-template-columns:230px 1fr;align-items:center}.pstart .pcov{aspect-ratio:auto;height:128px}}
'''
# pure view: used by the prototype and by the storyboard
VIEW_JS='''
  payView(o) {
    const club = o.id === 'club', st = o.st, mail = o.email || 'student@example.com';
    const S = {
      wait: ['wait', 'iCard', 'Ждём оплату', '', 'Перейти к оплате', 'btn-acc', 'pay', 'Изменить заказ', 'form'],
      check: ['spin', 'iBank', 'Проверяем оплату', '', '', '', '', '', ''],
      slow: ['spin', 'iBank', 'Банк ещё думает', 'Напишем на ' + mail, 'На Главную', 'btn-line', 'home', '', ''],
      fail: ['bad', 'iX', 'Оплата не прошла', 'Банк отклонил платёж', 'Попробовать ещё раз', 'btn-acc', 'pay', 'Изменить заказ', 'form'],
      exp: ['mutr', 'iClock', 'Счёт истёк', '', 'Создать новый', 'btn-acc', 'pay', 'Изменить заказ', 'form'],
      off: ['mutr', 'iOff', 'Нет связи', 'Статус обновится сам', '', '', '', '', ''],
      dup: ['okr', 'iOk', club ? 'Ты уже в клубе' : 'Курс уже твой', '', club ? 'На Главную' : 'Открыть курс', 'btn-pri', club ? 'home' : 'start', '', '']
    }[st];
    const act = o.act || (() => () => {}), busy = st === 'opening', form = st === 'form' || busy;
    const steps = form ? ['cur', '', ''] : st === 'fail' ? ['done', 'bad', ''] : st === 'exp' || st === 'off' ? ['done', 'cur', ''] : S && st !== 'dup' ? ['done', 'cur run', ''] : st === 'code' ? ['good', 'good', 'cur'] : ['good', 'good', 'good'];
    const r = { isFirst: !club, isClub: club, title: club ? 'Клуб' : 'Первый выпуск', sub: club ? (o.period === 'y' ? 'Год' : 'Месяц') : '12 уроков · навсегда',
      s1: steps[0], s2: steps[1], s3: steps[2], stepLabel: form ? 'Шаг 1 из 3: заказ' : S ? 'Шаг 2 из 3: оплата' : 'Шаг 3 из 3: доступ',
      isForm: form, busy: busy, busyCls: busy ? 'busy' : '', payLabel: busy ? 'Открываем оплату' : 'Оплатить · [цена]', formTitle: club ? 'Вступить в клуб' : 'Купить курс',
      hasPeriod: club, periods: [['m', 'Месяц'], ['y', 'Год']].map((x) => ({ label: x[1], on: (o.period || 'm') === x[0], cls: (o.period || 'm') === x[0] ? 'on' : '', pick: act('period', x[0]) })),
      email: o.email || '', emailCls: o.err ? 'err' : '', hasErr: !!o.err, err: o.err || '', onEmail: act('email'), pay: act('pay'),
      isStat: !!S, isCode: st === 'code', code: o.code || '', onCode: act('code'), resend: act('resend'),
      isOk: st === 'ok', okTitle: club ? 'Ты в клубе' : 'Курс твой', nextTitle: club ? 'Первые шаги' : 'Дальше', tiles: o.tiles || [],
      startTitle: o.startTitle || '', startGo: act('start'), home: act('home'),
      hasOrder: st !== 'ok' && st !== 'code' && st !== 'dup', gridCls: st === 'ok' || st === 'code' || st === 'dup' ? 'one' : form ? 'two' : 'two st' };
    if (st === 'code' || st === 'ok') r.iOk = true;
    if (S) { r.ring = S[0]; r[S[1]] = true; r.stTitle = S[2]; r.stSub = S[3]; r.hasSub = !!S[3]; r.btn = S[4]; r.hasBtn = !!S[4]; r.btnCls = S[5]; r.go = act(S[6]); r.link = S[7]; r.hasLink = !!S[7]; r.linkGo = act(S[8]); }
    return r;
  }
'''
LOGIC_JS='''
  payOwned(id) { return id === 'club' ? this.member() : this.hasCourse(id); }
  payOpen(id) {
    const p = this.state.pay;
    if (!p || p.id !== id || p.st === 'ok') this.setState({ pay: { id: id, st: this.payOwned(id) ? 'dup' : 'form', period: 'm', email: this.guest() ? (this.state.email || '') : 'student@example.com', err: '', code: '', wasGuest: this.guest() } });
    this.push({ s: 'pay', id: id });
  }
  paySet(x) { this.setState((s) => ({ pay: Object.assign({}, s.pay, x) })); }
  payLater(ms, fn) { clearTimeout(this._pt); this._pt = setTimeout(() => { if (this.state.net === 'err') { this.payLater(1200, fn); return; } fn(); }, ms); }
  payTo(st) {
    this.paySet({ st: st });
    if (st === 'check') this.payLater(2600, () => this.payTo('ok'));
    if (st === 'checkslow') { this.paySet({ st: 'check' }); this.payLater(2600, () => { this.paySet({ st: 'slow' }); this.payLater(7000, () => this.payTo('ok')); }); }
    if (st === 'ok') {
      const p = this.state.pay;
      if (p.wasGuest && !p.verified) { this.paySet({ st: 'code' }); return; }
      const v = this.state.viewer, nv = p.id === 'club' ? (v === 'learner' || v === 'bought' ? 'member' : 'joined') : v === 'joined' ? 'member' : 'bought';
      this.setState({ viewer: nv, lapsed: false, annOff: {}, group: 'out' });
      if (this.top().s !== 'pay') this.toast('Оплата прошла');
    }
  }
  payAct(k, arg) {
    const go = {
      email: (e) => this.paySet({ email: e.target.value, err: '' }),
      period: () => this.paySet({ period: arg }),
      pay: () => {
        const p = this.state.pay, m = (p.email || '').trim();
        if (m.indexOf('@') < 1 || m.indexOf('.') === -1) { this.paySet({ err: 'Проверь почту' }); return; }
        this.paySet({ st: 'opening', email: m }); clearTimeout(this._pt); this._pt = setTimeout(() => { this.paySet({ st: 'wait' }); this.push({ s: 'ext', id: p.id }); }, 800);
      },
      form: () => this.paySet({ st: 'form' }),
      code: (e) => { const d = (e.target.value || '').replace(/\\D/g, '').slice(0, 6); this.paySet({ code: d }); if (d.length === 6) { this.paySet({ verified: true }); setTimeout(() => this.payTo('ok'), 300); } },
      resend: () => this.toast('Новый код отправлен'),
      home: () => { const s = this.state; this.setState({ pay: s.pay && s.pay.st === 'ok' ? null : s.pay, tab: 'home', stacks: Object.assign({}, s.stacks, { [s.tab]: [], home: [] }) }); },
      start: () => { const s = this.state, club = s.pay.id === 'club'; this._restore = 0; this.setState({ pay: null, tab: club ? 'home' : 'courses', stacks: club ? { home: [{ s: 'nav', sec: 'steps' }] } : { courses: [{ s: 'course', id: 'first' }] } }); if (!club) setTimeout(() => this.openLesson(this.prog('first').cur), 0); }
    }[k];
    return go || (() => {});
  }
  payVals(t) {
    const s = this.state, p = s.pay || { id: t.id, st: 'form' };
    const T = (label, icon, go) => ({ label: label, go: go, cls: '', [icon]: true });
    const off = s.net === 'err' && ['wait', 'check', 'slow'].indexOf(p.st) !== -1;
    const tiles = p.st !== 'ok' ? [] : p.id === 'club' ? this.navCard().tiles : [T('Группа', 'iChat', () => this.push({ s: 'tg', id: 'group' })), T('Навигация', 'iPath', () => this.push({ s: 'nav', id: 'first' })), T('Знания', 'iBook', () => this.tabTo('materials'))];
    return this.payView(Object.assign({}, p, { st: off ? 'off' : p.st, act: (k, a) => this.payAct(k, a), tiles: tiles, startTitle: this.D().L[this.prog('first').cur || this.order('first')[0]].title }));
  }
  paySec() {
    const p = this.state.pay; if (!p || ['wait', 'check', 'slow', 'fail', 'exp', 'ok', 'code'].indexOf(p.st) === -1) return null;
    const st = p.st, ok = st === 'ok' || st === 'code', bad = st === 'fail' || st === 'exp';
    return { isPay: true, ok: ok, bad: bad, spin: !ok && !bad, cls: ok ? 'ok' : bad ? 'bad' : '', title: p.id === 'club' ? 'Клуб' : 'Первый выпуск', text: ok ? 'Оплачено' : st === 'fail' ? 'Оплата не прошла' : st === 'exp' ? 'Счёт истёк' : st === 'wait' ? 'Ждём оплату' : 'Проверяем оплату', go: () => this.push({ s: 'pay', id: p.id }) };
  }
  extVals(t) {
    const back = (st) => () => { this.back(); setTimeout(() => this.payTo(st), 0); };
    return { ok: back('check'), slow: back('checkslow'), fail: back('fail'), back: back('wait'), exp: back('exp') };
  }
  landVals(t) { const club = t.id === 'club'; return { title: club ? 'Лендинг клуба' : 'Лендинг курса', btn: club ? 'Вступить' : 'Купить', buy: () => this.payOpen(t.id) }; }
'''
