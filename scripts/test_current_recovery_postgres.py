"""Real PostgreSQL 16 snapshot/restore test, exclusively disposable CI databases."""
import hashlib
import os
from pathlib import Path
import tempfile
from unittest.mock import patch
from uuid import uuid4

import psycopg
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict, make_conninfo
import current_paired_recovery as recovery

def run():
    opts = conninfo_to_dict(os.environ["DATABASE_ADMIN_URL"])
    assert os.environ.get("ALLOW_SMARTPRO_TEST_DB") == "YES"
    assert opts["host"] == "127.0.0.1" and opts["dbname"] == "smartpro_test"
    assert opts["user"] == "smartpro_owner" and not opts.get("hostaddr") and not opts.get("service")
    suffix = uuid4().hex[:12]
    names = ["smartpro_test_recovery_source_" + suffix, "smartpro_test_recovery_target_" + suffix]
    with psycopg.connect(**opts, autocommit=True) as admin:
        for name in names:
            admin.execute(sql.SQL("CREATE DATABASE {} TEMPLATE template0").format(sql.Identifier(name)))
    src, dst = [dict(opts, dbname=name) for name in names]
    key = "12345678-1234-1234-1234-123456789abc.pdf"
    raw = b"%PDF-1.4\nSynthetic PostgreSQL recovery test\n%%EOF"
    sha = hashlib.sha256(raw).hexdigest()
    try:
        with psycopg.connect(**src, autocommit=True) as db:
            db.execute("CREATE TABLE projects(id integer PRIMARY KEY)")
            db.execute("CREATE TABLE course_final_results(id integer PRIMARY KEY)")
            db.execute("CREATE TABLE audit_events(id integer PRIMARY KEY, at timestamptz)")
            db.execute("CREATE TABLE file_assets(id integer PRIMARY KEY, storage_key text, sha256 text, size_bytes bigint, upload_status text)")
            db.execute("CREATE TABLE document_versions(id integer PRIMARY KEY, file_asset_id integer REFERENCES file_assets(id))")
            db.execute("INSERT INTO projects VALUES (1)")
            db.execute("INSERT INTO audit_events VALUES (1, '2026-12-10T12:00:00Z')")
            db.execute("INSERT INTO file_assets VALUES (1,%s,%s,%s,'READY')", (key, sha, len(raw)))
            original = recovery.pg_command
            def concurrent_write(program, settings, *args):
                if program == "pg_dump":
                    with psycopg.connect(**src, autocommit=True) as writer:
                        writer.execute("INSERT INTO projects VALUES (2)")
                return original(program, settings, *args)
            with tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                dump = root / "reviewer.dump"
                with patch.object(recovery, "pg_command", side_effect=concurrent_write):
                    captured = recovery.capture_database(db, src, dump)
                assert db.execute("SELECT count(*) FROM projects").fetchone()[0] == 2
                assert captured[0]["projects"] == 1
                assert captured[0]["assets"] == 1
                recovery.restore_database(make_conninfo(**dst), dst, dump, captured)
                recovery.copy_objects(captured[2], root, lambda _: raw)
                assert (root / "restored-files" / key).read_bytes() == raw
                with psycopg.connect(**dst, autocommit=True) as restored:
                    assert restored.execute("SELECT count(*) FROM projects").fetchone()[0] == 1
        print("PASS_CURRENT_RECOVERY_POSTGRES_SNAPSHOT_AND_OBJECT_COPY", flush=True)
    finally:
        # These unique names were created solely in the guarded CI container.
        with psycopg.connect(**opts, autocommit=True) as admin:
            for name in names:
                admin.execute(sql.SQL("DROP DATABASE {}").format(sql.Identifier(name)))

if __name__ == "__main__":
    run()
