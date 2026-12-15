import { useEffect, useRef, useState } from 'react'
import { api, brl, dateBR } from '../lib'
import { Badge, Field, Modal } from './ui'
import { rotuloArea, rotuloTipo } from './PessoasParam'

// Rescisão (CLT) e acerto de saída (cooperado / estagiário): calcula, deixa ajustar cada verba e, ao confirmar, grava o
// desligamento e gera as contas em Custos (CLT na linha 65 – Rescisões trabalhistas).
export const MOTIVOS_CLT = [['SEM_JUSTA_CAUSA', 'Demissão sem justa causa'], ['PEDIDO', 'Pedido de demissão'], ['JUSTA_CAUSA', 'Demissão por justa causa'],
  ['ACORDO', 'Acordo entre as partes (art. 484-A)'], ['FIM_EXPERIENCIA', 'Fim do contrato de experiência']]
const AVISOS = { SEM_JUSTA_CAUSA: [['indenizado', 'Indenizado (pago, sem trabalhar)'], ['trabalhado', 'Trabalhado']],
  ACORDO: [['indenizado', 'Indenizado pela metade'], ['trabalhado', 'Trabalhado']],
  PEDIDO: [['trabalhado', 'Cumprido (trabalhado)'], ['nao_cumprido', 'Não cumprido (desconta 30 dias)'], ['dispensado', 'Dispensado pela empresa']] }
const TITULOS = { provento: 'Proventos', desconto: 'Descontos', encargo: 'Encargos da empresa', base: 'Base da multa' }

export const hojeISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }

export function StatusRescisao({ r }) {
  if (!r) return <span className="muted">sem rescisão</span>
  return r.status === 'confirmada' ? <Badge tone="ok">CONFIRMADA</Badge> : <Badge tone="warn">RASCUNHO</Badge>
}

export function RescisaoModal({ f, rid, onClose, onSalvo }) {
  const clt = (f.tipo || 'CLT') === 'CLT'
  const [ed, setEd] = useState({ data_saida: f.desligamento || hojeISO(), motivo: clt ? 'SEM_JUSTA_CAUSA' : 'SAIDA', aviso: clt ? 'indenizado' : null,
    salario_na_folha: 0, ferias_vencidas: 0, obs: '', ajustes: {} })
  const [id, setId] = useState(rid || null), [status, setStatus] = useState(null)
  const [calc, setCalc] = useState(null), [erro, setErro] = useState(''), [busy, setBusy] = useState(false)
  const pronto = useRef(!rid)

  useEffect(() => {          // rescisão já gravada: carrega
    if (!rid) return
    api(`pessoas/rescisoes/${rid}`).then((d) => {
      setEd({ data_saida: d.data_saida, motivo: d.motivo, aviso: d.aviso, salario_na_folha: d.salario_na_folha, ferias_vencidas: d.ferias_vencidas || 0,
        obs: d.obs || '', ajustes: d.ajustes || {} })
      setStatus(d.status); setCalc(d); pronto.current = true
    }).catch((e) => setErro(e.message))
  }, [rid])

  useEffect(() => {          // recalcula a cada mudança (sem gravar)
    if (!pronto.current || !ed.data_saida) return
    const t = setTimeout(() => {
      api('pessoas/rescisoes/calcular', { method: 'POST', body: { func_id: f.id, ...ed } }).then((d) => { setCalc(d); setErro('') }).catch((e) => setErro(e.message))
    }, 300)
    return () => clearTimeout(t)
  }, [ed, f.id])

  const u = (k) => (e) => {
    const v = e.target.type === 'checkbox' ? (e.target.checked ? 1 : 0) : e.target.value
    const n = { ...ed, [k]: v }
    if (k === 'motivo') n.aviso = AVISOS[v] ? AVISOS[v][0][0] : null
    setEd(n)
  }
  const ajuste = (k, v) => { const a = { ...ed.ajustes }; if (v === '') delete a[k]; else a[k] = v; setEd({ ...ed, ajustes: a }) }

  async function salvar() {
    const body = { func_id: f.id, ...ed }
    if (id) { const r = await api(`pessoas/rescisoes/${id}`, { method: 'PUT', body }); return r }
    const r = await api('pessoas/rescisoes', { method: 'POST', body }); setId(r.id); setStatus('rascunho'); return r
  }
  async function acao(fn) {
    setBusy(true); setErro('')
    try { await fn() } catch (e) { setErro(e.message) } finally { setBusy(false) }
  }
  const gravar = () => acao(async () => {
    const r = await salvar()
    onSalvo(status === 'confirmada' ? `Rescisão atualizada: ${r.criadas ?? 0} conta(s) recriada(s) em Custos.${r.aviso_folha ? ' ' + r.aviso_folha : ''}` : 'Rascunho da rescisão salvo.')
  })
  const confirmar = () => acao(async () => {
    const n = calc?.contas?.length || 0
    if (!window.confirm(`Confirmar a ${clt ? 'rescisão' : 'saída'} de ${f.nome}?\n\nGrava o desligamento em ${dateBR(ed.data_saida)}, tira dos ativos e gera ${n} conta(s) em Custos (total ${brl(calc?.a_pagar || 0)}).`)) return
    const s = await salvar()
    const r = await api(`pessoas/rescisoes/${s.id || id}/confirmar`, { method: 'POST' })
    onSalvo(`Rescisão confirmada: ${r.criadas} conta(s) gerada(s) em Custos.${r.aviso_folha ? ' ' + r.aviso_folha : ''}`)
  })
  const desfazer = () => acao(async () => {
    if (!window.confirm('Desfazer a confirmação? As contas desta rescisão ainda não pagas são apagadas de Custos. O funcionário continua desligado (reative no cadastro, se for o caso).')) return
    await api(`pessoas/rescisoes/${id}/desfazer`, { method: 'POST' }); onSalvo('Confirmação desfeita: a rescisão voltou para rascunho.')
  })
  const excluir = () => acao(async () => {
    if (!window.confirm('Excluir este rascunho de rescisão?')) return
    await api(`pessoas/rescisoes/${id}`, { method: 'DELETE' }); onSalvo('Rascunho excluído.')
  })

  const info = calc?.info || {}
  const mostrar = (v) => {
    if (v.chave === 'saldo_fgts' || v.chave === 'multa_fgts') return info.multa_pct > 0
    if (v.chave === 'aviso_indenizado') return ed.aviso === 'indenizado' || v.valor
    if (v.chave === 'aviso_nao_cumprido') return ed.motivo === 'PEDIDO'
    if (['ferias_proporcionais', 'decimo_terceiro'].includes(v.chave)) return ed.motivo !== 'JUSTA_CAUSA' || v.valor
    return true
  }
  const confirmada = status === 'confirmada'
  return (
    <Modal title={`${clt ? 'Rescisão' : 'Acerto de saída'} · ${f.nome}`} onClose={onClose} wide
      footer={<>
        {id && !confirmada && <button className="btn danger" style={{ marginRight: 'auto' }} disabled={busy} onClick={excluir}>Excluir rascunho</button>}
        {confirmada && <button className="btn danger" style={{ marginRight: 'auto' }} disabled={busy} onClick={desfazer}>Desfazer confirmação</button>}
        <button className="btn" onClick={onClose}>Fechar</button>
        <button className="btn" disabled={busy || !calc} onClick={gravar}>{confirmada ? 'Salvar e recriar contas' : 'Salvar rascunho'}</button>
        {!confirmada && <button className="btn pri" disabled={busy || !calc || !!erro} onClick={confirmar}>Confirmar e gerar contas</button>}
      </>}>
      {erro && <div className="err">{erro}</div>}
      <div className="muted" style={{ marginBottom: 8 }}>{rotuloTipo(f.tipo)} · {rotuloArea(f.area)} · {f.empresa} · admissão {f.admissao ? dateBR(f.admissao) : '—'} · {f.tipo === 'CLT' ? `salário ${brl(f.salario || 0)}` : f.remuneracao_base === 'dia' ? `diária ${brl(f.salario || 0)}` : `valor ${brl(f.salario || 0)}`}
        {status && <> · <StatusRescisao r={{ status }} /></>}</div>
      <div className="fgrp"><h4>Saída</h4><div className="fields">
        <Field label="Último dia trabalhado *"><input type="date" value={ed.data_saida || ''} onChange={u('data_saida')} /></Field>
        {clt && <Field label="Motivo"><select value={ed.motivo} onChange={u('motivo')}>{MOTIVOS_CLT.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>}
        {clt && AVISOS[ed.motivo] && <Field label="Aviso prévio"><select value={ed.aviso || ''} onChange={u('aviso')}>{AVISOS[ed.motivo].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>}
        <Field label="Salário do mês da saída"><select value={String(ed.salario_na_folha)} onChange={(e) => setEd({ ...ed, salario_na_folha: Number(e.target.value) })}>
          <option value="0">Vai na rescisão (a folha do mês não paga de novo)</option><option value="1">Sai na folha normal do mês</option></select></Field>
        {clt && ed.motivo !== 'FIM_EXPERIENCIA' && <Field label="Férias vencidas não gozadas (períodos)"><input type="number" min="0" max="3" step="1" value={ed.ferias_vencidas} onChange={u('ferias_vencidas')} /></Field>}
        <Field label="Observações"><input value={ed.obs} onChange={u('obs')} /></Field>
      </div></div>
      {calc && <>
        {clt && <div className="muted" style={{ margin: '4px 0 8px' }}>
          {info.anos_completos} ano(s) completo(s){info.dias_aviso ? ` · aviso de ${info.dias_aviso} dias` : ''}{info.data_projetada !== calc.data_saida ? ` · projeção até ${dateBR(info.data_projetada)}` : ''} · férias {info.avos_ferias}/12 · 13º {info.avos_13}/12 · FGTS {info.fgts_pct}%{info.multa_pct ? ` · multa ${info.multa_pct}%` : ''} · INSS patronal {info.inss_pct}%
        </div>}
        <div className="tablewrap"><table className="t"><thead><tr><th>Verba</th><th className="num">Estimado</th><th className="num" style={{ width: 150 }}>Valor (ajuste)</th></tr></thead><tbody>
          {['provento', 'desconto', 'encargo', 'base'].map((t) => {
            const vs = calc.verbas.filter((v) => v.tipo === t && mostrar(v))
            if (!vs.length) return null
            return [<tr key={t}><td colSpan={3}><b>{TITULOS[t]}</b></td></tr>,
              ...vs.map((v) => <tr key={v.chave}><td style={{ paddingLeft: 18 }}>{v.nome}</td><td className="num muted">{brl(v.estimado)}</td>
                <td className="num"><input className="aj" type="number" step="0.01" min="0" style={{ width: 130, textAlign: 'right', fontWeight: v.ajustado ? 700 : 400 }}
                  placeholder={brl(v.estimado)} value={ed.ajustes[v.chave] ?? ''} onChange={(e) => ajuste(v.chave, e.target.value)} title="Vazio = valor estimado" /></td></tr>)]
          })}
        </tbody></table></div>
        <div className="row" style={{ gap: 18, margin: '10px 0', flexWrap: 'wrap' }}>
          <span>Proventos <b>{brl(calc.proventos)}</b></span><span>Descontos <b>{brl(calc.descontos)}</b></span>
          <span>Líquido {clt ? 'ao funcionário' : 'a pagar'} <b>{brl(calc.liquido)}</b></span><span>Encargos <b>{brl(calc.encargos)}</b></span>
          <span>Custo total da saída <b>{brl(calc.custo_total)}</b></span>
        </div>
        {calc.avisos.map((a) => <div key={a} className="note" style={{ marginBottom: 6 }}>{a}</div>)}
        <h4 style={{ margin: '12px 0 6px' }}>Contas que {confirmada ? 'foram geradas' : 'serão geradas'} em Custos</h4>
        <div className="tablewrap"><table className="t"><thead><tr><th>Descrição</th><th>Linha DRE</th><th>Vencimento</th><th className="num">Valor</th></tr></thead><tbody>
          {calc.contas.map((c) => <tr key={c.conta}><td>{c.descricao}</td><td>{c.codigo}</td><td>{dateBR(c.vencimento)}</td><td className="num">{brl(c.valor)}</td></tr>)}
          {calc.contas.length === 0 && <tr><td colSpan={4} className="muted">Nenhuma conta (valores zerados).</td></tr>}
        </tbody></table></div>
        {clt && <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>Prazo de pagamento: 10 dias corridos após o último dia (CLT, art. 477). INSS e IRRF descontados do funcionário são recolhidos pelo contador na guia do mês.</div>}
      </>}
    </Modal>
  )
}
