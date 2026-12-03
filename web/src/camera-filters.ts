import {wrapChipWithMoveButtons} from './chip-order';
import {moveCamera} from './view-state';
import type {Camera} from './types';
interface FilterState {cameras:Camera[];order:string[];selected:Set<string>;reorderMode:boolean}
export interface FilterActions {
 /** Stores the new order and redraws; `focus` then restores the keyboard position. */
 reorder:(order:string[],focus?:()=>void)=>void;
 toggle:(id:string)=>void;
}

/** Camera chips above the grid: click selects, drag or Alt + arrow keys change the order. */
export function renderCameraFilters(filters:HTMLElement,{cameras,order,selected,reorderMode}:FilterState,actions:FilterActions){
 filters.replaceChildren();
 for(const id of order){
  const camera=cameras.find(c=>c.id===id);
  if(!camera)continue;
  const b=document.createElement('button');
  b.className='filter'+(selected.has(id)?' selected':'');
  b.textContent=camera.name;
  b.setAttribute('aria-pressed',String(selected.has(id)));
  b.draggable=true;
  b.ondragstart=e=>e.dataTransfer?.setData('text/plain',id);
  b.ondragover=e=>e.preventDefault();
  b.ondrop=e=>{
   e.preventDefault();
   const source=e.dataTransfer?.getData('text/plain');
   if(source&&order.includes(source))actions.reorder(moveCamera(order,source,id))
  };
  b.id='recording-filter-'+id;
  b.title='Reihenfolge mit Alt + Pfeil links/rechts ändern';
  b.setAttribute('aria-keyshortcuts','Alt+ArrowLeft Alt+ArrowRight');
  b.onkeydown=e=>{
   if(!e.altKey||!['ArrowLeft','ArrowRight'].includes(e.key))return;
   const target=order.indexOf(id)+(e.key==='ArrowLeft'?-1:1);
   if(target<0||target>=order.length)return;
   e.preventDefault();
   actions.reorder(moveCamera(order,id,order[target]),()=>document.getElementById('recording-filter-'+id)?.focus({preventScroll:true}))
  };
  b.onclick=()=>{
   actions.toggle(id)
  };
  const index=order.indexOf(id);
  filters.append(reorderMode?wrapChipWithMoveButtons(b,camera.name,index,order.length,delta=>{
   const focusId=`${b.id}-move-${delta<0?'left':'right'}`;
   actions.reorder(moveCamera(order,id,order[index+delta]),()=>{
    const next=document.getElementById(focusId) as HTMLButtonElement|null;
    (next&&!next.disabled?next:document.getElementById(b.id))?.focus({preventScroll:true})
   })
  }):b)
 }
}
