// Fluxo de caixa de planejamento (26/11/2026): quanto precisa ter em caixa e quanto precisa vender no próximo mês
// (ou nos 3 próximos). A conta fica escrita na tela, linha a linha. Cálculo em backend/lumeris/planejamento.py.
import { Fragment, useEffect, useState } from 'react'
import { api, brl, dateBR, MESES_LONGOS, pct, useApp, colunasCartoes } from '../lib'
import PlanejamentoOrigem from '../components/PlanejamentoOrigem'
import { BotaoImprimir, TituloImpressao } from './RelatoriosAbas'
import '../relatorios.css'

// grupo da tabela "quanto vender" → linha do painel de origem
const CHAVE_GRUPO = { fixos: 'fixos', recorrentes: 'recorrentes', parcelas: 'parcelas', impostos: 'impostos', vendas_fechadas: 'vendas', outras: 'outras' }
const nomeMes = (ym) => { const [a, m] = ym.split('-'); return `${MESES_LONGOS[Number(m) - 1].toLowerCase()}/${a}` }

export default function Planejamento() {
  const { visao, refreshKey, meta, reloadMeta } = useApp()
  const hojeIso = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
  const [h, setH] = useState(1)
  const [dataRef, setDataRef] = useState(hojeIso)     // 1º/12/2026: o relatório como estava neste dia
  const [res, setRes] = useState(Number(meta.params.fluxo_reserva_meses) || 1)
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  const [aberto, setAberto] = useState(null)
  const [painel, setPainel] = useState(null)        // linha da conta aberta no painel lateral
  useEffect(() => {
    setErro('')
    api(`planejamento?visao=${visao}&horizonte=${h}&reserva=${res}&data=${dataRef || hojeIso}`).then(setD).catch((e) => setErro(e.message))
  }, [visao, h, res, dataRef, refreshKey])
  async function mudaReserva(n) {
    setRes(n)
    try { await api('params', { method: 'PUT', body: { fluxo_reserva_meses: String(n) } }); reloadMeta() } catch { /* só a preferência */ }
  }
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const per = d.periodo.length === 1 ? nomeMes(d.periodo[0]) : `${nomeMes(d.periodo[0])} a ${nomeMes(d.periodo[d.periodo.length - 1])}`
  const ini = nomeMes(d.periodo[0])
  const atual = d.horizonte === 0
  const rotSaldo = atual ? `Saldo em ${dateBR(d.data_referencia)}` : `Saldo previsto em 1º de ${ini}`
  const pv = d.previsto
  const sobra = d.falta <= 0
  // linha da conta; com k, a linha abre o painel com o que forma o valor
  const L = (op, rot, v, cls = '', dica = null, k = null) => <tr className={cls + (k ? ' clica-linha' : '')} onClick={k ? () => setPainel(k) : undefined} title={k ? 'Ver de onde vem este valor' : undefined}>
    <td className="op">{op}</td><td>{rot}{k && <span className="ver"> ver origem</span>}{dica && <div className="muted" style={{ fontSize: 11.5 }}>{dica}</div>}</td><td className="num">{v}</td></tr>
  const soma = (k) => d.meses.reduce((s, m) => s + (m[k] || 0), 0)
  const fixosLanc = soma('fixos_lancados'), fixosUs = soma('fixos_usados'), outras = soma('outras_saidas')
  const mesesRec = d.recorrentes.meses.length
  const vg = d.vendas_por_grupo
  const vbrl = (v) => (v != null ? brl(v) : 'sem histórico')
  const totSaida = vg.grupos.reduce((s, g) => s + g.valor, 0)
  const totBruta = d.taxa_caixa ? vg.grupos.reduce((s, g) => s + (g.venda_bruta || 0), 0) : null
  // 30/11/2026: resultado em cartões; o cartão leva ao bloco que explica o número
  const metaCobre = vg.alvo_com_reserva_mes == null || d.meta_vendas >= vg.alvo_com_reserva_mes
  const cartoes = [
    [rotSaldo, brl(d.saldo_inicio), atual ? 'contas correntes no dia, com as contas vencidas' : 'contas correntes + a receber − a pagar até o fim do mês', 'bloco-conta', d.saldo_inicio < 0 ? 'mal' : ''],
    ['Saídas previstas', brl(d.saidas), `em ${per}: fixos, variáveis, parcelas, impostos e vendas fechadas`, 'bloco-vender'],
    ['Recebimentos contratados', brl(d.entradas_contratadas), 'parcelas de projetos já vendidos no período', 'bloco-conta'],
    [sobra ? 'Sobra de caixa' : 'Falta de caixa', brl(Math.abs(d.falta)), `já com a reserva de ${d.reserva_meses} ${d.reserva_meses === 1 ? 'mês' : 'meses'}`, 'bloco-conta', sobra ? 'ok' : 'mal'],
    ['Venda para não ficar negativo, por mês', vbrl(vg.alvo_sem_reserva_mes), 'o mínimo para a operação se pagar sem gastar o caixa', 'bloco-alvo-mes',
      vg.alvo_sem_reserva_mes != null && d.meta_vendas < vg.alvo_sem_reserva_mes ? 'mal' : ''],
    ['Venda com a reserva, por mês', vbrl(vg.alvo_com_reserva_mes), `o mínimo + a reserva formada em ${vg.reserva_em_meses} meses`, 'bloco-alvo-mes',
      vg.alvo_com_reserva_mes != null && d.meta_vendas < vg.alvo_com_reserva_mes ? 'mal' : ''],
    ['Meta de vendas do mês', brl(d.meta_vendas), metaCobre ? 'cobre a venda com a reserva' : 'abaixo da venda com a reserva', 'bloco-alvo-mes', metaCobre ? 'ok' : 'mal'],
    ['Ponto de equilíbrio', d.ponto_equilibrio != null ? brl(d.ponto_equilibrio) : 'sem histórico', 'venda do mês para não dar prejuízo', 'bloco-como'],
  ]
  function irPara(id) {
    const el = document.getElementById(id)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    el.classList.remove('bloco-alvo'); void el.offsetWidth; el.classList.add('bloco-alvo')
  }
  return (
    <div className="rel-pagina">
      <div className="filtros-rel">
        <label>Data<input type="date" value={dataRef} max={hojeIso} onChange={(e) => setDataRef(e.target.value)} /></label>
        <label className="largo">Período<span className="seg">{[[0, 'Mês atual'], [1, 'Próximo mês'], [3, 'Próximos 3 meses']].map(([v, l]) => <button key={v} className={h === v ? 'on' : ''} onClick={() => setH(v)}>{l}</button>)}</span></label>
        <label className="largo">Reserva de segurança<span className="seg">{[1, 3, 6].map((v) => <button key={v} className={res === v ? 'on' : ''} onClick={() => mudaReserva(v)}>{v} {v === 1 ? 'mês' : 'meses'}</button>)}</span></label>
        <label title="Troque no seletor Total / Iluminar / Lumeris do topo">Empresa<span className="fixo">{visao === 'TOTAL' ? 'Iluminar e Lumeris' : visao === 'ILUMINAR' ? 'Iluminar' : 'Lumeris'}</span></label>
        <div className="rel-acao"><BotaoImprimir /></div>
      </div>
      <TituloImpressao>Fluxo de Planejamento · {per} · posição de {dateBR(d.data_referencia)} · reserva de {res} {res === 1 ? 'mês' : 'meses'} · {visao === 'TOTAL' ? 'Iluminar e Lumeris' : visao === 'ILUMINAR' ? 'Iluminar' : 'Lumeris'}</TituloImpressao>
      <div className="cartoes-venda cartoes-plan folga" style={{ '--cols': colunasCartoes(cartoes.length) }}>
        {cartoes.map(([rot, valor, nota, alvo, cls]) => <button key={rot} className={'cartao-venda ' + (cls || '')} onClick={() => irPara(alvo)} title="Ir para a explicação">
          <small>{rot}</small><b>{valor}</b><span className="cv-nota">{nota}</span></button>)}
      </div>
      {atual && pv && <div className="card" id="bloco-previsto" style={{ marginBottom: 16 }}>
        <h2>Previsto × atual · {per}</h2>
        <div className="sub">Previsto: o plano de {per} calculado em {dateBR(pv.data)}, último dia do mês anterior. Atual: o mesmo cálculo em {dateBR(d.data_referencia)}.</div>
        <div className="tablewrap"><table className="t"><thead><tr><th>Linha</th><th className="num">Previsto em {dateBR(pv.data)}</th><th className="num">Atual</th><th className="num">Diferença</th></tr></thead><tbody>
          {[['Saldo no início', pv.saldo_inicio, d.saldo_inicio], ['Custos fixos', pv.fixos_usados, d.meses[0].fixos_usados],
            ['Variáveis recorrentes', pv.recorrentes_usados, d.meses[0].recorrentes_usados], ['Parcelamentos', pv.parcelas, d.meses[0].parcelas],
            ['Impostos das notas', pv.impostos_usados, d.meses[0].impostos_usados], ['Custos das vendas já fechadas', pv.vendas_usadas, d.meses[0].vendas_usadas],
            ['Outras contas lançadas', pv.outras_saidas, d.meses[0].outras_saidas], ['Total de saídas', pv.saidas, d.saidas],
            ['Recebimentos contratados', pv.entradas_contratadas, d.entradas_contratadas], ['Caixa necessário', pv.caixa_necessario, d.caixa_necessario],
            ['Falta (+) ou sobra (−) de caixa', pv.falta, d.falta], ['Venda com a reserva, por mês', pv.alvo_com_reserva_mes, d.vendas_por_grupo.alvo_com_reserva_mes]]
            .map(([rot, a, b]) => <tr key={rot}><td>{rot}</td><td className="num">{a == null ? '–' : brl(a)}</td><td className="num">{b == null ? '–' : brl(b)}</td>
              <td className="num">{a == null || b == null ? '–' : <span className={b - a < 0 ? 'neg' : ''}>{brl(b - a)}</span>}</td></tr>)}
        </tbody></table></div>
      </div>}
      <div className="card" id="bloco-alvo-mes" style={{ marginBottom: 16 }}>
        <h2>Quanto vender por mês</h2>
        <div className="sub">O alvo de venda de todo mês, mesmo quando o caixa de hoje cobre o período. Os custos que existem com ou sem venda (fixos, variáveis recorrentes e parcelamentos) precisam ser pagos por venda nova; os impostos e os custos das vendas já fechadas ficam fora, porque os recebimentos dessas vendas já os pagam. A reserva de segurança é formada aos poucos, em {vg.reserva_em_meses} meses.</div>
        <table className="rel-conta"><tbody>
          {L('', 'Custos fixos médios por mês', brl(d.fixos_medio), '', null, 'fixos')}
          {L('+', 'Variáveis recorrentes médios por mês', brl(d.recorrentes_medio), '', null, 'recorrentes')}
          {L('+', 'Parcelamentos por mês', brl(vg.parcelas_mes), '', null, 'parcelas')}
          {L('=', 'Custos que a venda precisa pagar todo mês', brl(vg.estrutura_mes), 'res')}
          {L('÷', 'Margem de contribuição', d.margem != null ? pct(d.margem) : '–', '', 'Do que se vende, o que sobra depois do custo do projeto e dos impostos da nota.', 'taxa')}
          {L('=', 'Venda para não ficar negativo', vbrl(vg.alvo_sem_reserva_mes), 'res',
            vg.alvo_sem_reserva_mes > (vg.venda_minima_mes || 0) + 0.5 ? `A falta de caixa do período pede mais que o mínimo (${vbrl(vg.venda_minima_mes)}): vale o maior.` : null)}
          {L('+', `Reserva de ${brl(d.reserva)} formada em ${vg.reserva_em_meses} meses, ÷ margem`, vbrl(vg.venda_reserva_mes))}
          {L('=', 'Venda com a reserva', vbrl(vg.alvo_com_reserva_mes), 'res ' + (metaCobre ? 'ok' : 'mal'),
            `${metaCobre ? 'A meta de ' + brl(d.meta_vendas) + ' cobre.' : 'Acima da meta de ' + brl(d.meta_vendas) + '.'}${vg.alvo_com_reserva_mes > (vg.alvo_sem_reserva_mes || 0) + (vg.venda_reserva_mes || 0) + 0.5 ? ' A falta de caixa do período com a reserva pede mais: vale o maior.' : ''}`)}
        </tbody></table>
      </div>
      <div className="card" id="bloco-vender" style={{ marginBottom: 16 }}>
        <h2>Quanto vender para pagar cada grupo</h2>
        <div className="sub">Para o caixa não ficar negativo em {per}. Cada R$ 1 vendido deixa {d.taxa_caixa ? pct(d.taxa_caixa) : '–'} de caixa dentro do período (o que entra no prazo, menos o custo e o imposto da própria venda). Por isso a venda que paga um grupo é a saída do grupo ÷ {d.taxa_caixa ? pct(d.taxa_caixa) : '–'}. O saldo previsto em 1º de {ini} e os recebimentos já contratados ({brl(vg.cobertura)}) pagam {pct(vg.fator_coberto)} de cada grupo; a última coluna é a venda que ainda falta depois disso.</div>
        <div className="tablewrap"><table className="t"><thead><tr><th>Grupo</th><th className="num">Saída no período</th><th className="num">Venda para pagar o grupo inteiro</th>
          {h === 3 && <th className="num">Por mês</th>}<th className="num">Venda que falta, depois do caixa</th>{h === 3 && <th className="num">Por mês</th>}</tr></thead><tbody>
          {vg.grupos.map((g) => <tr key={g.grupo} className={CHAVE_GRUPO[g.grupo] ? 'clica-linha' : ''} onClick={CHAVE_GRUPO[g.grupo] ? () => setPainel(CHAVE_GRUPO[g.grupo]) : undefined}>
            <td>{g.rotulo}{CHAVE_GRUPO[g.grupo] && <span className="ver"> ver origem</span>}</td><td className="num">{brl(g.valor)}</td>
            <td className="num"><b>{vbrl(g.venda_bruta)}</b></td>{h === 3 && <td className="num">{vbrl(g.venda_bruta_mes)}</td>}
            <td className="num">{vbrl(g.venda)}</td>{h === 3 && <td className="num">{vbrl(g.venda_mes)}</td>}</tr>)}
          <tr className="res"><td>Total dos grupos</td><td className="num">{brl(totSaida)}</td><td className="num">{vbrl(totBruta)}</td>{h === 3 && <td className="num">{vbrl(totBruta != null ? totBruta / 3 : null)}</td>}
            <td className="num">{vbrl(vg.venda_sem_reserva)}</td>{h === 3 && <td className="num">{vbrl(vg.venda_sem_reserva != null ? vg.venda_sem_reserva / 3 : null)}</td>}</tr>
          <tr><td>Menos o que o caixa e os recebimentos já pagam</td><td className="num">{brl(Math.min(Math.max(vg.cobertura, 0), totSaida))}</td><td className="num">− {vbrl(vg.abatimento_caixa)}</td>{h === 3 && <td />}<td />{h === 3 && <td />}</tr>
          <tr className="res mal"><td>Venda para o caixa não ficar negativo</td><td /><td className="num">{vbrl(vg.venda_sem_reserva)}</td>{h === 3 && <td className="num">{vbrl(vg.venda_sem_reserva != null ? vg.venda_sem_reserva / 3 : null)}</td>}<td />{h === 3 && <td />}</tr>
          <tr><td>Reserva de segurança ({d.reserva_meses} {d.reserva_meses === 1 ? 'mês' : 'meses'}){vg.falta_reserva < d.reserva && <div className="nf">parte já paga pela sobra de caixa</div>}</td>
            <td className="num">{brl(vg.falta_reserva)}</td><td className="num">{vbrl(vg.venda_reserva)}</td>{h === 3 && <td className="num">{vbrl(vg.venda_reserva != null ? vg.venda_reserva / 3 : null)}</td>}<td />{h === 3 && <td />}</tr>
          <tr className="res"><td>Venda com a reserva</td><td /><td className="num">{vbrl(d.venda_necessaria_total)}</td>{h === 3 && <td className="num">{vbrl(d.venda_necessaria_mes)}</td>}<td />{h === 3 && <td />}</tr>
        </tbody></table></div>
      </div>
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 3fr) minmax(0, 2fr)', gap: 16, alignItems: 'start' }}>
        <div className="card" id="bloco-conta">
          <h2>A conta de {per}</h2>
          <div className="sub">{visao === 'TOTAL' ? 'Iluminar e Lumeris juntas.' : visao + '.'} Valores de {dateBR(d.hoje)}{d.hoje !== d.hoje_real ? ', com os lançamentos de hoje' : ''}.</div>
          <table className="rel-conta"><tbody>
            {L('', 'Saldo das contas correntes hoje', brl(d.saldo_hoje), '', 'Só contas correntes: saldo da API do banco quando existir; senão, o da conciliação bancária. Aplicações ficam fora.', 'saldo')}
            {L('+', 'A receber até o fim deste mês', brl(d.ate_inicio.receber), '', 'Parcelas de clientes com data de hoje até o fim do mês.', 'receber_mes')}
            {L('−', 'A pagar até o fim deste mês, com as vencidas', brl(d.ate_inicio.pagar + d.ate_inicio.pagar_vencido), '', 'Contas a pagar em aberto até o fim do mês, inclusive as já vencidas.', 'pagar_mes')}
            {L('=', rotSaldo, brl(d.saldo_inicio), 'res')}
            <tr><td colSpan={3} style={{ border: 0, height: 10 }} /></tr>
            {L('', 'Custos fixos', brl(fixosUs), '', `O maior entre a média dos últimos meses (${brl(d.fixos_medio)} por mês) e o que já está lançado (${brl(fixosLanc)}).`, 'fixos')}
            {L('+', 'Custos variáveis recorrentes', brl(soma('recorrentes_usados')), '', `Combustível, veículos, pedágio, tarifas, EPI e outros: média de ${mesesRec} ${mesesRec === 1 ? 'mês' : 'meses'} (${brl(d.recorrentes_medio)} por mês).`, 'recorrentes')}
            {L('+', 'Parcelamentos', brl(soma('parcelas')), '', 'Parcelas do modelo do mês até a última, como a compra da sociedade e o ponto do estoque.', 'parcelas')}
            {L('+', 'Impostos das notas', brl(soma('impostos_usados')), '', `ISS, PIS/COFINS e DAS das notas do mês anterior: emitidas, previstas pelos projetos (início + ${d.execucao_dias} dias) e boletos da preventiva.`, 'impostos')}
            {L('+', 'Custos das vendas já fechadas', brl(soma('vendas_usadas')), '', 'Kit, terceirizados, material, ART e comissão que ainda faltam pagar nos projetos não executados.', 'vendas')}
            {outras > 0 && L('+', 'Outras contas a pagar já lançadas', brl(outras), '', 'Contas lançadas no período que não entram nos grupos acima.', 'outras')}
            {L('−', 'Recebimentos já contratados no período', brl(d.entradas_contratadas), '', 'Parcelas de projetos com data no período. As atrasadas ficam fora da conta.', 'contratados')}
            {L('+', `Reserva de segurança (${d.reserva_meses} ${d.reserva_meses === 1 ? 'mês' : 'meses'})`, brl(d.reserva), '', `(Custos fixos + variáveis recorrentes) × ${d.reserva_meses}.`, 'reserva')}
            {L('=', 'Caixa necessário no início do período', brl(d.caixa_necessario), 'res', null, 'necessario')}
            <tr><td colSpan={3} style={{ border: 0, height: 10 }} /></tr>
            {L('', sobra ? 'Sobra: saldo previsto acima do necessário' : 'Falta: necessário acima do saldo previsto', brl(Math.abs(d.falta)), 'res ' + (sobra ? 'ok' : 'mal'), null, 'necessario')}
            {!sobra && <>
              {L('÷', 'Parte de cada R$ 1 vendido que vira caixa no período', d.taxa_caixa ? pct(d.taxa_caixa) : '–', '',
                `Recebido no período (${pct(d.parte_recebida)}, pelo histórico das vendas) × margem de contribuição (${d.margem != null ? pct(d.margem) : '–'}).`, 'taxa')}
              {L('=', h === 1 ? 'Venda a fechar no mês' : 'Venda a fechar por mês', d.venda_necessaria_mes != null ? brl(d.venda_necessaria_mes) : 'sem histórico', 'res mal',
                h === 3 && d.venda_necessaria_total != null ? `${brl(d.venda_necessaria_total)} nos 3 meses.` : null, 'venda')}
            </>}
            {L('', 'Meta de vendas do mês', brl(d.meta_vendas), d.meta_cobre === false ? 'mal' : '',
              d.meta_cobre === false ? 'A meta fica abaixo da venda necessária.' : 'A meta cobre a venda necessária. Troque o valor em Parâmetros.')}
          </tbody></table>
          {sobra && <p className="rel-explica" style={{ marginTop: 10 }}>O caixa previsto cobre as saídas e a reserva sem venda nova. Ainda assim, para o resultado do mês não ficar negativo, a venda precisa chegar ao ponto de equilíbrio ao lado.</p>}
        </div>
        <div className="card" id="bloco-como">
          <h2>Como ler</h2>
          <div className="rel-explica">
            <p><b>Não é o ponto de equilíbrio.</b> O ponto de equilíbrio ({d.ponto_equilibrio != null ? <b>{brl(d.ponto_equilibrio)} por mês</b> : 'sem histórico'}) é a venda que paga os custos fixos com a margem de contribuição: diz se o mês dá lucro. A conta ao lado olha para o dinheiro: quanto já existe no banco, o que já está para entrar e sair, a reserva escolhida e o prazo em que a venda vira caixa.</p>
            <p><b>Margem de contribuição</b> ({d.margem != null ? pct(d.margem) : '–'}): do que se vende, quanto sobra depois do custo do projeto e dos impostos da nota. {d.fonte_margem === 'projetos'
              ? `Vem dos ${d.projetos.medidas.instalacao.projetos} projetos de instalação executados no último ano.` : 'Sem projetos executados suficientes, vem da DRE.'} Os custos que não dependem de venda (fixos, recorrentes e parcelas) entram como saída do mês, não na margem.</p>
            <p><b>Venda que vira caixa</b>: das vendas passadas (pela data de início), {pct(d.conversao.mes0)} entrou no mesmo mês, {pct(d.conversao.ate_mes1)} até o mês seguinte e {pct(d.conversao.ate_mes2)} até o terceiro.{d.conversao.estimado.some(Boolean) ? ' Sem histórico suficiente em algum prazo: usado valor de referência.' : ''}</p>
            <p><b>Custos fixos</b>: média dos últimos {d.historico.meses_fixos} {d.historico.meses_fixos === 1 ? 'mês fechado' : 'meses fechados'} ({brl(d.fixos_medio)} por mês). As médias só usam meses já fechados: o mês corrente entra a partir do dia 1º do mês seguinte.</p>
            {d.receber_vencido_fora > 0 && <p><b>Recebimentos atrasados</b> de {brl(d.receber_vencido_fora)} ficaram fora da conta. Se entrarem, sobra esse valor a mais. <button className="link" onClick={() => setPainel('vencidos')}>Ver quais são</button></p>}
            <p className="muted">Os saldos vêm do bloco Banco. Se um saldo inicial estiver errado, esta conta erra junto.</p>
          </div>
        </div>
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <h2>Mês a mês</h2>
        <div className="tablewrap"><table className="t"><thead><tr><th>Mês</th><th className="num">Fixos</th><th className="num">Variáveis recorrentes</th><th className="num">Parcelamentos</th><th className="num">Impostos</th><th className="num">Vendas fechadas</th><th className="num">Outras</th><th className="num">Total de saídas</th><th className="num">Recebimentos contratados</th><th /></tr></thead><tbody>
          {d.meses.map((m) => <Fragment key={m.mes}>
            <tr><td>{nomeMes(m.mes)}</td><td className="num">{brl(m.fixos_usados)}</td><td className="num">{brl(m.recorrentes_usados)}</td><td className="num">{brl(m.parcelas)}</td>
              <td className="num">{brl(m.impostos_usados)}</td><td className="num">{brl(m.vendas_usadas)}</td><td className="num">{brl(m.outras_saidas)}</td>
              <td className="num"><b>{brl(m.saidas)}</b></td><td className="num">{brl(m.entradas_contratadas)}</td>
              <td><button className="btn sm" onClick={() => setAberto(aberto === m.mes ? null : m.mes)}>{aberto === m.mes ? 'Fechar' : 'Ver lançamentos'}</button></td></tr>
            {aberto === m.mes && <tr><td colSpan={10} style={{ background: 'var(--line-2)' }}>
              <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div><b>A receber</b><table className="t"><tbody>{m.itens_receber.map((x, i) => <tr key={i}><td>{dateBR(x.data)}</td><td>{x.cliente || x.descricao}</td><td className="num">{brl(x.valor)}</td></tr>)}
                  {!m.itens_receber.length && <tr><td className="muted">Nada lançado.</td></tr>}</tbody></table></div>
                <div><b>A pagar</b><table className="t"><tbody>{m.itens_pagar.map((x, i) => <tr key={i}><td>{dateBR(x.data)}</td><td>{x.descricao}{x.fixo ? ' (fixo)' : ''}</td><td className="num">{brl(x.valor)}</td></tr>)}
                  {!m.itens_pagar.length && <tr><td className="muted">Nada lançado.</td></tr>}</tbody></table></div>
              </div></td></tr>}
          </Fragment>)}
        </tbody></table></div>
      </div>
      {painel && <PlanejamentoOrigem k={painel} d={d} per={per} ini={ini} onClose={() => setPainel(null)} />}
    </div>
  )
}
