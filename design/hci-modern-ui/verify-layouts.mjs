import {chromium,expect as baseExpect} from '../../e2e/node_modules/@playwright/test/index.mjs';
import fs from 'node:fs/promises';
const expect=baseExpect.configure({timeout:8000});
const previewUrl=process.env.HCI_PREVIEW_URL||'http://127.0.0.1:5192/';
const routeUrl=route=>previewUrl.endsWith('#/')?previewUrl.slice(0,-1)+route:new URL(route,previewUrl).href;
const browser=await chromium.launch({headless:true});
const page=await browser.newPage({reducedMotion:'reduce'});
page.setDefaultTimeout(10000);
const evidence={source:JSON.parse(await fs.readFile('design/hci-modern-ui/SOURCE.json','utf8')).source_commit,cases:[]};
async function inspect(dialog,title,width,scale){
  await expect(dialog).toBeVisible();
  await page.evaluate(()=>document.fonts.ready);
  await dialog.evaluate(async el=>{await Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{})));});
  const heading=dialog.getByRole('heading',{name:title,exact:true});
  const words=await heading.evaluate(el=>{
    const text=el.firstChild,r=[];
    for(const match of text.textContent.matchAll(/\S+/g)){
      const range=document.createRange();range.setStart(text,match.index);range.setEnd(text,match.index+match[0].length);
      r.push({word:match[0],lines:new Set([...range.getClientRects()].map(b=>b.top)).size,rects:[...range.getClientRects()].map(b=>({x:b.x,y:b.y,width:b.width,height:b.height}))});
    }
    return r;
  });
  const c=await dialog.getByRole('button',{name:'Close',exact:true}).boundingBox();
  const overlap=!!c&&words.some(w=>w.rects.some(h=>h.x<c.x+c.width&&h.x+h.width>c.x&&h.y<c.y+c.height&&h.y+h.height>c.y));
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
  const result={title,width,textScale:scale,words,overlap,overflow};evidence.cases.push(result);
  if(overlap||overflow||words.some(w=>w.lines>1))throw Error('Dialog layout failure '+JSON.stringify(result));
  if((width===1440&&scale===1)||(width===390&&scale===1)||(width===320&&scale===2)){
    await page.screenshot({path:`.local-dev/hci-admin-${title.startsWith('Add')?'add':'assign'}-${width}-${scale}x.png`,fullPage:true});
  }
}
try{
  for(const width of [1440,390,320])for(const scale of [1,2]){
    await page.setViewportSize({width,height:900});
    await page.goto(routeUrl('/employees'),{waitUntil:'domcontentloaded'});
    if(previewUrl.endsWith('#/')) await page.reload({waitUntil:'domcontentloaded'});
    await page.getByRole('button',{name:'Add employee',exact:true}).waitFor();
    await page.evaluate(s=>document.documentElement.style.fontSize=`${16*s}px`,scale);
    await page.getByRole('button',{name:'Add employee',exact:true}).click();
    await inspect(page.getByRole('dialog',{name:'Add employee',exact:true}),'Add employee',width,scale);
    await page.keyboard.press('Escape');
    await page.goto(routeUrl('/'),{waitUntil:'domcontentloaded'});
    if(previewUrl.endsWith('#/')) await page.reload({waitUntil:'domcontentloaded'});
    await page.getByRole('button',{name:'Assign assessment',exact:true}).first().waitFor();
    await page.evaluate(s=>document.documentElement.style.fontSize=`${16*s}px`,scale);
    await page.getByRole('button',{name:'Assign assessment',exact:true}).first().click();
    await inspect(page.getByRole('dialog',{name:'Assign assessment',exact:true}),'Assign assessment',width,scale);
  }
  const assign=page.getByRole('dialog',{name:'Assign assessment',exact:true});
  await assign.getByRole('combobox',{name:'Assessment',exact:true}).click();
  await page.getByRole('option',{name:'Career interests survey',exact:true}).click();
  await assign.getByRole('combobox',{name:'Employee',exact:true}).click();
  await page.getByRole('option',{name:/^Leila Hartmann/}).click();
  await expect(assign.getByTestId('review-recipients')).toHaveText('Leila Hartmann');
  await assign.getByRole('button',{name:'Create preview assignment',exact:true}).click();
  await expect(assign).toBeHidden();
  await expect(page.getByText('0 / 1',{exact:true}).first()).toBeVisible();
  evidence.narrowInteraction={width:320,textScale:2,recipient:'Leila Hartmann',assignments:1,result:'PASSED'};
  evidence.verdict='PASSED new-dialog layout and readable heading checks';
  console.log(JSON.stringify({source:evidence.source,cases:evidence.cases.length,verdict:evidence.verdict}));
}catch(e){
  evidence.failure=String(e);console.log('FAIL '+e);
  console.log(JSON.stringify(await page.evaluate(()=>[...document.querySelectorAll('body *')].map(el=>({tag:el.tagName,cls:el.className,text:el.textContent?.slice(0,100),rect:el.getBoundingClientRect().toJSON()})).filter(x=>x.rect.right>innerWidth+1&&x.rect.width>0).slice(-15))));
  await page.screenshot({path:'.local-dev/hci-admin-layout-failure.png',fullPage:true});process.exitCode=1;
}
finally{await fs.writeFile('.local-dev/hci-admin-layouts.json',JSON.stringify(evidence,null,2));await browser.close();}
