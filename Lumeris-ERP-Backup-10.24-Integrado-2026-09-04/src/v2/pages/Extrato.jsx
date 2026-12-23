// Extrato de movimentações (modelo Conta Azul): unificado de todas as contas, gerado conforme as conciliações.
import { useCallback, useEffect, useState } from 'react'
import { api, brl, dateBR, money, useApp } from '../lib'
import { Badge, Empty, Field, Icon } from '../components/ui'
import { baixarCSV, deslocar, hojeISO, intervalo, num2, rotuloPeriodo, TOM_SIT } from './bancoUtil'

export default function Extrato() {
  const { refreshKey, visao } = useApp()
  const [modo, setModo] = useState('mes')
  const [ref, setRef] = useState(hojeISO())
  const [de, setDe] = useState('')
  const [ate, setAte] = useState('')
  const [q, setQ] = useState('')
  const [conta, setConta] = useState('')
  const [sit, setSit] = useState('todas')
  const [mais, setMais] = useState(false)
  const [cat, setCat] = useState('')
  const [cc, setCc] = useState('')
  const [semExtrato, setSemExtrato] = useState(true)
  const [opc, setOpc] = useState(null)
  const [filtroCard, setFiltroCard] = useState('')
  const [d, setD] = useState(null)
  const [erro, setErro] = useState('')
  const [ini, fim] = intervalo(modo, ref, de, ate)

  useEffect(() => { api('banco/opcoes').then(setOpc).catch(() => {}) }, [])
  const load = useCallback(() => {
    const qs = new URLSearchParams({ q, situacao: sit, categoria: cat, centro_custos: cc, sem_extrato: semExtrato ? '1' : '0' })
    if (ini) qs.set('de', ini)
    if (fim) qs.set('ate', fim)
    if (conta) qs.set('conta_id', conta)
    if (visao !== 'TOTAL') qs.set('empresa', visao)
    api(`banco/extrato?${qs}`).then((r) => { setD(r); setErro('') }).catch((e) => setErro(e.message))
  }, [q, sit, cat, cc, semExtrato, ini, fim, conta, visao])
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t) }, [load, refreshKey]) // eslint-disable-line

  const C = d ? d.cards : null
  const rotulo = rotuloPeriodo(modo, ref, ini, fim)
  function exportar() {
    baixarCSV('extrato_de_movimentacoes.csv', ['Data', 'Resumo', 'Cliente/Fornecedor', 'Categoria', 'Centro de custo', 'Conta', 'Situação', 'Valor', 'Saldo'],
      linhas.map((l) => [dateBR(l.data), l.resumo, l.cliente, l.categoria, l.centro_custos, l.conta, l.situacao, num2(l.valor), num2(l.saldo)]))
  }
  // [rótulo, valor, cor, filtro]: clicar no cartão mostra só esses lançamentos (mesma regra da soma do cartão)
  const cards = C ? [
    ['Receitas em aberto', C.receitas_aberto, 'info', 'rec_aberto'], ['Receitas realizadas', C.receitas_realizadas, 'ok', 'rec_real'],
    ['Despesas em aberto', C.despesas_aberto, 'warn', 'desp_aberto'], ['Despesas realizadas', C.despesas_realizadas, 'bad', 'desp_real'], ['Total do período', C.total_periodo, '', 'realizado'],
  ] : []
  const aberto = (l) => l.situacao === 'Em aberto' || l.situacao === 'Vencido'
  const realizado = (l) => l.situacao === 'Recebido' || l.situacao === 'Pago'
  const REGRA = {
    rec_aberto: (l) => aberto(l) && l.tipo === 'receita', rec_real: (l) => realizado(l) && l.tipo === 'receita',
    desp_aberto: (l) => aberto(l) && l.tipo !== 'receita', desp_real: (l) => realizado(l) && l.tipo !== 'receita', realizado,
  }
  const linhas = d ? (filtroCard ? d.linhas.filter(REGRA[filtroCard]) : d.linhas) : []
  const somaFiltro = linhas.reduce((s, l) => s + (Number(l.valor) || 0), 0)
  const nomeFiltro = filtroCard && cards.find((c) => c[3] === filtroCard)?.[0]

  return (
    <>
      {visao === 'SEM' && <div className="note info noprint" style={{ marginBottom: 10 }}>Mostrando só lançamentos <b>sem empresa definida</b> (e as linhas do banco conciliadas com eles). O saldo das contas não se aplica a este filtro.</div>}
      <div className="barra noprint">
        <p className="hint" style={{ margin: 0, flex: 1 }}>Extrato unificado: cada linha do banco entra aqui com o lançamento a que foi conciliada. Linhas sem conciliação aparecem como “Não conciliado”.</p>
        <button className="btn" onClick={exportar} disabled={!d}><Icon n="down" /> Exportar</button>
        <button className="btn" onClick={() => window.print()}><Icon n="print" /> Imprimir</button>
      </div>
      <div className="card filtros noprint">
        <div className="row" style={{ gap: 8 }}>
          <select value={conta} onChange={(e) => setConta(e.target.value)} aria-label="Conta financeira">
            <option value="">Todas as contas</option>{(opc?.contas || []).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
          <select value={modo} onChange={(e) => setModo(e.target.value)} aria-label="Período">
            <option value="mes">Mês</option><option value="semana">Semana</option><option value="dia">Dia</option><option value="ano">Ano</option><option value="intervalo">Intervalo</option><option value="todos">Todo o histórico</option>
          </select>
          {modo !== 'todos' && modo !== 'intervalo' && <>
            <button className="btn sm" onClick={() => setRef(deslocar(modo, ref, -1))} aria-label="Anterior">‹</button>
            {rotulo ? <strong style={{ minWidth: 130, textAlign: 'center' }}>{rotulo}</strong> : <input type="date" value={ref} onChange={(e) => e.target.value && setRef(e.target.value)} />}
            <button className="btn sm" onClick={() => setRef(deslocar(modo, ref, 1))} aria-label="Próximo">›</button>
          </>}
          {modo === 'intervalo' && <><input type="date" value={de} onChange={(e) => setDe(e.target.value)} /> até <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} /></>}
          <input className="busca" placeholder="Pesquisar por descrição, cliente, ID L001, valor…" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className={'btn' + (mais ? ' on' : '')} onClick={() => setMais(!mais)}>Mais filtros {(sit !== 'todas' || cat || cc || !semExtrato) ? '•' : ''}</button>
        </div>
        {mais && (
          <div className="fields" style={{ marginTop: 10 }}>
            <Field label="Situação"><select value={sit} onChange={(e) => setSit(e.target.value)}>
              <option value="todas">Todas</option><option value="recebido">Recebido</option><option value="pago">Pago</option><option value="transferido">Transferido</option><option value="deposito">Depósitos / retiradas</option><option value="aberto">Em aberto / vencido</option><option value="nao_conciliado">Não conciliado</option>
            </select></Field>
            <Field label="Categoria"><select value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Todas</option>{(opc?.categorias || []).map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Centro de custo"><select value={cc} onChange={(e) => setCc(e.target.value)}><option value="">Todos</option>{(opc?.centros_custo || []).map((c) => <option key={c}>{c}</option>)}</select></Field>
            <div className="field"><label>&nbsp;</label><label className="row" style={{ gap: 6 }}><input type="checkbox" checked={semExtrato} onChange={(e) => setSemExtrato(e.target.checked)} /> Incluir baixas sem extrato</label></div>
          </div>)}
      </div>
      {erro && <div className="err">{erro}</div>}
      {C && (
        <div className="grid g5 cartoes" style={{ marginTop: 12 }}>
          {cards.map(([l, v, tom, f]) => (
            <button type="button" key={l} className={'card kpi cartao clicavel ' + tom + (filtroCard === f ? ' on' : '')} aria-pressed={filtroCard === f}
              title={filtroCard === f ? 'Clique de novo para mostrar tudo' : `Mostrar só: ${l.toLowerCase()}`} onClick={() => setFiltroCard(filtroCard === f ? '' : f)}>
              <div className="lab">{l}</div><div className={'val' + (v < 0 ? ' neg' : '')}>{brl(v)}</div></button>))}
        </div>)}
      {filtroCard && d && (
        <div className="note info noprint" style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 10 }}>
          <span>Mostrando só <b>{nomeFiltro === 'Total do período' ? 'os lançamentos realizados (recebidos e pagos)' : nomeFiltro.toLowerCase()}</b>: {linhas.length} lançamento(s), {brl(filtroCard === 'realizado' ? somaFiltro : Math.abs(somaFiltro))}.</span>
          <span className="spacer" /><button className="btn sm" onClick={() => setFiltroCard('')}>Mostrar tudo</button>
        </div>)}
      <div className="card" style={{ marginTop: 12, padding: 0 }}>
        {!d ? <p style={{ padding: 16 }}>Carregando…</p> : (
          <div className="tablewrap big" style={{ border: 0 }}><table className="t">
            <thead><tr><th>Data</th><th>Resumo do lançamento</th><th>Conta</th><th>Situação</th><th className="num">Valor (R$)</th><th className="num">Saldo (R$)</th></tr></thead>
            <tbody>
              <tr className="strong"><td /><td>Saldo inicial</td><td /><td /><td /><td className="num">{money(d.saldo_inicial)}</td></tr>
              {linhas.length === 0 && <tr><td colSpan={6}><Empty title="Nada neste filtro">{filtroCard ? 'Nenhum lançamento neste cartão no período.' : 'Ajuste o período, a conta ou a pesquisa.'}</Empty></td></tr>}
              {linhas.map((l, k) => (
                <tr key={k} className={l.situacao === 'Em aberto' || l.situacao === 'Vencido' ? 'aberto' : ''}>
                  <td>{dateBR(l.data)}</td>
                  <td className="resumo"><div><strong>{l.resumo}</strong></div>
                    <div className="sub">{l.cliente ? <span>{l.cliente}</span> : null}{l.categoria ? <span className="chip">{l.categoria}</span> : null}{l.centro_custos ? <span className="chip cc">{l.centro_custos}</span> : null}
                      {l.banco_desc && l.banco_desc !== l.resumo ? <span className="org">{l.banco_desc}</span> : null}{l.sem_extrato ? <span className="chip">baixa sem extrato</span> : null}</div></td>
                  <td>{l.conta || '–'}</td>
                  <td><Badge tone={TOM_SIT[l.situacao]}>{l.situacao}</Badge></td>
                  <td className={'num ' + (l.valor < 0 ? 'neg' : '')}>{money(l.valor)}</td>
                  <td className="num">{l.saldo !== undefined && l.saldo !== null ? money(l.saldo) : ''}</td>
                </tr>))}
              <tr className="strong"><td /><td>Saldo final</td><td /><td /><td /><td className="num">{money(d.saldo_final)}</td></tr>
            </tbody>
          </table></div>)}
      </div>
    </>
  )
}
