import {$,app,state} from './app-state';
import {notify} from './toast';
export function preferenceSnapshot():Record<string,unknown>{
 state.cameras=[...app.selected];state.order=app.order;state.hotspot=app.hotspot;
 for(const id of ['layout','quality','speed'] as const)state[id]=$<HTMLSelectElement>(id).value;
 // An empty hotspot clears the stored selection without JSON null semantics.
 return {...state,hotspot:app.hotspot||'',theme:state.theme||'system'};
}
export function preferenceStatus(saving:boolean,error?:unknown){
 $('preference-status').textContent=saving?'Einstellungen werden gespeichert …':error?'Einstellungen nicht gespeichert. Bitte erneut versuchen.':'';
 $('preferences-retry').hidden=!error;
 if(error)notify('Persönliche Einstellungen nicht gespeichert. Erneut versuchen unter Persönliche Einstellungen.');
}
export function saveView():Promise<void>{
 if(!app.session||!app.preferenceWriter)return Promise.resolve();
 const snapshot=preferenceSnapshot();
 try{localStorage.setItem('cctv-view:'+app.session.preferenceKey,JSON.stringify(snapshot))}catch{}
 const pending=app.preferenceWriter.save(snapshot);
 // Automatic changes report failures through the persistent status and retry UI.
 void pending.catch(()=>{});return pending;
}
