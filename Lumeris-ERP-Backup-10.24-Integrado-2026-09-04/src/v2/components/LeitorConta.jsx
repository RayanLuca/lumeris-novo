// Conta de energia no CRM (28/12/2026): arrastar o PDF da fatura lê titular, endereço, UC e consumo mês a mês.
// A pessoa confere e salva; o consumo vai para o gráfico da proposta, a UC para a homologação e o endereço para o cliente.
import { useRef, useState } from 'react'
import { extrairTextoImagem, extrairTextoPdf } from '../lib/lerNota'
import { chaveNome, dozeMeses, juntarHistoricos, lerContaEnergia, regioesConsumo } from '../lib/contaEnergia'
import { MESES } from '../lib'
import { Field, Modal } from './ui'

const VAZIA = { titular: '', logradouro: '', numero: '', complemento: '', bairro: '', cep: '', municipio: '', uf: '', distribuidora: '', uc: '', ligacao: '', historico: [], consumo: Array(12).fill(null) }
const DISTR = ['CPFL Piratininga', 'CPFL Paulista', 'CPFL Santa Cruz', 'CETRIL (Ibiúna)', 'Neoenergia Elektro', 'Enel SP', 'EDP SP', 'Energisa', 'Outra']
const ehPdf = (f) => /\.pdf$/i.test(f?.name || '') || f?.type === 'application/pdf'
export const ehConta = (f) => ehPdf(f) || /\.(jpe?g|png|webp)$/i.test(f?.name || '')

/** Lê o PDF e devolve o que a janela de conferência precisa. Falha de leitura não impede de preencher à mão. */
export async function lerArquivoConta(arquivo, aviso) {
  try {
    const { paginas, ocr, ampliar } = await (ehPdf(arquivo) ? extrairTextoPdf(arquivo, aviso, { comOcr: true }) : extrairTextoImagem(arquivo, aviso))
    let lida = lerContaEnergia(paginas)
    if (ocr && lida.conta.historico.length < 12) {
      // a tabela de consumo tem letra miúda: relê só esse pedaço, ampliado
      const extras = []
      for (const [p, regiao] of regioesConsumo(paginas)) {
        aviso('Lendo a tabela de consumo com mais detalhe…')
        extras.push(await ampliar(p, regiao))
        const nova = lerContaEnergia([...extras, ...paginas])
        if (nova.conta.historico.length > lida.conta.historico.length) lida = nova
        if (lida.conta.historico.length >= 12) break
      }
    }
    const { conta, faltou, avisos } = lida
    return { conta: { ...VAZIA, ...conta }, faltou, avisos, ocr, arquivos: [arquivo] }
  } catch (e) { return { conta: { ...VAZIA }, faltou: [], avisos: [], erro: `${arquivo.name}: ${e.message}`, arquivos: [arquivo] } }
}

const digitos = (t) => String(t || '').replace(/\D/g, '')
const ultimo = (c) => (c.historico.length ? c.historico[c.historico.length - 1].mes : '')
/** Uma ou várias faturas: valem os dados da mais recente e os meses de todas as que são da mesma unidade. `salva` é a conta já gravada. */
export async function lerArquivosConta(arquivos, aviso, salva = null) {
  const lidas = []
  for (const [i, a] of arquivos.entries()) lidas.push(await lerArquivoConta(a, (t) => aviso(arquivos.length > 1 ? `Conta ${i + 1} de ${arquivos.length}: ${t}` : t)))
  lidas.sort((a, b) => ultimo(b.conta).localeCompare(ultimo(a.conta)))
  const [p, ...outras] = lidas
  const avisos = [...p.avisos], juntas = [p.conta.historico]
  for (const x of outras) {
    if (x.erro) avisos.push(x.erro)
    else if (digitos(x.conta.uc) === digitos(p.conta.uc) && digitos(p.conta.uc)) juntas.push(x.conta.historico)
    else avisos.push(`${x.arquivos[0].name} é de outra unidade (UC ${x.conta.uc || 'não lida'}): foi só anexada, o consumo dela não entrou.`)
  }
  if (salva && digitos(salva.uc) && digitos(salva.uc) === digitos(p.conta.uc)) juntas.push(salva.historico)
  const historico = juntarHistoricos(...juntas)
  return { ...p, conta: { ...p.conta, historico, consumo: dozeMeses(historico) }, avisos, arquivos }
}

const nomeIncompleto = (atual, completo) => {
  const a = chaveNome(atual).split(' ').filter(Boolean), c = chaveNome(completo).split(' ').filter(Boolean)
  return a.length > 0 && a.length < c.length && a[0] === c[0] && a.every((x) => c.includes(x))
}

export function mediaConsumo(consumo) {
  const l = (consumo || []).filter((v) => v !== null && v !== undefined && v !== '').map(Number)
  return l.some((v) => v > 0) ? Math.round(l.reduce((a, b) => a + b, 0) / l.length) : null
}

export function ConferirConta({ leitura, cliente, onClose, onSalvar }) {
  const [c, setC] = useState(leitura.conta), [erro, setErro] = useState(''), [salvando, setSalvando] = useState(false)
  const [nome, setNome] = useState(true)
  const curto = !!cliente && nomeIncompleto(cliente, c.titular)
  // titular diferente do cliente (cônjuge, imóvel alugado): o endereço só vai para o cadastro se a pessoa marcar
  const outroNome = !curto && !!cliente && !!c.titular && chaveNome(cliente) !== chaveNome(c.titular)
  const [cadastro, setCadastro] = useState(null)
  const completar = cadastro === null ? !outroNome : cadastro
  const u = (k) => (e) => setC((x) => ({ ...x, [k]: e.target.value }))
  const mes = (i) => (e) => { const v = e.target.value; setC((x) => ({ ...x, consumo: x.consumo.map((k, j) => (j === i ? (v === '' ? null : Number(v)) : k)) })) }
  const media = mediaConsumo(c.consumo), faltam = c.consumo.filter((v) => v === null).length
  async function salvar() {
    setSalvando(true); setErro('')
    try { await onSalvar(c, { completar_cadastro: completar, completar_nome: curto && nome }) } catch (e) { setErro(e.message); setSalvando(false) }
  }
  return <Modal wide title="Conta de energia" onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={salvando} onClick={salvar}>{salvando ? 'Salvando…' : 'Salvar dados da conta'}</button></>}>
    {erro && <div className="err">{erro}</div>}
    {leitura.erro && <div className="note warn" style={{ marginBottom: 10 }}>{leitura.erro} Preencha abaixo olhando a fatura.</div>}
    {!leitura.erro && leitura.faltou.length > 0 && <div className="note warn" style={{ marginBottom: 10 }}>Não encontrei na fatura: {leitura.faltou.join(', ')}. Complete antes de salvar.</div>}
    {(leitura.avisos || []).map((a) => <div key={a} className="note info" style={{ marginBottom: 10 }}>{a}</div>)}
    {leitura.ocr && <div className="note warn" style={{ marginBottom: 10 }}>Esta conta é uma imagem e foi lida por reconhecimento de texto. Confira os números antes de salvar.</div>}
    <div className="fgrp"><h4>Titular e endereço da unidade</h4>
      <div className="fields">
        <Field label="Titular"><input value={c.titular} onChange={u('titular')} /></Field>
        <Field label="Endereço"><input value={c.logradouro} onChange={u('logradouro')} /></Field>
        <Field label="Número"><input value={c.numero} onChange={u('numero')} /></Field>
        <Field label="Complemento"><input value={c.complemento} onChange={u('complemento')} /></Field>
        <Field label="Bairro"><input value={c.bairro} onChange={u('bairro')} /></Field>
        <Field label="CEP"><input value={c.cep} onChange={u('cep')} /></Field>
        <Field label="Cidade"><input value={c.municipio} onChange={u('municipio')} /></Field>
        <Field label="UF"><input maxLength={2} value={c.uf} onChange={u('uf')} /></Field>
      </div>
      {outroNome && <div className="muted" style={{ marginTop: 6 }}>O titular da conta é diferente do cliente da oportunidade ({cliente}).</div>}
      {curto && <label className="row" style={{ gap: 6, marginTop: 8 }}><input type="checkbox" checked={nome} onChange={(e) => setNome(e.target.checked)} /> Trocar o nome do cliente de “{cliente}” para “{c.titular}”</label>}
      <label className="row" style={{ gap: 6, marginTop: 8 }}><input type="checkbox" checked={completar} onChange={(e) => setCadastro(e.target.checked)} /> Preencher o cadastro do cliente com este endereço, se lá estiver vazio (vai para a proposta e o contrato)</label>
    </div>
    <div className="fgrp"><h4>Unidade consumidora</h4>
      <div className="fields">
        <Field label="Número da UC"><input value={c.uc} onChange={u('uc')} /></Field>
        <Field label="Distribuidora"><select value={c.distribuidora} onChange={u('distribuidora')}><option value="">escolha</option>{DISTR.map((d) => <option key={d}>{d}</option>)}</select></Field>
        <Field label="Ligação"><select value={c.ligacao} onChange={u('ligacao')}><option value="">não informada</option>{['Monofásico', 'Bifásico', 'Trifásico'].map((d) => <option key={d}>{d}</option>)}</select></Field>
      </div></div>
    <div className="fgrp"><h4>Consumo por mês (kWh)</h4>
      <div className="conta-meses">
        {MESES.map((m, i) => <label key={m}><span>{m}</span><input type="number" min="0" step="1" value={c.consumo[i] ?? ''} onChange={mes(i)} /></label>)}
      </div>
      <div className="muted" style={{ marginTop: 8 }}>{media === null ? 'Sem consumo, o gráfico da proposta continua usando a média de geração.'
        : <>Média: <b>{media.toLocaleString('pt-BR')} kWh</b>.{faltam > 0 ? ` ${faltam} mês(es) sem leitura entram no gráfico com a média.` : ' Se um mês aparece duas vezes na fatura, vale o mais recente.'}</>}</div>
    </div>
  </Modal>
}

/** Área de arrastar. */
export function SoltarConta({ onArquivos, ocupado, texto = 'Arraste aqui a conta de energia (PDF ou foto, uma ou várias)' }) {
  const [em, setEm] = useState(false), ref = useRef(null)
  const soltar = (e) => { e.preventDefault(); setEm(false); if (!ocupado) onArquivos([...e.dataTransfer.files]) }
  return <button type="button" className={'conta-solte' + (em ? ' em' : '')} disabled={!!ocupado} onClick={() => ref.current.click()}
    onDragOver={(e) => { e.preventDefault(); setEm(true) }} onDragLeave={() => setEm(false)} onDrop={soltar}>
    <b>{ocupado || texto}</b>{!ocupado && <span>ou clique para escolher o arquivo</span>}
    <input ref={ref} type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp" style={{ display: 'none' }} onClick={(e) => e.stopPropagation()} onChange={(e) => { const a = [...e.target.files]; e.target.value = ''; if (a.length) onArquivos(a) }} />
  </button>
}
