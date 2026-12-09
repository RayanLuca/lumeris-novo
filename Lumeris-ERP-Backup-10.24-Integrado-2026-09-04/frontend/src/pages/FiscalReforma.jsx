import { useEffect, useState } from 'react'
import { api, brl, dateBR } from '../lib'
import { Badge, Field, Modal } from '../components/ui'
import { cap } from './FiscalEmissor'

// Reforma tributária (19/11/2026): apuração de IBS/CBS do mês, agenda de prazos e simulador por projeto (Painel fiscal);
// contingência, inutilização e DIFAL (Configuração fiscal › NF-e).
const mesAtual = () => new Date().toISOString().slice(0, 7)
const pct = (v) => `${String(Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 }))}%`

// ------------------------------------------------------------------ Painel fiscal: reforma
export function PainelReforma() {
  const [mes, setMes] = useState(mesAtual())
  const [ap, setAp] = useState(null), [ag, setAg] = useState([]), [erro, setErro] = useState(''), [sim, setSim] = useState(false)
  const [usar, setUsar] = useState(null)
  const carregar = () => {
    api(`fiscal/apuracao?mes=${mes}`).then(setAp).catch((e) => setErro(e.message))
    api('fiscal/agenda').then(setAg).catch(() => {})
  }
  useEffect(carregar, [mes]) // eslint-disable-line
  async function salvarUso() {
    try {
      await api('fiscal/apuracao', { method: 'PUT', body: { empresa: usar.empresa, mes, ...(usar.saldo !== '' ? { saldo_inicial: usar.saldo } : {}), uso_pis_cofins: usar.uso || 0 } })
      setUsar(null); carregar()
    } catch (e) { window.alert(e.message) }
  }
  const pend = ag.filter((a) => !a.ok)
  return <div className="card">
    <div className="row"><h2 style={{ margin: 0 }}>Reforma tributária · IBS / CBS</h2><span className="spacer" />
      <input type="month" value={mes} onChange={(e) => setMes(e.target.value)} />
      <button className="btn sm gold" onClick={() => setSim(true)}>Simular projeto</button></div>
    {erro && <div className="err">{erro}</div>}
    {pend.length > 0 && <div style={{ margin: '10px 0' }}>{pend.map((a) => <div key={a.titulo} className={'chk ' + (a.situacao === 'urgente' || a.situacao === 'vencido' ? 'no' : 'warn')}>
      <span>!</span><div><b>{dateBR(a.data)}</b> · {a.titulo}{a.empresa && <> · {cap(a.empresa)}</>}<div className="muted">{a.acao}{a.dias >= 0 ? ` (faltam ${a.dias} dias)` : ''}</div></div></div>)}</div>}
    {ap && <div className="grid" style={{ marginTop: 8, gap: 10 }}>{ap.empresas.map((e) => <div key={e.empresa} className="fz-grupo">
      <h4>{cap(e.empresa)} <span className="muted" style={{ fontWeight: 400 }}>· {e.regime}{e.teste ? ' · 2026 teste' : e.simples_das ? ' · no DAS' : ` · CBS ${pct(e.cbs_pct)}${e.provisoria ? ' (provisória)' : ''}`}</span></h4>
      {e.simples_das ? <div className="muted">{e.observacao}</div> : <div className="tablewrap"><table className="t"><thead><tr><th /><th className="num">Débito (vendas)</th><th className="num">Crédito (compras)</th><th className="num">Saldo anterior</th><th className="num">A pagar</th><th className="num">Saldo credor</th></tr></thead>
        <tbody>{['cbs', 'ibs'].map((t) => <tr key={t}><td><b>{t.toUpperCase()}</b></td><td className="num">{brl(e[t].debito)}</td><td className="num">{brl(e[t].credito)}</td>
          <td className="num">{brl(e[t].saldo_anterior)}</td><td className="num"><b>{brl(e[t].a_pagar)}</b>{t === 'cbs' && e.cbs.uso_pis_cofins > 0 && <div className="muted" style={{ fontSize: 11 }}>− {brl(e.cbs.uso_pis_cofins)} saldo PIS/COFINS</div>}</td>
          <td className="num">{brl(e[t].saldo_credor)}</td></tr>)}</tbody></table></div>}
      {!e.simples_das && <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>{e.notas_emitidas} nota(s) emitida(s) · {e.notas_credito} compra(s) com crédito
        {e.notas_fornecedor_simples > 0 && ` (${e.notas_fornecedor_simples} de fornecedor do Simples: só o que ele pagou no DAS)`}
        {(e.vedado.cbs + e.vedado.ibs) > 0 && ` · ${brl(e.vedado.cbs + e.vedado.ibs)} sem direito (uso pessoal)`}. {e.observacao}</div>}
      {e.regime === 'Lucro Real' && <div className="row" style={{ marginTop: 6 }}><span className="muted" style={{ fontSize: 12 }}>Saldo de PIS/COFINS: {brl(e.pis_cofins.saldo_inicial)} · disponível {brl(e.pis_cofins.disponivel)}</span>
        <span className="spacer" /><button className="btn sm" onClick={() => setUsar({ empresa: e.empresa, saldo: e.pis_cofins.saldo_inicial || '', uso: e.pis_cofins.uso_mes || '' })}>Saldo PIS/COFINS</button></div>}
    </div>)}</div>}
    {usar && <Modal title={`Saldo de PIS/COFINS · ${cap(usar.empresa)}`} onClose={() => setUsar(null)}
      footer={<><button className="btn" onClick={() => setUsar(null)}>Cancelar</button><button className="btn pri" onClick={salvarUso}>Salvar</button></>}>
      <div className="note">Créditos de PIS/COFINS escriturados na EFD até dez/2026 continuam valendo e abatem a CBS (LC 214, art. 378). Informe o saldo de 31/12/2026 e quanto usar neste mês.</div>
      <div className="fields"><Field label="Saldo credor em 31/12/2026 (R$)"><input type="number" step="0.01" value={usar.saldo} onChange={(e) => setUsar({ ...usar, saldo: e.target.value })} /></Field>
        <Field label={`Usar para abater a CBS de ${mes}`}><input type="number" step="0.01" value={usar.uso} onChange={(e) => setUsar({ ...usar, uso: e.target.value })} /></Field></div>
    </Modal>}
    {sim && <Simulador onClose={() => setSim(false)} />}
  </div>
}

function Simulador({ onClose }) {
  const [f, setF] = useState({ valor: '', pct_equip: 70, pct_isento: 60, pct_compras: '', margem: '', aliq_das_equip: '', ano: new Date().getFullYear() + 1, aliq_iss: 5, aliq_icms: 18 })
  const [r, setR] = useState(null), [erro, setErro] = useState('')
  const set = (k, v) => setF({ ...f, [k]: v })
  async function simular() { setErro(''); try { setR(await api('fiscal/simular', { method: 'POST', body: f })) } catch (e) { setErro(e.message) } }
  return <Modal wide title="Simulador por projeto" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Fechar</button><button className="btn pri" onClick={simular}>Simular</button></>}>
    <div className="note">Estimativa para decidir por qual empresa e de que jeito faturar. Não substitui a contabilidade.</div>
    {erro && <div className="err">{erro}</div>}
    <div className="fields">
      <Field label="Valor do projeto (R$, sem CBS/IBS)"><input type="number" value={f.valor} onChange={(e) => set('valor', e.target.value)} /></Field>
      <Field label="% que é equipamento"><input type="number" value={f.pct_equip} onChange={(e) => set('pct_equip', e.target.value)} /></Field>
      <Field label="% do equipamento isento de ICMS (módulos)"><input type="number" value={f.pct_isento} onChange={(e) => set('pct_isento', e.target.value)} /></Field>
      <Field label="% do valor em compras com CBS/IBS (crédito)"><input type="number" value={f.pct_compras} placeholder="ex.: 55 (custo do kit)" onChange={(e) => set('pct_compras', e.target.value)} /></Field>
      <Field label="Ano"><select value={f.ano} onChange={(e) => set('ano', e.target.value)}>{[2026, 2027, 2028].map((a) => <option key={a}>{a}</option>)}</select></Field>
      <Field label="ISS (%)"><input type="number" value={f.aliq_iss} onChange={(e) => set('aliq_iss', e.target.value)} /></Field>
      <Field label="Margem de lucro do projeto (%)"><input type="number" value={f.margem} placeholder="soma IRPJ+CSLL na Iluminar" onChange={(e) => set('margem', e.target.value)} /></Field>
      <Field label="DAS do equipamento – Anexo I (%)"><input type="number" value={f.aliq_das_equip} placeholder="vazio = mesmo DAS do serviço" onChange={(e) => set('aliq_das_equip', e.target.value)} /></Field>
    </div>
    {r && <div className="grid g3" style={{ marginTop: 10 }}>{r.cenarios.map((c) => <div key={c.nome} className="fz-grupo">
      <h4>{c.nome} {c.nome === r.menor_carga && <Badge tone="ok">menor imposto</Badge>}</h4>
      {Object.entries(c.impostos).map(([k, v]) => <div key={k} className="row"><span>{k}</span><span className="spacer" /><b>{brl(v)}</b></div>)}
      <div className="row" style={{ borderTop: '1px solid var(--line)', marginTop: 4, paddingTop: 4 }}><span>Impostos ({pct(c.carga_pct)})</span><span className="spacer" /><b>{brl(c.total_impostos)}</b></div>
      <div className="row"><span>Cliente paga</span><span className="spacer" /><b>{brl(c.preco_cliente)}</b></div>
      {c.obs.map((o) => <div key={o} className="muted" style={{ fontSize: 11.5 }}>• {o}</div>)}</div>)}</div>}
    {r?.provisoria && <div className="muted" style={{ fontSize: 12 }}>CBS de {pct(r.cbs_pct)} ainda provisória.</div>}
  </Modal>
}

// ------------------------------------------------------------------ Configuração fiscal › NF-e: contingência, inutilização, DIFAL
export function CfgNfeExtra({ emp, cfg, salvo }) {
  const c0 = cfg.nfe_contingencia || {}
  const [cont, setCont] = useState({ ativa: !!c0.ativa, motivo: c0.motivo || '', desde: c0.desde || '' })
  const [inut, setInut] = useState({ serie: cfg.nfe_serie || '1', inicio: '', fim: '', motivo: '' })
  const [dif, setDif] = useState(null), [erro, setErro] = useState('')
  const regime = cfg.crt !== '1'
  async function salvarCont(ativa) {
    setErro('')
    const v = ativa ? { ativa: true, motivo: cont.motivo, desde: cont.desde || new Date().toISOString().slice(0, 19) } : { ativa: false, motivo: '', desde: '' }
    if (ativa && cont.motivo.trim().length < 15) { setErro('Escreva o motivo da contingência (mín. 15 caracteres, ex.: SEFAZ-SP fora do ar).'); return }
    try { await api(`fiscal/config/empresa/${emp}`, { method: 'PUT', body: { nfe_contingencia: v } }); setCont({ ...cont, ...v }); salvo(ativa ? 'Contingência SVC-AN ligada.' : 'Contingência desligada: volta a emitir na SEFAZ-SP.') } catch (e) { setErro(e.message) }
  }
  async function inutilizar() {
    setErro('')
    if (!window.confirm(`Inutilizar a NF-e série ${inut.serie} nº ${inut.inicio}${inut.fim && inut.fim !== inut.inicio ? ' a ' + inut.fim : ''} na SEFAZ? Não dá para desfazer.`)) return
    try { const r = await api('fiscal/inutilizar', { method: 'POST', body: { empresa: emp, ...inut } }); salvo(`Números inutilizados (protocolo ${r.protocolo}).`); setInut({ ...inut, inicio: '', fim: '', motivo: '' }) } catch (e) { setErro(e.message) }
  }
  return <>
    {erro && <div className="err" style={{ marginBottom: 8 }}>{erro}</div>}
    <div className="grid g2" style={{ marginTop: 12 }}>
      <div className="card"><h2>Contingência (SEFAZ-SP fora do ar)</h2>
        <div className="sub">Liga a emissão pela SEFAZ Virtual do Ambiente Nacional (SVC-AN, tpEmis 6). Use só quando a SEFAZ-SP estiver fora; desligue assim que voltar.</div>
        {cont.ativa ? <div className="note warn"><b>Contingência LIGADA</b> desde {String(cont.desde).replace('T', ' ').slice(0, 16)} · {cont.motivo}</div> : null}
        <Field label="Motivo (aparece na nota)"><input value={cont.motivo} onChange={(e) => setCont({ ...cont, motivo: e.target.value })} placeholder="ex.: SEFAZ-SP fora do ar desde as 9h" /></Field>
        <div className="row" style={{ marginTop: 8 }}><span className="spacer" />{cont.ativa ? <button className="btn" onClick={() => salvarCont(false)}>Desligar contingência</button>
          : <button className="btn danger" onClick={() => salvarCont(true)}>Ligar contingência</button>}</div></div>
      {(cfg.uf || 'SP') === 'SP' ? <div className="card"><h2>Números pulados</h2>
        <div className="note ok">Em São Paulo <b>não existe mais inutilização</b> de NF-e desde 11/11/2026 (Ajuste SINIEF 40/2026, NT 2023.002).
          Se um número ficou sem uso, não precisa fazer nada: siga a numeração normalmente.</div></div>
      : <div className="card"><h2>Inutilizar números pulados</h2>
        <div className="sub">Número de NF-e que ficou sem uso (pulado) precisa ser inutilizado na SEFAZ até o dia 10 do mês seguinte.</div>
        <div className="fields"><Field label="Série"><input value={inut.serie} onChange={(e) => setInut({ ...inut, serie: e.target.value })} /></Field>
          <Field label="Do número"><input type="number" value={inut.inicio} onChange={(e) => setInut({ ...inut, inicio: e.target.value })} /></Field>
          <Field label="Até o número"><input type="number" value={inut.fim} onChange={(e) => setInut({ ...inut, fim: e.target.value })} placeholder="igual ao inicial" /></Field></div>
        <Field label="Motivo (mín. 15 caracteres)"><input value={inut.motivo} onChange={(e) => setInut({ ...inut, motivo: e.target.value })} placeholder="ex.: numeração pulada por falha no sistema" /></Field>
        <div className="row" style={{ marginTop: 8 }}><span className="spacer" /><button className="btn" disabled={!inut.inicio} onClick={inutilizar}>Inutilizar na SEFAZ</button></div></div>}
    </div>
    {regime && <DifalUf emp={emp} cfg={cfg} salvo={salvo} dif={dif} setDif={setDif} />}
  </>
}

const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'TO']

function DifalUf({ emp, cfg, salvo, dif, setDif }) {
  const [sug, setSug] = useState(null)
  useEffect(() => { api('fiscal/opcoes').then((o) => setSug(o.difal_sugerido || {})).catch(() => setSug({})) }, [])
  useEffect(() => { if (sug && !dif) setDif(Object.fromEntries(UFS.map((u) => [u, { interna: '', fcp: '', base_dupla: false, confirmada: false, ...(cfg.difal_uf?.[u] || {}) }]))) }, [sug]) // eslint-disable-line
  if (!dif || !sug) return null
  const set = (u, k, v) => setDif({ ...dif, [u]: { ...dif[u], [k]: v } })
  async function salvar() { try { await api(`fiscal/config/empresa/${emp}`, { method: 'PUT', body: { difal_uf: dif } }); salvo('Tabela do DIFAL salva.') } catch (e) { window.alert(e.message) } }
  return <div className="card" style={{ marginTop: 12 }}><div className="row"><h2 style={{ margin: 0 }}>DIFAL · venda a consumidor de outro estado</h2><span className="spacer" /><button className="btn pri" onClick={salvar}>Salvar</button></div>
    <div className="sub">Alíquota interna do destino e FCP (vazio = sugestão, em cinza). A nota só sai para a UF marcada como <b>confirmada</b> (confira com a contabilidade). Base dupla: estados que calculam pela LC 190/2022 com base dupla.</div>
    <div className="tablewrap"><table className="t"><thead><tr><th>UF</th><th>Interna (%)</th><th>FCP (%)</th><th>Base dupla</th><th>Confirmada</th></tr></thead><tbody>
      {UFS.filter((u) => u !== (cfg.uf || 'SP')).map((u) => <tr key={u}><td><b>{u}</b></td>
        <td><input type="number" step="0.01" style={{ width: 80 }} value={dif[u].interna} placeholder={String(sug[u]?.[0] ?? '')} onChange={(e) => set(u, 'interna', e.target.value)} /></td>
        <td><input type="number" step="0.01" style={{ width: 70 }} value={dif[u].fcp} placeholder={String(sug[u]?.[1] ?? '')} onChange={(e) => set(u, 'fcp', e.target.value)} /></td>
        <td><input type="checkbox" checked={!!dif[u].base_dupla} onChange={(e) => set(u, 'base_dupla', e.target.checked)} /></td>
        <td><input type="checkbox" checked={!!dif[u].confirmada} onChange={(e) => set(u, 'confirmada', e.target.checked)} /></td></tr>)}</tbody></table></div>
  </div>
}

// ------------------------------------------------------------------ Carta de correção (detalhe da NF-e)
export function CartaCorrecao({ n, onClose, feito }) {
  const [texto, setTexto] = useState(''), [erro, setErro] = useState(''), [busy, setBusy] = useState(false)
  const cces = n.servico?.cce || []
  async function enviar() {
    setBusy(true); setErro('')
    try { await api(`fiscal/notas/${n.id}/cce`, { method: 'POST', body: { texto } }); feito('Carta de correção registrada na SEFAZ.'); onClose() } catch (e) { setErro(e.message) }
    setBusy(false)
  }
  return <Modal title={`Carta de correção · NF-e ${n.numero}`} onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={busy || texto.trim().length < 15} onClick={enviar}>{busy ? 'Enviando…' : 'Enviar à SEFAZ'}</button></>}>
    {erro && <div className="err">{erro}</div>}
    <div className="note">Corrige erro de texto (endereço, descrição, dados de transporte…). <b>Não</b> corrige valor, imposto, quantidade, cliente nem data — nesses casos cancele e emita outra. Cada carta nova substitui a anterior: escreva a correção completa.</div>
    {cces.length > 0 && <div className="muted" style={{ fontSize: 12.5, margin: '6px 0' }}>{cces.map((c) => <div key={c.seq}>Nº {c.seq} · {dateBR(String(c.data).slice(0, 10))}: {c.texto}</div>)}</div>}
    <Field label="Correção (15 a 1.000 caracteres)"><textarea rows={4} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="ex.: Onde se lê Rua A, nº 10, leia-se Rua B, nº 100." /></Field>
  </Modal>
}

// ------------------------------------------------------------------ Crédito da nota recebida
export function CreditoRecebida({ r, feito }) {
  const vedado = r.dados?.credito_vedado
  async function marcar() {
    const motivo = vedado ? null : window.prompt('Por que esta compra NÃO dá crédito de CBS/IBS? (ex.: presente para funcionário, uso pessoal do sócio)')
    if (!vedado && !motivo) return
    try { await api(`fiscal/recebidas/${r.id}/credito`, { method: 'POST', body: { vedado: !vedado, motivo } }); feito(vedado ? 'Compra volta a dar crédito.' : 'Compra marcada sem direito a crédito.') } catch (e) { window.alert(e.message) }
  }
  return <div className={'note ' + (vedado ? 'warn' : 'info')}>
    {r.dados?.fornecedor_simples && <div>Fornecedor do <b>Simples Nacional</b>{r.dados?.ibs_cbs_das ? ': crédito só do IBS/CBS que ele recolheu no DAS (valores da nota).' : '.'}</div>}
    {vedado ? <div><b>Sem direito a crédito</b> (uso/consumo pessoal, art. 57): {vedado}</div> : <div>Dá crédito de CBS/IBS (usado na atividade da empresa).</div>}
    <button className="btn sm" style={{ marginTop: 6 }} onClick={marcar}>{vedado ? 'Voltar a dar crédito' : 'Marcar sem direito a crédito'}</button>
  </div>
}

