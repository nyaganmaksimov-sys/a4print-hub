# Production stock integrity — test-only implementation specification

Status: read-only audit of live schema, 2026-12-09. Not a migration; do not execute against production.

## Observed
- production_material_action checks tenant and production.manage, locks production_job_materials per job/item, but has no request operation ID.
- production_inventory_balance sums inventory_transactions; no non-internal triggers on inventory_transactions were returned by the catalog query.
- save_production_job_material_plan can overwrite warehouse_id after issue.
- production_material_action can use a supplied warehouse inconsistent with the existing material row.
- No explicit job status gate in material action. Whether returns after completion are permitted is a business decision.
- production_job_materials_recost_trg already invokes recalculate_production_job_cost; material action explicitly invokes it again.
- Existing CHECK constraints protect nonnegative amounts, returns <= issue, waste <= net issue. RLS enabled on both tables, policy effectiveness not yet verified.

## Proposed test-only implementation
1. Inventory all writers to inventory_transactions, including direct REST grants, RPCs, transfers, adjustment and stock import. Establish a common transaction-level locking protocol for all affected item/warehouse pairs, deterministic lock order for transfers. Lock before balance read; verify transaction isolation and visibility. Do not rely on a per-job lock for shared stock.
2. Introduce mandatory client operation UUID for material mutations through a versioned API. Persist immutable operation scope, normalized payload and result in an internal ledger with unique key. Claim and mutate in one transaction. Same ID/same payload returns original result; same ID/different payload rejects. Authenticate and authorize before replay. Do not expose ledger directly. Retire legacy write path only after all callers migrate.
3. Lock job and material consistently; prohibit warehouse reassignment after any issue, including plan edits. Explicitly honor requested warehouse on initial issue. Use recorded warehouse for returns; require explicit transfer workflow for multi-warehouse cases.
4. Agree job state policy: allow issue only in approved active states; allow documented returns/corrections after close if required, with separate authorized workflow. Reject ordinary writes to cancelled/closed jobs.
5. Inspect recost function and triggers before removing redundant explicit invocation. Verify same cost snapshot after issue, return, waste and plan edits.
6. Verify authenticated and anonymous grants, RLS policy predicates and SECURITY DEFINER authorization. No new public privileged function without explicit grants and tenant checks.

## Acceptance matrix — isolated clone only
| Case | Expected |
|---|---|
| Repeat same UUID and payload | One movement, original result |
| Same UUID different quantity/job | Conflict, no mutation |
| Two concurrent jobs each issue 8 from stock 10 | At most one succeeds, remaining 2 |
| Concurrent issue and transfer | No negative balance, no deadlock under agreed lock order |
| Initial explicit warehouse | Exact requested allowed warehouse |
| Change warehouse after issue | Rejected, historical balance unchanged |
| Return to different warehouse | Rejected unless explicit transfer |
| Return + waste exceeds issue | Rejected |
| Issue against closed job | Rejected by approved state policy |
| Cross-tenant/anonymous call and replay | Denied |
| Interrupted request after commit | Retry same UUID creates no second movement |
| Recalculate material cost | Same correct cost, no redundant invocation where safe |
| Existing legacy client | Controlled compatibility or explicit rejection, never silent duplicate |

## Release gates
Obtain isolated database clone and representative synthetic fixtures. Inspect all stock writers and policy grants before writing migration. Run two-session concurrency tests and transaction rollback tests. No production SQL changes or data correction authorized by this audit. Preserve rollback and backup. No automatic write-off at COMPLETE: existing issue already deducts stock; double deduction must be avoided.
