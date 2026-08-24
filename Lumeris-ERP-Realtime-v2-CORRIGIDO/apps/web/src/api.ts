const API=import.meta.env.VITE_API_URL||'http://localhost:3001';
export const token=()=>localStorage.getItem('lumeris_token');
export async function api(path:string,init:RequestInit={}){const r=await fetch(API+path,{...init,headers:{'Content-Type':'application/json',...(token()?{Authorization:`Bearer ${token()}`} :{}),...(init.headers||{})}});const data=await r.json().catch(()=>({}));if(!r.ok)throw new Error(data.error||'Falha na operação');return data}
export {API};
