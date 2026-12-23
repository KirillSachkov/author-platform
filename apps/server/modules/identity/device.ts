// A short name of the browser for the person who confirms its request. It is a hint, not a
// proof: a browser may introduce itself as any other.
const browsers: [RegExp, string][] = [
  [/YaBrowser\//, "Яндекс Браузер"],
  [/Edg(A|iOS)?\//, "Edge"],
  [/OPR\/|OPT\//, "Opera"],
  [/SamsungBrowser\//, "Samsung Internet"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Chrome\/|CriOS\//, "Chrome"],
  [/Version\/[\d.]+ .*Safari\//, "Safari"],
];
const systems: [RegExp, string][] = [
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/Windows/, "Windows"],
  // An iPad asks for desktop pages as a Mac.
  [/Macintosh.*Version\/[\d.]+ .*Safari\//, "Mac или iPad"],
  [/Macintosh/, "Mac"],
  [/CrOS/, "ChromeOS"],
  [/Linux/, "Linux"],
];
const named = (list: [RegExp, string][], agent: string) =>
  list.find(([pattern]) => pattern.test(agent))?.[1];

export function deviceName(agent: string | null) {
  if (!agent) return null;
  const known = agent.slice(0, 512);
  return (
    [named(browsers, known), named(systems, known)]
      .filter((part) => part !== undefined)
      .join(", ") || null
  );
}
