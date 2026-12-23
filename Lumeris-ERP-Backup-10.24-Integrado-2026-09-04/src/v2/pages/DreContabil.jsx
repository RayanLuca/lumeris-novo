// DRE Contábil (26/11/2026): direta sobre as notas fiscais do mês (competência), pelo regime de cada empresa.
// Iluminar: Lucro Real (ISS, ICMS, PIS/COFINS 9,25% sem créditos, IRPJ/CSLL trimestral). Lumeris: Simples (DAS).
// Cálculo em backend/lumeris/dre_contabil.py. Clique na receita do mês para ver as notas.
import { useEffect, useState } from 'react'
import { api, brl, dateBR, MESES, MESES_LONGOS, money, pct, useApp } from '../lib'
import { Tabs } from '../components/ui'
import { BotaoImprimir, TituloImpressao } from './RelatoriosAbas'
import '../relatorios.css'

const LINHAS_LR = [
  ['receita', 'Receita bruta (notas do mês)', 'total'], ['mercadorias', 'Vendas de mercadorias (NF-e)', 'info'], ['servicos', 'Serviços prestados (NFS-e)', 'info'],
  ['d:iss', '(−) ISS'], ['d:icms', '(−) ICMS'], ['d:pis', '(−) PIS 1,65%'], ['d:cofins', '(−) COFINS 7,6%'], ['d:cbs', '(−) CBS'], ['d:ibs', '(−) IBS'],
  ['receita_liquida', '(=) Receita líquida', 'total'],
  ['cmv', '(−) CMV · mercadorias vendidas em NF-e'], ['materiais_servicos', '(−) Materiais aplicados nos serviços (NFS-e)'], ['instalacao', '(−) Custos de instalação e serviços'],
  ['lucro_bruto', '(=) Lucro bruto', 'subtotal'],
  ['comerciais', '(−) Despesas comerciais'], ['administrativas', '(−) Despesas administrativas'], ['outras', '(+/−) Outras operacionais'],
  ['resultado_operacional', '(=) Resultado operacional', 'subtotal'], ['financeiro', '(+/−) Resultado financeiro'], ['pis_cofins_financeiro', '(−) PIS 0,65% + COFINS 4% sobre receitas financeiras'], ['depreciacao', '(−) Depreciação (Parâmetros)'],
  ['lair', '(=) Lucro antes do IRPJ/CSLL', 'total'], ['adicoes', 'Adições: multas de infração e de trânsito (não dedutíveis)', 'info'],
  ['irpj', '(−) IRPJ 15%'], ['adicional', '(−) Adicional de IRPJ 10%'], ['csll', '(−) CSLL 9%'],
  ['lucro_liquido', '(=) Lucro líquido', 'total'],
]
const LINHAS_SN = [
  ['receita', 'Receita bruta (notas do mês)', 'total'], ['d:das', '(−) Simples Nacional (DAS)'],
  ['receita_liquida', '(=) Receita líquida', 'total'],
  ['cmv', '(−) CMV · mercadorias vendidas em NF-e'], ['materiais_servicos', '(−) Materiais aplicados nos serviços (NFS-e)'], ['instalacao', '(−) Custos de instalação e serviços'],
  ['lucro_bruto', '(=) Lucro bruto', 'subtotal'],
  ['comerciais', '(−) Despesas comerciais'], ['administrativas', '(−) Despesas administrativas'], ['outras', '(+/−) Outras operacionais'],
  ['resultado_operacional', '(=) Resultado operacional', 'subtotal'], ['financeiro', '(+/−) Resultado financeiro'],
  ['lucro_liquido', '(=) Lucro líquido', 'total'],
  ['das_pago', 'DAS lançado em Custos (código 10), para comparar', 'info'],
]
// Simulador do trimestre (26/11/2026): quanto ainda dá para faturar e o efeito de um gasto planejado no IRPJ/CSLL da Iluminar
function Simulador() {
  const { refreshKey } = useApp()
  const [f, setF] = useState({ faturar: '', gasto: '', tipo: 'despesa', vida: '5' })
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  useEffect(() => {
    const t = setTimeout(() => {
      api(`dre-contabil?simular=1&faturar=${Number(f.faturar) || 0}&gasto=${Number(f.gasto) || 0}&tipo=${f.tipo}&vida=${Number(f.vida) || 5}`)
        .then((r) => { setD(r); setErro('') }).catch((e) => setErro(e.message))
    }, 300)
    return () => clearTimeout(t)
  }, [f, refreshKey])
  if (erro) return <div className="card rel-sub"><div className="err">{erro}</div></div>
  if (!d) return null
  const c = d.cenario
  const L = (op, rot, v, cls = '', dica = null) => <tr className={cls}><td className="op">{op}</td><td>{rot}{dica && <div className="muted" style={{ fontSize: 11.5 }}>{dica}</div>}</td><td className="num">{v}</td></tr>
  const meses = d.meses.map((m) => MESES[m - 1]).join(', ')
  return <div className="card rel-sub">
    <h2>Simulador do {d.trimestre}º trimestre · Iluminar</h2>
    <div className="sub">Meses {meses} de {d.ano}. O IRPJ e a CSLL deste trimestre são apurados no fim dele, pela conta abaixo. Mude os campos para ver o efeito.</div>
    <div className="filtros-rel" style={{ marginTop: 10 }}>
      <label>Nota a emitir até o fim do trimestre (R$)<input type="number" step="1000" value={f.faturar} onChange={(e) => setF({ ...f, faturar: e.target.value })} placeholder="0" /></label>
      <label>Gasto planejado (R$)<input type="number" step="1000" value={f.gasto} onChange={(e) => setF({ ...f, gasto: e.target.value })} placeholder="0" /></label>
      <label className="largo">Tipo do gasto<select value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })}>{Object.entries(d.tipos_gasto).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      {f.tipo === 'bem' && <label>Vida útil do bem (anos)<input type="number" step="1" value={f.vida} onChange={(e) => setF({ ...f, vida: e.target.value })} /></label>}
    </div>
    <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 3fr) minmax(0, 2fr)', gap: 16, alignItems: 'start' }}>
      <table className="rel-conta"><tbody>
        {L('', 'Resultado do trimestre até agora', brl(d.resultado_ate_agora), '', 'Notas já emitidas no trimestre menos custos e despesas lançados (iguais aos da DRE Financeiro) e a depreciação.')}
        {L('−', 'Custos fixos que ainda faltam lançar', brl(d.custos_fixos_a_lancar), '', `Média do histórico: ${brl(d.fixos_medio)} por mês.`)}
        {L('−', 'Efeito do gasto planejado no lucro', brl(d.gasto.efeito), '', d.gasto.valor ? (d.gasto.tipo === 'estoque' ? 'Estoque não reduz o lucro: vira custo só quando o material for vendido.' : d.gasto.tipo === 'bem' ? `Só a depreciação dos meses que faltam (${brl(d.gasto.valor)} em ${d.gasto.vida_anos} anos).` : 'Entra inteiro como despesa do trimestre.') : null)}
        {L('=', 'Resultado previsto sem nota nova', brl(d.resultado_previsto), 'res')}
        {L('+', `Nota a emitir × margem de contribuição (${pct(d.margem)})`, brl(c.faturar * d.margem), '', 'Cada R$ 1 de nota deixa essa parte depois do ISS, PIS/COFINS e dos custos variáveis (histórico da DRE).')}
        {L('+', 'Adições (multas)', brl(d.adicoes))}
        {L('=', 'Resultado do trimestre', brl(c.resultado + d.adicoes), 'res')}
        {L('', `Base de cálculo (depois da compensação de prejuízo de 30%${d.saldo_prejuizo == null ? '' : ', limitada ao saldo'})`, brl(c.base))}
        {L('', 'IRPJ 15% + adicional 10% acima de R$ 60 mil', brl(c.irpj))}
        {L('', 'CSLL 9%', brl(c.csll))}
        {L('=', 'Imposto sobre o lucro no fim do trimestre', brl(c.imposto), 'res ' + (c.imposto > 0 ? 'mal' : 'ok'))}
      </tbody></table>
      <div className="rel-explica">
        <p><b>Até onde dá para faturar:</b></p>
        <p>Sem imposto sobre o lucro: até <b>{d.faturar_sem_imposto == null ? '–' : brl(d.faturar_sem_imposto)}</b> de nota a mais no trimestre.</p>
        <p>Sem o adicional de 10%: até <b>{d.faturar_sem_adicional == null ? '–' : brl(d.faturar_sem_adicional)}</b>.</p>
        <p>Com a nota simulada, cada <b>R$ 10 mil</b> a mais gera <b>{brl(d.a_cada_10_mil)}</b> de IRPJ/CSLL.</p>
        <p className="muted">Estimativa do sistema: receita pelas notas do trimestre e custos da DRE Financeiro. Comprar estoque não reduz o imposto; bem acima de R$ 1.200 reduz só pela depreciação (RIR/2018, art. 313). Confirme a decisão com o contador.</p>
      </div>
    </div>
    <div className="rotulo-sec">Cenários de nota a emitir até o fim do trimestre</div>
    <div className="tablewrap"><table className="t"><thead><tr><th className="num">Nota a emitir</th><th className="num">Resultado</th><th className="num">Base</th><th className="num">IRPJ + adicional</th><th className="num">CSLL</th><th className="num">Imposto total</th><th className="num">Lucro depois do imposto</th></tr></thead><tbody>
      {d.cenarios.map((s) => <tr key={s.faturar}><td className="num">{brl(s.faturar)}</td><td className="num">{money(s.resultado)}</td><td className="num">{money(s.base)}</td><td className="num">{money(s.irpj)}</td><td className="num">{money(s.csll)}</td><td className="num"><b>{money(s.imposto)}</b></td><td className="num">{money(s.lucro_depois)}</td></tr>)}
    </tbody></table></div>
  </div>
}

const val = (m, k) => (k.startsWith('d:') ? m.deducoes[k.slice(2)] : m[k])

function Empresa({ e, mi, abrir }) {
  const linhas = (e.simples ? LINHAS_SN : LINHAS_LR).filter(([k]) => e.meses.some((m) => val(m, k) !== undefined && (val(m, k) || !k.startsWith('d:'))))
  const tot = (k) => e.meses.reduce((s, m) => s + (val(m, k) || 0), 0)
  const estim = e.meses.some((m) => m.iss_estimado)
  return <div className="card rel-sub">
    <h2>DRE mês a mês</h2>
    <div className="sub">{e.simples
      ? <>DAS de {(e.aliquota_das * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}% sobre a receita das notas.</>
      : <>IRPJ e CSLL aparecem só em março, junho, setembro e dezembro.{estim ? ' Notas importadas sem o valor do ISS tiveram o ISS estimado em 5%.' : ''}</>}</div>
    <div className="tablewrap"><table className="t dre">
      <thead><tr><th>Linha</th>{MESES.map((m, i) => <th key={m} className={'num' + (i === mi ? ' cur' : '')}>{m}</th>)}<th className="num">Ano</th></tr></thead>
      <tbody>{linhas.map(([k, rot, tipo]) => <tr key={k} className={tipo === 'info' ? '' : tipo || 'conta'}>
        <td className={'name ' + (tipo || 'conta')} style={tipo === 'info' ? { color: 'var(--muted)' } : undefined}>{rot}</td>
        {e.meses.map((m, i) => { const v = val(m, k) || 0; const nf = k === 'receita' && m.notas.length
          return <td key={i} className={'num' + (i === mi ? ' cur' : '') + (nf ? ' clica' : '')} onClick={nf ? () => abrir(e, m) : undefined}>{v ? <span className={v < 0 ? 'neg' : ''}>{money(v)}</span> : <span style={{ color: '#c4c5bb' }}>–</span>}</td> })}
        <td className="num"><b>{money(tot(k))}</b></td></tr>)}</tbody>
    </table></div>
    {e.materiais?.a_conferir?.length > 0 && <div className="note" style={{ marginTop: 10 }}><b>Custo a conferir:</b> produtos de NF-e sem baixa no estoque que o sistema não achou no cadastro do estoque (ficaram com custo zero no CMV): {e.materiais.a_conferir.map((x) => `NF-e ${x.nota} · ${x.produto} (${x.qtd})`).join('; ')}.</div>}
    {e.trimestres?.length > 0 && <>
      <div className="rotulo-sec" style={{ marginTop: 18 }}>Apuração do IRPJ e da CSLL por trimestre (modelo do contador)</div>
      <div className="tablewrap"><table className="t"><thead><tr><th>Trimestre</th><th className="num">Resultado</th><th className="num">(+) Adições</th><th className="num">(−) Compensação de prejuízo (30%)</th><th className="num">(=) Base</th><th className="num">IRPJ 15%</th><th className="num">Adicional 10%</th><th className="num">CSLL 9%</th></tr></thead><tbody>
        {e.trimestres.map((t) => <tr key={t.trimestre}><td>{t.trimestre}º</td><td className="num">{money(t.resultado)}</td><td className="num">{money(t.adicoes)}</td><td className="num">{money(t.compensacao)}</td><td className="num"><b>{money(t.base)}</b></td><td className="num">{money(t.irpj)}</td><td className="num">{money(t.adicional)}</td><td className="num">{money(t.csll)}</td></tr>)}
      </tbody></table></div>
      <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Compensação: 30% da base, como no modelo do contador{e.trimestres[0].saldo_prejuizo_antes == null ? ' (saldo de prejuízo não informado em Parâmetros: abate 30% em todo trimestre com lucro)' : ', limitada ao saldo de prejuízo informado em Parâmetros'}. O adicional de 10% sobre a base acima de R$ 60.000 no trimestre não está no modelo do contador; o sistema calcula para não pagar a menos.</div>
    </>}
  </div>
}

// 26/11/2026: uma aba por empresa (regimes diferentes: Iluminar no Lucro Real, Lumeris no Simples)
const ABAS_EMP = [['ILUMINAR', 'Iluminar · Lucro Real'], ['LUMERIS', 'Lumeris · Simples Nacional']]
const COMO = {
  ILUMINAR: <>
    <p><b>De onde vem a receita:</b> das notas fiscais emitidas no mês de competência, no sistema ou no site da prefeitura. Nota cancelada sai do mês dela.</p>
    <p><b>Impostos sobre a nota, todo mês:</b> ISS 5% sobre serviços, ICMS das NF-e, PIS 1,65% e COFINS 7,6% sobre o total, sem créditos das compras (como o contador faz).</p>
    <p><b>Materiais:</b> o CMV é só o custo dos produtos vendidos em NF-e, no mês da nota (projeto com NF-e: kit, estoque e material externo dele; NF-e sem projeto: a baixa do estoque ou o custo médio). O material de obra faturada com NFS-e é custo do serviço: entra no mês da NFS-e ligada ao projeto ou, sem nota ligada, no da entrega técnica. O kit sem NF-e nossa fica fora: o fornecedor fatura direto ao cliente.</p>
    <p><b>Demais custos e despesas:</b> os mesmos da DRE Financeiro do mês, mais a depreciação informada pelo contador.</p>
    <p><b>Imposto sobre o lucro, por trimestre:</b> no fim de março, junho, setembro e dezembro. Lucro do trimestre + multas de infração e trânsito − 30% de prejuízo a compensar = base. IRPJ 15% (+10% do que passar de R$ 60 mil) e CSLL 9%.</p>
  </>,
  LUMERIS: <>
    <p><b>De onde vem a receita:</b> das notas fiscais emitidas no mês de competência, no sistema ou no site. Nota cancelada sai do mês dela.</p>
    <p><b>Imposto:</b> um só, o DAS do Simples, pela alíquota efetiva informada pelo contador (Configuração fiscal; pode mudar). ISS, PIS, COFINS, IRPJ e CSLL já estão dentro dele.</p>
    <p><b>Materiais:</b> o CMV é só o custo dos produtos vendidos em NF-e, no mês da nota. O material de obra faturada com NFS-e é custo do serviço, no mês da NFS-e ligada ao projeto ou, sem nota ligada, no da entrega técnica. O kit sem NF-e nossa fica fora: o fornecedor fatura direto ao cliente.</p>
    <p><b>Demais custos e despesas:</b> os mesmos da DRE Financeiro do mês. A última linha compara com o DAS lançado em Custos.</p>
  </>,
}

export default function DreContabil() {
  const { visao, ano, mesFech, refreshKey } = useApp()
  const [aba, setAba] = useState(visao === 'LUMERIS' ? 'LUMERIS' : 'ILUMINAR')
  const [d, setD] = useState(null), [erro, setErro] = useState(''), [notas, setNotas] = useState(null)
  useEffect(() => { setD(null); setErro(''); api(`dre-contabil?ano=${ano}&visao=${aba}`).then(setD).catch((e) => setErro(e.message)) }, [ano, aba, refreshKey])
  return (
    <div className="rel-pagina">
      <div className="row noprint" style={{ marginBottom: 14, alignItems: 'center' }}>
        <div className="rel-abas"><Tabs tabs={ABAS_EMP} value={aba} onChange={setAba} /></div><span className="spacer" /><BotaoImprimir /></div>
      <TituloImpressao>DRE Contábil · {ABAS_EMP.find(([k]) => k === aba)[1]} · {ano}</TituloImpressao>
      {erro && <div className="err">{erro}</div>}
      {!d && !erro && <div className="empty">Carregando…</div>}
      {d && <>
      <div className="card rel-sub"><h2>Como esta DRE é calculada</h2><div className="rel-explica">{COMO[aba]}<p className="muted">Clique na receita de um mês para ver as notas. É uma estimativa do sistema; a apuração oficial é do contador.</p></div></div>
      {d.empresas.map((e) => <Empresa key={e.empresa} e={e} mi={mesFech - 1} abrir={(emp, m) => setNotas({ emp: emp.empresa, mes: m.mes, lista: m.notas })} />)}
      {aba === 'ILUMINAR' && ano === new Date().getFullYear() && <Simulador />}
      {d.canceladas.length > 0 && <div className="card rel-sub"><h2>Notas canceladas em {ano}</h2><div className="sub">Fora da receita do mês de competência.</div>
        <table className="t"><tbody>{d.canceladas.map((n) => <tr key={n.id}><td>{n.empresa}</td><td>{n.tipo === 'NFSE' ? 'NFS-e' : 'NF-e'} {n.numero}</td><td>{dateBR(n.data)}</td><td>{n.cliente}</td><td className="num">{brl(n.total)}</td></tr>)}</tbody></table></div>}
      {notas && <><div className="gaveta-fundo" onClick={() => setNotas(null)} />
        <aside className="gaveta" role="dialog" aria-modal="true" aria-label="Notas do mês">
          <header><button className="fechar" onClick={() => setNotas(null)} aria-label="Fechar">×</button><h2>Notas de {MESES_LONGOS[notas.mes - 1].toLowerCase()}/{ano}</h2>
            <div className="sub">{notas.emp}</div><div className="valor">{brl(notas.lista.reduce((s, n) => s + n.total, 0))}</div></header>
          <div className="corpo"><table className="t"><thead><tr><th>Nota</th><th>Competência</th><th>Cliente</th><th className="num">ISS</th><th className="num">Total</th></tr></thead><tbody>
            {notas.lista.map((n) => <tr key={n.id}><td>{n.tipo === 'NFSE' ? 'NFS-e' : 'NF-e'} {n.numero}{n.status === 'emitida_fora' ? <div className="nf">emitida no site</div> : null}</td><td>{dateBR(n.data)}</td><td>{n.cliente}</td><td className="num">{n.iss ? money(n.iss) : ''}</td><td className="num">{brl(n.total)}</td></tr>)}
          </tbody></table></div></aside></>}
      </>}
    </div>
  )
}
