// DRE clicável (26/11/2026): painel lateral com o que formou o valor de uma linha da DRE no mês (ou no ano).
import { useEffect, useState } from 'react'
import { api, brl, dateBR, MESES_LONGOS, useApp } from '../lib'
import '../relatorios.css'

const TELA = { instalacao: 'instalacao', manutencao: 'manutencao', continua: 'continua', seguros: 'seguro', custos: 'custos' }
const TIPO = { projeto: 'Projeto', custo: 'Contas fixas / variáveis', nota: 'Nota fiscal', nota_recebida: 'Nota de compra', estoque: 'Estoque' }

export default function OrigemDre({ codigo, mes, onClose }) {
  const { visao, ano, go } = useApp()
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  useEffect(() => {
    setD(null); setErro('')
    api(`dre/origem?visao=${visao}&ano=${ano}&codigo=${codigo}&mes=${mes || 0}`).then(setD).catch((e) => setErro(e.message))
  }, [codigo, mes, visao, ano])
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])
  const abrir = (x) => {
    if (x.tab && TELA[x.tab]) go(TELA[x.tab])
    else if (x.tipo === 'nota') go('fiscal_emitidas')
    else if (x.tipo === 'nota_recebida') go('fiscal_recebidas')
    else if (x.tipo === 'estoque') go('estoque')
  }
  return (
    <>
      <div className="gaveta-fundo" onClick={onClose} />
      <aside className="gaveta" role="dialog" aria-modal="true" aria-label="Origem do valor da DRE">
        <header>
          <button className="fechar" onClick={onClose} aria-label="Fechar">×</button>
          <h2>{d ? `${d.codigo} · ${d.nome}` : 'Carregando…'}</h2>
          <div className="sub">{mes ? `${MESES_LONGOS[mes - 1]}/${ano}` : `Ano de ${ano}`} · {visao === 'TOTAL' ? 'Total das empresas' : visao}</div>
          {d && <div className="valor">{brl(d.valor)}</div>}
        </header>
        <div className="corpo">
          {erro && <div className="err">{erro}</div>}
          {d && <>
            {d.regra && <div className="regra">{d.regra}</div>}
            {d.itens.length === 0
              ? <div className="muted">Nada lançado nesta linha {mes ? 'neste mês' : 'neste ano'}.</div>
              : <table className="t"><thead><tr><th>Origem</th><th>Data</th>{visao === 'TOTAL' && <th>Empresa</th>}<th className="num">Valor</th></tr></thead><tbody>
                {d.itens.map((x, i) => <tr key={i} className="click" onClick={() => abrir(x)} title="Abrir a tela de origem">
                  <td><div><b>{x.rotulo}</b></div>
                    <div className="nf">{TIPO[x.tipo] || x.tipo}{x.fornecedor ? ` · ${x.fornecedor}` : ''}{x.base ? ` · base ${brl(x.base)}` : ''}{x.fonte_imposto ? ` · imposto pelo ${x.fonte_imposto}` : ''}</div>
                    {(x.notas || []).filter((n) => typeof n === 'object').map((n) => <div key={n.id} className="nf">{n.tipo === 'NFSE' ? 'NFS-e' : 'NF-e'} {n.numero} de {dateBR(n.data)} · total {brl(n.total)}{n.iss ? ` · ISS ${brl(n.iss)}` : ''}{n.icms ? ` · ICMS ${brl(n.icms)}` : ''}</div>)}
                  </td>
                  <td>{dateBR(x.data)}</td>{visao === 'TOTAL' && <td>{x.empresa}</td>}
                  <td className="num"><span className={x.valor < 0 ? 'neg' : ''}>{brl(x.valor)}</span></td></tr>)}
              </tbody></table>}
            <div className="confere muted">{d.itens.length} registro(s) · soma {brl(d.soma)}{Math.abs(d.diferenca) >= 0.01 ? ` · diferença de ${brl(d.diferenca)} sem origem identificada` : ' · confere com a DRE'}</div>
          </>}
        </div>
      </aside>
    </>
  )
}
