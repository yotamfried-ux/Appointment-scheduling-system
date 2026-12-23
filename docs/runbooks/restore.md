# Restore from a backup

> **`d2r-shared-pg` is shared with other D2R projects. Never restore a backup onto it in place: that would take the other systems back in time too.** Restore to a new instance and copy only `tori_db`.

| What | Status |
|---|---|
| Logical backup and restore with all rules intact (`scripts/drills/restore.sh`) | see `docs/evidence/stage-19.md` |
| Automatic backups and point-in-time recovery of `d2r-shared-pg` | **NOT TESTED** – check with the first command below |
| A real restore from Cloud SQL | **NOT TESTED** – rehearse once before paying customers |

## 1. What exists
```bash
P="--project d2r-management"
gcloud sql instances describe d2r-shared-pg $P --format='yaml(settings.backupConfiguration)'
gcloud sql backups list --instance d2r-shared-pg $P
```
Every release that changes the database takes a backup first ("before tori <commit>").

## 2. Restore `tori_db`
1. Stop writes: pause the Cloud Scheduler jobs (`jobs.md`) and tell the businesses.
2. New instance: `gcloud sql instances clone d2r-shared-pg tori-restore --point-in-time '<UTC time>' $P` (needs point-in-time recovery), or create an instance and `gcloud sql backups restore <BACKUP_ID> --restore-instance tori-restore --backup-instance d2r-shared-pg $P`. It costs money while it exists.
3. Check the restored database, all through the Cloud SQL Auth Proxy:
   ```sql
   select count(*) from private.lint_violations();                      -- 0
   select max(filename) from private.schema_migrations;                 -- the last file in db/migrations
   select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relforcerowsecurity;   -- 0
   ```
4. `pg_dump -Fc` of `tori_db` from the restored instance; restore it next to the live one as `tori_db_restored`; compare the row counts of `businesses`, `customers`, `appointments`, `customer_payments`; then rename the databases. Keep the damaged one.
5. `/api/ready` is 200, one test booking, resume the jobs, delete `tori-restore`.

## 3. The hours between the backup and the incident
Resend keeps the messages that were sent: each has the reference (`TR-…`), business, service and time, so bookings of the missing hours can be entered again. Payments are at each business's own provider.
