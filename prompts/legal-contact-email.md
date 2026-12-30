# Legal contact email — `support@verifiedproperties.co.ke`

## Goal

Set `LEGAL.contactEmail` in `src/lib/legal.ts` to `support@verifiedproperties.co.ke`, so the
legal pages and the privacy request page show a monitored address as a `mailto:` link instead
of the neutral fallback line. This fills one of the operator facts that S20 decision 1 left
`null` for the owner to supply.

## References read

- `AGENTS.md` sections 2, 3 and 9.
- `prompts/s20-legal-content.md`, decision 1: operator facts live in `src/lib/legal.ts`; a
  `null` fact shows a neutral line, never a placeholder. `contactEmail` is "a monitored address
  for privacy, billing and moderation".

## Existing code inspected

| Source | What it settles |
| --- | --- |
| `src/lib/legal.ts` | `LEGAL.contactEmail: string \| null`, currently `null`. `LEGAL_LAST_UPDATED = "2026-12-25"` |
| `src/components/legal/LegalPage.tsx` | Three consumers. When `contactEmail` is set, the request-form line adds "or email …", and the contact line renders "You can also email …". Both are `mailto:` links with the existing emerald link classes |
| `src/app/privacy/request/page.tsx` | The signed-out panel adds "Can't sign in? Email …" when `contactEmail` is set |
| Tests | No test reads `LEGAL.contactEmail` |
| Cloudflare, 2026-12-30 | Email Routing is enabled on `verifiedproperties.co.ke` (status `ready`), with a rule forwarding `support@verifiedproperties.co.ke` to the owner's inbox. The MX and SPF records resolve on public DNS |

## Decisions and assumptions

1. **The address is `support@verifiedproperties.co.ke`.** The owner asked on 2026-12-30 for the
   same setup as FitQonnect's `support@fitconnect.co.ke`. It receives mail today through
   Cloudflare Email Routing (above), so it is monitored, which is what the field requires.
2. **`LEGAL_LAST_UPDATED` moves to `"2026-12-30"`.** The pages' text changes when the address
   appears, and the date is the reader's signal that something changed.
3. **Nothing else changes.** `operatorName`, `postalAddress`, `odpcRegistration` and
   `effectiveDate` stay `null`, so the Draft notice still shows. No component, copy or style
   changes: the rendering for a set address already exists.

## Files likely to change

| File | Change |
| --- | --- |
| `src/lib/legal.ts` | `contactEmail: "support@verifiedproperties.co.ke"`, `LEGAL_LAST_UPDATED = "2026-12-30"` |

## Implementation requirements

1. Change the two values above and nothing else in the file.
2. No new component, constant or environment variable.

## Security requirements

- The address is public by design (it is shown to every visitor). It is not a credential.
- No secret, key or personal inbox appears in the repository. The forwarding target lives only
  in Cloudflare.

## Acceptance criteria

1. `/privacy`, `/terms`, `/subscription-policy` and `/moderation` show
   `support@verifiedproperties.co.ke` as a `mailto:` link wherever the contact line renders, and
   "Last updated 30 December 2026" (or the format `asDate` produces).
2. `/privacy/request`, signed out, shows "Can't sign in? Email support@verifiedproperties.co.ke".
3. The Draft notice still shows on every legal page.
4. `typecheck`, `lint` and `test` pass.

## Checks to run

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run build`: not required (one constant, no route, config or server-module change).

## Exact manual test steps (after implementation)

Run `npm run dev`.

1. Open `http://localhost:3000/privacy`. The contact line names
   `support@verifiedproperties.co.ke`; clicking it opens your mail app addressed to it. The
   header reads "Last updated" with 30 December 2026, and the Draft notice is still there.
2. Repeat on `/terms`, `/subscription-policy` and `/moderation`.
3. Signed out, open `http://localhost:3000/privacy/request`: the panel ends with "Can't sign in?
   Email support@verifiedproperties.co.ke."
4. Send a test email to the address from an account other than the forwarding inbox and check it
   arrives (look in Spam the first time).
