// Cadastro Kits Proposta (Configurações desde 28/12/2026): kits montados para o vendedor escolher
// na Proposta do CRM (Kit pronto = Sim). Potência e geração não se digitam: saem da composição.
import { useCallback, useEffect, useState } from 'react'
import { api, brl, dec } from '../lib'
import { Badge, Field, Modal, useToast } from '../components/ui'
import { filtraBusca } from '../lib/busca'
import { kitDoTexto, linhasDoPdf } from '../lib/kitPdf'
import { Baterias, Fornecedora } from '../components/ContratoCampos'
import { CampoPadrao } from '../components/EquipamentosProposta'

const INV0 = { marca: '', modelo: '', tipo: 'string', kw: '', qtd: '1' }
const VAZIO = { nome: '', modulo_marca: '', modulo_wp: '', modulo_qtd: '', inversores: [{ ...INV0 }], estrutura: 'Colonial', cabos: '6mm² - kit',
  inclusos: 'Monitoramento / aterramento / string box ou proteção / homologação', custo: '', frete: '', seguro: '', preco_promocional: '',
  garantia_modulo: '15 anos / 30 anos', garantia_inversor: '10 anos', garantia_servico: '12 meses', padrao_entrada: '', modulo_bifacial: true, baterias: [], fornecedor: {}, ativo: true }
const ESTRUTURAS = ['Colonial', 'Fibrocimento', 'Metálico', 'Laje', 'Solo', 'Carport']
const n2 = (v) => (Number(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })   // kW e kWp com até 2 casas (2,25 kW; 4,96 kWp)
const n = (v) => Number(String(v ?? '').replace(',', '.')) || 0

function KitModal({ kit, onClose, salvo, aviso }) {
  const [k, setK] = useState(() => ({ ...VAZIO, ...kit, inversores: (kit.inversores?.length ? kit.inversores : [INV0]).map((i) => ({ ...INV0, ...i, kw: String(i.kw ?? ''), qtd: String(i.qtd ?? '') })) }))
  const [erro, setErro] = useState(''), [outra, setOutra] = useState(!!kit.fornecedor?.nome)
  const u = (c) => (e) => setK({ ...k, [c]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const ui = (i, c) => (e) => setK({ ...k, inversores: k.inversores.map((x, j) => (j === i ? { ...x, [c]: e.target.value } : x)) })
  const kwp = (n(k.modulo_wp) * n(k.modulo_qtd)) / 1000
  const invKw = k.inversores.reduce((a, i) => a + n(i.kw) * n(i.qtd), 0)
  const valorFinal = n(k.custo) + n(k.frete) + n(k.seguro)   // produtos + frete + seguro
  async function salvar() {
    try {
      const body = { ...k, baterias: (k.baterias || []).map((b) => ({ ...b, kwh: n(b.kwh), qtd: Math.trunc(n(b.qtd)) })), inversores: k.inversores.map((i) => ({ ...i, kw: n(i.kw), qtd: Math.trunc(n(i.qtd)) })), modulo_wp: n(k.modulo_wp), modulo_qtd: Math.trunc(n(k.modulo_qtd)), custo: n(k.custo), frete: n(k.frete), seguro: n(k.seguro), preco_promocional: k.preco_promocional === '' || k.preco_promocional === null ? null : n(k.preco_promocional) }
      await api(k.id ? `kits/${k.id}` : 'kits', { method: k.id ? 'PUT' : 'POST', body })
      salvo(k.id ? 'Kit atualizado.' : 'Kit cadastrado.'); onClose()
    } catch (e) { setErro(e.message) }
  }
  async function excluir() {
    if (!window.confirm(`Excluir o kit "${k.nome}"? As propostas já salvas com ele continuam iguais.`)) return
    try { await api(`kits/${k.id}`, { method: 'DELETE' }); salvo('Kit excluído.'); onClose() } catch (e) { setErro(e.message) }
  }
  return <Modal wide title={k.id ? k.nome : 'Novo kit'} onClose={onClose}
    footer={<>{k.id && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={excluir}>Excluir</button>}<button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" onClick={salvar}>Salvar</button></>}>
    {erro && <div className="err">{erro}</div>}
    {aviso && <div className="note info" style={{ marginBottom: 10 }}>{aviso}</div>}
    <div className="fields" style={{ gridTemplateColumns: '2fr 1fr' }}>
      <Field label="Nome do kit *"><input value={k.nome} onChange={u('nome')} placeholder="Ex.: Opção 2 · 8 módulos colonial" autoFocus /></Field>
      <Field label="Situação"><label className="row" style={{ gap: 6 }}><input type="checkbox" checked={k.ativo !== false} onChange={u('ativo')} /> Ativo (aparece na Proposta)</label></Field>
    </div>
    <div className="fgrp" style={{ marginTop: 10 }}><h4>Módulo</h4>
      <div className="fields" style={{ gridTemplateColumns: '2fr 1fr 1fr 1fr' }}>
        <Field label="Marca"><input value={k.modulo_marca} onChange={u('modulo_marca')} placeholder="Ex.: DAH Solar" /></Field>
        <Field label="Tipo"><select value={k.modulo_bifacial === false ? 'nao' : 'sim'} onChange={(e) => setK({ ...k, modulo_bifacial: e.target.value === 'sim' })}><option value="sim">Bifacial</option><option value="nao">Comum</option></select></Field>
        <Field label="Potência (Wp) *"><input type="number" value={k.modulo_wp} onChange={u('modulo_wp')} /></Field>
        <Field label="Quantidade *"><input type="number" min="1" value={k.modulo_qtd} onChange={u('modulo_qtd')} /></Field>
      </div></div>
    <div className="fgrp"><h4>Inversores</h4>
      {k.inversores.map((i, j) => <div key={j} className="fields" style={{ gridTemplateColumns: '1.4fr 1.4fr 1fr 0.8fr 0.7fr auto', alignItems: 'end' }}>
        <Field label="Marca"><input value={i.marca} onChange={ui(j, 'marca')} placeholder="Ex.: Auxsol" /></Field>
        <Field label="Modelo"><input value={i.modelo} onChange={ui(j, 'modelo')} /></Field>
        <Field label="Tipo"><select value={i.tipo} onChange={ui(j, 'tipo')}><option value="string">Inversor</option><option value="micro">Microinversor</option><option value="hibrido">Inversor híbrido</option></select></Field>
        <Field label="kW *"><input type="number" step="0.01" value={i.kw} onChange={ui(j, 'kw')} /></Field>
        <Field label="Qtd *"><input type="number" min="1" value={i.qtd} onChange={ui(j, 'qtd')} /></Field>
        <button className="link" style={{ color: 'var(--bad)', marginBottom: 8 }} disabled={k.inversores.length === 1} onClick={() => setK({ ...k, inversores: k.inversores.filter((_, x) => x !== j) })}>remover</button>
      </div>)}
      <button className="link" onClick={() => setK({ ...k, inversores: [...k.inversores, { ...INV0 }] })}>+ Outro inversor</button>
      <div style={{ marginTop: 8 }}><Baterias lista={k.baterias} onChange={(baterias) => setK({ ...k, baterias })} /></div></div>
    <div className="fgrp"><h4>Estrutura, cabos, padrão e inclusos</h4>
      <div className="fields" style={{ gridTemplateColumns: '1fr 1fr 1fr 2fr' }}>
        <Field label="Estrutura"><input list="kit-estruturas" value={k.estrutura} onChange={u('estrutura')} /><datalist id="kit-estruturas">{ESTRUTURAS.map((e) => <option key={e} value={e} />)}</datalist></Field>
        <Field label="Cabos"><input value={k.cabos} onChange={u('cabos')} /></Field>
        <CampoPadrao label="Padrão necessário" valor={k.padrao_entrada} inversores={k.inversores} onChange={(v) => setK({ ...k, padrao_entrada: v })} />
        <Field label="Inclusos"><input value={k.inclusos} onChange={u('inclusos')} /></Field>
      </div></div>
    <div className="fgrp"><h4>Fornecedora no contrato</h4>
      <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={outra} onChange={(e) => { setOutra(e.target.checked); if (!e.target.checked) setK({ ...k, fornecedor: {} }) }} /> Este kit é de outra fornecedora (desmarcado, vale a padrão dos Dados do contrato)</label>
      {outra && <div style={{ marginTop: 8 }}><Fornecedora valor={k.fornecedor} onChange={(f) => setK((x) => ({ ...x, fornecedor: f }))} /></div>}</div>
    <div className="fgrp"><h4>Valores e garantias</h4>
      <div className="fields" style={{ gridTemplateColumns: 'repeat(5, 1fr)' }}>
        <Field label="Produtos (compra) *"><input type="number" step="0.01" value={k.custo} onChange={u('custo')} /></Field>
        <Field label="Frete"><input type="number" step="0.01" min="0" value={k.frete ?? ''} onChange={u('frete')} placeholder="0,00" /></Field>
        <Field label="Seguro"><input type="number" step="0.01" min="0" value={k.seguro ?? ''} onChange={u('seguro')} placeholder="0,00" /></Field>
        <Field label="Valor final do kit"><input readOnly value={brl(valorFinal)} title="Produtos + frete + seguro — é o custo que a Proposta usa" /></Field>
        <Field label="Preço promocional"><input type="number" step="0.01" value={k.preco_promocional ?? ''} onChange={u('preco_promocional')} placeholder="opcional" /></Field>
      </div>
      <div className="fields" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        <Field label="Garantia do módulo"><input value={k.garantia_modulo} onChange={u('garantia_modulo')} /></Field>
        <Field label="Garantia do inversor"><input value={k.garantia_inversor} onChange={u('garantia_inversor')} /></Field>
        <Field label="Garantia do serviço"><input value={k.garantia_servico} onChange={u('garantia_servico')} /></Field>
      </div></div>
    <div className="note info" style={{ marginTop: 8 }}>
      Potência do kit: <b>{n2(kwp)} kWp</b> · inversores somam <b>{n2(invKw)} kW</b>{invKw > 0 && kwp > 0 && <> ({dec((kwp / invKw) * 100)}% de carregamento)</>}.
      A geração mensal sai do fator da Configuração de propostas, igual à conta da Proposta.
    </div>
  </Modal>
}

export default function KitsProposta() {
  const [lista, setLista] = useState(null), [erro, setErro] = useState(''), [ed, setEd] = useState(null), [q, setQ] = useState('')
  const [aviso, setAviso] = useState(''), [lendo, setLendo] = useState(''), [arrastando, setArrastando] = useState(false), [erroPdf, setErroPdf] = useState('')
  // 28/12/2026 (pedido do Rayan): arrastar o PDF do fornecedor preenche o kit; nada grava sem conferir e salvar.
  async function lerPdf(file) {
    if (!file) return
    setLendo('Lendo o PDF…'); setErroPdf('')
    try {
      const { extrairTextoPdf } = await import('../lib/lerNota')
      const { paginas, ocr } = await extrairTextoPdf(file, setLendo, { comOcr: true })
      const { kit, faltando, achou } = kitDoTexto(linhasDoPdf(paginas))
      if (!achou) { setErroPdf('Não achei dados de kit neste PDF. Confira se é o PDF do kit/orçamento do fornecedor, ou cadastre pelo + Novo kit.'); return }
      setAviso(`Lido ${ocr ? 'por OCR ' : ''}do PDF "${file.name}": confira os campos antes de salvar.${ocr ? ' PDF de imagem pode trocar algum número — confira valores e quantidades.' : ''}${faltando.length ? ` Não achei: ${faltando.join(', ')} — complete na mão.` : ''} Nada foi gravado ainda.`)
      setEd({ ...VAZIO, ...Object.fromEntries(Object.entries(kit).filter(([, v]) => v !== '' && v !== null)), inversores: kit.inversores.length ? kit.inversores : [{ ...INV0 }] })
    } catch (e) { setErroPdf(e.message || 'Não consegui ler este PDF.') } finally { setLendo('') }
  }
  async function excluirDaLista(k) {
    if (!window.confirm(`Excluir o kit "${k.nome}"? As propostas já salvas com ele continuam iguais.`)) return
    try { await api(`kits/${k.id}`, { method: 'DELETE' }); setToast('Kit excluído.'); carregar() } catch (e) { setErroPdf(e.message) }
  }
  const [toast, setToast] = useToast()
  const carregar = useCallback(() => api('kits').then((r) => { setLista(r); setErro('') }).catch((e) => setErro(e.message)), [])
  useEffect(() => { carregar() }, [carregar])
  if (erro) return <div className="err">{erro}</div>
  if (!lista) return <div className="empty">Carregando…</div>
  const vis = filtraBusca(lista, q, (k) => [k.nome, k.modulo_marca, k.estrutura, ...k.inversores.map((i) => i.marca)])
  return <div className="grid" style={{ gap: 12 }}>
    {toast}
    {ed && <KitModal kit={ed} aviso={aviso} onClose={() => { setEd(null); setAviso('') }} salvo={(m) => { setToast(m); carregar() }} />}
    <div className="card filtros"><div className="row">
      <input type="search" placeholder="Buscar: nome, marca, estrutura…" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 260px' }} />
      <button className="btn gold" onClick={() => setEd({})}>+ Novo kit</button>
    </div>
      <label
        onDragOver={(e) => { e.preventDefault(); setArrastando(true) }}
        onDragLeave={() => setArrastando(false)}
        onDrop={(e) => { e.preventDefault(); setArrastando(false); lerPdf(e.dataTransfer.files && e.dataTransfer.files[0]) }}
        style={{ display: 'block', marginTop: 10, padding: '18px 14px', textAlign: 'center', cursor: 'pointer',
          border: `2px dashed ${arrastando ? 'var(--gold, #c9a227)' : 'var(--line, #ccc)'}`, borderRadius: 10,
          background: arrastando ? 'rgba(201,162,39,.08)' : 'transparent' }}>
        <b>{lendo || 'Arraste o PDF do kit aqui'}</b>
        <div className="sub">ou clique para escolher o arquivo — a aplicação preenche o modelo do kit para você conferir antes de salvar</div>
        <input type="file" accept="application/pdf,.pdf" hidden disabled={!!lendo}
          onChange={(e) => { lerPdf(e.target.files && e.target.files[0]); e.target.value = '' }} />
      </label>
      {erroPdf && <div className="err" style={{ marginTop: 8 }}>{erroPdf}</div>}
      <div className="sub" style={{ marginTop: 6 }}>Os kits ativos aparecem na Proposta do CRM quando o vendedor marca <b>Kit pronto: Sim</b>. Alterar um kit não muda as propostas já salvas.</div></div>
    <div className="card">{vis.length === 0 ? <div className="empty">{lista.length ? 'Nenhum kit com essa busca.' : 'Nenhum kit cadastrado. Clique em + Novo kit.'}</div>
      : <div className="tablewrap"><table className="t">
        <thead><tr><th>Kit</th><th>Módulos</th><th>Inversores</th><th>Estrutura</th><th className="num">Potência</th><th className="num">Geração</th><th className="num">Valor final</th><th className="num">Promoção</th><th>Situação</th><th /></tr></thead>
        <tbody>{vis.map((k) => <tr key={k.id} style={{ cursor: 'pointer' }} onClick={() => setEd(k)}>
          <td><b>{k.nome}</b></td>
          <td>{k.modulo_qtd} × {k.modulo_wp} W{k.modulo_marca && ` · ${k.modulo_marca}`}</td>
          <td>{k.inversores.map((i) => `${i.qtd} × ${n2(i.kw)} kW${i.tipo === 'micro' ? ' (micro)' : ''}${i.marca ? ' ' + i.marca : ''}`).join(' + ')}</td>
          <td>{k.estrutura}</td>
          <td className="num">{n2(k.kwp)} kWp</td><td className="num">{k.geracao_mes} kWh/mês</td>
          <td className="num"><b>{brl(k.custo_final ?? k.custo)}</b>{(k.frete > 0 || k.seguro > 0) && <div className="sub">prod. {brl(k.custo)} + frete {brl(k.frete || 0)} + seguro {brl(k.seguro || 0)}</div>}</td><td className="num">{k.preco_promocional ? brl(k.preco_promocional) : '–'}</td>
          <td>{k.ativo ? <Badge tone="ok">Ativo</Badge> : <Badge>Inativo</Badge>}</td>
          <td><button className="btn danger" onClick={(e) => { e.stopPropagation(); excluirDaLista(k) }}>Excluir</button></td>
        </tr>)}</tbody></table></div>}</div>
  </div>
}
