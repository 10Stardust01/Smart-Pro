"""Offline tests only: no live credentials, database or network."""
import hashlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import current_paired_recovery as recovery

KEY="00000000-0000-4000-8000-000000000001.pdf"
DATA=b"%PDF-1.4\nsynthetic\n%%EOF"
ASSETS=[(KEY,len(DATA),hashlib.sha256(DATA).hexdigest())]


class RecoveryTests(unittest.TestCase):
    def test_manifest_validation(self):
        with patch.object(recovery,"EXPECTED",{"assets":1}), patch.object(
                recovery,"EXPECTED_BUCKET",recovery.manifest_digest(ASSETS)):
            recovery.verify_manifest(ASSETS)
            for invalid in ([],[("../"+KEY,len(DATA),ASSETS[0][2])],
                            [(KEY,len(DATA),"0"*64)],[(KEY,0,ASSETS[0][2])]):
                with self.assertRaises(RuntimeError):
                    recovery.verify_manifest(invalid)

    def test_destination_routing_override_rejected(self):
        source="postgresql://owner@"+recovery.SOURCE_HOST+"/"+recovery.SOURCE_DB+"?sslmode=require"
        dest="postgresql://postgres@127.0.0.1:55432/smartpro_recovery"
        recovery.check_connections(source,dest)
        for suffix in ("?hostaddr=192.0.2.1","?service=other","?options=-c%20statement_timeout%3D1"):
            with self.assertRaises(RuntimeError):
                recovery.check_connections(source,dest+suffix)

    def fake_storage(self, data=DATA, objects=None):
        client=Mock()
        client.get_paginator.return_value.paginate.return_value=[
            {"Contents":objects if objects is not None else [{"Key":KEY,"Size":len(DATA)}]}]
        client.get_object.return_value={"Body":io.BytesIO(data)}
        return client

    def test_copy_and_rehash(self):
        with tempfile.TemporaryDirectory() as temp, patch.dict("os.environ",{
                "SMARTPRO_RECOVERY_STORAGE_ACCESS_KEY_ID":"synthetic",
                "SMARTPRO_RECOVERY_STORAGE_SECRET_ACCESS_KEY":"synthetic"}), patch.object(
                recovery.boto3,"client",return_value=self.fake_storage()):
            root=Path(temp)
            recovery.restore_objects(ASSETS,root)
            self.assertEqual((root/"restored-objects"/KEY).read_bytes(),DATA)

    def test_corrupt_or_missing_object_rejected(self):
        for client in (self.fake_storage(b"x"*len(DATA)),self.fake_storage(objects=[]),
                       self.fake_storage(DATA+b"extra")):
            with tempfile.TemporaryDirectory() as temp, patch.dict("os.environ",{
                    "SMARTPRO_RECOVERY_STORAGE_ACCESS_KEY_ID":"synthetic",
                    "SMARTPRO_RECOVERY_STORAGE_SECRET_ACCESS_KEY":"synthetic"}), patch.object(
                    recovery.boto3,"client",return_value=client):
                with self.assertRaises(RuntimeError):
                    recovery.restore_objects(ASSETS,Path(temp))

    def test_container_client_uses_local_mount(self):
        with tempfile.TemporaryDirectory() as temp, patch.dict("os.environ",{
                "SMARTPRO_RECOVERY_PG_CONTAINER":"YES"}), patch.object(
                recovery,"safe_subprocess") as run:
            root=Path(temp)
            recovery.run_pg_client(["pg_dump","--version"],root)
            command,timeout=run.call_args.args
            self.assertEqual(command[:5],["docker","run","--rm","--pull=never","--network=host"])
            self.assertIn("postgres:16",command)
            self.assertIn(f"type=bind,source={root.resolve()},target={root.resolve()}",command)
            self.assertEqual(command[-2:],["pg_dump","--version"])
            self.assertEqual(timeout,300)

    def test_missing_credentials_fails_before_db(self):
        with patch.dict("os.environ",{
                "SMARTPRO_PAIRED_RESTORE_APPROVAL":"RESTORE_TO_LOCAL_POSTGRES_ONLY",
                "SMARTPRO_RECOVERY_DATABASE_URL":"postgresql://owner@"+recovery.SOURCE_HOST+"/"+recovery.SOURCE_DB+"?sslmode=require",
                "SMARTPRO_RECOVERY_LOCAL_URL":"postgresql://postgres@127.0.0.1:55432/smartpro_recovery",
                "SMARTPRO_RECOVERY_STORAGE_ACCESS_KEY_ID":"",
                "SMARTPRO_RECOVERY_STORAGE_SECRET_ACCESS_KEY":""}), patch.object(
                    recovery,"restore_db") as db:
            with self.assertRaises(RuntimeError):
                recovery.run()
            db.assert_not_called()


if __name__=="__main__":
    unittest.main()
