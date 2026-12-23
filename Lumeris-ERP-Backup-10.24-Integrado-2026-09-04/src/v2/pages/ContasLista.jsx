// Contas a pagar / Contas a receber no modelo Conta Azul: cartões de totais, filtros, lista e ações em lote.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, brl, dateBR, download, money, nomePorCnpj, useApp } from '../lib'
import { Badge, Empty, Field, Icon, Modal, useToast } from '../components/ui'
import { bateEmpresa } from '../lib/empresa'
import CategoriaDre, { valorCategoria } from '../components/CategoriaDre'
import { baixarCSV, deslocar, hojeISO, intervalo, num2, rotuloPeriodo } from './bancoUtil'
import { casaCodigoCliente } from '../lib/codigoCliente'

const addMes = (s, k) => { const [y, m, d] = s.split('-').map(Number); const t = new Date(y, m - 1 + k, 1); const ult = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(Math.min(d, ult)).padStart(2, '0')}` }
function gerar(valor, n, primeira) {
  if (!(valor > 0) || !(n >= 1) || !primeira) return []
  const cada = Math.floor((valor / n) * 100) / 100
  return Array.from({ length: n }, (_, i) => ({ data_prevista: addMes(primeira, i), valor: i < n - 1 ? cada : Math.round((valor - cada * (n - 1)) * 100) / 100 }))
}
const ORIGEM = { instalacao: 'Projeto instalação', manutencao: 'Projeto manutenção', continua: 'Manutenção preventiva', seguros: 'Seguro / monitoramento', lancamento: 'Lançamento avulso', custo: 'Custos' }

// situação "à Conta Azul"
function situacao(i, hoje) {
  if (i.status === 'Baixado') return 'pago'
  if (i.sem_valor) return 'preencher'
  const d = i.data_efetiva
  if (!d) return 'sem'
  if (d < hoje) return 'vencido'
  if (d === hoje) return 'hoje'
  return 'avencer'
}

export default function ContasLista({ tipo }) {
  const { refreshKey, bump, go, visao, meta } = useApp()
  const pagar = tipo === 'pagar'
  const [d, setD] = useState(null)
  const [opc, setOpc] = useState(null)
  const [erro, setErro] = useState('')
  const [modo, setModo] = useState('mes')
  const [ref, setRef] = useState(hojeISO())
  const [de, setDe] = useState('')
  const [ate, setAte] = useState('')
  const [busca, setBusca] = useState('')
  const [card, setCard] = useState('todos')
  const [mais, setMais] = useState(false)
  const [fCat, setFCat] = useState('')
  const [fCc, setFCc] = useState('')
  const [fConta, setFConta] = useState('')
  const [fOrigem, setFOrigem] = useState('')
  const [sel, setSel] = useState(new Set())
  const [nova, setNova] = useState(null)
  const [ed, setEd] = useState(null)
  const [bx, setBx] = useState(null)
  const [ep, setEp] = useState(null)          // edição de uma parcela de projeto (estilo Conta Azul)
  const [lote, setLote] = useState(null)
  const [toast, setToast] = useToast()
  const [ncc, setNcc] = useState(null)       // novo centro de custo: { nome, alvo: 'nova' | 'ed' | null }
  const [bol, setBol] = useState(null)       // boleto Itaú com Pix (7/12/2026): { item, vencimento, b (boleto já emitido), busy }

  const load = useCallback(() => {
    api('contas').then((r) => { setD(r); setErro('') }).catch((e) => setErro(e.message))
    api('banco/opcoes').then(setOpc).catch(() => {})
  }, [])
  useEffect(load, [load, refreshKey])
  useEffect(() => { setSel(new Set()); setCard('todos') }, [tipo])

  const hoje = d ? d.hoje : hojeISO()
  const [ini, fim] = intervalo(modo, ref, de, ate)
  const chave = (i) => `${i.origem}|${i.ref}|${i.n}`

  const base = useMemo(() => (d ? d.itens.filter((i) => {
    if (i.tipo !== tipo) return false
    if (!bateEmpresa(i.empresa, visao, i.sem_empresa)) return false
    const dt = i.status === 'Baixado' ? (i.baixa_data || i.data_efetiva) : i.data_efetiva
    if (ini || fim) {
      if (!dt) return false
      if (ini && dt < ini) return false
      if (fim && dt > fim) return false
    }
    if (fCat && (i.categoria || '') !== fCat) return false
    if (fCc && (i.centro_custos || '') !== fCc) return false
    if (fConta && String(i.conta_id || '') !== fConta) return false
    if (fOrigem && i.origem !== fOrigem) return false
    const q = busca.trim().toLowerCase()
    return !q || casaCodigoCliente(busca, i) ||
      `${i.cliente || ''} ${i.cliente_codigo || ''} ${i.descricao || ''} ${i.categoria || ''} ${i.centro_custos || ''} ${i.banco || ''} ${i.cod || ''} ${i.valor}`.toLowerCase().includes(q)
  }) : []), [d, tipo, visao, ini, fim, fCat, fCc, fConta, fOrigem, busca])

  const soma = (f) => base.filter(f).reduce((s, i) => s + i.valor, 0)
  const cnt = (f) => base.filter(f).length
  const S = (i) => situacao(i, hoje)
  const cards = [
    ['vencido', 'Vencidos', soma((i) => S(i) === 'vencido'), cnt((i) => S(i) === 'vencido'), 'bad'],
    ['hoje', pagar ? 'Vencem hoje' : 'Vencem hoje', soma((i) => S(i) === 'hoje'), cnt((i) => S(i) === 'hoje'), 'warn'],
    ['avencer', 'A vencer', soma((i) => S(i) === 'avencer'), cnt((i) => S(i) === 'avencer'), 'info'],
    ['pago', pagar ? 'Pagos' : 'Recebidos', soma((i) => S(i) === 'pago'), cnt((i) => S(i) === 'pago'), 'ok'],
    ['todos', 'Total do período', soma(() => true), base.length, ''],
  ]
  const lista = useMemo(() => (card === 'todos' ? base : base.filter((i) => S(i) === card)), [base, card, hoje]) // eslint-disable-line
  const aPreencher = base.filter((i) => S(i) === 'preencher')
  const semData = (d ? d.itens : []).filter((i) => i.tipo === tipo && !i.data_efetiva && i.status !== 'Baixado' && !i.sem_valor)

  function alternar(i) { const k = chave(i); const n = new Set(sel); n.has(k) ? n.delete(k) : n.add(k); setSel(n) }
  const todosSel = lista.length > 0 && lista.every((i) => sel.has(chave(i)))
  const selecionados = lista.filter((i) => sel.has(chave(i)))

  async function criarCentro() {
    try {
      const r = await api('banco/centros-custo', { method: 'POST', body: { nome: ncc.nome } })
      setOpc((o) => ({ ...(o || {}), centros_custo: r.centros_custo }))
      if (ncc.alvo === 'nova') setNova((n) => ({ ...n, centro_custos: r.nome }))
      if (ncc.alvo === 'ed') setEd((e) => ({ ...e, centro_custos: r.nome }))
      setToast(`Centro de custo “${r.nome}” criado.`); setNcc(null)
    } catch (e) { setToast(e.message) }
  }
  async function run(fn, msg) { try { await fn(); if (msg) setToast(msg); load(); bump() } catch (e) { setToast(e.message) } }

  async function criar() {
    if (pagar && !nova.cat_sel) return setToast('Escolha a categoria (linha da DRE) ou “Fora da DRE”.')
    await run(async () => {
      await api('contas/nova', { method: 'POST', body: { ...nova, tipo: pagar ? 'Pagar' : 'Receber', parcelas: nova.recorrente ? nova.parcelas : 1 } })
      setNova(null)
    }, pagar ? 'Despesa criada.' : 'Receita criada.')
  }
  async function salvarEdicao() {
    await run(async () => {
      if (ed.pode_prog) {
        const body = { origem: ed.origem, ref: ed.ref, data_prevista: ed.data_prevista || null, forma: ed.forma, parcelas: ed.parcelas || null, conta_id: ed.conta_id || '', justificativa: ed.justificativa }
        if (ed.prog && ed.prog.length > 0) {
          body.parcelas = ed.prog.length
          body.parcelas_lista = ed.prog.map((x) => ({ ...x, forma: ed.forma }))
          const s = ed.prog.reduce((a, x) => a + Number(x.valor || 0), 0)
          if (s > ed.total_prog + 0.01 && !window.confirm(`A soma das parcelas (${brl(s)}) passa do saldo (${brl(ed.total_prog)}). Salvar mesmo assim?`)) throw new Error('Edição cancelada.')
        }
        await api('contas', { method: 'PUT', body })
      } else if (ed.origem === 'custo' || ed.origem === 'lancamento') {
        await api('contas/editar', { method: 'PUT', body: {
          origem: ed.origem, ref: ed.ref, valor: ed.valor, vencimento: ed.vencimento_novo, categoria: ed.categoria || null, centro_custos: ed.centro_custos || null,
          empresa: ed.empresa, conta_id: ed.conta_id || null, observacao: ed.observacao || null, forma: ed.forma || null,
          ...(ed.origem === 'custo' ? { descricao: ed.descricao_nova, fornecedor: ed.cliente } : { fornecedor_cliente: ed.cliente }),
          ...(ed.origem === 'custo' && ed.cat_mudou ? { codigo: ed.codigo, so_pagamento: ed.so_pagamento } : {}) } })
      } else {
        await api('contas', { method: 'PUT', body: { origem: ed.origem, ref: ed.ref, data_prevista: ed.data_prevista || null, forma: ed.forma, conta_id: ed.conta_id || '', justificativa: ed.justificativa } })
      }
      setEd(null)
    }, 'Salvo.')
  }
  const abrirParcela = (i) => setEp({ ...i, data_prevista: i.data_efetiva || '', forma: i.forma || '', conta_id: i.conta_id || '', juros: i.juros || '', multa: i.multa || '', tarifa: i.tarifa || '', desconto: '', desconto_ja: i.desconto || 0, observacao: '' })
  async function salvarParcela() {
    if (ep.enviando) return
    setEp({ ...ep, enviando: true })
    try {
      const desc = Number(ep.desconto || 0)
      // valor_atual: o servidor só aplica se a parcela ainda tiver o valor mostrado aqui (envio repetido não desconta 2 vezes)
      await api('contas/editar-parcela', { method: 'POST', body: { origem: ep.origem, ref: ep.ref, n: ep.n, data_prevista: ep.data_prevista, forma: ep.forma, conta_id: ep.conta_id,
        desconto: ep.desconto, juros: ep.juros, multa: ep.multa, tarifa: ep.tarifa, observacao: ep.observacao, valor_atual: ep.valor } })
      setToast(desc > 0 ? `Parcela atualizada. Desconto de ${brl(desc)} abatido da venda do projeto.` : 'Parcela atualizada no projeto.')
      setEp(null); load(); bump()
    } catch (e) { setToast(e.message); setEp((x) => (x ? { ...x, enviando: false } : x)) }
  }
  async function baixar() {
    await run(async () => {
      await api('contas/baixar', { method: 'POST', body: { origem: bx.origem, ref: bx.ref, n: bx.n, data: bx.data, valor: bx.valor } })
      setBx(null)
    }, pagar ? 'Pagamento registrado.' : 'Recebimento registrado.')
  }
  async function baixarLote() {
    await run(async () => {
      await api('contas/baixar-lote', { method: 'POST', body: { data: lote.data, itens: selecionados.filter((i) => i.baixavel && i.status !== 'Baixado' && !i.sem_valor).map((i) => ({ origem: i.origem, ref: i.ref, n: i.n, valor: i.valor })) } })
      setLote(null); setSel(new Set())
    }, 'Baixas registradas.')
  }
  async function excluirSel() {
    const ok = selecionados.filter((i) => i.origem === 'custo' || i.origem === 'lancamento')
    if (!ok.length) return setToast('Só lançamentos de Custos e avulsos podem ser excluídos aqui.')
    if (!window.confirm(`Excluir ${ok.length} lançamento(s)? Isso também tira o valor da DRE.`)) return
    await run(async () => { await api('contas/excluir', { method: 'POST', body: { itens: ok.map((i) => ({ origem: i.origem, ref: i.ref })) } }); setSel(new Set()) }, 'Excluído.')
  }
  const podeBoleto = (i, s) => !pagar && s !== 'pago' && s !== 'preencher' && i.valor > 0 && (d?.boleto_empresas || []).includes((i.empresa || '').toUpperCase())
  function abrirBoleto(i) {
    const h = hojeISO()
    setBol({ item: i, vencimento: i.data_efetiva && i.data_efetiva >= h ? i.data_efetiva : h, b: i.boleto && i.boleto.situacao === 'emitido' ? i.boleto : null })
    if (i.boleto) api(`contas/boleto/${i.boleto.id}/consultar`, { method: 'POST', body: { origem: i.origem, ref: i.ref } })
      .then((b) => { setBol((x) => (x ? { ...x, b } : x)); if (b.situacao !== 'emitido') { load(); bump() } }).catch(() => {})
  }
  async function boletoAcao(acao) {
    const { item: i } = bol
    setBol({ ...bol, busy: true, erro: '' })
    try {
      if (acao === 'emitir') {
        const b = await api('contas/boleto', { method: 'POST', body: { origem: i.origem, ref: i.ref, n: i.n, vencimento: bol.vencimento } })
        setBol({ ...bol, b, busy: false }); setToast(`Boleto ${b.nosso_numero} registrado no Itaú.`)
      } else {
        if (!window.confirm('Cancelar este boleto no Itaú? O cliente não conseguirá mais pagar por ele.')) return setBol({ ...bol, busy: false })
        await api(`contas/boleto/${bol.b.id}/cancelar`, { method: 'POST', body: { origem: i.origem, ref: i.ref } })
        setBol(null); setToast('Boleto cancelado.')
      }
      load(); bump()
    } catch (e) { setBol((x) => (x ? { ...x, busy: false, erro: e.message } : x)) }
  }
  const copiar = (t) => navigator.clipboard?.writeText(t).then(() => setToast('Copiado.'))
  async function desfazer(i) {
    if (!window.confirm('Desfazer a baixa deste lançamento? Se ele estiver conciliado, desvincule na Conciliação.')) return
    run(() => api('contas/baixar', { method: 'POST', body: { origem: i.origem, ref: i.ref, n: i.n, data: '' } }))
  }
  function abrirEdicao(i) {
    const proj = i.origem !== 'lancamento' && i.origem !== 'custo'
    const mesmos = d.itens.filter((x) => x.origem === i.origem && x.ref === i.ref && x.status !== 'Baixado')
    const prog = proj && i.origem !== 'continua'
    const total = prog ? mesmos.reduce((a, x) => a + x.valor, 0) : i.valor
    const pend = mesmos.filter((x) => x.n > 0)
    setEd({ ...i, pode_prog: prog, prog: prog ? pend.map((x) => ({ data_prevista: x.data_prevista || x.data_efetiva || '', valor: x.valor })) : null,
      total_prog: total, n_prog: pend.length || '', primeira: pend[0]?.data_efetiva || i.data_efetiva || '',
      vencimento_novo: i.vencimento || i.data_efetiva || '', descricao_nova: i.descricao, categoria: i.categoria || '', centro_custos: i.centro_custos || '', conta_id: i.conta_id || '',
      cat_sel: valorCategoria(i, meta?.plano || [], meta?.subcategorias || []), cat_mudou: false })
  }
  function regerar(patch) {
    const e = { ...ed, ...patch }
    const n = Number(e.n_prog)
    e.prog = n >= 1 && e.primeira ? gerar(e.total_prog, n, e.primeira) : []
    setEd(e)
  }
  const setParc = (k, campo, v) => setEd({ ...ed, prog: ed.prog.map((x, j) => (j === k ? { ...x, [campo]: v } : x)) })
  const upd = (k) => (e) => setEd({ ...ed, [k]: e.target.value })

  async function preparar() {
    const [y, m] = ref.split('-').map(Number)
    try {
      const mm = `${String(m).padStart(2, '0')}/${y}`
      const pre = await api(`custos/preparar-mes?ano=${y}&mes=${m}`)
      if (!pre.a_criar) return setToast(`Nada a criar: as contas do modelo já estão em ${mm}.`)
      if (!window.confirm(`Criar em ${mm} as ${pre.a_criar} conta(s) do modelo do mês (Banco › Configurações › Modelo do mês)?\nO valor vem do mês anterior como previsão; sem mês anterior fica “A preencher”.`)) return
      const r = await api('custos/preparar-mes', { method: 'POST', body: { ano: y, mes: m } })
      setToast(`${r.criados} conta(s) criada(s) em ${mm}.`); load(); bump()
    } catch (e) { setToast(e.message) }
  }

  function exportar() {
    baixarCSV(`contas_a_${pagar ? 'pagar' : 'receber'}.csv`, ['Vencimento', pagar ? 'Pagamento' : 'Recebimento', 'Descrição', pagar ? 'Fornecedor' : 'Cliente', 'Categoria', 'Centro de custo', 'Empresa', 'Conta financeira', 'Valor', 'Situação'],
      lista.map((i) => [dateBR(i.data_efetiva), i.status === 'Baixado' ? dateBR(i.baixa_data) : '', i.descricao, i.cliente, i.categoria, i.centro_custos, i.empresa, i.banco, num2(i.valor), i.status === 'Baixado' ? (pagar ? 'Pago' : 'Recebido') : S(i)]))
  }

  const rotulo = rotuloPeriodo(modo, ref, ini, fim)
  const TOM = { vencido: 'bad', hoje: 'warn', avencer: 'info', pago: 'ok', preencher: 'warn', sem: '' }
  const NOMES = { vencido: 'Vencido', hoje: 'Vence hoje', avencer: 'A vencer', pago: pagar ? 'Pago' : 'Recebido', preencher: 'A preencher', sem: 'Sem previsão' }

  return (
    <div className="contas-ca">
      <div className="barra noprint">
        <button className="btn gold" onClick={() => setNova({ vencimento: hojeISO(), parcelas: 2, empresa: visao === 'LUMERIS' ? 'LUMERIS' : 'ILUMINAR' })}><Icon n="plus" /> {pagar ? 'Nova despesa' : 'Nova receita'}</button>
        <button className="btn" onClick={() => setNcc({ nome: '', alvo: null })} title="Os clientes já têm centro de custo automático; use para criar outros (ex.: Escritório, Frota)"><Icon n="plus" /> Centro de custo</button>
        {pagar && <button className="btn" onClick={preparar} title="Cria no mês as contas do modelo (roda sozinho na virada do mês; use para adiantar um mês)"><Icon n="cont" /> Abrir mês</button>}
        <span className="spacer" />
        <button className="btn" onClick={() => go('dados')}><Icon n="down" /> Importar</button>
        <button className="btn" onClick={exportar}><Icon n="down" /> Exportar</button>
        <button className="btn" onClick={() => window.print()}><Icon n="print" /> Imprimir</button>
      </div>

      <div className="card filtros noprint">
        <div className="row" style={{ gap: 8 }}>
          <select value={modo} onChange={(e) => setModo(e.target.value)} aria-label="Período">
            <option value="mes">Mês</option><option value="semana">Semana</option><option value="dia">Dia</option><option value="ano">Ano</option><option value="intervalo">Intervalo</option><option value="todos">Todos os vencimentos</option>
          </select>
          {modo !== 'todos' && modo !== 'intervalo' && <>
            <button className="btn sm" onClick={() => setRef(deslocar(modo, ref, -1))} aria-label="Anterior">‹</button>
            {rotulo ? <strong style={{ minWidth: 130, textAlign: 'center' }}>{rotulo}</strong> : <input type="date" value={ref} onChange={(e) => e.target.value && setRef(e.target.value)} />}
            <button className="btn sm" onClick={() => setRef(deslocar(modo, ref, 1))} aria-label="Próximo">›</button>
            <button className="btn sm" onClick={() => setRef(hojeISO())}>Hoje</button>
          </>}
          {modo === 'intervalo' && <><input type="date" value={de} onChange={(e) => setDe(e.target.value)} /> até <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} /></>}
          <input className="busca" placeholder={pagar ? 'Pesquisar por descrição, fornecedor, valor…' : 'Pesquisar por descrição, cliente, valor…'} value={busca} onChange={(e) => setBusca(e.target.value)} />
          <button className={'btn' + (mais ? ' on' : '')} onClick={() => setMais(!mais)}>Mais filtros {(fCat || fCc || fConta || fOrigem) ? '•' : ''}</button>
        </div>
        {mais && (
          <div className="fields" style={{ marginTop: 10 }}>
            <Field label="Categoria"><select value={fCat} onChange={(e) => setFCat(e.target.value)}><option value="">Todas</option>{[...new Set((d?.itens || []).filter((i) => i.tipo === tipo && i.categoria).map((i) => i.categoria))].sort().map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Centro de custo"><select value={fCc} onChange={(e) => setFCc(e.target.value)}><option value="">Todos</option>{(opc?.centros_custo || []).map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Conta financeira"><select value={fConta} onChange={(e) => setFConta(e.target.value)}><option value="">Todas</option>{(d?.contas_fin || []).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></Field>
            <Field label="Origem"><select value={fOrigem} onChange={(e) => setFOrigem(e.target.value)}><option value="">Todas</option>{Object.entries(ORIGEM).filter(([k]) => (pagar ? ['custo', 'lancamento'] : ['instalacao', 'manutencao', 'continua', 'seguros', 'lancamento']).includes(k)).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <div className="field"><label>&nbsp;</label><button className="btn" onClick={() => { setFCat(''); setFCc(''); setFConta(''); setFOrigem(''); setBusca('') }}>Limpar filtros</button></div>
          </div>)}
      </div>

      {erro && <div className="err">{erro}</div>}
      <div className="grid g5 cartoes" style={{ marginTop: 12 }}>
        {cards.map(([k, l, v, n, tom]) => (
          <button key={k} className={'card kpi cartao' + (card === k ? ' on ' : ' ') + tom} onClick={() => setCard(k === card ? 'todos' : k)} aria-pressed={card === k}>
            <div className="lab">{l}</div><div className="val">{brl(v)}</div><div className="hint">{n} lançamento{n === 1 ? '' : 's'}</div>
          </button>))}
      </div>
      {pagar && aPreencher.length > 0 && <div className="note" style={{ marginTop: 10 }}>{aPreencher.length} conta(s) fixa(s) do mês ainda <b>sem valor</b>. Clique em “Preencher” na linha para informar o valor e o vencimento.</div>}
      {!pagar && semData.length > 0 && <div className="note" style={{ marginTop: 10 }}>{semData.length} saldo(s) de clientes sem data prevista ({brl(semData.reduce((s, i) => s + i.valor, 0))}). Escolha “Todos os vencimentos” no período para vê-los e programar.</div>}

      {selecionados.length > 0 && (
        <div className="card lote noprint" style={{ marginTop: 10 }}>
          <b>{selecionados.length} selecionado(s)</b> · {brl(selecionados.reduce((s, i) => s + i.valor, 0))}
          <span className="spacer" />
          <button className="btn gold" onClick={() => setLote({ data: hojeISO() })}>{pagar ? 'Dar baixa (pagar)' : 'Dar baixa (receber)'}</button>
          <button className="btn danger" onClick={excluirSel}>Excluir</button>
          <button className="btn" onClick={() => setSel(new Set())}>Limpar seleção</button>
        </div>)}

      <div className="card" style={{ marginTop: 12, padding: 0 }}>
        {!d ? <p style={{ padding: 16 }}>Carregando…</p> : lista.length === 0 ? <Empty title="Nenhum lançamento neste filtro">Mude o período, a busca ou os filtros.</Empty> : (
          <div className="tablewrap big" style={{ border: 0 }}><table className="t">
            <thead><tr>
              <th className="noprint" style={{ width: 28 }}><input type="checkbox" checked={todosSel} onChange={() => setSel(todosSel ? new Set() : new Set(lista.map(chave)))} aria-label="Selecionar todos" /></th>
              <th>Vencimento</th><th>{pagar ? 'Pagamento' : 'Recebimento'}</th><th>Resumo do lançamento</th>
              <th className="num">Total (R$)</th><th className="num">{pagar ? 'A pagar (R$)' : 'A receber (R$)'}</th><th>Situação</th><th className="noprint">Ações</th></tr></thead>
            <tbody>{lista.map((i) => {
              const s = S(i)
              return (
                <tr key={chave(i)} className={sel.has(chave(i)) ? 'sel' : ''}>
                  <td className="noprint"><input type="checkbox" checked={sel.has(chave(i))} onChange={() => alternar(i)} aria-label="Selecionar" /></td>
                  <td>{dateBR(i.data_efetiva) || '–'}</td>
                  <td>{i.status === 'Baixado' ? dateBR(i.baixa_data) : ''}</td>
                  <td className="resumo">
                    <div><strong>{i.descricao}</strong></div>
                    <div className="sub">
                      {i.cliente && i.cliente !== i.descricao ? <span>{i.cliente}</span> : null}
                      {i.categoria ? <span className="chip">{i.categoria}</span> : null}
                      {i.centro_custos ? <span className="chip cc">{i.centro_custos}</span> : null}
                      {i.empresa ? <span className="chip emp">{i.empresa}</span> : null}
                      {i.banco ? <span className="chip bco">{i.banco}</span> : null}
                      <span className="org">{ORIGEM[i.origem]}{i.parcelas && i.n ? ` · ${i.n}/${i.parcelas}` : ''}</span>
                      {i.possivel_duplicado ? <span className="chip bad">possível duplicidade</span> : null}
                      {i.link_mov ? <span className="chip ok">conciliado</span> : null}
                      {i.boleto ? <span className={'chip ' + (i.boleto.situacao === 'pago' ? 'ok' : '')}>{i.boleto.situacao === 'pago' ? 'boleto pago' : `boleto ${i.boleto.nosso_numero}`}</span> : null}
                    </div>
                  </td>
                  <td className="num">{money(i.valor)}</td>
                  <td className="num">{s === 'pago' ? '–' : money(i.valor)}</td>
                  <td><Badge tone={TOM[s]}>{NOMES[s]}</Badge></td>
                  <td className="noprint" style={{ whiteSpace: 'nowrap' }}>
                    {s === 'preencher' && <button className="btn sm gold" onClick={() => abrirEdicao(i)}>Preencher</button>}{' '}
                    {s !== 'pago' && s !== 'preencher' && i.baixavel && <button className="btn sm gold" onClick={() => setBx({ origem: i.origem, ref: i.ref, n: i.n, data: hojeISO(), valor: i.valor, cliente: i.cliente })}>{pagar ? 'Pagar' : 'Receber'}</button>}{' '}
                    {!pagar && s !== 'pago' && ['instalacao', 'manutencao', 'seguros'].includes(i.origem) && <button className="btn sm" onClick={() => abrirParcela(i)}>Editar</button>}{' '}
                    {s !== 'pago' && s !== 'preencher' && <button className="btn sm" onClick={() => abrirEdicao(i)}>{i.origem === 'custo' || i.origem === 'lancamento' ? 'Editar' : 'Programar'}</button>}{' '}
                    {(podeBoleto(i, s) || (i.boleto && i.boleto.situacao === 'emitido')) && <button className="btn sm" onClick={() => abrirBoleto(i)}>Boleto</button>}
                    {s === 'pago' && i.baixavel && !i.link_mov && <button className="btn sm" onClick={() => desfazer(i)}>Desfazer</button>}
                  </td>
                </tr>)
            })}</tbody>
            <tfoot><tr><td className="noprint" /><td colSpan={3}>Total ({lista.length})</td><td className="num">{money(lista.reduce((s, i) => s + i.valor, 0))}</td><td className="num">{money(lista.filter((i) => S(i) !== 'pago').reduce((s, i) => s + i.valor, 0))}</td><td colSpan={2} /></tr></tfoot>
          </table></div>)}
      </div>

      {bol && (
        <Modal title={`Boleto com Pix · ${bol.item.cliente || bol.item.descricao}`} onClose={() => setBol(null)}
          footer={bol.b ? <><button className="btn danger" disabled={bol.busy} onClick={() => boletoAcao('cancelar')}>Cancelar boleto</button><span className="spacer" />
            <button className="btn" onClick={() => setBol(null)}>Fechar</button>
            <button className="btn gold" onClick={() => download(`contas/boleto/${bol.b.id}.pdf`)}>PDF do boleto</button></>
            : <><button className="btn" onClick={() => setBol(null)}>Cancelar</button>
              <button className="btn gold" disabled={bol.busy} onClick={() => boletoAcao('emitir')}>{bol.busy ? 'Registrando no Itaú…' : 'Gerar boleto'}</button></>}>
          {bol.erro && <div className="err" style={{ marginBottom: 8 }}>{bol.erro}</div>}
          <p><b>{bol.item.descricao}</b> · {brl(bol.b ? bol.b.valor : bol.item.valor)}</p>
          {bol.b ? <>
            <p className="hint">Nosso número {bol.b.nosso_numero} · vence {dateBR(bol.b.vencimento)} · {bol.b.situacao === 'pago' ? `pago em ${dateBR(bol.b.pago_em)}` : 'em aberto no Itaú'}</p>
            {bol.b.linha_digitavel && <Field label="Linha digitável"><div className="row" style={{ gap: 6 }}><input readOnly value={bol.b.linha_digitavel} style={{ flex: 1 }} /><button className="btn sm" onClick={() => copiar(bol.b.linha_digitavel)}>Copiar</button></div></Field>}
            {bol.b.pix_emv && <Field label="Pix copia e cola"><div className="row" style={{ gap: 6 }}><input readOnly value={bol.b.pix_emv} style={{ flex: 1 }} /><button className="btn sm" onClick={() => copiar(bol.b.pix_emv)}>Copiar</button></div></Field>}
            <p className="hint">Quando o cliente pagar (boleto ou Pix), o sistema dá baixa sozinho na próxima conferência com o Itaú.</p>
          </> : <>
            <Field label="Vencimento"><input type="date" min={hojeISO()} value={bol.vencimento} onChange={(e) => setBol({ ...bol, vencimento: e.target.value })} /></Field>
            <p className="hint">O boleto é registrado no Itaú na conta da {bol.item.empresa}, com QR Code Pix. Os dados do cliente (CPF/CNPJ e endereço) vêm de Projetos › Clientes.</p>
          </>}
        </Modal>)}
      {ncc && (
        <Modal title="Novo centro de custo" onClose={() => setNcc(null)}
          footer={<><button className="btn" onClick={() => setNcc(null)}>Cancelar</button><button className="btn pri" onClick={criarCentro}>Criar</button></>}>
          <p className="hint">Todo cliente cadastrado (instalação, manutenção, preventiva, seguro e monitoramento) já ganha um centro automaticamente. Crie aqui os que não são de cliente.</p>
          <Field label="Nome do centro de custo"><input type="text" autoFocus value={ncc.nome} onChange={(e) => setNcc({ ...ncc, nome: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && criarCentro()} placeholder="Ex.: Escritório, Frota, Marketing" /></Field>
        </Modal>)}
      {nova && (
        <Modal title={pagar ? 'Nova despesa' : 'Nova receita'} onClose={() => setNova(null)} wide
          footer={<><button className="btn" onClick={() => setNova(null)}>Cancelar</button><button className="btn pri" onClick={criar}>Salvar</button></>}>
          <div className="fields">
            <Field label={pagar ? 'Fornecedor' : 'Cliente'}><input type="text" autoFocus value={nova.fornecedor_cliente || ''} onChange={(e) => setNova({ ...nova, fornecedor_cliente: e.target.value })} placeholder="nome ou CNPJ"
              onBlur={async (e) => { const n = await nomePorCnpj(e.target.value); if (n) setNova((x) => ({ ...x, fornecedor_cliente: n })) }} /></Field>
            <Field label="Descrição"><input type="text" value={nova.descricao || ''} onChange={(e) => setNova({ ...nova, descricao: e.target.value })} placeholder={pagar ? 'Ex.: Aluguel galpão' : 'Ex.: Serviço avulso'} /></Field>
            <Field label="Categoria (linha da DRE)"><CategoriaDre receita={!pagar} value={nova.cat_sel || ''} onChange={(c, v) => setNova({ ...nova, ...c, cat_sel: v })} /></Field>
            <Field label="Centro de custo"><div className="row" style={{ gap: 6 }}><input type="text" list="dl-cc" style={{ flex: 1 }} value={nova.centro_custos || ''} onChange={(e) => setNova({ ...nova, centro_custos: e.target.value })} placeholder="Escolha o cliente ou crie um" /><button type="button" className="btn sm" onClick={() => setNcc({ nome: '', alvo: 'nova' })}>+ Novo</button></div></Field>
            <Field label="Empresa"><select value={nova.empresa} onChange={(e) => setNova({ ...nova, empresa: e.target.value })}><option>ILUMINAR</option><option>LUMERIS</option></select></Field>
            <Field label={pagar ? 'Conta financeira (de onde sai)' : 'Conta financeira (onde entra)'}><select value={nova.conta_id || ''} onChange={(e) => setNova({ ...nova, conta_id: e.target.value })}><option value="">Definir na conciliação</option>{(d?.contas_fin || []).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></Field>
            <Field label="Valor (R$)"><input type="number" step="0.01" value={nova.valor || ''} onChange={(e) => setNova({ ...nova, valor: e.target.value })} /></Field>
            <Field label="Vencimento"><input type="date" value={nova.vencimento || ''} onChange={(e) => setNova({ ...nova, vencimento: e.target.value })} /></Field>
            {pagar && <Field label="Forma de pagamento"><select value={nova.forma || ''} onChange={(e) => setNova({ ...nova, forma: e.target.value })}><option value="" />{(d?.formas || []).map((f) => <option key={f}>{f}</option>)}</select></Field>}
          </div>
          <div className="row" style={{ marginTop: 10, gap: 18 }}>
            <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={!!nova.recorrente} onChange={(e) => setNova({ ...nova, recorrente: e.target.checked })} /> Repetir / parcelar (mensal)</label>
            <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={!!nova.pago} onChange={(e) => setNova({ ...nova, pago: e.target.checked, data_pagamento: nova.data_pagamento || nova.vencimento })} /> {pagar ? 'Já foi pago' : 'Já foi recebido'}</label>
          </div>
          {nova.recorrente && (
            <div className="fields" style={{ marginTop: 8 }}>
              <Field label="Quantidade de parcelas"><input type="number" min="2" value={nova.parcelas} onChange={(e) => setNova({ ...nova, parcelas: e.target.value })} /></Field>
              <div className="field"><label>&nbsp;</label><label className="row" style={{ gap: 6 }}><input type="checkbox" checked={!!nova.valor_e_total} onChange={(e) => setNova({ ...nova, valor_e_total: e.target.checked })} /> O valor é o total (dividir)</label></div>
            </div>)}
          {nova.pago && <Field label={pagar ? 'Data do pagamento' : 'Data do recebimento'}><input type="date" value={nova.data_pagamento || ''} onChange={(e) => setNova({ ...nova, data_pagamento: e.target.value })} /></Field>}
          <Field label="Observação"><input type="text" value={nova.observacao || ''} onChange={(e) => setNova({ ...nova, observacao: e.target.value })} /></Field>
          {pagar && <p className="hint">A despesa é gravada em Contas fixas / variáveis na linha da DRE escolhida: entra na DRE pelo mês do vencimento quando paga (kit, comissão, ISS e terceirizados já vêm dos projetos) e na conciliação do banco.</p>}
          <datalist id="dl-cc">{(opc?.centros_custo || []).map((x) => <option key={x}>{x}</option>)}</datalist>
        </Modal>)}

      {ed && (
        <Modal title={`${ed.origem === 'custo' || ed.origem === 'lancamento' ? (ed.sem_valor ? 'Preencher' : 'Editar') : 'Programar'} · ${ed.cliente || ed.descricao || ''}`} onClose={() => setEd(null)} wide
          footer={<><button className="btn" onClick={() => setEd(null)}>Cancelar</button><button className="btn pri" onClick={salvarEdicao}>Salvar</button></>}>
          {(ed.origem === 'custo' || ed.origem === 'lancamento') ? (
            <div className="fields">
              {ed.origem === 'custo' && <Field label="Descrição"><input type="text" value={ed.descricao_nova || ''} onChange={upd('descricao_nova')} /></Field>}
              <Field label={pagar ? 'Fornecedor' : 'Cliente'}><input type="text" value={ed.cliente || ''} onChange={upd('cliente')} placeholder="nome ou CNPJ"
                onBlur={async (e) => { const n = await nomePorCnpj(e.target.value); if (n) setEd((x) => ({ ...x, cliente: n })) }} /></Field>
              <Field label="Valor (R$)"><input type="number" step="0.01" autoFocus={ed.sem_valor} value={ed.valor} onChange={upd('valor')} /></Field>
              <Field label="Vencimento"><input type="date" value={ed.vencimento_novo || ''} onChange={upd('vencimento_novo')} /></Field>
              <Field label="Categoria (linha da DRE)"><CategoriaDre receita={!pagar} value={ed.cat_sel || ''} onChange={(c, v) => setEd({ ...ed, ...c, cat_sel: v, cat_mudou: true })} /></Field>
              <Field label="Centro de custo"><div className="row" style={{ gap: 6 }}><input type="text" list="dl-cc" style={{ flex: 1 }} value={ed.centro_custos} onChange={upd('centro_custos')} readOnly={['instalacao', 'manutencao', 'continua', 'seguros'].includes(ed.origem)} title={['instalacao', 'manutencao', 'continua', 'seguros'].includes(ed.origem) ? 'Vem do cadastro do cliente' : ''} />{!['instalacao', 'manutencao', 'continua', 'seguros'].includes(ed.origem) && <button type="button" className="btn sm" onClick={() => setNcc({ nome: '', alvo: 'ed' })}>+ Novo</button>}</div></Field>
              <Field label="Empresa"><select value={ed.empresa || 'ILUMINAR'} onChange={upd('empresa')}><option>ILUMINAR</option><option>LUMERIS</option></select></Field>
              <Field label="Conta financeira"><select value={ed.conta_id || ''} onChange={upd('conta_id')}><option value="">Definir na conciliação</option>{(d?.contas_fin || []).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></Field>
              {pagar && <Field label="Forma de pagamento"><select value={ed.forma || ''} onChange={upd('forma')}><option value="" />{(d?.formas || []).map((f) => <option key={f}>{f}</option>)}</select></Field>}
              <Field label="Observação"><input type="text" value={ed.observacao || ''} onChange={upd('observacao')} /></Field>
              {ed.categoria && !ed.cat_sel && <p className="hint" style={{ gridColumn: '1 / -1' }}>Categoria antiga: <b>{ed.categoria}</b> (código DRE mantido). Escolha a linha da DRE para trocar.</p>}
              <datalist id="dl-cc">{(opc?.centros_custo || []).map((x) => <option key={x}>{x}</option>)}</datalist>
            </div>) : (
            <>
              <p className="hint">{ed.descricao} · {brl(ed.valor)}</p>
              {!(ed.prog && ed.pode_prog) && <Field label="Data prevista de pagamento"><input type="date" value={ed.data_prevista || ''} onChange={upd('data_prevista')} /></Field>}
              <Field label="Forma de pagamento"><select value={ed.forma || ''} onChange={upd('forma')}><option value="">–</option>{(d?.formas || []).map((f) => <option key={f}>{f}</option>)}</select></Field>
              <Field label="Conta financeira (onde vai entrar)"><select value={ed.conta_id || ''} onChange={upd('conta_id')}><option value="">Definir na conciliação</option>{(d?.contas_fin || []).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></Field>
              {ed.pode_prog && (
                <div className="fgrp">
                  <h4>Programar / renegociar recebimentos · saldo {brl(ed.total_prog)}</h4>
                  <div className="fields">
                    <Field label="Quantidade de parcelas"><input type="number" min="1" value={ed.n_prog} onChange={(e) => regerar({ n_prog: e.target.value })} /></Field>
                    <Field label="Data da 1ª parcela"><input type="date" value={ed.primeira || ''} onChange={(e) => regerar({ primeira: e.target.value })} /></Field>
                  </div>
                  {ed.prog && ed.prog.length > 0 && (
                    <table className="t"><thead><tr><th>Parcela</th><th>Data</th><th className="num">Valor</th></tr></thead><tbody>
                      {ed.prog.map((x, k) => (
                        <tr key={k}><td>{k + 1}/{ed.prog.length}</td>
                          <td><input type="date" value={x.data_prevista || ''} onChange={(e) => setParc(k, 'data_prevista', e.target.value)} /></td>
                          <td><input type="number" step="0.01" value={x.valor} onChange={(e) => setParc(k, 'valor', e.target.value)} style={{ width: 120 }} /></td></tr>))}
                      <tr><td colSpan={2}><strong>Soma</strong></td><td className="num"><strong>{brl(ed.prog.reduce((a, x) => a + Number(x.valor || 0), 0))}</strong></td></tr>
                    </tbody></table>)}
                </div>)}
              <Field label="Justificativa"><textarea rows={3} value={ed.justificativa || ''} onChange={upd('justificativa')} /></Field>
            </>)}
        </Modal>)}

      {ep && (() => {
        const aberto = Number(ep.valor_principal ?? ep.valor) || 0
        const novo = aberto - Number(ep.desconto || 0) + Number(ep.juros || 0) + Number(ep.multa || 0)
        return (
        <Modal title="Nova previsão de vencimento" onClose={() => setEp(null)} wide
          footer={<><button className="btn" onClick={() => setEp(null)}>Cancelar</button><button className="btn pri" disabled={!!ep?.enviando} onClick={salvarParcela}>{ep?.enviando ? 'Salvando…' : 'Concluir'}</button></>}>
          <p className="hint"><b>{ep.descricao}</b> · {ep.cliente}. O que for alterado aqui também é atualizado em <b>Projetos</b>.</p>
          <div className="fields">
            <Field label="Valor aberto"><input type="text" readOnly value={money(aberto)} /></Field>
            <Field label="Vencimento previsto"><input type="date" value={ep.data_prevista} onChange={(e) => setEp({ ...ep, data_prevista: e.target.value })} /></Field>
            <Field label="Forma de pagamento"><select value={ep.forma} onChange={(e) => setEp({ ...ep, forma: e.target.value })}><option value="" />{(d?.formas || []).map((f) => <option key={f}>{f}</option>)}</select></Field>
            <Field label="Conta"><select value={ep.conta_id} onChange={(e) => setEp({ ...ep, conta_id: e.target.value })}><option value="">Definir depois</option>{(d?.contas_fin || []).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></Field>
            <Field label="Desconto (R$)"><input type="number" step="0.01" min="0" value={ep.desconto} onChange={(e) => setEp({ ...ep, desconto: e.target.value })} placeholder={ep.desconto_ja ? '' : '0,00'} /></Field>
            <Field label="Juros (R$)"><input type="number" step="0.01" min="0" value={ep.juros} onChange={(e) => setEp({ ...ep, juros: e.target.value })} /></Field>
            <Field label="Multa (R$)"><input type="number" step="0.01" min="0" value={ep.multa} onChange={(e) => setEp({ ...ep, multa: e.target.value })} /></Field>
            <Field label="Tarifa (R$)"><input type="number" step="0.01" min="0" value={ep.tarifa} onChange={(e) => setEp({ ...ep, tarifa: e.target.value })} /></Field>
          </div>
          <Field label="Observação (opcional)"><input type="text" value={ep.observacao} onChange={(e) => setEp({ ...ep, observacao: e.target.value })} placeholder="Ex.: desconto negociado por pagamento à vista" /></Field>
          <div className="note" style={{ marginTop: 10 }}>
            <div><b>Saldo em aberto: {money(novo)}</b>{ep.tarifa ? ` · líquido na conta ${money(novo - Number(ep.tarifa))}` : ''}</div>
            {Number(ep.desconto) > 0 && <div>O desconto reduz a <b>Venda valor</b> do projeto em {money(Number(ep.desconto))}.</div>}
            {ep.desconto_ja > 0 && <div>Desconto já concedido nesta parcela: {money(ep.desconto_ja)}.</div>}
          </div>
        </Modal>)
      })()}
      {bx && (
        <Modal title={`${pagar ? 'Registrar pagamento' : 'Registrar recebimento'} · ${bx.cliente || ''}`} onClose={() => setBx(null)}
          footer={<><button className="btn" onClick={() => setBx(null)}>Cancelar</button><button className="btn pri" onClick={baixar}>Confirmar</button></>}>
          <Field label="Data"><input type="date" value={bx.data} onChange={(e) => setBx({ ...bx, data: e.target.value })} /></Field>
          {bx.origem !== 'continua' && <Field label="Valor"><input type="number" step="0.01" value={bx.valor} onChange={(e) => setBx({ ...bx, valor: e.target.value })} /></Field>}
          <p className="hint">Quando o extrato chegar, concilie a linha do banco com este lançamento: a baixa que você deu aqui é preservada.</p>
        </Modal>)}

      {lote && (
        <Modal title={`Dar baixa em ${selecionados.length} lançamento(s)`} onClose={() => setLote(null)}
          footer={<><button className="btn" onClick={() => setLote(null)}>Cancelar</button><button className="btn pri" onClick={baixarLote}>Confirmar baixa</button></>}>
          <Field label={pagar ? 'Data do pagamento' : 'Data do recebimento'}><input type="date" value={lote.data} onChange={(e) => setLote({ ...lote, data: e.target.value })} /></Field>
          <p className="hint">Cada lançamento é baixado pelo valor cadastrado.</p>
        </Modal>)}
      {toast}
    </div>
  )
}
