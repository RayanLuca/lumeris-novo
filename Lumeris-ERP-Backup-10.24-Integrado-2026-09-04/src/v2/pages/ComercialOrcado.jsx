// Relatórios › Comercial › Orçado × Realizado (1º/12/2026): metas por vendedor e da equipe em decêndio, mês, trimestre,
// semestre e ano, o bônus de cada período e o CAC. 2/12/2026: as regras (com vigência) e o ajuste de metas ficam na aba
// Configurações (ComercialConfig.jsx). Cálculo em comercial_metas.py.
import { useEffect, useState } from 'react'
import { api, brl, dateBR, MESES, MESES_LONGOS, pct, useApp, colunasCartoes } from '../lib'
import { BotaoImprimir, TituloImpressao } from './RelatoriosAbas'
import '../relatorios.css'

const PERIODOS = [['dec', 'Decêndio'], ['mes', 'Mês'], ['tri', 'Trimestre'], ['sem', 'Semestre'], ['ano', 'Ano']]
const DEC = ['1 a 10', '11 a 20', '21 ao fim']

// colunas de cada visão: [rótulo, função que pega o período do quadro]
function colunas(periodo, mes) {
  if (periodo === 'dec') return DEC.map((l, k) => [l, (q) => q.meses[mes - 1].decendios[k]])
  if (periodo === 'mes') return MESES.map((l, i) => [l, (q) => q.meses[i]])
  if (periodo === 'tri') return [0, 1, 2, 3].map((i) => [`${i + 1}º trimestre`, (q) => q.trimestres[i]])
  if (periodo === 'sem') return [0, 1].map((i) => [`${i + 1}º semestre`, (q) => q.semestres[i]])
  return [['Ano', (q) => q.ano]]
}
// percentuais da regra (0,25%, 0,5%) com até 2 casas; pct() arredonda para 1 e mostraria 0,3%
const pctR = (v) => (v == null ? '–' : (v * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 2 }) + '%')
const corAting = (a) => (a == null ? '' : a >= 1 ? 'bate' : a >= 0.8 ? 'quase' : 'longe')

export default function ComercialOrcado() {
  const { ano, mesFech, refreshKey } = useApp()
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  const [mes, setMes] = useState(mesFech || 1)
  const [periodo, setPeriodo] = useState('mes')
  const [vend, setVend] = useState('')
  const [cacPer, setCacPer] = useState('mes')
  const carrega = () => { setErro(''); api(`comercial/orcado?ano=${ano}`).then(setD).catch((e) => setErro(e.message)) }
  useEffect(carrega, [ano, refreshKey]) // eslint-disable-line
  useEffect(() => { setMes(mesFech || 1) }, [mesFech])
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>

  // quem não tem meta nem venda no ano (ex.: vendedor do RH ainda sem carteira) só aparece se for escolhido no filtro
  const ativo = (p) => p.ano.real || p.meses.some((x) => x.meta) || p.trimestres.some((x) => x.meta_propria) || p.ano.meta_propria
  const pessoas = d.pessoas.filter((p) => (vend ? p.nome === vend : ativo(p)))
  const quadros = [...pessoas.map((p) => ({ ...p, rot: p.nome + (p.desligado ? ' (desligado)' : '') + (p.sem_bonus && !p.legado ? ' · sem bônus' : p.tipos_bonus?.includes('equipe') ? ' · bônus pela equipe' : '') })),
    ...(vend ? [] : [{ ...d.equipe, nome: '*', rot: 'Equipe (todas as vendas)', sem_bonus: true, equipe: true }])]
  const cols = colunas(periodo, mes)
  const doMes = d.pessoas.filter((p) => !p.legado && (p.meses[mes - 1].meta || p.meses[mes - 1].real))
  const eqMes = d.equipe.meses[mes - 1]
  const bonusMes = d.pessoas.reduce((s, p) => s + p.bonus_por_mes[mes - 1], 0)
  const titulo = `${MESES_LONGOS[mes - 1].toLowerCase()}/${ano}`
  const notaBonus = (p, x) => {
    const t = x.tipo
    if (t === 'equipe') return <>Bônus pela equipe <b className="inline">{brl(p.bonus_por_mes[mes - 1])}</b></>
    if (t === 'individual') return <>Bônus do mês <b className="inline">{brl(p.bonus_por_mes[mes - 1])}</b></>
    return 'Sem bônus'
  }

  return (
    <div className="rel-pagina">
      <div className="filtros-rel">
        <label>Mês<select value={mes} onChange={(e) => setMes(Number(e.target.value))}>{MESES_LONGOS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>
        <label className="largo">Período<span className="seg">{PERIODOS.map(([k, l]) => <button key={k} className={periodo === k ? 'on' : ''} onClick={() => setPeriodo(k)}>{l}</button>)}</span></label>
        <label>Vendedor<select value={vend} onChange={(e) => setVend(e.target.value)}><option value="">Todos e a equipe</option>{d.pessoas.map((p) => <option key={p.nome} value={p.nome}>{p.nome}</option>)}</select></label>
        <label title="As metas valem para as vendas das duas empresas">Empresa<span className="fixo">Iluminar e Lumeris</span></label>
        <div className="rel-acao"><BotaoImprimir /></div>
      </div>
      <TituloImpressao>Orçado × Realizado · {periodo === 'dec' ? titulo : ano} · Iluminar e Lumeris</TituloImpressao>

      <div className="card rel-sub">
        <h2>Orçado × realizado de {titulo}</h2>
        <p className="rel-explica">
          A equipe vendeu <b>{brl(eqMes.real)}</b>{eqMes.meta ? <> para uma meta de <b>{brl(eqMes.meta)}</b></> : ' (a regra deste mês não tem meta de equipe)'}{eqMes.ating != null && <> ({pct(eqMes.ating)} da meta)</>}.
          {' '}Bônus calculado no mês: <b>{brl(bonusMes)}</b>{!eqMes.fechado && ' (o mês ainda não fechou: o valor muda até o último dia)'}.
          {' '}A venda conta na data de início do projeto, como na aba Vendas mês. O bônus é só um cálculo: não gera conta a pagar.
        </p>
        <div className="cartoes-venda folga" style={{ '--cols': colunasCartoes(doMes.length) }}>
          {doMes.map((p) => { const x = p.meses[mes - 1]; return (
            <button key={p.nome} className={'cartao-venda orc ' + corAting(x.ating) + (vend === p.nome ? ' on' : '')}
              onClick={() => setVend(vend === p.nome ? '' : p.nome)} title={vend === p.nome ? 'Voltar para todos' : 'Ver quanto recebe e a análise'}>
              <small>{p.nome}</small><b>{brl(x.real)}</b>
              <span className="cv-barra" aria-hidden="true"><i style={{ width: `${Math.min(100, (x.ating || 0) * 100)}%` }} /></span>
              <span className="cv-rodape"><span className="cv-meta">{x.meta ? 'Meta ' + brl(x.meta) : 'Sem meta'}</span><span className="cv-pct">{x.ating != null ? pct(x.ating) : ''}</span></span>
              <span className="cv-nota cv-linhas"><span>{notaBonus(p, x)}</span><span>A receber <b className="inline">{brl(p.bonus_por_mes[mes - 1] + (p.comissao_por_mes?.[mes - 1] || 0))}</b></span></span>
            </button>) })}
        </div>
        {!vend && doMes.length > 0 && <p className="rel-explica orc-dica">Clique no cartão de um vendedor para ver quanto ele recebe no mês e a análise dele. O resto da página passa a mostrar só ele.</p>}
      </div>

      {vend && (() => { const p = d.pessoas.find((x) => x.nome === vend); return p ? <Detalhe p={p} d={d} mes={mes} ano={ano} fechar={() => setVend('')} /> : null })()}

      <div className="card rel-sub">
        <h2>Orçado × realizado por {PERIODOS.find((p) => p[0] === periodo)[1].toLowerCase()}{periodo === 'dec' ? ` · ${titulo}` : ` · ${ano}`}</h2>
        <div className="tablewrap"><table className="t orc-tab"><thead><tr><th /><th />{cols.map(([l]) => <th key={l} className="num">{l}</th>)}</tr></thead>
          {quadros.map((q) => (
            <tbody key={q.nome} className={q.equipe ? 'orc-equipe' : ''}>
              {[['Meta', (x) => brl(x.meta ?? null)], ['Realizado', (x) => brl(x.real)], ['% da meta', (x) => <span className={'orc-at ' + corAting(x.ating)}>{x.ating != null ? pct(x.ating) : '–'}</span>],
                ...(q.sem_bonus ? [] : [['Bônus', (x) => (x.bonus ? brl(x.bonus) : '–')]])].map(([rot, f], i) => (
                <tr key={rot}>{i === 0 && <td rowSpan={q.sem_bonus ? 3 : 4} className="orc-nome">{q.rot}</td>}<td className="muted">{rot}</td>
                  {cols.map(([l, pega]) => <td key={l} className="num">{f(pega(q))}</td>)}</tr>))}
            </tbody>))}
        </table></div>
        {d.regras.length ? d.regras.map((r) => (
          <p key={r.id} className="rel-explica"><b>{r.nome}</b> (de {dateBR(r.inicio)}{r.fim ? ` a ${dateBR(r.fim)}` : ' em diante'}):
            {' '}decêndio com venda de {brl(r.decendio_minimo)} ou mais paga {brl(r.decendio_valor)}; mês com a meta batida, {pctR(r.mensal_pct)} da venda,
            {' '}e a partir de {pctR(r.mensal_faixa_min)} da meta, {pctR(r.mensal_faixa_pct)}; trimestre, semestre e ano com a meta batida, {pctR(r.trimestre_pct)}, {pctR(r.semestre_pct)} e {pctR(r.anual_pct)}.
            {' '}Meta individual {brl(r.meta_individual)} por mês{r.meta_equipe ? <>, da equipe {brl(r.meta_equipe)}</> : ', sem meta de equipe'}.
            {r.pessoas.some((x) => x.bonus === 'equipe') && <> Bônus pela equipe ({r.pessoas.filter((x) => x.bonus === 'equipe').map((x) => x.nome).join(', ')}): venda de toda a equipe contra a meta da equipe, sem faixa e sem decêndio.</>}
          </p>)) : <p className="rel-explica">Nenhuma regra comercial vale neste ano: sem bônus. As regras ficam na aba Configurações.</p>}
        <p className="rel-explica">A regra do último dia de cada período decide a meta e o bônus dele. Trimestre, semestre e ano somam as metas dos meses. Os bônus de todos os períodos se somam e entram na DRE na linha 70.</p>
      </div>

      <div className="card rel-sub">
        <h2>Bônus por mês em {ano}</h2>
        <div className="sub">Cada bônus cai no mês em que o período termina: trimestre no 3º mês, semestre no 6º, ano em dezembro.</div>
        <div className="tablewrap"><table className="t"><thead><tr><th>Vendedor</th>{MESES.map((m, i) => <th key={m} className={'num' + (i + 1 === mes ? ' cur' : '')}>{m}</th>)}<th className="num">Total</th></tr></thead><tbody>
          {d.pessoas.filter((p) => !p.sem_bonus).map((p) => <tr key={p.nome}><td>{p.nome}</td>{p.bonus_por_mes.map((v, i) => <td key={i} className="num">{v ? brl(v) : ''}</td>)}<td className="num"><b>{brl(p.bonus_total)}</b></td></tr>)}
          <tr className="tot"><td><b>Total</b></td>{MESES.map((_, i) => <td key={i} className="num"><b>{brl(d.pessoas.reduce((s, p) => s + p.bonus_por_mes[i], 0))}</b></td>)}
            <td className="num"><b>{brl(d.pessoas.reduce((s, p) => s + p.bonus_total, 0))}</b></td></tr>
        </tbody></table></div>
      </div>

      {d.cac && <Cac cac={d.cac} per={cacPer} setPer={setCacPer} ano={ano} />}

    </div>
  )
}

// 3/12/2026: detalhe do cartão do vendedor. "A receber" = bônus que fecham no mês (decêndios, mês e, no 3º/6º/12º mês,
// trimestre, semestre e ano, como na DRE linha 70) + comissão das vendas do mês (regra da data da venda, linha 28).
// A análise usa só a regra em vigor no período (vinda do servidor): nada de percentual fixo aqui.
const dia = (s) => { const [a, m, x] = s.split('-').map(Number); return new Date(a, m - 1, x) }
const ultimoDia = (ano, mes) => new Date(ano, mes, 0).getDate()

function Detalhe({ p, d, mes, ano, fechar }) {
  const x = p.meses[mes - 1]
  const R = d.regras.find((r) => r.nome === x.regra)
  const eq = d.equipe.meses[mes - 1]
  const hoje = dia(d.hoje)
  const nDias = ultimoDia(ano, mes)
  const inicioMes = new Date(ano, mes - 1, 1), fimMes = new Date(ano, mes - 1, nDias)
  const iniDec = (i) => new Date(ano, mes - 1, [1, 11, 21][i])
  const aberto = hoje >= inicioMes && hoje <= fimMes
  const futuro = hoje < inicioMes
  const passados = aberto ? hoje.getDate() : nDias
  const restam = aberto ? nDias - hoje.getDate() + 1 : 0             // conta o dia de hoje
  const comissao = p.comissao_por_mes?.[mes - 1] || 0
  const bonus = p.bonus_por_mes[mes - 1]
  const vendasMes = (p.vendas || []).filter((v) => v.mes === mes)
  const tipo = x.tipo
  const ind = tipo === 'individual' && R

  // ---- o que compõe o valor a receber
  const linhas = []
  if (ind) x.decendios.forEach((k, i) => {
    const falta = Math.max(0, R.decendio_minimo - k.real)
    linhas.push([`Decêndio ${DEC[i]}`, k.real, k.bonus ? `vendeu ${brl(R.decendio_minimo)} ou mais`
      : k.fechado ? `não chegou a ${brl(R.decendio_minimo)}` : hoje < iniDec(i) ? 'ainda não começou'
        : `em andamento: faltam ${brl(falta)}`, k.bonus])
  })
  const condMes = () => {
    if (tipo === 'equipe') return eq.meta ? `equipe vendeu ${brl(eq.real)} de ${brl(eq.meta)} (${pct(eq.ating)})${x.bonus ? `: ${pctR(R?.mensal_pct)} da venda da equipe` : ''}` : 'a regra não tem meta de equipe'
    if (!ind) return 'sem bônus pela regra'
    if (!x.meta) return 'sem meta no mês'
    if (x.ating >= 1) return `meta batida: ${pctR(R.mensal_pct)} da venda`
    if (x.ating >= R.mensal_faixa_min) return `${pct(x.ating)} da meta: faixa de ${pctR(R.mensal_faixa_pct)} da venda`
    return `${pct(x.ating || 0)} da meta, abaixo de ${pctR(R.mensal_faixa_min)}`
  }
  if (tipo !== 'nenhum') linhas.push([`Mês de ${MESES_LONGOS[mes - 1].toLowerCase()}`, tipo === 'equipe' ? eq.real : x.real, condMes(), x.bonus])
  const fechamentos = []
  if (mes % 3 === 0) fechamentos.push([`${mes / 3}º trimestre`, p.trimestres[mes / 3 - 1], R?.trimestre_pct, d.equipe.trimestres[mes / 3 - 1]])
  if (mes % 6 === 0) fechamentos.push([`${mes / 6}º semestre`, p.semestres[mes / 6 - 1], R?.semestre_pct, d.equipe.semestres[mes / 6 - 1]])
  if (mes === 12) fechamentos.push(['Ano', p.ano, R?.anual_pct, d.equipe.ano])
  if (tipo !== 'nenhum') fechamentos.forEach(([rot, q, perc, qe]) => {
    const base = q.tipo === 'equipe' ? qe : q
    linhas.push([rot, base.real, !base.meta ? 'sem meta no período' : base.real >= base.meta ? `meta de ${brl(base.meta)} batida: ${pctR(perc)} da venda${q.tipo === 'equipe' ? ' da equipe' : ''}`
      : `${pct(base.ating || 0)} de ${brl(base.meta)}: só paga com a meta batida`, q.bonus])
  })

  // ---- análise
  const A = []
  const ticket = vendasMes.length ? x.real / vendasMes.length : 0
  if (futuro) A.push(<>O mês ainda não começou. A meta dele é {x.meta ? <b>{brl(x.meta)}</b> : 'nenhuma'}.</>)
  else if (!vendasMes.length) A.push(<>Ainda não tem venda em {MESES_LONGOS[mes - 1].toLowerCase()}{x.meta ? <> para a meta de {brl(x.meta)}</> : ''}.</>)
  else A.push(<>Em {MESES_LONGOS[mes - 1].toLowerCase()} vendeu <b>{brl(x.real)}</b> em {vendasMes.length} {vendasMes.length === 1 ? 'venda' : 'vendas'}
    {vendasMes.length ? <>, ticket médio de {brl(ticket)}</> : ''}{x.meta ? <>, {pct(x.ating)} da meta de {brl(x.meta)}</> : ''}
    {eq.real ? <>. É {pct(x.real / eq.real)} da venda da equipe no mês</> : ''}.</>)

  if (aberto && ind && x.meta) {
    const faixa = x.meta * R.mensal_faixa_min
    const ritmo = x.real / passados
    const proj = ritmo * nDias
    const fBonus = proj >= x.meta ? `${pctR(R.mensal_pct)} (meta batida)` : proj >= faixa ? `${pctR(R.mensal_faixa_pct)} (faixa)` : 'nenhum'
    const faltas = [[faixa, `para ${pctR(R.mensal_faixa_min)} da meta`], [x.meta, 'para a meta']].filter(([alvo]) => x.real < alvo)
    A.push(<>Restam {restam} {restam === 1 ? 'dia' : 'dias'} no mês, contando hoje.
      {faltas.length ? faltas.map(([alvo, rot]) => <> Faltam <b>{brl(alvo - x.real)}</b> {rot} ({brl((alvo - x.real) / restam)} por dia).</>) : ' A meta do mês já foi batida.'}
      {' '}No ritmo de até agora ({brl(ritmo)} por dia) fecharia em torno de <b>{brl(proj)}</b> ({pct(proj / x.meta)} da meta), com bônus do mês de {fBonus}.</>)
    const k = x.decendios.findIndex((z, i) => !z.fechado && hoje >= iniDec(i))
    if (k >= 0) {
      const z = x.decendios[k]
      A.push(z.real >= R.decendio_minimo ? <>O decêndio {DEC[k]} já garantiu {brl(R.decendio_valor)}.</>
        : <>No decêndio {DEC[k]} vendeu {brl(z.real)}: faltam <b>{brl(R.decendio_minimo - z.real)}</b> para os {brl(R.decendio_valor)} do decêndio.</>)
    }
  }
  if (aberto && tipo === 'equipe' && eq.meta) A.push(<>O bônus dele depende da equipe: {eq.real >= eq.meta ? 'a meta da equipe já foi batida.' : <>faltam <b>{brl(eq.meta - eq.real)}</b> de venda da equipe em {restam} {restam === 1 ? 'dia' : 'dias'}.</>}</>)

  const tri = p.trimestres[Math.floor((mes - 1) / 3)]
  if (!futuro && tri.meta && tipo === 'individual') A.push(<>No {Math.floor((mes - 1) / 3) + 1}º trimestre acumula {brl(tri.real)} de {brl(tri.meta)} ({pct(tri.ating)}).
    {tri.real >= tri.meta ? ' Meta do trimestre batida.' : tri.fechado ? ' O trimestre fechou abaixo da meta.' : <> Faltam <b>{brl(tri.meta - tri.real)}</b> até o fim do trimestre.</>}</>)

  const fechados = p.meses.filter((m) => m.fechado && m.meta)
  const bateu = fechados.filter((m) => m.ating >= 1).length
  const comVenda = p.meses.filter((m) => m.fechado && m.real)
  const melhor = p.meses.reduce((a, m) => (m.real > a.real ? m : a), p.meses[0])
  if (fechados.length) A.push(<>Nos meses já fechados com meta em {ano}, bateu a meta em {bateu} de {fechados.length}.</>)
  if (comVenda.length) A.push(<>Média de {brl(comVenda.reduce((s, m) => s + m.real, 0) / comVenda.length)} por mês fechado com venda; melhor mês do ano: {MESES_LONGOS[melhor.mes - 1].toLowerCase()}, com {brl(melhor.real)}.</>)
  const tipos = {}
  vendasMes.forEach((v) => { tipos[v.tipo_nome] = (tipos[v.tipo_nome] || 0) + v.valor })
  const mix = Object.entries(tipos).sort((a, b) => b[1] - a[1])
  if (mix.length > 1) A.push(<>Mix do mês: {mix.map(([t, v]) => `${t} ${pct(v / x.real)}`).join(', ')}.</>)
  const comAno = (p.comissao_por_mes || []).reduce((s, v) => s + v, 0)
  A.push(<>No ano: <b>{brl(p.bonus_total)}</b> de bônus e <b>{brl(comAno)}</b> de comissão.{tipo === 'nenhum' ? ' A regra em vigor não dá bônus a ele; recebe só a comissão.' : ''}</>)

  return (
    <div className="card rel-sub orc-detalhe">
      <div className="row"><h2 style={{ margin: 0 }}>{p.nome} · {MESES_LONGOS[mes - 1].toLowerCase()}/{ano}</h2><span className="spacer" />
        <button className="btn" onClick={fechar}>Ver todos</button></div>
      <div className="orc-receber">
        <div><small>Bônus do mês</small><b>{brl(bonus)}</b></div>
        <div><small>Comissão das vendas</small><b>{brl(comissao)}</b></div>
        <div className="tot"><small>A receber{aberto ? ' (parcial)' : futuro ? ' (mês não começou)' : ''}</small><b>{brl(bonus + comissao)}</b></div>
      </div>
      <div className="tablewrap"><table className="t"><thead><tr><th>Item</th><th className="num">Venda</th><th>Situação</th><th className="num">Valor</th></tr></thead><tbody>
        {linhas.map(([rot, venda, sit, v]) => <tr key={rot}><td>{rot}</td><td className="num">{brl(venda)}</td><td>{sit}</td><td className="num">{v ? brl(v) : '–'}</td></tr>)}
        <tr><td>Comissão</td><td className="num">{brl(x.real)}</td><td>vendas do mês, pela taxa da regra na data de cada venda</td><td className="num">{comissao ? brl(comissao) : '–'}</td></tr>
        <tr className="tot"><td colSpan={3}><b>Total</b></td><td className="num"><b>{brl(bonus + comissao)}</b></td></tr>
      </tbody></table></div>
      <p className="rel-explica">{aberto ? 'O mês não fechou: decêndios e bônus do mês ainda podem mudar. ' : ''}O bônus é só um cálculo (não gera conta a pagar) e entra na DRE na linha 70; a comissão entra na linha 28.
        {x.regra ? ` Regra usada: ${x.regra}.` : ' Nenhuma regra comercial vale neste mês.'}</p>

      <h3>Análise</h3>
      {A.map((t, i) => <p key={i} className="rel-explica">{t}</p>)}

      {vendasMes.length > 0 && <>
        <h3>Vendas do mês</h3>
        <div className="tablewrap"><table className="t"><thead><tr><th>Início</th><th>Projeto</th><th>Cliente</th><th>Tipo</th><th>Empresa</th><th className="num">Valor</th><th className="num">Comissão</th></tr></thead><tbody>
          {vendasMes.map((v, i) => <tr key={i}><td>{dateBR(v.data)}</td><td>{v.codigo}</td><td>{v.cliente}</td><td>{v.tipo_nome}</td><td>{v.empresa}</td><td className="num">{brl(v.valor)}</td><td className="num">{v.comissao ? brl(v.comissao) : '–'}</td></tr>)}
        </tbody></table></div>
      </>}
    </div>
  )
}

function Cac({ cac, per, setPer, ano }) {
  const cols = per === 'tri' ? [...cac.trimestres.map((x, i) => [`${i + 1}º tri`, x]), ['Ano', cac.ano]] : [...cac.meses.map((x, i) => [MESES[i], x]), ['Ano', cac.ano]]
  const L = [['Comissão das vendas', 'comissao'], ['Bônus (Orçado × Realizado)', 'bonus'], [cac.contas[29], 'marketing'], [cac.contas[30], 'equipe'], [cac.contas[32], 'viagens']]
  const a = cac.ano
  return (
    <div className="card rel-sub">
      <div className="row"><h2 style={{ margin: 0 }}>CAC · custo de aquisição de cliente · {ano}</h2><span className="spacer" />
        <span className="seg">{[['mes', 'Por mês'], ['tri', 'Por trimestre']].map(([k, l]) => <button key={k} className={per === k ? 'on' : ''} onClick={() => setPer(k)}>{l}</button>)}</span></div>
      <p className="rel-explica">
        No ano, o gasto comercial foi <b>{brl(a.gasto)}</b> para conquistar <b>{a.novos} clientes novos</b>: CAC de <b>{brl(a.cac)}</b> por cliente,
        {' '}{a.cac_ticket != null ? <><b>{pct(a.cac_ticket)}</b> do ticket médio desses clientes ({brl(a.ticket_novos)})</> : 'sem ticket para comparar'}.
        {' '}Como a venda solar leva meses entre o primeiro contato e o contrato, o CAC de um mês sozinho oscila; o do trimestre e o do ano são mais confiáveis.
      </p>
      <div className="tablewrap"><table className="t"><thead><tr><th />{cols.map(([l]) => <th key={l} className="num">{l}</th>)}</tr></thead><tbody>
        {L.map(([rot, k]) => <tr key={k}><td>{rot}</td>{cols.map(([l, x]) => <td key={l} className="num">{x[k] ? brl(x[k]) : ''}</td>)}</tr>)}
        <tr className="tot"><td><b>Gasto comercial</b></td>{cols.map(([l, x]) => <td key={l} className="num"><b>{x.gasto ? brl(x.gasto) : ''}</b></td>)}</tr>
        <tr><td>Clientes novos</td>{cols.map(([l, x]) => <td key={l} className="num">{x.novos || ''}</td>)}</tr>
        <tr><td>Vendas no período (todas)</td>{cols.map(([l, x]) => <td key={l} className="num">{x.vendas || ''}</td>)}</tr>
        <tr className="tot"><td><b>CAC por cliente novo</b></td>{cols.map(([l, x]) => <td key={l} className="num"><b>{x.cac != null ? brl(x.cac) : ''}</b></td>)}</tr>
        <tr><td>Ticket médio dos clientes novos</td>{cols.map(([l, x]) => <td key={l} className="num">{x.ticket_novos != null ? brl(x.ticket_novos) : ''}</td>)}</tr>
        <tr><td>CAC ÷ ticket</td>{cols.map(([l, x]) => <td key={l} className="num">{x.cac_ticket != null ? pct(x.cac_ticket) : ''}</td>)}</tr>
      </tbody></table></div>
      <div className="sub">
        Gasto = comissão das vendas do período (pela data de início, com a taxa de cada vendedor na regra comercial; comissão digitada no projeto vale), bônus calculado nesta aba
        {' '}e as linhas {cac.contas[29]}, {cac.contas[30]} e {cac.contas[32]} da DRE Financeiro. Ficam fora a comissão de financiadora e a inadimplência.
        {' '}Cliente novo = primeira compra do cliente com a empresa, em qualquer tipo de projeto (pelo cadastro do cliente; sem ele, pelo nome).
      </div>
    </div>
  )
}
