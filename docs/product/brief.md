# Product design brief

## Agreed scope

One public monorepo owns the author bot, the product website, the server operations and the authoring tools for agents. The owner can use any agent client. Buyers, orders, unpublished or paid content and secrets belong in private runtime storage. A private repository may be added for private files that need Git versioning.

The author bot handles entry links from videos, different free materials, message sequences, branching, subscriptions to communications, broadcasts and purchase attribution. An offer can appear in a bot conversation or on a web page. Future CRM screens can use the same business operations and events.

The author can assemble a standalone resource, a flat course, a course with chapters or modules, or a bundle with a Telegram group or channel. Any selected material can be free. A product can consist solely of access to a community. A buyer can return to published materials and learning progress.

Agents do most authoring work. The owner can edit the same material in the browser. “Add a lesson” creates a draft and returns its preview link. “Add and publish” authorizes publication without a separate visit to the admin interface. The first public release covers the entire journey from a video through the bot and purchase to a lesson.

## Decisions for discovery

- Agree on public naming and a glossary using actual examples of a product, an offer, a material, a programme, an order, a subscription and a grant of access.
- Explore one backend, shared author/learner rendering, versioned drafts and an author MCP. Decide boundaries and ownership, storage and publication semantics, including conflicting updates.
- Compare sign-in on mobile and desktop, returning from Telegram to the web, account linking, identity recovery and a buyer using a different device. Research current official sources and examples of creator services. Evaluate friction and recovery before choosing an approach.
- Distinguish authentication, permission to edit or publish, permission delegated to an agent, product entitlements, and actual membership in a Telegram chat. Define how to test each boundary.
- Compare digital purchases in Telegram and on an independent website. Evaluate recurring billing, cancellations, refunds, duplicate payment notifications, delivery failures and concurrent entitlements. A course and its community can have different durations.
- Plan the first complete customer journey and later launches. For each milestone agree on an observable acceptance scenario, test scope and owner review where needed.

## Examples to check

A free template also appears in a paid course. Two offers share the same lessons but only one includes a month of group access. A buyer with two grounds for admission retains access when one expires. A duplicate payment notification grants one purchase. A delayed notification or a closed checkout can be recovered. A learner keeps progress when a chapter is reorganized. An agent author and a browser author can resolve concurrent edits, and a learner cannot see a draft.
