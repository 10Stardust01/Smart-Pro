"""Read-only five-role navigation against hosted API with candidate frontend assets.

No credentials, private data or screenshots are emitted. Browser request injection
is restricted to checked-out frontend assets and intentional synthetic read failures.
This does not certify deployment of the candidate.
"""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
from hosted_reviewer_authenticated_smoke import accounts_from_environment, BASE, ROLES

FRONTEND = Path(__file__).resolve().parents[1] / "frontend"
NAV = "aside.sidebar nav button[data-go]"

def ready(page):
    page.wait_for_function("() => document.querySelector('#main')?.getAttribute('aria-busy')==='false'", timeout=60000)

def open_workspace(browser, role, account):
    ctx = browser.new_context(viewport={"width":1280,"height":900})
    page = ctx.new_page()
    page.set_default_timeout(35000)
    def asset(route):
        name=route.request.url.split("?",1)[0].rsplit("/",1)[-1]
        path=FRONTEND/name
        if path.is_file() and path.suffix in (".js",".css"):
            route.fulfill(status=200, path=path, content_type="text/javascript" if path.suffix==".js" else "text/css")
        else:
            route.continue_()
    page.route(BASE+"/demo-assets/**", asset)
    page.goto(BASE+"/reviewer/login",wait_until="domcontentloaded",timeout=90000)
    page.locator('input[name="username"]').fill(account["alias"])
    page.locator('input[name="password"]').fill(account["password"])
    page.get_by_role("button",name="Sign in").click()
    page.wait_for_url(BASE+"/",timeout=60000)
    page.locator('button[data-action="login"][data-alias="'+account["alias"]+'"]').click()
    page.wait_for_function("() => !!document.querySelector('button[data-action=choose-role], aside.sidebar nav')",timeout=60000)
    picker=page.locator('button[data-action="choose-role"][data-role="'+role+'"]')
    if picker.count():
        picker.click()
    elif page.locator("#activeRole").count():
        page.locator("#activeRole").select_option(role)
    page.locator(NAV).first.wait_for(state="visible")
    ready(page)
    return ctx,page

def navigate(page, dest):
    page.locator(NAV+'[data-go="'+dest+'"]').click()
    ready(page)
    assert page.locator(NAV+'[aria-current="page"]').get_attribute("data-go")==dest
    assert page.locator("#main .error[role=alert]").count()==0, "Unexpected error in "+dest
    assert page.locator("#workspace-unavailable-title").count()==0

def student_failure_paths(page):
    pattern=BASE+"/api/v1/me/memberships"
    failures={"remaining":2,"count":0}
    def fail_read(route):
        if failures["remaining"]:
            failures["remaining"]-=1
            failures["count"]+=1
            route.abort("failed")
        else:
            route.continue_()
    page.route(pattern,fail_read)
    page.locator(NAV+'[data-go="results"]').click()
    ready(page)
    assert failures["count"]==2, "Expected bounded read retry"
    assert page.locator("#workspace-unavailable-title").is_visible()
    assert page.get_by_text("No assessment results yet",exact=True).count()==0
    page.get_by_role("button",name="Retry loading page").click()
    ready(page)
    assert page.locator("#workspace-unavailable-title").count()==0
    assert page.locator("#main .error[role=alert]").count()==0
    page.unroute(pattern,fail_read)
    navigate(page,"teams")
    failures={"remaining":1,"count":0}
    page.route(pattern,fail_read)
    navigate(page,"results")
    assert failures["count"]==1
    page.unroute(pattern,fail_read)
    page.reload(wait_until="domcontentloaded")
    ready(page)
    assert page.locator(NAV+'[aria-current="page"]').get_attribute("data-go")=="results"
    assert page.locator("#main .error[role=alert]").count()==0
    print("PASS_STUDENT_NETWORK_FAILURE_RETRY_RELOAD",flush=True)

def main():
    accounts=accounts_from_environment()
    destinations={"Student":("documents","teams","enrollment","overview"),
                  "Faculty":("documents","evaluations","overview"),
                  "Coordinator":("audit","courses"),
                  "HOD":("projects","courses","overview"),
                  "Admin":("records","setup","overview")}
    with sync_playwright() as p:
        browser=p.chromium.launch()
        try:
            for role in ROLES:
                ctx,page=open_workspace(browser,role,accounts[role])
                try:
                    js_errors=[]
                    page.on("pageerror",lambda _:js_errors.append("uncaught browser error"))
                    for dest in destinations[role]:
                        navigate(page,dest)
                    if role=="Student":
                        student_failure_paths(page)
                    assert not js_errors, role+": "+str(js_errors)
                    page.set_viewport_size({"width":390,"height":844})
                    ready(page)
                    assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth + 2"), role+": mobile overflow"
                    print("PASS_CANDIDATE_NAVIGATION",role,flush=True)
                finally:
                    ctx.close()
        finally:
            browser.close()

if __name__=="__main__":
    main()
