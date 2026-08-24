export const money=(v:unknown)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(v||0));
export const formatValue=(v:unknown)=>{
 if(v===null||v===undefined||v==='') return '—';
 if(typeof v==='boolean') return v?'Sim':'Não';
 if(typeof v==='object') return JSON.stringify(v);
 const s=String(v); if(/^\d{4}-\d{2}-\d{2}/.test(s)) return new Date(s).toLocaleString('pt-BR'); return s;
};
