// Fluxo de caixa no modelo Conta Azul (diário / mensal, filtros) + aba de projeção de 90 dias.
import { useCallback, useEffect, useState } from 'react'
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from '../lib/minicharts.jsx'
import { api, brl, compact, dateBR, money, useApp, MESES_LONGOS } from '../lib'
import { ChartTip, COLORS, Empty, Field, Icon, Tabs } from '../components/ui'
import { baixarCSV, num2 } from './bancoUtil'
import Fluxo from './Fluxo'

const axis = { fontSize: 12, fill: '#76766d' }
const COR = { rec: '#26774A', pag: '#B3261E', tent: '#7BA6C4', tsai: '#9AA0A6', ient: '#C9A227', isai: '#8A6D00', saldo: '#14130F' }

function Principal() {
  const { refreshKey, visao } = useApp()
  const hoje = new Date()
  const [modo, setModo] = useState('diario')
  const [ano, setAno] = useState(hoje.getFullYear())
  const [mes, setMes] = useState(hoje.getMonth() + 1)
  const [conta, setConta] = useState('')
  const [mais, setMais] = useState(true)
  const [cat, setCat] = useState('')
  const [cc, setCc] = useState('')
  const [prev, setPrev] = useState(true)
  const [semExtrato, setSemExtrato] = useState(true)
  const [opc, setOpc] = useState(null)
  const [d, setD] = useState(null)
  const [erro, setErro] = useState('')

  useEffect(() => { api('banco/opcoes').then(setOpc).catch(() => {}) }, [])
  const load = useCallback(() => {
    const qs = new URLSearchParams({ modo, ano, mes, categoria: cat, centro_custos: cc, previstos: prev ? '1' : '0', sem_extrato: semExtrato ? '1' : '0' })
    if (conta) qs.set('conta_id', conta)
    if (visao !== 'TOTAL') qs.set('empresa', visao)
    api(`banco/fluxo?${qs}`).then((r) => { setD(r); setErro('') }).catch((e) => setErro(e.message))
  }, [modo, ano, mes, cat, cc, prev, semExtrato, conta, visao])
  useEffect(load, [load, refreshKey])

  function mover(n) {
    if (modo === 'mensal') return setAno(ano + n)
    const t = new Date(ano, mes - 1 + n, 1)
    setAno(t.getFullYear()); setMes(t.getMonth() + 1)
  }
  // o formato vem da própria data (AAAA-MM-DD = dia, AAAA-MM = mês), não do botão: ao trocar Diário/Mensal os dados
  // antigos ainda ficam na tela até a resposta chegar, e lê-los no formato errado derrubava a tela inteira (tela branca)
  const ehDia = (p) => String(p).length > 7
  const nomeMes = (p) => MESES_LONGOS[Number(String(p).slice(5, 7)) - 1] || String(p)
  const rot = (p) => (ehDia(p) ? p.slice(8) + '/' + p.slice(5, 7) : nomeMes(p).slice(0, 3) + '/' + p.slice(2, 4))
  const dados = d ? d.linhas.map((l) => ({ ...l, rotulo: rot(l.periodo), pag_neg: -l.pagamentos, tsai_neg: -l.transf_saida, isai_neg: -(l.invest_saida || 0) })) : []
  const T = d ? d.totais : null
  // colunas de transferência e de investimento só quando houve movimento no período (menos colunas vazias)
  const temTransf = !!T && !!(T.transf_entrada || T.transf_saida)
  const temInv = !!T && !!(T.invest_entrada || T.invest_saida)

  function exportar() {
    baixarCSV('fluxo_de_caixa.csv', ['Período', 'Recebimentos', 'Pagamentos', 'Transferências (entrada)', 'Transferências (saída)', 'Resgate de investimento', 'Aplicação em investimento', 'Saldo final'],
      d.linhas.map((l) => [l.periodo, num2(l.recebimentos), num2(l.pagamentos), num2(l.transf_entrada), num2(l.transf_saida), num2(l.invest_entrada || 0), num2(l.invest_saida || 0), num2(l.saldo_final)]))
  }

  return (
    <>
      {visao === 'SEM' && <div className="note info noprint" style={{ marginBottom: 10 }}>Mostrando só lançamentos <b>sem empresa definida</b>. O saldo das contas não se aplica a este filtro.</div>}
      <div className="card filtros noprint">
        <div className="row" style={{ gap: 8 }}>
          <button className="btn sm" onClick={() => mover(-1)} aria-label="Anterior">‹</button>
          <strong style={{ minWidth: 150, textAlign: 'center' }}>{modo === 'mensal' ? ano : `${MESES_LONGOS[mes - 1]} ${ano}`}</strong>
          <button className="btn sm" onClick={() => mover(1)} aria-label="Próximo">›</button>
          <button className="btn sm" onClick={() => { setAno(hoje.getFullYear()); setMes(hoje.getMonth() + 1) }}>Hoje</button>
          <span className="seg" role="group" aria-label="Visualização">
            <button className={modo === 'diario' ? 'on' : ''} onClick={() => setModo('diario')}>Diário</button>
            <button className={modo === 'mensal' ? 'on' : ''} onClick={() => setModo('mensal')}>Mensal</button>
          </span>
          <select value={conta} onChange={(e) => setConta(e.target.value)} aria-label="Filtrar por conta">
            <option value="">Filtrar por conta: todas</option>{(opc?.contas || []).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
          <button className={'btn' + (mais ? ' on' : '')} onClick={() => setMais(!mais)}>Mais filtros {(cat || cc || !prev || semExtrato) ? '•' : ''}</button>
          <span className="spacer" />
          <button className="btn" onClick={exportar} disabled={!d}><Icon n="down" /> Exportar</button>
          <button className="btn" onClick={() => window.print()}><Icon n="print" /> Imprimir</button>
        </div>
        {mais && (
          <div className="fields" style={{ marginTop: 10 }}>
            <Field label="Categoria"><select value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Todas</option>{(opc?.categorias || []).map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Centro de custo"><select value={cc} onChange={(e) => setCc(e.target.value)}><option value="">Todos</option>{(opc?.centros_custo || []).map((c) => <option key={c}>{c}</option>)}</select></Field>
            <div className="field"><label>&nbsp;</label><label className="row" style={{ gap: 6 }}><input type="checkbox" checked={prev} onChange={(e) => setPrev(e.target.checked)} /> Incluir previstos (contas em aberto)</label></div>
            <div className="field"><label>&nbsp;</label><label className="row" style={{ gap: 6 }}><input type="checkbox" checked={semExtrato} onChange={(e) => setSemExtrato(e.target.checked)} /> Incluir baixas sem extrato</label></div>
          </div>)}
      </div>
      {erro && <div className="err">{erro}</div>}
      {!d ? <div className="empty">Carregando…</div> : (
        <>
          {/* 1º/12/2026: visual da Análise Controller — faixa preta de resumo, saldo e movimento em gráficos separados
              (cada um na sua escala: o saldo não achata as barras do dia), tabela com cabeçalho preto e linhas zebradas */}
          {(() => {
            const ent = (T.recebimentos || 0) + (T.transf_entrada || 0) + (T.invest_entrada || 0)
            const sai = (T.pagamentos || 0) + (T.transf_saida || 0) + (T.invest_saida || 0)
            const res = Math.round((T.saldo_final - d.saldo_inicial) * 100) / 100
            return <div className="fx-resumo">
              <div><small>Saldo inicial</small><b>{brl(d.saldo_inicial)}</b></div>
              <div><small>Recebimentos</small><b className="pos">{brl(T.recebimentos)}</b>{T.invest_entrada ? <span>+ {brl(T.invest_entrada)} de resgate</span> : null}</div>
              <div><small>Pagamentos</small><b className="neg">{brl(T.pagamentos)}</b>{T.invest_saida ? <span>+ {brl(T.invest_saida)} aplicados</span> : null}</div>
              <div><small>Resultado do período</small><b className={res < 0 ? 'neg' : 'pos'}>{res >= 0 ? '+' : ''}{brl(res)}</b><span>{brl(ent)} entraram · {brl(sai)} saíram</span></div>
              <div className="fx-final"><small>Saldo final</small><b>{brl(T.saldo_final)}</b></div>
            </div>
          })()}
          <div className="card fx-graf">
            <div className="fx-tit"><h3>Saldo das contas correntes</h3><span className="muted">{modo === 'mensal' ? 'fim de cada mês' : 'fim de cada dia'}</span></div>
            <div style={{ height: 210 }}>
              <ResponsiveContainer>
                <ComposedChart data={dados} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#E6E5DE" vertical={false} />
                  <XAxis dataKey="rotulo" tick={axis} interval={modo === 'diario' ? 1 : 0} />
                  <YAxis tick={axis} tickFormatter={compact} width={74} />
                  <ReferenceLine y={0} stroke="#B3261E" strokeDasharray="4 4" />
                  <Tooltip content={<ChartTip fmt={(v) => brl(v)} />} />
                  <Line type="monotone" dataKey="saldo_final" name="Saldo final" stroke={COR.saldo} strokeWidth={3} dot={{ r: modo === 'mensal' ? 4 : 2.5 }} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className="card fx-graf">
            <div className="fx-tit"><h3>Entradas e saídas</h3>
              <div className="legend">{[[COR.rec, 'Recebimentos'], [COR.pag, 'Pagamentos'], ...(temTransf ? [[COR.tent, 'Transferências (entrada)'], [COR.tsai, 'Transferências (saída)']] : []),
                ...(temInv ? [[COR.ient, 'Resgate de investimento'], [COR.isai, 'Aplicação em investimento']] : [])].map(([c, l]) => <span key={l}><i style={{ background: c }} />{l}</span>)}</div></div>
            <div style={{ height: 280 }}>
              <ResponsiveContainer>
                <ComposedChart data={dados} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#E6E5DE" vertical={false} />
                  <XAxis dataKey="rotulo" tick={axis} interval={modo === 'diario' ? 1 : 0} />
                  <YAxis tick={axis} tickFormatter={compact} width={74} />
                  <ReferenceLine y={0} stroke="#0D0C0A" />
                  <Tooltip content={<ChartTip fmt={(v) => brl(Math.abs(v))} />} />
                  <Bar dataKey="recebimentos" name="Recebimentos" fill={COR.rec} stackId="a" maxBarSize={30} />
                  <Bar dataKey="transf_entrada" name="Transferências (entrada)" fill={COR.tent} stackId="a" maxBarSize={30} />
                  <Bar dataKey="invest_entrada" name="Resgate de investimento" fill={COR.ient} stackId="a" maxBarSize={30} />
                  <Bar dataKey="pag_neg" name="Pagamentos" fill={COR.pag} stackId="b" maxBarSize={30} />
                  <Bar dataKey="tsai_neg" name="Transferências (saída)" fill={COR.tsai} stackId="b" maxBarSize={30} />
                  <Bar dataKey="isai_neg" name="Aplicação em investimento" fill={COR.isai} stackId="b" maxBarSize={30} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className="tablewrap big fx-tab">
            <table>
              <thead><tr><th>{modo === 'mensal' ? 'Mês' : 'Data'}</th><th className="num">Recebimentos</th><th className="num">Pagamentos</th>
                {temTransf && <><th className="num">Transferências (entrada)</th><th className="num">Transferências (saída)</th></>}
                {temInv && <><th className="num">Resgate de investimento</th><th className="num">Aplicação em investimento</th></>}
                <th className="num">Saldo final</th></tr></thead>
              <tbody>
                <tr className="fx-ini"><td>Saldo inicial</td><td /><td />{temTransf && <><td /><td /></>}{temInv && <><td /><td /></>}<td className="num">{money(d.saldo_inicial)}</td></tr>
                {d.linhas.map((l) => {
                  const vazio = !l.recebimentos && !l.pagamentos && !l.transf_entrada && !l.transf_saida && !l.invest_entrada && !l.invest_saida
                  const hojeL = ehDia(l.periodo) ? l.periodo === d.hoje : l.periodo === String(d.hoje).slice(0, 7)
                  return (
                    <tr key={l.periodo} className={(vazio ? 'vazio' : '') + (hojeL ? ' fx-hoje' : '')}>
                      <td>{ehDia(l.periodo) ? dateBR(l.periodo) : `${nomeMes(l.periodo)} ${l.periodo.slice(0, 4)}`}{hojeL ? <span className="fx-selo">hoje</span> : null}</td>
                      <td className="num pos">{l.recebimentos ? money(l.recebimentos) : ''}{l.recebimentos_previstos ? <div className="hint">previsto {money(l.recebimentos_previstos)}</div> : null}</td>
                      <td className="num neg">{l.pagamentos ? money(-l.pagamentos) : ''}{l.pagamentos_previstos ? <div className="hint">previsto {money(l.pagamentos_previstos)}</div> : null}</td>
                      {temTransf && <><td className="num">{l.transf_entrada ? money(l.transf_entrada) : ''}</td><td className="num">{l.transf_saida ? money(-l.transf_saida) : ''}</td></>}
                      {temInv && <><td className="num inv">{l.invest_entrada ? money(l.invest_entrada) : ''}</td><td className="num inv">{l.invest_saida ? money(-l.invest_saida) : ''}</td></>}
                      <td className={'num fx-saldo ' + (l.saldo_final < 0 ? 'neg' : '')}>{money(l.saldo_final)}</td>
                    </tr>)
                })}
              </tbody>
              <tfoot><tr><td>Total do período</td><td className="num">{money(T.recebimentos)}</td><td className="num">{money(-T.pagamentos)}</td>
                {temTransf && <><td className="num">{money(T.transf_entrada)}</td><td className="num">{money(-T.transf_saida)}</td></>}
                {temInv && <><td className="num">{money(T.invest_entrada || 0)}</td><td className="num">{money(-(T.invest_saida || 0))}</td></>}
                <td className="num">{money(T.saldo_final)}</td></tr></tfoot>
            </table>
          </div>
          <p className="hint">Realizado = linhas do extrato bancário (conciliadas ou não). Previstos = contas a pagar/receber em aberto na data de vencimento. Transferências entre contas ficam separadas e não são receita nem despesa. Saldo = só as contas correntes; aplicação e resgate de investimento aparecem nas colunas próprias (o saldo do investimento fica dentro da conta, em Conciliação).</p>
        </>)}
    </>
  )
}

export default function FluxoCaixa() {
  const [tab, setTab] = useState('fluxo')
  return (
    <>
      <Tabs tabs={[['fluxo', 'Fluxo de caixa'], ['proj', 'Projeção de 90 dias (semanas)']]} value={tab} onChange={setTab} />
      {tab === 'fluxo' ? <Principal /> : <Fluxo />}
    </>
  )
}
