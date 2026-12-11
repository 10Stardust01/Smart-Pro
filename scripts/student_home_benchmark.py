"""Compare the exact deployed baseline and candidate on the same synthetic DB."""
import json
import math
import os
import statistics
import subprocess
import sys
import time
from pathlib import Path
from urllib.error import URLError
from urllib.request import urlopen
from playwright.sync_api import sync_playwright

from test_workspace_delivery import BASE, create_ui_fixture, ready


def run_benchmark(owner,name,env):
    root=Path(os.environ['SMARTPRO_BENCHMARK_BASELINE_ROOT']).resolve()
    assert (root/'backend'/'smartpro'/'settings.py').is_file()
    assert subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip()=='58ebc2cb7e6fcc591cc27859b2fcdb8ee817c6c8'
    baseline='http://127.0.0.1:8766'
    assert name.startswith('smartpro_test_demo_acceptance_delivery_')
    old_env=dict(env,PYTHONPATH=str(root/'backend'))
    old=subprocess.Popen([sys.executable,'-m','django','runserver','127.0.0.1:8766','--noreload'],env=old_env,cwd=root)
    try:
        for _ in range(120):
            if old.poll() is not None:raise RuntimeError('Baseline server stopped')
            try:
                with urlopen(baseline+'/',timeout=1) as r:
                    if r.status==200:break
            except (URLError,TimeoutError):time.sleep(.25)
        else:raise RuntimeError('Baseline did not start')
        with sync_playwright() as pw:
            oid,pid=create_ui_fixture(pw,owner,name)
            browser=pw.chromium.launch()
            sessions={}
            try:
                for label,base in [('baseline',baseline),('candidate',BASE)]:
                    context=browser.new_context(viewport={'width':1280,'height':900})
                    page=context.new_page()
                    session=context.new_cdp_session(page)
                    session.send('Network.enable')
                    session.send('Network.emulateNetworkConditions',{'offline':False,'latency':100,'downloadThroughput':2500000,'uploadThroughput':2500000})
                    page.goto(base+'/',wait_until='domcontentloaded')
                    page.locator('[data-action="login"][data-alias="student-a"]').click()
                    picker=page.locator('[data-action="choose-role"][data-role="Student"]')
                    picker.or_(page.locator('aside.sidebar nav')).first.wait_for(timeout=45000)
                    if picker.is_visible():picker.click()
                    ready(page)
                    if page.locator('#offeringChoice').input_value()!=oid:
                        page.locator('#offeringChoice').select_option(oid)
                        ready(page)
                    assert page.get_by_role('heading',name=('My academic journey' if label=='baseline' else 'My academic overview')).is_visible()
                    assert page.locator('.student-home-project-name' if label=='baseline' else '.offering-project-summary .home-project-name').text_content()=='Campus water quality'
                    sessions[label]=(context,page)
                samples={'baseline':[],'candidate':[]}
                for index in range(30):
                    for label in (('baseline','candidate') if index%2==0 else ('candidate','baseline')):
                        _,page=sessions[label]
                        page.locator('aside.sidebar [data-go="results"]').click()
                        ready(page)
                        calls=[]
                        def record(req):
                            if '/api/v1/' in req.url:calls.append(req.url.split('?')[0].split('/api/v1/')[1])
                        page.on('request',record)
                        try:
                            start=time.perf_counter()
                            elapsed=lambda:round(1000*(time.perf_counter()-start),1)
                            page.locator('aside.sidebar [data-go="overview"]').click()
                            page.get_by_role('heading',name=('My academic journey' if label=='baseline' else 'Campus water quality')).wait_for(state='visible')
                            heading_ms=elapsed()
                            action=page.locator('.offering-project-summary').filter(has_text='Campus water quality').locator('.home-project-link')
                            action.wait_for(state='visible')
                            ready(page)
                            # Trial click checks visibility, stability and pointer
                            # actionability without executing an academic action.
                            action.click(trial=True)
                            action_ms=elapsed()
                            assert page.locator('.student-home-project-name' if label=='baseline' else '.student-record-header h1').text_content()=='Campus water quality'
                            assert page.locator('#main .error[role=alert]').count()==0
                            critical_paths=list(calls)
                            # New projections expose an explicit settlement state;
                            # the historical baseline loads all Home data together.
                            if label=='candidate':
                                page.locator('#home-notifications[aria-busy=false]').wait_for(state='attached')
                            secondary_ms=elapsed()
                            samples[label].append({'ms':action_ms,'heading_ms':heading_ms,
                                'secondary_ms':secondary_ms,'calls':len(critical_paths),
                                'critical_paths':critical_paths})
                        finally:page.remove_listener('request',record)
                        page.wait_for_load_state('networkidle',timeout=30000)
                summary={}
                for label,rows in samples.items():
                    values=sorted(r['ms'] for r in rows)
                    summary[label]={'samples':len(values),'median_ms':statistics.median(values),'p95_ms':values[math.ceil(.95*len(values))-1],
                                    'median_requests_through_ready':statistics.median(r['calls'] for r in rows),
                                    'median_heading_visible_ms':statistics.median(r['heading_ms'] for r in rows),
                                    'median_primary_action_usable_ms':statistics.median(r['ms'] for r in rows),
                                    'median_secondary_settled_ms':statistics.median(r['secondary_ms'] for r in rows)}
                print('STUDENT_HOME_LATENCY '+json.dumps(summary,sort_keys=True),flush=True)
                assert all(r['critical_paths'].count('me/student-home')==1 and set(r['critical_paths'])<={'me/student-home','me/course-notifications'} for r in samples['candidate'])
                print('STUDENT_HOME_BUDGET_STATUS '+json.dumps({'median_target_ms':500,'p95_target_ms':1500,'median_met':summary['candidate']['median_ms']<=500,'p95_met':summary['candidate']['p95_ms']<=1500}),flush=True)
                print('PASS_STUDENT_HOME_CRITICAL_REQUEST_CONTRACT',flush=True)
            finally:
                for context,_ in sessions.values():context.close()
                browser.close()
    finally:
        old.terminate()
        try:old.wait(timeout=10)
        except subprocess.TimeoutExpired:
            old.kill()
            old.wait()
