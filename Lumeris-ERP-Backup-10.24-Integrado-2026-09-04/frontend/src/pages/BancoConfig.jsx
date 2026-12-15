// Banco › Configurações (2/12/2026): centros de custo, subcategorias da DRE, plano de contas (Fixo/Variável), de-para do
// extrato e modelo do mês. Antes ficavam em Parâmetros. Só administrador e master (o servidor recusa o operacional).
import { useCallback, useEffect, useState } from 'react'
import { api, useApp } from '../lib'
import { Field, Modal, Tabs, useToast } from '../components/ui'
import CrudPage from '../components/CrudPage'
import { SCHEMAS } from '../schemas'

const NATUREZAS = ['Receita', 'Variável', 'Fixo', 'Outras', 'Financeiro', 'Imposto s/ lucro']
const RECEITA = new Set([1, 2, 3, 4, 5, 6, 64, 49, 52, 53, 54, 55, 68])

function Centros() {
  const { bump } = useApp()
  const [lista, setLista] = useState(null)
  const [q, setQ] = useState('')
  const [novo, setNovo] = useState('')
  const [ed, setEd] = useState(null)        // { tipo: 'renomear' | 'excluir', c, valor }
  const [toast, setToast] = useToast()
  const load = useCallback(() => api('banco/centros-custo').then((r) => setLista(r.centros)).catch((e) => setToast(e.message)), []) // eslint-disable-line
  useEffect(() => { load() }, [load])
  async function criar() {
    try { await api('banco/centros-custo', { method: 'POST', body: { nome: novo } }); setNovo(''); setToast('Centro de custo criado.'); load(); bump() } catch (e) { setToast(e.message) }
  }
  async function confirmar() {
    try {
      if (ed.tipo === 'renomear') {
        const r = await api('banco/centros-custo', { method: 'PUT', body: { nome: ed.c.nome, novo: ed.valor } })
        setToast(`Renomeado. ${r.lancamentos} lançamento(s) atualizado(s).`)
      } else {
        const r = await api('banco/centros-custo/excluir', { method: 'POST', body: { nome: ed.c.nome, destino: ed.valor } })
        setToast(r.movidos ? `Excluído. ${r.movidos} lançamento(s) movido(s) para ${ed.valor}.` : 'Excluído.')
      }
      setEd(null); load(); bump()
    } catch (e) { setToast(e.message) }
  }
  const vis = (lista || []).filter((c) => !q || c.nome.toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="card">
      <h2>Centros de custo</h2>
      <div className="sub">Os centros dos projetos (ID - Cliente) nascem e mudam com o cadastro do projeto. Os criados à mão podem ser renomeados e excluídos aqui; renomear vale também nos lançamentos antigos.</div>
      <div className="row" style={{ gap: 8, margin: '10px 0' }}>
        <input type="text" placeholder="Novo centro de custo" value={novo} onChange={(e) => setNovo(e.target.value)} style={{ flex: 1 }} />
        <button className="btn gold" disabled={!novo.trim()} onClick={criar}>Criar</button>
        <input type="text" className="busca" placeholder="Pesquisar…" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1 }} />
      </div>
      {!lista ? <p className="hint">Carregando…</p> : (
        <div className="tablewrap" style={{ maxHeight: 520 }}><table className="t">
          <thead><tr><th>Centro de custo</th><th>Origem</th><th className="num">Lançamentos</th><th /></tr></thead>
          <tbody>{vis.map((c) => (
            <tr key={c.nome}><td>{c.nome}</td><td>{c.do_projeto ? 'Projeto' : c.origem}</td><td className="num">{c.lancamentos}</td>
              <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>{c.do_projeto ? <span className="hint">muda pelo projeto</span> : <>
                <button className="btn sm" onClick={() => setEd({ tipo: 'renomear', c, valor: c.nome })}>Renomear</button>{' '}
                <button className="btn sm danger" onClick={() => setEd({ tipo: 'excluir', c, valor: '' })}>Excluir</button></>}</td></tr>))}
          </tbody></table></div>)}
      {ed && (
        <Modal title={ed.tipo === 'renomear' ? `Renomear · ${ed.c.nome}` : `Excluir · ${ed.c.nome}`} onClose={() => setEd(null)}
          footer={<><button className="btn" onClick={() => setEd(null)}>Cancelar</button>
            <button className={'btn ' + (ed.tipo === 'excluir' ? 'danger' : 'pri')} disabled={ed.tipo === 'renomear' ? !ed.valor.trim() : (ed.c.lancamentos > 0 && !ed.valor)} onClick={confirmar}>{ed.tipo === 'renomear' ? 'Renomear' : 'Excluir'}</button></>}>
          {ed.tipo === 'renomear'
            ? <><Field label="Nome novo"><input type="text" autoFocus value={ed.valor} onChange={(e) => setEd({ ...ed, valor: e.target.value })} /></Field>
              <p className="hint">{ed.c.lancamentos} lançamento(s) passam a usar o nome novo.</p></>
            : ed.c.lancamentos > 0
              ? <><p className="hint">Este centro tem {ed.c.lancamentos} lançamento(s). Escolha para qual centro eles vão antes de excluir.</p>
                <Field label="Mover os lançamentos para"><select value={ed.valor} onChange={(e) => setEd({ ...ed, valor: e.target.value })}>
                  <option value="">Escolha…</option>{lista.filter((x) => x.nome !== ed.c.nome).map((x) => <option key={x.nome}>{x.nome}</option>)}</select></Field></>
              : <p className="hint">Nenhum lançamento usa este centro. Ele sai da lista.</p>}
        </Modal>)}
      {toast}
    </div>
  )
}

function Subcategorias() {
  const { meta, reloadMeta, bump } = useApp()
  const [lista, setLista] = useState(null)
  const [nova, setNova] = useState({ nome: '', codigo: '' })
  const [ed, setEd] = useState(null)
  const [toast, setToast] = useToast()
  const plano = (meta?.plano || []).filter((p) => !RECEITA.has(p.codigo))
  const nomeLinha = (cod) => { const p = (meta?.plano || []).find((x) => x.codigo === cod); return p ? `${p.codigo} · ${p.nome}` : '' }
  const load = useCallback(() => api('categorias').then(setLista).catch((e) => setToast(e.message)), []) // eslint-disable-line
  useEffect(() => { load() }, [load])
  const depois = async (msg) => { setToast(msg); await reloadMeta(); bump(); load() }
  async function criar() {
    try { await api('categorias', { method: 'POST', body: nova }); setNova({ nome: '', codigo: nova.codigo }); depois('Subcategoria criada.') } catch (e) { setToast(e.message) }
  }
  async function salvar() {
    try { const r = await api('categorias/' + encodeURIComponent(ed.orig), { method: 'PUT', body: { nome: ed.nome, codigo: ed.codigo || null } }); setEd(null)
      depois(r && r.lancamentos ? `Salvo. ${r.lancamentos} lançamento(s) com o nome novo.` : 'Salvo.') } catch (e) { setToast(e.message) }
  }
  async function excluir(s) {
    if (!window.confirm(`Excluir a subcategoria “${s.nome}”?${s.lancamentos ? `\n\nOs ${s.lancamentos} lançamento(s) que a usam guardam o nome e continuam na mesma linha da DRE.` : ''}`)) return
    try { await api('categorias/' + encodeURIComponent(s.nome), { method: 'DELETE' }); depois('Excluída.') } catch (e) { setToast(e.message) }
  }
  const linhaSel = (v, set) => <select value={v ?? ''} onChange={(e) => set(e.target.value ? Number(e.target.value) : '')}>
    <option value="">Sem linha (não aparece na escolha)</option>{plano.map((p) => <option key={p.codigo} value={p.codigo}>{p.codigo} · {p.nome}</option>)}</select>
  const semLinha = (lista || []).filter((s) => !s.codigo)
  const ordenada = [...(lista || [])].sort((a, b) => (a.codigo || 999) - (b.codigo || 999) || a.nome.localeCompare(b.nome))
  return (
    <div className="card">
      <h2>Subcategorias da DRE</h2>
      <div className="sub">Detalham uma linha da DRE nas contas a pagar (ex.: “Combustível” dentro de Viagens). A DRE continua somando pela linha; a subcategoria aparece logo abaixo dela na escolha da categoria. Receitas não têm subcategoria.</div>
      <div className="fields" style={{ margin: '10px 0' }}>
        <Field label="Nome"><input type="text" value={nova.nome} onChange={(e) => setNova({ ...nova, nome: e.target.value })} /></Field>
        <Field label="Linha da DRE">{linhaSel(nova.codigo, (v) => setNova({ ...nova, codigo: v }))}</Field>
      </div>
      <button className="btn gold" disabled={!nova.nome.trim() || !nova.codigo} onClick={criar}>Criar subcategoria</button>
      {semLinha.length > 0 && <div className="note" style={{ marginTop: 12 }}>{semLinha.length} categoria(s) antiga(s) do Conta Azul ainda sem linha da DRE. Elas só aparecem na escolha depois que você indicar a linha em Editar.</div>}
      {!lista ? <p className="hint">Carregando…</p> : (
        <div className="tablewrap" style={{ maxHeight: 520, marginTop: 12 }}><table className="t">
          <thead><tr><th>Linha da DRE</th><th>Subcategoria</th><th className="num">Lançamentos</th><th /></tr></thead>
          <tbody>{ordenada.map((s) => (
            <tr key={s.nome}><td>{s.codigo ? nomeLinha(s.codigo) : <span className="hint">sem linha</span>}</td><td>{s.nome}</td><td className="num">{s.lancamentos}</td>
              <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}><button className="btn sm" onClick={() => setEd({ orig: s.nome, nome: s.nome, codigo: s.codigo || '' })}>Editar</button>{' '}
                <button className="btn sm danger" onClick={() => excluir(s)}>Excluir</button></td></tr>))}
          </tbody></table></div>)}
      {ed && (
        <Modal title={`Editar · ${ed.orig}`} onClose={() => setEd(null)}
          footer={<><button className="btn" onClick={() => setEd(null)}>Cancelar</button><button className="btn pri" disabled={!ed.nome.trim()} onClick={salvar}>Salvar</button></>}>
          <Field label="Nome"><input type="text" autoFocus value={ed.nome} onChange={(e) => setEd({ ...ed, nome: e.target.value })} /></Field>
          <Field label="Linha da DRE">{linhaSel(ed.codigo, (v) => setEd({ ...ed, codigo: v }))}</Field>
          <p className="hint">Mudar o nome atualiza os lançamentos e o de-para do extrato. Mudar a linha vale para os lançamentos novos; os antigos continuam na linha em que foram lançados.</p>
        </Modal>)}
      {toast}
    </div>
  )
}

function Plano() {
  const { meta, reloadMeta, bump } = useApp()
  const [toast, setToast] = useToast()
  async function mudar(cod, nat) { await api(`plano/${cod}`, { method: 'PUT', body: { natureza: nat } }); await reloadMeta(); bump(); setToast('Natureza atualizada.') }
  let g = null
  return (
    <div>
      <div className="note info" style={{ marginBottom: 12 }}>A natureza (Fixo ou Variável) de cada conta define os custos operacionais (fixos) usados no ponto de equilíbrio: custos fixos ÷ margem mínima do contrato.</div>
      <div className="tablewrap"><table className="t"><thead><tr><th>Código</th><th>Conta</th><th>Natureza</th></tr></thead><tbody>
        {meta.plano.map((c) => [
          c.grupo !== g && (g = c.grupo) && <tr key={'g' + c.grupo} className="dre secao"><td colSpan={3}>{c.grupo}</td></tr>,
          <tr key={c.codigo}><td>{c.codigo}</td><td>{c.nome}</td><td><select value={c.natureza} onChange={(e) => mudar(c.codigo, e.target.value)}>{NATUREZAS.map((n) => <option key={n}>{n}</option>)}</select></td></tr>])}
      </tbody></table></div>{toast}
    </div>
  )
}

function DePara() {
  const { meta } = useApp()
  const [dep, setDep] = useState([])
  const [palavra, setPalavra] = useState('')
  const [cat, setCat] = useState('')
  useEffect(() => { api('depara').then(setDep) }, [])
  return (
    <div className="card">
      <h2>De-para do extrato</h2><div className="sub">Se a descrição do banco contém a palavra-chave, a Conciliação sugere a subcategoria (e a linha da DRE dela) no Novo lançamento. Vale a primeira palavra encontrada.</div>
      <div className="row" style={{ margin: '10px 0' }}><input type="text" placeholder="Palavra-chave (ex.: TARIFA)" value={palavra} onChange={(e) => setPalavra(e.target.value)} />
        <input type="text" list="dl-cat2" placeholder="Subcategoria" value={cat} onChange={(e) => setCat(e.target.value)} style={{ flex: 1 }} /><datalist id="dl-cat2">{meta.categorias.map((c) => <option key={c}>{c}</option>)}</datalist>
        <button className="btn pri" disabled={!palavra.trim() || !cat.trim()} onClick={async () => { await api('depara', { method: 'POST', body: { palavra, categoria: cat } }).then(setDep); setPalavra(''); setCat('') }}>Adicionar</button></div>
      {dep.map((d) => (
        <div key={d.id} className="row" style={{ padding: '3px 0', borderBottom: '1px solid var(--line-2)' }}><b style={{ minWidth: 150 }}>{d.palavra}</b><span style={{ flex: 1 }}>→ {d.categoria}</span>
          <button className="btn sm danger" onClick={async () => { await api('depara/' + d.id, { method: 'DELETE' }).then(setDep) }}>Remover</button></div>))}
      {dep.length === 0 && <div className="sub">Nenhuma palavra-chave cadastrada.</div>}
    </div>
  )
}

function ModeloMes() {
  return (
    <>
      <p className="hint" style={{ margin: '4px 0 10px' }}>Lista que abre <b>Contas fixas / variáveis</b> todo mês (a partir de dezembro/2026). Na virada do mês o sistema cria
        estas contas sozinho, com o valor do mês anterior como previsão; as contas a pagar lançadas durante o mês entram abaixo delas.
        Parceladas avançam a parcela e somem depois da última. Para tirar uma conta, deixe “Ativa” = 0.</p>
      <CrudPage tabela="custos_modelo" schema={SCHEMAS.custos_modelo} defaults={{ ativo: 1, empresa: 'ILUMINAR' }} />
    </>
  )
}

export default function BancoConfig() {
  const { meta } = useApp()
  const [tab, setTab] = useState(() => { try { return sessionStorage.getItem('banco_config_aba') || 'centros' } catch { return 'centros' } })
  const mudar = (t) => { setTab(t); try { sessionStorage.setItem('banco_config_aba', t) } catch { /* ok */ } }
  if (meta?.papel === 'usuario') return <div className="note">Configurações do Banco: só o administrador e o master.</div>
  return (
    <div>
      <Tabs value={tab} onChange={mudar} tabs={[['centros', 'Centros de custo'], ['sub', 'Subcategorias da DRE'], ['plano', 'Plano de contas (Fixo/Variável)'], ['depara', 'De-para do extrato'], ['modelo', 'Modelo do mês']]} />
      {tab === 'centros' && <Centros />}{tab === 'sub' && <Subcategorias />}{tab === 'plano' && <Plano />}{tab === 'depara' && <DePara />}{tab === 'modelo' && <ModeloMes />}
    </div>
  )
}
