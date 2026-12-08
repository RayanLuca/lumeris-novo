// Projeto 360°: uma ficha por projeto com custos, materiais do estoque, equipe (presença e escala), recebimento e pendências.
import { useEffect, useMemo, useState } from 'react'
import { api, brl, cap, dateBR, MESES_LONGOS, pct, useApp } from '../lib'
import { Badge, Kpi } from '../components/ui'

const n = (v) => Number(v) || 0
const tomMargem = (m) => (m === null || m === undefined ? ['', '–'] : m > 0.30 ? ['ok', 'Boa'] : m > 0.20 ? ['warn', 'Atenção'] : ['bad', 'Baixa'])
const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

function montar(tab, r) {
  const inst = tab === 'instalacao'
  const comp = [['Kit fotovoltaico', n(r.compra_kit)], ['Estoque (requisições)', n(r.material)], ['Material externo', n(r.material_externo)],
    ['Instalação (terceiros / equipe)', n(inst ? r.instalacao_calc : r.instalacao)], ['Mão de obra própria (presença)', n(r.mao_obra)],
    ['Comissão', n(r.comissao_calc)], ['ART / engenharia', n(r.art)], ['Impostos (ISS)', n(inst ? r.iss : r.imposto)], ['Imposto s/ venda (PIS/COFINS ou Simples)', n(r.pis_cofins)]].filter((x) => x[1] > 0.005)
  const custo = n(r.custo_total) + n(r.pis_cofins), resto = Math.round((custo - comp.reduce((a, x) => a + x[1], 0)) * 100) / 100
  if (resto > 1) comp.push(['Outros custos', resto])
  return { chave: `${tab}:${r.id}`, tab, id: r.id_projeto, cli: r.cliente, tipo: inst ? 'Instalação' : 'Manutenção', st: String((inst ? r.status_projeto : r.status_fin) || '').toUpperCase(),
    emp: r.empresa, venda: n(r.venda_valor), custo, margem: r.margem ?? null, comp, equipe: r.equipe, nf: r.status_nf, inicio: r.inicio || r.data, fim: r.data_conclusao,
    areceber: n(r.a_receber), manual: r.estoque_manual === 1, maoObra: n(r.mao_obra) }
}

function Barras({ itens }) {
  const mx = Math.max(...itens.map((i) => Math.abs(i.v)), 1)
  return <table className="t"><tbody>{itens.map((i) => <tr key={i.n}><td>{i.n}<div className="muted" style={{ fontSize: 11.5 }}>{i.s}</div>
    <div style={{ height: 6, marginTop: 3, borderRadius: 3, background: i.c || 'var(--slate)', width: `${Math.max(2, (Math.abs(i.v) / mx) * 100)}%` }} /></td><td className="num">{brl(i.v)}</td></tr>)}</tbody></table>
}
const Item = ({ tom, titulo, children }) => <div className="row" style={{ gap: 8, alignItems: 'flex-start', padding: '6px 0', flexWrap: 'nowrap' }}><Badge tone={tom}>{tom === 'ok' ? '✓' : '!'}</Badge><div><b>{titulo}</b><div className="muted">{children}</div></div></div>

export default function Projeto360() {
  const { refreshKey, go, visao } = useApp()
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  const [sel, setSel] = useState(() => { try { return sessionStorage.getItem('p360') || '' } catch { return '' } }), [q, setQ] = useState(''), [soAbertos, setSoAbertos] = useState(true), [mesFim, setMesFim] = useState('')
  useEffect(() => {
    Promise.all([api('instalacao'), api('manutencao'), api('estoque/saidas'), api('pessoas/rateio'), api('pessoas/escala')])
      .then(([inst, man, saidas, rateio, escala]) => { setD({ projetos: [...inst.map((r) => montar('instalacao', r)), ...man.map((r) => montar('manutencao', r))].filter((p) => p.venda > 0), saidas, rateio, escala }); setErro('') })
      .catch((e) => setErro(e.message))
  }, [refreshKey])
  const lista = useMemo(() => (d ? d.projetos.filter((p) => (visao === 'TOTAL' || p.emp === visao) && (mesFim ? String(p.fim || '').slice(0, 7) === mesFim : !soAbertos || p.st !== 'FINALIZADO' || p.chave === sel)
    && (!q.trim() || semAcento(`${p.id} ${p.cli}`).includes(semAcento(q.trim())))).sort((a, b) => b.venda - a.venda) : []), [d, visao, soAbertos, q, sel, mesFim])
  const mesesFim = useMemo(() => { const c = {}; (d ? d.projetos : []).forEach((p) => { if ((visao === 'TOTAL' || p.emp === visao) && p.fim) { const k = String(p.fim).slice(0, 7); c[k] = (c[k] || 0) + 1 } }); return Object.entries(c).sort((a, b) => (a[0] < b[0] ? 1 : -1)) }, [d, visao])
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const p = (mesFim ? lista : d.projetos).find((x) => x.chave === sel) || lista[0]
  const escolher = (v) => { setSel(v); try { sessionStorage.setItem('p360', v) } catch { /* ok */ } }
  const barra = (
    <div className="card filtros noprint" style={{ marginBottom: 12 }}><div className="row">
      <input type="search" placeholder="Buscar projeto ou cliente…" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 220px' }} />
      <select value={p ? p.chave : ''} onChange={(e) => escolher(e.target.value)} style={{ flex: '2 1 320px' }} aria-label="Projeto">
        {lista.map((x) => <option key={x.chave} value={x.chave}>{x.id} · {(x.cli || '').slice(0, 44)} ({cap(x.st)})</option>)}</select>
      <select value={mesFim} onChange={(e) => setMesFim(e.target.value)} aria-label="Concluídos em" title="Mostra só os projetos com data de conclusão no mês escolhido">
        <option value="">Concluídos em: qualquer mês</option>
        {mesesFim.map(([k, qt]) => <option key={k} value={k}>Concluídos em {MESES_LONGOS[Number(k.slice(5)) - 1].toLowerCase()}/{k.slice(0, 4)} ({qt})</option>)}</select>
      {!mesFim && <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={soAbertos} onChange={(e) => setSoAbertos(e.target.checked)} /> Só em aberto</label>}
      <span className="muted">{lista.length} projeto(s)</span>
    </div></div>)
  if (!p) return <>{barra}<div className="card"><div className="empty"><b>Nenhum projeto neste filtro</b>Ajuste a busca, o mês de conclusão ou desmarque “Só em aberto”.</div></div></>

  const req = d.saidas.filter((s) => s.destino === p.chave), mo = d.rateio.filter((x) => x.destino === p.chave), esc = d.escala.filter((x) => x.destino === p.chave)
  // sem a aba RH o servidor não manda o custo de cada pessoa (dá para deduzir o salário): o total vem do próprio projeto
  const custoPessoa = mo.some((x) => x.valor !== undefined)
  const totReq = req.reduce((a, s) => a + n(s.valor_liquido), 0), totMo = custoPessoa ? mo.reduce((a, x) => a + n(x.valor), 0) : p.maoObra
  const grupos = {}; req.forEach((s) => { const k = `${s.data}|${s.quem || ''}`; (grupos[k] = grupos[k] || { data: s.data, quem: s.quem, itens: [], v: 0 }); grupos[k].itens.push(s); grupos[k].v += n(s.valor_liquido) })
  const retiradas = Object.values(grupos).sort((a, b) => (a.data < b.data ? 1 : -1))
  const sobra = p.venda - p.custo, [tom, rot] = tomMargem(p.margem), feito = ['EXECUTADO', 'FINALIZADO'].includes(p.st), hoje = new Date().toISOString().slice(0, 10)
  const comp = [...p.comp.map(([nome, v]) => ({ n: nome, v, s: `${pct(v / p.venda)} da venda` })),
    { n: sobra >= 0 ? 'Sobra (venda − custos)' : 'Falta (custos acima da venda)', v: Math.abs(sobra), s: `${pct(sobra / p.venda)} da venda`, c: sobra >= 0 ? 'var(--ok)' : 'var(--bad)' }]
  const falta = []
  if (p.st === 'A INICIAR') falta.push(['warn', 'Projeto ainda não começou', esc.length ? `${esc.length} pessoa(s) já escalada(s).` : 'Defina a equipe e o período na escala para a presença nascer preenchida.'])
  if (req.length) falta.push(['ok', `${req.length} itens retirados do estoque`, `${brl(totReq)} em ${retiradas.length} retirada(s)${p.manual ? ' · o valor do Estoque foi digitado à mão no cadastro' : ''}.`])
  else if (p.st !== 'A INICIAR') falta.push(['warn', 'Nenhuma requisição de estoque ligada', 'Se houve retirada, ela está sem vínculo com o projeto e o custo não entrou.'])
  if (p.equipe === 'Própria' || p.equipe === 'Mista') {
    if (mo.length) falta.push(['ok', 'Mão de obra própria lançada', `${brl(totMo)} pelas horas do Controle de presença.`])
    else if (p.st !== 'A INICIAR') falta.push(['bad', 'Equipe própria sem dias de presença', 'O custo da mão de obra própria não está entrando neste projeto.'])
    if (p.equipe === 'Mista') falta.push(['ok', 'Equipe mista', 'A parte dos terceirizados vem do valor de Instalação do cadastro.'])
  } else if (p.equipe) falta.push(['ok', `Equipe ${p.equipe.toLowerCase()}`, 'O custo de instalação vem do valor informado no cadastro.'])
  if (feito && p.nf !== 'EMITIDA') falta.push(['bad', 'Concluído sem NF emitida', `Situação da nota: ${p.nf || 'não informada'}.`]); else if (p.nf === 'EMITIDA') falta.push(['ok', 'NF emitida', ''])
  if (p.areceber > 0.5) falta.push(['warn', `${brl(p.areceber)} a receber`, 'Parcelas em aberto em Contas a receber.']); else falta.push(['ok', 'Tudo recebido', ''])
  if (p.margem !== null && p.margem <= 0.20) falta.push(['bad', `Margem de ${pct(p.margem)}`, 'Abaixo de 20%: vale revisar os custos lançados.'])
  if (p.st === 'FINALIZADO' && !p.fim) falta.push(['warn', 'Finalizado sem data de conclusão', 'Sem a data, a receita não entra no mês certo da DRE.'])
  const pend = falta.filter((x) => x[0] !== 'ok').length

  return <>
    {barra}
    <div className="card">
      <div className="row" style={{ gap: 6 }}><h2 style={{ margin: 0 }}>{p.id} · {p.cli}</h2><span className="spacer" />
        <button className="btn sm noprint" onClick={() => go('estoque')}>Requisitar material</button><button className="btn sm noprint" onClick={() => go('presenca')}>Escalar equipe</button>
        <button className="btn sm noprint" onClick={() => go(p.tab)}>Abrir cadastro</button><button className="btn sm noprint" onClick={() => window.print()}>Imprimir</button></div>
      <div className="row" style={{ gap: 6, marginTop: 6 }}><Badge>{p.tipo}</Badge><Badge>{p.emp}</Badge><Badge tone="info">{cap(p.st)}</Badge>{p.equipe && <Badge>equipe {p.equipe.toLowerCase()}</Badge>}
        {p.inicio && <Badge>início {dateBR(p.inicio)}</Badge>}{p.fim && <Badge>concluído {dateBR(p.fim)}</Badge>}<Badge tone={pend ? 'warn' : 'ok'}>{pend ? `${pend} pendência(s)` : 'sem pendências'}</Badge></div>
      <div className="grid g4" style={{ marginTop: 12 }}>
        <Kpi small label="Venda" value={brl(p.venda)} hint={`a receber ${brl(p.areceber)}`} neg={false} />
        <Kpi small label="Custos lançados" value={brl(p.custo)} hint={`${pct(p.custo / p.venda)} da venda`} neg={false} />
        <Kpi small label="Sobra até agora" value={brl(sobra)} hint="venda − custos e impostos lançados" />
        <Kpi small label="Margem (com impostos)" value={pct(p.margem)} hint={tom ? rot + ' · igual ao Kanban e à DRE do projeto' : ''} neg={p.margem !== null && p.margem <= 0.2} />
      </div>
    </div>
    <div className="grid g2" style={{ marginTop: 14, gridTemplateColumns: 'minmax(0,2fr) minmax(0,1fr)' }}>
      <div className="card"><h2>Para onde vai cada real da venda</h2><div className="sub">Custos já lançados no projeto, pelo peso sobre a venda.</div><Barras itens={comp} /></div>
      <div className="card"><h2>O que falta neste projeto</h2><div className="sub">Gerado sozinho a partir dos lançamentos.</div>{falta.map(([t, titulo, det]) => <Item key={titulo} tom={t} titulo={titulo}>{det}</Item>)}</div>
    </div>
    <div className="grid g2" style={{ marginTop: 14 }}>
      <div className="card"><h2>Materiais retirados do estoque</h2><div className="sub">{retiradas.length} retirada(s) · {brl(totReq)}. Clique para ver os itens.</div>
        <div className="tablewrap" style={{ maxHeight: 420, border: 0 }}>{retiradas.map((g) => (
          <details key={g.data + g.quem}><summary style={{ cursor: 'pointer', padding: '5px 0' }}><b>{dateBR(g.data)}</b> · {g.quem || '—'} · {g.itens.length} itens · {brl(g.v)}</summary>
            <table className="t"><tbody>{g.itens.map((s) => <tr key={s.id}><td>{s.item}</td><td className="num">{s.qtd - (s.devolvido || 0)}</td><td className="num">{brl(s.valor_liquido)}</td></tr>)}</tbody></table></details>))}
          {retiradas.length === 0 && <div className="muted">Nenhuma requisição ligada a este projeto.</div>}</div></div>
      <div className="card"><h2>Equipe no projeto</h2><div className="sub">Dias e horas do Controle de presença · {brl(totMo)}.</div>
        {mo.length ? <table className="t"><thead><tr><th>Mês</th><th>Pessoa</th><th className="num">Dias</th><th className="num">Horas</th><th className="num">Custo</th></tr></thead><tbody>
          {mo.map((x) => <tr key={`${x.ano}-${x.mes}-${x.func_id}`}><td>{String(x.mes).padStart(2, '0')}/{x.ano}</td><td>{x.nome}</td><td className="num">{x.dias}</td><td className="num">{x.horas}</td><td className="num">{custoPessoa ? brl(x.valor) : '—'}</td></tr>)}</tbody></table>
          : <div className="muted">Nenhum dia de presença lançado neste projeto{p.equipe === 'Própria' || p.equipe === 'Mista' ? ' (equipe própria: o custo está faltando)' : ''}.</div>}
        <h2 style={{ marginTop: 16 }}>Escala</h2><div className="sub">Quem está previsto neste projeto (Controle de presença › Escala por projeto).</div>
        {esc.length ? <table className="t"><tbody>{esc.map((x) => <tr key={x.id}><td>{x.nome}</td><td>{dateBR(x.de)} a {dateBR(x.ate)}</td><td>{x.ate < hoje ? <span className="muted">encerrada</span> : x.de > hoje ? <Badge tone="info">futura</Badge> : <Badge tone="ok">em vigor</Badge>}</td></tr>)}</tbody></table>
          : <div className="muted">Ninguém escalado para este projeto.</div>}</div>
    </div>
  </>
}
