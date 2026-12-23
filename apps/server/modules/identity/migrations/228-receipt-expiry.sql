-- Every update of the bot removes receipts past their term.
CREATE INDEX telegram_receipt_expiry ON identity.telegram_receipt(received);
