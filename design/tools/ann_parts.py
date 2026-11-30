INK='#1d1f1a'; OR='oklch(0.62 0.19 39)'
ART={
'Col': f'<g transform="rotate(16 80 80)"><path d="M46 72v10a34 34 0 0 0 68 0V72" fill="none" stroke="{INK}" stroke-width="3.2" stroke-linecap="round"/><path d="M80 116v30" stroke="{INK}" stroke-width="3.2" stroke-linecap="round"/><rect x="57" y="14" width="46" height="86" rx="23" fill="#fff" stroke="{INK}" stroke-width="3.2"/><path d="M57 60h46" stroke="{INK}" stroke-width="3.2"/><path d="M70 32h20M67 42h26M67 51h26" stroke="{INK}" stroke-width="2.4" stroke-linecap="round"/><circle cx="80" cy="79" r="6.5" fill="{OR}"/></g><path d="M30 36q-12 20 0 42M17 28q-18 28 0 58" fill="none" stroke="{OR}" stroke-width="3.4" stroke-linecap="round"/>',
'Task': f'<g transform="rotate(-7 80 80)"><rect x="34" y="20" width="84" height="112" rx="14" fill="#fff" stroke="{INK}" stroke-width="3.2"/><path d="M50 42h34" stroke="{INK}" stroke-width="3.2" stroke-linecap="round"/><path d="M50 70v12M60 62v28M70 68v16M80 58v36M90 66v20M100 72v8" stroke="{OR}" stroke-width="3.6" stroke-linecap="round"/><path d="M50 112h26" stroke="{INK}" stroke-width="3.2" stroke-linecap="round"/></g><circle cx="118" cy="118" r="23" fill="{INK}"/><path d="M107 119l8 8 14-16" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>',
'Live': f'<path d="M50 50a42 42 0 0 0 0 60M110 50a42 42 0 0 1 0 60M31 31a69 69 0 0 0 0 98M129 31a69 69 0 0 1 0 98" fill="none" stroke="{INK}" stroke-width="3.6" stroke-linecap="round"/><circle cx="80" cy="80" r="25" fill="#fff" stroke="{INK}" stroke-width="3.2"/><circle cx="80" cy="80" r="10" fill="{OR}"/>',
'Les': f'<path d="M58 22l66 20-22 56-58-18z" fill="#fff" stroke="{INK}" stroke-width="3.2" stroke-linejoin="round"/><path d="M74 88L60 146M60 112l-20 34M60 112l26 34" fill="none" stroke="{INK}" stroke-width="3.2" stroke-linecap="round"/><path d="M118 66l26 10M112 88l22 20M128 46l24-2" stroke="{OR}" stroke-width="3.6" stroke-linecap="round"/>',
}
WAVE=f'<path d="M0 78q9-26 18 0t18 0q9-46 18 0t18 0q9-20 18 0t18 0" fill="none" stroke="{INK}" stroke-width="2.6" stroke-linecap="round" opacity=".28"/>'
def art(base, size, fill=False):
    out=''
    for k,g in ART.items():
        out+=f'<sc-if value="{{{{ {base}.is{k} }}}}" hint-placeholder-val="{{{{ false }}}}"><svg viewBox="0 0 160 160" width="{size}" height="{size}" aria-hidden="true">{g}</svg></sc-if>'
    return out
def wide(base):
    out=''
    for k,g in ART.items():
        out+=f'<sc-if value="{{{{ {base}.is{k} }}}}" hint-placeholder-val="{{{{ false }}}}"><svg viewBox="0 0 360 150" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><g transform="translate(8 -6)">{WAVE}</g><g transform="translate(244 -6)">{WAVE}</g><g transform="translate(104 -1)">{g}</g></svg></sc-if>'
    return out
X='<svg class="i" width="{0}" height="{0}" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"></path></svg>'
CH='<svg class="i" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"></path></svg>'
AR='<svg class="i" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"></path></svg>'
def sif(v,inner): return f'<sc-if value="{{{{ {v} }}}}" hint-placeholder-val="{{{{ false }}}}">{inner}</sc-if>'
def close(base='sec.a'): return f'<button class="anx" aria-label="Скрыть объявление" onClick="{{{{ {base}.close }}}}">{X.format(16)}</button>'
HIT='<button class="anhit" aria-label="{{ %s.btn }}" onClick="{{ %s.go }}"></button>'
A='<div class="anA"><span class="anava" aria-hidden="true"><svg class="i" width="20" height="20" viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"></rect><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"></path></svg></span><div class="anbub"><span class="anwho"><b>Автор</b><span>{{ sec.a.when }}</span></span><span class="anmsg">{{ sec.a.msg }}</span><button class="anatt {{ sec.a.bg }}" onClick="{{ sec.a.go }}"><span class="anthumb">'+art('sec.a',44)+'</span><span class="rt"><b>{{ sec.a.att }}</b><span>{{ sec.a.attSub }}</span></span>'+CH+'</button>'+close()+'</div></div>'
B='<div class="anB">'+HIT%('sec.a','sec.a')+'<span class="anBcov {{ sec.a.bg }}">'+wide('sec.a')+'</span><span class="anBrow"><span class="rt"><span class="mono ank">{{ sec.a.kicker }}</span><span class="anBt">{{ sec.a.title }}</span></span><span class="anarr">'+AR+'</span></span>'+close()+'</div>'
C='<div class="anC {{ sec.a.bg }}">'+HIT%('sec.a','sec.a')+'<span class="anCtx"><span class="mono ank">{{ sec.a.kicker }}</span><span class="anCt">{{ sec.a.title }}</span><span class="anpill">{{ sec.a.btn }}'+AR.replace('"20"','"16"')+'</span></span><span class="anCart" aria-hidden="true">'+art('sec.a',160)+'</span>'+close()+'</div>'
D='<div class="anD"><sc-for list="{{ sec.list }}" as="n" hint-placeholder-count="3"><div class="anDc {{ n.bg }}">'+HIT%('n','n')+'<span class="anDart" aria-hidden="true">'+art('n',104)+'</span><span class="mono ank">{{ n.kicker }}</span><span class="anDt">{{ n.title }}</span>'+close('n')+'</div></sc-for></div>'
MARK='<div class="anw">'+sif('sec.vA',A)+sif('sec.vB',B)+sif('sec.vC',C)+sif('sec.vD',D)+'</div>'
CSS='''
/* announcements: 4 variants */
.anw{margin-top:12px;container-type:inline-size}
.app.Ld .anw{max-width:820px}
.anCol{--an:oklch(0.9 0.085 88)}.anTask{--an:oklch(0.89 0.055 150)}.anLive{--an:oklch(0.8 0.115 48)}.anLes{--an:oklch(0.88 0.045 230)}
.anw .mono.ank{font-size:11.5px;font-weight:500}
.anhit{position:absolute;inset:0;border-radius:inherit;z-index:1}
.anx{position:absolute;right:4px;top:4px;width:44px;height:44px;display:grid;place-items:center;z-index:2;color:#1d1f1a}
.anx::before{content:"";position:absolute;inset:7px;border-radius:50%;background:oklch(1 0 0 / .55)}
.anx svg{position:relative}
.anA{display:flex;gap:10px;align-items:flex-end}
.anava{width:38px;height:38px;border-radius:50%;background:oklch(0.8 0.115 48);color:#1d1f1a;font-weight:800;font-size:15px;display:grid;place-items:center;flex:none}
.anbub{position:relative;flex:1;min-width:0;background:var(--card);border:1px solid var(--bd);border-radius:22px 22px 22px 6px;padding:13px 14px 14px;display:flex;flex-direction:column;gap:5px}
.anbub .anx{color:var(--mfg)}.anbub .anx::before{display:none}
.anwho{display:flex;gap:8px;align-items:baseline;font-size:13px;color:var(--mfg);padding-right:34px}
.anwho b{color:var(--acct);font-weight:700;font-size:14px}
.anmsg{font-size:16px;line-height:1.42;letter-spacing:-0.01em}
.anatt{display:flex;align-items:center;gap:12px;margin-top:7px;padding:8px 10px 8px 8px;border-radius:15px;background:var(--an);color:#1d1f1a;text-align:left;width:100%;min-height:60px}
.anthumb{width:44px;height:44px;display:grid;place-items:center;flex:none}
.anatt .rt{flex:1;gap:1px}
.anatt b{font-size:14.5px;font-weight:700;line-height:1.25;letter-spacing:-0.01em}
.anatt .rt span{font-size:12.5px;color:oklch(0.36 0.03 100)}
.anB{position:relative;border-radius:22px;background:var(--card);border:1px solid var(--bd);overflow:hidden}
.anBcov{display:block;height:138px;background:var(--an)}
.anBcov svg{width:100%;height:100%;display:block}
.anBrow{display:flex;align-items:center;gap:14px;padding:13px 14px 14px 16px}
.anBrow .rt{flex:1;gap:3px}
.anB .ank{color:var(--acct)}
.anBt{font-size:18px;font-weight:700;letter-spacing:-0.02em;line-height:1.25}
.anarr{width:42px;height:42px;border-radius:50%;background:var(--ink);color:var(--accd);display:grid;place-items:center;flex:none}
.anC{position:relative;border-radius:22px;background:var(--an);color:#1d1f1a;overflow:hidden;min-height:158px;display:flex}
.anCtx{display:flex;flex-direction:column;align-items:flex-start;gap:5px;padding:16px 0 16px 18px;width:64%;position:relative}
.anCt{font-size:21px;font-weight:800;letter-spacing:-0.03em;line-height:1.16;text-wrap:balance}
.anpill{margin-top:auto;display:inline-flex;align-items:center;gap:7px;min-height:38px;padding:0 14px;border-radius:999px;background:#1d1f1a;color:#fff;font-size:14px;font-weight:600}
.anCart{position:absolute;right:-14px;bottom:-16px;width:150px;height:150px}
.anCart svg{width:100%;height:100%}
.anD{display:flex;gap:10px;overflow-x:auto;scrollbar-width:none;scroll-snap-type:x mandatory;margin:0 -16px;padding:0 16px;scroll-padding:0 16px}
.anD::-webkit-scrollbar{display:none}
.anDc{position:relative;flex:none;width:200px;min-height:190px;border-radius:22px;background:var(--an);color:#1d1f1a;scroll-snap-align:start;padding:14px 14px 15px;display:flex;flex-direction:column;gap:4px;overflow:hidden}
.anDart{display:block;height:92px;margin:-4px 0 4px -4px}
.anDart svg{width:92px;height:92px;display:block}
.anDc .ank{margin-top:auto}
.anDt{font-size:16.5px;font-weight:800;letter-spacing:-0.02em;line-height:1.2;text-wrap:balance}
@container (min-width:560px){
.anB{display:flex;flex-direction:row}
.anBcov{width:46%;height:auto;min-height:150px;flex:none}
.anBrow{flex:1;padding:18px 56px 18px 22px}
.anBt{font-size:21px}
.anC{min-height:176px}.anCtx{padding:22px 0 22px 26px;width:58%}.anCt{font-size:26px}
.anCart{width:200px;height:200px;right:34px;bottom:-34px}
.anD{margin:0;padding:0}.anDc{flex:1;width:auto;min-width:0}
}
'''
ITEMS_JS='''
  annItems() {
    const v = this.state.viewer, off = this.state.annOff;
    const X = {
      mics: { isCol: true, bg: 'anCol', kicker: 'Новая подборка', title: 'Как выбрать микрофон', btn: 'Открыть', when: '28 ноября', msg: 'Собрал всё о микрофонах в одну подборку — по порядку и с комментариями.', att: 'Микрофоны: что выбрать', attSub: 'Подборка', go: () => this.push({ s: 'col', id: 'mics' }) },
      live: { isLive: true, bg: 'anLive', kicker: 'Эфир · 4 декабря', title: 'Разбор выпусков участников', btn: 'К эфиру', when: 'вчера', msg: 'В четверг разбираю ваши выпуски. Вопросы можно задать заранее.', att: 'Разбор выпусков участников', attSub: '4 декабря, 19:00', go: () => this.push({ s: 'lives' }) },
      lesson: { isLes: true, bg: 'anLes', kicker: 'Новый урок', title: 'Свет и кадр', btn: 'Открыть курс', when: '26 ноября', msg: 'В курсе про свет новый урок.', att: 'Свет и кадр', attSub: 'Курс', go: () => this.push({ s: 'course', id: 'light' }) },
      task: { isTask: true, bg: 'anTask', kicker: 'Первый выпуск', title: 'Задание к уроку 8', btn: 'В группу', when: 'вчера', msg: 'Опубликуй выпуск и пришли ссылку в группу — разберём в пятницу.', att: 'Задание к уроку 8', attSub: 'Группа курса', go: () => this.push({ s: 'tg', id: 'group' }) },
      clive: { isLive: true, bg: 'anLive', kicker: 'Эфир · 5 декабря', title: 'Созвон группы курса', btn: 'К эфиру', when: '26 ноября', msg: 'В пятницу созвон: разбираем задания к урокам 7–8.', att: 'Созвон группы курса', attSub: '5 декабря, 18:00', go: () => this.push({ s: 'lives' }) },
    };
    const ids = this.member() ? ['mics', 'live', 'lesson'] : v === 'learner' ? ['task', 'clive'] : [];
    return ids.map((id) => Object.assign({ id: id, close: () => this.setState((s) => ({ annOff: Object.assign({}, s.annOff, { [id]: true }) })) }, X[id]));
  }
  annSec() {
    const st = this.state.annStyle, off = this.state.annOff, all = this.annItems(), list = all.filter((x) => !off[x.id]);
    if (!list.length || (st !== 'D' && off[all[0].id])) return null;
    return { isAnn: true, vA: st === 'A', vB: st === 'B', vC: st === 'C', vD: st === 'D', a: all[0], list: list };
  }
'''
