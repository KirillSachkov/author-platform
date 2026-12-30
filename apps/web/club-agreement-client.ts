import type { ClubAgreement } from "../../packages/contracts/club-agreement.js";

export function whenVisible(link: HTMLElement, acknowledge: () => void) {
  let seen = false;
  let intersecting = false;
  let retry: number | undefined;
  function observe() {
    window.clearTimeout(retry);
    if (seen || !link.isConnected || document.visibilityState !== "visible")
      return;
    // A rendered form can be below the fold, behind a sheet, or in a
    // collapsed section. Check the actual link, including a wrapped line.
    seen =
      link.checkVisibility?.({ opacityProperty: true }) !== false &&
      Array.from(link.getClientRects()).some((box) => {
        const x = box.left + box.width / 2,
          y = box.top + box.height / 2;
        return (
          box.width > 0 &&
          box.height > 0 &&
          link.contains(document.elementFromPoint(x, y))
        );
      });
    if (!seen) {
      // Removing an overlay (including the old page in a view transition)
      // need not change intersection at all. Recheck only while in view.
      if (intersecting) retry = window.setTimeout(observe, 300);
      return;
    }
    observer.disconnect();
    document.removeEventListener("visibilitychange", observe);
    acknowledge();
  }
  const observer = new IntersectionObserver(
    (entries) => {
      intersecting = entries.at(-1)?.isIntersecting === true;
      observe();
    },
    {
      threshold: [0, 0.5, 1],
    },
  );
  observer.observe(link);
  document.addEventListener("visibilitychange", observe);
  return () => {
    observe();
    return seen;
  };
}

// Showing a particular version and accepting it are separate operations.
// A lost acknowledgement can be safely repeated for the same presentation.
export function prepareAgreement(form: HTMLFormElement) {
  const el = form.querySelector<HTMLElement>("[data-club-proof]");
  if (!el?.dataset.clubProof) return;
  const proof = JSON.parse(el.dataset.clubProof) as ClubAgreement;
  const acceptance = el.querySelector<HTMLInputElement>(
    '[name="clubAcceptance"]',
  );
  const consent = el.querySelector<HTMLInputElement>('[name="consent"]');
  let recorded: Promise<boolean> | undefined;
  const link = el.querySelector<HTMLAnchorElement>('a[href$="#offer"]')!;
  const acknowledge = () => {
    recorded ??= fetch("/api/v1/commerce/club-shown", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: proof.id, digest: proof.digest }),
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    })
      .then(
        async (response) =>
          response.ok &&
          ((await response.json()) as { ok?: boolean }).ok === true,
      )
      .catch(() => false)
      .then((ok) => {
        if (!ok) recorded = undefined;
        return ok;
      });
  };
  const visible = form.dataset.preview
    ? () => false
    : whenVisible(link, acknowledge);
  return {
    acceptance,
    consent,
    async displayError() {
      if (!visible()) {
        link.scrollIntoView({ block: "center" });
        link.focus({ preventScroll: true });
        return "Проверь оферту клуба и подтверди действие ещё раз.";
      }
      acknowledge();
      if (!(await recorded))
        return "Не удалось подтвердить показ условий. Обнови страницу.";
      return undefined;
    },
    fields() {
      if (
        (proof.action === "accept" && !acceptance?.checked) ||
        (consent && !consent.checked)
      )
        return;
      return {
        clubAgreement: proof,
        ...(consent
          ? {
              consent: {
                mode: "recurring-card",
                offer: consent.dataset.plan,
                amount: Number(consent.dataset.amount),
                nextDate: consent.dataset.date,
              },
            }
          : {}),
      };
    },
  };
}

for (const button of document.querySelectorAll<HTMLButtonElement>(
  "[data-refuse-charges]",
)) {
  button.addEventListener("click", () => {
    if (button.disabled) return;
    button.disabled = true;
    const id = button.dataset.refuseCharges;
    const message = button
      .closest("[data-refusal]")!
      .querySelector('[role="status"]')!;
    message.textContent = "Отправляем…";
    fetch("/api/v1/commerce/subscription/refuse", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const reply: unknown = await response.json();
        if (
          !reply ||
          typeof reply !== "object" ||
          !("prohibited" in reply && reply.prohibited === true)
        )
          throw new Error();
        if (button.dataset.done) location.assign(button.dataset.done);
        else location.reload();
      })
      .catch(() => {
        message.textContent =
          "Ответ не получен. Обнови страницу и проверь состояние запроса. При необходимости отправь повторно.";
        button.disabled = false;
      });
  });
}
