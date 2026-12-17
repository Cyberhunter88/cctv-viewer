// The start page can come from the cache while the server is unreachable; its modules then fail
// to load and the page stays on its error message. An app around it sees a loaded page and does
// not reconnect, so the error page tries again on its own.

/** Waiting time before the given attempt: 3 s, 5 s, 10 s, then every 30 s. */
export function retryDelay(attempt:number):number{
 return [3000,5000,10000][attempt]??30000;
}
/** Short status text for a delay, e.g. "Neuer Versuch automatisch in 5 Sekunden." */
export function retryText(delay:number):string{
 return `Neuer Versuch automatisch in ${Math.round(delay/1000)} Sekunden.`;
}

interface Options{
 /** Asks the server cheaply whether it answers again. */
 check:()=>Promise<boolean>;
 reload:()=>void;
 status:(text:string)=>void;
 hidden:()=>boolean;
 /** Attempts made before the last reload, so a page that fails again does not restart at 3 s. */
 attempts:{read:()=>number;write:(value:number)=>void};
 setTimer?:(run:()=>void,delay:number)=>unknown;
 clearTimer?:(timer:unknown)=>void;
}

export function createBootRetry(o:Options){
 const setTimer=o.setTimer??((run,delay)=>setTimeout(run,delay));
 const clearTimer=o.clearTimer??(timer=>clearTimeout(timer as ReturnType<typeof setTimeout>));
 let timer:unknown,active=false,checking=false,lastText='';
 const say=(text:string)=>{if(text!==lastText){lastText=text;o.status(text)}};
 function schedule(){
  clearTimer(timer);timer=undefined;
  if(!active)return;
  // In the background nothing is tried; the return to the foreground starts the next attempt.
  if(o.hidden()){say('Neuer Versuch, sobald die Seite wieder sichtbar ist.');return}
  const delay=retryDelay(o.attempts.read());
  say(retryText(delay));
  timer=setTimer(()=>void attempt(),delay);
 }
 async function attempt(){
  if(!active||checking||o.hidden()){if(active&&!checking)schedule();return}
  clearTimer(timer);timer=undefined;checking=true;
  say('Verbindung wird geprüft …');
  let answers=false;
  try{answers=await o.check()}catch{answers=false}
  checking=false;
  if(!active)return;
  o.attempts.write(o.attempts.read()+1);
  if(answers){say('Server erreichbar, die Seite wird neu geladen …');o.reload();return}
  schedule();
 }
 return{
  start(){if(active)return;active=true;schedule()},
  stop(){active=false;clearTimer(timer);timer=undefined;lastText='';o.status('')},
  /** online, or back in the foreground: try at once instead of waiting. */
  now(){if(active)void attempt()},
  succeeded(){o.attempts.write(0)},
  get active(){return active},
 };
}
