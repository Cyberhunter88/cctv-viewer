import {$,app,layout,openZoom,state,tiles} from './app-state';
import {renderFollow} from './follow-camera';
import {grid,measureGrid,ordered,visible,visiblePageCapacity} from './grid-layout';
import {setControlIcon} from './control-icon';
import {element} from './dom';
import {expandedTile,toggleEnlarged} from './expanded-tile';
import {Tile,type TileContext} from './playback-tile';
import {displayedRecordings} from './timeline';
import {notify} from './toast';
import type {Camera} from './types';
interface GridOptions{context:TileContext;update:()=>void}
let o:GridOptions;
let fullscreenGridPending=false;
export async function toggleFullscreen(tile:HTMLElement){
 try{await toggleEnlarged(tile,tile.querySelector<HTMLElement>('.tile-expand')||undefined)}
 catch{notify('Vollbild konnte nicht geschlossen werden. Bitte erneut versuchen.')}
}
export function refreshDisplayedRecords(){app.displayedRecords=displayedRecordings(app.playableRecords,app.cameras,openZoom)}
function createZoomToggle(c:Camera,group:HTMLElement){
 const toggle=element('button','zoom-toggle',openZoom.has(c.id)?'Zoom schließen':'Zoom anzeigen');
 toggle.type='button';
 toggle.id='zoom-toggle-'+c.id;
 toggle.setAttribute('aria-label',`${c.name}: ${toggle.textContent}`);
 toggle.setAttribute('aria-expanded',String(openZoom.has(c.id)));
 toggle.setAttribute('aria-controls',group.id);
 toggle.onclick=async()=>{
  if(document.fullscreenElement)await document.exitFullscreen();
  if(openZoom.has(c.id))openZoom.delete(c.id);else openZoom.add(c.id);
  app.page=Math.floor(ordered().findIndex(camera=>camera.id===c.id)/visiblePageCapacity());
  renderGrid();
  o.update();
  $(toggle.id).focus()
 };
 toggle.ondblclick=e=>e.stopPropagation();
 return toggle
}
/** Rebuilds the grid of the shown page and reuses the tiles that stay visible. */
export function renderGrid(){
 // Detaching the native fullscreen element ends fullscreen, including during viewport changes.
 if(document.fullscreenElement&&$('video-grid').contains(document.fullscreenElement)){fullscreenGridPending=true;return}
 const activeElement=document.activeElement;
 const focused=activeElement instanceof HTMLElement&&$('video-grid').contains(activeElement)?activeElement:undefined;
 refreshDisplayedRecords();
 const active=visible();
 const shows=(c:Camera,view?:string)=>c.viewMode==='dual'?(view==='wide'||view==='zoom'&&openZoom.has(c.id)):!view;
 for(const[id,t]of tiles)if(!active.some(c=>c.id===t.camera.id&&shows(c,t.view))){
  t.destroy();
  tiles.delete(id)
 }
 const gridElement=$('video-grid');
 gridElement.className='video-grid';
 // The choice of the followed camera takes room beside the timeline, so it is there before measuring.
 renderFollow();
 const cols=measureGrid();
 gridElement.replaceChildren();
 const isHotspot=layout()==='hotspot';
 $('video-grid').classList.toggle('hotspot-layout',isHotspot);
 if(!active.some(c=>c.id===app.hotspot))app.hotspot=active[0]?.id;
 for(const c of active){
  const group=element('div','camera-group');
  group.id='camera-group-'+c.id;
  group.classList.toggle('dual',c.viewMode==='dual');
  group.classList.toggle('zoom-open',openZoom.has(c.id));
  group.classList.toggle('hotspot-primary',isHotspot&&c.id===app.hotspot&&cols>1&&grid()[1]>1);
  const zoomToggle=c.viewMode==='dual'&&c.supportsZoom!==false?createZoomToggle(c,group):undefined;
  const views=c.viewMode!=='dual'?[undefined]:c.supportsZoom!==false&&openZoom.has(c.id)?['wide','zoom']:['wide'];
  for(const view of views){
   const key=c.id+':'+(view||'single');
   if(!tiles.has(key))tiles.set(key,new Tile(c,view,o.context));
   const tile=tiles.get(key)!;
   tile.camera=c;
   tile.container.querySelector('.zoom-toggle')?.remove();
   if(view==='wide'&&zoomToggle)tile.audioButton.before(zoomToggle);
   group.append(tile.container);
   tile.applyAspect();
   tile.video.preload=state.preload as 'metadata'|'auto';
  }
  gridElement.append(group);
  if(isHotspot&&c.id===app.hotspot)gridElement.prepend(group);
 }
 if(app.cameras.length>0&&app.selected.size===0){
  const hint='Keine Kameras ausgewählt. Wähle oben mindestens eine Kamera aus, um die Aufnahmen anzuzeigen.';
  gridElement.append(element('div','empty-filter-hint',hint))
 }
 const capacity=visiblePageCapacity();
 document.querySelector('.camera-page-controls')!.classList.toggle('single-page',app.selected.size<=capacity);
 const count=app.selected.size,last=Math.min((app.page+1)*capacity,count);
 $('camera-range').textContent=count?`Kameras ${app.page*capacity+1}–${last} von ${count}`:'Keine Kamera ausgewählt';
 const requested=layout()==='custom'?state.columns:Number(layout().split('x')[0]);
 const adapted=Number.isFinite(requested)&&requested>cols;
 $('grid-hint').textContent=adapted?`Raster an Bildschirm angepasst: ${cols} Spalte${cols===1?'':'n'}`:'';
 $('page-display').textContent=`Seite ${app.page+1} von ${Math.max(1,Math.ceil(app.selected.size/capacity))}`;
 $<HTMLButtonElement>('page-prev').disabled=app.page===0;
 $<HTMLButtonElement>('page-next').disabled=(app.page+1)*capacity>=app.selected.size;
 $('custom-grid').hidden=layout()!=='custom';
 $('hotspot-control').hidden=!isHotspot;
 // The new columns can show other cameras.
 renderFollow();
 // Reattaching a tile blurs its controls even when the same node is reused.
 const restored=focused?.isConnected?focused:focused?.id?document.getElementById(focused.id):null;
 restored?.focus({preventScroll:true});
}
/** Connects the grid with playback and keeps the expand buttons in sync with fullscreen. */
export function initVideoGrid(options:GridOptions){
 o=options;
 // Keeps the expand buttons of the overlay fallback in sync with the expanded tile.
 document.addEventListener('tileexpandchange',()=>{
  for(const tile of tiles.values())tile.wake();
  for(const button of document.querySelectorAll<HTMLElement>('#video-grid .tile-expand')){
   const open=button.closest('.camera-tile')===expandedTile();
   button.setAttribute('aria-label',open?'Vergrößerte Ansicht schließen':'Ansicht vergrößern');
   setControlIcon(button,open?'collapse':'expand')
  }
 });
 document.addEventListener('fullscreenchange',()=>{
  if(!document.fullscreenElement&&fullscreenGridPending){fullscreenGridPending=false;renderGrid();o.update()}
  for(const tile of tiles.values()){
   const active=document.fullscreenElement===tile.container;
   const button=tile.container.querySelector('.tile-expand');
   if(button){
    button.setAttribute('aria-label',active?'Vollbild schließen':document.fullscreenEnabled?'Vollbild öffnen':'Ansicht vergrößern');
    setControlIcon(button,active?'collapse':'expand')
   }
   tile.applyAspect();
   tile.wake()
  }
 });
}
