// Estoque › Compras: leitor de nota fiscal (PDF ou XML). Lê a nota, sugere o item do estoque de cada linha,
// liga (ou cria) a conta a pagar e avisa quando a compra passa do teto do mês. Nada entra sem a conferência de quem lança.
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, brl, dateBR, money, useApp } from '../lib'
import { Badge, Field } from '../components/ui'
import { TIPOS_CONTA } from './EstoqueNovo'

const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const q3 = (v) => (v == null || v === '' ? '' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 }))
const CONF = { aprendido: ['ok', 'já usado antes'], alta: ['ok', 'sugestão forte'], media: ['warn', 'conferir'] }

export function LeitorNota({ itens, opc, salvo }) {
  const { meta } = useApp()
  const financeiro = meta.papel !== 'operador'
  const [nota, setNota] = useState(null), [linhas, setLinhas] = useState([]), [f, setF] = useState(null), [conta, setConta] = useState(null)
  const [lib, setLib] = useState({ motivo: '', por: '' }), [status, setStatus] = useState(''), [erro, setErro] = useState(''), [busy, setBusy] = useState(false), [sobre, setSobre] = useState(false)
  const input = useRef(null)
  const ativos = useMemo(() => itens.filter((i) => i.ativo !== 0), [itens])
  const nomeItem = (id) => itens.find((i) => i.id === id)?.nome
  // fila: notas que o financeiro enviou de Notas recebidas, aguardando a conferência do almoxarifado (18/11/2026)
  const [fila, setFila] = useState([]), [div, setDiv] = useState({ motivo: '', por: '' })
  const carregarFila = () => api('estoque/nf/fila').then(setFila).catch(() => setFila([]))
  useEffect(() => { carregarFila() }, [])

  function preparar(n) {
    const daFila = !!n.recebida_id
    setNota(n)
    setF({ fornecedor: n.fornecedor || '', numero: n.numero || '', data: hoje(), empresa: n.empresa || 'ILUMINAR' })
    setLinhas(n.itens.map((l) => ({ ...l, qtd_nf: l.qtd, qtd_recebida: daFila ? l.qtd : null, qtd: l.qtd != null ? Math.round(l.qtd * (l.fator || 1) * 1000) / 1000 : '', escolha: l.acao === 'item' ? String(l.item_id) : l.acao === 'fora' ? 'fora' : '',
      novo: { nome: (l.descricao || '').slice(0, 70), categoria: 'SEM CADASTRO' } })))
    const forte = (n.contas || []).find((c) => c.forte)
    const parcelas = n.duplicatas?.length ? n.duplicatas.map((d) => ({ ...d })) : [{ vencimento: n.emissao || hoje(), valor: n.total_nota }]
    setConta({ modo: daFila ? 'auto' : !financeiro ? 'nenhuma' : forte ? 'vincular' : n.duplicatas?.length ? 'criar' : 'nenhuma', custo_id: forte ? forte.id : null, parcelas })
    setLib({ motivo: '', por: '' }); setDiv({ motivo: '', por: '' })
  }

  async function ler(file) {
    if (!file) return
    setErro(''); setBusy(true); setNota(null); setStatus('Lendo a nota…')
    try {
      const { extrairNota } = await import('../lib/lerNota')
      const corpo = await extrairNota(file, setStatus)
      setStatus('Conferindo com o estoque e com as contas a pagar…')
      preparar(await api('estoque/nf/ler', { method: 'POST', body: corpo }))
    } catch (e) { setErro(e.message) }
    setBusy(false); setStatus('')
    if (input.current) input.current.value = ''
  }
  async function conferir(id) {
    setErro(''); setBusy(true); setNota(null); setStatus('Abrindo a nota (lida do XML)…')
    try { preparar(await api(`estoque/nf/fila/${id}`, { method: 'POST', body: {} })) } catch (e) { setErro(e.message) }
    setBusy(false); setStatus('')
  }
  const upd = (k, v) => setLinhas(linhas.map((l, j) => (j === k ? { ...l, ...v } : l)))
  const chegou = (k, v) => { const l = linhas[k]; upd(k, { qtd_recebida: v, qtd: v === '' ? '' : Math.round(Number(v) * (l.fator || 1) * 1000) / 1000 }) }
  const divergentes = linhas.filter((l) => l.qtd_recebida != null && l.qtd_recebida !== '' && Math.abs(Number(l.qtd_recebida) - Number(l.qtd_nf)) > 1e-6)
  const semChegada = linhas.filter((l) => l.qtd_recebida === '')
  const entram = linhas.filter((l) => l.escolha && l.escolha !== 'fora'), ficamFora = linhas.filter((l) => l.escolha === 'fora'), indef = linhas.filter((l) => !l.escolha)
  const totalEst = entram.reduce((a, l) => a + (l.custo_total || 0), 0), totalFora = ficamFora.reduce((a, l) => a + (l.custo_total || 0), 0)
  const t = nota?.teto
  const mesmoMes = t && f && f.data.slice(0, 7) === t.mes
  const precisa = t && t.teto > 0 && mesmoMes ? Math.max(Math.round((t.compras + totalEst - t.limite - t.pendente) * 100) / 100, 0) : 0
  const pedeMotivo = precisa > 0 || /teto/i.test(erro)

  async function lancar() {
    setBusy(true); setErro('')
    try {
      const corpo = {
        ...f, cnpj: nota.cnpj, serie: nota.serie, chave: nota.chave, emissao: nota.emissao, total_nota: nota.total_nota, total_produtos: nota.total_produtos, origem: nota.origem, arquivo: nota.arquivo,
        linhas: linhas.map((l) => ({ codigo: l.codigo, descricao: l.descricao, qtd_nf: l.qtd_nf, qtd: l.qtd, custo_total: l.custo_total, qtd_recebida: l.qtd_recebida,
          acao: l.escolha === 'fora' ? 'fora' : l.escolha === 'novo' ? 'novo' : l.escolha ? 'item' : 'indefinido', item_id: Number(l.escolha) || null, novo: l.novo, tipo: l.tipo || undefined })),
        conta: conta.modo === 'vincular' ? { modo: 'vincular', custo_ids: [conta.custo_id] } : conta.modo === 'criar' ? { modo: 'criar', parcelas: conta.parcelas } : { modo: conta.modo === 'auto' ? 'nenhuma' : conta.modo },
        liberacao: pedeMotivo ? lib : null,
        ...(nota.recebida_id ? { recebida_id: nota.recebida_id, motivo_divergencia: div.motivo, conferido_por: div.por } : {}),
      }
      const r = await api('estoque/nf/lancar', { method: 'POST', body: corpo })
      setNota(null); carregarFila()
      salvo(`Nota ${f.numero} lançada: ${r.lancadas} itens no estoque (${brl(r.total)})${r.fora ? `, ${r.fora} fora do estoque` : ''}${r.novos ? `, ${r.novos} item(ns) novo(s) cadastrado(s)` : ''}.`
        + (conta.modo === 'auto' ? ` ${nota.conta_auto?.modo === 'vincular' ? 'Ligada às contas já geradas.' : 'Conta a pagar criada pelas parcelas da nota.'}` : conta.modo === 'criar' ? ' Conta a pagar criada.' : conta.modo === 'vincular' ? ' Ligada à conta a pagar.' : '')
        + (divergentes.length ? ` Divergência registrada em ${divergentes.length} item(ns): o financeiro vê em Notas recebidas.` : '') + (r.liberacao_id ? ' Pedido de liberação aberto (acima do teto).' : ''))
    } catch (e) { setErro(e.message) }
    setBusy(false)
  }

  const cardFila = fila.length > 0 && (
    <div className="card" style={{ marginBottom: 12, borderLeft: '4px solid var(--gold)' }}>
      <h2 style={{ margin: 0 }}>Aguardando conferência <Badge tone="warn">{fila.length}</Badge></h2>
      <div className="sub" style={{ margin: '2px 0 8px' }}>Notas de compra enviadas pelo financeiro. Confira o que chegou e dê a entrada: os itens e valores vêm do XML da nota (exatos).</div>
      <div className="tablewrap" style={{ border: 0 }}><table className="t"><tbody>{fila.map((x) => <tr key={x.id}>
        <td><b>NF {x.numero}</b> · {x.fornecedor}<div className="muted" style={{ fontSize: 11.5 }}>{x.itens} item(ns): {x.resumo}</div></td>
        <td className="muted">emitida {dateBR(x.emissao)}{x.empresa ? ` · ${x.empresa}` : ''}<div style={{ fontSize: 11.5 }}>enviada {dateBR((x.enviada_em || '').slice(0, 10))}</div></td>
        <td className="num"><button className="btn sm gold" disabled={busy} onClick={() => conferir(x.id)}>Conferir e dar entrada</button></td></tr>)}</tbody></table></div>
    </div>)

  if (!nota) return (<>{cardFila}
    <div className={'card nf-solta' + (sobre ? ' sobre' : '')} style={{ marginBottom: 12 }}
      onDragOver={(e) => { e.preventDefault(); setSobre(true) }} onDragLeave={() => setSobre(false)} onDrop={(e) => { e.preventDefault(); setSobre(false); ler(e.dataTransfer.files[0]) }}>
      <div className="row">
        <div><h2 style={{ margin: 0 }}>Ler nota fiscal</h2>
          <div className="sub" style={{ margin: 0 }}>Solte aqui o PDF (DANFE) ou o XML da nota de compra. O sistema preenche fornecedor, itens e valores, sugere o item do estoque de cada linha e liga a conta a pagar. Você confere antes de lançar.</div></div>
        <span className="spacer" />
        <input ref={input} type="file" accept=".pdf,.xml,application/pdf,text/xml" hidden onChange={(e) => ler(e.target.files[0])} />
        <button className="btn gold" disabled={busy} onClick={() => input.current.click()}>{busy ? 'Lendo…' : 'Escolher arquivo'}</button>
      </div>
      {status && <div className="note info" style={{ marginTop: 10 }} role="status">{status}</div>}
      {erro && <div className="err" style={{ marginTop: 10 }}>{erro}</div>}
    </div></>
  )
  const daFila = !!nota.recebida_id

  const cands = nota.contas || []
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div className="row"><div><h2 style={{ margin: 0 }}>Conferir a nota {nota.numero ? `nº ${nota.numero}` : ''}</h2>
        <div className="sub" style={{ margin: 0 }}>{nota.fornecedor_nota || 'Fornecedor não identificado'}{nota.cnpj ? ` · CNPJ ${nota.cnpj}` : ''} · emitida em {dateBR(nota.emissao)} · {nota.origem === 'xml' ? 'lida do XML (exata)' : nota.origem === 'ocr' ? 'lida da imagem (OCR)' : 'lida do PDF'}</div></div>
        <span className="spacer" /><button className="btn sm" onClick={() => setNota(null)}>Cancelar</button></div>
      {nota.ja_lancada && <div className="err" style={{ marginTop: 10 }}>Esta nota já foi lançada no estoque em {dateBR(nota.ja_lancada.data)}. Não dá para lançar de novo.</div>}
      {nota.avisos.map((a) => <div key={a} className="note warn" style={{ marginTop: 8 }}>{a}</div>)}
      {erro && <div className="err" style={{ marginTop: 8 }}>{erro}</div>}
      <div className="fields" style={{ marginTop: 10 }}>
        <Field label="Fornecedor"><input value={f.fornecedor} onChange={(e) => setF({ ...f, fornecedor: e.target.value })} /></Field>
        <Field label="NF"><input value={f.numero} onChange={(e) => setF({ ...f, numero: e.target.value })} /></Field>
        <Field label="Data da entrada no estoque"><input type="date" value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} /></Field>
        <Field label="Empresa"><select value={f.empresa} onChange={(e) => setF({ ...f, empresa: e.target.value })}><option>ILUMINAR</option><option>LUMERIS</option></select></Field>
      </div>

      <div className="tablewrap" style={{ marginTop: 12 }}><table className="t nf-itens"><thead><tr><th>Na nota</th><th className="num">Qtd</th>{daFila && <th className="num" title="Quantidade que chegou de verdade, na unidade da nota">Chegou</th>}<th className="num">Custo total</th><th>Vai para</th><th className="num">Qtd no estoque</th><th className="num">Custo un.</th></tr></thead><tbody>
        {linhas.map((l, k) => { const c = CONF[l.confianca], qtd = Number(l.qtd) || 0
          const sugeridos = (l.candidatos || []).filter((x) => String(x.item_id) !== l.escolha)
          return <tr key={l.n} className={l.escolha === 'fora' ? 'vazio' : ''}>
            <td className="resumo"><b>{l.descricao}</b><div className="muted" style={{ fontSize: 11.5 }}>{l.codigo ? `cód. ${l.codigo} · ` : ''}{q3(l.qtd_nf)} {l.un} × {money(l.v_unit)} = {money(l.v_total)}{l.conferir ? ' · ' : ''}{l.conferir && <b style={{ color: 'var(--bad)' }}>confira a quantidade</b>}</div></td>
            <td className="num">{q3(l.qtd_nf)}</td>
            {daFila && <td className="num"><input type="number" min="0" step="any" value={l.qtd_recebida ?? ''} onChange={(e) => chegou(k, e.target.value)} aria-label={`Quantidade que chegou de ${l.descricao}`}
              style={{ width: 80, textAlign: 'right', borderColor: l.qtd_recebida !== '' && Math.abs(Number(l.qtd_recebida) - Number(l.qtd_nf)) > 1e-6 ? 'var(--bad)' : undefined }} /></td>}
            <td className="num">{money(l.custo_total)}</td>
            <td style={{ minWidth: 300 }}>
              <select value={l.escolha} onChange={(e) => upd(k, { escolha: e.target.value, confianca: null })} aria-label={`Destino de ${l.descricao}`} style={{ width: '100%' }}>
                <option value="">— escolher —</option>
                <option value="fora">Fora do estoque (uso direto, veículo, obra…)</option>
                <option value="novo">+ Cadastrar como item novo</option>
                {sugeridos.length > 0 && <optgroup label="Parecidos">{sugeridos.map((x) => <option key={x.item_id} value={x.item_id}>{x.nome}</option>)}</optgroup>}
                <optgroup label="Itens do estoque">{ativos.map((i) => <option key={i.id} value={i.id}>{i.nome}</option>)}</optgroup>
              </select>
              {l.escolha === 'novo' && <div className="row" style={{ gap: 6, marginTop: 4 }}>
                <input value={l.novo.nome} onChange={(e) => upd(k, { novo: { ...l.novo, nome: e.target.value } })} placeholder="Nome do item novo" style={{ flex: 1 }} aria-label="Nome do item novo" />
                <select value={l.novo.categoria} onChange={(e) => upd(k, { novo: { ...l.novo, categoria: e.target.value } })} aria-label="Categoria">{[...new Set(['SEM CADASTRO', ...opc.categorias])].map((x) => <option key={x}>{x}</option>)}</select></div>}
              {l.escolha && l.escolha !== 'fora' && <div className="row" style={{ gap: 6, marginTop: 4 }}><span className="muted" style={{ fontSize: 11.5 }}>Conta</span>
                <select value={l.tipo || (l.escolha === 'novo' ? '' : ativos.find((i) => i.id === Number(l.escolha))?.tipo || 'MATERIAL')} onChange={(e) => upd(k, { tipo: e.target.value })} aria-label={`Conta de ${l.descricao}`}>
                  {l.escolha === 'novo' && <option value="">Pela categoria</option>}{TIPOS_CONTA.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></div>}
              <div style={{ marginTop: 3 }}>{!l.escolha ? <Badge tone="bad">escolher</Badge> : c && l.escolha !== 'novo' ? <Badge tone={c[0]}>{c[1]}</Badge> : null}
                {l.escolha && l.escolha !== 'fora' && l.escolha !== 'novo' && l.confianca === 'media' && <span className="muted" style={{ fontSize: 11.5 }}> parece “{nomeItem(Number(l.escolha))}”, mas confirme</span>}</div>
            </td>
            <td className="num">{l.escolha && l.escolha !== 'fora' ? <input type="number" min="0" step="any" value={l.qtd} onChange={(e) => upd(k, { qtd: e.target.value })} style={{ width: 90, textAlign: 'right' }} aria-label="Quantidade no estoque" /> : ''}</td>
            <td className="num">{l.escolha && l.escolha !== 'fora' && qtd > 0 ? money(l.custo_total / qtd) : ''}</td></tr> })}
      </tbody></table></div>
      <div className="row" style={{ marginTop: 8, gap: 14, flexWrap: 'wrap' }}>
        <span><b>{entram.length}</b> entram no estoque · <b>{brl(totalEst)}</b></span>
        {ficamFora.length > 0 && <span className="muted">{ficamFora.length} ficam fora · {brl(totalFora)}</span>}
        {indef.length > 0 && <span style={{ color: 'var(--bad)' }}>{indef.length} sem destino escolhido</span>}
        <span className="spacer" /><span className="muted">Total da nota: <b>{brl(nota.total_nota)}</b>{nota.rateio ? ' (desconto, frete e impostos já rateados no custo)' : ''}</span>
        {indef.length > 0 && <button className="btn sm" onClick={() => setLinhas(linhas.map((l) => (l.escolha ? l : { ...l, escolha: 'fora' })))}>Marcar os {indef.length} como fora do estoque</button>}
      </div>

      {daFila && divergentes.length > 0 && <div className="note warn" style={{ marginTop: 12 }}>
        <b>Chegou diferente da nota em {divergentes.length} item(ns)</b>: {divergentes.map((l) => `${l.descricao.slice(0, 40)} (nota ${q3(l.qtd_nf)}, chegou ${q3(l.qtd_recebida)})`).join(' · ')}.
        Entra no estoque o que chegou; o financeiro vê a divergência em Notas recebidas para cobrar o fornecedor.
        <div className="fields" style={{ marginTop: 8 }}>
          <Field label="Motivo da divergência *"><input value={div.motivo} onChange={(e) => setDiv({ ...div, motivo: e.target.value })} placeholder="Ex.: 2 peças avariadas, faltou 1 caixa…" /></Field>
          <Field label="Conferido por"><input value={div.por} onChange={(e) => setDiv({ ...div, por: e.target.value })} /></Field></div></div>}
      {daFila ? <div className="note info" style={{ marginTop: 12 }}><b>Conta a pagar</b>: {nota.conta_auto?.texto} <span className="muted">(regra automática: nunca cria a conta duas vezes)</span></div> : <div className="note info" style={{ marginTop: 12 }}>
        <b>Conta a pagar</b>
        <div className="nf-conta">
          {financeiro && cands.map((c) => <label key={c.id}><input type="radio" name="nf-conta" checked={conta.modo === 'vincular' && conta.custo_id === c.id} onChange={() => setConta({ ...conta, modo: 'vincular', custo_id: c.id })} />
            <span>Ligar à conta já lançada: <b>{c.descricao}</b>{c.fornecedor ? ` · ${c.fornecedor}` : ''} · {brl(c.valor)} · vence {dateBR(c.vencimento)} {c.forte && <Badge tone="ok">é esta</Badge>}{Math.abs(c.valor - nota.total_nota) > 0.05 && <Badge tone="warn">valor diferente</Badge>}</span></label>)}
          {financeiro && <label><input type="radio" name="nf-conta" checked={conta.modo === 'criar'} onChange={() => setConta({ ...conta, modo: 'criar' })} />
            <span>Criar a conta a pagar agora{nota.duplicatas?.length ? ` (${nota.duplicatas.length} parcela(s) da nota)` : ''}</span></label>}
          {financeiro && conta.modo === 'criar' && <div style={{ margin: '2px 0 6px 24px' }}>
            {conta.parcelas.map((p, k) => <div key={k} className="row" style={{ gap: 6, marginBottom: 4 }}>
              <input type="date" value={p.vencimento || ''} onChange={(e) => setConta({ ...conta, parcelas: conta.parcelas.map((x, j) => (j === k ? { ...x, vencimento: e.target.value } : x)) })} aria-label={`Vencimento da parcela ${k + 1}`} />
              <input type="number" step="0.01" value={p.valor} onChange={(e) => setConta({ ...conta, parcelas: conta.parcelas.map((x, j) => (j === k ? { ...x, valor: e.target.value } : x)) })} style={{ width: 120, textAlign: 'right' }} aria-label={`Valor da parcela ${k + 1}`} />
              {conta.parcelas.length > 1 && <button className="btn sm" onClick={() => setConta({ ...conta, parcelas: conta.parcelas.filter((_, j) => j !== k) })} aria-label="Tirar parcela">×</button>}</div>)}
            <button className="link" onClick={() => setConta({ ...conta, parcelas: [...conta.parcelas, { vencimento: '', valor: '' }] })}>+ parcela</button>
            <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>A parte que entra no estoque vai como “só pagamento” (o custo entra na DRE quando o material é requisitado). {ficamFora.length > 0 ? 'A parte fora do estoque entra na DRE normalmente (linha Estoque/Materiais).' : ''}</div></div>}
          <label><input type="radio" name="nf-conta" checked={conta.modo === 'nenhuma'} onChange={() => setConta({ ...conta, modo: 'nenhuma' })} />
            <span>Deixar para depois{financeiro ? ' (aparece em Controle financeiro › Pendências)' : ' (o financeiro resolve)'}</span></label>
          {financeiro && <label><input type="radio" name="nf-conta" checked={conta.modo === 'sem_conta'} onChange={() => setConta({ ...conta, modo: 'sem_conta' })} />
            <span>Não precisa de conta (já foi paga de outra forma)</span></label>}
          {!financeiro && <div className="muted" style={{ fontSize: 12 }}>A conta a pagar desta nota é ligada ou criada pelo financeiro.</div>}
        </div>
      </div>}

      {t && t.teto > 0 && mesmoMes && <div className={'note ' + (precisa > 0 ? 'warn' : 'info')} style={{ marginTop: 8 }}>
        Teto de compras de {t.mes.slice(5)}/{t.mes.slice(0, 4)}: {brl(t.limite)} · já comprado {brl(t.compras)} · com esta nota {brl(t.compras + totalEst)}.
        {precisa > 0 && <b> Passa do teto em {brl(precisa)}: a nota entra e abre um pedido de liberação para o financeiro.</b>}</div>}
      {pedeMotivo && <div className="fields" style={{ marginTop: 8 }}>
        <Field label="Motivo da compra acima do teto *"><input value={lib.motivo} onChange={(e) => setLib({ ...lib, motivo: e.target.value })} placeholder="Ex.: obra antecipada, preço promocional…" /></Field>
        <Field label="Quem está pedindo"><input value={lib.por} onChange={(e) => setLib({ ...lib, por: e.target.value })} /></Field></div>}

      <div className="row" style={{ marginTop: 12 }}><span className="spacer" />
        <button className="btn" onClick={() => setNota(null)}>Cancelar</button>
        <button className="btn gold" disabled={busy || !!nota.ja_lancada || indef.length > 0 || !entram.length || (pedeMotivo && !lib.motivo.trim()) || (conta.modo === 'criar' && conta.parcelas.some((p) => !p.vencimento || !(Number(p.valor) > 0)))
          || (daFila && (semChegada.length > 0 || (divergentes.length > 0 && !div.motivo.trim())))} onClick={lancar}>
          {busy ? 'Lançando…' : `Lançar ${entram.length} itens no estoque`}</button></div>
    </div>
  )
}
