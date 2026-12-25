import {test,expect,openPage,type Page} from './fixtures';
test.use({extraHTTPHeaders:{'X-Forwarded-For':'192.0.2.92'}});
async function login(page:Page){
 await page.goto('/');await page.locator('#login-form input[name=username]').fill('browser');await page.locator('#login-form input[name=password]').fill('synthetic browser test password');await page.locator('#login-form button').click();await expect(page.locator('#app')).toBeVisible();
}
const longName='Einfahrt Nordseite hinten rechts neben dem Gartentor';

test('search results name camera, time and length apart from the file',async({page})=>{
 await login(page);
 await page.route('**/api/search*',route=>route.fulfill({json:{results:[{id:'a',cameraId:'Testkamera-A',cameraName:longName,filename:'Einfahrt_Nordseite_00_20261014083000_'+'x'.repeat(90)+'.mp4',start:Date.parse('2026-10-14T08:30:00+02:00')/1000,duration:303}],total:1,offset:0,limit:100,hasMore:false}}));
 await openPage(page,'search');await page.locator('#search-submit').click();
 await expect(page.locator('.search-day')).toHaveText('Mittwoch, 14. Oktober 2026');
 const result=page.locator('.search-result');
 await expect(result.locator('strong')).toHaveText(longName);await expect(result).toContainText('08:30:00 Uhr · 5 Min. 3 Sek.');
 for(const width of [320,412,700,1440]){
  await page.setViewportSize({width,height:800});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`width ${width}`).toBe(true);
  // The page scrolls, not a box inside it.
  expect(await page.locator('#search-results').evaluate(box=>getComputedStyle(box).overflowY)).toBe('visible');
 }
});

test('discard shows only with changes and shares a row with save',async({page})=>{
 await login(page);await openPage(page,'admin/operation');
 const form=page.locator('#operation-form'),discard=form.getByRole('button',{name:'Änderungen verwerfen'}),save=form.getByRole('button',{name:'Betrieb speichern'});
 await expect(form.locator('[name=cacheMB]')).not.toHaveValue('');await expect(discard).toBeHidden();await expect(save).toBeVisible();
 await form.locator('[name=cacheMB]').fill('600');await expect(discard).toBeVisible();
 const [left,right]=[(await discard.boundingBox())!,(await save.boundingBox())!];
 expect(Math.abs(left.y-right.y)).toBeLessThan(2);expect(left.x+left.width).toBeLessThan(right.x);
 // On a phone the bar over unsaved changes stays one line high and clear of the edited field.
 await page.setViewportSize({width:320,height:700});
 const [first,second]=[(await discard.boundingBox())!,(await save.boundingBox())!];
 expect(Math.abs(first.y-second.y)).toBeLessThan(2);expect(first.height).toBeLessThan(64);expect(first.x+first.width).toBeLessThanOrEqual(second.x);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 page.once('dialog',dialog=>void dialog.accept());await discard.click();
 await expect(form.locator('[name=cacheMB]')).toHaveValue('512');await expect(discard).toBeHidden();
});

test('long camera names widen the label column and clicks still hit the drawn time',async({page})=>{
 await page.route('**/api/cameras',async route=>{
  if(route.request().method()!=='GET')return route.continue();
  const response=await route.fetch();await route.fulfill({json:(await response.json()).map((camera:object)=>({...camera,name:longName}))});
 });
 await login(page);await page.locator('#date').fill('2026-10-14');await expect(page.locator('#recording-count')).toContainText('2 Aufnahmen',{timeout:20000});
 const timeline=page.locator('#timeline');await timeline.scrollIntoViewIfNeeded();
 const box=(await timeline.boundingBox())!,left=200,track=box.width-left-15;
 await timeline.click({position:{x:left+track/2,y:55}});
 // One pixel is almost a minute here.
 await expect(page.locator('#clock')).toHaveText(/^(11:59|12:00|12:01):/);
 await timeline.click({position:{x:left-20,y:55}});await expect(page.locator('#clock')).toHaveText('00:00:00');
});
