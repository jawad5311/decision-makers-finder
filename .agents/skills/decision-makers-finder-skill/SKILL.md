---
name: decision-makers-finder-skill
description: Evaluate LinkedIn profile records by confirming supplied company links, checking uncertain contacts individually through LinkedIn, rejecting unrelated contacts, and ranking confirmed matches by role priority.
---

# Decision Makers Finder

Evaluate supplied LinkedIn profile records against a target company through this sequence. First prioritize contacts whose current titles match the designation list below. Research the supplied data, official company website, Google, and LinkedIn connector as needed. The confirmed output may contain only contacts whose titles match that designation list. After the confirmed list, show other people connected to the company or unresolved contacts only in a clearly labeled **Unconfirmed profiles** section using the same table format as confirmed matches. Include them when their role is outside the designation list or when their identity, current employment, or supplied profile match is not fully confirmed. Extract contacts from public Team, About, Leadership, department, contact, author, and staff pages, including pagination and linked staff profiles. Match website contacts to supplied LinkedIn URLs, names, and roles. If a website contact has no LinkedIn URL, search Google using the exact name, designation, target company, and company domain to locate a matching profile. Reject contacts confirmed unrelated and omit them from the final output. Keep confirmed matches ordered by the role priority below.

## Inputs

Accept a target company name and one or more candidate records. Each record may contain:

- LinkedIn profile URL
- title or headline
- Google search description
- person name, when available
- official company website

Parse plain text, tables, CSV-like rows, and JSON. Do not silently discard a supplied contact because role or company evidence is missing. Preserve each usable LinkedIn URL, normalizing only surrounding punctuation or a missing \`https://\`. Deduplicate identical LinkedIn URLs and merge their supplied evidence before evaluating them.

## Official website research

When fewer than 3 to 4 confirmed matches from the primary designation list exist in the supplied input, inspect the official company website before relying on external search:

1. **Locate the team page(s):** Navigate directly to the company website (checking common paths such as `/team`, `/about`, `/about-us`, `/about-us/meet-the-team`, `/leadership`, `/people`, `/staff`) or search Google (for example `site:<domain> "meet the team" OR team OR about OR leadership OR staff`) to find the exact page(s) listing team members.
2. **Inspect every profile/card:** Open the discovered team, About, Leadership, department, contact, author, and staff pages—including pagination and linked individual staff profiles—rather than relying only on search-engine summaries.
3. **Prioritize the designation list first:**
   - First note people whose designations match the 8-tier primary designation list, capturing their exact name, designation, page URL, LinkedIn URL (if present), and the wording that establishes the company connection.
   - If 3 to 4 contacts matching the primary designation list are confirmed (combining supplied matches and website matches), **stop** website/further verification and skip all non-matching contacts.
   - If fewer than 3 confirmed priority-designation matches are found, also collect other people involved with the business from the website (roles outside the priority list or unconfirmed matches) to show in the separate **Unconfirmed profiles** section.

- A website LinkedIn URL matching a supplied URL confirms the company link.
- A website person matching the priority list without a LinkedIn URL must be searched on Google using the exact name, designation, company name, and company domain. Match the result only when the identity and company evidence align.
- A priority-list person found on the official website but absent from the input list is a discovered contact. Search Google for a matching LinkedIn URL; if none is found, include the person using the website page URL and mark them as website-discovered and unconfirmed.
- Do not treat generic mentions, event attendance, clients, candidates, authorship, or search-result appearance as employment evidence.
- A website contact with a company connection but no confirmed LinkedIn match belongs in **Unconfirmed profiles**, not rejected.

## Initial company-status decision

Classify every candidate before using the connector:

### Confirmed target-company link

Mark a profile **Confirmed** for company-link purposes when its supplied title or description clearly connects the person to the target company, such as an explicit current employer, exact company or brand name, company website, or unmistakable company-specific wording. This confirms the company connection, not necessarily a qualifying designation.

- Keep the profile.
- Do not send it to the LinkedIn connector.
- Use the supplied evidence in the final link analysis.

### Confirmed other-company profile

Mark a profile **Rejected - other company** when the supplied title or description explicitly connects the person to a different company.

- Reject the profile.
- Do not send it to the LinkedIn connector.
- Omit it from the final output (do not display excluded profiles).

### Unknown profile

Mark a profile **Unknown** when the company connection cannot be established from the supplied data. This includes missing or incomplete title/description fields, a generic title, an ambiguous company reference, or a snippet that does not identify the employer. Every Unknown profile must be sent to the LinkedIn connector individually.

- Send the profile to the LinkedIn people connector for verification.
- Process unknown profiles one at a time, never as an unstructured batch.
- Use the connector result to decide whether the person is currently connected to the target company.

Do not use the connector to override an explicit other-company result unless the user separately asks to recheck rejected profiles.

## LinkedIn connector verification

For each Unknown profile, call the LinkedIn people-search connector separately using the available person name plus the target company and, when useful, the supplied title or location. The connector requires at least a first name or last name. Do not invent a name; if no reliable name can be extracted, mark the record **Unknown - cannot verify** and include it in **Unconfirmed profiles**.

For each connector result, compare:

- supplied LinkedIn URL with the returned profile URL, when available
- supplied or extracted person name with the returned name
- target company with the returned company
- supplied role with the returned title

Assign one result:

- **Verified by LinkedIn** - the connector supports the target-company connection.
- **Rejected - LinkedIn mismatch** - the connector points to another company or does not support the target-company connection.
- **Unknown - not found** - no sufficiently matching LinkedIn result is returned.

Keep Confirmed, website-confirmed, and Verified by LinkedIn profiles in the confirmed output. Include website- or Google-discovered contacts when their identity and company link are supported. Exclude connector-rejected profiles and omit them from the output. Put unresolved website, Google, or connector results in **Unconfirmed profiles** using the same table format as confirmed matches. Do not claim that a result proves more than the returned data supports. Record the source evidence in the link analysis.

## Role priority and sorting

After company filtering and Unknown-profile verification, first select up to three confirmed contacts whose titles match the following primary tiers. If at least two primary contacts are confirmed, keep only the highest-ranked two or three. Preserve input order within the same tier. Connector-verified profiles join the primary shortlist when their role is confirmed. Put unresolved connector results after the shortlist in input order.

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

Only the primary designation list may appear in the confirmed ranked table. Do not promote a generic Vice President, Chief Customer Officer, COO, Associate Vice President, or other related role into the confirmed table unless it also matches a listed designation. Place those people after the confirmed table under **Unconfirmed profiles**, even when the company connection is confirmed, and state the person’s role, evidence, and the reason the contact is not a confirmed designation match.

## Name and evidence handling

Extract the person's name only when it is supplied or reliably visible in the title, description, or connector result. Otherwise use \`Name unavailable\`.

Do not invent names, titles, company affiliations, employment dates, or connector results. Distinguish current employment from former employment, education, recruiting, consulting, and similarly named companies. A former role does not count as a current target-company confirmation unless the supplied evidence clearly indicates that it is current.

## Output

Show **only** confirmed matches and unconfirmed profiles. **Do not** show an **Excluded profiles** section in the output—omit all rejected/unrelated profiles (`Rejected - other company`, `Rejected - LinkedIn mismatch`).

Return confirmed retained profiles in the eight-tier order under **Confirmed ranked matches** using this table:

| Rank | Tier | Person | LinkedIn URL | Relevant title | Verification | Link analysis |
|---:|---:|---|---|---|---|---|

For **Verification**, use `Confirmed from supplied data` or `Verified by LinkedIn`.

For **Link analysis**, briefly state the exact supplied wording or connector evidence that connects the person to the target company. For connector-verified records, identify that the supplied record was Unknown and summarize the matching company/title/URL evidence returned by the connector.

After the confirmed table, include **Unconfirmed profiles** when applicable (covering company-linked contacts outside the priority designation list, website-discovered contacts without a confirmed LinkedIn match, and contacts whose company connection remains unclear after review). Format **Unconfirmed profiles** using the **exact same table columns** as **Confirmed ranked matches**:

| Rank | Tier | Person | LinkedIn URL | Relevant title | Verification | Link analysis |
|---:|---:|---|---|---|---|---|

For unconfirmed rows:
- Use `—` for **Rank** and **Tier** when unranked or outside the priority list.
- Include the **Person** name when available, or `Name unavailable`.
- Include the **LinkedIn URL** when available (or the discovered website page URL / `Not found` if absent).
- Include the **Relevant title** when available, or `Title unavailable`.
- Use `Unconfirmed` (or `Unknown - cannot verify`) for **Verification**.
- In **Link analysis**, state the supplied, website, Google, or connector evidence and the remaining limitation (or explain why the contact is outside the priority list). Never present unconfirmed profiles as confirmed matches.

If a profile could not be verified because no reliable name was available, state that explicitly rather than guessing.

## Sample completed output

Target company: Example Media Ltd

**Confirmed ranked matches**

| Rank | Tier | Person | LinkedIn URL | Relevant title | Verification | Link analysis |
|---:|---:|---|---|---|---|---|
| 1 | 1 | Jane Smith | https://www.linkedin.com/in/jane-smith/ | CMO | Confirmed from supplied data | The supplied description says 'CMO at Example Media Ltd,' directly linking Jane Smith to the target company. |
| 2 | 4 | Omar Khan | https://www.linkedin.com/in/omar-khan/ | Head of Marketing | Verified by LinkedIn | The supplied record was Unknown because the Google description was incomplete. LinkedIn returned Omar Khan as Head of Marketing at Example Media Ltd and matched the supplied profile URL. |
| 3 | 7 | Sara Lee | https://www.linkedin.com/in/sara-lee/ | Founder | Confirmed from supplied data | The supplied title says 'Founder, Example Media,' which is a clear company link. |

**Unconfirmed profiles**

| Rank | Tier | Person | LinkedIn URL | Relevant title | Verification | Link analysis |
|---:|---:|---|---|---|---|---|
| — | — | David Patel | https://www.linkedin.com/in/david-patel/ | Chief Operating Officer | Unconfirmed | Listed on the official company website as COO at Example Media Ltd; outside the eight-tier priority designation list. |
| — | — | Name unavailable | https://www.linkedin.com/in/alex-reed/ | Title unavailable | Unknown - cannot verify | Supplied title and description were empty and no reliable name or company match could be verified. |

## Quality checks

1. Confirm every recommended supplied URL came from the input, and label website-discovered URLs as discovered rather than supplied.
2. If fewer than 3 or more than 4 confirmed supplied matches existed, confirm the actual official company team/about/leadership page(s) were located (directly or via Google) and inspected—including pagination and linked staff profiles—rather than relying only on search summaries. If 3 or 4 priority-designation matches are confirmed, confirm that non-matching contacts and further verification were skipped; otherwise, confirm other company-linked people were included in the separate **Unconfirmed profiles** section.
3. Confirm confirmed target-company profiles were not sent to the connector.
4. Confirm explicit other-company profiles were rejected without connector verification and omitted from the final output.
5. Confirm every uncertain website, Google, or Unknown contact was processed individually and its evidence was recorded.
6. Confirm supplied-data, website-confirmed, and connector-verified matches are sorted strictly by Tier 1 through Tier 8, preserving input order within ties, and unconfirmed contacts appear afterward in the same table format.
7. Confirm no Excluded profiles section appears in the output.
8. Confirm every link analysis states the evidence used and avoids speculation.
9. Confirm duplicate URLs were merged and no name, title, company, or connector result was invented.




