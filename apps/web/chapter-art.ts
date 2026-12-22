// Drawings of the chapters. Colours come from the tile, so one drawing
// works on a light and on a dark ground.
const drawings = [
  {
    tone: "sand",
    art: '<path class="l" d="M44 140 C 92 142, 96 96, 140 98 S 196 124, 214 86 S 246 52, 268 50" stroke-dasharray="2 9"/><circle class="l a" cx="44" cy="140" r="9"/><circle class="l p" cx="140" cy="98" r="10"/><path class="l" d="M135 98 l4 4 l7 -8"/><circle class="l p" cx="214" cy="86" r="10"/><path class="l" d="M268 50 V 18"/><path class="l a" d="M268 18 L 296 26 L 268 34 Z"/><rect class="l p" x="36" y="28" width="72" height="52" rx="8"/><path class="l s" d="M48 44 H 94 M48 56 H 86 M48 68 H 78"/>',
  },
  {
    tone: "ink",
    art: '<rect class="l p" x="34" y="30" width="156" height="114" rx="12"/><path class="l" d="M34 52 H 190"/><circle cx="48" cy="41" r="3" style="fill:var(--art-ink)"/><circle cx="59" cy="41" r="3" style="fill:var(--art-ink)"/><circle cx="70" cy="41" r="3" style="fill:var(--art-ink)"/><path class="l" d="M50 70 l9 7 l-9 7"/><path class="l" style="stroke:var(--art-hot)" d="M68 84 H 116"/><path class="l s" d="M50 102 H 168 M50 116 H 140 M50 130 H 154"/><path class="l" d="M190 88 C 204 88, 206 88, 220 88" stroke-dasharray="1 7"/><rect class="l p" x="220" y="64" width="62" height="50" rx="14"/><circle cx="240" cy="88" r="4.5" style="fill:var(--art-ink)"/><circle cx="262" cy="88" r="4.5" style="fill:var(--art-ink)"/><path class="l" d="M251 64 V 48"/><circle class="l a" cx="251" cy="42" r="6"/><path class="l" d="M236 114 V 130 M266 114 V 130"/><rect class="l p" x="224" y="130" width="24" height="18" rx="5"/><rect class="l a" x="254" y="130" width="24" height="18" rx="5"/>',
  },
  {
    tone: "coral",
    art: '<g transform="translate(0 14)"><path class="l" d="M44 46 V 132"/><circle class="l p" cx="44" cy="46" r="7"/><circle class="l p" cx="44" cy="89" r="7"/><circle class="l a" cx="44" cy="132" r="9"/><path class="l" d="M53 132 H 100" stroke-dasharray="1 6"/></g><g transform="translate(14 12) scale(0.92)"><rect class="l p" x="96" y="22" width="198" height="136" rx="12"/><path class="l" d="M96 44 H 294"/><circle cx="110" cy="33" r="3" style="fill:var(--art-ink)"/><circle cx="121" cy="33" r="3" style="fill:var(--art-ink)"/><circle cx="132" cy="33" r="3" style="fill:var(--art-ink)"/><rect class="l s" x="146" y="28" width="104" height="10" rx="5"/><rect class="l a" x="112" y="56" width="120" height="24" rx="9"/><path class="l" style="stroke:#fff" d="M124 68 H 196 M206 68 H 218"/><rect class="l p" x="112" y="88" width="166" height="24" rx="7"/><path class="l" d="M121 100 l5 5 l9 -10"/><path class="l s" d="M144 100 H 262"/><rect class="l" x="112" y="120" width="166" height="28" rx="7" stroke-dasharray="5 5"/><path class="l" d="M189 134 H 201 M195 128 V 140"/></g>',
  },
  {
    tone: "lavender",
    art: '<rect class="l" x="26" y="26" width="134" height="88" rx="16" stroke-dasharray="7 7"/><rect class="l" x="176" y="38" width="118" height="78" rx="16" stroke-dasharray="7 7"/><rect class="l" x="92" y="128" width="140" height="42" rx="14" stroke-dasharray="7 7"/><rect class="l p" x="42" y="44" width="44" height="24" rx="6"/><rect class="l a" x="98" y="78" width="46" height="24" rx="6"/><path class="l" d="M74 68 L 104 78"/><rect class="l p" x="192" y="56" width="40" height="24" rx="6"/><rect class="l p" x="242" y="84" width="40" height="22" rx="6"/><path class="l" d="M222 80 L 252 84"/><path class="l" d="M160 72 H 176 M140 114 L 150 128"/><rect class="l p" x="108" y="138" width="44" height="22" rx="6"/><rect class="l p" x="172" y="138" width="44" height="22" rx="6"/>',
  },
  {
    tone: "good",
    art: '<path class="l" d="M30 86 H 246"/><g><circle class="l p" cx="62" cy="86" r="18"/><path class="l" d="M55 86 l5 5 l10 -11"/></g><g><circle class="l p" cx="124" cy="86" r="18"/><path class="l" d="M117 86 l5 5 l10 -11"/></g><g><circle class="l p" cx="186" cy="86" r="18"/><path class="l" d="M179 86 l5 5 l10 -11"/></g><rect class="l a" x="244" y="64" width="46" height="44" rx="8"/><path class="l" style="stroke:#fff" d="M244 80 H 290 M267 64 V 80"/><circle class="l" cx="186" cy="138" r="13"/><path class="l" d="M195 147 L 206 158"/><path class="l s" d="M44 128 H 82 M44 140 H 74 M106 128 H 142 M106 140 H 130"/><path class="l s" d="M44 34 H 94 M124 34 H 160"/>',
  },
  {
    tone: "blue",
    art: '<path class="l" d="M128 96 L 74 122 M192 86 L 250 116 M192 60 L 238 46" stroke-dasharray="1 7"/><rect class="l p" x="128" y="42" width="64" height="56" rx="16"/><circle cx="148" cy="70" r="5" style="fill:var(--art-ink)"/><circle cx="172" cy="70" r="5" style="fill:var(--art-ink)"/><path class="l" d="M160 42 V 26"/><circle class="l a" cx="160" cy="20" r="6"/><path class="l" d="M150 98 V 114 M170 98 V 114 M140 114 H 180"/><ellipse class="l p" cx="58" cy="120" rx="22" ry="8"/><path class="l p" d="M36 120 V 150 a22 8 0 0 0 44 0 V 120"/><path class="l" d="M36 134 a22 8 0 0 0 44 0"/><circle class="l p" cx="264" cy="128" r="20"/><path class="l" d="M244 128 H 284 M264 108 C 252 120, 252 136, 264 148 M264 108 C 276 120, 276 136, 264 148"/><rect class="l a" x="232" y="22" width="40" height="48" rx="6"/><path class="l" style="stroke:#fff" d="M242 36 H 262 M242 46 H 262 M242 56 H 254"/>',
  },
  {
    tone: "sand",
    art: '<rect class="l p" x="38" y="36" width="88" height="114" rx="10"/><path class="l" d="M38 74 H 126 M38 112 H 126"/><g><circle cx="56" cy="55" r="4" style="fill:var(--art-hot)"/><path class="l s" d="M70 55 H 110"/></g><g><circle cx="56" cy="93" r="4" style="fill:var(--art-hot)"/><path class="l s" d="M70 93 H 110"/></g><g><circle cx="56" cy="131" r="4" style="fill:var(--art-hot)"/><path class="l s" d="M70 131 H 110"/></g><rect class="l p" x="156" y="32" width="130" height="82" rx="12"/><path class="l" style="stroke:var(--art-hot)" d="M170 96 L 196 78 L 216 88 L 240 58 L 270 66"/><path class="l s" d="M170 104 H 272"/><rect class="l p" x="156" y="128" width="130" height="26" rx="13"/><circle cx="172" cy="141" r="5" style="fill:var(--art-hot)"/><path class="l s" d="M186 141 H 266"/>',
  },
  {
    tone: "lavender",
    art: '<rect class="l p" x="26" y="128" width="268" height="22" rx="11"/><circle class="l" cx="46" cy="139" r="5"/><circle class="l" cx="160" cy="139" r="5"/><circle class="l" cx="274" cy="139" r="5"/><rect class="l p" x="52" y="98" width="32" height="30" rx="5"/><rect class="l a" x="124" y="98" width="32" height="30" rx="5"/><rect class="l p" x="230" y="98" width="32" height="30" rx="5"/><path class="l" d="M140 98 V 126 M124 112 H 156" style="stroke:#fff"/><path class="l" d="M196 16 V 38 L 176 58 L 180 78"/><circle class="l p" cx="196" cy="38" r="6"/><circle class="l p" cx="176" cy="58" r="6"/><path class="l" d="M170 78 H 190 M172 78 V 88 M188 78 V 88"/><circle class="l" cx="262" cy="48" r="18" stroke-dasharray="6 5"/><circle class="l a" cx="262" cy="48" r="7"/><path class="l s" d="M36 40 H 120 M36 54 H 96"/>',
  },
  {
    tone: "good",
    art: '<rect class="l p" x="98" y="22" width="150" height="110" rx="12"/><rect class="l p" x="78" y="36" width="150" height="110" rx="12"/><rect class="l p" x="58" y="50" width="150" height="110" rx="12"/><path class="l" d="M74 78 l6 6 l10 -11"/><path class="l s" d="M100 78 H 186"/><path class="l" d="M74 104 l6 6 l10 -11"/><path class="l s" d="M100 104 H 172"/><circle class="l a" cx="82" cy="134" r="8"/><path class="l s" d="M100 134 H 180"/><circle class="l a" cx="262" cy="118" r="20"/><path class="l" style="stroke:#fff;fill:#fff" d="M256 108 L 272 118 L 256 128 Z"/>',
  },
] as const;
export function chapterArt(number: number, planned: boolean) {
  const { tone, art } = drawings[(number - 1) % drawings.length]!;
  return `<span class="ncc-art ncc-${tone}${planned ? " planned" : ""}"><svg aria-hidden="true" viewBox="0 0 320 180">${art}</svg></span>`;
}
