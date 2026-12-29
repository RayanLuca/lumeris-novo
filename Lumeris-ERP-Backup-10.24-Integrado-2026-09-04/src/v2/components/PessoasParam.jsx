import { useEffect, useState } from 'react'
import { api, brl, dateBR, fmtCep, useApp } from '../lib'
import { Badge, Field, Modal, useToast } from './ui'

// Cadastro de funcionários (Parâmetros) + ficha de RH, feriados e regras da folha.
export const TIPOS = [['CLT', 'CLT'], ['COOPERADO', 'Cooperado (PJ)'], ['ESTAGIARIO', 'Estagiário'], ['TERCEIRIZADO', 'Terceirizado (só presença)']]
export const AREAS = [['OBRA', 'Obra / instalação'], ['ADM', 'Administrativo (escritório)'], ['COMERCIAL', 'Comercial']]
export const rotuloTipo = (t) => (TIPOS.find((x) => x[0] === t) || [t, t])[1]
export const rotuloArea = (a) => (AREAS.find((x) => x[0] === a) || [a, a])[1]

export function FuncionarioModal({ f, onClose, onSalvo, rh }) {
  const [ed, setEd] = useState({ tipo: 'CLT', area: 'OBRA', empresa: 'ILUMINAR', ativo: 1, remuneracao_base: 'mensal', flash_base: 'mensal', adiantamento_pct: 40, ...f })
  const [erro, setErro] = useState('')
  const u = (k) => (e) => setEd({ ...ed, [k]: e.target.type === 'checkbox' ? (e.target.checked ? 1 : 0) : e.target.value })
  async function salvar() {
    try {
      if (ed.id) await api(`pessoas/funcionarios/${ed.id}`, { method: 'PUT', body: ed })
      else await api('pessoas/funcionarios', { method: 'POST', body: ed })
      onSalvo(ed.id ? 'Funcionário atualizado.' : 'Funcionário incluído.')
    } catch (e) { setErro(e.message) }
  }
  async function excluir() {
    if (!window.confirm(`Excluir ${ed.nome}?`)) return
    try { await api(`pessoas/funcionarios/${ed.id}`, { method: 'DELETE' }); onSalvo('Funcionário excluído.') } catch (e) { setErro(e.message) }
  }
  // CEP (26/11/2026): monta o endereço da ficha com rua, bairro e cidade; o número fica para completar
  async function buscarCep(v) {
    const d = String(v || '').replace(/\D/g, '')
    if (d.length !== 8 || String(ed.endereco || '').includes(fmtCep(d))) return
    try {
      const r = await api(`consulta/cep/${d}`)
      setEd((x) => ({ ...x, cep: fmtCep(d), endereco: `${r.logradouro || ''}, nº  - ${r.bairro || ''}, ${r.municipio}/${r.uf}, CEP ${fmtCep(d)}` }))
    } catch (e) { setErro('CEP: ' + e.message) }
  }
  const clt = ed.tipo === 'CLT', coop = ed.tipo === 'COOPERADO', est = ed.tipo === 'ESTAGIARIO', terc = ed.tipo === 'TERCEIRIZADO'
  return (
    <Modal title={ed.id ? `Funcionário · ${ed.nome}` : 'Novo funcionário'} onClose={onClose} wide={rh}
      footer={<>{ed.id && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={excluir}>Excluir</button>}<button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" onClick={salvar}>Salvar</button></>}>
      {erro && <div className="err">{erro}</div>}
      <div className="fgrp"><h4>Cadastro</h4><div className="fields">
        <Field label="Nome *"><input value={ed.nome || ''} onChange={u('nome')} /></Field>
        <Field label="Função"><input value={ed.funcao || ''} onChange={u('funcao')} /></Field>
        <Field label="Tipo"><select value={ed.tipo} onChange={u('tipo')}>{TIPOS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Área (local padrão e linha da DRE)"><select value={ed.area} onChange={u('area')}>{AREAS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Empresa"><select value={ed.empresa} onChange={u('empresa')}><option>ILUMINAR</option><option>LUMERIS</option></select></Field>
        <Field label="Admissão"><input type="date" value={ed.admissao || ''} onChange={u('admissao')} /></Field>
        <Field label="Desligamento"><input type="date" value={ed.desligamento || ''} onChange={u('desligamento')} /></Field>
        <Field label="Ordem na grade"><input type="number" value={ed.ordem ?? ''} onChange={u('ordem')} /></Field>
        <Field label="Situação"><label className="row" style={{ gap: 6 }}><input type="checkbox" checked={ed.ativo !== 0} onChange={u('ativo')} /> Ativo</label></Field>
        <Field label="CPF"><input value={ed.cpf || ''} onChange={u('cpf')} placeholder="000.000.000-00" /></Field>
        <Field label="Nascimento"><input type="date" value={ed.nascimento || ''} onChange={u('nascimento')} /></Field>
        <Field label="Telefone"><input value={ed.telefone || ''} onChange={u('telefone')} /></Field>
        <Field label="CNH (categoria)"><input value={ed.cnh_categoria || ''} onChange={u('cnh_categoria')} placeholder="ex.: B" /></Field>
        <Field label="Contato de emergência"><input value={ed.contato_emergencia || ''} onChange={u('contato_emergencia')} placeholder="nome e telefone" /></Field>
      </div></div>
      {!terc && <div className="fgrp"><h4>Dados para a ficha de admissão</h4><div className="fields">
        <Field label="RG"><input value={ed.rg || ''} onChange={u('rg')} /></Field>
        <Field label={clt ? 'PIS' : 'PIS / NIT'}><input value={ed.pis || ''} onChange={u('pis')} /></Field>
        <Field label="Escolaridade"><input value={ed.escolaridade || ''} onChange={u('escolaridade')} placeholder={est ? 'curso e instituição' : 'ex.: médio completo'} /></Field>
        <Field label="CEP"><input value={ed.cep || ''} onChange={u('cep')} onBlur={(e) => buscarCep(e.target.value)} placeholder="preenche o endereço" /></Field>
        <Field label="Endereço"><input value={ed.endereco || ''} onChange={u('endereco')} placeholder="rua, número, bairro, cidade, CEP" /></Field>
        <Field label="Banco ou PIX para pagamento"><input value={ed.banco_pix || ''} onChange={u('banco_pix')} placeholder="banco, agência e conta, ou chave PIX" /></Field>
        <Field label="Camiseta"><input value={ed.tam_camiseta || ''} onChange={u('tam_camiseta')} placeholder="ex.: G" /></Field>
        <Field label="Calça"><input value={ed.tam_calca || ''} onChange={u('tam_calca')} placeholder="ex.: 42" /></Field>
        <Field label="Botina"><input value={ed.tam_botina || ''} onChange={u('tam_botina')} placeholder="ex.: 41" /></Field>
        <Field label="Dependentes (um por linha: nome, parentesco, nascimento, CPF)"><textarea rows={2} value={ed.dependentes || ''} onChange={u('dependentes')} /></Field>
      </div></div>}
      {rh && !terc && <div className="fgrp"><h4>Remuneração e benefícios</h4><div className="fields">
        {!clt && <Field label="Forma de remuneração"><select value={ed.remuneracao_base} onChange={u('remuneracao_base')}><option value="mensal">Valor mensal</option><option value="dia">Por dia trabalhado (diária)</option></select></Field>}
        <Field label={clt ? 'Salário (R$/mês)' : est ? 'Bolsa (R$)' : ed.remuneracao_base === 'dia' ? 'Diária (R$/dia)' : 'Valor mensal (R$)'}><input type="number" step="0.01" value={ed.salario ?? ''} onChange={u('salario')} />
          {Number(ed.salario) > 0 && (() => {
            const dia = !clt && ed.remuneracao_base === 'dia'
            const h = Number(ed.salario) / (dia ? 8 : clt ? 210 : 220)
            return <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>Valor da hora {brl(h)} (salário ÷ {clt ? 210 : 220}) · extra em dia útil e sábado (+{clt ? 60 : 50}%) {brl(h * (clt ? 1.6 : 1.5))} · domingo e feriado (+100%) {brl(h * 2)} · falta {brl(Number(ed.salario) / 30)}/dia. Também é a hora usada no custo das obras.</div>
          })()}</Field>
        {clt && <Field label="Vale-alimentação (R$/mês, pago na folha)"><input type="number" step="0.01" value={ed.va_mensal ?? ''} onChange={u('va_mensal')} placeholder="ex.: 509,98" /></Field>}
        {(clt || est) && <Field label="Vale-transporte (R$ por dia trabalhado)"><input type="number" step="0.01" value={ed.vt_dia ?? ''} onChange={u('vt_dia')} /></Field>}
        {clt && <Field label="Adiantamento (% do salário, dia 15)"><input type="number" step="1" value={ed.adiantamento_pct ?? ''} onChange={u('adiantamento_pct')} /></Field>}
        {coop && <Field label="Cartão Flash (R$)"><input type="number" step="0.01" value={ed.flash_valor ?? ''} onChange={u('flash_valor')} /></Field>}
        {coop && <Field label="Flash é"><select value={ed.flash_base} onChange={u('flash_base')}><option value="mensal">Valor mensal</option><option value="dia">Por dia trabalhado</option></select></Field>}
        {coop && <Field label="Taxa da cooperativa (% sobre o valor)"><input type="number" step="0.01" value={ed.taxa_coop_pct ?? ''} onChange={u('taxa_coop_pct')} /></Field>}
        <Field label="Outros benefícios fixos (R$/mês)"><input type="number" step="0.01" value={ed.outros_beneficios ?? ''} onChange={u('outros_beneficios')} /></Field>
        <Field label="Observações"><input value={ed.obs || ''} onChange={u('obs')} /></Field>
      </div></div>}
      {!rh && <div className="muted">Salário e benefícios ficam em Pessoas › RH e Pessoas.</div>}
    </Modal>
  )
}

export function FuncionariosParam() {
  const { bump } = useApp()
  const [lista, setLista] = useState([]), [ed, setEd] = useState(null)
  const [toast, setToast] = useToast()
  const load = () => api('pessoas/funcionarios').then(setLista)
  useEffect(() => { load() }, [])
  return (
    <div className="card">
      <div className="row"><div><h2>Funcionários</h2><div className="sub">Quem aparece no Controle de presença e na folha. Administrativos já vêm com o local Escritório.</div></div>
        <span className="spacer" /><button className="btn gold" onClick={() => setEd({})}>+ Novo funcionário</button></div>
      <div className="tablewrap"><table className="t"><thead><tr><th>Nome</th><th>Função</th><th>Tipo</th><th>Área</th><th>Empresa</th><th>Admissão</th><th>Desligamento</th><th>Situação</th></tr></thead><tbody>
        {lista.map((f) => <tr key={f.id} className={'click' + (f.ativo ? '' : ' vazio')} onClick={() => setEd(f)}><td>{f.nome}</td><td>{f.funcao}</td><td>{rotuloTipo(f.tipo)}</td><td>{rotuloArea(f.area)}</td><td>{f.empresa}</td><td>{dateBR(f.admissao)}</td><td>{dateBR(f.desligamento)}</td><td>{f.ativo ? <Badge tone="ok">ATIVO</Badge> : <Badge>INATIVO</Badge>}</td></tr>)}
        {lista.length === 0 && <tr><td colSpan={8} className="muted" style={{ padding: 14 }}>Nenhum funcionário cadastrado.</td></tr>}
      </tbody></table></div>
      {ed && <FuncionarioModal f={ed} onClose={() => setEd(null)} onSalvo={(m) => { setEd(null); setToast(m); load(); bump() }} />}
      {toast}
    </div>
  )
}

export function FeriadosParam() {
  const { ano } = useApp()
  const [a, setA] = useState(ano), [lista, setLista] = useState([]), [novo, setNovo] = useState({ data: '', nome: '' })
  const load = () => api(`pessoas/feriados?ano=${a}`).then(setLista)
  useEffect(() => { load() }, [a]) // eslint-disable-line
  async function add() { await api('pessoas/feriados', { method: 'POST', body: novo }); setNovo({ data: '', nome: '' }); load() }
  async function del(d) { if (window.confirm('Remover este feriado?')) { await api(`pessoas/feriados/${d}`, { method: 'DELETE' }); load() } }
  return (
    <div className="card">
      <h2>Feriados</h2><div className="sub">Aparecem em cinza no Controle de presença e não contam como dia útil. Trabalho em feriado conta como dia extra.</div>
      <div className="row" style={{ marginBottom: 10 }}>
        <label className="row" style={{ gap: 6 }}>Ano <input type="number" value={a} onChange={(e) => setA(e.target.value)} style={{ width: 84 }} /></label>
        <span className="spacer" />
        <input type="date" value={novo.data} onChange={(e) => setNovo({ ...novo, data: e.target.value })} />
        <input placeholder="Nome do feriado" value={novo.nome} onChange={(e) => setNovo({ ...novo, nome: e.target.value })} />
        <button className="btn gold" disabled={!novo.data} onClick={add}>Adicionar</button>
      </div>
      <div className="tablewrap"><table className="t"><thead><tr><th>Data</th><th>Dia</th><th>Feriado</th><th /></tr></thead><tbody>
        {lista.map((f) => <tr key={f.data}><td>{dateBR(f.data)}</td><td>{['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'][(new Date(f.data + 'T12:00').getDay() + 6) % 7]}</td><td>{f.nome}</td><td><button className="btn sm danger" onClick={() => del(f.data)}>Remover</button></td></tr>)}
      </tbody></table></div>
    </div>
  )
}

export function FolhaParam() {
  const { bump } = useApp()
  const [p, setP] = useState(null)
  const [toast, setToast] = useToast()
  useEffect(() => { api('params').then(setP) }, [])
  if (!p) return null
  const inp = (k, lab, step = '0.01') => <Field label={lab}><input type="number" step={step} value={p[k] ?? ''} onChange={(e) => setP({ ...p, [k]: e.target.value })} /></Field>
  async function salvar() {
    const chaves = ['folha_jornada_horas', 'folha_meio_periodo_horas', 'folha_horas_mes', 'folha_horas_mes_clt', 'folha_tolerancia_atraso_min', 'folha_adicional_extra_pct', 'folha_adicional_domingo_pct', 'folha_adicional_extra_clt_pct', 'folha_fgts_pct', 'folha_inss_iluminar_pct', 'folha_inss_lumeris_pct', 'folha_provisoes', 'folha_dia_adiantamento', 'folha_dia_saldo', 'folha_dia_cooperados', 'folha_dia_fechamento_flash', 'folha_dia_encargos']
    await api('params', { method: 'PUT', body: Object.fromEntries(chaves.map((k) => [k, p[k]])) }); bump(); setToast('Regras da folha salvas.')
  }
  return (
    <div className="card">
      <h2>Regras da folha</h2><div className="sub">Usadas pela calculadora em RH e Pessoas e nas contas a pagar geradas. Os percentuais você preenche quando tiver os números da contabilidade.</div>
      <div className="fields" style={{ marginTop: 10 }}>
        {inp('folha_jornada_horas', 'Horas de um dia inteiro no Controle de presença', '0.5')}
        {inp('folha_meio_periodo_horas', 'Meio período (horas)', '0.5')}
        {inp('folha_horas_mes', 'Horas do mês: salário ÷ horas = valor da hora (cooperado e estágio; CLT até 15/12/2026)', '1')}
        {inp('folha_horas_mes_clt', 'Só CLT, desde 16/12/2026 (jornada de 42 h): horas do mês. Vazio = 210', '1')}
        {inp('folha_tolerancia_atraso_min', 'Tolerância de atraso no dia (minutos). Até este tempo não desconta; passou, desconta o atraso inteiro', '1')}
        {inp('folha_adicional_extra_pct', 'Hora extra em dia útil e sábado (%)', '1')}
        {inp('folha_adicional_domingo_pct', 'Hora trabalhada em domingo e feriado (%)', '1')}
        {inp('folha_adicional_extra_clt_pct', 'Só CLT: hora extra em dia útil e sábado (%), como a contabilidade', '1')}
        {inp('folha_fgts_pct', 'FGTS (% sobre o salário bruto)')}
        {inp('folha_inss_iluminar_pct', 'INSS patronal + RAT + terceiros · Iluminar (%)')}
        {inp('folha_inss_lumeris_pct', 'INSS patronal · Lumeris (%) – Simples costuma ser 0')}
        <Field label="Provisão de férias + 1/3 e 13º no custo"><select value={String(p.folha_provisoes ?? '1')} onChange={(e) => setP({ ...p, folha_provisoes: e.target.value })}><option value="1">Sim (custo real da pessoa)</option><option value="0">Não</option></select></Field>
        {inp('folha_dia_adiantamento', 'Dia do adiantamento CLT (no mês)', '1')}
        {inp('folha_dia_saldo', 'Dia do saldo CLT e da bolsa de estágio (dia fixo do mês seguinte)', '1')}
        {inp('folha_dia_cooperados', 'Dia de pagamento dos cooperados (mês seguinte)', '1')}
        {inp('folha_dia_fechamento_flash', 'Dia de fechar o Flash do mês seguinte', '1')}
        {inp('folha_dia_encargos', 'Dia de FGTS e INSS (mês seguinte)', '1')}
      </div>
      <div className="row" style={{ marginTop: 12 }}><span className="spacer" /><button className="btn pri" onClick={salvar}>Salvar regras</button></div>
      {toast}
    </div>
  )
}

export const fmtVerba = { salario_base: 'Salário base', desconto_faltas: 'Desconto de faltas', desconto_atraso: 'Desconto de atrasos / saídas antecipadas', salario_bruto: 'Salário bruto', adiantamento: 'Adiantamento (bruto)',
  saldo_salario: 'Saldo do salário (líquido)', vt: 'VT usado no mês (custo: vales − 6%)', fgts: 'FGTS', inss_patronal: 'INSS patronal', provisao_ferias: 'Provisão férias + 1/3', provisao_13: 'Provisão 13º',
  encargos_provisoes: 'Encargos s/ provisões', outros_beneficios: 'Outros benefícios', remuneracao: 'Remuneração', flash: 'Flash usado no mês (custo)', taxa_cooperativa: 'Taxa da cooperativa', vt_a_pagar: 'VT a pagar (mês seguinte)', horas_extras: 'Horas extras', horas_extras_50: 'Horas extras +50% (dia útil e sábado)', horas_extras_100: 'Horas extras +100% (domingo e feriado)', desconto_dsr: 'Desconto do DSR (semana com falta)', irrf_saldo: 'IRRF descontado no saldo', horas_normais_valor: 'Horas normais', flash_a_pagar: 'Flash a pagar (mês seguinte)',
  reflexo_dsr: 'Reflexo das extras no DSR', ferias_pagas: 'Férias / abono pagos no mês', vale_alimentacao: 'Vale-alimentação', inss_empregado: 'INSS descontado (guia)',
  irrf: 'IRRF retido (DARF)', contribuicao: 'Contribuição assistencial', consignado: 'Consignado (crédito do trabalhador)', seguro: 'Seguro de vida',
  vt_desconto: 'Desconto do VT (6%)', adiantamento_liquido: 'Adiantamento líquido pago' }
export const brlz = (v) => (v ? brl(v) : '–')
