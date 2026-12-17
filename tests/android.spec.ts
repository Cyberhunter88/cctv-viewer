import {test,expect,type Page} from './fixtures';

// The Android app offers the manifest shortcuts on its symbol and opens their address directly.
// Each test signs in from its own client address, so the sign-in limit of other suites stays apart.
test.beforeEach(async({page},info)=>{await page.setExtraHTTPHeaders({'X-Forwarded-For':'198.51.100.'+(31+['every','a shortcut','the start'].findIndex(start=>info.title.startsWith(start)))})});
const shortcuts=[['/#live','#live-page','Liveansicht'],['/#recordings','#recordings','Aufnahmen'],['/#search','#search-dialog','Suche']] as const;
async function signIn(page:Page){
 await page.locator('#login-form input[name=username]').fill('browser');
 await page.locator('#login-form input[name=password]').fill('synthetic browser test password');
 await page.locator('#login-form button').click();
 await expect(page.locator('#app')).toBeVisible();
}

test('every manifest shortcut opens its page before and after the sign-in',async({page})=>{
 const manifest=await(await page.request.get('/manifest.webmanifest')).json() as {shortcuts:{url:string}[]};
 expect(manifest.shortcuts.map(shortcut=>shortcut.url)).toEqual(shortcuts.map(([url])=>url));
 for(const [index,[url,page_,title]] of shortcuts.entries()){
  await page.goto(url);
  if(index===0)await signIn(page);
  await expect(page.locator(page_)).toBeVisible();
  await expect(page).toHaveTitle('CCTV Viewer · '+title);
 }
});

test('a shortcut target survives a sign-in that returns to the start page',async({page})=>{
 // Single sign-on ends on "/" without the address part; the page remembers it for the tab.
 await page.goto('/#search');await expect(page.locator('#login')).toBeVisible();
 const origin=new URL(page.url()).origin;
 const response=await page.request.post('/auth/local',{headers:{Origin:origin},data:{username:'browser',password:'synthetic browser test password'}});
 expect(response.ok(),await response.text()).toBe(true);
 await page.goto('/');
 await expect(page.locator('#search-dialog')).toBeVisible();await expect(page).toHaveURL(/#search$/);
 // The remembered target is used once only.
 await page.goto('/');await expect(page.locator('#recordings')).toBeVisible();
});

test('the start error page reconnects on its own once the server answers again',async({page})=>{
 await page.goto('/');await signIn(page);
 await page.clock.install();
 // A page from the cache whose modules cannot be loaded, as with an unreachable server.
 await page.route('**/chunks/management.js*',route=>route.abort('connectionrefused'));
 let checks=0;
 await page.route('**/auth/methods',route=>{checks++;return checks===1?route.abort('connectionrefused'):route.continue()});
 await page.reload();
 await expect(page.locator('#boot-error')).toBeVisible();
 await expect(page.locator('#boot-retry')).toBeVisible();
 await expect(page.locator('#boot-retry-status')).toHaveText('Neuer Versuch automatisch in 3 Sekunden.');
 await expect(page.locator('#boot-retry-status')).toHaveAttribute('role','status');
 // First check: the server does not answer yet, the next attempt waits longer.
 await page.clock.runFor(3000);
 await expect(page.locator('#boot-retry-status')).toHaveText('Neuer Versuch automatisch in 5 Sekunden.');
 expect(checks).toBe(1);
 // The server is back: the next check succeeds and the page loads again by itself.
 await page.unroute('**/chunks/management.js*');
 const reloaded=page.waitForEvent('load');
 await page.clock.runFor(5000);
 await reloaded;
 await expect(page.locator('#app')).toBeVisible();await expect(page.locator('#boot-error')).toBeHidden();
 expect(checks).toBe(2);
});
