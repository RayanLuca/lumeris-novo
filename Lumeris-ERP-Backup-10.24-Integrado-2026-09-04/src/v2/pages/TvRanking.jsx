// Painel da TV do escritório (8/12/2026), no padrão do ERP oficial: tela cheia, sem menu, foto de usina ao fundo,
// relógio, meta, indicadores, pódio e (TV mês) as três dezenas com os vendedores; (TV ano) o mês a mês.
// Abre por Rank Vendas › TV mês / TV ano (#tv/mes/2026-12 ou #tv/ano/2026) e se atualiza sozinho a cada minuto.
import { useEffect, useState } from 'react'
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

export default function TvRanking({ rota }) {
  const [, modo0, per0] = rota.split('/')
  const modo = modo0 === 'ano' ? 'ano' : 'mes'
  const hoje = new Date()
  const periodo = per0 || (modo === 'ano' ? String(hoje.getFullYear()) : `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`)
  const [d, setD] = useState(null), [erro, setErro] = useState('')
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
