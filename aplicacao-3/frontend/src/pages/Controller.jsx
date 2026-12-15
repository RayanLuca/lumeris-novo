// Relatórios › Análise Controller (30/11/2026): o agente controller-lumeris lê o pacote de números do sistema e escreve o
// relatório do mês. Só o administrador vê esta aba. Backend: controller_pacote.py (números) e controller_claude.py
// (chamada, conferência dos valores do texto contra o pacote e histórico).
import { Fragment, useEffect, useRef, useState } from 'react'
import { api, MESES_LONGOS, useApp } from '../lib'
import { BotaoImprimir, TituloImpressao } from './Relatorios'
import '../relatorios.css'

const NOME_VISAO = { TOTAL: 'Total (Iluminar + Lumeris)', ILUMINAR: 'Iluminar', LUMERIS: 'Lumeris' }
const COR = { VERDE: 'ok', AMARELO: 'warn', VERMELHO: 'bad' }

// Markdown simples (títulos, negrito, listas, tabelas, parágrafos) virando elementos React — sem HTML cru
function inline(t, k = 0) {
  const partes = String(t).split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  return partes.map((p, i) => (p.startsWith('**') && p.endsWith('**') ? <b key={k + '-' + i}>{p.slice(2, -2)}</b>
    : p.startsWith('`') && p.endsWith('`') ? <code key={k + '-' + i}>{p.slice(1, -1)}</code> : <Fragment key={k + '-' + i}>{p}</Fragment>))
}
const celulas = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())

export function Markdown({ texto }) {
  const linhas = String(texto || '').replace(/\r/g, '').split('\n')
  const out = []
  let i = 0
  while (i < linhas.length) {
    const l = linhas[i]
    if (!l.trim()) { i++; continue }
    const h = l.match(/^(#{1,4})\s+(.*)$/)
    if (h) { const N = 'h' + Math.min(h[1].length + 1, 5); out.push(<N key={i}>{inline(h[2], i)}</N>); i++; continue }
    if (/^\s*\|/.test(l) && i + 1 < linhas.length && /^\s*\|?\s*:?-{2,}/.test(linhas[i + 1])) {
      const cab = celulas(l), corpo = []
      i += 2
      while (i < linhas.length && /^\s*\|/.test(linhas[i])) { corpo.push(celulas(linhas[i])); i++ }
      out.push(<div className="tablewrap ctl-tab" key={'t' + i}><table className="tbl"><thead><tr>{cab.map((c, j) => <th key={j}>{inline(c, j)}</th>)}</tr></thead>
        <tbody>{corpo.map((r, a) => <tr key={a}>{r.map((c, j) => <td key={j} className={/^[-−+]?\s*(R\$\s*)?[-−+]?[\d.,]+\s*%?$/.test(c.replace(/\*\*/g, '')) ? 'num' : ''}>{inline(c, j)}</td>)}</tr>)}</tbody></table></div>)
      continue
    }
    if (/^\s*([-*]|\d+[.)])\s+/.test(l)) {
      const num = /^\s*\d+[.)]/.test(l), itens = []
      while (i < linhas.length && /^\s*([-*]|\d+[.)])\s+/.test(linhas[i])) { itens.push(linhas[i].replace(/^\s*([-*]|\d+[.)])\s+/, '')); i++ }
      const L = num ? 'ol' : 'ul'
      out.push(<L key={'l' + i}>{itens.map((t, j) => <li key={j}>{inline(t, j)}</li>)}</L>)
      continue
    }
    const par = []
    while (i < linhas.length && linhas[i].trim() && !/^(#{1,4}\s|\s*\||\s*([-*]|\d+[.)])\s+)/.test(linhas[i])) { par.push(linhas[i]); i++ }
    out.push(<p key={'p' + i}>{inline(par.join(' '), i)}</p>)
  }
  return <div className="ctl-md">{out}</div>
}

export default function Controller() {
  const { visao, meta } = useApp()
  // mês e ano: os do topo (Ano / Fechamento), como nos outros relatórios
  const ano = Number(meta.params.ano) || new Date().getFullYear()
  const mes = Number(meta.params.mes_fechamento) || new Date().getMonth() + 1
  const [info, setInfo] = useState(null), [erro, setErro] = useState('')
  const [st, setSt] = useState(null)            // análise em andamento
  const [atual, setAtual] = useState(null)      // análise aberta
  const timer = useRef(null)

  const carregar = (abrirId) => api('controller').then((r) => {
    setInfo(r)
    const id = abrirId || r.historico?.[0]?.id
    if (id) api('controller?id=' + id).then(setAtual).catch((e) => setErro(e.message))
  }).catch((e) => setErro(e.message))
  useEffect(() => { carregar(); return () => clearTimeout(timer.current) }, [])

  const acompanhar = (job, t0) => {
    timer.current = setTimeout(() => api('controller?job=' + job).then((r) => {
      if (r.status === 'rodando') { setSt({ ...r, seg: Math.round((Date.now() - t0) / 1000) }); acompanhar(job, t0) }
      else if (r.status === 'pronto') { setSt(null); carregar(r.id) }
      else setSt(r)
    }).catch((e) => setSt({ status: 'erro', erro: e.message })), 4000)
  }
  const hoje = new Date()
  const aberto = ano > hoje.getFullYear() || (ano === hoje.getFullYear() && mes >= hoje.getMonth() + 1)
  const gerar = () => {
    setSt({ status: 'rodando', seg: 0, etapa: 'começando' })
    api('controller', { method: 'POST', body: { visao, ano, mes } }).then((r) => acompanhar(r.job, Date.now()))
      .catch((e) => setSt({ status: 'erro', erro: e.message }))
  }

  if (erro) return <div className="err">{erro}</div>
  if (!info) return <div className="empty">Carregando…</div>
  const rodando = st?.status === 'rodando'
  const v = atual?.verificacao || {}
  const titulo = atual ? `Análise Controller · ${MESES_LONGOS[atual.mes - 1]}/${atual.ano} · ${NOME_VISAO[atual.visao] || atual.visao}` : 'Análise Controller'

  return (
    <div className="ctl">
      <div className="card noprint ctl-barra ctl-topo">
        <div className="ctl-gerar">
          <span>Análise de <b>{MESES_LONGOS[mes - 1]}/{ano}</b> · <b>{NOME_VISAO[visao] || visao}</b>
            <span className="muted"> (mês, ano e empresa escolhidos no topo)</span>
            {aberto && <span className="ctl-sit warn" style={{ marginLeft: 8 }}>mês em andamento</span>}</span>
          <button className="btn gold" onClick={gerar} disabled={rodando || !info.disponivel}>
            {rodando ? `Gerando… ${st.seg || 0}s` : 'Gerar análise'}</button>
        </div>
        {!info.disponivel && <div className="err">{info.motivo}</div>}
        {rodando && <div className="muted">Etapa: {st.etapa}. Costuma levar de 2 a 6 minutos. O sistema calcula os números; o controller só os interpreta.</div>}
        {st?.status === 'erro' && <div className="err">{st.erro}</div>}
        {info.historico?.length > 0 && <div className="ctl-hist">
          <span className="muted">Análises anteriores:</span>
          <select value={atual?.id || ''} onChange={(e) => api('controller?id=' + e.target.value).then(setAtual).catch((x) => setErro(x.message))}>
            {info.historico.map((h) => <option key={h.id} value={h.id}>
              {MESES_LONGOS[h.mes - 1]}/{h.ano} · {NOME_VISAO[h.visao] || h.visao} · gerada em {h.criado_em.slice(8, 10)}/{h.criado_em.slice(5, 7)} {h.criado_em.slice(11, 16)}{h.situacao ? ' · ' + h.situacao : ''}</option>)}
          </select>
          {atual && <BotaoImprimir />}
        </div>}
      </div>

      {!atual && !rodando && <div className="empty">Nenhuma análise ainda. Escolha o mês e clique em <b>Gerar análise</b>.</div>}

      {atual && <div className="card ctl-rel" data-imp="livre">
        <TituloImpressao>{titulo}</TituloImpressao>
        <div className="ctl-cab">
          <div><b>{titulo}</b><small className="muted">Gerada em {atual.criado_em.slice(8, 10)}/{atual.criado_em.slice(5, 7)}/{atual.criado_em.slice(0, 4)} às {atual.criado_em.slice(11, 16)}
            {atual.autor ? ' por ' + atual.autor : ''}{atual.duracao_s ? ` · ${Math.round(atual.duracao_s / 60) || 1} min` : ''}</small></div>
          <span className="ctl-selos">
            {atual.meta?.mes_em_andamento && <span className="ctl-sit warn">MÊS EM ANDAMENTO · dia {atual.meta.dias_decorridos_no_mes} de {atual.meta.dias_no_mes}</span>}
            {atual.situacao && <span className={'ctl-sit ' + (COR[atual.situacao] || '')}>{atual.situacao}</span>}
          </span>
        </div>
        {atual.meta?.mes_em_andamento && <div className="note warn" style={{ marginBottom: 8 }}>
          Esta análise foi gerada com o mês ainda aberto: receita, custos e extrato estão incompletos. Use para acompanhar caixa e
          projeção; a análise oficial do mês é a gerada depois do fechamento.</div>}
        <div className={'note ' + (v.sem_origem?.length || v.rotulo_a_conferir?.length ? 'warn' : 'ok')}>
          Conferência automática: {v.conferidos ?? 0} de {v.total ?? 0} valores em R$ e % do texto foram encontrados nos números do sistema.
          {v.sem_origem?.length > 0 && <> Os valores abaixo não têm origem direta no sistema: confira antes de usar.</>}
          {v.rotulo_a_conferir?.length > 0 && <> {v.rotulo_a_conferir.length} valor(es) existem no sistema, mas com outro nome: confira o rótulo no fim da análise.</>}
        </div>
        <Markdown texto={atual.resposta} />
        {v.sem_origem?.length > 0 && <div className="ctl-sem">
          <h4>Valores sem origem direta nos números do sistema</h4>
          <ul>{v.sem_origem.map((s, i) => <li key={i}><b>{s.valor}</b> · <span className="muted">…{s.trecho}…</span></li>)}</ul>
        </div>}
        {v.rotulo_a_conferir?.length > 0 && <div className="ctl-sem">
          <h4>Valores com rótulo a conferir (o número existe no sistema com outro nome)</h4>
          <ul>{v.rotulo_a_conferir.map((s, i) => <li key={i}><b>{s.valor}</b> · <span className="muted">…{s.trecho}…</span> · no sistema: {s.no_pacote}</li>)}</ul>
        </div>}
        {atual.limitacoes?.length > 0 && <div className="ctl-lim">
          <h4>Limitações dos dados usados</h4>
          <ul>{atual.limitacoes.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </div>}
        <p className="muted ctl-rodape">Os números vêm do ERP (DRE, KPIs, Fluxo de Planejamento, DRE Contábil, Banco e projetos), calculados antes da análise.
          O texto é do agente controller-lumeris (Claude) e não substitui o contador nas questões fiscais.</p>
      </div>}
    </div>
  )
}
