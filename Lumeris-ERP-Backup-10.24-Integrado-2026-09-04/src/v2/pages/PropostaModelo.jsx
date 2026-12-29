// Proposta LMN (manutenção) e LSS (seguro) na etapa 3 do CRM (28/12/2026,
// pedido do Rayan): preenche os dados das planilhas MN/LSS, salva ligada à
// oportunidade e gera o arquivo para impressão igual à LE. Os totais da tela
// são prévia; o servidor recalcula pelas mesmas fórmulas ao salvar.
import { useEffect, useState } from 'react'
import { api, brl, download, mensagemDrive } from '../lib'
import { Field, useToast } from '../components/ui'

const n = (s) => (s === '' || s == null ? 0 : Number(String(s).replace(',', '.')) || 0)
const linhaVazia = () => ({ descricao: '', quantidade: '1', valor: '' })

function Itens({ titulo, itens, setItens, max }) {
  const upd = (i, k) => (e) => setItens(itens.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))
  return (
    <div style={{ marginBottom: 12 }}>
      <h4 style={{ margin: '8px 0' }}>{titulo}</h4>
      {itens.map((it, i) => (
        <div key={i} className="fields" style={{ gridTemplateColumns: '3fr 0.7fr 1fr auto', marginBottom: 6 }}>
          <Field label={i === 0 ? 'Descrição' : ''}><input value={it.descricao} onChange={upd(i, 'descricao')} placeholder="Ex.: Substituição de módulo fotovoltaico" /></Field>
          <Field label={i === 0 ? 'Qtd' : ''}><input type="number" min="0" step="0.01" value={it.quantidade} onChange={upd(i, 'quantidade')} /></Field>
          <Field label={i === 0 ? 'Valor unit. (R$)' : ''}><input type="number" min="0" step="0.01" value={it.valor} onChange={upd(i, 'valor')} /></Field>
          <div style={{ alignSelf: 'end', paddingBottom: 6 }}>
            <span className="muted" style={{ marginRight: 8 }}>{brl(n(it.quantidade) * n(it.valor))}</span>
            {itens.length > 1 && <button type="button" className="link" onClick={() => setItens(itens.filter((_, j) => j !== i))}>remover</button>}
          </div>
        </div>
      ))}
      {itens.length < max && <button type="button" className="btn sm" onClick={() => setItens([...itens, linhaVazia()])}>+ Adicionar item</button>}
    </div>
  )
}

export default function PropostaModelo({ oportunidade, modelo, aoSalvar, aoSujar }) {
  const [toast, setToast] = useToast()
  const [salvas, setSalvas] = useState([])
  const [editId, setEditId] = useState(null)
  const [sujo, setSujo] = useState(false)
  useEffect(() => { aoSujar?.(sujo); return () => aoSujar?.(false) }, [sujo]) // eslint-disable-line
  const [rascunho, setRascunho] = useState(false), [salvoEm, setSalvoEm] = useState(''), [salvandoRascunho, setSalvandoRascunho] = useState(false)
  const [empresa, setEmpresa] = useState(oportunidade.empresa || 'LUMERIS')
  const [validade, setValidade] = useState('5')
  const [servicos, setServicos] = useState([linhaVazia()])
  const [materiais, setMateriais] = useState([linhaVazia()])
  const [km, setKm] = useState(''), [pedQtd, setPedQtd] = useState(''), [pedValor, setPedValor] = useState('')
  const [desconto, setDesconto] = useState(''), [obs, setObs] = useState('')
  const [p1, setP1] = useState(''), [p2, setP2] = useState(''), [p3, setP3] = useState(''), [anos, setAnos] = useState('1')

  // a empresa é a do botão da oportunidade
  const empOp = oportunidade.empresa || 'LUMERIS'
  useEffect(() => { if (empresa !== empOp) { setEmpresa(empOp); setSujo(true) } }, [empOp, empresa]) // eslint-disable-line

  const carregar = () => api(`crm/oportunidades/${oportunidade.id}/simulacoes`)
    .then((rows) => { const minhas = rows.filter((r) => (r.modelo || 'LE') === modelo); setSalvas(minhas); return minhas }).catch(() => { setSalvas([]); return [] })
  // retoma o rascunho só se ele for o registro mais recente do modelo: rascunho
  // antigo não pode esconder a proposta já salva (e travar o PDF dela)
  useEffect(() => { carregar().then((minhas) => { const ult = [...minhas].sort((a, b) => String(b.atualizado_em || '').localeCompare(String(a.atualizado_em || '')) || b.id - a.id)[0]; if (ult && ult.status === 'RASCUNHO') abrir(ult.id) }) }, []) // eslint-disable-line
  const tocou = (fn) => (v) => { fn(v); setSujo(true) }

  const somaItens = (itens) => itens.reduce((s, it) => s + n(it.quantidade) * n(it.valor), 0)
  const deslocamento = n(km) * 0.98 + n(pedQtd) * n(pedValor)
  const totalLmn = Math.max(0, somaItens(servicos) + somaItens(materiais) + deslocamento - n(desconto))
  const totalLss = anos === '1' ? n(p1) : anos === '2' ? n(p2) : n(p3)

  async function abrir(id) {
    try {
      const o = await api(`precificacao/orcamentos/${id}`)
      const d = o.entrada?.dados || {}
      setEditId(id); setEmpresa(o.empresa || 'LUMERIS'); setValidade(String(o.entrada?.validade_dias || 5))
      if (modelo === 'LMN') {
        const conv = (rows) => (rows?.length ? rows.map((r) => ({ descricao: r.description, quantidade: String(r.quantity), valor: String(r.value) })) : [linhaVazia()])
        setServicos(conv(d.services)); setMateriais(conv(d.materials))
        setKm(d.distanceKm ? String(d.distanceKm) : ''); setPedQtd(d.tollQuantity ? String(d.tollQuantity) : '')
        setPedValor(d.tollValue ? String(d.tollValue) : ''); setDesconto(d.discount ? String(d.discount) : '')
      } else {
        setP1(String(d.price1Year || '')); setP2(String(d.price2Years || '')); setP3(String(d.price3Years || ''))
        setAnos(String(d.anos || 1))
      }
      setObs(d.notes || ''); setSujo(false); setRascunho(o.status === 'RASCUNHO'); setSalvoEm((o.atualizado_em || '').slice(11, 16))
    } catch (e) { setToast(e.message) }
  }

  const montarDados = () => modelo === 'LMN'
      ? { services: servicos.filter((i) => i.descricao.trim()).map((i) => ({ description: i.descricao.trim(), quantity: n(i.quantidade), value: n(i.valor) })),
          materials: materiais.filter((i) => i.descricao.trim()).map((i) => ({ description: i.descricao.trim(), quantity: n(i.quantidade), value: n(i.valor) })),
          distanceKm: n(km), tollQuantity: n(pedQtd), tollValue: n(pedValor), discount: n(desconto), notes: obs }
      : { price1Year: n(p1), price2Years: n(p2), price3Years: n(p3), anos: Number(anos), notes: obs }
  async function salvarRascunho() {
    setSalvandoRascunho(true)
    try {
      const x = await api(editId ? `precificacao/orcamentos/${editId}` : 'precificacao/orcamentos', {
        method: editId ? 'PUT' : 'POST',
        body: { rascunho: true, oportunidade_id: oportunidade.id,
          entrada: { cliente: oportunidade.cliente_nome, empresa, modelo, validade_dias: n(validade) || 5, dados: montarDados() } },
      })
      setEditId(x.id); setRascunho(true); setSujo(false)
      setSalvoEm((x.atualizado_em || '').slice(11, 16) || new Date().toTimeString().slice(0, 5))
      await carregar(); setToast('Rascunho salvo. Pode fechar e retomar depois, do ponto onde parou.')
    } catch (e) { setToast('Não consegui salvar o rascunho: ' + e.message) } finally { setSalvandoRascunho(false) }
  }
  async function salvar() {
    const dados = montarDados()
    try {
      const x = await api(editId ? `precificacao/orcamentos/${editId}` : 'precificacao/orcamentos', {
        method: editId ? 'PUT' : 'POST',
        body: { oportunidade_id: oportunidade.id, status: 'ABERTO',
          entrada: { cliente: oportunidade.cliente_nome, empresa, modelo, validade_dias: n(validade) || 5, dados } },
      })
      setEditId(x.id); setSujo(false); setRascunho(false); setSalvoEm(new Date().toTimeString().slice(0, 5)); await carregar(); aoSalvar?.()
      const avisoDrive = mensagemDrive(x.drive)
      setToast(`Proposta ${modelo} salva. Já dá para gerar o arquivo para impressão.` + (avisoDrive ? ' ' + avisoDrive : ''))
    } catch (e) { setToast(e.message) }
  }

  function imprimir() {
    if (!editId || rascunho) { setToast('Isto ainda é um rascunho: complete e salve a proposta antes de gerar o arquivo para impressão.'); return }
    if (sujo) { setToast('Salve as alterações antes de imprimir: o PDF sai igual ao que está gravado.'); return }
    setToast('Gerando o PDF e enviando ao Google Drive…')
    download(`precificacao/orcamentos/${editId}/pdf?modelo=${modelo}`)
      .then((r) => setToast(r.drive ? mensagemDrive(r.drive) : 'PDF baixado.'))
      .catch((e) => setToast('Não consegui gerar o PDF: ' + e.message))
  }

  return (
    <div>
      {toast}
      <h2 className="op-h">Proposta {modelo} {modelo === 'LMN' ? '(manutenção)' : '(seguro)'}{rascunho ? ' · rascunho' : ''}</h2>
      <div className="sub">Preencha os dados da planilha {modelo === 'LMN' ? 'MN' : 'LSS'}, salve e gere o arquivo para impressão, igual à LE. A proposta fica ligada a esta oportunidade.</div>
      {salvas.length > 0 && (
        <div style={{ margin: '10px 0' }}>
          <span className="muted" style={{ marginRight: 8 }}>Propostas {modelo} salvas:</span>
          {salvas.map((s) => (
            <button key={s.id} type="button" className="btn sm" style={{ marginRight: 6 }} onClick={() => abrir(s.id)}>
              #{s.id} · {s.status === 'RASCUNHO' ? 'rascunho' : brl(s.preco)}{s.numero_proposta ? ` · ${s.numero_proposta}` : ''}
            </button>
          ))}
          <button type="button" className="link" onClick={() => { setEditId(null); setSujo(false) }}>+ nova</button>
        </div>
      )}
      <div className="fields" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <Field label="Empresa"><select value={empresa} disabled title="Troque no botão Empresa, no alto da oportunidade" onChange={(e) => { setEmpresa(e.target.value); setSujo(true) }}>
          <option>ILUMINAR</option><option>LUMERIS</option></select></Field>
        <Field label="Validade (dias)"><input type="number" min="1" max="90" value={validade} onChange={(e) => { setValidade(e.target.value); setSujo(true) }} /></Field>
      </div>
      {modelo === 'LMN' ? (
        <>
          <Itens titulo="Descritivo do orçamento de serviço" itens={servicos} setItens={tocou(setServicos)} max={6} />
          <Itens titulo="Descritivo do material utilizado" itens={materiais} setItens={tocou(setMateriais)} max={7} />
          <h4 style={{ margin: '8px 0' }}>Deslocamento</h4>
          <div className="fields" style={{ gridTemplateColumns: '1fr 1fr 1fr 1fr' }}>
            <Field label="Distância (km × R$ 0,98)"><input type="number" min="0" step="0.01" value={km} onChange={(e) => { setKm(e.target.value); setSujo(true) }} /></Field>
            <Field label="Pedágios (qtd)"><input type="number" min="0" step="1" value={pedQtd} onChange={(e) => { setPedQtd(e.target.value); setSujo(true) }} /></Field>
            <Field label="Valor do pedágio (R$)"><input type="number" min="0" step="0.01" value={pedValor} onChange={(e) => { setPedValor(e.target.value); setSujo(true) }} /></Field>
            <Field label="Desconto (R$)"><input type="number" min="0" step="0.01" value={desconto} onChange={(e) => { setDesconto(e.target.value); setSujo(true) }} /></Field>
          </div>
          <div className="muted" style={{ margin: '6px 0' }}>
            Serviços {brl(somaItens(servicos))} + materiais {brl(somaItens(materiais))} + deslocamento {brl(deslocamento)}
            {n(desconto) > 0 ? ` − desconto ${brl(n(desconto))}` : ''} = <b>Total {brl(totalLmn)}</b>
            {' '}· pagamento: metade no aceite e metade após finalizar.
          </div>
        </>
      ) : (
        <>
          <h4 style={{ margin: '8px 0' }}>Planos de cobertura</h4>
          <div className="fields" style={{ gridTemplateColumns: '1fr 1fr 1fr 1fr' }}>
            <Field label="Preço 1 ano (R$)"><input type="number" min="0" step="0.01" value={p1} onChange={(e) => { setP1(e.target.value); setSujo(true) }} /></Field>
            <Field label="Preço 2 anos (R$)"><input type="number" min="0" step="0.01" value={p2} onChange={(e) => { setP2(e.target.value); setSujo(true) }} /></Field>
            <Field label="Preço 3 anos (R$)"><input type="number" min="0" step="0.01" value={p3} onChange={(e) => { setP3(e.target.value); setSujo(true) }} /></Field>
            <Field label="Plano escolhido"><select value={anos} onChange={(e) => { setAnos(e.target.value); setSujo(true) }}>
              <option value="1">1 ano</option><option value="2">2 anos</option><option value="3">3 anos</option></select></Field>
          </div>
          <div className="muted" style={{ margin: '6px 0' }}>Valor da proposta (plano de {anos} ano{anos === '1' ? '' : 's'}): <b>{brl(totalLss)}</b></div>
        </>
      )}
      <Field label="Observações"><input value={obs} onChange={(e) => { setObs(e.target.value); setSujo(true) }} placeholder="Vai no campo OBS da proposta" /></Field>
      <div className="toolbar" style={{ marginTop: 12, gap: 8 }}>
        {(!editId || rascunho) && <button type="button" className="btn" onClick={salvarRascunho} disabled={salvandoRascunho} title="Guarda o que já foi preenchido para retomar depois, sem gerar PDF nem número">{salvandoRascunho ? 'Salvando…' : 'Salvar rascunho'}</button>}
        {salvoEm && !sujo && <span className="muted" style={{ fontSize: 12 }}>Salvo às {salvoEm}</span>}
        {sujo && <span className="muted" style={{ fontSize: 12 }}>Alterações não salvas</span>}
        <button type="button" className="btn pri" onClick={salvar}>{editId && !rascunho ? 'Salvar alterações' : `Salvar proposta ${modelo}`}</button>
        <button type="button" className="btn" onClick={imprimir}>🖨️ Gerar arquivo para impressão (PDF {modelo})</button>
      </div>
    </div>
  )
}
