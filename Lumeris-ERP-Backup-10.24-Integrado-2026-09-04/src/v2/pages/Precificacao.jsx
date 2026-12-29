// Precificação de projetos de instalação (24/11/2026): piso (margem mínima), alvo (custo fixo + lucro), régua de mercado (R$/Wp),
// teto pelo valor (payback do cliente) e 3 opções de proposta. O cálculo é do servidor (backend/lumeris/precificacao.py).
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, brl, dateBR, dec, download, isNum, mensagemDrive, pct } from '../lib'
import { Badge, Field, Modal, useToast } from '../components/ui'
import EquipamentosProposta, { totalInversores } from '../components/EquipamentosProposta'
import { baseDosKits } from '../lib/baseKits'
import { valorDigitado } from '../components/ValorCombinado'
import { Parcelas } from '../components/ContratoCampos'
import DadosContrato from './DadosContrato'

const OPC = [['essencial', 'Essencial', 'Só o sistema'], ['completa', 'Completa', 'Sistema + monitoramento'], ['premium', 'Premium', 'Sistema + monitoramento + seguro + preventiva']]
const ST = { RASCUNHO: 'Rascunho', ABERTO: 'Em negociação', FECHADO: 'Fechado', PERDIDO: 'Perdido' }
const tomStatus = { RASCUNHO: '', ABERTO: 'warn', FECHADO: 'ok', PERDIDO: 'bad' }
const n2 = (v) => (Number(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })   // kW e kWp com até 2 casas (2,25 kW; 4,96 kWp)
// porcentagens: a tela mostra 0–100, o servidor recebe 0–1
const p100 = (v) => (isNum(v) ? String(Math.round(v * 10000) / 100) : '')
const p01 = (s) => (s === '' || s == null ? '' : Number(String(s).replace(',', '.')) / 100)
const n = (s) => (s === '' || s == null ? '' : Number(String(s).replace(',', '.')))
const anos = (v) => (isNum(v) ? dec(v) + ' anos' : '–')
// travas do lucro líquido (planilha de formação de preço): abaixo de 12% avisa que está abaixo do mínimo, abaixo de 15% atenção; nenhuma impede salvar ou vender
const TRAVA = { OK: ['ok', 'Lucro OK'], ATENCAO: ['warn', 'Atenção'], BLOQUEADO: ['bad', 'Abaixo do mínimo'] }
const Trava = ({ t }) => (TRAVA[t] ? <Badge tone={TRAVA[t][0]}>{TRAVA[t][1]}</Badge> : null)

function novo(b) {
  const pd = b.padrao
  return { pagamento: null, prazo_instalacao_dias: '', kit_pronto: 'nao', kit_id: '', kit_snap: null, cliente: '', empresa: b.empresa, modulos: '', wp: String(pd.wp || ''), equipe: pd.equipe, inversor_kw: '', cidade: '', km: '', kit: '', instalacao: '', material: '', art: '',
    comissao_pct: '', lucro_pct: p100(pd.lucro_pct), validade_dias: String(pd.validade_dias || 3), forma: 'avista', taxa_cartao: pd.taxa_cartao ? p100(pd.taxa_cartao) : '', tarifa: String(pd.tarifa), payback_max: String(pd.payback_max),
    adicionais: Object.fromEntries(Object.keys(b.adicionais_nomes).map((k) => [k, { venda: pd.adicionais[k].venda || '', custo: pd.adicionais[k].custo || '' }])) }
}
// o que vai ao servidor
function entrada(f) {
  return { ...f, modulos: n(f.modulos), wp: n(f.wp), inversor_kw: n(f.inversor_kw), km: n(f.km), kit: n(f.kit), instalacao: n(f.instalacao), material: n(f.material),
    art: n(f.art), comissao_pct: p01(f.comissao_pct), lucro_pct: p01(f.lucro_pct), taxa_cartao: p01(f.taxa_cartao),
    tarifa: n(f.tarifa), payback_max: n(f.payback_max), validade_dias: n(f.validade_dias), valor_combinado: valorDigitado(f.valor_combinado) || '',
    adicionais: Object.fromEntries(Object.entries(f.adicionais).map(([k, a]) => [k, { venda: n(a.venda), custo: n(a.custo) }])) }
}
// volta do que foi salvo para o formulário
function doSalvo(e) {
  return { pagamento: null, valor_combinado: '', valor_combinado_opcao: '', prazo_instalacao_dias: '', kit_pronto: 'nao', kit_id: '', kit_snap: null, inversor_kw: '', cidade: '', km: '', forma: 'avista', validade_dias: 3, ...e, comissao_pct: p100(e.comissao_pct), lucro_pct: p100(e.lucro_pct), taxa_cartao: p100(e.taxa_cartao) || '', ...(isNum(e.valor_combinado) ? { valor_combinado: String(e.valor_combinado).replace('.', ',') } : {}),
    adicionais: Object.fromEntries(Object.entries(e.adicionais || {}).map(([k, a]) => [k, { venda: a.venda ?? '', custo: a.custo ?? '' }])) }
}

// Instalação = instalador + material + ART + deslocamento: cada parcela com a conta e o campo para trocar o valor
const FAIXA_MAT = { A: 'inversor até 8 kW', B: 'inversor de 8 a 26 kW', C: 'inversor acima de 26 kW' }
const Soma = ({ nome, conta, total, children }) => (
  <div className="pz-soma"><div><b>{nome}</b><small>{conta}</small></div>{children || <span />}<span className="num">{isNum(total) ? brl(total) : '–'}</span></div>)

// régua: onde cada referência cai, do menor ao maior preço
function Regua({ r, promo = null }) {
  const pts = [['Piso', r.piso.preco, 'var(--bad)'], ['Alvo', r.alvo.preco, 'var(--ink)'], ['Nossa mediana', r.mercado.preco_mediana, '#2F5D7C'],
    ['Greener', r.mercado.preco_greener, '#6b6b63'], ['Teto (payback)', r.valor.teto, '#26774A'], ['Preço da promoção', promo, '#B5651D']].filter((p) => isNum(p[1]) && p[1] > 0).sort((a, c) => a[1] - c[1])
  const sug = r.sugerido.preco
  // escala até 35% acima do sugerido: o que passa disso (em geral o teto) fica na ponta, com seta
  const vals = [...pts.map((p) => p[1]), sug], lo = Math.min(...vals) * 0.97, hi = Math.min(Math.max(...vals) * 1.02, sug * 1.35)
  const x = (v) => Math.min(((v - lo) / (hi - lo)) * 100, 100)
  pts.forEach((p) => { if (p[1] > hi) p[0] = p[0] + ' →' })
  // cada rótulo vai para cima ou para baixo, onde o vizinho anterior estiver mais longe (não sobrepõe)
  const ult = [-99, -99]
  const lado = pts.map(([, v]) => { const px = x(v), s = px - ult[0] >= px - ult[1] ? 0 : 1; ult[s] = px; return s })
  return (
    <div style={{ position: 'relative', height: 74, margin: '10px 48px 4px' }} aria-label="Régua de preços">
      <div style={{ position: 'absolute', top: 34, left: 0, right: 0, height: 6, borderRadius: 3, background: 'var(--line)' }} />
      <div style={{ position: 'absolute', top: 34, left: x(r.piso.preco) + '%', width: Math.max(x(r.valor.teto) - x(r.piso.preco), 0) + '%', height: 6, borderRadius: 3, background: 'rgba(38,119,74,.35)' }} title="Faixa saudável: entre o piso e o teto" />
      {pts.map(([l, v, c], i) => (
        <div key={l} style={{ position: 'absolute', left: x(v) + '%', top: lado[i] ? 44 : 0, transform: 'translateX(-50%)', textAlign: 'center', fontSize: 11, whiteSpace: 'nowrap', color: c }}>
          {lado[i] ? <><div style={{ width: 2, height: 10, background: c, margin: '-10px auto 2px' }} />{l}<br />{brl(v)}</> : <>{l}<br />{brl(v)}<div style={{ width: 2, height: 10, background: c, margin: '2px auto 0' }} /></>}
        </div>))}
      <div style={{ position: 'absolute', left: x(sug) + '%', top: 30, width: 14, height: 14, marginLeft: -7, borderRadius: 7, background: 'var(--gold)', border: '2px solid var(--ink)' }} title={'Sugerido ' + brl(sug)} />
    </div>
  )
}

// 7/12/2026: também abre dentro da OP do CRM (oportunidade): já vem com o cliente, a empresa e os módulos da OP, grava
// a simulação ligada a ela e lista só as simulações dessa OP

// Configuração de propostas (vinda da Aplicação 1, 14/12/2026): os valores que eram fixos no cálculo. Porcentagens na tela
// em 0–100, no servidor 0–1. Mão de obra por placa, imposto, comissão e margem mínima continuam em Parâmetros e Regras comerciais.
const PCT_CFG = new Set(['lucro_bloqueio', 'lucro_atencao', 'lucro_padrao'])
function ConfigPropostas({ onClose, onSalvo }) {
  const [d, setD] = useState(null), [v, setV] = useState(null), [erro, setErro] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => {
    api('precificacao/config').then((x) => { setD(x); setV(Object.fromEntries(Object.entries(x.valores).map(([k, n]) => [k, PCT_CFG.has(k) ? p100(n) : String(n)]))) })
      .catch((e) => setErro(e.message))
  }, [])
  const salvar = async () => {
    setBusy(true); setErro('')
    try {
      await api('precificacao/config', { method: 'PUT', body: Object.fromEntries(Object.entries(v).map(([k, s]) => [k, PCT_CFG.has(k) ? p01(s) : n(s)])) })
      onSalvo()
    } catch (e) { setErro(e.message) } finally { setBusy(false) }
  }
  return (
    <Modal title="Configuração de propostas" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Fechar</button><button className="btn gold" onClick={salvar} disabled={busy || !v}>Salvar configurações</button></>}>
      {erro && <div className="err">{erro}</div>}
      {!d ? !erro && <div className="empty">Carregando…</div> : <>
        <div className="sub" style={{ marginBottom: 10 }}>Valores usados em todo orçamento novo. Em branco volta ao padrão.</div>
        <div className="fields" style={{ gridTemplateColumns: '1fr 1fr' }}>
          {Object.entries(d.campos).map(([k, c]) => (
            <Field key={k} label={c.nome}><input type="number" step="0.01" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })}
              placeholder={'padrão ' + (PCT_CFG.has(k) ? p100(c.padrao) : c.padrao)} /></Field>))}
        </div>
        <div className="note info" style={{ marginTop: 12 }}>Ficam em outras telas: mão de obra por placa (própria {brl(d.outros.custo_interno_modulo)}, terceirizada {brl(d.outros.valor_modulo_terceirizado)})
          e margem mínima ({pct(d.outros.margem_minima)}) em Parâmetros; ISS ({pct(d.outros.iss_aliquota)}) em Parâmetros; comissão de hoje ({pct(d.outros.comissao)}) em Regras comerciais.</div>
      </>}
    </Modal>
  )
}

export default function Precificacao({ oportunidade = null, aoSalvar, aoSujar }) {
  const daOp = (d) => (oportunidade ? { ...novo(d), cliente: oportunidade.cliente_nome || '', empresa: oportunidade.empresa || d.empresa, cidade: oportunidade.cidade || '', modulos: oportunidade.modulos ? String(oportunidade.modulos) : '' } : novo(d))
  const [b, setB] = useState(null), [f, setF] = useState(null), [r, setR] = useState(null), [erroCalc, setErroCalc] = useState('')
  const [edit, setEdit] = useState(null)            // orçamento salvo aberto: {id, opcao, status, projeto_id, obs}
  const [opcao, setOpcao] = useState('completa'), [status, setStatus] = useState('ABERTO'), [projeto, setProjeto] = useState(''), [obs, setObs] = useState('')
  const [erro, setErro] = useState(''), [toast, setToast] = useToast()
  const [sujo, setSujo] = useState(false)   // alterado depois de salvar
  useEffect(() => { aoSujar?.(sujo); return () => aoSujar?.(false) }, [sujo]) // eslint-disable-line
  const [salvoEm, setSalvoEm] = useState(''), [salvandoRascunho, setSalvandoRascunho] = useState(false)
  const topo = useRef(null)
  const [dadosCtr, setDadosCtr] = useState(false)     // janela dos Dados do contrato
  const [cfg, setCfg] = useState(false)               // janela da Configuração de propostas
  const [somas, setSomas] = useState(false)           // mostra o que entra na Instalação
  const [avisoCep, setAvisoCep] = useState('')
  const [vinc, setVinc] = useState(false)             // 21/12/2026: lista de orçamentos salvos sem oportunidade
  const [kits, setKits] = useState([])                // 21/12/2026: Cadastro Kits Proposta (Projetos)
  useEffect(() => { api('kits?ativos=1').then(setKits).catch(() => setKits([])) }, [])


  const carregar = useCallback(() => api('precificacao').then((d) => { setB(d); return d }).catch((e) => setErro(e.message)), [])
  useEffect(() => { carregar().then((d) => { if (!d) return
    // rascunho desta oportunidade retoma onde parou (29/12/2026), só se for o
    // registro LE mais recente: rascunho antigo não esconde a proposta salva
    const minhas = oportunidade ? d.orcamentos.filter((o) => Number(o.oportunidade_id) === Number(oportunidade.id) && (o.modelo || 'LE') === 'LE') : []
    const ult = [...minhas].sort((a, b) => String(b.atualizado_em || '').localeCompare(String(a.atualizado_em || '')) || b.id - a.id)[0]
    const rasc = ult && ult.status === 'RASCUNHO' ? ult : null
    if (rasc) { setEdit(rasc); setF(doSalvo(rasc.entrada)); setOpcao(rasc.opcao || 'completa'); setStatus('RASCUNHO'); setObs(rasc.obs || ''); setSalvoEm((rasc.atualizado_em || '').slice(11, 16)); setSujo(false) }
    else setF(daOp(d)) }) }, [carregar]) // eslint-disable-line

  // dentro do CRM a empresa é a do botão da oportunidade
  const empOp = oportunidade ? oportunidade.empresa || 'LUMERIS' : ''
  useEffect(() => { if (empOp && f && f.empresa !== empOp) { setF({ ...f, empresa: empOp }); if (edit) setSujo(true) } }, [empOp, f]) // eslint-disable-line
  // sem kit escolhido, os equipamentos vêm do cadastro de kits (módulos, potência e valor do kit), até o vendedor mexer
  useEffect(() => {
    if (!f || f.kit_pronto === 'sim' || !kits.length || (f.kit_snap && !f.kit_snap.auto)) return
    const base = baseDosKits(kits, f)
    if (JSON.stringify(base) === JSON.stringify(f.kit_snap || null)) return
    const total = totalInversores(base), antes = totalInversores(f.kit_snap), kw = n(f.inversor_kw)
    // completa a potência vazia, a que veio da base antes ou a que foi digitada com a de um inversor só
    const trocar = total > 0 && (!(kw > 0) || kw === antes || (base.inversores.length === 1 && kw === Number(base.inversores[0].kw)))
    setF({ ...f, kit_snap: base, ...(trocar ? { inversor_kw: String(total) } : {}) }); if (edit) setSujo(true)
  }, [kits, f?.kit_pronto, f?.modulos, f?.wp, f?.kit, f?.inversor_kw, f?.kit_snap]) // eslint-disable-line
  function mudaEquip(s) {
    const total = totalInversores(s)
    setF({ ...f, kit_snap: s, ...(total > 0 ? { inversor_kw: String(total) } : {}) }); setSujo(true)
  }

  // recalcula a cada mudança (com um pequeno atraso para não chamar o servidor a cada tecla)
  useEffect(() => {
    if (!f) return
    if (!(n(f.modulos) > 0) || !(n(f.kit) > 0)) { setR(null); setErroCalc(''); return }
    const t = setTimeout(() => api('precificacao/calcular', { method: 'POST', body: entrada(f) }).then((x) => { setR(x); setErroCalc('') }).catch((e) => { setR(null); setErroCalc(e.message) }), 350)
    return () => clearTimeout(t)
  }, [f])

  if (erro) return <div className="err">{erro}</div>
  if (!b || !f) return <div className="empty">Carregando…</div>

  const u = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setSujo(true) }
  const ua = (k, c) => (e) => { setF({ ...f, adicionais: { ...f.adicionais, [k]: { ...f.adicionais[k], [c]: e.target.value } } }); setSujo(true) }

  // aceita a cidade escrita ou o CEP: com 8 dígitos, busca a cidade
  async function aoSairCidade(v) {
    const so = String(v).replace(/\D/g, '')
    setAvisoCep('')
    if (so.length !== 8 || /[a-z]/i.test(v)) return
    try { const x = await api(`consulta/cep/${so}`); setF((a) => ({ ...a, cidade: x.municipio || a.cidade })) } catch (e) { setAvisoCep('CEP: ' + e.message + ' Escreva a cidade.') }
  }
  function limpar() { setEdit(null); setF(daOp(b)); setOpcao('completa'); setStatus('ABERTO'); setProjeto(''); setObs(''); setR(null); setSujo(false) }
  function abrir(o) {
    if ((o.modelo || 'LE') !== 'LE') { setToast(`Proposta ${o.modelo}: abra pela etapa 3 do CRM da oportunidade para editar e imprimir.`); return }
    setEdit(o); setF(doSalvo(o.entrada)); setOpcao(o.opcao || 'completa'); setStatus(o.status || 'ABERTO'); setProjeto(o.projeto_id ? String(o.projeto_id) : ''); setObs(o.obs || '')
    setSujo(false); topo.current?.scrollIntoView({ behavior: 'smooth' })
  }
  function baixarPdf() {
    if (status === 'RASCUNHO') { setToast('Isto ainda é um rascunho: complete e salve a proposta antes de baixar o PDF.'); return }
    if (sujo) { setToast('Salve as alterações antes de baixar: o PDF sai igual ao que está gravado.'); return }
    setToast('Gerando o PDF e enviando ao Google Drive…')
    download(`precificacao/orcamentos/${edit.id}/pdf`)
      .then((r) => setToast(r.drive ? mensagemDrive(r.drive) : 'PDF baixado.'))
      .catch((e) => setToast('Não consegui gerar o PDF: ' + e.message))
  }
  // Kit pronto: preenche módulos, Wp, inversor e custo do kit; os campos continuam editáveis
  function escolherKit(id) {
    const k = kits.find((x) => String(x.id) === String(id))
    if (!k) { setF({ ...f, kit_id: '', kit_snap: null }); setSujo(true); return }
    const snap = { id: k.id, nome: k.nome, modulo_marca: k.modulo_marca, inversores: k.inversores, estrutura: k.estrutura, cabos: k.cabos, inclusos: k.inclusos,
      garantia_modulo: k.garantia_modulo, garantia_inversor: k.garantia_inversor, garantia_servico: k.garantia_servico, padrao_entrada: k.padrao_entrada, modulo_bifacial: k.modulo_bifacial, baterias: k.baterias || [], fornecedor: k.fornecedor || {}, preco_promocional: k.preco_promocional,
      custo: k.custo, frete: k.frete || 0, seguro: k.seguro || 0, custo_final: k.custo_final ?? k.custo }
    setF({ ...f, kit_id: String(k.id), kit_snap: snap, modulos: String(k.modulo_qtd), wp: String(k.modulo_wp), inversor_kw: String(k.inversor_kw), kit: String(k.custo_final ?? k.custo) })   // valor final: produtos + frete + seguro
    setSujo(true)
  }
  async function salvar() {
    try {
      const body = { entrada: entrada(f), opcao, status: status === 'RASCUNHO' ? 'ABERTO' : status, projeto_id: projeto ? Number(projeto) : null, obs, oportunidade_id: oportunidade?.id ?? edit?.oportunidade_id ?? null }
      const x = await api(edit ? `precificacao/orcamentos/${edit.id}` : 'precificacao/orcamentos', { method: edit ? 'PUT' : 'POST', body })
      const d = await carregar()
      setEdit({ ...(d.orcamentos.find((o) => o.id === x.id) || { id: x.id }) }); setSujo(false); if (status === 'RASCUNHO') setStatus('ABERTO'); setSalvoEm(new Date().toTimeString().slice(0, 5)); aoSalvar?.()
      const avisoDrive = mensagemDrive(x.drive)
      setToast((edit ? 'Proposta atualizada.' : 'Proposta salva. Já dá para baixar o PDF.') + (avisoDrive ? ' ' + avisoDrive : ''))
    } catch (e) { setToast(e.message) }
  }
  // Salvar rascunho (29/12/2026): grava o parcial para parar no meio sem perder;
  // não gera PDF, não reserva número e não muda a etapa do funil.
  async function salvarRascunho() {
    setSalvandoRascunho(true)
    try {
      const body = { rascunho: true, entrada: entrada(f), opcao, obs, oportunidade_id: oportunidade?.id ?? edit?.oportunidade_id ?? null }
      const x = await api(edit ? `precificacao/orcamentos/${edit.id}` : 'precificacao/orcamentos', { method: edit ? 'PUT' : 'POST', body })
      setEdit({ ...(edit || {}), id: x.id, oportunidade_id: body.oportunidade_id }); setStatus('RASCUNHO'); setSujo(false)
      setSalvoEm((x.atualizado_em || '').slice(11, 16) || new Date().toTimeString().slice(0, 5))
      await carregar(); setToast('Rascunho salvo. Pode fechar e retomar depois, do ponto onde parou.')
    } catch (e) { setToast('Não consegui salvar o rascunho: ' + e.message) } finally { setSalvandoRascunho(false) }
  }
  async function excluir() {
    if (!window.confirm(`Excluir o orçamento de ${edit.cliente}?`)) return
    try { await api(`precificacao/orcamentos/${edit.id}`, { method: 'DELETE' }); await carregar(); limpar(); setToast('Orçamento excluído.') } catch (e) { setToast(e.message) }
  }

  const alterados = [['instalacao', 'instalador'], ['material', 'material'], ['art', 'ART'], ['km', 'deslocamento']].filter(([k]) => f[k] !== '' && f[k] != null).map(([, l]) => l)
  const hist = b.adicionais_historico
  const orcs = oportunidade ? b.orcamentos.filter((o) => Number(o.oportunidade_id) === Number(oportunidade.id)) : b.orcamentos
  // orçamentos salvos fora do CRM (sem oportunidade), os do mesmo cliente primeiro
  const chaveCli = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
  const livres = oportunidade ? b.orcamentos.filter((o) => !o.oportunidade_id)
    .sort((x, y) => (chaveCli(y.cliente) === chaveCli(oportunidade.cliente_nome)) - (chaveCli(x.cliente) === chaveCli(oportunidade.cliente_nome))) : []
  async function vincular(o) {
    try {
      await api(`crm/oportunidades/${oportunidade.id}/vincular-orcamento`, { method: 'POST', body: { orcamento_id: o.id } })
      await carregar(); setVinc(false); setToast(`Orçamento de ${o.cliente} ligado a esta oportunidade.`)
    } catch (e) { setToast(e.message) }
  }
  const fechados = orcs.filter((o) => o.status === 'FECHADO').length, decididos = orcs.filter((o) => !['ABERTO', 'RASCUNHO'].includes(o.status)).length

  return (
    <div className="grid" style={{ gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }} ref={topo}>
      {toast}
      {!oportunidade && <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}><button className="btn" onClick={() => setDadosCtr(true)}>Dados do contrato</button><button className="btn" onClick={() => setCfg(true)}>Configuração de propostas</button></div>}
      {dadosCtr && <DadosContrato onClose={() => setDadosCtr(false)} onSalvo={() => { setDadosCtr(false); setToast('Dados do contrato salvos. Os próximos contratos já saem com eles.') }} />}
      {cfg && <ConfigPropostas onClose={() => setCfg(false)} onSalvo={() => { setCfg(false); setToast('Configuração salva. Os próximos cálculos já usam os novos valores.'); carregar(); setF((x) => (x ? { ...x } : x)) }} />}
      <div className="grid pz-main">
        {/* ------------------------------------------------ entrada */}
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 style={{ margin: 0 }}>{edit ? `Proposta #${edit.id}` : 'Nova proposta'}{status === 'RASCUNHO' ? ' · rascunho' : ''}</h2>
            <span className="row" style={{ gap: 8, alignItems: 'center' }}>
              {salvoEm && !sujo && <span className="muted" style={{ fontSize: 12 }}>Salvo às {salvoEm}</span>}
              {sujo && <span className="muted" style={{ fontSize: 12 }}>Alterações não salvas</span>}
              {(!edit || status === 'RASCUNHO') && <button type="button" className="btn" onClick={salvarRascunho} disabled={salvandoRascunho} title="Guarda o que já foi preenchido para retomar depois, sem gerar PDF nem número">{salvandoRascunho ? 'Salvando…' : 'Salvar rascunho'}</button>}
            </span>
          </div>
          <div className="sub">Instalação. O preço é recalculado a cada mudança. Parou no meio? Salve o rascunho e retome depois.</div>
          <div className="fields" style={{ gridTemplateColumns: f.kit_pronto === 'sim' ? '0.8fr 2fr' : '1fr 1fr' }}>
            <Field label="Kit pronto"><select value={f.kit_pronto} onChange={(e) => { setF({ ...f, kit_pronto: e.target.value, ...(e.target.value === 'nao' ? { kit_id: '', kit_snap: null } : {}) }); setSujo(true) }}>
              <option value="nao">Não</option><option value="sim">Sim</option></select></Field>
            {f.kit_pronto === 'sim' && <Field label="Kit (Configurações › Cadastro Kits Proposta)"><select value={f.kit_id} onChange={(e) => escolherKit(e.target.value)}>
              <option value="">{kits.length ? '— escolha o kit —' : 'Nenhum kit cadastrado'}</option>
              {kits.map((k) => <option key={k.id} value={k.id}>{k.nome} · {k.modulo_qtd} × {k.modulo_wp} W · {n2(k.kwp)} kWp{k.preco_promocional ? ` · promoção ${brl(k.preco_promocional)}` : ''}</option>)}</select></Field>}
          </div>
          {f.kit_pronto === 'sim' && f.kit_snap && <div className="muted" style={{ fontSize: 12, margin: '2px 0 8px' }}>
            Preenchido pelo kit: {(f.kit_snap.inversores || []).map((i) => `${i.qtd} × ${n2(i.kw)} kW${i.marca ? ' ' + i.marca : ''}`).join(' + ')} · estrutura {f.kit_snap.estrutura || '–'}. Pode ajustar os campos abaixo.</div>}
          <div className="fields" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div style={{ gridColumn: '1 / -1' }}><Field label="Cliente *"><input value={f.cliente} onChange={u('cliente')} autoFocus /></Field></div>
            <Field label="Empresa"><select value={f.empresa} onChange={u('empresa')} disabled={!!oportunidade} title={oportunidade ? 'Troque no botão Empresa, no alto da oportunidade' : undefined}>{b.empresas.map((e) => <option key={e}>{e}</option>)}</select></Field>
            <Field label="Equipe"><select value={f.equipe} onChange={u('equipe')}><option>Terceirizada</option><option>Própria</option></select></Field>
            <Field label="Módulos *"><input type="number" min="1" value={f.modulos} onChange={u('modulos')} /></Field>
            <Field label="Wp do módulo"><input type="number" value={f.wp} onChange={u('wp')} /></Field>
            <Field label="Inversores, total (kW)"><input type="number" value={f.inversor_kw} onChange={u('inversor_kw')} placeholder={r ? `= ${dec(r.kwp)} kWp` : 'potência do inversor'} /></Field>
            <Field label="Cidade ou CEP do cliente"><input value={f.cidade} onChange={u('cidade')} onBlur={(e) => aoSairCidade(e.target.value)} placeholder={r?.deslocamento?.cidade || 'define o deslocamento'} /></Field>
          </div>
          <EquipamentosProposta snap={f.kit_snap} kits={kits} onChange={mudaEquip} avisar={n(f.modulos) > 0} />
          <h3 className="pz-h">Custos diretos (R$)</h3>
          <div className="fields" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <Field label="Kit (compra) *"><input type="number" value={f.kit} onChange={u('kit')} /></Field>
            <Field label="Instalação (total)"><input readOnly value={r ? brl(r.instalacao_total) : 'automático'} title="Instalador + material + ART + deslocamento" /></Field>
          </div>
          {avisoCep && <div className="note warn" style={{ marginTop: 8 }}>{avisoCep}</div>}
          {r?.deslocamento?.sem_cidade && <div className="note warn" style={{ marginTop: 8 }}>Sem a cidade do cliente, o deslocamento está em zero. Informe a cidade ou o CEP acima.</div>}
          <div className="row" style={{ marginTop: 8 }}>
            <button type="button" className="btn sm" aria-expanded={somas} onClick={() => setSomas((x) => !x)}>{somas ? 'Esconder os detalhes' : 'Ver e alterar o que está somado'}</button>
            {alterados.length > 0 && <span className="muted" style={{ fontSize: 12 }}>Alterado à mão: {alterados.join(', ')}</span>}
          </div>
          {somas && <div className="pz-somas">
            <Soma nome="Instalador" conta={r ? (r.instalador.auto ? `${r.instalador.modulos} placas × ${brl(r.instalador.valor)}` : 'valor digitado') : 'placas × valor por placa'} total={r?.custos.instalacao}>
              <input type="number" min="0" aria-label="Instalador (R$)" value={f.instalacao} onChange={u('instalacao')} placeholder="R$" /></Soma>
            <Soma nome={r ? `Material tipo ${r.material_faixa}` : 'Material'} conta={r && !r.material_auto ? 'valor digitado' : r ? FAIXA_MAT[r.material_faixa] : 'pelo inversor: A, B ou C'} total={r?.custos.material}>
              <input type="number" min="0" aria-label="Material (R$)" value={f.material} onChange={u('material')} placeholder="R$" /></Soma>
            <Soma nome="ART" conta={r && !r.art_auto ? 'valor digitado' : 'valor padrão'} total={r?.custos.art}>
              <input type="number" min="0" aria-label="ART (R$)" value={f.art} onChange={u('art')} placeholder="R$" /></Soma>
            <Soma nome="Deslocamento" conta={r ? `${n2(r.deslocamento.km)} km × ${brl(r.deslocamento.valor_km)}${r.deslocamento.auto && r.deslocamento.cidade ? ' · ' + r.deslocamento.cidade : ''}` : 'km × valor por km'} total={r?.custos.deslocamento}>
              <input type="number" min="0" aria-label="Deslocamento (km)" value={f.km} onChange={u('km')} placeholder="km" /></Soma>
            {r && isNum(r.custos.extras) && <Soma nome="Custos extras" conta="Configuração de propostas" total={r.custos.extras} />}
            <div className="pz-soma tot"><b>Instalação (total)</b><span /><b className="num">{r ? brl(r.instalacao_total) : '–'}</b></div>
            <div className="muted" style={{ fontSize: 12 }}>Em branco, o sistema calcula. Digite só o que quiser mudar nesta proposta.{f.instalacao !== '' || f.material !== '' || f.art !== '' || f.km !== '' ? <div style={{ marginTop: 6 }}><button type="button" className="btn sm" onClick={() => { setF({ ...f, instalacao: '', material: '', art: '', km: '' }); setSujo(true) }}>Voltar tudo ao automático</button></div> : null}</div>
          </div>}
          <h3 className="pz-h">Porcentagens sobre a venda (%)</h3>
          <div className="fields" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
            <Field label="Comissão"><input type="number" value={f.comissao_pct} onChange={u('comissao_pct')} placeholder={r ? p100(r.comissao_pct) : 'padrão'}
              readOnly={!b.pode_comissao} title={b.pode_comissao ? undefined : 'Só o administrador ou o gerente comercial altera'} /></Field>
            <Field label="Custo fixo (DRE)"><input readOnly value={pct(b.fixo.pct)} title="Calculado da DRE; não se digita" /></Field>
            <Field label="Lucro líquido desejado"><input type="number" value={f.lucro_pct} onChange={u('lucro_pct')} /></Field>
          </div>
          <h3 className="pz-h">Forma de pagamento</h3>
          <div className="fields" style={{ gridTemplateColumns: f.forma === 'cartao' ? '2fr 1fr' : '1fr' }}>
            <Field label="Como o cliente paga"><select value={f.forma} onChange={u('forma')}>{Object.entries(b.formas).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            {f.forma === 'cartao' && <Field label="Taxa do cartão (%)"><input type="number" step="0.01" value={f.taxa_cartao} onChange={u('taxa_cartao')} /></Field>}
          </div>
          {f.forma === 'avista' && <Parcelas valor={r?.opcoes?.[opcao]?.preco} pagamento={f.pagamento} onChange={(p) => { setF({ ...f, pagamento: p }); setSujo(true) }} />}
          <h3 className="pz-h">Valor para o cliente</h3>
          <div className="fields" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <Field label="Tarifa (R$/kWh)"><input type="number" step="0.01" value={f.tarifa} onChange={u('tarifa')} /></Field>
            <Field label="Payback máximo (anos)"><input type="number" step="0.5" value={f.payback_max} onChange={u('payback_max')} /></Field>
          </div>
          <h3 className="pz-h">Adicionais do 1º ano (R$)</h3>
          <table className="pz-adic"><thead><tr><th /><th>Venda</th><th>Custo</th></tr></thead>
            <tbody>{Object.entries(b.adicionais_nomes).map(([k, l]) => (
              <tr key={k}><td title={`Mediana dos contratos atuais: venda ${brl(hist[k].venda)}, custo ${brl(hist[k].custo)}`}>{l.replace(' (12 meses)', '')}</td>
                <td><input type="number" value={f.adicionais[k].venda} onChange={ua(k, 'venda')} /></td>
                <td><input type="number" value={f.adicionais[k].custo} onChange={ua(k, 'custo')} /></td></tr>))}
            </tbody></table>
        </div>

        {/* ------------------------------------------------ resultado */}
        <div className="grid" style={{ gap: 14 }}>
          {erroCalc && <div className="err">{erroCalc}</div>}
          {!r && !erroCalc && <div className="card"><div className="empty">Preencha os <b>módulos</b> e o custo do <b>kit</b> para ver o preço.</div></div>}
          {r && <>
            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
              <div className="card kpi"><div className="lab">Piso · lucro líquido {pct(r.travas.bloqueio)}</div><div className="val">{brl(r.piso.preco)}</div><div className="hint">R$ {dec(r.piso.rwp)}/Wp · abaixo disso: aviso de abaixo do mínimo</div></div>
              <div className="card kpi"><div className="lab">Alvo · lucro líquido {pct(r.lucro_pct)}</div><div className="val">{brl(r.alvo.preco)}</div><div className="hint">R$ {dec(r.alvo.rwp)}/Wp · fixo {pct(r.fixo_pct)} + lucro</div></div>
              <div className="card kpi"><div className="lab">Mercado · R$/Wp</div><div className="val">{r.mercado.n ? brl(r.mercado.preco_mediana) : brl(r.mercado.preco_greener)}</div>
                <div className="hint">{r.mercado.n ? `nossa mediana R$ ${dec(r.mercado.mediana)}/Wp (${r.mercado.n} fechados)` : 'Greener, R$ 2,84/Wp (residencial 4 kWp, jun/2025)'}</div></div>
              <div className="card kpi"><div className="lab">Teto · payback de {dec(r.valor.payback_max)} anos</div><div className="val">{brl(r.valor.teto)}</div><div className="hint">economia {brl(r.valor.economia_ano)}/ano · {r.valor.geracao_mes} kWh/mês</div></div>
            </div>

            <div className="card">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <div><h2 style={{ margin: 0 }}>Preço sugerido do sistema: {brl(r.sugerido.preco)} <Trava t={r.sugerido.trava} /></h2>
                  {r.forma === 'cartao' && r.taxa_cartao > 0 && <div style={{ fontSize: 13 }}>No cartão ({pct(r.taxa_cartao)} repassados ao cliente): <b>{brl(r.sugerido.preco_cliente)}</b></div>}
                  <div className="muted" style={{ fontSize: 12.5 }}>{dec(r.kwp)} kWp · R$ {dec(r.sugerido.rwp)}/Wp · margem do projeto {pct(r.sugerido.margem)} − fixo {pct(r.fixo_pct)} = <b>lucro líquido {pct(r.sugerido.lucro_liquido)} ({brl(r.sugerido.lucro_reais)})</b>
                    {' · '}payback do cliente {anos(r.sugerido.payback)} ({r.valor.fator} kWh/kWp/mês)</div></div>
              </div>
              <Regua r={r} promo={f.kit_pronto === 'sim' && f.kit_snap ? f.kit_snap.preco_promocional : null} />
              <div className={'note ' + (r.desconto.maximo > 0 ? 'info' : 'warn')} style={{ marginTop: 6 }}>
                Cada <b>1% de desconto</b> tira <b>{brl(r.desconto.um_pct_reais)}</b> do lucro líquido ({pct(r.desconto.um_pct_do_lucro)} dele).{' '}
                {r.desconto.maximo > 0 ? <>Desconto máximo até o piso: <b>{pct(r.desconto.maximo)}</b>.</> : <>O preço sugerido já é o piso: <b>sem espaço para desconto</b>.</>}
              </div>
              {r.acima_do_teto && <div className="note warn" style={{ marginTop: 8 }}>O preço sugerido passa do teto: o payback do cliente fica acima de {dec(r.valor.payback_max)} anos. Reveja os custos ou o argumento de venda.</div>}
              {r.mercado.n === 0 && <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>A nossa régua de R$/Wp começa a aparecer quando houver orçamentos <b>fechados</b> (os projetos atuais não têm o nº de módulos).</div>}
            </div>

            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
              {OPC.map(([k, l, d]) => { const o = r.opcoes[k], on = opcao === k; return (
                <button key={k} type="button" className={'card pz-op' + (on ? ' on' : '')} onClick={() => setOpcao(k)} aria-pressed={on}>
                  <div className="row" style={{ justifyContent: 'space-between' }}><b>{l}</b>{k === 'completa' && <Badge tone="ok">Recomendada</Badge>}</div>
                  <div className="muted" style={{ fontSize: 12 }}>{d}</div>
                  <div className="pz-preco">{brl(o.preco)}</div>
                  {isNum(o.preco_calculado) && <div style={{ fontSize: 12.5 }}>combinado com o cliente · calculado {brl(o.preco_calculado)}</div>}
                  {o.preco_cliente !== o.preco && <div style={{ fontSize: 12.5 }}>no cartão {brl(o.preco_cliente)}</div>}
                  <div className="row" style={{ fontSize: 12.5, gap: 6 }}>Lucro líquido {pct(o.lucro_liquido)} ({brl(o.lucro_reais)}) <Trava t={o.trava} /></div>
                  <div className="muted" style={{ fontSize: 12 }}>Payback do cliente {anos(o.payback)}</div>
                </button>) })}
            </div>
            {r.sem_adicionais && <div className="note">As 3 opções estão iguais: preencha a venda e o custo dos <b>adicionais do 1º ano</b> (à esquerda). Ofereça sempre as 3: a do meio costuma ser a escolhida.</div>}

            <div className="card">
              <div className="fields" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
                <Field label="Valor combinado (R$)"><input inputMode="decimal" value={f.valor_combinado_opcao === opcao ? f.valor_combinado || '' : ''} placeholder={brl(r.opcoes[opcao].preco_calculado ?? r.opcoes[opcao].preco)} title="Em branco, vale o preço calculado"
                  onChange={(e) => { setF({ ...f, valor_combinado: e.target.value, valor_combinado_opcao: e.target.value.trim() ? opcao : '' }); setSujo(true) }} /></Field>
                <Field label="Validade (dias)"><input type="number" min="1" max="90" value={f.validade_dias} onChange={u('validade_dias')} /></Field>
                <Field label="Prazo da obra (dias)"><input type="number" min="1" max="365" value={f.prazo_instalacao_dias ?? ''} placeholder="padrão" title="Dias úteis de sol, no contrato. Em branco, vale o prazo dos Dados do contrato" onChange={u('prazo_instalacao_dias')} /></Field>
                <Field label="Situação"><select value={status} onChange={(e) => setStatus(e.target.value)}>{Object.entries(ST).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
                <Field label="Projeto de instalação (quando fechar)"><select value={projeto} onChange={(e) => setProjeto(e.target.value)}><option value="">—</option>{b.projetos.map((p) => <option key={p.id} value={p.id}>{p.rotulo}</option>)}</select></Field>
                <Field label={r.opcoes[opcao].trava === 'BLOQUEADO' ? 'Observação (lucro abaixo do mínimo)' : 'Observação'}><input value={obs} onChange={(e) => setObs(e.target.value)} /></Field>
              </div>
              <div className="row" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
                {edit && <button className="link" style={{ marginRight: 'auto' }} onClick={limpar}>+ Nova proposta</button>}
                {edit && <button className="link" style={{ color: 'var(--bad)' }} onClick={excluir}>Excluir</button>}
                {edit && <button className="btn" onClick={baixarPdf} title={sujo ? 'Salve as alterações antes de baixar' : 'Proposta comercial em PDF, para imprimir ou enviar ao cliente'}>Baixar PDF da proposta</button>}
                <button className="btn gold" onClick={salvar} disabled={!f.cliente.trim()}>{edit && status !== 'RASCUNHO' ? 'Salvar alterações' : `Salvar proposta · ${OPC.find((o) => o[0] === opcao)[1]} ${brl(r.opcoes[opcao].preco)}`}</button>
              </div>
            </div>
          </>}
        </div>
      </div>

      {/* ------------------------------------------------ orçamentos salvos: orçado × real */}
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}><h2 style={{ marginRight: 'auto' }}>{oportunidade ? `Simulações de ${oportunidade.cliente_nome || 'oportunidade'}` : 'Orçamentos'}</h2>
          {oportunidade && <button className="btn" onClick={() => setVinc((x) => !x)}>Vincular orçamento salvo</button>}</div>
        {vinc && <div className="tablewrap" style={{ maxHeight: 260, margin: '8px 0 12px' }}>{livres.length ? <table className="t">
          <thead><tr><th>Data</th><th>Cliente</th><th>Empresa</th><th>Opção</th><th className="num">Preço</th><th>Situação</th><th /></tr></thead>
          <tbody>{livres.map((o) => <tr key={o.id}><td>{dateBR((o.atualizado_em || '').slice(0, 10))}</td><td>{o.cliente}</td><td>{o.empresa}</td><td>{(OPC.find((x) => x[0] === o.opcao) || [])[1]}</td>
            <td className="num">{brl(o.preco)}</td><td><Badge tone={tomStatus[o.status]}>{ST[o.status] || o.status}</Badge></td><td><button className="btn sm" onClick={() => vincular(o)}>Vincular</button></td></tr>)}</tbody></table>
          : <div className="muted">Nenhum orçamento salvo sem oportunidade.</div>}</div>}
        <div className="sub">{orcs.length ? <>Fechados {fechados} de {decididos} decididos{decididos ? ` (${pct(fechados / decididos)})` : ''}. A margem real vem da DRE do projeto ligado: é ela que mostra se o preço está certo.</> : 'Os orçamentos salvos aparecem aqui.'}</div>
        {orcs.length > 0 && <div className="tablewrap" style={{ maxHeight: 420 }}><table className="t">
          <thead><tr><th>Data</th><th>ID projeto</th><th>Cliente</th><th>Empresa</th><th>Opção</th><th className="num">Preço</th><th className="num">Margem orçada</th><th className="num">Lucro líquido</th><th>Situação</th><th>Projeto</th><th className="num">Margem real</th><th className="num">Diferença</th></tr></thead>
          <tbody>{orcs.map((o) => { const real = o.real?.margem, dif = isNum(real) && isNum(o.margem) ? real - o.margem : null; return (
            <tr key={o.id} className={edit?.id === o.id ? 'sel' : ''} style={{ cursor: 'pointer' }} onClick={() => abrir(o)}>
              <td>{dateBR((o.atualizado_em || '').slice(0, 10))}</td><td>{o.oportunidade_numero || '—'}</td><td>{o.cliente}</td><td>{o.empresa}</td><td>{(o.modelo && o.modelo !== 'LE') ? o.modelo : (OPC.find((x) => x[0] === o.opcao) || [])[1]}</td>
              <td className="num">{brl(o.preco)}</td><td className="num">{pct(o.margem)}</td><td className="num">{pct(o.lucro_liquido)}</td><td><Badge tone={tomStatus[o.status]}>{ST[o.status] || o.status}</Badge></td>
              <td>{o.real ? o.real.id_projeto || '#' + o.projeto_id : '—'}</td><td className="num">{o.real ? pct(real) : '—'}</td>
              <td className="num" style={{ color: isNum(dif) ? (dif < 0 ? 'var(--bad)' : 'var(--good, #26774A)') : undefined }}>{isNum(dif) ? (dif > 0 ? '+' : '') + dec(dif * 100) + ' p.p.' : '—'}</td>
            </tr>) })}</tbody></table></div>}
      </div>
      <div className="muted" style={{ fontSize: 11.5 }}>
        Base: markup divisor (Sebrae) · preço é a alavanca mais forte do lucro (Marn &amp; Rosiello, HBR 1992) · preço pelo valor ao cliente, não só pelo custo (Hinterhuber, 2008) ·
        custo fixo por critério real (Cooper &amp; Kaplan, HBR 1988) · 3 opções (Huber, Payne &amp; Puto, 1982) · Greener, Estudo Estratégico GD 2025.
      </div>
    </div>
  )
}
