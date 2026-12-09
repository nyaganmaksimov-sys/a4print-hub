# Tenant and storage access audit — 2026-12-09

Read-only review of live PostgreSQL catalogs. No customer files opened, no production changes. Findings are policy-level risks, not demonstrated exploitation.

## Evidence and remediation requirements
- order-files bucket is private, 50 MiB, MIME allowlist null. Four staff storage policies for SELECT/INSERT/UPDATE/DELETE use only bucket_id and is_hub_staff(). The helper checks active user and role, not organization. Partner policies already check order ownership using first path segment. Staff policies must enforce order tenant and action-specific permission, preserving explicitly approved shared orders and special cash-register flows. UPDATE must validate both old and new paths; do not assume storage metadata RLS is equivalent to order_files table RLS.
- hub-documents bucket is private; staff SELECT uses is_hub_staff(), equipment management writes use has_permission('equipment.manage') without object tenant. Resolve document ownership from canonical linked records before policy changes; preserve authorized partner inspection access.
- inventory_transactions staff SELECT uses is_hub_staff(); INSERT permits ADMIN/MANAGER/WAREHOUSE/PRODUCTION, UPDATE/DELETE ADMIN; no explicit tenant predicate. authenticated has direct write grants. Inventory read/write must resolve catalog item and warehouse scope, including explicitly authorized shared warehouses. Coordinate with stock integrity audit #439.
- production_job_materials policies constrain parent job organization but allow direct INSERT/UPDATE/DELETE for production.manage; they do not enforce movement ledger consistency or material/warehouse tenant. authenticated has direct write grants. Inventory all callers; require authorized transactional RPC for quantity-changing writes, restrict direct mutation.
- authenticated has TRUNCATE, TRIGGER and REFERENCES on orders, order_files, inventory_transactions and production_job_materials. TRUNCATE is not subject to row-level policies. Verify effective grants, revoke unnecessary privileges in isolated clone after dependency review. No truncation tests on live data.
- order-files MIME restriction must reflect legitimate print formats and existing application/octet-stream uploads; do not break STL/G-code/3MF or print documents. MIME alone is not content verification.

## Release tests — synthetic data on isolated clone
1. Staff A cannot list, download, sign URLs for, upload to, move or delete organization B's order objects.
2. Authorized A staff can access A order objects, subject to role. Viewer cannot mutate. Verify special cash-register and shared order rules.
3. Partner can access only its assigned orders. Anonymous access denied for private files.
4. Reject moving objects across tenant prefixes and malformed/unknown order paths.
5. Equipment docs: same-tenant positive tests and cross-tenant negatives; partner inspection regression.
6. Stock ledger: cross-tenant read/write denied; shared warehouse rules explicit; direct quantity writes cannot bypass RPC.
7. Effective grants: application roles lack TRUNCATE and other unnecessary DDL-related table privileges.
8. Verify file-type and size behavior with synthetic legitimate production files; no reliance on client filename alone.
9. Verify both direct Storage API and HUB storage proxy; signed URL issuance authorization and expiry.
10. Run tests after restore to owned server; document rollback before production deployment.

Do not apply changes based only on this report: isolated clone, full caller inventory, effective role tests and approved shared access model are required. No database migration included.
