"""Synthetic editions. The same presentation and acknowledgment calls as checkout."""

from cabinet_fixture import expect


def edition(version=1, **change):
    document = dict(
        edition=version,
        acceptance="separate" if version == 1 else "payment",
        plans=[
            dict(months=m, recurring=r)
            for m in (1, 6, 12, None)
            for r in (False, True)
            if m is not None or not r
        ],
        offer=f"Вымышленная оферта клуба. Редакция {version}. "
        + (
            "Нужны отдельные отметки для условий и автоплатежей."
            if version == 1
            else "При оплате принимаю условия. Договор заключён после подтверждения первого платежа."
        ),
        renewal="Сохранение карты банком и повторные платежи по выбранному графику.",
        composition="Библиотека и практикум",
        limitations="Доступ участника без передачи другому лицу",
        telegram="Для участия в беседе нужен Telegram.",
        seller="Учебный организатор. Реквизиты для проверки.",
        refund="Вернём сумму по условиям этой редакции. Напиши в поддержку.",
        support="club@example.test",
    )
    return {**document, **change}


def show(buyer, *, seen=True, **target):
    view = expect(200, "commerce/club-presentation", target, buyer)[1]
    if seen:
        acknowledge(buyer, view)
    return view


def acknowledge(buyer, view, code=200):
    return expect(code, "commerce/club-shown", {k: view[k] for k in ("id", "digest")}, buyer)[1]


def agreement(view):
    return {k: view[k] for k in ("id", "digest", "edition", "amount")} | {
        "action": "accept"
        if view["document"]["acceptance"] == "separate" or view.get("change")
        else "pay"
    }


def agree(buyer, body):
    view = show(buyer, order=body["order"])
    return dict(body, clubAgreement=agreement(view))


def configure_club(author):
    assert expect(200, "commerce/club-terms", edition(), author)[1] == {"edition": 1}


def agreed_change(buyer, parent, offer, due):
    view = show(buyer, parent=parent, offer=offer, due=due)
    return dict(
        id=parent,
        offer=offer,
        due=due,
        clubAgreement=agreement(view),
        consent=dict(mode="recurring-card", offer=offer, amount=view["amount"], nextDate=due[:10]),
    )
