import {registerPage,navigate} from './navigation';
import type {LivePlayer} from './live-player';
import {livePageHTML} from './live-page-template';
import {createLiveTile,zoomState} from './live-tile';
import {liveSelection,liveEmptyText,liveServiceText,type LivePreferences} from './live-state';
import {gridSize,moveCamera} from './view-state';
import {collapseTile} from './expanded-tile';
import {wrapChipWithMoveButtons,createReorderToggle} from './chip-order';
import {setControlIcon} from './control-icon';
import {popoverMenu} from './popover-menu';
import {viewOptionsToggle} from './phone-layout';
// Live expand buttons show whether their tile is currently enlarged.
function syncLiveExpand(){
 for(const b of document.querySelectorAll('#live-grid .live-expand')){
  const tile=b.closest('.live-tile');
  setControlIcon(b,tile&&(document.fullscreenElement===tile||tile.classList.contains('expanded'))?'collapse':'expand')
 }
}
document.addEventListener('fullscreenchange',syncLiveExpand);
document.addEventListener('tileexpandchange',syncLiveExpand);
interface Camera{id:string;name:string;viewMode?:string}
interface Capability{enabled:boolean;high:boolean;zoom:boolean;zoomHigh:boolean}
interface LiveInfo{ready:boolean;message:string;webrtc?:boolean;cameras:Record<string,Capability>}
interface Context{
 api:<T>(url:string,options?:RequestInit)=>Promise<T>;cameras:()=>Camera[];preferences:()=>LivePreferences;
 save:()=>Promise<void>;admin:()=>boolean;notify:(message:string)=>void;
 replay:(cameraId:string)=>Promise<void>;
}
export function initLivePage(c:Context){
 const root=document.createElement('section');
 root.id='live-page';
 root.className='content-page settings-page';
 root.setAttribute('role','main');
 root.hidden=true;
 // Same structure as the recordings page: heading with status, one toolbar, camera chips with a "⋯" menu, grid.
 root.innerHTML=livePageHTML;
 document.querySelector('.workspace')!.append(root);
 const $=<T extends HTMLElement=HTMLElement>(id:string)=>root.querySelector<T>('#'+id)!;
 let info:LiveInfo={ready:false,message:'',cameras:{}},reorderMode=false,active=false,page=0,generation=0;
 let poll:ReturnType<typeof setTimeout>|undefined;
 const players=new Map<string,LivePlayer>(),openZoom=new Set<string>(),nodes=new Map<string,HTMLElement>(),groups=new Map<string,HTMLElement>();
 function stop(){
  collapseTile(false);for(const player of players.values())player.dispose();
  players.clear();nodes.clear();groups.clear();$('live-grid').replaceChildren()
 }
 function persist(){void c.save().catch(()=>{})}
 function setSelected(ids:string[]){c.preferences().liveCameras=ids;page=0;persist();render()}
 function render(){
  if(!active||document.hidden)return;
  let staggered=0;
  const prefs=c.preferences(),cameras=c.cameras(),ids=cameras.map(camera=>camera.id),{order,selected}=liveSelection(prefs,ids);
  if(prefs.liveCameras===undefined){selected.clear();for(const id of ids)if(info.cameras[id]?.enabled)selected.add(id)}
  const focused=document.activeElement instanceof HTMLElement?document.activeElement.id:'';
  $('live-service-status').textContent=liveServiceText(info,c.admin());
  const configured=ids.filter(id=>info.cameras[id]?.enabled).length,needsSetup=!!cameras.length&&!configured;
  // Without any source the setup is the one useful step, so it moves into the empty state.
  $('live-setup').hidden=!c.admin()||needsSetup;
  $('live-empty-setup').hidden=!c.admin()||!needsSetup;
  const filters=$('live-camera-filters');
  filters.replaceChildren();
  for(const id of order){
   const camera=cameras.find(camera=>camera.id===id)!;
   const enabled=!!info.cameras[id]?.enabled;
   const b=document.createElement('button');
   b.id='live-filter-'+id;
   b.type='button';
   b.className='filter'+(selected.has(id)?' selected':'');
   b.textContent=camera.name+(enabled?'':' · nicht eingerichtet');
   b.setAttribute('aria-pressed',String(selected.has(id)));
   b.setAttribute('aria-keyshortcuts','Alt+ArrowLeft Alt+ArrowRight');
   b.title='Reihenfolge mit Alt + Pfeil links/rechts ändern';
   b.draggable=true;
   b.onclick=()=>{if(selected.has(id))selected.delete(id);else selected.add(id);setSelected([...selected])};
   b.ondragstart=e=>e.dataTransfer?.setData('text/plain',id);
   b.ondragover=e=>e.preventDefault();
   b.ondrop=e=>{
    e.preventDefault();
    const source=e.dataTransfer?.getData('text/plain');
    if(source&&order.includes(source)){
     prefs.liveOrder=moveCamera(order,source,id);
     persist();
     render()
    }
   };
   b.onkeydown=e=>{
    if(!e.altKey||!['ArrowLeft','ArrowRight'].includes(e.key))return;
    const target=order.indexOf(id)+(e.key==='ArrowLeft'?-1:1);
    if(target<0||target>=order.length)return;
    e.preventDefault();
    prefs.liveOrder=moveCamera(order,id,order[target]);
    persist();
    render()
   };
   const index=order.indexOf(id);
   filters.append(reorderMode?wrapChipWithMoveButtons(b,camera.name,index,order.length,delta=>{
    const focusId=`${b.id}-move-${delta<0?'left':'right'}`;
    prefs.liveOrder=moveCamera(order,id,order[index+delta]);
    persist();
    render();
    const next=document.getElementById(focusId) as HTMLButtonElement|null;
    (next&&!next.disabled?next:document.getElementById(b.id))?.focus({preventScroll:true})
   }):b);
  }
  const layout=$<HTMLSelectElement>('live-layout');
  layout.value=prefs.liveLayout||'auto';
  const chosen=order.filter(id=>selected.has(id)),grid=$('live-grid');
  const [columns,rows]=gridSize(layout.value,2,2,chosen.length,grid.clientWidth||innerWidth);
  const capacity=columns*rows;
  page=Math.max(0,Math.min(page,Math.ceil(chosen.length/capacity)-1));
  grid.style.gridTemplateColumns=`repeat(${columns},minmax(0,1fr))`;
  // Without any source there is nothing to show; black tiles would only push the hint away.
  const visible=needsSetup?[]:chosen.slice(page*capacity,(page+1)*capacity);
  const zoomAvailable=(id:string)=>cameras.some(camera=>camera.id===id&&camera.viewMode==='dual')&&!!info.cameras[id]?.zoom;
  const keys=new Set(visible.flatMap(id=>openZoom.has(id)&&zoomAvailable(id)?[id+':wide',id+':zoom']:[id+':wide']));
  for(const [key,node] of nodes)if(!keys.has(key)){players.get(key)?.dispose();players.delete(key);node.remove();nodes.delete(key)}
  for(const [id,group] of groups)if(!visible.includes(id)){group.remove();groups.delete(id)}
  $('live-empty-text').textContent=liveEmptyText(cameras.length,configured,selected.size,c.admin());
  $('live-empty').hidden=!$('live-empty-text').textContent;
  for(const [index,id] of visible.entries()){
   const camera=cameras.find(camera=>camera.id===id)!,capability=info.cameras[id];
   const group=groups.get(id)||document.createElement('div');
   groups.set(id,group);
   group.className='camera-group'+(openZoom.has(id)&&zoomAvailable(id)?' dual zoom-open':'');
   if(grid.children[index]!==group)grid.insertBefore(group,grid.children[index]||null);
   const existingZoom=document.getElementById('live-zoom-'+id);
   if(existingZoom)zoomState(existingZoom,openZoom.has(id));
   for(const view of openZoom.has(id)&&zoomAvailable(id)?['wide','zoom']:['wide']){
    const key=id+':'+view;
    if(nodes.has(key)){const video=nodes.get(key)!.querySelector('video');if(video&&!document.hidden)void video.play().catch(()=>{});continue}
    const live=createLiveTile({
     id,view,name:camera.name,high:!!(view==='wide'?capability?.high:capability?.zoomHigh),enabled:!!capability?.enabled,
     service:()=>info,attached:tile=>nodes.get(key)===tile,
     player:()=>players.get(key),setPlayer:player=>{if(player)players.set(key,player);else players.delete(key)},
     grid,replay:()=>void c.replay(id).catch(error=>c.notify((error as Error).message)),
     zoom:view==='wide'&&zoomAvailable(id)?{open:openZoom.has(id),toggle:()=>{
      if(openZoom.has(id))openZoom.delete(id);else openZoom.add(id);
      render();
      document.getElementById('live-zoom-'+id)?.focus()
     }}:undefined
    });
    nodes.set(key,live.tile);
    group.append(live.tile);
    live.start(Math.min(staggered++*60,900));
   }
  }
  $<HTMLButtonElement>('live-prev').disabled=page===0;
  $<HTMLButtonElement>('live-next').disabled=needsSetup||(page+1)*capacity>=chosen.length;
  $('live-page-controls').classList.toggle('single-page',needsSetup||chosen.length<=capacity);
  if(focused)document.getElementById(focused)?.focus({preventScroll:true});
  const last=Math.min(chosen.length,(page+1)*capacity);
  $('live-range').textContent=needsSetup&&(chosen.length||prefs.liveCameras===undefined)?'':chosen.length?`Kameras ${page*capacity+1}–${last} von ${chosen.length}`:'Keine Kamera ausgewählt';
 }
 async function refresh(){
  const current=++generation;
  try{
   const next=await c.api<LiveInfo>('/api/live');
   if(current!==generation)return;
   const previous=info;
   info=next;
   $('live-service-status').textContent=liveServiceText(next,c.admin());
  if(previous.ready!==next.ready){stop();render()}
  else{
    let changed=false;
    const differs=(id:string)=>JSON.stringify(previous.cameras[id])!==JSON.stringify(next.cameras[id]);
    for(const id of new Set([...Object.keys(previous.cameras),...Object.keys(next.cameras)]))if(differs(id)){
     changed=true;
     for(const [key,node] of nodes)if(key.startsWith(id+':')){
      players.get(key)?.dispose();
      players.delete(key);
      node.remove();
      nodes.delete(key)
     }
    }
    if(changed)render()
   }
 }catch(error){
   if(current===generation)$('live-service-status').textContent=(error as Error).message
  }finally{
   if(current===generation){
    clearTimeout(poll);
    if(active&&!document.hidden)poll=setTimeout(()=>void refresh(),10000)
   }
  }
 }
 $('live-select-none').after(createReorderToggle('live-reorder-cameras',()=>reorderMode,()=>{
  reorderMode=!reorderMode;
  $('live-reorder-hint').hidden=!reorderMode;
  render()
 }));
 popoverMenu($<HTMLDetailsElement>('live-selection-menu'));
 viewOptionsToggle($('live-view-options-toggle'));
 $('live-select-all').onclick=()=>setSelected(c.cameras().map(camera=>camera.id));
 $('live-select-none').onclick=()=>setSelected([]);
 $('live-layout').onchange=()=>{c.preferences().liveLayout=$<HTMLSelectElement>('live-layout').value;page=0;persist();render()};
 $('live-prev').onclick=()=>{page--;render()};
 $('live-next').onclick=()=>{page++;render()};
 $('live-setup').onclick=$('live-empty-setup').onclick=()=>navigate('admin/cameras/live');
 window.addEventListener('pagehide',()=>{stop();clearTimeout(poll)});
 window.addEventListener('pageshow',event=>{if(event.persisted&&active&&!document.hidden){render();void refresh()}});
 document.addEventListener('visibilitychange',()=>{if(document.hidden){stop();clearTimeout(poll)}else if(active){render();void refresh()}});
 let resize:ReturnType<typeof setTimeout>;
 window.addEventListener('resize',()=>{clearTimeout(resize);resize=setTimeout(()=>{if(active&&!document.fullscreenElement)render()},200)});
 registerPage('live',{
  element:root,title:'Liveansicht',enter:async()=>{active=true;render();await refresh()},
  leave:()=>{active=false;generation++;clearTimeout(poll);stop();return true}
 });
 return {refresh:()=>{if(active){render();void refresh()}},stop};
}
