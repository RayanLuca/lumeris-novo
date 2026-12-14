import { useEffect, useMemo, useRef, useState } from 'react'
import { api, brl, download, fileToBase64, money } from '../lib'
import { Badge, Field, Modal } from '../components/ui'

// Produtos da NF-e e regras fiscais (modelo Conta Azul, 17/11/2026).
// Regra efetiva de cada campo: exceção do produto > regra do NCM mais específica > padrão da empresa (só PIS/COFINS).
// O backend (fiscal_produtos.py) faz a mesma conta; aqui ela é repetida só para mostrar ao vivo enquanto se digita.
const EMPS = ['ILUMINAR', 'LUMERIS']
const nomeEmp = (e) => (e === 'LUMERIS' ? 'Lumeris' : 'Iluminar')
const so = (v) => String(v ?? '').replace(/\D/g, '')
const vazio = (v) => v === undefined || v === null || String(v).trim() === ''

export const ORIGENS = [['0', '0 – Nacional'], ['1', '1 – Estrangeira, importação direta'], ['2', '2 – Estrangeira, mercado interno'],
  ['3', '3 – Nacional, conteúdo importado > 40%'], ['4', '4 – Nacional, processo produtivo básico'], ['5', '5 – Nacional, conteúdo importado ≤ 40%'],
  ['6', '6 – Estrangeira sem similar (CAMEX), importação direta'], ['7', '7 – Estrangeira sem similar (CAMEX), mercado interno'], ['8', '8 – Nacional, conteúdo importado > 70%']]
const CST_NORMAL = [['00', '00 – Tributada integralmente'], ['20', '20 – Com redução da base'], ['40', '40 – Isenta'], ['41', '41 – Não tributada'],
  ['50', '50 – Suspensão'], ['60', '60 – ICMS cobrado antes por substituição tributária'], ['90', '90 – Outras']]
const CSOSN = [['101', '101 – Com permissão de crédito'], ['102', '102 – Sem permissão de crédito'], ['103', '103 – Isenção (faixa de receita)'],
  ['300', '300 – Imune'], ['400', '400 – Não tributada'], ['500', '500 – ICMS cobrado antes por substituição tributária'], ['900', '900 – Outros']]
const CST_PC = [['01', '01 – Alíquota básica'], ['02', '02 – Alíquota diferenciada'], ['04', '04 – Monofásica (revenda a alíquota zero)'], ['05', '05 – Substituição tributária'],
  ['06', '06 – Alíquota zero'], ['07', '07 – Isenta'], ['08', '08 – Sem incidência'], ['09', '09 – Suspensão'], ['49', '49 – Outras saídas'], ['99', '99 – Outras']]
const CST_ST = ['10', '30', '60', '70', '201', '202', '203', '500']
const REGRA = ['cst', 'aliq_icms', 'pis_cst', 'pis_aliq', 'cofins_cst', 'cofins_aliq', 'cfop_dentro', 'cfop_fora', 'cbenef', 'ibs_cst', 'cclasstrib', 'cativ_sn']
const CATIV = [['01', '01 – Revenda (Anexo I)'], ['02', '02 – Demais bens sem ICMS (Anexo I)'], ['90', '90 – Não tributável']]

export function resolverTela(dados, emp, regras, padrao, simples) {
  const exc = dados.empresas?.[emp] || {}
  const ncm = so(dados.ncm)
  const rns = (regras || []).filter((r) => r.empresa === emp && ncm && ncm.startsWith(r.ncm)).sort((a, b) => b.ncm.length - a.ncm.length)
  const v = { ncm: dados.ncm, cest: dados.cest }, fonte = {}, herdado = {}
  for (const k of REGRA) {
    const rn = rns.find((r) => !vazio(r.dados[k]))
    const h = rn ? [rn.dados[k], `regra NCM ${rn.ncm}`] : !vazio(padrao?.[k]) ? [padrao[k], 'padrão da empresa'] : null
    herdado[k] = h
    if (!vazio(exc[k])) { v[k] = exc[k]; fonte[k] = 'produto' } else if (h) { v[k] = h[0]; fonte[k] = h[1] } else v[k] = ''
  }
  const falta = []
  if (so(v.ncm).length !== 8) falta.push('NCM')
  const cst = so(v.cst)
  if (!cst) falta.push(simples ? 'CSOSN do ICMS' : 'CST do ICMS')
  else if (cst.length !== (simples ? 3 : 2)) falta.push(simples ? 'CSOSN de 3 dígitos' : 'CST de 2 dígitos')
  if (['00', '20'].includes(cst) && !(Number(v.aliq_icms) > 0)) falta.push('alíquota do ICMS')
  if (CST_ST.includes(cst) && so(v.cest).length !== 7) falta.push('CEST (obrigatório com substituição tributária)')
  if (!simples && ['20', '40'].includes(cst) && vazio(v.cbenef)) falta.push('código de benefício fiscal (cBenef, ex.: SP010300 p/ módulo FV)')
  return { v, fonte, herdado, falta }
}

// ------------------------------------------------------------------ cadastro de um produto (ou de vários de uma vez)
export function ProdutoFiscal({ ids, onClose, onSalvo, remoto }) {
  const [d, setD] = useState(null), [f, setF] = useState(null), [erro, setErro] = useState(''), [busy, setBusy] = useState(false)
  const varios = ids.length > 1
  useEffect(() => {
    api('fiscal/config/produtos').then((r) => {
      setD(r)
      const p = r.produtos.find((x) => x.id === ids[0])
      const base = varios || !p ? {} : p.dados
      setF({ ncm: base.ncm || '', cest: base.cest || '', origem: base.origem ?? (varios ? '' : '0'), un: base.un || (varios ? '' : 'UN'), gtin: base.gtin || '', valor_venda: base.valor_venda ?? '',
        empresas: Object.fromEntries(EMPS.map((e) => [e, Object.fromEntries(REGRA.map((k) => [k, base.empresas?.[e]?.[k] ?? '']))])) })
    }).catch((e) => setErro(e.message))
  }, []) // eslint-disable-line
  if (!d || !f) return <Modal title="Produto" onClose={onClose}>{erro ? <div className="err">{erro}</div> : <div className="muted">Carregando…</div>}</Modal>
  const p = varios ? null : d.produtos.find((x) => x.id === ids[0])
  const s = p?.sugestao
  const setG = (k, v) => setF({ ...f, [k]: v })
  const setE = (e, k, v) => setF({ ...f, empresas: { ...f.empresas, [e]: { ...f.empresas[e], [k]: v } } })
  function usarSugestao() {
    const n = { ...f, empresas: { ...f.empresas } }
    for (const k of ['ncm', 'cest', 'gtin', 'origem']) if (s[k]) n[k] = s[k]
    if (s.st) for (const e of EMPS) n.empresas[e] = { ...n.empresas[e], cst: d.empresas[e].simples ? '500' : '60', cfop_dentro: '5405', cfop_fora: '6404' }
    setF(n)
  }
  async function salvar() {
    setBusy(true); setErro('')
    const corpo = varios ? { ids, ...limpar(f) } : f
    try {
      await api('fiscal/config/produtos' + (varios ? '' : '/' + ids[0]), { method: 'PUT', body: corpo })
      onSalvo(varios ? `${ids.length} produtos atualizados.` : `${p.nome}: cadastro fiscal salvo.`)
    } catch (e) { setErro(e.message) }
    setBusy(false)
  }
  const mg = p && Number(f.valor_venda) > 0 ? (1 - p.custo_medio / Number(f.valor_venda)) * 100 : null
  return (
    <Modal wide title={varios ? `Editar ${ids.length} produtos de uma vez` : p?.nome || 'Produto'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={busy || remoto} onClick={salvar}>{busy ? 'Salvando…' : 'Salvar'}</button></>}>
      <div className="pf">
        {erro && <div className="err">{erro}</div>}
        {varios && <div className="note">Só os campos preenchidos mudam nos {ids.length} produtos; os vazios ficam como estão.</div>}
        {s && <div className={'pf-sug' + (s.confianca === 'parecido' ? ' fraca' : '')}>
          <div><b>Sugestão da nota de compra</b> · NF {s.nf} · {s.fornecedor}{s.confianca === 'parecido' && <Badge tone="warn">nome parecido, confira</Badge>}
            <div className="muted">“{s.descricao}” · NCM {s.ncm || '—'} · CEST {s.cest || '—'} · origem {s.origem || '—'} · fornecedor usou CST {s.cst_compra || '—'} / CFOP {s.cfop_compra || '—'}
              {s.st && <> · <b>veio com substituição tributária</b> (sugere CST 60 / CSOSN 500 e CFOP 5405 / 6404)</>}</div></div>
          <button className="btn sm gold" onClick={usarSugestao}>Usar sugestão</button></div>}

        <section className="pf-sec"><h4>Informações do produto</h4>
          <div className="pf-grid">
            {!varios && <><Field label="Código"><div className="calcv">{p.codigo || '—'}</div></Field>
              <Field label="Categoria"><div className="calcv">{p.categoria}</div></Field>
              <Field label="Saldo em estoque"><div className="calcv">{Number(p.saldo).toLocaleString('pt-BR')}</div></Field>
              <Field label="Custo médio"><div className="calcv">{brl(p.custo_medio)}</div></Field></>}
            <Field label="Unidade"><input value={f.un} onChange={(e) => setG('un', e.target.value.toUpperCase())} placeholder={varios ? 'não muda' : 'UN'} /></Field>
            <Field label="GTIN (código de barras)"><input value={f.gtin} onChange={(e) => setG('gtin', e.target.value)} placeholder="sem GTIN" /></Field>
            <Field label="Valor de venda sugerido (R$)"><input type="number" step="0.01" value={f.valor_venda} onChange={(e) => setG('valor_venda', e.target.value)} />
              {mg != null && <small className="muted">margem {mg.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% sobre o custo médio</small>}</Field>
          </div></section>

        <section className="pf-sec"><h4>Dados fiscais</h4>
          <div className="pf-grid">
            <Field label="NCM *"><input value={f.ncm} onChange={(e) => setG('ncm', e.target.value)} placeholder="8 dígitos" /></Field>
            <Field label="CEST"><input value={f.cest} onChange={(e) => setG('cest', e.target.value)} placeholder="7 dígitos (obrigatório com ST)" /></Field>
            <div className="pf-largo"><Field label="Origem da mercadoria"><select value={f.origem} onChange={(e) => setG('origem', e.target.value)}>
              {varios && <option value="">não muda</option>}{ORIGENS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field></div>
          </div></section>

        <section className="pf-sec"><h4>Regra fiscal por empresa</h4>
          <div className="muted pf-ajuda">Deixe em branco para seguir a regra do NCM (ou o padrão da empresa, no PIS/COFINS). Preencha só o que for exceção deste produto.</div>
          <div className="pf-emps">{EMPS.map((e) => <RegraEmpresa key={e} emp={e} f={f} d={d} varios={varios} setE={setE} />)}</div>
        </section>
      </div>
    </Modal>
  )
}

function limpar(f) {          // edição de vários: manda só o que foi preenchido
  const o = {}
  for (const k of ['ncm', 'cest', 'origem', 'un', 'gtin', 'valor_venda']) if (!vazio(f[k])) o[k] = f[k]
  o.empresas = Object.fromEntries(EMPS.map((e) => [e, Object.fromEntries(REGRA.filter((k) => !vazio(f.empresas[e][k])).map((k) => [k, f.empresas[e][k]]))]))
  return o
}

function RegraEmpresa({ emp, f, d, varios, setE }) {
  const info = d.empresas[emp], x = f.empresas[emp]
  const r = resolverTela(f, emp, d.regras, info.padrao, info.simples)
  const ph = (k) => (r.herdado[k] ? `${String(r.herdado[k][0]).replace('.', ',')} (${r.herdado[k][1]})` : varios ? 'não muda' : '—')
  const sel = (k, ops) => <select value={x[k]} onChange={(ev) => setE(emp, k, ev.target.value)}>
    <option value="">{r.herdado[k] ? `seguir: ${ph(k)}` : varios ? 'não muda' : '— escolha —'}</option>{ops.map(([c, l]) => <option key={c} value={c}>{l}</option>)}</select>
  const num = (k) => <input type="number" step="0.01" value={x[k]} onChange={(ev) => setE(emp, k, ev.target.value)} placeholder={ph(k)} />
  return <div className={'pf-emp ' + (emp === 'LUMERIS' ? 'lum' : 'ilu')}>
    <div className="pf-emp-t"><b>{nomeEmp(emp)}</b><span className="muted">{info.regime}</span><span className="spacer" />
      {!varios && (r.falta.length ? <Badge tone="bad">falta {r.falta.join(', ')}</Badge> : <Badge tone="ok">regra completa</Badge>)}</div>
    <div className="pf-grid2">
      <div className="pf-todo"><Field label={info.simples ? 'CSOSN do ICMS' : 'CST do ICMS'}>{sel('cst', info.simples ? CSOSN : CST_NORMAL)}</Field></div>
      <Field label="ICMS (%)">{num('aliq_icms')}</Field>
      <Field label="CFOP dentro de SP"><input value={x.cfop_dentro} onChange={(ev) => setE(emp, 'cfop_dentro', ev.target.value)} placeholder={r.herdado.cfop_dentro ? ph('cfop_dentro') : 'o da operação (5102)'} /></Field>
      <Field label="CFOP fora de SP"><input value={x.cfop_fora} onChange={(ev) => setE(emp, 'cfop_fora', ev.target.value)} placeholder={r.herdado.cfop_fora ? ph('cfop_fora') : 'o da operação (6102)'} /></Field>
      <div className="pf-todo"><Field label="Código de benefício fiscal – cBenef (CST 20/40 em SP)"><input value={x.cbenef} onChange={(ev) => setE(emp, 'cbenef', ev.target.value.toUpperCase())} placeholder={r.herdado.cbenef ? ph('cbenef') : 'ex.: SP010300 (módulo fotovoltaico, art. 30)'} /></Field></div>
      <div className="pf-largo"><Field label="PIS – CST">{sel('pis_cst', CST_PC)}</Field></div>
      <Field label="PIS (%)">{num('pis_aliq')}</Field>
      <div className="pf-largo"><Field label="COFINS – CST">{sel('cofins_cst', CST_PC)}</Field></div>
      <Field label="COFINS (%)">{num('cofins_aliq')}</Field>
      <Field label="IBS/CBS – CST"><input value={x.ibs_cst} onChange={(ev) => setE(emp, 'ibs_cst', ev.target.value)} placeholder={r.herdado.ibs_cst ? ph('ibs_cst') : '000 (integral)'} /></Field>
      <Field label="IBS/CBS – cClassTrib"><input value={x.cclasstrib} onChange={(ev) => setE(emp, 'cclasstrib', ev.target.value)} placeholder={r.herdado.cclasstrib ? ph('cclasstrib') : '000001'} /></Field>
      {info.simples && <div className="pf-largo"><Field label="Atividade do Simples – cAtivSN (2027+)">{sel('cativ_sn', CATIV)}</Field></div>}
    </div>
  </div>
}

// ------------------------------------------------------------------ regra por NCM (criar / editar)
function RegraNcm({ regra, emp, d, onClose, onSalvo, remoto }) {
  const info = d.empresas[emp]
  const [r, setR] = useState(() => ({ ncm: regra.ncm || '', nome: regra.nome || '', dados: Object.fromEntries(REGRA.map((k) => [k, regra.dados?.[k] ?? ''])) }))
  const [erro, setErro] = useState('')
  const set = (k, v) => setR({ ...r, dados: { ...r.dados, [k]: v } })
  const cobre = d.produtos.filter((p) => r.ncm && so(p.dados.ncm).startsWith(so(r.ncm))).length
  async function salvar() {
    try { await api('fiscal/config/regra' + (regra.id ? '/' + regra.id : ''), { method: regra.id ? 'PUT' : 'POST', body: { ...r, empresa: emp } }); onSalvo('Regra salva.') } catch (e) { setErro(e.message) }
  }
  async function excluir() {
    if (!window.confirm(`Excluir a regra do NCM ${regra.ncm}? Os ${cobre} produto(s) que dependem dela ficam sem regra até cadastrar outra.`)) return
    try { await api('fiscal/config/regra/' + regra.id, { method: 'DELETE' }); onSalvo('Regra excluída.') } catch (e) { setErro(e.message) }
  }
  const sel = (k, ops) => <select value={r.dados[k]} onChange={(e) => set(k, e.target.value)}><option value="">{['pis_cst', 'cofins_cst'].includes(k) ? `padrão da empresa (${info.padrao[k]})` : '— escolha —'}</option>
    {ops.map(([c, l]) => <option key={c} value={c}>{l}</option>)}</select>
  return <Modal title={`${regra.id ? 'Regra' : 'Nova regra'} por NCM · ${nomeEmp(emp)}`} onClose={onClose}
    footer={<>{regra.id && <button className="btn danger" disabled={remoto} onClick={excluir}>Excluir</button>}<span className="spacer" />
      <button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={remoto} onClick={salvar}>Salvar regra</button></>}>
    {erro && <div className="err" style={{ marginBottom: 10 }}>{erro}</div>}
    <div className="pf-grid">
      <Field label="NCM (ou o começo dele)"><input value={r.ncm} onChange={(e) => setR({ ...r, ncm: e.target.value })} placeholder="ex.: 8544 ou 85444900" />
        <small className="muted">vale para {cobre} produto(s)</small></Field>
      <div className="pf-largo"><Field label="Nome"><input value={r.nome} onChange={(e) => setR({ ...r, nome: e.target.value })} placeholder="ex.: Cabos elétricos" /></Field></div>
      <div className="pf-largo"><Field label={info.simples ? 'CSOSN do ICMS' : 'CST do ICMS'}>{sel('cst', info.simples ? CSOSN : CST_NORMAL)}</Field></div>
      <Field label="Alíquota do ICMS (%)"><input type="number" step="0.01" value={r.dados.aliq_icms} onChange={(e) => set('aliq_icms', e.target.value)} /></Field>
      <Field label="CFOP dentro de SP"><input value={r.dados.cfop_dentro} onChange={(e) => set('cfop_dentro', e.target.value)} placeholder="o da operação (5102)" /></Field>
      <Field label="CFOP fora de SP"><input value={r.dados.cfop_fora} onChange={(e) => set('cfop_fora', e.target.value)} placeholder="o da operação (6102)" /></Field>
      <div className="pf-largo"><Field label="Código de benefício fiscal – cBenef"><input value={r.dados.cbenef} onChange={(e) => set('cbenef', e.target.value.toUpperCase())} placeholder="ex.: SP010300 (CST 40 módulo FV)" /></Field></div>
      <div className="pf-largo"><Field label="PIS – CST">{sel('pis_cst', CST_PC)}</Field></div>
      <Field label="PIS (%)"><input type="number" step="0.01" value={r.dados.pis_aliq} onChange={(e) => set('pis_aliq', e.target.value)} placeholder={String(info.padrao.pis_aliq).replace('.', ',')} /></Field>
      <div className="pf-largo"><Field label="COFINS – CST">{sel('cofins_cst', CST_PC)}</Field></div>
      <Field label="COFINS (%)"><input type="number" step="0.01" value={r.dados.cofins_aliq} onChange={(e) => set('cofins_aliq', e.target.value)} placeholder={String(info.padrao.cofins_aliq).replace('.', ',')} /></Field>
    </div>
  </Modal>
}

// ------------------------------------------------------------------ Configuração fiscal > Produtos
export function CfgProdutos({ emp = 'ILUMINAR', remoto, salvo }) {
  const [d, setD] = useState(null), [erro, setErro] = useState(''), [q, setQ] = useState(''), [filtro, setFiltro] = useState('falta')
  const [marcados, setMarcados] = useState([]), [editar, setEditar] = useState(null), [regra, setRegra] = useState(null)
  const [menu, setMenu] = useState(false), [imp, setImp] = useState(null)
  const arquivo = useRef(null)
  const carregar = () => api('fiscal/config/produtos').then(setD).catch((e) => setErro(e.message))
  useEffect(() => { carregar() }, [])
  const linhas = useMemo(() => {
    if (!d) return []
    const t = q.trim().toUpperCase()
    return d.produtos.map((p) => ({ ...p, r: p.regra[emp] })).filter((p) => (!t || `${p.codigo || ''} ${p.nome} ${p.dados.ncm || ''}`.toUpperCase().includes(t))
      && (filtro === 'todos' || (filtro === 'falta' ? p.r.pendencias.length > 0 : p.r.pendencias.length === 0)))
  }, [d, q, filtro, emp])
  if (erro && !d) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const info = d.empresas[emp]
  const faltam = d.produtos.filter((p) => p.regra[emp].pendencias.length).length
  const regras = d.regras.filter((r) => r.empresa === emp)
  // NCMs dos produtos (gravados ou sugeridos) ainda sem regra nesta empresa: um clique cria a regra
  const semRegra = {}
  for (const p of d.produtos) {
    const n = so(p.dados.ncm)
    if (n.length === 8 && !regras.some((r) => n.startsWith(r.ncm)) && p.regra[emp].pendencias.length) semRegra[n] = (semRegra[n] || 0) + 1
  }
  const feito = (m) => { setEditar(null); setRegra(null); setMarcados([]); salvo(m); carregar() }
  const comNota = d.produtos.filter((p) => p.sugestao?.confianca === 'nota' && !p.dados.ncm).length
  async function usarSugestoes() {
    try { const r = await api('fiscal/config/produtos', { method: 'POST', body: { acao: 'sugestoes' } }); setD(r); salvo(`NCM/CEST/GTIN das notas de compra gravados em ${r.aplicadas} produto(s).`) } catch (e) { setErro(e.message) }
  }
  const todos = linhas.length > 0 && linhas.every((p) => marcados.includes(p.id))
  const marcar = (id) => setMarcados(marcados.includes(id) ? marcados.filter((x) => x !== id) : [...marcados, id])
  async function enviar(file) {
    if (!file) return
    setImp({ busy: true })
    try {
      const r = await api('fiscal/config/planilha', { method: 'POST', body: { base64: await fileToBase64(file) } })
      setD(r); setImp(r.importacao)
      if (r.importacao.ok) salvo(`Planilha importada: ${r.importacao.regras} regra(s) e ${r.importacao.produtos} produto(s).`)
    } catch (e) { setImp({ ok: false, erros: [e.message] }) }
    arquivo.current.value = ''
  }
  return <div className="grid" style={{ gap: 14 }}>
    <div className="card pf-topo">
      <div><b className="pf-big">{d.produtos.length - faltam}</b><span> de {d.produtos.length} produtos com regra fiscal completa na {nomeEmp(emp)}</span>
        <div className="pf-barra"><span style={{ width: `${((d.produtos.length - faltam) / Math.max(1, d.produtos.length)) * 100}%` }} /></div>
        <div className="muted" style={{ fontSize: 12.5 }}>A NF-e de um produto do estoque só passa na conferência com a regra completa. {info.regime}: {info.simples ? 'CSOSN de 3 dígitos' : 'CST de 2 dígitos'} · PIS/COFINS padrão CST {info.padrao.pis_cst} ({String(info.padrao.pis_aliq).replace('.', ',')}% / {String(info.padrao.cofins_aliq).replace('.', ',')}%).</div></div>
      <span className="spacer" />
      <div className="pf-menu">
        <button className="btn" onClick={() => setMenu(!menu)}>Planilha do contador ▾</button>
        {menu && <div className="pop" style={{ width: 300 }} onMouseLeave={() => setMenu(false)}>
          <button className="btn" style={{ width: '100%', marginBottom: 6 }} onClick={() => { setMenu(false); download('fiscal/config/planilha') }}>⤓ Baixar (produtos, NCMs e sugestões)</button>
          <button className="btn" style={{ width: '100%' }} disabled={remoto} onClick={() => { setMenu(false); arquivo.current.click() }}>⤒ Enviar a planilha preenchida</button>
          <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Se houver qualquer erro na planilha, nada é gravado e a lista de erros aparece aqui.</div>
        </div>}
        <input ref={arquivo} type="file" accept=".xlsx" hidden onChange={(e) => enviar(e.target.files[0])} />
      </div>
    </div>
    {comNota > 0 && <div className="pf-sug"><div><b>{comNota} produtos têm NCM, CEST e GTIN na nota de compra</b> (ligados pela entrada no estoque: mesma NF e mesmo preço).
      <div className="muted">Grava só esses dados gerais; CST e alíquotas continuam pela regra do NCM. Depois, crie a regra de cada NCM com um clique.</div></div>
      <button className="btn gold" disabled={remoto} onClick={usarSugestoes}>Usar as sugestões</button></div>}
    {imp && <div className={imp.ok ? 'note' : 'err'}>{imp.busy ? 'Lendo a planilha…' : imp.ok ? `Planilha importada: ${imp.regras} regra(s) por NCM e ${imp.produtos} produto(s). Backup feito antes.`
      : <><b>Nada foi gravado.</b> Corrija na planilha e envie de novo:{(imp.erros || []).map((e) => <div key={e}>• {e}</div>)}{imp.total_erros > 60 && <div>… e mais {imp.total_erros - 60}.</div>}</>}
      {!imp.busy && <button className="btn sm" style={{ marginLeft: 8 }} onClick={() => setImp(null)}>ok</button>}</div>}

    <div className="card">
      <div className="row"><h2 style={{ margin: 0 }}>Regras por NCM · {nomeEmp(emp)}</h2><span className="muted" style={{ fontSize: 12.5 }}>Uma regra vale para todos os produtos cujo NCM começa igual.</span>
        <span className="spacer" /><button className="btn" disabled={remoto} onClick={() => setRegra({})}>+ Regra</button></div>
      {Object.keys(semRegra).length > 0 && <div className="pf-chips"><span className="muted">NCMs sem regra (clique para criar):</span>
        {Object.entries(semRegra).sort((a, b) => b[1] - a[1]).map(([n, c]) => <button key={n} className="pf-chip" disabled={remoto} onClick={() => setRegra({ ncm: n })}>{n.replace(/(\d{4})(\d{2})(\d{2})/, '$1.$2.$3')} <b>{c}</b></button>)}</div>}
      {regras.length > 0 ? <div className="tablewrap" style={{ marginTop: 10, maxHeight: 280 }}><table className="t"><thead><tr><th>NCM</th><th>Nome</th><th>{info.simples ? 'CSOSN' : 'CST'}</th><th className="num">ICMS %</th><th>PIS</th><th>COFINS</th><th>CFOP SP / fora</th><th className="num">Produtos</th></tr></thead><tbody>
        {regras.map((r) => <tr key={r.id} className="clicavel" onClick={() => setRegra(r)}><td><b>{r.ncm}</b></td><td>{r.nome}</td><td>{r.dados.cst || '—'}</td><td className="num">{r.dados.aliq_icms != null ? money(r.dados.aliq_icms) : '—'}</td>
          <td>{r.dados.pis_cst ? `${r.dados.pis_cst} · ${r.dados.pis_aliq ?? info.padrao.pis_aliq}%` : 'padrão'}</td><td>{r.dados.cofins_cst ? `${r.dados.cofins_cst} · ${r.dados.cofins_aliq ?? info.padrao.cofins_aliq}%` : 'padrão'}</td>
          <td>{r.dados.cfop_dentro || r.dados.cfop_fora ? `${r.dados.cfop_dentro || '—'} / ${r.dados.cfop_fora || '—'}` : 'o da operação'}</td>
          <td className="num">{d.produtos.filter((p) => so(p.dados.ncm).startsWith(r.ncm)).length}</td></tr>)}
      </tbody></table></div> : <div className="muted" style={{ marginTop: 8, fontSize: 13 }}>Nenhuma regra ainda. Comece pelos NCMs acima: cada regra resolve vários produtos de uma vez.</div>}
    </div>

    <div className="card">
      <div className="row"><h2 style={{ margin: 0 }}>Produtos</h2>
        <input type="search" placeholder="Buscar produto ou NCM…" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 260 }} />
        <div className="seg">{[['falta', `Faltando regra (${faltam})`], ['ok', 'Completos'], ['todos', 'Todos']].map(([k, l]) => <button key={k} className={filtro === k ? 'on' : ''} onClick={() => setFiltro(k)}>{l}</button>)}</div>
        <span className="spacer" />
        {marcados.length > 0 && <button className="btn gold" onClick={() => setEditar(marcados)}>Editar {marcados.length} selecionado{marcados.length > 1 ? 's' : ''}</button>}</div>
      <div className="tablewrap big" style={{ marginTop: 10 }}><table className="t pf-tab"><thead><tr>
        <th><input type="checkbox" checked={todos} onChange={() => setMarcados(todos ? [] : linhas.map((p) => p.id))} title="Marcar todos da lista" /></th>
        <th>Código</th><th>Produto</th><th>NCM</th><th>CEST</th><th>{info.simples ? 'CSOSN' : 'CST'}</th><th>De onde vem</th><th>Situação</th></tr></thead><tbody>
        {linhas.map((p) => <tr key={p.id} className={'clicavel' + (marcados.includes(p.id) ? ' sel' : '')} onClick={() => setEditar([p.id])}>
          <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={marcados.includes(p.id)} onChange={() => marcar(p.id)} /></td>
          <td className="muted">{p.codigo}</td><td title={p.nome}><b>{p.nome}</b> <span className="muted">· {p.categoria}</span>{p.sugestao && p.r.pendencias.length > 0 && <span className="pf-tem-sug" title={`Sugestão da NF ${p.sugestao.nf}: NCM ${p.sugestao.ncm}`}>sugestão</span>}</td>
          <td>{p.dados.ncm || <span className="muted">—</span>}</td><td>{p.dados.cest || <span className="muted">—</span>}</td>
          <td>{p.r.valores.cst || <span className="muted">—</span>}</td><td className="muted">{p.r.fonte.cst || ''}</td>
          <td>{p.r.pendencias.length ? <Badge tone="warn">falta {p.r.pendencias.join(', ')}</Badge> : <Badge tone="ok">completa</Badge>}</td></tr>)}
        {linhas.length === 0 && <tr><td colSpan={8} className="muted" style={{ padding: 14 }}>{filtro === 'falta' ? 'Todos os produtos têm regra fiscal completa.' : 'Nenhum produto.'}</td></tr>}
      </tbody></table></div>
    </div>
    {editar && <ProdutoFiscal ids={editar} remoto={remoto} onClose={() => setEditar(null)} onSalvo={feito} />}
    {regra && <RegraNcm regra={regra} emp={emp} d={d} remoto={remoto} onClose={() => setRegra(null)} onSalvo={feito} />}
  </div>
}
