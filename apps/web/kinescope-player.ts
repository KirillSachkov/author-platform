import type { Kinescope } from "@kinescope/player-iframe-api-loader/types/index.js";
let loading: Promise<Kinescope.IframePlayer> | undefined;
export function sdk() {
  return (loading ??= new Promise<Kinescope.IframePlayer>((resolve, reject) => {
    const script = document.createElement("script");
    const deadline = setTimeout(() => reject(new Error("sdk_timeout")), 20000);
    script.src = "https://player.kinescope.io/latest/iframe.player.js";
    script.onload = () => {
      clearTimeout(deadline);
      const api = window.Kinescope?.IframePlayer;
      if (api) resolve(api);
      else reject(new Error("sdk_missing"));
    };
    script.onerror = () => {
      clearTimeout(deadline);
      reject(new Error("sdk_unavailable"));
    };
    document.head.append(script);
  }).catch((error: unknown) => {
    loading = undefined;
    throw error;
  }));
}
