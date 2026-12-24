---
name: google-sheets-sync-skill
description: Authorize Google Sheets via OAuth 2.0, read the target spreadsheet URL from google-sheet-url.txt, and move eligible channel groups with ranked decision makers to Google Sheets.
---

# Google Sheets Sync Skill

Manage Google OAuth 2.0 authorization and sync evaluated decision-maker results to the spreadsheet configured in `google-sheet-url.txt`.

## Configuration Files

- **`google-sheet-url.txt`** (project root): Paste the target Google Sheet URL on the first non-comment line. Include `#gid=<tab-id>` to target a specific tab; omit `gid` to use the first tab.
- **`oauth/client_secret.json`** (gitignored): Google Cloud **Desktop App** OAuth 2.0 client JSON downloaded from Google Cloud Console (see `oauth/client_secret.example.json` for structure). Alternatively set `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` environment variables.
- **`oauth/token.json`** (gitignored): Created automatically after OAuth authorization; stores the access token and refresh token for automatic silent refreshes.

Never commit `oauth/client_secret.json` or `oauth/token.json`.

## Commands

### 1. Check status
```powershell
node orchestrator/google-sheets.mjs status
```
Returns JSON showing whether `google-sheet-url.txt`, `oauth/client_secret.json`, and `oauth/token.json` are valid and whether live API access to the target spreadsheet tab succeeds.

### 2. Authorize via Google OAuth 2.0
```powershell
node orchestrator/google-sheets.mjs auth
```
- Starts a loopback OAuth callback server on `http://127.0.0.1` with PKCE (`S256`).
- Opens the Google consent screen in the user's browser for scope `https://www.googleapis.com/auth/spreadsheets`.
- Saves `access_token` and `refresh_token` to `oauth/token.json`.

### 3. Look up a channel row and fetch its Website
```powershell
node orchestrator/google-sheets.mjs lookup --channel-url "<youtube-channel-url>"
```
Finds the first matching row in `YouTube Channel Link` (normalizing `https://www.youtube.com/@Handle/`, `m.youtube.com`, `/videos`, `@Handle`) and returns `eligibleSource`, `found`, `firstRowNumber`, `matchedRowNumbers`, `businessName`, `channelCategory`, `niche`, `website`, `domain`, `subscribers`, `country`, `leadType`, `upworkJobDesc`, and `existingContacts`.

### 4. Sync evaluated contacts into the Google Sheet
```powershell
node orchestrator/google-sheets.mjs sync --input <path-to-evaluated.json> [--channel-url <youtube-channel-url>]
```
(`append` is supported as an alias for `sync`.)

Optional flags:
- `--channel-url <url>` (or `channelUrl` in the JSON) — YouTube channel URL used to locate existing channel row(s) in `YouTube Channel Link` (falls back to matching `Website` if omitted).
- `--include-relevant` — also sync contacts classified as `Relevant` (default: **only `Decision Maker` contacts** are synced to Google Sheets; `Relevant` contacts are shown on-screen only).
- `--include-unconfirmed` — include `unconfirmed` rows in addition to `confirmed` contacts (default: `confirmed` only).
- `--sheet-url <url>` — override `google-sheet-url.txt` for a single run.
- `--sheet-name "<tab>"` — target a specific tab by title instead of `gid` / first tab.
- `--allow-duplicates` — disable duplicate skipping when appending to an unmatched sheet.

### Channel sync
For YouTube runs, check all exact normalized YouTube Channel Link matches. Check lookup's eligibleSource before research. If missing or false, skip the channel and report it. Never bypass the check with website-only sync. At least one matching row's eMail must end in @shortlisted-channel.com (case-insensitive).
   - Use the supplied website URL first, otherwise the first available Website for the channel. Ask if neither exists. Save the full URL in website. Submit confirmed Decision Makers with numeric rank and tier. Skip writes when none qualify.
   - Run sync to move the entire channel group immediately below the unique column A marker ADD NEW CHANNELS BELOW. Group all existing contacts immediately below ADD NEW CHANNELS BELOW, first those originally below it, then those above it, preserving top-to-bottom order within each set. Update matching people in place. Append new people in ranked order after all existing contacts. Only reuse an unused shortlisted channel placeholder for the first new person, retaining its ID. Update only First Name, Last Name, Relevancy, Title / Role, Website and LinkedIn. Additional new people receive a complete copy of the source row except GHL Contact ID, with their own contact fields. Existing matched rows retain their IDs and unrelated data. Preserve other related rows in the group. Keep Upwork Job Desc clipped at 23 pixels. Report skipped channels or conflicts explicitly. Standalone company runs retain domain-based sync.

Pass the full user URL in payload.website and the normalized hostname in domain. Never infer a missing website from the channel name. Use lookup after sync to verify the contacts.

## Columns in the Google Sheet

Rows are mapped dynamically by Row 1 header names (for standalone domain runs if row 1 is empty, these 31 headers are written automatically):

`First Name | Last Name | eMail | Additional eMails | eMail Source | Phone | Relevancy | Title / Role | YouTube Channel Name | YouTube Channel Link | Channel Category | Lead Source | Subscribers | Niche | Website | Country | LinkedIn | LinkedIn Activity | Lead Type | Upwork Job Desc | Good Points | Issues | Facebook Link | Instagram Link | Tiktok Link | Other Links | Lead Submitted By | Tags | GHL Contact ID | Analysis Date | Comments`

## One-time Google Cloud Console setup (if `oauth/client_secret.json` is missing)

Guide the user through these steps:
1. Open Google Cloud Console → create or select a project → enable the **Google Sheets API**.
2. Go to **Google Auth Platform / OAuth consent screen** → configure as **External** (Testing mode) and add the user's Google account under **Test users**.
3. Go to **Credentials** → **Create Credentials** → **OAuth client ID** → Application type: **Desktop app**.
4. Download the JSON file and save it as `oauth/client_secret.json` in the repository root.
5. Paste the target spreadsheet URL into `google-sheet-url.txt`.
6. Run `node orchestrator/google-sheets.mjs auth` and complete sign-in in the browser.
