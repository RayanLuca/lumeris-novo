// Painel executivo (tela de entrada dos Relatórios desde que o Resumo saiu, 23/11/2026): junta resumo, DRE, KPIs, fluxo, contas e projetos numa tela só (a previsão de 12 meses saiu em 23/11/2026).
// Os dados vêm das mesmas APIs das outras telas; o desenho fica em lib/painelExec.js.
import { useEffect, useRef, useState } from 'react'
import { api, MESES_LONGOS, useApp } from '../lib'
import { montarPainel } from '../lib/painelExec'
import PainelDetalhe from '../components/PainelDetalhe'

async function carregar(visao, ano) {
  const qs = `visao=${visao}&ano=${ano}`
  const [res, dre, kp, fx, ct, inst, man, bancos] = await Promise.all([
    api(`resumo?${qs}`), api(`dre?${qs}`), api(`kpis?${qs}`), api(`fluxo?${qs}`),
    api('contas'), api('instalacao'), api('manutencao'), api('banco/contas')])
  const proj = (lista, tipo, campoSt) => lista.filter((r) => Number(r.venda_valor) > 0).map((r) => ({
    tipo, id: r.id_projeto, cli: r.cliente, venda: r.venda_valor, margem: r.margem ?? null, st: String(r[campoSt] || '').toUpperCase(), emp: r.empresa }))
  return {
    hoje: ct.hoje, ano: res.ano, mesFech: res.mes_fechamento,
    v: {
      resumo: res,
      dre: dre.linhas.filter((l) => l.valores).map((l) => ({ t: l.tipo, c: l.codigo, n: l.nome, v: l.valores })),
      kpis: Object.fromEntries(kp.itens.map((k) => [k.chave, { v: k.valores, acum: k.acum, fech: k.fechamento }])),
      fluxo: fx,
    },
    contas: ct.itens.filter((i) => i.status !== 'Baixado' && !i.sem_valor).map((i) => ({ tipo: i.tipo, d: i.descricao, cli: i.cliente, v: i.valor, data: i.data_efetiva, st: i.status, emp: i.empresa })),
    projetos: [...proj(inst, 'Instalação', 'status_projeto'), ...proj(man, 'Manutenção', 'status_fin')],
    bancos: bancos.filter((c) => c.ativa).map((c) => ({ nome: c.nome, emp: c.empresa, saldo: c.saldo, pend: c.pendentes })),
  }
}

export default function Painel() {
  const { visao, ano, mesFech, refreshKey, go } = useApp()
  const [d, setD] = useState(null)
  const [erro, setErro] = useState('')
  const [mes, setMes] = useState(mesFech - 1)
  const host = useRef(null), painel = useRef(null)
  const [det, setDet] = useState(null)        // cartão aberto: rb | lb | ebitda | ll | ml
  // o painel é desenhado dentro de um Shadow DOM: o cartão clicado vem pelo caminho do evento
  const abrirDet = (e) => { if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return; const el = e.nativeEvent.composedPath().find((x) => x.dataset && x.dataset.det); if (el) { e.preventDefault(); setDet(el.dataset.det) } }

  useEffect(() => { setMes(mesFech - 1) }, [mesFech, ano])
  useEffect(() => {
    let vivo = true
    carregar(visao, ano).then((r) => { if (vivo) { setD(r); setErro('') } }).catch((e) => vivo && setErro(e.message))
    return () => { vivo = false }
  }, [visao, ano, refreshKey])
  useEffect(() => {
    if (!d || !host.current) return
    if (!painel.current) painel.current = montarPainel(host.current)
    const m = Math.min(mes, d.mesFech - 1)
    const desenhar = () => painel.current.render(d, visao, m, setMes)
    desenhar()
    let t, larg = host.current.clientWidth      // só redesenha quando a largura muda (a altura muda a cada desenho)
    const ro = new ResizeObserver(() => { const w = host.current ? host.current.clientWidth : larg; if (w === larg) return; larg = w; clearTimeout(t); t = setTimeout(desenhar, 150) })
    ro.observe(host.current)
    return () => { ro.disconnect(); clearTimeout(t) }
  }, [d, mes, visao])

  if (erro) return <div className="err">{erro}</div>
  return (
    <>
      <div className="barra noprint">
        <p className="hint" style={{ margin: 0, flex: 1 }}>Visão única do resultado, caixa, contas e projetos. Clique num cartão do resultado para ver a conta e os projetos que somam o valor, ou num mês de qualquer gráfico para analisar aquele mês.</p>
        {d && <label className="row" style={{ gap: 6 }}>Mês analisado
          <select value={Math.min(mes, d.mesFech - 1)} onChange={(e) => setMes(Number(e.target.value))}>
            {MESES_LONGOS.slice(0, d.mesFech).map((n, i) => <option key={n} value={i}>{n}/{d.ano}</option>)}
          </select></label>}
        <button className="btn gold" onClick={() => go('relatorio')}>Relatório semanal / mensal</button>
        <button className="btn" onClick={() => window.print()}>Imprimir / PDF</button>
      </div>
      {!d && <div className="empty">Carregando o painel…</div>}
      <div ref={host} style={{ marginTop: 12 }} onClick={abrirDet} onKeyDown={abrirDet} />
      {det && d && <PainelDetalhe tipo={det} visao={visao} ano={d.ano} mes={Math.min(mes, d.mesFech - 1)} onClose={() => setDet(null)} />}
    </>
  )
}
