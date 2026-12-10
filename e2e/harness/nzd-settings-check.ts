import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
const base=process.env.NZD_PREVIEW_URL || 'http://127.0.0.1:5176';
const out='/tmp/ftj-nzd';mkdirSync(out,{recursive:true});
const browser=await chromium.launch();
try {
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  await page.goto(base);
  await page.getByText('View Live Demo',{exact:true}).first().click();
  await page.waitForURL('**/dashboard');
  await page.evaluate(() => { history.pushState({}, '', '/settings'); dispatchEvent(new PopStateEvent('popstate')); });
  const nzd=page.getByRole('button',{name:/NZD/});
  await nzd.waitFor();
  for(const width of [1280,390]) {
    await page.setViewportSize({width,height:900});
    await nzd.scrollIntoViewIfNeeded();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await page.screenshot({path:out+'/settings-'+width+'.png'});
  }
  console.log('PASS: NZD is rendered in actual Settings at mobile/desktop widths, without horizontal overflow.');
}finally{await browser.close();}
