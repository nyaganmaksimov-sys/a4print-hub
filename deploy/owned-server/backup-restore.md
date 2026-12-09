# Owned server — backup and restoration gate

This package must be run only by the authorized server administrator. It does not provision Proxmox or change production DNS. MOTO TECH and education projects excluded.

## 1. Inventory, isolated VM
Use a new Linux VM, not the existing MOTO TECH VM. Verify physical storage topology and free capacity first; no assumed RAID level. Record OS, Docker and PostgreSQL versions and pin a compatible self-hosted Supabase release. Keep private network access only and block outbound integrations until tests pass. Disable cron/webhooks/email/public intake/JARVIS/MoySklad in restored environment before allowing processes to run. Inspect stored endpoints and scheduled jobs.

## 2. Database snapshot
Use a PostgreSQL direct/session connection appropriate for pg_dump, matching client version. Set up a local libpq service named a4-source and protected pgpass (mode 600); no URL/password in Git or chat. Confirm source identity independently. Run on a trusted host with encrypted disk and adequate space.
```bash
install -d -m 700 /var/backups/a4-stage
PGSERVICE=a4-source bash deploy/owned-server/backup-db.sh --snapshot /var/backups/a4-stage
bash deploy/owned-server/verify-backup.sh /var/backups/a4-stage/<snapshot-directory>
```
The raw custom-format archive is an additional logical snapshot for inspection, not an automatically compatible self-hosted Supabase restore. Do not pipe it into a live database. It may contain sensitive rows and function definitions. Protect and encrypt copies; store separately from the VM and repository. No passwords in manifests. Use the supported Supabase cloud-to-self-hosted procedure for roles, schema and data, including managed schemas and customizations; check versions and extension compatibility. Reference: https://supabase.com/docs/guides/self-hosting/restore-from-platform

## 3. Other data
Export role definitions securely, auth users/identities/password hashes through supported procedure, custom grants/RLS/RPC/extension inventory, migration history, project settings. Keep secrets in restricted secret store, rotate new environment credentials; do not copy cloud tokens into staging. Explicitly inventory Storage buckets, objects, size, content hashes and metadata; export object bytes using supported Storage API/transfer tooling (not just database SQL). Preserve object paths, privacy and metadata. Verify counts, sizes and sampled hashes. Avoid copying storage metadata alone without corresponding bytes. Source database and Storage snapshots may differ in time; use maintenance window for final consistent copy. No automated file transfer included.

## 4. Restoration
Restore only into a disposable isolated target, inspect SQL, roles and managed schemas first. Disable outbound network and scheduled jobs before restoration; verify no jobs enabled afterwards. Never run destructive restore flags against an existing application database. Verify restore log, extensions, constraints, auth sign-in with test users, RLS cross-tenant negatives, order file download, queue/idempotency and finance reconciliation with synthetic fixtures. If real data used in isolated clone, restrict access and sanitize where feasible. Health check alone insufficient.

## 5. Release candidates
3D-ARTPRINT PR #441 (9 checks), cashier #442 (10 checks), financial API #428 (8 checks). These are separate candidates, not merged or deployed. Keep scope guard; combined runtime test requires staging-only source composition. Database risks documented in #439 and #440. No production migration is included.

## 6. Required evidence
- Verified encrypted database snapshot and separate Storage backup; off-host copy.
- Successful isolated restore with matching counts, auth and file checks.
- No production endpoints/integration keys in staging UI or server.
- Regression checks for cashier/production/finance and tenant access; negative tests.
- Final documented cutover/rollback plan; no DNS change before explicit acceptance.

Neither backup script nor archive verification establishes that a restore works. Actual source export and restore still require server/database credentials and a suitable isolated VM.
