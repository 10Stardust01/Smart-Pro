"""Synthetic browser acceptance of Guide decisions and result receipts.

All academic writes use the existing scoped HTTP API against the disposable
delivery database. No hosted credentials or production records are used.
"""
from contextlib import contextmanager
import json
import time
from uuid import uuid4
import psycopg
from psycopg.rows import dict_row
from department_demo import CSE, FACULTY

class FixtureAPI:
    def __init__(self,pw,base,aliases):
        self.clients={role:pw.request.new_context(base_url=base,extra_http_headers={
            'X-Demo-User':alias,'X-Smartpro-Role':role}) for alias,role in aliases}

    def get(self,role,path):
        response=self.clients[role].get(path)
        assert response.ok,(role,path,response.status,response.text()[:500])
        return response.json()

    def post(self,role,path,body):
        response=self.clients[role].post(path,data=body,headers={'Idempotency-Key':uuid4().hex})
        assert response.ok,(role,path,response.status,response.text()[:500])
        return response.json()

    def close(self):
        for client in self.clients.values():
            client.dispose()

@contextmanager
def role_page(browser,base,aliases,role,ready):
    alias=next(alias for alias,r in aliases if r==role)
    context=browser.new_context(viewport={'width':1280,'height':900})
    try:
        page=context.new_page()
        errors=[]
        page.on('pageerror',lambda error:errors.append(str(error)))
        page.goto(base+'/',wait_until='domcontentloaded')
        page.locator('[data-action="login"][data-alias="'+alias+'"]').click(timeout=45000)
        picker=page.locator('[data-action="choose-role"][data-role="'+role+'"]')
        picker.or_(page.locator('aside.sidebar nav')).first.wait_for(timeout=45000)
        if picker.is_visible():
            picker.click()
        elif page.locator('#activeRole').count():
            page.locator('#activeRole').select_option(role)
        ready(page)
        assert page.locator('.record-person').get_attribute('data-active-role')==role
        yield page
        assert not errors,errors
    finally:
        context.close()

def confirm_post(page,path,ready):
    with page.expect_response(lambda response:response.request.method=='POST' and response.url.endswith(path),timeout=15000) as submitted:
        page.locator('#action-confirmation button[value=confirm]').click()
    assert submitted.value.ok,(submitted.value.status,submitted.value.text())
    ready(page)

def guide_journey(api,browser,base,aliases,ready,capture,owner,name,oid,pid,second,third):
    inbox=api.get('Faculty','/api/v1/prc/inbox')
    row=next(r for r in inbox if r['offeringId']==oid and r['canRecord'])
    api.post('Faculty',f'/api/v1/prc/offerings/{oid}/committee',dict(
        action='RECORD',attemptId=row['attemptId'],expectedVersion=row['caseVersion'],
        outcome='APPROVE',comment='Revised synthetic evidence approved.'))
    for project in (pid,second):
        api.post('Coordinator',f'/api/v1/staff/departments/{CSE}/projects/{project}/guide',
                 dict(facultyId=FACULTY,expectedGuideId=None))
    path=f'/api/v1/prc/projects/{third}/guide'
    request=api.post('Student',path,dict(action='REQUEST',facultyId=FACULTY))
    with role_page(browser,base,aliases,'Faculty',ready) as page:
        form=page.locator('[data-form="guide-response"][data-request="'+request['requestId']+'"]')
        form.wait_for()
        assert page.locator('.guide-request-queue').get_by_text('3 active teams',exact=True).is_visible()
        capture(page,'05-guide-third-team-decision')
        # First exercise an actual server denial using a Student-scoped
        # request from the synthetic acceptance harness, not the Guide's UI.
        denied=api.clients['Student'].post(path,data=dict(action='ACCEPT',requestId=request['requestId']),
            headers={'Idempotency-Key':uuid4().hex})
        assert denied.status==403,(denied.status,denied.text())
        # Inject that denial as the browser's response, with no actual Guide write.
        def reject(route):
            route.fulfill(status=denied.status,content_type='application/json',body=denied.text())
        page.route('**'+path,reject)
        form.get_by_role('button',name='Accept team').click()
        with page.expect_response(lambda response:response.request.method=='POST' and response.url.endswith(path)) as rejection:
            page.locator('#action-confirmation button[value=confirm]').click()
        assert rejection.value.status==403
        page.locator('#main .error[role=alert]').get_by_text('This action is not available',exact=False).wait_for()
        assert form.is_visible()
        assert page.get_by_text('Guide assignment confirmed.',exact=True).count()==0
        page.unroute('**'+path,reject)
        print('PASS_GUIDE_DENIED_COMMAND_NO_FALSE_SUCCESS',flush=True)
        # Commit once on the real service, then drop only its response.
        # Repeating the identical action must reuse the original receipt key.
        attempts=[]
        def lose_first_response(route):
            if route.request.method!='POST':
                route.continue_()
                return
            response=route.fetch()
            attempts.append((route.request.headers.get('idempotency-key'),response.status))
            assert response.ok,(response.status,response.text())
            if len(attempts)==1:
                route.abort('failed')
            else:
                route.fulfill(response=response)
        page.route('**'+path,lose_first_response)
        form.get_by_role('button',name='Accept team').click()
        page.locator('#action-confirmation button[value=confirm]').click()
        page.locator('#main .error[role=alert]').get_by_text('could not be confirmed',exact=False).wait_for()
        assert len(attempts)==1 and attempts[0][0]
        assert form.is_visible()
        assert page.get_by_text('Guide assignment confirmed.',exact=True).count()==0
        form.get_by_role('button',name='Accept team').click()
        confirm_post(page,path,ready)
        form.wait_for(state='detached')
        assert len(attempts)==2 and attempts[0][0]==attempts[1][0],attempts
        page.unroute('**'+path,lose_first_response)
        print('PASS_GUIDE_LOST_RESPONSE_EXACT_RECEIPT_REPLAY',flush=True)
    with psycopg.connect(**dict(owner,dbname=name),row_factory=dict_row) as db:
        decision=db.execute('SELECT decision FROM team_guide_requests WHERE id=%s',(request['requestId'],)).fetchone()
        assert decision['decision']=='ACCEPT'
        load=db.execute("""SELECT count(DISTINCT p.team_id) AS n
            FROM faculty_assignments f JOIN projects p ON p.id=f.project_id
            WHERE f.faculty_user_id=%s AND f.assignment_type='GUIDE'
            AND f.valid_from<=now() AND (f.valid_until IS NULL OR f.valid_until>now())""",(FACULTY,)).fetchone()
        assert load['n']==3,load
        assert db.execute("SELECT count(*) AS n FROM audit_events WHERE project_id=%s AND action='GUIDE_ACCEPT'",(third,)).fetchone()['n']==1
    print('PASS_REAL_GUIDE_THIRD_TEAM_ACCEPTANCE',flush=True)

def published_fixture(api,owner,name,oid,pid,mark_in_browser=None):
    path=f'/api/v1/courses/offerings/{oid}/commands'
    def command(role,action,**body):
        return api.post(role,path,dict(action=action,**body))
    with psycopg.connect(**dict(owner,dbname=name),row_factory=dict_row) as db:
        catalog=db.execute('SELECT * FROM demo_catalog WHERE department_id=%s',(CSE,)).fetchone()
        policy=db.execute('SELECT id FROM academic_evaluation_policies WHERE department_id=%s ORDER BY version_no DESC LIMIT 1',(CSE,)).fetchone()
    stage=dict(key='stage-1',name='Authorized assessment 1',schemeVersionId=str(catalog['scheme_id']),
        schemeModeId=str(catalog['mode_id']),policyId=str(policy['id']),weight='100',required=True,
        opensAt='2026-01-01T00:00:00Z',deadline='2027-06-01T00:00:00Z')
    configuration=dict(stages=[stage],method='SINGLE_RAW',rounding='HALF_UP',decimalPlaces=2,scale='100',
        allowFinalCorrections=False,outsidePanelAuthorizer=True,maxExtensionDays=10,publicationRoles=['Coordinator','HOD'])
    framework=command('HOD','FRAMEWORK',expectedVersion=0,configuration=configuration,authority=None)['id']
    command('Coordinator','PLAN',expectedVersion=0,frameworkId=framework,schedules={'stage-1':'2026-12-01T09:00:00Z'})
    review_id=command('Coordinator','CREATE_STAGE',projectId=pid,stageKey='stage-1',facultyIds=[])['id']
    review=next(r for r in api.get('Faculty','/api/v1/workspace')['reviews'] if r['id']==review_id)
    assessment=next(a for a in review['assessments'] if a['facultyId']==FACULTY)
    scores=[dict(criterionId=c['id'],studentId=uid,marks='20') for c in review['criteria']
            for uid in ([None] if c['scope']=='TEAM' else [member['id'] for member in review['roster']])]
    academic=f'/api/v1/academic/departments/{CSE}'
    if mark_in_browser:
        mark_in_browser(review,assessment,scores)
    else:
        saved=api.post('Faculty',academic+f'/assessments/{assessment["id"]}/draft',
                       dict(expectedAssessmentVersion=assessment['version'],scores=scores))
        api.post('Faculty',academic+f'/assessments/{assessment["id"]}/finalize',
                 dict(expectedAssessmentVersion=saved['assessmentVersion']))
    api.post('Coordinator',academic+f'/reviews/{review_id}/publish',dict(expectedReviewRevision=review['revision']))
    command('HOD','PUBLISH_FINAL',projectId=pid,expectedVersion=0)
    student=api.get('Student','/api/v1/workspace')['actor']['id']
    request=command('Faculty','REQUEST_FINAL_REVISION',projectId=pid,expectedVersion=1,
                    studentId=student,marks='42.00',reason='Correct an incorrect published overall mark')
    return review_id,student,request['id']

def correction_journey(api,browser,base,aliases,ready,capture,owner,name,oid,pid):
    def mark_in_browser(review,assessment,scores):
        with role_page(browser,base,aliases,'Faculty',ready) as page:
            row=page.locator('.faculty-register-table [data-action="open-review"][data-review="'+review['id']+'"]').first
            row.click()
            ready(page)
            form=page.locator('[data-form="marks"]')
            form.wait_for(state='visible')
            assert page.locator('.assessment-record-context').get_by_text('Assigned evaluator',exact=True).is_visible()
            assert page.locator('.faculty-assessment-layout').count()==1
            evidence=page.locator('.assessment-evidence-access [data-action="open-project"]')
            assert evidence.get_attribute('data-project')==pid
            for score in scores:
                field=form.locator('input[data-criterion="'+score['criterionId']+'"][data-student="'+(score['studentId'] or '')+'"]')
                field.fill(score['marks'])
            capture(page,'09-faculty-assessment-desktop')
            page.set_viewport_size({'width':390,'height':844})
            assert page.evaluate('() => document.documentElement.scrollWidth <= innerWidth+2')
            assert evidence.bounding_box()['y']<form.bounding_box()['y']
            capture(page,'09-faculty-assessment-mobile')
            page.set_viewport_size({'width':1280,'height':900})
            draft_path=f'/api/v1/academic/departments/{CSE}/assessments/{assessment["id"]}/draft'
            with page.expect_response(lambda response:response.request.method=='POST' and response.url.endswith(draft_path)) as saved:
                form.get_by_role('button',name='Save draft marks').click()
            assert saved.value.ok,(saved.value.status,saved.value.text())
            ready(page)
            page.get_by_role('button',name='Finalize assessment').click()
            assert page.locator('#action-confirmation').get_by_text(review['projectTitle'],exact=False).is_visible()
            confirm_post(page,f'/api/v1/academic/departments/{CSE}/assessments/{assessment["id"]}/finalize',ready)
            page.get_by_role('heading',name='Your finalized evaluation').wait_for(state='visible')
            capture(page,'09-faculty-assessment-finalized')
        print('PASS_FACULTY_POPULATED_ASSESSMENT_DRAFT_FINALIZE_MOBILE',flush=True)
    review,student,request=published_fixture(api,owner,name,oid,pid,mark_in_browser)
    with psycopg.connect(**dict(owner,dbname=name),row_factory=dict_row) as db:
        original=db.execute('SELECT to_jsonb(r) AS record FROM course_final_results r WHERE project_id=%s ORDER BY version',(pid,)).fetchone()['record']
        stage_evidence=db.execute('SELECT to_jsonb(v) AS evidence FROM academic_result_versions v WHERE review_id=%s ORDER BY version_no',(review,)).fetchall()
    with role_page(browser,base,aliases,'Coordinator',ready) as page:
        page.locator('[data-action="open-course"][data-id="'+oid+'"]').click()
        ready(page)
        page.get_by_role('navigation',name='Offering management sections').get_by_role('button',name='Results',exact=True).click()
        ready(page)
        release=page.locator('[data-publication-project="'+pid+'"]')
        release.get_by_text('Published v1',exact=True).wait_for()
        release.locator('.publication-history summary').click()
        assert release.get_by_text('Overall final result version 1 · Current',exact=True).is_visible()
        capture(page,'12-coordinator-publication-desktop')
        page.set_viewport_size({'width':390,'height':844})
        assert page.evaluate('() => document.documentElement.scrollWidth <= innerWidth+2')
        capture(page,'12-coordinator-publication-mobile')
        page.set_viewport_size({'width':1280,'height':900})
        form=page.locator('[data-form="final-revision-authorization"][data-id="'+request+'"]')
        form.wait_for()
        assert form.locator('select').input_value()==''
        record=form.locator('xpath=ancestor::article[1]')
        assert record.get_by_text('Correct an incorrect published overall mark',exact=False).is_visible()
        capture(page,'06-coordinator-overall-correction')
        form.locator('select').select_option('true')
        form.get_by_role('button',name='Review and record decision').click()
        confirm_post(page,f'/api/v1/courses/offerings/{oid}/commands',ready)
        form.wait_for(state='detached')
    with psycopg.connect(**dict(owner,dbname=name),row_factory=dict_row) as db:
        versions=db.execute('SELECT to_jsonb(r) AS record FROM course_final_results r WHERE project_id=%s ORDER BY version',(pid,)).fetchall()
        assert len(versions)==2 and versions[0]['record']==original
        assert versions[1]['record']['sources']==original['sources']
        assert versions[1]['record']['results'][student]=='42.00'
        assert db.execute('SELECT to_jsonb(v) AS evidence FROM academic_result_versions v WHERE review_id=%s ORDER BY version_no',(review,)).fetchall()==stage_evidence
    print('PASS_REAL_OVERALL_CORRECTION_PRESERVES_STAGE_EVIDENCE',flush=True)
    with role_page(browser,base,aliases,'Student',ready) as page:
        page.locator('aside.sidebar [data-go="documents"]').click()
        ready(page)
        page.locator('.project-work-library [data-project="'+pid+'"]').click()
        ready(page)
        receipt=page.locator('.overall-result-receipt')
        receipt.get_by_text('CURRENT OVERALL RELEASE · v2',exact=True).wait_for()
        assert receipt.locator('.overall-mark').inner_text().strip()=='42.00'
        assert receipt.get_by_text('Overall v1 · Earlier',exact=False).is_visible()
        capture(page,'07-student-published-result')
        page.set_viewport_size({'width':390,'height':844})
        assert page.evaluate('() => document.documentElement.scrollWidth <= innerWidth+2')
        capture(page,'07-student-published-result-mobile')
    print('PASS_REAL_STUDENT_PERSONAL_OVERALL_RECEIPT',flush=True)

def measure_queue_action(page,trigger,heading,action,ready,label):
    """Record actual actionability, not just the shell heading."""
    calls=[]
    def record(req):
        if '/api/v1/' in req.url:
            calls.append((req.method,req.url.split('/api/v1/')[1].split('?')[0]))
    page.on('request',record)
    try:
        start=time.perf_counter()
        trigger()
        heading.wait_for(state='visible')
        heading_ms=round((time.perf_counter()-start)*1000,1)
        ready(page)
        action.click(trial=True)
        action_ms=round((time.perf_counter()-start)*1000,1)
        assert page.locator('#main .error[role=alert]').count()==0
        assert all(method=='GET' for method,_ in calls),calls
        print('QUEUE_ACTION_READINESS '+json.dumps({'journey':label,'heading_ms':heading_ms,
              'action_ms':action_ms,'requests':len(calls),'paths':[path for _,path in calls]}),flush=True)
        return [path for _,path in calls]
    finally:
        page.remove_listener('request',record)

def queue_volume_journey(api,browser,base,aliases,ready,capture,owner,name,oid,pid):
    """Check real scoped reads across page boundaries, with owner-only draft fixtures."""
    path=f'/api/v1/prc/offerings/{oid}'
    def read(query=''):
        result=api.get('Coordinator',path+query)
        assert result['enhanced'] is True
        return result
    def add_drafts(start,end):
        with psycopg.connect(**dict(owner,dbname=name),row_factory=dict_row) as db:
            db.execute("""
                WITH new_teams AS (
                    INSERT INTO public.teams(department_id,cycle_id,curriculum_offering_id,name)
                    SELECT t.department_id,t.cycle_id,t.curriculum_offering_id,
                           'Queue fixture team '||lpad(n::text,3,'0')
                    FROM public.projects p JOIN public.teams t ON t.id=p.team_id
                    CROSS JOIN generate_series(%s::integer,%s::integer) n WHERE p.id=%s
                    RETURNING id,name
                )
                INSERT INTO public.projects(department_id,cycle_id,team_id,project_type,policy_version_id,project_code,title)
                SELECT p.department_id,p.cycle_id,t.id,p.project_type,p.policy_version_id,
                       'QFIX-'||gen_random_uuid()::text,'ZZZ queue draft '||right(t.name,3)
                FROM new_teams t CROSS JOIN public.projects p WHERE p.id=%s
                """,(start,end,pid,pid))
    assert read('?q=nonexistent-queue-record')['total']==0
    assert read()['total']==1
    add_drafts(1,24)
    boundary=read('?sort=title')
    assert boundary['total']==25 and len(boundary['projects'])==25
    assert read('?page=2')['projects']==[]
    add_drafts(25,25)
    boundary=read('?page=2&sort=title')
    assert boundary['total']==26 and len(boundary['projects'])==1
    add_drafts(26,100)
    ids=[]
    titles=[]
    for number in range(1,6):
        page=read(f'?page={number}&sort=title')
        assert page['total']==101 and page['offeringTotal']==101
        assert len(page['projects'])==(25 if number<5 else 1)
        ids.extend(row['id'] for row in page['projects'])
        titles.extend(row['title'] for row in page['projects'])
    assert len(set(ids))==101 and titles==sorted(titles,key=str.lower)
    assert read('?page=5&sort=title')['projects'][0]['title']=='ZZZ queue draft 100'
    assert read('?page=6')['projects']==[]
    outstanding=read('?state=outstanding&sort=title')
    assert outstanding['total']==100 and outstanding['offeringTotal']==101
    approved=read('?state=approved')
    assert approved['total']==1 and approved['projects'][0]['id']==pid
    assert approved['projects'][0]['currentAttempt']==2
    assert approved['projects'][0]['currentVersion']==2
    matched=read('?q=Queue%20fixture%20team%20100')
    assert matched['total']==1 and matched['projects'][0]['title']=='ZZZ queue draft 100'
    for role in ('Student','Faculty','HOD','Admin'):
        denied=api.clients[role].get(path+'?q=ZZZ')
        assert denied.status==403,(role,denied.status)
    with psycopg.connect(**dict(owner,dbname=name),row_factory=dict_row) as db:
        unauthorized=db.execute("""SELECT o.id FROM curriculum_offerings o
            WHERE o.id<>%s AND NOT coalesce(public.smartpro_course_access(%s,o.id,'READ','Coordinator'),false)
            ORDER BY o.id LIMIT 1""",(oid,api.get('Coordinator','/api/v1/workspace')['actor']['id'])).fetchone()
    assert unauthorized is not None,"Expected an offering outside the Coordinator scope"
    assert api.clients['Coordinator'].get(f"/api/v1/prc/offerings/{unauthorized['id']}?q=ZZZ").status==403
    for query in ('?page=0','?state=invalid','?sort=invalid','?q='+'x'*121):
        assert api.clients['Coordinator'].get(path+query).status==400,query
    print('PASS_PRC_QUEUE_0_1_25_26_101_SCOPE_ORDER_FILTERS',flush=True)
    with role_page(browser,base,aliases,'Coordinator',ready) as page:
        page.locator('[data-action="open-course"][data-id="'+oid+'"]').click()
        ready(page)
        tabs=page.get_by_role('navigation',name='Offering management sections')
        form=page.locator('[data-form="prc-filters"]')
        paths=measure_queue_action(page,lambda:tabs.get_by_role('button',name='PRC activities',exact=True).click(),
            page.locator('#prc-queue-title'),form.get_by_role('button',name='Apply filters'),ready,'prc-101-projects')
        assert paths.count('prc/offerings/'+oid)==1,paths
        assert not any(path.endswith('/evaluation-queue') for path in paths),paths
        assert page.get_by_role('heading',name='Project register',exact=True).is_visible()
        assert not page.locator('.coordinator-secondary-tabs').evaluate('(el) => el.open')
        assert page.locator('.prc-progress-table tbody tr').count()==25
        capture(page,'10-coordinator-project-register-desktop')
        page.set_viewport_size({'width':390,'height':844})
        assert page.evaluate('() => document.documentElement.scrollWidth <= innerWidth+2')
        page.wait_for_function("() => { const d=document.querySelector('.coordinator-filters'); return d?.dataset.viewport==='mobile' && !d.open; }")
        box=page.locator('.prc-progress-table tbody tr .record-link').first.bounding_box()
        print('COORDINATOR_PRC_FIRST_PROJECT_TOP',box['y'],flush=True)
        capture(page,'10-coordinator-project-register-mobile')
        assert box['y']<844,box
        mobile_filters=page.locator('.coordinator-filters')
        assert not mobile_filters.evaluate('(el) => el.open')
        mobile_filters.locator('summary').click()
        assert form.get_by_role('button',name='Apply filters').is_visible()
        mobile_filters.locator('summary').click()
        page.set_viewport_size({'width':1280,'height':900})
        page.wait_for_function("() => { const d=document.querySelector('.coordinator-filters'); return d?.dataset.viewport==='desktop' && d.open; }")
        form.locator('[name="sort"]').select_option('title')
        form.get_by_role('button',name='Apply filters').click()
        ready(page)
        pages=page.get_by_role('navigation',name='PRC project pages')
        for number in range(2,6):
            pages.get_by_role('button',name='Next page').click()
            pages.get_by_text(f'Page {number} of 5',exact=False).wait_for()
            ready(page)
        queue_url=page.url
        button=page.get_by_role('button',name='Open project evidence: ZZZ queue draft 100',exact=True)
        button.click()
        page.locator('.prc-evidence').wait_for()
        ready(page)
        page.get_by_role('button',name='← Back to PRC progress').click()
        button.wait_for()
        ready(page)
        assert page.url==queue_url
        assert button.evaluate('(element) => element===document.activeElement')
        page.set_viewport_size({'width':320,'height':800})
        assert page.evaluate('() => document.documentElement.scrollWidth <= innerWidth+2')
        assert page.locator('.prc-table-wrap').evaluate('(element) => element.scrollWidth <= element.clientWidth+2')
        capture(page,'08-prc-101-projects-final-page-mobile')
        page.set_viewport_size({'width':1280,'height':900})
        filters=page.locator('[data-form="queue-filters"]')
        paths=measure_queue_action(page,lambda:tabs.get_by_role('button',name='Project evaluation',exact=True).click(),
            page.locator('#queue-heading'),filters.get_by_role('button',name='Apply filters'),ready,'evaluation-101-projects')
        assert paths.count('courses/offerings/'+oid+'/evaluation-queue')==1,paths
        assert not any(path.startswith('prc/offerings/') for path in paths),paths
        assert page.locator('.evaluation-queue-record').count()<=25
        assert page.get_by_role('heading',name='Assessment register',exact=True).is_visible()
        capture(page,'11-coordinator-assessment-register-desktop')
        page.set_viewport_size({'width':390,'height':844})
        assert page.evaluate('() => document.documentElement.scrollWidth <= innerWidth+2')
        page.wait_for_function("() => { const d=document.querySelector('.coordinator-filters'); return d?.dataset.viewport==='mobile' && !d.open; }")
        box=page.locator('.evaluation-register .evaluation-queue-record').first.bounding_box()
        print('COORDINATOR_EVALUATION_FIRST_PROJECT_TOP',box['y'],flush=True)
        assert box['y']<844,box
        capture(page,'11-coordinator-assessment-register-mobile')
        page.set_viewport_size({'width':1280,'height':900})
        page.wait_for_function("() => { const d=document.querySelector('.coordinator-filters'); return d?.dataset.viewport==='desktop' && d.open; }")
        filters.locator('[name="q"]').fill('Campus water quality')
        filters.locator('[name="status"]').select_option('published')
        filters.get_by_role('button',name='Apply filters').click()
        ready(page)
        project=page.locator('.evaluation-queue-record[data-course-project="'+pid+'"]')
        assert page.locator('.evaluation-queue-record').count()==1
        assert project.is_visible()
        assert project.get_by_text('Published v2',exact=True).is_visible()
        assessment=project.get_by_role('button',name='Open assessment',exact=True)
        assessment.click(trial=True)
        queue_url=page.url
        assessment.click()
        ready(page)
        assert page.get_by_role('navigation',name='Assessment breadcrumb').is_visible()
        assert page.get_by_role('navigation',name='Assessment breadcrumb').get_by_text('Campus water quality · Authorized assessment 1',exact=True).is_visible()
        page.get_by_role('button',name='← Back to Project evaluation').click()
        ready(page)
        assert page.locator('.evaluation-queue-record[data-course-project="'+pid+'"]').is_visible()
        assert filters.locator('[name="q"]').input_value()=='Campus water quality'
        assert filters.locator('[name="status"]').input_value()=='published'
        assert page.url==queue_url
        print('PASS_POPULATED_COORDINATOR_EVALUATION_FILTER_ASSESSMENT_RETURN',flush=True)
    print('PASS_PRC_QUEUE_PAGE_5_RETURN_FOCUS_320PX',flush=True)

def run_decision_journeys(pw,browser,base,aliases,owner,name,oid,pid,create_fixture,ready,capture):
    if owner.get('host') not in ('localhost','127.0.0.1') or not name.startswith('smartpro_test_demo_acceptance_delivery_'):
        raise RuntimeError('Disposable delivery fixture required')
    _,second=create_fixture(pw,owner,name,'Low-flow irrigation','APPROVE')
    _,third=create_fixture(pw,owner,name,'Wetland sampling','APPROVE')
    api=FixtureAPI(pw,base,aliases)
    try:
        guide_journey(api,browser,base,aliases,ready,capture,owner,name,oid,pid,second,third)
        correction_journey(api,browser,base,aliases,ready,capture,owner,name,oid,pid)
        queue_volume_journey(api,browser,base,aliases,ready,capture,owner,name,oid,pid)
    finally:
        api.close()
