// Entrega técnica do projeto (17/11/2026; no bloco Estoque desde 19/11/2026): o responsável preenche aqui (seções
// prontas + fotos) e o sistema junta resumo, materiais (só item e quantidade), notas fiscais, calendário de manutenção e
// contatos com QR do WhatsApp. Um botão só: "Gerar entrega técnica" — salva, monta o PDF, grava na pasta do projeto no
// Drive (escolhida uma vez por projeto) e baixa. Segurança: backend/lumeris/entrega_tecnica.py.
import { useEffect, useRef, useState } from 'react'
import { api, baixarPost, download, mensagemDrive } from '../lib'
import { Field, Modal, Tabs } from './ui'

const HSP = 4.7, PR = 0.8
const num = (v) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0 }
const br = (v, c = 2) => num(v).toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c })

// foto -> JPEG leve com a rotação certa (o navegador aplica a orientação da câmera ao decodificar)
async function paraJpeg(blob, max = 1800, q = 0.85) {
  let bmp
  try { bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }) } catch {
    const url = URL.createObjectURL(blob)
    bmp = await new Promise((ok, erro) => { const i = new Image(); i.onload = () => ok(i); i.onerror = erro; i.src = url })
  }
  const esc = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const cv = document.createElement('canvas')
  cv.width = Math.round(bmp.width * esc); cv.height = Math.round(bmp.height * esc)
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(bmp, 0, 0, cv.width, cv.height)
  return cv.toDataURL('image/jpeg', q).split(',')[1]
}

async function pdfEmJpegs(blob) {
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise
  const out = []
  for (let p = 1; p <= Math.min(pdf.numPages, 6); p++) {
    const pg = await pdf.getPage(p)
    const vp = pg.getViewport({ scale: 2 })
    const cv = document.createElement('canvas')
    cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height)
    await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp, canvas: cv, intent: 'print' }).promise
    out.push(cv.toDataURL('image/jpeg', 0.88).split(',')[1])
  }
  return out
}

export default function EntregaTecnica({ tab, id, onClose }) {
  const [t, setT] = useState(null), [d, setD] = useState(null), [ct, setCt] = useState(null)
  const [aba, setAba] = useState('sistema'), [erro, setErro] = useState(''), [ocupado, setOcupado] = useState('')
  const [escolher, setEscolher] = useState(null)        // {tipo:'foto'|'pdf'|'planilha', secao?}
  const [pastas, setPastas] = useState(null)            // escolha da pasta do projeto no Drive: {busca, lista}
  const [desfazer, setDesfazer] = useState(null)        // motivo para desfazer a entrega gerada (2/12/2026)
  const [aviso, setAviso] = useState('')
  const base = `entrega/${tab}/${id}`
  const pronto = useRef(false)
  // 29/12/2026: abrir a pendência só para olhar não pode criar o registro
  // (virava "em preenchimento"): o primeiro disparo do salva-sozinho, com os
  // dados como vieram do servidor, é ignorado; só mudança de verdade salva.
  const recemCarregado = useRef(true)
  // hora em que a tela abriu: foto que chegar do app de campo depois disso o servidor mantém ao salvar (2/12/2026)
  const carregadoEm = useRef(null)

  useEffect(() => { api(base).then((r) => { setT(r); setD(r.dados); setCt(r.contato); carregadoEm.current = r.carregado_em; pronto.current = true }).catch((e) => setErro(e.message)) }, [base])
  // salva sozinho (1,2 s depois da última mudança)
  useEffect(() => {
    if (!pronto.current || !d) return
    if (recemCarregado.current) { recemCarregado.current = false; return }
    const h = setTimeout(() => api(base, { method: 'PUT', body: { dados: d, carregado_em: carregadoEm.current } }).catch((e) => setErro(e.message)), 1200)
    return () => clearTimeout(h)
  }, [d, base])

  if (erro && !t) return <Modal title="Entrega técnica" onClose={onClose}><div className="err">{erro}</div></Modal>
  if (!t || !d) return <Modal title="Entrega técnica" onClose={onClose}><div className="muted">Carregando…</div></Modal>

  const p = t.projeto, r = d.resumo || {}
  const kwp = num(r.placas) * num(r.potencia_modulo) / 1000
  const ger = num(r.geracao_mensal) || Math.round(kwp * HSP * 30 * PR)
  const setR = (k, v) => setD({ ...d, resumo: { ...r, [k]: v } })
  const setSec = (i, s) => setD({ ...d, secoes: d.secoes.map((x, j) => (j === i ? s : x)) })
  const urlPasta = (c) => `/api/${base}/pasta?caminho=${encodeURIComponent(c)}`

  async function enviarFotos(i, blobs) {
    setOcupado('Preparando as fotos…')
    try {
      const novas = [], msgs = []
      for (const b of blobs) { const r = await api(`${base}/foto`, { method: 'POST', body: { base64: await paraJpeg(b) } }); novas.push({ arquivo: r.arquivo, legenda: '' }); if (r.drive) msgs.push(mensagemDrive(r.drive)) }
      if (msgs.length) setAviso(msgs.join(' '))
      setD((x) => ({ ...x, secoes: x.secoes.map((s, j) => (j === i ? { ...s, fotos: [...(s.fotos || []), ...novas] } : s)) }))
    } catch (e) { setErro(e.message) }
    setOcupado('')
  }
  async function daPasta(caminho) {
    const alvo = escolher; setEscolher(null)
    const blob = await (await fetch(urlPasta(caminho))).blob()
    if (alvo.tipo === 'foto') return enviarFotos(alvo.secao, [blob])
    if (alvo.tipo === 'assinatura') return assinatura(blob)
    if (alvo.tipo === 'pdf') return anexarNf(blob, caminho.split(/[\\/]/).pop().replace(/\.pdf$/i, ''))
    if (alvo.tipo === 'planilha') {
      setOcupado('Lendo a planilha…')
      try {
        const pl = await api(`${base}/planilha`, { method: 'POST', body: { caminho } })
        setD((x) => ({ ...x, resumo: { ...x.resumo, ...Object.fromEntries(Object.entries(pl.resumo).filter(([, v]) => v)) }, materiais_extra: pl.itens }))
      } catch (e) { setErro(e.message) }
      setOcupado('')
    }
  }
  async function anexarNf(blob, titulo) {
    setOcupado('Convertendo as páginas da nota…')
    try {
      const pags = [], msgs = []
      // PDF original da nota vai para 06- Notas e outros (sem emitir nada)
      try {
        const b64pdf = await new Promise((ok, falha) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = falha; r.readAsDataURL(blob) })
        const rn = await api(`${base}/nota`, { method: 'POST', body: { base64: b64pdf, titulo } })
        if (rn && rn.drive) msgs.push(mensagemDrive(rn.drive))
      } catch (e) { msgs.push('Nota: ' + e.message) }
      for (const b64 of await pdfEmJpegs(blob)) { const r = await api(`${base}/foto`, { method: 'POST', body: { base64: b64, destino: 'nota' } }); pags.push(r.arquivo); if (r.drive) msgs.push(mensagemDrive(r.drive)) }
      if (msgs.length) setAviso(msgs.join(' '))
      setD((x) => ({ ...x, nfs_anexas: [...(x.nfs_anexas || []), { titulo, paginas: pags }] }))
    } catch (e) { setErro('Não consegui ler o PDF da nota: ' + e.message) }
    setOcupado('')
  }
  async function assinatura(blob) {
    try { setD((x) => ({ ...x, assinatura: '' })); const a = (await api(`${base}/foto`, { method: 'POST', body: { base64: await paraJpeg(blob, 900, 0.92) } })).arquivo; setD((x) => ({ ...x, assinatura: a })) } catch (e) { setErro(e.message) }
  }
  async function gerar() {
    setOcupado('Montando a entrega técnica…'); setErro('')
    try {
      const salvo = await api(base, { method: 'PUT', body: { dados: d, carregado_em: carregadoEm.current } })
      setD(salvo.dados); carregadoEm.current = salvo.carregado_em      // já com as fotos do campo que chegaram enquanto a tela estava aberta
      if (ct && t.pode_contato) await api(`entrega/contato/${p.empresa}`, { method: 'PUT', body: ct })
      await baixarPost(`${base}/pdf`)
      setT(await api(base))
    } catch (e) { setErro(e.message) }
    setOcupado('')
  }
  async function confirmarDesfazer() {
    setErro('')
    try {
      const x = await api(`${base}/reabrir`, { method: 'POST', body: { motivo: desfazer } })
      setT(x); setD(x.dados); carregadoEm.current = x.carregado_em; setDesfazer(null)
      setAviso(x.nao_apagados?.length ? `Entrega desfeita, mas não consegui apagar do Drive: `+x.nao_apagados.join(', ')+`. Apague esses arquivos à mão na pasta do projeto.`
        : 'Entrega desfeita. O PDF e o PPT antigos foram apagados e o projeto voltou ao app de campo. Corrija e gere de novo.')
    } catch (e) { setErro(e.message) }
  }
  async function verPastas(busca = '') {
    try { setPastas({ busca, lista: await api(`${base}/pastas${busca ? `?busca=${encodeURIComponent(busca)}` : ''}`) }) } catch (e) { setErro(e.message) }
  }
  async function escolherPasta(pasta) {
    try { const x = await api(`${base}/pasta`, { method: 'PUT', body: { pasta } }); setT(x); setPastas(null) } catch (e) { setErro(e.message) }
  }
  const arquivo = (inp, fn) => <input type="file" ref={inp} hidden multiple accept="image/*" onChange={(e) => { fn([...e.target.files]); e.target.value = '' }} />

  return (
    <Modal wide title={`Entrega técnica · ${p.codigo} – ${p.cliente}`} onClose={onClose}
      footer={<>
        <span className="muted" style={{ marginRight: 'auto', fontSize: 12 }}>
          {t.pasta ? <>Pasta do projeto: <b>{t.pasta}</b> <button className="link" onClick={() => verPastas()}>trocar</button></>
            : t.drive_local ? <><button className="btn sm" onClick={() => verPastas()}>Escolher a pasta do projeto no Drive</button> (ou a entrega vai para 05- Entrega técnica na pasta do cliente/projeto)</> : t.drive ? 'Google Drive ligado: a entrega vai para 05- Entrega técnica na pasta do cliente/projeto.' : 'Google Drive não configurado no servidor: o PDF fica só no sistema.'}
          {t.gerado_em && <> · última versão {t.gerado_em.slice(8, 10)}/{t.gerado_em.slice(5, 7)} {t.gerado_em.slice(11, 16)}</>}
          {t.gerado_em && t.pode_contato && <> · <button className="link" onClick={() => setDesfazer('')}>desfazer entrega</button></>}
          {t.tem_pdf && <> · <button className="link" onClick={() => download(`${base}/pdf`)}>baixar a última</button></>}
          {t.tem_ppt && <> · <button className="link" title="Mesmo relatório em PowerPoint, para ajustes. Um novo Gerar refaz os dois a partir do sistema." onClick={() => download(`${base}/ppt`)}>baixar PPT</button></>}</span>
        <button className="btn" onClick={onClose}>Fechar</button>
        <button className="btn gold" disabled={!!ocupado} onClick={gerar}>{ocupado || 'Gerar entrega técnica (PDF e PPT)'}</button></>}>
      {erro && <div className="err" style={{ marginBottom: 8 }}>{erro}</div>}
      {ocupado && <div className="note info">{ocupado}</div>}
      {aviso && <div className="note" style={{ marginBottom: 8 }}>{aviso}</div>}
      {t.baixa && !t.gerado_em && <div className="note" style={{ marginBottom: 8 }}>
        <b>Já entregue (baixa manual)</b> em {t.baixa.data ? `${t.baixa.data.slice(8, 10)}/${t.baixa.data.slice(5, 7)}/${t.baixa.data.slice(0, 4)}` : '—'}
        {t.baixa.responsavel ? <>, responsável: {t.baixa.responsavel}</> : null}. Gerar aqui cria o documento de verdade e substitui a baixa.</div>}
      {t.campo && (t.campo.fotos > 0 || t.campo.videos?.length > 0 || t.campo.aviso) && <div className="note" style={{ marginBottom: 8 }}>
        <b>App de campo:</b> {t.campo.fotos} foto(s) já colocadas nas seções{t.campo.videos?.length ? ` · ${t.campo.videos.length} vídeo(s) ${t.campo.videos.some((v) => v.destino === 'local') ? 'guardados no sistema: escolha a pasta do projeto no Drive e eles vão para lá, em “Vídeos da entrega técnica”' : 'na pasta do projeto, em “Vídeos da entrega técnica”'}` : ''}.
        {t.campo.aviso && <> Equipe avisou que concluiu em {t.campo.aviso.em?.slice(8, 10)}/{t.campo.aviso.em?.slice(5, 7)} ({t.campo.aviso.pessoa}){t.campo.aviso.obs ? `: “${t.campo.aviso.obs}”` : ''}.</>}
        {d?.aceite && !d.aceite.ausente && <> Aceite assinado por {d.aceite.cliente_nome} em {d.aceite.em?.slice(8, 10)}/{d.aceite.em?.slice(5, 7)}; sai na página “Aceite do cliente” do PDF.</>}
        {d?.aceite?.ausente && <div className="warn-t" style={{ marginTop: 6, fontWeight: 700 }}>Cliente ausente na entrega. Motivo: {d.aceite.motivo}. O PDF sai só com a assinatura de {d.aceite.tecnico_nome || 'quem entregou'}.</div>}
      </div>}
      <Tabs tabs={[['sistema', 'Sistema'], ['secoes', 'Seções e fotos'], ['materiais', 'Materiais'], ['garantias', 'Garantias'], ['nfs', 'Notas fiscais'], ['fim', 'Conclusão e contato']]} value={aba} onChange={setAba} />

      {aba === 'garantias' && <div className="card">
        <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>Prazos sugeridos: confira com a ficha de cada fabricante. Números de série dos módulos e do inversor (vários separados por vírgula).</div>
        {(d.garantias || []).map((g, k) => <div key={k} className="row" style={{ gap: 6, marginBottom: 4 }}>
          <input style={{ flex: 2 }} value={g.item} placeholder="Equipamento" onChange={(e) => setD({ ...d, garantias: d.garantias.map((x, j) => (j === k ? { ...x, item: e.target.value } : x)) })} aria-label="Equipamento" />
          <input style={{ width: 110 }} value={g.prazo} placeholder="Prazo" onChange={(e) => setD({ ...d, garantias: d.garantias.map((x, j) => (j === k ? { ...x, prazo: e.target.value } : x)) })} aria-label="Prazo da garantia" />
          <input style={{ flex: 3 }} value={g.serie} placeholder="Nº de série" onChange={(e) => setD({ ...d, garantias: d.garantias.map((x, j) => (j === k ? { ...x, serie: e.target.value } : x)) })} aria-label="Número de série" />
          <button className="btn sm" onClick={() => setD({ ...d, garantias: d.garantias.filter((_, j) => j !== k) })} aria-label="Tirar">✕</button></div>)}
        <button className="btn sm" onClick={() => setD({ ...d, garantias: [...(d.garantias || []), { item: '', prazo: '', serie: '' }] })}>+ Equipamento</button>
      </div>}

      {aba === 'sistema' && <div className="card">
        <div className="fields">
          <Field label="Quantidade de módulos"><input type="number" value={r.placas ?? ''} onChange={(e) => setR('placas', e.target.value)} /></Field>
          <Field label="Potência de cada módulo (W)"><input type="number" value={r.potencia_modulo ?? ''} onChange={(e) => setR('potencia_modulo', e.target.value)} /></Field>
          <Field label="Modelo dos módulos"><input value={r.modulo || ''} onChange={(e) => setR('modulo', e.target.value)} placeholder="ex.: Astroenergy bifacial 615 W" /></Field>
          <Field label="Inversor"><input value={r.inversor || ''} onChange={(e) => setR('inversor', e.target.value)} placeholder="ex.: 3 microinversores Hyxipower 2 kW" /></Field>
          <Field label="Geração estimada (kWh/mês)"><input type="number" value={r.geracao_mensal ?? ''} placeholder={ger ? String(ger) : ''} onChange={(e) => setR('geracao_mensal', e.target.value)} /></Field>
          <Field label="Tarifa da energia (R$/kWh)"><input type="number" step="0.01" value={r.tarifa ?? ''} onChange={(e) => setR('tarifa', e.target.value)} /></Field>
        </div>
        <div className="ent-num">
          <div><b>{kwp ? br(kwp) : '—'}</b><span>kWp</span></div><div><b>{ger || '—'}</b><span>kWh/mês (estimado)</span></div>
          <div><b>{ger && num(r.tarifa) ? 'R$ ' + br(ger * num(r.tarifa), 0) : '—'}</b><span>economia/mês (estimada)</span></div>
        </div>
        {t.arquivos.planilhas.length > 0 && <button className="btn sm" onClick={() => setEscolher({ tipo: 'planilha' })}>Preencher pela planilha de materiais da pasta</button>}
        <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Geração em branco = estimativa automática ({HSP} kWh/kWp por dia, rendimento {PR * 100}%).</div>
      </div>}

      {aba === 'secoes' && <>{d.secoes.map((s, i) => <SecaoEd key={i} s={s} i={i} setSec={setSec} base={base} temPasta={t.arquivos.fotos.length > 0}
        enviar={(blobs) => enviarFotos(i, blobs)} daPasta={() => setEscolher({ tipo: 'foto', secao: i })}
        remover={() => setD({ ...d, secoes: d.secoes.filter((_, j) => j !== i) })}
        mover={(k) => { const xs = [...d.secoes]; const [x] = xs.splice(i, 1); xs.splice(Math.max(0, Math.min(xs.length, i + k)), 0, x); setD({ ...d, secoes: xs }) }} />)}
        <button className="btn" onClick={() => setD({ ...d, secoes: [...d.secoes, { chave: 'livre', titulo: 'Nova seção', texto: '', fotos: [], extra: {} }] })}>+ Nova seção</button></>}

      {aba === 'materiais' && <div className="card">
        <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>No documento aparecem só o item e a quantidade — nunca preço ou custo.</div>
        {t.materiais_estoque.length > 0 && <><h3>Saídas do estoque para este projeto</h3>
          {t.materiais_estoque.map((m) => { const oc = (d.materiais_ocultos || []).includes(String(m.item_id))
            return <label key={m.item_id} className="row" style={{ gap: 8 }}><input type="checkbox" checked={!oc} onChange={() => setD({ ...d, materiais_ocultos: oc ? d.materiais_ocultos.filter((x) => x !== String(m.item_id)) : [...(d.materiais_ocultos || []), String(m.item_id)] })} />{m.nome} <b>{br(m.qtd, m.qtd % 1 ? 2 : 0)}</b></label> })}</>}
        <h3 style={{ marginTop: 12 }}>Outros materiais</h3>
        {(d.materiais_extra || []).map((m, k) => <div key={k} className="row" style={{ gap: 6, marginBottom: 4 }}>
          <input style={{ flex: 3 }} value={m.nome} onChange={(e) => setD({ ...d, materiais_extra: d.materiais_extra.map((x, j) => (j === k ? { ...x, nome: e.target.value } : x)) })} />
          <input style={{ width: 80 }} type="number" value={m.qtd} onChange={(e) => setD({ ...d, materiais_extra: d.materiais_extra.map((x, j) => (j === k ? { ...x, qtd: e.target.value } : x)) })} />
          <input style={{ width: 70 }} value={m.un || ''} placeholder="un" onChange={(e) => setD({ ...d, materiais_extra: d.materiais_extra.map((x, j) => (j === k ? { ...x, un: e.target.value } : x)) })} />
          <button className="btn sm" onClick={() => setD({ ...d, materiais_extra: d.materiais_extra.filter((_, j) => j !== k) })}>✕</button></div>)}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn sm" onClick={() => setD({ ...d, materiais_extra: [...(d.materiais_extra || []), { nome: '', qtd: 1, un: 'Und' }] })}>+ Item</button>
          {t.arquivos.planilhas.length > 0 && <button className="btn sm" onClick={() => setEscolher({ tipo: 'planilha' })}>Importar planilha de materiais da pasta</button>}</div>
      </div>}

      {aba === 'nfs' && <div className="card">
        {t.notas.length > 0 ? <><h3>Notas do sistema (entram sozinhas)</h3>
          {t.notas.map((n) => { const oc = (d.nfs_ocultas || []).includes(String(n.id))
            return <label key={n.id} className="row" style={{ gap: 8 }}><input type="checkbox" checked={!oc} onChange={() => setD({ ...d, nfs_ocultas: oc ? d.nfs_ocultas.filter((x) => x !== String(n.id)) : [...(d.nfs_ocultas || []), String(n.id)] })} />{n.rotulo}{!n.tem_xml && <span className="muted"> (sem XML: anexe o PDF abaixo)</span>}</label> })}</>
          : <div className="muted">Nenhuma nota deste projeto emitida pelo sistema.</div>}
        <h3 style={{ marginTop: 12 }}>Notas anexadas (feitas no site)</h3>
        {(d.nfs_anexas || []).map((a, k) => <div key={k} className="row" style={{ gap: 6 }}>
          <input style={{ flex: 1 }} value={a.titulo} onChange={(e) => setD({ ...d, nfs_anexas: d.nfs_anexas.map((x, j) => (j === k ? { ...x, titulo: e.target.value } : x)) })} />
          <span className="muted">{a.paginas.length} pág.</span><button className="btn sm" onClick={() => setD({ ...d, nfs_anexas: d.nfs_anexas.filter((_, j) => j !== k) })}>✕</button></div>)}
        <div className="row" style={{ gap: 8, marginTop: 6 }}>
          {t.arquivos.pdfs.length > 0 && <button className="btn sm" onClick={() => setEscolher({ tipo: 'pdf' })}>Anexar PDF da pasta do projeto</button>}
          <label className="btn sm">Anexar PDF do computador<input type="file" hidden accept="application/pdf" onChange={(e) => { const f = e.target.files[0]; if (f) anexarNf(f, f.name.replace(/\.pdf$/i, '')); e.target.value = '' }} /></label></div>
      </div>}

      {aba === 'fim' && <div className="card">
        <Field label="Conclusão"><textarea rows={3} value={d.conclusao || ''} onChange={(e) => setD({ ...d, conclusao: e.target.value })} /></Field>
        <Field label="Recomendações (uma por linha)"><textarea rows={4} value={(d.recomendacoes || []).join('\n')} onChange={(e) => setD({ ...d, recomendacoes: e.target.value.split('\n') })} /></Field>
        <div className="fields">
          <Field label="Data da entrega"><input type="date" value={d.data || ''} onChange={(e) => setD({ ...d, data: e.target.value })} /></Field>
          <Field label="Engenheiro responsável"><input value={d.engenheiro || ''} onChange={(e) => setD({ ...d, engenheiro: e.target.value })} /></Field>
          <Field label="CREA (opcional)"><input value={d.crea || ''} onChange={(e) => setD({ ...d, crea: e.target.value })} /></Field>
          <Field label="Manutenção a cada (meses)"><input type="number" value={d.manutencao_meses ?? 6} onChange={(e) => setD({ ...d, manutencao_meses: e.target.value })} /></Field>
        </div>
        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <span>Assinatura:</span>{d.assinatura ? <img className="ent-assin" src={`/api/${base}/foto/${d.assinatura}`} alt="assinatura" /> : <span className="muted">sem assinatura</span>}
          <label className="btn sm">Enviar imagem<input type="file" hidden accept="image/*" onChange={(e) => { const f = e.target.files[0]; if (f) assinatura(f); e.target.value = '' }} /></label>
          {t.arquivos.fotos.length > 0 && <button className="btn sm" onClick={() => setEscolher({ tipo: 'assinatura' })}>Da pasta</button>}
          {d.assinatura && <button className="btn sm" onClick={() => setD({ ...d, assinatura: '' })}>Remover</button>}</div>
        {ct && <><h3 style={{ marginTop: 14 }}>Contato no documento ({p.empresa === 'LUMERIS' ? 'Lumeris' : 'Iluminar'}) — vale para todas as entregas</h3>
          {!t.pode_contato && <div className="muted" style={{ fontSize: 12 }}>O contato impresso para o cliente é definido pelo financeiro.</div>}
          <div className="fields">
            {[['whatsapp', 'WhatsApp de suporte (vira o QR Code)'], ['telefone', 'Telefone'], ['email', 'E-mail para o cliente'], ['site', 'Site'], ['instagram', 'Instagram']].map(([k, l]) =>
              <Field key={k} label={l}><input value={ct[k] || ''} disabled={!t.pode_contato} onChange={(e) => setCt({ ...ct, [k]: e.target.value })} /></Field>)}
          </div></>}
      </div>}

      {desfazer !== null && <Modal title="Desfazer a entrega técnica" onClose={() => setDesfazer(null)}
        footer={<><button className="btn" onClick={() => setDesfazer(null)}>Cancelar</button><button className="btn danger" disabled={desfazer.trim().length < 5} onClick={confirmarDesfazer}>Desfazer entrega</button></>}>
        <p>A entrega volta a ficar como não gerada. Textos, fotos e o aceite da cliente continuam aqui. O PDF e o PPT já gerados são apagados do sistema e da pasta do projeto no Drive, e o projeto volta a aparecer no app de campo.</p>
        <Field label="Motivo (fica registrado na trilha)"><textarea rows={3} style={{ font: 'inherit', width: '100%' }} value={desfazer} onChange={(e) => setDesfazer(e.target.value)} placeholder="Ex.: foto do inversor errada; corrigir o número de placas" autoFocus /></Field>
      </Modal>}
      {pastas && <Modal title="Pasta do projeto no Drive" onClose={() => setPastas(null)}>
        <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>Escolha a pasta deste projeto ({p.codigo} – {p.cliente}). O PDF da entrega é copiado para ela, e as fotos e a planilha de solicitação de materiais podem ser puxadas de lá.</div>
        {t.pode_contato && <div className="row" style={{ gap: 6, marginBottom: 8 }}><input placeholder="Procurar por cliente ou outro texto" defaultValue={pastas.busca} onKeyDown={(e) => e.key === 'Enter' && verPastas(e.target.value)} style={{ flex: 1 }} /><span className="muted" style={{ fontSize: 11.5 }}>Enter para procurar</span></div>}
        {pastas.lista.length ? pastas.lista.map((x) => <button key={x.pasta} className="btn" style={{ display: 'block', width: '100%', textAlign: 'left', marginBottom: 6 }} onClick={() => escolherPasta(x.pasta)}>
          <b>{x.nome}</b>{x.grupo && <span className="muted"> · {x.grupo}</span>}</button>)
          : <div className="muted">Nenhuma pasta com o código {p.codigo} no nome.{t.pode_contato ? ' Procure pelo nome do cliente.' : ' Peça ao financeiro para escolher a pasta.'}</div>}
      </Modal>}

      {escolher && <Modal wide title={escolher.tipo === 'pdf' ? 'Escolha o PDF da nota' : escolher.tipo === 'planilha' ? 'Escolha a planilha de materiais' : 'Escolha a foto da pasta do projeto'} onClose={() => setEscolher(null)}>
        {escolher.tipo === 'foto' || escolher.tipo === 'assinatura'
          ? <div className="ent-grade">{t.arquivos.fotos.map((f) => <button key={f} className="ent-mini" onClick={() => daPasta(f)} title={f}><img loading="lazy" src={urlPasta(f)} alt={f} /><span>{f.split(/[\\/]/).pop()}</span></button>)}</div>
          : <div>{(escolher.tipo === 'pdf' ? t.arquivos.pdfs : t.arquivos.planilhas).map((f) => <button key={f} className="btn" style={{ display: 'block', marginBottom: 6, textAlign: 'left' }} onClick={() => daPasta(f)}>{f}</button>)}</div>}
      </Modal>}
    </Modal>
  )
}

function SecaoEd({ s, i, setSec, base, enviar, daPasta, remover, mover, temPasta }) {
  const inp = useRef(null)
  const fotos = s.fotos || []
  const setF = (k, v) => setSec(i, { ...s, fotos: fotos.map((f, j) => (j === k ? { ...f, ...v } : f)) })
  return <div className={'card ent-sec' + (s.oculta ? ' oculta' : '')}>
    <div className="row" style={{ gap: 8 }}>
      <input className="ent-tit" value={s.titulo} onChange={(e) => setSec(i, { ...s, titulo: e.target.value })} />
      <label className="row" style={{ gap: 4, fontSize: 12.5 }}><input type="checkbox" checked={!s.oculta} onChange={(e) => setSec(i, { ...s, oculta: !e.target.checked })} />incluir</label>
      <span className="spacer" /><button className="btn sm" onClick={() => mover(-1)} title="Subir">↑</button><button className="btn sm" onClick={() => mover(1)} title="Descer">↓</button>
      <button className="btn sm" onClick={remover} title="Excluir seção">✕</button></div>
    <textarea rows={3} value={s.texto || ''} onChange={(e) => setSec(i, { ...s, texto: e.target.value })} />
    {s.chave === 'monitoramento' && <div className="fields">
      <Field label="Aplicativo"><input value={s.extra?.app || ''} onChange={(e) => setSec(i, { ...s, extra: { ...s.extra, app: e.target.value } })} placeholder="ex.: Hyxipower" /></Field>
      <Field label="Acesso"><input value={s.extra?.acesso || ''} onChange={(e) => setSec(i, { ...s, extra: { ...s.extra, acesso: e.target.value } })} placeholder="e-mail ou usuário do cliente" /></Field></div>}
    <div className="ent-fotos">
      {fotos.map((f, k) => <div key={f.arquivo} className="ent-foto">
        <img src={`/api/${base}/foto/${f.arquivo}`} alt="" />
        <input value={f.legenda || ''} placeholder="legenda" onChange={(e) => setF(k, { legenda: e.target.value })} />
        <button className="btn sm" onClick={() => setSec(i, { ...s, fotos: fotos.filter((_, j) => j !== k) })}>remover</button></div>)}
      <div className="ent-add">
        <button className="btn sm" onClick={() => inp.current.click()}>+ Foto do computador</button>
        {temPasta && <button className="btn sm" onClick={daPasta}>+ Da pasta do projeto</button>}
        <input type="file" ref={inp} hidden multiple accept="image/*" onChange={(e) => { enviar([...e.target.files]); e.target.value = '' }} /></div>
    </div>
  </div>
}
