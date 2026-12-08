# Reviewer rollout for PRC, Guide requests and presentation panels

## Compatibility evidence

On December 8 the read-only local smartpro_dev snapshot on PostgreSQL 16.15 contained 105 projects. None had an exact PRC decision. One had downstream activity that would prevent installing candidate 068. One Guide supervised one active team and there were zero future Guide terms. Markers for 066 through 070 were absent. The other 104 projects can continue the pre-PRC submission path under the new rules. These counts describe the local database only.

## Before a reviewer change

1. Obtain clearance for the named reviewer database and deployment revision. Record the running commit, PostgreSQL major, owner identity, runtime role, enabled services and private file store. Compare the reviewer's migration lineage with main by definitions and checksums. Matching numeric prefixes alone are insufficient.
2. Run `psql -X -v ON_ERROR_STOP=1 -f proposals/curriculum/preflight_prc_066_070.sql` through a read-only connection to the confirmed target. Preserve its restricted output. Missing prerequisite relations, unexpected marker combinations, existing downstream projects without exact evidence, future Guide assignments or more than two existing active teams require investigation. Bring affected project histories to the department. A published result or an existing Guide is insufficient evidence of PRC approval.
3. Verify a paired database and private-document backup using the server-major versions of pg_dump and pg_restore. Restore to an isolated target. Compare historical terms, decision and release counts, actor attribution and private file hashes. Record restoration time and the accepted recovery point. Test the exact proposed application revision on that copy.
4. Freeze academic writes before capturing the final backup and repeating preflight. Apply only missing, reviewed, lineage-compatible candidates as owner in order 066–073, stopping at the first error. Each file owns its transaction. Candidate 068 can reject a rollout after 066/067 have already committed. Keep traffic closed while reconciling. The application runtime must lack table writes on committee evidence, Guide requests and panel history.
5. Check Student submission and Guide receipts, committee preview, recorder authorization, Coordinator scheduling, scoped Faculty marking and read-only governance. Inspect the latest release, source documents and assignment counts. Reopen only after the responsible reviewer accepts these checks.

## Rollback and recovery

Before writes resume, return to the captured application revision and independently restored database/private-store pair. Verify evidence counts and file digests before switching traffic. Preserve the failed target for diagnosis. After traffic resumes, first suspend writes and preserve a new paired snapshot. Prefer a tested forward correction. Recovery to an earlier point needs explicit approval, reconciliation of every intervening academic action and verified recovery of corresponding private bytes. Reverting only the frontend cannot undo database triggers, privileges or assignment changes.
