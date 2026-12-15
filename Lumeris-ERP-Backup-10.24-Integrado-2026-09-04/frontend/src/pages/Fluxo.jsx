import { useEffect, useState } from 'react'
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from '../lib/minicharts.jsx'
import { api, brl, compact, dateBR, dec, isNum, useApp } from '../lib'
import { ChartTip, COLORS, Empty, Kpi, Legend } from '../components/ui'

const axis = { fontSize: 12, fill: '#76766d' }

export default function Fluxo() {
  const { refreshKey, go, visao: vTopo } = useApp()
  // projeção de saldo: usa o filtro do topo; "Sem empresa" não tem saldo próprio, então projeta o total
  const visao = vTopo === 'SEM' ? 'TOTAL' : vTopo
  const [dias, setDias] = useState(90)
  const [d, setD] = useState(null)
  const [erro, setErro] = useState('')
  useEffect(() => { api(`fluxo?dias=${dias}&visao=${visao}`).then(setD).catch((e) => setErro(e.message)) }, [dias, visao, refreshKey])
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const meses = d.meses.map((m) => ({ ...m, rotulo: m.mes.slice(5) + '/' + m.mes.slice(2, 4) }))
  const sem = d.semanas.map((s, i) => ({ ...s, rotulo: dateBR(s.inicio).slice(0, 5) }))
  const menor = d.menor_saldo
  const risco = menor && menor.saldo < 0
  return (
    <div className="grid" style={{ gap: 16 }}>
      {vTopo === 'SEM' && <div className="note info">A projeção de saldo é feita por conta bancária, e toda conta tem empresa: com “Sem empresa” no topo, a projeção abaixo mostra o <b>total</b> das duas empresas.</div>}
      {!d.tem_extrato && <div className="note info">Nenhum extrato importado {visao === 'TOTAL' ? '' : 'para esta empresa '}ainda: o fluxo abaixo parte do saldo inicial dos Parâmetros e mostra só o que está previsto em <a href="#contas" onClick={(e) => { e.preventDefault(); go('contas') }}>Contas a receber / pagar</a>. Contas a pagar já vencidas e sem baixa ficam fora da projeção até você importar o extrato (ou dar baixa) — elas aparecem em “fora do período”.</div>}
      {d.fora_periodo_qtd > 0 && <div className="note">{d.fora_periodo_qtd} conta(s) vencida(s) sem baixa e fora do período do extrato ({brl(d.fora_periodo_total)}) não entram na projeção. Importe o extrato ou dê baixa em Contas a pagar.</div>}
      {(d.pagar_sem_previsao > 0 || d.possiveis_duplicados > 0) && <div className="note">{d.pagar_sem_previsao > 0 ? `Contas a pagar sem data: ${brl(d.pagar_sem_previsao)}. ` : ''}{d.possiveis_duplicados > 0 ? `${d.possiveis_duplicados} possível(is) duplicidade(s) entre lançamentos e Custos.` : ''}</div>}
      <div className="grid g5" style={{ gridTemplateColumns: 'repeat(4,minmax(0,1fr))' }}>
        <Kpi label="Saldo atual (extratos)" value={brl(d.saldo_atual)} hint="Saldo inicial dos Parâmetros + movimento importado" />
        <Kpi label={`Menor saldo projetado (${dias} dias)`} value={brl(menor?.saldo)} hint={menor ? `na semana de ${dateBR(menor.inicio)}` : ''} neg={risco} />
        <Kpi label="Atrasados / não localizados" value={brl(d.atrasados_total)} hint={`${d.atrasados_qtd} lançamento(s) sem baixa no extrato`} />
        <Kpi label="Autonomia do caixa" value={d.runway_meses ? dec(d.runway_meses) + ' meses' : d.burn_liquido > 0 ? '–' : 'Sem consumo'} hint={!isNum(d.burn_liquido) ? '' : d.burn_liquido > 0 ? `Consumo líquido médio (3 meses): ${brl(d.burn_liquido)}` : 'O caixa gerou mais do que consumiu nos últimos 3 meses'} neg={false} />
      </div>
      {(d.clientes_incluidos > 0 || d.clientes_sem_previsao > 0) && (
        <div className="note info">O fluxo projetado inclui {brl(d.clientes_incluidos)} de saldos de clientes com data em <a href="#contas" onClick={(e) => { e.preventDefault(); go('contas') }}>Contas a receber</a>
          {d.clientes_sem_previsao > 0 ? `; outros ${brl(d.clientes_sem_previsao)} ainda estão sem data prevista e não entram na projeção.` : '.'} As contas a pagar já entram pelos lançamentos.</div>)}
      {risco && <div className="note">Atenção: pelos lançamentos em aberto, o saldo fica negativo em {dateBR(menor.inicio)}. Antecipe recebimentos ou renegocie vencimentos antes dessa semana.</div>}
      {meses.length > 0 && <div className="card">
        <h2 className="graf-tit">Fluxo realizado por mês</h2>
        <div className="sub">Entradas e saídas dos extratos importados e saldo acumulado.</div>
        <Legend items={[['#26774A', 'Entradas'], ['#B3261E', 'Saídas'], ['#0D0C0A', 'Saldo final']]} />
        <div style={{ height: 270 }}>
          <ResponsiveContainer>
            <ComposedChart data={meses} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
              <CartesianGrid stroke={COLORS.grid} vertical={false} />
              <XAxis dataKey="rotulo" tick={axis} tickLine={false} axisLine={{ stroke: COLORS.grid }} />
              <YAxis tick={axis} tickLine={false} axisLine={false} tickFormatter={(v) => compact(v).replace('R$ ', '')} width={62} />
              <Tooltip content={<ChartTip fmt={(v) => brl(v)} />} cursor={{ fill: 'rgba(251,191,7,.10)' }} />
              <ReferenceLine y={0} stroke="#b9bab0" />
              <Bar dataKey="entradas" name="Entradas" fill="#26774A" radius={[4, 4, 0, 0]} maxBarSize={34} />
              <Bar dataKey="saidas" name="Saídas" fill="#B3261E" radius={[4, 4, 0, 0]} maxBarSize={34} />
              <Line type="linear" dataKey="saldo_final" name="Saldo final" stroke="#0D0C0A" strokeWidth={3} dot={{ r: 3.5 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>}
      <div className="card">
        <div className="row"><div><h2 className="graf-tit">Fluxo projetado por semana</h2><div className="sub">Parte do saldo atual e soma os lançamentos ainda sem baixa, por vencimento. Os atrasados entram na primeira semana.</div></div>
          <span className="spacer" />
          <select value={dias} onChange={(e) => setDias(Number(e.target.value))} aria-label="Horizonte"><option value={30}>30 dias</option><option value={60}>60 dias</option><option value={90}>90 dias</option><option value={180}>180 dias</option></select></div>
        <Legend items={[['#26774A', 'Entradas previstas'], ['#B3261E', 'Saídas previstas'], ['#0D0C0A', 'Saldo projetado']]} />
        <div style={{ height: 270 }}>
          <ResponsiveContainer>
            <ComposedChart data={sem} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
              <CartesianGrid stroke={COLORS.grid} vertical={false} />
              <XAxis dataKey="rotulo" tick={axis} tickLine={false} axisLine={{ stroke: COLORS.grid }} />
              <YAxis tick={axis} tickLine={false} axisLine={false} tickFormatter={(v) => compact(v).replace('R$ ', '')} width={62} />
              <Tooltip content={<ChartTip fmt={(v) => brl(v)} />} cursor={{ fill: 'rgba(251,191,7,.10)' }} />
              <ReferenceLine y={0} stroke={COLORS.neg} strokeDasharray="4 4" />
              <Bar dataKey="entradas" name="Entradas previstas" fill="#26774A" radius={[4, 4, 0, 0]} maxBarSize={26} />
              <Bar dataKey="saidas" name="Saídas previstas" fill="#B3261E" radius={[4, 4, 0, 0]} maxBarSize={26} />
              <Line type="linear" dataKey="saldo" name="Saldo projetado" stroke="#0D0C0A" strokeWidth={3} dot={{ r: 3.5 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  )
}
