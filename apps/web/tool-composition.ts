// What one prompt asks for. Runs on the server and, when a part is switched, in
// the browser: it holds no markup and reads no edition.
/** The end of every request: the agent looks first and offers, the person decides. */
export const offer =
  "Посмотри, как у меня всё устроено, и предложи, что взять, что у меня уже есть и что не нужно. До моего согласия ничего не меняй.";
/** The same end for one skill or one program, where there is nothing to choose from. */
export const offerOne =
  "Посмотри, нет ли у меня уже похожего, и предложи, как это встроить. До моего согласия ничего не меняй.";
/** An edition names the file to begin with. Without it the agent finds its way itself. */
export const begin = (manual: string | undefined) =>
  // An archive keeps the files of the edition in this folder.
  manual ? ` Начни с files/${manual}.` : "";
export interface Composition {
  system: string;
  title: string;
  manual?: { componentId: string; path: string } | undefined;
  /** What the system itself always brings. */
  base: string[];
  /** A part with its requirements, those from other parts included. */
  parts: {
    id: string;
    title: string;
    components: string[];
    brings: string[];
  }[];
  /** What can be named on the page. Members come under the name of a pipeline. */
  names: Record<string, { name: string; members?: string[] }>;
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
  return {
    count: parts.length,
    components: parts.length ? [all.system, ...chosen] : [],
    /** Came by a requirement from a part that is switched off. */
    added: added.map((id) => all.names[id]!.name),
    prompt: parts.length
      ? [
          `Изучи архив «${all.title}», который я скачал.${begin(all.manual && delivered.has(all.manual.componentId) ? all.manual.path : undefined)}`,
          ...(off.length
            ? [`Меня интересует: ${parts.map((p) => p.title).join(", ")}.`]
            : []),
          offer,
        ].join("\n")
      : "Ничего не выбрано",
  };
}
