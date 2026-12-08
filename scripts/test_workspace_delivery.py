"""Cold startup of the actual Django-served candidate, in disposable CI only."""
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.request import urlopen
from urllib.error import HTTPError, URLError
from uuid import uuid4

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo
from psycopg.rows import dict_row
from playwright.sync_api import sync_playwright
from department_demo import ROOT, TARGET, settings, install_documents
from db_setup import execute_file
from ci_course_direct_correction import prepare_template

BASE = "http://127.0.0.1:8765"
ALIASES = (("student-a","Student"),("faculty-a","Faculty"),("coordinator","Coordinator"),
           ("staff-policy","HOD"),("department-admin","Admin"))
IMPORT = re.compile(r"""(?:\bfrom\s*|\bimport\s*)['"][.]/([^'"]+[.]js)['"]""")

def graph():
    assert IMPORT.findall("import {x} from './example.js'; import './side-effect.js';")==["example.js","side-effect.js"]
    pending=["app.js"]
    visited=set()
    while pending:
        name=pending.pop()
        if name in visited:
            continue
        assert re.fullmatch(r"[a-zA-Z0-9_-]+[.]js",name), name
        with urlopen(BASE+"/demo-assets/"+name, timeout=10) as response:
            assert response.status==200
            assert response.headers.get_content_type()=="text/javascript", name
            assert response.headers["Cache-Control"]=="no-store"
            assert "script-src 'self'" in response.headers["Content-Security-Policy"]
            source=response.read().decode("utf-8")
        visited.add(name)
        pending.extend(IMPORT.findall(source))
    assert {"app.js","student-home.js","workspace-request.js"} <= visited
    for name in ("workspace-request.test.mjs","student-home.test.mjs","not-an-asset.js"):
        try:
            urlopen(BASE+"/demo-assets/"+name,timeout=10)
        except HTTPError as error:
            assert error.code==404
        else:
            raise AssertionError("Unexpectedly exposed asset "+name)
    print("PASS_DJANGO_MODULE_GRAPH modules="+str(len(visited)),flush=True)

def ready(page):
    page.locator("main#main[aria-busy=false]").wait_for(timeout=45000)

def browsers():
    with sync_playwright() as pw:
        browser=pw.chromium.launch()
        try:
            for alias,role in ALIASES:
                context=browser.new_context(viewport={"width":1280,"height":900})
                page=context.new_page()
                errors=[]
                page.on("pageerror",lambda _:errors.append("uncaught JavaScript exception"))
                page.on("requestfailed",lambda req:errors.append("failed asset "+req.url.split("/")[-1]) if "/demo-assets/" in req.url else None)
                page.on("response",lambda res:errors.append("asset HTTP "+str(res.status)) if "/demo-assets/" in res.url and res.status>=400 else None)
                try:
                    page.goto(BASE+"/",wait_until="domcontentloaded")
                    page.locator('[data-action="login"][data-alias="'+alias+'"]').click(timeout=45000)
                    picker=page.locator('[data-action="choose-role"][data-role="'+role+'"]')
                    picker.or_(page.locator("aside.sidebar nav")).first.wait_for(timeout=45000)
                    if picker.is_visible():
                        picker.click()
                    elif page.locator("#activeRole").count():
                        page.locator("#activeRole").select_option(role)
                    ready(page)
                    assert page.locator("aside.sidebar nav").is_visible(), role
                    assert page.locator("#main h1").is_visible(), role
                    assert page.locator(".nav-label").text_content().strip()==role+" workspace", role+": wrong active workspace"
                    assert page.locator("#main .error[role=alert]").count()==0, role+": landing error"
                    assert not errors,(role,errors)
                    print("PASS_DJANGO_COLD_START",role,flush=True)
                    if role=="Student":
                        member_calls=[]
                        def fail_membership(route):
                            member_calls.append(1)
                            route.abort("failed")
                        page.route("**/api/v1/me/memberships",fail_membership)
                        page.locator('aside.sidebar [data-go="results"]').click()
                        ready(page)
                        assert not member_calls, "Results loaded an unrelated membership dependency"
                        assert page.get_by_role("heading",name="My results").is_visible()
                        assert page.locator("#main .error[role=alert]").count()==0
                        print("PASS_STUDENT_RESULTS_INDEPENDENT_READ",flush=True)
                        page.locator('aside.sidebar [data-go="documents"]').click()
                        ready(page)
                        assert not member_calls, "Project library loaded an unrelated membership dependency"
                        assert page.locator(".project-work-library").is_visible()
                        assert page.get_by_role("button",name="Register a project").is_visible()
                        assert page.get_by_role("button",name="Project history").is_visible()
                        page.unroute("**/api/v1/me/memberships",fail_membership)
                        page.reload(wait_until="domcontentloaded")
                        ready(page)
                        assert page.locator(".project-work-library").is_visible()
                        page.set_viewport_size({"width":390,"height":844})
                        assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth+2")
                        page.set_viewport_size({"width":1280,"height":900})
                        print("PASS_STUDENT_PROJECT_LIBRARY_INDEPENDENT_RELOAD_MOBILE",flush=True)
                    if role=="HOD":
                        page.locator('aside.sidebar [data-go="department"]').click()
                        ready(page)
                        form=page.locator('[data-form="academic-policy"]')
                        form.locator('[name="quorum"]').fill("1")
                        form.locator('[name="aggregation"]').select_option("MEAN")
                        writes=[]
                        failures=[]
                        def policy_request(route):
                            if route.request.method=="POST":
                                result=route.fetch()
                                writes.append(result.status)
                                route.fulfill(response=result)
                            else:
                                route.continue_()
                        def workspace_request(route):
                            if writes and len(failures)<2:
                                failures.append(1)
                                route.abort("failed")
                            else:
                                route.continue_()
                        page.route("**/api/v1/academic/departments/*/policies",policy_request)
                        page.route("**/api/v1/workspace",workspace_request)
                        form.get_by_role("button",name="Create academic version").click()
                        ready(page)
                        assert len(writes)==1 and 200<=writes[0]<300,writes
                        assert len(failures)==2,failures
                        assert page.get_by_text("Change confirmed",exact=True).is_visible()
                        assert page.get_by_role("button",name="Retry loading page").is_visible()
                        page.get_by_role("button",name="Retry loading page").click()
                        ready(page)
                        assert len(writes)==1,"Refresh replayed the academic command"
                        assert page.locator('[data-form="academic-policy"]').is_visible()
                        assert page.locator("#main .error[role=alert]").count()==0
                        print("PASS_CONFIRMED_WRITE_FAILED_REFRESH_NO_REPLAY",flush=True)
                finally:
                    context.close()
        finally:
            browser.close()

def main():
    # The shared bootstrap validates both loopback database URLs and explicit test gate.
    prepare_template()
    _,owner,app=settings(ROOT/".test-data/pg-memberships.env.json")
    name="smartpro_test_demo_acceptance_delivery_"+uuid4().hex[:10]
    with psycopg.connect(**dict(owner,dbname="postgres"),autocommit=True) as manager:
        manager.execute(sql.SQL("CREATE DATABASE {} TEMPLATE {}").format(sql.Identifier(name),sql.Identifier(TARGET)))
    try:
        with psycopg.connect(**dict(owner,dbname=name),autocommit=True,row_factory=dict_row) as db:
            assert db.info.dbname==name and name.startswith("smartpro_test_demo_acceptance_delivery_")
            install_documents(db)
            # Match the established isolated course test setup, then discard only
            # the clone's incompatible historical fixture before mandatory PRC.
            candidates=sorted((ROOT/"proposals/curriculum").glob("*.sql"))
            for number in range(37,74):
                if number==68:
                    db.execute("TRUNCATE public.projects CASCADE")
                files=[p for p in candidates if p.name.startswith(f"{number:03d}_")]
                assert len(files)==1,(number,files)
                execute_file(db,files[0])
        with tempfile.TemporaryDirectory(prefix="smartpro-delivery-") as storage:
            env=dict(os.environ,DATABASE_URL=make_conninfo(**dict(app,dbname=name)),
                     DJANGO_SETTINGS_MODULE="smartpro.settings",DJANGO_SECRET_KEY="synthetic-delivery-ci-only",
                     PYTHONPATH=str(ROOT/"backend"),SMARTPRO_DEPLOYMENT="test",SMARTPRO_UI="YES",
                     SMARTPRO_ENV="demo",SMARTPRO_DEMO_AUTH="YES",SMARTPRO_DEPARTMENT_DEMO="YES",
                     SMARTPRO_DATA_DIR=storage)
            env.pop("DATABASE_ADMIN_URL",None)
            for gate in ("CURRICULUM","TEAM","MEMBERSHIP","PROJECT","STAFF","ACADEMIC","DOCUMENT","COURSE"):
                env["SMARTPRO_"+gate+"_API"]="YES"
            server=subprocess.Popen([sys.executable,"-m","django","runserver","127.0.0.1:8765","--noreload"],env=env,cwd=ROOT)
            try:
                for _ in range(120):
                    if server.poll() is not None:
                        raise RuntimeError("Django exited before startup")
                    try:
                        with urlopen(BASE+"/",timeout=1) as response:
                            if response.status==200:
                                break
                    except (URLError,TimeoutError):
                        time.sleep(.25)
                else:
                    raise RuntimeError("Django did not start")
                graph()
                browsers()
            finally:
                server.terminate()
                try:
                    server.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    server.kill()
                    server.wait()
    finally:
        with psycopg.connect(**dict(owner,dbname="postgres"),autocommit=True) as manager:
            manager.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name)))

if __name__=="__main__":
    main()
