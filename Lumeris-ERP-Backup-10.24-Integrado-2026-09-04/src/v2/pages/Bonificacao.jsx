import { useCallback, useEffect, useState } from 'react'
import { api, brl, dateBR, MESES_LONGOS, money, useApp } from '../lib'
import { Kpi, useToast } from '../components/ui'

// Bonificação operacional (4/12/2026). Obras de instalação com entrega técnica no mês, pelo nº de módulos do projeto.
// Coordenador: todas as obras + valor por homologação no mês. Ajudante: obras em que aparece no Controle de presença.
// Terceiro: marcado na obra; o valor é o campo Instalação do projeto (já vai à DRE na linha 20). Valores com vigência.
// Não gera conta a pagar; a parte da equipe própria entra no custo da obra e na DRE (linha 73). Backend: server/v2/api/bonus-operacional.js

const PAPEL = { coordenador: 'Coordenador', ajudante: 'Ajudante', terceiro: 'Terceiro' }
const PAPEL_DICA = {
  coordenador: 'Recebe pelos módulos de todas as obras do mês e um valor por obra homologada no mês.',
  ajudante: 'Recebe pelos módulos das obras em que aparece no Controle de presença.',
  terceiro: 'Marcado na obra. O valor é o campo Instalação do projeto; obra sem Instalação recebe módulos × valor dele.',
}

function mesInicial() {
  const a = new Date()
  const t = a.getFullYear() * 12 + a.getMonth() - 1          // o bônus pago no dia 01 é o do mês passado
  return [Math.floor(t / 12), (t % 12) + 1]
}
const nmes = ([y, m]) => `${MESES_LONGOS[m - 1].toLowerCase()}/${y}`
const nv = (v) => (v ? money(v) : '')

function Campo({ valor, gravar, tipo = 'number', w = 80, ph, title }) {
  const [v, setV] = useState(valor ?? '')
  useEffect(() => { setV(valor ?? '') }, [valor])
  return <input type={tipo} step="0.01" value={v} placeholder={ph} title={title} style={{ width: w }} onChange={(e) => setV(e.target.value)}
    onBlur={() => { if (String(v) !== String(valor ?? '')) gravar(v) }} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} />
}

function Obras({ d, put }) {
  const ativos = d.participantes.filter((p) => p.no_mes)      // desligados não aparecem (4/12/2026)
  return <div className="tablewrap big"><table className="t"><thead><tr>
    <th>Projeto</th><th>Entrega técnica</th><th>Equipe</th><th className="num">Módulos</th><th>Homologado</th>
    {ativos.map((p) => <th key={p.id} className="num" title={PAPEL_DICA[p.papel]}>{p.nome}<div className="muted" style={{ fontWeight: 400 }}>{PAPEL[p.papel].toLowerCase()}</div></th>)}
  </tr></thead><tbody>
    {d.obras.map((o) => <tr key={o.id}>
      <td><b>{o.id_projeto}</b><div className="muted">{o.cliente} · {o.empresa}</div></td>
      <td>{dateBR(o.data)}</td><td>{o.equipe}</td>
      <td className="num"><Campo valor={o.modulos} w={64} ph="?" title="Nº de módulos do cadastro do projeto" gravar={(v) => put('projeto', { ref: o.id, modulos: v })} /></td>
      <td><select value={o.homologado || ''} onChange={(e) => put('projeto', { ref: o.id, homologado: e.target.value })}>
        <option value="">—</option><option>Sim</option><option>Não</option></select>
        {o.homologado === 'Sim' && <div><Campo tipo="date" w={130} valor={o.data_homologacao} title="Data da homologação: conta no mês desta data" gravar={(v) => put('projeto', { ref: o.id, homologado: 'Sim', data_homologacao: v })} /></div>}</td>
      {ativos.map((p) => {
        const c = o.celulas[p.id] || {}
        const marcar = (inc) => put('obra', { ref: o.id, part_id: p.id, incluido: inc === c.padrao ? '' : (inc ? 1 : 0) })
        return <td key={p.id} className="num" style={{ whiteSpace: 'nowrap' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} title={p.papel === 'ajudante' ? (c.na_presenca ? 'Está na presença desta obra' : 'Não aparece na presença desta obra') : ''}>
            <input type="checkbox" checked={!!c.incluido} onChange={(e) => marcar(e.target.checked)} />{' '}
            {p.papel === 'terceiro' && c.incluido
              ? <Campo valor={o.instalacao} w={80} title="Campo Instalação do projeto (DRE linha 20)" gravar={(v) => put('projeto', { ref: o.id, instalacao: v })} />
              : <span className={c.incluido ? '' : 'muted'}>{c.incluido ? money(c.valor) : '—'}</span>}
          </label>
          {c.incluido !== c.padrao && <div className="muted" style={{ fontSize: 11 }}>{c.incluido ? 'incluído à mão' : 'tirado à mão'}</div>}
        </td>
      })}
    </tr>)}
    {!d.obras.length && <tr><td colSpan={5 + ativos.length} className="muted">Nenhuma obra de instalação com entrega técnica neste mês.</td></tr>}
  </tbody></table></div>
}

function Pessoas({ d, put, ym }) {
  const copia = () => {
    const linhas = [['Nome', 'Papel', 'Módulos', 'Obras', 'Valor obras', 'Homologações', 'Saldo anterior', 'Desconto', 'Total'],
      ...d.pessoas.map((p) => [p.nome, PAPEL[p.papel], p.modulos || '', p.obras, money(p.valor_obras), p.homologacoes ? `${p.homologacoes} = ${money(p.valor_homologacao_total)}` : '',
        nv(p.saldo_anterior), nv(p.desconto), money(p.total)])]
    navigator.clipboard?.writeText(linhas.map((r) => r.join('\t')).join('\n')).then(() => window.alert('Copiado.'), () => window.alert('Não foi possível copiar.'))
  }
  return <>
    <div className="row" style={{ margin: '16px 0 8px' }}><h3 style={{ margin: 0 }}>A pagar por pessoa</h3><span className="spacer" />
      <button className="btn" onClick={copia}>Copiar</button><button className="btn" onClick={() => window.print()}>Imprimir</button></div>
    <div className="tablewrap"><table className="t"><thead><tr>
      <th>Nome</th><th className="num">R$ / módulo</th><th className="num">Módulos</th><th className="num">Obras</th><th className="num">Valor das obras</th>
      <th className="num">Homologação</th><th className="num" title="Total negativo do mês anterior">Saldo anterior</th><th className="num">Desconto</th><th>Motivo</th><th className="num">Total a pagar</th>
    </tr></thead><tbody>
      {d.pessoas.map((p) => <tr key={p.id}>
        <td><b>{p.nome}</b><div className="muted">{PAPEL[p.papel]}</div></td>
        <td className="num">{p.papel === 'terceiro' ? <span className="muted">Instalação</span> : money(p.valor_modulo)}</td>
        <td className="num">{p.papel === 'terceiro' ? '' : p.modulos}</td><td className="num">{p.obras}</td><td className="num">{money(p.valor_obras)}</td>
        <td className="num">{p.homologacoes ? `${p.homologacoes} × ${money(p.valor_homologacao)} = ${money(p.valor_homologacao_total)}` : ''}</td>
        <td className="num">{nv(p.saldo_anterior)}</td>
        <td className="num"><Campo valor={p.desconto ? -p.desconto : ''} w={80} ph="0,00" title="Desconto do mês (KM etc.)" gravar={(v) => put('desconto', { ano: ym[0], mes: ym[1], part_id: p.id, valor: v, obs: p.desconto_obs || '' })} /></td>
        <td><Campo tipo="text" valor={p.desconto_obs || ''} w={140} ph="KM, vale…" gravar={(v) => put('desconto', { ano: ym[0], mes: ym[1], part_id: p.id, valor: p.desconto ? -p.desconto : '', obs: v })} /></td>
        <td className={`num ${p.total < 0 ? 'neg' : ''}`}><b>{money(p.total)}</b>{p.total < 0 && <div className="muted" style={{ fontSize: 11 }}>passa para o próximo mês</div>}</td>
      </tr>)}
    </tbody></table></div>
  </>
}

function Participantes({ d, put, del, ym }) {
  const [novo, setNovo] = useState({ nome: '', papel: 'ajudante', func_id: '', valor_modulo: '2', valor_homologacao: '', inicio: `${ym[0]}-${String(ym[1]).padStart(2, '0')}-01` })
  const [valor, setValor] = useState({})
  const add = async () => {
    const f = d.funcionarios.find((x) => String(x.id) === String(novo.func_id))
    if (await put('participante', { ...novo, nome: novo.nome || f?.nome || '' })) setNovo({ ...novo, nome: '', func_id: '' })
  }
  return <>
    <h3 style={{ margin: '20px 0 8px' }}>Participantes e valores</h3>
    <p className="muted" style={{ marginTop: 0 }}>Um valor novo vale a partir da data informada; os meses anteriores continuam com o valor antigo.</p>
    <div className="tablewrap"><table className="t"><thead><tr><th>Nome</th><th>Papel</th><th>Funcionário (presença)</th><th>Valores</th><th>Novo valor</th><th>Situação</th><th /></tr></thead><tbody>
      {d.participantes.filter((p) => !p.desligado).map((p) => {
        const nvl = valor[p.id] || { inicio: `${ym[0]}-${String(ym[1]).padStart(2, '0')}-01`, valor_modulo: '', valor_homologacao: '' }
        const setNv = (k, v) => setValor({ ...valor, [p.id]: { ...nvl, [k]: v } })
        return <tr key={p.id} className={p.ativo ? '' : 'muted'}>
          <td><b>{p.nome}</b></td><td title={PAPEL_DICA[p.papel]}>{PAPEL[p.papel]}</td>
          <td>{d.funcionarios.find((f) => f.id === p.func_id)?.nome || (p.papel === 'terceiro' ? '' : '—')}</td>
          <td>{p.valores.map((v) => <div key={v.id}>a partir de {dateBR(v.inicio)}: {p.papel === 'terceiro' ? `${money(v.valor_modulo)} por módulo (obra sem Instalação)` : `${money(v.valor_modulo)} por módulo`}{p.papel === 'coordenador' ? ` + ${money(v.valor_homologacao)} por homologação` : ''}
            {' '}<button className="link nao-imprime" onClick={() => window.confirm('Apagar este valor?') && del(`valor/${v.id}`)}>apagar</button></div>)}</td>
          <td style={{ whiteSpace: 'nowrap' }}><input type="date" value={nvl.inicio} onChange={(e) => setNv('inicio', e.target.value)} style={{ width: 130 }} />{' '}
            <input type="number" step="0.01" placeholder="R$/módulo" value={nvl.valor_modulo} onChange={(e) => setNv('valor_modulo', e.target.value)} style={{ width: 90 }} />{' '}
            {p.papel === 'coordenador' && <input type="number" step="0.01" placeholder="homologação" value={nvl.valor_homologacao} onChange={(e) => setNv('valor_homologacao', e.target.value)} style={{ width: 100 }} />}{' '}
            <button className="btn sm" disabled={nvl.valor_modulo === ''} onClick={async () => { if (await put('valor', { part_id: p.id, ...nvl })) setValor({ ...valor, [p.id]: undefined }) }}>Gravar</button></td>
          <td><label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><input type="checkbox" checked={!!p.ativo} onChange={(e) => put('participante', { ...p, ativo: e.target.checked ? 1 : 0 })} /> ativo</label></td>
          <td><button className="link nao-imprime" onClick={() => window.confirm(`Tirar ${p.nome} da bonificação? Os valores e marcações dele serão apagados.`) && del(`participante/${p.id}`)}>excluir</button></td>
        </tr>
      })}
      <tr>
        <td><input placeholder={novo.papel === 'terceiro' ? 'Nome do terceiro' : 'Nome (vazio = do funcionário)'} value={novo.nome} onChange={(e) => setNovo({ ...novo, nome: e.target.value })} style={{ width: 170 }} /></td>
        <td><select value={novo.papel} onChange={(e) => setNovo({ ...novo, papel: e.target.value, valor_modulo: e.target.value === 'terceiro' ? '110' : '2' })}>
          {Object.entries(PAPEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
        <td>{novo.papel !== 'terceiro' && <select value={novo.func_id} onChange={(e) => setNovo({ ...novo, func_id: e.target.value })}>
          <option value="">— escolha —</option>{d.funcionarios.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}</select>}</td>
        <td />
        <td style={{ whiteSpace: 'nowrap' }}><input type="date" value={novo.inicio} onChange={(e) => setNovo({ ...novo, inicio: e.target.value })} style={{ width: 130 }} />{' '}
          <input type="number" step="0.01" value={novo.valor_modulo} onChange={(e) => setNovo({ ...novo, valor_modulo: e.target.value })} style={{ width: 90 }} title="R$ por módulo" />{' '}
          {novo.papel === 'coordenador' && <input type="number" step="0.01" placeholder="homologação" value={novo.valor_homologacao} onChange={(e) => setNovo({ ...novo, valor_homologacao: e.target.value })} style={{ width: 100 }} />}</td>
        <td colSpan={2}><button className="btn sm" onClick={add}>Incluir</button></td>
      </tr>
    </tbody></table></div>
  </>
}

export default function Bonificacao() {
  const { bump, somenteLeitura } = useApp()
  const [ym, setYm] = useState(mesInicial)
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  const [toast, setToast] = useToast()
  const load = useCallback(() => api(`pessoas/bonus?ano=${ym[0]}&mes=${ym[1]}`).then((r) => { setErro(''); setD(r) }).catch((e) => setErro(e.message)), [ym])
  useEffect(() => { load() }, [load])
  const put = async (rota, body) => {
    if (somenteLeitura) { window.alert('O seu acesso a esta tela é só para ver.'); load(); return false }
    try { setD(await api(`pessoas/bonus/${rota}?ano=${ym[0]}&mes=${ym[1]}`, { method: 'PUT', body })); bump(); return true } catch (e) { window.alert(e.message); return false }
  }
  const del = async (rota) => {
    if (somenteLeitura) { window.alert('O seu acesso a esta tela é só para ver.'); return }
    try { setD(await api(`pessoas/bonus/${rota}?ano=${ym[0]}&mes=${ym[1]}`, { method: 'DELETE' })); bump(); setToast('Apagado.') } catch (e) { window.alert(e.message) }
  }
  const mover = (k) => setYm(([y, m]) => { const t = y * 12 + (m - 1) + k; return [Math.floor(t / 12), (t % 12) + 1] })
  const pag = d ? d.pagamento.split('-').reverse().join('/') : ''
  return <div>
    <div className="row" style={{ marginBottom: 12 }}>
      <div className="row" style={{ gap: 4 }}><button className="btn sm" onClick={() => mover(-1)} aria-label="Mês anterior">‹</button>
        <b className="pres-mes">Referente a {MESES_LONGOS[ym[1] - 1]} {ym[0]}</b><button className="btn sm" onClick={() => mover(1)} aria-label="Próximo mês">›</button></div>
      <span className="spacer" /><span className="muted">Obras com entrega técnica no mês. Não gera conta a pagar; a parte da equipe própria entra no custo da obra e na DRE (linha 73).</span>
    </div>
    {erro && <div className="err">{erro}</div>}
    {!d && !erro && <div className="empty">Carregando…</div>}
    {d && !d.vale && <div className="note">A bonificação pelo sistema começa em {nmes([Number(d.inicio.slice(0, 4)), Number(d.inicio.slice(5, 7))])}. Os meses anteriores estão na planilha Bônus 2026.</div>}
    {d && d.vale && <>
      <div className="grid g4" style={{ marginBottom: 12 }}>
        <Kpi label="Total geral" value={brl(d.totais.geral)} hint={`pagar em ${pag}`} />
        <Kpi label="Equipe própria" value={brl(d.totais.equipe)} hint="coordenador e ajudantes · custo das obras" />
        <Kpi label="Terceiros" value={brl(d.totais.terceiros)} hint="campo Instalação dos projetos (DRE linha 20)" />
        <Kpi label="Módulos no mês" value={d.modulos_mes || 0} hint={`${d.obras.length} obra(s) · ${d.homologacoes.length} homologação(ões)`} />
      </div>
      {d.sem_modulos.length > 0 && <div className="note" style={{ marginBottom: 10 }}><b>Obras sem nº de módulos:</b> {d.sem_modulos.join(', ')}. Sem o número a obra não gera bônus. Preencha na coluna Módulos.</div>}
      <Obras d={d} put={put} />
      {d.homologacoes.length > 0 && <p className="muted">Homologadas no mês: {d.homologacoes.map((h) => `${h.id_projeto} (${dateBR(h.data)})`).join(', ')}.</p>}
      <Pessoas d={d} put={put} ym={ym} />
    </>}
    {d && <Participantes d={d} put={put} del={del} ym={ym} />}
    {toast}
  </div>
}
