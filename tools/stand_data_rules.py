"""Decide what a local copy may keep from every table of a source installation.

A pull refuses any table, text, JSON or array column missing here, so a migration
that stores something new fails tests/stand-data.py until it is classified.
"""
# Machine values: identifiers, states and settings. Any address in them stops the pull.
KEEP = "keep"
# Text the author wrote for students. It may hold public addresses, never a student's.
CONTENT = "content"
# Identifiers replaced by the same stand-in everywhere they occur.
EMAIL, TELEGRAM, PAYMENT = "email", "telegram", "payment"
# An account identifier or "bot:<telegram>".
SUBJECT = "subject"
# Content with its audience. A post lists the Telegram numbers of its recipients. News keep a plain digest
# of the readers, and a short list can be guessed back from it.
POST, NEWS = "post", "news"
# The source bot becomes the bot of a local stand, so its audience stays visible.
BOT = "bot"


class Sql(str):
    """A replacement expression over the row."""


# Emptied tables. The listed identifiers are still collected to search the copy for them.
WIPED = {
    "catalogue_library_connections": {},
    "catalogue_library_requests": {},
    "catalogue_library_selections": {},
    "catalogue_library_editions": {},
    "catalogue_library_titles": {},
    "commerce_prodamus_reviews": {},
    "commerce_receipt_documents": {},
    "commerce_receipt_links": {},
    "community_greetings": {"person": TELEGRAM},
    "community_invitations": {"person": TELEGRAM},
    "community_join_requests": {"person": TELEGRAM},
    "community_membership_observations": {},
    "community_received_updates": {},
    "community_source_cursor": {"person": TELEGRAM},
    "delegation_connections": {},
    "delegation_history": {},
    "delegation_profiles": {},
    "funnels.approval": {},
    "funnels.message_dispatch": {},
    "funnels.news_review": {},
    "funnels.operation": {},
    "identity.account": {},
    "identity.account_recovery": {"old_email": EMAIL, "new_email": EMAIL},
    "identity.contact_change": {"old_email": EMAIL, "new_email": EMAIL, "old_telegram": TELEGRAM,
                                "next_telegram": TELEGRAM},
    "identity.contact_notification": {"recipient": EMAIL},
    "identity.mail_delivery": {},
    "identity.mail_window": {},
    "identity.membership_reconciliation": {"previous_telegram": TELEGRAM, "next_telegram": TELEGRAM},
    "identity.session": {},
    "identity.telegram_attempt": {"telegram_id": TELEGRAM},
    "identity.telegram_link": {"telegram_id": TELEGRAM},
    "identity.telegram_receipt": {},
    "identity.verification": {},
    "materials_video_tickets": {},
    "stand.check_report": {},
    "stand.profile_space": {},
    "stand.recovery_mark": {},
    "stand.scenario_run": {},
    "stand.trial_run": {},
    "transfer_history": {},
    "transfer_ledger": {},
    "transfer_roster": {"telegram_id": TELEGRAM},
    "transfer_roster_review": {"telegram_id": TELEGRAM},
    "transfer_roster_joins": {"telegram_id": TELEGRAM},
    "transfer_roster_groups": {},
}

# Rows a worker would still send, and rows that belong to an emptied table.
REMOVED_ROWS = {
    "learning_resource_bookmarks": "substr(resource_id::text,15,1)='8'",
    "commerce_club_notices": "state IN ('sending','waiting') OR retry_at IS NOT NULL OR subject LIKE 'trial:%'",
    "commerce_support_messages": "state='pending'",
    "funnels.delivery": "state IN ('pending','sending') OR operation_id IS NOT NULL",
    "funnels.participation": "operation_id IS NOT NULL",
}

# Fields of a JSON document that hold identifiers of people. A value other than a stand-in stops the pull.
PERSONAL_FIELDS = ("recipient", "recipients", "eligible", "telegramid", "telegram_id", "contactid", "contact_id",
                   "chat", "chat_id", "student", "email", "phone")

# Facts of the journal. An unknown one stops the pull, because it may name a person.
JOURNAL_KEYS = ("account", "amount", "attempt", "channel", "choice", "community", "contact", "course", "currency",
                "delivery", "entryUpdate", "kind", "lesson", "linkSource", "notice", "offer", "operation", "order",
                "payment", "source", "step", "targets", "update", "version", "views")

KEPT = {
    "access_club_periods": {"account_id": KEEP},
    "access_club_selection": {"kind": KEEP},
    "access_course_grants": {"account_id": KEEP},
    "access_material_grants": {"account_id": KEEP},
    "access_publication_deliveries": {"bot": BOT, "recipient": TELEGRAM, "source": KEEP,
                                      "token": Sql("gen_random_uuid()")},
    "access_purchase_rights": {"account_id": KEEP, "kind": KEEP, "migration_title": CONTENT},
    "access_session_materials": {},
    "activity.club_course_start": {"subject": KEEP},
    "activity.contact": {"bot": BOT, "person": TELEGRAM},
    "activity.event": {"cursor": KEEP, "kind": KEEP, "fact_key": KEEP, "objects": KEEP},
    "activity.position": {"last_cursor": KEEP},
    "catalogue_resources": {"draft": CONTENT, "published": CONTENT, "draft_overview": Sql("NULL"),
                            "published_overview": Sql("NULL")},
    "learning_resource_bookmarks": {"account_id": KEEP},
    "catalogue_club_categories": {"category": KEEP},
    "catalogue_club_guides": {"kind": KEEP, "draft": CONTENT, "published": CONTENT, "position": KEEP},
    "catalogue_programmes": {"title": CONTENT, "entries": KEEP, "published": CONTENT, "draft_title": CONTENT,
                             "cover": KEEP, "draft_cover": KEEP},
    "commerce_attempts": {"connection": KEEP, "method": KEEP, "external_id": PAYMENT, "status": KEEP,
                          "binding_customer": Sql("NULL"), "payment_url": Sql("NULL"), "terminal": Sql("CASE WHEN terminal IS NOT NULL THEN 'copy' END"),
                          "discovered": Sql("'{}'"), "receipt_contact": EMAIL},
    "commerce_card_refusals": {"source": KEEP, "author_id": KEEP},
    "commerce_resumptions": {"account_id": KEEP, "snapshot": Sql("'{}'::jsonb")},
    "commerce_club_agreements": {"action": KEEP, "consent": KEEP},
    "commerce_club_consents": {"buyer_paused": Sql("false"), "account_id": KEEP, "terminal": Sql("'copy'"), "state": KEEP,
                               "parent_payment": PAYMENT, "rebill_id": PAYMENT, "mode": KEEP,
                               "card_key": Sql("NULL"), "last_four": Sql("NULL"), "declined_notified": Sql("true")},
    "commerce_club_editions": {"document": CONTENT, "author_id": KEEP},
    "commerce_club_enrollment": {"mode": KEEP, "schedule": KEEP, "author_id": KEEP, "time_zone": KEEP,
                                 "invitation": CONTENT},
    # A copy keeps the text of a plan and never its confirmation: nothing may go out from a stand.
    "commerce_club_messages": {"messages": CONTENT, "review_token": Sql("NULL"), "review_digest": Sql("NULL"),
                               "approved_at": Sql("NULL"), "approved_token": Sql("NULL"), "approved_by": Sql("NULL")},
    "commerce_club_notices": {"message": KEEP, "subject": SUBJECT, "state": KEEP},
    "commerce_club_presentations": {"account_id": KEEP, "snapshot": CONTENT, "refusals": KEEP},
    "commerce_club_reminders": {"sent": Sql("true")},
    "commerce_club_renewals": {"stage": KEEP},
    "commerce_club_sales": {"author_id": KEEP},
    "commerce_club_waitlist": {"account_id": SUBJECT, "source": KEEP, "via": KEEP},
    "commerce_club_waitlist_past": {"subject": SUBJECT, "source": KEEP, "via": KEEP, "reason": KEEP},
    "commerce_club_windows": {"title": CONTENT, "mode": KEEP, "after_mode": KEEP, "author_id": KEEP},
    "commerce_club_welcomes": {"state": Sql("CASE WHEN state='pending' THEN 'skipped' ELSE state END"),
                               "remind_after": Sql("NULL")},
    "commerce_course_sales": {},
    "commerce_grant_batches": {"digest": Sql("'copy'"), "actor": KEEP, "reason": Sql("'Причина скрыта в копии'"),
                               "issued": KEEP},
    "commerce_manual_bases": {"account_id": KEEP, "title": CONTENT, "revoked_by": KEEP},
    "commerce_member_sales": {},
    "commerce_offer_editions": {"terms": CONTENT},
    "commerce_offers": {"title": CONTENT, "currency": KEEP, "parts": CONTENT},
    "commerce_orders": {"account_id": KEEP, "email": EMAIL, "title": CONTENT, "currency": KEEP, "parts": CONTENT,
                        "receipt_contact": EMAIL},
    "commerce_owner_preferences": {},
    "commerce_payment_refs": {"connection": KEEP, "external_id": PAYMENT},
    "commerce_payments": {"connection": KEEP, "external_id": PAYMENT},
    # A note and a recipient may name a person. A copied link stays without both. The terms repeat purchase_terms.
    "commerce_personal_links": {"command": Sql("(command-'note'-'recipient') #- '{product,terms}'"), "title": CONTENT, "currency": KEEP,
                                "parts": CONTENT, "purchase_terms": CONTENT, "recipient_kind": Sql("NULL"),
                                "recipient": Sql("NULL"), "note": Sql("NULL"), "author_id": KEEP},
    "commerce_purchase_acceptances": {"token": Sql("id::text"), "snapshot": CONTENT, "action": KEEP},
    "commerce_purchases": {"mail_state": Sql("CASE WHEN mail_state='sent' THEN mail_state ELSE 'skipped' END"),
                           "mail_after": KEEP},
    "commerce_receipts": {"connection": KEEP, "external_id": PAYMENT, "kind": KEEP, "status": KEEP,
                          "receipt_id": Sql("NULL"), "receipt_url": Sql("NULL")},
    "commerce_refunds": {"connection": KEEP, "external_id": PAYMENT, "status": KEEP},
    "commerce_renewal_notices": {"channel": KEEP, "message": Sql("''"), "outcome": KEEP},
    "commerce_retired_tariffs": {},
    "commerce_support_messages": {"kind": KEEP, "state": KEEP, "account_id": KEEP},
    "commerce_tariff_notices": {},
    "commerce_tariffs": {"command": CONTENT, "author_id": KEEP},
    "funnels.announcement": {"command": NEWS},
    "funnels.app_open": {"bot": BOT, "contact_id": TELEGRAM, "app": KEEP, "source_tag": KEEP},
    "funnels.asset": {"bot": BOT, "data": KEEP},
    "funnels.contact": {"bot": BOT, "id": TELEGRAM},
    "funnels.delivery": {"bot": BOT, "contact_id": TELEGRAM, "step_id": KEEP, "entry_update_id": KEEP, "kind": KEEP,
                         "body": Sql("'{\"text\":\"\"}'"), "state": KEEP, "dispatch_outcome": KEEP,
                         "recipient_account": KEEP, "event_notice": KEEP, "channel_id": KEEP},
    "funnels.draft": {"slug": KEEP, "content": CONTENT},
    "funnels.draft_history": {"slug": KEEP, "content": CONTENT},
    "funnels.event": {"bot": BOT, "update_id": KEEP, "contact_id": TELEGRAM, "action": KEEP, "source_tag": KEEP,
                      "next_step": KEEP},
    "funnels.live_preference": {"account_id": KEEP, "category": KEEP},
    "funnels.live_reminder": {"account_id": KEEP},
    "funnels.live_session": {"title": CONTENT, "link": CONTENT, "materials": KEEP},
    "funnels.message": {"bot": BOT, "draft": POST, "author": KEEP},
    "funnels.news_preference": {"account_id": KEEP},
    "funnels.pinned_announcement": {},
    "funnels.participation": {"bot": BOT, "contact_id": TELEGRAM, "source_tag": KEEP, "content": CONTENT},
    "funnels.profile": {"bot": BOT, "id": TELEGRAM, "first_name": Sql("CASE WHEN first_name IS NOT NULL THEN 'Контакт' END"),
                        "last_name": Sql("NULL"), "username": Sql("NULL")},
    "funnels.source": {"tag": KEEP},
    "funnels.version": {"slug": KEEP, "content": CONTENT},
    "identity.account_merge": {"source_id": KEEP, "destination_id": KEEP},
    "identity.author": {"user_id": KEEP},
    "identity.imported_buyer": {"account_id": KEEP},
    "identity.legacy_demo_author": {"user_id": KEEP},
    "identity.user": {
        "id": KEEP,
        "name": Sql("(SELECT CASE WHEN a.kept THEN name ELSE 'Ученик '||a.number END "
                    "FROM accounts a WHERE a.id=\"user\".id)"),
        "email": EMAIL,
        "emailVerified": KEEP,
        "image": Sql("(SELECT CASE WHEN a.kept THEN image END FROM accounts a WHERE a.id=\"user\".id)")},
    "learning_bookmarks": {"account_id": KEEP},
    "learning_course_completions": {"account_id": KEEP, "materials": KEEP},
    "learning_course_visits": {"account_id": KEEP},
    "learning_lessons": {"account_id": KEEP},
    "learning_positions": {"account_id": KEEP},
    "materials_drafts": {"title": CONTENT, "blocks": CONTENT, "component_links": Sql("'{}'::jsonb")},
    "materials_publications": {"title": CONTENT, "blocks": CONTENT, "component_links": Sql("'{}'::jsonb")},
    "materials_published_videos": {"annotations": CONTENT},
    "materials_video_uploads": {"filename": CONTENT, "bytes": KEEP, "fingerprint": KEEP, "state": KEEP,
                                "endpoint": Sql("NULL"), "embed": KEEP, "embed_privacy_state": KEEP,
                                "embed_privacy_before": KEEP, "annotations": CONTENT},
    "platform_migrations": {"name": KEEP},
    "stand.samples": {"title": CONTENT},
    "transfer_alias": {"slug": KEEP},
    "transfer_roster_state": {"digest": Sql("NULL")},
    # The seed keys the digests of a private export and stays at the source.
    "transfer_state": {"seed": Sql("gen_random_uuid()"), "boundary": Sql("NULL"), "digest": Sql("NULL"),
                       "inventory": Sql("'[]'")},
}
