import {expect,openNavigation,test,type Page} from './fixtures';

// Each case uses a distinct synthetic client; the expanded suite must not
// consume another case's login quota. Hooks belong to the calling spec file.
export function useDistinctClients(){
 test.use({extraHTTPHeaders:{'X-Forwarded-For':'192.0.2.40'}});
 test.beforeEach(async({context},info)=>{
  const hash=[...info.testId].reduce((n,c)=>(Math.imul(n,31)+c.charCodeAt(0))>>>0,0);
  await context.setExtraHTTPHeaders({'X-Forwarded-For':`2001:db8::${(hash>>>16).toString(16)}:${(hash&65535).toString(16)}`})
 });
}
/** Signs in and opens the day with the two synthetic recordings. */
export async function login(page:Page){
 await page.goto('/');
 await page.locator('#login-form input[name=username]').fill('browser');
 await page.locator('#login-form input[name=password]').fill('synthetic browser test password');
 await page.locator('#login-form button').click();
 await expect(page.locator('#app')).toBeVisible();
 await page.locator('#date').fill('2026-10-14');
 await expect(page.locator('#recording-count')).toContainText('2 Aufnahmen',{timeout:20000});
}
/** Opens the personal settings. */
export async function open(page:Page){
 await openNavigation(page,'preferences-button');
 await expect(page.locator('#preferences-dialog')).toBeVisible()
}
