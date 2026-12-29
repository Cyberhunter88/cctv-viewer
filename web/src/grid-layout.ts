import {$,app,layout,openZoom,state} from './app-state';
import {fittedColumns,gridSize,pageCapacity} from './view-state';
import {clamp} from './timeline';
import {timelineViewportHeight} from './timeline-labels';
import type {Camera} from './types';
export function ordered(){return app.order.map(id=>app.cameras.find(c=>c.id===id)).filter((c):c is Camera=>!!c&&app.selected.has(c.id))}
function baseGrid(){
 const paired=ordered().some(c=>c.viewMode==='dual'&&openZoom.has(c.id));
 return gridSize(layout(),state.columns,state.rows,app.selected.size,$('video-grid').clientWidth||innerWidth,paired)
}
// Measured when the grid is built; playback asks for the grid every frame and must not force a layout.
let gridFit:{columns:number;maxWidth?:number;base:number;count:number}|undefined;
export function grid():[number,number]{
 const [columns,rows]=baseGrid();
 if(!gridFit||gridFit.base!==columns||gridFit.count!==app.selected.size||layout()!=='auto')return [columns,rows];
 return [gridFit.columns,Math.min(4,Math.ceil(app.selected.size/gridFit.columns))];
}
/** Timeline height kept in sight below fitted pictures: the hours and three cameras; more rows scroll. */
const TIMELINE_IN_SIGHT=162;
/** Free height for the pictures between the controls above them and the timeline and bars below. */
function pictureHeight(){
 const gridElement=$('video-grid'),transport=document.querySelector<HTMLElement>('.transport');
 if(!transport||gridElement.offsetParent===null)return 0;
 const tools=$('timeline-viewport').getBoundingClientRect().top-$('timeline-section').getBoundingClientRect().top;
 const tracks=Math.min(TIMELINE_IN_SIGHT,timelineViewportHeight(state.timelineHeight,app.selected.size));
 return transport.getBoundingClientRect().top-(gridElement.getBoundingClientRect().top+scrollY)-tools-tracks-16;
}
// Only the automatic grid of tablets and wider adapts; chosen grids, paired cameras and phones keep their columns.
function autoFit(columns:number){
 if(layout()!=='auto'||innerWidth<701||ordered().some(c=>c.viewMode==='dual'))return undefined;
 const gridElement=$('video-grid'),gap=parseFloat(getComputedStyle(gridElement).columnGap)||12;
 const fit=fittedColumns(app.selected.size,gridElement.clientWidth||innerWidth,pictureHeight(),columns,gap);
 return fit.maxWidth?fit:undefined;
}
/** Column widths and picture height of the grid; without a cap the columns share the whole width. */
function applyColumns(columns:number,cap?:number){
 const gridElement=$('video-grid');
 gridElement.style.gridTemplateColumns=`repeat(${columns},minmax(0,${cap?cap+'px':'1fr'}))`;
 gridElement.style.justifyContent=cap?'center':'';
 gridElement.classList.toggle('fitted',!!cap);
 gridElement.style.setProperty('--picture-height',cap?Math.floor(cap*9/16)+'px':'')
}
export function visiblePageCapacity(){const [cols,rows]=grid();return pageCapacity(layout(),cols,rows)}
/** Cameras of the shown page; moves back to the last page when there are fewer. */
export function visible():Camera[]{
 const all=ordered(),capacity=visiblePageCapacity();
 app.page=clamp(app.page,0,Math.max(0,Math.ceil(all.length/capacity)-1));
 return all.slice(app.page*capacity,(app.page+1)*capacity)
}
/** Measures the grid for a rebuild, applies its columns and returns their number. */
export function measureGrid():number{
 const base=baseGrid()[0],fit=autoFit(base);
 gridFit=fit&&{...fit,base,count:app.selected.size};
 const columns=grid()[0];
 applyColumns(columns,fit?.maxWidth);
 return columns
}
/**
 * Adapts the automatic grid to a new window height. Only a different width cap is applied here;
 * returns true when the number of columns changed and the grid has to be rebuilt.
 */
export function refitGrid():boolean{
 const base=baseGrid()[0],fit=autoFit(base);
 if((fit?.columns??base)!==(gridFit?.columns??base))return true;
 if(fit?.maxWidth!==gridFit?.maxWidth){
  gridFit=fit&&{...fit,base,count:app.selected.size};
  applyColumns(fit?.columns??base,fit?.maxWidth)
 }
 return false
}
