// Contrato de instalação pelo CRM (28/12/2026, pedido do Rayan): prévia
// editável dos campos preenchidos da proposta LE, do cadastro do cliente
// e da empresa; o que falta fica destacado e nada é inventado. Salvar
// gera o contrato ligado à proposta (número estável ao regerar) e libera
// o download em PDF e DOCX editável.
// Cadastros (28/12/2026): o cliente vem do Cadastro de clientes (e das notas
// já emitidas para ele), a fornecedora do cadastro de Fornecedores com o
// endereço do CNPJ, e o representante do último contrato da mesma empresa.
import { useEffect, useState } from 'react'
import { api, download, enderecoPorCep, fmtCep, preencherCnpj } from '../lib'
import { filtraBusca } from '../lib/busca'
import { Field, Modal, useToast } from '../components/ui'
import { ClienteModal } from './Clientes'
import DadosContrato from './DadosContrato'
import { fmtDoc } from './FiscalEmissor'

/** Proposta LE mais recente da oportunidade: é dela que sai o contrato. */
async function propostaDoContrato(oportunidadeId) {
  const sims = await api(`crm/oportunidades/${oportunidadeId}/simulacoes`)
  return sims.filter((s) => (s.modelo || 'LE') === 'LE').sort((a, b) => b.id - a.id)[0]?.id || null
}
/** Abre o contrato gerado numa aba, com a janela de impressão. */
function abrirContrato(propostaId) {
  const aba = window.open('', '_blank')
  const url = `/api/v2/precificacao/orcamentos/${propostaId}/contrato/pdf`
  if (aba) aba.location.href = url + '?imprimir=1'
  else download(`precificacao/orcamentos/${propostaId}/contrato/pdf`)   // navegador bloqueou a aba nova
}

const GRUPOS = [['Cliente', /^contratante_/], ['Local da instalação', /^instalacao_/], ['Sistema e fornecedora', /^(itens|fornecedor_)/],
  ['Valores, prazos e garantias', /^(valor|pagamento|conta_|prazo|garantia)/], ['Empresa contratada', /^contratada_/],
  ['Representante da contratada', /^representante_/], ['Assinatura', /^(cidade_assinatura|data)$/]]
const LISTAS = ['itens', 'pagamento', 'conta_recebimento']
const linhaEndereco = (c) => [`${c.logradouro || ''}${c.logradouro ? ' ' + (c.numero || 'nº ___') : ''}`, c.complemento, c.bairro].filter(Boolean).join(', ')

// procurar num cadastro e clicar para preencher
function Procurar({ rotulo, dica, buscar, escolher }) {
  const [q, setQ] = useState(''), [lista, setLista] = useState(null)
  useEffect(() => {
    if (q.trim().length < 2) { setLista(null); return undefined }
    let vale = true
    const t = setTimeout(() => buscar(q.trim()).then((l) => vale && setLista(l.slice(0, 20))).catch(() => vale && setLista([])), 250)
    return () => { vale = false; clearTimeout(t) }
  }, [q]) // eslint-disable-line
  return <Field label={rotulo}><div style={{ position: 'relative' }}>
    <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={dica} />
    {lista && <div className="card" style={{ position: 'absolute', zIndex: 5, left: 0, right: 0, padding: 4, maxHeight: 220, overflow: 'auto' }}>
      {lista.length === 0 && <div className="muted" style={{ padding: 8 }}>Nada encontrado no cadastro.</div>}
      {lista.map((c) => <button type="button" key={c.id} className="link" style={{ display: 'block', width: '100%', textAlign: 'left', padding: '5px 8px' }}
        onClick={() => { setQ(''); setLista(null); escolher(c) }}>{[c.nome, fmtDoc(c.cpf_cnpj || c.cnpj || ''), c.municipio].filter(Boolean).join(' · ')}</button>)}
    </div>}
  </div></Field>
}

export default function ContratoModal({ oportunidade, onClose }) {
  const [toast, setToast] = useToast()
  const [previa, setPrevia] = useState(null)
  const [dados, setDados] = useState(null)
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [gerado, setGerado] = useState(null)
  const [mudou, setMudou] = useState(false)
  const [cadastro, setCadastro] = useState(false), [config, setConfig] = useState(false)
  const [forns, setForns] = useState([])

  useEffect(() => {
    (async () => {
      try {
        const pid = await propostaDoContrato(oportunidade.id)
        if (!pid) {
          setErro('Ainda não há proposta LE salva nesta oportunidade: salve a proposta na etapa 3 antes de gerar o contrato.')
          return
        }
        const p = await api(`precificacao/orcamentos/${pid}/contrato`)
        setPrevia(p); setDados(p.dados)
        if (p.contrato) setGerado(p.contrato)
        api(`precificacao/orcamentos/${pid}/contrato/fornecedores`).then(setForns).catch(() => {})
      } catch (e) { setErro(e.message) }
    })()
  }, []) // eslint-disable-line

  // o que falta acompanha o que está na tela, não só o que veio do cadastro
  const vazio = (v) => (Array.isArray(v) ? !v.some((x) => String(x).trim()) : !String(v ?? '').trim() || String(v).includes('___'))
  const faltando = new Set((previa?.campos || []).filter((c) => c.obrigatorio && vazio(dados?.[c.campo])).map((c) => c.campo))
  const poe = (novos) => { setMudou(true); setDados((d) => ({ ...d, ...novos })) }
  const parteDe = (campo) => campo.split('_')[0]

  // troca o cliente do contrato; o local da instalação acompanha enquanto for igual ao endereço dele
  function poeCliente(c, base = dados) {
    const n = { contratante_nome: c.nome || base.contratante_nome, contratante_documento: fmtDoc(c.cpf_cnpj || '') || base.contratante_documento }
    if (c.logradouro || c.cep) Object.assign(n, { contratante_endereco: linhaEndereco(c), contratante_cep: fmtCep(c.cep || ''), contratante_cidade: c.municipio || '', contratante_uf: c.uf || '' })
    else if (c.municipio) n.contratante_cidade = c.municipio
    for (const k of ['endereco', 'cep', 'cidade', 'uf']) {
      if (n['contratante_' + k] !== undefined && (vazio(base['instalacao_' + k]) || base['instalacao_' + k] === base['contratante_' + k])) n['instalacao_' + k] = n['contratante_' + k]
    }
    poe(n)
  }
  async function poeFornecedor(cnpj, nome, telefone) {
    const r = await preencherCnpj({}, cnpj)
    const d = r.dados || {}
    setErro(r.erro ? 'CNPJ da fornecedora: ' + r.erro : '')
    if (!nome && !r.dados) return
    const cep = d.cep ? `, CEP ${fmtCep(d.cep)}` : ''
    poe({ fornecedor_documento: fmtDoc(cnpj), fornecedor_nome: d.razao || nome, fornecedor_telefone: telefone || d.telefone || '',
      fornecedor_endereco: d.logradouro ? `${linhaEndereco({ ...d, numero: d.numero || 'S/N' })}, ${d.municipio}/${d.uf}${cep}` : '' })
  }
  async function saiu(campo, valor) {
    const parte = parteDe(campo)
    if (campo === 'fornecedor_documento' && vazio(dados.fornecedor_endereco)) return poeFornecedor(valor)
    if (campo === 'contratante_documento' && vazio(dados.contratante_endereco)) {
      const r = await preencherCnpj({}, valor)
      if (r.erro) setErro('CNPJ do contratante: ' + r.erro)
      if (r.dados) poeCliente({ ...r.dados, nome: r.dados.razao, cpf_cnpj: valor, numero: r.dados.numero || 'S/N' })
      return undefined
    }
    if (!campo.endsWith('_cep')) return undefined
    const r = await enderecoPorCep(valor)
    if (r.erro) { setErro('CEP: ' + r.erro); return undefined }
    if (!r.municipio) return undefined
    setErro('')
    const n = { [campo]: r.cep, [parte + '_cidade']: r.municipio, [parte + '_uf']: r.uf }
    if (vazio(dados[parte + '_endereco']) && r.endereco) n[parte + '_endereco'] = r.endereco
    if (parte === 'contratante') for (const k of ['endereco', 'cep', 'cidade', 'uf']) {
      if (n['contratante_' + k] && (vazio(dados['instalacao_' + k]) || dados['instalacao_' + k] === dados['contratante_' + k])) n['instalacao_' + k] = n['contratante_' + k]
    }
    poe(n)
    return undefined
  }
  async function cadastroSalvo(msg) {
    setCadastro(false); setToast(msg)
    try {
      const p = await api(`precificacao/orcamentos/${previa.proposta.id}/contrato`)
      setPrevia(p)
      if (p.cliente) poeCliente(p.cliente)
    } catch (e) { setErro(e.message) }
  }
  // depois de salvar os Dados do contrato, completa só o que está vazio na tela
  async function configSalva() {
    setConfig(false); setToast('Dados do contrato salvos.')
    try {
      const p = await api(`precificacao/orcamentos/${previa.proposta.id}/contrato`)
      setPrevia(p); setDados((d) => ({ ...d, ...Object.fromEntries(Object.entries(p.dados).filter(([k, v]) => vazio(d[k]) && !vazio(v))) }))
    } catch (e) { setErro(e.message) }
  }
  const upd = (campo) => (e) => {
    const v = e.target.value
    setMudou(true)
    setDados((d) => ({ ...d, [campo]: LISTAS.includes(campo)
      ? v.split('\n') : v }))
  }
  async function salvar() {
    setSalvando(true); setErro('')
    try {
      const r = await api(`precificacao/orcamentos/${previa.proposta.id}/contrato`,
        { method: 'POST', body: dados })
      setGerado(r); setMudou(false)
      setToast(`Contrato ${r.numero} gerado e guardado ligado à proposta.`)
      const p = await api(`precificacao/orcamentos/${previa.proposta.id}/contrato`)
      setPrevia(p); setDados(p.dados)
    } catch (e) { setErro(e.message) } finally { setSalvando(false) }
  }

  return (
    <Modal title={`Gerar contrato · ${oportunidade.cliente_nome}${previa ? ` · ${previa.empresa === 'ILUMINAR' ? 'Iluminar' : 'Lumeris'}` : ''}`} onClose={cadastro || config ? () => {} : onClose} wide
      footer={<>
        <button className="btn" onClick={onClose}>Fechar</button>
        {gerado && mudou && <span className="muted">Regere o contrato para imprimir com as mudanças.</span>}
        {gerado && !mudou && <>
          <button className="btn" onClick={() => abrirContrato(previa.proposta.id)}>🖨️ Imprimir</button>
          <button className="btn" onClick={() => download(`precificacao/orcamentos/${previa.proposta.id}/contrato/pdf`)}>Baixar PDF</button>
          <button className="btn" onClick={() => download(`precificacao/orcamentos/${previa.proposta.id}/contrato/docx`)}>Baixar DOCX editável</button>
        </>}
        <button className="btn pri" disabled={!dados || salvando} onClick={salvar}>
          {gerado ? 'Regerar contrato' : 'Gerar contrato'}</button>
      </>}>
      {toast}
      {erro && <div className="err" style={{ marginBottom: 10 }}>{erro}</div>}
      {!dados && !erro && <div className="muted">Carregando os dados do contrato…</div>}
      {dados && <>
        <div className="sub" style={{ marginBottom: 10 }}>
          Confira os campos preenchidos da proposta{previa.proposta.numero_proposta ? ` ${previa.proposta.numero_proposta}` : ''},
          dos cadastros e da empresa. {faltando.size ? `Falta preencher ${faltando.size} ${faltando.size === 1 ? 'campo, marcado' : 'campos, marcados'} com *.` : 'Está tudo preenchido.'}
          {' '}O texto das cláusulas é o do modelo enviado. <button type="button" className="btn sm" onClick={() => setConfig(true)}>Dados do contrato</button>
          {gerado ? ` Contrato já gerado: ${gerado.numero} (regerar mantém o número).` : ''}
        </div>
        {previa.empresa_proposta !== previa.empresa && <div className="note warn" style={{ marginBottom: 10 }}>O contrato sai pela {previa.empresa}, mas o preço foi calculado pela {previa.empresa_proposta}. Abra a Proposta e salve de novo antes de gerar.</div>}
        {previa.fonte_cliente && <div className="note info" style={{ marginBottom: 10 }}>Os dados do cliente que faltavam no cadastro vieram de: {previa.fonte_cliente}. Confira.</div>}
        {GRUPOS.map(([titulo, re]) => <div className="fgrp" key={titulo}><h4>{titulo}</h4>
          {titulo === 'Cliente' && <div className="fields" style={{ gridTemplateColumns: '1fr 1fr', marginBottom: 10 }}>
            <Procurar rotulo="Puxar do Cadastro de clientes" dica="Nome, ID L001 ou CPF/CNPJ" escolher={(c) => poeCliente(c)}
              buscar={(q) => api(`fiscal/tomadores?q=${encodeURIComponent(q)}`)} />
            {previa.cliente && <Field label="Cadastro deste cliente"><button type="button" className="btn" onClick={() => setCadastro(true)}>Completar cadastro</button></Field>}
          </div>}
          {titulo === 'Sistema e fornecedora' && forns.length > 0 && <div className="fields" style={{ gridTemplateColumns: '1fr 1fr', marginBottom: 10 }}>
            <Procurar rotulo="Puxar do cadastro de Fornecedores" dica="Nome ou CNPJ" escolher={(f) => poeFornecedor(f.cnpj, f.nome, f.telefone)}
              buscar={async (q) => filtraBusca(forns, q, (f) => [f.nome, f.fantasia, f.cnpj])} />
          </div>}
          {/^Valores/.test(titulo) && (previa.contas?.length > 0
            ? <div className="fields" style={{ gridTemplateColumns: '1fr 1fr', marginBottom: 10 }}><Field label="Conta para receber neste contrato">
              <select value={previa.contas.findIndex((c) => c.linhas.join() === (dados.conta_recebimento || []).join())} onChange={(e) => poe({ conta_recebimento: previa.contas[e.target.value]?.linhas || [] })}>
                <option value={-1}>{(dados.conta_recebimento || []).length ? 'Digitada neste contrato' : 'Sem conta no contrato'}</option>{previa.contas.map((c, i) => <option key={i} value={i}>{c.nome}</option>)}</select></Field></div>
            : <div className="note warn" style={{ marginBottom: 10 }}>A {previa.empresa === 'ILUMINAR' ? 'Iluminar' : 'Lumeris'} ainda não tem conta para receber cadastrada: o contrato sai sem os dados de pagamento. Cadastre em Dados do contrato.</div>)}
          <div className="fields" style={{ gridTemplateColumns: '1fr 1fr' }}>
            {previa.campos.filter(({ campo }) => re.test(campo)).map(({ campo, rotulo }) => {
              const borda = faltando.has(campo) ? { borderColor: 'var(--bad, #c0392b)' } : undefined
              return <Field key={campo} label={rotulo + (faltando.has(campo) ? ' *' : '')}>
                {LISTAS.includes(campo)
                  ? <textarea rows={4} value={(dados[campo] || []).join('\n')} onChange={upd(campo)} style={borda} />
                  : <input type={campo === 'data' ? 'date' : 'text'} value={dados[campo] ?? ''} onChange={upd(campo)}
                      onBlur={(e) => saiu(campo, e.target.value)} style={borda} />}
              </Field>
            })}
          </div>
        </div>)}
      </>}
      {config && <DadosContrato onClose={() => setConfig(false)} onSalvo={configSalva} />}
      {cadastro && <ClienteModal semExcluir c={previa.cliente} onClose={() => setCadastro(false)} onSalvo={cadastroSalvo} />}
    </Modal>
  )
}
