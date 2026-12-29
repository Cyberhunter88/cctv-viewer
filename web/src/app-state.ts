import {requestJSON} from './api-client';
import {notifyError} from './toast';
import {defaultView,type ViewState} from './view-state';
import type {Recording} from './timeline';
import type {PreferenceWriter} from './preferences';
import type {Tile} from './playback-tile';
import type {Camera} from './types';
interface Session{preferenceKey:string;name:string;role:'admin'|'viewer';csrf:string;kind:'local'|'oidc'}
/** Shared state of the recordings page. One object, so the modules below app.ts see the same values. */
interface AppState{
 /** Set by the sign-in before the app becomes visible. */
 session:Session;
 cameras:Camera[];
 /** All recordings of the day, those a tile can play, and those the current zoom selection shows. */
 records:Recording[];playableRecords:Recording[];displayedRecords:Recording[];
 selected:Set<string>;order:string[];page:number;reorderMode:boolean;
 hotspot?:string;lastHotspotCursor?:number;
 /** Camera whose pauses playback skips. Not stored, so no later visit skips recordings unnoticed. */
 follow?:string;
 /** Bounds of the day, playback position and visible part of the timeline in Unix seconds. */
 from:number;to:number;cursor:number;viewStart:number;viewEnd:number;
 playing:boolean;audioTile?:Tile;
 /** Set while playback waits for the index to learn the rest of the shown day. */
 awaitingIndex:boolean;scannedDates:string[];
 /** Counts requested days, so a late answer or continuation of an earlier one is dropped. */
 loadGeneration:number;
 refreshRange:()=>void;
 preferenceWriter?:PreferenceWriter;
 lastVisit:number;
 /** Where the shown day was opened. While the cursor is still there, nobody has chosen a position. */
 arrival:DayArrival;
}
interface DayArrival{
 cursor:number;
 /** Time of day carried from day to day as "HH:MM:SS", or the recording the day opened at. */
 place:'first'|'newest'|string;
 /** The index was still reading the day, so a better position may turn up. */
 reading:boolean;
}
export const app:AppState={
 session:undefined as unknown as Session,cameras:[],records:[],playableRecords:[],displayedRecords:[],
 selected:new Set(),order:[],page:0,reorderMode:false,
 from:0,to:0,cursor:0,viewStart:0,viewEnd:0,playing:false,
 awaitingIndex:false,scannedDates:[],loadGeneration:0,refreshRange:()=>{},lastVisit:0,
 arrival:{cursor:0,place:'first',reading:false}
};
/** Personal view settings, saved by view-preferences.ts. */
export const state:ViewState=defaultView();
export const tiles=new Map<string,Tile>();
export const openZoom=new Set<string>();

export const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
export const dateInput=$<HTMLInputElement>('date');
export const speed=()=>Number($<HTMLSelectElement>('speed').value);
export const layout=()=>$<HTMLSelectElement>('layout').value;
export function on(id:string,fn:()=>void|Promise<void>){
 $(id).addEventListener('click',()=>{Promise.resolve(fn()).catch(e=>notifyError(e.message))})
}

let sessionExpired=()=>{};
/** Runs before the page reloads to the login because the sign-in expired. */
export function onSessionExpired(stop:()=>void){sessionExpired=stop}
// Every request carries the session's CSRF token; an expired sign-in reloads to the login.
export function api<T>(url:string,options:RequestInit={}):Promise<T>{
 return requestJSON<T>(url,options,{csrf:app.session?.csrf,onUnauthorized:()=>{sessionExpired();location.reload()}});
}
