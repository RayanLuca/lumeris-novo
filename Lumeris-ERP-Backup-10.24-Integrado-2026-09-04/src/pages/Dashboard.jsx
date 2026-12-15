// Dashboard (vindo da Aplicação 1, 14/12/2026): visão da operação em 5 áreas — comercial, protocolos, estoque,
// instalações e financeiro. Fica separado dos Relatórios (DRE, Painel executivo, KPIs) e não recalcula nada:
// cada seção lê as mesmas rotas das telas de origem, então só aparece para quem tem acesso àquela área.
import { useEffect, useState } from 'react'
import { api, brl, dateBR, isNum, useApp, MESES_LONGOS } from '../lib'
import { Kpi } from '../components/ui'

const hojeISO = () => new Date().toISOString().slice(0, 10)
const mesAtual = () => hojeISO().slice(0, 7)
const p1 = (v) => (isNum(v) ? v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%' : '–')
const soma = (xs, f) => xs.reduce((s, x) => s + (Number(f(x)) || 0), 0)
const contar = (xs, f) => xs.reduce((m, x) => { const k = f(x) || '–'; m[k] = (m[k] || 0) + 1; return m }, {})

// carrega várias rotas; a que falhar (sem acesso, 403) vira null e a seção correspondente some
function useVarias(rotas, chave) {
  const [d, setD] = useState(null)
  useEffect(() => {
    let vivo = true
    Promise.all(Object.entries(rotas).map(([k, r]) => api(r).then((v) => [k, v]).catch(() => [k, null])))
      .then((xs) => { if (vivo) setD(Object.fromEntries(xs)) })
    return () => { vivo = false }
  }, [chave]) // eslint-disable-line react-hooks/exhaustive-deps
  return d
}

function Secao({ passo, titulo, texto, abrir, rotulo, children }) {
  const { go } = useApp()
  return (
    <section className="card" style={{ display: 'grid', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div>
          <div className="muted" style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.06em' }}>{passo}</div>
          <h2 style={{ margin: '2px 0 2px' }}>{titulo}</h2>
          <div className="sub">{texto}</div>
        </div>
        {abrir && <button className="btn" onClick={() => go(abrir)}>{rotulo}</button>}
      </div>
      {children}
    </section>
  )
}

// barras horizontais simples: situação → quantidade
function Barras({ dados }) {
  const itens = Object.entries(dados).sort((a, b) => b[1] - a[1])
  const max = Math.max(1, ...itens.map(([, v]) => v))
  if (!itens.length) return <div className="muted">Nada em aberto.</div>
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      {itens.map(([k, v]) => (
        <div key={k} style={{ display: 'grid', gridTemplateColumns: '180px 1fr 40px', gap: 8, alignItems: 'center', fontSize: 12.5 }}>
          <span>{k}</span>
          <div style={{ background: 'var(--line)', borderRadius: 4, height: 10 }}><div style={{ width: (v / max) * 100 + '%', background: 'var(--gold)', height: 10, borderRadius: 4 }} /></div>
          <b style={{ textAlign: 'right' }}>{v}</b>
        </div>))}
    </div>
  )
}

const g4 = { gridTemplateColumns: 'repeat(4,minmax(0,1fr))' }

export default function Dashboard() {
  const { refreshKey } = useApp()
  const periodo = mesAtual(), ano = periodo.slice(0, 4)
  const d = useVarias({
    rank: `crm/rank/painel?periodo=${periodo}`, vendas: `crm/vendas?ano=${ano}`, ops: 'crm/oportunidades', orc: 'precificacao/orcamentos',
    prot: 'obras/protocolos', serv: 'obras/servicos', est: 'estoque/itens', contas: 'contas', bancos: 'banco/contas',
    fluxo: 'fluxo?dias=180&visao=TOTAL', notas: 'fiscal/notas',
  }, refreshKey)
  if (!d) return <div className="empty">Carregando…</div>
  const hoje = hojeISO()
  const mesNome = MESES_LONGOS[Number(periodo.slice(5)) - 1] + ' de ' + ano

  // ---- números de cada área (só com o que a rota devolveu)
  const protAbertos = d.prot ? d.prot.filter((p) => p.condicao_atual !== 'fechado') : null
  const servAbertos = d.serv ? d.serv.servicos.filter((s) => !['concluida', 'concluido', 'cancelada', 'cancelado'].includes(String(s.status).toLowerCase())) : null
  const itensAtivos = d.est ? d.est.filter((i) => i.ativo) : null
  const abertas = d.contas ? d.contas.itens.filter((c) => c.status !== 'Baixado' && isNum(c.valor)) : null
  const receber = abertas ? abertas.filter((c) => c.tipo === 'receber') : null
  const pagar = abertas ? abertas.filter((c) => c.tipo === 'pagar') : null
  const vencidas = (xs) => xs.filter((c) => c.status === 'Vencido')
  const vendasMes = d.vendas ? d.vendas.filter((v) => `${v.ano}-${String(v.mes).padStart(2, '0')}` === periodo) : null

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="muted">Visão de {mesNome}. Cada área abre a tela de origem com o detalhe.</div>

      {d.rank && (
        <Secao passo="1 · Comercial" titulo="Metas e resultados de vendas" texto="Mês e dezenas, com o detalhe por vendedor." abrir="vendas/ranking" rotulo="Abrir Rank Vendas">
          <div className="grid g5" style={g4}>
            <Kpi label="Meta mensal da equipe" value={brl(d.rank.meta)} hint={d.rank.meta ? '' : 'Defina a meta no Rank Vendas.'} />
            <Kpi label="Realizado" value={brl(d.rank.vendido)} />
            <Kpi label="Atingimento" value={p1(d.rank.pct)} />
            <Kpi label="Falta para a meta" value={brl(Math.max((d.rank.meta || 0) - (d.rank.vendido || 0), 0))} neg={false} />
          </div>
          <table className="t">
            <thead><tr><th>Dezena</th><th>Meta</th><th>Vendido</th><th>%</th><th>Situação</th></tr></thead>
            <tbody>{d.rank.dezenas.map((z) => <tr key={z.numero}><td>{z.nome}</td><td>{brl(z.meta)}</td><td>{brl(z.vendido)}</td><td>{p1(z.pct)}</td><td>{z.situacao || '–'}</td></tr>)}</tbody>
          </table>
          <h3 style={{ margin: 0 }}>Contribuição por vendedor</h3>
          <table className="t">
            <thead><tr><th>Vendedor</th><th>Vendas</th><th>Valor</th><th>Meta individual</th><th>% da meta</th></tr></thead>
            <tbody>{d.rank.ranking.map((v) => <tr key={v.vendedor}><td>{v.vendedor}</td><td>{v.vendas}</td><td>{brl(v.valor)}</td><td>{brl(v.meta)}</td><td>{p1(v.pct_meta)}</td></tr>)}</tbody>
          </table>
          {d.orc && (() => {
            const doMes = d.orc.filter((o) => String(o.criado_em || '').startsWith(periodo))
            const vend = Object.fromEntries((d.ops || []).map((o) => [o.id, o.vendedor]))
            const porResp = contar(doMes, (o) => vend[o.oportunidade_id] || 'Sem oportunidade ligada')
            return (<>
              <h3 style={{ margin: 0 }}>Propostas geradas no mês: {doMes.length}</h3>
              {doMes.length ? <Barras dados={porResp} /> : <div className="muted">Nenhuma proposta salva na Precificação neste mês.</div>}
            </>)
          })()}
          <div className="grid g5" style={{ gridTemplateColumns: 'repeat(5,minmax(0,1fr))' }}>
            <Kpi small label="Vendas no mês" value={vendasMes ? vendasMes.length : '–'} hint="negócios registrados" />
            <Kpi small label="Protocolos abertos" value={protAbertos ? protAbertos.length : '–'} hint="tramitações pendentes" />
            <Kpi small label="Itens em estoque" value={itensAtivos ? itensAtivos.length : '–'} hint="itens ativos cadastrados" />
            <Kpi small label="Instalações pendentes" value={servAbertos ? servAbertos.length : '–'} hint="serviços a executar" />
            <Kpi small label="A receber" value={receber ? brl(soma(receber, (c) => c.valor)) : '–'} hint="saldo em aberto" />
          </div>
        </Secao>)}

      {protAbertos && (
        <Secao passo="2 · Protocolos" titulo="Protocolos e liberações" texto="Pendências de concessionária e documentos que seguram a liberação dos projetos." abrir="protocolos" rotulo="Abrir Central de Protocolos">
          <div className="grid g5" style={g4}>
            <Kpi label="Em aberto" value={protAbertos.length} />
            <Kpi label="Atrasados" value={protAbertos.filter((p) => p.atrasado).length} neg={protAbertos.some((p) => p.atrasado)} />
            <Kpi label="Parados" value={protAbertos.filter((p) => p.parado).length} hint="sem movimentação recente" />
            <Kpi label="Com documento pendente" value={protAbertos.filter((p) => p.docs_pendentes > 0).length} />
          </div>
          <Barras dados={contar(protAbertos, (p) => p.status)} />
        </Secao>)}

      {itensAtivos && (
        <Secao passo="3 · Estoque" titulo="Estoque e reposição" texto="Valor parado em estoque e itens que pedem compra." abrir="estoque" rotulo="Abrir Estoque">
          <div className="grid g5" style={g4}>
            <Kpi label="Valor em estoque" value={brl(soma(itensAtivos, (i) => i.valor))} />
            <Kpi label="Abaixo do mínimo" value={itensAtivos.filter((i) => i.abaixo_min).length} neg={itensAtivos.some((i) => i.abaixo_min)} />
            <Kpi label="Zerados" value={itensAtivos.filter((i) => i.zerado).length} />
            <Kpi label="Acima do máximo" value={itensAtivos.filter((i) => i.acima_max).length} />
          </div>
          <Barras dados={contar(itensAtivos, (i) => i.status)} />
        </Secao>)}

      {servAbertos && (
        <Secao passo="4 · Operação" titulo="Instalações e execução" texto="Serviços em aberto, atrasos e projetos vendidos ainda sem serviço agendado." abrir="instalacoes" rotulo="Abrir Instalações">
          <div className="grid g5" style={g4}>
            <Kpi label="Serviços em aberto" value={servAbertos.length} />
            <Kpi label="Atrasados" value={servAbertos.filter((s) => s.atrasado).length} neg={servAbertos.some((s) => s.atrasado)} />
            <Kpi label="Pós-venda pendente" value={d.serv.servicos.filter((s) => s.posvenda_pendente).length} />
            <Kpi label="Projetos sem serviço" value={d.serv.projetos_sem_servico.length} hint="vendidos, sem instalação agendada" />
          </div>
          <Barras dados={contar(servAbertos, (s) => String(s.status).replace(/_/g, ' '))} />
        </Secao>)}

      {abertas && (
        <Secao passo="5 · Financeiro" titulo="Indicadores financeiros" texto="Contas em aberto, saldos dos bancos, próximos vencimentos e notas do mês." abrir="receber" rotulo="Abrir Contas a receber">
          <div className="grid g5" style={{ gridTemplateColumns: 'repeat(4,minmax(0,1fr))' }}>
            <Kpi label="A receber em aberto" value={brl(soma(receber, (c) => c.valor))} hint={`${brl(soma(vencidas(receber), (c) => c.valor))} vencido`} />
            <Kpi label="A pagar em aberto" value={brl(soma(pagar, (c) => c.valor))} hint={`${brl(soma(vencidas(pagar), (c) => c.valor))} vencido`} />
            <Kpi label="A receber vencido" value={brl(soma(vencidas(receber), (c) => c.valor))} hint={`${vencidas(receber).length} lançamento(s)`} neg={vencidas(receber).length > 0} />
            <Kpi label="Saldo previsto" value={brl(soma(receber, (c) => c.valor) - soma(pagar, (c) => c.valor))} hint="a receber menos a pagar em aberto" />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            {d.bancos && <div>
              <h3 style={{ margin: '0 0 6px' }}>Saldos bancários</h3>
              <table className="t"><tbody>{d.bancos.filter((b) => b.ativa).map((b) => <tr key={b.id}><td>{b.nome}<div className="muted" style={{ fontSize: 11 }}>{b.empresa}{b.ultima_data ? ' · extrato até ' + dateBR(b.ultima_data) : ''}</div></td><td style={{ textAlign: 'right' }}>{brl(b.saldo)}</td></tr>)}</tbody></table>
            </div>}
            <div>
              <h3 style={{ margin: '0 0 6px' }}>Próximos vencimentos</h3>
              <table className="t"><tbody>{abertas.filter((c) => c.vencimento && c.vencimento >= hoje).sort((a, b) => a.vencimento.localeCompare(b.vencimento)).slice(0, 8)
                .map((c, i) => <tr key={c.cod || i}><td>{dateBR(c.vencimento)}</td><td>{c.tipo === 'receber' ? 'Receber' : 'Pagar'}</td><td>{c.cliente || c.descricao}</td><td style={{ textAlign: 'right' }}>{brl(c.valor)}</td></tr>)}</tbody></table>
            </div>
          </div>
          {d.fluxo && (() => {
            const porMes = {}
            d.fluxo.semanas.forEach((s) => { const m = s.inicio.slice(0, 7); porMes[m] = porMes[m] || { e: 0, s: 0 }; porMes[m].e += s.entradas; porMes[m].s += s.saidas })
            const ms = Object.entries(porMes).slice(0, 6)
            return (<div>
              <h3 style={{ margin: '0 0 6px' }}>Fluxo previsto dos próximos 6 meses</h3>
              <table className="t"><thead><tr><th>Mês</th><th>Entradas</th><th>Saídas</th><th>Líquido</th></tr></thead>
                <tbody>{ms.map(([m, v]) => <tr key={m}><td>{MESES_LONGOS[Number(m.slice(5)) - 1]}/{m.slice(2, 4)}</td><td>{brl(v.e)}</td><td>{brl(v.s)}</td><td className={v.e - v.s < 0 ? 'neg' : ''}>{brl(v.e - v.s)}</td></tr>)}</tbody></table>
            </div>)
          })()}
          {d.notas && (() => {
            const doMes = d.notas.filter((n) => n.status === 'autorizada' && String(n.data_emissao || '').startsWith(periodo))
            const tot = (n) => n.valores?.total ?? n.valores?.valor_servicos ?? 0
            const serv = doMes.filter((n) => n.tipo !== 'NFE'), prod = doMes.filter((n) => n.tipo === 'NFE')
            return (<div className="grid g5" style={{ gridTemplateColumns: 'repeat(3,minmax(0,1fr))' }}>
              <Kpi small label="Faturado no mês (NF autorizadas)" value={brl(soma(doMes, tot))} hint={`${doMes.length} nota(s)`} />
              <Kpi small label="Faturado em serviço (NFS-e)" value={brl(soma(serv, tot))} />
              <Kpi small label="Faturado em material/produto (NF-e)" value={brl(soma(prod, tot))} />
            </div>)
          })()}
        </Secao>)}

      {!d.rank && !protAbertos && !itensAtivos && !servAbertos && !abertas && <div className="empty">Seu acesso não inclui nenhuma das áreas do Dashboard.</div>}
    </div>
  )
}
