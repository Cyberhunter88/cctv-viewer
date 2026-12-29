type Page={element:HTMLElement;title:string;admin?:boolean;enter?:()=>void|Promise<void>;leave?:(next:string)=>boolean;back?:()=>void};
const pages=new Map<string,Page>();
// Scroll position per history entry. Kept here because Safari allows only 100 history calls in
// 10 seconds and then refuses the page change itself; one call per change has to be enough.
const scrollPositions=new Map<number,number>();
let current='',lastSettings='settings/playback',historyIndex=0,isAdmin=()=>false,onLeaveRecordings=()=>{};
// Pages that moved into another one; bookmarks and old links still lead somewhere useful.
const moved:Record<string,string>={'settings/appearance':'settings/playback'};
export const currentPage=()=>current;
// Personal settings and administration share one entry. Where the list fits beside the pages it
// is always visible; narrower screens open it as a page of its own.
const listBeside=matchMedia('(min-width:901px)');
export const isSettingsPage=(path:string)=>path==='settings'||path.startsWith('settings/')||path.startsWith('admin/');
const lastSettingsPage=()=>pages.get(lastSettings)?.admin&&!isAdmin()?'settings/playback':lastSettings;
const settingsEntry=()=>listBeside.matches?lastSettingsPage():'settings';
/** The page one level up, for back buttons and Escape. */
function parentPage(path:string){
 if(path.startsWith('admin/cameras/'))return 'admin/cameras';
 return isSettingsPage(path)&&path!=='settings'&&!listBeside.matches?'settings':'recordings'
}
export function goBack(){const back=pages.get(current)?.back;if(back)back();else navigate(parentPage(current))}
export function registerPage(path:string,page:Page){pages.set(path,page);page.element.hidden=true}
export function navigate(path:string,state:object={}){switchPage(path,false,state)}
function switchPage(path:string,fromHistory:boolean,state:object={}){
 if(path==='settings')path=settingsEntry();
 path=moved[path]??path;
 if(!pages.has(path)||pages.get(path)!.admin&&!isAdmin())path='recordings';
 if(path===current){if(fromHistory&&location.hash!=='#'+path)history.replaceState({...history.state,cctvPageIndex:historyIndex},'','#'+path);return;}
 const previous=pages.get(current),next=pages.get(path)!;
 const targetIndex=typeof history.state?.cctvPageIndex==='number'?history.state.cctvPageIndex:historyIndex+1;
 if(previous?.leave&&!previous.leave(path)){
  if(fromHistory){const delta=historyIndex-targetIndex;if(delta)history.go(delta);else history.replaceState({...history.state,cctvPageIndex:historyIndex},'','#'+current)}return;
 }
 // Going back returns to the same place, for example to the opened search result.
 if(!fromHistory&&current)scrollPositions.set(historyIndex,scrollY);
 if(current==='recordings')onLeaveRecordings();
 for(const page of pages.values())page.element.hidden=page.element!==next.element;
 const initial=!current;
 current=path;
 if(!fromHistory){
  historyIndex++;
  scrollPositions.delete(historyIndex);
  history.pushState({...state,cctvPageIndex:historyIndex},'','#'+path)
 }else{
  historyIndex=initial?(typeof history.state?.cctvPageIndex==='number'?history.state.cctvPageIndex:0):targetIndex;
  history.replaceState({...history.state,cctvPageIndex:historyIndex},'','#'+path)
 }
 document.title='CCTV Viewer · '+next.title;
 for(const link of document.querySelectorAll<HTMLAnchorElement>('[data-page]')){
  const active=link.dataset.page===path||link.dataset.page==='admin/cameras'&&path.startsWith('admin/cameras/');link.classList.toggle('active',active);
  if(active)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
  if(active){const group=link.closest('details');if(group)group.open=true}
 }
 const settings=isSettingsPage(path);
 if(settings&&path!=='settings')lastSettings=path.startsWith('admin/cameras/')?'admin/cameras':path;
 document.documentElement.classList.toggle('settings-open',settings);
 document.documentElement.classList.toggle('settings-home',path==='settings');
 const settingsNav=document.getElementById('settings-nav');
 if(settingsNav)settingsNav.hidden=!settings;
 for(const link of document.querySelectorAll<HTMLAnchorElement>('[data-section="settings"]')){
  link.classList.toggle('active',settings);
  if(settings)link.setAttribute('aria-current','true');else link.removeAttribute('aria-current');
  link.href='#'+settingsEntry()
 }
 document.querySelector('#settings-nav [aria-current=page]')?.scrollIntoView({block:'nearest',inline:'center'});
 document.dispatchEvent(new CustomEvent('pagechange',{detail:path}));
 void Promise.resolve(next.enter?.()).catch(e=>{document.dispatchEvent(new CustomEvent('pageerror',{detail:(e as Error).message}))});
 if(!initial){const heading=next.element.querySelector<HTMLElement>('h1,h2,h3');if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true})}}
 window.scrollTo(0,fromHistory&&scrollPositions.get(historyIndex)||0);
}
export function startNavigation(admin:()=>boolean,pause:()=>void){
 registerPage('settings',{element:document.getElementById('settings-page')!,title:'Einstellungen'});
 isAdmin=admin;
 onLeaveRecordings=pause;
 for(const node of document.querySelectorAll<HTMLElement>('[data-admin]'))node.hidden=!isAdmin();
 document.addEventListener('click',event=>{
  const link=(event.target as Element).closest<HTMLAnchorElement>('a[data-page],a[data-section]');
  if(!link||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||event.button!==0)return;
  event.preventDefault();
  navigate(link.dataset.page??settingsEntry())
 });
 window.addEventListener('hashchange',()=>switchPage(location.hash.slice(1)||'recordings',true));
 // The list needs no page of its own once it stands beside the pages.
 listBeside.addEventListener('change',()=>{if(current==='settings')switchPage('settings',true)});
 window.addEventListener('beforeunload',event=>{if(document.querySelector('[data-dirty="true"]')){event.preventDefault();event.returnValue=''}});
 switchPage(location.hash.slice(1)||'recordings',true);
}
export function formGuard(form:HTMLFormElement){
 const fields=()=>Array.from(form.elements).filter((e):e is HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement=>e instanceof HTMLInputElement||e instanceof HTMLSelectElement||e instanceof HTMLTextAreaElement);
 const value=(e:HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement)=>e instanceof HTMLInputElement&&(e.type==='checkbox'||e.type==='radio')?e.checked:e.value;
 let baseline:ReturnType<typeof value>[]=[];
 const dirty=()=>fields().some((e,i)=>value(e)!==baseline[i]);
 const update=()=>form.dataset.dirty=String(dirty());
 form.addEventListener('input',update);
 form.addEventListener('change',update);
 return {clean(){
  baseline=fields().map(value);
  update()
 },leave(){
  if(!dirty())return true;
  if(!confirm('Ungespeicherte Änderungen verwerfen?'))return false;
  fields().forEach((e,i)=>{
   if(e instanceof HTMLInputElement&&(e.type==='checkbox'||e.type==='radio'))e.checked=!!baseline[i];else e.value=String(baseline[i]??'')
  });
  update();
  return true
 }};
}
