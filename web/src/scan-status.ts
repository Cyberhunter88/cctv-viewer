import type {Scan} from './types';
const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;

/** The indexing state as a full sentence and as a short form for narrow screens. */
export function scanStatusText(scan:Pick<Scan,'running'|'state'|'completed'|'total'|'indexed'>):[long:string,short:string]{
 if(scan.running){
  const progress=`${scan.completed||0}/${scan.total||0} Kameras`;
  return [`Indexierung · ${progress} · ${scan.indexed} neue/geänderte Videos`,progress];
 }
 if(scan.state==='partial')return ['Indexierung teilweise abgeschlossen','Teilweise indexiert'];
 if(scan.state==='cancelled')return ['Indexierung abgebrochen','Abgebrochen'];
 if(scan.state==='failed')return ['Indexierung fehlgeschlagen','Fehlgeschlagen'];
 return ['Index bereit','Index bereit'];
}

/** Shows the indexing state on the recordings page and in its details. */
export function renderScanStatus(scan:Scan,cameraName:(id:string)=>string|undefined){
 const labels:Record<string,string>={queued:'Wartet',running:'Wird geprüft',complete:'Abgeschlossen',partial:'Teilweise abgeschlossen',failed:'Fehlgeschlagen',cancelled:'Abgebrochen'};
 const [long,short]=scanStatusText(scan);
 $('scan-status').textContent=long;
 // Phones show the short form beside the heading and the full sentence in the details.
 $('scan-status-short').textContent=short;
 $('scan-summary').textContent=long;
 $('index-dot').classList.toggle('busy',scan.running);
 for(const id of ['rescan','scan-all','scan-all-quick','rebuild-index'])$<HTMLButtonElement>(id).disabled=scan.running;
 const root=$('scan-cameras'),lines=(scan.cameras||[]).map(c=>`${c.name}: ${labels[c.state]||c.state} · ${c.inspected} geprüft · ${c.added} neu · ${c.changed} geändert · ${c.skipped} übersprungen`);
 // Rebuilding unchanged rows on every poll would reset the reading position of assistive technology.
 if(root.dataset.lines!==lines.join('\n')){root.dataset.lines=lines.join('\n');root.replaceChildren(...lines.map(line=>{const row=document.createElement('div');row.className='scan-camera-status';row.textContent=line;return row}))}
 $('scan-queue').textContent=`${scan.queue?.length||0} Aufträge warten${scan.queue?.length?' · '+scan.queue.map(q=>`${cameraName(q.camera)||'Alle Kameras'} (${q.date})`).join(', '):''}`;
 $('warnings').hidden=!scan.warnings?.length;
 $('warnings').textContent=(scan.warnings||[]).join('\n');
}
