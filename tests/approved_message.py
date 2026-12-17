"""Confirm the exact synthetic version through the same author operation as the cabinet."""

from uuid import uuid4
from cabinet_fixture import expect


def message_command(author, action, code=200, **fields):
    return expect(code, "funnels", dict(action=action, **fields), author)[1]


def broadcast(author, *, operationId, recipients, text, offerId=None):
    target = dict(kind="broadcast", recipients=recipients)
    if offerId:
        target["offerId"] = offerId
    identity = str(uuid4())
    draft = dict(title="Проверка отправки", body=dict(text=text), target=target, sendAt=None)
    saved = message_command(author, "compose", id=identity, expectedRevision=0, draft=draft)
    version = dict(id=identity, expectedRevision=saved["revision"])
    review = message_command(author, "review", **version)
    fields = dict(**version, operationId=operationId, approval=review["approval"], confirmed=True)
    message_command(author, "confirm", **fields)
    return fields


def approved_announcement(author, payload):
    """Review the exact content and destination before enabling Telegram on an announcement."""
    request = dict(payload, action="reviewAnnouncement")
    plan = expect(200, "courses", request, author)[1]
    command = dict(payload, action="announce", approval=plan["approval"], confirmed=True)
    return command
