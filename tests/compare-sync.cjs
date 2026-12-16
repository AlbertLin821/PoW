// Run against localhost with POW_LONG_DOCX pointing to a multi-page DOCX whose body paragraphs
// differ from the default profile (for example mixed fonts) and that contains a table.
const puppeteer=require(process.env.POW_PUPPETEER||'puppeteer-core');
const assert=require('node:assert/strict');
const fixture=process.env.POW_LONG_DOCX;
if(!fixture)throw new Error('Set POW_LONG_DOCX to a multi-page DOCX fixture.');
const scroller=`(()=>{let box=document.querySelector('[data-docx-paragraph-host]').parentElement;while(box&&!(/(auto|scroll)/.test(getComputedStyle(box).overflowY)&&box.scrollHeight>box.clientHeight))box=box.parentElement;return box})()`;
(async()=>{
 const browser=await puppeteer.launch({executablePath:process.env.POW_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try{
  const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setViewport({width:1440,height:900});await page.goto('http://127.0.0.1:8765');
  await page.waitForFunction(()=>document.querySelector('[name=body_size]')?.value==='12');
  await(await page.$('#document-file')).uploadFile(fixture);
  await page.waitForFunction(()=>!document.querySelector('#original-preview').hidden,{timeout:120000});
  const frame=async side=>(await page.$('#'+side+'-preview')).contentFrame();
  const marks=async side=>(await frame(side)).$$eval('[data-pow-mark]',es=>es.length);
  await new Promise(r=>setTimeout(r,800));
  assert((await marks('original'))>0,'original marks paragraphs to be adjusted before conversion');
  await page.click('#convert-preview');
  await page.waitForFunction(()=>document.querySelector('#converted-state').textContent==='已轉換，可編輯',{timeout:120000});
  await new Promise(r=>setTimeout(r,2000));
  assert((await marks('converted'))>0,'converted marks changed paragraphs');
  assert.match(await(await frame('converted')).$eval('[data-pow-mark]',e=>e.title),/^已修改：/);
  const top=async side=>(await frame(side)).evaluate(h=>{const box=eval(h),t=box.getBoundingClientRect().top;return [...box.querySelectorAll('[data-docx-paragraph-host]')].find(e=>/\/body\/\d+$/.test(e.dataset.docxSourceId)&&e.getBoundingClientRect().bottom>t+1)?.dataset.docxSourceId.split('/').pop()},scroller);
  const scrollTo=async(side,ratio)=>{await(await frame(side)).evaluate((h,r)=>{const box=eval(h);box.scrollTop=r*(box.scrollHeight-box.clientHeight)},scroller,ratio);await new Promise(r=>setTimeout(r,600));};
  for(const [from,to] of [['converted','original'],['original','converted']]){await scrollTo(from,0.5);assert.equal(await top(to),await top(from),`${from} scroll moves ${to} to the same paragraph`);}
  await page.click('#sync-scroll');const before=await top('converted');await scrollTo('original',0.1);
  assert.equal(await top('converted'),before,'sync can be turned off');
  await page.click('#show-marks');await new Promise(r=>setTimeout(r,300));
  assert.equal(await marks('original')+await marks('converted'),0,'marks can be turned off');
  assert.deepEqual(errors,[]);
  console.log('PASS paragraph marks and scroll sync between original and converted');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1)});
