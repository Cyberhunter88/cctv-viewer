import {clamp,clock,coverage,gaps,type Recording} from './timeline';
import {MIN_RECORD_WIDTH,TIMELINE_RIGHT,fitLabel,labelColumn,overviewParts,timelineViewportHeight} from './timeline-labels';

interface CameraTrack {id:string;name:string;viewMode?:string}
interface TimelineFrame {
 from:number;to:number;cursor:number;viewStart:number;viewEnd:number;
 cameras:CameraTrack[];records:Recording[];height:number;
 /** The day overview shows this camera alone; otherwise one that records all the time hides the others. */
 overviewCamera?:string;
 /** Start of the recordings that are new since the last visit, marked across all tracks. */
 since?:number;
}

export function createTimelineView(canvas:HTMLCanvasElement,overview:HTMLCanvasElement){
 const timelineLayer=document.createElement('canvas'),overviewLayer=document.createElement('canvas');
 let left=85,timelineKey='',overviewKey='',timelineRecords:Recording[]|undefined,overviewRecords:Recording[]|undefined;
 function colors(){
  const css=getComputedStyle(document.documentElement);
  return Object.fromEntries(['line','muted','track','record','gap','cursor','panel'].map(key=>[key,css.getPropertyValue('--timeline-'+key).trim()]));
 }
 // Consecutive clips are read as one interval: a list with every clip of a day has thousands of
 // entries, which nobody can listen to and which made each zoom or pan step slow.
 function description(frame:TimelineFrame){
  const root=document.getElementById('timeline-description')!,list=document.createElement('ul');
  root.replaceChildren();
  const heading=document.createElement('p');heading.textContent=`Aufnahmebereiche zwischen ${clock(frame.viewStart)} und ${clock(frame.viewEnd)}:`;root.append(heading);
  for(const camera of frame.cameras){
   const views=camera.viewMode==='dual'?['wide','zoom']:[undefined];
   const ranges=views.flatMap(view=>coverage(frame.records,camera.id,frame.viewStart,frame.viewEnd,view).map(range=>({...range,view})));
   if(!ranges.length){const item=document.createElement('li');item.textContent=`${camera.name}: keine Aufnahme in diesem Zeitfenster`;list.append(item);continue}
   for(const gap of gaps(frame.records,camera.id,frame.viewStart,frame.viewEnd)){
    const item=document.createElement('li');
    item.textContent=`${camera.name}: Lücke von ${clock(gap.start)} bis ${clock(gap.end)}`;
    list.append(item)
   }
   for(const range of ranges){
    const item=document.createElement('li'),view=range.view==='wide'?' · Weitwinkel':range.view==='zoom'?' · Zoom':'';
    item.textContent=`${camera.name}${view}: ${clock(range.start)} bis ${clock(range.end)}`;list.append(item);
   }
  }
  if(frame.since!==undefined){const item=document.createElement('li');item.textContent=`Neu seit dem letzten Besuch: ab ${clock(frame.since)}`;list.append(item)}
  if(!frame.cameras.length){const item=document.createElement('li');item.textContent='Keine Kameras sichtbar.';list.append(item)}
  root.append(list);
 }
 // The day overview is the scrubber of the playback bar, with its own hours and a cursor that is easy to see.
 function drawOverview(frame:TimelineFrame,palette:Record<string,string>){
  const {from,to,cursor,viewStart,viewEnd,cameras,records}=frame;
  const width=overview.clientWidth,dpr=devicePixelRatio||1,bar={y:3,height:15},x=(time:number)=>(time-from)/(to-from)*width;
  if(!width)return;
  if(overview.width!==Math.round(width*dpr)||overview.height!==Math.round(34*dpr)){overview.width=Math.round(width*dpr);overview.height=Math.round(34*dpr)}
  const ctx=overview.getContext('2d')!;ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,width,34);
  const ids=frame.overviewCamera?[frame.overviewCamera]:cameras.map(camera=>camera.id),key=[from,to,width,dpr,...ids].join('/');
  if(overviewKey!==key||overviewRecords!==records){
   ctx.fillStyle=palette.track;ctx.beginPath();ctx.roundRect(0,bar.y,width,bar.height,4);ctx.fill();
   ctx.fillStyle=palette.muted;ctx.font='10px system-ui';ctx.textAlign='center';
   const parts=overviewParts(width);
   for(let part=1;part<parts;part++)ctx.fillText(clock(from+(to-from)*part/parts).slice(0,5),width*part/parts,30);
   ctx.fillStyle=palette.record;
   for(const record of records)if(ids.includes(record.cameraId)){
    const start=clamp(record.start,from,to);
    ctx.fillRect(x(start),bar.y,Math.max(MIN_RECORD_WIDTH-1,x(Math.min(to,record.start+record.duration))-x(start)),bar.height);
   }
   overviewLayer.width=overview.width;overviewLayer.height=overview.height;
   overviewLayer.getContext('2d')!.drawImage(overview,0,0);overviewKey=key;overviewRecords=records;
  }else ctx.drawImage(overviewLayer,0,0,width,34);
  // The whole day needs no frame; a zoomed timeline shows its part as a line.
  ctx.fillStyle=palette.cursor;
  if(viewEnd-viewStart<to-from-1)ctx.fillRect(x(viewStart),bar.y+bar.height+1,Math.max(2,x(viewEnd)-x(viewStart)),2);
  const position=clamp(x(cursor),5,width-5);
  ctx.beginPath();ctx.roundRect(position-1.5,0,3,bar.y*2+bar.height,1.5);ctx.fill();
  ctx.beginPath();ctx.arc(position,bar.y+bar.height/2,5,0,2*Math.PI);ctx.fill();
 }
 function draw(frame:TimelineFrame){
  const {from,cursor,viewStart,viewEnd,cameras,records,height:preferredHeight}=frame;
  if(!from)return;
  const palette=colors(),width=canvas.parentElement!.clientWidth,height=48+Math.max(1,cameras.length)*34,dpr=devicePixelRatio||1;
  if(width<=0)return;
  const viewport=document.getElementById('timeline-viewport')!,viewportHeight=timelineViewportHeight(preferredHeight,cameras.length)+'px';
  if(viewport.style.height!==viewportHeight)viewport.style.height=viewportHeight;
  if(canvas.width!==Math.round(width*dpr)||canvas.height!==Math.round(height*dpr)){canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);canvas.style.height=height+'px'}
  const ctx=canvas.getContext('2d')!;ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,width,height);
  const key=[width,height,dpr,viewStart,viewEnd,frame.since??0,...cameras.map(camera=>camera.id+':'+camera.name+':'+camera.viewMode)].join('/');
  const changed=timelineKey!==key||timelineRecords!==records;
  if(changed){ctx.font='11px system-ui';left=labelColumn(cameras.map(camera=>camera.name),width,text=>ctx.measureText(text).width)}
  const area=width-TIMELINE_RIGHT-left,span=viewEnd-viewStart,x=(time:number)=>left+(time-viewStart)/span*area;
  if(changed){
   const intervals=[60,300,600,1800,3600,7200,14400,21600],interval=intervals.find(seconds=>span/seconds<area/65)||21600;
   ctx.textAlign='center';
   // Counted from the start of the day: whole UTC steps would label odd hours in winter, unlike the day overview.
   for(let time=from+Math.ceil((viewStart-from)/interval)*interval;time<=viewEnd;time+=interval){
    const position=x(time);
    ctx.strokeStyle=palette.line;
    ctx.beginPath();
    ctx.moveTo(position,30);
    ctx.lineTo(position,height-10);
    ctx.stroke();
    ctx.fillStyle=palette.muted;
    ctx.fillText(clock(time).slice(0,5),position,19);
   }
   cameras.forEach((camera,index)=>{
    const y=39+index*34;ctx.fillStyle=palette.muted;ctx.textAlign='left';
    ctx.fillText(fitLabel(camera.name,left-18,text=>ctx.measureText(text).width),12,y+14);
    ctx.fillStyle=palette.track;ctx.fillRect(left,y,area,23);ctx.save();ctx.beginPath();ctx.rect(left,y,area,23);ctx.clip();
    for(const record of records.filter(item=>item.cameraId===camera.id&&item.start<viewEnd&&(item.kind==='image'?item.start>=viewStart:item.start+item.duration>viewStart))){
     ctx.fillStyle=palette.record;ctx.fillRect(x(record.start),y+3,record.kind==='image'?4:Math.max(MIN_RECORD_WIDTH,record.duration/span*area),17);
    }
    for(const gap of gaps(records,camera.id,viewStart,viewEnd)){ctx.fillStyle=palette.gap;ctx.fillRect(x(gap.start),y+21,Math.max(2,(gap.end-gap.start)/span*area),2)}
    ctx.restore();
   });
   if(frame.since!==undefined&&frame.since>=viewStart&&frame.since<=viewEnd){
    const position=x(frame.since);ctx.save();ctx.strokeStyle=palette.cursor;ctx.globalAlpha=.7;ctx.setLineDash([4,3]);ctx.beginPath();ctx.moveTo(position,30);ctx.lineTo(position,height-10);ctx.stroke();ctx.restore();
   }
   timelineLayer.width=canvas.width;timelineLayer.height=canvas.height;timelineLayer.getContext('2d')!.drawImage(canvas,0,0);
   timelineKey=key;timelineRecords=records;description(frame);
  }else ctx.drawImage(timelineLayer,0,0,width,height);
  if(cursor>=viewStart&&cursor<=viewEnd){
   const position=x(cursor);ctx.strokeStyle=palette.cursor;ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(position,29);ctx.lineTo(position,height-8);ctx.stroke();
   ctx.fillStyle=palette.cursor;ctx.beginPath();ctx.moveTo(position-4,27);ctx.lineTo(position+4,27);ctx.lineTo(position,33);ctx.fill();
  }
  drawOverview(frame,palette);
  const hours=span/3600,label=hours>=1?`${Math.round(hours*10)/10} Std.`:`${Math.round(span/60)} Min.`,zoomLabel=document.getElementById('zoom-label')!;
  if(zoomLabel.textContent!==label)zoomLabel.textContent=label;
 }
 /** The drawn track, so pointer positions translate into the same times. */
 return {draw,track:()=>({left,right:TIMELINE_RIGHT}),invalidate:()=>{timelineKey='';overviewKey=''}};
}
