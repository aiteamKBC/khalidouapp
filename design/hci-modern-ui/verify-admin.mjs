import { chromium, expect as baseExpect } from '../../e2e/node_modules/@playwright/test/index.mjs';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
const expect=baseExpect.configure({timeout:10000});
const previewUrl=process.env.HCI_PREVIEW_URL||'http://127.0.0.1:5192/';
const root='design/hci-modern-ui/prototype';
async function fingerprint(){
  const hash=createHash('sha256');
  async function visit(path){
    if((await fs.stat(`${root}/${path}`)).isDirectory()){
      for(const name of (await fs.readdir(`${root}/${path}`)).sort())await visit(`${path}/${name}`);
    }else{hash.update(path+'\n');hash.update((await fs.readFile(`${root}/${path}`,'utf8')).replaceAll('\r\n','\n'));}
  }
  for(const path of ['src','index.html','local-preview.tsx','vite.config.mjs','tsconfig.preview.json'])await visit(path);
  return hash.digest('hex');
}
const evidence={source:JSON.parse(await fs.readFile('design/hci-modern-ui/SOURCE.json','utf8')).source_commit,sourceFingerprint:await fingerprint(),checks:[],errors:[],mutations:[],layouts:[]};
const browser=await chromium.launch({headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
page.setDefaultTimeout(10000);
page.on('pageerror',e=>evidence.errors.push(e.message));
page.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))evidence.mutations.push({method:r.method(),url:r.url()});});
await page.addInitScript(()=>{
  const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);
  window.photoUrls={created:[],revoked:[]};
  URL.createObjectURL=blob=>{const url=create(blob);window.photoUrls.created.push(url);return url;};
  URL.revokeObjectURL=url=>{window.photoUrls.revoked.push(url);revoke(url);};
  const NativeImage=window.Image;
  window.Image=function(...args){
    const img=new NativeImage(...args);
    let callback=null;
    Object.defineProperty(img,'onload',{configurable:true,get:()=>callback,set:fn=>{
      callback=fn;img.addEventListener('load',event=>{
        if(window.holdPhotoDecode){window.releasePhoto=()=>fn?.call(img,event);}else fn?.call(img,event);
      },{once:true});
    }});
    return img;
  };
  window.Image.prototype=NativeImage.prototype;
});
const add=(name,extra={})=>{evidence.checks.push({name,...extra});console.log('PASS '+name);};
const nav=async(name)=>{
  if(name!=='Settings' && await page.getByRole('button',{name:'Workspace: HR Manager. Switch workspace',exact:true}).count()){
    await page.getByRole('button',{name:'Workspace: HR Manager. Switch workspace',exact:true}).click();
    await page.getByRole('menuitem').filter({hasText:'Human Capital'}).click();
  }
  const n=['Settings','HR Manager'].includes(name)?'Secondary':'Primary';
  await page.getByRole('navigation',{name:n,exact:true}).getByRole('link',{name,exact:true}).click();
};
const settings=()=>nav('Settings');
const employees=()=>nav('Employees');
const profile=async(name)=>{await employees();await page.getByRole('link',{name:new RegExp(name)}).first().click();};
const choose=async(scope,name,value)=>{await scope.getByRole('combobox',{name,exact:true}).click();await page.getByRole('option',{name:value,exact:true}).click();};
const drawer=()=>page.getByRole('dialog',{name:'Assign assessment',exact:true});
const openAssign=async()=>{await page.getByRole('button',{name:'Assign assessment',exact:true}).first().click();await expect(drawer()).toBeVisible();};
const photo=()=>page.locator('[data-testid="photo-control"] img[src^="blob:"]');
const fixture='frontend/admin-dashboard/public/admin/khaliduo-logo.png';
const picker=()=>page.locator('input[type="file"]');
try{
  await page.goto(previewUrl,{waitUntil:'domcontentloaded'});
  await expect(page.getByText('No assessments assigned yet',{exact:true})).toBeVisible();
  await settings();
  await expect(page.getByTestId('sample-counts')).toContainText('Assignments you created0');
  await expect(page.getByTestId('sample-counts')).toContainText('Not loaded');
  add('Clean startup has zero assignments; example results require explicit action');

  await nav('Overview');await openAssign();
  await drawer().getByRole('button',{name:'Create preview assignment',exact:true}).click();
  await expect(drawer()).toContainText('Choose an assessment.');
  await choose(drawer(),'Assessment','Career interests survey');
  await drawer().getByRole('combobox',{name:'Employee',exact:true}).click();
  await page.getByRole('option',{name:/^Amara Lindqvist/}).click();
  await drawer().getByRole('textbox',{name:'Instructions for this assignment (optional)',exact:true}).fill('Please complete this individual preview before Friday.');
  await drawer().getByRole('textbox',{name:'Start date',exact:true}).fill('2026-12-10');
  await drawer().getByRole('textbox',{name:'Due date',exact:true}).fill('2026-12-09');
  await drawer().getByRole('button',{name:'Create preview assignment',exact:true}).click();
  await expect(drawer()).toContainText('The due date must be on or after the start date.');
  await drawer().getByRole('textbox',{name:'Due date',exact:true}).fill('2026-12-24');
  await expect(drawer().getByTestId('review-recipients')).toHaveText('Amara Lindqvist');
  await drawer().getByRole('button',{name:'Create preview assignment',exact:true}).click();
  await expect(drawer()).toBeHidden();
  await profile('Amara Lindqvist');
  await expect(page.getByTestId('assignment-instructions').filter({visible:true})).toHaveText(/Please complete this individual preview before Friday/);
  add('Individual assignment validates dates, creates one named recipient and preserves custom instructions');

  await openAssign();
  await drawer().getByRole('radio',{name:'Department Its current eligible roster',exact:true}).click();
  await choose(drawer(),'Assessment','Career interests survey');
  await choose(drawer(),'Department','People Operations');
  await expect(drawer().getByRole('list',{name:'Recipients',exact:true}).getByRole('listitem')).toHaveCount(2);
  await expect(drawer().getByTestId('review-recipients')).toHaveText('2 employees will receive it: Leila Hartmann, Marcus Oyelaran');
  await drawer().getByRole('button',{name:'Create preview assignment',exact:true}).click();
  await settings();await expect(page.getByTestId('sample-counts')).toContainText('Assignments you created3');
  await profile('Amara Lindqvist');await openAssign();
  await drawer().getByRole('radio',{name:'Department Its current eligible roster',exact:true}).click();
  await choose(drawer(),'Assessment','Career interests survey');await choose(drawer(),'Department','People Operations');
  await expect(drawer().getByTestId('department-roster')).toContainText('0 recipients in People Operations, 2 not included');
  await expect(drawer().getByRole('list',{name:'Not included',exact:true})).toContainText('Already assigned');
  await drawer().getByRole('button',{name:'Create preview assignment',exact:true}).click();
  await expect(drawer()).toBeVisible();
  await choose(drawer(),'Assessment','Technical skills profile');
  await expect(drawer().getByRole('list',{name:'Not included',exact:true})).toContainText('Outside audience');
  await choose(drawer(),'Department','AI Team');
  await expect(drawer().getByRole('list',{name:'Recipients',exact:true}).getByRole('listitem')).toHaveCount(4);
  await expect(drawer().getByRole('list',{name:'Not included',exact:true})).toContainText('Irene Solberg');
  await expect(drawer().getByRole('list',{name:'Not included',exact:true})).toContainText('No longer employed');
  await page.keyboard.press('Escape');
  add('Department creates exactly its two eligible people; duplicates, former staff and unrelated technical recipients are excluded');

  await employees();await page.getByRole('button',{name:'Add employee',exact:true}).click();
  const addDialog=page.getByRole('dialog',{name:'Add employee',exact:true});
  await addDialog.getByRole('button',{name:'Add preview employee',exact:true}).click();
  await expect(addDialog.getByRole('textbox',{name:'Full name',exact:true})).toHaveAttribute('aria-invalid','true');
  await addDialog.getByRole('textbox',{name:'Full name',exact:true}).fill('Pilot Preview Person');
  await addDialog.getByRole('textbox',{name:'Job title',exact:true}).fill('Operations Associate');
  await choose(addDialog,'Department','People Operations');
  await addDialog.getByRole('textbox',{name:'Date of joining',exact:true}).fill('2026-12-01');
  await addDialog.getByRole('button',{name:'Add preview employee',exact:true}).click();
  await expect(page).toHaveURL(/\/employees\/n01/);
  await expect(page.getByRole('heading',{name:'Pilot Preview Person',exact:true})).toBeVisible();
  await expect(page.getByRole('switch',{name:'Pilot participant, under evaluation',exact:true})).toBeChecked();
  await expect(page.getByRole('main')).toContainText('No assessments assigned');
  await expect(page.getByRole('main')).toContainText('Active');
  await page.getByRole('switch',{name:'Pilot participant, under evaluation',exact:true}).uncheck();
  await expect(page.getByRole('main')).toContainText('Active');
  await expect(page.getByRole('main')).toContainText('No assessments assigned');
  add('New shared employee starts Pilot and Active with no automatic assessment; Pilot changes do not change employment');

  await page.getByRole('tab',{name:'HR snapshot',exact:true}).click();
  await expect(page.getByRole('main')).toContainText('No tracker data in this preview');
  const hrLink=page.getByRole('link',{name:/HR Manager/}).filter({visible:true});
  await hrLink.first().click();
  await expect(page).toHaveURL(/employee=n01/);
  await expect(page.getByTestId('tracker-unknown')).toContainText('Pilot Preview Person');
  await expect(page.getByTestId('tracker-summary')).not.toContainText('Work today, sample');
  add('HR snapshot keeps the selected shared ID and unknown tracker state, without borrowing another employee time');

  await profile('Pilot Preview Person');await picker().setInputFiles(fixture);
  await expect(photo()).toBeVisible();const photoUrl=await photo().getAttribute('src');
  await employees();await expect(page.locator(`img[src="${photoUrl}"]`)).toBeVisible();
  await page.getByRole('link',{name:/Pilot Preview Person/}).click();
  await page.getByRole('tab',{name:'HR snapshot',exact:true}).click();
  await page.getByRole('link',{name:/HR Manager/}).filter({visible:true}).first().click();
  await expect(page.getByTestId('tracker-summary').locator(`img[src="${photoUrl}"]`)).toBeVisible();
  await profile('Pilot Preview Person');
  add('One in-memory photo survives navigation and is shared by HCI directory, profile and selected HR summary');
  const png=(await fs.readFile(fixture));
  for(const bad of [
    {name:'blocked.svg',mimeType:'image/svg+xml',buffer:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')},
    {name:'fake.png',mimeType:'image/png',buffer:Buffer.from('<svg/>')},
    {name:'truncated.png',mimeType:'image/png',buffer:png.subarray(0,20)},
    {name:'oversize.png',mimeType:'image/png',buffer:Buffer.concat([png,Buffer.alloc(2*1024*1024+1-png.length)])},
  ]){
    await picker().setInputFiles(bad);await expect(page.getByRole('alert')).toContainText('The previous photo was kept.');
    await expect(photo()).toHaveAttribute('src',photoUrl);
  }
  add('SVG, spoofed, truncated and oversized photos are rejected without losing the previous image');
  await page.getByRole('button',{name:'Remove photo',exact:true}).click();await expect(photo()).toHaveCount(0);
  await expect.poll(()=>page.evaluate(url=>window.photoUrls.revoked.includes(url),photoUrl)).toBe(true);
  add('Removing a photo revokes its owned object URL');

  // Existing e01 survives Reset, so an obsolete decode must not restore its image.
  await profile('Amara Lindqvist');
  await page.evaluate(()=>{window.holdPhotoDecode=true;delete window.releasePhoto;});
  await picker().setInputFiles(fixture);await page.waitForFunction(()=>typeof window.releasePhoto==='function');
  await settings();await page.getByRole('button',{name:'Reset to clean preview',exact:true}).click();
  await profile('Amara Lindqvist');await page.evaluate(()=>window.releasePhoto());
  await expect.poll(()=>page.evaluate(()=>window.photoUrls.created.every(u=>window.photoUrls.revoked.includes(u)))).toBe(true);
  await expect(photo()).toHaveCount(0);
  await expect(page.getByRole('main')).toContainText('No assessments assigned');
  add('Reset during delayed photo decode invalidates the pending request and revokes the URL');

  await page.evaluate(()=>{window.holdPhotoDecode=false;});await picker().setInputFiles(fixture);await expect(photo()).toBeVisible();
  await page.evaluate(()=>{window.holdPhotoDecode=true;delete window.releasePhoto;});
  await picker().setInputFiles(fixture);await page.waitForFunction(()=>typeof window.releasePhoto==='function');
  await page.getByRole('button',{name:'Remove photo',exact:true}).click();await page.evaluate(()=>window.releasePhoto());
  await expect.poll(()=>page.evaluate(()=>window.photoUrls.created.every(u=>window.photoUrls.revoked.includes(u)))).toBe(true);
  await expect(photo()).toHaveCount(0);
  add('Removing a photo during delayed replacement wins over the stale decode');

  await settings();await page.getByRole('button',{name:'Reset to clean preview',exact:true}).click();
  await profile('Amara Lindqvist');await page.getByRole('switch',{name:'Pilot participant, under evaluation',exact:true}).check();
  await settings();await expect(page.getByRole('button',{name:'Reset to clean preview',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'Reset to clean preview',exact:true}).click();
  await profile('Amara Lindqvist');await expect(page.getByRole('switch',{name:'Pilot participant, under evaluation',exact:true})).not.toBeChecked();
  await page.evaluate(()=>{window.holdPhotoDecode=false;});await picker().setInputFiles(fixture);await expect(photo()).toBeVisible();
  await settings();await expect(page.getByRole('button',{name:'Reset to clean preview',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'Reset to clean preview',exact:true}).click();await profile('Amara Lindqvist');await expect(photo()).toHaveCount(0);
  add('Reset remains available after only a Pilot or photo change and clears both');

  await openAssign();await choose(drawer(),'Assessment','Career interests survey');
  await drawer().getByRole('textbox',{name:'Instructions for this assignment (optional)',exact:true}).fill('Keep this manually assigned instruction.');
  await drawer().getByRole('button',{name:'Create preview assignment',exact:true}).click();
  await expect(drawer()).toBeHidden();
  await settings();await page.getByRole('button',{name:'Load example results',exact:true}).click();
  await expect(page.getByTestId('sample-counts')).toContainText('Assignments you created1');
  await expect(page.getByTestId('sample-counts')).toContainText('Example assignments31');
  await profile('Amara Lindqvist');
  await expect(page.getByTestId('assignment-instructions').filter({visible:true})).toContainText('Keep this manually assigned instruction.');
  add('Optional example loading preserves the manual employee-assessment pair and its instructions: one manual plus 31 examples');

  const storage=await page.evaluate(()=>({local:Object.keys(localStorage),session:Object.keys(sessionStorage)}));
  if(storage.local.some(k=>k!=='khaliduo-preview-theme')||storage.session.length)throw Error('Unexpected preview persistence');
  if(evidence.errors.length||evidence.mutations.length)throw Error('Page errors or mutating network requests observed');
  add('Inspected journeys produce no script errors, mutating requests or photo/employee browser-storage records');
  evidence.finalSourceFingerprint=await fingerprint();
  if(evidence.sourceFingerprint!==evidence.finalSourceFingerprint)throw Error('Source changed during verification');
  evidence.verdict='PASSED scoped admin workflow preview checks';
}catch(error){
  evidence.failure=String(error);process.exitCode=1;console.log('FAIL '+error);
  console.log((await page.locator('body').ariaSnapshot()).slice(0,13000));
  await page.screenshot({path:'.local-dev/hci-admin-failure.png',fullPage:true});
}finally{
  await fs.writeFile('.local-dev/hci-admin-verification.json',JSON.stringify(evidence,null,2));
  await browser.close();
}
