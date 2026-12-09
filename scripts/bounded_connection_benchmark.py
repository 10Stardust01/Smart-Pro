"""Bounded loopback-only connection reuse comparison on the real WSGI server."""
import json
import math
import os
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.request import Request,urlopen
from urllib.error import HTTPError,URLError

import psycopg

from test_workspace_delivery import ALIASES,ROOT,BASE,browsers,graph

WRAPPER="""from django.db.backends.signals import connection_created
def count(sender, **kwargs):
    print('TEST_DATABASE_CONNECTION_CREATED', flush=True)
connection_created.connect(count, weak=False)
from smartpro.wsgi import application
"""


def run(age,env,owner,name,full=False):
    assert name.startswith('smartpro_test_demo_acceptance_delivery_')
    with tempfile.TemporaryDirectory(prefix='smartpro-connection-test-') as folder:
        Path(folder,'connection_probe.py').write_text(WRAPPER)
        log=Path(folder,'gunicorn.log')
        process_env=dict(env,SMARTPRO_DB_CONN_MAX_AGE=str(age),
                         PYTHONPATH=folder+os.pathsep+str(ROOT/'backend'))
        with log.open('w') as output:
            server=subprocess.Popen([sys.executable,'-m','gunicorn','connection_probe:application',
                '--bind','127.0.0.1:8765','--workers','1','--threads','4','--timeout','90'],
                cwd=ROOT,env=process_env,stdout=output,stderr=output)
            def request(path,alias=None,role=None):
                headers={}
                if alias:headers['X-Demo-User']=alias
                if role:headers['X-Smartpro-Role']=role
                try:
                    with urlopen(Request(BASE+path,headers=headers),timeout=15) as r:
                        return r.status,json.loads(r.read())
                except HTTPError as e:return e.code,None
            try:
                for _ in range(100):
                    if server.poll() is not None:raise RuntimeError('Gunicorn exited')
                    try:
                        if request('/health/live')[0]==200:break
                    except (URLError,TimeoutError):time.sleep(.2)
                else:raise RuntimeError('Gunicorn did not start')
                values=[]
                # Five active identities interleaved, not a cached identity.
                for _ in range(6):
                    for alias,role in ALIASES:
                        start=time.perf_counter()
                        status,body=request('/api/v1/workspace',alias,role)
                        values.append(round((time.perf_counter()-start)*1000,2))
                        assert status==200 and body['activeRole']==role,(role,status)
                        assert body['actor']['id']
                        from_id=next(a for a,r in ALIASES if r==role)
                        assert from_id==alias
                        # Never allow a staff endpoint to inherit the previous identity.
                        status,_=request('/api/v1/me/student-home',alias,role)
                        if role!='Student':assert status in (401,403),(role,status)
                        else:assert status==200,status
                assert request('/api/v1/workspace')[0] in (401,403)
                assert request('/api/v1/workspace','student-a','Admin')[0] in (401,403)
                connections=log.read_text().count('TEST_DATABASE_CONNECTION_CREATED')
                with psycopg.connect(**dict(owner,dbname=name),autocommit=True) as db:
                    active,idle_tx=db.execute("""SELECT count(*) FILTER(WHERE usename='smartpro_api'),
                        count(*) FILTER(WHERE usename='smartpro_api' AND state='idle in transaction')
                        FROM pg_stat_activity WHERE datname=current_database()""").fetchone()
                assert active<=4 and idle_tx==0,(active,idle_tx)
                result={'connection_age':age,'connections_created':connections,
                        'active_application_connections':active,'idle_in_transaction':idle_tx,
                        'workspace_samples':len(values),'median_ms':statistics.median(values),
                        'p95_ms':sorted(values)[math.ceil(.95*len(values))-1]}
                print('DB_CONNECTION_BENCHMARK '+json.dumps(result),flush=True)
                if full:
                    graph()
                    browsers(owner,name)
                return result
            finally:
                server.terminate()
                try:server.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    server.kill()
                    server.wait()
                if server.returncode not in (0,-15):print('TEST_WSGI_EXIT',server.returncode,flush=True)


def compare(env,owner,name):
    baseline=run(0,env,owner,name)
    candidate=run(30,env,owner,name,full=True)
    assert candidate['connections_created']<baseline['connections_created']/2,(baseline,candidate)
    print('PASS_BOUNDED_CONNECTION_REUSE_AND_FIVE_ROLE_CONTRACTS',flush=True)
