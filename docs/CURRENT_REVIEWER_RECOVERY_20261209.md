# Current reviewer recovery — 9 December 2026

This branch is a **manual, read-only recovery drill**, not a release or a migration.
The previously successful November 125-project/41-PDF checkpoint is historical.
The current preflight found 106 projects, 66 READY assets (12,362,707 bytes),
111 public tables and 1 owner-only archive table with 1,152 archived rows.
Only three READY assets are linked to current document versions. The private
bucket contains exactly 66 objects, all keys and sizes match READY metadata.
The 63 other retained objects must not be deleted or omitted.

The existing manually dispatched recovery workflow is adapted on this branch.
Select `verification/current-paired-recovery-20261209` and provide
`RESTORE_TO_LOCAL_POSTGRES_ONLY`. The existing encrypted recovery database URL
must identify the confirmed current reviewer direct endpoint and database.
Configure the two named storage secrets using separately scoped credentials
with read-only list/get access to the existing private bucket; never paste them
into a chat, commit or workflow input. Their presence has not been verified.
No automatic trigger or secrets retrieval is introduced.

The script pins the approved host and DB and a local-only destination, checks
the known archive and READY manifest digests, exports a consistent read-only
snapshot, restores both schemas into disposable PostgreSQL 16, checks every
table row-hash multiset, lists all private bucket objects, verifies every byte
against the restored DB manifest, copies into an independent local directory,
rehashes the copy, and compares the original DB again. It fails closed if the
checkpoint changed. No dumps, PDFs, signed URLs, keys or credentials are logged
or retained as Actions artifacts. This validates an ephemeral restore drill,
not a durable retained disaster-recovery backup, owner/grant restoration,
production RTO/RPO, or a deployed application. Before rollout, freeze writes,
verify a securely retained recovery pair and confirm grants and exact target.

The connector can inspect CI but has no workflow-dispatch action. Manual launch
is required. Candidate 074 and the live reviewer remain unchanged.

The current catalog includes btree_gist 1.7 and plpgsql 1.0, 641 public constraints and 408 public routines. The recovery uses a complete logical dump, including extensions, and compares the catalog after restore. A separate branch-only offline workflow exercises synthetic manifest and object failures and connection guards. It has no live secrets or hosted access.
