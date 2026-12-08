---
name: decision-makers-orchestrator
description: End-to-end decision-maker research orchestrator. Takes one or more YouTube channel URLs (looking up the channel's Website from the Google Sheet first) or company URLs, runs Google LinkedIn searches in the user's real Chrome browser in the background (auto-focusing Chrome only if Google CAPTCHA appears), evaluates and ranks profiles using decision-makers-finder-skill, displays the final ranked tables (including Relevant contacts on-screen), and upserts only confirmed Decision Maker contacts under the channel's row in the Google Sheet configured in google-sheet-url.txt via OAuth.
---

# Decision Makers Orchestrator

Automate the complete decision-maker research pipeline for a target company URL (or list of company URLs) without interrupting the user's active work, and sync the evaluated results to Google Sheets (do **not** upload to CRM).

## Prerequisites

Before running, the project workspace (`decision-makers-finder`) provides:
- The unpacked Chrome extension loaded in the user's real Chrome browser (reloaded after extension updates).
- `orchestrator/run-search.mjs` — triggers the Chrome extension via a loopback bridge to run Google searches in a minimized real-Chrome window.
- `orchestrator/google-sheets.mjs` — handles Google OAuth 2.0 authorization and Google Sheets API v4 appends.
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
   - Use the returned `domain` (normalized from the `Website` column) and `businessName` for Steps 1–3, and preserve `channelUrl` for Step 3 sync.
   - Also inspect the returned `upworkJobDesc`, `channelCategory`, and `niche` (when available) to help determine whether the channel is a podcast before running Step 1.
   - If `found` is `false` or `website` is empty, stop and tell the user so they can confirm the channel URL or provide the website directly.
3. **If the user supplied a company website URL directly:**
   Normalize it to a clean domain (for example, `https://www.harringtonstarr.com/about` -> `harringtonstarr.com`).

## Step 1: Run background Google search in real Chrome

Execute the local Chrome runner bridge for the normalized domain:

```powershell
node orchestrator/run-search.mjs --domain <domain> --channel-url "<youtube-channel-url>"
```
(Omit `--channel-url` when researching a standalone company website.)

Optional flags when requested by the user:
- `--channel-url "<url>"` or `--channel-handle "<@handle>"` — stores scraped `raw.json` and `raw.csv` files inside `runs/<handle>/` (without the leading `@`, at the project root; falls back to `runs/<domain>/` when omitted).
- `--extra-query "<query>"` (repeatable) or `--extra-queries "<q1>;;<q2>"` — append extra queries to the extension's saved Settings queries for this run only (deduplicated case-insensitively without replacing Settings).
- `--raw-queries` — search Google using the exact `--query` / `--queries` strings without prepending `<domain>` (used for follow-up person + title LinkedIn lookups such as `'"Zana Hajdini" Producer linkedin'`).
- `--query "<query>"` (repeatable) or `--queries "<q1>;;<q2>"` or `--queries-file <path>` — override the extension's saved Settings queries.
- `--linkedin true|false` — override the extension's LinkedIn query toggle.
- `--window-state focused|normal|minimized` — `minimized` (default) runs silently in the background; `normal` keeps the search window visible but unfocused; `focused` keeps the Chrome search window visible and focused (useful during testing).
- `--profile-directory <name>` — target a specific Chrome profile folder (normally auto-detected).
- `--profile-email <email>` — target a Chrome profile by its signed-in email (overrides `chrome-profile-email.txt`).
- `--open-monitor` — also open the extension Log Window.

### Podcast detection rule
Before running Step 1, check `businessName`, `youtubeChannelLink`, `website`, `channelCategory`, `niche`, `upworkJobDesc` (from Step 0 lookup), and the user's prompt:
- If any of these indicate the channel is a **podcast** (e.g., mentions podcast, pod, podcast host, podcast show, or interview show), append `--extra-query "podcast host"` so the extension runs `"podcast host"` in addition to the user's saved Settings queries:
  ```powershell
  node orchestrator/run-search.mjs --domain <domain> --extra-query "podcast host"
  ```
- For non-podcast channels/companies, omit `--extra-query "podcast host"` so no extra Google search is run.

### What happens automatically
- Starts a local loopback bridge on `http://127.0.0.1:47832` (with `/next-job` auto-polling by the extension's background service worker and `/dmf-bridge` fallback for interactive terminals), so the user's already-running **real Chrome** session picks up the job automatically within a few seconds.
- Runs all search queries sequentially in a **minimized** Chrome window using the user's real Chrome session so their active work is undisturbed.
- Extracts `profileUrl`, `heading` (`h3.LC20lb`), `title` (`div.YrbPuc`), and `description` (`div.VwiC3b`) for every LinkedIn result.
- **CAPTCHA handling:** If Google shows `/sorry/` or a CAPTCHA challenge, the extension automatically restores and focuses the Chrome search window so the user can solve it, and prints a `[DMF] CAPTCHA / VERIFICATION NEEDED` message. **Never attempt to bypass a CAPTCHA.** Wait for the user to complete verification in Chrome; once solved, the extension re-minimizes the window and finishes the remaining queries.
- Saves the collected `raw.json` and `raw.csv` (or `raw-2.json`/`raw-2.csv` for follow-up runs in the same folder) into `runs/<handle>/` (without `@`, at the project root — or `runs/<domain>/` when no channel handle is given) and prints the full JSON payload to stdout (including `channelFolder`).

## Step 2: Evaluate and rank collected profiles (`decision-makers-finder-skill`)

Load and strictly follow `decision-makers-finder-skill` (`.agents/skills/decision-makers-finder-skill/SKILL.md`) using the target company domain/name and the `savedRows` (`profileUrl`, `heading`, `title`, `description`) returned in Step 1:

1. **Provided data first:** Classify all collected rows using `heading`, `title`, and `description`. Confirm Tier 1–8 target-company matches and reject/omit explicit other-company profiles. Stop immediately once **3 to 4** Tier 1–8 matches are confirmed.
2. **Search verification for remaining uncertain supplied profiles:** Only if fewer than 3 confirmed matches exist, verify remaining unknown supplied profiles individually using their LinkedIn URL and person name (from `heading`/snippet or parsed from the LinkedIn URL slug). Stop immediately once 3 to 4 Tier 1–8 matches are confirmed.
3. **Dynamic company website & sitemap exploration + real Google person lookup:** Only if still fewer than 3 confirmed matches exist after Steps 1 and 2, dynamically explore the official company website and sitemap (no hardcoded paths) to locate team/leadership pages and extract names, designations, and LinkedIn profile URLs. For any relevant website-discovered person whose LinkedIn URL is not linked on the website, run a follow-up real Chrome Google search using `node orchestrator/run-search.mjs --domain <domain> --raw-queries --query '"<Person Name>" <Title> linkedin'` (using the same `--window-state`), evaluate the returned LinkedIn results against the target company, and shortlist verified matches in **Confirmed ranked matches** (Step 3 will upload only `Decision Maker` contacts to Google Sheets, while `Relevant` contacts are displayed on-screen only).
4. Omit all rejected/unrelated profiles. Always use concise, natural 1–2 word single titles (e.g., `Podcast Host`, `Owner`, `Producer`, `Marketing Director` — never combined/slashed titles) and never put a company website URL in `linkedinUrl` (use a verified `linkedin.com/in/...` URL or `Not found`). Keep **Confirmed ranked matches** sorted strictly by Tiers 1–8 (followed by any verified secondary relevant contacts when fewer than 3 Tier 1–8 matches exist), and place remaining unresolved profiles in **Unconfirmed profiles** using the exact same table columns.

## Step 3: Update Google Sheet (`google-sheets-sync-skill`)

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
         "relevantTitle": "Chief Marketing Officer",
         "relevancy": "Decision Maker",
         "verification": "Confirmed from supplied data",
         "linkAnalysis": "Heading and title state CMO at Target Company Name."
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

## Step 4: Present final output to the user

Return:
1. The exact **Confirmed ranked matches** markdown table (and **Unconfirmed profiles** table when applicable) required by `decision-makers-finder-skill`.
2. A concise **Google Sheet sync summary**:
   - Spreadsheet title and tab name
   - Decision Maker rows added/updated, duplicates skipped, and `Relevant` contacts omitted from the sheet (shown on-screen only)
   - Clickable Google Sheet URL (or exact setup action needed if Sheets OAuth / `google-sheet-url.txt` was not configured yet).

## Batch runs (multiple company URLs)

When the user supplies multiple company URLs, process them **sequentially** (one company at a time so Chrome runs stay isolated and clean), evaluating and appending each company to the Google Sheet before moving to the next.
