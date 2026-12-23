"""Synthetic editions. The same presentation and acknowledgment calls as checkout."""

import json
from pathlib import Path

from cabinet_fixture import api, expect


def edition(version=1, **change):
    document = json.loads(
        (Path(__file__).parents[1] / "tools/scenarios/club-terms.json").read_text()
    )
    if version != 1:
        document.update(
            edition=version,
            acceptance="payment",
            offer=f"Вымышленная оферта клуба. Редакция {version}. "
            "При оплате принимаю условия. Договор заключён после подтверждения первого платежа.",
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


def ensure_club(author):
    """Several tests of one stand may need the same first edition."""
    code, _, result = api("commerce/club-terms", edition(), author)
    assert code == 409 or (code, result) == (200, {"edition": 1}), (code, result)


def agreed_change(buyer, parent, offer, due):
    view = show(buyer, parent=parent, offer=offer, due=due)
    return dict(
        id=parent,
        offer=offer,
        due=due,
        clubAgreement=agreement(view),
        consent=dict(mode="recurring-card", offer=offer, amount=view["amount"], nextDate=due[:10]),
    )
