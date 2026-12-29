// Acompanhamento do projeto (29/12/2026, pedido do Rayan): selecionar o
// projeto em Clientes abre esta tela com tudo que está acontecendo —
// etapa, linha do tempo, agenda, materiais, entrega, documentos e
// histórico — sem a parte financeira, para a equipe inteira controlar
// o processo. Os dados vêm de GET acompanhamento (servidor monta só o
// operacional); aqui também não entra nenhum valor.
import { useEffect, useState } from 'react'
import { api, dateBR, useApp } from '../lib'
import './AcompanhamentoProjeto.css'

const ROT_ENTREGA = {
  pendente: 'Pendente', em_preenchimento: 'Em preenchimento',
  gerada: 'Gerada', ja_entregue: 'Já entregue (baixa manual)',
}
const Vazio = ({ children }) => <div className="aco-vazio">{children}</div>
const Linha = ({ rotulo, children }) => children
  ? <div className="aco-linha"><span>{rotulo}</span><strong>{children}</strong></div> : null

export default function AcompanhamentoProjeto({ tab, id, onVoltar }) {
  const { go } = useApp()
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  useEffect(() => {
    let vivo = true
    setD(null); setErro('')
    api(`acompanhamento?tab=${encodeURIComponent(tab)}&id=${encodeURIComponent(id)}`)
      .then((r) => { if (vivo) setD(r) })
      .catch((e) => { if (vivo) setErro(e.message) })
    return () => { vivo = false }
  }, [tab, id])

  if (erro) return <div className="aco-pagina">
    <button className="btn" onClick={onVoltar}>← Voltar aos clientes</button>
    <div className="err" style={{ marginTop: 12 }}>{erro}</div></div>
  if (!d) return <div className="aco-pagina">
    <button className="btn" onClick={onVoltar}>← Voltar aos clientes</button>
    <div className="aco-carregando"><div className="cli-spinner" aria-hidden="true" />Carregando o acompanhamento…</div></div>

  const p = d.projeto, c = d.cliente, pode = d.pode || {}
  const proximos = d.agenda.filter((a) => a.data >= new Date().toISOString().slice(0, 10))
  return (
    <div className="aco-pagina">
      <header className="aco-hero">
        <button className="btn sm aco-voltar" onClick={onVoltar}>← Voltar aos clientes</button>
        <span className="aco-eyebrow">Acompanhamento do projeto</span>
        <h2><span className="aco-codigo">{p.codigo}</span>{p.nome ? ` · ${p.nome}` : ''}</h2>
        <p>{p.tipo}{c ? ` · ${c.codigo ? `${c.codigo} · ` : ''}${c.nome}` : ' · sem cliente ligado'}
          {c && c.cidade ? ` · ${c.cidade}${c.uf ? `/${c.uf}` : ''}` : ''}</p>
        <div className="aco-selos">
          <span className="badge info">Etapa atual: {p.etapa_rotulo}</span>
          <span className="badge">Entrega técnica: {ROT_ENTREGA[d.entrega.estado] || d.entrega.estado}</span>
          {p.inicio && <span className="badge">Início {dateBR(p.inicio)}</span>}
          {p.conclusao && <span className="badge ok">Concluído {dateBR(p.conclusao)}</span>}
          {p.vigencia_fim && <span className="badge">Vigência até {dateBR(p.vigencia_fim)}</span>}
        </div>
        <div className="aco-acoes">
          {pode.cadastro && <button className="btn sm" onClick={() => go(`${d.tela}/${d.id}`)}>Abrir cadastro do projeto</button>}
          {pode.status && d.tab === 'instalacao' && <button className="btn sm" onClick={() => go('visaogeral')}>Status dos Projetos</button>}
          {pode.agenda && <button className="btn sm" onClick={() => go('agenda')}>Agenda</button>}
          {pode.estoque && <button className="btn sm" onClick={() => go('estoque')}>Estoque</button>}
          {pode.entregas && <button className="btn sm" onClick={() => go('entregas')}>Entrega técnica</button>}
          {pode.crm && <button className="btn sm" onClick={() => go('crm')}>CRM</button>}
          {p.drive_pasta_url && <a className="btn sm" href={p.drive_pasta_url} target="_blank" rel="noopener noreferrer">Pasta do projeto no Drive ↗</a>}
        </div>
      </header>

      <section className="card aco-card">
        <h3>Processo</h3>
        <ol className="aco-fluxo">
          {d.fluxo.map((f) => <li key={f.etapa} className={`aco-etapa ${f.estado}`}>
            <span className="aco-ponto" aria-hidden="true">{f.estado === 'feita' ? '✓' : f.estado === 'atual' ? '●' : ''}</span>
            <span>{f.rotulo}</span>
            {f.estado === 'atual' && <small>agora</small>}
          </li>)}
        </ol>
        {d.falta.length > 0
          ? <p className="aco-falta"><b>O que falta:</b> {d.falta.join(' → ')}</p>
          : <p className="aco-falta"><b>Processo concluído.</b></p>}
        {d.pendencias.length > 0 && <ul className="aco-pendencias">
          {d.pendencias.map((x) => <li key={x}>{x}</li>)}
        </ul>}
      </section>

      <div className="aco-grade">
        <section className="card aco-card">
          <h3>Cliente e responsáveis</h3>
          {c ? <>
            <Linha rotulo="Cliente">{c.codigo ? `${c.codigo} · ` : ''}{c.nome}</Linha>
            <Linha rotulo="Cidade">{c.cidade ? `${c.cidade}${c.uf ? `/${c.uf}` : ''}` : ''}</Linha>
            <Linha rotulo="Telefone">{c.telefone}</Linha>
            <Linha rotulo="E-mail">{c.email}</Linha>
          </> : <Vazio>Projeto ainda sem cliente ligado. Ligue em Clientes, na seção de projetos sem cliente.</Vazio>}
          <Linha rotulo="Vendedor">{p.vendedor}</Linha>
          <Linha rotulo="Equipe">{p.equipe}</Linha>
          <Linha rotulo="Empresa">{p.empresa}</Linha>
          {p.modulos !== null && <Linha rotulo="Módulos">{p.modulos}</Linha>}
          {d.equipe.length > 0 && <>
            <h4>Equipe escalada</h4>
            {d.equipe.map((e, i) => <div key={i} className="aco-item">
              <strong>{e.nome}</strong><span>{dateBR(e.de)} a {dateBR(e.ate)}</span></div>)}
          </>}
          {p.observacao && <><h4>Observação</h4><p className="aco-obs">{p.observacao}</p></>}
        </section>

        <section className="card aco-card">
          <h3>Próximos compromissos</h3>
          {proximos.length === 0
            ? <Vazio>Nenhum compromisso futuro citando este projeto na agenda.</Vazio>
            : proximos.map((a, i) => <div key={i} className="aco-item">
              <strong>{dateBR(a.data)}{a.hora_ini ? ` · ${a.hora_ini}` : ''}</strong>
              <span>{a.titulo}{a.responsavel ? ` · ${a.responsavel}` : ''}</span></div>)}
          <h4>Serviços</h4>
          {d.servicos.length === 0
            ? <Vazio>Nenhum serviço programado para este projeto.</Vazio>
            : d.servicos.map((sv, i) => <div key={i} className="aco-item">
              <strong>{sv.tipo || 'Serviço'} · {sv.status || 'sem status'}</strong>
              <span>{[sv.prevista && `previsto ${dateBR(sv.prevista)}`,
                sv.conclusao && `concluído ${dateBR(sv.conclusao)}`, sv.responsavel]
                .filter(Boolean).join(' · ')}</span></div>)}
        </section>

        <section className="card aco-card">
          <h3>Materiais do estoque</h3>
          {d.materiais.length === 0
            ? <Vazio>Nenhum material retirado para este projeto ainda.</Vazio>
            : d.materiais.map((m, i) => <div key={i} className="aco-item">
              <strong>{m.item}</strong>
              <span>{m.quantidade} un.{m.devolvido ? ` · ${m.devolvido} devolvido(s)` : ''}
                {m.data ? ` · ${dateBR(m.data)}` : ''}{m.quem ? ` · ${m.quem}` : ''}</span></div>)}
        </section>

        <section className="card aco-card">
          <h3>Entrega, documentos e protocolos</h3>
          <Linha rotulo="Entrega técnica">{ROT_ENTREGA[d.entrega.estado] || d.entrega.estado}
            {d.entrega.gerada_em ? ` em ${dateBR(d.entrega.gerada_em)}` : ''}
            {d.entrega.baixa_data ? ` em ${dateBR(d.entrega.baixa_data)}` : ''}
            {d.entrega.baixa_responsavel ? ` · ${d.entrega.baixa_responsavel}` : ''}</Linha>
          {d.documentos.propostas.map((pr, i) => <div key={`p${i}`} className="aco-item">
            <strong>Proposta {pr.codigo || pr.modelo || ''}</strong>
            <span>{[pr.status, pr.criado_em && dateBR(pr.criado_em)].filter(Boolean).join(' · ')}</span></div>)}
          {d.documentos.contratos.map((ct, i) => <div key={`c${i}`} className="aco-item">
            <strong>Contrato {ct.numero}</strong>
            <span>{[ct.status, ct.criado_em && dateBR(ct.criado_em)].filter(Boolean).join(' · ')}</span></div>)}
          {d.documentos.propostas.length === 0 && d.documentos.contratos.length === 0 &&
            <Vazio>Nenhuma proposta ou contrato ligado a este projeto.</Vazio>}
          {d.protocolos.length > 0 && <>
            <h4>Protocolos</h4>
            {d.protocolos.map((pr, i) => <div key={i} className="aco-item">
              <strong>{pr.numero} · {pr.tipo}</strong>
              <span>{[pr.status, pr.prazo && `prazo ${dateBR(pr.prazo)}`, pr.responsavel]
                .filter(Boolean).join(' · ')}</span></div>)}
          </>}
        </section>
      </div>

      <section className="card aco-card">
        <h3>Linha do tempo</h3>
        {d.linha_do_tempo.length === 0
          ? <Vazio>Nenhum fato com data registrado ainda neste projeto.</Vazio>
          : <ol className="aco-tempo">
            {d.linha_do_tempo.map((e, i) => <li key={i} className={e.estado}>
              <span className="aco-tempo-data">{dateBR(e.data)}</span>
              <span className="aco-tempo-txt"><strong>{e.titulo}</strong>
                {e.detalhe && <small>{e.detalhe}</small>}</span>
              <span className={`badge ${e.estado === 'feito' ? 'ok' : 'warn'}`}>
                {e.estado === 'feito' ? 'feito' : 'previsto'}</span>
            </li>)}
          </ol>}
      </section>

      <section className="card aco-card">
        <h3>Histórico de alterações</h3>
        {d.historico.length === 0
          ? <Vazio>Nenhuma alteração registrada na trilha deste projeto.</Vazio>
          : d.historico.map((h, i) => <div key={i} className="aco-item">
            <strong>{h.acao}{h.detalhe ? ` ${h.detalhe}` : ''}</strong>
            <span>{[h.quando && dateBR(h.quando.slice(0, 10)), h.quem].filter(Boolean).join(' · ')}</span>
          </div>)}
      </section>
    </div>
  )
}
