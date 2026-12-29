import { Fragment, useCallback, useEffect, useState } from 'react'
import { api, brl, dateBR, download, fileToBase64, MESES_LONGOS, money, preencherCep, preencherCnpj, useApp } from '../lib'
import { Badge, Field, Kpi, Modal, Tabs, useToast } from '../components/ui'
import { CfgProdutos } from './FiscalProdutos'
import { CartaCorrecao, CfgNfeExtra, CreditoRecebida, PainelReforma } from './FiscalReforma'
import { CamposFiscais, CfgOperacoes, ConfirmarEmissao, EMP, Emissor, FiscalModelos, PADRAO, SeloNota, TIPO, cap, corNota, destino, fmtDoc, operacaoDe } from './FiscalEmissor'
import { CfgDrive } from './FiscalDrive'
import { casaCodigoCliente } from '../lib/codigoCliente'
import { filtraBusca } from '../lib/busca'

// Bloco Fiscal: painel, notas emitidas (NFS-e municipal/nacional e NF-e), notas recebidas e configuração
// (dados fiscais, certificado A1, integrações). Sem integração ativa a nota é preparada/validada aqui, emitida no site
// e registrada como "emitida" — o projeto fica com NF emitida.
const tomStatus = { rascunho: '', pronta: 'info', enviada: 'warn', autorizada: 'ok', emitida_fora: 'ok', rejeitada: 'bad', cancelada: 'bad' }
const tomMan = { pendente: 'warn', ciencia: 'info', confirmada: 'ok', desconhecida: 'bad', nao_realizada: 'bad' }
const SERV = { nfse: 'NFS-e (serviço)', nfe: 'NF-e (produto)', recebimento: 'Recebimento de notas' }
const mesAtual = () => new Date().toISOString().slice(0, 7)
// separação por mês (data de emissão, como no Conta Azul) com a soma de cada mês
const mesDe = (d) => String(d || '').slice(0, 7)
const rotMes = (ym) => (ym && ym.length === 7 ? `${MESES_LONGOS[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}` : 'Sem data')
const mesesDa = (xs, dataDe) => [...new Set([mesAtual(), ...xs.map((x) => mesDe(dataDe(x)))])].sort().reverse()
function SeletorMes({ meses, valor, onChange }) {
  const i = meses.indexOf(valor)
  return <div className="row fis-mes" style={{ gap: 4 }}>
    <button className="btn sm" disabled={!valor || i >= meses.length - 1} onClick={() => onChange(meses[i + 1])} title="Mês anterior">‹</button>
    <select value={valor} onChange={(e) => onChange(e.target.value)} style={{ fontWeight: 650 }}>
      {meses.map((m) => <option key={m} value={m}>{rotMes(m)}</option>)}<option value="">Todos os meses (separados)</option></select>
    <button className="btn sm" disabled={!valor || i <= 0} onClick={() => onChange(meses[i - 1])} title="Próximo mês">›</button></div>
}
function CabMes({ ym, xs, valor, colunas, conta = (x) => x.situacao !== 'cancelada', foraTxt = 'cancelada(s), fora da soma' }) {
  const vale = xs.filter(conta)
  const fora = xs.length - vale.length
  return <tr className="mes-cab"><td colSpan={colunas}><b>{rotMes(ym)}</b><span>{vale.length} nota(s)</span><b className="mes-soma">{brl(vale.reduce((a, x) => a + (valor(x) || 0), 0))}</b>{fora > 0 && <span className="muted">+ {fora} {foraTxt}</span>}</td></tr>
}

function useFiscal(rota) {
  const { refreshKey } = useApp()
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  const load = useCallback(() => api(rota).then((r) => { setD(r); setErro('') }).catch((e) => setErro(e.message)), [rota])
  useEffect(() => { load() }, [load, refreshKey])
  return [d, load, erro]
}

// ================================================================== PAINEL
export function FiscalPainel() {
  const { go } = useApp()
  const [d, , erro] = useFiscal('fiscal/painel')
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const c = d.contagem
  return (
    <div className="grid" style={{ gap: 14 }}>
      <div className="row"><span className="spacer" />
        <button className="btn" onClick={() => go('fiscal_recebidas')}>Importar XML recebido</button>
        <button className="btn gold" onClick={() => { sessionStorage.setItem('fiscal_nova', 'NFSE'); go('fiscal_emitidas') }}>+ Nova NFS-e</button>
        <button className="btn gold" onClick={() => { sessionStorage.setItem('fiscal_nova', 'NFE'); go('fiscal_emitidas') }}>+ Nova NF-e</button></div>
      <div className="grid g4">
        <Kpi label="Prontas para emitir" value={(c.pronta || 0) + (c.rascunho || 0)} hint={`${c.rascunho || 0} rascunhos · ${c.pronta || 0} conferidas`} />
        <Kpi label="Emitidas (total)" value={(c.autorizada || 0) + (c.emitida_fora || 0)} hint={`${c.rejeitada || 0} rejeitadas · ${c.cancelada || 0} canceladas`} />
        <Kpi label="Recebidas sem manifestação" value={d.recebidas_pendentes} hint={`${d.recebidas_sem_conta} sem conta a pagar`} neg={d.recebidas_pendentes > 0} />
        <Kpi label="Projetos sem NF emitida" value={d.projetos_sem_nf} hint="instalação e manutenção" />
      </div>
      <div className="grid g2">
        {d.empresas.map((e) => <EmpresaProntidao key={e.empresa} e={e} go={go} />)}
      </div>
      <PainelReforma />
      <div className="card"><div className="row"><h2 style={{ margin: 0 }}>Últimas notas</h2><span className="spacer" /><button className="link" onClick={() => go('fiscal_emitidas')}>ver todas</button></div>
        {d.ultimas.length === 0 ? <div className="muted" style={{ padding: '10px 0' }}>Nenhuma nota ainda. Comece em “+ Nova NFS-e”.</div> :
          <table className="t" style={{ marginTop: 8 }}><tbody>{d.ultimas.map((n) => <tr key={n.id}><td colSpan={2}><SeloNota empresa={n.empresa} tipo={n.tipo} /></td><td>{n.tomador?.nome}</td>
            <td>{n.numero ? `nº ${n.numero}` : ''}</td><td className="num">{money(n.valores?.total)}</td><td><Badge tone={tomStatus[n.status]}>{n.status_rotulo}</Badge></td></tr>)}</tbody></table>}
      </div>
    </div>
  )
}

function Check({ ok, children, aviso }) {
  return <div className={'chk ' + (ok ? 'ok' : aviso ? 'warn' : 'no')}><span>{ok ? '✓' : aviso ? '!' : '○'}</span><div>{children}</div></div>
}

function EmpresaProntidao({ e, go }) {
  const cert = e.certificado
  const int = e.integracoes || {}
  const nomeProv = (s) => (int[s]?.ativo ? `${int[s].provedor} (${int[s].ambiente === 'producao' ? 'produção' : 'homologação'})` : 'sem integração')
  return (
    <div className="card fis-emp">
      <div className="row"><div><h2 style={{ margin: 0 }}>{cap(e.empresa)}</h2><div className="sub" style={{ margin: 0 }}>{e.regime} · NFS-e: {PADRAO[e.nfse_padrao]} · NF-e: SEFAZ-SP</div></div>
        <span className="spacer" /><div className="fis-total"><small>emitido no mês</small><b>{brl(e.emitido_mes)}</b><small>{e.qtd_mes} notas</small></div></div>
      <div className="chks">
        <Check ok={!e.pendencias.nfse.length}>Dados para NFS-e{e.pendencias.nfse.length ? <div className="muted">falta: {e.pendencias.nfse.join(', ')}</div> : null}</Check>
        <Check ok={!e.pendencias.nfe.length} aviso>Dados para NF-e (produto){e.pendencias.nfe.length ? <div className="muted">falta: {e.pendencias.nfe.join(', ')}</div> : null}</Check>
        <Check ok={cert && cert.situacao === 'ok'} aviso={cert && cert.situacao === 'vence_logo'}>Certificado A1{cert ? <div className="muted">{cert.titular} · válido até {dateBR(cert.valido_ate)}{cert.dias_para_vencer != null ? ` (${cert.dias_para_vencer} dias)` : ''}</div> : <div className="muted">não enviado</div>}</Check>
        <Check ok={int.nfse?.ativo} aviso>Emissão de NFS-e<div className="muted">{nomeProv('nfse')}</div></Check>
        <Check ok={int.nfe?.ativo} aviso>Emissão de NF-e<div className="muted">{nomeProv('nfe')}</div></Check>
        <Check ok={int.recebimento?.ativo} aviso>Recebimento automático<div className="muted">{int.recebimento?.ativo ? nomeProv('recebimento') : 'importando XML manualmente'}</div></Check>
      </div>
      {e.ambiente === 'homologacao' && <div className="muted" style={{ fontSize: 12 }}>Ambiente: homologação (teste). Troque para produção na configuração quando a integração estiver validada.</div>}
      <div className="row"><span className="spacer" /><button className="btn sm" onClick={() => { sessionStorage.setItem('fiscal_cfg_emp', e.empresa); go('fiscal_config') }}>Configurar {cap(e.empresa)}</button></div>
    </div>
  )
}

// ================================================================== NOTAS EMITIDAS
export function FiscalEmitidas() {
  const [f, setF] = useState({ empresa: '', tipo: '', status: '' }), [mesSel, setMesSel] = useState(mesAtual()), [buscaNota, setBuscaNota] = useState('')
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString()
  const [lista, load, erro] = useFiscal('fiscal/notas' + (qs ? '?' + qs : ''))
  const [opc, setOpc] = useState(null)
  const [wiz, setWiz] = useState(null), [det, setDet] = useState(null)
  const [toast, setToast] = useToast()
  const { bump } = useApp()
  useEffect(() => { api('fiscal/opcoes').then(setOpc) }, [])
  useEffect(() => { const t = sessionStorage.getItem('fiscal_nova'); if (t && opc) { sessionStorage.removeItem('fiscal_nova'); setWiz({ tipo: t }) } }, [opc])
  const feito = (msg) => { setToast(msg); load(); bump(); api('fiscal/opcoes').then(setOpc) }
  const [importando, setImportando] = useState(false)
  // rascunho pode ser excluído (9/12/2026); o servidor recusa qualquer outra situação
  async function excluir(n) {
    if (!window.confirm('Excluir este rascunho? Não dá para desfazer.')) return
    try { await api(`fiscal/notas/${n.id}`, { method: 'DELETE' }); feito('Rascunho excluído.') } catch (e) { window.alert(e.message) }
  }
  // notas emitidas fora do sistema (25/11/2026): NF-e pelo XML; NFS-e chegam sozinhas na busca do Ambiente Nacional
  async function importarXml(files) {
    if (!files?.length) return
    setImportando(true)
    try {
      const arquivos = await Promise.all([...files].map(async (x) => ({ nome: x.name, base64: await fileToBase64(x) })))
      const r = await api('fiscal/notas/importar', { method: 'POST', body: { arquivos } })
      feito(r.mensagem)
      if (r.erros?.length) window.alert(`${r.erros.length} arquivo(s) não entraram (os demais entraram normalmente):\n\n` + r.erros.map((x) => `• ${x.arquivo}: ${x.erro}`).join('\n'))
    } catch (e) { window.alert(e.message) }
    setImportando(false)
  }
  if (erro) return <div className="err">{erro}</div>
  const lsBruta = lista || [], mes = mesAtual()
  const ls = filtraBusca(lsBruta, buscaNota, (n) => [n.numero, n.tomador?.nome, n.cliente_codigo, n.tomador?.cpf_cnpj], (n) => casaCodigoCliente(buscaNota, n))
  const dataNota = (n) => n.data_emissao || n.criado_em                // sem emissão (rascunho/pronta): mês em que foi criada
  const emitida = (n) => ['autorizada', 'emitida_fora'].includes(n.status)
  const meses = mesesDa(ls, dataNota)
  const grupos = (mesSel ? [mesSel] : meses).map((m) => [m, ls.filter((n) => mesDe(dataNota(n)) === m)]).filter(([m, xs]) => xs.length || m === mesSel)
  const naTela = grupos.flatMap(([, xs]) => xs), emitNaTela = naTela.filter(emitida)
  const emit = ls.filter((n) => ['autorizada', 'emitida_fora'].includes(n.status))
  const doMes = emit.filter((n) => (n.data_emissao || '').slice(0, 7) === mes)
  const abertas = ls.filter((n) => ['rascunho', 'pronta'].includes(n.status))
  const soma = (xs) => xs.reduce((a, n) => a + (n.valores?.total || 0), 0)
  return <>
    <div className="fis-novas">
      <div className="fis-novas-t"><h2>Emitir nova nota</h2><p>Escolha o modelo: os dados fiscais já vêm gravados. Você informa só o cliente, a descrição e o valor.</p></div>
      <div className="emi-modelos">
        {(opc?.modelos || []).map((m) => <button key={m.id} className={'emi-mod ' + corNota(m.empresa, m.tipo)} onClick={() => setWiz({ modelo_id: m.id })}>
          <span className="emi-mod-t">{TIPO[m.tipo]} · {cap(m.empresa)}</span><b>{m.nome}</b><small>{destino(m, opc)}</small></button>)}
        <button className="emi-mod vazio" disabled={!opc} onClick={() => setWiz({ tipo: 'NFSE', sem_modelo: true })}><span className="emi-mod-t">Outro</span><b>Sem modelo</b><small>preencher os dados fiscais à mão</small></button>
      </div>
    </div>
    <div className="grid g4" style={{ margin: '14px 0' }}>
      <Kpi label="Em aberto" value={abertas.length} hint={`${brl(soma(abertas))} em rascunhos e prontas`} />
      <Kpi label="Emitidas neste mês" value={doMes.length} hint={brl(soma(doMes))} />
      <Kpi label="Emitidas (lista)" value={emit.length} hint={brl(soma(emit))} />
      <Kpi label="Canceladas / rejeitadas" value={ls.filter((n) => ['cancelada', 'rejeitada'].includes(n.status)).length} hint="na lista abaixo" />
    </div>
    <div className="row fis-filtros" style={{ marginBottom: 10 }}>
      <SeletorMes meses={meses} valor={mesSel} onChange={setMesSel} />
      <input type="search" placeholder="Buscar nota: cliente, ID L001, nº ou CPF/CNPJ…" value={buscaNota}
        onChange={(e) => setBuscaNota(e.target.value)} style={{ minWidth: 260 }} aria-label="Buscar nota" />
      <button className="btn sm gold" title="Relação das notas do mês em Excel: uma aba por empresa, com o tipo (Serviço / Produto) e os links do PDF e da nota"
        onClick={() => download(`fiscal/planilha-notas?mes=${mesSel || mes}`)}>Exportar Excel{mesSel ? '' : ` (${rotMes(mes)})`}</button>
      <label className={'btn sm' + (importando ? ' disabled' : '')} title="Notas emitidas fora do sistema: escolha os XML (NF-e autorizada ou evento de cancelamento). As NFS-e chegam sozinhas pelo Buscar notas, com as recebidas.">
        {importando ? 'Importando…' : 'Importar XML emitido'}<input type="file" accept=".xml" multiple hidden onChange={(e) => { importarXml(e.target.files); e.target.value = '' }} /></label>
      <select value={f.empresa} onChange={(e) => setF({ ...f, empresa: e.target.value })}><option value="">Todas as empresas</option>{EMP.map((e) => <option key={e} value={e}>{cap(e)}</option>)}</select>
      <select value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })}><option value="">NFS-e e NF-e</option><option value="NFSE">NFS-e</option><option value="NFE">NF-e</option></select>
      <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">Todas as situações</option>{opc && Object.entries(opc.status).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <span className="spacer" /><div className="mes-total"><small>{mesSel ? rotMes(mesSel) : 'Todos os meses'} · {emitNaTela.length} emitida(s){naTela.length > emitNaTela.length ? ` + ${naTela.length - emitNaTela.length} em aberto/cancelada(s)` : ''}</small><b>{brl(soma(emitNaTela))}</b></div>
    </div>
    <div className="tablewrap big fis-tab"><table className="t"><thead><tr><th>Emissão</th><th>Tipo</th><th>Empresa</th><th>Nº</th><th>Tomador / destinatário</th><th>Projeto</th><th className="num">Valor</th><th className="num">ISS / ICMS</th><th>Situação</th><th /></tr></thead><tbody>
      {grupos.map(([m, xs]) => <Fragment key={m}>{!mesSel && <CabMes ym={m} xs={xs} valor={(n) => n.valores?.total} colunas={10} conta={emitida} foraTxt="em aberto/cancelada(s), fora da soma" />}{xs.map((n) => <tr key={n.id} className={'click' + (['cancelada', 'rejeitada'].includes(n.status) ? ' vazio' : '')} onClick={() => setDet(n.id)}>
        <td>{dateBR(n.data_emissao) || <span className="muted">—</span>}</td><td><SeloNota empresa={n.empresa} tipo={n.tipo} /><div className="muted" style={{ fontSize: 11.5 }}>{PADRAO[n.padrao]}</div></td><td>{cap(n.empresa)}</td>
        <td>{n.numero}</td><td>{n.tomador?.nome}<div className="muted" style={{ fontSize: 11.5 }}>{fmtDoc(n.tomador?.cpf_cnpj)}</div></td>
        <td className="muted">{n.vinc_tab ? (opc?.projetos.find((p) => p.valor === `${n.vinc_tab}:${n.vinc_ref}`)?.rotulo || `${n.vinc_tab} #${n.vinc_ref}`) : ''}</td>
        <td className="num">{money(n.valores?.total)}</td><td className="num">{money(n.tipo === 'NFE' ? n.valores?.icms : n.valores?.iss)}</td>
        <td><Badge tone={tomStatus[n.status]}>{n.status_rotulo}</Badge></td>
        <td onClick={(e) => e.stopPropagation()}>{(n.pdf_path || n.xml_path) && <button className="btn sm gold" title={n.tipo === 'NFE' ? 'Nota em PDF (DANFE)' : 'Nota em PDF (DANFSe)'} onClick={() => download(`fiscal/notas/${n.id}/pdf`)}>PDF</button>}
          {n.status === 'rascunho' && !n.numero && <button className="btn sm" title="Excluir este rascunho" onClick={() => excluir(n)}>Excluir</button>}</td></tr>)}</Fragment>)}
      {lista && naTela.length === 0 && <tr><td colSpan={10} className="muted" style={{ padding: 14 }}>{ls.length ? `Nenhuma nota em ${rotMes(mesSel)}.` : 'Nenhuma nota. Escolha um modelo acima para emitir.'}</td></tr>}
    </tbody></table></div>
    {wiz && opc && <Emissor opc={opc} inicial={wiz} onClose={() => setWiz(null)} feito={(m, id) => { setWiz(null); feito(m); if (id) setDet(id) }} />}
    {det && <DetalheNota id={det} opc={opc} onClose={() => setDet(null)} editar={(n) => { setDet(null); setWiz(n) }} feito={feito} />}
    {toast}
  </>
}

function DetalheNota({ id, opc, onClose, editar, feito }) {
  const [n, setN] = useState(null), [modo, setModo] = useState(null), [f, setF] = useState({}), [erro, setErro] = useState('')
  const [conf, setConf] = useState(null), [erroConf, setErroConf] = useState(''), [busy, setBusy] = useState(false)     // tela "Confira antes de emitir"
  const load = useCallback(() => api(`fiscal/notas/${id}`).then(setN), [id])
  useEffect(() => { load() }, [load])
  if (!n) return null
  const emitida = ['autorizada', 'emitida_fora'].includes(n.status)
  const direto = !!opc?.empresas?.[n.empresa]?.emitir_sistema      // a nota sai por aqui: o registro à mão é só exceção
  const registrar = () => { setModo('registrar'); setF({ data_emissao: new Date().toISOString().slice(0, 10), atualizar_projeto: true, baixa_estoque: !n.vinc_tab }) }
  const conferir = async () => { setErro(''); try { setConf(await api('fiscal/validar', { method: 'POST', body: n })) } catch (e) { setErro(e.message) } }
  async function acao(rota, body, msg) {
    setErro('')
    try { const r = await api(`fiscal/notas/${id}/${rota}`, { method: 'POST', body }); feito(r?.mensagem || msg); if (r?.excluida) onClose(); else { load(); setModo(null) } } catch (e) { setErro(e.message) }
  }
  // abre a cópia: ficar na janela da original mostrava o número antigo
  async function duplicar() {
    setErro(''); setBusy(true)
    try {
      const { id: novo } = await api(`fiscal/notas/${id}/duplicar`, { method: 'POST', body: {} })
      const copia = await api(`fiscal/notas/${novo}`)
      feito('Cópia aberta. O número será o próximo da sequência, dado na hora de emitir.'); editar(copia)
    } catch (e) { setErro(e.message); setBusy(false) }
  }
  async function arq(k, file) { if (file) setF({ ...f, [`${k}_base64`]: await fileToBase64(file), [`${k}_nome`]: file.name }) }
  const proj = n.vinc_tab ? opc?.projetos.find((p) => p.valor === `${n.vinc_tab}:${n.vinc_ref}`) : null
  const opN = n.tipo === 'NFE' && opc ? operacaoDe(opc, n.empresa, n.servico) : null
  const doEstoque = (n.itens || []).filter((i) => i.item_id)
  const podeBaixar = opN && opN.tp === 1 && doEstoque.length > 0 && !n.servico.saidas_estoque
  return (
    <Modal wide title={`${TIPO[n.tipo]} ${n.numero ? 'nº ' + n.numero : ''} · ${cap(n.empresa)} · ${PADRAO[n.padrao]}`} onClose={onClose}
      footer={<>
        {!emitida && n.status !== 'cancelada' && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={() => setModo('cancelar')}>Excluir rascunho</button>}
        {emitida && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={() => setModo('cancelar')}>Registrar cancelamento</button>}
        {(n.servico.tentativa || (n.status === 'autorizada' && n.chave)) && <button className="btn" title="Pergunta à SEFAZ / Sistema Nacional como a nota está lá (recupera nota enviada sem resposta)"
          onClick={() => acao('consultar', {}, 'Consulta feita.')}>Consultar situação</button>}
        {n.tipo === 'NFE' && n.status === 'autorizada' && <button className="btn" onClick={() => setModo('cce')}>Carta de correção</button>}
        <button className="btn" title="Abre um rascunho novo com os mesmos dados, sem número: o número sai na hora de emitir" onClick={duplicar}>Duplicar</button>
        {!emitida && n.status !== 'cancelada' && <><button className="btn" onClick={() => editar(n)}>Editar</button>
          <button className={'btn' + (direto ? '' : ' gold')} title="Só para nota que já foi emitida no site: aqui você digita o número dela" onClick={registrar}>{direto ? 'Já emitida no site' : 'Registrar emitida'}</button>
          <button className={'btn' + (direto ? ' gold' : '')} title={direto ? 'Mostra a conferência e envia a nota: o número vem sozinho' : ''} onClick={conferir}>Conferir e emitir</button></>}</>}>
      {erro && <div className="err">{erro}</div>}
      {n.servico.tentativa && <div className="note warn"><b>Envio sem resposta.</b> A nota foi enviada, mas a resposta não chegou. Clique em <b>Consultar situação</b> antes de emitir de novo — se ela já saiu, o sistema registra sozinho.</div>}
      {n.status === 'rejeitada' && n.retorno && !n.servico.tentativa && <div className="err"><b>A nota não foi autorizada.</b> {n.retorno}</div>}
      <div className="row"><SeloNota empresa={n.empresa} tipo={n.tipo} /><Badge tone={tomStatus[n.status]}>{n.status_rotulo}</Badge>{n.data_emissao && <span className="muted">emitida em {dateBR(n.data_emissao)}</span>}
        {n.codigo_verificacao && <span className="muted">· código {n.codigo_verificacao}</span>}{n.chave && <span className="muted">· chave {n.chave}</span>}<span className="spacer" />
        {n.link && <a className="btn sm" href={n.link} target="_blank" rel="noreferrer">Abrir no site</a>}
        {(n.pdf_path || n.xml_path) && <button className="btn sm gold" title="Nota em PDF para enviar ao cliente" onClick={() => download(`fiscal/notas/${id}/pdf`)}>{n.tipo === 'NFE' ? 'PDF (DANFE)' : 'PDF (DANFSe)'}</button>}
        {n.xml_path && <button className="btn sm" onClick={() => download(`fiscal/notas/${id}/arquivo/xml`)}>XML</button>}</div>
      <div className="grid g2">
        <div className="card"><h2>{n.tipo === 'NFE' ? 'Destinatário' : 'Tomador'}</h2><div><b>{n.tomador.nome}</b> · {fmtDoc(n.tomador.cpf_cnpj)}</div>
          <div className="muted">{[n.tomador.logradouro, n.tomador.numero, n.tomador.bairro, n.tomador.municipio, n.tomador.uf].filter(Boolean).join(', ')}</div>
          {n.tomador.email && <div className="muted">{n.tomador.email}</div>}{proj && <div style={{ marginTop: 6 }}>Projeto: <b>{proj.rotulo}</b></div>}</div>
        <div className="card"><h2>Valores</h2><div className="det-grid">
          <div><span>{n.valores.ibs_cbs_cobrado ? 'Total (com CBS/IBS por fora)' : 'Total'}</span><b>{brl(n.valores.total)}</b></div>
          {n.tipo === 'NFE' ? <div><span>ICMS</span><b>{brl(n.valores.icms)}</b></div> : <><div><span>ISS</span><b>{brl(n.valores.iss)}</b></div><div><span>Retenções</span><b>{brl(n.valores.total_retencoes)}</b></div><div><span>Líquido</span><b>{brl(n.valores.liquido)}</b></div></>}
          {n.valores.ibs_cbs_cobrado && <div><span>CBS · IBS</span><b>{brl(n.valores.cbs)} · {brl(n.valores.ibs)}</b></div>}
          {n.valores.sn_cbs != null && <div><span>CBS · IBS no DAS (informativo)</span><b>{brl(n.valores.sn_cbs)} · {brl(n.valores.sn_ibs)}</b></div>}
          {(n.valores.difal || n.valores.difal_fcp) > 0 && <div><span>DIFAL · FCP (GNRE)</span><b>{brl(n.valores.difal)} · {brl(n.valores.difal_fcp)}</b></div>}</div></div>
      </div>
      {n.tipo === 'NFSE' ? <div className="card"><h2>Serviço</h2><div style={{ whiteSpace: 'pre-wrap' }}>{n.servico.descricao}</div></div>
        : <div className="tablewrap"><table className="t"><thead><tr><th>Produto</th><th>NCM</th><th>CFOP</th><th className="num">Qtd</th><th className="num">Valor</th></tr></thead><tbody>{n.itens.map((i, k) => <tr key={k}><td>{i.descricao}</td><td>{i.ncm}</td><td>{i.cfop}</td><td className="num">{i.qtd}</td><td className="num">{money(i.qtd * i.v_unit)}</td></tr>)}</tbody></table></div>}
      {opN && <div className="row"><Badge tone={opN.tp === 0 ? 'info' : 'ok'}>{opN.tp === 0 ? 'Entrada' : 'Saída'}</Badge><b>{opN.nome}</b><span className="muted">{opN.rotulo}{n.servico.ref_chave ? ` · ref. ${n.servico.ref_chave}` : ''}{n.servico.saidas_estoque ? ` · baixa no estoque feita (${n.servico.saidas_estoque.length})` : ''}</span></div>}
      {n.tipo === 'NFE' && n.info_adicional && <div className="card"><h2>Informações complementares</h2><div style={{ whiteSpace: 'pre-wrap' }}>{n.info_adicional}</div></div>}
      {n.tipo === 'NFE' && n.servico.parcelas?.length > 0 && <div className="card"><h2>Parcelas</h2><div className="det-grid">{n.servico.parcelas.map((p, k) => <div key={k}><span>{String(k + 1).padStart(3, '0')} · {dateBR(p.vencimento)}</span><b>{brl(p.valor)}</b></div>)}</div></div>}
      {n.servico.fiscal && <div className="card"><div className="row"><h2 style={{ margin: 0 }}>Dados fiscais{n.servico.modelo_nome ? ` · ${n.servico.modelo_nome}` : ''}</h2><span className="spacer" /><span className="muted" style={{ fontSize: 12 }}>clique em um valor para copiar</span></div>
        <div className="fz travado" style={{ marginTop: 10 }}><CamposFiscais tipo={n.tipo} dados={n.servico.fiscal} travado /></div>
        {n.tipo === 'NFSE' && <div className="det-grid" style={{ marginTop: 10 }}>
          {n.valores.pis_proprio > 0 && <div><span>PIS apuração própria</span><b>{brl(n.valores.pis_proprio)}</b></div>}{n.valores.cofins_proprio > 0 && <div><span>COFINS apuração própria</span><b>{brl(n.valores.cofins_proprio)}</b></div>}
          <div><span>Base do IBS / CBS</span><b>{brl(n.valores.base_ibs_cbs)}</b></div><div><span>IBS · CBS</span><b>{brl(n.valores.ibs)} · {brl(n.valores.cbs)}</b></div>
          {n.servico.municipio_prestacao && <div><span>Local da prestação</span><b>{n.servico.municipio_prestacao}</b></div>}</div>}</div>}
      {n.eventos?.length > 0 && <div className="card"><h2>Histórico</h2>{n.eventos.map((e) => <div key={e.id} className="muted" style={{ fontSize: 12.5 }}>{dateBR(e.quando.slice(0, 10))} {e.quando.slice(11, 16)} · {e.descricao}</div>)}</div>}

      {conf && (conf.pode_emitir
        ? <ConfirmarEmissao nota={n} val={conf} onde={n.tipo === 'NFE' ? 'SEFAZ-SP' : PADRAO[n.padrao]} projeto={proj ? `${proj.rotulo} · ${cap(proj.empresa)}` : null}
          busy={busy} erro={erroConf} onVoltar={() => { setConf(null); setErroConf('') }}
          onEmitir={async (confirmado) => {
            setBusy(true); setErroConf('')
            try {
              const r = await api(`fiscal/notas/${id}/emitir`, { method: 'POST', body: { confirmado } })
              if (r?.status === 'rejeitada') { setErroConf(r.mensagem); load() } else { setConf(null); feito(r?.mensagem || 'Nota conferida.'); load() }
            } catch (e) { setErroConf(e.message) }
            setBusy(false)
          }} />
        : <Modal title="Corrija antes de emitir" onClose={() => setConf(null)} footer={<><button className="btn" onClick={() => setConf(null)}>Fechar</button><button className="btn pri" onClick={() => { setConf(null); editar(n) }}>Editar a nota</button></>}>
          {conf.erros.map((e) => <div key={e} className="chk no"><span>✕</span><div>{e}</div></div>)}</Modal>)}
      {modo === 'cce' && <CartaCorrecao n={n} onClose={() => setModo(null)} feito={(m) => { feito(m); load() }} />}
      {(n.servico.cce || []).length > 0 && <div className="card"><h2>Cartas de correção</h2>{n.servico.cce.map((c) => <div key={c.seq} className="muted" style={{ fontSize: 12.5 }}>Nº {c.seq} · {dateBR(String(c.data).slice(0, 10))} · protocolo {c.protocolo}: {c.texto}</div>)}</div>}
      {modo === 'registrar' && <Modal title={direto ? 'Nota que já foi emitida no site' : 'Registrar nota emitida no site'} onClose={() => setModo(null)}
        footer={<><button className="btn" onClick={() => setModo(null)}>Cancelar</button><button className="btn pri" onClick={() => acao('registrar', f, 'Nota registrada como emitida.')}>Registrar</button></>}>
        {direto && <div className="note warn row"><span>Aqui só se anota uma nota que <b>já saiu no site</b>. Para o sistema emitir agora, com número automático:</span>
          <button className="btn sm gold" onClick={() => { setModo(null); conferir() }}>Conferir e emitir</button></div>}
        <div className="fields">
          <Field label="Número da nota *"><input value={f.numero || ''} onChange={(e) => setF({ ...f, numero: e.target.value })} /></Field>
          <Field label="Data de emissão *"><input type="date" value={f.data_emissao || ''} onChange={(e) => setF({ ...f, data_emissao: e.target.value })} /></Field>
          <Field label={n.tipo === 'NFE' ? 'Chave de acesso (44 dígitos)' : 'Código de verificação'}><input value={(n.tipo === 'NFE' ? f.chave : f.codigo_verificacao) || ''} onChange={(e) => setF({ ...f, [n.tipo === 'NFE' ? 'chave' : 'codigo_verificacao']: e.target.value })} /></Field>
          <Field label="Link da nota (opcional)"><input value={f.link || ''} onChange={(e) => setF({ ...f, link: e.target.value })} /></Field>
          <Field label="PDF da nota"><input type="file" accept=".pdf" onChange={(e) => arq('pdf', e.target.files[0])} /></Field>
          <Field label="XML da nota"><input type="file" accept=".xml" onChange={(e) => arq('xml', e.target.files[0])} /></Field>
        </div>
        {podeBaixar && <div className="note info"><label className="row" style={{ gap: 6 }}><input type="checkbox" checked={!!f.baixa_estoque} onChange={(e) => setF({ ...f, baixa_estoque: e.target.checked })} />
          <b>Dar baixa no estoque</b> dos {doEstoque.length} produto(s) do estoque desta nota</label>
          <div style={{ fontSize: 12, marginTop: 4 }}>{n.vinc_tab ? 'Desmarcado porque a nota tem projeto: o material do projeto já sai pela retirada. Marque só se ainda não foi retirado (a saída vai para o projeto).' : 'Sem projeto: a saída vai para o centro “Venda de mercadorias (NF-e)”. Se a nota for cancelada, os produtos voltam para o estoque.'}</div></div>}
        {n.vinc_tab && <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={!!f.atualizar_projeto} onChange={(e) => setF({ ...f, atualizar_projeto: e.target.checked })} /> Marcar o projeto com NF emitida e valor da NF {brl(n.valores.total)}</label>}
      </Modal>}
      {modo === 'cancelar' && <Modal title={emitida ? 'Registrar cancelamento' : 'Excluir rascunho'} onClose={() => setModo(null)}
        footer={<><button className="btn" onClick={() => setModo(null)}>Voltar</button><button className="btn danger" onClick={() => acao('cancelar', f, emitida ? 'Cancelamento registrado.' : 'Rascunho excluído.')}>{emitida ? 'Registrar cancelamento' : 'Excluir'}</button></>}>
        {emitida && <div className="note">Cancele primeiro no site (prefeitura / Emissor Nacional / SEFAZ) dentro do prazo permitido. Aqui fica o registro.</div>}
        <Field label="Motivo (mín. 15 caracteres)"><textarea rows={3} value={f.motivo || ''} onChange={(e) => setF({ ...f, motivo: e.target.value })} /></Field>
        {emitida && n.vinc_tab && <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={!!f.desmarcar_projeto} onChange={(e) => setF({ ...f, desmarcar_projeto: e.target.checked })} /> Voltar o projeto para NF não emitida</label>}
      </Modal>}
    </Modal>
  )
}

// ================================================================== NOTAS RECEBIDAS
export function FiscalRecebidas() {
  const { meta, bump } = useApp()
  const [f, setF] = useState({ empresa: '', manifestacao: '' }), [mes, setMes] = useState(mesAtual())
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString()
  const [lista, load, erro] = useFiscal('fiscal/recebidas' + (qs ? '?' + qs : ''))
  const todas = lista || [], meses = mesesDa(todas, (r) => r.emissao)
  const grupos = (mes ? [mes] : meses).map((m) => [m, todas.filter((r) => mesDe(r.emissao) === m)]).filter(([m, xs]) => xs.length || m === mes)
  const doMes = grupos.flatMap(([, xs]) => xs), validas = doMes.filter((r) => r.situacao !== 'cancelada')
  const [aberta, setAberta] = useState(null), [man, setMan] = useState(null), [contas, setContas] = useState(null), [busy, setBusy] = useState(false)
  const [toast, setToast] = useToast()
  async function importar(files) {
    if (!files?.length) return
    setBusy(true)
    try {
      const arquivos = await Promise.all([...files].map(async (x) => ({ nome: x.name, base64: await fileToBase64(x) })))
      const r = await api('fiscal/recebidas/importar', { method: 'POST', body: { arquivos } })
      setToast(`${r.importadas} nota(s) importada(s)${r.duplicadas ? `, ${r.duplicadas} já existiam${r.xml_guardados ? ` (${r.xml_guardados} com o XML guardado agora)` : ''}` : ''}${r.erros?.length ? `, ${r.erros.length} com problema` : ''}.`); load(); bump()
      if (r.erros?.length) window.alert(`${r.erros.length} arquivo(s) não foram importados (os demais entraram normalmente):\n\n` + r.erros.map((x) => `• ${x.nome}: ${x.erro}`).join('\n'))
    } catch (e) { window.alert(e.message) }
    setBusy(false)
  }
  async function buscar(emp) {
    setBusy(true)
    try {
      const r = await api('fiscal/recebidas/distribuir', { method: 'POST', body: { empresa: emp } }); setToast(`${cap(emp)}: ${r.mensagem || 'consulta feita.'}`); load(); bump()
      if (r.aviso_nfse) window.alert(r.aviso_nfse)
    } catch (e) { window.alert(e.message) }
    setBusy(false)
  }
  async function manifestar() {
    try { await api(`fiscal/recebidas/${man.r.id}/manifestar`, { method: 'POST', body: { tipo: man.tipo, justificativa: man.just } }); setMan(null); setToast('Manifestação registrada.'); load() } catch (e) { window.alert(e.message) }
  }
  async function estoque(r, enviar) {
    try { await api(`fiscal/recebidas/${r.id}/estoque`, { method: 'POST', body: { enviar } }); setToast(enviar ? `NF ${r.numero} enviada ao estoque: aparece em Estoque › Nota de compra, aguardando conferência.` : `NF ${r.numero} tirada da fila do estoque.`); load(); bump() } catch (e) { window.alert(e.message) }
  }
  async function gerar() {
    try { const r = await api(`fiscal/recebidas/${contas.r.id}/contas`, { method: 'POST', body: { codigo: contas.codigo } }); setContas(null); setToast(`${r.criadas} conta(s) a pagar criadas em Custos.`); load(); bump() } catch (e) { window.alert(e.message) }
  }
  if (erro) return <div className="err">{erro}</div>
  return <>
    <div className="card" style={{ marginBottom: 12 }}>
      <div className="row"><div><h2 style={{ margin: 0 }}>Receber notas contra os CNPJs</h2>
        <div className="sub" style={{ margin: 0 }}>Com o recebimento automático ligado (Configuração fiscal), as notas chegam sozinhas da SEFAZ e do Ambiente Nacional, com consulta a cada 1 hora. Se faltar alguma, importe o XML.</div></div>
        <span className="spacer" />
        <label className={'btn gold' + (busy ? ' disabled' : '')}>{busy ? 'Importando…' : 'Importar XML'}<input type="file" accept=".xml" multiple hidden onChange={(e) => { importar(e.target.files); e.target.value = '' }} /></label>
        {EMP.map((e) => <button key={e} className="btn" disabled={busy} onClick={() => buscar(e)}>Buscar na SEFAZ · {cap(e)}</button>)}
      </div>
    </div>
    <div className="row fis-filtros" style={{ marginBottom: 10 }}>
      <SeletorMes meses={meses} valor={mes} onChange={setMes} />
      <button className="btn sm gold" title="Relação das notas recebidas do mês em Excel: uma aba por empresa"
        onClick={() => download(`fiscal/recebidas/planilha?mes=${mes || mesAtual()}`)}>Exportar Excel{mes ? '' : ` (${rotMes(mesAtual())})`}</button>
      <select value={f.empresa} onChange={(e) => setF({ ...f, empresa: e.target.value })}><option value="">Todas as empresas</option>{EMP.map((e) => <option key={e} value={e}>{cap(e)}</option>)}</select>
      <select value={f.manifestacao} onChange={(e) => setF({ ...f, manifestacao: e.target.value })}><option value="">Todas</option><option value="pendente">Sem manifestação</option><option value="ciencia">Com ciência</option><option value="confirmada">Confirmadas</option></select>
      <span className="spacer" /><div className="mes-total"><small>{mes ? rotMes(mes) : 'Todos os meses'} · {validas.length} nota(s){doMes.length > validas.length ? ` + ${doMes.length - validas.length} cancelada(s)` : ''}</small><b>{brl(validas.reduce((a, r) => a + (r.valor || 0), 0))}</b></div></div>
    <div className="tablewrap big fis-tab"><table className="t"><thead><tr><th>Emissão</th><th>Emitente</th><th>Nº</th><th>Empresa</th><th className="num">Valor</th><th>Manifestação</th><th>Conta a pagar</th><th>Estoque</th><th /></tr></thead><tbody>
      {grupos.map(([m, xs]) => <Fragment key={m}>{!mes && <CabMes ym={m} xs={xs} valor={(r) => r.valor} colunas={9} />}{xs.map((r) => <tr key={r.id} className={'click' + (r.situacao === 'cancelada' ? ' vazio' : '')} onClick={() => setAberta(aberta === r.id ? null : r.id)}>
        <td>{dateBR(r.emissao)}</td><td>{r.emitente}{r.tipo === 'NFSE' && <> <Badge tone="info">NFS-e</Badge></>}{r.dados?.credito_vedado && <> <Badge tone="warn">sem crédito</Badge></>}<div className="muted" style={{ fontSize: 11.5 }}>{fmtDoc(r.emitente_cnpj)}{r.situacao === 'resumo' ? ' · aguardando XML da SEFAZ' : ''}</div>{r.situacao === 'cancelada' && <Badge tone="bad">cancelada pelo emitente</Badge>}</td><td>{r.numero}</td><td>{r.empresa ? <span className={'selo-nota ' + corNota(r.empresa, 'NFE')}>{cap(r.empresa)}</span> : <span className="warn-t">outro CNPJ</span>}</td>
        <td className="num">{money(r.valor)}</td><td><Badge tone={tomMan[r.manifestacao]}>{r.manifestacao_rotulo}</Badge></td>
        <td>{r.custo_ids ? <Badge tone="ok">gerada</Badge> : <span className="muted">—</span>}</td><td onClick={(e) => e.stopPropagation()}><SituacaoEstoque r={r} estoque={estoque} /></td>
        <td onClick={(e) => e.stopPropagation()} className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
          <button className="btn sm" onClick={() => setMan({ r, tipo: 'ciencia', just: '' })}>Manifestar</button>
          {!r.custo_ids && <button className="btn sm" onClick={() => setContas({ r, codigo: '' })}>Contas a pagar</button>}
          <button className="btn sm gold" title="Nota em PDF (DANFE)" onClick={() => download(`fiscal/recebidas/${r.id}/pdf`)}>PDF</button>
          {r.xml_path && <button className="btn sm" onClick={() => download(`fiscal/recebidas/${r.id}/xml`)}>XML</button>}</td></tr>)}</Fragment>)}
      {lista && doMes.length === 0 && <tr><td colSpan={9} className="muted" style={{ padding: 14 }}>{todas.length ? `Nenhuma nota recebida em ${rotMes(mes)}.` : 'Nenhuma nota recebida ainda. Importe os XML das notas de compra.'}</td></tr>}
    </tbody></table></div>
    {aberta && (() => { const r = (lista || []).find((x) => x.id === aberta); return r && <Modal wide title={`${r.tipo === 'NFSE' ? 'NFS-e (serviço tomado)' : 'NF-e'} ${r.numero} · ${r.emitente}`} onClose={() => setAberta(null)}>
      <div className="muted">Chave {r.chave} · emissão {dateBR(r.emissao)}{r.tipo === 'NFSE' ? ` · ${r.dados.descricao || ''}` : ` · destinatário ${r.dados.dest_nome} (${fmtDoc(r.dados.dest_cnpj)})`}</div>
      {r.dados.tem_ibs_cbs && <CreditoRecebida r={r} feito={(m) => { setToast(m); load() }} />}
      <div className="tablewrap"><table className="t"><thead><tr><th>Produto</th><th>NCM</th><th>CFOP</th><th className="num">Qtd</th><th className="num">Valor un.</th><th className="num">Total</th></tr></thead><tbody>
        {(r.dados.itens || []).map((i) => <tr key={i.n}><td>{i.descricao}</td><td>{i.ncm}</td><td>{i.cfop}</td><td className="num">{i.qtd} {i.un}</td><td className="num">{money(i.v_unit)}</td><td className="num">{money(i.v_total)}</td></tr>)}</tbody></table></div>
      {r.dados.tem_ibs_cbs && <div className="note info">IBS/CBS destacados na nota: CBS {brl((r.dados.cbs || 0) + (r.dados.cbs_cred_presumido || 0))} · IBS {brl((r.dados.ibs || 0) + (r.dados.ibs_cred_presumido || 0))}. É crédito da empresa (regime regular ou Simples “por fora”): em 2026 é teste; a partir de 2027 abate a CBS/IBS das vendas na DRE.</div>}
      {(r.dados.duplicatas || []).length > 0 && <div className="card"><h2>Duplicatas (parcelas)</h2>{r.dados.duplicatas.map((d, k) => <div key={k}>{dateBR(d.vencimento)} · {brl(d.valor)}</div>)}</div>}
      {r.estoque_divergencia && <div className="note warn"><b>Divergência na entrada do estoque</b>{r.estoque_divergencia.por ? ` (conferido por ${r.estoque_divergencia.por})` : ''}: {r.estoque_divergencia.motivo}
        <div className="tablewrap" style={{ marginTop: 6 }}><table className="t"><thead><tr><th>Item</th><th className="num">Na nota</th><th className="num">Chegou</th><th className="num">Diferença</th></tr></thead><tbody>
          {r.estoque_divergencia.linhas.map((l, k) => <tr key={k}><td>{l.descricao}</td><td className="num">{l.qtd_nf}</td><td className="num">{l.qtd_recebida}</td><td className="num neg">{Math.round((l.qtd_recebida - l.qtd_nf) * 1000) / 1000}</td></tr>)}</tbody></table></div>
        <div style={{ fontSize: 12, marginTop: 4 }}>Cobre o fornecedor: troca, reposição ou abatimento na próxima parcela.</div></div>}
      {!r.no_estoque && r.estoque_status !== 'aguardando' && r.xml_path && r.situacao !== 'cancelada' && <div className="note info">É compra de material para o estoque? Clique em <b>Enviar ao estoque</b> na lista: o almoxarifado confere o que chegou e dá a entrada, lida deste XML.</div>}
      {r.estoque_status === 'aguardando' && <div className="note info">Aguardando a conferência do almoxarifado em <b>Estoque › Nota de compra</b>.</div>}
    </Modal> })()}
    {man && <Modal title={`Manifestação · NF ${man.r.numero}`} onClose={() => setMan(null)}
      footer={<><button className="btn" onClick={() => setMan(null)}>Cancelar</button><button className="btn pri" onClick={manifestar}>Registrar</button></>}>
      <div className="sit-bar">{[['ciencia', 'Ciência da operação'], ['confirmada', 'Confirmar operação'], ['desconhecida', 'Desconhecer'], ['nao_realizada', 'Operação não realizada']].map(([k, l]) => <button key={k} className={'btn' + (man.tipo === k ? ' on' : '')} onClick={() => setMan({ ...man, tipo: k })}>{l}</button>)}</div>
      {man.tipo === 'nao_realizada' && <div className="note info">É assim que se <b>aceita o pedido de cancelamento do fornecedor</b>: se a nota já foi confirmada, só depois deste registro a SEFAZ deixa ele cancelar.</div>}
      {man.tipo === 'nao_realizada' && <Field label="Justificativa (mín. 15 caracteres)"><textarea rows={3} value={man.just} onChange={(e) => setMan({ ...man, just: e.target.value })} /></Field>}
      <div className="muted" style={{ fontSize: 12.5 }}>Ciência libera o XML completo na SEFAZ. Confirmar diz que a mercadoria foi recebida. Desconhecer = a empresa não fez essa compra. {meta && 'Sem integração ativa, a manifestação fica registrada aqui e vai à SEFAZ quando a integração for ligada.'}</div>
    </Modal>}
    {contas && <Modal title={`Contas a pagar · NF ${contas.r.numero} · ${contas.r.emitente}`} onClose={() => setContas(null)}
      footer={<><button className="btn" onClick={() => setContas(null)}>Cancelar</button><button className="btn pri" onClick={gerar}>Gerar</button></>}>
      <div>{(contas.r.dados.duplicatas || []).length ? `${contas.r.dados.duplicatas.length} parcela(s): ` + contas.r.dados.duplicatas.map((d) => `${dateBR(d.vencimento)} ${brl(d.valor)}`).join(' · ') : `Sem duplicatas no XML: 1 conta de ${brl(contas.r.valor)} na data de emissão.`}</div>
      <Field label="Linha da DRE (pode escolher depois em Custos)"><select value={contas.codigo} onChange={(e) => setContas({ ...contas, codigo: e.target.value })}><option value="">(definir depois)</option>{(meta?.plano || []).filter((p) => p.codigo >= 14 && p.codigo <= 63).map((p) => <option key={p.codigo} value={p.codigo}>{p.codigo} · {p.nome}</option>)}</select></Field>
      <div className="muted" style={{ fontSize: 12.5 }}>Cada parcela vira uma conta a pagar em Custos, no mês do vencimento. Se a nota for de material para o estoque, lance pelo Estoque › Nota de compra, que já cria a conta a pagar.</div>
    </Modal>}
    {toast}
  </>
}

// Coluna Estoque das notas recebidas: enviar para a conferência do almoxarifado, aguardando, lançada (com divergência)
function SituacaoEstoque({ r, estoque }) {
  if (r.no_estoque || r.estoque_status === 'lancada') return r.estoque_divergencia ? <Badge tone="warn">lançada c/ divergência</Badge> : <Badge tone="ok">lançada</Badge>
  if (r.estoque_status === 'aguardando') return <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}><Badge tone="info">aguardando conferência</Badge>
    <button className="link" title="Tirar da fila do estoque" onClick={() => window.confirm(`Tirar a NF ${r.numero} da fila do estoque?`) && estoque(r, false)}>tirar</button></div>
  if (r.situacao === 'cancelada' || !r.xml_path) return <span className="muted">—</span>
  return <button className="btn sm" title="Compra de material: manda para o almoxarifado conferir e dar entrada" onClick={() => estoque(r, true)}>Enviar ao estoque</button>
}

// Botão "Testar SEFAZ": status do serviço de NF-e da SEFAZ-SP nas 2 empresas x homologação/produção (não emite nada)
const SIT_SEFAZ = { no_ar: ['ok', 'No ar'], instavel: ['warn', 'Instável'], fora_do_ar: ['bad', 'Fora do ar'], certificado: ['bad', 'Certificado'], erro: ['bad', 'Erro'] }
export function TestarSefaz() {
  const [aberto, setAberto] = useState(false), [r, setR] = useState(null), [busy, setBusy] = useState(false)
  async function testar() {
    setAberto(true); setBusy(true)
    try { setR(await api('fiscal/sefaz-status')) } catch (e) { setR({ erro: e.message }) }
    setBusy(false)
  }
  const cel = (emp, amb) => r?.resultados?.find((x) => x.empresa === emp && x.ambiente === amb)
  return <>
    <button className="btn" onClick={testar} disabled={busy} title="Consulta a SEFAZ-SP com o certificado de cada empresa. Não emite nada.">{busy ? 'Consultando a SEFAZ…' : '📡 Testar SEFAZ'}</button>
    {aberto && <Modal wide title="Situação da SEFAZ-SP (NF-e)" onClose={() => setAberto(false)}
      footer={<><span className="muted" style={{ fontSize: 12 }}>{r?.quando ? `Consultado em ${new Date(r.quando).toLocaleString('pt-BR')}` : ''}</span><span className="spacer" />
        <button className="btn" disabled={busy} onClick={testar}>{busy ? 'Consultando…' : 'Testar de novo'}</button><button className="btn pri" onClick={() => setAberto(false)}>Fechar</button></>}>
      {r?.erro && <div className="err">{r.erro}</div>}
      <div className="sefaz-grid">
        <div /><b>Homologação <small>(teste, sem valor fiscal)</small></b><b>Produção <small>(vale de verdade)</small></b>
        {EMP.map((e) => <Fragment key={e}><b className={'sefaz-emp emp-' + e.toLowerCase()}>{cap(e)}</b>
          {['homologacao', 'producao'].map((a) => { const c = cel(e, a); const [tom, rot] = SIT_SEFAZ[c?.situacao] || ['', '…']
            return <div key={a} className={'sefaz-cel ' + (c ? tom : 'carregando')}>
              {busy && !c ? <span className="muted">consultando…</span> : c ? <>
                <Badge tone={tom}>{rot}</Badge>{c.cStat && <span className="sefaz-cod">{c.cStat}</span>}
                <div className="sefaz-mot">{c.motivo}</div>
                <small className="muted">{c.ms ? `${(c.ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s` : ''}{c.tempo_medio ? ` · tempo médio SEFAZ ${c.tempo_medio} s` : ''}</small></> : null}
            </div> })}</Fragment>)}
      </div>
      <div className="muted" style={{ fontSize: 12.5, marginTop: 12 }}>
        <b>No ar</b> (107) = a SEFAZ recebe notas e o certificado da empresa funciona. <b>Fora do ar</b> = problema do lado da SEFAZ: espere e teste de novo.
        <b> Certificado</b> = falta o A1 ou a senha não confere. Só a homologação no ar libera o teste de emissão sem valor fiscal.</div>
    </Modal>}
  </>
}

// ================================================================== CONFIGURAÇÃO
export function FiscalConfig() {
  const [d, load, erro] = useFiscal('fiscal/config')
  const [emp, setEmp] = useState(() => sessionStorage.getItem('fiscal_cfg_emp') || 'ILUMINAR')
  const [aba, setAba] = useState('modelos')
  const [toast, setToast] = useToast()
  const { meta } = useApp()
  const remoto = meta.papel === 'master'
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  return <div>
    <div className="row" style={{ marginBottom: 10 }}>
      <div className="seg">{EMP.map((e) => <button key={e} className={emp === e ? 'on' : ''} onClick={() => { setEmp(e); sessionStorage.setItem('fiscal_cfg_emp', e) }}>{cap(e)}</button>)}</div>
      <span className="muted">{d.empresas[emp].regime} · NFS-e {PADRAO[d.empresas[emp].nfse_padrao]}</span>
      <span className="spacer" /><TestarSefaz />
    </div>
    {remoto && <div className="note" style={{ marginBottom: 10 }}>Pelo acesso da rede você vê a configuração, mas certificado, chaves e dados fiscais só podem ser alterados no computador do sistema.</div>}
    <Tabs value={aba} onChange={setAba} tabs={[['modelos', 'Modelos de nota'], ['produtos', 'Produtos'], ['dados', 'Dados fiscais'], ['nfse', 'NFS-e'], ['nfe', 'NF-e (produto)'], ['reforma', 'Reforma tributária'], ['cert', 'Certificado A1'], ['integ', 'Integrações e webhooks'], ['drive', 'Google Drive']]} />
    {aba === 'modelos' && <FiscalModelos key={emp + 'm'} emp={emp} d={d} remoto={remoto} salvo={(m) => { setToast(m); load() }} />}
    {aba === 'reforma' && <><div className="note" style={{ marginBottom: 10 }}>
      <b>2026:</b> CBS 0,9% e IBS 0,1% só destacados (teste, não cobrados). <b>A partir de 2027:</b> PIS/COFINS acabam; no regime regular a CBS
      (alíquota do Senado, provisória 11,2%) e o IBS (0,05% estadual + 0,05% municipal) são cobrados <b>por fora</b> — o valor digitado na nota é o
      líquido e o cliente paga valor + CBS + IBS. No Simples dentro do DAS a nota leva só a composição do DAS (alíquotas efetivas abaixo, da contabilidade).</div>
      <CfgEmpresa key={emp + 'r'} emp={emp} cfg={d.empresas[emp]} campos={d.empresas[emp].crt === '1' ? 'reforma_sn' : 'reforma'} salvo={(m) => { setToast(m); load() }} /></>}
    {aba === 'dados' && <CfgEmpresa key={emp + 'd'} emp={emp} cfg={d.empresas[emp]} campos="dados" salvo={(m) => { setToast(m); load() }} />}
    {aba === 'nfse' && <CfgEmpresa key={emp + 's'} emp={emp} cfg={d.empresas[emp]} campos="nfse" salvo={(m) => { setToast(m); load() }} />}
    {aba === 'nfe' && <><CfgEmpresa key={emp + 'p'} emp={emp} cfg={d.empresas[emp]} campos="nfe" salvo={(m) => { setToast(m); load() }} />
      <CfgOperacoes key={emp + 'o'} emp={emp} d={d} remoto={remoto} salvo={(m) => { setToast(m); load() }} />
      <CfgNfeExtra key={emp + 'x'} emp={emp} cfg={d.empresas[emp]} salvo={(m) => { setToast(m); load() }} /></>}
    {aba === 'produtos' && <CfgProdutos emp={emp} remoto={remoto} salvo={(m) => setToast(m)} />}
    {aba === 'cert' && <CfgCertificado emp={emp} cert={d.certificados[emp]} ok={d.segredo_disponivel} salvo={(m) => { setToast(m); load() }} />}
    {aba === 'integ' && <CfgIntegracoes emp={emp} d={d} salvo={(m) => { setToast(m); load() }} />}
    {aba === 'drive' && <CfgDrive setToast={setToast} />}
    {toast}
  </div>
}

const CAMPOS = {
  dados: [['razao', 'Razão social'], ['fantasia', 'Nome fantasia'], ['cnpj', 'CNPJ'], ['ie', 'Inscrição estadual'], ['im', 'Inscrição municipal'], ['cnae', 'CNAE principal'],
    ['regime', 'Regime tributário', ['Lucro Real', 'Lucro Presumido', 'Simples Nacional']], ['crt', 'CRT (código do regime na NF-e)', [['1', '1 – Simples Nacional'], ['2', '2 – Simples, excesso de sublimite'], ['3', '3 – Regime normal']]],
    ['cep', 'CEP'], ['logradouro', 'Endereço'], ['numero', 'Número'], ['complemento', 'Complemento'], ['bairro', 'Bairro'], ['municipio', 'Município'],
    ['cod_municipio', 'Código IBGE do município'], ['uf', 'UF'], ['telefone', 'Telefone'], ['email', 'E-mail fiscal']],
  // o ambiente (teste/produção) fica só em Integrações e webhooks, em cada integração (17/11/2026)
  nfse: [['nfse_padrao', 'Onde emite a NFS-e', [['municipal', 'Prefeitura de Sorocaba (sistema municipal)'], ['nacional', 'Padrão Nacional (Emissor Nacional / Sefin)']]],
    ['nfse_cod_servico', 'Código do serviço (item da LC 116) – municipal'], ['nfse_cod_trib_nacional', 'Código de tributação nacional – padrão nacional'],
    ['nfse_aliq_iss', 'Alíquota padrão do ISS (%)', 'num'], ['nfse_serie', 'Série da DPS / RPS'], ['nfse_proximo', 'Próximo número'],
    ['nfse_descricao', 'Descrição padrão do serviço', 'texto'], ['nfse_p_tot_trib_sn', '% total de tributos do Simples (alíquota efetiva do DAS) – NFS-e Nacional', 'num']],
  reforma: [['cbs_pct_2027', 'CBS 2027–2028 (%) — vazio = 11,2% provisória até a resolução do Senado', 'num'], ['cbs_pct', 'CBS 2026 (%) — teste, informativo', 'num'], ['ibs_pct', 'IBS estadual 2026 (%) — teste, informativo', 'num']],
  reforma_sn: [['ibs_cbs_por_fora', 'IBS/CBS a partir de 2027', [['', 'Dentro do DAS (sem crédito nas compras)'], ['1', 'Por fora do DAS (toma crédito nas compras e gera crédito ao cliente)']]],
    ['sn_p_cbs', 'Alíquota efetiva da CBS dentro do DAS (%) — contabilidade, muda com a faixa', 'num'], ['sn_p_ibs', 'Alíquota efetiva do IBS dentro do DAS (%) — contabilidade', 'num'],
    ['sn_cativ', 'Atividade do Simples nos itens da NF-e (cAtivSN)', [['01', '01 – Revenda / venda de mercadorias (Anexo I)'], ['02', '02 – Demais bens sem ICMS (Anexo I)'], ['90', '90 – Operação não tributável']]],
    ['cbs_pct_2027', 'CBS 2027–2028 (%) — só se optar por fora do DAS; vazio = 11,2% provisória', 'num'], ['cbs_pct', 'CBS 2026 (%) — teste, informativo', 'num'], ['ibs_pct', 'IBS estadual 2026 (%) — teste, informativo', 'num']],
  nfe: [['nfe_serie', 'Série da NF-e'], ['nfe_proximo', 'Próximo número'], ['nfe_natureza', 'Natureza da operação padrão'], ['nfe_cfop_dentro', 'CFOP padrão dentro de SP'],
    ['nfe_cfop_fora', 'CFOP padrão fora de SP'], ['nfe_cst', 'CST (regime normal) ou CSOSN (Simples) padrão'], ['nfe_aliq_icms', 'Alíquota de ICMS padrão (%)', 'num'], ['nfe_p_cred_sn', '% de crédito do Simples (CSOSN 101)', 'num']],
}

function CfgEmpresa({ emp, cfg, campos, salvo }) {
  const [v, setV] = useState(cfg), [erro, setErro] = useState('')
  // só os campos deste formulário: assim não desfaz o que foi salvo em outra parte da tela (contingência, DIFAL…)
  const corpo = () => ({ ...Object.fromEntries(CAMPOS[campos].map(([k]) => [k, v[k]])), ...(campos === 'nfse' ? { retencoes: v.retencoes } : {}) })
  async function salvar() { try { await api(`fiscal/config/empresa/${emp}`, { method: 'PUT', body: corpo() }); setErro(''); salvo('Configuração salva.') } catch (e) { setErro(e.message) } }
  const ret = v.retencoes || {}
  return <div className="card">
    {erro && <div className="err" style={{ marginBottom: 8 }}>{erro}</div>}
    <div className="fields">{CAMPOS[campos].map(([k, l, t]) => <Field key={k} label={l}>{Array.isArray(t)
      ? <select value={v[k] ?? ''} onChange={(e) => setV({ ...v, [k]: e.target.value })}>{t.map((o) => Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o}>{o}</option>)}</select>
      : t === 'texto' ? <textarea rows={2} value={v[k] ?? ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
        : <input type={t === 'num' ? 'number' : 'text'} step="0.01" value={v[k] ?? ''} onChange={(e) => setV({ ...v, [k]: e.target.value })}
          onBlur={k === 'cep' ? async (e) => { const r = await preencherCep(v, e.target.value); setV(r.obj); setErro(r.erro && 'CEP: ' + r.erro) }
            : k === 'cnpj' ? async (e) => { const r = await preencherCnpj(v, e.target.value); setV(r.obj); setErro(r.erro && 'CNPJ: ' + r.erro) } : undefined} />}</Field>)}</div>
    {campos === 'nfse' && <div className="fgrp" style={{ marginTop: 12 }}><h4>Retenções federais sugeridas (tomador PJ)</h4><div className="ret-grid">
      {[['pis', 'PIS'], ['cofins', 'COFINS'], ['csll', 'CSLL'], ['irrf', 'IRRF'], ['inss', 'INSS']].map(([k, l]) => <label key={k} className="row" style={{ gap: 6 }}>{l}
        <input type="number" step="0.01" value={ret[k] ?? ''} onChange={(e) => setV({ ...v, retencoes: { ...ret, [k]: e.target.value === '' ? undefined : Number(e.target.value) } })} style={{ width: 80 }} />%</label>)}</div>
      <div className="muted" style={{ fontSize: 12 }}>Vêm marcadas como sugestão ao emitir; você decide nota a nota. Simples Nacional normalmente não tem retenção federal.</div></div>}
    <div className="row" style={{ marginTop: 12 }}><span className="spacer" /><button className="btn pri" onClick={salvar}>Salvar</button></div>
  </div>
}

function CfgCertificado({ emp, cert, ok, salvo }) {
  const [arq, setArq] = useState(null), [senha, setSenha] = useState(''), [erro, setErro] = useState(''), [busy, setBusy] = useState(false)
  async function enviar() {
    setBusy(true); setErro('')
    try { await api(`fiscal/config/certificado/${emp}`, { method: 'POST', body: { nome: arq.name, base64: await fileToBase64(arq), senha } }); setArq(null); setSenha(''); salvo('Certificado A1 instalado.') } catch (e) { setErro(e.message) }
    setBusy(false)
  }
  async function remover() { if (window.confirm('Remover o certificado desta empresa?')) { await api(`fiscal/config/certificado/${emp}`, { method: 'DELETE' }); salvo('Certificado removido.') } }
  return <div className="grid g2">
    <div className="card"><h2>Certificado atual</h2>
      {cert ? <div className="det-grid">
        <div><span>Titular</span><b>{cert.titular}</b></div><div><span>CNPJ</span><b>{fmtDoc(cert.cnpj)}</b></div>
        <div><span>Emissor</span><b>{cert.emissor}</b></div><div><span>Válido até</span><b className={cert.situacao !== 'ok' ? 'neg' : ''}>{dateBR(cert.valido_ate)} ({cert.dias_para_vencer} dias)</b></div>
        <div><span>Enviado em</span><b>{dateBR(cert.enviado_em?.slice(0, 10))}</b></div></div> : <div className="muted">Nenhum certificado enviado para {cap(emp)}.</div>}
      {cert && <div className="row" style={{ marginTop: 10 }}><span className="spacer" /><button className="btn danger" onClick={remover}>Remover</button></div>}
    </div>
    <div className="card"><h2>{cert ? 'Trocar certificado' : 'Enviar certificado A1'}</h2>
      <div className="sub">Arquivo .pfx (A1) com a senha. O sistema confere a senha, o CNPJ e a validade. O arquivo fica na pasta do sistema e a senha é guardada cifrada pelo Windows (só abre neste computador).</div>
      {!ok && <div className="err">Guardar a senha cifrada só funciona no Windows.</div>}
      {erro && <div className="err" style={{ marginBottom: 8 }}>{erro}</div>}
      <div className="fields">
        <Field label="Arquivo .pfx"><input type="file" accept=".pfx,.p12" onChange={(e) => setArq(e.target.files[0] || null)} /></Field>
        <Field label="Senha do certificado"><input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="new-password" /></Field>
      </div>
      <div className="row" style={{ marginTop: 10 }}><span className="muted" style={{ fontSize: 12 }}>Certificado A3 (cartão ou token) não serve para emissão automática.</span><span className="spacer" /><button className="btn pri" disabled={!arq || !senha || busy || !ok} onClick={enviar}>{busy ? 'Conferindo…' : 'Enviar'}</button></div>
    </div>
  </div>
}

function CfgIntegracoes({ emp, d, salvo }) {
  const linhas = d.integracoes.filter((i) => i.empresa === emp)
  return <div className="grid" style={{ gap: 12 }}>
    <EmitirPorEsteSistema emp={emp} d={d} salvo={salvo} />
    {/* a chave inclui a empresa: ao trocar Iluminar/Lumeris o cartão recomeça com os dados certos (antes ficava com os da outra) */}
    {linhas.map((i) => <LinhaIntegracao key={`${i.empresa}-${i.servico}-${i.atualizado_em || ''}`} i={i} d={d} salvo={salvo} />)}
    <div className="note info"><b>Webhooks:</b> o provedor avisa o sistema quando a nota é autorizada ou quando chega nota nova. Como o sistema roda neste computador, para receber avisos da internet é preciso um endereço público (ex.: um túnel seguro apontando para este computador). Sem isso, o sistema consulta o provedor de tempos em tempos (para a SEFAZ, no máximo a cada 1 hora).</div>
  </div>
}

// Chave da emissão (decisão de 21/12/2026): desligada, este sistema só confere a nota e você emite no site (como hoje).
// Ligada, a nota sai daqui pela integração de emissão ativa, com o certificado A1. Ligar só na virada, quando o
// Financeiro do notebook parar de emitir por esta empresa: dois sistemas emitindo geram número repetido (E0014).
function EmitirPorEsteSistema({ emp, d, salvo }) {
  const cfg = d.empresas[emp] || {}
  const [erro, setErro] = useState('')
  async function mudar(v) {
    if (v && !window.confirm(`Ligar a emissão das notas da ${cap(emp)} por este sistema?\n\nSó ligue quando o Financeiro do notebook parar de emitir por esta empresa e o "próximo número" estiver certo em Configuração fiscal.`)) return
    try { await api(`fiscal/config/empresa/${emp}`, { method: 'PUT', body: { emitir_sistema: v } }); setErro(''); salvo(v ? 'Emissão por este sistema ligada.' : 'Emissão por este sistema desligada: emita no site e registre.') } catch (e) { setErro(e.message) }
  }
  return <div className="card">
    <div className="row"><h2 style={{ margin: 0 }}>Emitir por este sistema</h2><Badge tone={cfg.emitir_sistema ? 'ok' : ''}>{cfg.emitir_sistema ? 'ligada' : 'desligada'}</Badge></div>
    {erro && <div className="err" style={{ margin: '8px 0' }}>{erro}</div>}
    <label className="row" style={{ gap: 6, marginTop: 8 }}><input type="checkbox" checked={!!cfg.emitir_sistema} onChange={(e) => mudar(e.target.checked)} />
      Enviar as notas da {cap(emp)} direto para a SEFAZ / prefeitura (precisa do certificado A1 e da integração de emissão ativa)</label>
    <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Desligada: o sistema confere a nota e você emite no site e usa “Registrar emitida”. Ligue só quando o Financeiro do notebook parar de emitir por esta empresa, para a numeração não repetir.</div>
  </div>
}

function LinhaIntegracao({ i, d, salvo }) {
  const [v, setV] = useState({ ...i, token: '' }), [erro, setErro] = useState('')
  const provs = Object.entries(d.provedores).filter(([, p]) => p.servicos.includes(i.servico))
  const p = d.provedores[v.provedor] || {}
  const url = `${window.location.origin}${d.webhook_base}${i.servico}?s=${i.webhook_segredo || '(gerado ao salvar)'}`
  async function salvar() { try { await api('fiscal/config/integracao', { method: 'PUT', body: v }); setErro(''); salvo(`${SERV[i.servico]}: integração salva.`) } catch (e) { setErro(e.message) } }
  return <div className="card integ">
    <div className="row"><h2 style={{ margin: 0 }}>{SERV[i.servico]}</h2><Badge tone={i.ativo ? 'ok' : ''}>{i.ativo ? 'ativa' : 'inativa'}</Badge><span className="spacer" />{i.atualizado_em && <span className="muted" style={{ fontSize: 12 }}>salva em {dateBR(i.atualizado_em.slice(0, 10))}</span>}</div>
    {erro && <div className="err" style={{ margin: '8px 0' }}>{erro}</div>}
    <div className="fields" style={{ marginTop: 8 }}>
      <Field label="Provedor"><select value={v.provedor} onChange={(e) => setV({ ...v, provedor: e.target.value })}>{provs.map(([k, x]) => <option key={k} value={k}>{x.nome}</option>)}</select>
        <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>{p.precisa?.length ? `Precisa de: ${p.precisa.map((x) => (x === 'certificado' ? 'certificado A1' : 'token da API')).join(' e ')}` : 'Sem conexão: você emite/importa manualmente.'}</div></Field>
      <Field label="Ambiente"><select value={v.ambiente} onChange={(e) => setV({ ...v, ambiente: e.target.value })}><option value="homologacao">Homologação (teste)</option><option value="producao">Produção</option></select></Field>
      {p.precisa?.includes('token') && <Field label={i.tem_token ? 'Token da API (salvo; digite para trocar)' : 'Token da API'}><input type="password" value={v.token} onChange={(e) => setV({ ...v, token: e.target.value })} autoComplete="new-password" placeholder={i.tem_token ? '••••••••' : ''} /></Field>}
      {v.provedor !== 'manual' && v.provedor !== 'xml' && <Field label="URL base da API (opcional)"><input value={v.url_base || ''} onChange={(e) => setV({ ...v, url_base: e.target.value })} placeholder="padrão do provedor" /></Field>}
      <Field label="Situação"><label className="row" style={{ gap: 6 }}><input type="checkbox" checked={!!v.ativo} disabled={v.provedor === 'manual' || v.provedor === 'xml'} onChange={(e) => setV({ ...v, ativo: e.target.checked })} /> Ativar integração</label></Field>
    </div>
    {p.webhook && (String(i.webhook_segredo || '').startsWith('••••')
      ? <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>URL do webhook: o endereço completo (com o segredo) só aparece no computador principal.</div>
      : <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>URL do webhook para cadastrar no provedor: <code>{url}</code></div>)}
    {i.servico === 'recebimento' && v.provedor === 'sefaz' && <SefazStatus emp={i.empresa} d={d} salvo={salvo} v={v} setV={setV} />}
    <div className="row" style={{ marginTop: 10 }}><span className="spacer" /><button className="btn pri" onClick={salvar}>Salvar</button></div>
  </div>
}

function SefazStatus({ emp, d, salvo, v, setV }) {
  const st = d.distribuicao?.[emp] || {}
  const cfg = d.empresas[emp]
  const [teste, setTeste] = useState(null), [busy, setBusy] = useState(false)
  async function testar() {
    setBusy(true); setTeste(null)
    try { setTeste(await api(`fiscal/config/testar/${emp}`, { method: 'POST', body: {} })) } catch (e) { setTeste({ ok: false, motivo: e.message }) }
    setBusy(false)
  }
  async function ciencia(v) { await api(`fiscal/config/empresa/${emp}`, { method: 'PUT', body: { ciencia_auto: v } }); salvo(v ? 'Ciência automática ligada.' : 'Ciência automática desligada.') }
  const hora = (s) => (s ? `${dateBR(s.slice(0, 10))} ${s.slice(11, 16)}` : '—')
  return <div className="sefaz-st">
    <div className="det-grid">
      <div><span>Última consulta</span><b>{hora(st.atualizado)}</b></div>
      <div><span>Retorno da SEFAZ</span><b>{st.cstat ? `${st.cstat} · ${st.motivo}` : '—'}</b></div>
      <div><span>Posição (NSU lido / último)</span><b>{Number(st.ult_nsu || 0)} / {st.max_nsu ? Number(st.max_nsu) : '—'}</b></div>
      <div><span>Próxima consulta permitida</span><b>{st.proxima ? hora(st.proxima) : 'agora'}</b></div>
    </div>
    {!Number(st.ult_nsu || 0) && <div className="fields" style={{ marginTop: 8 }}>
      <Field label="NF-e: continuar depois do NSU"><input id={`nsu-nfe-${emp}`} inputMode="numeric" value={v.nsu_nfe || ''} onChange={(e) => setV({ ...v, nsu_nfe: e.target.value })} placeholder="posição do sistema antigo" /></Field>
      <Field label="NFS-e: continuar depois do NSU"><input id={`nsu-nfse-${emp}`} inputMode="numeric" value={v.nsu_nfse || ''} onChange={(e) => setV({ ...v, nsu_nfse: e.target.value })} placeholder="posição do sistema antigo" /></Field></div>}
    <label className="row" style={{ gap: 6, marginTop: 8 }}><input type="checkbox" checked={cfg.ciencia_auto !== false} onChange={(e) => ciencia(e.target.checked)} />
      Ciência da operação automática (libera o XML completo das notas novas)</label>
    <div className="row" style={{ marginTop: 8 }}>
      <button className="btn" disabled={busy} onClick={testar}>{busy ? 'Testando…' : 'Testar conexão com a SEFAZ'}</button>
      {teste && <span className={teste.ok ? 'pos' : 'neg'}>{teste.ok ? '✓ ' : '✕ '}{teste.cStat ? `${teste.cStat} – ` : ''}{teste.motivo}{teste.ambiente ? ` (${teste.ambiente === 'producao' ? 'produção' : 'homologação'})` : ''}</span>}
    </div>
    <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Com a integração ativa, o sistema consulta sozinho (respeitando 1 hora entre consultas sem novidade) sem precisar deixar nada aberto. Para receber as notas reais, deixe <b>esta integração em Produção</b> (a consulta não emite nada; a emissão tem o seu próprio ambiente).</div>
  </div>
}

