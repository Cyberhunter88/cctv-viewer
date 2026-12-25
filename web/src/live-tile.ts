import {LivePlayer} from './live-player';
import {attachIdleFade,toggleEnlarged} from './expanded-tile';
import {setControlIcon} from './control-icon';
// The Android WebView draws a large grey play symbol until the first frame; an empty poster prevents it.
const emptyPoster='data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
interface LiveTileOptions{
 id:string;view:string;name:string;
 /** Whether a high quality source exists and whether the camera is set up at all. */
 high:boolean;enabled:boolean;
 service:()=>{ready:boolean;message:string;webrtc?:boolean};
 /** False once the page replaced or removed this tile. */
 attached:(tile:HTMLElement)=>boolean;
 player:()=>LivePlayer|undefined;setPlayer:(player:LivePlayer|undefined)=>void;
 grid:HTMLElement;
 zoom?:{open:boolean;toggle:()=>void};
 /** Opens the recording of what this camera showed a minute ago. */
 replay:()=>void;
}
/** The visible label stays short, so all controls of a tile fit in one row on most phones. */
export function zoomState(button:HTMLElement,open:boolean){
 button.title=open?'Zoom schließen':'Zoom anzeigen';
 button.setAttribute('aria-label',button.title);
 button.setAttribute('aria-expanded',String(open))
}
/** Builds one live picture with its controls; start() connects it after an optional delay. */
export function createLiveTile(o:LiveTileOptions){
 const {id,view}=o,title=o.name+(view==='zoom'?' · Zoom':'');
 // Same anatomy as a recording tile: picture, name overlay, footer with status and icon actions.
 const tile=document.createElement('article');
 tile.className='camera-tile live-tile';
 tile.setAttribute('aria-label',title);
 const header=document.createElement('div');
 header.className='tile-header';
 const heading=document.createElement('strong');
 heading.className='tile-title';
 heading.textContent=title;
 const badge=document.createElement('small');
 badge.className='live-badge';
 badge.textContent='LIVE';
 header.append(heading,badge);
 const video=document.createElement('video');
 video.setAttribute('aria-label','Livebild '+heading.textContent);
 video.poster=emptyPoster;
 video.onclick=()=>void video.play().catch(()=>{});
 const message=document.createElement('div');
 message.className='tile-message';
 message.hidden=true;
 const startButton=document.createElement('button');
 startButton.type='button';
 startButton.className='tile-retry live-start';
 startButton.textContent='Wiedergabe starten';
 startButton.setAttribute('aria-label','Wiedergabe starten: '+heading.textContent);
 startButton.hidden=true;
 startButton.onclick=()=>void video.play().then(()=>{
  startButton.hidden=true;
  message.hidden=true
 }).catch(()=>{});
 message.append(startButton);
 // Tile states are not live regions: a grid of tiles would flood screen readers.
 const status=document.createElement('span');
 status.className='live-tile-status';
 const setStatus=(message_:string)=>{
  status.textContent=message_;
  startButton.hidden=!message_.startsWith('Zum Starten');
  message.hidden=startButton.hidden;
  tile.classList.toggle('live-playing',message_.startsWith('Live ·'))
 };
 const qualityHint=document.createElement('span');
 qualityHint.className='setting-help live-quality-hint';
 qualityHint.hidden=true;
 const footer=document.createElement('div');
 footer.className='tile-footer';
 const controls=document.createElement('div');
 controls.className='tile-actions live-tile-controls';
 const button=(text:string,fn:()=>void)=>{
  const b=document.createElement('button');
  b.type='button';
  b.className='text-button';
  b.textContent=text;
  b.onclick=fn;
  b.ondblclick=e=>e.stopPropagation();
  controls.append(b);
  return b
 };
 const quality=document.createElement('select');
 quality.className='live-quality';
 quality.setAttribute('aria-label','Livequalität '+heading.textContent);
 quality.innerHTML='<option value="fast">Schnell</option>';
 if(o.high)quality.add(new Option('Hoch','high'));
 controls.append(quality);
 const soundState=(b:Element,on:boolean)=>{
  setControlIcon(b,on?'sound':'muted');
  const label=(on?'Ton ausschalten':'Ton einschalten')+': '+((b as HTMLElement).dataset.cameraName||'');
  b.setAttribute('aria-label',label);
  b.setAttribute('title',on?'Ton ausschalten':'Ton einschalten');
  b.setAttribute('aria-pressed',String(on))
 };
 const sound=button('Ton einschalten',()=>{
  if(!video.muted){
   video.muted=true;
   soundState(sound,false);
   return
  }
  // Only one tile of the grid is audible at a time.
  for(const other of o.grid.querySelectorAll('video'))other.muted=true;
  for(const other of o.grid.querySelectorAll('[data-live-audio]'))soundState(other,false);
  video.muted=false;
  soundState(sound,true);
  void video.play().catch(()=>{
   video.muted=true;
   soundState(sound,false)
  })
 });
 sound.dataset.liveAudio='';
 sound.dataset.cameraName=heading.textContent||'';
 sound.className='tile-audio live-sound';
 soundState(sound,false);
 if(o.zoom){
  const zoom=button('Zoom',o.zoom.toggle);
  zoom.id='live-zoom-'+id;
  zoom.className='zoom-toggle';
  zoomState(zoom,o.zoom.open)
 }
 const replay=button('Vor 1 Minute',o.replay);
 replay.setAttribute('aria-label','Aufnahme von vor 1 Minute öffnen: '+heading.textContent);
 replay.title='Aufnahme von vor 1 Minute öffnen';
 replay.className='tile-replay';
 setControlIcon(replay,'history');
 const reconnect=button('Erneut verbinden',()=>start());
 reconnect.setAttribute('aria-label','Erneut verbinden: '+heading.textContent);
 reconnect.title='Erneut verbinden';
 reconnect.className='tile-reconnect live-reconnect';
 setControlIcon(reconnect,'reconnect');
 const expand=button('Vergrößern',()=>void toggleEnlarged(tile,expand).catch(()=>{}));
 expand.setAttribute('aria-label','Vergrößern: '+heading.textContent);
 expand.title='Vergrößern';
 expand.className='tile-expand live-expand';
 setControlIcon(expand,'expand');
 tile.ondblclick=()=>void toggleEnlarged(tile,expand).catch(()=>{});
 footer.append(status,controls,qualityHint);
 attachIdleFade(tile,()=>!video.paused);
 // Tiles of a new grid connect 60 ms apart so camera and restreamer do not take all starts at once.
 const start=(delay=0)=>{
  const info=o.service();
  o.player()?.dispose();
  o.setPlayer(undefined);
  if(!info.ready||!o.enabled||document.hidden){
   setStatus(!o.enabled?'Livequelle nicht eingerichtet':info.message||'Livebild angehalten');
   return
  }
  const launch=()=>{
   if(!o.attached(tile)||document.hidden)return;
   o.player()?.dispose();
   o.setPlayer(new LivePlayer(video,id,view,quality.value,setStatus,()=>{
    quality.value='fast';
    qualityHint.textContent='Hohe Qualität nicht verfügbar · schneller Stream aktiv';
    qualityHint.hidden=false;
    start()
   },o.service().webrtc===true))
  };
  if(delay>0){setStatus('Verbindung wird aufgebaut …');setTimeout(launch,delay)}else launch()
 };
 quality.onchange=()=>{qualityHint.hidden=true;start()};
 tile.append(video,header,message,footer);
 return {tile,start};
}
