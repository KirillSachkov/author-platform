"""Transactional delivery on the isolated bank and controlled Telegram relay."""

from uuid import uuid4

from cabinet_fixture import account, output, sql
from club_card_refusal import notification
from club_renewal_notices import mails
from support_bank_fixture import container


def purchase_recipient(author, checks):
    old, buyer = account()
    updated = "restored-" + uuid4().hex + "@example.test"
    receipt = "fiscal-" + uuid4().hex + "@example.test"
    order, _, _ = notification(author, buyer, "359001", receipt=receipt)
    # Recovery completed while the delivery worker was offline.
    sql(
        """UPDATE identity."user" SET email=:'new',"emailVerified"=true
            WHERE id=(SELECT account_id FROM commerce_orders WHERE id=:'id');
           UPDATE commerce_purchases SET mail_after='epoch' WHERE order_id=:'id'""",
        new=updated,
        id=order,
    )
    output(
        "docker", "exec", container, "node", "--input-type=module", "-e",
        """const {processPurchases}=await import('./dist/apps/server/modules/commerce/index.js');
           await processPurchases()""",
    )
    assert "Покупка доступна" in mails(updated), "Письмо не пришло на актуальный адрес"
    assert "Покупка доступна" not in mails(old) and not mails(receipt)
    assert sql("SELECT receipt_contact FROM commerce_orders WHERE id=:'id'", id=order) == receipt
    checks.append("После восстановления письмо о покупке получил новый подтверждённый адрес. Контакт чека сохранён.")
