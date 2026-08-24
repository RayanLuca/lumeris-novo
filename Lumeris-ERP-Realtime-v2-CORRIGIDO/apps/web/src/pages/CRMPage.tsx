import { useState } from 'react';
import { useMutation,useQuery,useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import ResourcePage from '../components/ResourcePage';
import { configs } from '../config/resources';
import { ActionPanel,InlineFields,Msg,nice } from './_PageHelpers';

export default function CRMPage(){
 const qc=useQueryClient(); const [id,setId]=useState(''); const [create,setCreate]=useState<'sale'|'project'>('sale'); const [msg,setMsg]=useState(''); const [err,setErr]=useState('');
 const {data=[]}=useQuery({queryKey:['resource','opportunities','workflow'],queryFn:()=>api('/api/resources/opportunities?limit=500')});
 const open=data.filter((x:any)=>x.status==='aberta');
 const win=useMutation({mutationFn:()=>api(`/api/workflows/opportunity/${id}/win`,{method:'POST',body:JSON.stringify({create})}),onSuccess:(r:any)=>{setMsg(`${create==='project'?'Projeto':'Venda'} criado(a) com sucesso: ${r.name||r.number||r.id}`);setErr('');setId('');qc.invalidateQueries();},onError:(e:any)=>{setErr(e.message);setMsg('')}});
 return <>
  <ActionPanel title="Fechamento de oportunidade" description="Conclua a oportunidade e crie a venda ou o projeto em uma única operação transacional.">
   <InlineFields><label><span>Oportunidade aberta</span><select value={id} onChange={e=>setId(e.target.value)}><option value="">Selecione</option>{open.map((o:any)=><option key={o.id} value={o.id}>{o.title} • {o.owner||'sem responsável'} • {nice(o.stage)}</option>)}</select></label><label><span>Ao ganhar, criar</span><select value={create} onChange={e=>setCreate(e.target.value as any)}><option value="sale">Venda</option><option value="project">Projeto</option></select></label><button className="btn primary" disabled={!id||win.isPending} onClick={()=>win.mutate()}>{win.isPending?'Processando...':'Marcar como ganha'}</button></InlineFields>
   <Msg text={err} type="error"/><Msg text={msg}/>
  </ActionPanel>
  <ResourcePage config={configs.opportunities}/>
 </>
}
