// Dados do contrato (28/12/2026): cadastrados uma vez, saem em todo contrato gerado no CRM.
import { useEffect, useState } from 'react'
import { api, enderecoPorCep } from '../lib'
import { SoltarConta } from '../components/LeitorConta'
import { juntaContrato, lerContratoAssinado } from '../lib/contratoAssinado'
import { linhasDoPdf } from '../lib/kitPdf'
import { Field, Modal } from '../components/ui'
import { Fornecedora } from '../components/ContratoCampos'

const CONTA0 = { empresa: 'LUMERIS', banco: '', agencia: '', conta: '', tipo: 'Conta corrente', titular: '', documento: '', pix: '', padrao: false }
export default function DadosContrato({ onClose, onSalvo }) {
  const [d, setD] = useState(null), [erro, setErro] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => { api('precificacao/contrato-config').then(setD).catch((e) => setErro(e.message)) }, [])
  const travado = d ? !d.pode_editar : true
  const [lendo, setLendo] = useState(''), [lido, setLido] = useState(null), [outro, setOutro] = useState(false)
  useEffect(() => { if (d?.representante_iluminar?.nome) setOutro(true) }, [d])
  const conta = (j, p) => setD({ ...d, contas: d.contas.map((c, i) => (i === j ? { ...c, ...p } : p.padrao && c.empresa === d.contas[j].empresa ? { ...c, padrao: false } : c)) })
  // contrato assinado preenche o representante, a fornecedora e a conta; nada grava sem conferir e salvar
  async function lerArquivos(arqs) {
    setErro(''); setLido(null); setLendo('Lendo o contrato…')
    let novo = d; const achou = []
    try {
      const { extrairTextoPdf } = await import('../lib/lerNota')
      for (const a of arqs) {
        const { paginas } = await extrairTextoPdf(a, setLendo, { comOcr: true })
        const r = juntaContrato(novo, lerContratoAssinado(linhasDoPdf(paginas)))
        novo = r.config; achou.push(`${a.name}: ${r.achou.length ? r.achou.join(', ') : 'nada novo'}`)
      }
      setD(novo); setLido(achou)
    } catch (e) { setErro(e.message || 'Não consegui ler o contrato.') } finally { setLendo('') }
  }
  const camposRep = (chave) => {
    const r = { nome: '', rg: '', documento: '', cep: '', endereco: '', cidade: '', uf: '', ...d[chave] }, u = (c) => (e) => setD({ ...d, [chave]: { ...r, [c]: e.target.value } })
    const cep = async (e) => { const x = await enderecoPorCep(e.target.value); if (x.municipio) setD((y) => ({ ...y, [chave]: { ...y[chave], cep: x.cep, cidade: x.municipio, uf: x.uf, endereco: y[chave].endereco || x.endereco || '' } })) }
    return <>
      <div className="fields" style={{ gridTemplateColumns: '2fr 1fr 1fr' }}>
        <Field label="Nome"><input value={r.nome} onChange={u('nome')} /></Field>
        <Field label="RG"><input value={r.rg} onChange={u('rg')} /></Field>
        <Field label="CPF"><input value={r.documento} onChange={u('documento')} /></Field>
      </div>
      <div className="fields" style={{ gridTemplateColumns: '1fr 2.4fr 1.4fr 0.5fr', marginTop: 10 }}>
        <Field label="CEP"><input value={r.cep} onChange={u('cep')} onBlur={cep} /></Field>
        <Field label="Endereço (rua, número e bairro)"><input value={r.endereco} onChange={u('endereco')} /></Field>
        <Field label="Cidade"><input value={r.cidade} onChange={u('cidade')} /></Field>
        <Field label="UF"><input maxLength={2} value={r.uf} onChange={u('uf')} /></Field>
      </div></>
  }
  async function salvar() {
    setBusy(true); setErro('')
    try { await api('precificacao/contrato-config', { method: 'PUT', body: d }); onSalvo() } catch (e) { setErro(e.message) } finally { setBusy(false) }
  }
  return <Modal wide title="Dados do contrato" onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>Fechar</button>{!travado && <button className="btn gold" onClick={salvar} disabled={busy}>Salvar dados do contrato</button>}</>}>
    {erro && <div className="err">{erro}</div>}
    {!d ? !erro && <div className="empty">Carregando…</div> : <fieldset disabled={travado} style={{ border: 0, padding: 0, margin: 0 }}>
      <div className="sub" style={{ marginBottom: 10 }}>Preenchidos uma vez, saem em todo contrato novo. {travado && 'Só o administrador altera.'}</div>
      {!travado && <div style={{ marginBottom: 12 }}><SoltarConta ocupado={lendo} onArquivos={lerArquivos} texto="Arraste aqui um contrato assinado (PDF) para preencher o representante, a fornecedora e a conta" /></div>}
      {lido && <div className="note info" style={{ marginBottom: 12 }}>{lido.map((x) => <div key={x}>{x}</div>)}<div>Confira os campos e clique em Salvar. Nada foi gravado ainda.</div></div>}
      <div className="fgrp"><h4>Fornecedora padrão</h4><div className="sub" style={{ marginBottom: 8 }}>Usada quando o kit não tem outra fornecedora.</div>
        <Fornecedora valor={d.fornecedor} onChange={(f) => setD((x) => ({ ...x, fornecedor: f }))} /></div>
      <div className="fgrp"><h4>Contas para receber</h4><div className="sub" style={{ marginBottom: 8 }}>O contrato usa a conta padrão da empresa escolhida no CRM; sem padrão marcada, a primeira da lista.</div>
        {d.contas.map((c, j) => <div key={j} style={{ borderBottom: '1px solid var(--line)', paddingBottom: 10, marginBottom: 10 }}>
          <div className="fields" style={{ gridTemplateColumns: '1fr 1.6fr 0.8fr 1fr 1.2fr' }}>
            <Field label="Empresa"><select value={c.empresa} onChange={(e) => conta(j, { empresa: e.target.value, padrao: false })}><option>LUMERIS</option><option>ILUMINAR</option></select></Field>
            <Field label="Banco"><input value={c.banco} onChange={(e) => conta(j, { banco: e.target.value })} placeholder="077 - Banco Inter S.A." /></Field>
            <Field label="Agência"><input value={c.agencia} onChange={(e) => conta(j, { agencia: e.target.value })} /></Field>
            <Field label="Conta"><input value={c.conta} onChange={(e) => conta(j, { conta: e.target.value })} /></Field>
            <Field label="Tipo"><input value={c.tipo} onChange={(e) => conta(j, { tipo: e.target.value })} /></Field>
          </div>
          <div className="fields" style={{ gridTemplateColumns: '1.6fr 1fr 1.8fr', margin: '10px 0' }}>
            <Field label="Nome do titular"><input value={c.titular} onChange={(e) => conta(j, { titular: e.target.value })} /></Field>
            <Field label="CNPJ do titular"><input value={c.documento} onChange={(e) => conta(j, { documento: e.target.value })} /></Field>
            <Field label="Chave PIX"><input value={c.pix} onChange={(e) => conta(j, { pix: e.target.value })} /></Field>
          </div>
          <div className="row" style={{ gap: 16 }}><label className="row" style={{ gap: 6 }}><input type="radio" name={'padrao-' + c.empresa} checked={!!c.padrao} onChange={() => conta(j, { padrao: true })} /> Conta padrão da {c.empresa}</label>
            <button type="button" className="btn sm" style={{ color: 'var(--bad)' }} onClick={() => setD({ ...d, contas: d.contas.filter((_, i) => i !== j) })}>remover</button></div>
        </div>)}
        <button type="button" className="btn sm" onClick={() => setD({ ...d, contas: [...d.contas, { ...CONTA0 }] })}>+ Conta para receber</button></div>
      <div className="fgrp"><h4>Representante da contratada</h4>{camposRep('representante')}
        <label className="row" style={{ gap: 6, margin: '10px 0' }}><input type="checkbox" checked={outro} onChange={(e) => { setOutro(e.target.checked); if (!e.target.checked) setD({ ...d, representante_iluminar: {} }) }} /> A Iluminar tem outro representante (desmarcado, vale o mesmo nas duas empresas)</label>
        {outro && camposRep('representante_iluminar')}</div>
      <div className="fgrp"><h4>Prazo</h4><div className="fields" style={{ gridTemplateColumns: '1fr 2fr' }}>
        <Field label="Prazo de instalação (dias úteis de sol)"><input type="number" min="1" max="365" value={d.prazo_dias} onChange={(e) => setD({ ...d, prazo_dias: e.target.value })} /></Field></div>
        <div className="sub">Vale nas duas cláusulas de prazo. A proposta pode ter um prazo próprio.</div></div>
    </fieldset>}
  </Modal>
}
