import {$,app} from './app-state';
import {visible} from './grid-layout';
import {notify} from './toast';

/** The camera whose pauses playback skips; undefined while it follows all shown cameras. */
export function followedCamera(){return app.follow===undefined?undefined:visible().find(c=>c.id===app.follow)}
/** Shown cameras that decide where playback goes. */
export function leadingCameras():string[]{const camera=followedCamera();return camera?[camera.id]:visible().map(c=>c.id)}

const select=$<HTMLSelectElement>('follow-camera');
/** Offers the shown cameras. A choice waits while its camera is on another page and ends with its deselection. */
export function renderFollow(){
 if(app.follow!==undefined&&!app.selected.has(app.follow))app.follow=undefined;
 const cameras=visible();
 $('follow-control').hidden=cameras.length<2&&app.follow===undefined;
 const wanted=[['','allen Kameras'],...cameras.map(c=>[c.id,c.name])];
 if(wanted.length!==select.options.length||wanted.some(([id,name],i)=>select.options[i].value!==id||select.options[i].text!==name))
  select.replaceChildren(...wanted.map(([id,name])=>new Option(name,id)));
 select.value=followedCamera()?.id??'';
 select.classList.toggle('active',select.value!=='')
}
export function initFollow(){
 select.addEventListener('change',()=>{app.follow=select.value||undefined;renderFollow()})
}
/** A jump to another camera's recording would be skipped again at once, so playback follows all cameras. */
export function followAllFor(cameraId:string){
 if(app.follow===undefined||app.follow===cameraId)return;
 app.follow=undefined;renderFollow();
 notify('Die Wiedergabe folgt wieder allen Kameras.')
}
