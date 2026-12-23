---
name: decision-makers-orchestrator
description: End-to-end website-first decision-maker research orchestrator. Takes one or more YouTube channel URLs (looking up the channel's Website from the Google Sheet first) or company URLs, browses the official website and sitemap first to find decision makers and LinkedIn URLs, runs targeted Google searches for website-discovered people missing LinkedIn URLs, falls back to the Decision Makers Finder Chrome extension designation search only when fewer than 3 high-priority matches are confirmed, displays the final ranked tables (including Relevant contacts on-screen), and upserts only confirmed Decision Maker contacts under the channel's row in the Google Sheet configured in google-sheet-url.txt via OAuth.
---

# Decision Makers Orchestrator

Automate the complete **website-first** decision-maker research pipeline for a target YouTube channel or company URL (or list of URLs) without interrupting the user's active work, and sync the evaluated results to Google Sheets (do **not** upload to CRM).

## Prerequisites

Before running, the project workspace (`decision-makers-finder`) provides:
- The unpacked Chrome extension loaded in the user's real Chrome browser (reloaded after extension updates).
- `orchestrator/run-search.mjs` — triggers the Chrome extension via a loopback bridge to run Google searches in a minimized real-Chrome window (used for targeted person LinkedIn lookups in Step 2 and full designation searches in Step 3 when needed).
- `orchestrator/google-sheets.mjs` — handles Google OAuth 2.0 authorization and Google Sheets API v4 lookups/syncs.
- `google-sheet-url.txt` — contains the target Google Sheet URL (optional `#gid=<tab-id>` to select a tab).
- `chrome-profile-email.txt` — optional file containing the Google email of the Chrome profile to run searches in (if empty, auto-detects the Chrome profile where the extension is installed or falls back to `Default`).
- `oauth/client_secret.json` and `oauth/token.json` — Google Desktop OAuth credentials and saved refresh token (both gitignored).

## Step 0: Preflight check & Channel Lookup in Google Sheet

1. Check Google Sheets readiness:
   ```powershell
   node orchestrator/google-sheets.mjs status
   ```
   - If `ready` is `true`, proceed.
   - If `oauthClientConfigured` is `true` and `oauthAuthorized` is `false`, ask the user if they want to authorize now or run `node orchestrator/google-sheets.mjs auth`.
   - If `sheetUrlConfigured` is `false` or `oauthClientConfigured` is `false`, inform the user what is missing.
2. **If the user supplied a YouTube channel URL (or `@handle`):**
   Look up the channel's first matching row in the Google Sheet to fetch its `Website` and `Business Name`:
   ```powershell
   node orchestrator/google-sheets.mjs lookup --channel-url "<youtube-channel-url>"
   ```
   - Use the returned `domain` (normalized from the `Website` column) and `businessName` for Steps 1–4, and preserve `channelUrl` for Step 4 sync.
   - Also inspect the returned `upworkJobDesc`, `channelCategory`, and `niche` (when available) to help determine whether the channel is a podcast.
   - If `found` is `false` or `website` is empty (and the user did not supply a website URL directly), stop and tell the user so they can confirm the channel URL or provide the website directly.
3. **If the user supplied a company website URL directly:**
   Normalize it to a clean domain (for example, `https://www.harringtonstarr.com/about` -> `harringtonstarr.com`).

## Step 1: Browse the official company website & sitemap FIRST (First Priority)

Load and follow `decision-makers-finder-skill` (`.agents/skills/decision-makers-finder-skill/SKILL.md`). **Before running any Google search or Chrome extension**, dynamically explore the target company's official website and sitemap (no hardcoded paths):

1. Fetch the homepage, `robots.txt`, and XML sitemap(s) when available; inspect all navigation, footer, and internal links to locate team, leadership, about, staff, or host pages.
2. Fetch every candidate page (including pagination and individual bio pages) and inspect live HTML/DOM anchor and icon links (`<a href="...linkedin.com/in/...">`) to extract each person's **name**, **designation/title**, and **LinkedIn URL**.
3. Classify website-discovered people against the 8-tier priority designation list (Tiers 1–8).
4. **Early stop check:**
   - If **3 to 4** high-priority (Tier 1–8) matches are confirmed **and their LinkedIn URLs are already found on the website**, **stop immediately** — skip Step 2 (Google person lookups) and Step 3 (Decision Makers Finder Chrome extension search) and go straight to **Step 4 (Update Google Sheet)**.
   - Otherwise, proceed to **Step 2**.

## Step 2: Targeted Google search for website-discovered people missing LinkedIn URLs

Run this step **only** when fewer than 3 confirmed Tier 1–8 matches with LinkedIn URLs were found in Step 1 and there are relevant website-discovered people whose LinkedIn URL was **not** linked on the website:

1. Prioritize Tier 1–8 website contacts first (and key operational/podcast roles such as `Producer`, `Show Manager`, or `Host` if fewer than 3 Tier 1–8 candidates exist on the website).
2. Run a targeted real Chrome Google search via `orchestrator/run-search.mjs` with `--raw-queries` to find each person's LinkedIn URL:
   ```powershell
   node orchestrator/run-search.mjs --domain <domain> --channel-url "<youtube-channel-url>" --raw-queries --queries "<Person Name> <Title> linkedin;;<Person Name> <Company Name> linkedin"
   ```
   (Omit `--channel-url` when researching a standalone company website.)
3. Evaluate the returned LinkedIn results against the target company and shortlist verified matches in **Confirmed ranked matches** (place website contacts with no confirmed LinkedIn match in **Unconfirmed profiles** with `LinkedIn URL = Not found`).
4. **Early stop check:**
   - As soon as **3 to 4** high-priority (Tier 1–8) matches are confirmed (combining Step 1 and Step 2), **stop immediately** — do **not** run Step 3 (the Decision Makers Finder Chrome extension designation search) and go straight to **Step 4 (Update Google Sheet)**.
   - Otherwise (if still fewer than 3 confirmed Tier 1–8 matches exist, or no prospects were found on the website), proceed to **Step 3**.

## Step 3: Fallback — Run Decision Makers Finder Chrome extension designation search

Run this step **only** when **fewer than 3** high-priority (Tier 1–8) matches are confirmed after Steps 1 and 2 (including when the website has no team/about page or yields no prospects):

```powershell
node orchestrator/run-search.mjs --domain <domain> --channel-url "<youtube-channel-url>"
```
(Omit `--channel-url` when researching a standalone company website.)

Optional flags when requested by the user:
- `--channel-url "<url>"` or `--channel-handle "<@handle>"` — stores scraped `raw.json` and `raw.csv` files inside `runs/<handle>/` (without the leading `@`, at the project root; falls back to `runs/<domain>/` when omitted).
- `--extra-query "<query>"` (repeatable) or `--extra-queries "<q1>;;<q2>"` — append extra queries to the extension's saved Settings queries for this run only (deduplicated case-insensitively without replacing Settings).
- `--raw-queries` — search Google using the exact `--query` / `--queries` strings without prepending `<domain>` (used in Step 2 for person + title LinkedIn lookups).
- `--query "<query>"` (repeatable) or `--queries "<q1>;;<q2>"` or `--queries-file <path>` — override the extension's saved Settings queries.
- `--linkedin true|false` — override the extension's LinkedIn query toggle.
- `--window-state focused|normal|minimized` — `minimized` (default) runs silently in the background; `normal` keeps the search window visible but unfocused; `focused` keeps the Chrome search window visible and focused (useful during testing).
- `--profile-directory <name>` — target a specific Chrome profile folder (normally auto-detected).
- `--profile-email <email>` — target a Chrome profile by its signed-in email (overrides `chrome-profile-email.txt`).
- `--open-monitor` — also open the extension Log Window.

### Podcast detection rule
Before running Step 3, check `businessName`, `youtubeChannelLink`, `website`, `channelCategory`, `niche`, `upworkJobDesc` (from Step 0 lookup), and the user's prompt:
- If any of these indicate the channel is a **podcast** (e.g., mentions podcast, pod, podcast host, podcast show, or interview show), append `--extra-query "podcast host"` so the extension runs `"podcast host"` in addition to the user's saved Settings queries:
  ```powershell
  node orchestrator/run-search.mjs --domain <domain> --channel-url "<youtube-channel-url>" --extra-query "podcast host"
  ```
- For non-podcast channels/companies, omit `--extra-query "podcast host"` so no extra Google search is run.

### What happens automatically (Steps 2 & 3 Chrome runs)
- Starts a local loopback bridge on `http://127.0.0.1:47832` (with `/next-job` auto-polling by the extension's background service worker and `/dmf-bridge` fallback for interactive terminals), so the user's already-running **real Chrome** session picks up the job automatically within a few seconds.
- Runs all search queries sequentially in a **minimized** Chrome window using the user's real Chrome session so their active work is undisturbed.
- Extracts `profileUrl`, `heading` (`h3.LC20lb`), `title` (`div.YrbPuc`), and `description` (`div.VwiC3b`) for every LinkedIn result.
- **CAPTCHA handling:** If Google shows `/sorry/` or a CAPTCHA challenge, the extension automatically restores and focuses the Chrome search window so the user can solve it, and prints a `[DMF] CAPTCHA / VERIFICATION NEEDED` message. **Never attempt to bypass a CAPTCHA.** Wait for the user to complete verification in Chrome; once solved, the extension re-minimizes the window and finishes the remaining queries.
- Saves the collected `raw.json` and `raw.csv` (or `raw-2.json`/`raw-2.csv` for follow-up runs in the same folder) into `runs/<handle>/` (without `@`, at the project root — or `runs/<domain>/` when no channel handle is given) and prints the full JSON payload to stdout (including `channelFolder`).

### Evaluate extension results (`decision-makers-finder-skill`)
- Merge and deduplicate extension results with any contacts already discovered in Steps 1–2.
- Confirm Tier 1–8 target-company matches from supplied `heading`/`title`/`description` and reject/omit explicit other-company profiles. Stop immediately once **3 to 4** Tier 1–8 matches are confirmed.
- If still fewer than 3 confirmed matches exist, verify remaining unknown supplied profiles individually via Google search using their LinkedIn URL and person name (stopping once 3–4 Tier 1–8 matches are confirmed).
- Always use concise, natural 1–2 word single titles (e.g., `Podcast Host`, `Owner`, `Producer`, `Marketing Director` — never combined/slashed titles) and never put a company website URL in `linkedinUrl` (use a verified `linkedin.com/in/...` URL or `Not found`). Keep **Confirmed ranked matches** sorted strictly by Tiers 1–8 (followed by any verified secondary relevant contacts when fewer than 3 Tier 1–8 matches exist), and place remaining unresolved profiles in **Unconfirmed profiles** using the exact same table columns.

## Step 4: Update Google Sheet (`google-sheets-sync-skill`)

Do **not** push anything to a CRM. Update the configured **Google Sheet** only:

1. Write the evaluated output inside the channel's run folder (`runs/<handle>/evaluated_profiles.json`, or `runs/<domain>/evaluated_profiles.json` for standalone domains) using this JSON schema:
   ```json
   {
     "channelUrl": "https://www.youtube.com/@TargetChannel",
     "company": "Target Company Name",
     "domain": "example.com",
     "confirmed": [
       {
         "rank": 1,
         "tier": 1,
         "person": "Jane Smith",
         "linkedinUrl": "https://www.linkedin.com/in/jane-smith/",
         "relevantTitle": "CMO",
         "relevancy": "Decision Maker",
         "verification": "Confirmed from company website",
         "linkAnalysis": "Listed as CMO on example.com/team with her LinkedIn profile linked directly on her bio card."
       }
     ],
     "unconfirmed": [
       {
         "rank": "—",
         "tier": "—",
         "person": "Alex Reed",
         "linkedinUrl": "https://www.linkedin.com/in/alex-reed/",
         "relevantTitle": "Chief Operating Officer",
         "relevancy": "Decision Maker",
         "verification": "Unconfirmed",
         "linkAnalysis": "Listed on target website as COO; outside the 8-tier priority list."
       }
     ]
   }
   ```
   - Include `channelUrl` whenever a YouTube channel URL is provided so the sync script locates the channel's existing row(s) in `YouTube Channel Link` (otherwise it falls back to matching `Website`).
   - By default, **only `confirmed` contacts with `relevancy: "Decision Maker"` are uploaded to the Google Sheet**. Contacts with `relevancy: "Relevant"` (and `unconfirmed` profiles) are **not** synced to the sheet—display them only in the final output tables so the user can add them manually if desired.
2. Sync the confirmed `Decision Maker` contacts to the Google Sheet configured in `google-sheet-url.txt`:
   ```powershell
   node orchestrator/google-sheets.mjs sync --input runs/<handle>/evaluated_profiles.json
   ```
   - Automatically filters to `Decision Maker` contacts only (skipping `Relevant` contacts), finds all existing rows for the channel, matches existing contacts by `LinkedIn` URL (updating matched rows in place without overwriting emails/phones/channel columns), and inserts new rows directly underneath the channel block for unmatched `Decision Maker` contacts (extracting First/Last Name from the LinkedIn URL slug if a name is unavailable).
   - Populates `First Name`, `Last Name`, `Relevancy` (`Decision Maker`), `Title / Role`, `Business Name`, `YouTube Channel Link`, `Subscribers`, `Website`, `Country`, `LinkedIn`, and `Lead Type` (leaving all other columns blank for now).

## Step 5: Present final output to the user

Return:
1. The exact **Confirmed ranked matches** markdown table (and **Unconfirmed profiles** table when applicable) required by `decision-makers-finder-skill`.
2. A concise **Google Sheet sync summary**:
   - Spreadsheet title and tab name
   - Decision Maker rows added/updated, duplicates skipped, and `Relevant` contacts omitted from the sheet (shown on-screen only)
   - Clickable Google Sheet URL (or exact setup action needed if Sheets OAuth / `google-sheet-url.txt` was not configured yet).

## Batch runs (multiple company URLs)

When the user supplies multiple company URLs, process them **sequentially** (one company at a time so Chrome runs stay isolated and clean), evaluating and appending each company to the Google Sheet before moving to the next.
