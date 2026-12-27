import type { Kinescope } from "@kinescope/player-iframe-api-loader/types/index.js";
let loading: Promise<Kinescope.IframePlayer> | undefined;
const source = "https://player.kinescope.io/latest/iframe.player.js";
let attempt = 0;
function load() {
  return new Promise<Kinescope.IframePlayer>((resolve, reject) => {
    const script = document.createElement("script");
    function finish() {
      clearTimeout(deadline);
      script.remove();
      const api = window.Kinescope?.IframePlayer;
      if (api) resolve(api);
      else reject(new Error("sdk_unavailable"));
    }
    const deadline = setTimeout(finish, 10000);
    // A cached failure or a stalled first request must not block a retry.
    script.src = ++attempt === 1 ? source : source + "?attempt=" + attempt;
    script.onload = script.onerror = finish;
    document.head.append(script);
  });
}
export function sdk() {
  return (loading ??= load()
    .catch(load)
    .catch((error: unknown) => {
      loading = undefined;
      throw error;
    }));
}
