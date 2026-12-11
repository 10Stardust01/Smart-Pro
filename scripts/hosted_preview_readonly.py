"""Read-only hosted verification of deployed assets; no fixture writes or request interception."""
from playwright.sync_api import sync_playwright
from hosted_reviewer_authenticated_smoke import accounts_from_environment, BASE
from hosted_workspace_navigation import ready
from urllib.parse import urlencode
from time import perf_counter
import statistics

def main():
    entry=accounts_from_environment()["Student"]
    with sync_playwright() as p:
        browser=p.chromium.launch()
        ctx=browser.new_context(viewport={"width":1280,"height":900})
        page=ctx.new_page()
        page.set_default_timeout(60000)
        try:
            page.goto(BASE+"/reviewer/login",wait_until="domcontentloaded",timeout=90000)
            page.locator('input[name="username"]').fill(entry["alias"])
            page.locator('input[name="password"]').fill(entry["password"])
            page.get_by_role("button",name="Sign in").click()
            page.wait_for_url(BASE+"/",timeout=60000)
            page.locator('button[data-action="login"][data-alias="'+entry["alias"]+'"]').click()
            page.wait_for_function("() => !!document.querySelector('button[data-action=choose-role], aside.sidebar nav')",timeout=60000)
            picker=page.locator('button[data-action="choose-role"][data-role="Student"]')
            if picker.count():picker.click()
            elif page.locator("#activeRole").count():page.locator("#activeRole").select_option("Student")
            page.locator("aside.sidebar nav").wait_for(state="visible")
            ready(page)
            headers={"X-Smartpro-Role":"Student"}
            offered=ctx.request.get(BASE+"/api/v1/me/curriculum-offerings",headers=headers)
            assert offered.ok,"Offering access unavailable"
            offerings=offered.json()["results"]
            evidence=None
            for offering in offerings:
                oid=offering["id"]
                projects=ctx.request.get(BASE+"/api/v1/me/projects?offeringId="+oid,headers=headers)
                assert projects.ok,"Project listing unavailable"
                for project in projects.json()["results"]:
                    status=ctx.request.get(BASE+"/api/v1/prc/projects/"+project["id"],headers=headers)
                    if status.ok:
                        history=status.json().get("history",[])
                        if any(h.get("recorderRole")=="DESIGNATED_PRC_RECORDER" and h.get("mirroredFeedbackAt") for h in history):
                            evidence=(oid,project["id"],history)
                            break
                if evidence:break
            assert evidence,"Configured hosted student has no accessible PRC recorder fixture"
            oid,pid,history=evidence
            page.goto(BASE+"/?"+urlencode({"work":"projects","studentOffering":oid}),wait_until="domcontentloaded")
            ready(page)
            page.get_by_role("heading",name="Your registered project",exact=True).wait_for()
            page.get_by_role("heading",name="Project already registered").wait_for()
            assert page.locator('form[data-form="prepare-proposal"]').count()==0
            page.locator('button[data-action="open-project"][data-project="'+pid+'"]').click()
            ready(page)
            page.get_by_role("heading",name="Submission and feedback history").wait_for()
            button=page.locator('#main button[data-action="preview-document"]:visible').first
            button.wait_for()
            dialog=page.locator('#document-preview')
            image=dialog.locator('img')
            latencies=[]
            for _ in range(3):
                started=perf_counter()
                # Check within the same JS task as the click, before fetch completion.
                immediate=button.evaluate("(button) => {button.click(); const d=document.querySelector('#document-preview'); return d.open && d.getAttribute('aria-busy')==='true' && document.querySelector('#preview-status').textContent.includes('Loading');}")
                assert immediate,"Preview must open synchronously with loading state"
                image.wait_for(state="visible")
                latencies.append(round((perf_counter()-started)*1000))
                assert dialog.get_attribute('aria-busy') is None
                assert image.evaluate("(img) => img.complete && img.naturalWidth>0")
                dialog.get_by_role("button",name="Close preview").click()
                dialog.wait_for(state="hidden")
                page.wait_for_function("() => !document.querySelector('#document-preview img').hasAttribute('src')")
            print("HOSTED_PREVIEW_LATENCY_MS first="+str(latencies[0])+" repeats="+str(latencies[1:])+" median="+str(statistics.median(latencies)),flush=True)
            # Close during fetch, then confirm a late response cannot reopen the dialog.
            button.click()
            dialog.get_by_role("button",name="Close preview").click()
            page.wait_for_function("() => !document.querySelector('#document-preview').open && !document.querySelector('#document-preview img').hasAttribute('src')")
            page.wait_for_timeout(750)
            assert not dialog.is_visible()
            print("PASS_HOSTED_PREVIEW_LOADING_REOPEN_CLOSE",flush=True)
            for h in history:
                if not h.get("mirroredFeedbackAt"):continue
                record=page.locator('.student-attempt-record[data-attempt="'+str(h["attemptNo"])+'"]')
                assert record.count()==1,"Attempt missing"
                assert record.locator(".student-attempt-decision").get_by_text("Faculty · Designated PRC recorder",exact=False).count()==1
                assert record.locator(".student-attempt-decision").get_by_text(h["recorderName"],exact=True).count()==1
                if h.get("comment"):
                    assert record.get_by_text(h["comment"],exact=True).count()==1,"Duplicate PRC remark"
            for width in [390,768,1280]:
                page.set_viewport_size({"width":width,"height":900})
                assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth + 2"),"Horizontal page overflow"
            print("PASS_HOSTED_REGISTRATION_EXISTING_PROJECT_AND_PRC_ATTRIBUTION",flush=True)
        finally:
            ctx.close()
            browser.close()

if __name__=="__main__":
    main()
