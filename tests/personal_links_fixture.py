"""What the stand tests of personal links share: one author, the buyer's side of the site and the
last step before the bank. Whatever is read for a buyer or a guest is refused the author's note."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import json
from urllib.request import Request, urlopen
from uuid import uuid4

from cabinet_fixture import account, expect, output, sql, web
from stand_lock import hold_lock
from support_bank_fixture import container, setup, wait

setup()
email, author = account()
path = "commerce/personal-links"
group = "00000000-0000-4000-8000-000000000039"
note = "Заметка только для автора"
changed = {"enrollmentChanged": True}


@contextmanager
def authorship():
    role = ["docker", "exec", "-i", container, "node", "dist/apps/server/author.js"]
    output(*role, "grant", data=email)
    try:
        yield
    finally:
        output(*role, "revoke", data=email)


def call(code, route, body=None, session=None):
    result = expect(code, route, body, session)[1]
    assert session == author or note not in json.dumps(result, ensure_ascii=False), route
    return result


def page(route, buyer=None):
    headers = {"Cookie": buyer} if buyer else {}
    with urlopen(Request(web + route, headers=headers), timeout=10) as reply:
        html = reply.read().decode()
        assert buyer == author or note not in html, route
        return reply.url, html


def view(link):
    links = call(200, path, session=author)["links"]
    return next(item for item in links if item["id"] == link["id"])


def disable(link):
    return call(200, path + "/disable", dict(link=link["id"]), author)


def expire(link):
    sql(
        "UPDATE commerce_personal_links SET expires_at=now()-interval '1 second' WHERE offer_id=:'id'",
        id=link["id"],
    )


def offered(offer, buyer=None):
    """What the page of an offer reads."""
    return call(200, f"commerce/offers/{offer}?enrollment=1&plans=2", session=buyer)


def order(buyer, offer, code=200):
    """The number of a new order, or the refusal."""
    key = str(uuid4())
    answer = call(code, "commerce/orders", dict(id=key, offer=offer), buyer)
    return key if code == 200 else answer


def sent(*orders):
    """How many of these orders have gone to the bank."""
    return int(
        sql(
            "SELECT count(external_id) FROM commerce_attempts WHERE order_id=ANY(string_to_array(:'ids',',')::uuid[])",
            ids=",".join(orders),
        )
    )


def stopped():
    """How many requests wait for a lock."""
    return int(sql("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock'"))


def at_once(*payments):
    """All of them have been let through to the last step before any attempt is written."""
    with ThreadPoolExecutor(len(payments)) as pool:
        with hold_lock("LOCK TABLE commerce_attempts IN SHARE MODE"):
            answers = [pool.submit(pay) for pay in payments]
            wait(lambda: stopped() == len(payments))
        return [answer.result() for answer in answers]


def before_bank(pay, change):
    """The answers of both when the change comes after the attempt is admitted and before the bank hears of it."""
    with ThreadPoolExecutor(2) as pool:
        with hold_lock("LOCK TABLE commerce_attempts IN SHARE MODE"):
            paying = pool.submit(pay)
            wait(lambda: stopped() == 1)
            changing = pool.submit(change)
            # Closing a link waits for the attempt, a change of contacts does not.
            wait(lambda: changing.done() or stopped() == 2)
        return paying.result(), changing.result()


def in_server(session, route, body=None, **env):
    """The same application with other settings of the installation."""
    script = """
        import {readFileSync} from "node:fs";
        import {coursesReady} from "./dist/apps/server/modules/catalogue/index.js";
        import {handleCommerce} from "./dist/apps/server/modules/commerce/index.js";
        const {cookie,route,body} = JSON.parse(readFileSync(0,"utf8"));
        const reply = await handleCommerce(new Request("http://localhost/api/v1/commerce/" + route, {
          headers: {cookie, "content-type": "application/json"},
          method: body ? "POST" : "GET", body: body && JSON.stringify(body)}), async () => null, coursesReady);
        console.log(JSON.stringify([reply.status, await reply.json()]));
        process.exit();
    """
    flags = [item for key, value in env.items() for item in ("-e", f"{key}={value}")]
    data = json.dumps(dict(cookie=session, route=route, body=body))
    node = [container, "node", "--input-type=module", "-e", script]
    return json.loads(output("docker", "exec", "-i", *flags, *node, data=data))


def register(srv, **profiles):
    """Agents of the author, each with the grants named for it."""
    # Only the tests of agents need the MCP client.
    from author_tls import setup as client_key

    registry = call(200, "delegation/profiles", session=author)
    for name, grants in profiles.items():
        profile = dict(
            registry["endpoint"],
            accountId=registry["accountId"],
            action="register",
            fingerprint=client_key(srv, registry["endpoint"], name),
            grants=grants,
        )
        call(200, "delegation/profiles", profile, author)
