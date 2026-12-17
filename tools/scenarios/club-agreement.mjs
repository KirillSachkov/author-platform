// Only called from the supervised synthetic database after the order is known.
export async function acceptedClub(operation, cookie, order) {
  const view = await operation("commerce/club-presentation", { order }, cookie);
  const { id, digest, edition, amount, document } = await view.json();
  await operation("commerce/club-shown", { id, digest }, cookie);
  return {
    clubAgreement: {
      id,
      digest,
      edition,
      amount,
      action: document.acceptance === "separate" ? "accept" : "pay",
    },
  };
}
