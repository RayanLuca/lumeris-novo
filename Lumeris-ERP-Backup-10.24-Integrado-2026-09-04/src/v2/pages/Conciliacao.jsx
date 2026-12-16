// Conciliação bancária no modelo Conta Azul: lista de contas financeiras -> tela de conciliação por conta.
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, brl, dateBR, fileToBase64, money, useApp } from '../lib'
import { Badge, Empty, Field, Icon, Modal, Tabs, useToast } from '../components/ui'
import CategoriaDre, { camposCategoria } from '../components/CategoriaDre'

const TIPOS = ['Conta corrente', 'Caixa', 'Poupança', 'Cartão de crédito', 'Aplicação', 'Outra']
const ehItau = (c) => /ita[uú]|^341$/i.test((c.banco || '').trim())
const temApi = (c) => (/inter/i.test(c.banco || '') || ehItau(c)) && c.tipo === 'Conta corrente'

// ---------------------------------------------------------------- Itaú (7/12/2026): dados da conta, credenciais e extrato
function ApiItau({ conta, v0, onClose, onFeito }) {
  const [v, setV] = useState(v0), [erro, setErro] = useState(''), [busy, setBusy] = useState('')
  const [nova, setNova] = useState({ servico: Object.entries(v0.credenciais).find(([, c]) => !c.ativa)?.[0] || 'extrato', client_id: '', token: '' })
  const cob = v.cobranca
  const setCob = (k, x) => setV({ ...v, cobranca: { ...cob, [k]: x } })
  async function salvar() {
    setBusy('Salvando…'); setErro('')
    try {
      const body = { cobranca: cob, ativo: v.ativo }
      if (nova.token.trim()) { setBusy('Gerando o certificado no Itaú…'); Object.assign(body, { servico: nova.servico, client_id: nova.client_id, token_temporario: nova.token }) }
      const r = await api(`banco/contas/${conta.id}/api`, { method: 'PUT', body }); setV(r); setNova({ ...nova, client_id: '', token: '' })
      if (v.ativo && !r.ativo) { setErro('Para buscar o extrato sozinho falta ativar a credencial de Extrato e saldo.') }
      else if (r.ativo) { setBusy('Buscando extrato e saldo no Itaú…'); const b = await api(`banco/contas/${conta.id}/api/buscar`, { method: 'POST', body: {} })
        onFeito(`${conta.nome}: ${b.novas} movimentação(ões) nova(s)${b.saldo != null ? ' · saldo no banco ' + money(b.saldo) : ''}`) }
      else onFeito(`${conta.nome}: dados salvos.`)
    } catch (e) { setErro(e.message) }
    setBusy('')
  }
  return <Modal wide title={`Itaú pela API · ${conta.nome}`} onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>Fechar</button>
      <button className="btn gold" disabled={!!busy} onClick={salvar}>{busy || 'Salvar'}</button></>}>
    {erro && <div className="err" style={{ marginBottom: 8 }}>{erro}</div>}
    <h4 style={{ margin: '0 0 6px' }}>Dados da conta</h4>
    <div className="fields">
      <Field label="Agência"><input value={cob.agencia} onChange={(e) => setCob('agencia', e.target.value)} /></Field>
      <Field label="Conta com dígito"><input value={cob.conta} placeholder="99421-6" onChange={(e) => setCob('conta', e.target.value)} /></Field>
      <Field label="Carteira"><input value={cob.carteira} onChange={(e) => setCob('carteira', e.target.value)} /></Field>
      <Field label="Chave Pix da conta (vai no QR do boleto)"><input value={cob.chave_pix} placeholder="CNPJ, e-mail ou chave aleatória" onChange={(e) => setCob('chave_pix', e.target.value)} /></Field>
      <Field label="Multa após o vencimento (%)"><input type="number" step="0.01" min="0" max="2" value={cob.multa_pct ?? ''} onChange={(e) => setCob('multa_pct', e.target.value)} /></Field>
      <Field label="Juros ao mês (%)"><input type="number" step="0.01" min="0" value={cob.juros_mes_pct ?? ''} onChange={(e) => setCob('juros_mes_pct', e.target.value)} /></Field>
    </div>
    <h4 style={{ margin: '14px 0 6px' }}>Credenciais do Itaú</h4>
    <table className="t"><tbody>{Object.entries(v.credenciais).map(([k, c]) => <tr key={k}><td>{c.nome}</td>
      <td>{c.ativa ? <Badge tone="ok">ativa{c.valido_ate ? ` · certificado até ${dateBR(c.valido_ate)}` : ''}</Badge> : <Badge tone="warn">não ativada</Badge>}</td></tr>)}</tbody></table>
    <div className="note info" style={{ marginTop: 10 }}>
      O Itaú manda um e-mail por API com a planilha <b>Credencial e Token</b>. Escolha a API, cole a <b>CREDENCIAL</b> e o <b>TOKEN</b> e clique em Salvar:
      o sistema gera o certificado no Itaú na hora. O token vale <b>7 dias</b> e serve uma vez só. Depois disso o Itaú leva até 2 dias úteis para liberar.
    </div>
    <div className="fields" style={{ marginTop: 8 }}>
      <Field label="API"><select value={nova.servico} onChange={(e) => setNova({ ...nova, servico: e.target.value })}>
        {Object.entries(v.servicos).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
      <Field label="Credencial (client id)"><input value={nova.client_id} onChange={(e) => setNova({ ...nova, client_id: e.target.value })} /></Field>
      <Field label="Token"><input type="password" autoComplete="new-password" value={nova.token} onChange={(e) => setNova({ ...nova, token: e.target.value })} /></Field>
    </div>
    <label style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 12 }}>
      <input type="checkbox" checked={!!v.ativo} onChange={(e) => setV({ ...v, ativo: e.target.checked })} />
      Buscar extrato e saldo sozinho (7h e de hora em hora das 8h às 18h, em dia útil). Boletos em aberto são conferidos junto.
    </label>
    <div className="hint" style={{ marginTop: 8 }}>
      {v.ultimo_sync && <>Última busca: {dateBR(v.ultimo_sync.slice(0, 10))} {v.ultimo_sync.slice(11, 16)}. </>}
      {v.saldo_banco && <>Saldo no banco: <b>{money(v.saldo_banco.saldo)}</b> ({dateBR(v.saldo_banco.data)}).</>}
    </div>
    {v.ultimo_erro && <div className="err" style={{ marginTop: 6 }}>Último erro: {v.ultimo_erro}</div>}
  </Modal>
}

// ---------------------------------------------------------------- extrato e saldo pela API do banco (18/11/2026)
function ApiBanco({ conta, onClose, onFeito }) {
  const [v, setV] = useState(null), [erro, setErro] = useState(''), [busy, setBusy] = useState('')
  const [crt, setCrt] = useState(null), [key, setKey] = useState(null)
  useEffect(() => { api(`banco/contas/${conta.id}/api`).then((x) => setV({ ...x, client_secret: '' })).catch((e) => setErro(e.message)) }, [conta.id])
  if (v && v.banco === 'itau') return <ApiItau conta={conta} v0={v} onClose={onClose} onFeito={onFeito} />
  async function salvar(ligar) {
    setBusy('Salvando…'); setErro('')
    try {
      const body = { client_id: v.client_id, client_secret: v.client_secret, conta_corrente: v.conta_corrente, ambiente: v.ambiente, ativo: ligar ?? v.ativo }
      if (crt && key) { body.crt_base64 = await fileToBase64(crt); body.key_base64 = await fileToBase64(key) }
      const r = await api(`banco/contas/${conta.id}/api`, { method: 'PUT', body }); setV({ ...r, client_secret: '' }); setCrt(null); setKey(null)
      if (r.ativo) { setBusy('Buscando extrato e saldo no banco…'); const b = await api(`banco/contas/${conta.id}/api/buscar`, { method: 'POST', body: {} })
        onFeito(`${conta.nome}: ${b.novas} movimentação(ões) nova(s) · saldo no banco ${money(b.saldo)}`) }
    } catch (e) { setErro(e.message) }
    setBusy('')
  }
  if (!v) return <Modal title={`API do banco · ${conta.nome}`} onClose={onClose}>{erro ? <div className="err">{erro}</div> : 'Carregando…'}</Modal>
  return <Modal wide title={`Extrato automático · ${conta.nome}`} onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>Fechar</button>
      {v.ativo && <button className="btn" disabled={!!busy} onClick={() => salvar(false)}>Desligar</button>}
      <button className="btn gold" disabled={!!busy} onClick={() => salvar(true)}>{busy || (v.ativo ? 'Salvar e buscar agora' : 'Ligar e buscar agora')}</button></>}>
    {erro && <div className="err" style={{ marginBottom: 8 }}>{erro}</div>}
    <div className="note info">
      <b>No Internet Banking do Inter Empresas</b> (usuário master), abra a área de <b>Integrações (API)</b> e crie uma <b>Nova integração</b>.
      Dê um nome (ex.: “Lumeris Financeiro”) e marque <b>só “Consultar extrato e saldo”</b> — com isso o sistema só lê, não paga nem transfere.
      Depois baixe a <b>chave e o certificado</b> (arquivos .key e .crt) e copie o <b>Client ID</b> e o <b>Client Secret</b> da integração.
    </div>
    <div className="fields" style={{ marginTop: 10 }}>
      <Field label="Client ID"><input value={v.client_id} onChange={(e) => setV({ ...v, client_id: e.target.value })} /></Field>
      <Field label={v.tem_segredo ? 'Client Secret (guardado; digite só para trocar)' : 'Client Secret'}><input type="password" autoComplete="new-password" value={v.client_secret} placeholder={v.tem_segredo ? '••••••••' : ''} onChange={(e) => setV({ ...v, client_secret: e.target.value })} /></Field>
      <Field label={v.tem_certificado ? `Certificado (.crt) — atual: ${v.titular || 'enviado'}${v.valido_ate ? ' · vale até ' + dateBR(v.valido_ate) : ''}` : 'Certificado (.crt)'}><input type="file" accept=".crt,.pem,.cer" onChange={(e) => setCrt(e.target.files[0] || null)} /></Field>
      <Field label="Chave (.key)"><input type="file" accept=".key,.pem" onChange={(e) => setKey(e.target.files[0] || null)} /></Field>
      <Field label="Conta corrente (só se a integração tiver mais de uma conta)"><input value={v.conta_corrente} placeholder="número com dígito, sem zeros à esquerda" onChange={(e) => setV({ ...v, conta_corrente: e.target.value })} /></Field>
      <Field label="Ambiente"><select value={v.ambiente} onChange={(e) => setV({ ...v, ambiente: e.target.value })}><option value="producao">Produção (conta real)</option><option value="homologacao">Teste (sandbox do Inter, dados fictícios)</option></select></Field>
    </div>
    <div className="hint" style={{ marginTop: 8 }}>
      {v.ativo ? <>Ligado: o sistema busca sozinho às 7h e de hora em hora das 8h às 18h, em dia útil, e atualiza o saldo junto.</> : 'Desligado.'}
      {v.ultimo_sync && <> Última busca: {dateBR(v.ultimo_sync.slice(0, 10))} {v.ultimo_sync.slice(11, 16)}.</>}
      {v.saldo_banco && <> Saldo no banco: <b>{money(v.saldo_banco.saldo)}</b> ({dateBR(v.saldo_banco.data)}).</>}
    </div>
    {v.ultimo_erro && <div className="err" style={{ marginTop: 6 }}>Último erro: {v.ultimo_erro}</div>}
  </Modal>
}

// ---------------------------------------------------------------- envio de extrato (arquivo) com configuração de colunas quando preciso
function useEnvio(setToast, onFeito) {
  const [cfgModal, setCfgModal] = useState(null)
  const [resumo, setResumo] = useState(null)
  const [busy, setBusy] = useState(false)

  async function enviar(conta, nome, base64, config) {
    setBusy(true)
    try {
      const r = await api(`banco/contas/${conta.id}/importar`, { method: 'POST', body: { nome, base64, config } })
      if (r.precisa_config) {
        setCfgModal({ conta, nome, base64, previa: r.previa || [], aviso: r.aviso, cfg: config || conta.config || { primeira_linha: 2, col_data: 1, col_desc: 2, col_desc2: '', col_valor: 3, col_debito: '' } })
      } else {
        setCfgModal(null); setResumo({ conta, ...r }); onFeito()
      }
    } catch (e) { setToast(e.message) } finally { setBusy(false) }
  }
  async function aoEscolher(conta, file) {
    if (!file) return
    enviar(conta, file.name, await fileToBase64(file))
  }
  const modais = (
    <>
      {cfgModal && (
        <Modal title={`Configurar colunas · ${cfgModal.conta.nome}`} onClose={() => setCfgModal(null)} wide
          footer={<><button className="btn" onClick={() => setCfgModal(null)}>Cancelar</button><button className="btn pri" disabled={busy} onClick={() => enviar(cfgModal.conta, cfgModal.nome, cfgModal.base64, Object.fromEntries(Object.entries(cfgModal.cfg).map(([k, v]) => [k, v === '' ? null : Number(v)])))}>Importar com estas colunas</button></>}>
          <p className="hint">{cfgModal.aviso || 'Não reconheci os títulos das colunas deste arquivo. Informe o número da linha onde começam as transações e o número de cada coluna (A=1, B=2…). Isso é gravado para esta conta e usado nos próximos envios.'}</p>
          <div className="fields">
            {[['primeira_linha', '1ª linha de transação'], ['col_data', 'Coluna da data'], ['col_desc', 'Coluna da descrição'], ['col_desc2', 'Descrição 2 (opcional)'], ['col_valor', 'Coluna do valor (ou crédito)'], ['col_debito', 'Coluna do débito (se separado)']].map(([k, l]) => (
              <Field key={k} label={l}><input type="number" min="1" value={cfgModal.cfg[k] ?? ''} onChange={(e) => setCfgModal({ ...cfgModal, cfg: { ...cfgModal.cfg, [k]: e.target.value } })} /></Field>))}
          </div>
          <div className="tablewrap" style={{ marginTop: 10, maxHeight: 280 }}><table className="t">
            <thead><tr><th>#</th>{(cfgModal.previa[0] || []).slice(0, 10).map((_, j) => <th key={j}>{j + 1}</th>)}</tr></thead>
            <tbody>{cfgModal.previa.map((row, i) => <tr key={i}><td>{i + 1}</td>{row.slice(0, 10).map((c, j) => <td key={j}>{c === null || c === undefined ? '' : String(c)}</td>)}</tr>)}</tbody>
          </table></div>
        </Modal>)}
      {resumo && (
        <Modal title="Extrato importado" onClose={() => setResumo(null)} footer={<button className="btn pri" onClick={() => setResumo(null)}>Ok</button>}>
          <p><b>{resumo.conta.nome}</b></p>
          <div className="grid g3">
            <div className="card kpi small"><div className="lab">Linhas novas</div><div className="val">{resumo.novas}</div></div>
            <div className="card kpi small"><div className="lab">Já existiam</div><div className="val">{resumo.repetidas}</div></div>
            <div className="card kpi small"><div className="lab">Ignoradas</div><div className="val">{resumo.ignoradas}</div></div>
          </div>
          <p className="hint" style={{ marginTop: 10 }}>Período do arquivo: {dateBR(resumo.periodo[0])} a {dateBR(resumo.periodo[1])}. As linhas anteriores continuam guardadas: nada foi apagado nem duplicado.</p>
        </Modal>)}
    </>
  )
  return { aoEscolher, modais, busy }
}

function BotaoImportar({ conta, envio, children }) {
  const ref = useRef(null)
  return (
    <>
      <input ref={ref} type="file" accept=".csv,.xlsx,.xlsm,.ofx,.qfx,.txt" style={{ display: 'none' }} onChange={(e) => { envio.aoEscolher(conta, e.target.files[0]); e.target.value = '' }} />
      <button className="btn" disabled={envio.busy} onClick={() => ref.current && ref.current.click()}><Icon n="down" /> {children || 'Importar extrato'}</button>
    </>
  )
}

// ---------------------------------------------------------------- lista de contas financeiras
function ListaContas({ onAbrir }) {
  const { refreshKey, bump, visao } = useApp()
  const [listaToda, setLista] = useState(null)
  // filtro do topo: toda conta bancária tem empresa titular, então "Sem empresa" mostra todas
  const lista = listaToda && (visao === 'ILUMINAR' || visao === 'LUMERIS') ? listaToda.filter((c) => c.empresa === visao) : listaToda
  const [erro, setErro] = useState('')
  const [ed, setEd] = useState(null)
  const [mv, setMv] = useState(null)          // { conta, tipo: 'deposito' | 'retirada' | 'ajuste', valor, data, descricao }
  const [apiConta, setApiConta] = useState(null)   // extrato automático pela API do banco
  async function buscarAgora(c) {
    try { const b = await api(`banco/contas/${c.id}/api/buscar`, { method: 'POST', body: {} }); setToast(`${c.nome}: ${b.novas} nova(s) · saldo no banco ${money(b.saldo)}`); load(); bump() } catch (e) { setToast(e.message); load() }
  }
  const [toast, setToast] = useToast()
  const load = useCallback(() => { api('banco/contas').then((r) => { setLista(r); setErro('') }).catch((e) => setErro(e.message)) }, [])
  useEffect(load, [load, refreshKey])
  const envio = useEnvio(setToast, () => { load(); bump() })

  async function salvar() {
    try {
      if (ed.id) await api(`banco/contas/${ed.id}`, { method: 'PUT', body: ed })
      else await api('banco/contas', { method: 'POST', body: ed })
      setEd(null); load(); bump()
    } catch (e) { setToast(e.message) }
  }
  async function salvarMv() {
    try {
      if (mv.tipo === 'ajuste') await api(`banco/contas/${mv.conta.id}/ajustar-saldo`, { method: 'POST', body: { saldo: mv.valor } })
      else await api(`banco/contas/${mv.conta.id}/${mv.tipo}`, { method: 'POST', body: { valor: mv.valor, data: mv.data, descricao: mv.descricao } })
      setToast(mv.tipo === 'deposito' ? 'Depósito lançado.' : mv.tipo === 'retirada' ? 'Retirada lançada.' : 'Saldo ajustado.')
      setMv(null); load(); bump()
    } catch (e) { setToast(e.message) }
  }
  const abrirMv = (conta, tipo) => setMv({ conta, tipo, valor: tipo === 'ajuste' ? String(conta.saldo) : '', data: new Date().toISOString().slice(0, 10), descricao: '' })
  async function excluir(c) {
    if (!window.confirm(`Excluir a conta “${c.nome}”?`)) return
    try { await api(`banco/contas/${c.id}`, { method: 'DELETE' }); load() } catch (e) { setToast(e.message) }
  }
  async function sugeridasTodas() {
    try {
      let n = 0
      if (lista.length === listaToda.length) n = (await api('banco/conciliar-sugestoes', { method: 'POST', body: {} })).conciliadas
      else for (const c of lista.filter((x) => x.sugeridas > 0)) n += (await api('banco/conciliar-sugestoes', { method: 'POST', body: { conta_id: c.id } })).conciliadas
      setToast(`${n} linha(s) conciliada(s) automaticamente.`); load(); bump()
    } catch (e) { setToast(e.message) }
  }
  const totalSug = (lista || []).reduce((s, c) => s + (c.sugeridas || 0), 0)

  return (
    <>
      <div className="barra">
        <p className="hint" style={{ margin: 0, flex: 1 }}>Suba o extrato de cada conta todos os dias: o sistema acrescenta só o que é novo e guarda todo o histórico. Depois clique em <b>Conciliar</b> na conta.</p>
        {totalSug > 0 && <button className="btn" onClick={sugeridasTodas}>Conciliar as {totalSug} sugestões certeiras</button>}
        <button className="btn gold" onClick={() => setEd({ nome: '', tipo: 'Conta corrente', banco: '', empresa: 'ILUMINAR', saldo_inicial: 0 })}><Icon n="plus" /> Nova conta financeira</button>
      </div>
      {erro && <div className="err">{erro}</div>}
      {visao === 'SEM' && <div className="note info" style={{ marginTop: 10 }}>Toda conta bancária tem empresa titular, então com “Sem empresa” no topo aparecem todas as contas. Para ver os lançamentos sem empresa, use Contas a pagar / receber ou o Extrato.</div>}
      {lista && listaToda && lista.length < listaToda.length && <div className="hint" style={{ marginTop: 8 }}>Mostrando só as contas da {visao === 'ILUMINAR' ? 'Iluminar' : 'Lumeris'} ({lista.length} de {listaToda.length}).</div>}
      <div className="card" style={{ padding: 0, marginTop: 12 }}>
        {!lista ? <p style={{ padding: 16 }}>Carregando…</p> : (
          <div className="tablewrap" style={{ border: 0 }}><table className="t contas-fin">
            <thead><tr><th>Banco</th><th>Nome da conta</th><th>Tipo</th><th>Empresa</th><th className="num">Saldo (R$)</th><th>Conciliações pendências</th><th>Último extrato</th><th>Extrato bancário</th><th /></tr></thead>
            <tbody>{lista.map((c) => (
              <tr key={c.id} style={c.ativa ? null : { opacity: 0.55 }}>
                <td><strong>{c.banco || '–'}</strong></td>
                <td>{c.nome}</td>
                <td>{c.tipo}</td>
                <td><span className={'selo-emp ' + String(c.empresa || '').toLowerCase()}>{c.empresa}</span></td>
                {c.exposto === false
                  ? <td className="num cf-saldo"><div className="cf-valor muted">—</div><div className="hint">saldo dentro da conta (Conciliar)</div></td>
                  : <td className="num cf-saldo"><div className="cf-valor">{money(c.saldo)}</div>                  {c.saldo_banco && (() => { const dif = Math.round((c.saldo_banco.saldo - c.saldo_extrato) * 100) / 100
                    return <div className={'hint ' + (Math.abs(dif) >= 0.01 ? 'neg' : 'pos')} title={`Saldo informado pelo banco em ${dateBR(c.saldo_banco.data)} ${(c.saldo_banco.consultado_em || '').slice(11, 16)} x saldo do extrato no sistema (${money(c.saldo_extrato)})`}>
                      banco {money(c.saldo_banco.saldo)}{Math.abs(dif) >= 0.01 ? ` · diferença ${money(dif)}` : ' · confere'}</div> })()}
                  <div className="noprint cf-botoes">
                    <button className="btn sm" onClick={() => abrirMv(c, 'deposito')}>+ Depósito</button>{' '}
                    <button className="btn sm" onClick={() => abrirMv(c, 'retirada')}>− Retirada</button>{' '}
                    <button className="btn sm" title="Informar o saldo atual correto da conta" onClick={() => abrirMv(c, 'ajuste')}>Ajustar</button>
                  </div></td>}
                <td>{c.pendentes > 0 ? <Badge tone="warn">{c.pendentes} pendente{c.pendentes === 1 ? '' : 's'}{c.sugeridas ? ` · ${c.sugeridas} sugerida${c.sugeridas === 1 ? '' : 's'}` : ''}</Badge> : <Badge tone="ok">{c.movimentacoes ? 'Em dia' : 'Sem extrato'}</Badge>}</td>
                <td>{c.ultima_data ? dateBR(c.ultima_data) : '–'}{c.ultima_importacao ? <div className="hint">enviado {dateBR(c.ultima_importacao.criado_em.slice(0, 10))}</div> : null}</td>
                <td><div className="cf-extrato"><BotaoImportar conta={c} envio={envio}>Importar</BotaoImportar>
                  {temApi(c) && <div className="cf-api">
                    {c.api?.ativo ? <><Badge tone={c.api.ultimo_erro ? 'bad' : 'ok'}>{c.api.ultimo_erro ? 'API com erro' : 'automático'}</Badge>{' '}
                      <button className="btn sm" title={c.api.ultimo_sync ? `última busca ${c.api.ultimo_sync.slice(8, 10)}/${c.api.ultimo_sync.slice(5, 7)} ${c.api.ultimo_sync.slice(11, 16)}` : ''} onClick={() => buscarAgora(c)}>Buscar agora</button></> : null}{' '}
                    <button className="btn sm" onClick={() => setApiConta(c)}>API</button></div>}</div></td>
                <td><div className="cf-acoes">
                  <button className="btn sm gold" onClick={() => onAbrir(c.id)}>Conciliar</button>
                  <button className="btn sm" onClick={() => setEd({ ...c })}>Editar</button>
                  <button className="btn sm danger" onClick={() => excluir(c)}>Excluir</button>
                </div></td>
              </tr>))}</tbody>
          </table></div>)}
      </div>
      {envio.modais}
      {apiConta && <ApiBanco conta={apiConta} onClose={() => { setApiConta(null); load() }} onFeito={(m) => { setToast(m); load(); bump() }} />}
      {mv && (
        <Modal title={`${mv.tipo === 'deposito' ? 'Depósito' : mv.tipo === 'retirada' ? 'Retirada' : 'Ajustar saldo'} · ${mv.conta.nome}`} onClose={() => setMv(null)}
          footer={<><button className="btn" onClick={() => setMv(null)}>Cancelar</button><button className="btn pri" onClick={salvarMv}>Salvar</button></>}>
          {mv.tipo === 'ajuste'
            ? <p className="hint">Saldo atual no sistema: <b>{money(mv.conta.saldo)}</b>. Informe o saldo correto; a diferença entra no saldo inicial da conta (não cria movimentação).</p>
            : <p className="hint">{mv.tipo === 'deposito' ? 'Coloca' : 'Tira'} valor do saldo e aparece no Extrato de movimentações. Não precisa conciliar.</p>}
          <Field label={mv.tipo === 'ajuste' ? 'Saldo correto (R$)' : 'Valor (R$)'}><input type="number" step="0.01" autoFocus value={mv.valor} onChange={(e) => setMv({ ...mv, valor: e.target.value })} /></Field>
          {mv.tipo !== 'ajuste' && <Field label="Data"><input type="date" value={mv.data} onChange={(e) => setMv({ ...mv, data: e.target.value })} /></Field>}
          {mv.tipo !== 'ajuste' && <Field label="Descrição (opcional)"><input value={mv.descricao} onChange={(e) => setMv({ ...mv, descricao: e.target.value })} placeholder={mv.tipo === 'deposito' ? 'Ex.: aporte dos sócios' : 'Ex.: retirada de lucros'} /></Field>}
        </Modal>)}
      {ed && (
        <Modal title={ed.id ? 'Editar conta financeira' : 'Nova conta financeira'} onClose={() => setEd(null)}
          footer={<><button className="btn" onClick={() => setEd(null)}>Cancelar</button><button className="btn pri" onClick={salvar}>Salvar</button></>}>
          <Field label="Nome da conta"><input type="text" value={ed.nome || ''} onChange={(e) => setEd({ ...ed, nome: e.target.value })} /></Field>
          <Field label="Banco"><input type="text" value={ed.banco || ''} onChange={(e) => setEd({ ...ed, banco: e.target.value })} placeholder="Inter, Santander…" /></Field>
          <Field label="Tipo"><select value={ed.tipo || ''} onChange={(e) => setEd({ ...ed, tipo: e.target.value })}>{TIPOS.map((t) => <option key={t}>{t}</option>)}</select></Field>
          <Field label="Empresa titular"><select value={ed.empresa || 'ILUMINAR'} onChange={(e) => setEd({ ...ed, empresa: e.target.value })}><option>ILUMINAR</option><option>LUMERIS</option></select></Field>
          <Field label="Saldo inicial (antes do 1º extrato importado)"><input type="number" step="0.01" value={ed.saldo_inicial ?? 0} onChange={(e) => setEd({ ...ed, saldo_inicial: e.target.value })} /></Field>
          <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={ed.ativa !== 0 && ed.ativa !== false} onChange={(e) => setEd({ ...ed, ativa: e.target.checked })} /> Conta ativa</label>
        </Modal>)}
      {toast}
    </>
  )
}

// ---------------------------------------------------------------- cartão de uma linha do banco + lançamento
// 2/12/2026: par no modelo do Conta Azul (faixa no topo, data com dia da semana, valor grande, Conciliar no meio),
// nas cores da marca: amarelo quando há lançamento encontrado, preto quando ainda falta achar.
const SEMANA = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado']
function diaSemana(iso) {
  const [y, m, d] = String(iso || '').slice(0, 10).split('-').map(Number)
  return y ? SEMANA[new Date(y, m - 1, d).getDay()] : ''
}
function Valor({ v, sinal }) {
  return <span className={'cc-valor ' + (v < 0 ? 'neg' : 'pos')}><small>R$</small> {sinal ? money(v) : money(Math.abs(v))}</span>
}
function Campo({ rotulo, children }) {
  return <div className="cc-campo"><span>{rotulo}:</span> {children || <i>não informado</i>}</div>
}

// lançamento sugerido, no mesmo formato do cartão do banco
function SugestaoDet({ c, saida, onAjustar }) {
  return (
    <>
      <div className="cc-cab">
        <Valor v={saida ? -c.valor : c.valor} sinal />
        <span className="cc-data"><b>{dateBR(c.vencimento) || '–'}</b> {diaSemana(c.vencimento)}</span>
      </div>
      <div className="cc-corpo">
        <div className="cc-titulo">{c.descricao}</div>
        <div className="cc-grade">
          <Campo rotulo={saida ? 'Fornecedor' : 'Cliente'}>{c.cliente}</Campo>
          <Campo rotulo="Categoria">{c.categoria}</Campo>
          <Campo rotulo="Empresa">{c.empresa}</Campo>
          <Campo rotulo="Centro de custo">{c.centro_custos}</Campo>
          <Campo rotulo="Situação">{c.baixado ? 'já baixado' : 'em aberto'}</Campo>
          <Campo rotulo="Data">{c.gap === 0 ? 'mesma data do banco' : c.gap !== null && c.gap !== undefined ? `${c.gap} dia(s) de diferença` : null}</Campo>
        </div>
      </div>
      {onAjustar && <div className="cc-rod"><span className="hint">Desconto, juros ou multa?</span>
        <button type="button" className="btn sm" onClick={() => onAjustar(c)}>Ajustar valor</button></div>}
    </>
  )
}

function Candidato({ c, destaque, onAjustar }) {
  return (
    <div className={'lanc' + (destaque ? ' dest' : '')}>
      <div className="l1"><b>{c.descricao}</b><span className="num">{brl(c.valor)}
        {onAjustar && <button type="button" className="btn sm ajustar" title="Acertar o valor: desconto, juros, multa ou valor final" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onAjustar(c) }}>Ajustar</button>}</span></div>
      <div className="l2">{c.cliente && c.cliente !== c.descricao ? <span>{c.cliente}</span> : null}{c.categoria ? <span className="chip">{c.categoria}</span> : null}
        <span>venc. {dateBR(c.vencimento) || '–'}</span>{c.empresa ? <span className="chip emp">{c.empresa}</span> : null}{c.baixado ? <span className="chip ok">já baixado</span> : null}{c.gap !== undefined && c.gap !== null ? <span className="hint">{c.gap === 0 ? 'mesma data' : `${c.gap} dia(s) de diferença`}</span> : null}</div>
    </div>
  )
}

// Ajuste do valor de um lançamento direto na conciliação (desconto, juros, multa ou valor final).
// O ajuste é gravado no próprio lançamento (parcela do projeto, custo, contínua ou avulso).
function AjusteModal({ c, valorBanco, onClose, onSalvo, setToast }) {
  const [f, setF] = useState({ desconto: '', juros: '', multa: '', final: '', observacao: '' })
  const [busy, setBusy] = useState(false)
  const atual = Number(c.valor) || 0
  const porFinal = f.final !== ''
  const calc = porFinal ? Number(f.final) || 0 : atual - Number(f.desconto || 0) + Number(f.juros || 0) + Number(f.multa || 0)
  const dif = Math.round((calc - atual) * 100) / 100
  const setItem = (k) => (e) => setF({ ...f, [k]: e.target.value, final: '' })
  async function salvar() {
    setBusy(true)
    try {
      const body = { origem: c.origem, ref: c.ref, n: c.n, observacao: f.observacao, valor_atual: c.valor,   // só ajusta se o valor ainda for este
        ...(porFinal ? { valor_final: f.final } : { desconto: f.desconto, juros: f.juros, multa: f.multa }) }
      const r = await api('banco/ajustar', { method: 'POST', body })
      setToast(`Lançamento ajustado: ${brl(r.valor_antes)} → ${brl(r.valor)}. Agora é só marcar e clicar em Conciliar.`)
      onSalvo()
    } catch (e) { setToast(e.message) } finally { setBusy(false) }
  }
  const projeto = ['instalacao', 'manutencao', 'seguros'].includes(c.origem)
  return (
    <Modal title="Ajustar valor do lançamento" onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={busy || Math.abs(dif) < 0.005 || calc <= 0} onClick={salvar}>Salvar ajuste</button></>}>
      <p className="hint"><b>{c.descricao}</b>{c.cliente ? ` · ${c.cliente}` : ''}{c.baixado ? ' · já baixado' : ''}. O ajuste é gravado no próprio lançamento{projeto ? ' e no projeto' : ''}.</p>
      <div className="fields">
        <Field label="Valor atual"><input type="text" readOnly value={money(atual)} /></Field>
        <Field label="Desconto (R$)"><input type="number" step="0.01" min="0" value={f.desconto} onChange={setItem('desconto')} placeholder="0,00" /></Field>
        <Field label="Juros (R$)"><input type="number" step="0.01" min="0" value={f.juros} onChange={setItem('juros')} placeholder="0,00" /></Field>
        <Field label="Multa (R$)"><input type="number" step="0.01" min="0" value={f.multa} onChange={setItem('multa')} placeholder="0,00" /></Field>
        <Field label="Valor final (R$)"><input type="number" step="0.01" min="0" value={porFinal ? f.final : (Math.round(calc * 100) / 100)}
          onChange={(e) => setF({ ...f, final: e.target.value, desconto: '', juros: '', multa: '' })} /></Field>
      </div>
      <div className="row" style={{ marginTop: 6 }}>
        <button type="button" className="link" onClick={() => setF({ ...f, final: String(valorBanco), desconto: '', juros: '', multa: '' })}>Usar o valor da linha do banco ({money(valorBanco)})</button>
      </div>
      <Field label="Observação (opcional)"><input type="text" value={f.observacao} onChange={(e) => setF({ ...f, observacao: e.target.value })} placeholder="Ex.: desconto negociado por pagamento à vista" /></Field>
      <div className="note" style={{ marginTop: 10 }}>
        <div><b>Novo valor: {money(calc)}</b>{Math.abs(dif) >= 0.005 && <> · {dif < 0 ? `desconto de ${money(-dif)}` : `acréscimo de ${money(dif)}${porFinal ? ' (lançado como juros)' : ''}`}</>}</div>
        {projeto && dif < 0 && <div>O desconto reduz a <b>Venda valor</b> do projeto em {money(-dif)}.</div>}
        {!projeto && <div>O valor do lançamento passa a ser {money(calc)}{c.origem === 'custo' ? ' (também na DRE do mês do custo)' : ''}.</div>}
      </div>
    </Modal>
  )
}

function CartaoPendente({ m, contas, opc, onFeito, setToast }) {
  const [ajuste, setAjuste] = useState(null)
  m = m.candidatos ? m : { ...m, candidatos: [] }
  const [modo, setModo] = useState(m.transf_sugerida ? 'transf' : m.candidatos.length ? 'sug' : 'buscar')
  const [idx, setIdx] = useState(0)
  const [q, setQ] = useState('')
  const [res, setRes] = useState(null)
  const [escolha, setEscolha] = useState({})
  const { meta } = useApp()
  const novoInicial = () => {
    const cod = meta?.categoria_codigo?.[m.categoria_sugerida]      // de-para do extrato → subcategoria → linha da DRE
    const sub = m.valor < 0 && (meta?.subcategorias || []).find((s) => s.nome === m.categoria_sugerida && s.codigo === cod)
    const v = sub ? `${cod}|${sub.nome}` : String(cod)
    return { descricao: '', fornecedor_cliente: '', centro_custos: '', ...(cod ? { ...camposCategoria(v, meta.plano || []), cat_sel: v } : {}) }
  }
  const [novo, setNovo] = useState(novoInicial)
  const [dest, setDest] = useState(m.transf_sugerida ? String(m.transf_sugerida) : '')
  const [busy, setBusy] = useState(false)
  const entrada = m.valor > 0

  async function buscar(texto) {
    try { setRes(await api(`banco/buscar?mov_id=${m.id}&q=${encodeURIComponent(texto)}&abertos=${texto ? 0 : 1}`)) } catch (e) { setToast(e.message) }
  }
  useEffect(() => { if (modo === 'buscar') buscar(q) }, [modo]) // eslint-disable-line

  async function conciliar(itens, forcar) {
    setBusy(true)
    try {
      await api('banco/conciliar', { method: 'POST', body: { mov_id: m.id, itens, forcar } })
      setToast('Conciliado.'); onFeito()
    } catch (e) {
      if (/diferente da linha/.test(e.message) && itens.length === 1 && !forcar && window.confirm(`${e.message}\n\nConciliar assim mesmo e ajustar o valor do lançamento para o valor do banco?`)) return conciliar(itens, true)
      setToast(e.message)
    } finally { setBusy(false) }
  }
  async function post(path, body, msg) {
    setBusy(true)
    try { await api(path, { method: 'POST', body: { mov_id: m.id, ...body } }); setToast(msg); onFeito() } catch (e) { setToast(e.message) } finally { setBusy(false) }
  }
  const marcados = (res || []).filter((r) => escolha[r.chave])
  const somaMarcados = marcados.reduce((s, r) => s + r.valor, 0)
  const cand = m.candidatos[idx]

  const achou = !m.arquivado && modo === 'sug' && !!cand
  return (
    <div className={'par' + (achou ? ' achou' : '')}>
      <div className="banco-card">
        <div className="cc-cab">
          <span className="cc-data"><b>{dateBR(m.data)}</b> {diaSemana(m.data)}</span>
          <Valor v={m.valor} sinal />
        </div>
        <div className="cc-corpo">
          <div className="cc-titulo">{m.descricao || '(sem descrição)'}</div>
          <div className="cc-grade um">
            <Campo rotulo="Tipo">{entrada ? 'Recebimento' : 'Pagamento'}</Campo>
          </div>
        </div>
        <div className="cc-rod">
          <span className="cc-selo">{m.manual ? 'Lançada à mão' : 'Extrato do banco'}</span>
          <span className="spacer" />
          {m.manual && <button className="btn sm danger" onClick={() => window.confirm('Excluir esta movimentação lançada à mão?') && api(`banco/mov/${m.id}`, { method: 'DELETE' }).then(onFeito).catch((e) => setToast(e.message))}>Excluir</button>}
          {m.arquivado ? <button className="btn sm" onClick={() => post('banco/arquivar', { arquivar: false }, 'Desarquivado.')}>Desarquivar</button>
            : <button className="btn sm" title="Esconde esta linha da lista de pendentes (ex.: não precisa de lançamento)" onClick={() => post('banco/arquivar', { arquivar: true }, 'Arquivado.')}>Arquivar</button>}
        </div>
      </div>
      <div className="cc-meio">
        {achou
          ? <><span className="cc-encontrado">{m.auto ? 'Encontramos' : 'Possível par'}</span>
            <button className="btn gold" disabled={busy} onClick={() => conciliar([{ origem: cand.origem, ref: cand.ref, n: cand.n }])}>Conciliar</button></>
          : <span className="seta">⇄</span>}
      </div>
      <div className="lanc-card">
        {!m.arquivado && (
          <>
            <div className="mini-tabs">
              {m.candidatos.length > 0 && <button className={modo === 'sug' ? 'on' : ''} onClick={() => setModo('sug')}>Sugestão{m.candidatos.length > 1 ? ` (${m.candidatos.length})` : ''}</button>}
              <button className={modo === 'buscar' ? 'on' : ''} onClick={() => setModo('buscar')}>Buscar lançamento</button>
              <button className={modo === 'novo' ? 'on' : ''} onClick={() => setModo('novo')}>Novo lançamento</button>
              <button className={modo === 'transf' ? 'on' : ''} onClick={() => setModo('transf')}>Nova transferência{m.transf_sugerida ? ' ✓' : ''}</button>
            </div>
            {modo === 'sug' && cand && (
              <>
                <SugestaoDet c={cand} saida={!entrada} onAjustar={setAjuste} />
                {m.candidatos.length > 1 && <div className="outras"><span className="hint">Outras:</span>
                  {m.candidatos.map((c, k) => k !== idx && <button key={c.chave} className="btn sm" onClick={() => setIdx(k)} title={c.descricao}>{c.descricao.slice(0, 26)} · {dateBR(c.vencimento)}</button>)}
                </div>}
              </>)}
            {modo === 'buscar' && (
              <>
                <div className="row" style={{ gap: 6 }}>
                  <input style={{ flex: 1 }} placeholder="Descrição, nome ou valor…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && buscar(q)} />
                  <button className="btn" onClick={() => buscar(q)}>Buscar</button>
                </div>
                <div className="resultados">
                  {res === null ? <p className="hint">Buscando…</p> : res.length === 0 ? <p className="hint">Nenhum lançamento encontrado. Use “Novo lançamento” para criar.</p> : res.map((r) => (
                    <label key={r.chave} className="item"><input type="checkbox" checked={!!escolha[r.chave]} onChange={(e) => setEscolha({ ...escolha, [r.chave]: e.target.checked })} /><Candidato c={r} onAjustar={setAjuste} /></label>))}
                </div>
                {marcados.length > 0 && (
                  <div className="acoes">
                    <span className="hint">{marcados.length} selecionado(s): {brl(somaMarcados)} {Math.abs(somaMarcados - Math.abs(m.valor)) > 0.01 ? `· diferença ${brl(Math.abs(m.valor) - somaMarcados)}` : '· bate com o banco'}</span>
                    <button className="btn gold" disabled={busy} onClick={() => conciliar(marcados.map((r) => ({ origem: r.origem, ref: r.ref, n: r.n })))}>Conciliar{marcados.length > 1 ? ' lote' : ''}</button>
                  </div>)}
              </>)}
            {modo === 'novo' && (
              <>
                <div className="fields">
                  <Field label="Descrição"><input value={novo.descricao} onChange={(e) => setNovo({ ...novo, descricao: e.target.value })} placeholder={m.descricao} /></Field>
                  <Field label={entrada ? 'Cliente' : 'Fornecedor'}><input value={novo.fornecedor_cliente} onChange={(e) => setNovo({ ...novo, fornecedor_cliente: e.target.value })} /></Field>
                  <Field label="Categoria (linha da DRE)"><CategoriaDre receita={entrada} value={novo.cat_sel || ''} onChange={(c, v) => setNovo({ ...novo, ...c, cat_sel: v })} /></Field>
                  <Field label="Centro de custo"><input list="dl-cc-c" value={novo.centro_custos} onChange={(e) => setNovo({ ...novo, centro_custos: e.target.value })} /></Field>
                </div>
                <datalist id="dl-cc-c">{(opc?.centros_custo || []).map((x) => <option key={x}>{x}</option>)}</datalist>
                <div className="acoes"><span className="hint">Cria {entrada ? 'a receita' : 'a despesa'} de {brl(Math.abs(m.valor))} em {dateBR(m.data)} e já concilia.</span><button className="btn gold" disabled={busy} onClick={() => (!entrada && !novo.cat_sel ? setToast('Escolha a categoria (linha da DRE) ou “Fora da DRE”.') : post('banco/novo-lancamento', novo, 'Lançamento criado e conciliado.'))}>Salvar e conciliar</button></div>
              </>)}
            {modo === 'transf' && (
              <>
                <Field label={entrada ? 'Veio da conta' : 'Foi para a conta'}><select value={dest} onChange={(e) => setDest(e.target.value)}><option value="">Escolha…</option>{contas.filter((c) => c.id !== m.conta_id).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></Field>
                {m.transf_sugerida && <p className="hint"><b>Parece aplicação/resgate de investimento</b>: registre como transferência para a conta de aplicação.</p>}
                <p className="hint">Transferência entre contas não é receita nem despesa: não gera conta a pagar/receber nem entra nos relatórios, só move os saldos (aparece no Extrato e no Fluxo de caixa).
                  Se a outra conta já tiver a linha correspondente, as duas são ligadas; se for uma conta de <b>Aplicação</b>, o sistema cria nela o lançamento do outro lado.</p>
                <div className="acoes"><button className="btn gold" disabled={busy || !dest} onClick={() => post('banco/transferencia', { conta_destino_id: Number(dest) }, 'Transferência registrada.')}>Confirmar transferência</button></div>
              </>)}
          </>)}
        {m.arquivado && <p className="hint">Linha arquivada: não aparece nas pendências.</p>}
      </div>
      {ajuste && <AjusteModal c={ajuste} valorBanco={Math.abs(m.valor)} setToast={setToast} onClose={() => setAjuste(null)}
        onSalvo={() => { setAjuste(null); if (modo === 'buscar') buscar(q); onFeito() }} />}
    </div>
  )
}

// ---------------------------------------------------------------- tela de conciliação de uma conta
function TelaConta({ id, onVoltar }) {
  const { refreshKey, bump } = useApp()
  const [tab, setTab] = useState('pendentes')
  const [tipo, setTipo] = useState('todos')
  const [q, setQ] = useState('')
  const [de, setDe] = useState('')
  const [ate, setAte] = useState('')
  const [arq, setArq] = useState(false)
  const [d, setD] = useState(null)
  const [contas, setContas] = useState([])
  const [opc, setOpc] = useState(null)
  const [erro, setErro] = useState('')
  const [manual, setManual] = useState(null)
  const [toast, setToast] = useToast()

  // 2/12/2026: a resposta guarda a aba de onde veio. Antes, ao voltar de Movimentações, a tela de pendentes
  // desenhava as linhas conciliadas (sem "candidatos") e quebrava, ficando em branco. Resposta atrasada de outra
  // aba/filtro também é descartada.
  const pedido = useRef(0)
  const load = useCallback(() => {
    const qs = new URLSearchParams({ tab, tipo, q, de, ate, arquivados: arq ? '1' : '0' })
    const n = ++pedido.current
    api(`banco/contas/${id}/conciliacao?${qs}`).then((r) => { if (n === pedido.current) { setD({ ...r, tab }); setErro('') } })
      .catch((e) => { if (n === pedido.current) setErro(e.message) })
  }, [id, tab, tipo, q, de, ate, arq])
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t) }, [load, refreshKey]) // eslint-disable-line
  useEffect(() => { api('banco/contas').then(setContas).catch(() => {}); api('banco/opcoes').then(setOpc).catch(() => {}) }, [])
  const envio = useEnvio(setToast, () => { load(); bump() })
  const feito = () => { load(); bump() }

  async function sugeridas() {
    try { const r = await api('banco/conciliar-sugestoes', { method: 'POST', body: { conta_id: id } }); setToast(`${r.conciliadas} linha(s) conciliada(s).`); feito() } catch (e) { setToast(e.message) }
  }
  async function excluirAjuste(m) {
    if (!window.confirm('Excluir este lançamento? O saldo da conta volta ao que era.')) return
    try { await api(`banco/mov/${m.id}`, { method: 'DELETE' }); feito() } catch (e) { setToast(e.message) }
  }
  async function desvincular(m) {
    if (!window.confirm('Desvincular esta linha? A baixa dada pela conciliação será desfeita.')) return
    try { await api('banco/desvincular', { method: 'POST', body: { mov_id: m.id } }); setToast('Desvinculado.'); feito() } catch (e) { setToast(e.message) }
  }
  async function salvarManual() {
    try {
      if (manual.tipo === 'ajuste') await api(`banco/contas/${id}/ajustar-saldo`, { method: 'POST', body: { saldo: manual.valor } })
      else await api(`banco/contas/${id}/${manual.tipo}`, { method: 'POST', body: manual })
      setManual(null); feito(); api('banco/contas').then(setContas).catch(() => {})
    } catch (e) { setToast(e.message) }
  }

  const conta = d && d.conta
  // 1º/12/2026: o saldo de toda conta aparece aqui dentro (na lista principal, só o das contas correntes)
  const cf = contas.find((x) => x.id === id)
  const saldoConta = cf ? cf.saldo : null
  return (
    <>
      <div className="barra noprint">
        <button className="btn" onClick={onVoltar}>‹ Contas financeiras</button>
        <h2 style={{ margin: 0, fontSize: 17 }}>{conta ? conta.nome : '…'}</h2>
        {saldoConta !== null && <span className="saldo-conta">Saldo <b className={saldoConta < 0 ? 'neg' : ''}>{money(saldoConta)}</b></span>}
        <span className="spacer" />
        {conta && <BotaoImportar conta={{ ...conta }} envio={envio} />}
        <button className="btn" onClick={() => setManual({ data: new Date().toISOString().slice(0, 10), tipo: 'deposito', valor: '', descricao: '' })}><Icon n="plus" /> Depósito</button>
        <button className="btn" onClick={() => setManual({ data: new Date().toISOString().slice(0, 10), tipo: 'retirada', valor: '', descricao: '' })}>− Retirada</button>
        {saldoConta !== null && <button className="btn" title="Informar o saldo atual correto da conta" onClick={() => setManual({ tipo: 'ajuste', valor: String(saldoConta) })}>Ajustar saldo</button>}
        {d && d.sugeridas > 0 && <button className="btn gold" onClick={sugeridas}>Conciliar {d.sugeridas} sugestão(ões) certeira(s)</button>}
      </div>
      {erro && <div className="err">{erro}</div>}
      <Tabs tabs={[['pendentes', `Conciliações pendentes${d ? ` (${d.pendentes})` : ''}`], ['movimentacoes', 'Movimentações']]} value={tab} onChange={setTab} />
      <div className="card filtros noprint">
        <div className="row" style={{ gap: 8 }}>
          <span className="seg" role="group" aria-label="Tipo">
            {[['todos', 'Todos'], ['recebimentos', 'Recebimentos'], ['pagamentos', 'Pagamentos']].map(([k, l]) => <button key={k} className={tipo === k ? 'on' : ''} onClick={() => setTipo(k)}>{l}</button>)}
          </span>
          <input className="busca" placeholder="Pesquisar descrição ou valor…" value={q} onChange={(e) => setQ(e.target.value)} />
          <input type="date" value={de} onChange={(e) => setDe(e.target.value)} aria-label="De" /> até <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} aria-label="Até" />
          {tab === 'pendentes' && <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={arq} onChange={(e) => setArq(e.target.checked)} /> Ver lançamentos arquivados{d && d.arquivadas ? ` (${d.arquivadas})` : ''}</label>}
        </div>
      </div>
      {!d || d.tab !== tab ? <div className="empty">Carregando…</div> : d.cards.length === 0 ? (
        <Empty title={tab === 'pendentes' ? (arq ? 'Nenhuma linha arquivada' : 'Tudo conciliado por aqui') : 'Nenhuma movimentação'}>
          {tab === 'pendentes' ? 'Importe o extrato desta conta para trazer novas linhas.' : 'Importe o extrato ou ajuste os filtros.'}
        </Empty>
      ) : tab === 'pendentes' ? (
        <div className="lista-par">
          {d.limitado && <div className="note">Mostrando as 400 primeiras linhas. Use os filtros de data para ver as demais.</div>}
          {d.cards.map((m) => <CartaoPendente key={m.id + (arq ? 'a' : '')} m={m} contas={contas} opc={opc} onFeito={feito} setToast={setToast} />)}
        </div>
      ) : (
        <div className="card" style={{ padding: 0 }}><div className="tablewrap big" style={{ border: 0 }}><table className="t">
          <thead><tr><th>Data</th><th>Descrição do banco</th><th className="num">Valor</th><th>Situação</th><th>Lançamento</th><th /></tr></thead>
          <tbody>{d.cards.map((m) => (
            <tr key={m.id}>
              <td>{dateBR(m.data)}</td><td>{m.descricao}</td><td className={'num ' + (m.valor < 0 ? 'neg' : '')}>{money(m.valor)}</td>
              <td>{m.ajuste ? <Badge>{m.valor > 0 ? 'Depósito' : 'Retirada'}</Badge> : m.conciliado ? <Badge tone="ok">Conciliado</Badge> : m.arquivado ? <Badge>Arquivado</Badge> : <Badge tone="warn">Pendente</Badge>}</td>
              <td>{m.conciliado ? (m.vinculos.length > 1 ? `Lote de ${m.vinculos.length} lançamentos` : `${m.vinculos[0].descricao}${m.vinculos[0].categoria ? ' · ' + m.vinculos[0].categoria : ''}`) : ''}</td>
              <td>{m.ajuste && <button className="btn sm danger" onClick={() => excluirAjuste(m)}>Excluir</button>}{m.conciliado && !m.ajuste && <button className="btn sm" onClick={() => desvincular(m)}>Desvincular</button>}{!m.conciliado && m.manual && <span className="hint">lançada à mão</span>}</td>
            </tr>))}</tbody>
        </table></div></div>
      )}
      {envio.modais}
      {manual && (
        manual.tipo === 'ajuste'
          ? <Modal title={`Ajustar saldo · ${conta ? conta.nome : ''}`} onClose={() => setManual(null)}
            footer={<><button className="btn" onClick={() => setManual(null)}>Cancelar</button><button className="btn pri" onClick={salvarManual}>Salvar</button></>}>
            <p className="hint">Saldo atual no sistema: <b>{money(saldoConta)}</b>. Informe o saldo correto (o do app do banco); a diferença entra no saldo inicial da conta (não cria movimentação).</p>
            <Field label="Saldo correto (R$)"><input type="number" step="0.01" autoFocus value={manual.valor} onChange={(e) => setManual({ ...manual, valor: e.target.value })} /></Field>
          </Modal>
          : <Modal title={`${manual.tipo === 'deposito' ? 'Depósito' : 'Retirada'} · ${conta ? conta.nome : ''}`} onClose={() => setManual(null)}
          footer={<><button className="btn" onClick={() => setManual(null)}>Cancelar</button><button className="btn pri" onClick={salvarManual}>Salvar</button></>}>
          <p className="hint">{manual.tipo === 'deposito' ? 'Coloca' : 'Tira'} valor do saldo desta conta. Não gera pendência de conciliação.</p>
          <Field label="Data"><input type="date" value={manual.data} onChange={(e) => setManual({ ...manual, data: e.target.value })} /></Field>
          <Field label="Valor (R$)"><input type="number" step="0.01" min="0" value={manual.valor} onChange={(e) => setManual({ ...manual, valor: e.target.value })} /></Field>
          <Field label="Descrição"><input value={manual.descricao} onChange={(e) => setManual({ ...manual, descricao: e.target.value })} /></Field>
        </Modal>)}
      {toast}
    </>
  )
}

export default function Conciliacao() {
  const [conta, setConta] = useState(() => { try { const v = sessionStorage.getItem('conta_conc'); return v ? Number(v) : null } catch { return null } })
  const abrir = (id) => { setConta(id); try { sessionStorage.setItem('conta_conc', id ?? '') } catch { /* ok */ } }
  return conta ? <TelaConta id={conta} onVoltar={() => abrir(null)} /> : <ListaContas onAbrir={abrir} />
}
