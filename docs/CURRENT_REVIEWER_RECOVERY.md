# Current reviewer paired recovery (candidate 076 gate)

The historical November 12 independent local restore is preserved unchanged.
It does not establish recoverability of the December 10 dataset.

On December 10, read-only inventory of reviewer Neon main showed 106 projects,
111 public base tables and 66 READY file assets. Only 3 READY assets are linked
to document versions. All 66 metadata keys and sizes matched the private
`smartpro-documents` bucket listing. This is **not** a byte verification.
Do not delete the remaining assets or infer that they are safe to discard.

## Durable operator-owned recovery, no new cloud service

Use the existing `scripts/current_paired_recovery.py` on an authorized POSIX
computer (or WSL with a private encrypted Linux volume), not a disposable
runner if a durable recovery copy is required. Use PostgreSQL 16 client tools
and a separate, empty PostgreSQL 16 database named `smartpro_recovery...` on
127.0.0.1. Install the existing pinned backend Python dependencies. Keep all
secrets in the local secure environment, never in chat, command history,
GitHub workflow inputs or the repository.

Required environment settings (values not shown):

- `SMARTPRO_RECOVERY_DATABASE_URL`: direct TLS Neon reviewer connection
  authorized to read the database; not a pooler.
- `SMARTPRO_RECOVERY_LOCAL_URL`: local disposable restore database connection.
- Existing `SMARTPRO_S3_BUCKET` (`smartpro-documents`),
  `SMARTPRO_S3_ENDPOINT_URL`, `SMARTPRO_S3_ACCESS_KEY_ID`,
  `SMARTPRO_S3_SECRET_ACCESS_KEY` and optional `SMARTPRO_S3_REGION`.
  Use an appropriately restricted read-only storage credential where available.
- `SMARTPRO_LOCAL_RECOVERY_APPROVAL=BACKUP_REVIEWER_TO_LOCAL_DISK_ONLY`.

Run `python scripts/current_paired_recovery.py --self-test` first.
With an authorized maintenance window and a private encrypted parent directory
outside the repository (mode 0700), run:

```sh
python scripts/current_paired_recovery.py /path/to/private-volume/pre-076
```

The named destination must not exist. The script exports a repeatable-read
read-only PostgreSQL snapshot, uses the same snapshot for pg_dump and the
database inventory, restores into the separate local database and compares
all public table row-hash multisets and inventory. The dump retains ownership
and ACL definitions; local verification restores without applying owner/ACL.
Every READY private object is read directly via the existing S3 adapter and
checked against the captured SHA-256 and size, including assets that have no
document-version URL. An independent local copy is checked again. No live
academic commands or PDF access-audit API calls are required.

Only a successful run retains a local bundle with dump, manifests, original
and restored PDF bytes and receipt. Protect this bundle with encryption and
restricted access. A failed local restore may leave the disposable database
partially populated; do not point at or reset any live database. Use a new
empty local destination for another attempt.

## Migration gate

Before applying 076, verify receipt, current source fingerprints and approved
recovery point; freeze or coordinate intervening writes, and retain the
verified bundle. The operator must confirm actual recovery completion.
Local owner/ACL and separate hosted boot/authorization verification are
distinct from this data-and-byte recovery check. No private backup is uploaded
as a GitHub artifact. A transient CI drill is not a retained backup.
