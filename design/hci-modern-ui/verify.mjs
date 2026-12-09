import { chromium, expect as baseExpect } from '../../e2e/node_modules/@playwright/test/index.mjs';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
const expect = baseExpect.configure({timeout:12000});
const previewUrl=process.env.HCI_PREVIEW_URL||'http://127.0.0.1:5192/';
const routeUrl=route=>previewUrl.endsWith('#/')?previewUrl.slice(0,-1)+route:new URL(route,previewUrl).href;
const browser = await chromium.launch({headless:true});
const context = await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
const page = await context.newPage();
page.setDefaultTimeout(10000);
const sourceRoot='design/hci-modern-ui/prototype';
const sourceHash=createHash('sha256');
async function fingerprint(path) {
  const info=await fs.stat(`${sourceRoot}/${path}`);
  if(info.isDirectory()) { for(const name of (await fs.readdir(`${sourceRoot}/${path}`)).sort()) await fingerprint(`${path}/${name}`); }
  else { sourceHash.update(path+'\n');sourceHash.update((await fs.readFile(`${sourceRoot}/${path}`,'utf8')).replaceAll('\r\n','\n')); }
}
for(const path of ['src','index.html','local-preview.tsx','vite.config.mjs','tsconfig.preview.json']) await fingerprint(path);
const source=JSON.parse(await fs.readFile('design/hci-modern-ui/SOURCE.json','utf8')).source_commit;
const evidence = {source,sourceFingerprint:sourceHash.digest('hex'),harness:'client-side export; examples explicitly loaded; original assets use initials fallback locally',checks:[],errors:[],mutations:[],layouts:[]};
page.on('pageerror',error=>evidence.errors.push(error.message));
page.on('request',request=>{if(!['GET','HEAD'].includes(request.method()))evidence.mutations.push({method:request.method(),url:request.url()});});
const add=(name,extra={})=>{evidence.checks.push({name,...extra});console.log('PASS '+name);};
const open=async(route)=>{
  await page.goto(routeUrl(route),{waitUntil:'domcontentloaded'});
  // A different fragment navigates without a document load. These independent
  // regression cases require the same fresh state as a full-path reload.
  if(previewUrl.endsWith('#/')) await page.reload({waitUntil:'domcontentloaded'});
  await page.getByRole('button',{name:/^(Dark|Light) theme$/}).waitFor();
  const mobile=page.getByRole('button',{name:'Open menu',exact:true});
  if(await mobile.isVisible()) {
    await mobile.click();
    await page.getByRole('dialog',{name:'Menu',exact:true}).getByRole('link',{name:'Settings',exact:true}).click();
  } else await page.getByRole('navigation',{name:'Secondary'}).getByRole('link',{name:'Settings',exact:true}).click();
  await page.getByRole('button',{name:'Load example results',exact:true}).click();
  await page.goBack();
  await page.evaluate(()=>document.fonts.ready);
};
try {
  await open('/');
  await expect(page.getByRole('heading',{name:'Assessment overview',exact:true})).toBeVisible();
  await expect(page.getByText('19 / 32',{exact:true})).toBeVisible();
  await page.getByRole('combobox',{name:'Department',exact:true}).click();
  await page.getByRole('option',{name:'AI Team',exact:true}).click();
  await expect(page.getByText('8 / 13',{exact:true}).first()).toBeVisible();
  await expect(page).toHaveURL(/dept=ai/);
  add('Shared department filter changes the overview to AI Team: 8 of 13');
  await page.getByRole('region',{name:'Summary',exact:true}).getByRole('link',{name:/^Completed/}).click();
  await expect(page).toHaveURL(/dept=ai/);
  await expect(page.getByText(/Counts cover AI Team assignments only: 8 completed of 13 assigned/)).toBeVisible();
  await page.getByRole('combobox',{name:'Assessment',exact:true}).click();
  await page.getByRole('option',{name:'Development reflection',exact:true}).click();
  await expect(page.getByText(/1 completed of 2 assigned/)).toBeVisible();
  await open('/?dept=ai&assessment=a3');
  await page.getByRole('region',{name:'Summary',exact:true}).getByRole('link',{name:/^Employees assigned/}).click();
  await expect(page).toHaveURL(/dept=ai/);
  await expect(page.getByRole('main')).toContainText('Amara Lindqvist');
  await expect(page.getByRole('main')).toContainText('Tobias Renner');
  await expect(page.getByRole('main')).not.toContainText('Leila Hartmann');
  add('Department and assessment scope survives Completed and Employees drill-downs');
  await open('/assessments');
  await page.getByRole('button',{name:'Assign Career interests survey',exact:true}).click();
  const drawer=page.getByRole('dialog',{name:'Assign assessment',exact:true});
  await expect(drawer).toBeVisible();
  await drawer.getByRole('combobox',{name:'Employee',exact:true}).click();
  await page.locator('[role="option"]:not([data-disabled])').first().click();
  await drawer.getByRole('textbox',{name:'Start date',exact:true}).fill('2026-12-10');
  await drawer.getByRole('textbox',{name:'Due date',exact:true}).fill('2026-12-24');
  await expect(drawer.getByRole('region',{name:'Review',exact:true})).toContainText('24 Dec');
  await drawer.getByRole('button',{name:'Create preview assignment',exact:true}).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByText('Preview assignment created',{exact:true})).toBeVisible();
  await page.getByRole('navigation',{name:'Primary'}).getByRole('link',{name:'Overview',exact:true}).click();
  await expect(page.getByText('19 / 33',{exact:true})).toBeVisible();
  add('Eligible assignment updates the same in-memory dashboard: 32 to 33 assignments');
  await page.getByRole('button',{name:'Assign assessment',exact:true}).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('button',{name:'Assign assessment',exact:true})).toBeFocused();
  add('Assignment drawer Escape restores focus');
  await open('/assessments/a1?tab=questions');
  await page.getByRole('button',{name:'Edit as new draft',exact:true}).click();
  const question=page.getByRole('textbox',{name:/^Question 1 text/});
  await question.fill('');
  await page.getByRole('button',{name:'Save preview draft',exact:true}).click();
  await expect(question).toHaveAttribute('aria-invalid','true');
  await question.fill('Illustrative review question: how would you explain version control?');
  await page.getByRole('textbox',{name:'Section 1 title',exact:true}).fill('Working practice review');
  await page.getByRole('button',{name:'Save preview draft',exact:true}).click();
  await expect(page.getByRole('form',{name:'Edit draft questions'})).toBeHidden();
  add('Question/category draft editing validates empty text and saves a new version');
  await page.getByRole('navigation',{name:'Primary'}).getByRole('link',{name:'Employees',exact:true}).click();
  await page.getByRole('link',{name:/Amara Lindqvist/}).click();
  await page.getByRole('tab',{name:'Results',exact:true}).click();
  await expect(page.getByText('86%',{exact:true}).first()).toBeVisible();
  await expect(page.getByText('No pass/fail',{exact:true}).first()).toBeVisible();
  add('After draft edit, original employee result remains 86%; surveys retain no-pass/fail semantics');
  await page.getByRole('button',{name:'Dark theme',exact:true}).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.screenshot({path:'.local-dev/hci-modern-employee-dark.png',fullPage:true});
  add('Dark theme renders employee results');
  await page.getByRole('tab',{name:'HR snapshot',exact:true}).click();
  await expect(page.getByRole('main')).toContainText('HR');
  await page.getByRole('button',{name:'Workspace: Human Capital. Switch workspace',exact:true}).click();
  await page.getByRole('menuitem').filter({hasText:'HR Manager'}).click();
  await expect(page).toHaveURL(/\/hr$/);
  await page.screenshot({path:'.local-dev/hci-modern-hr-dark.png',fullPage:true});
  add('HR snapshot and HR Manager workspace switch work');
  await page.getByRole('button',{name:'Dark theme',exact:true}).click();
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  const routes=['/','/assessments','/employees','/employees/e01','/hr'];
  for(const width of [1440,1280,390,320]) {
    await page.setViewportSize({width,height:900});
    for(const route of routes) {
      await open(route);
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
      evidence.layouts.push({width,route,overflow});
      if(overflow)throw Error(`Page overflow at ${width}: ${route}`);
      if((width===1440&&route==='/')||(width===390&&['/employees/e01','/assessments'].includes(route)))await page.screenshot({path:`.local-dev/hci-modern-${width}-${route.replaceAll('/','-')||'overview'}.png`,fullPage:true});
    }
  }
  add('All five core routes have no page overflow at 1440, 1280, 390 and 320px');
  await open('/');
  const menu=page.getByRole('button',{name:'Open menu',exact:true});
  await menu.click();
  const mobileMenu=page.getByRole('dialog',{name:'Menu',exact:true});
  await expect(mobileMenu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(mobileMenu).toBeHidden();
  await expect(menu).toBeFocused();
  add('Mobile menu keyboard Escape restores focus');
  for(const width of [390,320]) {
    await page.setViewportSize({width,height:900});
    await open('/employees/e01');
    const cards=page.getByRole('list',{name:'Assigned assessments',exact:true});
    await expect(cards.getByRole('listitem')).toHaveCount(5);
    const targets=await cards.getByRole('link').or(cards.getByRole('button')).evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {name:node.getAttribute('aria-label'),width:r.width,height:r.height,right:r.right,viewport:innerWidth};}));
    const actions=targets.filter(t=>t.name?.startsWith('Preview ')||t.name?.startsWith('View result of '));
    if(actions.length!==5)throw Error('Expected an action for all five mobile assignment cards');
    if(actions.some(t=>t.height<44||t.right>t.viewport))throw Error('A mobile assessment action is clipped or too small');
    await page.screenshot({path:`.local-dev/hci-modern-${width}-employee-cards-final.png`,fullPage:true});
    await cards.getByRole('button',{name:'View result of Technical skills profile',exact:true}).click();
    await expect(page.getByText('86%',{exact:true}).first()).toBeVisible();
    await open('/employees/e01');
    await cards.getByRole('link',{name:'Preview Career interests survey',exact:true}).click();
    await expect(page).toHaveURL(/\/preview\/a4/);
    await open('/employees/e01');
    await page.evaluate(()=>{document.documentElement.style.fontSize='32px';});
    if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth))throw Error('Employee cards overflow at 200% text');
    evidence.layouts.push({width,textScale:2,route:'/employees/e01',overflow:false,stackedCards:5});
  }
  add('390/320px employee cards expose full actions; result and preview work; 200% text reflows');
  await page.setViewportSize({width:1440,height:900});
  for(const route of ['/','/employees/e01','/assessments']) {
    await open(route);
    await page.evaluate(()=>{document.documentElement.style.fontSize='32px';});
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
    evidence.layouts.push({width:1440,textScale:2,route,overflow});
    if(overflow)throw Error(`Page overflow at 200% text: ${route}`);
  }
  add('Overview, directory detail and assessments reflow at 200% text');
  if(evidence.errors.length)throw Error('JavaScript page errors observed');
  if(evidence.mutations.length)throw Error('Unexpected mutating HTTP requests observed');
  add('No JavaScript page errors or mutating HTTP requests during the inspected journeys');
  evidence.verdict='PASSED scoped client preview checks including corrected drill-down scope';
  await fs.writeFile('.local-dev/hci-modern-review-progress.json',JSON.stringify(evidence,null,2));
} catch(error) {
  evidence.failure=String(error);
  console.log('FAIL '+String(error));
  console.log((await page.locator('body').ariaSnapshot()).slice(0,16000));
  await page.screenshot({path:'.local-dev/hci-modern-review-failure.png',fullPage:true});
  await fs.writeFile('.local-dev/hci-modern-review-progress.json',JSON.stringify(evidence,null,2));
  process.exitCode=1;
} finally { await browser.close(); }
