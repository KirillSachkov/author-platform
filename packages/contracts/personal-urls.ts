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
// Include the first segment of a relative path: src/auth is a directory,
// whereas /auth is a private route. A query alone is also a relative URL.
const address =
  /(?:https?:\/\/|\.{1,2}\/|[/?#]|\b[\w.-]+\/)(?:(?!\]\()[^\s<>"`])+/gi;

// Prose and code name local files such as auth/config.ts:20 or @/auth. Resolved
// against the site root they would look like the private /auth route. A plain
// relative path is a link only as a destination in Markdown or HTML. Escapes,
// queries, fragments and personal offers are still checked everywhere.
function localPath(link: string, before: string) {
  // The match starts at the slash after an alias, a variable or a non-Latin name.
  const path = /[\p{L}\p{N}@~}$]$/u.test(before) ? "@" + link : link;
  if (!/^[^/?#%:\\]+\/(?!.*:\/\/)[^?#%\\]*(?:#L\d+(?:-L?\d+)?)?$/.test(path))
    return false;
  return !/(?:\]\(\s*<?|(?:^|\n)[ \t>*+-]*\[[^\]\n]+\]:[ \t]*<?|\b(?:href|(?:form)?action)\s*=\s*["']?\s*)$/i.test(
    before,
  );
}

// Only ASCII escapes can encode a private route. A literal percent in
// a shell command or ordinary file name is not a malformed URL.
function decodeAscii(path: string) {
  return path.replace(/%([a-f\d]{2})/gi, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}

export function withoutPersonalLinks(text: string) {
  return text.replace(address, (match, offset: number) => {
    let end = match.length;
    let balance = 0;
    for (const char of match) {
      if (char === "(") balance++;
      if (char === ")") balance--;
    }
    while (end) {
      const last = match[end - 1]!;
      if (last === ")" && balance < 0) balance++;
      else if (!/[.,;:!?'»”\]]/.test(last)) break;
      end--;
    }
    const link = match.slice(0, end);
    const suffix = match.slice(end);
    try {
      const url = new URL(link, "https://local.invalid");
      if (
        url.username ||
        url.password ||
        personalOffer.test(decodeAscii(link)) ||
        (personalPath(decodeAscii(url.pathname)) &&
          // A bare /orders in code names no order.
          !/^\/(?:account|auth|orders|checkout)\/?$/.test(link) &&
          !localPath(link, text.slice(Math.max(0, offset - 512), offset)))
      )
        return suffix;
      // Hash-based routes can carry the same private parameters as the query.
      if (/(?:token|secret|key|delivery|signature)=[^=&]/i.test(url.hash))
        return suffix;
      const fragment = new URLSearchParams(
        url.hash
          .slice(1)
          .split(/[?;&]/)
          .filter((part) => part.includes("="))
          .join("&"),
      );
      for (const [key, value] of [...url.searchParams, ...fragment]) {
        // Code such as user?.token, a?key:b, x?.key===y or "?delivery=" + id
        // has no parameter value, so it carries no access.
        if (!value || value.startsWith("=") || key.startsWith(".")) continue;
        // Exact public search fields only. Composite names such as
        // author_token and apiKey still carry credentials.
        if (/^(?:keywords?|authors?)$/i.test(key)) continue;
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
