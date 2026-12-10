"""Current reviewer DB and private object recovery to an operator-owned local disk.

No live mutation, no cloud archive, no automatic migration. Requires direct
source credentials and read-only access to the existing private S3 bucket.
Keep the verified bundle on an encrypted volume outside the checkout.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

import psycopg
from psycopg.conninfo import conninfo_to_dict, make_conninfo

from full_paired_db_restore import inventory, table_hashes
from verify_hosted_pdf_recovery import KEY, SHA, MAX_BYTES, verify_and_copy

ROOT = Path(__file__).resolve().parents[1]
APPROVAL = "BACKUP_REVIEWER_TO_LOCAL_DISK_ONLY"

def require(ok, message):
    if not ok:
        raise RuntimeError(message)

def validate_manifest(rows):
    objects = []
    seen = set()
    for key, digest, size in rows:
        require(isinstance(key, str) and KEY.fullmatch(key) and key not in seen,
                "Invalid or repeated object key")
        require(isinstance(digest, str) and SHA.fullmatch(digest),
                "Invalid database SHA-256")
        require(type(size) is int and 0 < size <= MAX_BYTES, "Invalid object size")
        seen.add(key)
        objects.append({"key": key, "sha256": digest, "size_bytes": size})
    return objects

def manifest(db):
    rows = db.execute("""SELECT storage_key, sha256::text, size_bytes
        FROM public.file_assets WHERE upload_status='READY' ORDER BY storage_key""").fetchall()
    return validate_manifest(rows)

def connection_settings(source, dest):
    a, b = conninfo_to_dict(source), conninfo_to_dict(dest)
    host = a.get("host", "")
    require(host.endswith(".neon.tech") and "-pooler" not in host
            and a.get("dbname") == "smartpro_staging"
            and a.get("sslmode") in ("require", "verify-ca", "verify-full")
            and not a.get("hostaddr") and not a.get("service"),
            "Source must be direct TLS Neon reviewer staging")
    require(b.get("host") == "127.0.0.1"
            and b.get("dbname", "").startswith("smartpro_recovery")
            and b.get("user") == "postgres"
            and not b.get("hostaddr") and not b.get("service"),
            "Destination must be a disposable loopback recovery database")
    return a, b

def pg_command(program, settings, *args):
    # Supply the password to the child only, not its command line or logs.
    opts = dict(settings)
    env = dict(os.environ)
    env.pop("PGPASSWORD", None)
    if "password" in opts:
        env["PGPASSWORD"] = opts.pop("password")
    result = subprocess.run([program, "--dbname=" + make_conninfo(**opts), *args],
                            env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            check=False, timeout=300)
    require(result.returncode == 0, "Private PostgreSQL command failed")

def private_write(path, data):
    with path.open("xb") as handle:
        os.chmod(path, 0o600)
        handle.write(data)

def copy_objects(objects, root, reader):
    originals = root / "originals"
    originals.mkdir(mode=0o700)
    mf = root / "manifest.json"
    private_write(mf, json.dumps({"objects": objects}, indent=2).encode())
    for item in objects:
        content = reader(item["key"])
        require(len(content) == item["size_bytes"] and
                hashlib.sha256(content).hexdigest() == item["sha256"],
                "Private object does not match the captured database")
        private_write(originals / item["key"], content)
    if objects:
        receipt = verify_and_copy(mf, originals, root / "restored-files")
        require(receipt["count"] == len(objects), "Independent copy incomplete")
    else:
        (root / "restored-files").mkdir(mode=0o700)

def capture_database(db, settings, dump):
    """The inventory and dump must observe exactly the same MVCC snapshot."""
    with db.transaction():
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        db.execute("SET LOCAL TIME ZONE 'UTC'")
        snapshot = db.execute("SELECT pg_export_snapshot()").fetchone()[0]
        before = inventory(db)
        hashes = table_hashes(db)
        objects = manifest(db)
        require(len(objects) == before["assets"], "Incomplete READY manifest")
        pg_command("pg_dump", settings, "--snapshot=" + snapshot,
                   "--format=custom", "--file=" + str(dump))
    require(dump.is_file() and dump.stat().st_size > 1024, "Dump missing or empty")
    os.chmod(dump, 0o600)
    return before, hashes, objects

def restore_database(dest, settings, dump, expected):
    before, hashes, objects = expected
    pg_command("pg_restore", settings, "--no-owner", "--no-acl",
               "--single-transaction", "--exit-on-error", str(dump))
    with psycopg.connect(dest, connect_timeout=10, autocommit=True) as restored:
        restored.execute("SET TIME ZONE 'UTC'")
        require(inventory(restored) == before and table_hashes(restored) == hashes,
                "Independent database restore differs from captured snapshot")
        require(manifest(restored) == objects, "Restored object manifest differs")

def run(output):
    require(os.getenv("SMARTPRO_LOCAL_RECOVERY_APPROVAL") == APPROVAL,
            "Explicit local recovery approval required")
    source = os.environ["SMARTPRO_RECOVERY_DATABASE_URL"]
    dest = os.environ["SMARTPRO_RECOVERY_LOCAL_URL"]
    src_opts, dst_opts = connection_settings(source, dest)
    require(os.getenv("SMARTPRO_S3_BUCKET") == "smartpro-documents",
            "Expected existing private reviewer bucket")
    require(os.getenv("SMARTPRO_S3_ENDPOINT_URL", "").startswith("https://"),
            "Private storage requires HTTPS")
    sys.path.insert(0, str(ROOT / "backend"))
    from smartpro import private_storage
    require(private_storage.config_ready(), "Private storage credentials required")
    target = Path(output).expanduser().absolute()
    require(not target.exists() and not target.is_symlink(), "Use a new recovery directory")
    parent = target.parent.resolve(strict=True)
    target = parent / target.name
    require(parent != ROOT and ROOT not in parent.parents, "Keep backup outside checkout")
    require(os.name == "posix", "Use a POSIX local encrypted volume")
    require(parent.stat().st_mode & 0o077 == 0, "Recovery parent must be private (0700)")
    with psycopg.connect(dest, connect_timeout=10, autocommit=True) as local:
        dbname, address, version = local.execute(
            "SELECT current_database(), host(inet_server_addr()), current_setting('server_version_num')::int").fetchone()
        require(dbname == dst_opts["dbname"] and address == "127.0.0.1"
                and 160000 <= version < 170000, "Destination must be local PostgreSQL 16")
        require(local.execute("SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'").fetchone()[0] == 0,
                "Destination database must be empty")
    # Keep incomplete bundles in a private temporary folder only. Never publish
    # a success receipt until the database and every READY object have matched.
    with tempfile.TemporaryDirectory(prefix=".smartpro-recovery-", dir=parent) as tmp:
        root = Path(tmp)
        dump = root / "reviewer.dump"
        with psycopg.connect(source, connect_timeout=15, autocommit=True) as db:
            require(db.execute("SELECT current_database()").fetchone()[0] == "smartpro_staging",
                    "Unexpected source database")
            require(160000 <= int(db.execute("SHOW server_version_num").fetchone()[0]) < 170000,
                    "Expected PostgreSQL 16 source")
            expected = capture_database(db, src_opts, dump)
        before, rows_before, objects = expected
        restore_database(dest, dst_opts, dump, expected)
        copy_objects(objects, root, private_storage.read)
        with dump.open("rb") as stream:
            dump_sha = hashlib.file_digest(stream, "sha256").hexdigest()
        receipt = {"result": "PASS_CURRENT_PAIRED_LOCAL_RECOVERY",
                   "inventory": before, "table_hashes": rows_before,
                   "objects": len(objects), "bytes": sum(o["size_bytes"] for o in objects),
                   "dump_sha256": dump_sha,
                   "local_restore_ignores_owner_acl": True}
        private_write(root / "receipt.json", json.dumps(receipt, indent=2).encode())
        require(not target.exists() and not target.is_symlink(), "Backup destination appeared")
        # Same private parent filesystem; preserve the verified bundle locally.
        root.rename(target)
        print("PASS_CURRENT_PAIRED_LOCAL_RECOVERY tables=%d objects=%d bytes=%d" %
              (len(rows_before), len(objects), receipt["bytes"]), flush=True)

def self_test():
    key = "12345678-1234-1234-1234-123456789abc.pdf"
    content = b"%PDF-1.4\nSynthetic recovery fixture\n%%EOF"
    item = (key, hashlib.sha256(content).hexdigest(), len(content))
    assert len(validate_manifest([item])) == 1
    for rows in ([item, item], [("../bad.pdf", item[1], item[2])],
                 [(key, "bad", item[2])], [(key, item[1], 0)]):
        try:
            validate_manifest(rows)
        except RuntimeError:
            pass
        else:
            raise AssertionError("Unsafe manifest accepted")
    with tempfile.TemporaryDirectory() as d:
        copy_objects(validate_manifest([item]), Path(d), lambda _: content)
        assert (Path(d) / "restored-files" / key).read_bytes() == content
    with tempfile.TemporaryDirectory() as d:
        try:
            copy_objects(validate_manifest([item]), Path(d), lambda _: b"tampered")
        except RuntimeError:
            assert not (Path(d) / "restored-files").exists()
        else:
            raise AssertionError("Corrupt object accepted")
    print("PASS_CURRENT_RECOVERY_OFFLINE_GUARDS", flush=True)

if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--self-test"]:
            self_test()
        elif len(sys.argv) == 2:
            run(sys.argv[1])
        else:
            raise RuntimeError("Supply new local backup directory or --self-test")
    except Exception as exc:
        print("CURRENT_RECOVERY_BLOCKED " + type(exc).__name__ +
              "; confidential details intentionally omitted", file=sys.stderr)
        sys.exit(1)
