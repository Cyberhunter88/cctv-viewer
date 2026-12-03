import {collapseTile,expandedTile} from './expanded-tile';
import {clamp} from './timeline';
import type {Tile} from './playback-tile';
interface ShortcutOptions {
 /** True while the shortcut overview is open and keeps all keys. */
 blocked:()=>boolean;
 enabled:()=>boolean;
 togglePlay:()=>void;pause:()=>void;
 seekBy:(seconds:number)=>void;seekDay:(end:boolean)=>void;seekStep:()=>number;
 boundary:(direction:1|-1)=>void;
 tiles:()=>Tile[];
 toggleFullscreen:(tile:HTMLElement)=>Promise<void>;
 openHelp:()=>void;
 notify:(message:string)=>void;
}

/** Keyboard control of the recordings page; shortcuts.ts holds the list shown to users. */
export function initPlaybackShortcuts(o:ShortcutOptions){
 // The tile a single-camera shortcut acts on: fullscreen, focused, hotspot, then the first one.
 function shortcutTile(target?:HTMLElement){
  const element=document.fullscreenElement||expandedTile()||target?.closest('.camera-tile')||document.querySelector('.camera-group.hotspot-primary .camera-tile')||document.querySelector('#video-grid .camera-tile');
  return o.tiles().find(tile=>tile.container===element);
 }
 function changeSpeed(step:number){
  const select=(document.getElementById('speed') as HTMLSelectElement),index=clamp(select.selectedIndex+step,0,select.options.length-1);
  if(index===select.selectedIndex)return;
  select.selectedIndex=index;select.dispatchEvent(new Event('change',{bubbles:true}));o.notify('Geschwindigkeit '+select.options[index].text);
 }
 document.addEventListener('keydown',e=>{
  if(o.blocked())return;
  if(e.key==='Escape'&&document.fullscreenElement)void document.exitFullscreen().catch(()=>o.notify('Vollbild konnte nicht geschlossen werden.'));
  // Closing an expanded tile consumes Escape, so the page does not also navigate away.
  if(e.key==='Escape'&&collapseTile()){e.preventDefault();return}
  const target=e.target instanceof HTMLElement?e.target:undefined;
  const tag=target?.tagName;
  if(tag==='INPUT'||tag==='SELECT'||tag==='TEXTAREA'||tag==='CANVAS'||target?.isContentEditable)return;
  // Inside an enlarged tile its buttons do not swallow the playback shortcuts; Enter still activates them.
  const enlarged=target?.closest<HTMLElement>('.camera-tile');const inViewer=!!enlarged&&(document.fullscreenElement===enlarged||enlarged.classList.contains('expanded'));
  if(target?.closest('button,a,summary,[role="button"],[role="link"]')&&!inViewer&&!(e.key.toLowerCase()==='f'&&target.closest('.camera-tile')))return;
  if(e.defaultPrevented||e.ctrlKey||e.metaKey||e.altKey||!o.enabled())return;
  if(e.key===' '||e.key==='Spacebar'||e.code==='Space'||e.key==='k'||e.key==='K'){
   e.preventDefault();
   o.togglePlay();
  }else if(e.key==='ArrowLeft'){
   e.preventDefault();
   o.seekBy(-(e.shiftKey?60:o.seekStep()));
  }else if(e.key==='ArrowRight'){
   e.preventDefault();
   o.seekBy(e.shiftKey?60:o.seekStep());
  }else if(e.key==='j'||e.key==='J'){
   e.preventDefault();
   o.seekBy(-10);
  }else if(e.key==='l'||e.key==='L'){
   e.preventDefault();
   o.seekBy(10);
  }else if(e.key==='f'||e.key==='F'){
   e.preventDefault();
   const primary=document.fullscreenElement||target?.closest('.camera-tile')||document.querySelector('.camera-group.hotspot-primary .camera-tile')||document.querySelector('.camera-tile');
   if(primary instanceof HTMLElement)void o.toggleFullscreen(primary);
  }else if(e.key==='?'){
   e.preventDefault();o.openHelp();
  }else if(e.key==='m'||e.key==='M'){
   e.preventDefault();shortcutTile(target)?.audioButton.click();
  }else if(e.key==='ArrowUp'||e.key==='ArrowDown'){
   e.preventDefault();changeSpeed(e.key==='ArrowUp'?1:-1);
  }else if(e.key==='n'||e.key==='N'||e.key==='p'||e.key==='P'){
   // Next or previous recording boundary, like the arrows beside play.
   e.preventDefault();o.boundary(e.key.toLowerCase()==='n'?1:-1);
  }else if(e.key==='Home'||e.key==='End'){
   e.preventDefault();o.seekDay(e.key==='End');
  }else if(e.key===','||e.key==='.'){
   // Single frames at the usual 25 fps of camera recordings; stepping always pauses first.
   e.preventDefault();o.pause();o.seekBy(e.key===','?-.04:.04);
  }
 });
}
