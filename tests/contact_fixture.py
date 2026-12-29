"""Change the confirmed email of a cabinet through the public steps."""

import re
from uuid import uuid4

from cabinet_fixture import expect, support_message
from support_bank_fixture import wait


def mailed(address, subject):
    def code():
        try:
            return re.search(r"\b\d{6}\b", support_message(address, subject)).group()
        except AssertionError:
            return None

    return wait(code)


def move(buyer, old):
    """The person confirms another email for the same cabinet."""
    new = f"moved-{uuid4().hex}@example.test"
    change = expect(200, "account/contact/begin", dict(kind="email", current="email", email=new), buyer)[1]["id"]
    expect(200, "account/contact/current", dict(id=change, code=mailed(old, "Смена почты")), buyer)
    done = expect(200, "account/contact/next", dict(id=change, code=mailed(new, "Подтверждение новой почты")), buyer)[1]
    assert done["state"] == "done"
    return new
