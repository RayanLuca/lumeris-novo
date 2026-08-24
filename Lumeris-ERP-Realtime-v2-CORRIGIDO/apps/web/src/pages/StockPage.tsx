import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Boxes, PackageCheck } from 'lucide-react';
import { api } from '../api';
import { money } from '../lib/format';
import PageHeader from '../components/PageHeader';
import ResourcePage from '../components/ResourcePage';
import { configs } from '../config/resources';
export default function StockPage(){const {data=[]}=useQuery({queryKey:['stock-balances'],queryFn:()=>api('/api/stock/balances')});const critical=data.filter((x:any)=>Number(x.stock)<=Number(x.min_stock));const value=data.reduce((s:number,x:any)=>s+Number(x.stock||0)*Number(x.average_cost||0),0);return <><PageHeader title="Estoque" description="Saldo calculado pelo histórico de movimentações, sem edição direta do estoque."/><div className="mini-kpis"><div><Boxes/><span>Itens cadastrados</span><b>{data.length}</b></div><div><AlertTriangle/><span>Estoque crítico</span><b>{critical.length}</b></div><div><PackageCheck/><span>Valor estimado</span><b>{money(value)}</b></div></div><ResourcePage config={configs.stockItems}/></>}
