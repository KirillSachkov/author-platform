// The part of tests/interface.browser.mjs that a full run repeats in Chromium on Linux.
// usage: node tests/interface-core.mjs (after npm run build, with BROWSER_TOOLS)
import { run } from "node:test";
import { spec } from "node:test/reporters";
import { fileURLToPath } from "node:url";

const core = [
  // Nothing else checks these eight journeys. They stay here.
  "joining two cabinets shows what they hold first and can be refused",
  "a contact change continues after its answers were lost",
  "Telegram confirms a new address, and a code from the mail unlinks Telegram",
  "a material from the bot reports that it was shown and hands over its text",
  "signing in returns to the same recording of the lesson",
  "a mistyped address is corrected and a new code is asked for again after a lost connection",
  "linking opens the bot at once and finishes after one confirmation there",
  "mobile sign-in retries only cancellation after a lost response",
  // Sign-in
  "desktop entry opens the bot with one press and signs in only on approval",
  "concurrent sign-ins in two tabs cannot overwrite the first session using Web Locks",
  "concurrent sign-ins in two tabs cannot overwrite the first session using the fallback",
  "blocked popup leaves the same login available by link",
  "mobile sign-in launches the app without a blank tab and keeps the web link",
  "Telegram return via visibilitychange recovers from a stalled status check",
  "approval can still be cancelled while another tab is finishing sign-in",
  "a guest enters a marked offer without an address or order and returns after chat approval",
  // Touch, keyboard and focus
  "a finger moves a lesson inside its module, to another one and out of it",
  "a held row shows itself and its new place, and a cancelled touch changes nothing",
  "the page scrolls under a finger beside the handle and at the edge while a row is held",
  "the keyboard and the mouse keep moving rows",
  "a finger moves sections and steps of a navigation; a tap keeps its menu and the keyboard its order",
  "phone destinations stay reachable through the bottom bar, section tabs and profile",
  "the module choice and its lessons are one block for the keyboard and the touch",
  "a card of the CRM opens over its list and returns the focus at 390",
  "a card of the CRM opens over its list and returns the focus at 1440",
  // Player
  "protected lesson catches fatal failure while installing chapters",
  "protected lesson retries a refusal after Play via event",
  "protected lesson retries a refusal after Play via reject",
  "protected lesson reports access failures even when the SDK fails",
  "chromium automatic poster centers Play clear of the title and progress",
  "chromium manual playback after aborted before Play",
  "chromium lesson loads the player compatibility script before creating the frame",
  "chromium manual playback after blocked",
  "chromium manual playback after seek failed",
  "chromium manual playback after paused",
  "protected lesson shows chapters before playback and seeks on the first click",
  "protected lesson offers a retry for an iframe load error after choosing a chapter",
  "protected lesson retries loading without starting playback",
  "chromium protected lesson saves immediate Play before visit is ready, retry=false",
  "chromium protected lesson saves immediate Play before visit is ready, retry=true",
];

const exact = (name) => new RegExp("^" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$");
const passed = new Map(core.map((name) => [name, 0]));
let failed = false;
const tests = run({
  files: [fileURLToPath(new URL("interface.browser.mjs", import.meta.url))],
  testNamePatterns: core.map(exact),
});
tests.on("test:fail", () => (failed = true));
tests.on("test:pass", ({ name, skip, todo }) => {
  if (passed.has(name) && skip === undefined && todo === undefined) passed.set(name, passed.get(name) + 1);
});
tests.on("end", () => {
  // A renamed or removed test is not selected, so nothing else would report it.
  const missing = core.filter((name) => passed.get(name) !== 1);
  if (missing.length) console.error("Не прошли ровно один раз:\n" + missing.map((name) => "  " + name).join("\n"));
  process.exitCode = failed || missing.length ? 1 : 0;
});
tests.compose(spec).pipe(process.stdout);
