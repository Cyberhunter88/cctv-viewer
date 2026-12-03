import type {Scan} from './types';
const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;

/** Shows the indexing state on the recordings page and in its details. */
export function renderScanStatus(scan:Scan,cameraName:(id:string)=>string|undefined){
 const labels:Record<string,string>={queued:'Wartet',running:'Wird geprüft',complete:'Abgeschlossen',partial:'Teilweise abgeschlossen',failed:'Fehlgeschlagen',cancelled:'Abgebrochen'};
 $('scan-status').textContent=scan.running?`Indexierung · ${scan.completed||0}/${scan.total||0} Kameras · ${scan.indexed} neue/geänderte Videos`:(scan.state==='partial'?'Indexierung teilweise abgeschlossen':scan.state==='cancelled'?'Indexierung abgebrochen':scan.state==='failed'?'Indexierung fehlgeschlagen':'Index bereit');
 $('index-dot').classList.toggle('busy',scan.running);
 for(const id of ['rescan','scan-all','scan-all-quick','rebuild-index'])$<HTMLButtonElement>(id).disabled=scan.running;
 const root=$('scan-cameras'),lines=(scan.cameras||[]).map(c=>`${c.name}: ${labels[c.state]||c.state} · ${c.inspected} geprüft · ${c.added} neu · ${c.changed} geändert · ${c.skipped} übersprungen`);
 // Rebuilding unchanged rows on every poll would reset the reading position of assistive technology.
 if(root.dataset.lines!==lines.join('\n')){root.dataset.lines=lines.join('\n');root.replaceChildren(...lines.map(line=>{const row=document.createElement('div');row.className='scan-camera-status';row.textContent=line;return row}))}
 $('scan-queue').textContent=`${scan.queue?.length||0} Aufträge warten${scan.queue?.length?' · '+scan.queue.map(q=>`${cameraName(q.camera)||'Alle Kameras'} (${q.date})`).join(', '):''}`;
 $('warnings').hidden=!scan.warnings?.length;
 $('warnings').textContent=(scan.warnings||[]).join('\n');
}
