---
name: decision-makers-unconfirmed-orchestrator
description: Research decision makers, sync confirmed decision makers and, below three confirmed, unconfirmed profiles to the YTGE Google Sheet, and assign Haseeb a next-day GoHighLevel review task. Use for requests to include unconfirmed profiles or run this review workflow. Ordinary confirmed-only research uses decision-makers-orchestrator.
---

# Decision Makers Unconfirmed Orchestrator

Before a YouTube sync, run `git worktree list` and use the main project checkout for lookup, filtering, sync and verification. Pass the absolute evaluated JSON path if research ran elsewhere. Confirm its orchestrator/google-sheets.mjs contains syncChannelGroup and channelMarker. If unavailable, stop and report the missing sync implementation. Never substitute direct row inserts or website-only writes. Require verified=true for a successful channel write, then look up the channel again and confirm the first ranked profile used the available placeholder ID and the group follows ADD NEW CHANNELS BELOW.

Run in the decision-makers-finder repository. Process targets sequentially. Use the project’s `.agents/skills/decision-makers-orchestrator/SKILL.md` for prerequisites, Steps 0–3 and the Step 4 evaluated JSON format. Reuse its website-first research, ranking, channel lookup and website precedence. When research says to proceed to Step 4, follow the instructions below instead of the base skill's sync and reporting instructions. Never run both sync commands.

## Prepare the review

- For YouTube, check `found` first. Skip missing channels, even with a website. Keep the supplied channel URL in `channelUrl`. Standalone websites use the domain workflow.
- Write `runs/<handle-or-domain>/evaluated_profiles.json` with `confirmed` and `unconfirmed` arrays, using empty arrays when appropriate. Keep only unresolved target designations or missing titles in the second array. Exclude rejected or unrelated people. Use the actual person name and a LinkedIn profile URL or `Not found`. Preserve the original classification and evidence in the JSON and on screen.

## Apply the designation filter before sync and display

This rule overrides the Finder skill's secondary-role fallback and examples, even with fewer than three matches. Use the eight target tiers in `.agents/skills/decision-makers-finder-skill/SKILL.md`. Evaluate the actual current role before shortening it. For multiple roles use the highest-priority evidenced target designation. Normalize equivalent wording to the listed title. For creators and executive producers who do not host, retain the Finder's evidenced independent ownership exception.

### Podcast hosts are Tier 7 decision makers

Apply this override from the first research step through ranking, early stopping, display and sync. Determine whether the target channel runs a podcast from the user, channel metadata or show pages. Save the boolean isPodcastChannel in the evaluated JSON. On podcast channels, count verified current hosts and co-hosts of the target show as Tier 7 Decision Makers, including employed hosts. Use Podcast Host or Podcast Co-Host as relevantTitle and document the connection in linkAnalysis. No ownership evidence or independentPodcastOwner flag is required for hosts. Never invent ownership. Prefer a higher-priority qualifying title when applicable.

Keep a potential target host in unconfirmed until their connection and identity are verified. Exclude guests, former hosts and hosts of unrelated shows. Generic hosts on non-podcast channels do not qualify through this rule. The existing confirmation requirements and sync thresholds still apply.

### Other designation rules

- Disqualify a known off-target designation, even when the company is correct, LinkedIn is missing, or the profile was labeled Decision Maker. Managing Partner, Network Development Manager, COO and Producer alone are outside the list. Never hide a known title behind a missing-title placeholder.
- Keep an unresolved person in **Unconfirmed profiles** only for a target designation or genuinely missing title. Use `Title unavailable` for missing titles. A target title alone does not prove employment. Continue excluding unrelated people.
- After writing the evaluated JSON and before any sync, run the shared filter on that run file. Substitute the actual handle or domain folder.

```powershell
node orchestrator/filter-designations.mjs "runs/<handle-or-domain>/evaluated_profiles.json"
```

Read the filtered file back. Use only its confirmed and unconfirmed arrays for tables, counts and sync. Omit the unconfirmed table when empty. The disqualified array is a local audit record only. Never display those contacts, sync them, or include them in manual review. Stop on filter errors.

## Sync and assign the review

Use the following command once per target, including when only unconfirmed profiles exist.

```powershell
node orchestrator/review.mjs "runs/<handle-or-domain>/evaluated_profiles.json"
```

## Verify and report

The command uses the existing sheet configuration and sync. Group matching channel rows immediately below ADD NEW CHANNELS BELOW. Put the first ranked profile in the unused @shortlisted-channel.com row, retaining its GHL Contact ID, even if the profile already exists separately without an ID. Merge its contact details and remove the redundant row. Protect distinct CRM IDs and occupied contacts. Place remaining ranked profiles below it. Without a placeholder, skip reusing existing rows and append new profiles below the group. Never copy another person's contact details or ID to a new profile. Verify the group after sync. Among new contacts, confirmed Decision Makers come first. Confirmed Relevant contacts stay on screen. Count distinct confirmed Decision Makers only. With fewer than three, also sync the remaining unresolved people using the exact dropdown value `Unconfirmed` in Relevancy. With three or more, sync only confirmed Decision Makers. Leave older rows intact and keep skipped profiles in the research output. Preserve the base channel movement, source ID, duplicate checks and compact formatting.

After verifying the saved profiles, assign one review task per target to Haseeb even when three or more confirmed Decision Makers exclude all unconfirmed profiles. Create tasks only in GoHighLevel Project Management, space **YouTube Channel Outreach**, list **Channels Outreach**, using the project token with project read/write access. New tasks are due in 30 hours. Never fall back to a contact task or another list. Reuse the matching open task and refresh its description when counts change without extending its deadline. Verify the home list and assignee after writing. No contact ID is required. Skip missing targets and empty results. Never upload contacts, create opportunities, change pipeline stages or message anyone.

Use this task description with the full channel link, unique counts synced in this run and correct singular or plural wording.

```text
Confirm the decision makers for the following YouTube channel.

https://www.youtube.com/@Example

1 confirmed profile
2 unconfirmed profiles

After reviewing the channel, sync contacts with crm using the sync-with-crm-ytge-skill
```

Show both ranked tables as applicable, the sheet link, added and updated counts, skipped targets, unconfirmed count, and the returned task status, assignee, ID and due date. Distinguish saved rows from task failures. For an unverified task, check the cause and retry only the task after resolution with `node orchestrator/review.mjs "runs/<handle-or-domain>/evaluated_profiles.json" --task-only`. Stop on an ambiguous assignee or unverified list. If an API fails, explain the blocker and get explicit permission before using a browser for Sheets or GoHighLevel.
