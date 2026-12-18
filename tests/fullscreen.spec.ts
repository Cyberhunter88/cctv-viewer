import {expect,seekToRecording,test} from './fixtures';
import {login,useDistinctClients} from './preference-helpers';
useDistinctClients();
test('native fullscreen uses the actual tile and preserves original playback',async({page})=>{
 await login(page);await page.setViewportSize({width:1366,height:768});
 await seekToRecording(page);const tile=page.locator('.camera-tile').first(),video=tile.locator('video');
 await expect.poll(()=>video.evaluate(v=>v.readyState)).toBeGreaterThanOrEqual(2);
 await page.locator('#play').click();await expect.poll(()=>video.evaluate(v=>v.currentTime)).toBeGreaterThan(1);
 const src=await video.getAttribute('src');expect(src).toMatch(/\/api\/recordings\/.+\/file$/);
 await tile.locator('.tile-expand').click();await expect.poll(()=>tile.evaluate(el=>document.fullscreenElement===el)).toBe(true);
 await expect(tile.locator('.tile-expand')).toHaveAttribute('aria-label','Vollbild schließen');
 expect(await video.getAttribute('src')).toBe(src);await expect.poll(()=>video.evaluate(v=>!v.paused)).toBe(true);
 await tile.locator('.tile-expand').click();await expect.poll(()=>page.evaluate(()=>document.fullscreenElement===null)).toBe(true);
 await video.dblclick();await expect.poll(()=>tile.evaluate(el=>document.fullscreenElement===el)).toBe(true);
 await page.keyboard.press('Escape');await expect.poll(()=>page.evaluate(()=>document.fullscreenElement===null)).toBe(true);
 await page.locator('#recordings .page-heading h1').click();
 await page.keyboard.press('f');
 await expect.poll(()=>tile.evaluate(el=>document.fullscreenElement===el)).toBe(true);
 await page.evaluate(()=>document.exitFullscreen());
});

test('fullscreen tile offers its own play and pause controls',async({page})=>{
 await login(page);await page.setViewportSize({width:1366,height:768});
 await seekToRecording(page);const tile=page.locator('.camera-tile').first(),video=tile.locator('video'),toggle=tile.locator('.tile-play');
 await expect.poll(()=>video.evaluate(v=>v.readyState)).toBeGreaterThanOrEqual(2);
 await expect(toggle).toBeHidden();
 await page.locator('#play').click();await expect.poll(()=>video.evaluate(v=>!v.paused)).toBe(true);
 await tile.locator('.tile-expand').click();await expect.poll(()=>tile.evaluate(el=>document.fullscreenElement===el)).toBe(true);
 await expect(toggle).toBeVisible();await expect(toggle).toHaveAttribute('aria-label','Pause');
 // The control pauses the shared playback, like the page transport.
 await toggle.click();
 await expect(page.locator('#play')).toHaveAttribute('aria-label','Abspielen');
 await expect(toggle).toHaveAttribute('aria-label','Abspielen');
 await expect.poll(()=>video.evaluate(v=>v.paused)).toBe(true);
 await toggle.click();await expect(page.locator('#play')).toHaveAttribute('aria-label','Pause');
 // A single click on the picture toggles playback; a double click still closes fullscreen.
 await video.click();await expect(page.locator('#play')).toHaveAttribute('aria-label','Abspielen');
 await video.click();await expect(page.locator('#play')).toHaveAttribute('aria-label','Pause');
 // Space pauses even while a tile button has focus, without closing fullscreen.
 await tile.locator('.tile-expand').focus();await page.keyboard.press(' ');
 await expect(page.locator('#play')).toHaveAttribute('aria-label','Abspielen');
 expect(await tile.evaluate(el=>document.fullscreenElement===el)).toBe(true);
 const before=await page.locator('#clock').textContent();
 await tile.locator('.tile-seek').last().click();await expect(page.locator('#clock')).not.toHaveText(before!);
 // The picture may be hidden while the next frame loads after a seek, so the tile itself takes the double click.
 await tile.dblclick();await expect.poll(()=>page.evaluate(()=>document.fullscreenElement===null)).toBe(true);
 await expect(page.locator('#play')).toHaveAttribute('aria-label','Abspielen');
});

test('tile controls retain keyboard focus when the responsive grid rebuilds',async({page})=>{
 await login(page);
 await page.locator('#video-grid').evaluate(el=>{
  el.dataset.testRenders='0';
  new MutationObserver(()=>el.dataset.testRenders=String(Number(el.dataset.testRenders)+1)).observe(el,{childList:true});
 });
 for(const [index,selector] of ['.tile-audio','.tile-title','.tile-expand'].entries()){
  const control=page.locator(selector).first();await control.focus();await expect(control).toBeFocused();
  const before=Number(await page.locator('#video-grid').getAttribute('data-test-renders'));
  await page.setViewportSize({width:index%2?1440:1366,height:1000});
  await expect.poll(async()=>Number(await page.locator('#video-grid').getAttribute('data-test-renders'))).toBeGreaterThan(before);
  await expect(control).toBeFocused();
 }
});

test('fullscreen survives viewport changes and closes with its control',async({page})=>{
 await login(page);
 const tile=page.locator('.camera-tile').first();
 await tile.locator('.tile-expand').click();
 await expect.poll(()=>tile.evaluate(el=>document.fullscreenElement===el)).toBe(true);
 await page.setViewportSize({width:1280,height:720});
 await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
 await expect.poll(()=>tile.evaluate(el=>document.fullscreenElement===el)).toBe(true);
 const controls=await tile.locator('.tile-actions').boundingBox();
 expect(controls!.y).toBeGreaterThanOrEqual(0);expect(controls!.y+controls!.height).toBeLessThanOrEqual(720);
 await tile.locator('.tile-expand').click();
 await expect.poll(()=>page.evaluate(()=>document.fullscreenElement===null)).toBe(true);
 await expect(page.locator('.camera-tile')).toHaveCount(2);
});

test('expanded fallback restores its icon and label on Escape',async({page})=>{
 await page.addInitScript(()=>Object.defineProperty(document,'fullscreenEnabled',{get:()=>false}));
 await login(page);const tile=page.locator('.camera-tile').first(),button=tile.locator('.tile-expand');
 const original=await button.locator('path').getAttribute('d');
 await button.click();
 await expect(tile).toHaveClass(/expanded/);
 await expect(button).toHaveAccessibleName('Vergrößerte Ansicht schließen');
 expect(await button.locator('path').getAttribute('d')).not.toBe(original);
 await page.keyboard.press('Escape');
 await expect(tile).not.toHaveClass(/expanded/);
 await expect(button).toHaveAccessibleName('Ansicht vergrößern');
 await expect(button.locator('path')).toHaveAttribute('d',original!);
});
