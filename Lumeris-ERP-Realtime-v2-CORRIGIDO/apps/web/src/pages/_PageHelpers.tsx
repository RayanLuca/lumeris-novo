import { ReactNode } from 'react';

export function ActionPanel({title,description,children}:{title:string;description?:string;children:ReactNode}){
  return <section className="panel" style={{marginBottom:16}}>
    <div style={{padding:'18px 20px',borderBottom:'1px solid var(--border, #e5e7eb)'}}>
      <h3 style={{margin:0}}>{title}</h3>{description&&<p className="muted" style={{margin:'6px 0 0'}}>{description}</p>}
    </div>
    <div style={{padding:20}}>{children}</div>
  </section>
}
export function InlineFields({children}:{children:ReactNode}){return <div className="form-grid" style={{alignItems:'end'}}>{children}</div>}
export function Msg({text,type='ok'}:{text:string;type?:'ok'|'error'}){return text?<div className={`alert ${type==='error'?'error':''}`} style={{marginTop:12}}>{text}</div>:null}
export const nice=(v:any)=>String(v??'—').replaceAll('_',' ');
