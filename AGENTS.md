# Author Platform

Configurable creator products in a public monorepo. Read the [product brief](docs/product/brief.md) before shaping the design.

## Language

Write to people in Russian: replies, issues, specs, PRs and reports. Write agent instructions and skills in English.

## Agent skills

Home manages shared copies through `skill-library`. Update Matt Pocock’s skills at [the source](https://github.com/mattpocock/skills) via the library. Keep project policy here. Use the project settings below for tracker and delivery questions. Stop after publishing tickets until assigned implementation.

Use the skills in `.agents/skills`. For design discovery use Wayfinder and grill-with-docs.
`ask` may recommend a skill that is not installed here; name it and offer to add it.
- GitHub Issues and decision maps: docs/agents/issue-tracker.md.
- Implementation ticket labels: docs/agents/triage-labels.md.
- Domain language and decisions: docs/agents/domain.md.
- Delivery and verification: docs/agents/project-settings.md.
- Implementation takes place in a task worktree.
- Choose test seams from docs/agents/testing.md. Agree a new seam when a change lacks coverage.
- Review against CODING_STANDARDS.md.
- Before starting, refreshing or stopping a stand, follow docs/design/local-stand.md. Update the owner verification entry for each delivered feature.

## Reference implementation

For each implementation ticket, check whether `inside-platform` already covers the behaviour or operational workflow. Treat its checkout as read-only. Read its AGENTS.md first, then the relevant contract, implementation and tests. Reuse compatible behaviour and tests where publication rights permit. The accepted Author Platform specification governs differences. Keep this repo independently buildable. In the PR, briefly record what was retained or improved and which check proves the result. Keep private source references, machine paths and operational data out of public artifacts.

## Project rules

Keep open questions distinct from accepted decisions. Implementation requires a subsequent assignment.
Use synthetic people, purchases, lessons and media in public examples, tests and evidence. Keep private content, account records and credentials in their designated stores.

## Task completion

For every assigned change, merge the verified PR head into main as soon as the
[delivery requirements](docs/agents/project-settings.md) pass. This applies to
direct and orchestrated work, including changes to payments and subscriptions.
No separate owner approval or pre-merge acceptance is required. Resolve scope
changes through the [owner gate](docs/agents/owner-gate.md).

For every task, including direct work without an orchestrator, follow the cleanup
steps in [project settings](docs/agents/project-settings.md) before reporting completion.
