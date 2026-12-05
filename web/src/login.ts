const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;

/** Local sign-in, including the second step for accounts with a confirmation code. */
export function initLogin(){
 const form=$<HTMLFormElement>('login-form');
 form.addEventListener('submit',async e=>{
  e.preventDefault();
  const button=form.querySelector('button')!;
  button.disabled=true;
  try{
   const data=new FormData(form);
   const res=await fetch('/auth/local',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(data))});
   const body=await res.json();
   if(!res.ok){
    if(body.totpRequired){
     const code=form.querySelector<HTMLInputElement>('[name=code]')!,first=$('login-code').hidden;
     $('login-code').hidden=false;
     code.disabled=false;
     code.required=true;
     code.value='';
     button.disabled=false;
     code.focus();
     if(first){
      $('login-error').textContent='';
      return
     }
    }
    throw new Error(body.error)
   }
   location.reload()
  }catch(e){
   $('login-error').textContent=(e as Error).message
  }finally{
   button.disabled=false
  }
 });
 return form;
}
