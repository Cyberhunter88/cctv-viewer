import {app,dateInput} from './app-state';
import {loadDay} from './day-loader';
import {followAllFor} from './follow-camera';
import {ordered,visiblePageCapacity} from './grid-layout';
import {currentPage,navigate} from './navigation';
import {dayBeingRead,play,seek} from './playback-control';
import {berlinDate,clock,recordingAt} from './timeline';
import {notify} from './toast';
import {saveView} from './view-preferences';

/** Shows one camera at one moment on the recordings page; false if another day was chosen meanwhile. */
export async function showMoment(cameraId:string,time:number,renderCameras:()=>void):Promise<boolean>{
 const date=berlinDate(new Date(time*1000));
 navigate('recordings');
 app.selected.add(cameraId);followAllFor(cameraId);dateInput.value=date;app.page=0;
 renderCameras();
 await loadDay();
 if(dateInput.value!==date)return false;
 seek(time);
 const cameraIndex=ordered().findIndex(c=>c.id===cameraId);
 if(cameraIndex>=0)app.page=Math.floor(cameraIndex/visiblePageCapacity());
 renderCameras();
 void saveView();
 return true
}

let pending:{cameraId:string;time:number;generation:number}|undefined;
/** From the live picture back to what happened a minute ago. */
export async function replayLastMinute(cameraId:string,renderCameras:()=>void){
 pending=undefined;
 const time=Math.floor(Date.now()/1000)-60;
 if(!await showMoment(cameraId,time,renderCameras))return;
 pending={cameraId,time,generation:app.loadGeneration};
 continueReplay();
 if(pending)notify('Die letzten Aufnahmen werden noch eingelesen …')
}
/** Cameras write files of several minutes and the index waits until one is complete, so the
 *  wanted minute is often still missing. Then the newest recording is the closest thing to it. */
export function continueReplay(){
 if(!pending)return;
 const {cameraId,time,generation}=pending;
 // Another day, page or position chosen meanwhile wins.
 if(generation!==app.loadGeneration||currentPage()!=='recordings'||app.playing||app.cursor!==time){pending=undefined;return}
 if(recordingAt(app.displayedRecords,cameraId,time)){pending=undefined;play();return}
 if(dayBeingRead())return;
 pending=undefined;
 const newest=app.displayedRecords.filter(r=>r.cameraId===cameraId&&r.start<=time).reduce((end,r)=>Math.max(end,r.start+r.duration),0);
 if(!newest){notify('Für heute ist von dieser Kamera noch keine Aufnahme vorhanden.');return}
 seek(Math.max(app.from,newest-60));
 play();
 notify(`Die letzte Minute ist noch nicht gespeichert. Die neueste Aufnahme endet um ${clock(newest)} Uhr.`)
}
