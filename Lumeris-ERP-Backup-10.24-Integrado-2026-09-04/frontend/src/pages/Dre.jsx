import { useEffect, useState } from 'react'
import { api, download, isNum, MESES, money, pct, useApp } from '../lib'
import { Icon } from '../components/ui'
import OrigemDre from '../components/OrigemDre'

export default function Dre() {
  const { visao, ano, refreshKey, meta } = useApp()
  const [d, setD] = useState(null)
  const [erro, setErro] = useState('')
  const [soContas, setSoContas] = useState(false)
  const [origem, setOrigem] = useState(null)          // { codigo, mes } da célula clicada (mes 0 = ano)
  useEffect(() => { api(`dre?visao=${visao}&ano=${ano}`).then(setD).catch((e) => setErro(e.message)) }, [visao, ano, refreshKey])
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const mi = d.mes_fechamento - 1
  const elim = d.eliminado_intragrupo
  const temElim = visao === 'TOTAL' && ((elim[51] || []).some(Boolean) || (elim[52] || []).some(Boolean))

  const cell = (ln, v) => {
    if (v === null || v === undefined) return ''
    if (ln.tipo === 'pct') return isNum(v) ? pct(v) : ''
    if (!v && ln.tipo === 'conta') return <span style={{ color: '#c4c5bb' }}>–</span>
    return <span className={v < 0 ? 'neg' : ''}>{money(v)}</span>
  }
  const rows = d.linhas.filter((ln) => !(soContas && ln.tipo === 'conta' && !ln.total))

  return (
    <div>
      <div className="row noprint" style={{ marginBottom: 12 }}>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={soContas} onChange={(e) => setSoContas(e.target.checked)} /> Ocultar contas sem movimento</label>
        <span className="spacer" />
        <button className="btn" onClick={() => download(`export/relatorio.xlsx?visao=${visao}&ano=${ano}`)}><Icon n="down" /> Exportar Excel</button>
        <button className="btn" onClick={() => window.print()}><Icon n="print" /> Imprimir / PDF</button>
      </div>
      <div className="note info" style={{ marginBottom: 12 }}>
        Clique em qualquer valor de uma conta para ver as notas, projetos e lançamentos que o formam. Receita e custos de projetos entram no mês da <b>entrega técnica</b>. Custos fixos vêm da aba Custos (código da DRE). Equipe própria não entra como custo de projeto (a folha já está nos custos fixos).
        {temElim && ' No Total, o intragrupo Iluminar/Lumeris (códigos 51 e 52) é eliminado.'}
      </div>
      <div className="tablewrap" style={{ maxHeight: 'calc(100vh - 290px)' }}>
        <table className="t dre">
          <thead>
            <tr>
              <th className="sticky" style={{ left: 0 }}>Código</th>
              <th style={{ left: 54 }}>Demonstração do resultado (DRE gerencial)</th>
              {MESES.map((m, i) => <th key={m} className={'num' + (i === mi ? ' cur' : '')}>{m}</th>)}
              <th className="num">Total no ano</th><th className="num">AV % (s/ rec. líquida)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((ln, i) => {
              if (ln.tipo === 'secao') return <tr key={i} className="secao"><td /><td className="name" colSpan={15}>{ln.nome}</td></tr>
              return (
                <tr key={i} className={ln.tipo}>
                  <td className="cod">{ln.codigo ?? ''}</td>
                  <td className={'name ' + ln.tipo} title={ln.natureza ? `Natureza: ${ln.natureza}` : ''}>{ln.nome}</td>
                  {ln.valores.map((v, m) => <td key={m} className={'num' + (m === mi ? ' cur' : '') + (ln.tipo === 'conta' && v ? ' clica' : '')}
                    onClick={ln.tipo === 'conta' && v ? () => setOrigem({ codigo: ln.codigo, mes: m + 1 }) : undefined} title={ln.tipo === 'conta' && v ? 'Ver o que forma este valor' : undefined}>{cell(ln, v)}</td>)}
                  <td className={'num' + (ln.tipo === 'conta' && ln.total ? ' clica' : '')} onClick={ln.tipo === 'conta' && ln.total ? () => setOrigem({ codigo: ln.codigo, mes: 0 }) : undefined}><b>{cell(ln, ln.total)}</b></td>
                  <td className="num">{ln.av !== null && ln.av !== undefined && ln.tipo !== 'pct' ? pct(ln.av) : ''}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {origem && <OrigemDre codigo={origem.codigo} mes={origem.mes} onClose={() => setOrigem(null)} />}
      <p style={{ color: 'var(--muted)', fontSize: 12.5 }}>Natureza de cada conta (Fixo/Variável) pode ser ajustada em Parâmetros → Plano de contas. </p>
    </div>
  )
}
