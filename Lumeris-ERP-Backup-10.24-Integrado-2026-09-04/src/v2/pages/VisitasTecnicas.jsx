// Instalação › Visitas técnicas (30/12/2026): os pedidos que chegam da coluna Visita técnica do CRM.
import { useEffect, useMemo, useState } from 'react'
import { api, dateBR } from '../lib'
import { Tabs, useToast } from '../components/ui'
import { quandoVisita, TratarVisita } from '../components/VisitaTecnica'
import { filtraBusca } from '../lib/busca'

export default function VisitasTecnicas() {
  const [d, setD] = useState(null), [erro, setErro] = useState(''), [aba, setAba] = useState('abertas'), [busca, setBusca] = useState(''), [aberta, setAberta] = useState(null)
  const [toast, setToast] = useToast()
  const carregar = () => api('visitas').then((r) => { setD(r); setErro('') }).catch((e) => setErro(e.message))
  useEffect(() => { carregar(); window.addEventListener('visitas-mudou', carregar); return () => window.removeEventListener('visitas-mudou', carregar) }, [])
  const lista = useMemo(() => filtraBusca(d?.[aba] || [], busca, (v) => [v.cliente_nome, v.cidade, v.endereco, v.vendedor, v.pedido_por, v.equipe, v.numero, v.pedido]), [d, aba, busca])
  if (!d) return <div className="card">{erro || 'Carregando…'}</div>
  const feitas = aba === 'concluidas'
  return <div>
    {toast}
    <div className="card">
      <div className="toolbar vis-topo">
        <Tabs tabs={[['abertas', `Para tratar (${d.abertas.length})`], ['concluidas', `Concluídas (${d.concluidas.length})`]]} value={aba} onChange={setAba} />
        <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Procurar cliente, cidade, vendedor ou equipe" aria-label="Procurar visita" />
      </div>
      {erro && <div className="err">{erro}</div>}
      <div className="tablewrap"><table className="t vis-tabela"><thead><tr><th>Cliente</th><th>O que precisa ser visto</th><th>Cidade</th><th>Vendedor</th><th>Pedido em</th><th>{feitas ? 'Concluída' : 'Situação'}</th><th /></tr></thead><tbody>
        {lista.map((v) => <tr key={v.id} className="click" onClick={() => setAberta(v.id)}>
          <td><b>{v.cliente_nome}</b></td><td className="vis-texto">{v.pedido}</td><td>{v.cidade || '–'}</td><td>{v.vendedor || v.pedido_por || '–'}</td><td>{dateBR(String(v.pedido_em).slice(0, 10))}</td>
          <td>{feitas ? `${dateBR(String(v.concluida_em).slice(0, 10))}, por ${v.concluida_por}` : v.situacao === 'MARCADA' ? `Marcada para ${quandoVisita(v)}, ${v.equipe}` : <span className="vis-nova">Nova, sem data</span>}</td>
          <td><button className={'btn sm' + (feitas ? '' : ' pri')} onClick={(e) => { e.stopPropagation(); setAberta(v.id) }}>{feitas ? 'Ver' : 'Tratar'}</button></td></tr>)}
        {lista.length === 0 && <tr><td colSpan={7} className="muted">{busca ? 'Nenhuma visita encontrada.' : feitas ? 'Nenhuma visita concluída ainda.' : 'Nenhuma visita para tratar. Os pedidos chegam da coluna Visita técnica do CRM.'}</td></tr>}
      </tbody></table></div>
    </div>
    {aberta && <TratarVisita id={aberta} onClose={() => { setAberta(null); carregar() }} onSalvo={(m) => { setAberta(null); setToast(m) }} />}
  </div>
}
