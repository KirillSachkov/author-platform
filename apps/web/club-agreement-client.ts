import type { ClubAgreement } from "../../packages/contracts/club-agreement.js";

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
  const acknowledge = () => {
    if (
      !el.isConnected ||
      !el.getClientRects().length ||
      document.visibilityState === "hidden"
    )
      return Promise.resolve(false);
    return (recorded ??= fetch("/api/v1/commerce/club-shown", {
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
      }));
  };
  requestAnimationFrame(() => {
    acknowledge().catch(() => {
      recorded = undefined;
    });
  });
  return {
    acceptance,
    consent,
    acknowledge,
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
  "[data-refuse-charges],[data-request-refund]",
)) {
  button.addEventListener("click", () => {
    if (button.disabled) return;
    button.disabled = true;
    const id = button.dataset.refuseCharges;
    const message = button
      .closest("details")!
      .querySelector('[role="status"]')!;
    message.textContent = "Отправляем…";
    fetch(
      "/api/v1/commerce/" + (id ? "subscription/refuse" : "refund-request"),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          id ? { id } : { order: button.dataset.requestRefund },
        ),
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      },
    )
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const reply: unknown = await response.json();
        if (
          !reply ||
          typeof reply !== "object" ||
          (id
            ? !("prohibited" in reply && reply.prohibited === true)
            : !("number" in reply && Number.isSafeInteger(reply.number)))
        )
          throw new Error();
        location.reload();
      })
      .catch(() => {
        message.textContent =
          "Ответ не получен. Обнови страницу и проверь состояние запроса. При необходимости отправь повторно.";
        button.disabled = false;
      });
  });
}
