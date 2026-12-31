# Go-live: clear the sandbox billing rows from production

## Goal

Before the first real lister pays, remove every billing row on production that never involved real
money: the Daraja sandbox payments copied over at the cutover, the owner's test activations and
any Paystack test-mode payments. After this, the nightly `reconciliation` report, the ops payment
checks and the admin billing screens judge only real money, and nobody holds a plan that was never
paid for.

This is a one-off, launch-day operator step. It adds one guarded script and its test. It changes
no app behaviour and no schema.

## References read

- `AGENTS.md` §6 (entitlement only from confirmed payments, `payment_events` append-only, verified
  badge derived), §7 (data conventions), §8 (security), §9 (checks, no destructive runs against
  production outside the go-live check).
- `docs/GO_LIVE_RUN_SHEET.md` "Still blocking a public launch", item 2 (and items 3 and 8).
- `docs/OPERATIONS.md`: "At go-live, clear the sandbox billing rows before the first real payment".
- `docs/PHASE1_REPORT.md` (the rows copied at the cutover: subscription, invoice `VPK0000005`, its
  payment and 6 payment events), `docs/PHASE2_REPORT.md` (the relayed sandbox `stk_callback`
  event `23363a30-…`, which matches no payment).
- `prompts/infra-production-branch.md` decision 9, `prompts/docs-go-live-run-sheet.md` decision 1.
- `prompts/owner-agency-demo-listings.md` (the 99 demo listings and their `--remove` command).
- `.data/owner-test/activate-agency.ts` (the agency plan was activated on 2026-11-12 through the
  admin "Record Paybill payment" path with receipt `TESTAGCY01`; no money moved).
- Memory: Neon restore finalizes by default, so use a branch for the backup and never
  `restore_snapshot` without `finalize: false`. Production is on Neon Free.

## Existing code inspected

- `drizzle/0001_core_schema.sql`: `reject_audit_log_change()` and the append-only triggers.
- `drizzle/0002_billing.sql`:
  - The tables are `plans`, `subscriptions`, `invoices`, `payments`, `payment_events` and
    `billing_audit_log`.
  - `payment_events_append_only` and `billing_audit_log_append_only` reject UPDATE and DELETE.
  - `invoices_terms_immutable` and `plans_terms_immutable` fire on UPDATE only.
- Foreign keys into the billing tables. All are `ON DELETE no action`, so children must go first:
  - `payments.invoice_id` points at `invoices`.
  - `payment_events.payment_id` and `payment_events.invoice_id` point at `payments` and
    `invoices`. Both are nullable.
  - `billing_audit_log.subscription_id`, `.invoice_id` and `.payment_id` point at
    `subscriptions`, `invoices` and `payments`.
  - `invoices.subscription_id` points at `subscriptions`.
  - `billing_reminders.subscription_id` points at `subscriptions`.
  - `verification_requests.invoice_id` points at `invoices`.
- `src/db/queries/payments.ts`: `pausePoolListings(tx, pool, now)` and `ownerOf(sub)`, which
  `grace-expiry` uses when a plan lapses. The listings move to `paused` with reason `plan_lapsed`.
- `src/lib/jobs/reconciliation.ts`: seven checks over a 35-day window. It writes one
  `reconciliation` event a night with no foreign keys.
- `src/db/schema.ts`:
  - `invoice_number_seq` numbers the invoices.
  - `payments.provider_reference` holds Paystack's `VPKC-<uuid>`.
  - `card_verify` events store the status, amount, currency and channel, but not Paystack's
    test/live `domain`.
- `scripts/seed.ts` (the `SEED_CONFIRM=<endpoint>` guard) and `scripts/lib/script.ts`
  (`openScriptContext`, `parseArgs`, `run`).

## Decisions and assumptions (owner to confirm)

1. **Delete, but archive first.** The app has no "test row" flag, and the append-only triggers
   block marking old rows. Excluding them in every query would leave the tests' plans active.
   - Each table's rows are first copied into a new `sandbox_archive_20270101` schema in the same
     database, then deleted.
   - The app never reads that schema. It is dropped only on a later, separate request.
   - Nothing is written to disk.
2. **The cut-off is 2027-01-01 00:00 Nairobi (2026-12-31T21:00:00Z).** The site was down from
   about 2026-12-21 until the Neon reset, so nothing real can fall in between.
   - Rows created after the cut-off are kept: the run sheet's KES 1 payment, its refund and the
     2 January reconciliation.
   - Those rows are real money, and Paystack's settlement shows them.
   - The test account they belong to stays, as run-sheet item 8 already allows.
3. **What counts as sandbox.** These rows created before the cut-off are cleared:
   - every subscription, invoice and payment
   - every payment event, which covers Daraja callbacks, unmatched callbacks, card events,
     status changes and old reconciliation reports
   - every billing audit-log row and billing reminder
   - Production never had a live payment before the live Paystack key arrived on about
     2026-12-30. The dry run proves this rather than assuming it:
     - It lists every confirmed card payment before the cut-off by reference.
     - You search each one in Paystack's **Live** transactions.
     - Any hit stops the run.
4. **Plans are not touched.** Real prices are a separate prompt, done first on launch day as a
   new plan version. `invoice_number_seq` is not reset, so an invoice number is never reused.
5. **Entitlement follows the money.** Deleting a listing subscription would leave its listings
   published with no plan behind them.
   - So, in the same transaction, each deleted listing subscription's pool goes through
     `pausePoolListings`: the owner's own listings, or the agency's for the 45agencies plan.
   - The owner then buys a real plan, and renewal brings the listings back up to the plan limit.
   - The verified badge is derived from the deleted rows, so it disappears too. That is correct.
6. **The 99 demo listings come down first**, using the existing command
   (`.data/agency-fill/fill-agency.ts --target prod --agency 45agencies --remove`). They say "not
   an available property", and a public launch should show real stock only. The owner's own
   listing (`3-bedroom-apartment-2398c4`) stays and is paused like any lapsed listing.
   *Alternative: leave the demo listings, and they are paused with the rest.*
7. **Verification requests stop the run.** If a verification request points at a sandbox invoice,
   the script lists it and refuses. Untangling a verification history (documents, an append-only
   audit log, reminders) is its own decision. Production is expected to have none.
8. **The clear is itself recorded.**
   - After the deletes, one `payment_events` row (`event_type = 'sandbox_clear'`, no foreign
     keys) is inserted. It holds the cut-off, the count per table and the archive schema name.
   - One `billing_audit_log` row (`action = 'sandbox_clear'`) is also inserted, with a reason,
     naming the admin who ran it.
   - Both are written after the triggers are back on.
9. **A Neon branch is the backup**, not the archive alone. Before the apply, Claude creates the
   branch `pre-sandbox-clear-20270101` from production with the Neon tool. Approving this prompt
   approves that one write, which does not touch the production branch's data.
   - If Neon Free has no room for another branch, stop. Moving off Free (run-sheet item 3) comes
     first anyway.
10. **Who does what.**
    - **Claude:** runs the inventory as read-only `select` SQL through the Neon tool, creates the
      backup branch and checks the result.
    - **You:** run the script's apply with the production connection string in your own shell,
      the same way as the migrate step. That string is never pasted into Claude.

## Files likely to change

- `scripts/clear-sandbox-billing.ts`: new, the guarded operator script.
- `src/db/sandbox-clear.ts`: new, `server-only`. Holds the pure selection and delete steps,
  taking a `DbExecutor`, so the test can run them.
- `src/db/sandbox-clear.integration.test.ts`: new.
- `package.json`: script `billing:clear-sandbox`.
- `src/lib/billing/admin-view.ts`: only if audit actions have display labels. If so, add
  "Sandbox rows cleared".
- `docs/OPERATIONS.md`, `docs/GO_LIVE_RUN_SHEET.md` (item 2) and `docs/implementation-plan-v2.md`
  §15: record the clear once it has run.

## Implementation requirements

### Script

```
npm run billing:clear-sandbox -- --cutoff 2026-12-31T21:00:00Z --actor <admin email>            # dry run
$env:CLEAR_CONFIRM="<endpoint>"; npm run billing:clear-sandbox -- --cutoff … --actor … --apply   # apply
```

- Reads `DATABASE_URL_UNPOOLED`. It prints the endpoint (the host's first label) before anything
  else, and refuses on `NODE_ENV=production`, like `db:seed`.
- `--cutoff` is required: an ISO instant no later than now. `--actor` must be a user with
  `platform_admin` or `billing_admin`.
- `--apply` also requires `CLEAR_CONFIRM` to equal the printed endpoint. Without `--apply`
  nothing is written.

**Dry run.** Prints:

- the count per table that would be archived and deleted: `subscriptions`, `invoices`,
  `payments`, `payment_events`, `billing_audit_log`, `billing_reminders`
- each subscription's kind, plan code, status and owner. Owners are shown as a masked email or
  the agency slug, never a phone.
- the number of published listings each listing subscription's pool would pause
- every confirmed card payment's `provider_reference` before the cut-off (decision 3)
- the count of rows kept after the cut-off
- any blockers:
  - verification requests on target invoices
  - a target payment whose invoice was created after the cut-off, or the reverse

  Either blocker makes the run refuse.

**Apply.** One transaction, with `lock_timeout = '5s'` and `statement_timeout = '60s'`:

1. Re-run the selection inside the transaction and stop if the counts differ from those printed
   in the dry run. They are passed back as `--expect <table>=<n>,…`.
2. `create schema sandbox_archive_20270101`. Then, for each table, run
   `create table … as select …` of exactly the target rows.
3. `alter table payment_events disable trigger payment_events_append_only`, and the same for
   `billing_audit_log_append_only`.
4. Delete, children first:
   1. `billing_audit_log`
   2. `payment_events`
   3. `billing_reminders`
   4. `payments`
   5. `invoices`
   6. Before deleting each listing subscription, pause its pool with `pausePoolListings`.
   7. `subscriptions`
5. Re-enable both triggers.
6. Insert the two `sandbox_clear` records (decision 8).
7. Commit.

After the commit, read `pg_trigger.tgenabled` for both triggers. Exit non-zero, loudly, unless
both are `'O'`. Then print the counts left before the cut-off, which must all be 0.

The script itself keeps no secrets or personal data out of the logs: counts, ids, masked emails
and endpoint labels only.

### Test (`src/db/sandbox-clear.integration.test.ts`, Neon test branch)

Fixtures before a cut-off:

- a Daraja `stk_push` payment with callback events
- an unmatched `stk_callback` event
- an admin-recorded test activation with an audit row
- an agency subscription with published listings
- a billing reminder
- an old `reconciliation` event

After the cut-off, a confirmed card payment and its refund.

The test asserts:

- Every pre-cut-off row is deleted and copied into the archive schema, with matching counts.
- The post-cut-off rows are untouched.
- The agency's listings are `paused` with reason `plan_lapsed`.
- Both triggers are enabled afterwards, and a plain `delete from payment_events` still fails.
- A verification request on a target invoice makes the run refuse with nothing changed.
- A wrong `--expect` makes the run roll back with nothing changed, the triggers included.
- The two `sandbox_clear` records exist.

The test drops its archive schema at the end.

## Security requirements

- The production connection string stays in your shell only. Claude touches production only
  through read-only `select` SQL and the one backup-branch creation.
- The endpoint confirmation, `--expect` counts and the dry-run-first flow mean nothing is deleted
  without you seeing exactly what goes.
- The triggers are disabled only inside the transaction and are checked after it. A failure rolls
  back to them enabled.
- No floats, no money moved, no Paystack calls. `plans` and `invoice_number_seq` are not touched.
- No output contains phones, full emails, tokens or connection strings.

## Acceptance criteria

- The dry run on production lists the expected rows, and you have checked every card reference
  against Paystack Live.
- After the apply, production has no `subscriptions`, `invoices`, `payments`, `payment_events`,
  `billing_audit_log` or `billing_reminders` rows created before the cut-off. The only exceptions
  are the two `sandbox_clear` records, which are written after it.
- Everything after the cut-off is unchanged.
- `sandbox_archive_20270101` holds the same counts the dry run printed.
- Both append-only triggers are enabled.
- The owner and the 45agencies agency have no active plan, and their listings are `paused` (or
  the demo listings are gone, per decision 6).
- `verified_listers_now` lists nobody whose verification rested on a cleared payment.
- The next reconciliation run reports 0 on every check, or only rows after the cut-off. The
  `/api/health/ops/<token>` payment checks are green.
- The backup branch `pre-sandbox-clear-20270101` exists and is not finalized over production.

## Checks to run

- `npm run typecheck`, `npm run lint`, `npm test`
- `npm run test:integration` (the new test runs against the Neon test branch)
- `npm run build` is not needed: no route, config or app server module changes.

## Manual steps (launch day, after real prices and after leaving Neon Free)

1. **Claude:** read-only inventory on production through the Neon tool (the counts and owners
   above). You confirm they match expectations.
2. **You:** take the demo listings down (decision 6):
   `node --env-file=.env --env-file=.env.local --conditions=react-server --import tsx .data/agency-fill/fill-agency.ts --target prod --agency 45agencies --remove`
   with the production string set for that shell only.
3. **Claude:** create the backup branch `pre-sandbox-clear-20270101` and confirm it in the branch
   list.
4. **You:** run the dry run with the production string:
   `$env:DATABASE_URL_UNPOOLED = "<production direct string>"; npm run billing:clear-sandbox -- --cutoff 2026-12-31T21:00:00Z --actor <your admin email>`
   1. Check the endpoint is `ep-summer-morning-b9otl4v9`.
   2. Search each listed `VPKC-…` reference in Paystack → Transactions with **Live** mode on.
      Stop if any is there.
   3. Paste the counts (not the string) back to Claude.
5. **You:** run the apply. Use the same command, adding
   `$env:CLEAR_CONFIRM="ep-summer-morning-b9otl4v9"`, `--apply` and `--expect` with the dry
   run's counts. Then run `Remove-Item Env:DATABASE_URL_UNPOOLED, Env:CLEAR_CONFIRM`.
6. **Claude:** verify with `select`s:
   - zero rows before the cut-off
   - the archive counts
   - both triggers enabled
   - the listings paused
   - `verified_listers_now`
7. **You:** check the live site.
   - The admin billing screen shows only the KES 1 test and the `sandbox_clear` entry.
   - Your account shows "Choose a plan".
   - Your listing shows as paused.
   - The 45agencies page shows no live listings.
8. **The next morning:** the reconciliation report is all zeros, or covers only rows after the
   cut-off.
9. Once you are happy (a week, say), a separate request drops the backup branch and the archive
   schema.
