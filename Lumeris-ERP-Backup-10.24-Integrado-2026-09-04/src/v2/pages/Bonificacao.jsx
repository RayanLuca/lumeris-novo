// Bonificação operacional (Pessoas): bônus por módulo instalado nas obras
// com entrega técnica gerada no mês. Backend já existente em
// server/v2/api/rh.js (rotaBonus): GET pessoas/bonus?ano&mes e PUT
// pessoas/bonus/{obra,desconto,participante,valor,projeto} +
// DELETE pessoas/bonus/{participante,valor}/:id — toda escrita devolve o
// mês recalculado, que é o que esta tela mostra de volta.
import { useCallback, useEffect, useState } from 'react'
import { api, brl, dateBR, dec, MESES_LONGOS, useApp } from '../lib'
import { Badge, Empty, Kpi, useToast } from '../components/ui'

const arr = (v) => (Array.isArray(v) ? v : [])
const PAPEIS = [['coordenador', 'Coordenador'], ['ajudante', 'Ajudante'], ['terceiro', 'Terceiro']]
const papelRotulo = (p) => (PAPEIS.find(([k]) => k === p) || [p, p])[1]

export default function Bonificacao() {
  const { ano, mesFech, somenteLeitura } = useApp()
  const [ym, setYm] = useState(() => [Number(ano) || new Date().getFullYear(), Number(mesFech) || new Date().getMonth() + 1])
  const [d, setD] = useState(null)
  const [erro, setErro] = useState('')
  const [toast, mostrar] = useToast()
  const [novo, setNovo] = useState({ func_id: '', nome: '', papel: 'ajudante', valor_modulo: '', valor_homologacao: '' })
  const [valorNovo, setValorNovo] = useState({}) // part_id -> {inicio, valor_modulo, valor_homologacao}

  const carregar = useCallback(() => {
    api(`pessoas/bonus?ano=${ym[0]}&mes=${ym[1]}`)
      .then((r) => { setD(r); setErro('') })
      .catch((e) => setErro(e.message))
  }, [ym])
  useEffect(carregar, [carregar])

  // toda escrita devolve o mês recalculado; se vier outro formato, recarrega
  const gravar = async (path, body, msg) => {
    try {
      const r = await api(path, { method: body === null ? 'DELETE' : 'PUT', body: body === null ? undefined : { ano: ym[0], mes: ym[1], ...body } })
      if (r && Array.isArray(r.pessoas)) setD(r); else carregar()
      if (msg) mostrar(msg)
    } catch (e) { window.alert(e.message); carregar() }
  }

  const barra = (
    <div className="card filtros noprint" style={{ marginBottom: 12 }}><div className="row">
      <label>Ano <input type="number" style={{ width: 80 }} value={ym[0]}
        onChange={(e) => e.target.value.length === 4 && setYm([Number(e.target.value), ym[1]])} /></label>
      <label>Mês <select value={ym[1]} onChange={(e) => setYm([ym[0], Number(e.target.value)])}>
        {MESES_LONGOS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>
      <span className="spacer" />
      <button className="btn sm" onClick={() => window.print()}>Imprimir</button>
    </div></div>)
  if (erro) return <>{barra}<div className="err">{erro}</div></>
  if (!d) return <>{barra}<div className="empty">Carregando…</div></>

  const pessoas = arr(d.pessoas), obras = arr(d.obras), participantes = arr(d.participantes)
  const noMes = participantes.filter((p) => p.no_mes)
  const totais = d.totais || {}
  return <>
    {barra}{toast}
    <div className="note info" style={{ marginBottom: 12 }}>
      Bônus por módulo das obras com entrega técnica gerada em {MESES_LONGOS[ym[1] - 1]}/{ym[0]}
      {d.pagamento && <> · pagamento em <b>{dateBR(d.pagamento)}</b></>}. Não gera conta a pagar.
      {!d.vale && <> <b>Este mês é anterior ao início do sistema de bônus ({dateBR(d.inicio)}), por isso vem vazio.</b></>}
    </div>
    {arr(d.sem_modulos).length > 0 && (
      <div className="note" style={{ marginBottom: 12 }}>
        Obras sem módulos informados (bônus zerado nelas): {arr(d.sem_modulos).join(', ')}. Preencha os módulos na tabela de obras abaixo.
      </div>)}
    <div className="grid g4">
      <Kpi small label="Módulos no mês" value={d.modulos_mes ?? '–'} hint={`${obras.length} obra(s) com entrega`} />
      <Kpi small label="Total geral" value={brl(totais.geral)} />
      <Kpi small label="Equipe própria" value={brl(totais.equipe)} />
      <Kpi small label="Terceiros" value={brl(totais.terceiros)} />
    </div>

    <div className="card" style={{ marginTop: 14 }}><h2>Quanto cada pessoa recebe</h2>
      <div className="sub">Desconto é digitado negativo (ex.: −50) e salva ao sair do campo; saldo anterior é o total negativo do mês passado.</div>
      {pessoas.length ? (
        <div className="tablewrap big"><table className="t">
          <thead><tr><th>Pessoa</th><th>Papel</th><th className="num">R$/módulo</th><th className="num">Módulos</th><th className="num">Obras</th>
            <th className="num">Valor obras</th><th className="num">Homologações</th><th className="num">Saldo anterior</th>
            <th className="num">Desconto</th><th>Obs. desconto</th><th className="num">Total</th></tr></thead>
          <tbody>{pessoas.map((p) => (
            <tr key={p.id}>
              <td><b>{p.nome}</b></td><td>{papelRotulo(p.papel)}</td>
              <td className="num">{brl(p.valor_modulo)}</td><td className="num">{p.modulos ?? '–'}</td><td className="num">{p.obras ?? '–'}</td>
              <td className="num">{brl(p.valor_obras)}</td>
              <td className="num">{p.homologacoes ? `${p.homologacoes} × ${brl(p.valor_homologacao)} = ${brl(p.valor_homologacao_total)}` : '–'}</td>
              <td className={'num' + (p.saldo_anterior < 0 ? ' neg' : '')}>{p.saldo_anterior ? brl(p.saldo_anterior) : '–'}</td>
              <td className="num"><input type="number" step="0.01" style={{ width: 92, textAlign: 'right' }} disabled={somenteLeitura}
                defaultValue={p.desconto ? -p.desconto : ''} key={`desc-${p.id}-${p.desconto}`}
                aria-label={`Desconto de ${p.nome} (negativo)`}
                onBlur={(e) => { const v = e.target.value === '' ? 0 : Number(e.target.value); if (v !== -(p.desconto || 0)) gravar('pessoas/bonus/desconto', { part_id: p.id, valor: v, obs: p.desconto_obs || '' }, 'Desconto salvo.') }}
                onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} /></td>
              <td><input style={{ width: 140 }} disabled={somenteLeitura} defaultValue={p.desconto_obs || ''} key={`obs-${p.id}-${p.desconto_obs}`}
                aria-label={`Observação do desconto de ${p.nome}`}
                onBlur={(e) => { if (e.target.value !== (p.desconto_obs || '')) gravar('pessoas/bonus/desconto', { part_id: p.id, valor: -(p.desconto || 0), obs: e.target.value }, 'Observação salva.') }}
                onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} /></td>
              <td className={'num' + (p.total < 0 ? ' neg' : '')}><b>{brl(p.total)}</b></td>
            </tr>))}</tbody>
        </table></div>) : <Empty title="Ninguém no bônus deste mês">Cadastre participantes abaixo ou confira o mês.</Empty>}
    </div>

    <div className="card" style={{ marginTop: 14 }}><h2>Obras do mês × participantes</h2>
      <div className="sub">Coordenador entra em todas; ajudante, nas obras em que esteve presente; terceiro, só marcado à mão. Desmarcar/marcar grava na hora; voltar ao padrão é o botão “padrão”.</div>
      {obras.length && noMes.length ? (
        <div className="tablewrap big"><table className="t">
          <thead><tr><th>Obra</th><th>Entrega</th><th className="num">Módulos</th><th>Homologado</th>
            {noMes.map((p) => <th key={p.id} className="num">{p.nome}<div className="muted" style={{ fontWeight: 400, fontSize: 11 }}>{papelRotulo(p.papel)}</div></th>)}</tr></thead>
          <tbody>{obras.map((o) => (
            <tr key={o.id}>
              <td><b>{o.id_projeto}</b><div className="muted" style={{ fontSize: 11.5 }}>{o.cliente} · {o.empresa}{o.equipe ? ` · ${o.equipe}` : ''}</div></td>
              <td>{dateBR(o.data)}</td>
              <td className="num"><input type="number" min="0" style={{ width: 72, textAlign: 'right' }} disabled={somenteLeitura}
                defaultValue={o.modulos ?? ''} key={`mod-${o.id}-${o.modulos}`} aria-label={`Módulos de ${o.id_projeto}`}
                onBlur={(e) => { if (String(o.modulos ?? '') !== e.target.value) gravar('pessoas/bonus/projeto', { ref: o.id, modulos: e.target.value === '' ? '' : Number(e.target.value) }, 'Módulos salvos.') }}
                onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} /></td>
              <td><select disabled={somenteLeitura} value={o.homologado || ''} aria-label={`Homologado ${o.id_projeto}`}
                onChange={(e) => gravar('pessoas/bonus/projeto', { ref: o.id, homologado: e.target.value }, 'Homologação salva.')}>
                <option value="">—</option><option value="Sim">Sim</option><option value="Não">Não</option></select>
                {o.data_homologacao && <div className="muted" style={{ fontSize: 11.5 }}>{dateBR(o.data_homologacao)}</div>}</td>
              {noMes.map((p) => {
                const c = (o.celulas || {})[p.id] || {}
                const manual = c.incluido !== c.padrao
                return <td key={p.id} className="num">
                  <label className="row" style={{ gap: 4, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                    <input type="checkbox" disabled={somenteLeitura} checked={!!c.incluido}
                      aria-label={`${p.nome} na obra ${o.id_projeto}`}
                      onChange={(e) => gravar('pessoas/bonus/obra', { ref: o.id, part_id: p.id, incluido: e.target.checked ? 1 : 0 })} />
                    <span>{c.incluido ? brl(c.valor) : '–'}</span>
                  </label>
                  <div className="muted" style={{ fontSize: 11 }}>
                    {c.na_presenca ? 'presente' : ''}{manual && <> · manual <button type="button" className="link noprint" disabled={somenteLeitura}
                      onClick={() => gravar('pessoas/bonus/obra', { ref: o.id, part_id: p.id, incluido: '' })}>voltar ao padrão</button></>}
                  </div>
                </td>
              })}
            </tr>))}</tbody>
        </table></div>)
        : <div className="muted">{obras.length ? 'Nenhum participante ativo neste mês.' : 'Nenhuma obra com entrega técnica gerada neste mês.'}</div>}
      {arr(d.homologacoes).length > 0 && <div className="muted" style={{ marginTop: 8 }}>
        Homologações do mês: {arr(d.homologacoes).map((h) => `${h.id_projeto} (${dateBR(h.data)})`).join(', ')}.</div>}
    </div>

    <div className="card" style={{ marginTop: 14 }}><h2>Participantes e valores</h2>
      <div className="sub">Valor por módulo (e por homologação, para o coordenador) com vigência a partir de uma data.</div>
      {participantes.length ? (
        <div className="tablewrap big"><table className="t">
          <thead><tr><th>Nome</th><th>Papel</th><th>Ativo</th><th>Valores vigentes (histórico)</th><th className="noprint">Novo valor a partir de</th><th className="noprint"></th></tr></thead>
          <tbody>{participantes.map((p) => {
            const vn = valorNovo[p.id] || {}
            const setVn = (campo, v) => setValorNovo((s) => ({ ...s, [p.id]: { ...(s[p.id] || {}), [campo]: v } }))
            return <tr key={p.id}>
              <td><b>{p.nome}</b>{p.desligado && <> <Badge tone="warn">desligado</Badge></>}</td>
              <td><select disabled={somenteLeitura} value={p.papel} aria-label={`Papel de ${p.nome}`}
                onChange={(e) => gravar('pessoas/bonus/participante', { id: p.id, nome: p.nome, papel: e.target.value, func_id: p.func_id, ativo: p.ativo }, 'Papel salvo.')}>
                {PAPEIS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
              <td><input type="checkbox" disabled={somenteLeitura} checked={!!p.ativo} aria-label={`${p.nome} ativo`}
                onChange={(e) => gravar('pessoas/bonus/participante', { id: p.id, nome: p.nome, papel: p.papel, func_id: p.func_id, ativo: e.target.checked ? 1 : 0 }, 'Participante salvo.')} /></td>
              <td>{arr(p.valores).length ? arr(p.valores).map((v) => (
                <div key={v.id} className="row" style={{ gap: 6 }}>
                  <span>desde {dateBR(v.inicio)}: {brl(v.valor_modulo)}/módulo{v.valor_homologacao ? ` · ${brl(v.valor_homologacao)}/homologação` : ''}</span>
                  <button type="button" className="link noprint" disabled={somenteLeitura}
                    onClick={() => window.confirm(`Excluir o valor de ${p.nome} vigente desde ${dateBR(v.inicio)}?`) && gravar(`pessoas/bonus/valor/${v.id}`, null, 'Valor excluído.')}>excluir</button>
                </div>)) : <span className="muted">sem valor cadastrado</span>}</td>
              <td className="noprint"><div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                <input type="date" disabled={somenteLeitura} value={vn.inicio || ''} aria-label={`Início do novo valor de ${p.nome}`}
                  onChange={(e) => setVn('inicio', e.target.value)} />
                <input type="number" step="0.01" placeholder="R$/módulo" style={{ width: 96 }} disabled={somenteLeitura}
                  value={vn.valor_modulo ?? ''} aria-label={`Novo valor por módulo de ${p.nome}`}
                  onChange={(e) => setVn('valor_modulo', e.target.value)} />
                <input type="number" step="0.01" placeholder="R$/homolog." style={{ width: 96 }} disabled={somenteLeitura}
                  value={vn.valor_homologacao ?? ''} aria-label={`Novo valor por homologação de ${p.nome}`}
                  onChange={(e) => setVn('valor_homologacao', e.target.value)} />
                <button type="button" className="btn sm" disabled={somenteLeitura || vn.valor_modulo === undefined || vn.valor_modulo === ''}
                  onClick={() => gravar('pessoas/bonus/valor', { part_id: p.id, inicio: vn.inicio || undefined, valor_modulo: Number(vn.valor_modulo) || 0, valor_homologacao: Number(vn.valor_homologacao) || 0 }, 'Valor salvo.')}>Salvar</button>
              </div></td>
              <td className="noprint"><button type="button" className="link" disabled={somenteLeitura}
                onClick={() => window.confirm(`Excluir ${p.nome} da bonificação (com valores e marcações)?`) && gravar(`pessoas/bonus/participante/${p.id}`, null, 'Participante excluído.')}>excluir</button></td>
            </tr>
          })}</tbody>
        </table></div>) : <div className="muted">Nenhum participante cadastrado.</div>}
      <div className="row noprint" style={{ gap: 6, marginTop: 12 }}>
        <select disabled={somenteLeitura} value={novo.func_id} aria-label="Funcionário"
          onChange={(e) => setNovo((s) => ({ ...s, func_id: e.target.value }))}>
          <option value="">Funcionário (ou digite o nome ao lado)</option>
          {arr(d.funcionarios).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
        </select>
        <input placeholder="Nome (terceiro sem cadastro)" disabled={somenteLeitura} value={novo.nome}
          onChange={(e) => setNovo((s) => ({ ...s, nome: e.target.value }))} />
        <select disabled={somenteLeitura} value={novo.papel} aria-label="Papel do novo participante"
          onChange={(e) => setNovo((s) => ({ ...s, papel: e.target.value }))}>
          {PAPEIS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <input type="number" step="0.01" placeholder="R$/módulo" style={{ width: 110 }} disabled={somenteLeitura}
          value={novo.valor_modulo} onChange={(e) => setNovo((s) => ({ ...s, valor_modulo: e.target.value }))} />
        <input type="number" step="0.01" placeholder="R$/homologação" style={{ width: 130 }} disabled={somenteLeitura}
          value={novo.valor_homologacao} onChange={(e) => setNovo((s) => ({ ...s, valor_homologacao: e.target.value }))} />
        <button type="button" className="btn sm" disabled={somenteLeitura || (!novo.func_id && !novo.nome.trim())}
          onClick={() => gravar('pessoas/bonus/participante', {
            func_id: novo.func_id ? Number(novo.func_id) : undefined, nome: novo.nome.trim() || undefined, papel: novo.papel,
            valor_modulo: Number(novo.valor_modulo) || 0, valor_homologacao: Number(novo.valor_homologacao) || 0,
          }, 'Participante incluído.').then(() => setNovo({ func_id: '', nome: '', papel: 'ajudante', valor_modulo: '', valor_homologacao: '' }))}>
          Adicionar participante</button>
      </div>
      <div className="muted" style={{ marginTop: 8 }}>Módulos do mês: {dec(d.modulos_mes)} · o bônus entra na DRE na linha 73, na empresa da obra.</div>
    </div>
  </>
}
