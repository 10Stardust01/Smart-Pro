"""Read-only checks of actual deployed role workspaces; no private screenshot or data export."""
from pathlib import Path
from playwright.sync_api import sync_playwright
from hosted_reviewer_authenticated_smoke import accounts_from_environment, BASE, ROLES

FRONTEND = Path(__file__).resolve().parents[1] / "frontend"
NAV = "aside.sidebar nav [data-go]"

def ready(page):
    page.wait_for_function("() => document.querySelector('#main')?.getAttribute('aria-busy')==='false'", timeout=60000)

def open_workspace(browser, role, account):
    ctx = browser.new_context(viewport={"width":1280,"height":900})
    page = ctx.new_page()
    page.set_default_timeout(35000)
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

def main():
    accounts=accounts_from_environment()
    with sync_playwright() as p:
        browser=p.chromium.launch()
        ctx,page=open_workspace(browser,"Student",accounts["Student"])
        try:
            errors=[]
            page.on("pageerror",lambda _:errors.append("uncaught browser error"))
            navigate(page,"overview")
            assert page.get_by_role("heading",name="My academic overview",exact=True).is_visible()
            cards=page.locator(".home-offering-card")
            assert cards.count()>=4 and cards.count()<=8, "Expected current synthetic student's eligible offerings"
            assert page.locator(".record-tabs").count()==0
            assert page.locator(".home-offering-grid .record-feedback").count()==0
            assert page.locator(".home-offering-grid .home-project-link").count()>=3
            print("PASS_HOSTED_STUDENT_OFFERING_COUNT",cards.count(),flush=True)
            for width in (390,768,1280):
                page.set_viewport_size({"width":width,"height":900})
                assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth + 2"),"Horizontal overflow"
                assert cards.first.is_visible()
                assert cards.first.locator("button").first.bounding_box()["height"]>=44
                if width==390:
                    assert page.evaluate("() => getComputedStyle(document.querySelector('.home-offering-grid')).gridTemplateColumns.split(' ').length===1"),"Mobile cards should stack"
            print("PASS_HOSTED_STUDENT_OVERVIEW_RESPONSIVE",flush=True)
            project=cards.locator('[data-action="open-project"]').first
            assert project.count()==1
            project_id=project.get_attribute("data-project")
            project.click()
            ready(page)
            assert page.locator(NAV+'[aria-current="page"]').get_attribute("data-go")=="documents"
            assert page.locator("#workspace-unavailable-title").count()==0
            assert "workProject="+project_id in page.url
            navigate(page,"overview")
            register=cards.locator('[data-action="home-offering-open"][data-destination="projects"]').first
            assert register.count()==1,"Expected offering with team but no project"
            offering_id=register.get_attribute("data-offering")
            register.click()
            ready(page)
            assert page.locator(NAV+'[aria-current="page"]').get_attribute("data-go")=="documents"
            assert "work=projects" in page.url
            assert page.locator("#offeringChoice").input_value()==offering_id
            assert "studentOffering="+offering_id in page.url
            assert page.locator("#workspace-unavailable-title").count()==0
            assert page.locator("#main .error[role=alert]").count()==0
            navigate(page,"overview")
            more=cards.locator('[data-action="home-offering-open"][data-destination="documents"]').first
            if more.count():
                offering_id=more.get_attribute("data-offering")
                more.click()
                ready(page)
                assert page.locator(".project-work-library").is_visible()
                assert "workOffering="+offering_id in page.url
                navigate(page,"overview")
            page.reload(wait_until="domcontentloaded")
            ready(page)
            assert page.get_by_role("heading",name="My academic overview",exact=True).is_visible()
            assert page.locator(".home-offering-card").count()>=4
            assert not errors
            print("PASS_HOSTED_STUDENT_OVERVIEW_NAVIGATION_RELOAD",flush=True)
        finally:
            ctx.close()
            browser.close()

if __name__=="__main__":
    main()
