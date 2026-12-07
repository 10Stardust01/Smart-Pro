import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp, mkdir, readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {tmpdir} from 'node:os';

const profile = await mkdtemp(resolve(tmpdir(),'smartpro-prc-chrome-'));
const chrome = spawn(process.env.CHROME_BIN || (process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':'chromium'), [
  '--headless=new','--disable-gpu','--disable-background-networking','--no-first-run',
  '--disable-component-update','--disable-sync','--remote-debugging-port=0',
  '--remote-debugging-address=127.0.0.1', '--user-data-dir='+profile,'about:blank',
], {windowsHide:true,stdio:'ignore'});
const wait = ms=>new Promise(r=>setTimeout(r,ms));
let ws;
try {
  let targets;
  for(let i=0;i<50 && !targets;i++){
    try {const port=(await readFile(resolve(profile,'DevToolsActivePort'),'utf8')).split('\n')[0].trim();targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();}
    catch {await wait(100);}
  }
  assert.ok(targets);
  ws = new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
  await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true});});
  let id=0;
  const pending = new Map();
  ws.addEventListener('message', e=>{const msg=JSON.parse(e.data);if(msg.id && pending.has(msg.id)){const [ok,no]=pending.get(msg.id);pending.delete(msg.id);msg.error?no(msg.error):ok(msg.result);}});
  const call=(method,params={})=>new Promise((ok,no)=>{pending.set(++id,[ok,no]);ws.send(JSON.stringify({id,method,params}));});
  const js=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true})).result.value;
  const until=async expression=>{for(let i=0;i<300;i++){if(await js(expression))return;await wait(70);}throw Error(expression);};
  const clickText=async text=>{
    const find="Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes("+JSON.stringify(text)+"))";
    await until("!!"+find); await js(find+".click()");
  };


 const root='http://127.0.0.1:'+process.argv[2]+'/';
 const q=s=>'document.querySelector('+JSON.stringify(s)+')';
 const click=async s=>{await until(q(s));await js(q(s)+'.click()');};
 const navigate=async url=>{await call('Page.navigate',{url});await wait(450);};
 const sign=async(alias,role)=>{await navigate(root);await js('sessionStorage.clear()');await navigate(root);await click('[data-alias="'+alias+'"]');await wait(600);const s='[data-action="choose-role"][data-role="'+role+'"]';if(await js(q(s)+'!==null'))await click(s);await wait(600);};
 const capture=async name=>{const res=await call('Page.captureScreenshot',{format:'png'});const dir=process.env.SMARTPRO_BROWSER_OUTPUT||'.test-data/browser';await mkdir(dir,{recursive:true});await writeFile(resolve(dir,name+'.png'),Buffer.from(res.data,'base64'));};
 try{
 await sign('coordinator','Coordinator');
 await navigate(root+'?offering='+process.argv[3]+'&section=prc');
 await until(q('[data-form="committee-appoint"]'));
 await js(q('[data-form="committee-appoint"] select')+'.value='+JSON.stringify(process.argv[4]));
 await click('[data-form="committee-appoint"] button');
 await click('[data-form="committee-member"] [value="DESIGNATE"]');
 await until('document.querySelector(".committee-list")?.innerText.includes("Designated recorder")');
 await capture('smartpro-prc-coordinator');
 await sign('faculty-a','Faculty');
 await until(q('[data-form="committee-record"]'));
 await click('[data-form="committee-record"]');
 await js('document.querySelector(\'[data-form="committee-record"]\').closest("article").querySelector(\'[data-action="preview-document"]\').click()');
 await until('document.querySelector("#document-preview")?.open && document.querySelector("#document-preview img")?.naturalWidth>0');
 await click('#document-preview [data-action="close-document"]');
 await js(q('[data-form="committee-record"] select')+'.value="APPROVE"');
 await click('[data-form="committee-record"] button');
 await until('!document.querySelector(\'[data-form="committee-record"]\') && document.body.innerText.includes("Approved")');
 await navigate(root);
 await until('document.body.innerText.includes("Approved")');await capture('smartpro-prc-faculty');
 await sign('student-a','Student');
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
 await navigate(root+'?work=documents&workProject='+process.argv[5]);
 await until('document.body.innerText.includes("PRC approved")');
 await js('Array.from(document.querySelectorAll("summary")).find(s=>s.textContent.includes("PRC decision history")).click()');
 await until('document.body.innerText.includes("Submission 1")');
 assert.ok(await js('document.documentElement.scrollWidth<=document.documentElement.clientWidth'));
 await js('Array.from(document.querySelectorAll("summary")).find(s=>s.textContent.includes("PRC decision history")).scrollIntoView({block:"center"})');
 await capture('smartpro-prc-student-mobile');
 await until(q('[data-form="guide-approach"]'));
 await js(q('[data-form="guide-approach"] select')+'.value='+JSON.stringify(process.argv[4]));
 await click('[data-form="guide-approach"] button');
 await until('!document.querySelector(\'[data-form="guide-approach"]\') && !document.querySelector("main.loading")');
 await sign('faculty-a','Faculty');
 await click('[data-form="guide-response"][data-project="'+process.argv[5]+'"] [value="ACCEPT"]');
 await until('!document.querySelector(\'[data-form="guide-response"]\') && !document.querySelector("main.loading")');
 console.log('Browser PASS: Coordinator appointment and designation, private preview, recorded decision, mobile Student history, team request and Guide acceptance');
 } catch(error){console.error((await js('document.body.innerText')).slice(0,1800));throw error;}
} finally {ws?.close();chrome.kill();}
