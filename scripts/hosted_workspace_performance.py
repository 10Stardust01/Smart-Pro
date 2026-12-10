"""Read-only authenticated hosted route and immutable asset measurements."""
import json,math,statistics,time
from hosted_reviewer_authenticated_smoke import accounts_from_environment,ROLES
from hosted_extended_accessibility import login,ready
from playwright.sync_api import sync_playwright
accounts=accounts_from_environment()
targets={'Student':('results','overview'),'Faculty':('documents','overview'),'Coordinator':('courses','audit'),'HOD':('setup','overview'),'Admin':('overview','records')}
with sync_playwright() as p:
    browser=p.chromium.launch()
    try:
        for role in ROLES:
            context,page=login(browser,role,accounts[role])
            try:
                ready(page)
                page.wait_for_load_state('networkidle')
                resources=page.evaluate("""() => performance.getEntriesByType('resource').filter(e=>/\\/demo-assets\\/[a-f0-9]{64}\\//.test(e.name)).map(e=>({url:e.name,transfer:e.transferSize,decoded:e.decodedBodySize}))""")
                assert len(resources)>=15,role+': versioned module graph missing'
                assert len({x['url'].split('/demo-assets/')[1].split('/')[0] for x in resources})==1
                # New document navigation, not a forced cache-bypass reload.
                page.goto(page.url,wait_until='domcontentloaded')
                ready(page)
                page.wait_for_load_state('networkidle')
                warm=page.evaluate("""() => performance.getEntriesByType('resource').filter(e=>/\\/demo-assets\\/[a-f0-9]{64}\\//.test(e.name)).map(e=>({transfer:e.transferSize,decoded:e.decodedBodySize}))""")
                assert len(warm)>=15,role+': warm graph missing'
                assert all(x['transfer']==0 and x['decoded']>0 for x in warm),role+': cache misses'
                print('PASS_HOSTED_IMMUTABLE_CACHE',role,'resources',len(warm),'transferred',sum(x['transfer'] for x in warm),flush=True)
                values=[]
                counts=[]
                first,last=targets[role]
                for i in range(8):
                    if page.locator('aside.sidebar [data-go="'+first+'"]').count():
                        page.locator('aside.sidebar [data-go="'+first+'"]').click()
                        ready(page)
                    page.wait_for_load_state('networkidle')
                    calls=[]
                    def record(req):
                        if '/api/v1/' in req.url:calls.append(req.url.split('?')[0].split('/api/v1/')[1])
                    page.on('request',record)
                    try:
                        start=time.perf_counter()
                        page.locator('aside.sidebar [data-go="'+last+'"]').click()
                        ready(page)
                        values.append(round(1000*(time.perf_counter()-start),1))
                        assert page.locator('#main h1').is_visible()
                        assert page.locator('#main .error[role="alert"]').count()==0,role
                        if role=='Admin':
                            assert page.locator('.record-results').is_visible()
                            assert not any(s.startswith('courses/departments/') for s in calls)
                        if role=='Coordinator':assert not any(s.startswith('courses/departments/') for s in calls)
                        if role=='HOD':assert not any(s.endswith('/setup') for s in calls)
                        if role=='Student':assert calls.count('me/student-home')==1
                        counts.append(len(calls))
                    finally:page.remove_listener('request',record)
                    page.wait_for_load_state('networkidle')
                print('HOSTED_ROUTE_LATENCY',role,json.dumps({'median_ms':statistics.median(values),'p95_ms':sorted(values)[math.ceil(.95*len(values))-1],'samples':len(values),'median_requests':statistics.median(counts)}),flush=True)
            finally:context.close()
    finally:browser.close()
