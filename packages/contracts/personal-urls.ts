// Personal sale links have no token parameter. Their UUID is part of the path.
const personalOffer =
  /(?:^|\/)offers\/+[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}/i;
export function personalPath(path: string) {
  return (
    /^\/+(?:account|auth|orders|checkout)(?:\/|$)/i.test(path) ||
    personalOffer.test(path)
  );
}
// Parentheses and apostrophes are valid path characters. Keep them through
// the query check, separating a Markdown label from its destination.
const address = /(?:https?:\/\/|\/|\boffers\/)(?:(?!\]\()[^\s<>"`])+/gi;

export function withoutPersonalLinks(text: string) {
  return text.replace(address, (match) => {
    let end = match.length;
    let balance = 0;
    for (const char of match) {
      if (char === "(") balance++;
      if (char === ")") balance--;
    }
    while (end) {
      const last = match[end - 1]!;
      if (last === ")" && balance < 0) balance++;
      else if (!/[.,;:!'»”\]]/.test(last)) break;
      end--;
    }
    const link = match.slice(0, end);
    const suffix = match.slice(end);
    try {
      const url = new URL(link, "https://local.invalid");
      if (
        url.username ||
        url.password ||
        personalPath(url.pathname) ||
        // Only ASCII escapes can encode an offer path. A literal percent in
        // a shell command or ordinary file name is not a malformed URL.
        personalOffer.test(
          link.replace(/%([a-f\d]{2})/gi, (_, hex: string) =>
            String.fromCharCode(parseInt(hex, 16)),
          ),
        )
      )
        return suffix;
      // Hash-based routes can carry the same private parameters as the query.
      if (/(?:token|secret|key|delivery|signature)=/i.test(url.hash))
        return suffix;
      const fragment = new URLSearchParams(
        url.hash
          .slice(1)
          .split(/[?;&]/)
          .filter((part) => part.includes("="))
          .join("&"),
      );
      for (const key of [...url.searchParams.keys(), ...fragment.keys()]) {
        if (
          /delivery|token|key|signature|secret|credential|session|auth|password|recipient|^sig$|^start$/i.test(
            key,
          )
        )
          return suffix;
      }
      return match;
    } catch {
      // Preserve source comments such as // and //#region. Fail closed
      // for malformed addresses that could still carry credentials.
      return link.startsWith("//") && !/[?@=]/.test(link) ? match : suffix;
    }
  });
}
