"""Cold startup of the actual Django-served candidate, in disposable CI only."""
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen
from urllib.error import HTTPError, URLError
from uuid import uuid4

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo
from psycopg.rows import dict_row
from playwright.sync_api import sync_playwright
from department_demo import ROOT, TARGET, CSE, FACULTY, COORD, settings, install_documents
from synthetic_synopsis import pdf_bytes
from db_setup import execute_file
from ci_course_direct_correction import prepare_template

BASE = "http://127.0.0.1:8765"
ALIASES = (("student-a","Student"),("faculty-a","Faculty"),("coordinator","Coordinator"),
           ("staff-policy","HOD"),("department-admin","Admin"))
IMPORT = re.compile(r"""(?:\bfrom\s*|\bimport\s*)['"][.]/([^'"]+[.]js)['"]""")

def graph():
    assert IMPORT.findall("import {x} from './example.js'; import './side-effect.js';")==["example.js","side-effect.js"]
    with urlopen(BASE+"/",timeout=10) as response:
        assert response.headers['Cache-Control']=='no-store'
        html=response.read().decode('utf-8')
    versions=re.findall(r'/demo-assets/([0-9a-f]{64})/(?:app[.]js|styles[.]css)',html)
    assert len(versions)==2 and len(set(versions))==1,versions
    version=versions[0]
    prefix=BASE+"/demo-assets/"+version+"/"
    pending=["app.js"]
    visited=set()
    while pending:
        name=pending.pop()
        if name in visited:
            continue
        assert re.fullmatch(r"[a-zA-Z0-9_-]+[.]js",name), name
        with urlopen(prefix+name, timeout=10) as response:
            assert response.status==200
            assert response.headers.get_content_type()=="text/javascript", name
            assert response.headers["Cache-Control"]=="public, max-age=31536000, immutable"
            assert "script-src 'self'" in response.headers["Content-Security-Policy"]
            source=response.read().decode("utf-8")
        with urlopen(BASE+"/demo-assets/"+name,timeout=10) as legacy:
            assert legacy.headers['Cache-Control']=='no-store'
            assert legacy.read().decode('utf-8')==source
        visited.add(name)
        pending.extend(IMPORT.findall(source))
    assert {"app.js","student-home.js","workspace-request.js"} <= visited
    with urlopen(prefix+"styles.css",timeout=10) as response:
        assert response.headers['Cache-Control']=='public, max-age=31536000, immutable'
        assert response.headers.get_content_type()=='text/css'
    with urlopen(BASE+"/api/v1/ui/context",timeout=10) as response:
        assert response.headers['Cache-Control']=='no-store'
    for url in (prefix+"index.html",prefix+"not-an-asset.js",prefix+"workspace-request.test.mjs",
                BASE+"/demo-assets/"+("0"*64)+"/app.js",BASE+"/demo-assets/not-an-asset.js"):
        try:
            urlopen(url,timeout=10)
        except HTTPError as error:
            assert error.code==404
        else:
            raise AssertionError("Unexpectedly exposed asset "+url)
    # One changed dependency changes the whole relative-import graph URL.
    sys.path.insert(0,str(ROOT/'backend'))
    from smartpro.frontend_assets import graph_fingerprint
    assert graph_fingerprint({'app.js':b'a','dep.js':b'b'})!=graph_fingerprint({'app.js':b'a','dep.js':b'c'})
    print("PASS_DJANGO_MODULE_GRAPH_VERSIONED_CACHE modules="+str(len(visited)),flush=True)

def ready(page):
    page.locator("main#main[aria-busy=false]").wait_for(timeout=45000)

def create_ui_fixture(pw, owner, name, title='Campus water quality', outcome='REQUEST_MODIFICATION'):
    """Use public service commands for a real synthetic PRC journey."""
    with psycopg.connect(**dict(owner,dbname=name),autocommit=True,row_factory=dict_row) as db:
        kind=str(db.execute("INSERT INTO curriculum_types(code,label) VALUES(%s,%s) RETURNING id",
            ("UI-"+uuid4().hex.upper(),title+" offering")).fetchone()["id"])
        admin=str(db.execute("SELECT id FROM department_role_assignments WHERE user_id='00000000-0000-4000-8000-000000000012' AND role_code='ACADEMIC_ADMIN' ORDER BY id LIMIT 1").fetchone()["id"])
        policy=str(db.execute("SELECT policy_id FROM demo_catalog WHERE department_id=%s",(CSE,)).fetchone()["policy_id"])
        team_policy=str(db.execute("SELECT id FROM team_membership_policy_versions WHERE department_id=%s ORDER BY version_no LIMIT 1",(CSE,)).fetchone()["id"])
        mandate=str(db.execute("SELECT id FROM academic_hod_mandates WHERE department_id=%s AND enabled",(CSE,)).fetchone()["id"])
        configs=dict(curriculumTypeId=kind,cycleId='11000000-0000-4000-8000-000000000001',semester='SYNTHETIC-SEM-3',projectPolicyId=policy,teamPolicyId=team_policy,adminRoleId=admin,visibleFrom='2026-01-01T00:00:00Z',visibleUntil='2027-06-01T00:00:00Z',submissionOpensAt='2026-01-01T00:00:00Z',submissionClosesAt='2027-06-01T00:00:00Z',maxBytes=2097152,facultyApprovalEnabled=True,teamCreationEnabled=True)
        clients={role:pw.request.new_context(base_url=BASE,extra_http_headers={'X-Demo-User':alias,'X-Smartpro-Role':role}) for alias,role in ALIASES}
        def post(role,path,data=None,multipart=None):
            response=clients[role].post(path,data=data,multipart=multipart,headers={'Idempotency-Key':uuid4().hex})
            assert response.ok,(role,path,response.status,response.text()[:1000])
            return response.json()
        def get(role,path):
            response=clients[role].get(path)
            assert response.ok,(role,path,response.status,response.text()[:1000])
            return response.json()
        try:
            base=f'/api/v1/documents/departments/{CSE}'
            instruction=post('HOD',base,dict(action='AUTHORIZE',configuration=configs))['instructionId']
            oid=post('Admin',base,dict(action='CONFIGURE',instructionId=instruction))['offeringId']
            post('Admin',f'/api/v1/courses/offerings/{oid}/coordinators',dict(userId=COORD,expectedVersion=0,active=True,validUntil='2027-06-01T00:00:00Z',responsibilities=['OVERVIEW','REQUIREMENTS','PLAN','GUIDE','EVALUATORS','SUBMISSIONS','DEADLINES','RESULTS','CORRECTIONS','HISTORY'],authority=None))
            row=db.execute('SELECT availability,management_revision FROM curriculum_offerings WHERE id=%s',(oid,)).fetchone()
            if row['availability']!='ACTIVE':
                post('Admin',f'/api/v1/staff/departments/{CSE}/offering-management',dict(action='AVAILABILITY',offeringId=oid,expectedRevision=row['management_revision'],availability='ACTIVE',authority=dict(hodMandateId=mandate,source='EXTERNAL_INSTRUCTION',confirmed=True,reference='')))
            team=post('Student','/api/v1/teams',dict(offeringId=oid,name='Screen acceptance team'))['id']
            pid=post('Student','/api/v1/projects',dict(offeringId=oid,teamId=team,title=title,description='Synthetic academic screen acceptance'))['id']
            committee=f'/api/v1/prc/offerings/{oid}/committee'
            member=post('Coordinator',committee,dict(action='APPOINT',facultyId=FACULTY))['memberId']
            post('Coordinator',committee,dict(action='DESIGNATE',memberId=member,facultyId=FACULTY))
            vid=post('Student',base+f'/projects/{pid}/uploads',multipart={'file':{'name':'synopsis-v1.pdf','mimeType':'application/pdf','buffer':pdf_bytes('Initial sampling plan')}})['documentVersionId']
            revision=db.execute("SELECT row_version FROM submission_cases WHERE project_id=%s AND requirement_key='SYNOPSIS'",(pid,)).fetchone()['row_version']
            aid=post('Student',base,dict(action='SUBMIT',projectId=pid,documentVersionId=vid,expectedCaseVersion=revision))['attemptId']
            row=next(r for r in get('Faculty','/api/v1/prc/inbox') if r['attemptId']==aid)
            post('Faculty',committee,dict(action='RECORD',attemptId=aid,expectedVersion=row['caseVersion'],outcome=outcome,comment='Clarify the sampling interval.' if outcome=='REQUEST_MODIFICATION' else 'Approved synthetic evidence.'))
            return oid,pid
        finally:
            for client in clients.values():
                client.dispose()

def capture(page,name):
    destination=ROOT/'.test-data'/'ui-evidence'
    destination.mkdir(parents=True,exist_ok=True)
    page.screenshot(path=str(destination/(name+'.png')),full_page=True,animations='disabled')

def browsers(owner,name):
    with sync_playwright() as pw:
        oid,pid=create_ui_fixture(pw,owner,name)
        browser=pw.chromium.launch()
        try:
            # Exercise the post-authentication workspace entry, not the credential page.
            # The live root redirects unauthenticated visitors before this UI is served.
            entry=browser.new_context(viewport={"width":390,"height":844})
            try:
                page=entry.new_page()
                alias=ALIASES[0][0]
                page.route("**/api/v1/ui/context",lambda route:route.fulfill(status=200,content_type="application/json",body=json.dumps({"identities":[alias],"reviewerAuth":True,"demo":False,"courseManagement":True,"people":{alias:"Student account"},"responsibilities":{alias:["Student"]}})))
                page.goto(BASE+"/",wait_until="domcontentloaded")
                page.get_by_role("heading",name="Your workspace",exact=True).wait_for()
                choice=page.locator('.entry-content [data-action="login"]')
                assert choice.count()==1
                assert choice.get_attribute("data-alias")==alias
                assert choice.bounding_box()["y"]+choice.bounding_box()["height"]<=844
                assert page.locator(".entry-signin").count()==0
                assert page.locator('input[type="password"]').count()==0
                assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth+2")
                assert page.locator(".login-story").count()==0
                assert page.locator(".entry-content h1").evaluate("(el) => parseFloat(getComputedStyle(el).fontSize)")<=28
                assert page.locator(".entry-content h1").evaluate("(el) => el.getBoundingClientRect().height")<65
                capture(page,"16-authenticated-entry-mobile")
                page.set_viewport_size({"width":1280,"height":900})
                capture(page,"16-authenticated-entry-desktop")
            finally:entry.close()
            print("PASS_AUTHENTICATED_ENTRY_ACTION_AND_RESPONSIVE_LAYOUT",flush=True)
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
                    assert page.locator(".record-person").get_attribute("data-active-role")==role, role+": wrong active workspace"
                    assert not page.locator(".record-person strong").inner_text().lower().startswith(("demo ","synthetic "))
                    assert page.locator("#main .error[role=alert]").count()==0, role+": landing error"
                    assert not errors,(role,errors)
                    print("PASS_DJANGO_COLD_START",role,flush=True)
                    if role in ("Coordinator","HOD","Admin"):
                        calls=[]
                        def record_staff(req):
                            if '/api/v1/' in req.url:calls.append(req.url)
                        page.on("request",record_staff)
                        try:
                            if role=="Coordinator":
                                page.locator('aside.sidebar [data-go="audit"]').click()
                                ready(page)
                                assert not any('/courses/departments/' in u for u in calls),calls
                                page.locator('aside.sidebar [data-go="courses"]').click()
                                ready(page)
                            elif role=="HOD":
                                page.locator('aside.sidebar [data-go="audit"]').click()
                                ready(page)
                                assert not any('/setup?' in u or '/courses/departments/' in u for u in calls),calls
                                calls.clear()
                                page.locator('aside.sidebar [data-go="overview"]').click()
                                ready(page)
                                assert page.get_by_role("heading",name="Offering oversight").is_visible()
                                assert page.locator('.governance-register').is_visible()
                                assert page.locator('.leadership-controls').count()==0
                                assert not any('/setup?' in u for u in calls),calls
                                assert not any('/appointment-candidates' in u for u in calls),calls
                                capture(page,'13-hod-governance-desktop')
                                page.set_viewport_size({'width':390,'height':844})
                                assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth+2")
                                cap=page.locator('.governance-register .coordinator-offering-table caption')
                                if cap.count():
                                    assert cap.bounding_box()['width']>=250
                                    assert cap.bounding_box()['height']<65
                                capture(page,'13-hod-governance-mobile')
                                page.set_viewport_size({'width':1280,'height':900})
                                calls.clear()
                                page.locator('.governance-sidebar [data-go="appointments"]').click()
                                ready(page)
                                assert page.get_by_role("heading",name="Department leadership").is_visible()
                                assert page.get_by_role("heading",name="Appointment history").is_visible()
                                assert 'departmentView=appointments' in page.url
                                assert not any('/appointment-candidates' in u or '/courses/departments/' in u for u in calls),calls
                                capture(page,'14-hod-appointments-desktop')
                                page.locator('.leadership-controls > summary').click()
                                calls.clear()
                                page.get_by_role('button',name='Find eligible faculty',exact=True).click()
                                ready(page)
                                assert any('/appointment-candidates' in u for u in calls),calls
                                assert page.locator('[data-form="appointment-candidate-search"]').is_visible()
                                print("PASS_HOD_ON_DEMAND_APPOINTMENT_CANDIDATES",flush=True)
                            else:
                                list_calls=[]
                                def fail_import_history(route):
                                    if route.request.post_data_json.get('action')=='LIST':
                                        list_calls.append(1)
                                        route.fulfill(status=503,content_type='application/json',body='{"detail":{"message":"Synthetic unavailable import history"}}')
                                    else:route.continue_()
                                page.route('**/api/v1/staff/departments/*/intake',fail_import_history)
                                try:
                                    page.locator('aside.sidebar [data-go="records"]').click()
                                    ready(page)
                                    assert page.get_by_role("heading",name="Department records",exact=True).is_visible()
                                    assert page.locator(".record-results").is_visible()
                                    assert not list_calls,"Directory unexpectedly requested import history"
                                    page.get_by_role('button',name='Load import batch history',exact=True).click()
                                    ready(page)
                                    assert list_calls
                                    assert page.locator(".record-results").is_visible()
                                    assert page.get_by_text("Batch history is unavailable.",exact=False).is_visible()
                                    assert not any('/courses/departments/' in u for u in calls),calls
                                    assert any('/setup?scope=records' in u for u in calls),calls
                                finally:page.unroute('**/api/v1/staff/departments/*/intake',fail_import_history)
                                page.locator('[data-action="load-import-history"]').click()
                                ready(page)
                                assert page.get_by_text("Batch history is unavailable.",exact=False).count()==0
                                assert page.locator(".record-results").is_visible()
                                print("PASS_ADMIN_ON_DEMAND_IMPORT_HISTORY",flush=True)
                                calls.clear()
                                page.locator('aside.sidebar [data-go="imports"]').click()
                                ready(page)
                                assert page.get_by_role("heading",name="Import records",exact=True).is_visible()
                                assert page.locator('[data-form="intake-file"]').is_visible()
                                assert page.locator('[data-form="department-record-search"]').count()==0
                                assert 'departmentView=imports' in page.url
                                assert not any('/courses/departments/' in u for u in calls),calls
                                capture(page,'15-admin-imports-desktop')
                                page.set_viewport_size({'width':390,'height':844})
                                assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth+2")
                                assert page.get_by_role('heading',name='Department records import').count()==0
                                steps=page.locator('.import-steps li')
                                assert steps.count()==3
                                for numeral in page.locator('.import-step-number').all():
                                    bounds=numeral.bounding_box()
                                    assert abs(bounds['width']-24)<1 and abs(bounds['height']-24)<1, bounds
                                help=page.locator('.intake-code-help')
                                assert not help.locator('strong').is_visible()
                                help.locator('summary').click()
                                assert help.locator('strong').is_visible() and help.locator('strong').inner_text().strip()
                                help.locator('summary').click()
                                assert max(s.bounding_box()['y'] for s in steps.all())-min(s.bounding_box()['y'] for s in steps.all())<5
                                capture(page,'15-admin-imports-mobile')
                                page.set_viewport_size({'width':1280,'height':900})
                                print("PASS_ADMIN_DEDICATED_IMPORT_ROUTE",flush=True)
                                page.locator('aside.sidebar [data-go="overview"]').click()
                                ready(page)
                        finally:page.remove_listener("request",record_staff)
                        print("PASS_ROUTE_SCOPED_STAFF_READS",role,flush=True)
                    if role=="Faculty":
                        # Hold presentation reads open while the real dashboard
                        # and unrelated responsibilities become usable.
                        page.locator('aside.sidebar [data-go="audit"]').click()
                        ready(page)
                        page.evaluate("window.__shellBefore=document.querySelector('.shell');window.__sidebarBefore=document.querySelector('aside.sidebar');window.__routeBefore=document.querySelector('#workspace-route');window.__statusBefore=document.querySelector('#workspace-status');window.__secondaryBefore=document.querySelector('#workspace-secondary')")
                        held=[]
                        def hold_panel(route):
                            held.append(route)
                        page.route('**/api/v1/me/presentation-panels*',hold_panel)
                        try:
                            page.locator('aside.sidebar [data-go="overview"]').click()
                            ready(page)
                            assert page.get_by_role('heading',name='Assigned work').is_visible()
                            assert page.get_by_role('heading',name='Projects and assessments').is_visible()
                            assert page.locator('.faculty-register-nav [data-go=documents]').is_visible()
                            capture(page,'05-faculty-register-desktop')
                            page.set_viewport_size({"width":390,"height":844})
                            assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth+2")
                            capture(page,'05-faculty-register-mobile')
                            page.set_viewport_size({"width":1280,"height":900})
                            assert page.locator('[data-faculty-panel="presentation"][aria-busy=true]').is_visible()
                            assert page.locator('[data-faculty-panel="presentation"] .faculty-panel-loading').inner_text()=='Loading…'
                            page.locator('[data-faculty-panel="guide"][aria-busy=false]').wait_for(state='attached')
                            page.locator('[data-faculty-panel="committee"][aria-busy=false]').wait_for(state='attached')
                            assert held
                            assert page.evaluate("window.__shellBefore===document.querySelector('.shell') && window.__sidebarBefore===document.querySelector('aside.sidebar') && window.__routeBefore===document.querySelector('#workspace-route') && window.__statusBefore===document.querySelector('#workspace-status') && window.__secondaryBefore===document.querySelector('#workspace-secondary')")
                            page.locator('nav.responsibilities [data-go="documents"]').click()
                            ready(page)
                            assert page.locator('#main .error[role=alert]').count()==0
                            for route in held:
                                try:route.fulfill(status=503,content_type='application/json',body='{"detail":{"message":"Obsolete panel response"}}')
                                except Exception:pass # Browser cancellation may already have removed it.
                            assert page.locator('[data-faculty-panel]').count()==0
                            assert page.get_by_text('Obsolete panel response').count()==0
                            assert page.evaluate("window.__shellBefore===document.querySelector('.shell')")
                        finally:page.unroute('**/api/v1/me/presentation-panels*',hold_panel)
                        page.route('**/api/v1/me/presentation-panels*',lambda route:route.fulfill(status=503,content_type='application/json',body='{"detail":{"message":"Synthetic panel unavailable"}}'))
                        try:
                            page.locator('aside.sidebar [data-go="overview"]').click()
                            ready(page)
                            panel=page.locator('[data-faculty-panel="presentation"]')
                            panel.get_by_role('status').get_by_text('This service is temporarily unavailable.',exact=False).wait_for()
                            assert page.get_by_text('Synthetic panel unavailable').count()==0
                            assert page.locator('nav.responsibilities [data-go="documents"]').is_visible()
                            assert page.locator('[data-faculty-panel="guide"] [role="status"]').get_by_text('This service is temporarily unavailable.',exact=False).count()==0
                            assert page.locator('[data-faculty-panel="committee"] [role="status"]').get_by_text('This service is temporarily unavailable.',exact=False).count()==0
                        finally:page.unroute('**/api/v1/me/presentation-panels*')
                        page.locator('[data-faculty-panel="guide"][aria-busy=false]').wait_for(state='attached')
                        page.locator('[data-faculty-panel="committee"][aria-busy=false]').wait_for(state='attached')
                        page.locator('#home-notifications[aria-busy=false]').wait_for(state='attached')
                        page.evaluate("""() => {
                            window.__retryMain=document.querySelector('#main');
                            window.__retryGuide=document.querySelector('[data-faculty-panel="guide"]');
                            window.__retryCommittee=document.querySelector('[data-faculty-panel="committee"]');
                            window.__retryGuideChild=window.__retryGuide.firstChild;
                            window.__retryCommitteeChild=window.__retryCommittee.firstChild;
                            window.__retryFocus=document.querySelector('nav.responsibilities [data-go="documents"]');
                            window.__retryFocus.focus();
                        }""")
                        retry_calls=[]
                        def record_retry(req):
                            if '/api/v1/' in req.url:retry_calls.append((req.method,req.url.split('/api/v1/')[1].split('?')[0]))
                        page.on('request',record_retry)
                        try:
                            with page.expect_response(lambda response: '/api/v1/me/presentation-panels' in response.url and response.request.method=='GET') as recovered:
                                panel.get_by_role('button',name='Retry',exact=True).evaluate('(button) => button.click()')
                            assert recovered.value.status==200
                            page.locator('[data-faculty-panel="presentation"][aria-busy=false]').wait_for(state='attached')
                            assert panel.get_by_role('status').get_by_text('This service is temporarily unavailable.',exact=False).count()==0
                            assert panel.get_by_role('button',name='Retry',exact=True).count()==0
                            assert retry_calls==[('GET','me/presentation-panels')],retry_calls
                            assert page.evaluate("""() => window.__retryMain===document.querySelector('#main') &&
                                window.__retryGuide===document.querySelector('[data-faculty-panel="guide"]') &&
                                window.__retryCommittee===document.querySelector('[data-faculty-panel="committee"]') &&
                                window.__retryGuideChild===window.__retryGuide.firstChild &&
                                window.__retryCommitteeChild===window.__retryCommittee.firstChild &&
                                window.__retryFocus===document.activeElement""")
                        finally:page.remove_listener('request',record_retry)
                        print("PASS_FACULTY_PANEL_RETRY_RESOURCE_ISOLATION",flush=True)
                        # Notifications own their recovery, not the active route.
                        page.locator('aside.sidebar [data-go="audit"]').click()
                        ready(page)
                        page.route('**/api/v1/me/course-notifications',lambda route:route.fulfill(status=503,content_type='application/json',body='{"detail":{"message":"Private notification failure"}}'))
                        try:
                            page.locator('aside.sidebar [data-go="overview"]').click()
                            ready(page)
                            notifications=page.locator('#home-notifications')
                            notifications.get_by_role('button',name='Retry',exact=True).wait_for()
                            assert page.get_by_text('Private notification failure').count()==0
                        finally:page.unroute('**/api/v1/me/course-notifications')
                        for key in ('presentation','guide','committee'):
                            page.locator('[data-faculty-panel="'+key+'"][aria-busy=false]').wait_for(state='attached')
                        page.evaluate("""() => {
                            window.__notificationRoute=document.querySelector('#workspace-route');
                            window.__notificationHeading=window.__notificationRoute.querySelector('h1');
                            window.__notificationFocus=document.querySelector('nav.responsibilities [data-go="documents"]');
                            window.__notificationFocus.focus();
                        }""")
                        retry_calls.clear()
                        page.on('request',record_retry)
                        try:
                            with page.expect_response(lambda response: '/api/v1/me/course-notifications' in response.url and response.request.method=='GET') as recovered:
                                notifications.get_by_role('button',name='Retry',exact=True).evaluate('(button) => button.click()')
                            assert recovered.value.status==200
                            page.locator('#home-notifications[aria-busy=false]').wait_for(state='attached')
                            assert notifications.get_by_role('button',name='Retry',exact=True).count()==0
                            assert retry_calls==[('GET','me/course-notifications')],retry_calls
                            assert page.evaluate("""() => window.__notificationRoute===document.querySelector('#workspace-route') &&
                                window.__notificationHeading===document.querySelector('#workspace-route h1') &&
                                window.__notificationFocus===document.activeElement""")
                        finally:page.remove_listener('request',record_retry)
                        print("PASS_HOME_NOTIFICATION_RETRY_RESOURCE_ISOLATION",flush=True)
                        # The opt-in panel makes no automatic read, and does not
                        # disturb the route or store the confirmation code.
                        telegram_calls=[];telegram_state={'linked':False,'pending':False}
                        token='A'*43;code='B'*22
                        def telegram_mock(route):
                            req=route.request
                            telegram_calls.append(req.method)
                            if req.method=='POST':
                                body=req.post_data_json
                                if body=={'action':'START'}:
                                    telegram_state['pending']=True
                                    response={'started':True,'url':'https://t.me/SmartProSyntheticBot?start='+token}
                                else:
                                    assert body=={'action':'CONFIRM','code':code}
                                    telegram_state.update(linked=True,pending=False);response={'linked':True}
                            elif req.method=='DELETE':
                                telegram_state.update(linked=False,pending=False);response=dict(telegram_state)
                            else:response=dict(telegram_state,available=True)
                            route.fulfill(status=200,content_type='application/json',body=json.dumps(response))
                        page.route('**/api/v1/me/telegram',telegram_mock)
                        try:
                            page.locator('aside.sidebar [data-go="notifications"]').click()
                            panel=page.locator('#telegram-preferences')
                            panel.get_by_role('button',name='Manage Telegram reminders').wait_for()
                            assert telegram_calls==[]
                            panel.get_by_role('button',name='Manage Telegram reminders').click()
                            panel.get_by_role('button',name='Start linking').click()
                            panel.get_by_role('link',name='Open private Telegram bot').wait_for()
                            link=panel.get_by_role('link',name='Open private Telegram bot')
                            assert link.get_attribute('href')=='https://t.me/SmartProSyntheticBot?start='+token
                            assert 'noreferrer' in link.get_attribute('rel')
                            panel.get_by_label('Confirmation code').fill(code)
                            panel.get_by_role('button',name='Confirm and opt in').click()
                            panel.get_by_role('button',name='Disconnect Telegram').wait_for()
                            assert telegram_calls==['GET','POST','POST'],telegram_calls
                            assert page.evaluate("([token,code]) => !JSON.stringify(sessionStorage).includes(token) && !JSON.stringify(sessionStorage).includes(code)",[token,code])
                            panel.get_by_role('button',name='Disconnect Telegram').click()
                            panel.get_by_role('button',name='Start linking').wait_for()
                            assert telegram_calls==['GET','POST','POST','DELETE','GET'],telegram_calls
                            # Paged mock exercises the real rendered route and preserves Telegram controls.
                            from urllib.parse import parse_qs,urlsplit
                            def deadline_page_mock(route):
                                query=parse_qs(urlsplit(route.request.url).query)
                                number=int(query.get('page',['1'])[0]); total=105
                                start=(number-1)*20
                                data=[dict(deadline_id=f'deadline-{i}',project_id=f'project-{i}',name='Long deadline '+('X'*100),title='Long project '+('Y'*100),due_at='2099-01-01T00:00:00Z',status='DUE_SOON',can_complete=False) for i in range(start,min(start+20,total))]
                                route.fulfill(status=200,content_type='application/json',body=json.dumps(dict(tasks=data,alerts=[],page=number,pageSize=20,total=total,q='',filter='ALL')))
                            page.route('**/api/v1/me/course-notifications?*',deadline_page_mock)
                            try:
                                page.locator('aside.sidebar [data-go="overview"]').click();ready(page)
                                page.locator('aside.sidebar [data-go="notifications"]').click()
                                page.get_by_text('1–20 of 105',exact=True).wait_for()
                                assert page.locator('.deadline-row').count()==20
                                original_viewport=page.viewport_size
                                for width in (360,768,1280):
                                    page.set_viewport_size(dict(width=width,height=900))
                                    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"),width
                                if original_viewport:page.set_viewport_size(original_viewport)
                                page.locator('#telegram-preferences').get_by_role('button',name='Manage Telegram reminders').click()
                                page.locator('#telegram-preferences').get_by_role('button',name='Start linking').wait_for()
                                page.locator('.deadline-pagination').get_by_role('button',name='Next').click()
                                page.get_by_text('21–40 of 105',exact=True).wait_for()
                                assert page.locator('.deadline-row').count()==20
                                assert page.locator('#telegram-preferences').get_by_role('button',name='Start linking').is_visible()
                            finally:page.unroute('**/api/v1/me/course-notifications?*',deadline_page_mock)
                            print("PASS_DEADLINE_VOLUME_RESPONSIVE_PAGING",flush=True)
                            page.locator('aside.sidebar [data-go="overview"]').click()
                            ready(page)
                            assert page.locator('#telegram-preferences').count()==0
                        finally:page.unroute('**/api/v1/me/telegram')
                        print("PASS_TELEGRAM_OPT_IN_UI_RESOURCE_ISOLATION",flush=True)
                        print("PASS_FACULTY_PROGRESSIVE_PANELS_AND_PERSISTENT_SHELL",flush=True)
                    if role=="Student":
                        # The compact Home read must agree with the authoritative
                        # detail, return no history or other students' marks, and
                        # reject every non-Student responsibility.
                        home_path='/api/v1/me/student-home?preferredOffering='+oid
                        clients={r:pw.request.new_context(base_url=BASE,extra_http_headers={'X-Demo-User':a,'X-Smartpro-Role':r}) for a,r in ALIASES}
                        try:
                            response=clients['Student'].get(home_path)
                            assert response.ok,response.status
                            home=response.json()
                            assert home['offeringId']==oid
                            assert home['projects'][0]['id']==pid
                            evidence=home['summary']
                            assert evidence['id']==pid and evidence['prc']['latestDecision']=='REQUEST_MODIFICATION'
                            assert not evidence['prc']['approved']
                            assert evidence['prc']['currentDecision']['attemptNo']==1
                            assert evidence['prc']['currentDecision']['comment']=='Clarify the sampling interval.'
                            assert evidence['case']['attempts'][0]['number']==1
                            assert evidence['case']['versions'][0]['version']==1
                            assert 'history' not in evidence['prc'] and 'overallResults' not in evidence
                            assert 'feedback' not in evidence['case']['attempts'][0]
                            assert response.headers['cache-control']=='no-store'
                            for other in ('Faculty','Coordinator','HOD','Admin'):
                                assert clients[other].get(home_path).status in (401,403),other
                            assert clients['Student'].get('/api/v1/me/student-home?preferredOffering=bad').status==400
                            assert clients['Student'].get(home_path+'&preferredProject=bad').status==400
                            assert clients['Student'].get(home_path+'&projectCursor=bad').status==400
                            explicit=clients['Student'].get(home_path+'&preferredProject='+pid)
                            assert explicit.ok,explicit.status
                            selected=explicit.json()
                            assert selected['selectedProjectId']==pid and selected['projectSelection']=='selected'
                            assert selected['summary']['id']==pid
                            # The selected project lies before this cursor, so the
                            # authorized exact selection must be recovered separately.
                            outside=clients['Student'].get(home_path+'&preferredProject='+pid+'&projectCursor='+pid)
                            assert outside.ok,outside.status
                            assert outside.json()['selectedProjectId']==pid
                            assert outside.json()['summary']['id']==pid
                            assert any(p['id']==pid for p in outside.json()['projects'])
                            unavailable=str(uuid4())
                            rejected=clients['Student'].get(home_path+'&preferredProject='+unavailable)
                            assert rejected.ok,rejected.status
                            assert rejected.json()['projectSelection']=='unavailable'
                            assert rejected.json()['selectedProjectId']!=unavailable
                            assert unavailable not in str(rejected.json())
                            overview=clients['Student'].get('/api/v1/me/student-home?overview=1')
                            assert overview.ok,overview.status
                            cards=overview.json()['cards']
                            assert len(cards)<=8
                            card=next(c for c in cards if c['offering']['id']==oid)
                            assert card['membership'] and any(p['id']==pid for p in card['projects'])
                            assert all(len(c['projects'])<=2 for c in cards)
                            assert next(p for p in card['projects'] if p['id']==pid)['summary']['prc']['currentDecision']['comment']=='Clarify the sampling interval.'
                            for other in ('Faculty','Coordinator','HOD','Admin'):
                                assert clients[other].get('/api/v1/me/student-home?overview=1').status in (401,403),other
                            assert clients['Student'].get('/api/v1/me/student-home?overview=1&offeringCursor=bad').status==400
                            assert clients['Student'].get('/api/v1/me/student-home?overview=1&offeringCursor=ffffffff-ffff-ffff-ffff-ffffffffffff').json()['cards']==[]
                            print('PASS_MULTI_OFFERING_HOME_SCOPE_AND_BOUND',flush=True)
                            print("PASS_STUDENT_HOME_EXPLICIT_SELECTION_AND_CURSOR_SCOPE",flush=True)
                        finally:
                            for client in clients.values():client.dispose()
                        calls=[]
                        def record_home(req):
                            if '/api/v1/' in req.url:calls.append(req.url.split('?')[0].split('/api/v1/')[1])
                        page.on('request',record_home)
                        try:
                            page.locator('aside.sidebar [data-go="results"]').click()
                            ready(page)
                            calls.clear()
                            page.locator('aside.sidebar [data-go="overview"]').click()
                            ready(page)
                            assert calls.count('me/student-home')==1,calls
                            assert set(calls)<={'me/student-home','me/course-notifications'},calls
                            assert page.get_by_role('heading',name='My academic overview',exact=True).is_visible()
                            assert page.get_by_role('heading',name='Campus water quality',exact=True).is_visible()
                            assert page.locator('.offering-project-summary').filter(has_text='Campus water quality').locator('.record-feedback').get_by_text('Clarify the sampling interval.').is_visible()
                            assert page.locator('.offering-project-summary').filter(has_text='Campus water quality').locator('.primary').inner_text()=='Review feedback and revise'
                            assert page.locator('aside.sidebar nav a[aria-current=page]').count()==1
                            assert page.locator('aside.sidebar nav a[data-go=results]').get_attribute('href').startswith('/')
                            capture(page,'00-redesigned-student-home-desktop')
                            page.set_viewport_size({"width":390,"height":844})
                            assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth+2")
                            box=page.locator('.offering-project-summary').filter(has_text='Campus water quality').locator('.primary').bounding_box()
                            print("STUDENT_HOME_REDESIGN_ACTION_TOP",box['y'],flush=True)
                            assert box['width']>0 and box['height']>0
                            capture(page,'00-redesigned-student-home-mobile')
                            page.set_viewport_size({"width":1280,"height":900})
                        finally:
                            page.remove_listener('request',record_home)
                        print("PASS_COMPACT_STUDENT_HOME_AUTHORITY_AND_REQUEST_BUDGET",flush=True)
                        # Exercise the explicit older-schema compatibility path
                        # to preserve the independently verified metadata fix.
                        def unavailable_projection(route):
                            route.fulfill(status=503,content_type='application/json',body='{"projectionUnavailable":true}')
                        page.route('**/api/v1/me/student-home*',unavailable_projection)
                        # Hold the display-cache clock steady while exercising
                        # actual authorized navigation inside the existing TTL.
                        metadata_calls=[]
                        def record_metadata(req):
                            path=req.url.split('?')[0]
                            for name in ('profile','curriculum-offerings','memberships'):
                                if path.endswith('/api/v1/me/'+name):
                                    metadata_calls.append(name)
                        page.on("request",record_metadata)
                        page.evaluate("() => { window.__testRealNow=Date.now; const now=Date.now(); Date.now=()=>now; }")
                        try:
                            page.locator('#main [data-action="refresh"]').first.click()
                            ready(page)
                            assert metadata_calls.count('profile')==1 and metadata_calls.count('curriculum-offerings')==1, metadata_calls
                            metadata_calls.clear()
                            for target in ('results','overview','documents','overview'):
                                page.locator('aside.sidebar [data-go="'+target+'"]').click()
                                ready(page)
                                assert page.locator("#main .error[role=alert]").count()==0
                            assert metadata_calls.count('profile')==0 and metadata_calls.count('curriculum-offerings')==0, metadata_calls
                            assert metadata_calls.count('memberships')==2, metadata_calls
                            metadata_calls.clear()
                            page.locator('#main [data-action="refresh"]').first.click()
                            ready(page)
                            assert metadata_calls.count('profile')==1 and metadata_calls.count('curriculum-offerings')==1, metadata_calls
                        finally:
                            page.evaluate("() => { Date.now=window.__testRealNow; delete window.__testRealNow; }")
                            page.remove_listener("request",record_metadata)
                            page.unroute('**/api/v1/me/student-home*',unavailable_projection)
                        print("PASS_STUDENT_ROUTE_METADATA_REUSE_AND_REFRESH",flush=True)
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
                        page.locator('.project-work-library [data-project="'+pid+'"]').click()
                        ready(page)
                        record=page.locator(".student-academic-record")
                        assert record.get_by_role("heading",name="Revise your synopsis").is_visible()
                        assert record.locator(".student-current-decision").get_by_text("Clarify the sampling interval.").is_visible()
                        assert record.locator(".student-submission-actions").count()==1
                        assert record.locator(".student-fact-grid").count()==1
                        assert record.locator(".student-evidence-row [data-action=preview-document]").is_visible()
                        assert record.locator(".academic-progression").get_attribute("open") is None
                        assert record.locator(".student-supporting-record[open]").count()==0
                        page.set_viewport_size({"width":390,"height":844})
                        assert record.locator(".student-fact-grid").evaluate("(el)=>getComputedStyle(el).gridTemplateColumns.split(' ').length")==2
                        capture(page,"17-student-record-mobile")
                        page.set_viewport_size({"width":1280,"height":900})

                        record.get_by_role("button",name="Prepare synopsis →").click()
                        assert page.locator("#synopsis-action-heading").evaluate("(element) => element === document.activeElement")
                        capture(page,"01-student-modification-desktop")
                        page.set_viewport_size({"width":390,"height":844})
                        assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth+2")
                        capture(page,"01-student-modification-mobile")
                        page.set_viewport_size({"width":1280,"height":900})
                        upload=record.locator('[data-form="upload-synopsis"]')
                        upload.locator('input[type=file]').set_input_files({"name":"synopsis-v2.pdf","mimeType":"application/pdf","buffer":pdf_bytes("Revised sampling interval")})
                        upload.get_by_role("button",name="Upload PDF").click()
                        ready(page)
                        preview=page.locator(".student-submission-actions .synopsis-version-review")
                        assert preview.count()==1
                        assert page.locator(".document-archive").get_attribute("open") is None
                        preview.get_by_role("button",name="Preview selected PDF").click()
                        page.locator("#document-preview[open]").wait_for()
                        page.locator('#document-preview [data-action="close-document"]').click()
                        assert page.locator("#document-preview[open]").count()==0
                        assert preview.get_by_role("heading",name="Check your revised synopsis").is_visible()
                        assert preview.get_by_text("Attempt 1 · Synopsis v1",exact=True).is_visible()
                        capture(page,"02-revised-synopsis-preview")
                        preview.get_by_role("button",name="Submit v2 for review").click()
                        with page.expect_response(lambda response: response.request.method=="POST" and response.url.endswith("/api/v1/documents/departments/"+CSE), timeout=15000) as submitted:
                            page.locator("#action-confirmation button[value=confirm]").click()
                        assert submitted.value.ok, (submitted.value.status,submitted.value.text())
                        record.get_by_role("heading",name="Awaiting PRC decision on attempt 2").wait_for(timeout=15000)
                        ready(page)
                        assert record.locator(".student-current-decision").count()==0
                        assert record.locator('.student-attempt-record[data-attempt="1"] .student-attempt-decision').get_by_text("Clarify the sampling interval.",exact=True).is_visible()
                        capture(page,"02-revised-synopsis-received")
                        # The selected project is a durable route, not a transient DOM panel.
                        record_url=page.url
                        page.go_back()
                        page.locator(".project-work-library").wait_for()
                        ready(page)
                        page.go_forward()
                        record.get_by_role("heading",name="Awaiting PRC decision on attempt 2").wait_for()
                        ready(page)
                        assert page.url==record_url
                        page.reload(wait_until="domcontentloaded")
                        record.get_by_role("heading",name="Awaiting PRC decision on attempt 2").wait_for()
                        ready(page)
                        assert page.url==record_url
                        print("PASS_STUDENT_PROJECT_HISTORY_AND_DEEP_LINK",flush=True)
                        print("PASS_REAL_STUDENT_MODIFICATION_AND_RESUBMISSION",flush=True)
                    if role=="Coordinator":
                        page.locator('[data-action="open-course"][data-id="'+oid+'"]').click()
                        ready(page)
                        page.locator('[data-action="course-section"][data-section="prc"]').click()
                        ready(page)
                        queue=page.locator(".prc-progress-table")
                        assert queue.is_visible()
                        assert queue.get_by_text("Attempt 2 · v2",exact=True).is_visible()
                        filters=page.locator('[data-form="prc-filters"]')
                        filters.locator('[name="q"]').fill("not a matching project")
                        filters.get_by_role("button",name="Apply filters").click()
                        page.get_by_text("No projects match these filters.",exact=True).wait_for()
                        filters.locator('[name="q"]').fill("Campus water")
                        filters.locator('[name="state"]').select_option("awaiting")
                        filters.locator('[name="sort"]').select_option("title")
                        filters.get_by_role("button",name="Apply filters").click()
                        queue.wait_for()
                        ready(page)
                        assert "prcState=awaiting" in page.url and "prcSort=title" in page.url
                        assert queue.get_by_text("Attempt 2 · v2",exact=True).is_visible()
                        queue_url=page.url
                        tabs=page.get_by_role("navigation",name="Offering management sections")
                        for width in (1280,768,390):
                            page.set_viewport_size({"width":width,"height":900})
                            assert tabs.evaluate("(element) => element.scrollWidth <= element.clientWidth + 2"),width
                            assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth + 2"),width
                        capture(page,"03-coordinator-prc-queue-mobile")
                        page.set_viewport_size({"width":1280,"height":900})
                        capture(page,"03-coordinator-prc-queue")
                        queue.get_by_role("button",name="Open project evidence: Campus water quality").click()
                        ready(page)
                        evidence=page.locator(".prc-evidence")
                        assert evidence.get_by_role("heading",name="Attempt 2 · Current").is_visible()
                        assert evidence.get_by_role("heading",name="Attempt 1 · Earlier").is_visible()
                        assert evidence.locator(".prc-decision").get_by_text("Clarify the sampling interval.").is_visible()
                        assert evidence.locator("form").count()==0
                        capture(page,"04-coordinator-synopsis-evidence")
                        page.get_by_role("button",name="← Back to PRC progress").click()
                        ready(page)
                        assert queue.is_visible()
                        assert page.url==queue_url
                        assert page.locator('[data-form="prc-filters"] [name="q"]').input_value()=="Campus water"
                        assert page.locator('[data-form="prc-filters"] [name="state"]').input_value()=="awaiting"
                        assert page.locator('[data-form="prc-filters"] [name="sort"]').input_value()=="title"
                        print("PASS_REAL_COORDINATOR_PRC_FILTERED_EVIDENCE_RETURN",flush=True)
                        # Hold an authorized, real evidence read in flight, then switch the
                        # same synthetic identity to its Faculty responsibility.
                        old_reads=[]
                        def held_evidence(route):
                            old_reads.append(route)
                        evidence_path=f"**/api/v1/documents/departments/{CSE}?project={pid}"
                        page.route(evidence_path,held_evidence)
                        queue.get_by_role("button",name="Open project evidence: Campus water quality").click()
                        page.locator(".navigation-loading").wait_for()
                        page.wait_for_function("() => document.querySelector('main').getAttribute('aria-busy') === 'true'")
                        # A protocol round-trip lets Playwright dispatch the intercepted read.
                        page.wait_for_timeout(200)
                        assert len(old_reads)==1, "Expected one pending evidence read"
                        assert page.locator("#activeRole").locator('option[value="Faculty"]').count()==1
                        page.locator("#activeRole").select_option("Faculty")
                        page.wait_for_function("() => document.querySelector('.record-person')?.dataset.activeRole === 'Faculty'")
                        ready(page)
                        assert page.locator(".prc-evidence").count()==0
                        assert page.locator(".prc-progress-table").count()==0
                        assert "project=" not in page.url and "offering=" not in page.url
                        # The frontend cancels the old fetch on role change. Release the
                        # intercepted request only if Chromium still considers it active.
                        from playwright.sync_api import Error as PlaywrightError
                        try:
                            old_reads[0].abort("aborted")
                        except PlaywrightError as error:
                            if not any(reason in str(error).lower() for reason in ("already handled","invalid interception","not found","invalid intercep")):
                                raise
                        page.unroute(evidence_path,held_evidence)
                        assert page.locator(".record-person").get_attribute("data-active-role")=="Faculty"
                        assert not errors,errors
                        print("PASS_DELAYED_PRC_READ_ROLE_SWITCH_NO_OLD_EVIDENCE",flush=True)
                    if role=="HOD":
                        page.locator('aside.sidebar [data-go="department"]').click()
                        ready(page)
                        form=page.locator('[data-form="academic-policy"]')
                        form.locator('[name="quorum"]').fill("1")
                        form.locator('[name="aggregation"]').select_option("MEAN")
                        reason=form.locator('[name="reason"]')
                        reason.fill("Unsaved policy draft for validation")
                        reason.focus()
                        reason.evaluate("(element) => element.setSelectionRange(7, 13)")
                        # A read-only refresh must restore draft values only when the
                        # current authorized editor and its academic revision match.
                        page.locator('#main [data-action="refresh"]').first.evaluate('(button) => button.click()')
                        ready(page)
                        assert reason.input_value()=="Unsaved policy draft for validation"
                        assert reason.evaluate("(element) => element===document.activeElement && element.selectionStart===7 && element.selectionEnd===13")
                        assert form.locator('[name="quorum"]').input_value()=="1"
                        assert form.locator('[name="aggregation"]').input_value()=="MEAN"
                        print("PASS_UNCHANGED_POLICY_EDITOR_REFRESH_DRAFT",flush=True)
                        # A definitive validation failure must not replace the form.
                        def reject_policy(route):
                            if route.request.method=="POST":
                                route.fulfill(status=400,content_type="application/json",body='{"detail":{"message":"Synthetic validation failure"}}')
                            else:route.continue_()
                        page.route("**/api/v1/academic/departments/*/policies",reject_policy)
                        page.evaluate("""() => {
                            window.__policyEditor=document.querySelector('[data-form="academic-policy"]');
                            window.__policyReason=window.__policyEditor.querySelector('[name="reason"]');
                            window.__policyReason.focus();
                        }""")
                        try:
                            with page.expect_response(lambda response: response.request.method=="POST" and response.url.endswith('/policies')) as rejected:
                                form.get_by_role("button",name="Create academic version").evaluate('(button) => button.click()')
                            assert rejected.value.status==400
                            ready(page)
                            assert page.locator('#main .error[role=alert]').is_visible()
                            assert page.evaluate("""() => window.__policyEditor===document.querySelector('[data-form="academic-policy"]') &&
                                window.__policyReason===document.activeElement &&
                                window.__policyReason.value==='Unsaved policy draft for validation'""")
                        finally:page.unroute("**/api/v1/academic/departments/*/policies",reject_policy)
                        print("PASS_REJECTED_POLICY_EDITOR_RETAINS_DOM_AND_DRAFT",flush=True)
                        # A fresh revision must not inherit input from a stale editor.
                        def changed_policy_revision(route):
                            response=route.fetch()
                            payload=response.json()
                            revision=payload["revision"]
                            payload["revision"]=revision+1 if isinstance(revision,int) else str(revision)+"-changed"
                            route.fulfill(response=response,json=payload)
                        page.route("**/api/v1/academic/departments/*/policies",changed_policy_revision)
                        try:
                            page.locator('#main [data-action="refresh"]').first.click()
                            ready(page)
                            assert reason.input_value()!="Unsaved policy draft for validation"
                            assert page.get_by_text("The academic editor changed during refresh.",exact=False).is_visible()
                        finally:page.unroute("**/api/v1/academic/departments/*/policies",changed_policy_revision)
                        page.locator('#main [data-action="refresh"]').first.click()
                        ready(page)
                        form.locator('[name="quorum"]').fill("1")
                        form.locator('[name="aggregation"]').select_option("MEAN")
                        reason.fill("")
                        print("PASS_CHANGED_POLICY_REVISION_DISCARDS_STALE_DRAFT",flush=True)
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
            from workspace_decision_journeys import run_decision_journeys
            run_decision_journeys(pw,browser,BASE,ALIASES,owner,name,oid,pid,create_ui_fixture,ready,capture)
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
            for number in range(37,78):
                if number==68:
                    db.execute("TRUNCATE public.projects CASCADE")
                files=[p for p in candidates if p.name.startswith(f"{number:03d}_")]
                assert len(files)==1,(number,files)
                execute_file(db,files[0])
            execute_file(db,ROOT/'proposals/curriculum/083_student_home_overview.sql')
        with tempfile.TemporaryDirectory(prefix="smartpro-delivery-") as storage:
            env=dict(os.environ,DATABASE_URL=make_conninfo(**dict(app,dbname=name)),
                     DJANGO_SETTINGS_MODULE="smartpro.settings",DJANGO_SECRET_KEY="synthetic-delivery-ci-only",
                     PYTHONPATH=str(ROOT/"backend"),SMARTPRO_DEPLOYMENT="test",SMARTPRO_UI="YES",
                     SMARTPRO_ENV="demo",SMARTPRO_DEMO_AUTH="YES",SMARTPRO_DEPARTMENT_DEMO="YES",
                     SMARTPRO_DATA_DIR=storage)
            env.pop("DATABASE_ADMIN_URL",None)
            for gate in ("CURRICULUM","TEAM","MEMBERSHIP","PROJECT","STAFF","ACADEMIC","DOCUMENT","COURSE"):
                env["SMARTPRO_"+gate+"_API"]="YES"
            benchmark=os.getenv("SMARTPRO_PERFORMANCE_MODE","")
            if benchmark=="connections":
                from bounded_connection_benchmark import compare
                compare(env,owner,name)
                return
            if benchmark not in ("","navigation"):
                raise ValueError("Unsupported performance mode")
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
                if benchmark=="navigation":
                    from student_home_benchmark import run_benchmark
                    run_benchmark(owner,name,env)
                else:
                    graph()
                    browsers(owner,name)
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
