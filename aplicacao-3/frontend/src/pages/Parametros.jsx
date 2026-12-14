import { useEffect, useState } from 'react'
import { api, MESES, MESES_LONGOS, useApp } from '../lib'
import { Field, Tabs, useToast } from '../components/ui'
import { FeriadosParam, FolhaParam, FuncionariosParam } from '../components/PessoasParam'
import AcessoRede from '../components/AcessoRede'
import AcessoFuncionarios from '../components/AcessoFuncionarios'

const simples = (e) => String(e.regime || '').trim().toLowerCase().startsWith('simples')
function Gerais() {
  const { meta, bump, reloadMeta } = useApp()
  const [p, setP] = useState(null)
  const [emp, setEmp] = useState(meta.empresas)
  const [toast, setToast] = useToast()
  useEffect(() => { api('params').then(setP) }, [])
  if (!p) return null
  const set = (k, v) => setP((x) => ({ ...x, [k]: v }))
  const pctIn = (k) => <input type="number" step="0.01" value={p[k] === '' ? '' : +(p[k] * 100).toFixed(4)} onChange={(e) => set(k, e.target.value === '' ? '' : Number(e.target.value) / 100)} />
  const numIn = (k, step = 'any') => <input type="number" step={step} value={p[k]} onChange={(e) => set(k, e.target.value)} />
  async function salvar() {
    await api('params', { method: 'PUT', body: p })
    await api('empresas', { method: 'PUT', body: { empresas: emp } })
    await reloadMeta(); bump(); setToast('Parâmetros salvos. Todos os relatórios foram recalculados.')
  }
  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="card">
        <h2>Parâmetros gerais</h2><div className="sub">Mudou aqui, todo o sistema se recalcula (equivale às células amarelas da aba PARÂMETROS).</div>
        <div className="fields" style={{ marginTop: 10 }}>
          <Field label="Empresa"><input type="text" value={p.empresa} onChange={(e) => set('empresa', e.target.value)} /></Field>
          <Field label="Ano de referência">{numIn('ano', '1')}</Field>
          <Field label="Mês de fechamento"><select value={p.mes_fechamento} onChange={(e) => set('mes_fechamento', Number(e.target.value))}>{MESES_LONGOS.map((m, i) => <option key={m} value={i + 1}>{i + 1} – {m}</option>)}</select></Field>
          <Field label="Regime tributário (informativo)"><input type="text" value={p.regime} onChange={(e) => set('regime', e.target.value)} /></Field>
          <Field label="Margem mínima do contrato (%)">{pctIn('margem_minima')}</Field>
          <Field label="Alíquota de ISS sobre NF emitida (%)">{pctIn('iss_aliquota')}</Field>
          <Field label="Custo interno da equipe própria (R$ por módulo)">{numIn('custo_interno_modulo')}</Field>
          <Field label="Valor pago por módulo – equipe terceirizada (R$)">{numIn('valor_modulo_terceirizado')}</Field>
          <Field label="Potência média do módulo (Wp)">{numIn('wp_modulo')}</Field>
          <Field label="Saldo de estoque inicial (R$)">{numIn('estoque_inicial')}</Field>
          <Field label="Nº de colaboradores (usado só se o mês não tiver headcount em Dados mensais)">{numIn('colaboradores')}</Field>
          <Field label="Saldo inicial de caixa (R$) – antes do 1º extrato">{numIn('saldo_inicial_caixa')}</Field>
          <Field label="Empresa padrão (linhas sem empresa em Manutenção Preventiva, Seguro e Monitoramento)"><select value={p.empresa_padrao_abas} onChange={(e) => set('empresa_padrao_abas', e.target.value)}><option>ILUMINAR</option><option>LUMERIS</option></select></Field>
          <Field label="PIS/COFINS na DRE"><select value={p.pis_cofins_modo} onChange={(e) => set('pis_cofins_modo', e.target.value)}><option value="planilha">Calculado (alíquota sobre o valor das NFs emitidas)</option><option value="real">Só estimar onde não há lançamento real</option></select></Field>
          <Field label="Comissão automática (% da venda)">{pctIn('comissao_aliquota')}</Field>
          <Field label="Inadimplência: dias de atraso">{numIn('inadimplencia_dias', '1')}</Field>
          <Field label="PDD: dias de atraso">{numIn('pdd_dias', '1')}</Field>
          <Field label="Saldo inicial do caixa – Iluminar (R$)">{numIn('saldo_inicial_iluminar')}</Field>
          <Field label="Saldo inicial do caixa – Lumeris (R$)">{numIn('saldo_inicial_lumeris')}</Field>
          <Field label="Empresa dos lançamentos do Conta Azul"><select value={p.empresa_conta_azul} onChange={(e) => set('empresa_conta_azul', e.target.value)}><option>ILUMINAR</option><option>LUMERIS</option></select></Field>
          <Field label="Vendedores fora do RH (um por linha), como sócio e chefe do comercial. Funcionários da área Comercial entram sozinhos pelo cadastro de RH"><textarea rows={4} value={p.vendedores || ''} onChange={(e) => set('vendedores', e.target.value)} /></Field>
          <Field label="Meta de vendas do mês (R$), comparada no Fluxo de Planejamento">{numIn('meta_vendas_mes')}</Field>
          <Field label="DRE Contábil Iluminar: depreciação do mês (R$), do contador"><input type="number" step="0.01" value={p.lr_depreciacao_mensal ?? ''} onChange={(e) => set('lr_depreciacao_mensal', e.target.value)} /></Field>
          <Field label="DRE Contábil Iluminar: saldo de prejuízo fiscal a compensar (R$). Vazio = abate 30% sempre, como no modelo do contador"><input type="number" step="0.01" value={p.lr_prejuizo_saldo ?? ''} onChange={(e) => set('lr_prejuizo_saldo', e.target.value)} /></Field>
          <Field label="Esse saldo vale a partir do mês (os trimestres anteriores ficam como o contador apurou)"><input type="month" value={p.lr_prejuizo_desde || ''} onChange={(e) => set('lr_prejuizo_desde', e.target.value)} /></Field>
        </div>
        <h4 style={{ margin: '16px 0 4px', fontSize: 13 }}>Custos que a DRE reconhece automaticamente a partir dos projetos</h4>
        <div className="sub">Kit, comissão e ISS vêm dos projetos. Lançamentos em Custos com esses códigos viram só pagamento (não duplicam a DRE), salvo se forçados na coluna Tratamento.</div>
        <div className="row">
          {[['auto_kit', 'Kit (cód. 14)'], ['auto_comissao', 'Comissão (cód. 28)'], ['auto_iss', 'ISS (cód. 9)'], ['auto_seguradora', 'Seguradora (cód. 27)']].map(([k, l]) => (
            <label key={k} className="row" style={{ gap: 6 }}><input type="checkbox" checked={String(p[k]) === '1'} onChange={(e) => set(k, e.target.checked ? '1' : '0')} /> {l}</label>))}
        </div>
        <div className="fields" style={{ marginTop: 10 }}><Field label="Impostos dos projetos na DRE só pelas notas a partir de"><input type="date" value={p.impostos_reais_desde || ''} onChange={(e) => set('impostos_reais_desde', e.target.value)} /></Field></div>
        <div className="muted" style={{ fontSize: 12 }}>A partir desta data (conclusão do projeto, boleto pago da Preventiva, data do Seguro/Monitoramento), a DRE geral leva só os impostos das notas emitidas (ou registradas) no sistema e ligadas ao registro. As telas continuam mostrando a simulação até a nota sair.</div>
        <div className="note info" style={{ marginTop: 12 }}>Materiais (15) e ART (21) dos projetos entram sempre; se lançar o mesmo código em Custos no mês, o lançamento manual substitui o automático. Margem mínima: usada nos alertas de “margem abaixo da meta” dos projetos (sobre o valor total do contrato). Custo da equipe própria e valor por módulo só preenchem a coluna Instalação quando você informa o nº de módulos do projeto e deixa a Instalação em branco.</div>
      </div>
      <div className="card">
        <h2>Empresas (CNPJs)</h2><div className="sub">Todo imposto incide sobre o valor da nota fiscal e só existe com a NF emitida. Regime começando com “Simples”: sem PIS/COFINS e sem ISS à parte; o projeto leva a alíquota do Simples (DAS) no custo e na DRE do projeto, e a DRE geral usa o DAS lançado em Custos (cód. 10). Demais regimes: PIS/COFINS pela alíquota e ISS. Receita lançada em Custos (energia / assinatura) não gera imposto automático. Trocar a empresa, o status ou o valor da NF recalcula tudo na hora.</div>
        <table className="t"><thead><tr><th>Empresa</th><th>Regime</th><th>Estimar PIS/COFINS</th><th className="num">PIS/COFINS (%)</th><th className="num">Simples / DAS nos projetos (%)</th></tr></thead><tbody>
          {emp.map((e, i) => (
            <tr key={e.nome}><td><b>{e.nome}</b></td>
              <td><input type="text" list="dl-regime" value={e.regime || ''} onChange={(ev) => setEmp((l) => l.map((x, j) => j === i ? { ...x, regime: ev.target.value } : x))} /><datalist id="dl-regime"><option>Lucro real</option><option>Lucro presumido</option><option>Simples Nacional</option></datalist></td>
              <td><input type="checkbox" checked={!!e.estimar_pis_cofins} onChange={(ev) => setEmp((l) => l.map((x, j) => j === i ? { ...x, estimar_pis_cofins: ev.target.checked ? 1 : 0 } : x))} /></td>
              <td className="num"><input type="number" step="0.01" style={{ width: 90 }} value={+(e.aliq_pis_cofins * 100).toFixed(4)} onChange={(ev) => setEmp((l) => l.map((x, j) => j === i ? { ...x, aliq_pis_cofins: Number(ev.target.value) / 100 } : x))} disabled={simples(e)} title={simples(e) ? 'Empresa do Simples não tem PIS/COFINS' : ''} /></td>
              <td className="num">{simples(e) ? <input type="number" step="0.01" style={{ width: 90 }} value={+((e.aliq_simples || 0) * 100).toFixed(4)} onChange={(ev) => setEmp((l) => l.map((x, j) => j === i ? { ...x, aliq_simples: Number(ev.target.value) / 100 } : x))} /> : <span className="muted">–</span>}</td></tr>))}
        </tbody></table>
      </div>
      <div><button className="btn pri" onClick={salvar}>Salvar parâmetros</button></div>
      {toast}
    </div>
  )
}

function Mensais() {
  const { ano, bump } = useApp()
  const [d, setD] = useState(null)
  const [toast, setToast] = useToast()
  useEffect(() => { api('dados-mensais?ano=' + ano).then(setD) }, [ano])
  if (!d) return null
  const setV = (ind, emp, m, v) => setD((x) => ({ ...x, dados: { ...x.dados, [ind]: { ...x.dados[ind], [emp]: x.dados[ind][emp].map((y, i) => (i === m ? (v === '' ? null : v) : y)) } } }))
  async function salvar() { await api('dados-mensais', { method: 'PUT', body: { ano, dados: d.dados } }); bump(); setToast('Dados mensais salvos.') }
  return (
    <div className="grid" style={{ gap: 12 }}>
      <div className="note info">Equivale ao quadro amarelo “Dados mensais para os KPIs e o Resumo” da planilha ({ano}). Estoque (saldo de fim de mês, requisição e entradas) é único para o grupo e alimenta os KPIs de estoque; o saldo de caixa alimenta o Resumo; colaboradores alimentam a receita por colaborador. A visão Total soma as duas empresas.</div>
      <div className="tablewrap"><table className="t">
        <thead><tr><th>Indicador</th><th>Empresa</th>{MESES.map((m) => <th key={m} className="num">{m}</th>)}</tr></thead>
        <tbody>{d.indicadores.map((ind) => (d.dados[ind.chave].GERAL ? ['GERAL'] : ['ILUMINAR', 'LUMERIS']).map((e) => (
          <tr key={ind.chave + e}><td>{ind.nome}</td><td><b>{e === 'GERAL' ? 'Geral (único)' : e}</b></td>
            {d.dados[ind.chave][e].map((v, m) => <td key={m}><input type="number" step="any" style={{ width: 96 }} value={v ?? ''} onChange={(ev) => setV(ind.chave, e, m, ev.target.value)} aria-label={`${ind.nome} ${e} ${MESES[m]}`} /></td>)}</tr>)))}
        </tbody></table></div>
      <div><button className="btn pri" onClick={salvar}>Salvar dados mensais</button></div>{toast}
    </div>
  )
}

export default function Parametros() {
  const { meta } = useApp()
  const [tab, setTab] = useState('gerais')
  return (
    <div>
      {/* 2/12/2026: Plano de contas, Modelo do mês e Categorias/de-para foram para Banco › Configurações */}
      <Tabs value={tab} onChange={setTab} tabs={[['gerais', 'Parâmetros gerais'], ['mensais', 'Dados mensais (estoque, caixa, equipe)'], ['func', 'Funcionários'], ['feriados', 'Feriados'], ['folha', 'Regras da folha'], ['rede', 'Acesso pela rede']]} />
      {tab === 'gerais' && <Gerais />}{tab === 'mensais' && <Mensais />}{tab === 'func' && <FuncionariosParam />}{tab === 'feriados' && <FeriadosParam />}{tab === 'folha' && <FolhaParam />}{tab === 'rede' && (meta.papel === 'master'
        ? <><div className="card"><h2>Acesso pela rede (Wi-Fi)</h2><div className="sub">As senhas gerais e a liberação do acesso pela rede só podem ser alteradas no computador principal.</div></div>
          {meta.usuario && <AcessoFuncionarios admin={false} />}</>
        : <><AcessoRede /><AcessoFuncionarios admin /></>)}
    </div>
  )
}
