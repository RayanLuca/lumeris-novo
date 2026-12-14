import { useCallback, useEffect, useState } from 'react'
import { api, brl, dateBR, useApp } from '../lib'
import { Icon, Kpi, useToast } from '../components/ui'

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
function periodo(modo, refStr) {
  const [y, m, dd] = refStr.split('-').map(Number)
  const ref = new Date(y, m - 1, dd)
  if (modo === 'mes') return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))]
  const seg = new Date(y, m - 1, dd - ((ref.getDay() + 6) % 7))
  return [iso(seg), iso(new Date(seg.getFullYear(), seg.getMonth(), seg.getDate() + 6))]
}
function deslocar(modo, refStr, n) {
  const [y, m, dd] = refStr.split('-').map(Number)
  return iso(modo === 'mes' ? new Date(y, m - 1 + n, 1) : new Date(y, m - 1, dd + 7 * n))
}

const Lin = ({ l, v, cls }) => <tr className={cls}><td>{l}</td><td className="num">{v}</td></tr>

export default function Relatorio() {
  const { visao, refreshKey } = useApp()
  const [modo, setModoSt] = useState(() => { try { return localStorage.getItem('rel_modo') || 'mes' } catch { return 'mes' } })
  const setModo = (m) => { setModoSt(m); try { localStorage.setItem('rel_modo', m) } catch { /* ok */ } }
  const [dAnt, setDAnt] = useState(null)        // mesmo relatório do período anterior, para comparar
  const [ref, setRef] = useState(iso(new Date()))
  const [d, setD] = useState(null)
  const [erro, setErro] = useState('')
  const [saldos, setSaldos] = useState({})
  const [ant, setAnt] = useState('')
  const [det, setDet] = useState(false)
  const [abertos, setAbertos] = useState(false)
  const [fora, setFora] = useState(false)
  const [toast, setToast] = useToast()
  const [ini, fim] = periodo(modo, ref)

  const load = useCallback(() => {
    api(`relatorio?inicio=${ini}&fim=${fim}&visao=${visao}`).then((r) => {
      setD(r); setErro('')
      setSaldos(Object.fromEntries(r.contas.map((c) => [c.chave, c.valor ?? ''])))
      setAnt(r.saldo_anterior ?? '')
    }).catch((e) => setErro(e.message))
    const [pi, pf] = periodo(modo, deslocar(modo, ref, -1))
    setDAnt(null); api(`relatorio?inicio=${pi}&fim=${pf}&visao=${visao}`).then(setDAnt).catch(() => {})
  }, [ini, fim, visao]) // eslint-disable-line
  useEffect(load, [load, refreshKey])

  // preenche os saldos com o saldo de hoje das contas financeiras (Conciliação bancária); só grava ao clicar em Salvar
  async function puxarSaldos() {
    try {
      const contas = await api('banco/contas'), norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
      const novo = {}, usados = []
      d.contas.forEach((c) => {
        const [, banco, emp] = c.chave.split('_')
        const casam = contas.filter((x) => x.ativa && x.exposto !== false && norm(x.nome).includes(banco) && norm(x.empresa).includes(emp))
        if (casam.length) { novo[c.chave] = Math.round(casam.reduce((a, x) => a + (x.saldo || 0), 0) * 100) / 100; usados.push(...casam.map((x) => x.nome)) }
      })
      if (!usados.length) return setToast('Não encontrei contas financeiras com os nomes dos bancos do relatório.')
      setSaldos((x) => ({ ...x, ...novo }))
      setToast(`Saldos de hoje preenchidos (${usados.join(', ')}). Confira e clique em Salvar saldos.`)
    } catch (e) { setToast(e.message) }
  }

  async function salvar() {
    const s = Object.fromEntries(Object.entries(saldos).map(([k, v]) => [k, v === '' ? null : Number(v)]))
    await api('relatorio', { method: 'PUT', body: { inicio: ini, fim, visao, saldos: s, saldo_anterior: ant === '' || d.saldo_anterior_origem === 'relatório anterior' && Number(ant) === d.saldo_anterior ? null : Number(ant) } })
    setToast('Saldos salvos.'); load()
  }
  async function grupo(cat, g) { await api('relatorio', { method: 'PUT', body: { grupo_categoria: cat, grupo: g, inicio: ini, fim, visao } }); load() }

  const nomeRef = modo === 'mes' ? 'mês' : 'semana'
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const e = d.entradas, s = d.saidas, p = d.projetos
  const sel = (t) => ['MN', 'IE/LE', 'IMS/ISS'].map((k) => [k === 'IMS/ISS' ? 'Seguro / monitoramento' : k, t[k]])
  // resumo do período e comparação com o período anterior
  // 1º/12/2026: recebido/pago/resultado = conta única do banco (a mesma do Fluxo de caixa e da Análise Controller)
  const cx = d.caixa || { recebimentos: e.realizados || 0, pagamentos: s.total || 0 }
  const cxAnt = dAnt ? (dAnt.caixa || { recebimentos: dAnt.entradas.realizados || 0, pagamentos: dAnt.saidas.total || 0 }) : null
  const resultado = (cx.recebimentos || 0) - (cx.pagamentos || 0)
  const comp = (atual, antes) => {
    if (!dAnt || !antes) return ''
    const v = (atual - antes) / Math.abs(antes)
    return `${v >= 0 ? '▲' : '▼'} ${Math.abs(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: Math.abs(v) >= 1 ? 0 : 1 })}% contra ${nomeRef === 'mês' ? 'o mês anterior' : 'a semana anterior'} (${brl(antes)})`
  }
  const dif = d.variacao_caixa === null ? null : Math.round((d.variacao_caixa - resultado) * 100) / 100
  const maiorGrupo = Math.max(...s.grupos.map((g) => g.valor || 0), 1)

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="card noprint">
        <div className="row">
          <span className="seg" role="group" aria-label="Período">
            <button className={modo === 'semana' ? 'on' : ''} onClick={() => setModo('semana')}>Semanal</button>
            <button className={modo === 'mes' ? 'on' : ''} onClick={() => setModo('mes')}>Mensal</button>
          </span>
          <button className="btn sm" onClick={() => setRef(deslocar(modo, ref, -1))}>‹ Anterior</button>
          <input type="date" value={ref} onChange={(ev) => ev.target.value && setRef(ev.target.value)} aria-label="Data de referência" />
          <button className="btn sm" onClick={() => setRef(deslocar(modo, ref, 1))}>Próxima ›</button>
          <button className="btn sm" onClick={() => setRef(iso(new Date()))}>Hoje</button>
          <span className="spacer" />
          <button className="btn" onClick={() => window.print()}><Icon n="print" /> Imprimir / PDF</button>
        </div>
      </div>

      <div className="card">
        <h2 style={{ textAlign: 'center', fontSize: 17 }}>RELATÓRIO {modo === 'mes' ? 'MENSAL' : 'SEMANAL'}</h2>
        <div className="sub" style={{ textAlign: 'center' }}>{dateBR(d.inicio)} a {dateBR(d.fim)} · {visao === 'TOTAL' ? 'Total do grupo' : visao.charAt(0) + visao.slice(1).toLowerCase()}</div>

        <h3 className="rtit">Resumo do {nomeRef}</h3>
        <div className="grid g3">
          <Kpi small label={`Recebido no ${nomeRef}`} value={brl(cx.recebimentos)} hint={comp(cx.recebimentos, cxAnt?.recebimentos) || (cx.nao_conciliado_recebimentos ? `${brl(cx.nao_conciliado_recebimentos)} ainda sem conciliar` : 'extrato do banco')} neg={false} />
          <Kpi small label={`Pago no ${nomeRef}`} value={brl(cx.pagamentos)} hint={comp(cx.pagamentos, cxAnt?.pagamentos) || (cx.nao_conciliado_pagamentos ? `${brl(cx.nao_conciliado_pagamentos)} ainda sem conciliar` : 'extrato do banco')} neg={false} />
          <Kpi small label="Resultado de caixa (recebido − pago)" value={brl(resultado)} hint={cxAnt ? `${nomeRef} anterior: ${brl((cxAnt.recebimentos || 0) - (cxAnt.pagamentos || 0))}` : ''} />
          <Kpi small label="A receber em aberto" value={brl(e.em_aberto)} hint={`pendentes ${brl(e.pendentes)}`} neg={false} />
          <Kpi small label="Vencidos" value={brl(e.vencidos)} hint={`${e.vencidos_lista.length} lançamento(s) de clientes`} neg={e.vencidos > 0} />
          <Kpi small label="A faturar (NF a gerar)" value={brl(e.a_faturar)} hint={`${e.a_faturar_qtd} obra(s) concluída(s) sem nota`} neg={false} />
        </div>
        {cx.pagamentos > 0 && (() => {           // 30/11/2026: o caixa do período cobriu os pagamentos?
          const rec = cx.recebimentos || 0, pag = cx.pagamentos, maior = Math.max(rec, pag)
          const cobre = Math.round((rec / pag) * 100)
          const nomePer = modo === 'mes' ? new Date(d.inicio + 'T12:00').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) : `a semana de ${dateBR(d.inicio)}`
          const antRes = cxAnt ? (cxAnt.recebimentos || 0) - (cxAnt.pagamentos || 0) : null
          const barra = (rot, v, cor) => <div className="cx-linha"><span>{rot}</span><div className="cx-trilho"><i style={{ width: `${Math.max(1, (v / maior) * 100)}%`, background: cor }} /></div><b>{brl(v)}</b></div>
          return <div className={'cx-bloco ' + (resultado < 0 ? 'mal' : 'ok')}>
            <div className="cx-frase">{resultado < 0
              ? <>Em {nomePer}, os recebimentos cobriram <b>{cobre}%</b> dos pagamentos: faltaram <b>{brl(-resultado)}</b>, que saíram do saldo de caixa.</>
              : <>Em {nomePer}, os recebimentos pagaram todas as saídas e sobraram <b>{brl(resultado)}</b> no caixa.</>}
              {antRes !== null && <span className="cx-ant"> {nomeRef === 'mês' ? 'No mês anterior' : 'Na semana anterior'}: {antRes < 0 ? `faltaram ${brl(-antRes)}` : `sobraram ${brl(antRes)}`}.</span>}</div>
            {barra('Recebido', rec, 'var(--ok, #26774A)')}
            {barra('Pago', pag, 'var(--bad, #B4412E)')}
            <div className="cx-nota">Extrato das contas correntes e baixas sem extrato, sem transferências entre contas próprias e sem aplicação ou resgate de investimento{(cx.aplicacoes || cx.resgates) ? ` (aplicado ${brl(cx.aplicacoes || 0)}, resgatado ${brl(cx.resgates || 0)})` : ''}: a mesma conta do Fluxo de caixa e da Análise Controller. O que entra no {nomeRef} vem, em boa parte, de vendas de meses anteriores, e parte do que sai é material e comissão de obras que ainda vão receber. Para saber se a venda se pagou, veja a DRE.</div>
          </div>
        })()}
        {dif !== null && (
          <div className={'note' + (Math.abs(dif) < 0.01 ? ' info' : '')} style={{ marginTop: 10 }}>
            <b>Conferência do caixa:</b> o saldo dos bancos variou {brl(d.variacao_caixa)} e o movimento do banco (recebido − pago) foi {brl(resultado)}.{' '}
            {Math.abs(dif) < 0.01 ? 'Os dois batem.' : <>Diferença de <b>{brl(dif)}</b>: confira aplicações e resgates de investimento, transferências entre contas ou saldos digitados.</>}
          </div>)}

        <h3 className="rtit">Saldos – conta corrente</h3>
        <div className="grid g5" style={{ gridTemplateColumns: 'repeat(4,minmax(0,1fr))' }}>
          {d.contas.map((c) => (
            <div key={c.chave} className="rbox"><div className="lab">{c.nome}</div>
              <input type="number" step="0.01" className="rin" value={saldos[c.chave] ?? ''} onChange={(ev) => setSaldos((x) => ({ ...x, [c.chave]: ev.target.value }))} aria-label={c.nome} />
              <div className="rprint">{brl(c.valor)}</div></div>))}
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <div className="rbox" style={{ flex: 1 }}><div className="lab">Saldo caixa – {nomeRef} anterior {d.saldo_anterior_origem ? `(${d.saldo_anterior_origem})` : ''}</div>
            <input type="number" step="0.01" className="rin" value={ant} onChange={(ev) => setAnt(ev.target.value)} aria-label="Saldo anterior" /><div className="rprint">{brl(d.saldo_anterior)}</div></div>
          <div className="rbox" style={{ flex: 1 }}><div className="lab">Saldo caixa – {nomeRef} atual (soma das contas)</div><div className="val">{brl(d.saldo_atual)}</div>
            {d.variacao_caixa !== null && <div className="hint" style={{ color: d.variacao_caixa < 0 ? 'var(--bad)' : 'var(--ok)' }}>{d.variacao_caixa >= 0 ? '+' : ''}{brl(d.variacao_caixa)} no período</div>}</div>
          <button className="btn noprint" onClick={puxarSaldos} title="Preenche com o saldo de hoje de cada conta em Conciliação bancária">Usar saldos de hoje do sistema</button>
          <button className="btn pri noprint" onClick={salvar}>Salvar saldos</button>
        </div>
        <div className="sub noprint" style={{ marginTop: 6 }}>Digite os saldos dos bancos ou use o botão para trazer o saldo de hoje das contas da Conciliação bancária (bom para o período atual; nada é gravado até você salvar). O saldo do período anterior vem do relatório anterior salvo, ou digite.</div>
      </div>

      <div className="grid g2">
        <div className="card">
          <h3 className="rtit" style={{ background: '#e3e9f3' }}>Entradas – recebimentos realizados / a realizar</h3>
          <table className="t"><tbody>
            <Lin l="Em aberto (pendentes do mês + vencidos)" v={brl(e.em_aberto)} cls="strong" />
            <Lin l="Pendentes" v={brl(e.pendentes)} />
            <Lin l="Vencidos" v={brl(e.vencidos)} />
            <Lin l="Recebido novo" v={brl(e.recebido_novo)} />
            <Lin l={`A faturar – NF a gerar (${e.a_faturar_qtd} obra(s) concluída(s))`} v={brl(e.a_faturar)} />
            <Lin l={`Realizados no ${nomeRef}`} v={brl(e.realizados)} cls="strong" />
            {e.sem_previsao_qtd > 0 && <Lin l={`Sem data prevista (${e.sem_previsao_qtd} saldo(s) – programe em Contas a receber)`} v={brl(e.sem_previsao)} />}
          </tbody></table>
          {e.realizados_lista.length > 0 && <>
            <h4 style={{ margin: '12px 0 4px', fontSize: 13 }}>Recebidos no {nomeRef}</h4>
            <table className="t"><tbody>{e.realizados_lista.map((v, i) => <tr key={i}><td>{v.cliente}</td><td>{dateBR(v.data)}</td><td className="num">{brl(v.valor)}</td></tr>)}</tbody></table></>}
          <h4 style={{ margin: '12px 0 4px', fontSize: 13 }}>Vencidos</h4>
          {e.vencidos_lista.length === 0 ? <div className="sub">Nenhum lançamento vencido.</div> :
            <table className="t"><tbody>{e.vencidos_lista.map((v, i) => <tr key={i}><td>{v.cliente}</td><td>{dateBR(v.vencimento)}</td><td className="num">{brl(v.valor)}</td></tr>)}</tbody></table>}
        </div>
        <div className="card">
          <h3 className="rtit" style={{ background: '#f3e4da' }}>Saídas – pagamentos realizados</h3>
          <table className="t"><tbody>
            {s.grupos.map((g) => (
              <tr key={g.grupo}><td>{g.grupo}
                {g.valor > 0 && <div style={{ height: 6, marginTop: 4, borderRadius: 3, background: '#d9a37f', width: `${Math.max(2, (g.valor / maiorGrupo) * 100)}%` }} />}</td>
                <td className="num">{g.valor ? <>{brl(g.valor)}<div className="hint">{s.total ? Math.round((g.valor / s.total) * 100) : 0}% das saídas</div></> : ''}</td></tr>))}
            <Lin l="Total de saídas" v={brl(s.total)} cls="strong" />
          </tbody></table>
          <div className="noprint" style={{ marginTop: 8 }}><button className="btn sm" onClick={() => setDet((x) => !x)}>{det ? 'Ocultar' : 'Ver'} itens e ajustar grupos</button></div>
          {det && (s.detalhe.length === 0 ? <div className="sub" style={{ marginTop: 8 }}>Nenhum pagamento conciliado no período. Cadastre os lançamentos e importe o extrato em Conciliação bancária.</div> :
            <div className="tablewrap" style={{ marginTop: 8, maxHeight: 320 }}><table className="t"><thead><tr><th>Data</th><th>Fornecedor</th><th>Categoria</th><th>Grupo</th><th className="num">Valor</th></tr></thead><tbody>
              {s.detalhe.map((x, i) => <tr key={i}><td>{dateBR(x.data)}</td><td>{x.fornecedor}</td><td>{x.categoria}</td>
                <td><select value={x.grupo} onChange={(ev) => grupo(x.categoria, ev.target.value)}>{d.grupos_disponiveis.map((g) => <option key={g}>{g}</option>)}</select></td><td className="num">{brl(x.valor)}</td></tr>)}
            </tbody></table></div>)}
        </div>
      </div>

      <div className="card">
        <h3 className="rtit">Projetos no financeiro</h3>
        <div className="sub">Projeto encerrado no financeiro = todos os pagamentos recebidos (valor a receber zerado). Data de encerramento = último recebimento.</div>
        <div className="grid g2">
          <table className="t"><tbody>
            <Lin l={`Total ${nomeRef} anterior`} v={p.total_anterior} cls="strong" />
            <Lin l="Encerrados" v={p.encerrados} />
            <Lin l="Novos" v={p.novos} />
            <Lin l="Total atualizado" v={p.total_atualizado} cls="strong" />
            <Lin l={`MN – Manutenção (${p.mn_detalhe.manutencao} projetos + ${p.mn_detalhe.continua} contínuas)`} v={p.atualizado_por_tipo['MN']} />
            <Lin l="IE/LE – Instalação" v={p.atualizado_por_tipo['IE/LE']} />
            <Lin l="Seguro / monitoramento" v={p.atualizado_por_tipo['IMS/ISS']} />
            <Lin l="Vencido (nº de lançamentos)" v={e.vencidos_lista.length} />
          </tbody></table>
          <table className="t"><tbody>
            <tr className="strong"><td colSpan={2}>{nomeRef[0].toUpperCase() + nomeRef.slice(1)} anterior</td></tr>
            {sel(p.anterior_por_tipo).map(([k, v]) => <Lin key={'a' + k} l={k} v={v} />)}
            <tr className="strong"><td colSpan={2}>Novos</td></tr>
            {sel(p.novos_por_tipo).map(([k, v]) => <Lin key={'n' + k} l={k} v={v} />)}
            <tr className="strong"><td colSpan={2}>Encerrados</td></tr>
            {sel(p.encerrados_por_tipo).map(([k, v]) => <Lin key={'e' + k} l={k} v={v} />)}
          </tbody></table>
        </div>
      </div>

      <div className="card noprint">
        <div className="row"><div><h3 className="rtit" style={{ margin: 0 }}>Conferir projetos em aberto no financeiro</h3><div className="sub" style={{ marginTop: 4 }}>Todo projeto com saldo a receber continua aberto; só encerra quando o total recebido iguala o valor do contrato.</div></div><span className="spacer" />
          <button className="btn sm" onClick={() => setAbertos((x) => !x)}>{abertos ? 'Ocultar' : `Ver ${p.abertos_lista.length} projetos`}</button></div>
        {abertos && <div className="tablewrap" style={{ marginTop: 8, maxHeight: 360 }}><table className="t"><thead><tr><th>Tipo</th><th>Projeto</th><th className="num">Saldo a receber</th><th>Obs.</th></tr></thead><tbody>
          {p.abertos_lista.map((x, i) => <tr key={i}><td>{x.tipo}{x.sub === 'contínua' ? ' (contínua)' : ''}</td><td>{x.nome}</td><td className="num">{brl(x.saldo)}</td><td style={{ color: 'var(--warn)' }}>{x.aviso}</td></tr>)}
        </tbody></table></div>}
        <div className="row" style={{ marginTop: 10 }}><div className="sub" style={{ margin: 0 }}>Faltou algum projeto na contagem? Veja os que ficaram de fora e o motivo.</div><span className="spacer" />
          <button className="btn sm" onClick={() => setFora((x) => !x)}>{fora ? 'Ocultar' : `Ver ${p.fora_lista.length} fora da contagem`}</button></div>
        {fora && <div className="tablewrap" style={{ marginTop: 8, maxHeight: 360 }}><table className="t"><thead><tr><th>Tipo</th><th>Projeto</th><th>Motivo</th></tr></thead><tbody>
          {p.fora_lista.map((x, i) => <tr key={i}><td>{x.tipo}{x.sub === 'contínua' ? ' (contínua)' : ''}</td><td>{x.nome}</td><td>{x.motivo}</td></tr>)}
        </tbody></table></div>}
      </div>

      <div className="card">
        <h3 className="rtit">Encerrados no {nomeRef}</h3>
        <div className="grid g3">
          {['MN', 'IE/LE', 'IMS/ISS'].map((t) => (
            <div key={t}><b>{t === 'IMS/ISS' ? 'Seguro / monitoramento' : t}</b>{p.encerrados_lista[t].length === 0 ? <div className="sub">—</div> : <ul style={{ margin: '6px 0', paddingLeft: 18 }}>{p.encerrados_lista[t].map((n) => <li key={n}>{n}</li>)}</ul>}</div>))}
        </div>
        {p.novos > 0 && <><h4 style={{ margin: '12px 0 4px', fontSize: 13 }}>Novos no {nomeRef}</h4><div className="grid g3">
          {['MN', 'IE/LE', 'IMS/ISS'].map((t) => (<div key={t}><b>{t === 'IMS/ISS' ? 'Seguro / monitoramento' : t}</b><ul style={{ margin: '6px 0', paddingLeft: 18 }}>{p.novos_lista[t].map((n) => <li key={n}>{n}</li>)}</ul></div>))}</div></>}
      </div>
      {toast}
    </div>
  )
}
