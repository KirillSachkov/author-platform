"""The author makes, copies and disables personal links in the cabinet on the owned light stand.

What a link sells and to whom is in personal-links-stand.py and personal-course-links-stand.py.
Here are the form, its safe repeat and the list."""

from uuid import uuid4

from cabinet_fixture import account, expect, publish_sample_course, publish_test_offer, sql, web
from club_tariff_browser import tariff_browser
from club_terms_fixture import edition
from controlled_evidence import report_passed
from personal_links_fixture import author, authorship, group, path
from support_bank_fixture import attempt, notify

page = "/author/payments?links=1"
submit = "[data-new-link] button.pri"
status = "document.querySelector('[data-new-link] [data-status]').textContent"
checks = []


def links():
    return expect(200, path + "?plans=3", session=author)[1]["links"]


def prepare():
    current = expect(200, "commerce/club-terms", session=author)[1]
    expect(200, "commerce/club-terms", edition(current["edition"] + 1 if current else 1), author)
    setting = expect(200, "commerce/club-enrollment", session=author)[1]
    closed = dict(mode="closed", revision=setting["revision"], window=None)
    expect(200, "commerce/club-enrollment", closed, author)
    course = publish_sample_course(author, "Ритм")
    parts = [
        dict(kind="course", id=course, title="Ритм", days=None),
        dict(kind="community", id=group, title="Практикум", days=30),
    ]
    offer = publish_test_offer(dict(title="Ритм с практикумом", amount=2500000, parts=parts), author)["id"]
    expect(200, "commerce/course-sales", dict(course=course, selling=False), author)
    return parts, offer


def shown(browser, selector):
    return browser("is", "visible", selector) == "true"


def one_lifetime(browser, capture, known):
    """The first link takes a price and a press. The refusal and the lost answer cost no second link."""
    browser("click", f'a[href="{page}"]')
    browser("wait", "[data-new-link]")
    for name in ("payment", "span", "source", "support", "count", "email", "telegram", "until"):
        assert not shown(browser, f'[name="{name}"]'), name
    assert shown(browser, '[data-when="limit=one recipient=any"]'), "The warning comes before the link"
    browser("fill", '[name="price"]', "45000")
    browser("eval", """window.fetch=(real=>async()=>{window.fetch=real;
        return Response.json({error:'club_sales_not_authorized'},{status:422})})(window.fetch)""")
    browser("click", submit)
    browser("wait", "--text", "Оплата клуба не разрешена на сервере")
    capture("links-refusal")
    # The server has made the link, and its answer is lost.
    browser("eval", """window.fetch=(real=>async(...sent)=>{await real(...sent);
        window.fetch=real;throw new TypeError('lost')})(window.fetch)""")
    browser("click", submit)
    browser("wait", "--fn", status + ".includes('второй ссылки не будет')")
    assert len(links()) == known + 1
    browser("eval", f"document.querySelector('{submit}').click();document.querySelector('{submit}').click()")
    browser("wait", ".pl-created")
    assert len(links()) == known + 1
    link = links()[0]
    fields = ("amount", "limit", "recipient", "expiresAt", "note", "state")
    assert [link[name] for name in fields] == [4500000, 1, None, None, None, "open"]
    assert link["product"] == dict(kind="club", months=None, recurring=False)
    assert browser("get", "text", ".pl-address") == link["url"] == web + "/offers/" + link["id"]
    copied(browser, ".pl-created", link["url"])
    capture("links-created")
    checks.append("Ссылка в клуб навсегда создаётся ценой и одним нажатием. Отказ сервера объяснён. После потерянного ответа и двойного нажатия ссылка одна.")
    return link


def copied(browser, card, address):
    browser("eval", "navigator.clipboard.writeText=async text=>{window.copied=text}")
    browser("click", card + " [data-copy]")
    browser("wait", "--fn", f"window.copied === '{address}'")


def subscription(browser):
    browser("select", '[name="months"]', "3")
    browser("select", '[name="payment"]', "auto")
    assert not shown(browser, '[name="regular"]')
    browser("select", '[name="span"]', "first")
    browser("fill", '[name="price"]', "470")
    browser("fill", '[name="regular"]', "650")
    browser("fill", '[name="periods"]', "2")
    browser("select", '[name="limit"]', "several")
    browser("fill", '[name="count"]', "3")
    assert not shown(browser, '[data-when="limit=one recipient=any"]')
    browser("fill", '[name="note"]', "<b>Для друзей</b>")
    known = {link["id"] for link in links()}
    browser("click", submit)
    # The answer about the previous link is still on the page: wait for a new card.
    browser("wait", "--fn", f"document.querySelectorAll('[data-link]').length === {len(known) + 1}")
    link = next(link for link in links() if link["id"] not in known)
    discount = dict(regularAmount=65000, periods=2)
    assert link["product"] == dict(kind="club", months=3, recurring=True, discount=discount)
    assert (link["amount"], link["limit"]) == (47000, 3)
    assert "<b>Для друзей</b>" in browser("get", "text", f'[data-link="{link["id"]}"]')
    return link


def course_set(browser, capture, parts, offer):
    """On a phone: the stopped course with its group, the terms of its offer, one recipient, an end."""
    browser("set", "viewport", "390", "844")
    browser("open", web + page)
    browser("wait", "[data-new-link]")
    browser("check", '[name="product"][value="courses"]')
    assert not shown(browser, '[name="months"]')
    browser("select", '[name="source"]', offer)
    for part in parts:
        assert browser("is", "checked", f'[value="{part["kind"]}:{part["id"]}"]') == "true"
    assert browser("get", "value", f'[name="days-{group}"]') == "30"
    browser("fill", '[name="price"]', "20000")
    browser("fill", '[name="support"]', "4000")
    browser("fill", '[name="base"]', "25000")
    assert "16" in browser("get", "text", "[data-materials]")
    browser("select", '[name="recipient"]', "email")
    browser("fill", '[name="email"]', "reader@example.test")
    browser("select", '[name="expiry"]', "until")
    zone = browser("eval", "Intl.DateTimeFormat().resolvedOptions().timeZone").strip('"')
    assert zone in browser("get", "text", "[data-zone]")
    assert shown(browser, '[name="until"]')
    # Typing into a date field depends on the system: set its value as the picker does.
    browser("eval", """(field=>{field.value='2099-01-05T20:00';
        for(const type of ['input','change'])field.dispatchEvent(new Event(type,{bubbles:true}))
        })(document.querySelector('[name="until"]'))""")
    capture("links-form-phone")
    at = browser("eval", "new Date(2099,0,5,20).toISOString()").strip('"')
    known = {link["id"] for link in links()}
    browser("click", submit)
    browser("wait", ".pl-created")
    capture("links-created-phone")
    link = next(link for link in links() if link["id"] not in known)
    terms = link["product"].pop("terms")
    assert link["product"] == dict(kind="courses", parts=parts)
    amounts = ("baseAmount", "materialsAmount", "supportAmount")
    assert [terms[name] for name in amounts] == [2500000, 1600000, 400000]
    assert (link["amount"], link["recipient"], link["expiresAt"]) == (2000000, dict(email="reader@example.test"), at)
    checks.append("Подписка со скидкой на первые платежи. На телефоне набор с остановленным курсом, условия из предложения, получатель и срок по часам автора.")
    return link


def the_list(browser, capture, sold, open_link):
    """A purchase leads to the person and the order. Disabling asks first."""
    address, buyer = account()
    order = str(uuid4())
    expect(200, "commerce/orders", dict(id=order, offer=sold["id"]), buyer)
    assert notify(attempt(buyer, order, sold["amount"], "test")) == (200, "OK")
    sql("UPDATE commerce_purchases SET revoked_at=now() WHERE order_id=:'id'", id=order)
    browser("open", web + page)
    card = f'[data-link="{sold["id"]}"]'
    text = browser("get", "text", card)
    for expected in ("Использована", "1 из 1", address, "Возврат"):
        assert expected in text, (expected, text)
    assert shown(browser, f'{card} a[href="/author/support/{order}"]')
    browser("click", card + ' a[href^="/author/support/students/"]')
    # The list of links names the buyer too: wait for the page of the person.
    browser("wait", "--fn", "location.pathname.startsWith('/author/support/students/')")
    browser("wait", "--text", address)
    browser("open", web + page)

    card = f'[data-link="{open_link["id"]}"]'
    copied(browser, card, open_link["url"])
    state = lambda: next(link["state"] for link in links() if link["id"] == open_link["id"])
    for answer in ("false", "true"):
        assert state() == "open"
        browser("eval", f"window.confirm=text=>{{window.asked=text;return {answer}}}")
        browser("click", card + " [data-disable]")
        if answer == "false":
            browser("wait", "--fn", "window.asked.startsWith('Отключить ссылку?')")
    # Other links on the page may have been disabled before: wait for the card of this one.
    browser("wait", "--fn", f"document.querySelector('{card}')?.textContent.includes('Отключена')")
    assert state() == "disabled" and browser("get", "count", card + " [data-copy]") == "0"
    browser("eval", f"document.querySelector('{card}').scrollIntoView({{block:'center'}})")
    capture("links-list-phone")
    browser("set", "viewport", "1280", "900")
    capture("links-list")
    checks.append("Покупатель, заказ и возврат видны в списке. Адрес копируется. Отключение спрашивает и без согласия ничего не меняет.")


with authorship():
    parts, offer = prepare()
    with tariff_browser("links-297") as (browser, login, capture, _):
        login(author, "/author/payments")
        browser("set", "viewport", "1280", "900")
        lifetime = one_lifetime(browser, capture, len(links()))
        several = subscription(browser)
        course_set(browser, capture, parts, offer)
        the_list(browser, capture, lifetime, several)

report_passed(297, "personal-links-browser.json", checks, channel="browser")
