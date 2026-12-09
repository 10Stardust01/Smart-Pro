"""Current reviewer recovery drill; local destination only, no private artifacts."""
import hashlib
import os
import re
import shutil
import sys
import tempfile
from pathlib import Path

import boto3
import psycopg
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict

from full_paired_db_restore import must, safe_subprocess

SOURCE_HOST = "ep-delicate-tooth-b3x8g5uu.c-4.ap-southeast-1.aws.neon.tech"
SOURCE_DB = "smartpro_staging"
STORAGE_ENDPOINT = "https://br-solitary-cherry-b3lygsgt.storage.c-4.ap-southeast-1.aws.neon.tech"
BUCKET = "smartpro-documents"
SCHEMAS = ("public", "smartpro_cleanup_archive_20261208")
EXPECTED = {"projects": 106, "assets": 66, "archive_rows": 1152, "tables": 112}
EXPECTED_BUCKET = "04ea895a2aec0fbc302ffcb76821078b"
EXPECTED_ARCHIVE = "7e0b81b752c848094ff21852b097246c"
MAX_OBJECT_BYTES = 20 * 1024 * 1024
MAX_TOTAL_BYTES = 64 * 1024 * 1024


def digest_rows(db):
    relations = db.execute("""
        SELECT n.nspname, c.relname FROM pg_class c
        JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE c.relkind IN ('r','p') AND n.nspname=ANY(%s)
        ORDER BY 1,2
    """, (list(SCHEMAS),)).fetchall()
    result = {}
    for schema, name in relations:
        query = sql.SQL("""
            SELECT count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'|'
              ORDER BY md5(to_jsonb(t)::text)),'__EMPTY__'))
            FROM {}.{} t
        """).format(sql.Identifier(schema), sql.Identifier(name))
        result[(schema, name)] = db.execute(query).fetchone()
    return result


def asset_manifest(db):
    return [(k, int(n), h) for k, n, h in db.execute("""
        SELECT storage_key,size_bytes,btrim(sha256)
        FROM public.file_assets WHERE upload_status='READY'
        ORDER BY storage_key
    """).fetchall()]


def manifest_digest(rows):
    return hashlib.md5("|".join(f"{k}:{h}:{n}" for k,n,h in sorted(rows)).encode()).hexdigest()


def verify_manifest(rows):
    must(len(rows) == EXPECTED["assets"], "Unexpected asset count")
    must(len({k for k,_,_ in rows}) == len(rows), "Duplicate storage key")
    must(all(re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf",k)
             and re.fullmatch(r"[0-9a-f]{64}",h) and 0<n<=MAX_OBJECT_BYTES
             for k,n,h in rows), "Unexpected asset metadata")
    must(sum(n for _,n,_ in rows)<=MAX_TOTAL_BYTES, "Recovery byte bound exceeded")
    must(manifest_digest(rows)==EXPECTED_BUCKET, "Reviewed bucket manifest changed")


def check_checkpoint(rows, assets):
    must(len(rows)==EXPECTED["tables"], "Unexpected table count")
    must(rows[("public","projects")][0]==EXPECTED["projects"], "Project population changed")
    must(rows[(SCHEMAS[1],"removed_rows")]==(EXPECTED["archive_rows"],EXPECTED_ARCHIVE),
         "Cleanup archive changed")
    verify_manifest(assets)


def check_connections(source, dest):
    src=conninfo_to_dict(source)
    dst=conninfo_to_dict(dest)
    must(not any(key in src or key in dst for key in ("hostaddr","service","servicefile","options")),
         "Connection routing overrides not allowed")
    must(src.get("host")==SOURCE_HOST and src.get("dbname")==SOURCE_DB,
         "Recovery source does not match approved reviewer endpoint")
    must(src.get("sslmode") in ("require","verify-ca","verify-full"), "Source TLS required")
    must(dst.get("host")=="127.0.0.1" and dst.get("port")=="55432"
         and dst.get("dbname")=="smartpro_recovery" and dst.get("user")=="postgres",
         "Destination must be disposable local PostgreSQL")


def catalog(db):
    extensions=db.execute("SELECT extname,extversion FROM pg_extension ORDER BY extname").fetchall()
    schemas=db.execute("""
        SELECT nspname FROM pg_namespace
        WHERE nspname NOT LIKE 'pg_%' AND nspname<>'information_schema'
        ORDER BY nspname
    """).fetchall()
    constraints=db.execute("SELECT count(*) FROM pg_constraint WHERE connamespace='public'::regnamespace").fetchone()[0]
    routines=db.execute("SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace").fetchone()[0]
    return extensions,schemas,constraints,routines


def run_pg_client(command, root):
    # Use the already-present PostgreSQL 16 service image. No apt or extra
    # database service. Keep the dump in the existing private temporary folder.
    must(command[0] in ("pg_dump","pg_restore"), "Unexpected PostgreSQL utility")
    if os.getenv("SMARTPRO_RECOVERY_PG_CONTAINER")=="YES":
        root=str(root.resolve())
        command=["docker","run","--rm","--pull=never","--network=host",
                 "--user",f"{os.getuid()}:{os.getgid()}",
                 "--mount",f"type=bind,source={root},target={root}",
                 "postgres:16",*command]
    safe_subprocess(command,300)


def restore_db(source, dest, root):
    archive=root/"db.dump"
    with psycopg.connect(source, connect_timeout=15, autocommit=True) as db:
        db.execute("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
        rows=digest_rows(db)
        assets=asset_manifest(db)
        check_checkpoint(rows,assets)
        source_catalog=catalog(db)
        must(source_catalog==([("btree_gist","1.7"),("plpgsql","1.0")],
                              [(name,) for name in sorted(SCHEMAS)],641,408),
             "Reviewer catalog checkpoint changed")
        snapshot=db.execute("SELECT pg_export_snapshot()").fetchone()[0]
        run_pg_client(["pg_dump","--dbname="+source,"--snapshot="+snapshot,
                       "--format=custom","--no-owner","--no-acl","--file="+str(archive)],root)
        db.execute("COMMIT")
    must(archive.is_file() and archive.stat().st_size>1024,"Dump empty")
    run_pg_client(["pg_restore","--dbname="+dest,"--no-owner","--no-acl",
                   "--exit-on-error",str(archive)],root)
    with psycopg.connect(dest,connect_timeout=10,autocommit=True) as restored:
        must(digest_rows(restored)==rows and asset_manifest(restored)==assets,
             "Restored database differs")
        must(catalog(restored)==source_catalog,"Restored catalog differs")
    print("PASS_CURRENT_DB_RESTORE tables=112 archive_rows=1152 all_table_hashes_match=true",flush=True)
    return rows,assets


def restore_objects(assets, root):
    key=os.getenv("SMARTPRO_RECOVERY_STORAGE_ACCESS_KEY_ID","")
    secret=os.getenv("SMARTPRO_RECOVERY_STORAGE_SECRET_ACCESS_KEY","")
    must(bool(key and secret),"Read-only storage recovery secrets not configured")
    from botocore.config import Config
    client=boto3.client("s3",endpoint_url=STORAGE_ENDPOINT,region_name="ap-southeast-1",
        aws_access_key_id=key,aws_secret_access_key=secret,
        config=Config(signature_version="s3v4",s3={"addressing_style":"path"},
                      connect_timeout=10,read_timeout=30,retries={"max_attempts":2}))
    actual={}
    for page in client.get_paginator("list_objects_v2").paginate(Bucket=BUCKET,
                      PaginationConfig={"MaxItems":1000}):
        for obj in page.get("Contents",[]):
            must(obj["Key"] not in actual,"Duplicate listed object")
            actual[obj["Key"]]=obj["Size"]
    must(actual=={k:n for k,n,_ in assets},"Bucket inventory differs")
    originals=root/"originals"
    restored=root/"restored-objects"
    originals.mkdir(mode=0o700)
    restored.mkdir(mode=0o700)
    for k,n,h in assets:
        response=client.get_object(Bucket=BUCKET,Key=k)
        body=response["Body"]
        try:
            with (originals/k).open("wb") as out:
                total=0
                digest=hashlib.sha256()
                while chunk:=body.read(65536):
                    total+=len(chunk)
                    must(total<=n,"Object exceeds expected size")
                    digest.update(chunk)
                    out.write(chunk)
            must(total==n and digest.hexdigest()==h,"Original object hash mismatch")
        finally:
            body.close()
        shutil.copyfile(originals/k,restored/k)
        with (restored/k).open("rb") as copied:
            must((restored/k).stat().st_size==n and hashlib.file_digest(copied,"sha256").hexdigest()==h,
                 "Fresh object restore mismatch")
    print(f"PASS_CURRENT_PRIVATE_OBJECT_RESTORE files={len(assets)} bytes={sum(n for _,n,_ in assets)} all_sha256_match=true",flush=True)


def run():
    must(os.getenv("SMARTPRO_PAIRED_RESTORE_APPROVAL")=="RESTORE_TO_LOCAL_POSTGRES_ONLY",
         "Explicit manual approval required")
    source=os.getenv("SMARTPRO_RECOVERY_DATABASE_URL","")
    dest=os.getenv("SMARTPRO_RECOVERY_LOCAL_URL","")
    check_connections(source,dest)
    must(bool(os.getenv("SMARTPRO_RECOVERY_STORAGE_ACCESS_KEY_ID") and
              os.getenv("SMARTPRO_RECOVERY_STORAGE_SECRET_ACCESS_KEY")),
         "Read-only storage recovery secrets not configured")
    with tempfile.TemporaryDirectory(prefix="smartpro-current-private-recovery-") as folder:
        root=Path(folder)
        rows,assets=restore_db(source,dest,root)
        restore_objects(assets,root)
        with psycopg.connect(source,connect_timeout=15,autocommit=True) as db:
            db.execute("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
            must(digest_rows(db)==rows and asset_manifest(db)==assets,
                 "Source changed during recovery; repeat at a frozen checkpoint")
            db.execute("COMMIT")
        print("PASS_CURRENT_PAIRED_RECOVERY source_unchanged=true no_private_artifacts=true temporary_drill_only=true",flush=True)


if __name__=="__main__":
    if sys.argv[1:]==["--self-test"]:
        assert manifest_digest([("b",15,"0"*64),("a",10,"f"*64)])==hashlib.md5(
            ("a:"+"f"*64+":10|b:"+"0"*64+":15").encode()).hexdigest()
        check_connections("postgresql://owner@"+SOURCE_HOST+"/"+SOURCE_DB+"?sslmode=require",
                          "postgresql://postgres@127.0.0.1:55432/smartpro_recovery")
        for invalid in ("postgresql://owner@other.neon.tech/"+SOURCE_DB+"?sslmode=require",
                        "postgresql://owner@"+SOURCE_HOST+"/"+SOURCE_DB+"?sslmode=disable"):
            try:
                check_connections(invalid,"postgresql://postgres@127.0.0.1:55432/smartpro_recovery")
            except RuntimeError:
                pass
            else:
                raise AssertionError("Unsafe source accepted")
        print("PASS_CURRENT_RECOVERY_OFFLINE_GUARDS no_network=true",flush=True)
    elif sys.argv[1:]:
        sys.exit("Only --self-test or explicitly approved recovery")
    else:
        try:
            run()
        except Exception as exc:
            # Do not print URLs, connection strings, object keys or private bytes.
            print("CURRENT_RECOVERY_BLOCKED "+type(exc).__name__+"; confidential details omitted",file=sys.stderr)
            sys.exit(1)
