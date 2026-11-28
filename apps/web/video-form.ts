export function videoForm(material: string, block: string) {
  return `<section data-video="${block}" data-lesson="${material}"><p aria-live="polite">Запрашиваем состояние записи…</p><label>Исходная запись <input type="file" accept="video/*"></label><button type="button" data-start>Загрузить или продолжить</button> <button type="button" data-pause disabled>Пауза</button> <button type="button" data-check>Сверить с Kinescope</button></section>`;
}
