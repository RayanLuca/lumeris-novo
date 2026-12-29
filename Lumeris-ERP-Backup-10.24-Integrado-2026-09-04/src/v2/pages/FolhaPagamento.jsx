import { useCallback, useEffect, useState } from 'react'
import { api, brl, dateBR, MESES_LONGOS, money, useApp } from '../lib'
import { Badge, Kpi, Tabs, useToast } from '../components/ui'
import { Fechamento } from './RhNovo'
import { Folha, ImportarContabil, Rateio } from './Rh'

// Folha de pagamento (4/12/2026): saiu de RH e Pessoas. Uma aba por pagamento, com os valores prontos para somar e pagar:
// cooperados (fechamento no dia 01, pagos dia 5), Flash (fechado no dia 25 para o mês seguinte), CLT adiantamento (dia 15)
// e saldo (dia 5, com INSS, IRRF, contribuição e VT), estagiários (dia 5). Regra dos vínculos: hora =
// salário ÷ 220 (CLT ÷ 210 desde 16/12/2026); extra +50% em dia útil e sábado, +100% em domingo e feriado; falta = salário ÷ 30. Os valores vêm do
// Controle de presença e podem ser trocados numa exceção (o valor digitado vale só naquele mês e pessoa).

const ABAS = [['resumo', 'Resumo e contas a pagar'], ['coop', 'Cooperados · fechamento dia 01'], ['flash', 'Flash · dia 25'],
  ['adiant', 'CLT · adiantamento dia 15'], ['saldo', 'CLT · saldo dia 5'], ['ferias', 'Férias'], ['estagio', 'Estagiários · dia 5'],
  ['rateio', 'Custo por projeto'], ['completa', 'Todos os valores']]

const prox = ([y, m]) => (m === 12 ? [y + 1, 1] : [y, m + 1])
const dia = ([y, m], d) => `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
const hm = (min) => (min ? `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')}` : '')
const h = (x) => (x ? String(Math.round(x * 100) / 100).replace('.', ',') : '')
const nv = (v) => (v ? money(v) : '')
// dias do contrato no mês: dias úteis + feriados de segunda a sexta (o feriado é remunerado, 4/12/2026)
const DiasPagos = ({ c }) => <>{c.dias_uteis + (c.feriados_pagos || 0)}{c.feriados_pagos ? <div className="muted">{c.dias_uteis} úteis + {c.feriados_pagos} feriado</div> : null}</>

// valor que pode ser trocado numa exceção: grava em folha_ajustes; vazio volta ao calculado
function Editavel({ ym, l, campo, valor, salvo }) {
  const ajustado = (l.ajustado || []).includes(campo)
  const [v, setV] = useState(valor == null ? '' : String(valor))
  useEffect(() => { setV(valor == null ? '' : String(valor)) }, [valor])
  async function gravar(novo) {
    if (novo !== null && String(novo) === String(valor ?? '')) return
    try { await api('pessoas/folha/ajuste', { method: 'PUT', body: { ano: ym[0], mes: ym[1], func_id: l.funcionario.id, campo, valor: novo } }); salvo() } catch (e) { window.alert(e.message) }
  }
  return <div className="ed-val">
    <input type="number" step="0.01" value={v} className={ajustado ? 'on' : ''} title={ajustado ? 'Valor digitado (exceção). Apague ou clique em "calc." para voltar ao calculado.' : 'Calculado. Digite outro valor para uma exceção.'}
      onChange={(e) => setV(e.target.value)} onBlur={() => gravar(v === '' ? null : v)} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} />
    {ajustado && <button className="link" onClick={() => gravar(null)} title="Voltar ao valor calculado">calc.</button>}
  </div>
}

function Pendencia({ l }) {
  const n = l.contagem.nao_marcados
  return n ? <div className="warn-t" style={{ fontSize: 11.5 }}>{n} dia(s) útil(eis) sem marcação</div> : null
}

function copiar(linhas) {
  const txt = linhas.map((r) => r.join('\t')).join('\n')
  navigator.clipboard?.writeText(txt).then(() => window.alert('Copiado. Cole na planilha ou no e-mail.'), () => window.alert('Não foi possível copiar.'))
}

function Cooperados({ d, ym, salvo }) {
  const L = d.linhas.filter((l) => l.tipo === 'COOPERADO')
  const pend = L.filter((l) => l.contagem.nao_marcados > 0)
  const tot = (f) => L.reduce((s, l) => s + f(l), 0)
  const coop = (l) => (l.rescisao ? 0 : (l.verbas.remuneracao || 0) + (l.verbas.taxa_cooperativa || 0))
  const extras = (l) => (l.verbas.horas_extras_50 || 0) + (l.verbas.horas_extras_100 || 0)
  const pm = prox(ym)
  const linhasCopia = () => [['Cooperado', 'Empresa', 'Dias trabalhados', 'Faltas', 'Horas extras 50%', 'Horas extras 100%', 'Remuneração', 'Taxa', 'Total'],
    ...L.filter((l) => !l.rescisao).map((l) => [l.funcionario.nome, l.funcionario.empresa, l.contagem.presentes, l.contagem.faltas, h(l.contagem.horas_extras_50), h(l.contagem.horas_extras_100),
      money(l.verbas.remuneracao), money(l.verbas.taxa_cooperativa || 0), money(coop(l))]), ['Total', '', '', '', '', '', money(tot((l) => (l.rescisao ? 0 : l.verbas.remuneracao || 0))), money(tot((l) => (l.rescisao ? 0 : l.verbas.taxa_cooperativa || 0))), money(tot(coop))]]
  return <>
    <div className="grid g4" style={{ marginBottom: 12 }}>
      <Kpi label="Total para a cooperativa" value={brl(tot(coop))} hint={`fechar em ${dia(pm, 1)} · pagar em ${dia(pm, d.regras_dias.coop)}`} />
      <Kpi label="Cooperados" value={L.length} hint={`${L.filter((l) => !l.contagem.faltas && !l.contagem.nao_marcados).length} com todos os dias trabalhados`} />
      <Kpi label="Horas extras" value={`${h(tot((l) => l.contagem.horas_extras_50 || 0)) || 0} h + ${h(tot((l) => l.contagem.horas_extras_100 || 0)) || 0} h`} hint={`+50% e +100% · ${brl(tot(extras))}`} />
      <Kpi label="Faltas e atrasos" value={`${tot((l) => l.contagem.faltas)} falta(s)`} hint={`${hm(tot((l) => l.contagem.atraso_min || 0)) || '0:00'} h de atraso · ${brl(-tot((l) => (l.verbas.desconto_faltas || 0) + (l.verbas.desconto_atraso || 0)))}`} neg={tot((l) => l.contagem.faltas) > 0} />
    </div>
    {pend.length > 0 && <div className="note" style={{ marginBottom: 10 }}><b>Presença incompleta:</b> {pend.map((l) => `${l.funcionario.nome} (${l.contagem.nao_marcados} dia(s))`).join(', ')}. Marque esses dias no Controle de presença para fechar. Até lá os valores são provisórios e o pagamento não é gerado em Contas a pagar.</div>}
    <div className="row" style={{ marginBottom: 8 }}><span className="muted">Remuneração = salário − faltas − atrasos + horas extras. Taxa da cooperativa sobre a remuneração. O Flash é pago à parte (aba Flash).</span><span className="spacer" />
      <button className="btn" disabled={pend.length > 0} title={pend.length ? 'Complete a presença antes' : 'Copia a tabela para colar na planilha ou no e-mail'} onClick={() => copiar(linhasCopia())}>Copiar para enviar</button>
      <button className="btn" disabled={pend.length > 0} onClick={() => window.print()}>Imprimir</button></div>
    <div className="tablewrap big"><table className="t folha-t"><thead><tr>
      <th>Cooperado</th><th className="num" title="Dias úteis + feriados de segunda a sexta (remunerados), dentro do vínculo">Dias do mês</th><th className="num">Trabalhou</th><th className="num">Faltas</th><th className="num" title="Atraso e saída antecipada (h:mm), acima da tolerância">Atraso</th>
      <th className="num" title="Horas a +50%: além da jornada em dia útil e todas as horas do sábado">Extra 50%</th><th className="num" title="Horas a +100%: domingo e feriado">Extra 100%</th>
      <th className="num">Salário</th><th className="num">− Faltas e atraso</th><th className="num">+ Extras</th><th className="num">Remuneração</th><th className="num">Taxa</th><th className="num">Total cooperativa</th></tr></thead><tbody>
      {L.map((l) => { const c = l.contagem, v = l.verbas, ok = !c.faltas && !c.nao_marcados
        return <tr key={l.funcionario.id}>
          <td><b>{l.funcionario.nome}</b> <span className="muted">· {l.funcionario.empresa}</span><div>{ok ? <Badge tone="ok">todos os dias</Badge> : null}{l.rescisao && <Badge tone="warn">saída {dateBR(l.rescisao.data_saida)} · vai no acerto</Badge>}</div><Pendencia l={l} /></td>
          <td className="num"><DiasPagos c={c} /></td><td className="num">{c.presentes}{c.meio_periodo ? <div className="muted">{c.meio_periodo} meio</div> : null}{c.atestados ? <div className="muted">{c.atestados} atestado</div> : null}</td>
          <td className={'num' + (c.faltas ? ' neg' : '')}>{c.faltas || ''}</td><td className={'num' + (c.atraso_min ? ' neg' : '')}>{hm(c.atraso_min)}</td>
          <td className="num">{c.horas_extras_50 ? `${h(c.horas_extras_50)} h` : ''}{c.sabados ? <div className="muted">{c.sabados} sábado(s)</div> : null}</td>
          <td className="num">{c.horas_extras_100 ? `${h(c.horas_extras_100)} h` : ''}{c.domingos ? <div className="muted">{c.domingos} dom./feriado</div> : null}</td>
          <td className="num">{nv(v.salario_base)}</td><td className="num neg">{nv((v.desconto_faltas || 0) + (v.desconto_atraso || 0))}</td><td className="num">{nv(extras(l))}</td>
          <td className="num"><Editavel ym={ym} l={l} campo="remuneracao" valor={v.remuneracao} salvo={salvo} /></td><td className="num">{nv(v.taxa_cooperativa)}</td><td className="num"><b>{money(coop(l))}</b></td></tr> })}
      {!L.length && <tr><td colSpan={13} className="muted" style={{ padding: 14 }}>Nenhum cooperado neste mês.</td></tr>}
    </tbody>{L.length > 0 && <tfoot><tr><td>Total</td><td colSpan={6} /><td className="num">{money(tot((l) => l.verbas.salario_base || 0))}</td><td className="num">{money(tot((l) => (l.verbas.desconto_faltas || 0) + (l.verbas.desconto_atraso || 0)))}</td><td className="num">{money(tot(extras))}</td>
      <td className="num">{money(tot((l) => (l.rescisao ? 0 : l.verbas.remuneracao || 0)))}</td><td className="num">{money(tot((l) => (l.rescisao ? 0 : l.verbas.taxa_cooperativa || 0)))}</td><td className="num"><b>{money(tot(coop))}</b></td></tr></tfoot>}</table></div>
  </>
}

function Flash({ d, ym, salvo }) {
  const L = d.linhas.filter((l) => l.tipo === 'COOPERADO' && (l.verbas.flash_a_pagar || (l.ajustado || []).includes('vt')))
  const tot = L.reduce((s, l) => s + (l.verbas.flash_a_pagar || 0), 0), pm = prox(ym)
  return <>
    <div className="grid g4" style={{ marginBottom: 12 }}>
      <Kpi label={`Flash de ${MESES_LONGOS[pm[1] - 1].toLowerCase()}/${pm[0]}`} value={brl(tot)} hint={`fechar até ${dia(ym, d.regras_dias.flash)} e pedir o faturamento`} />
      <Kpi label="Cartões" value={L.length} />
    </div>
    <div className="row" style={{ marginBottom: 8 }}><span className="muted">Valor do cadastro de cada cooperado. Quem sai antes do mês seguinte: troque o valor aqui.</span><span className="spacer" />
      <button className="btn" onClick={() => copiar([['Cooperado', 'Empresa', 'Valor'], ...L.map((l) => [l.funcionario.nome, l.funcionario.empresa, money(l.verbas.flash_a_pagar)]), ['Total', '', money(tot)]])}>Copiar</button></div>
    <div className="tablewrap"><table className="t folha-t" style={{ maxWidth: 760 }}><thead><tr><th>Cooperado</th><th>Empresa</th><th className="num">Cadastro</th><th className="num">Flash do mês seguinte</th></tr></thead><tbody>
      {L.map((l) => <tr key={l.funcionario.id}><td><b>{l.funcionario.nome}</b></td><td>{l.funcionario.empresa}</td><td className="num">{money(l.funcionario.flash_valor)}{l.funcionario.flash_base === 'dia' ? '/dia' : '/mês'}</td>
        <td className="num"><Editavel ym={ym} l={l} campo="vt" valor={l.verbas.flash_a_pagar} salvo={salvo} /></td></tr>)}
      {!L.length && <tr><td colSpan={4} className="muted" style={{ padding: 14 }}>Ninguém com Flash cadastrado.</td></tr>}
    </tbody>{L.length > 0 && <tfoot><tr><td>Total</td><td /><td /><td className="num"><b>{money(tot)}</b></td></tr></tfoot>}</table></div>
  </>
}

function Adiantamento({ d, ym, salvo }) {
  const L = d.linhas.filter((l) => l.tipo === 'CLT' && Number(l.funcionario.salario) > 0)
  const tot = (k) => L.reduce((s, l) => s + (l.verbas[k] || 0), 0)
  return <>
    <div className="grid g4" style={{ marginBottom: 12 }}>
      <Kpi label="Adiantamento a pagar" value={brl(tot('adiantamento_liquido'))} hint={`dia ${dia(ym, d.regras_dias.adiant)}`} />
      <Kpi label="Adiantamento bruto" value={brl(tot('adiantamento'))} hint="% do salário de cada um" />
      <Kpi label="Funcionários CLT" value={L.length} />
    </div>
    <div className="tablewrap"><table className="t folha-t" style={{ maxWidth: 980 }}><thead><tr><th>Funcionário</th><th>Empresa</th><th className="num">Salário</th><th className="num">%</th><th className="num">Adiantamento</th><th className="num" title="IR e consignado que a contabilidade reteve no adiantamento">Retido</th><th className="num">Líquido a pagar</th></tr></thead><tbody>
      {L.map((l) => { const v = l.verbas, ret = (v.adiantamento || 0) - (v.adiantamento_liquido || 0)
        return <tr key={l.funcionario.id}><td><b>{l.funcionario.nome}</b>{l.fonte !== 'estimado' && <div className="dev-tag">valores da contabilidade</div>}</td><td>{l.funcionario.empresa}</td>
          <td className="num">{money(l.funcionario.salario)}</td><td className="num">{l.funcionario.adiantamento_pct ?? 40}%</td>
          <td className="num"><Editavel ym={ym} l={l} campo="adiantamento" valor={v.adiantamento} salvo={salvo} /></td><td className="num neg">{ret > 0.004 ? money(-ret) : ''}</td><td className="num"><b>{money(v.adiantamento_liquido)}</b></td></tr> })}
    </tbody>{L.length > 0 && <tfoot><tr><td>Total</td><td colSpan={3} /><td className="num">{money(tot('adiantamento'))}</td><td /><td className="num"><b>{money(tot('adiantamento_liquido'))}</b></td></tr></tfoot>}</table></div>
    <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>Quem tiver salário cadastrado e adiantamento de 0% não recebe nada no dia 15. Pró-labore não entra.</div>
  </>
}

function Saldo({ d, ym, salvo }) {
  const L = d.linhas.filter((l) => l.tipo === 'CLT' && Number(l.funcionario.salario) > 0)
  const tot = (f) => L.reduce((s, l) => s + f(l), 0), V = (k) => (l) => l.verbas[k] || 0
  const ext = (l) => (l.verbas.horas_extras_50 || 0) + (l.verbas.horas_extras_100 || 0) + (l.verbas.horas_extras || 0) + (l.verbas.reflexo_dsr || 0)
  const falt = (l) => (l.verbas.desconto_faltas || 0) + (l.verbas.desconto_dsr || 0)
  const ir = (l) => l.verbas.irrf_saldo ?? l.verbas.irrf ?? 0
  const pm = prox(ym)
  return <>
    <div className="grid g4" style={{ marginBottom: 12 }}>
      <Kpi label="Saldo a pagar" value={brl(tot(V('saldo_salario')))} hint={`dia ${dia(pm, d.regras_dias.saldo)}`} />
      <Kpi label="INSS + IRRF + contribuição" value={brl(tot((l) => (l.verbas.inss_empregado || 0) + (l.verbas.irrf || 0) + (l.verbas.contribuicao || 0) + (l.verbas.consignado || 0)))} hint="descontados e pagos em guia" />
      <Kpi label="FGTS (8%)" value={brl(tot(V('fgts')))} hint={`guia em ${dia(pm, d.regras_dias.encargos)}`} />
      <Kpi label="Salário bruto" value={brl(tot(V('salario_bruto')))} />
    </div>
    <div className="tablewrap big"><table className="t folha-t"><thead><tr>
      <th>Funcionário</th><th className="num">Salário</th><th className="num">Faltas</th><th className="num" title="Faltas (salário ÷ 30) e DSR da semana com falta">− Faltas e DSR</th><th className="num">− Atraso</th><th className="num" title="Extras +50% e +100% e o reflexo no DSR">+ Extras e DSR</th>
      <th className="num">Bruto</th><th className="num">+ VA</th><th className="num">− INSS</th><th className="num">− IRRF</th><th className="num">− Contrib. 1%</th><th className="num">− VT 6%</th><th className="num">− Adiantamento</th><th className="num">Saldo líquido</th></tr></thead><tbody>
      {L.map((l) => { const v = l.verbas, c = l.contagem
        return <tr key={l.funcionario.id}><td><b>{l.funcionario.nome}</b> <span className="muted">· {l.funcionario.empresa}</span>{l.fonte === 'contabilidade' && <div className="dev-tag">valores da contabilidade</div>}{v.ferias_dias ? <div className="dev-tag">{v.ferias_dias} dia(s) de férias · salário de {v.dias_salario} dia(s)</div> : null}<Pendencia l={l} /></td>
          <td className="num">{money(l.funcionario.salario)}</td><td className={'num' + (c.faltas ? ' neg' : '')}>{c.faltas || ''}{c.dsr_perdidos ? <div className="muted">{c.dsr_perdidos} DSR</div> : null}</td>
          <td className="num neg">{nv(falt(l))}</td><td className="num neg">{nv(v.desconto_atraso)}</td><td className="num">{nv(ext(l))}{c.horas_extras ? <div className="muted">{[c.horas_extras_50 && `${h(c.horas_extras_50)} h a 50%`, c.horas_extras_100 && `${h(c.horas_extras_100)} h a 100%`].filter(Boolean).join(' + ')}</div> : null}</td>
          <td className="num">{money(v.salario_bruto)}</td><td className="num">{nv(v.vale_alimentacao)}</td><td className="num neg">{nv(-(v.inss_empregado || 0))}</td>
          <td className="num">{l.fonte === 'contabilidade' ? <span className="neg">{nv(-(v.irrf || 0))}</span> : <Editavel ym={ym} l={l} campo="irrf" valor={ir(l)} salvo={salvo} />}</td>
          <td className="num neg">{nv(-(v.contribuicao || 0))}</td><td className="num neg">{nv(-(v.vt_desconto || 0))}</td><td className="num neg">{nv(-(v.adiantamento || 0))}</td>
          <td className="num"><Editavel ym={ym} l={l} campo="saldo" valor={v.saldo_salario} salvo={salvo} /></td></tr> })}
    </tbody>{L.length > 0 && <tfoot><tr><td>Total</td><td colSpan={5} /><td className="num">{money(tot(V('salario_bruto')))}</td><td className="num">{money(tot(V('vale_alimentacao')))}</td><td className="num">{money(-tot(V('inss_empregado')))}</td><td className="num">{money(-tot(ir))}</td>
      <td className="num">{money(-tot(V('contribuicao')))}</td><td className="num">{money(-tot(V('vt_desconto')))}</td><td className="num">{money(-tot(V('adiantamento')))}</td><td className="num"><b>{money(tot(V('saldo_salario')))}</b></td></tr></tfoot>}</table></div>
    <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>INSS pela tabela de 2026 (7,5% a 14%, teto R$ 8.475,55). IRRF pela tabela de 2026 com a redução da Lei 15.270/2025: até R$ 5.000 não paga, de R$ 5.000 a R$ 7.350 paga com redução. Falta sem justificativa tira também o descanso remunerado (DSR) do domingo da semana. Quando o extrato da contabilidade é importado, os valores reais substituem os calculados.</div>
  </>
}

// recibo de férias (4/12/2026): valor trocado à mão grava em rh_ferias.ajustes; vazio volta ao calculado
function EdFerias({ r, campo, salvo }) {
  const valor = r.valores[campo], ajustado = (r.ajustado || []).includes(campo)
  const [v, setV] = useState(String(valor ?? ''))
  useEffect(() => { setV(String(valor ?? '')) }, [valor])
  async function gravar(novo) {
    if (novo !== null && String(novo) === String(valor ?? '')) return
    try { await api('pessoas/folha/ferias', { method: 'PUT', body: { id: r.id, campo, valor: novo } }); salvo() } catch (e) { window.alert(e.message) }
  }
  return <div className="ed-val">
    <input type="number" step="0.01" value={v} className={ajustado ? 'on' : ''} title={ajustado ? 'Valor digitado. Clique em "calc." para voltar ao calculado.' : 'Calculado. Digite outro valor se a contabilidade calcular diferente.'}
      onChange={(e) => setV(e.target.value)} onBlur={() => gravar(v === '' ? null : v)} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} />
    {ajustado && <button className="link" onClick={() => gravar(null)}>calc.</button>}
  </div>
}

function Ferias({ d, salvo }) {
  const F = d.ferias || { pagar: [], gozo: [] }, L = F.pagar
  const tot = (k) => L.reduce((s, r) => s + (r.valores[k] || 0), 0)
  return <>
    <div className="grid g4" style={{ marginBottom: 12 }}>
      <Kpi label="Férias a pagar no mês" value={brl(tot('liquido'))} hint={L.length ? L.map((r) => `${r.nome.split(' ')[0]} em ${dateBR(r.pagamento)}`).join(' · ') : 'nenhuma'} />
      <Kpi label="INSS + IRRF retidos" value={brl(tot('inss') + tot('irrf'))} hint="vão nas guias do mês" />
      <Kpi label="FGTS das férias" value={brl(tot('fgts'))} hint="8% sobre férias + 1/3" />
      <Kpi label="De férias no mês" value={F.gozo.length} hint={F.gozo.map((g) => `${g.nome.split(' ')[0]} ${g.dias_no_mes} d`).join(' · ') || 'ninguém'} />
    </div>
    <div className="tablewrap"><table className="t folha-t"><thead><tr><th>Funcionário</th><th>Período</th><th className="num">Dias</th><th>Pagar até</th><th className="num">Salário</th>
      <th className="num" title="Salário ÷ 30 × dias">Férias</th><th className="num" title="Média de horas extras e adicionais do período aquisitivo (CLT art. 142 §5º). Digite se houver">+ Médias</th><th className="num">+ 1/3</th>
      <th className="num" title="Dias vendidos + 1/3, sem INSS e sem IR">+ Abono</th><th className="num">Bruto</th><th className="num">− INSS</th><th className="num">− IRRF</th><th className="num">Líquido</th></tr></thead><tbody>
      {L.map((r) => { const v = r.valores
        return <tr key={r.id}><td><b>{r.nome}</b> <span className="muted">· {r.empresa}</span></td><td>{dateBR(r.inicio)} a {dateBR(r.fim)}<div className="muted">volta {dateBR(r.retorno)}</div></td>
          <td className="num">{r.dias}{r.abono_dias ? <div className="muted">+ {r.abono_dias} vendidos</div> : null}</td><td><b>{dateBR(r.pagamento)}</b></td><td className="num">{money(r.salario)}</td>
          <td className="num"><EdFerias r={r} campo="ferias" salvo={salvo} /></td><td className="num"><EdFerias r={r} campo="medias" salvo={salvo} /></td><td className="num"><EdFerias r={r} campo="terco" salvo={salvo} /></td>
          <td className="num">{nv((v.abono || 0) + (v.terco_abono || 0))}</td><td className="num">{money(v.bruto)}</td>
          <td className="num"><EdFerias r={r} campo="inss" salvo={salvo} /></td><td className="num"><EdFerias r={r} campo="irrf" salvo={salvo} /></td><td className="num"><b>{money(v.liquido)}</b></td></tr> })}
      {!L.length && <tr><td colSpan={13} className="muted" style={{ padding: 14 }}>Nenhuma férias para pagar neste mês. Programe em RH e Pessoas › Férias.</td></tr>}
    </tbody>{L.length > 0 && <tfoot><tr><td>Total</td><td colSpan={8} /><td className="num">{money(tot('bruto'))}</td><td className="num">{money(-tot('inss'))}</td><td className="num">{money(-tot('irrf'))}</td><td className="num"><b>{money(tot('liquido'))}</b></td></tr></tfoot>}</table></div>
    <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>Pagamento até 2 dias antes do início (CLT art. 145); se cair em fim de semana ou feriado, no dia útil anterior. Férias = salário ÷ 30 × dias, mais 1/3 (Constituição art. 7º, XVII). INSS sobre férias + 1/3; IRRF calculado separado do salário do mês. No mês das férias o saldo de salário paga só os dias fora delas (mês de 30 dias); quem está de férias no dia 15 recebe o vale só desses dias. A conta a pagar sai em Resumo e contas a pagar, junto com a folha deste mês. Quando o extrato da contabilidade é importado, o saldo segue o valor dela.</div>
  </>
}

function Estagio({ d, ym, salvo }) {
  const L = d.linhas.filter((l) => l.tipo === 'ESTAGIARIO')
  const tot = (f) => L.reduce((s, l) => s + f(l), 0), pm = prox(ym)
  const ext = (l) => (l.verbas.horas_extras_50 || 0) + (l.verbas.horas_extras_100 || 0)
  return <>
    <div className="grid g4" style={{ marginBottom: 12 }}>
      <Kpi label="Bolsas a pagar" value={brl(tot((l) => (l.rescisao ? 0 : l.verbas.remuneracao || 0)))} hint={`dia ${dia(pm, d.regras_dias.saldo)}`} />
      <Kpi label="VT do mês seguinte" value={brl(tot((l) => l.verbas.vt_a_pagar || 0))} />
      <Kpi label="Estagiários" value={L.length} />
    </div>
    <div className="tablewrap"><table className="t folha-t"><thead><tr><th>Estagiário</th><th className="num" title="Dias úteis + feriados de segunda a sexta (remunerados), dentro do vínculo">Dias do mês</th><th className="num">Trabalhou</th><th className="num">Faltas</th><th className="num">Atraso</th><th className="num">Extras (h)</th>
      <th className="num">Bolsa</th><th className="num">− Faltas</th><th className="num">− Atraso</th><th className="num">+ Extras</th><th className="num">A pagar</th></tr></thead><tbody>
      {L.map((l) => { const c = l.contagem, v = l.verbas
        return <tr key={l.funcionario.id}><td><b>{l.funcionario.nome}</b> <span className="muted">· {l.funcionario.empresa}</span><Pendencia l={l} /></td>
          <td className="num"><DiasPagos c={c} /></td><td className="num">{c.presentes}</td><td className={'num' + (c.faltas ? ' neg' : '')}>{c.faltas || ''}</td><td className="num">{hm(c.atraso_min)}</td><td className="num">{h(c.horas_extras)}</td>
          <td className="num">{nv(v.salario_base)}</td><td className="num neg">{nv(v.desconto_faltas)}</td><td className="num neg">{nv(v.desconto_atraso)}</td><td className="num">{nv(ext(l))}</td>
          <td className="num"><Editavel ym={ym} l={l} campo="remuneracao" valor={v.remuneracao} salvo={salvo} /></td></tr> })}
      {!L.length && <tr><td colSpan={11} className="muted" style={{ padding: 14 }}>Nenhum estagiário neste mês.</td></tr>}
    </tbody>{L.length > 0 && <tfoot><tr><td>Total</td><td colSpan={9} /><td className="num"><b>{money(tot((l) => l.verbas.remuneracao || 0))}</b></td></tr></tfoot>}</table></div>
  </>
}

export default function FolhaPagamento() {
  const { ano, mesFech, bump, go } = useApp()
  const [aba, setAba] = useState(() => { try { return localStorage.getItem('aba_folha') || 'coop' } catch { return 'coop' } })
  // 4/12/2026 (usuário): a folha abre e acompanha o Ano / Fechamento escolhidos no alto da tela
  const [ym, setYm] = useState(() => [Number(ano), Number(mesFech)])
  useEffect(() => { setYm([Number(ano), Number(mesFech)]) }, [ano, mesFech])
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  const [toast, setToast] = useToast()
  const load = useCallback(() => Promise.all([api(`pessoas/folha?ano=${ym[0]}&mes=${ym[1]}`), api('params')])
    .then(([f, p]) => { setErro(''); setD({ ...f, regras_dias: { adiant: p.folha_dia_adiantamento || 15, saldo: p.folha_dia_saldo || 5, coop: p.folha_dia_cooperados || 5, flash: p.folha_dia_fechamento_flash || 25, encargos: p.folha_dia_encargos || 20 } }) })
    .catch((e) => setErro(e.message)), [ym])
  useEffect(() => { load() }, [load])
  const ir = (a) => {
    const mapa = { fechamento: 'resumo', folha: 'completa', rateio: 'rateio' }
    if (mapa[a]) { setAba(mapa[a]); return }
    try { localStorage.setItem('aba_rh', a) } catch { /* ok */ }
    go('rh')
  }
  const mudar = (a) => { setAba(a); try { localStorage.setItem('aba_folha', a) } catch { /* ok */ } }
  const salvo = (m) => { if (m) setToast(m); bump(); load() }
  const mover = (k) => setYm(([y, m]) => { const t = y * 12 + (m - 1) + k; return [Math.floor(t / 12), (t % 12) + 1] })
  const propria = ['coop', 'flash', 'adiant', 'saldo', 'ferias', 'estagio'].includes(aba)
  return <div>
    <Tabs value={aba} onChange={mudar} tabs={ABAS} />
    {propria && <div className="row" style={{ marginBottom: 12 }}>
      <div className="row" style={{ gap: 4 }}><button className="btn sm" onClick={() => mover(-1)} aria-label="Mês anterior">‹</button><b className="pres-mes">Folha de {MESES_LONGOS[ym[1] - 1]} {ym[0]}</b><button className="btn sm" onClick={() => mover(1)} aria-label="Próximo mês">›</button></div>
      {['adiant', 'saldo'].includes(aba) && <ImportarContabil salvo={() => salvo()} />}
      <span className="spacer" /><span className="muted">Valores do Controle de presença. Para uma exceção, digite outro valor no campo.</span></div>}
    {propria && erro && <div className="err">{erro}</div>}
    {propria && !d && !erro && <div className="empty">Carregando…</div>}
    {propria && d && <>
      {aba === 'coop' && <Cooperados d={d} ym={ym} salvo={salvo} />}{aba === 'flash' && <Flash d={d} ym={ym} salvo={salvo} />}
      {aba === 'adiant' && <Adiantamento d={d} ym={ym} salvo={salvo} />}{aba === 'saldo' && <Saldo d={d} ym={ym} salvo={salvo} />}
      {aba === 'estagio' && <Estagio d={d} ym={ym} salvo={salvo} />}{aba === 'ferias' && <Ferias d={d} salvo={salvo} />}
    </>}
    {aba === 'resumo' && <Fechamento ir={ir} salvo={salvo} />}
    {aba === 'rateio' && <Rateio />}
    {aba === 'completa' && <Folha salvo={salvo} />}
    {toast}
  </div>
}
