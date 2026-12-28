// Contrato de instalação pelo CRM (28/12/2026, pedido do Rayan): prévia
// editável dos campos preenchidos da proposta LE, do cadastro do cliente
// e da empresa; o que falta fica destacado e nada é inventado. Salvar
// gera o contrato ligado à proposta (número estável ao regerar) e libera
// o download em PDF e DOCX editável.
import { useEffect, useState } from 'react'
import { api, download } from '../lib'
import { Field, Modal, useToast } from '../components/ui'

export default function ContratoModal({ oportunidade, onClose }) {
  const [toast, setToast] = useToast()
  const [previa, setPrevia] = useState(null)
  const [dados, setDados] = useState(null)
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [gerado, setGerado] = useState(null)

  useEffect(() => {
    (async () => {
      try {
        const sims = await api(`crm/oportunidades/${oportunidade.id}/simulacoes`)
        const les = sims.filter((s) => (s.modelo || 'LE') === 'LE')
          .sort((a, b) => b.id - a.id)
        if (!les.length) {
          setErro('Ainda não há proposta LE salva nesta oportunidade: salve a proposta na etapa 3 antes de gerar o contrato.')
          return
        }
        const p = await api(`precificacao/orcamentos/${les[0].id}/contrato`)
        setPrevia(p); setDados(p.dados)
        if (p.contrato) setGerado(p.contrato)
      } catch (e) { setErro(e.message) }
    })()
  }, []) // eslint-disable-line

  const faltando = new Set((previa?.faltantes || []).map((f) => f.campo))
  const upd = (campo) => (e) => {
    const v = e.target.value
    setDados((d) => ({ ...d, [campo]: ['itens', 'pagamento'].includes(campo)
      ? v.split('\n') : v }))
  }
  async function salvar() {
    setSalvando(true); setErro('')
    try {
      const r = await api(`precificacao/orcamentos/${previa.proposta.id}/contrato`,
        { method: 'POST', body: dados })
      setGerado(r)
      setToast(r.drive?.estado === 'ENVIADO'
        ? `Contrato ${r.numero} gerado e enviado à pasta da oportunidade no Drive.`
        : `Contrato ${r.numero} gerado e guardado ligado à proposta.`)
      const p = await api(`precificacao/orcamentos/${previa.proposta.id}/contrato`)
      setPrevia(p)
    } catch (e) { setErro(e.message) } finally { setSalvando(false) }
  }

  const drive = gerado?.drive
  const [reenviando, setReenviando] = useState(false)
  async function reenviarDrive() {
    setReenviando(true); setErro('')
    try {
      const r = await api(`precificacao/orcamentos/${previa.proposta.id}/contrato/reenviar-drive`,
        { method: 'POST', body: {} })
      setGerado((g) => ({ ...g, drive: r.drive }))
      setToast(r.drive?.estado === 'ENVIADO'
        ? 'Contrato enviado à pasta da oportunidade no Drive.'
        : 'O Drive recusou de novo; o contrato segue salvo aqui.')
    } catch (e) { setErro(e.message) } finally { setReenviando(false) }
  }

  return (
    <Modal title={`Gerar contrato · ${oportunidade.cliente_nome}`} onClose={onClose} wide
      footer={<>
        <button className="btn" onClick={onClose}>Fechar</button>
        {gerado && <>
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
          do cadastro do cliente e da empresa. O que estiver destacado falta no cadastro:
          complete aqui antes de gerar. O texto das cláusulas é o do modelo enviado.
          {gerado ? ` Contrato já gerado: ${gerado.numero} (regerar mantém o número).` : ''}
        </div>
        {gerado && drive && (
          <div className={drive.estado === 'ENVIADO' ? 'note info' : 'err'}
            style={{ marginBottom: 10 }}>
            {drive.estado === 'ENVIADO' ? <>
              📁 No Google Drive, na pasta da oportunidade:{' '}
              {drive.pdfUrl && <a href={drive.pdfUrl} target="_blank" rel="noopener noreferrer">PDF do contrato</a>}
              {drive.docxUrl && <>{' · '}<a href={drive.docxUrl} target="_blank" rel="noopener noreferrer">DOCX editável</a></>}
              {drive.pastaUrl && <>{' · '}<a href={drive.pastaUrl} target="_blank" rel="noopener noreferrer">abrir pasta</a></>}
            </> : <>
              ⚠️ O contrato está salvo aqui, mas ainda não foi para o Drive
              {drive.erro ? `: ${drive.erro}` : '.'}{' '}
              <button className="btn" disabled={reenviando} onClick={reenviarDrive}>
                {reenviando ? 'Enviando…' : 'Enviar ao Drive'}</button>
            </>}
          </div>
        )}
        <div className="fields" style={{ gridTemplateColumns: '1fr 1fr' }}>
          {previa.campos.map(({ campo, rotulo }) => (
            <Field key={campo} label={rotulo + (faltando.has(campo) ? ' *' : '')}>
              {['itens', 'pagamento'].includes(campo)
                ? <textarea rows={4} value={(dados[campo] || []).join('\n')} onChange={upd(campo)}
                    style={faltando.has(campo) ? { borderColor: 'var(--bad, #c0392b)' } : undefined} />
                : <input type={campo === 'data' ? 'date' : 'text'} value={dados[campo] ?? ''}
                    onChange={upd(campo)}
                    style={faltando.has(campo) ? { borderColor: 'var(--bad, #c0392b)' } : undefined} />}
            </Field>
          ))}
        </div>
      </>}
    </Modal>
  )
}
