---
name: decision-makers-unconfirmed-orchestrator
description: Research decision makers, sync confirmed decision makers and unconfirmed profiles to the YTGE Google Sheet, and assign Haseeb a next-day GoHighLevel review task. Use for requests to include unconfirmed profiles or run this review workflow. Ordinary confirmed-only research uses decision-makers-orchestrator.
---

# Decision Makers Unconfirmed Orchestrator

Run in the decision-makers-finder repository. Process targets sequentially. Use the project’s `.agents/skills/decision-makers-orchestrator/SKILL.md` for prerequisites, Steps 0–3 and the Step 4 evaluated JSON format. Reuse its website-first research, ranking, channel lookup and website precedence. When research says to proceed to Step 4, follow the instructions below instead of the base skill's sync and reporting instructions. Never run both sync commands.

## Prepare the review

- For YouTube, check `eligibleSource` first. Skip ineligible channels, even with a website. Keep the supplied channel URL in `channelUrl`. Standalone websites use the domain workflow.
- Write `runs/<handle-or-domain>/evaluated_profiles.json` with `confirmed` and `unconfirmed` arrays, using empty arrays when appropriate. Keep all unresolved profiles in the second array, including relevant ones. Exclude rejected or unrelated people. Use the actual person name and a LinkedIn profile URL or `Not found`. Preserve the original classification and evidence in the JSON and on screen.
- Use the following command once per target, including when only unconfirmed profiles exist.

```powershell
node orchestrator/review.mjs "runs/<handle-or-domain>/evaluated_profiles.json"
```

## Verify and report

The command uses the existing sheet configuration and sync. Confirmed Decision Makers come first. Confirmed Relevant contacts stay on screen. Unresolved people are marked `Unconfirmed` in Relevancy so the ordinary CRM upload skips them. Preserve the base channel movement, source ID, duplicate checks and compact formatting.

After verifying the unconfirmed rows, the command assigns one open review task per target to the active Haseeb in the configured location, due 24 hours from creation. It reuses an existing open task without changing the deadline. The task uses the source GHL contact ID or a unique matching contact ID for a standalone website. Never upload contacts, create opportunities or message anyone. No task is needed when no unconfirmed profiles remain.

Show both ranked tables as applicable, the sheet link, added and updated counts, skipped targets, unconfirmed count, and the returned task status, assignee, ID and due date. Distinguish saved rows from task failures. For an unverified task, check the cause and retry only the task after resolution with `node orchestrator/review.mjs "runs/<handle-or-domain>/evaluated_profiles.json" --task-only`. Stop on an ambiguous assignee or missing contact ID. If an API fails, explain the blocker and get explicit permission before using a browser for Sheets or GoHighLevel.
