// Fluxo de planejamento (26/11/2026): painel lateral com a origem de cada linha da conta, como na DRE clicável.
import { useEffect } from 'react'
import { brl, dateBR, MESES_LONGOS, pct } from '../lib'
import '../relatorios.css'

const nomeMes = (ym) => { const [a, m] = ym.split('-'); return `${MESES_LONGOS[Number(m) - 1].toLowerCase()}/${a}` }

function Lista({ itens, vazio = 'Nada lançado.' }) {
  if (!itens.length) return <div className="muted">{vazio}</div>
  return <table className="t"><thead><tr><th>Data</th><th>Descrição</th><th>Empresa</th><th className="num">Valor</th></tr></thead><tbody>
    {itens.map((x, i) => <tr key={i}><td>{dateBR(x.data)}</td>
      <td>{x.cliente || x.descricao}{x.cliente && x.descricao && x.cliente !== x.descricao ? <div className="nf">{x.descricao}</div> : null}
        {x.vencido || x.status === 'Vencido' ? <div className="nf">vencida</div> : null}{x.fixo ? <div className="nf">custo fixo</div> : null}</td>
      <td>{x.empresa || ''}</td><td className="num">{brl(x.valor)}</td></tr>)}
    <tr className="res"><td colSpan={3}>Total</td><td className="num">{brl(itens.reduce((s, x) => s + (x.valor || 0), 0))}</td></tr>
  </tbody></table>
}

function Conta({ linhas }) {
  return <table className="rel-conta"><tbody>
    {linhas.map(([op, rot, v, cls], i) => <tr key={i} className={cls || ''}><td className="op">{op}</td><td>{rot}</td><td className="num">{v}</td></tr>)}
  </tbody></table>
}

export default function PlanejamentoOrigem({ k, d, per, ini, onClose }) {
  useEffect(() => { const f = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f) }, [onClose])
  const o = d.origem
  const pagar = d.meses.flatMap((m) => m.itens_pagar), receber = d.meses.flatMap((m) => m.itens_receber)
  const soma = (k) => d.meses.reduce((s, m) => s + (m[k] || 0), 0)
  const fixos = soma('fixos_usados'), outras = soma('outras_saidas')
  const recor = soma('recorrentes_usados'), parcelas = soma('parcelas'), impostos = soma('impostos_usados'), vendas = soma('vendas_usadas')
  const hist = d.historico.detalhe, c = d.conversao, rec = d.recorrentes, pj = d.projetos
  const varios = d.meses.length > 1
  // por mês: estimado × lançado e qual valeu
  const PorMes = ({ est, media, lanc, usado, rotEst }) => <table className="t"><thead><tr><th>Mês</th><th className="num">{rotEst}</th><th className="num">Já lançado</th><th className="num">Usado (o maior)</th></tr></thead><tbody>
    {d.meses.map((m) => <tr key={m.mes}><td>{nomeMes(m.mes)}</td><td className="num">{brl(est ? m[est] : media)}</td><td className="num">{brl(m[lanc])}</td><td className="num">{brl(m[usado])}</td></tr>)}
  </tbody></table>
  const doGrupo = (g) => pagar.filter((x) => x.grupo === g)
  const itensMes = (k) => d.meses.flatMap((m) => m[k].map((x) => ({ ...x, mes: m.mes })))
  const reservaTxt = `${d.reserva_meses} ${d.reserva_meses === 1 ? 'mês' : 'meses'}`

  const P = {
    saldo: ['Saldo das contas correntes hoje', brl(d.saldo_hoje), <>
      <div className="regra">Só as contas do tipo "Conta corrente" no Banco. Quando a conta está ligada à API do banco, vale o último saldo informado pelo banco, mais o que entrou e saiu depois dele. Sem API, vale o saldo da conciliação bancária: saldo inicial cadastrado + extratos importados + baixas lançadas sem extrato, até hoje. Aplicações e investimentos ficam fora: são reserva, não dinheiro do dia a dia.</div>
      <table className="t"><thead><tr><th>Conta</th><th>Empresa</th><th>De onde vem</th><th className="num">Saldo hoje</th></tr></thead><tbody>
        {o.saldo.map((x, i) => <tr key={i}><td>{x.descricao}</td><td>{x.empresa}</td>
          <td>{x.fonte === 'banco' ? <>API do banco<div className="nf">saldo de {dateBR(x.data_banco)}</div></> : <>conciliação<div className="nf">saldo inicial {brl(x.saldo_inicial)} + extratos</div></>}</td>
          <td className="num"><span className={x.valor < 0 ? 'neg' : ''}>{brl(x.valor)}</span></td></tr>)}
        <tr className="res"><td colSpan={3}>Total</td><td className="num">{brl(d.saldo_hoje)}</td></tr>
      </tbody></table>
      {(o.saldo_fora || []).length > 0 && <>
        <div className="rotulo-sec">Fora da conta (aplicações, investimentos e caixa físico)</div>
        <table className="t"><thead><tr><th>Conta</th><th>Tipo</th><th className="num">Saldo hoje</th></tr></thead><tbody>
          {o.saldo_fora.map((x, i) => <tr key={i}><td>{x.descricao}<div className="nf">{x.empresa}</div></td><td>{x.tipo}</td><td className="num"><span className={x.valor < 0 ? 'neg' : ''}>{brl(x.valor)}</span></td></tr>)}
        </tbody></table></>}</>],
    receber_mes: ['A receber até o fim deste mês', brl(d.ate_inicio.receber), <>
      <div className="regra">Parcelas em aberto em Contas a receber, com data de hoje até o último dia deste mês. Elas entram no saldo com que {ini} começa. As já atrasadas ficam fora da conta.</div>
      <Lista itens={o.receber_mes} /></>],
    pagar_mes: ['A pagar até o fim deste mês, com as vencidas', brl(d.ate_inicio.pagar + d.ate_inicio.pagar_vencido), <>
      <div className="regra">Contas a pagar em aberto com data até o fim deste mês, inclusive as que já venceram e ainda não foram pagas ({brl(d.ate_inicio.pagar_vencido)} vencidas). Saem do saldo antes de o período começar.</div>
      <Lista itens={o.pagar_mes} /></>],
    fixos: ['Custos fixos', brl(fixos), <>
      <div className="regra">Em cada mês vale o maior entre a média dos custos fixos dos últimos 3 meses fechados ({brl(d.fixos_medio)} por mês) e o que já está lançado em Contas a pagar como custo fixo. São as linhas da DRE de natureza fixa: folha, cooperados, aluguel, contador, seguros, sistemas, energia e água.</div>
      <div className="rotulo-sec">Custos fixos por mês na DRE</div>
      <table className="t"><thead><tr><th>Mês</th><th className="num">Custos fixos</th><th>Entra na média?</th></tr></thead><tbody>
        {hist.map((x) => <tr key={x.mes}><td>{nomeMes(x.mes)}</td><td className="num">{brl(x.fixos)}</td><td>{x.usado_fixos ? 'sim' : 'não'}</td></tr>)}
        <tr className="res"><td>Média</td><td className="num">{brl(d.fixos_medio)}</td><td /></tr>
      </tbody></table>
      {varios && <><div className="rotulo-sec">Mês a mês</div><PorMes media={d.fixos_medio} lanc="fixos_lancados" usado="fixos_usados" rotEst="Média" /></>}
      <div className="rotulo-sec">Custos fixos já lançados no período</div>
      <Lista itens={doGrupo('fixo')} vazio="Nenhum lançado ainda: o modelo do mês cria as contas fixas no dia 1º. Por isso vale a média." /></>],
    recorrentes: ['Custos variáveis recorrentes', brl(recor), <>
      <div className="regra">Gastos que variam de valor mas acontecem todo mês, com ou sem venda: combustível, Ticket Log, manutenção de veículos, pedágio, rastreador, tarifas bancárias, EPI, rescisões e outras despesas operacionais. Entram pela média dos últimos meses fechados de cada linha; um gasto que aconteceu uma vez só fica diluído na média da sua linha. Em cada mês vale o maior entre essa média e o que já está lançado.</div>
      <table className="t"><thead><tr><th>Linha da DRE</th>{rec.meses.map((m) => <th key={m} className="num">{nomeMes(m)}</th>)}<th className="num">Média</th></tr></thead><tbody>
        {rec.linhas.map((l) => <tr key={l.codigo}><td>{l.nome}</td>{l.valores.map((v, i) => <td key={i} className="num">{brl(v)}</td>)}<td className="num">{brl(l.media)}</td></tr>)}
        <tr className="res"><td>Total</td>{rec.total.map((v, i) => <td key={i} className="num">{brl(v)}</td>)}<td className="num">{brl(d.recorrentes_medio)}</td></tr>
      </tbody></table>
      <div className="nf">As parcelas de parcelamento ficam fora desta média: elas têm a linha própria.</div>
      {varios && <><div className="rotulo-sec">Mês a mês</div><PorMes media={d.recorrentes_medio} lanc="recorrentes_lancados" usado="recorrentes_usados" rotEst="Média" /></>}
      <div className="rotulo-sec">Já lançados no período</div>
      <Lista itens={doGrupo('recorrente')} vazio="Nenhum lançado ainda: vale a média." /></>],
    parcelas: ['Parcelamentos', brl(parcelas), <>
      <div className="regra">Parcelas cadastradas no modelo do mês (Banco › Configurações › Modelo do mês) com o número da parcela, como a compra da sociedade (Marcelo Saldania) e o ponto do estoque novo. Cada uma entra até a última parcela, com o último valor pago. Quando a parcela do mês já está lançada em Contas a pagar, vale a lançada.</div>
      <div className="rotulo-sec">Parcelas previstas pelo modelo</div>
      <Lista itens={itensMes('itens_parcelas')} vazio="Nenhuma parcela a prever no período." />
      <div className="rotulo-sec">Parcelas já lançadas</div>
      <Lista itens={doGrupo('parcela')} vazio="Nenhuma lançada ainda." /></>],
    impostos: ['Impostos das notas', brl(impostos), <>
      <div className="regra">O imposto de uma nota é pago no mês seguinte ao da emissão: ISS e PIS/COFINS na Iluminar (Lucro Real) e DAS na Lumeris (Simples). Entram as notas já emitidas neste mês, os boletos da manutenção preventiva e os projetos a iniciar, em andamento ou atrasados, com a nota prevista para {d.execucao_dias} dias depois do início (ou hoje, se esse prazo já passou). Na instalação, a nota é a venda menos o kit; sem o kit lançado, o kit é estimado pelos projetos executados. Os impostos de folha (INSS, FGTS) estão nos custos fixos. Em cada mês vale o maior entre a estimativa e o que já está lançado.</div>
      {varios && <PorMes est="impostos_estimados" lanc="impostos_lancados" usado="impostos_usados" rotEst="Estimado pelas notas" />}
      <div className="rotulo-sec">Notas que geram o imposto</div>
      <table className="t"><thead><tr><th>Nota (mês)</th><th>Projeto</th><th>Empresa</th><th className="num">Base</th><th className="num">Imposto</th></tr></thead><tbody>
        {itensMes('itens_impostos').map((x, i) => <tr key={i}><td>{dateBR(x.data)}</td><td>{x.descricao}<div className="nf">{x.regra}{varios ? ` · paga em ${nomeMes(x.mes)}` : ''}</div></td><td>{x.empresa}</td><td className="num">{brl(x.base)}</td><td className="num">{brl(x.valor)}</td></tr>)}
        <tr className="res"><td colSpan={4}>Total estimado</td><td className="num">{brl(soma('impostos_estimados'))}</td></tr>
      </tbody></table>
      <div className="rotulo-sec">Impostos já lançados no período</div>
      <Lista itens={doGrupo('imposto')} vazio="Nenhum lançado ainda." /></>],
    vendas: ['Custos das vendas já fechadas', brl(vendas), <>
      <div className="regra">Projetos vendidos e ainda não executados (a iniciar, em andamento ou atrasados). O custo total de cada um é estimado pelo percentual de custo dos projetos já executados no último ano ({pct(pj.medidas.instalacao.pct_custo)} da venda na instalação, {pct(pj.medidas.manutencao.pct_custo)} na manutenção): kit, terceirizados, material, ART e comissão. Desse total sai o que já está no cadastro do projeto; o que falta é pago até a execução, prevista para {d.execucao_dias} dias depois do início. A equipe própria fica fora, porque a folha já está nos custos fixos. Ao lançar o kit ou o material no projeto, a estimativa diminui na mesma hora.</div>
      {varios && <PorMes est="vendas_estimadas" lanc="vendas_lancadas" usado="vendas_usadas" rotEst="Estimado pelos projetos" />}
      <table className="t"><thead><tr><th>Projeto</th><th className="num">Venda</th><th className="num">Custo estimado</th><th className="num">Já no cadastro</th><th className="num">Falta pagar</th></tr></thead><tbody>
        {pj.pendentes.map((x) => <tr key={x.tab + x.id}><td>{x.projeto} · {x.cliente}<div className="nf">{x.status.toLowerCase()} · execução prevista {dateBR(x.execucao)} · {x.empresa}{varios ? ` · ${nomeMes(x.mes_custo)}` : ''}</div></td>
          <td className="num">{brl(x.venda)}</td><td className="num">{brl(x.custo_estimado)}</td><td className="num">{brl(x.custo_cadastrado)}</td><td className="num">{brl(x.custo_falta)}</td></tr>)}
        <tr className="res"><td colSpan={4}>Total que falta pagar{varios ? ' (dentro do período)' : ''}</td><td className="num">{brl(soma('vendas_estimadas'))}</td></tr>
      </tbody></table>
      <div className="rotulo-sec">Contas de projeto já lançadas no período</div>
      <Lista itens={doGrupo('venda')} vazio="Nenhuma lançada ainda." /></>],
    outras: ['Outras contas a pagar já lançadas', brl(outras), <>
      <div className="regra">Contas a pagar com vencimento no período que não entram em nenhum dos grupos acima.</div>
      <Lista itens={doGrupo('outras')} /></>],
    contratados: ['Recebimentos já contratados no período', brl(d.entradas_contratadas), <>
      <div className="regra">Parcelas de projetos e contratos já vendidos com data dentro de {per}. É dinheiro que deve entrar sem venda nova.</div>
      <Lista itens={receber} /></>],
    reserva: ['Reserva de segurança', brl(d.reserva), <>
      <div className="regra">Quanto o caixa deve guardar no fim do período para aguentar um imprevisto, como atraso de cliente ou despesa fora do previsto. Troque entre 1, 3 e 6 meses no topo.</div>
      <Conta linhas={[['', 'Custos fixos médios por mês', brl(d.fixos_medio)], ['+', 'Variáveis recorrentes médios por mês', brl(d.recorrentes_medio)],
        ['×', 'Meses de reserva', reservaTxt], ['=', 'Reserva', brl(d.reserva), 'res']]} /></>],
    necessario: ['Caixa necessário no início do período', brl(d.caixa_necessario), <>
      <div className="regra">Dinheiro que precisa existir em 1º de {ini} para atravessar {per} sem ficar abaixo da reserva, sem contar venda nova.</div>
      <Conta linhas={[['', 'Custos fixos', brl(fixos)], ['+', 'Variáveis recorrentes', brl(recor)], ['+', 'Parcelamentos', brl(parcelas)],
        ['+', 'Impostos das notas', brl(impostos)], ['+', 'Custos das vendas já fechadas', brl(vendas)], ['+', 'Outras contas lançadas', brl(outras)],
        ['−', 'Recebimentos contratados', brl(d.entradas_contratadas)],
        ['+', 'Reserva', brl(d.reserva)], ['=', 'Caixa necessário', brl(d.caixa_necessario), 'res'],
        ['−', `Saldo previsto em 1º de ${ini}`, brl(d.saldo_inicio)], ['=', d.falta <= 0 ? 'Sobra' : 'Falta', brl(Math.abs(d.falta)), 'res ' + (d.falta <= 0 ? 'ok' : 'mal')]]} /></>],
    taxa: ['Parte de cada R$ 1 vendido que vira caixa', pct(d.taxa_caixa), <>
      <div className="regra">Duas partes multiplicadas: quanto da venda entra no caixa dentro do período (prazo de recebimento) e quanto sobra depois dos custos variáveis e dos impostos sobre a venda (margem de contribuição).</div>
      <div className="rotulo-sec">Prazo de recebimento das vendas passadas (pela data de início)</div>
      <table className="t"><thead><tr><th>Prazo</th><th className="num">Vendido</th><th className="num">Recebido no prazo</th><th className="num">%</th></tr></thead><tbody>
        {[['No mesmo mês da venda', 0, c.mes0], ['Até o mês seguinte', 1, c.ate_mes1], ['Até o 3º mês', 2, c.ate_mes2]].map(([r, i, v]) => <tr key={i}>
          <td>{r}<div className="nf">{c.estimado[i] ? 'valor de referência (pouco histórico)' : `${c.projetos[i]} projetos`}</div></td>
          <td className="num">{brl(c.vendido?.[i])}</td><td className="num">{brl(c.recebido?.[i])}</td><td className="num">{pct(v)}</td></tr>)}
      </tbody></table>
      {d.fonte_margem === 'projetos' ? <>
        <div className="rotulo-sec">Margem de contribuição ({pj.medidas.instalacao.projetos} projetos de instalação executados no último ano)</div>
        <Conta linhas={[['', 'Venda dos projetos', brl(pj.medidas.instalacao.venda)], ['', 'Custo do projeto (kit, terceirizados, material, ART, comissão)', pct(pj.medidas.instalacao.pct_custo)],
          ['+', 'Impostos da nota (ISS + PIS/COFINS ou DAS)', pct(pj.medidas.instalacao.pct_imposto)], ['=', 'Margem = 1 − custo − impostos', pct(d.margem), 'res']]} />
      </> : <>
        <div className="rotulo-sec">Margem de contribuição (DRE dos meses passados)</div>
        <table className="t"><thead><tr><th>Mês</th><th className="num">Receita</th><th className="num">Variáveis + impostos</th></tr></thead><tbody>
          {hist.filter((x) => x.usado_fixos).map((x) => <tr key={x.mes}><td>{nomeMes(x.mes)}</td><td className="num">{brl(x.receita)}</td><td className="num">{brl(x.variaveis)}</td></tr>)}
          <tr className="res"><td colSpan={2}>Margem = 1 − variáveis ÷ receita</td><td className="num">{pct(d.margem)}</td></tr>
        </tbody></table></>}
      <Conta linhas={[['', `Recebido no período${d.horizonte === 3 ? ' (média dos 3 prazos)' : ''}`, pct(d.parte_recebida)], ['×', 'Margem de contribuição', pct(d.margem)], ['=', 'Parte que vira caixa', pct(d.taxa_caixa), 'res']]} /></>],
    venda: ['Venda a fechar', brl(d.venda_necessaria_mes), <>
      <div className="regra">Falta de caixa dividida pela parte de cada R$ 1 vendido que vira caixa no período. Exemplo: faltando R$ 10.000 e virando caixa 20% de cada venda, é preciso vender R$ 50.000.</div>
      <Conta linhas={[['', 'Falta de caixa', brl(Math.max(0, d.falta))], ['÷', 'Parte que vira caixa', pct(d.taxa_caixa)], ['=', 'Venda no período', brl(d.venda_necessaria_total), 'res'],
        ...(d.horizonte === 3 ? [['', 'Por mês', brl(d.venda_necessaria_mes)]] : [])]} /></>],
    vencidos: ['Recebimentos atrasados (fora da conta)', brl(d.receber_vencido_fora), <>
      <div className="regra">Parcelas que já venceram e não foram recebidas. Por prudência ficam fora da conta; se entrarem, o caixa melhora nesse valor.</div>
      <Lista itens={o.receber_vencido} /></>],
  }
  const [tit, valor, corpo] = P[k] || ['', '', null]
  return <>
    <div className="gaveta-fundo" onClick={onClose} />
    <aside className="gaveta" role="dialog" aria-modal="true" aria-label={tit}>
      <header><button className="fechar" onClick={onClose} aria-label="Fechar">×</button><h2>{tit}</h2><div className="sub">{per}</div><div className="valor">{valor}</div></header>
      <div className="corpo">{corpo}</div>
    </aside></>
}
