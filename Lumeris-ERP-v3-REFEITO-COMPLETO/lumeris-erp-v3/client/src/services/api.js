import {io} from 'socket.io-client';
export const API=import.meta.env.VITE_API_URL||'http://localhost:4000';
export function token(){return localStorage.getItem('lumeris_token')||''}
export async function request(path,options={}){const headers={...(options.body instanceof FormData?{}:{'Content-Type':'application/json'}),...(options.headers||{})};if(token())headers.Authorization='Bearer '+token();const r=await fetch(API+path,{...options,headers});if(r.status===204)return null;const text=await r.text();let data;try{data=JSON.parse(text)}catch{data={error:text||`Erro HTTP ${r.status}`}}if(!r.ok)throw new Error(data.error||`Erro HTTP ${r.status}`);return data}
export const dataApi={list:r=>request('/api/data/'+r),create:(r,d)=>request('/api/data/'+r,{method:'POST',body:JSON.stringify(d)}),update:(r,id,d)=>request(`/api/data/${r}/${id}`,{method:'PUT',body:JSON.stringify(d)}),remove:(r,id)=>request(`/api/data/${r}/${id}`,{method:'DELETE'})};
export function socket(){return io(API,{auth:{token:token()},transports:['websocket','polling']})}
