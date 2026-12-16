import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, brl, dateBR, download, isNum, pct } from '../lib'
import { Badge, Icon } from './ui'

// DRE de um projeto (mesmas regras da DRE geral). Imprime/exporta só este quadro.
export default function ProjetoDre({ tab, id, onClose }) {
  const [d, setD] = useState(null)
  const [erro, setErro] = useState('')
  useEffect(() => { api(`projeto-dre?tab=${tab}&id=${id}`).then(setD).catch((e) => setErro(e.message)) }, [tab, id])
  useEffect(() => {
    const h = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])

  function imprimir() {
    document.body.classList.add('print-proj')
    const fim = () => { document.body.classList.remove('print-proj'); window.removeEventListener('afterprint', fim) }
    window.addEventListener('afterprint', fim)
    window.print()
  }
  const i = d && d.info
  return createPortal(
    <div className="v2-app v2-portal"><div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="DRE do projeto">
        <header><h3>DRE do projeto {i ? i.id_projeto : ''}</h3>
          <button className="btn sm" onClick={imprimir} disabled={!d}><Icon n="print" /> Imprimir / PDF</button>{' '}
          <button className="btn sm" onClick={() => download(`export/projeto-dre.xlsx?tab=${tab}&id=${id}`)} disabled={!d}><Icon n="down" /> Excel</button>{' '}
          <button className="btn sm" onClick={onClose} aria-label="Fechar">✕</button></header>
        <div className="body">
          {erro && <div className="err">{erro}</div>}
          {!d && !erro && <div className="empty">Calculando…</div>}
          {d && (<>
            <div className="prj-head">
              <div><b>Lumeris Engenharia</b> · DRE do projeto</div>
              <div style={{ fontSize: 18, fontWeight: 650 }}>{i.id_projeto} · {i.cliente}</div>
              <div className="prj-grid">
                <span>Tipo: <b>{i.tipo}</b></span><span>Empresa: <b>{i.empresa}</b></span><span>Equipe: <b>{i.equipe || '–'}</b></span>
                <span>Status: <b>{i.status || '–'}</b></span><span>Pagamento: <b>{i.mod_pagto || '–'}</b></span><span>NF: <b>{i.status_nf || '–'}</b></span>
                <span>Competência: <b>{i.competencia}</b></span><span>Venda: <b>{brl(i.venda)}</b></span>
                <span>Recebido: <b>{brl(i.total_recebido)}</b></span><span>A receber: <b>{brl(i.a_receber)}</b></span>
              </div>
              {d.imposto_venda.simulado && <div className="note" style={{ marginTop: 8 }}><b>Impostos simulados:</b> a NF ainda não foi emitida. Os impostos abaixo valem só para este quadro e para a margem do projeto; a DRE do mês só leva quando a NF for marcada como emitida.</div>}
              {!d.imposto_venda.simulado && !d.imposto_venda.emitida && <div className="note info" style={{ marginTop: 8 }}>NF não emitida: este projeto está sem impostos. Para ver o resultado já com eles, abra o cadastro e use “Calcular impostos” na aba Custos.</div>}
              {i.simulado && <div className="note" style={{ marginTop: 8 }}>Projeto ainda não entregue: a DRE abaixo é uma <b>simulação</b> como se a entrega fosse em {dateBR(i.data_conclusao)}. Ela só entra na DRE geral quando houver data de conclusão (e, na contínua, status PAGO).</div>}
            </div>
            <table className="t dre">
              <thead><tr><th>Conta</th><th className="num">Valor (R$)</th><th className="num" title="Peso de cada linha sobre a venda do projeto (não é a alíquota do imposto)">% da receita bruta</th></tr></thead>
              <tbody>{d.linhas.map((l, k) => (
                <tr key={k} className={l.tipo === 'total' ? 'dre total' : l.tipo === 'subtotal' ? 'strong' : ''}>
                  <td style={l.tipo === 'conta' ? { paddingLeft: 24 } : undefined}>{l.nome}{l.codigo ? <span style={{ color: 'var(--muted)' }}> · cód. {l.codigo}{l.detalhe ? ` · ${l.detalhe}` : ''}</span> : null}</td>
                  <td className={'num' + (l.valor < 0 ? ' neg' : '')}>{brl(l.valor)}</td>
                  <td className="num">{isNum(l.av) ? pct(l.av) : ''}</td></tr>))}
                <tr className="dre total"><td>Margem do projeto (resultado ÷ venda)</td><td /><td className="num">{pct(d.margem)}</td></tr>
              </tbody>
            </table>
            <div className="prj-foot">
              <div>Esta margem é a oficial do projeto: a mesma do cartão do Kanban, da lista e do Projeto 360°. Sobre a receita líquida ela seria {pct(d.margem_rl)}.</div>
              <div><b>Conta antiga da planilha</b> (sem o imposto sobre a venda, só para conferência): custo total {brl(d.planilha.custo_total)} · lucro {brl(d.planilha.lucro)} · margem {pct(d.planilha.margem)}.</div>
              {d.equipe_propria_custo > 0 && <div>Equipe própria: {brl(d.equipe_propria_custo)} de instalação <Badge>fora da DRE do projeto</Badge> (a folha já está nos custos fixos da empresa).</div>}
              <div>Neste quadro o custo de instalação sempre soma, cada parte na sua linha: terceirizados na 20, equipe própria na 26 (CLT) ou 25 (cooperado). Na DRE geral só a parte terceirizada entra; a própria já está na folha.</div>
              <div>Resultado antes das despesas fixas e administrativas da empresa. {d.imposto_venda.simples
                ? `${i.empresa} está no Simples Nacional: com NF emitida, o projeto leva o DAS sobre o valor da nota, sem PIS/COFINS e sem ISS à parte. Na DRE geral o DAS entra pelo valor lançado em Custos.`
                : 'ISS e PIS/COFINS incidem sobre o valor da NF (na instalação, venda − kit, ou o Valor NF digitado no cadastro) e só com a NF emitida. Por isso pesam menos que a alíquota na coluna “% da receita bruta”.'}</div>
            </div>
          </>)}
        </div>
      </div>
    </div></div>, document.body)
}
