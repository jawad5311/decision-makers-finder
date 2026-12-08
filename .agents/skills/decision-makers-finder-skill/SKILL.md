---
name: decision-makers-finder-skill
description: Evaluate LinkedIn profile records by confirming supplied company links, inspecting official company team pages to extract names, designations, and LinkedIn URLs, verifying uncertain contacts via Google search, omitting unrelated contacts, and ranking confirmed matches by role priority.
---

# Decision Makers Finder

Evaluate supplied LinkedIn profile records against a target company through this sequence. First prioritize contacts whose current titles match the designation list below. Research the supplied data, official company website, and Google search as needed. Do not use a LinkedIn connector. The confirmed output may contain only contacts whose titles match that designation list. After the confirmed list, show other people connected to the company or unresolved contacts only in a clearly labeled **Unconfirmed profiles** section using the same table format as confirmed matches. Include them when their role is outside the designation list or when their identity, current employment, or supplied profile match is not fully confirmed. Extract contacts from public Team, About, Leadership, department, contact, author, and staff pages—including pagination, linked staff profiles, and the actual HTML/DOM links next to each person—to capture each person's name, designation, and LinkedIn URL. Match website contacts to supplied LinkedIn URLs, names, and roles. For unknown or unconfirmed contacts (or website contacts missing a LinkedIn URL), run a quick Google search HTTP request using the person's name, target company name, and `LinkedIn` to find a matching LinkedIn profile with a qualifying designation; shortlist matches and skip non-matches. Reject contacts confirmed unrelated and omit them from the final output. Keep confirmed matches ordered by the role priority below.

## Inputs

Accept a target company name and one or more candidate records. Each record may contain:

- LinkedIn profile URL
- title or headline
- Google search description
- person name, when available
- official company website

Parse plain text, tables, CSV-like rows, and JSON. Do not silently discard a supplied contact because role or company evidence is missing. Preserve each usable LinkedIn URL, normalizing only surrounding punctuation or a missing `https://`. Deduplicate identical LinkedIn URLs and merge their supplied evidence before evaluating them.

## Official website research

When fewer than 3 to 4 confirmed matches from the primary designation list exist in the supplied input, inspect the official company website before relying on external search:

1. **Locate the team page(s):** Navigate directly to the company website (checking common paths such as `/team`, `/about`, `/about-us`, `/about-us/meet-the-team`, `/leadership`, `/people`, `/staff`) or search Google (for example `site:<domain> "meet the team" OR team OR about OR leadership OR staff`) to find the exact page(s) listing team members.
2. **Inspect every profile/card and extract LinkedIn URLs from HTML/DOM:** Actually fetch or open the discovered team, About, Leadership, department, contact, author, and staff pages—including pagination and linked individual staff profiles—rather than relying only on plain text or search-engine summaries. For each person card or profile block, inspect all anchor/icon links (`<a href="...linkedin.com/in/...">`, social icons next to the person's name, or links inside their individual bio page) so you capture all three fields:
   - **Person name**
   - **Designation / title**
   - **LinkedIn profile URL** (whenever linked on the card or bio page), along with the website page URL and company-link wording.
3. **Prioritize the designation list first:**
   - First note people whose designations match the 8-tier primary designation list, capturing their exact name, designation, page URL, LinkedIn URL (if present), and the wording that establishes the company connection.
   - If 3 to 4 contacts matching the primary designation list are confirmed (combining supplied matches and website matches), **stop** website/further verification and skip all non-matching contacts.
   - If fewer than 3 confirmed priority-designation matches are found, also collect other people involved with the business from the website (roles outside the priority list or unconfirmed matches) to show in the separate **Unconfirmed profiles** section.

- A website LinkedIn URL matching a supplied URL confirms the company link.
- A website person matching the priority list whose LinkedIn URL is not linked on the page must be verified via a quick Google search HTTP request using `<person name> <company name> LinkedIn` (and designation/company domain when helpful). Match and shortlist the result only when the identity, target company, and qualifying designation align.
- A priority-list person found on the official website but absent from the input list is a discovered contact. Grab their LinkedIn URL directly from the team/profile page first; if none is linked on the page, search Google for a matching LinkedIn URL. If no LinkedIn URL is found, include the person in **Unconfirmed profiles** using the website page URL and mark them as website-discovered and unconfirmed.
- Do not treat generic mentions, event attendance, clients, candidates, authorship, or search-result appearance as employment evidence.
- A website contact with a company connection but no confirmed LinkedIn match belongs in **Unconfirmed profiles**, not rejected.

## Initial company-status decision

Classify every candidate before running Google search verification:

### Confirmed target-company link

Mark a profile **Confirmed** for company-link purposes when its supplied title or description clearly connects the person to the target company, such as an explicit current employer, exact company or brand name, company website, or unmistakable company-specific wording. This confirms the company connection, not necessarily a qualifying designation.

- Keep the profile.
- Do not run unnecessary Google verification when both company link and qualifying designation are already confirmed.
- Use the supplied evidence in the final link analysis.

### Confirmed other-company profile

Mark a profile **Rejected - other company** when the supplied title or description explicitly connects the person to a different company.

- Reject the profile.
- Do not run Google verification on it unless the user separately asks to recheck rejected profiles.
- Omit it from the final output (do not display excluded profiles).

### Unknown or unconfirmed profile

Mark a profile **Unknown** when the company connection or qualifying designation cannot be established from the supplied data. This includes missing or incomplete title/description fields, a generic title, an ambiguous company reference, or a snippet that does not identify the employer.

- Verify each Unknown/unconfirmed profile individually via Google search (see below).
- Process unknown profiles one at a time, never as an unstructured batch.

## Google search verification

Do **not** use a LinkedIn connector. For each Unknown or unconfirmed profile (when fewer than 3 to 4 confirmed priority matches exist), perform a quick Google search HTTP request (or web search) individually using:

- `<person name> <target company name> LinkedIn` (plus supplied title or company domain when helpful).

If no reliable name is supplied or extractable from the title, description, or URL context, do not invent one—mark the record **Unknown - cannot verify** and either skip it if unlinked or place it in **Unconfirmed profiles** with `Name unavailable`.

For each Google search result, compare:

- supplied LinkedIn URL with the returned LinkedIn profile URL, when available
- supplied or extracted person name with the returned name
- target company with the returned company
- returned designation/title against the 8-tier priority designation list

Assign one outcome:

- **Verified by Google search (shortlist):** The search result returns a matching LinkedIn profile at the target company **and** a current designation matching the 8-tier priority list. Shortlist the contact in **Confirmed ranked matches**.
- **Skip / Rejected - mismatch:** The search result points to another company, does not connect the person to the target company, or does not match a qualifying designation. Skip the profile (omit confirmed unrelated profiles from the output).
- **Unconfirmed / Unknown - cannot verify:** A target-company connection exists (e.g., from the official website) without a confirmed LinkedIn match or qualifying priority designation, or the profile remains unresolved when fewer than 3 confirmed matches exist. Place in **Unconfirmed profiles** using the same table format as confirmed matches.

Do not claim that a search result proves more than the returned data supports. Record the source evidence in the link analysis.

## Role priority and sorting

After company filtering, official website research, and Google search verification, first select up to three or four confirmed contacts whose titles match the following primary tiers. If 3 to 4 primary contacts are confirmed, stop further lookups and skip non-matching contacts. Preserve input order within the same tier. Website-confirmed and Google-verified profiles join the primary shortlist when their role is confirmed.

1. Chief Marketing Officer or CMO
2. Chief Marketing & Communications Officer or Chief Marketing and Communications Officer
3. VP of Marketing or Vice President of Marketing
4. Head of Marketing, Head of Marketing & Communications, Head of Marketing and Communications, or Head of Marketing Communications
5. Marketing Director, Director of Marketing, or Digital Marketing Director
6. Marketing Manager, Digital Marketing Manager, or Content Marketing Manager
7. Founder, Co-Founder, or Owner
8. CEO, Chief Executive Officer, or President

Treat harmless capitalization, punctuation, and common abbreviations as equivalent. Match title meaning rather than a keyword alone. If a person has multiple supplied or verified titles, use the highest-priority relevant current title. Do not promote an unrelated or junior role into a higher tier merely because it contains the word marketing.

## Output eligibility

Only the primary designation list may appear in the confirmed ranked table. Do not promote a generic Vice President, Chief Customer Officer, COO, Associate Vice President, or other related role into the confirmed table unless it also matches a listed designation. When fewer than 3 confirmed priority matches exist, place those company-linked people after the confirmed table under **Unconfirmed profiles**, even when the company connection is confirmed, and state the person's role, LinkedIn URL (if found), evidence, and the reason the contact is not a confirmed designation match.

## Name and evidence handling

Extract the person's name only when it is supplied or reliably visible in the title, description, company website, or Google search result. Otherwise use `Name unavailable`.

Do not invent names, titles, company affiliations, employment dates, LinkedIn URLs, or search results. Distinguish current employment from former employment, education, recruiting, consulting, and similarly named companies. A former role does not count as a current target-company confirmation unless the evidence clearly indicates that it is current.

## Output

Show **only** confirmed matches and unconfirmed profiles. **Do not** show an **Excluded profiles** section in the output—omit all rejected/unrelated profiles.

Return confirmed retained profiles in the eight-tier order under **Confirmed ranked matches** using this table:

| Rank | Tier | Person | LinkedIn URL | Relevant title | Verification | Link analysis |
|---:|---:|---|---|---|---|---|

For **Verification**, use `Confirmed from supplied data`, `Confirmed from company website`, or `Verified by Google search`.

For **Link analysis**, briefly state the exact supplied wording, company website evidence, or Google search evidence that connects the person to the target company. For Google-verified records, note that the supplied record was Unknown/unconfirmed and summarize the matching company/title/URL evidence returned by Google search.

After the confirmed table, include **Unconfirmed profiles** when applicable (covering company-linked contacts outside the priority designation list, website-discovered contacts without a confirmed LinkedIn match, and unresolved contacts when fewer than 3 confirmed matches exist). Format **Unconfirmed profiles** using the **exact same table columns** as **Confirmed ranked matches**:

| Rank | Tier | Person | LinkedIn URL | Relevant title | Verification | Link analysis |
|---:|---:|---|---|---|---|---|

For unconfirmed rows:
- Use `—` for **Rank** and **Tier** when unranked or outside the priority list.
- Include the **Person** name when available, or `Name unavailable`.
- Include the **LinkedIn URL** when available (or the discovered website page URL / `Not found` if absent).
- Include the **Relevant title** when available, or `Title unavailable`.
- Use `Unconfirmed` (or `Unknown - cannot verify`) for **Verification**.
- In **Link analysis**, state the supplied, website, or Google search evidence and the remaining limitation (or explain why the contact is outside the priority list). Never present unconfirmed profiles as confirmed matches.

If a profile could not be verified because no reliable name was available, state that explicitly rather than guessing.

## Sample completed output

Target company: Example Media Ltd

**Confirmed ranked matches**

| Rank | Tier | Person | LinkedIn URL | Relevant title | Verification | Link analysis |
|---:|---:|---|---|---|---|---|
| 1 | 1 | Jane Smith | https://www.linkedin.com/in/jane-smith/ | CMO | Confirmed from supplied data | The supplied description says 'CMO at Example Media Ltd,' directly linking Jane Smith to the target company. |
| 2 | 4 | Omar Khan | https://www.linkedin.com/in/omar-khan/ | Head of Marketing | Verified by Google search | The supplied record was Unknown because the description was incomplete. A Google search for 'Omar Khan Example Media Ltd LinkedIn' returned his matching LinkedIn profile as Head of Marketing at Example Media Ltd. |
| 3 | 7 | Sara Lee | https://www.linkedin.com/in/sara-lee/ | Founder | Confirmed from company website | Listed on examplemedia.com/about-us/meet-the-team/ as Founder with a direct LinkedIn profile link matching the URL. |

**Unconfirmed profiles**

| Rank | Tier | Person | LinkedIn URL | Relevant title | Verification | Link analysis |
|---:|---:|---|---|---|---|---|
| — | — | David Patel | https://www.linkedin.com/in/david-patel/ | Chief Operating Officer | Unconfirmed | Listed on the official company website as COO at Example Media Ltd with linked LinkedIn URL; outside the eight-tier priority designation list. |
| — | — | Name unavailable | https://www.linkedin.com/in/alex-reed/ | Title unavailable | Unknown - cannot verify | Supplied title and description were empty and no reliable name or target-company match was found via Google search. |

## Quality checks

1. Confirm every recommended supplied URL came from the input, and label website-discovered URLs as discovered rather than supplied.
2. If fewer than 3 or more than 4 confirmed supplied matches existed, confirm the actual official company team/about/leadership page(s) were located (directly or via Google) and their live HTML/DOM was inspected—including pagination, linked staff profiles, and LinkedIn anchor links next to each person—to extract person name, designation, and LinkedIn URL. If 3 or 4 priority-designation matches are confirmed, confirm that non-matching contacts and further verification were skipped; otherwise, confirm other company-linked people were included in the separate **Unconfirmed profiles** section.
3. Confirm no LinkedIn connector was used; verify Unknown/unconfirmed contacts individually via Google search (`<person name> <company name> LinkedIn`) and shortlist only matches with a qualifying priority designation.
4. Confirm explicit other-company profiles were rejected without extra verification and omitted from the final output.
5. Confirm supplied-data, website-confirmed, and Google-verified matches are sorted strictly by Tier 1 through Tier 8, preserving input order within ties, and unconfirmed contacts appear afterward in the same table format.
6. Confirm no Excluded profiles section appears in the output.
7. Confirm every link analysis states the evidence used and avoids speculation.
8. Confirm duplicate URLs were merged and no name, title, company, LinkedIn URL, or search result was invented.
