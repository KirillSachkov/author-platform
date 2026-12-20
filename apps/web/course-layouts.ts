import { readerPreview } from "./reader-preview.js";

export function layoutChoice(id: string, requested: string | null | undefined) {
  if (!readerPreview) return;
  const variants = ["A", "B", "C"];
  const current = variants.find((v) => v === requested);
  const base = "/courses/" + id + "?published=1";
  const picker =
    '<nav class="chapter-picker" aria-label="Варианты программы">' +
    [...variants, ""]
      .map(
        (v, i) =>
          `<a data-layout-choice="${v}" href="${base}${v ? "&amp;variant=" + v : ""}" ${v === (current ?? "") ? 'aria-current="page"' : ""}>${["A · Сетка", "B · Список", "C · Фокус", "Исходный"][i]}</a>`,
      )
      .join("") +
    "</nav>";
  return { current, picker };
}

const images = [
  '<rect x="61" y="23" width="109" height="74" rx="8"/><rect x="49" y="34" width="109" height="74" rx="8"/><path d="m64 53 4 4 6-7m-10 23 4 4 6-7M84 54h57M84 74h50M84 94h35"/><circle cx="69" cy="94" r="5" fill="#d64a20"/><circle cx="171" cy="86" r="16" fill="#d64a20"/><path stroke="none" d="M167 79v14l11-7z"/>',
  '<rect x="24" y="29" width="119" height="83" rx="9" fill="#393c43"/><path fill="none" d="M24 46h119M36 37h1m7 0h1m7 0h1M37 59l7 5-7 5M37 83h83M37 96h62M143 72h20" /><path stroke="#ec6234" d="M53 68h34"/><rect x="163" y="54" width="48" height="39" rx="10" fill="#393c43"/><path d="M187 54V38m-10 55v12m20-12v12"/><circle cx="187" cy="36" r="5" fill="#dc4a20"/><circle cx="179" cy="73" r="2"/><circle cx="195" cy="73" r="2"/>',
  '<rect x="57" y="22" width="143" height="96" rx="9"/><path fill="none" d="M57 39h143M68 31h1m6 0h1m6 0h1M33 42v60h24"/><circle cx="33" cy="42" r="6"/><circle cx="33" cy="72" r="6"/><circle cx="33" cy="102" r="6" fill="#dc4a20"/><rect x="69" y="50" width="89" height="16" rx="5" fill="#ce471c"/><rect x="69" y="74" width="118" height="15" rx="5"/><path d="M70 101h117" stroke-dasharray="3 5"/>',
  '<path d="M43 40l66 31 66-31m-66 31v31" fill="none"/><rect x="18" y="25" width="58" height="26" rx="7"/><rect x="151" y="25" width="58" height="26" rx="7"/><rect x="82" y="58" width="58" height="26" rx="7" fill="#d3491e"/><rect x="82" y="100" width="58" height="22" rx="7"/>',
  '<path d="M18 61h188M27 93h36m14 0h24m-74 10h14m101-6 15 15"/><circle cx="134" cy="90" r="11"/><circle cx="45" cy="61" r="14"/><circle cx="94" cy="61" r="14"/><circle cx="143" cy="61" r="14"/><path d="m39 61 4 4 8-9m37 5 4 4 8-9m37 5 4 4 8-9"/><rect x="181" y="43" width="33" height="36" rx="6" fill="#cf471f"/>',
  '<path d="M40 104 118 63 187 35m-69 28 69 41" stroke-dasharray="2 5" fill="none"/><circle cx="40" cy="104" r="17"/><circle cx="187" cy="104" r="17"/><rect x="169" y="18" width="35" height="34" rx="5" fill="#d3491e"/><rect x="80" y="40" width="58" height="46" rx="12"/><path d="M109 40V24m0 62v12m-14 0h28"/><circle cx="109" cy="21" r="5" fill="#d3491e"/><circle cx="98" cy="62" r="3" fill="#202226"/><circle cx="120" cy="62" r="3" fill="#202226"/>',
];
export function illustration(n: number, empty: boolean) {
  const i = (n - 1) % images.length;
  const bg = empty
    ? "#ececee"
    : ["#eee8db", "#25272d", "#ffddd2", "#e9e2ff", "#dbefe6", "#dceaff"][i];
  return `<svg aria-hidden="true" class="chapter-art" viewBox="0 0 230 140" style="background:${bg}" fill="white" stroke="${i === 1 ? "white" : "#212327"}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><g opacity="${empty ? 0.4 : 1}">${images[i]}</g></svg>`;
}
