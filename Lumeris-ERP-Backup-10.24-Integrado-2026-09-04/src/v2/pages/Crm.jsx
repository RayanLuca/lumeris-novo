// CRM (ERP único, 7/12/2026): oportunidades por etapa, acompanhamento, pedido ao financeiro e registro da venda.
// Ao registrar a venda o servidor grava o projeto no Financeiro (Projetos instalação, manutenção, preventiva, seguro ou
// monitoramento), o cliente no cadastro de Clientes e a entrada e as parcelas em Contas a receber. Daqui para frente quem
// cuida do dinheiro é o financeiro: o comercial não marca recebimento nem altera o projeto.
// 8/12/2026: a OP abre numa página própria (endereço #crm/op/<id>/<seção>), com o menu da OP à esquerda:
// 1 Tipo de negócio, 2 Dados, 3 Proposta, 4 Fotos e docs, 5 Conversas e tarefas.
// A OP nova começa pelo tipo de negócio. As tarefas vão para a agenda de quem é o responsável.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api, brl, cap, dateBR, download, mensagemDrive, isNum } from '../lib'
import { Badge, Field, Modal, Tabs, useToast } from '../components/ui'
import Quadro from '../components/Quadro'
import Precificacao from './Precificacao'
import PropostaModelo from './PropostaModelo'
import ContratoModal from './Contrato'
import DadosContrato from './DadosContrato'
import ValorCombinado, { ValorEditavel } from '../components/ValorCombinado'
import VendedorVenda from '../components/VendedorVenda'
import { CancelarVisita, PedirVisita, situacaoVisita, visitaAberta } from '../components/VisitaTecnica'
import { AvisoRepetido, BuscaUnica, CampoCidade, camposDoCep } from '../components/DadosCrm'
import WhatsappCrm from '../components/WhatsappCrm'
import { docBR, docValido, foneBR } from '../lib/reconhecer.mjs'
import { ClienteModal } from './Clientes'
import { casaCodigoCliente } from '../lib/codigoCliente'
import { filtraBusca } from '../lib/busca'
import { converterCodigoComercial } from '../lib/codigoProjeto'
import { ConferirConta, SoltarConta, ehConta, lerArquivosConta, mediaConsumo } from '../components/LeitorConta'
import { chaveNome } from '../lib/contaEnergia'

const NOMES_ETAPA = { LEAD: 'Lead', PROPOSTA: 'Proposta enviada', VISITA: 'Visita técnica', NEGOCIACAO: 'Negociação', NEGOCIACAO_FUTURA: 'Negociação futura', GANHO: 'Ganho (venda)', PERDIDO: 'Perdido' }
const ORIGENS = ['Indicação', 'Instagram', 'Site', 'Google', 'WhatsApp', 'Feira / evento', 'Cliente antigo', 'Outro']
const VAZIA = { cliente_id: null, cliente_nome: '', cpf_cnpj: '', telefone: '', email: '', cidade: '', cep: '', logradouro: '', endereco_numero: '', bairro: '', uf: '', origem: '', tipo: '', empresa: 'LUMERIS', etapa: 'LEAD', valor_estimado: '', modulos: '', potencia_kwp: '', vendedor: '', obs: '' }
// o que cada tipo vira no Financeiro quando a venda é registrada
const TIPOS_NEGOCIO = [
  ['instalacao', 'Instalação', 'Sistema fotovoltaico novo, com kit e instalação.', 'Projetos instalação · LE'],
  ['manutencao', 'Manutenção', 'Serviço avulso num sistema que já existe.', 'Projetos manutenção · LMN'],
  ['preventiva', 'Manutenção preventiva', 'Contrato de visitas periódicas, com boletos mensais.', 'Manutenção Preventiva · MP'],
  ['seguro', 'Seguro', 'Seguro do sistema fotovoltaico.', 'Seguro · LSS'],
  ['monitoramento', 'Monitoramento', 'Acompanhamento da geração do sistema.', 'Monitoramento · IMS'],
  ['material', 'Venda de material', 'Só material, sem serviço (cabos, inversor, placas avulsas).', 'Projetos manutenção · MAT'],
]
// modelo da proposta pelo tipo de negócio (28/12/2026): instalação LE,
// manutenção/preventiva LMN, seguro LSS; monitoramento/material sem modelo
const MODELO_DO_TIPO = { instalacao: 'LE', manutencao: 'LMN', preventiva: 'LMN', seguro: 'LSS' }
// 29/12/2026: tipo do projeto visível no card e na lista, como na aplicação antiga
// (número com a sigla logo junto ao nome), já nas siglas novas LE/LMN/LSS.
// Monitoramento e venda de material não têm sigla LE/LMN/LSS: mostram o nome.
const SIGLA_TIPO = { ...MODELO_DO_TIPO, monitoramento: 'Monitoramento', material: 'Material' }
const SIGLA_ANTIGA = { instalacao: 'IE', manutencao: 'MN', preventiva: 'MN', seguro: 'ISS' }
function TipoProjeto({ tipo, nomes }) {
  const sigla = SIGLA_TIPO[tipo]
  if (!sigla) return <Badge tone="warn">Sem tipo</Badge>
  return <span title={nomes?.[tipo] || sigla} style={{ flex: 'none' }}><Badge tone="info">{sigla}</Badge></span>
}
const SECOES = [['tipo', 'Tipo de negócio'], ['dados', 'Dados'], ['precificacao', 'Proposta'], ['arquivos', 'Fotos e docs'], ['conversas', 'Conversas e tarefas']]

export function useOpcoes() {
  const [op, setOp] = useState(null)
  useEffect(() => { api('crm/opcoes').then(setOp).catch(() => setOp({ etapas: [], tipos: {}, setores: {}, formas: [], contas: [], vendedores: [], empresas: ['ILUMINAR', 'LUMERIS'], status_protocolo: [], tipos_protocolo: [], setores_aviso: [], conversas: [], pessoas: [] })) }, [])
  return op
}

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const hoje = () => iso(new Date())
const amanha = () => { const d = new Date(); d.setDate(d.getDate() + 1); return iso(d) }
const somaMes = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setMonth(d.getMonth() + n); return iso(d) }
const centavos = (v) => Math.round(Number(String(v).replace(',', '.')) * 100) || 0
// unificado (21/12/2026): sem hash (o hash é da App 1); quem troca a sub-rota (crm, crm/nova, crm/op/<id>/<seção>) é o V2App
const irPara = (h) => { window.dispatchEvent(new CustomEvent('lumeris:v2-rota', { detail: { pagina: 'crm', rota: h } })) }
// avisa o sino do topo que uma tarefa mudou (conta de hoje e atrasadas)
const agendaMudou = () => window.dispatchEvent(new Event('agenda-mudou'))

function VenderModal({ o, op, onClose, onFeito }) {
  const [v, setV] = useState({ valor: o.valor_estimado || '', data: hoje(), tipo: o.tipo, empresa: o.empresa || 'LUMERIS', modulos: o.modulos || '', potencia_kwp: o.potencia_kwp || '', kit: '', obs: '' })
  const [parc, setParc] = useState([])
  const [gerar, setGerar] = useState({ entrada: '', vezes: 1, primeiro: somaMes(hoje(), 1), forma: 'Boleto' })
  const [erro, setErro] = useState(''), [enviando, setEnviando] = useState(false)
  const u = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }))
  const total = parc.reduce((a, p) => a + centavos(p.valor), 0)
  const falta = centavos(v.valor) - total
  function montar() {
    const tot = centavos(v.valor), ent = centavos(gerar.entrada), n = Math.max(1, Number(gerar.vezes) || 1)
    if (!tot) { setErro('Informe o valor da venda antes.'); return }
    const resto = tot - ent, base = Math.floor(resto / n), sobra = resto - base * n
    const lista = ent > 0 ? [{ tipo: 'entrada', valor: (ent / 100).toFixed(2), data_prevista: v.data, forma: 'PIX', conta_id: '' }] : []
    for (let i = 0; i < n; i++) lista.push({ tipo: 'parcela', valor: ((base + (i === n - 1 ? sobra : 0)) / 100).toFixed(2), data_prevista: somaMes(gerar.primeiro, i), forma: gerar.forma, conta_id: '' })
    setParc(lista); setErro('')
  }
  const up = (i, k) => (e) => setParc((l) => l.map((p, j) => (j === i ? { ...p, [k]: e.target.value } : p)))
  async function registrar() {
    if (parc.length && falta !== 0) { setErro('A entrada e as parcelas precisam somar o valor da venda.'); return }
    setEnviando(true)
    try {
      const r = await api(`crm/oportunidades/${o.id}/vender`, { method: 'POST', body: { ...v, parcelas: parc } })
      onFeito(r)
    } catch (e) { setErro(e.message) } finally { setEnviando(false) }
  }
  return (
    <Modal title={`Registrar venda · ${o.cliente_nome}`} onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={enviando} onClick={registrar}>Registrar venda e enviar ao financeiro</button></>}>
      {erro && <div className="err">{erro}</div>}
      <div className="note info" style={{ marginBottom: 10 }}>A venda entra direto no Financeiro: o projeto em {op.tipos[v.tipo]}, o cliente no cadastro e as parcelas em Contas a receber. Depois de registrada, alterações só pelo financeiro.</div>
      <div className="fields">
        <Field label="Tipo de venda"><select value={v.tipo} onChange={u('tipo')}>{Object.entries(op.tipos).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Empresa"><select value={v.empresa} onChange={u('empresa')}>{op.empresas.map((e) => <option key={e}>{e}</option>)}</select></Field>
        <Field label="Valor da venda *"><input inputMode="decimal" value={v.valor} onChange={u('valor')} /></Field>
        <Field label="Data da venda"><input type="date" value={v.data} onChange={u('data')} /></Field>
        {v.tipo === 'instalacao' && <><Field label="Módulos"><input inputMode="numeric" value={v.modulos} onChange={u('modulos')} /></Field>
          <Field label="Potência (kWp)"><input inputMode="decimal" value={v.potencia_kwp} onChange={u('potencia_kwp')} /></Field></>}
        <Field label="Kit / equipamentos"><input value={v.kit} onChange={u('kit')} placeholder="marca e modelo do kit" /></Field>
        <Field label="Observação para o financeiro"><input value={v.obs} onChange={u('obs')} /></Field>
      </div>
      <div className="fgrp" style={{ marginTop: 14 }}>
        <h4>Forma de pagamento combinada com o cliente</h4>
        <div className="fields">
          <Field label="Entrada"><input inputMode="decimal" value={gerar.entrada} onChange={(e) => setGerar((g) => ({ ...g, entrada: e.target.value }))} /></Field>
          <Field label="Parcelas (vezes)"><input type="number" min="1" value={gerar.vezes} onChange={(e) => setGerar((g) => ({ ...g, vezes: e.target.value }))} /></Field>
          <Field label="1º vencimento"><input type="date" value={gerar.primeiro} onChange={(e) => setGerar((g) => ({ ...g, primeiro: e.target.value }))} /></Field>
          <Field label="Forma"><select value={gerar.forma} onChange={(e) => setGerar((g) => ({ ...g, forma: e.target.value }))}>{op.formas.map((f) => <option key={f}>{f}</option>)}</select></Field>
        </div>
        <div className="toolbar" style={{ margin: '8px 0' }}><button className="btn" onClick={montar}>Montar parcelas</button>
          {parc.length > 0 && <span className={falta === 0 ? 'muted' : 'err'} style={{ margin: 0 }}>{falta === 0 ? 'Soma confere com a venda.' : `Diferença de ${brl(falta / 100)}`}</span>}
          {parc.length === 0 && <span className="muted">Sem parcelas, o financeiro combina a forma depois.</span>}</div>
        {parc.length > 0 && <div className="tablewrap"><table className="t"><thead><tr><th>Tipo</th><th className="num">Valor</th><th>Vencimento</th><th>Forma</th><th>Conta</th><th /></tr></thead><tbody>
          {parc.map((p, i) => <tr key={i}>
            <td>{p.tipo === 'entrada' ? 'Entrada' : `Parcela ${parc.slice(0, i + 1).filter((x) => x.tipo !== 'entrada').length}`}</td>
            <td className="num"><input inputMode="decimal" value={p.valor} onChange={up(i, 'valor')} style={{ width: 110, textAlign: 'right' }} /></td>
            <td><input type="date" value={p.data_prevista} onChange={up(i, 'data_prevista')} /></td>
            <td><select value={p.forma} onChange={up(i, 'forma')}>{op.formas.map((f) => <option key={f}>{f}</option>)}</select></td>
            <td><select value={p.conta_id} onChange={up(i, 'conta_id')}><option value="">a definir</option>{op.contas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></td>
            <td><button className="btn sm" onClick={() => setParc((l) => l.filter((_, j) => j !== i))}>Tirar</button></td>
          </tr>)}
        </tbody></table></div>}
      </div>
    </Modal>
  )
}

// ------------------------------------------------------------------ 1. tipo de negócio
function SecTipo({ o, travado, escolher }) {
  return <div>
    <h2 className="op-h">Qual é o negócio?</h2>
    <div className="sub">É a primeira pergunta: define o que esta oportunidade vira no Financeiro quando a venda for registrada.</div>
    <div className="op-tipos">
      {TIPOS_NEGOCIO.map(([k, nome, desc, vira]) => <button key={k} type="button" disabled={travado && o.tipo !== k} className={'op-tipo' + (o.tipo === k ? ' on' : '')} onClick={() => !travado && escolher(k)}>
        <b>{nome}</b><span>{desc}</span><small>Vira: {vira}</small></button>)}
    </div>
    {travado && <div className="muted" style={{ marginTop: 10 }}>Venda registrada: o tipo de negócio não muda mais.</div>}
  </div>
}

// ------------------------------------------------------------------ 2. dados
// oportunidade nova: tudo fica na tela até "Abrir oportunidade". Aberta, cada campo salva sozinho ao sair dele.
function SecDados({ o, setO, op, ganho, salvar, salvando, trocarTipo, mudarValor, mudarVendedor, gravar, digitar, sair, estado, documento }) {
  const u = (k) => (e) => digitar(k, e.target.value)
  const campo = (k, extra = {}) => ({ value: o[k] ?? '', onChange: u(k), onBlur: sair, ...extra })
  const [avisoCad, setAvisoCad] = useState(''), numeroRef = useRef(null), cepVisto = useRef(o.cep || ''), [doc, setDoc] = useState('')
  const usarCliente = (c) => setO((x) => ({ ...x, cliente_id: c.id, cliente_nome: c.nome, cpf_cnpj: c.cpf_cnpj || '', telefone: c.telefone || x.telefone || '', email: c.email || x.email || '', cidade: x.cidade || c.cidade || '' }))
  const abrir = (id) => irPara(`crm/op/${id}/dados`)
  async function cepSaiu(v) {
    if (!/^\s*\d{5}-?\d{3}\s*$/.test(v)) { sair(); return }
    if (o.logradouro && v.replace(/\D/g, '') === cepVisto.current.replace(/\D/g, '')) { sair(); return }
    cepVisto.current = v
    const r = await camposDoCep(v)
    setAvisoCad(r.erro || '')
    await gravar(r.campos || { cep: v })
    if (r.campos && !o.endereco_numero) numeroRef.current?.focus()
  }
  async function preencher(c) {
    const { cpf_cnpj: d, ...resto } = c
    if (!o.id) { setO((x) => ({ ...x, ...c })); return }
    if (Object.keys(resto).length) await gravar(resto)
    if (d) await documento(d)
  }
  const semDoc = o.id && !docValido(o.cpf_cnpj)
  // oportunidade nova: a conta de energia já traz o nome e a cidade; o resto é gravado ao abrir a oportunidade
  const [lendo, setLendo] = useState(''), [leitura, setLeitura] = useState(null)
  async function lerConta(arqs) {
    const contas = arqs.filter(ehConta)
    if (!contas.length) { setAvisoCad('Solte a conta de energia em PDF ou foto.'); return }
    setAvisoCad(''); setLendo('Lendo a conta…')
    setLeitura(await lerArquivosConta(contas, setLendo)); setLendo('')
  }
  async function usarConta(conta, extra) {
    let cad = null
    if (!o.cliente_id && conta.titular) {
      const l = await api(`fiscal/tomadores?q=${encodeURIComponent(conta.titular)}`).catch(() => [])
      const iguais = l.filter((c) => chaveNome(c.nome) === chaveNome(conta.titular))
      if (iguais.length === 1) cad = iguais[0]
    }
    setO((x) => ({ ...x, _conta: { conta, extra, arquivos: leitura.arquivos }, cidade: x.cidade || conta.municipio,
      ...(cad ? { cliente_id: cad.id, cliente_nome: cad.nome, cpf_cnpj: cad.cpf_cnpj || '', telefone: x.telefone || cad.telefone || '', email: x.email || cad.email || '' }
        : x.cliente_id ? {} : { cliente_nome: x.cliente_nome || conta.titular }) }))
    setLeitura(null)
  }
  // vendida: os campos travam, menos o vendedor, que o administrador e o financeiro ainda trocam
  const trava = { disabled: ganho, style: { display: 'contents' } }
  return <div><fieldset {...trava}>
    <div className="dados-topo"><h2 className="op-h">Dados da oportunidade</h2>{o.id && !ganho && <span className={'dados-salvo ' + estado.tipo} role="status">{estado.texto}{estado.tipo === 'erro' && <> <button type="button" className="link" onClick={estado.repetir}>tentar de novo</button></>}</span>}</div>
    <div className="sub">Tipo: <b>{op.tipos[o.tipo] || '–'}</b>{!ganho && <> · <button type="button" className="link" onClick={trocarTipo}>trocar o tipo</button></>}</div>
    {!ganho && <BuscaUnica o={o} preencher={preencher} usarCliente={usarCliente} abrir={abrir} />}
    {!ganho && <AvisoRepetido o={o} usarCliente={usarCliente} abrir={abrir} />}
    {!o.id && <div style={{ marginBottom: 14 }}>
      <SoltarConta ocupado={lendo} onArquivos={lerConta} texto={o._conta ? `Conta lida: ${o._conta.arquivos.map((a) => a.name).join(', ')}` : 'Arraste aqui a conta de energia (PDF ou foto) para preencher o cliente'} />
    </div>}
    {leitura && <ConferirConta leitura={leitura} cliente={o.cliente_nome} onClose={() => setLeitura(null)} onSalvar={usarConta} />}
    <div className="fgrp"><h4>Cliente</h4><div className="fields">
      {o.cliente_id || o.id
        ? <Field label="Cliente"><div className="row" style={{ gap: 8, minHeight: 36 }}><b>{o.cliente_nome}</b>{!o.id && <button type="button" className="link" onClick={() => setO((x) => ({ ...x, cliente_id: null, cliente_nome: '', cpf_cnpj: '' }))}>trocar</button>}</div></Field>
        : <Field label="Cliente *"><input {...campo('cliente_nome')} placeholder="Nome do cliente" /></Field>}
      {semDoc ? <Field label="CPF ou CNPJ"><input value={doc} inputMode="numeric" onChange={(e) => setDoc(e.target.value)} onBlur={async () => { if (doc.trim() && await documento(doc)) setDoc('') }} /></Field>
        : <Field label="CPF ou CNPJ">{o.id || o.cliente_id ? <div className="row" style={{ minHeight: 36 }}><b>{docBR(o.cpf_cnpj) || '–'}</b></div> : <input {...campo('cpf_cnpj')} />}</Field>}
      <Field label="Telefone"><input {...campo('telefone', { inputMode: 'tel', onBlur: (e) => (foneBR(e.target.value) ? gravar({ telefone: foneBR(e.target.value) }) : sair()) })} /></Field>
      <Field label="E-mail"><input {...campo('email', { type: 'email' })} /></Field>
      <Field label="CEP"><input {...campo('cep', { inputMode: 'numeric', placeholder: 'preenche a rua', onBlur: (e) => cepSaiu(e.target.value) })} /></Field>
      <Field label="Rua"><input {...campo('logradouro')} /></Field>
      <Field label="Número"><input ref={numeroRef} {...campo('endereco_numero')} /></Field>
      <Field label="Bairro"><input {...campo('bairro')} /></Field>
      <Field label="Cidade"><CampoCidade valor={o.cidade} digitar={digitar} gravar={gravar} cepAchado={cepSaiu} /></Field>
      <Field label="Origem do contato"><select value={o.origem || ''} onChange={(e) => gravar({ origem: e.target.value })}><option value="">–</option>{ORIGENS.map((x) => <option key={x}>{x}</option>)}</select></Field>
    </div>{avisoCad && <div className="note warn" style={{ marginTop: 8 }}>{avisoCad}</div>}</div>
    </fieldset>
    <div className="fgrp"><h4>Negócio</h4><div className="fields">
      <fieldset {...trava}>{o.id ? <Field label="Valor"><ValorEditavel o={o} onClick={mudarValor} travado={ganho} /></Field>
        : <Field label="Valor estimado"><input {...campo('valor_estimado', { inputMode: 'decimal' })} /></Field>}
      {o.tipo === 'instalacao' && <><Field label="Módulos"><input {...campo('modulos', { inputMode: 'numeric' })} /></Field>
        <Field label="Potência (kWp)"><input {...campo('potencia_kwp', { inputMode: 'decimal' })} /></Field></>}</fieldset>
      <Field label="Vendedor">{ganho && op.gestao ? <div style={{ minHeight: 36, display: 'flex', alignItems: 'center' }}><VendedorEditavel o={o} onClick={mudarVendedor} /></div> : op.gestao
        ? <select value={o.vendedor || ''} onChange={(e) => gravar({ vendedor: e.target.value })}><option value="">{op.eu ? `${op.eu.nome} (eu)` : '–'}</option>{op.vendedores.filter((x) => !op.eu || x !== op.eu.nome).map((x) => <option key={x}>{x}</option>)}</select>
        : <div style={{ minHeight: 36, display: 'flex', alignItems: 'center' }}><b>{o.vendedor || op.eu?.nome || '–'}</b></div>}</Field>
      {o.etapa === 'PERDIDO' && <Field label="Motivo da perda *"><input {...campo('motivo_perda')} /></Field>}
    </div></div>
    <fieldset {...trava}><Field label="Observação"><textarea className="cresce" rows={3} {...campo('obs')} /></Field></fieldset>
    {!o.id && <div className="toolbar" style={{ marginTop: 12 }}><button className="btn pri" disabled={salvando} onClick={salvar}>Abrir oportunidade</button>
      <span className="muted">Ao abrir, as outras etapas do menu ficam liberadas e o projeto recebe o ID.</span></div>}
  </div>
}
const VendedorEditavel = ({ o, onClick }) => <button type="button" className="valor-edit" title="Trocar quem fez a venda" aria-label={`${o.vendedor || 'Sem vendedor'}: trocar o vendedor`} onClick={onClick}><b>{o.vendedor || '–'}</b><span>alterar</span></button>

// ------------------------------------------------------------------ 4. fotos e documentos
const CATS = [['conta_energia', 'Conta de energia'], ['foto', 'Foto do local'], ['documento', 'Documento']]
const lerArquivo = (f) => new Promise((ok, falha) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = falha; r.readAsDataURL(f) })
async function anexarArquivo(id, cat, a) {
  if (a.size > 10 * 1024 * 1024) throw new Error(`${a.name}: maior que 10 MB.`)
  return api(`crm/oportunidades/${id}/anexos`, { method: 'POST', body: { categoria: cat, nome: a.name, base64: await lerArquivo(a) } })
}
async function gravarConta(id, conta, extra, arquivos) {
  const r = await api(`crm/oportunidades/${id}/conta-energia`, { method: 'PUT', body: { conta, ...extra } })
  const drives = []
  for (const a of arquivos || []) { const x = await anexarArquivo(id, 'conta_energia', a); if (x && x.drive) drives.push(x.drive) }
  return { ...r, drives }
}
function SecArquivos({ o, depois }) {
  const [lendo, setLendo] = useState(''), [leitura, setLeitura] = useState(null), [feito, setFeito] = useState('')
  let conta = null
  try { conta = o.conta_energia ? JSON.parse(o.conta_energia) : null } catch { /* ilegível: lê de novo */ }
  const [lista, setLista] = useState([]), [erro, setErro] = useState(''), [enviando, setEnviando] = useState('')
  const load = () => api(`crm/oportunidades/${o.id}/anexos`).then(setLista).catch((e) => setErro(e.message))
  useEffect(() => { load() }, [o.id]) // eslint-disable-line
  // lê as contas soltas e abre a conferência; os arquivos são anexados ao salvar
  async function contas(arqs) {
    const boas = arqs.filter(ehConta)
    setFeito(''); setErro('')
    if (!boas.length) { setErro('Solte a conta de energia em PDF ou foto (JPG, PNG, WEBP).'); return }
    const grande = boas.find((a) => a.size > 10 * 1024 * 1024)
    if (grande) { setErro(`${grande.name}: maior que 10 MB.`); return }
    setLendo('Lendo a conta…'); setLeitura(await lerArquivosConta(boas, setLendo, conta)); setLendo('')
  }
  async function lerAnexo(a) {
    setFeito(''); setErro(''); setLendo('Lendo a conta…')
    try {
      const res = await fetch(`/api/v2/crm/anexos/${a.id}`)
      if (!res.ok) throw new Error('Não consegui abrir o arquivo.')
      const l = await lerArquivosConta([new File([await res.blob()], a.nome, { type: res.headers.get('Content-Type') || '' })], setLendo, conta)
      setLeitura({ ...l, arquivos: [] })
    } catch (er) { setErro(er.message) } finally { setLendo('') }
  }
  async function salvarConta(c, extra) {
    const r = await gravarConta(o.id, c, extra, leitura.arquivos)
    setLeitura(null); setFeito(`Dados da conta salvos.${r.completou.length ? ` Também preenchi: ${r.completou.join(', ')}.` : ''}${(r.drives || []).map((d) => ' ' + mensagemDrive(d)).join('')}`); load(); depois()
  }
  function enviar(cat, e) { const arqs = [...e.target.files]; e.target.value = ''; return enviarArquivos(cat, arqs) }
  async function enviarArquivos(cat, arqs) {
    setEnviando(cat); setErro(''); setFeito('')
    try {
      const msgs = []
      for (const a of arqs) { const r = await anexarArquivo(o.id, cat, a); if (r && r.drive) msgs.push(mensagemDrive(r.drive)) }
      setFeito(msgs.length ? msgs.join(' ') : 'Arquivo anexado.')
    } catch (er) { setErro(er.message) } finally { setEnviando(''); load(); depois() }
  }
  async function tirar(a) {
    if (!window.confirm(`Excluir o arquivo ${a.nome}?`)) return
    try { await api(`crm/anexos/${a.id}`, { method: 'DELETE' }); load(); depois() } catch (er) { setErro(er.message) }
  }
  return <div>
    <h2 className="op-h">Fotos e documentos</h2>
    <div className="sub">Conta de energia e fotos do local: o material da simulação de preço. PDF ou imagem, até 10 MB cada.</div>
    {erro && <div className="err">{erro}</div>}
    {feito && <div className="note info" style={{ marginBottom: 10 }}>{feito}</div>}
    <SoltarConta ocupado={lendo || (enviando === 'conta_energia' ? 'Enviando…' : '')} onArquivos={contas} />
    {conta && <div className="conta-resumo">
      <div><small>Titular</small><b>{conta.titular || '–'}</b></div>
      <div><small>UC</small><b>{conta.uc || '–'}</b></div>
      <div><small>Distribuidora</small><b>{conta.distribuidora || '–'}</b></div>
      <div><small>Consumo médio</small><b>{mediaConsumo(conta.consumo) === null ? '–' : `${mediaConsumo(conta.consumo).toLocaleString('pt-BR')} kWh/mês`}</b></div>
      <button type="button" className="btn sm" onClick={() => { setFeito(''); setLeitura({ conta, faltou: [], arquivos: [] }) }}>Ver e corrigir</button>
    </div>}
    {leitura && <ConferirConta leitura={leitura} cliente={o.cliente_nome} onClose={() => setLeitura(null)} onSalvar={salvarConta} />}
    <div className="op-arqs">
      {CATS.map(([k, l]) => { const da = lista.filter((a) => a.categoria === k); return <div key={k} className="op-arq">
        <div className="row"><b>{l}</b><span className="muted">{da.length || 'nenhum'}</span><span className="spacer" />
          {k !== 'conta_energia' && <label className="btn sm">{enviando === k ? 'Enviando…' : 'Anexar'}<input type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp" style={{ display: 'none' }} disabled={!!enviando} onChange={(e) => enviar(k, e)} /></label>}</div>
        {da.map((a) => <div key={a.id} className="op-arq-it"><button className="link" onClick={() => download(`crm/anexos/${a.id}`).catch((er) => setErro(er.message))}>{a.nome}</button>
          <span className="muted">{a.criado_por || ''} · {dateBR((a.criado_em || '').slice(0, 10))}</span>{k === 'conta_energia' && <button className="link" disabled={!!lendo} onClick={() => lerAnexo(a)}>ler dados</button>}<button className="link" style={{ color: 'var(--bad)' }} onClick={() => tirar(a)}>excluir</button></div>)}
        {da.length === 0 && <div className="muted" style={{ fontSize: 12.5 }}>{k === 'conta_energia' ? 'Sem a conta de energia não dá para simular o preço.' : 'Nada anexado.'}</div>}
      </div> })}
    </div>
  </div>
}

// ------------------------------------------------------------------ 5. conversas e tarefas (linha do tempo)
const COR_EV = { conversa: '#2F5D7C', tarefa: '#26774A', sistema: '#8f8d83', venda: '#9A7000' }
function diaRotulo(d) {
  if (d === hoje()) return 'Hoje'
  const o = new Date(); o.setDate(o.getDate() - 1)
  if (d === iso(o)) return 'Ontem'
  return dateBR(d)
}
function SecConversas({ o, op, ganho, depois }) {
  const [linha, setLinha] = useState(null), [erro, setErro] = useState('')
  const [conv, setConv] = useState({ tipo: 'Ligação', data: hoje(), descricao: '' })
  const [prox, setProx] = useState({ descricao: '', data: amanha(), hora: '', responsavel_id: '' })
  const [remarcar, setRemarcar] = useState(null)
  const load = () => api(`crm/oportunidades/${o.id}/linha`).then(setLinha).catch((e) => setErro(e.message))
  useEffect(() => { load() }, [o.id]) // eslint-disable-line
  const feito = () => { load(); depois(); agendaMudou() }
  async function registrar() {
    try { await api(`crm/oportunidades/${o.id}/atividades`, { method: 'POST', body: { ...conv, tarefa: false } }); setConv((c) => ({ ...c, descricao: '' })); setErro(''); feito() } catch (e) { setErro(e.message) }
  }
  async function agendar() {
    try { await api(`crm/oportunidades/${o.id}/atividades`, { method: 'POST', body: { ...prox, tipo: 'Tarefa', tarefa: true } }); setProx((p) => ({ ...p, descricao: '', hora: '' })); setErro(''); feito() } catch (e) { setErro(e.message) }
  }
  async function concluir(a) { try { await api(`crm/atividades/${a.id}`, { method: 'PUT', body: {} }); feito() } catch (e) { setErro(e.message) } }
  async function salvarRemarcar() {
    try { await api(`crm/atividades/${remarcar.id}`, { method: 'PUT', body: { descricao: remarcar.descricao, data: remarcar.data, hora: remarcar.hora || '' } }); setRemarcar(null); feito() } catch (e) { setErro(e.message) }
  }
  const grupos = useMemo(() => { const g = []; (linha?.eventos || []).forEach((e) => { const d = e.quando.slice(0, 10); const ult = g[g.length - 1]; if (ult && ult[0] === d) ult[1].push(e); else g.push([d, [e]]) }); return g }, [linha])
  const nomeResp = (prox.responsavel_id && op.pessoas.find((p) => String(p.id) === String(prox.responsavel_id))?.nome) || op.eu?.nome || 'você'
  return <div>
    <h2 className="op-h">Conversas e tarefas</h2>
    {erro && <div className="err">{erro}</div>}
    <div className="op-conv">
      <div className="op-conv-esq">
        {!ganho && <div className="op-bloco">
          <h4>Registrar conversa</h4>
          <div className="op-chips">{(op.conversas || []).map((t) => <button key={t} type="button" className={'op-chip' + (conv.tipo === t ? ' on' : '')} onClick={() => setConv((c) => ({ ...c, tipo: t }))}>{t}</button>)}</div>
          <textarea rows={4} value={conv.descricao} onChange={(e) => setConv((c) => ({ ...c, descricao: e.target.value }))} placeholder={`O que foi falado na ${conv.tipo === 'Nota' ? 'nota' : conv.tipo.toLowerCase()}: interesse, objeções, combinados…`} />
          <div className="row" style={{ marginTop: 8 }}><label className="muted">Quando<br /><input type="date" value={conv.data} max={hoje()} onChange={(e) => setConv((c) => ({ ...c, data: e.target.value }))} /></label>
            <span className="spacer" /><button className="btn pri" disabled={!conv.descricao.trim()} onClick={registrar}>Registrar no histórico</button></div>
        </div>}
        {!ganho && <div className="op-bloco destaque">
          <h4>Próxima ação</h4>
          <input value={prox.descricao} onChange={(e) => setProx((p) => ({ ...p, descricao: e.target.value }))} placeholder="Ex.: ligar para apresentar a proposta" />
          <div className="op-prox">
            <label>Data<input type="date" value={prox.data} min={hoje()} onChange={(e) => setProx((p) => ({ ...p, data: e.target.value }))} /></label>
            <label>Hora (opcional)<input type="time" step="900" value={prox.hora} onChange={(e) => setProx((p) => ({ ...p, hora: e.target.value }))} /></label>
            {op.gestao && op.pessoas.length > 0 && <label>Responsável<select value={prox.responsavel_id} onChange={(e) => setProx((p) => ({ ...p, responsavel_id: e.target.value }))}><option value="">{op.eu ? `${op.eu.nome} (eu)` : 'eu'}</option>{op.pessoas.filter((p) => !op.eu || p.id !== op.eu.id).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</select></label>}
          </div>
          <div className="row" style={{ marginTop: 8 }}><span className="muted">Vai para a agenda de {nomeResp}.</span><span className="spacer" /><button className="btn gold" disabled={!prox.descricao.trim() || !prox.data} onClick={agendar}>Agendar</button></div>
        </div>}
        <div className="op-bloco">
          <h4>Tarefas abertas {linha && <span className="muted">({linha.abertas.length})</span>}</h4>
          {linha && linha.abertas.length === 0 && <div className="err" style={{ margin: 0 }}>{ganho ? 'Nenhuma.' : 'Sem próxima ação: agende a próxima ação para a oportunidade não esfriar.'}</div>}
          {linha?.abertas.map((a) => { const atras = a.data && a.data < hoje(); return remarcar?.id === a.id
            ? <div key={a.id} className="op-tarefa"><div style={{ flex: 1, display: 'grid', gap: 6 }}><input value={remarcar.descricao} onChange={(e) => setRemarcar((r) => ({ ...r, descricao: e.target.value }))} />
              <div className="row"><input type="date" value={remarcar.data || ''} onChange={(e) => setRemarcar((r) => ({ ...r, data: e.target.value }))} /><input type="time" step="900" value={remarcar.hora || ''} onChange={(e) => setRemarcar((r) => ({ ...r, hora: e.target.value }))} />
                <button className="btn sm pri" onClick={salvarRemarcar}>Salvar</button><button className="btn sm" onClick={() => setRemarcar(null)}>Cancelar</button></div></div></div>
            : <div key={a.id} className={'op-tarefa' + (atras ? ' atrasada' : '')}>
              <div className="op-tarefa-q"><b>{a.data === hoje() ? 'Hoje' : dateBR(a.data).slice(0, 5)}</b><small>{a.hora || ''}</small></div>
              <div style={{ flex: 1, minWidth: 0 }}><div>{a.descricao}</div><div className="muted" style={{ fontSize: 12 }}>{a.responsavel || ''}{atras && <> · <b style={{ color: 'var(--bad)' }}>atrasada</b></>}</div></div>
              {!ganho && <><button className="btn sm" onClick={() => setRemarcar({ id: a.id, descricao: a.descricao, data: a.data, hora: a.hora })}>Remarcar</button><button className="btn sm pri" onClick={() => concluir(a)}>Concluir</button></>}
            </div> })}
        </div>
      </div>
      <div className="op-conv-dir">
        <h4>Linha do tempo</h4>
        {!linha && <div className="muted">Carregando…</div>}
        {grupos.map(([d, evs]) => <div key={d} className="op-dia"><div className="op-dia-h">{diaRotulo(d)}</div>
          {evs.map((e, i) => <div key={i} className="op-ev"><i style={{ background: COR_EV[e.grupo] || COR_EV.sistema }} />
            <div><div className="op-ev-t"><b>{e.tipo}</b><span className="muted">{e.quando.length > 10 ? e.quando.slice(11, 16) : ''}{e.por ? ` · ${e.por}` : ''}</span>{e.situacao && <Badge tone={e.situacao === 'respondido' ? 'ok' : 'warn'}>{e.situacao}</Badge>}</div>
              <div className="op-ev-x">{e.texto}</div></div></div>)}
        </div>)}
      </div>
    </div>
  </div>
}


// ------------------------------------------------------------------ a página da OP
// ID do projeto = ID da pasta do cliente. Vazio: o próximo da sequência; preenchido: o da pasta que já existe.
function IdProjetoModal({ o, onClose, onFeito }) {
  const atual = converterCodigoComercial(o.codigo_projeto)
  const [n, setN] = useState(''), [erro, setErro] = useState(''), [ocupado, setOcupado] = useState(false)
  async function gravar() {
    setOcupado(true)
    try { onFeito(await api(`crm/oportunidades/${o.id}/id-projeto`, { method: 'PUT', body: { numero: n.trim() } })) } catch (e) { setErro(e.message); setOcupado(false) }
  }
  return <Modal title={`ID do projeto · ${o.cliente_nome}`} onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={ocupado || (!!atual && !n.trim())} onClick={gravar}>{n.trim() || atual ? 'Salvar ID' : 'Gerar próximo ID'}</button></>}>
    <Field label="Número da pasta no Drive"><input autoFocus value={n} onChange={(e) => setN(e.target.value)} placeholder={atual || 'Ex.: 1426'} /></Field>
    <div className="muted">{atual ? 'Escreva o número correto da pasta. A proposta passa a sair com ele' + (o.venda_id ? ' e o projeto no Financeiro também muda. Nota já emitida não muda.' : '.') : o.etapa === 'GANHO' ? 'Escreva o ID do projeto como está no Financeiro (LE 1426-12-26).' : 'Se o cliente já tem pasta, escreva o número dela. Se não tem, deixe em branco e o sistema usa o próximo da sequência.'}</div>
    {erro && <div className="err">{erro}</div>}
  </Modal>
}

function OpPagina({ id, secao: sec0, op, podePrecificar }) {
  const nova = !id
  const [o, setO] = useState(nova ? { ...VAZIA } : null)
  const [secao, setSecaoSt] = useState(sec0 || (nova ? 'tipo' : 'dados'))
  const [erro, setErro] = useState(''), [salvando, setSalvando] = useState(false), [vender, setVender] = useState(false), [contrato, setContrato] = useState(false), [mudarId, setMudarId] = useState(false)
  const [toast, setToast] = useToast()
  const recarregar = () => guardar().then(() => api(`crm/oportunidades/${id}`)).then((r) => setO({ ...VAZIA, ...r })).catch((e) => setErro(e.message))
  // salvar sozinho: o que foi digitado e ainda não gravou fica em `sujo`; as gravações vão uma de cada vez, na ordem
  const sujo = useRef({}), fila = useRef(Promise.resolve()), relogio = useRef(0), [estado, setEstado] = useState({ tipo: '', texto: '' }), [zap, setZap] = useState(false)
  function guardar() {
    clearTimeout(relogio.current)
    const c = sujo.current
    if (nova || !Object.keys(c).length) return fila.current
    sujo.current = {}
    setEstado({ tipo: '', texto: 'Salvando…' })
    fila.current = fila.current.then(() => api(`crm/oportunidades/${id}`, { method: 'PUT', body: c })).then((r) => {
      // quem voltou a digitar no mesmo campo não perde o que escreveu
      setO((x) => ({ ...x, ...Object.fromEntries(Object.keys(c).filter((k) => !(k in sujo.current)).map((k) => [k, r[k] ?? ''])), atualizado_em: r.atualizado_em, mensagem_whatsapp: r.mensagem_whatsapp }))
      setEstado({ tipo: 'ok', texto: r.completou?.length ? `Salvo. Também completei no cadastro: ${r.completou.join(', ')}.` : 'Salvo' })
    }).catch((e) => {
      sujo.current = { ...c, ...sujo.current }
      setEstado({ tipo: 'erro', texto: `Não salvou: ${e.message}`, repetir: guardar })
    })
    return fila.current
  }
  function digitar(k, v) {
    setO((x) => ({ ...x, [k]: v }))
    if (nova) return
    sujo.current[k] = v
    if (k === 'obs') { clearTimeout(relogio.current); relogio.current = setTimeout(guardar, 1500) }
  }
  function gravar(c) {
    setO((x) => ({ ...x, ...c }))
    if (nova) return Promise.resolve()
    for (const [k, v] of Object.entries(c)) if (k in sujo.current || String(v ?? '') !== String(o[k] ?? '')) sujo.current[k] = v
    return guardar()
  }
  async function documento(v) {
    await guardar(); setEstado({ tipo: '', texto: 'Salvando…' })
    try { const r = await api(`crm/oportunidades/${id}/documento`, { method: 'PUT', body: { cpf_cnpj: v } }); setO((x) => ({ ...x, cpf_cnpj: r.cpf_cnpj, atualizado_em: r.atualizado_em })); setEstado({ tipo: 'ok', texto: 'Salvo' }); return true } catch (e) { setEstado({ tipo: 'erro', texto: e.message, repetir: () => documento(v) }); return false }
  }
  useEffect(() => {
    const sai = (e) => { if (Object.keys(sujo.current).length) { guardar(); e.preventDefault() } }
    window.addEventListener('beforeunload', sai)
    return () => { window.removeEventListener('beforeunload', sai); guardar() }
  }, [id]) // eslint-disable-line
  useEffect(() => { if (!nova) recarregar() }, [id]) // eslint-disable-line
  const [pedirV, setPedirV] = useState(false), [cancelarV, setCancelarV] = useState('')
  const [faltas, setFaltas] = useState([]), [cadastro, setCadastro] = useState(null), [dadosCtr, setDadosCtr] = useState(false)
  const verFaltas = () => (id && podePrecificar && o?.tipo === 'instalacao' ? api(`crm/oportunidades/${id}/falta-contrato`).then((r) => setFaltas(r.faltas)).catch(() => setFaltas([])) : setFaltas([]))
  useEffect(() => { verFaltas() }, [id, secao, o?.atualizado_em, o?.tipo, o?.cliente_id, o?.valor_estimado, o?.simulacoes, o?.empresa, o?.cpf_cnpj]) // eslint-disable-line
  // valor combinado com o cliente: a proposta aberta na etapa 3 é relida depois da troca
  const [valor, setValor] = useState(false), [versao, setVersao] = useState(0), propostaSuja = useRef(false)
  const mudarValor = () => (propostaSuja.current ? setToast('Salve a proposta da etapa 3 antes de mudar o valor.') : setValor(true))
  const lerValor = () => api(`crm/oportunidades/${id}`).then((r) => setO((x) => ({ ...x, valor_estimado: r.valor_estimado, simulacoes: r.simulacoes }))).catch(() => {})
  const [versaoConv, setVersaoConv] = useState(0), [trocarVend, setTrocarVend] = useState(false)
  const setSecao = (s) => { guardar(); setSecaoSt(s) }   // unificado: a seção fica só na tela (o hash do endereço é da App 1)
  if (!o) return <div className="card">{erro || 'Carregando…'}</div>
  const ganho = o.etapa === 'GANHO', perdido = o.etapa === 'PERDIDO'
  const voltar = () => irPara('crm')
  const visita = visitaAberta(o)

  async function salvar() {
    setSalvando(true)
    try {
      {
        const { _conta: lida, ...dados } = o
        const r = await api('crm/oportunidades', { method: 'POST', body: { ...dados, vendedor: o.vendedor || undefined } })
        if (lida) {
          try { await gravarConta(r.id, lida.conta, lida.extra, lida.arquivos) }
          catch (e) { window.alert(`A oportunidade foi aberta, mas a conta de energia não foi salva: ${e.message} Arraste a conta de novo em Fotos e docs.`) }
        }
        irPara(`crm/op/${r.id}/${lida ? 'arquivos' : 'conversas'}`)
      }
      setErro('')
    } catch (e) { setErro(e.message) } finally { setSalvando(false) }
  }
  async function escolherTipo(t) {
    if (!o.id) { setO((x) => ({ ...x, tipo: t })); setSecaoSt('dados'); return }
    if (t === o.tipo) { setSecao('dados'); return }
    if (!window.confirm(`Trocar o tipo de negócio para ${op.tipos[t]}?`)) return
    await guardar()
    try { const r = await api(`crm/oportunidades/${o.id}`, { method: 'PUT', body: { tipo: t } }); setO({ ...VAZIA, ...r }); setToast(`Tipo de negócio: ${op.tipos[t]}.`) } catch (e) { setErro(e.message) }
  }
  async function trocarEmpresa(e) {
    if (e === (o.empresa || 'LUMERIS')) return
    if (!o.id) { setO((x) => ({ ...x, empresa: e })); return }
    // só a empresa muda: o que estava digitado e não salvo em Dados continua na tela
    try { await api(`crm/oportunidades/${o.id}`, { method: 'PUT', body: { empresa: e } }); setO((x) => ({ ...x, empresa: e })); setToast(`Empresa: ${e === 'LUMERIS' ? 'Lumeris' : 'Iluminar'}.${o.simulacoes > 0 ? ' Salve a proposta de novo para refazer o preço com os custos dela.' : ''}`) } catch (er) { setErro(er.message) }
  }
  async function etapa(e) {
    if (!o.id || ganho || e === o.etapa) return
    if (e === 'VISITA') { setPedirV(true); return }
    if (visita && e !== 'PERDIDO') { setCancelarV(e === 'GANHO' ? visita.etapa_origem || 'LEAD' : e); return }
    if (e === 'GANHO') { setVender(true); return }
    let motivo
    if (e === 'PERDIDO') { motivo = window.prompt('Motivo da perda:', o.motivo_perda || ''); if (!motivo || !motivo.trim()) return }
    await guardar()
    try { const r = await api(`crm/oportunidades/${o.id}`, { method: 'PUT', body: { etapa: e, ...(motivo ? { motivo_perda: motivo.trim() } : {}) } }); setO({ ...VAZIA, ...r }); setToast(`Etapa: ${NOMES_ETAPA[e]}.`) } catch (er) { setErro(er.message) }
  }
  async function mudarVisita(body) {
    await guardar()
    const r = await api(`crm/oportunidades/${o.id}`, { method: 'PUT', body })
    setO({ ...VAZIA, ...r }); setPedirV(false); setCancelarV(''); setToast(body.visita ? 'Pedido enviado para a instalação.' : 'Visita cancelada.'); window.dispatchEvent(new Event('visitas-mudou'))
  }
  // a pasta nasce junto com o ID; se o Drive falhou na hora, este clique cria
  async function abrirPasta() {
    if (o.pasta_proposta_url) { window.open(o.pasta_proposta_url, '_blank', 'noopener'); return }
    setToast('Procurando a pasta no Drive…')
    try { const r = await api(`crm/oportunidades/${o.id}/pasta`, { method: 'POST', body: {} }); setO((x) => ({ ...x, pasta_proposta_url: r.url })); setToast(`Pasta pronta: ${r.nome}. Clique de novo em abrir pasta.`) } catch (e) { setToast(''); setErro(e.message) }
  }
  async function abrirCadastro() {
    try { const l = await api(`fiscal/tomadores?q=${encodeURIComponent(o.cliente_nome)}`); const c = l.find((x) => String(x.id) === String(o.cliente_id)); if (c) setCadastro(c); else setErro('Não achei o cadastro deste cliente: abra em Clientes.') } catch (e) { setErro(e.message) }
  }
  // 21/12/2026: PDF da proposta em qualquer etapa (a proposta salva mais recente desta oportunidade)
  async function baixarProposta() {
    if (!podePrecificar) { setToast('A Proposta não foi liberada para o seu usuário. Peça ao responsável para liberar ou gerar o arquivo.'); return }
    try {
      const sims = await api(`crm/oportunidades/${o.id}/simulacoes`)
      const ult = sims.filter((s) => s.status !== 'RASCUNHO').sort((a, b) => String(b.atualizado_em || '').localeCompare(String(a.atualizado_em || '')) || b.id - a.id)[0]
      if (!ult) { setToast('Ainda não há proposta salva: salve uma na etapa 3 (Proposta) para gerar o arquivo de impressão.'); setSecao('precificacao'); return }
      setToast('Gerando o PDF e enviando ao Google Drive…')
      const r = await download(`precificacao/orcamentos/${ult.id}/pdf?modelo=${ult.modelo || MODELO_DO_TIPO[o.tipo] || 'LE'}`)
      setToast(r.drive ? mensagemDrive(r.drive) : 'PDF baixado.')
    } catch (e) { setErro(e.message) }
  }
  async function excluir() {
    if (!window.confirm(`Excluir a oportunidade de ${o.cliente_nome}? Conversas, tarefas e arquivos dela também saem.`)) return
    try { await api(`crm/oportunidades/${o.id}`, { method: 'DELETE' }); agendaMudou(); voltar() } catch (e) { setErro(e.message) }
  }
  const feitoSec = { tipo: !!o.tipo, dados: !!o.id, precificacao: (o.simulacoes || 0) > 0, arquivos: !!o.checklist?.conta_energia, conversas: !!o.proxima_acao }
  // só as etapas da instalação: o contrato existe para a proposta LE
  const faltaEm = (s) => faltas.filter((f) => f.etapa === s || (s === 'precificacao' && f.etapa === 'config'))
  const contaFaltas = (s) => faltaEm(s).filter((f) => f.etapa === s).length + (faltaEm(s).some((f) => f.etapa === 'config') ? 1 : 0)   // os dados da empresa contam como um
  const bloqueada = (s) => (nova && !['tipo', 'dados'].includes(s)) || (nova && s === 'dados' && !o.tipo)
  const abertas = op.etapas.filter((e) => e !== 'PERDIDO')
  const idx = abertas.indexOf(o.etapa)
  return <div className="op-pg">
    {toast}
    <div className="op-topo">
      <button className="btn" onClick={voltar}>← Voltar ao CRM</button>
      <div className="op-tit">
        <small>{o.id ? (o.codigo_projeto ? <b className="op-id" style={{ color: 'var(--ink)', fontSize: 15 }}>{converterCodigoComercial(o.codigo_projeto)}</b> : 'Sem ID') : 'Nova oportunidade'}{o.tipo ? ` · ${op.tipos[o.tipo]}` : ''}
          {o.id && o.tipo && (!ganho || op.gestao) && <> <button type="button" className={o.codigo_projeto ? 'link' : 'btn sm'} onClick={() => setMudarId(true)}>{o.codigo_projeto ? 'trocar ID' : 'Gerar ID'}</button></>}
          {o.id && o.codigo_projeto && (o.pasta_proposta_url || !ganho) && <> <button type="button" className="link" onClick={abrirPasta}>abrir pasta</button></>}</small>
        <div className="op-nome"><h2>{o.cliente_nome || (nova ? 'Comece pelo tipo de negócio' : '–')}</h2>{o.id && <button type="button" className="btn sm op-zap" onClick={async () => { await guardar(); setZap(true) }}>WhatsApp</button>}</div>
      </div>
      <div className="op-empresa" role="group" aria-label="Empresa do projeto"><small>Empresa</small>
        <div>{[['LUMERIS', 'Lumeris'], ['ILUMINAR', 'Iluminar']].map(([k, l]) => <button key={k} type="button" className={'btn sm' + ((o.empresa || 'LUMERIS') === k ? ' pri' : '')} aria-pressed={(o.empresa || 'LUMERIS') === k}
          disabled={ganho} onClick={() => trocarEmpresa(k)} title="A proposta e o contrato saem com os dados desta empresa">{l}</button>)}</div></div>
      {o.id && <div className="op-resumo">
        <div><small>Valor</small><ValorEditavel o={o} onClick={mudarValor} travado={perdido || (ganho && !op.gestao)} /></div>
        <div><small>Vendedor</small>{ganho && op.gestao ? <VendedorEditavel o={o} onClick={() => setTrocarVend(true)} /> : <b>{o.vendedor || '–'}</b>}</div>
        <div><small>Próxima ação</small><b className={o.atrasada && !ganho ? 'neg' : ''}>{ganho || perdido ? '–' : o.proxima_acao ? `${dateBR(o.proxima_data).slice(0, 5)} · ${o.proxima_acao.slice(0, 34)}` : 'nenhuma'}</b></div>
        <div><small>Na etapa há</small><b>{o.dias_etapa ?? 0} dia(s)</b></div>
      </div>}
    </div>
    {o.id && <div className="op-etapas" role="group" aria-label="Etapa da oportunidade">
      {abertas.map((e, i) => <button key={e} type="button" className={'op-etapa' + (i < idx && !perdido ? ' passou' : '') + (e === o.etapa ? ' on' : '')} disabled={ganho} onClick={() => etapa(e)} title={e === 'GANHO' ? 'Registrar a venda' : `Mover para ${NOMES_ETAPA[e]}`}>{NOMES_ETAPA[e]}</button>)}
      <button type="button" className={'op-etapa perdeu' + (perdido ? ' on' : '')} disabled={ganho} onClick={() => etapa('PERDIDO')}>Perdido</button>
    </div>}
    {erro && <div className="err" style={{ marginBottom: 10 }}>{erro}</div>}
    {ganho && <div className="note info" style={{ marginBottom: 10 }}>Venda registrada (nº {o.venda_id}). O projeto e as parcelas estão no Financeiro; alterações, pelo financeiro.{op.gestao ? ' O valor e o vendedor podem ser mudados aqui em cima.' : ''}</div>}
    {o.visita && ['NOVA', 'MARCADA', 'CONCLUIDA'].includes(o.visita.situacao) && !ganho && !perdido && <div className={'note vis-nota' + (visita ? ' info' : '')}>
      <div><b>{visita ? situacaoVisita(visita) : `Visita técnica concluída em ${dateBR(String(o.visita.concluida_em).slice(0, 10))}`}</b>{visita?.equipe ? ` (${visita.equipe})` : ''}
        <p>{visita ? `Pedido: ${visita.pedido}` : `Resultado: ${o.visita.resultado}`}</p></div>
      {visita && <button type="button" className="btn sm" onClick={() => setCancelarV(visita.etapa_origem || 'LEAD')}>Cancelar a visita</button>}</div>}
    {perdido && <div className="note" style={{ marginBottom: 10 }}>Oportunidade perdida{o.motivo_perda ? `: ${o.motivo_perda}` : ''}. Para retomar, clique numa etapa acima.</div>}
    <div className="op-corpo">
      <nav className="op-menu" aria-label="Etapas da oportunidade">
        {SECOES.map(([k, l], i) => <button key={k} type="button" className={(secao === k ? 'on' : '') + (feitoSec[k] ? ' ok' : '')} disabled={bloqueada(k)} onClick={() => setSecao(k)}>
          <span className="op-n">{i + 1}</span><span>{l}{faltaEm(k).length > 0 && !ganho && <small style={{ display: 'block', opacity: .75 }}>{contaFaltas(k)} para o contrato</small>}</span></button>)}
        <div className="spacer" />
        {o.id && <button type="button" className="btn op-vender" onClick={baixarProposta} title={(o.simulacoes || 0) > 0 ? 'A proposta salva mais recente desta oportunidade, em PDF' : 'Salve uma proposta na etapa 3 para gerar o arquivo'}>🖨️ Gerar arquivo para impressão (PDF{MODELO_DO_TIPO[o.tipo] ? ' ' + MODELO_DO_TIPO[o.tipo] : ''})</button>}
        {o.id && o.tipo === 'instalacao' && <button type="button" className="btn op-vender" onClick={() => setContrato(true)} title="Preenche, gera e imprime o contrato de instalação">📄 Gerar contrato</button>}
        {o.id && !ganho && !perdido && !visita && <button type="button" className="btn pri op-vender" onClick={() => setVender(true)}>Registrar venda</button>}
        {o.id && !ganho && <button type="button" className="link op-excluir" onClick={excluir}>Excluir oportunidade</button>}
      </nav>
      <section className="op-sec">
        {!ganho && faltaEm(secao).length > 0 && <div className="note warn" style={{ marginBottom: 12 }}>
          {faltaEm(secao).some((f) => f.etapa === secao) && <div>Falta para o contrato: <b>{faltaEm(secao).filter((f) => f.etapa === secao).map((f) => f.rotulo).join(', ')}</b>.
            {secao === 'dados' && o.cliente_id && <> <button type="button" className="btn sm" onClick={abrirCadastro}>Completar cadastro do cliente</button></>}
            {secao === 'arquivos' && ' A conta de energia preenche o local da obra.'}</div>}
          {faltaEm(secao).some((f) => f.etapa === 'config' || /fornecedora/i.test(f.rotulo)) && <div>Dados da empresa e da fornecedora se preenchem uma vez só: <button type="button" className="btn sm" onClick={() => setDadosCtr(true)}>Dados do contrato</button></div>}
        </div>}
        {secao === 'tipo' && <SecTipo o={o} travado={ganho} escolher={escolherTipo} />}
        {secao === 'dados' && <SecDados o={o} setO={setO} op={op} ganho={ganho} salvar={salvar} salvando={salvando} trocarTipo={() => setSecao('tipo')} mudarValor={mudarValor} mudarVendedor={() => setTrocarVend(true)} gravar={gravar} digitar={digitar} sair={guardar} estado={estado} documento={documento} />}
        {secao === 'precificacao' && (!podePrecificar ? <div><h2 className="op-h">Proposta</h2><div className="muted">A Proposta não foi liberada para o seu usuário. Peça ao responsável.</div></div>
          : MODELO_DO_TIPO[o.tipo] === 'LMN' || MODELO_DO_TIPO[o.tipo] === 'LSS'
            ? <PropostaModelo key={versao} oportunidade={o} modelo={MODELO_DO_TIPO[o.tipo]} aoSalvar={lerValor} aoSujar={(s) => { propostaSuja.current = s }} />
            : o.tipo !== 'instalacao' ? <div><h2 className="op-h">Proposta</h2><div className="muted">{op.tipos[o.tipo]} não tem modelo de proposta próprio (LE é instalação, LMN é manutenção e LSS é seguro). Informe o valor estimado em Dados.</div></div>
            : <div><h2 className="op-h">Proposta</h2><div className="sub">Cada proposta salva aqui fica ligada a esta oportunidade e aparece também em Vendas › Proposta. Depois de salvar, use Gerar arquivo para impressão (PDF), no menu ao lado, para imprimir ou enviar ao cliente.</div><Precificacao key={versao} oportunidade={o} aoSalvar={() => { verFaltas(); lerValor() }} aoSujar={(s) => { propostaSuja.current = s }} /></div>)}
        {secao === 'arquivos' && o.id && <SecArquivos o={o} depois={recarregar} />}
        {secao === 'conversas' && o.id && <SecConversas key={versaoConv} o={o} op={op} ganho={ganho} depois={recarregar} />}
      </section>
    </div>
    {zap && <WhatsappCrm o={o} onClose={() => { setZap(false); recarregar() }} gravarFone={(t) => gravar({ telefone: t })} onFeito={(m) => { setZap(false); setToast(m); setVersaoConv((n) => n + 1); agendaMudou(); recarregar() }} />}
    {trocarVend && <VendedorVenda o={o} vendedores={op.vendedores} onClose={() => setTrocarVend(false)} onSalvo={(r) => { setTrocarVend(false); setO((x) => ({ ...x, vendedor: r.vendedor })); setVersaoConv((n) => n + 1); setToast(`Vendedor da venda: ${r.vendedor}.`) }} />}
    {mudarId && <IdProjetoModal o={o} onClose={() => setMudarId(false)} onFeito={(r) => { setMudarId(false); setO((x) => ({ ...x, numero: r.numero, codigo_projeto: r.codigo_projeto, pasta_proposta_url: null })); setToast(`ID do projeto: ${converterCodigoComercial(r.codigo_projeto)}.`) }} />}
    {valor && <ValorCombinado o={o} onClose={() => setValor(false)} onSalvo={(r) => { setValor(false); setVersao((n) => n + 1); setO((x) => ({ ...x, valor_estimado: r.valor })); setToast(`Valor combinado salvo: ${brl(r.valor)}.`) }} />}
    {pedirV && <PedirVisita o={o} onClose={() => setPedirV(false)} onEnviar={mudarVisita} />}
    {cancelarV && <CancelarVisita o={o} etapa={cancelarV} nomeEtapa={NOMES_ETAPA[cancelarV]} onClose={() => setCancelarV('')} onEnviar={mudarVisita} />}
    {contrato && <ContratoModal oportunidade={o} onClose={() => { setContrato(false); verFaltas() }} />}
    {cadastro && <ClienteModal semExcluir c={cadastro} onClose={() => setCadastro(null)} onSalvo={(m) => { setCadastro(null); setToast(m); recarregar() }} />}
    {dadosCtr && <DadosContrato onClose={() => setDadosCtr(false)} onSalvo={() => { setDadosCtr(false); setToast('Dados do contrato salvos.'); verFaltas() }} />}
    {vender && <VenderModal o={o} op={op} onClose={() => setVender(false)}
      onFeito={(v) => { setVender(false); setToast(`Venda nº ${v.id} registrada: projeto ${converterCodigoComercial(v.id_projeto)} criado no Financeiro.`); recarregar(); agendaMudou() }} />}
  </div>
}

// o que ainda falta para fechar a venda (vem do servidor em checklist)
const FALTA = [['conta_energia', 'conta de energia'], ['simulacao', 'simulação de preço'], ['proposta', 'proposta enviada']]
const falta = (r) => FALTA.filter(([k]) => r.checklist && !r.checklist[k]).map(([, l]) => l)

export default function Crm({ podePrecificar = true, rota = 'crm' }) {
  const op = useOpcoes()
  const partes = rota.split('/')
  if (!op) return <div className="card">Carregando…</div>
  if (partes[1] === 'nova') return <OpPagina key="nova" id={null} op={op} podePrecificar={podePrecificar} />
  if (partes[1] === 'op' && /^\d+$/.test(partes[2] || '')) return <OpPagina key={partes[2]} id={Number(partes[2])} secao={partes[3]} op={op} podePrecificar={podePrecificar} />
  return <Funil op={op} />
}

// filtros do CRM no padrão do ERP oficial (8/12/2026): ficam lembrados neste computador
const FILTRO_VAZIO = { empresa: '', tipo: '', vendedor: '', etapa: '', projeto: '', busca: '', vmin: '', vmax: '', modo: 'fechamento', de: '', ate: '', pendente: false, parado: false, semAcao: false }
const DIAS_SEM_MOV = 15
const diasDesde = (d) => (d ? Math.floor((Date.now() - new Date(String(d).slice(0, 10) + 'T12:00:00').getTime()) / 86400000) : null)
const fechada = (r) => ['GANHO', 'PERDIDO'].includes(r.etapa)
// "fechamento" = dia em que a OP foi ganha ou perdida; "criação" = dia em que foi aberta
const dataFiltro = (r, modo) => String((modo === 'criacao' ? r.criado_em : fechada(r) ? r.etapa_desde || r.atualizado_em : '') || '').slice(0, 10)
const parada = (r) => !fechada(r) && (diasDesde(r.atualizado_em || r.etapa_desde || r.criado_em) ?? 0) > DIAS_SEM_MOV

function filtrar(rows, f) {
  const min = f.vmin === '' ? null : Number(f.vmin), max = f.vmax === '' ? null : Number(f.vmax)
  const achados = filtraBusca(rows, f.busca, (r) => [r.cliente_nome, r.titulo, r.id_projeto, r.numero, r.cliente_codigo, r.cliente_codigo_legado, r.cpf_cnpj, r.telefone, r.email, r.cidade, r.vendedor, SIGLA_TIPO[r.tipo], SIGLA_ANTIGA[r.tipo]], (r) => casaCodigoCliente(f.busca, r))
  return achados.filter((r) => {
    if (f.empresa && r.empresa !== f.empresa) return false
    if (f.tipo && r.tipo !== f.tipo) return false
    if (f.vendedor && r.vendedor !== f.vendedor) return false
    if (f.etapa && r.etapa !== f.etapa) return false
    if (f.projeto === 'com' && !r.venda_id) return false
    if (f.projeto === 'sem' && r.venda_id) return false
    const v = isNum(r.valor_estimado) ? r.valor_estimado : 0
    if (min !== null && v < min) return false
    if (max !== null && v > max) return false
    if (f.de || f.ate) { const d = dataFiltro(r, f.modo); if (!d || (f.de && d < f.de) || (f.ate && d > f.ate)) return false }
    if (f.pendente && !(r.proxima_acao && !fechada(r))) return false
    if (f.parado && !parada(r)) return false
    if (f.semAcao && (r.proxima_acao || fechada(r))) return false
    return true
  })
}

// a linha de baixo do card: um aviso só, o mais importante
function situacaoDoCard(r) {
  if (r.etapa === 'GANHO') return ['', r.venda_id ? 'Venda registrada' : 'Ganho']
  if (r.etapa === 'PERDIDO') return ['', r.motivo_perda || 'Sem motivo informado']
  const v = visitaAberta(r), dia = String(r.proxima_data || '').slice(0, 10)
  if (r.atrasada) return ['ruim', `Atrasada (${dateBR(dia).slice(0, 5)}): ${r.proxima_acao}`]
  if (v) return ['', situacaoVisita(v)]
  if (r.proxima_acao) return ['', `${dia === hoje() ? 'Hoje' : dateBR(dia).slice(0, 5) || 'Sem data'}: ${r.proxima_acao}`]
  if (parada(r)) return ['alerta', `Parado há ${diasDesde(r.atualizado_em || r.etapa_desde || r.criado_em)} dias, sem próxima ação`]
  return ['alerta', 'Sem próxima ação']
}

function MapaLeads({ rows, onClose }) {
  const cidades = Object.entries(rows.reduce((a, r) => { const c = (r.cidade || '').trim() || 'Sem cidade'; (a[c] = a[c] || []).push(r); return a }, {}))
    .sort((a, b) => b[1].length - a[1].length)
  return <Modal title="Mapa de leads" onClose={onClose} wide footer={<button className="btn" onClick={onClose}>Fechar</button>}>
    <p className="muted" style={{ marginTop: 0 }}>Oportunidades visíveis com os filtros de agora, por cidade. “Ver no mapa” abre a cidade no Google Maps.</p>
    <div className="tablewrap"><table className="t"><thead><tr><th>Cidade</th><th className="num">Oportunidades</th><th className="num">Em aberto</th><th className="num">Valor estimado</th><th /></tr></thead><tbody>
      {cidades.map(([c, l]) => <tr key={c}><td><b>{c}</b></td><td className="num">{l.length}</td><td className="num">{l.filter((r) => !fechada(r)).length}</td>
        <td className="num">{brl(l.reduce((a, r) => a + (isNum(r.valor_estimado) ? r.valor_estimado : 0), 0))}</td>
        <td>{c !== 'Sem cidade' && <a className="link" href={`https://www.google.com/maps/search/${encodeURIComponent(c)}`} target="_blank" rel="noreferrer">Ver no mapa</a>}</td></tr>)}
      {cidades.length === 0 && <tr><td colSpan={5} className="muted">Nenhuma oportunidade com estes filtros.</td></tr>}
    </tbody></table></div>
  </Modal>
}

function Funil({ op }) {
  const [rows, setRows] = useState(null), [erro, setErro] = useState(''), [vender, setVender] = useState(null)
  const [filtrosAbertos, setFiltrosAbertos] = useState(false), [pedirV, setPedirV] = useState(null), [cancelarV, setCancelarV] = useState(null), area = useRef(null)
  const [ver, setVer] = useState('quadro'), [mapa, setMapa] = useState(false), [valor, setValor] = useState(null)
  const valorDe = (r, curto) => <ValorEditavel o={r} curto={curto} onClick={() => setValor(r)} travado={r.etapa === 'PERDIDO' || (r.etapa === 'GANHO' && !op.gestao)} />
  const [f, setF] = useState(() => { try { return { ...FILTRO_VAZIO, ...JSON.parse(localStorage.getItem('crmFiltros') || '{}') } } catch { return FILTRO_VAZIO } })
  useEffect(() => { if (f.etapa && !op.etapas.includes(f.etapa)) setF((x) => ({ ...x, etapa: '' })) }, [f.etapa, op.etapas])
  useEffect(() => { try { localStorage.setItem('crmFiltros', JSON.stringify(f)) } catch { /* ok */ } }, [f])
  const u = (k) => (e) => { const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value; setF((x) => ({ ...x, [k]: v })) }
  const [toast, setToast] = useToast()
  const load = () => api('crm/oportunidades').then(setRows).catch((e) => setErro(e.message))
  useEffect(() => { load() }, [])
  const lista = useMemo(() => filtrar(rows || [], f), [rows, f])
  // os números do topo não mudam quando um deles é clicado
  const base = useMemo(() => filtrar(rows || [], { ...f, pendente: false, parado: false, semAcao: false }), [rows, f])
  // o quadro ocupa o resto da tela: a barra de rolagem lateral fica sempre à vista
  useLayoutEffect(() => {
    const medir = () => { if (area.current) area.current.style.setProperty('--topo', `${Math.round(area.current.getBoundingClientRect().top + window.scrollY)}px`) }
    medir(); window.addEventListener('resize', medir)
    return () => window.removeEventListener('resize', medir)
  })
  const vendedores = useMemo(() => [...new Set((rows || []).map((r) => r.vendedor).filter(Boolean))].sort(), [rows])
  if (!rows) return <div className="card">{erro || 'Carregando…'}</div>
  const abrir = (r) => irPara(`crm/op/${r.id}`)
  async function mover(r, etapa) {
    if (etapa === 'VISITA') { setPedirV(r); return }
    if (visitaAberta(r) && etapa === 'GANHO') { setToast('A visita técnica está em aberto: espere a conclusão ou cancele a visita antes de registrar a venda.'); return }
    if (visitaAberta(r) && etapa !== 'PERDIDO') { setCancelarV({ r, etapa }); return }
    if (etapa === 'GANHO') { setVender(r); return }
    let motivo
    if (etapa === 'PERDIDO') { motivo = window.prompt(`Motivo da perda de ${r.cliente_nome}:`, ''); if (!motivo || !motivo.trim()) return }
    try { await api(`crm/oportunidades/${r.id}`, { method: 'PUT', body: { etapa, ...(motivo ? { motivo_perda: motivo.trim() } : {}) } }); load() } catch (e) { setToast(e.message) }
  }
  async function mudarVisita(r, body) {
    await api(`crm/oportunidades/${r.id}`, { method: 'PUT', body })
    setPedirV(null); setCancelarV(null); setToast(body.visita ? `Pedido de visita de ${r.cliente_nome} enviado para a instalação.` : `Visita de ${r.cliente_nome} cancelada.`)
    load(); window.dispatchEvent(new Event('visitas-mudou'))
  }
  const abertas = base.filter((r) => !fechada(r))
  const funil = abertas.reduce((a, r) => a + (isNum(r.valor_estimado) ? r.valor_estimado : 0), 0)
  const atrasadas = abertas.filter((r) => r.atrasada).length, pendentes = abertas.filter((r) => r.proxima_acao).length
  const paradas = abertas.filter(parada).length
  const ativos = Object.keys(FILTRO_VAZIO).filter((k) => !['busca', 'modo', 'semAcao'].includes(k) && f[k] !== FILTRO_VAZIO[k]).length + (f.semAcao ? 1 : 0)
  const rapido = (k) => setF((x) => ({ ...x, pendente: false, parado: false, semAcao: false, ...(k && !x[k] ? { [k]: true } : {}) }))
  const algum = f.pendente || f.parado || f.semAcao
  return (
    <div>
      {toast}
      <div className="crm-topo">
        <input type="search" value={f.busca} onChange={u('busca')} aria-label="Procurar cliente no CRM" autoComplete="off" placeholder="Procurar por nome, telefone, CPF/CNPJ, cidade ou número da proposta" />
        <button type="button" className={'btn' + (ativos ? ' crm-ativo' : '')} aria-expanded={filtrosAbertos} aria-controls="crmFiltros" onClick={() => setFiltrosAbertos((x) => !x)}>{ativos ? `Filtros (${ativos})` : 'Filtros'}</button>
        {ativos > 0 && !filtrosAbertos && <button type="button" className="link" onClick={() => setF((x) => ({ ...FILTRO_VAZIO, busca: x.busca }))}>Limpar</button>}
        <Tabs tabs={[['quadro', 'Quadro'], ['lista', 'Lista']]} value={ver} onChange={setVer} />
        <button className="btn pri" onClick={() => irPara('crm/nova')}>Nova oportunidade</button>
      </div>
      {filtrosAbertos && <div className="card crm-filtros" id="crmFiltros">
        <div className="crm-filtros-grade">
          <Field label="Unidade"><select value={f.empresa} onChange={u('empresa')}><option value="">Todas</option>{op.empresas.map((e) => <option key={e} value={e}>{cap(e)}</option>)}</select></Field>
          <Field label="Pipeline"><select value={f.tipo} onChange={u('tipo')}><option value="">Todos</option>{Object.entries(op.tipos).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
          <Field label="Responsável"><select value={f.vendedor} onChange={u('vendedor')}><option value="">Todos</option>{vendedores.map((v) => <option key={v}>{v}</option>)}</select></Field>
          <Field label="Etapa"><select value={f.etapa} onChange={u('etapa')}><option value="">Todas</option>{op.etapas.map((e) => <option key={e} value={e}>{NOMES_ETAPA[e]}</option>)}</select></Field>
          <Field label="Projeto"><select value={f.projeto} onChange={u('projeto')}><option value="">Todos</option><option value="com">Com projeto (venda registrada)</option><option value="sem">Sem projeto</option></select></Field>
          <Field label="Valor mínimo"><input type="number" min="0" step="0.01" value={f.vmin} onChange={u('vmin')} placeholder="0,00" /></Field>
          <Field label="Valor máximo"><input type="number" min="0" step="0.01" value={f.vmax} onChange={u('vmax')} placeholder="0,00" /></Field>
          <Field label="Filtrar período por"><select value={f.modo} onChange={u('modo')}><option value="fechamento">Data de fechamento</option><option value="criacao">Data de criação</option></select></Field>
          <Field label="Data inicial"><input type="date" value={f.de} onChange={u('de')} /></Field>
          <Field label="Data final"><input type="date" value={f.ate} onChange={u('ate')} /></Field>
        </div>
        <div className="toolbar crm-filtros-acoes">
          <label className="check"><input type="checkbox" checked={f.pendente} onChange={u('pendente')} /> Atividade pendente</label>
          <label className="check"><input type="checkbox" checked={f.parado} onChange={u('parado')} /> Sem movimento</label>
          <span style={{ marginLeft: 'auto' }} />
          <button className="btn" onClick={() => setMapa(true)}>Mapa de leads</button>
          <button className="btn" disabled={!ativos} onClick={() => setF((x) => ({ ...FILTRO_VAZIO, busca: x.busca }))}>Limpar filtros</button>
          <button className="btn" onClick={() => setFiltrosAbertos(false)}>Fechar</button>
        </div>
      </div>}
      {erro && <div className="err">{erro}</div>}
      <div className="crm-numeros" role="group" aria-label="Mostrar só">
        {[['', base.length, `${base.length === 1 ? 'oportunidade' : 'oportunidades'}, ${brl(funil)}`, !algum],
          ['pendente', pendentes, `com tarefa${atrasadas ? `, ${atrasadas} ${atrasadas === 1 ? 'atrasada' : 'atrasadas'}` : ''}`, f.pendente],
          ['parado', paradas, `paradas há mais de ${DIAS_SEM_MOV} dias`, f.parado],
          ['semAcao', abertas.length - pendentes, 'sem próxima ação', f.semAcao]].map(([k, n, t, on]) => <button key={k || 'todas'} type="button" aria-pressed={on} className={k === 'pendente' && atrasadas ? 'ruim' : ''} onClick={() => rapido(k)}><b>{n}</b><span>{t}</span></button>)}
      </div>
      {ver === 'quadro'
        ? <div className="crm-quadro" ref={area}><Quadro colunas={op.etapas.map((e) => [e, NOMES_ETAPA[e]])} rows={lista} onOpen={abrir} onMove={mover} vazio={lista.length ? 'Nenhum cliente nesta etapa' : 'Nenhum cliente encontrado'}
          total={(l) => brl(l.reduce((a, r) => a + (isNum(r.valor_estimado) ? r.valor_estimado : 0), 0))}
          cartao={(r) => { const [tom, aviso] = situacaoDoCard(r); return <>
            <div className="klead" title={r.cliente_nome}>{r.cliente_nome}</div>
            <div className="klinha"><span title={`${op.tipos[r.tipo] || 'Sem tipo'} · ${r.vendedor || 'sem vendedor'}`}>{r.codigo_projeto ? <b title={op.tipos[r.tipo]}>{converterCodigoComercial(r.codigo_projeto)}</b> : <TipoProjeto tipo={r.tipo} nomes={op.tipos} />} · {String(r.vendedor || '').trim().split(/\s+/)[0] || 'sem vendedor'}</span>{valorDe(r, true)}</div>
            <div className={'kaviso ' + tom} title={aviso}>{aviso}</div>
          </> }} /></div>
        : <div className="card"><div className="tablewrap"><table className="t"><thead><tr><th>ID do projeto</th><th>Cliente</th><th>Tipo</th><th>Etapa</th><th className="num">Dias na etapa</th><th>Próxima ação</th><th>Falta</th><th>Vendedor</th><th className="num">Valor</th></tr></thead><tbody>
          {lista.map((r) => { const aberta = !['GANHO', 'PERDIDO'].includes(r.etapa); return <tr key={r.id} className="click" onClick={() => abrir(r)}><td style={{ whiteSpace: 'nowrap' }}>{converterCodigoComercial(r.codigo_projeto) || '–'}</td><td><b>{r.cliente_nome}</b></td><td><span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}><TipoProjeto tipo={r.tipo} nomes={op.tipos} /><span>{op.tipos[r.tipo] || 'Sem tipo definido'}</span></span></td><td>{NOMES_ETAPA[r.etapa]}</td>
            <td className="num">{aberta ? r.dias_etapa ?? 0 : '–'}</td>
            <td>{aberta ? (r.proxima_acao ? <span style={r.atrasada ? { color: 'var(--bad)' } : undefined}>{dateBR(r.proxima_data) || 'sem data'} · {r.proxima_acao}</span> : <span className="muted">nenhuma</span>) : '–'}</td>
            <td>{aberta ? falta(r).join(', ') || 'nada' : '–'}</td>
            <td className="muted">{r.vendedor || '–'}</td><td className="num">{valorDe(r)}</td></tr> })}
        </tbody></table></div></div>}
      {vender && <VenderModal o={vender} op={op} onClose={() => setVender(null)}
        onFeito={(v) => { setVender(null); setToast(`Venda nº ${v.id} registrada: projeto ${converterCodigoComercial(v.id_projeto)} criado no Financeiro.`); load(); agendaMudou() }} />}
      {valor && <ValorCombinado o={valor} onClose={() => setValor(null)} onSalvo={(r) => { setToast(`Valor de ${valor.cliente_nome}: ${brl(r.valor)}.`); setValor(null); load() }} />}
      {pedirV && <PedirVisita o={pedirV} onClose={() => setPedirV(null)} onEnviar={(b) => mudarVisita(pedirV, b)} />}
      {cancelarV && <CancelarVisita o={cancelarV.r} etapa={cancelarV.etapa} nomeEtapa={NOMES_ETAPA[cancelarV.etapa]} onClose={() => setCancelarV(null)} onEnviar={(b) => mudarVisita(cancelarV.r, b)} />}
      {mapa && <MapaLeads rows={lista} onClose={() => setMapa(false)} />}
    </div>
  )
}
