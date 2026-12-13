// For new orders and author-facing offer versions. Prior orders retain their terms.
export const sellingOffer = `commerce_selling(commerce_offers.parts) AND NOT EXISTS(
  SELECT FROM commerce_retired_tariffs WHERE offer_id=commerce_offers.id)`;
