export interface LivePreferences {liveCameras?:string[];liveOrder?:string[];liveLayout?:string}
export function liveSelection(value:LivePreferences,ids:string[]){
 const order=[...new Set([...(value.liveOrder||[]),...ids])].filter(id=>ids.includes(id));
 const selected=value.liveCameras===undefined?new Set(ids):new Set(value.liveCameras.filter(id=>ids.includes(id)));
 return {order,selected};
}
export function liveBufferTarget(end:number){return Math.max(0,end-.25)}
// Small lag is caught up by playing slightly faster; only a large lag jumps.
export function liveCatchUp(lag:number,rate:number){
 if(lag>2.5)return {rate:1,seek:true};
 if(lag>1.5)return {rate:1.25,seek:false};
 if(lag>.8)return {rate:1.12,seek:false};
 if(lag>.3)return {rate:1.05,seek:false};
 if(lag>.15)return {rate:rate>1?rate:1,seek:false};
 return {rate:1,seek:false};
}
export const liveLayouts=['auto','1x1','2x2','3x3','4x4'];
/**
 * Text of the empty live page. Without any configured source a camera cannot be chosen,
 * so the page explains the setup instead of asking for a selection.
 */
export function liveEmptyText(cameras:number,configured:number,selected:number,admin:boolean):string{
 if(!cameras)return 'Noch keine Kameras eingerichtet.';
 if(!configured)return admin?'Noch keine Livequelle eingerichtet. Hinterlege für eine Kamera ihre Streamadresse, dann erscheint hier das Livebild.':'Für keine Kamera ist ein Livebild eingerichtet. Livequellen richtet ein Administrator ein.';
 if(!selected)return 'Keine Kameras ausgewählt. Wähle oben mindestens eine Kamera aus.';
 return '';
}
/** Installation hints of the live service concern administrators; others learn only whether live works. */
export function liveServiceText(info:{ready:boolean;message:string},admin:boolean):string{
 if(admin)return info.message;
 if(info.ready)return '';
 return /wird gestartet/.test(info.message)?'Liveansicht wird gestartet …':'Liveansicht derzeit nicht verfügbar.';
}
