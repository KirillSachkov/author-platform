// Personal sale links have no token parameter. Their UUID is part of the path.
const personalOffer =
  /(?:^|\/)offers\/+[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}/i;
export function personalPath(path: string) {
  return (
    /^\/+(?:account|auth|orders|checkout)(?:\/|$)/i.test(path) ||
    personalOffer.test(path)
  );
}
export function withoutPersonalLinks(text: string) {
  return text.replace(/(?:https?:\/\/|\/|\boffers\/)[^\s()<>"']+/gi, (link) => {
    try {
      const url = new URL(link, "https://local.invalid");
      if (
        url.username ||
        url.password ||
        personalPath(url.pathname) ||
        personalOffer.test(link.includes("%") ? decodeURIComponent(link) : link)
      )
        return "";
      // Hash-based routes can carry the same private parameters as the query.
      if (/(?:token|secret|key|delivery|signature)=/i.test(url.hash)) return "";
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
          return "";
      }
      return link;
    } catch {
      // Preserve source comments such as // and //#region. Fail closed
      // for malformed addresses that could still carry credentials.
      return link.startsWith("//") && !/[?@=]/.test(link) ? link : "";
    }
  });
}
