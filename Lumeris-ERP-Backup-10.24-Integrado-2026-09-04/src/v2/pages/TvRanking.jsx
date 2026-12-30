// Painel da TV do escritório (8/12/2026), no padrão do ERP oficial: tela cheia, sem menu, foto de usina ao fundo,
// relógio, meta, indicadores, pódio e (TV mês) as três dezenas com os vendedores; (TV ano) o mês a mês.
// Abre por Rank Vendas › TV mês / TV ano (#tv/mes/2026-12 ou #tv/ano/2026) e se atualiza sozinho a cada minuto.
import { useEffect, useRef, useState } from 'react'
import { api, brl, MESES, MESES_LONGOS } from '../lib'
import fundoTv from '../tema/tv-fundo.jpg'
import logoTv from '../tema/logo-tv.jpeg'

const ATUALIZA_MS = 60000
const pct = (v) => (v === null || v === undefined ? '–' : `${Number(v).toFixed(1).replace('.', ',')}%`)
const curto = (v) => (v >= 1e6 ? `R$ ${(v / 1e6).toFixed(2).replace('.', ',')} mi` : v >= 1e3 ? `R$ ${(v / 1e3).toFixed(1).replace('.', ',')} mil` : brl(v))
const iniciais = (n) => String(n || '').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase()

function Relogio() {
  const [agora, setAgora] = useState(new Date())
  useEffect(() => { const t = setInterval(() => setAgora(new Date()), 15000); return () => clearInterval(t) }, [])
  const dia = agora.toLocaleDateString('pt-BR', { weekday: 'long' })
  return <div className="tv-relogio"><b>{agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</b>
    <small>{dia.charAt(0).toUpperCase() + dia.slice(1)} · {agora.toLocaleDateString('pt-BR')}</small></div>
}

function Podio({ r, lugar }) {
  const cls = lugar === 1 ? 'ouro' : lugar === 2 ? 'prata' : 'bronze'
  return <div className={`tv-podio-vaga ${cls}${lugar === 1 ? ' primeiro' : ''}`}>
    <div className="tv-podio-card">
      <span className="tv-lugar">{lugar}º</span>
      {lugar === 1 && <span className="tv-coroa" aria-hidden="true">♛</span>}
      {r ? <>
        <div className="tv-avatar">{iniciais(r.vendedor)}</div>
        <h2>{r.vendedor}</h2>
        <div className="tv-podio-valor">{brl(r.valor)}</div>
        {r.meta > 0 && <div className={'tv-podio-meta' + (r.pct_meta >= 100 ? ' batida' : '')}>{pct(r.pct_meta)} da meta individual</div>}
        <small>{r.vendas} venda(s) · {r.propostas} proposta(s) · conversão {r.conversao.toFixed(0)}%</small>
      </> : <h2 className="vazio">Aguardando vendas</h2>}
    </div>
    <div className="tv-podio-base" />
  </div>
}

function Dezena({ z }) {
  return <section className={`tv-dezena ${z.situacao.replace(' ', '-')}`}>
    <header><b>{z.nome.toUpperCase()}</b><span>Dias {z.inicio} a {z.fim}</span>
      <strong>{z.meta ? pct(z.pct) : brl(z.vendido)}</strong></header>
    {z.meta > 0 && <div className="tv-barra"><i style={{ width: `${Math.max(0, Math.min(100, z.pct))}%` }} /></div>}
    <div className="tv-dezena-sub">{brl(z.efetivo)}{z.meta > 0 && <> de {brl(z.meta)}</>}{z.veio_da_anterior > 0 && <em> · +{curto(z.veio_da_anterior)} da dezena anterior</em>}</div>
    <div className="tv-tab">
      <div className="tv-tab-cab"><span>Vendedor</span><span>Propostas</span><span>Vendas</span><span>Conversão</span><span>Faturamento</span></div>
      {z.vendedores.slice(0, 6).map((v) => <div key={v.vendedor} className={'tv-tab-linha' + (v.conversao >= 30 ? ' bom' : '')}>
        <span title={v.vendedor}>{v.vendedor}</span><span>{v.propostas}</span><span>{v.vendas}</span><b>{v.conversao.toFixed(0)}%</b><b title={v.meta ? `meta ${brl(v.meta)}` : undefined}>{curto(v.valor)}{v.meta > 0 && <small className={v.pct_meta >= 100 ? 'tv-ok' : ''}> {pct(v.pct_meta)}</small>}</b></div>)}
      {z.vendedores.length === 0 && <div className="tv-tab-vazio">Sem movimento nesta dezena</div>}
    </div>
  </section>
}

// Calendário de serviços da TV Mês (30/12/2026), igual ao da aplicação antiga:
// grade seg–dom, serviços e afazeres da Agenda por dia, verde confirmada,
// amarelo incerta, vermelho sem data, contadores, lista lateral com rolagem
// automática e clique no dia abrindo os detalhes.
const TVCAL_STATUS = { confirmada: 'scheduled', incerta: 'uncertain', sem_data: 'pending' }
const TVCAL_ROTULO = { scheduled: 'Data confirmada', uncertain: 'Data incerta', pending: 'Sem data' }
const dataBR = (iso) => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : 'Data ainda não definida'

function CalendarioTv({ periodo, itens, rotulo }) {
  const [diaAberto, setDiaAberto] = useState(null)
  const listaRef = useRef(null), posRef = useRef(0)
  useEffect(() => { // rolagem automática lenta da lista lateral, como na antiga
    let frame, ultimo = 0, pausaAte = 0
    const passo = (t) => {
      const el = listaRef.current
      if (el && !document.hidden) {
        const max = Math.max(0, el.scrollHeight - el.clientHeight)
        if (max > 0) {
          if (!ultimo) ultimo = t
          const dt = Math.min(0.12, Math.max(0, (t - ultimo) / 1000)); ultimo = t
          if (posRef.current >= max) {
            el.scrollTop = max
            if (!pausaAte) pausaAte = t + 1200
            if (t >= pausaAte) { posRef.current = 0; pausaAte = 0; el.scrollTop = 0 }
          } else { posRef.current = Math.min(max, posRef.current + dt * 9); el.scrollTop = posRef.current }
        }
      } else ultimo = t
      frame = requestAnimationFrame(passo)
    }
    frame = requestAnimationFrame(passo)
    return () => cancelAnimationFrame(frame)
  }, [itens])
  const [ano, mes] = periodo.split('-').map(Number)
  const primeiro = (new Date(ano, mes - 1, 1).getDay() + 6) % 7
  const diasMes = new Date(ano, mes, 0).getDate()
  const celulas = Math.ceil((primeiro + diasMes) / 7) * 7
  const hojeIso = new Date().toLocaleDateString('en-CA')
  const porDia = new Map()
  // Serviço agendado para vários dias aparece em cada um deles (igual à antiga)
  for (const it of itens) for (const dia of (it.datas?.length ? it.datas : [it.data])) {
    if (!dia || !dia.startsWith(periodo)) continue
    if (!porDia.has(dia)) porDia.set(dia, [])
    porDia.get(dia).push(it)
  }
  const conta = (c) => itens.filter((i) => i.certeza === c && i.aberto !== false).length
  const nome = (it) => it.titulo || it.projeto || it.cliente || 'Serviço'
  const detalhes = diaAberto ? (porDia.get(diaAberto) || []) : []
  return <div className="tvcal-shell">
    <header className="tvcal-header">
      <div className="tvcal-brand"><img src={logoTv} alt="Lumeris Engenharia" /></div>
      <div className="tvcal-title"><span>PLANEJAMENTO OPERACIONAL</span><h1>CALENDÁRIO DE <b>SERVIÇOS</b></h1><strong>{rotulo}</strong></div>
      <div className="tvcal-clock"><Relogio /><i>ALTERNÂNCIA TV · 30 SEG</i></div>
    </header>
    <main className="tvcal-main">
      <section className="tvcal-calendar-panel">
        <div className="tvcal-calendar-heading"><div><h2>Agenda do mês</h2><p>Serviços e afazeres previstos por dia de execução</p></div>
          <div className="tvcal-summary"><span className="tvcal-summary-green"><b>{conta('confirmada')}</b> confirmados</span>
            <span className="tvcal-summary-yellow"><b>{conta('incerta')}</b> incertos</span>
            <span className="tvcal-summary-red"><b>{conta('sem_data')}</b> sem data</span></div></div>
        <div className="tvcal-grid">
          <div className="tvcal-weekdays">{['SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB', 'DOM'].map((d) => <div key={d} className="tvcal-weekday">{d}</div>)}</div>
          <div className="tvcal-days" style={{ '--tvcal-weeks': celulas / 7 }}>
            {Array.from({ length: celulas }, (_, i) => {
              const dia = i - primeiro + 1
              if (dia < 1 || dia > diasMes) return <div key={i} className="tvcal-day tvcal-day-empty" aria-hidden="true" />
              const iso = `${periodo}-${String(dia).padStart(2, '0')}`
              const evs = porDia.get(iso) || []
              return <button key={iso} type="button" className={'tvcal-day tvcal-day-button' + (iso === hojeIso ? ' tvcal-today' : '')}
                onClick={() => setDiaAberto(iso)} aria-label={`Abrir detalhes de ${dataBR(iso)}`}>
                <span className="tvcal-day-number">{dia}{iso === hojeIso && <span>HOJE</span>}</span>
                <span className="tvcal-events">{evs.slice(0, 3).map((it) => <span key={it.id} className={`tvcal-event tvcal-${TVCAL_STATUS[it.certeza]}`}
                  title={`${nome(it)} · ${it.tipo}`}>
                  <b>{it.hora ? `${it.hora} ` : ''}{nome(it)}</b>
                  <small>{it.tipo}{it.certeza === 'incerta' ? ' · INCERTA' : ''}</small>
                  {it.cliente && <small className="tvcal-event-customer">Cliente: {it.cliente}</small>}</span>)}
                  {evs.length > 3 && <small className="tvcal-more">+{evs.length - 3} serviço(s)</small>}</span>
                <span className="tvcal-day-open-hint">Ver detalhes</span></button>
            })}
          </div>
        </div>
        <div className="tvcal-legend"><span><i className="green" /> Data confirmada</span><span><i className="yellow" /> Data incerta</span><span><i className="red" /> Sem data definida</span></div>
      </section>
      <aside className="tvcal-sidebar">
        <div className="tvcal-sidebar-header"><div><span>VISÃO GERAL</span><h2>Projetos e serviços</h2></div><strong>{itens.length}</strong></div>
        <div className="tvcal-sidebar-list" ref={listaRef}
          onScroll={(e) => { posRef.current = e.currentTarget.scrollTop }}>
          {itens.length ? itens.map((it) => { const st = TVCAL_STATUS[it.certeza]; return <article key={it.id} className={`tvcal-project tvcal-project-${st}`}>
            <span className="tvcal-status-dot" aria-hidden="true" />
            <div className="tvcal-project-copy"><strong>{nome(it)}</strong>
              <small>{it.tipo}{it.cliente && it.titulo ? ` · ${it.responsavel || it.cliente}` : it.cliente ? ` · ${it.cliente}` : ''}</small>
              <small className="tvcal-project-date">{it.hora ? `${it.hora} · ` : ''}{dataBR(it.data)}{it.datas?.length > 1 ? ` +${it.datas.length - 1} dia(s)` : ''} · {it.status}</small></div>
            <span className="tvcal-status-label">{TVCAL_ROTULO[st]}</span></article> })
            : <div className="tvcal-empty">Nenhum projeto ou serviço cadastrado.</div>}
        </div>
      </aside>
    </main>
    <footer className="tvcal-footer"><span>LUMERIS ENGENHARIA</span><strong>FOCO <i>/</i> PLANEJAMENTO <i>/</i> RESULTADOS</strong></footer>
    {diaAberto && <div className="tvcal-details-overlay" onClick={() => setDiaAberto(null)}>
      <section className="tvcal-details-dialog" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <header className="tvcal-details-header"><div><span>DETALHES DA AGENDA</span>
          <h2>{new Date(`${diaAberto}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}</h2>
          <p>{detalhes.length} {detalhes.length === 1 ? 'serviço previsto' : 'serviços previstos'}</p></div>
          <button type="button" className="tvcal-details-close" aria-label="Fechar detalhes" onClick={() => setDiaAberto(null)}>×</button></header>
        <div className="tvcal-details-list">{detalhes.length ? detalhes.map((it) => <article key={it.id}
          className={'tvcal-detail-card' + (it.certeza === 'incerta' ? ' tvcal-detail-incerta' : '')}>
          <div className="tvcal-detail-card-head"><span className="tvcal-detail-status-dot" />
            <div><h3>{nome(it)}</h3><p>{it.tipo}</p></div>
            <span className="tvcal-detail-status-label">{it.certeza === 'incerta' ? 'DATA INCERTA' : 'DATA CONFIRMADA'}</span></div>
          <div className="tvcal-detail-fields">
            <div><small>Cliente</small><strong>{it.cliente || '—'}</strong></div>
            <div><small>Projeto</small><strong>{it.projeto || nome(it)}</strong></div>
            <div><small>Equipe / responsável</small><strong>{it.responsavel || 'Não definido'}</strong></div>
            <div><small>Status do serviço</small><strong>{it.status}</strong></div>
            <div className="tvcal-detail-notes"><small>Observações</small><p>{it.obs || 'Nenhuma observação cadastrada.'}</p></div>
          </div></article>)
          : <div className="tvcal-detail-empty"><strong>Nenhum serviço agendado para este dia.</strong><span>Escolha outro dia do calendário para consultar os serviços previstos.</span></div>}</div>
        <footer className="tvcal-details-footer"><span><i /> Confirmada</span><span><i className="yellow" /> Incerta</span>
          <button type="button" className="tvcal-details-close-btn" onClick={() => setDiaAberto(null)}>Fechar</button></footer>
      </section></div>}
  </div>
}


export default function TvRanking({ rota }) {
  const [, modo0, per0] = rota.split('/')
  const modo = modo0 === 'ano' ? 'ano' : 'mes'
  const hoje = new Date()
  const periodo = per0 || (modo === 'ano' ? String(hoje.getFullYear()) : `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`)
  const [d, setD] = useState(null), [erro, setErro] = useState(''), [calendario, setCalendario] = useState(false)
  useEffect(() => { if (modo !== 'mes') return; const t = setInterval(() => { if (!document.hidden) setCalendario((v) => !v) }, 30000); return () => clearInterval(t) }, [modo])
  useEffect(() => {
    let vivo = true
    const carregar = () => { if (document.hidden) return; api(`crm/rank/tv?modo=${modo}&periodo=${periodo}`).then((x) => { if (vivo) { setD(x); setErro('') } }).catch((e) => vivo && setErro(e.message)) }
    carregar()
    const t = setInterval(carregar, ATUALIZA_MS)
    document.addEventListener('visibilitychange', carregar)
    return () => { vivo = false; clearInterval(t); document.removeEventListener('visibilitychange', carregar) }
  }, [modo, periodo])
  useEffect(() => {
    const titulo = document.title
    document.title = `Ranking de vendas - ${modo === 'ano' ? 'TV Ano' : 'TV Mês'}`
    document.documentElement.classList.add('modo-tv')
    return () => { document.title = titulo; document.documentElement.classList.remove('modo-tv') }
  }, [modo])
  const rotulo = modo === 'ano' ? periodo : `${MESES_LONGOS[Number(periodo.slice(5, 7)) - 1]} ${periodo.slice(0, 4)}`
  const tela = (conteudo) => <main className={`tv-tela tv-modo-${modo}`}>
    <img className="tv-fundo" src={fundoTv} alt="" aria-hidden="true" />
    <div className="tv-veu" aria-hidden="true" />
    {conteudo}
  </main>
  if (!d) return tela(<div className="tv-carregando">{erro || 'Carregando o ranking…'}</div>)
  if (modo === 'mes' && calendario) return tela(<CalendarioTv periodo={periodo} itens={d.calendario || []} rotulo={rotulo} />)
  const rk = d.ranking.filter((r) => r.valor > 0.009 || r.vendas > 0)
  const m = d.meta || {}
  return tela(<>
    <header className="tv-cab">
      <div className="tv-marca"><img src={logoTv} alt="Lumeris Engenharia" /></div>
      <div className="tv-titulo"><h1><span className="tv-coroa-titulo" aria-hidden="true">♛</span> RANKING <b>DE VENDAS</b></h1>
        <div className="tv-periodo"><small>{modo === 'ano' ? 'ANO DE REFERÊNCIA' : 'MÊS DE REFERÊNCIA'}</small><strong>{rotulo.toUpperCase()}</strong></div></div>
      <div className="tv-dir">
        <Relogio />
        {m.meta > 0 ? <div className={'tv-meta' + (m.pct >= 100 ? ' batida' : '')}>
          <div><span>{modo === 'ano' ? 'Meta do ano atingida' : 'Meta mensal atingida'}</span><strong>{pct(m.pct)}</strong></div>
          <div className="tv-barra"><i style={{ width: `${Math.max(0, Math.min(100, m.pct || 0))}%` }} /></div>
          <small>{brl(m.vendido)} de {brl(m.meta)}{m.pct > 100 && ` · superada em ${pct(m.pct - 100)}`}</small>
        </div> : <div className="tv-meta faltando"><strong>Meta {modo === 'ano' ? 'do ano' : 'mensal'} não definida</strong><small>Cadastre a meta no Rank Vendas</small></div>}
      </div>
    </header>
    <section className="tv-kpis">
      <div><span>Faturamento</span><b>{brl(d.kpis.faturamento)}</b></div>
      <div><span>Vendas fechadas</span><b>{d.kpis.vendas}</b></div>
      <div><span>Propostas geradas</span><b>{d.kpis.propostas}</b></div>
      <div><span>Taxa de conversão</span><b>{d.kpis.conversao.toFixed(1).replace('.', ',')}%</b></div>
      <div><span>Vendedores com venda</span><b>{d.kpis.vendedores}</b></div>
    </section>
    <section className="tv-podio" aria-label="Pódio dos três primeiros vendedores">
      <Podio r={rk[1]} lugar={2} /><Podio r={rk[0]} lugar={1} /><Podio r={rk[2]} lugar={3} />
    </section>
    {modo === 'mes'
      ? <section className="tv-dezenas">{d.dezenas.map((z) => <Dezena key={z.numero} z={z} />)}</section>
      : <section className="tv-ano">
        <div className="tv-meses">{d.meses.map((x) => { const alto = Math.max(1, ...d.meses.map((y) => Math.max(y.vendido, y.meta))); return <div key={x.mes} className={'tv-mes' + (x.meta && x.vendido >= x.meta ? ' batida' : '')}>
          <div className="tv-mes-col"><i style={{ height: `${x.vendido / alto * 100}%` }} />{x.meta > 0 && <u style={{ bottom: `${x.meta / alto * 100}%` }} />}</div>
          <b>{x.vendido ? curto(x.vendido) : '–'}</b><span>{MESES[x.mes - 1].toUpperCase()}</span></div> })}</div>
        <div className="tv-tab tv-tab-ano">
          <div className="tv-tab-cab"><span>#</span><span>Vendedor</span><span>Propostas</span><span>Vendas</span><span>Conversão</span><span>Faturamento</span></div>
          {d.ranking.slice(0, 8).map((v) => <div key={v.vendedor} className="tv-tab-linha"><span>{v.posicao}º</span><span>{v.vendedor}</span><span>{v.propostas}</span><span>{v.vendas}</span><b>{v.conversao.toFixed(0)}%</b><b title={v.meta ? `meta ${brl(v.meta)}` : undefined}>{curto(v.valor)}{v.meta > 0 && <small className={v.pct_meta >= 100 ? 'tv-ok' : ''}> {pct(v.pct_meta)}</small>}</b></div>)}
        </div>
      </section>}
    <footer className="tv-rodape"><span>LUMERIS ENGENHARIA</span><strong>FOCO <i>/</i> PLANEJAMENTO <i>/</i> RESULTADOS</strong>
      <small>{erro ? `Sem conexão: ${erro}` : `Atualizado às ${new Date(d.atualizado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`}</small></footer>
  </>)
}
