// What one prompt installs. Runs on the server and, when a part is switched, in
// the browser: it holds no markup and reads no edition.
const groups = [
  ["pipeline", "пайплайны"],
  ["skill", "скиллы"],
  ["program", "программы"],
  ["file", "файлы"],
] as const;
export interface Composition {
  system: string;
  /** What the system itself always brings. */
  base: string[];
  /** A part with its requirements, those from other parts included. */
  parts: { id: string; components: string[]; brings: string[] }[];
  /** What can be named in a prompt. Members come under the name of a pipeline. */
  names: Record<
    string,
    { kind: (typeof groups)[number][0]; name: string; members?: string[] }
  >;
}
/** The prompt and the exact delivery of the chosen parts, in the browser as on the server. */
export function installChosen(all: Composition, off: string[]) {
  const parts = all.parts.filter((p) => !off.includes(p.id));
  const chosen = new Set(parts.flatMap((p) => p.components));
  const delivered = new Set(
    parts.length ? [...all.base, ...parts.flatMap((p) => p.brings)] : [],
  );
  const members = new Set(
    [...delivered].flatMap((id) => all.names[id]?.members ?? []),
  );
  const added = [...delivered].filter(
    (id) => !chosen.has(id) && !members.has(id) && all.names[id],
  );
  const named = [...chosen, ...added];
  const lists = groups.flatMap(([kind, title]) => {
    const names = named.flatMap((id) => {
      const item = all.names[id];
      return item?.kind === kind ? [item.name] : [];
    });
    return names.length ? [`– ${title}: ${names.join(", ")}`] : [];
  });
  return {
    count: parts.length,
    total: all.parts.length,
    components: parts.length ? [all.system, ...chosen] : [],
    /** Came by a requirement from a part that is switched off. */
    added: added.map((id) => all.names[id]!.name),
    prompt: parts.length
      ? [
          "Поставь из скачанного архива:",
          ...lists,
          "Сначала посмотри, что у меня уже есть, и покажи план. Мои файлы не перезаписывай.",
        ].join("\n")
      : "Ничего не выбрано",
  };
}
