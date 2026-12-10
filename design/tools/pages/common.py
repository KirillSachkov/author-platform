# Shared building blocks for static adaptive page boards (phone 390 / tablet 768 / desktop 1280).

def svg(inner, w=20, fill=False):
    cls = 'if' if fill else 'i'
    return f'<svg class="{cls}" width="{w}" height="{w}" viewBox="0 0 24 24" aria-hidden="true">{inner}</svg>'

I = {
 'home': '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"></path>',
 'grid': '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"></rect><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"></rect><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"></rect><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"></rect>',
 'book': '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"></path><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"></path>',
 'back': '<path d="M19 12H5M11 18l-6-6 6-6"></path>',
 'close': '<path d="M7 7l10 10M17 7L7 17"></path>',
 'chev': '<path d="M9 6l6 6-6 6"></path>',
 'down': '<path d="M6 9l6 6 6-6"></path>',
 'search': '<circle cx="11" cy="11" r="7"></circle><path d="M20 20l-4-4"></path>',
 'filter': '<path d="M4 6h16M7 12h10M10 18h4"></path>',
 'check': '<path d="M5 12.5l4.5 4.5L19 7.5"></path>',
 'chat': '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z"></path>',
 'lock': '<rect x="5" y="11" width="14" height="10" rx="2"></rect><path d="M8 11V7a4 4 0 0 1 8 0v4"></path>',
 'video': '<rect x="3" y="5" width="18" height="14" rx="3"></rect><path d="M10 9.3v5.4l4.6-2.7z" fill="currentColor"></path>',
 'text': '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"></path><path d="M14 3v5h5M8.5 13h7M8.5 17h5"></path>',
 'clip': '<path d="M20 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.6-8.6a3.4 3.4 0 0 1 4.8 4.8l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9"></path>',
 'stack': '<rect x="4" y="9" width="16" height="11" rx="2"></rect><path d="M6.5 6h11M9 3h6"></path>',
 'live': '<circle cx="12" cy="12" r="2.2" fill="currentColor"></circle><path d="M8 8a5.6 5.6 0 0 0 0 8M16 8a5.6 5.6 0 0 1 0 8M5.2 5.2a9.6 9.6 0 0 0 0 13.6M18.8 5.2a9.6 9.6 0 0 1 0 13.6"></path>',
 'sign': '<path d="M12 3v18M12 5h7l2 2.5-2 2.5h-7M12 12H5l-2 2.5L5 17h7"></path>',
 'crown': '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"></path>',
 'play': '<path d="M8 5.5v13l11-6.5z"></path>',
 'plus': '<path d="M12 5v14M5 12h14"></path>',
 'drag': '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" style="stroke-width: 3"></path>',
 'more': '<path d="M6 12h.01M12 12h.01M18 12h.01" style="stroke-width: 3"></path>',
 'eye': '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"></path><circle cx="12" cy="12" r="2.8"></circle>',
 'edit': '<path d="M4 20h4L19 9l-4-4L4 16z"></path><path d="M13.5 6.5l4 4"></path>',
 'bell': '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"></path><path d="M10 20.5a2 2 0 0 0 4 0"></path>',
 'cal': '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"></rect><path d="M8 3v4M16 3v4M3.5 10h17"></path>',
 'card': '<rect x="2.5" y="5" width="19" height="14" rx="2.5"></rect><path d="M2.5 10h19M6 15h4"></path>',
 'qr': '<rect x="4" y="4" width="6" height="6" rx="1"></rect><rect x="14" y="4" width="6" height="6" rx="1"></rect><rect x="4" y="14" width="6" height="6" rx="1"></rect><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"></path>',
 'users': '<circle cx="9" cy="8" r="3.5"></circle><path d="M2.5 20a6.5 6.5 0 0 1 13 0"></path><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.5a6.5 6.5 0 0 1 3.5 5.5"></path>',
 'chart': '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"></path>',
 'gear': '<circle cx="12" cy="12" r="3"></circle><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"></path>',
 'money': '<rect x="2.5" y="6" width="19" height="12" rx="2.5"></rect><circle cx="12" cy="12" r="2.6"></circle><path d="M6 9.5v5M18 9.5v5"></path>',
 'upload': '<path d="M12 16V4M7 9l5-5 5 5M5 20h14"></path>',
 'image': '<rect x="3" y="4" width="18" height="16" rx="2.5"></rect><circle cx="9" cy="10" r="1.8"></circle><path d="M21 16l-5-5-9 9"></path>',
 'list': '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" ></path>',
 'heading': '<path d="M6 4v16M18 4v16M6 12h12"></path>',
 'tg': '<path d="M21.5 4.2L2.9 11.4c-1.3.5-1.3 1.2-.2 1.6l4.8 1.5 1.8 5.6c.2.6.4.8.9.8.4 0 .6-.2.9-.4l2.3-2.2 4.7 3.5c.9.5 1.5.2 1.7-.8l3.1-14.6c.3-1.3-.5-1.9-1.4-1.6z"></path>',
 'shield': '<path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z"></path><path d="M8.5 12l2.5 2.5 4.5-5"></path>',
 'logout': '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"></path>',
 'ext': '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"></path>',
 'path': '<path d="M4 19h5v-5h5V9h6"></path><circle cx="20" cy="9" r="1.6" fill="currentColor"></circle>',
}
def ic(name, w=20):
    fill = name in ('crown', 'play', 'tg')
    return svg(I[name], w, fill)

COVER = {
 'first': '<svg viewBox="0 0 320 140" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect x="-100" y="-100" width="520" height="340" fill="oklch(0.9 0.045 30)"></rect><rect x="118" y="22" width="44" height="76" rx="22" fill="#fff" stroke="#1d1f1a" stroke-width="2.5"></rect><path d="M106 78a34 34 0 0 0 68 0M140 112v14M120 126h40" fill="none" stroke="#1d1f1a" stroke-width="2.5" stroke-linecap="round"></path><circle cx="244" cy="46" r="8" fill="oklch(0.6 0.18 39)"></circle><path d="M44 106q14-30 28 0t28 0" fill="none" stroke="oklch(0.6 0.18 39)" stroke-width="3" stroke-linecap="round"></path></svg>',
 'sound': '<svg viewBox="0 0 320 140" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect x="-100" y="-100" width="520" height="340" fill="oklch(0.25 0.012 128)"></rect><path d="M88 58v24M106 42v56M124 60v20M196 44v52M214 58v24M232 36v68" stroke="oklch(0.94 0.008 112)" stroke-width="6" stroke-linecap="round"></path><path d="M142 30v80M160 48v44M178 20v100" stroke="oklch(0.66 0.19 39)" stroke-width="6" stroke-linecap="round"></path></svg>',
 'light': '<svg viewBox="0 0 320 140" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect x="-100" y="-100" width="520" height="340" fill="oklch(0.91 0.035 255)"></rect><rect x="70" y="20" width="80" height="100" rx="6" fill="#fff" stroke="#1d1f1a" stroke-width="2.5"></rect><path d="M110 20v100M70 70h80" stroke="#1d1f1a" stroke-width="2.5"></path><rect x="196" y="50" width="64" height="44" rx="8" fill="#fff" stroke="#1d1f1a" stroke-width="2.5"></rect><circle cx="228" cy="72" r="4" fill="oklch(0.6 0.18 39)"></circle></svg>',
 'free': '<svg viewBox="0 0 320 140" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect x="-100" y="-100" width="520" height="340" fill="oklch(0.92 0.04 160)"></rect><rect x="128" y="10" width="64" height="120" rx="12" fill="#fff" stroke="#1d1f1a" stroke-width="2.5"></rect><circle cx="160" cy="76" r="14" fill="oklch(0.6 0.18 39)"></circle></svg>',
 'club': '<svg viewBox="0 0 320 140" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect x="-100" y="-100" width="520" height="340" fill="oklch(0.25 0.012 128)"></rect><path d="M110 92l14-34 18 20 18-30 18 30 18-20 14 34z" fill="oklch(0.8 0.12 82)"></path><rect x="110" y="96" width="100" height="10" rx="3" fill="oklch(0.8 0.12 82)"></rect><circle cx="62" cy="40" r="5" fill="oklch(0.66 0.19 39)"></circle><circle cx="262" cy="104" r="7" fill="none" stroke="oklch(0.94 0.008 112)" stroke-width="2.5"></circle></svg>',
}

CSS = r"""
:root{--bg:oklch(0.965 0.008 112);--card:oklch(0.99 0.004 112);--fg:oklch(0.205 0.014 129);--pri:oklch(0.29 0.018 132);--sec:oklch(0.93 0.012 117);--mut:oklch(0.915 0.01 115);--mfg:oklch(0.47 0.018 128);--acc:oklch(0.66 0.19 39);--acct:oklch(0.53 0.17 39);--accb:oklch(0.56 0.17 39);--accd:oklch(0.76 0.15 45);--bd:oklch(0.86 0.015 118);--ink:oklch(0.25 0.012 128);--inkfg:oklch(0.94 0.008 112);--inkmut:oklch(0.78 0.01 115);--side:oklch(0.27 0.014 128);--gold:oklch(0.8 0.12 82);--goldbg:oklch(0.94 0.05 88);--goldink:oklch(0.46 0.09 75);--ok:oklch(0.42 0.11 150);--okbg:oklch(0.94 0.04 150);--err:oklch(0.5 0.2 27);--errbg:oklch(0.95 0.03 27)}
body{margin:0;font-family:'Manrope',ui-sans-serif,system-ui,sans-serif;color:var(--fg);background:oklch(0.915 0.01 115)}
*{box-sizing:border-box}
p,h1,h2,h3{margin:0}
button{font:inherit;color:inherit;background:none;border:0;padding:0;margin:0;text-align:left;cursor:default}
input,textarea,select{font:inherit;color:inherit}
.i{fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
.if{fill:currentColor;stroke:none;flex:none}
.mono{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:11.5px}
.mut{color:var(--mfg)}
/* board */
.board{padding:40px;display:flex;flex-direction:column;gap:22px}
.bhead{max-width:1400px}
.bk{color:var(--mfg)}
.bt{font-size:34px;font-weight:700;letter-spacing:-0.03em;margin-top:4px}
.bd{font-size:15px;line-height:1.55;color:var(--mfg);margin-top:8px;max-width:1100px}
.notes{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
.note{font-size:13px;background:var(--card);border:1px solid var(--bd);border-radius:999px;padding:5px 12px}
.frames{display:flex;gap:40px;align-items:flex-start}
.fl{font-family:'JetBrains Mono',monospace;font-size:12px;color:var(--mfg);margin-bottom:10px}
.dev{background:oklch(0.22 0.01 128);border-radius:46px;padding:10px;flex:none}
.dev.t{border-radius:30px;padding:12px}
.dev.d{border-radius:14px;padding:8px}
.scr{position:relative;background:var(--bg);overflow:hidden;display:flex}
.dev.p .scr{width:390px;border-radius:36px}
.dev.t .scr{width:768px;border-radius:20px}
.dev.d .scr{width:1280px;border-radius:8px}
.isl{position:absolute;top:11px;left:50%;transform:translateX(-50%);width:122px;height:34px;border-radius:20px;background:#0c0c0b;z-index:5}
.vp{container:pg / inline-size;flex:1;min-width:0;position:relative}
.dev.p .vp{padding-top:54px}
.dev.t .vp{padding-top:24px}
/* chrome */
.nav{position:sticky;bottom:0;height:78px;padding:6px 8px 16px;display:flex;background:var(--card);border-top:1px solid var(--bd);z-index:4}
.tab{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font-size:11.5px;font-weight:600;color:var(--mfg)}
.tp{width:56px;height:28px;border-radius:14px;display:grid;place-items:center}
.tab.on{color:var(--fg)}.tab.on .tp{background:var(--sec);color:var(--acct)}
.rail{width:88px;flex:none;margin:24px 0 12px 12px;border-radius:24px;background:var(--card);border:1px solid var(--bd);color:var(--mfg);display:flex;flex-direction:column;align-items:stretch;gap:4px;padding:10px 8px}
.ri{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-height:64px;font-size:11.5px;font-weight:600;padding:8px 2px;border-radius:17px;text-align:center}
.ri.on{background:var(--ink);color:#fff}.ri.on svg{color:var(--accd)}
.sideb{width:304px;flex:none;margin:24px 0 24px 24px;color:var(--mfg);display:flex;flex-direction:column;gap:2px;padding:14px 12px 10px;position:relative}
.sideb .sthm{position:absolute;right:12px;top:12px;width:44px;height:44px;border-radius:12px;display:grid;place-items:center;color:var(--mfg)}
.sideb .logo{color:var(--fg);padding:8px 12px 16px;font-size:21px;letter-spacing:-0.04em}.sideb .logo span{color:var(--acct)}
.sideb .si{border-radius:14px;padding:0 14px;min-height:46px}
.sideb .si.on{background:var(--ink);color:#fff}.sideb .si.on svg{color:var(--accd)}
.sideb .sprof{color:var(--fg);position:sticky;bottom:10px}.sideb .ssub{color:var(--mfg)}
.sback{display:flex;flex-direction:column;gap:2px;margin-top:10px;padding-top:10px;border-top:1px solid var(--bd)}
.ebar{position:sticky;top:0;z-index:3;display:flex;align-items:center;gap:12px;min-height:60px;padding:8px 24px 8px 22px;background:var(--bg)}
.ebar > .mono{flex:1;min-width:0}
.ebar .seg{padding:3px;flex:none}
.ebar .segb{min-height:34px;padding:0 10px;white-space:nowrap}
.ebk{display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:0 12px;border-radius:12px;font-size:15px;font-weight:600}
.ebar + .pg{padding-top:12px}
.dev.p .ebar{flex-wrap:wrap;padding:6px 16px 6px 4px}
.dev.p .ebar > .btn{order:1;margin-left:auto}
.dev.p .ebar > .seg{order:2;margin-left:12px}
.dev.p .ebar > .mono{order:3;text-align:right}
.dev.d .cbar{border-bottom:0;padding:14px 24px 0 22px}
.dev.d .abar{margin:20px 20px 0 34px;border-radius:16px !important}
.logo{font-weight:800;font-size:19px;color:#fff;padding:0 10px 18px;letter-spacing:-0.02em}
.logo span{color:var(--accd)}
.si{display:flex;align-items:center;gap:12px;min-height:44px;padding:0 12px;border-radius:12px;font-size:15px;font-weight:600}
.si.on{background:oklch(0.34 0.015 128);color:#fff}
.sgrow{flex:1}
.sprof{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:12px;font-size:14px;font-weight:600;color:oklch(0.92 0.008 112)}
.sava{width:34px;height:34px;border-radius:50%;background:var(--pri);display:grid;place-items:center;font-weight:700;color:var(--card);flex:none}
.ssub{display:block;font-size:12px;color:oklch(0.75 0.01 115);font-weight:500}
.cbar{display:flex;align-items:center;gap:4px;min-height:52px;padding:4px 8px;border-bottom:1px solid var(--bd);background:var(--bg);position:sticky;top:0;z-index:3}
.cbar .seg{flex:none;padding:3px}
.dev.p .cbar:has(> .seg + .btn){flex-wrap:wrap}
.dev.p .cbar > .seg:has(+ .btn){order:1;flex:0 0 100%}
.cbar .segb{min-height:34px;padding:0 8px;white-space:nowrap}
.cbar .tt{flex:1;font-size:15px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ib{width:44px;height:44px;border-radius:12px;display:grid;place-items:center;flex:none}
/* page primitives */
.pg{padding:14px 16px 32px}
@container pg (min-width: 600px){.pg{padding:24px 32px 48px}}
@container pg (min-width: 1000px){.pg{padding:30px 24px 64px 34px;max-width:1200px}}
.pg.narrow{max-width:760px;margin:0 auto}
@container pg (min-width: 1000px){.pg.narrow{margin:0}}
.h1{font-size:28px;line-height:1.15;font-weight:700;letter-spacing:-0.03em}
@container pg (min-width: 1000px){.h1{font-size:36px}}
.h2{font-size:18px;line-height:1.3;font-weight:700;letter-spacing:-0.02em}
.lead{font-size:16px;line-height:1.55;color:var(--mfg)}
.sh{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:28px 0 10px}
.link{color:var(--acct);font-size:14px;font-weight:600;display:inline-flex;align-items:center;gap:2px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:50px;padding:0 20px;border-radius:14px;font-weight:700;font-size:15.5px;width:100%;text-align:center}
.btn.acc{background:var(--accb);color:#fff}
.btn.pri{background:var(--pri);color:var(--card)}
.btn.sec{background:var(--sec)}
.btn.line{background:var(--card);border:1px solid var(--bd)}
.btn.gold{background:var(--gold);color:oklch(0.25 0.04 75)}
.btn.sm{min-height:38px;width:auto;padding:0 14px;font-size:14px;border-radius:11px}
.btn.auto{width:auto}
.card{background:var(--card);border:1px solid var(--bd);border-radius:20px;padding:16px}
.ink{background:var(--ink);color:var(--inkfg)}
.ink .mut,.ink .lead{color:var(--inkmut)}
.rows{background:var(--card);border:1px solid var(--bd);border-radius:18px;padding:0 14px}
.row{display:flex;align-items:center;gap:12px;min-height:60px;padding:10px 0;border-top:1px solid var(--bd)}
.rows > .row:first-child{border-top:0}
.rt{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.rtt{font-size:15px;font-weight:600;line-height:1.3}
.rts{font-size:13px;color:var(--mfg);line-height:1.4}
.pl{width:42px;height:42px;border-radius:12px;display:grid;place-items:center;flex:none;background:var(--sec);color:var(--fg)}
.pl.ink{background:var(--ink);color:var(--accd)}
.pl.gold{background:var(--goldbg);color:var(--goldink)}
.pl.tg{background:var(--sec);color:var(--fg)}
.pl.ok{background:var(--okbg);color:var(--ok)}
.badge{display:inline-flex;align-items:center;gap:5px;min-height:26px;padding:0 10px;border-radius:999px;background:var(--sec);font-size:12.5px;font-weight:600;white-space:nowrap}
.badge.gold{background:var(--goldbg);color:var(--goldink)}
.badge.ok{background:var(--okbg);color:var(--ok)}
.badge.draft{background:oklch(0.95 0.04 75);color:oklch(0.45 0.1 70)}
.badge.err{background:var(--errbg);color:var(--err)}
.badge.line{background:transparent;border:1px dashed var(--bd);color:var(--mfg)}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip{min-height:38px;padding:0 14px;border-radius:999px;background:var(--sec);font-size:14px;font-weight:600;display:inline-flex;align-items:center;gap:6px}
.chip.on{background:var(--pri);color:var(--card)}
.cover{display:block;border-radius:20px;overflow:hidden;aspect-ratio:16 / 7}
.cover svg{display:block;width:100%;height:100%}
.facts{display:flex;flex-wrap:wrap;gap:8px 14px;font-size:14px;color:var(--mfg)}
.facts span{display:inline-flex;align-items:center;gap:6px}
.facts svg{color:var(--fg)}
.two{display:grid;grid-template-columns:minmax(0, 1fr);gap:16px}
@container pg (min-width: 1000px){.two{grid-template-columns:minmax(0, 1fr) 380px;gap:48px;align-items:start}.two > .aside{position:sticky;top:24px}}
.g2,.g3,.g4{display:grid;gap:12px;grid-template-columns:minmax(0, 1fr)}
@container pg (min-width: 560px){.g2,.g4{grid-template-columns:repeat(2, minmax(0, 1fr))}.g3{grid-template-columns:repeat(3, minmax(0, 1fr))}}
@container pg (min-width: 1000px){.g4{grid-template-columns:repeat(4, minmax(0, 1fr))}.g2{gap:20px}}
.g4.m2{grid-template-columns:repeat(2, minmax(0, 1fr))}
@container pg (min-width: 1000px){.g4.m2{grid-template-columns:repeat(4, minmax(0, 1fr))}}
.shelfm{display:flex;gap:12px;overflow:hidden;margin:0 -16px;padding:0 16px}
.shelfm > *{flex:0 0 240px}
@container pg (min-width: 560px){.shelfm{display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));margin:0;padding:0;overflow:visible}.shelfm > *{flex:none}}
.only-m{display:block}
.hide-m{display:none}
@container pg (min-width: 600px){.only-m{display:none}.hide-m{display:block}}
.only-d{display:none}
@container pg (min-width: 1000px){.only-d{display:block}.hide-d{display:none}}
.price{font-size:30px;font-weight:800;letter-spacing:-0.03em}
.pricec{display:flex;flex-direction:column;gap:10px}
.ul{display:flex;flex-direction:column;gap:10px;margin:0;padding:0;list-style:none}
.ul li{display:flex;gap:10px;font-size:15px;line-height:1.45}
.ul li svg{color:var(--ok);margin-top:2px}
.faq{border-top:1px solid var(--bd);display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:56px;font-size:15px;font-weight:600}
.faqs{background:var(--card);border:1px solid var(--bd);border-radius:18px;padding:0 16px}
.faqs .faq:first-child{border-top:0}
.sticky{position:sticky;bottom:0;z-index:4;display:flex;align-items:center;gap:12px;padding:10px 16px 22px;background:var(--card);border-top:1px solid var(--bd)}
@container pg (min-width: 1000px){.sticky.m{display:none}}
.mod{border-top:1px solid var(--bd);padding:12px 0}
.mod:first-child{border-top:0}
.modh{display:flex;align-items:center;gap:12px}
.mnum{width:28px;height:28px;border-radius:8px;background:var(--sec);display:grid;place-items:center;font-family:'JetBrains Mono',monospace;font-size:12px;flex:none}
.les{display:flex;align-items:center;gap:10px;font-size:14.5px;padding:7px 0 7px 40px;color:var(--fg)}
.les .mut{margin-left:auto}
.field{display:flex;flex-direction:column;gap:6px}
.flab{font-size:13px;font-weight:600;color:var(--mfg)}
.inp{min-height:48px;border-radius:12px;border:1px solid var(--bd);background:var(--card);padding:0 14px;display:flex;align-items:center;font-size:15px;gap:10px}
.inp.ph{color:var(--mfg)}
.inp.big{min-height:120px;align-items:flex-start;padding-top:12px;line-height:1.5}
.radio{display:flex;align-items:center;gap:12px;min-height:58px;padding:0 14px;border:1px solid var(--bd);border-radius:14px;background:var(--card)}
.radio.on{border:2px solid var(--pri)}
.dot{width:20px;height:20px;border-radius:50%;border:2px solid var(--bd);flex:none}
.radio.on .dot{border:6px solid var(--pri)}
.sw{width:44px;height:26px;border-radius:13px;background:var(--mut);position:relative;flex:none}
.sw::after{content:'';position:absolute;left:3px;top:3px;width:20px;height:20px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.2)}
.sw.on{background:var(--pri)}
.sw.on::after{left:21px}
.seg{display:flex;background:var(--mut);border-radius:14px;padding:4px;gap:4px}
.segb{flex:1;min-height:40px;border-radius:10px;font-size:14px;font-weight:600;color:var(--mfg);display:grid;place-items:center;text-align:center}
.segb.on{background:var(--card);color:var(--fg);box-shadow:0 1px 2px rgba(20,20,10,.1)}
.sum{display:flex;justify-content:space-between;gap:12px;font-size:15px;padding:6px 0}
.sum.tot{font-weight:800;font-size:18px;border-top:1px solid var(--bd);padding-top:12px;margin-top:6px}
.fine{font-size:12.5px;color:var(--mfg);line-height:1.5}
.kpi{display:flex;flex-direction:column;gap:6px}
.kv{font-size:28px;font-weight:800;letter-spacing:-0.03em}
.kd{font-size:13px;color:var(--ok);font-weight:600}
.kd.neg{color:var(--err)}
.tbl{background:var(--card);border:1px solid var(--bd);border-radius:18px;overflow:hidden}
.tr{display:grid;grid-template-columns:minmax(0, 1fr) auto;gap:4px 12px;padding:12px 14px;border-top:1px solid var(--bd);align-items:center;font-size:14px}
.tr:first-child{border-top:0}
.tr.th{display:none}
.tr .c2,.tr .c3,.tr .c4{color:var(--mfg);font-size:13px}
@container pg (min-width: 600px){.tr{grid-template-columns:var(--cols)}.tr.th{display:grid;background:var(--sec);font-size:12.5px;font-weight:700;color:var(--mfg)}.tr .c2,.tr .c3,.tr .c4{font-size:14px;color:var(--fg)}}
.tcell{display:flex;align-items:center;gap:10px;min-width:0}
.thumb{width:56px;height:34px;border-radius:8px;overflow:hidden;flex:none}
.thumb svg{width:100%;height:100%;display:block}
.bars{display:flex;align-items:flex-end;gap:8px;height:150px;padding-top:10px}
.bars span{flex:1;border-radius:6px 6px 2px 2px;background:var(--sec)}
.bars span.hi{background:var(--acc)}
.blbl{display:flex;gap:8px;font-size:11px;color:var(--mfg);font-family:'JetBrains Mono',monospace}
.blbl span{flex:1;text-align:center}
.abar{display:flex;align-items:center;gap:10px;padding:8px 12px;border-radius:14px;background:var(--goldbg);color:var(--goldink);font-size:13.5px;font-weight:600;flex-wrap:wrap}
.abar .sp{flex:1}
.ed{border:1.5px dashed oklch(0.75 0.06 80);border-radius:12px;padding:8px 10px;position:relative}
.edl{position:absolute;top:-10px;left:10px;background:var(--bg);padding:0 6px;font-family:'JetBrains Mono',monospace;font-size:11.5px;color:var(--goldink)}
.erow{display:flex;align-items:center;gap:10px;min-height:52px;padding:6px 0;border-top:1px solid var(--bd)}
.erow:first-child{border-top:0}
.erow .hdl{color:var(--mfg)}
.addb{display:flex;align-items:center;gap:8px;min-height:44px;padding:0 12px;border-radius:12px;border:1.5px dashed var(--bd);color:var(--mfg);font-size:14px;font-weight:600}
.tool{display:flex;gap:4px;flex-wrap:wrap;padding:6px;border-radius:12px;background:var(--sec)}
.tool span{min-width:38px;height:36px;border-radius:9px;display:grid;place-items:center;padding:0 8px;font-size:13px;font-weight:700}
.tool span.on{background:var(--card)}
.drop{border:1.5px dashed var(--bd);border-radius:16px;min-height:150px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;color:var(--mfg);text-align:center;padding:16px;font-size:14px}
.stepn{width:30px;height:30px;border-radius:50%;background:var(--pri);color:var(--card);display:grid;place-items:center;font-family:'JetBrains Mono',monospace;font-size:12px;flex:none}
.okc{width:64px;height:64px;border-radius:50%;background:var(--okbg);color:var(--ok);display:grid;place-items:center}
.tile{display:flex;flex-direction:column;gap:10px;padding:16px;border-radius:20px;background:var(--card);border:1px solid var(--bd)}
.tile .tv{font-size:22px;font-weight:800;letter-spacing:-0.02em}
.ink .tile{background:oklch(0.31 0.013 128);border-color:transparent}
.ccard{display:flex;flex-direction:column;border-radius:20px;overflow:hidden;background:var(--card);border:1px solid var(--bd)}
.ccard .cv{aspect-ratio:16 / 8;display:block}
.ccard .cv svg{width:100%;height:100%;display:block}
.ccard .cb{padding:12px 14px 14px;display:flex;flex-direction:column;gap:4px}
.drawer{border-left:1px solid var(--bd);padding-left:24px}
.av{width:40px;height:40px;border-radius:50%;display:grid;place-items:center;font-weight:700;background:var(--sec);flex:none}
.av.gold{box-shadow:0 0 0 2px var(--gold)}
.pbar{display:block;height:5px;border-radius:5px;background:var(--mut);overflow:hidden}
.pbar > span{display:block;height:100%;background:var(--acc)}
"""

HEAD = '''<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<title>{title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&amp;family=JetBrains+Mono:wght@400;500&amp;display=swap">
<style>{css}</style>
</helmet>
'''
TAIL = '''
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":{w},"height":{h}}}}}'>
class Component extends DCLogic {{
  renderVals() {{ return {{}}; }}
}}
</script>
</body>
</html>
'''

STUDENT_TABS = [('home', 'Главная'), ('grid', 'Курсы'), ('book', 'Знания')]
ADMIN_TABS = [('chart', 'Обзор'), ('grid', 'Контент'), ('users', 'Люди'), ('money', 'Продажи'), ('gear', 'Ещё'), ('back', 'Обучение')]
ADMIN_SIDE = [('chart', 'Обзор'), ('grid', 'Курсы'), ('book', 'Знания'), ('crown', 'Клуб'), ('live', 'Эфиры'), ('users', 'Ученики'), ('money', 'Продажи'), ('gear', 'Настройки')]

def chrome(device, content, kind='student', active=0, bottom=None, nav=True, prof=('Войти', 'почта или Telegram')):
    pair = active
    if isinstance(active, tuple):
        active = active[0]
    if kind == 'student':
        tabs, side = STUDENT_TABS, STUDENT_TABS
    else:
        tabs, side = ADMIN_TABS, ADMIN_SIDE
    if device == 'p':
        nb = ''
        if bottom is not None:
            nb = bottom
        elif nav:
            nb = '<div class="nav">' + ''.join(f'<span class="tab{" on" if i == active else ""}"><span class="tp">{ic(n, 22)}</span>{l}</span>' for i, (n, l) in enumerate(tabs)) + '</div>'
        return f'<div class="dev p"><div class="scr"><div class="isl"></div><div class="vp">{content}{nb}</div></div></div>'
    if device == 't':
        items = ''.join(f'<span class="ri{" on" if i == active else ""}">{ic(n, 22)}{l}</span>' for i, (n, l) in enumerate(tabs))
        rail = f'<div class="rail">{items}</div>'
        bb = bottom if bottom is not None else ''
        return f'<div class="dev t"><div class="scr">{rail}<div class="vp">{content}{bb}</div></div></div>'
    act = active
    if isinstance(pair, tuple):
        act = pair[1]
    elif kind == 'admin':
        act = {0: 0, 1: 1, 2: 5, 3: 6, 4: 7}.get(active, active) if isinstance(active, int) else active
    items = ''.join(f'<span class="si{" on" if i == act else ""}">{ic(n, 22)}{l}</span>' for i, (n, l) in enumerate(side))
    logo = '<div class="logo">sachkov<span>.dev</span></div>' if kind == 'student' else '<div class="logo">sachkov<span>.dev</span> · автор</div>'
    leave = f'<div class="sback"><span class="si">{ic("back", 22)}Обучение</span><span class="si">{ic("users", 22)}Кабинет</span></div>' if kind == 'admin' else ''
    p = f'<div class="sprof"><span class="sava">{prof[0][0]}</span><span><span>{prof[0]}</span><span class="ssub">{prof[1]}</span></span></div>'
    sideb = f'<div class="sideb">{logo}{items}{leave}<div class="sgrow"></div><span class="sthm"><svg class="i" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"></path></svg></span></div>'
    return f'<div class="dev d"><div class="scr">{sideb}<div class="vp">{content}</div></div></div>'

def board(title, kicker, desc, notes, render, kind='student', active=0, phone_bottom=None, nav=True, prof=('Войти', 'почта или Telegram'), tablet_bottom=None):
    """render(device) -> content html"""
    out = ['<div class="board">', f'<div class="bhead"><h1 class="bt">{title}</h1>']
    if False:
        out.append('<div class="notes">' + ''.join(f'<span class="note">{n}</span>' for n in notes) + '</div>')
    out.append('</div><div class="frames">')
    for dev, lbl in (('p', 'Телефон · 390'), ('t', 'Планшет · 768'), ('d', 'Компьютер · 1280')):
        b = phone_bottom if dev == 'p' else (tablet_bottom if dev == 't' else None)
        out.append(f'<div><div class="fl">{lbl}</div>{chrome(dev, render(dev), kind, active, b, nav, prof)}</div>')
    out.append('</div></div>')
    return ''.join(out)

def write(path, title, body, w=2700, h=2000):
    html = HEAD.format(title=title, css=CSS) + body + TAIL.format(w=w, h=h)
    html = html.replace('<div class="board">', f'<div class="board" style="width: {w}px; box-sizing: border-box">', 1)
    open(path, 'w', encoding='utf-8').write(html)
