/**
 * Loads preview images once they come near the visible part, two at a time. The server renders two
 * previews at once, and more open requests would take the connections the videos need.
 */
export function createPreviewQueue(limit=2){
 const waiting=new Map<HTMLImageElement,string>(),near=new Set<HTMLImageElement>();
 let loading=0;
 const observer=new IntersectionObserver(entries=>{
  for(const entry of entries){
   const image=entry.target as HTMLImageElement;
   if(entry.isIntersecting&&waiting.has(image))near.add(image);else near.delete(image)
  }
  next()
 },{rootMargin:'200px 0px'});
 function next(){
  for(const image of near){
   if(loading>=limit)return;
   const url=waiting.get(image)!;
   remove(image);loading++;
   const done=()=>{loading--;next()};
   image.onload=done;image.onerror=()=>{image.hidden=true;done()};
   image.src=url
  }
 }
 function remove(image:HTMLImageElement){waiting.delete(image);near.delete(image);observer.unobserve(image)}
 return {add(image:HTMLImageElement,url:string){waiting.set(image,url);observer.observe(image)},remove}
}
