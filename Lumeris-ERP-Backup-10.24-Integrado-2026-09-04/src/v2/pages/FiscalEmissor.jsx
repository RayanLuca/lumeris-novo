import { useEffect, useMemo, useRef, useState } from 'react'
import { api, brl, money, preencherCep, preencherCnpj } from '../lib'
import { Badge, Field, Modal } from '../components/ui'
import { filtraBusca } from '../lib/busca'
import { linhasDoTexto, textoDasLinhas } from '../lib/componentes.mjs'
import { ProdutoFiscal } from './FiscalProdutos'

// Emissão em página inteira a partir de MODELOS de nota: os dados fiscais e códigos ficam gravados no modelo
// (Configuração fiscal > Modelos de nota) e em cada emissão só mudam o cliente, a descrição e o valor.
export const EMP = ['ILUMINAR', 'LUMERIS']
export const cap = (s) => (s ? s.charAt(0) + s.slice(1).toLowerCase() : s)
export const TIPO = { NFSE: 'NFS-e', NFE: 'NF-e' }
export const PADRAO = { municipal: 'Prefeitura de Sorocaba', nacional: 'Portal Nacional', sefaz: 'SEFAZ-SP' }
export const so = (v) => String(v ?? '').replace(/\D/g, '')
export const fmtDoc = (v) => { const d = so(v); return d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : v || '' }
export const destino = (m, opc) => (m.tipo === 'NFE' ? 'SEFAZ-SP' : PADRAO[opc.empresas[m.empresa]?.nfse_padrao] || '')
const hoje = () => new Date().toISOString().slice(0, 10)
const n2 = (v) => Number(String(v ?? '').replace(',', '.')) || 0

// cor de cada empresa (Iluminar azul, Lumeris verde-água) com tom por tipo (NFS-e claro, NF-e escuro): styles.css
export const corNota = (emp, tipo) => `nota-cor emp-${String(emp || 'ILUMINAR').toLowerCase()} tp-${String(tipo || 'NFSE').toLowerCase()}`
export const SeloNota = ({ empresa, tipo }) => <span className={'selo-nota ' + corNota(empresa, tipo)}>{TIPO[tipo] || tipo} · {cap(empresa)}</span>

// erro/aviso da Conferência -> campo da tela (para pintar o campo e levar até ele)
const CAMPO_DO_ERRO = [[/informe o nome/i, 'nome'], [/CPF ou CNPJ|CPF\/CNPJ/i, 'cpf_cnpj'], [/falta endereço/i, 'logradouro'], [/falta número/i, 'numero'],
  [/falta bairro/i, 'bairro'], [/CEP/i, 'cep'], [/IBGE/i, 'cod_municipio'], [/falta UF/i, 'uf'], [/inscrição estadual/i, 'ie'], [/E-mail/i, 'email'],
  [/Descreva o serviço/i, 'descricao'], [/valor do serviço/i, 'valor'], [/projeto/i, 'projeto'], [/chave de acesso/i, 'ref_chave']]
const campoDoErro = (e) => (/^(Configuração fiscal|Produto \d)/.test(e) ? undefined : (CAMPO_DO_ERRO.find(([r]) => r.test(e)) || [])[1])
const irParaCampo = (k) => { const el = k && document.getElementById('campo-' + k); if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.focus({ preventScroll: true }) } }

// Botão "Conferir com o Claude" (23/11/2026): o agente fiscal-lumeris confere a nota (só lê; CPF/CNPJ mascarado).
// Roda em segundo plano no computador principal; a tela pergunta o resultado a cada 3 s.
function ConferirClaude({ nota }) {
  const [st, setSt] = useState(null), [disp, setDisp] = useState(null), timer = useRef(null)
  useEffect(() => { api('fiscal/conferir-claude').then(setDisp).catch((e) => setDisp({ disponivel: false, motivo: e.message })); return () => clearTimeout(timer.current) }, [])
  const acompanhar = (job, t0) => {
    timer.current = setTimeout(() => api('fiscal/conferir-claude?job=' + job).then((r) => {
      if (r.status === 'rodando') { setSt({ status: 'rodando', seg: Math.round((Date.now() - t0) / 1000) }); acompanhar(job, t0) } else setSt(r)
    }).catch((e) => setSt({ status: 'erro', erro: e.message })), 3000)
  }
  const pedir = () => {
    setSt({ status: 'rodando', seg: 0 })
    api('fiscal/conferir-claude', { method: 'POST', body: nota }).then((r) => acompanhar(r.job, Date.now())).catch((e) => setSt({ status: 'erro', erro: e.message }))
  }
  if (disp && !disp.disponivel) return null
  const ver = st?.resposta ? (/CHAMAR O CONTADOR|Vermelho/i.test(st.resposta.split('\n')[0]) ? 'bad' : /CORRIGIR/i.test(st.resposta.split('\n')[0]) ? 'warn' : 'ok') : ''
  return (
    <div className="conf-claude">
      <div className="conf-claude-cab">
        <div><b>Conferência pelo especialista fiscal (Claude)</b><small>Opcional. Lê os dados da nota e as regras fiscais; não emite nem altera nada. O CPF/CNPJ do cliente vai mascarado.</small></div>
        <button className="btn" onClick={pedir} disabled={st?.status === 'rodando' || !disp}>{st?.status === 'rodando' ? `Conferindo… ${st.seg || 0}s` : st ? 'Conferir de novo' : 'Conferir com o Claude'}</button>
      </div>
      {st?.status === 'rodando' && <div className="muted">Costuma levar de 30 segundos a 2 minutos. Você pode continuar conferindo a tela enquanto isso.</div>}
      {st?.status === 'erro' && <div className="err">{st.erro}</div>}
      {st?.status === 'pronto' && <div className={'conf-claude-resp ' + ver}>{st.resposta}</div>}
    </div>
  )
}

// Tela final antes de emitir: empresa, modelo, cliente e valores em letras grandes; só emite marcando que conferiu
// (e, se houver nota parecida ou projeto já faturado, marcando "Sei que é outra nota" – o servidor também exige)
export function ConfirmarEmissao({ nota, val, onde, projeto, busy, erro, onVoltar, onEmitir }) {
  const [ok, setOk] = useState(false), [outra, setOutra] = useState(false)
  const v = val?.valores || {}, nfe = nota.tipo === 'NFE', alertas = val?.confirmar || []
  const pode = ok && (!alertas.length || outra) && !busy && val?.pode_emitir
  const retencoes = Object.entries(nota.servico?.retencoes || {}).filter(([, p]) => p !== '' && p != null)
  return (
    <Modal wide title="Confira antes de emitir" onClose={onVoltar}
      footer={<><button className="btn" onClick={onVoltar} disabled={busy}>Voltar e corrigir</button>
        <button className="btn gold" disabled={!pode} onClick={() => onEmitir(alertas.length > 0 && outra)}>{busy ? 'Enviando…' : 'Emitir esta nota'}</button></>}>
      <div className={'conf-emi ' + corNota(nota.empresa, nota.tipo)}>
        {erro && <div className="err">{erro}</div>}
        <div className="conf-emi-band"><h3>{cap(nota.empresa)}</h3><span>{TIPO[nota.tipo]} · {nota.servico?.modelo_nome || 'sem modelo'} · emitir em <b>{onde}</b></span></div>
        {val?.envio?.ligada && <div className={'note ' + (val.envio.ambiente === 'producao' ? 'ok' : 'warn')} style={{ margin: '8px 0' }}>
          Ao clicar em <b>Emitir esta nota</b>, ela vai <b>direto</b> para {val.envio.destino} em <b>{val.envio.ambiente === 'producao' ? 'PRODUÇÃO — nota de verdade' : 'homologação (teste)'}</b>.</div>}
        <div className="conf-emi-grid">
          <div className="largo"><small>{nfe ? 'Destinatário' : 'Cliente (tomador)'}</small><b>{nota.tomador?.nome || '—'}</b><span className="muted">{fmtDoc(nota.tomador?.cpf_cnpj) || 'sem CPF/CNPJ'} · {[nota.tomador?.municipio, nota.tomador?.uf].filter(Boolean).join(' / ')}</span></div>
          <div className="conf-emi-valor"><small>{v.ibs_cbs_cobrado ? 'Total a cobrar do cliente' : 'Valor da nota'}</small><b>{brl(v.total)}</b>
            {v.ibs_cbs_cobrado && <span className="muted">valor {brl(nfe ? v.vnf : v.valor_servicos)} + CBS {brl(v.cbs)} + IBS {brl(v.ibs)} (por fora{v.cbs_provisoria ? ', CBS provisória' : ''})</span>}</div>
          {nfe ? <div><small>ICMS</small><b>{v.icms > 0 ? brl(v.icms) : 'isento / 0,00'}</b></div>
            : <div><small>ISS ({String(v.aliq_iss ?? 0).replace('.', ',')}%)</small><b>{brl(v.iss)} <span className={'selo-iss ' + (v.iss_retido > 0 ? 'retido' : 'nao')}>{v.iss_retido > 0 ? 'ISS RETIDO' : 'ISS NÃO RETIDO'}</span></b></div>}
          {!nfe && <div><small>Retenções federais</small><b>{retencoes.length ? retencoes.map(([k, p]) => `${k.toUpperCase()} ${p}%`).join(' · ') : 'nenhuma'}</b></div>}
          {!nfe && <div><small>Líquido a receber</small><b>{brl(v.liquido)}</b></div>}
          {nfe && <div><small>Parcelas</small><b>{nota.servico?.parcelas?.length ? `${nota.servico.parcelas.length}×` : 'sem fatura'}</b></div>}
          <div><small>Competência</small><b>{nota.competencia ? nota.competencia.split('-').reverse().join('/') : '—'}</b></div>
          <div className={nfe ? '' : 'largo'}><small>Projeto</small><b>{projeto || 'sem projeto'}</b></div>
        </div>
        {alertas.length > 0 && <div className="conf-emi-alerta"><b>Atenção</b>{alertas.map((a) => <div key={a}>• {a}</div>)}
          <label className="conf-emi-ok" style={{ borderColor: 'var(--bad)', background: '#fff' }}><input type="checkbox" checked={outra} onChange={(e) => setOutra(e.target.checked)} /> Sei que é outra nota: pode emitir</label></div>}
        <ConferirClaude nota={nota} />
        <label className={'conf-emi-ok' + (ok ? ' marcado' : '')}><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> Conferi empresa, cliente e valor</label>
      </div>
    </Modal>
  )
}

// grupos de campos fiscais de cada tipo de nota: [chave, rótulo, tipo]. tipo: 'num', 'texto', 'bool' ou lista de opções
export const CAMPOS_FISCAIS = {
  NFSE: [
    ['Serviço', [['servico_nome', 'Serviço'], ['cod_trib', 'Código de tributação nacional / municipal'], ['nbs', 'Código NBS'], ['serie', 'Série da DPS'],
      ['descricao', 'Descrição padrão do serviço', 'texto'], ['desc_cliente', 'Primeiro nome do cliente na descrição', 'bool']]],
    ['ISSQN', [['trib_iss', 'Tipo de tributação'], ['aliq_iss', 'Alíquota do ISS (%)', 'num'], ['iss_retido', 'ISS retido pelo tomador', 'bool'],
      ['incidencia_municipio', 'Município de incidência'], ['incidencia_cod', 'Código IBGE da incidência']]],
    ['Tributos federais', [['pis_pct', 'PIS apuração própria (%)', 'num'], ['cofins_pct', 'COFINS apuração própria (%)', 'num'], ['retencao_desc', 'Contribuições sociais retidas']]],
    ['IBS / CBS', [['ibs_cst', 'CST'], ['cclasstrib', 'cClassTrib'], ['ind_operacao', 'Indicador de operação'], ['ibs_pct', 'IBS estadual (%)', 'num'], ['cbs_pct', 'CBS (%)', 'num'],
      ['base_ibs_cbs', 'Base de cálculo', [['liquida', 'Valor menos ISS, PIS e COFINS'], ['cheia', 'Valor cheio do serviço']]]]],
  ],
  NFE: [
    ['Operação', [['natureza', 'Natureza da operação'], ['serie', 'Série'], ['frete_mod', 'Frete', [['9', '9 – Sem frete'], ['0', '0 – Por conta do remetente'], ['1', '1 – Por conta do destinatário']]]]],
    ['Produto', [['cod_produto', 'Código do produto'], ['descricao', 'Descrição do produto'], ['ncm', 'NCM'], ['un', 'Unidade']]],
    ['ICMS', [['cfop_dentro', 'CFOP dentro de SP'], ['cfop_fora', 'CFOP fora de SP'], ['origem', 'Origem da mercadoria'], ['cst', 'CST / CSOSN'], ['aliq_icms', 'Alíquota do ICMS (%)', 'num'], ['cbenef', 'Código de benefício fiscal (cBenef)']]],
    ['IBS / CBS', [['ibs_cst', 'CST do IBS/CBS (vazio = 000)'], ['cclasstrib', 'cClassTrib (vazio = 000001, tributação integral)'],
      ['cativ_sn', 'Atividade do Simples – cAtivSN (só Simples, 2027+)', [['', 'Padrão da empresa'], ['01', '01 – Revenda (Anexo I)'], ['02', '02 – Demais bens sem ICMS'], ['90', '90 – Não tributável']]]]],
    ['Texto legal', [['info_legal', 'Informações complementares (texto fixo)', 'texto']]],
  ],
}

export function fiscalGenerico(cfg, tipo) {
  return tipo === 'NFE'
    ? { natureza: cfg.nfe_natureza || 'Venda de mercadoria', serie: cfg.nfe_serie || '1', cod_produto: '', descricao: '', ncm: '', cfop_dentro: cfg.nfe_cfop_dentro || '5102', cfop_fora: cfg.nfe_cfop_fora || '6102',
        origem: '0', cst: cfg.nfe_cst || '', un: 'UN', aliq_icms: cfg.crt === '1' ? 0 : (cfg.nfe_aliq_icms ?? 18), frete_mod: '9', info_legal: '', operacao: 'venda', variante: 0 }
    : { servico_nome: '', cod_trib: (cfg.nfse_padrao === 'municipal' ? cfg.nfse_cod_servico : cfg.nfse_cod_trib_nacional) || '', nbs: '', serie: cfg.nfse_serie || '1', descricao: cfg.nfse_descricao || '', desc_cliente: false,
        local_prestacao: 'tomador', incidencia_municipio: cfg.municipio || 'Sorocaba', incidencia_cod: cfg.cod_municipio || '', trib_iss: 'Operação tributável', aliq_iss: cfg.nfse_aliq_iss ?? 0, iss_retido: false,
        pis_pct: 0, cofins_pct: 0, retencao_desc: '', ibs_cst: '000', cclasstrib: '000001', ind_operacao: '', ibs_pct: cfg.ibs_pct ?? 0.1, cbs_pct: cfg.cbs_pct ?? 0.9, base_ibs_cbs: 'cheia' }
}

// Campos fiscais: travado = só leitura (clique copia o valor, para colar no site da prefeitura / portal); senão, edição
export function CamposFiscais({ tipo, dados, onChange, travado, grupos }) {
  const [copiado, setCopiado] = useState('')
  const copiar = (k, v) => { if (navigator.clipboard && v !== '' && v != null) navigator.clipboard.writeText(String(v)).then(() => { setCopiado(k); setTimeout(() => setCopiado(''), 1200) }).catch(() => {}) }
  const mostra = (v, t) => (Array.isArray(t) ? (t.find((o) => o[0] === String(v))?.[1] ?? v) : t === 'bool' ? (v ? 'Sim' : 'Não') : t === 'num' ? String(v ?? '').replace('.', ',') : v)
  return CAMPOS_FISCAIS[tipo].filter(([g]) => !grupos || grupos.includes(g)).map(([g, campos]) => (
    <div className="fz-grupo" key={g}><h4>{g}</h4>
      <div className="fz-grid">{campos.map(([k, l, t]) => {
        const v = dados?.[k]
        if (travado) return <button type="button" key={k} className={'fz-item' + (t === 'texto' ? ' largo' : '')} title="Clique para copiar" onClick={() => copiar(k, v)}>
          <span>{l}</span><b>{v === '' || v == null ? '—' : mostra(v, t)}</b>{copiado === k && <i>copiado</i>}</button>
        return <div key={k} className={t === 'texto' ? 'largo' : ''}><Field label={l}>{Array.isArray(t)
          ? <select value={v ?? ''} onChange={(e) => onChange(k, e.target.value)}>{t.map((o) => <option key={o[0]} value={o[0]}>{o[1]}</option>)}</select>
          : t === 'bool' ? <label className="row" style={{ gap: 6, minHeight: 32 }}><input type="checkbox" checked={!!v} onChange={(e) => onChange(k, e.target.checked)} /> Sim</label>
            : t === 'texto' ? <textarea className="txt" rows={2} value={v ?? ''} onChange={(e) => onChange(k, e.target.value)} />
              : <input type={t === 'num' ? 'number' : 'text'} step="0.01" value={v ?? ''} onChange={(e) => onChange(k, t === 'num' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)} />}</Field></div>
      })}</div>
    </div>))
}

const TOM_VAZIO = { nome: '', cpf_cnpj: '', ie: '', ind_ie: '9', im: '', email: '', telefone: '', cep: '', logradouro: '', numero: '', complemento: '', bairro: '', municipio: 'Sorocaba', cod_municipio: '3552205', uf: 'SP' }
const itemDoModelo = (fz, mesmaUf, cfop) => ({ item_id: null, codigo: fz.cod_produto || '', descricao: fz.descricao || '', ncm: fz.ncm || '', cfop: cfop || (mesmaUf ? fz.cfop_dentro : fz.cfop_fora), un: fz.un || 'UN', qtd: 1, v_unit: '', origem: fz.origem ?? '0', cst: fz.cst || '', cbenef: fz.cbenef || '', aliq_icms: fz.aliq_icms ?? 0 })
// tipo de operação da NF-e escolhido na nota (variante = CFOP dentro / fora de SP)
export function operacaoDe(opc, emp, s) {
  const ops = opc.operacoes?.[emp] || {}
  const op = ops[s?.operacao || 'venda'] || ops.venda
  if (!op) return null
  const v = op.variantes[Number(s?.variante) || 0] || op.variantes[0]
  return { ...op, ...v, tp: v.tp ?? op.tp, ref: v.ref ?? op.ref }
}
const cfopDe = (op, mesmaUf) => (op ? (mesmaUf ? op.dentro : op.fora) || '' : '')
// CFOP do produto (ex.: 5405/6404 com substituição tributária) substitui só o CFOP normal da venda
const CFOP_VENDA = ['5102', '6102']
const cfopItem = (i, cf, mesmaUf) => { const rg = i.cfop_regra && (mesmaUf ? i.cfop_regra.dentro : i.cfop_regra.fora); return rg && CFOP_VENDA.includes(cf) ? rg : (cf || i.cfop) }
// item da nota a partir do cadastro fiscal do produto (regra já resolvida pelo servidor para a empresa da nota)
// ICMS para outro estado: 4% importado (origem 1, 2, 3, 8); 7% saindo do Sul/Sudeste (sem ES) para N, NE, CO e ES; senão 12%
const SUL_SUDESTE = ['SP', 'RJ', 'MG', 'PR', 'SC', 'RS']
export function aliqOperacao(interna, ufE, ufD, origem) {
  ufE = (ufE || 'SP').toUpperCase(); ufD = (ufD || ufE).toUpperCase()
  if (ufE === ufD) return interna
  if (['1', '2', '3', '8'].includes(String(origem ?? '0'))) return 4
  return SUL_SUDESTE.includes(ufE) && !SUL_SUDESTE.includes(ufD) ? 7 : 12
}
const comAliq = (i, ufE, ufD) => (i.aliq_interna != null && ['00', '20'].includes(String(i.cst)) ? { ...i, aliq_icms: aliqOperacao(i.aliq_interna, ufE, ufD, i.origem) } : i)
function itemDoProduto(p, emp, base, cfopOp, mesmaUf, ufE, ufD) {
  const r = p.regra?.[emp] || { valores: {}, pendencias: ['NCM'] }, v = r.valores
  const it = { item_id: p.id, codigo: p.codigo || '', descricao: p.nome, cfop_regra: { dentro: v.cfop_dentro || '', fora: v.cfop_fora || '' }, qtd: base.qtd || 1,
    v_unit: base.v_unit || (v.valor_venda ?? ''), ncm: v.ncm || '', cest: v.cest || '', gtin: v.gtin || '', un: v.un || 'UN', origem: v.origem ?? '0', cst: v.cst || '', cbenef: v.cbenef || '',
    aliq_icms: v.aliq_icms ?? 0, aliq_interna: v.aliq_icms ?? 0, pis_cst: v.pis_cst || '', pis_aliq: v.pis_aliq ?? '', cofins_cst: v.cofins_cst || '', cofins_aliq: v.cofins_aliq ?? '',
    ibs_cst: v.ibs_cst || '', cclasstrib: v.cclasstrib || '', cativ_sn: v.cativ_sn || '', falta: r.pendencias, editar_fiscal: false }
  return comAliq({ ...it, cfop: cfopItem(it, cfopOp || base.cfop, mesmaUf) }, ufE, ufD)
}
function montarDescricao(fz, proj) {
  if (!proj?.codigo) return fz.descricao || ''
  return fz.desc_cliente ? `${fz.descricao || ''} ${proj.codigo} ${(proj.cliente || '').trim().split(/\s+/)[0] || ''}`.trim() : `${fz.descricao || ''}\n${proj.codigo}`.trim()
}
function maisMeses(iso, k) {
  const [a, m, d] = iso.split('-').map(Number)
  const ult = new Date(a, m - 1 + k + 1, 0).getDate()
  const dt = new Date(a, m - 1 + k, Math.min(d, ult))
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

// Projeto (centro de custo) com busca, como na conciliação: digita código, cliente ou tipo e a lista filtra
function BuscaProjeto({ projs, valor, onChange, className }) {
  const atual = projs.find((p) => p.valor === valor)
  const [q, setQ] = useState(''), [aberto, setAberto] = useState(false), [foco, setFoco] = useState(0)
  const caixa = useRef(null)
  useEffect(() => { const h = (e) => { if (caixa.current && !caixa.current.contains(e.target)) setAberto(false) }; document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h) }, [])
  const lista = filtraBusca(projs, q, (p) => [p.rotulo, p.codigo, p.cliente, p.tipo, p.empresa]).slice(0, 80)
  const escolher = (v) => { onChange(v); setQ(''); setAberto(false) }
  const tecla = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setAberto(true); setFoco(Math.min(foco + 1, lista.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setFoco(Math.max(foco - 1, 0)) }
    else if (e.key === 'Enter' && aberto && lista[foco]) { e.preventDefault(); escolher(lista[foco].valor) }
    else if (e.key === 'Escape' && aberto) { e.nativeEvent.stopPropagation(); setAberto(false) }     // fecha só a lista, não a nota
  }
  return <div className="busca-proj" ref={caixa}>
    <input id="campo-projeto" className={className} value={aberto ? q : atual ? `${atual.rotulo} · ${cap(atual.empresa)}` : ''} placeholder="— sem projeto — digite o código ou o cliente para buscar"
      onFocus={() => { setAberto(true); setQ(''); setFoco(0) }} onChange={(e) => { setQ(e.target.value); setAberto(true); setFoco(0) }} onKeyDown={tecla} />
    {atual && !aberto && <button type="button" className="busca-proj-x" title="Tirar o projeto" onClick={() => escolher('')}>✕</button>}
    {aberto && <div className="busca-proj-lista">
      {lista.length === 0 && <div className="muted" style={{ padding: 10 }}>Nenhum projeto com “{q}”.</div>}
      {lista.map((p, i) => <button type="button" key={p.valor} className={(i === foco ? 'foco ' : '') + (p.valor === valor ? 'on' : '')} onMouseEnter={() => setFoco(i)} onClick={() => escolher(p.valor)}>
        <span className="bp-tipo">{p.tipo}</span><b>{p.rotulo}</b><span className="muted">{cap(p.empresa)} · {money(p.valor_nf)}</span>{p.nf_emitida && <Badge tone="warn">NF já emitida</Badge>}</button>)}
    </div>}
  </div>
}

function Secao({ n, titulo, sub, children, extra }) {
  return <section className="emi-sec"><header><span className="emi-n">{n}</span><div><h2>{titulo}</h2>{sub && <p>{sub}</p>}</div><span className="spacer" />{extra}</header><div className="emi-sec-b">{children}</div></section>
}

// Componentes do kit, um por linha. Vão só no texto da nota: não mudam valor, imposto nem estoque.
function Componentes({ texto, produtos, onChange }) {
  const [linhas, setLinhas] = useState(() => linhasDoTexto(texto))
  const grava = (l) => { setLinhas(l); onChange(textoDasLinhas(l)) }
  const set = (k, c, v) => grava(linhas.map((x, j) => (j === k ? { ...x, [c]: v } : x)))
  return <div className="field emi-comp"><label>Componentes do kit (vão nas informações complementares, depois do texto legal)</label>
    <datalist id="emi-comp-estoque">{produtos.map((p) => <option key={p.id} value={p.nome} />)}</datalist>
    {linhas.map((l, k) => <div key={k} className="emi-comp-l">
      <input aria-label={`Quantidade do componente ${k + 1}`} inputMode="decimal" value={l.qtd} onChange={(e) => set(k, 'qtd', e.target.value)} placeholder="Qtd" />
      <input aria-label={`Descrição do componente ${k + 1}`} list="emi-comp-estoque" value={l.descricao} onChange={(e) => set(k, 'descricao', e.target.value)} placeholder="Escolha do estoque ou digite" />
      <button className="btn sm danger" title="Tirar este componente" aria-label={`Tirar o componente ${k + 1}`} onClick={() => grava(linhas.filter((_, j) => j !== k))}>✕</button></div>)}
    {linhas.length === 0 && <div className="muted" style={{ fontSize: 12.5 }}>Nenhum componente: a nota sai só com o texto legal.</div>}
    <button className="btn sm" style={{ marginTop: 8 }} onClick={() => setLinhas([...linhas, { qtd: '1', descricao: '' }])}>+ Componente</button></div>
}

export function Emissor({ opc, inicial, onClose, feito }) {
  const escolherModelo = (tipo, emp) => opc.modelos.find((m) => m.tipo === tipo && m.empresa === emp && m.padrao) || opc.modelos.find((m) => m.tipo === tipo && m.empresa === emp)
  const [n, setN] = useState(() => {
    const existente = !!(inicial.id || inicial.servico || inicial.tomador || inicial.sem_modelo)
    let tipo = inicial.tipo || 'NFSE', emp = inicial.empresa || 'ILUMINAR'
    const m = existente ? null : (opc.modelos.find((x) => x.id === inicial.modelo_id) || escolherModelo(tipo, emp) || opc.modelos.find((x) => x.tipo === tipo))
    if (m) { tipo = m.tipo; emp = m.empresa }
    const fz = m ? m.dados : (inicial.servico?.fiscal || fiscalGenerico(opc.empresas[emp], tipo))
    const s = inicial.servico || {}
    return {
      id: inicial.id, empresa: emp, tipo, vinc_tab: inicial.vinc_tab || '', vinc_ref: inicial.vinc_ref || '',
      tomador: { ...TOM_VAZIO, ...(inicial.tomador || {}) },
      servico: { operacao: fz.operacao || 'venda', variante: fz.variante || 0, ref_chave: '', descricao: tipo === 'NFSE' ? fz.descricao || '' : '', valor: '', deducoes: '', desconto: '', retencoes: {}, municipio_prestacao: '', componentes: '', parcelas: [], ...s,
        fiscal: { ...fz }, modelo_id: m ? m.id : s.modelo_id ?? null, modelo_nome: m ? m.nome : s.modelo_nome ?? null },
      itens: inicial.itens?.length ? inicial.itens : (tipo === 'NFE' ? [itemDoModelo(fz, true)] : []),
      frete: s.frete ?? '', desconto: s.desconto_nfe ?? '', info_adicional: tipo === 'NFE' ? '' : inicial.info_adicional || '', competencia: inicial.competencia || hoje(),
    }
  })
  const [val, setVal] = useState(null), [erro, setErro] = useState(''), [busy, setBusy] = useState(false), [travado, setTravado] = useState(true)
  const [tomQ, setTomQ] = useState(''), [toms, setToms] = useState([]), [np, setNp] = useState({ qtd: 1, primeiro: hoje() })
  const [conf, setConf] = useState(false), [erroConf, setErroConf] = useState('')       // tela "Confira antes de emitir"
  const sujo = useRef(false), descAuto = useRef(inicial.id || inicial.servico ? null : n.servico.descricao)      // nota existente: não troca a descrição sozinho
  const cfg = opc.empresas[n.empresa]
  const nfe = n.tipo === 'NFE'
  const fz = n.servico.fiscal
  const proj = n.vinc_tab ? opc.projetos.find((p) => p.valor === `${n.vinc_tab}:${n.vinc_ref}`) : null
  const mesmaUf = (n.tomador.uf || 'SP') === (cfg.uf || 'SP')
  const total = nfe ? n.itens.reduce((a, i) => a + n2(i.qtd) * n2(i.v_unit), 0) + n2(n.frete) - n2(n.desconto) : n2(n.servico.valor)
  const somaParc = n.servico.parcelas.reduce((a, p) => a + n2(p.valor), 0)
  const munPrest = n.tomador.municipio || ''          // local da prestação é sempre o município do cliente
  const op = nfe ? operacaoDe(opc, n.empresa, n.servico) : null
  const cfopOp = cfopDe(op, mesmaUf)
  const [origemCli, setOrigemCli] = useState(null), tomAuto = useRef('')            // de onde veio o destinatário automático
  const [prods, setProds] = useState(opc.produtos || []), [cadastro, setCadastro] = useState(null)      // produto aberto em "Completar cadastro"
  const prodGrupos = useMemo(() => { const g = {}; for (const p of prods) (g[p.categoria] = g[p.categoria] || []).push(p); return Object.entries(g) }, [prods])

  const muda = (x) => { sujo.current = true; setN(x) }
  const setT = (k, v) => muda({ ...n, tomador: { ...n.tomador, [k]: v } })
  // CEP e CNPJ (26/11/2026): ao sair do campo, busca e completa o endereço / os dados da empresa
  const MAPA_TOM = { razao: 'nome', fantasia: null, cnae: null }
  async function aoSairCep(v) { const r = await preencherCep(n.tomador, v); if (r.erro) setErro('CEP: ' + r.erro); else muda({ ...n, tomador: r.obj }) }
  async function aoSairDoc(v) {
    const base = { ...n.tomador, cpf_cnpj: fmtDoc(v) }
    const r = await preencherCnpj(base, v, MAPA_TOM)
    if (r.erro) setErro('CNPJ: ' + r.erro)
    muda({ ...n, tomador: r.obj })
  }
  const setS = (k, v) => muda({ ...n, servico: { ...n.servico, [k]: v } })
  const setF = (k, v) => muda({ ...n, servico: { ...n.servico, fiscal: { ...fz, [k]: v } } })
  const itemVazio = () => ({ ...itemDoModelo(fz, mesmaUf, cfopOp), item_id: null, codigo: '', descricao: '', ncm: '', editar_fiscal: true })
  const setI = (i, k, v) => muda({ ...n, itens: n.itens.map((x, j) => (j === i ? { ...x, [k]: v } : x)) })
  const descricaoNova = (atual, f, p) => (!atual.trim() || atual === descAuto.current ? (descAuto.current = montarDescricao(f, p)) : atual)

  const corpo = useMemo(() => (nfe
    ? { ...n, natureza: fz.natureza, info_adicional: [fz.info_legal, n.servico.componentes].filter((x) => (x || '').trim()).join('\n') }
    : { ...n, servico: { ...n.servico, municipio_prestacao: munPrest } }), [n]) // eslint-disable-line

  useEffect(() => { if (tomQ.trim().length >= 2) api('fiscal/tomadores?q=' + encodeURIComponent(tomQ)).then(setToms); else setToms([]) }, [tomQ])
  useEffect(() => {          // conferência ao vivo (sem gravar nada)
    const t = setTimeout(() => api('fiscal/validar', { method: 'POST', body: corpo }).then(setVal).catch((e) => setErro(e.message)), 450)
    return () => clearTimeout(t)
  }, [corpo])
  useEffect(() => {          // CFOP acompanha a UF do destinatário
    if (!nfe) return
    const certo = cfopDe(op, mesmaUf) || (mesmaUf ? fz.cfop_dentro : fz.cfop_fora), outro = cfopDe(op, !mesmaUf) || (mesmaUf ? fz.cfop_fora : fz.cfop_dentro)
    const novo = (i) => (i.item_id && i.cfop_regra ? cfopItem(i, certo, mesmaUf) : i.cfop === outro && certo ? certo : i.cfop)
    if (n.itens.some((i) => novo(i) !== i.cfop)) setN((x) => ({ ...x, itens: x.itens.map((i) => ({ ...i, cfop: novo(i) })) }))
  }, [mesmaUf]) // eslint-disable-line
  useEffect(() => {          // alíquota do ICMS acompanha o estado do destinatário (interestadual 12% / 7% / 4%)
    if (!nfe) return
    const nova = n.itens.map((i) => comAliq(i, cfg.uf, n.tomador.uf))
    if (nova.some((i, k) => i.aliq_icms !== n.itens[k].aliq_icms)) setN((x) => ({ ...x, itens: x.itens.map((i) => comAliq(i, cfg.uf, x.tomador.uf)) }))
  }, [n.tomador.uf, n.empresa]) // eslint-disable-line
  const fechar = () => { if (!sujo.current || window.confirm('Sair sem salvar esta nota?')) onClose() }
  useEffect(() => { const h = (e) => e.key === 'Escape' && !conf && fechar(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h) }) // eslint-disable-line

  function aplicarModelo(m, empGen, tipoGen) {
    const tipo = m ? m.tipo : tipoGen, emp = m ? m.empresa : empGen
    const f = m ? { ...m.dados } : fiscalGenerico(opc.empresas[emp], tipo)
    const valorAtual = nfe ? (n.itens.length === 1 ? n.itens[0].v_unit : '') : n.servico.valor
    const uf = (n.tomador.uf || 'SP') === (opc.empresas[emp].uf || 'SP')
    const opN = tipo === 'NFE' ? operacaoDe(opc, emp, { operacao: f.operacao, variante: f.variante }) : null
    muda({ ...n, empresa: emp, tipo,
      servico: { ...n.servico, operacao: f.operacao || 'venda', variante: f.variante || 0, fiscal: f, modelo_id: m ? m.id : null, modelo_nome: m ? m.nome : null, retencoes: {},
        descricao: tipo === 'NFSE' ? descricaoNova(n.tipo === 'NFSE' ? n.servico.descricao : '', f, proj) : n.servico.descricao, valor: tipo === 'NFSE' ? (n.servico.valor || valorAtual) : n.servico.valor },
      itens: tipo === 'NFE' ? [{ ...itemDoModelo(f, uf, cfopDe(opN, uf)), v_unit: valorAtual || '' }] : n.itens })
    setTravado(true)
  }
  function escolherOperacao(chave, vi) {
    const nova = operacaoDe(opc, n.empresa, { operacao: chave, variante: vi })
    const cf = cfopDe(nova, mesmaUf)
    muda({ ...n, servico: { ...n.servico, operacao: chave, variante: vi, fiscal: { ...fz, natureza: nova.natureza } },
      itens: n.itens.map((i) => ({ ...i, cfop: cfopItem(i, cf, mesmaUf) })) })
  }
  function escolherProduto(k, v) {
    const base = n.itens[k]
    if (v === 'kit') return muda({ ...n, itens: n.itens.map((x, j) => (j === k ? { ...itemDoModelo(fz, mesmaUf, cfopOp), qtd: base.qtd, v_unit: base.v_unit } : x)) })
    const p = prods.find((x) => String(x.id) === v)
    if (!p) return muda({ ...n, itens: n.itens.map((x, j) => (j === k ? { ...x, item_id: null, falta: null, cfop_regra: null } : x)) })
    muda({ ...n, itens: n.itens.map((x, j) => (j === k ? itemDoProduto(p, n.empresa, { qtd: base.qtd, cfop: x.cfop }, cfopOp, mesmaUf, cfg.uf, n.tomador.uf) : x)) })
  }
  async function cadastroSalvo(id) {          // depois de "Completar cadastro": recarrega os produtos e refaz a linha da nota
    setCadastro(null)
    const o = await api('fiscal/opcoes')
    setProds(o.produtos || [])
    const p = (o.produtos || []).find((x) => x.id === id)
    if (p) { sujo.current = true; setN((x) => ({ ...x, itens: x.itens.map((i) => (Number(i.item_id) === id ? itemDoProduto(p, x.empresa, { qtd: i.qtd, v_unit: i.v_unit, cfop: i.cfop }, cfopOp, mesmaUf, opc.empresas[x.empresa]?.uf, x.tomador.uf) : i)) })) }
  }
  // destinatário automático pelo projeto: troca se o bloco 2 está vazio ou veio de outro projeto; se foi digitado à mão, só completa o que falta
  async function preencherCliente(p) {
    try {
      const r = await api(`fiscal/cliente-projeto?tab=${p.tab}&ref=${p.id}`)
      sujo.current = true
      setN((x) => {
        const manual = so(x.tomador.cpf_cnpj) && JSON.stringify(x.tomador) !== tomAuto.current
        const t = manual ? { ...x.tomador, ...Object.fromEntries(Object.entries(r.tomador).filter(([k]) => !String(x.tomador[k] ?? '').trim())) } : { ...TOM_VAZIO, ...r.tomador }
        if (!manual) tomAuto.current = JSON.stringify(t)
        return { ...x, tomador: t }
      })
      setOrigemCli({ ...r, projeto: p.codigo || p.rotulo })
    } catch (e) { setErro(e.message) }
  }
  function escolherProjeto(v) {
    const p = opc.projetos.find((x) => x.valor === v)
    if (p) preencherCliente(p)
    else setOrigemCli(null)
    if (!p) return muda({ ...n, vinc_tab: '', vinc_ref: '' })
    const m = p.empresa !== n.empresa ? escolherModelo(n.tipo, p.empresa) : null      // projeto de outra empresa: troca para o modelo dela
    const f = m ? { ...m.dados } : p.empresa !== n.empresa ? fiscalGenerico(opc.empresas[p.empresa], n.tipo) : fz
    muda({ ...n, vinc_tab: p.tab, vinc_ref: p.id, empresa: p.empresa, tomador: { ...n.tomador, nome: n.tomador.nome || p.cliente || '' },
      servico: { ...n.servico, fiscal: f, ...(p.empresa !== n.empresa ? { modelo_id: m ? m.id : null, modelo_nome: m ? m.nome : null } : {}),
        valor: n.servico.valor || p.valor_nf || '', descricao: nfe ? n.servico.descricao : descricaoNova(n.servico.descricao, f, p) },
      itens: nfe && n.itens.length === 1 && !n2(n.itens[0].v_unit) ? [{ ...(p.empresa !== n.empresa ? itemDoModelo(f, mesmaUf, cfopOp) : n.itens[0]), v_unit: p.valor_nf || '' }] : n.itens })
  }
  function gerarParcelas() {
    const q = Math.max(1, Math.min(48, Math.round(n2(np.qtd))))
    const cent = Math.round(total * 100), cada = Math.floor(cent / q)
    setS('parcelas', Array.from({ length: q }, (_, k) => ({ vencimento: maisMeses(np.primeiro || hoje(), k), valor: (k === q - 1 ? cent - cada * (q - 1) : cada) / 100 })))
  }
  const setP = (i, k, v) => setS('parcelas', n.servico.parcelas.map((x, j) => (j === i ? { ...x, [k]: v } : x)))
  async function salvar(emitir, confirmado = false) {
    setBusy(true); setErro(''); setErroConf('')
    let id = n.id
    try {
      id = n.id ? (await api(`fiscal/notas/${n.id}`, { method: 'PUT', body: corpo }), n.id) : (await api('fiscal/notas', { method: 'POST', body: corpo })).id
      if (!n.id) setN((x) => ({ ...x, id }))           // já gravada: se a emissão falhar, não cria outro rascunho
      if (emitir) {
        const r = await api(`fiscal/notas/${id}/emitir`, { method: 'POST', body: { confirmado } })
        if (r.status === 'rejeitada') { setErroConf(r.mensagem); setBusy(false); return }      // SEFAZ recusou: fica na tela para corrigir
        setConf(false); feito(r.mensagem || 'Nota enviada.', id)
      } else feito('Rascunho salvo.', id)
    } catch (e) { if (emitir) setErroConf(e.message); else setErro(e.message) }
    setBusy(false)
  }
  // pintar os campos: erro (vermelho), obrigatório vazio (vermelho claro) e aviso (amarelo)
  const errosCampo = new Set((val?.erros || []).map(campoDoErro).filter(Boolean))
  const avisosCampo = new Set((val?.avisos || []).map(campoDoErro).filter(Boolean))
  const obrig = { nome: !n.tomador.nome.trim(), cpf_cnpj: !so(n.tomador.cpf_cnpj), descricao: !nfe && !n.servico.descricao.trim(), valor: !nfe && n2(n.servico.valor) <= 0 }
  const cc = (k, extra = '') => [extra, errosCampo.has(k) ? 'campo-erro' : obrig[k] ? 'campo-obrig' : avisosCampo.has(k) ? 'campo-aviso' : ''].filter(Boolean).join(' ')
  const curto = (t) => { const s = t.replace(/^Tomador(\/destinatário)?: /, ''); return s.charAt(0).toUpperCase() + s.slice(1) }
  const msg = (k) => {
    const e = (val?.erros || []).find((x) => campoDoErro(x) === k)
    if (e) return <small className="campo-msg">{curto(e)}</small>
    if (obrig[k]) return <small className="campo-msg">Obrigatório</small>
    const a = (val?.avisos || []).find((x) => campoDoErro(x) === k && !/duplicidade|já tem nota|NF emitida/.test(x))
    return a ? <small className="campo-msg aviso">{curto(a)}</small> : null
  }

  const ret = n.servico.retencoes || {}, padraoRet = cfg.retencoes || {}
  const projs = opc.projetos.filter((p) => !nfe || p.tab !== 'seguros')
  const v = val?.valores || {}
  const semModelo = !n.servico.modelo_id
  const onde = nfe ? 'SEFAZ-SP' : PADRAO[cfg.nfse_padrao]
  return (
    <div className="emi" role="dialog" aria-modal="true" aria-label="Emissão de nota">
      <header className={'emi-top ' + corNota(n.empresa, n.tipo)}>
        <button className="emi-volta" onClick={fechar}>‹ Notas emitidas</button>
        <div className="emi-tit"><h1>{n.id ? 'Editar' : 'Nova'} {TIPO[n.tipo]}</h1><span>{cap(n.empresa)} · {cfg.regime} · {onde}</span></div>
        <span className="emi-quem-emp">Emitindo pela {cap(n.empresa)}</span>
        <span className="spacer" />
        <button className="btn" disabled={busy} onClick={() => salvar(false)}>Salvar rascunho</button>
        <button className="btn gold" disabled={busy || !val?.pode_emitir} title={val?.pode_emitir ? '' : 'Corrija os itens em vermelho na Conferência'} onClick={() => { setErroConf(''); setConf(true) }}>Conferir e emitir</button>
      </header>
      <div className="emi-corpo">
        <main>
          {erro && <div className="err">{erro}</div>}
          <Secao n="1" titulo="Modelo da nota" sub="O modelo traz todos os dados fiscais e códigos já gravados.">
            <div className="emi-modelos escolhido">
              {opc.modelos.map((m) => <button key={m.id} className={'emi-mod ' + corNota(m.empresa, m.tipo) + (n.servico.modelo_id === m.id ? ' on' : '')} onClick={() => aplicarModelo(m)}>
                {n.servico.modelo_id === m.id && <span className="emi-ok" aria-label="escolhido">✓</span>}
                <span className="emi-mod-t">{TIPO[m.tipo]} · {cap(m.empresa)}</span><b>{m.nome}</b><small>{destino(m, opc)}</small></button>)}
              <button className={'emi-mod vazio' + (semModelo ? ' on' : '')} onClick={() => aplicarModelo(null, n.empresa, n.tipo)}><span className="emi-mod-t">Outro</span><b>Sem modelo</b><small>preencher os dados fiscais à mão</small></button>
            </div>
            {semModelo && <div className="row" style={{ marginTop: 12 }}>
              <div className="seg">{['NFSE', 'NFE'].map((t) => <button key={t} className={n.tipo === t ? 'on' : ''} onClick={() => aplicarModelo(null, n.empresa, t)}>{t === 'NFSE' ? 'NFS-e (serviço)' : 'NF-e (produto)'}</button>)}</div>
              <div className="seg">{EMP.map((e) => <button key={e} className={n.empresa === e ? 'on' : ''} onClick={() => aplicarModelo(null, e, n.tipo)}>{cap(e)}</button>)}</div>
            </div>}
          </Secao>

          <Secao n="2" titulo={nfe ? 'Destinatário' : 'Cliente (tomador)'} sub="Busque um cliente já usado ou preencha. Ele fica salvo para as próximas notas.">
            {origemCli && <div className={'emi-cli-origem ' + origemCli.fonte}>
              <b>Preenchido pelo projeto {origemCli.projeto}</b> · {origemCli.rotulo}. Pode editar qualquer campo.</div>}
            <input type="search" className="emi-busca" placeholder="Buscar cliente por nome ou CPF/CNPJ…" value={tomQ} onChange={(e) => setTomQ(e.target.value)} />
            {toms.length > 0 && <div className="tom-sug" style={{ marginTop: 8 }}>{toms.map((t) => <button key={t.id} className="btn sm" onClick={() => { muda({ ...n, tomador: { ...TOM_VAZIO, ...t } }); setTomQ(''); setToms([]) }}>{t.nome} · {fmtDoc(t.cpf_cnpj)}</button>)}</div>}
            <div className="emi-campos" style={{ marginTop: 12 }}>
              <div className="c6"><Field label="Nome / razão social *"><input id="campo-nome" className={cc('nome')} value={n.tomador.nome} onChange={(e) => setT('nome', e.target.value)} />{msg('nome')}</Field></div>
              <div className="c3"><Field label="CPF ou CNPJ *"><input id="campo-cpf_cnpj" className={cc('cpf_cnpj')} value={n.tomador.cpf_cnpj} onChange={(e) => setT('cpf_cnpj', e.target.value)} onBlur={(e) => aoSairDoc(e.target.value)} />{msg('cpf_cnpj')}</Field></div>
              {nfe ? <div className="c3"><Field label="Inscrição estadual"><input id="campo-ie" className={cc('ie')} value={n.tomador.ie} onChange={(e) => muda({ ...n, tomador: { ...n.tomador, ie: e.target.value, ind_ie: e.target.value.trim() ? '1' : n.tomador.ind_ie === '1' ? '9' : n.tomador.ind_ie } })} />{msg('ie')}</Field></div>
                : <div className="c3"><Field label="E-mail (recebe a nota)"><input id="campo-email" className={cc('email')} value={n.tomador.email} onChange={(e) => setT('email', e.target.value)} />{msg('email')}</Field></div>}
              <div className="c2"><Field label="CEP"><input id="campo-cep" className={cc('cep')} value={n.tomador.cep} onChange={(e) => setT('cep', e.target.value)} onBlur={(e) => aoSairCep(e.target.value)} />{msg('cep')}</Field></div>
              <div className="c5"><Field label="Endereço"><input id="campo-logradouro" className={cc('logradouro')} value={n.tomador.logradouro} onChange={(e) => setT('logradouro', e.target.value)} />{msg('logradouro')}</Field></div>
              <div className="c2"><Field label="Número"><input id="campo-numero" className={cc('numero')} value={n.tomador.numero} onChange={(e) => setT('numero', e.target.value)} placeholder="SN" />{msg('numero')}</Field></div>
              <div className="c3"><Field label="Complemento"><input value={n.tomador.complemento} onChange={(e) => setT('complemento', e.target.value)} /></Field></div>
              <div className="c4"><Field label="Bairro"><input id="campo-bairro" className={cc('bairro')} value={n.tomador.bairro} onChange={(e) => setT('bairro', e.target.value)} />{msg('bairro')}</Field></div>
              <div className="c4"><Field label="Município"><input value={n.tomador.municipio} onChange={(e) => setT('municipio', e.target.value)} /></Field></div>
              <div className="c3"><Field label="Código IBGE do município"><input id="campo-cod_municipio" className={cc('cod_municipio')} value={n.tomador.cod_municipio} onChange={(e) => setT('cod_municipio', e.target.value)} placeholder="Sorocaba 3552205 · Ibiúna 3519709" />{msg('cod_municipio')}</Field></div>
              <div className="c1"><Field label="UF"><input id="campo-uf" className={cc('uf')} value={n.tomador.uf} maxLength={2} onChange={(e) => setT('uf', e.target.value.toUpperCase())} /></Field></div>
              {nfe && <div className="c4"><Field label="Contribuinte de ICMS?"><select value={n.tomador.ind_ie} onChange={(e) => setT('ind_ie', e.target.value)}><option value="1">Contribuinte (tem IE)</option><option value="2">Isento de IE</option><option value="9">Não contribuinte / consumidor final</option></select></Field></div>}
              {nfe && <div className="c4"><Field label="E-mail (recebe a nota)"><input id="campo-email" className={cc('email')} value={n.tomador.email} onChange={(e) => setT('email', e.target.value)} />{msg('email')}</Field></div>}
              {nfe && <div className="c4"><Field label="Telefone"><input value={n.tomador.telefone} onChange={(e) => setT('telefone', e.target.value)} /></Field></div>}
            </div>
          </Secao>

          <Secao n="3" titulo={nfe ? 'Produtos e valor da venda' : 'Descrição e valor'} sub={nfe ? 'Escolha o produto e informe o valor; os códigos fiscais vêm do cadastro do produto.' : 'Escolha o projeto para trazer o código e o valor, ou digite.'}>
            <div className="emi-campos">
              <div className="c8"><Field label="Projeto / centro de custo (opcional — preenche o destinatário)"><BuscaProjeto projs={projs} className={cc('projeto')} valor={n.vinc_tab ? `${n.vinc_tab}:${n.vinc_ref}` : ''} onChange={escolherProjeto} />{msg('projeto')}
                {proj && <div style={{ marginTop: 4 }}><SeloNota empresa={proj.empresa} tipo={n.tipo} /> <span className="muted" style={{ fontSize: 12 }}>empresa do projeto</span></div>}</Field></div>
              <div className="c4"><Field label="Competência"><input type="date" value={n.competencia} onChange={(e) => muda({ ...n, competencia: e.target.value })} /></Field></div>
              {!nfe && <>
                <div className="c8"><Field label="Descrição do serviço *"><textarea id="campo-descricao" className={cc('descricao', 'txt')} rows={4} value={n.servico.descricao} onChange={(e) => setS('descricao', e.target.value)} />{msg('descricao')}</Field></div>
                <div className="c4"><Field label="Valor do serviço (R$) *"><input id="campo-valor" className={cc('valor', 'emi-valor')} type="number" step="0.01" value={n.servico.valor} onChange={(e) => setS('valor', e.target.value)} placeholder="0,00" />{msg('valor')}</Field>
                  <div className="muted" style={{ fontSize: 12 }}>Local da prestação: <b>{munPrest || 'informe o município do cliente'}</b> (sempre o município do cliente)</div></div>
              </>}
            </div>
            {nfe && op && <>
              <div className="emi-campos emi-op" style={{ marginTop: 14 }}>
                <div className="c4"><Field label="Tipo de operação"><select value={n.servico.operacao || 'venda'} onChange={(e) => escolherOperacao(e.target.value, 0)}>
                  {Object.entries(opc.operacoes[n.empresa]).map(([k, o]) => <option key={k} value={k}>{o.nome}</option>)}</select></Field></div>
                <div className="c5"><Field label="Operação / CFOP (SP · fora)">{op.variantes.length > 1
                  ? <select value={Number(n.servico.variante) || 0} onChange={(e) => escolherOperacao(n.servico.operacao || 'venda', Number(e.target.value))}>{op.variantes.map((v, i) => <option key={i} value={i}>{v.rotulo} · {v.dentro || '—'} / {v.fora || '—'}</option>)}</select>
                  : <div className="calcv">{op.rotulo} · {op.dentro || '—'} / {op.fora || '—'}</div>}</Field></div>
                <div className="c3"><Field label="Finalidade"><div className="calcv"><Badge tone={op.tp === 0 ? 'info' : 'ok'}>{op.tp === 0 ? 'Entrada' : 'Saída'}</Badge> {opc.finalidades?.[op.fin] || 'Normal'}</div></Field></div>
                {op.ref && <div className="c12"><Field label="Chave de acesso da nota referenciada (44 dígitos) *"><input id="campo-ref_chave" className={cc('ref_chave')} value={n.servico.ref_chave || ''} onChange={(e) => setS('ref_chave', e.target.value.replace(/\D/g, '').slice(0, 44))} placeholder="chave da nota original" /></Field></div>}
                {!cfopOp && <div className="c12 muted" style={{ fontSize: 12 }}>Esta operação usa o CFOP da nota original: informe-o em cada produto.</div>}
              </div>
              <div className="tablewrap" style={{ marginTop: 12, maxHeight: 'none' }}><table className="t fp-tab emi-itens"><thead><tr><th>Produto / descrição</th><th>NCM</th><th>CFOP</th><th>Un.</th><th className="num">Qtd</th><th className="num">Valor un. (R$)</th><th>Orig.</th><th>{cfg.crt === '1' ? 'CSOSN' : 'CST'}</th><th className="num">ICMS %</th><th className="num">Total</th><th /></tr></thead><tbody>
                {n.itens.map((i, k) => <tr key={k}>
                  <td className="emi-prod"><select value={i.item_id ? String(i.item_id) : (fz.cod_produto && i.codigo === fz.cod_produto ? 'kit' : '')} onChange={(e) => escolherProduto(k, e.target.value)}>
                    <option value="">— digitar o produto —</option>{fz.cod_produto && <option value="kit">{fz.cod_produto} · {fz.descricao} (modelo)</option>}
                    {prodGrupos.map(([g, ps]) => <optgroup key={g} label={g}>{ps.map((p) => <option key={p.id} value={p.id}>{p.codigo ? p.codigo + ' · ' : ''}{p.nome} (saldo {Number(p.saldo).toLocaleString('pt-BR')}){p.fiscal ? '' : ' · sem NCM'}</option>)}</optgroup>)}</select>
                    <input value={i.descricao} onChange={(e) => setI(k, 'descricao', e.target.value)} />
                    {i.item_id && i.falta?.length > 0 && <div className="emi-falta"><span>Sem regra fiscal da {cap(n.empresa)}: falta {i.falta.join(', ')}</span>
                      <button className="btn sm gold" onClick={() => setCadastro(Number(i.item_id))}>Completar cadastro</button></div>}
                    {!i.item_id && i.editar_fiscal && <small className="warn-t">Produto digitado: preencha NCM, CST e ICMS nesta nota.</small>}</td>
                  <td><input disabled={travado && !i.editar_fiscal} value={i.ncm} onChange={(e) => setI(k, 'ncm', e.target.value)} style={{ width: 84 }} /></td>
                  <td><input disabled={travado && !!cfopOp} value={i.cfop} onChange={(e) => setI(k, 'cfop', e.target.value)} style={{ width: 58 }} /></td>
                  <td><input disabled={travado && !i.editar_fiscal} value={i.un} onChange={(e) => setI(k, 'un', e.target.value.toUpperCase())} style={{ width: 48 }} /></td>
                  <td className="num"><input type="number" value={i.qtd} onChange={(e) => setI(k, 'qtd', e.target.value)} style={{ width: 66 }} /></td>
                  <td className="num"><input type="number" step="0.01" value={i.v_unit} onChange={(e) => setI(k, 'v_unit', e.target.value)} style={{ width: 104, fontWeight: 650 }} placeholder="0,00" />
                    {(() => { const p = i.item_id && prods.find((x) => x.id === Number(i.item_id)); if (!p) return null
                      const mg = n2(i.v_unit) > 0 ? (1 - p.custo_medio / n2(i.v_unit)) * 100 : null
                      return <small className="emi-custo">custo {money(p.custo_medio)}{mg != null ? ` · margem ${mg.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : ''}</small> })()}</td>
                  <td><input disabled={travado && !i.editar_fiscal} value={i.origem ?? ''} onChange={(e) => setI(k, 'origem', e.target.value)} style={{ width: 40 }} /></td>
                  <td><input disabled={travado && !i.editar_fiscal} value={i.cst} onChange={(e) => setI(k, 'cst', e.target.value)} style={{ width: 50 }} /></td>
                  <td className="num"><input disabled={travado && !i.editar_fiscal} type="number" step="0.01" value={i.aliq_icms} onChange={(e) => setI(k, 'aliq_icms', e.target.value)} style={{ width: 60 }} /></td>
                  <td className="num"><b>{money(n2(i.qtd) * n2(i.v_unit))}</b></td>
                  <td><button className="btn sm danger" title={n.itens.length > 1 ? 'Tirar este produto' : 'Limpar para escolher outro produto'} onClick={() => muda({ ...n, itens: n.itens.length > 1 ? n.itens.filter((_, j) => j !== k) : [itemVazio()] })}>✕</button></td></tr>)}
              </tbody></table></div>
              <div className="row" style={{ marginTop: 8 }}><button className="btn sm" onClick={() => muda({ ...n, itens: [...n.itens, itemVazio()] })}>+ Produto</button>
                <span className="muted" style={{ fontSize: 12 }}>Escolha o produto do estoque (Elétrica, Módulos, Estrutura): NCM, CST, PIS/COFINS e CFOP vêm do cadastro fiscal do produto (Configuração fiscal › Produtos). Para mudar só nesta nota use “Alterar nesta nota” no bloco 4.</span></div>
              <div className="emi-campos" style={{ marginTop: 14 }}>
                <div className="c8"><Componentes texto={n.servico.componentes} produtos={prods} onChange={(v) => setS('componentes', v)} /></div>
                <div className="c4"><Field label="Frete (R$)"><input type="number" step="0.01" value={n.frete} onChange={(e) => muda({ ...n, frete: e.target.value })} /></Field>
                  <Field label="Desconto (R$)"><input type="number" step="0.01" value={n.desconto} onChange={(e) => muda({ ...n, desconto: e.target.value })} /></Field></div>
              </div>
              <div className="emi-parc">
                <div className="row"><b>Parcelas (fatura / duplicatas)</b><span className="spacer" />
                  <label className="muted">Quantidade <input type="number" min="1" max="48" value={np.qtd} onChange={(e) => setNp({ ...np, qtd: e.target.value })} style={{ width: 64 }} /></label>
                  <label className="muted">1º vencimento <input type="date" value={np.primeiro} onChange={(e) => setNp({ ...np, primeiro: e.target.value })} /></label>
                  <button className="btn sm" disabled={total <= 0} onClick={gerarParcelas}>Dividir o total</button>
                  {n.servico.parcelas.length > 0 && <button className="btn sm danger" onClick={() => setS('parcelas', [])}>Limpar</button>}</div>
                {n.servico.parcelas.length === 0 ? <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>Sem parcelas: a nota sai sem fatura. Informe o valor da venda e use “Dividir o total”.</div>
                  : <div className="emi-parc-l">{n.servico.parcelas.map((p, k) => <div key={k}><span>{String(k + 1).padStart(3, '0')}</span>
                    <input type="date" value={p.vencimento} onChange={(e) => setP(k, 'vencimento', e.target.value)} /><input type="number" step="0.01" value={p.valor} onChange={(e) => setP(k, 'valor', e.target.value)} /></div>)}</div>}
                {n.servico.parcelas.length > 0 && Math.abs(somaParc - total) > 0.009 && <div className="warn-t" style={{ fontSize: 12.5, marginTop: 6 }}>As parcelas somam {brl(somaParc)} e a nota {brl(total)}.</div>}
              </div>
            </>}
          </Secao>

          <Secao n="4" titulo="Dados fiscais do modelo" sub={travado ? 'Gravados no modelo. Clique em um valor para copiar e colar no site.' : 'Alterações valem só para esta nota; o modelo não muda.'}
            extra={<button className={'btn sm' + (travado ? '' : ' pri')} onClick={() => setTravado(!travado)}>{travado ? '🔒 Alterar nesta nota' : '🔓 Travar de novo'}</button>}>
            <div className={'fz' + (travado ? ' travado' : '')}>
              <CamposFiscais tipo={n.tipo} dados={fz} onChange={setF} travado={travado} grupos={nfe ? ['Operação', 'Texto legal'] : null} />
              {!nfe && <div className="fz-grupo"><h4>Retenções pelo tomador</h4>
                {travado ? <div className="muted" style={{ fontSize: 13 }}>{Object.keys(ret).length ? Object.entries(ret).map(([k, p]) => `${k.toUpperCase()} ${p}%`).join(' · ') : 'Nenhuma retenção federal nesta nota.'}</div>
                  : <div className="ret-grid">{[['pis', 'PIS'], ['cofins', 'COFINS'], ['csll', 'CSLL'], ['irrf', 'IRRF'], ['inss', 'INSS']].map(([k, l]) => (
                    <label key={k} className="row" style={{ gap: 6 }}><input type="checkbox" checked={ret[k] != null} onChange={(e) => { const r = { ...ret }; if (e.target.checked) r[k] = padraoRet[k] ?? 0; else delete r[k]; setS('retencoes', r) }} />{l}
                      {ret[k] != null && <input type="number" step="0.01" value={ret[k]} onChange={(e) => setS('retencoes', { ...ret, [k]: e.target.value })} style={{ width: 70 }} />}{ret[k] != null && '%'}</label>))}</div>}
              </div>}
              {!nfe && <div className="fz-grupo"><h4>Informações complementares</h4><textarea className="txt" rows={2} value={n.info_adicional} onChange={(e) => muda({ ...n, info_adicional: e.target.value })} placeholder="opcional" /></div>}
            </div>
          </Secao>
        </main>

        <aside className="emi-lado">
          <div className={'emi-resumo ' + corNota(n.empresa, n.tipo)}>
            <SeloNota empresa={n.empresa} tipo={n.tipo} /><br />
            <small>{nfe ? 'Valor total da nota' : 'Valor da NFS-e'}</small>
            <div className="emi-total">{brl(total)}</div>
            <div className="emi-quem"><b>{n.tomador.nome || 'Cliente não informado'}</b><span>{fmtDoc(n.tomador.cpf_cnpj) || 'sem CPF/CNPJ'}{proj ? ` · ${proj.codigo || proj.rotulo}` : ''}</span></div>
            <div className="emi-linhas">
              {nfe ? <>
                {op && <div><span>Operação</span><b>{op.nome}{op.tp === 0 ? ' · entrada' : ''}</b></div>}
                <div><span>Produtos</span><b>{brl(v.total_produtos)}</b></div>
                {v.frete > 0 && <div><span>Frete</span><b>{brl(v.frete)}</b></div>}{v.desconto > 0 && <div><span>Desconto</span><b>− {brl(v.desconto)}</b></div>}
                <div><span>ICMS</span><b>{v.icms > 0 ? brl(v.icms) : 'isento / 0,00'}</b></div>
                <div><span>Parcelas</span><b>{n.servico.parcelas.length ? `${n.servico.parcelas.length}× · ${brl(somaParc)}` : '—'}</b></div>
              </> : <>
                <div className="grande"><span>ISS {String(v.aliq_iss ?? 0).replace('.', ',')}%<span className={'selo-iss ' + (v.iss_retido > 0 ? 'retido' : 'nao')}>{v.iss_retido > 0 ? 'ISS RETIDO' : 'ISS NÃO RETIDO'}</span></span><b>{brl(v.iss)}</b></div>
                {v.pis_proprio > 0 && <div><span>PIS apuração própria</span><b>{brl(v.pis_proprio)}</b></div>}
                {v.cofins_proprio > 0 && <div><span>COFINS apuração própria</span><b>{brl(v.cofins_proprio)}</b></div>}
                {v.base_ibs_cbs != null && <div><span>Base do IBS / CBS</span><b>{brl(v.base_ibs_cbs)}</b></div>}
                <div><span>IBS · CBS</span><b>{brl(v.ibs)} · {brl(v.cbs)}</b></div>
                {v.total_retencoes > 0 && <div><span>Retenções</span><b>− {brl(v.total_retencoes)}</b></div>}
                <div className="forte"><span>Líquido a receber</span><b>{brl(v.liquido)}</b></div>
                <div><span>Local da prestação</span><b>{munPrest || '—'}</b></div>
              </>}
            </div>
          </div>
          <div className="card emi-conf"><h2>Conferência</h2>
            {!val ? <div className="muted">Conferindo…</div> : <>
              {val.erros.length === 0 && <div className="chk ok"><span>✓</span><div>Tudo certo para emitir.</div></div>}
              {val.erros.map((e) => <div key={e} className="chk no" title="Ir até o campo" onClick={() => irParaCampo(campoDoErro(e))}><span>✕</span><div>{e}</div></div>)}
              {val.avisos.map((e) => <div key={e} className="chk warn" title="Ir até o campo" onClick={() => irParaCampo(campoDoErro(e))}><span>!</span><div>{e}</div></div>)}</>}
          </div>
          {val?.envio?.ligada
            ? <div className={'note ' + (val.envio.ambiente === 'producao' ? 'ok' : 'warn')}>“Conferir e emitir” <b>envia direto</b> para {val.envio.destino} em <b>{val.envio.ambiente === 'producao' ? 'PRODUÇÃO (vale de verdade)' : 'homologação (teste, sem valor fiscal)'}</b> e devolve o número e o PDF.</div>
            : <div className="note info">Sem integração ativa, “Conferir e emitir” deixa a nota <b>pronta</b>. Emita no site ({onde}) com estes dados e depois use <b>Registrar emitida</b>.</div>}
        </aside>
      </div>
      {conf && <ConfirmarEmissao nota={corpo} val={val} onde={onde} projeto={proj ? `${proj.rotulo} · ${cap(proj.empresa)}` : null} busy={busy} erro={erroConf}
        onVoltar={() => setConf(false)} onEmitir={(confirmado) => salvar(true, confirmado)} />}
      {cadastro && <ProdutoFiscal ids={[cadastro]} onClose={() => setCadastro(null)} onSalvo={() => cadastroSalvo(cadastro)} />}
    </div>
  )
}

// ================================================================== Configuração fiscal > Modelos de nota
export function FiscalModelos({ emp, d, remoto, salvo }) {
  const [ed, setEd] = useState(null), [erro, setErro] = useState('')
  const lista = d.modelos.filter((m) => m.empresa === emp)
  const novo = (tipo) => { setErro(''); setEd({ empresa: emp, tipo, nome: '', padrao: !lista.some((m) => m.tipo === tipo), dados: fiscalGenerico(d.empresas[emp], tipo) }) }
  async function salvar() {
    try { await api('fiscal/config/modelo' + (ed.id ? '/' + ed.id : ''), { method: ed.id ? 'PUT' : 'POST', body: ed }); setEd(null); salvo('Modelo salvo.') } catch (e) { setErro(e.message) }
  }
  async function desativar() {
    if (!window.confirm(`Excluir o modelo “${ed.nome}”? As notas já feitas com ele não mudam.`)) return
    try { await api('fiscal/config/modelo/' + ed.id, { method: 'DELETE' }); setEd(null); salvo('Modelo excluído.') } catch (e) { setErro(e.message) }
  }
  if (ed) return <div className="card">
    <div className="row"><h2 style={{ margin: 0 }}>{ed.id ? 'Editar modelo' : 'Novo modelo'} · {TIPO[ed.tipo]} · {cap(emp)}</h2><span className="spacer" /><button className="btn sm" onClick={() => setEd(null)}>‹ Voltar</button></div>
    {erro && <div className="err" style={{ margin: '10px 0' }}>{erro}</div>}
    <div className="emi-campos" style={{ margin: '14px 0 4px' }}>
      <div className="c8"><Field label="Nome do modelo *"><input value={ed.nome} onChange={(e) => setEd({ ...ed, nome: e.target.value })} placeholder="ex.: Venda de kit gerador fotovoltaico" /></Field></div>
      <div className="c4"><Field label="Modelo padrão"><label className="row" style={{ gap: 6, minHeight: 32 }}><input type="checkbox" checked={!!ed.padrao} onChange={(e) => setEd({ ...ed, padrao: e.target.checked })} /> Abrir a nova {TIPO[ed.tipo]} com este modelo</label></Field></div>
    </div>
    <div className="fz"><CamposFiscais tipo={ed.tipo} dados={ed.dados} onChange={(k, v) => setEd({ ...ed, dados: { ...ed.dados, [k]: v } })} /></div>
    <div className="row" style={{ marginTop: 14 }}>{ed.id && <button className="btn danger" disabled={remoto} onClick={desativar}>Excluir modelo</button>}<span className="spacer" />
      <button className="btn" onClick={() => setEd(null)}>Cancelar</button><button className="btn pri" disabled={remoto} onClick={salvar}>Salvar modelo</button></div>
  </div>
  return <div className="grid" style={{ gap: 14 }}>
    <div className="row"><div className="muted" style={{ fontSize: 13 }}>Cada modelo guarda os dados fiscais e códigos de um tipo de nota. Na emissão só mudam o cliente, a descrição e o valor.</div><span className="spacer" />
      <button className="btn" disabled={remoto} onClick={() => novo('NFSE')}>+ Modelo de NFS-e</button><button className="btn" disabled={remoto} onClick={() => novo('NFE')}>+ Modelo de NF-e</button></div>
    {lista.length === 0 && <div className="card muted">Nenhum modelo para {cap(emp)}. Crie um para emitir com os dados fiscais já preenchidos.</div>}
    {lista.map((m) => <div className="card" key={m.id}>
      <div className="row"><Badge tone="info">{TIPO[m.tipo]}</Badge><h2 style={{ margin: 0 }}>{m.nome}</h2>{m.padrao && <Badge tone="ok">padrão</Badge>}<span className="muted">{m.tipo === 'NFE' ? 'SEFAZ-SP' : PADRAO[d.empresas[emp].nfse_padrao]}</span>
        <span className="spacer" /><button className="btn sm" onClick={() => { setErro(''); setEd(JSON.parse(JSON.stringify(m))) }}>Editar</button></div>
      <div className="fz travado" style={{ marginTop: 10 }}><CamposFiscais tipo={m.tipo} dados={m.dados} travado /></div>
    </div>)}
  </div>
}

// ================================================================== Configuração fiscal > NF-e: tipos de operação
export function CfgOperacoes({ emp, d, remoto, salvo }) {
  const [ops, setOps] = useState(() => JSON.parse(JSON.stringify(d.operacoes[emp]))), [erro, setErro] = useState('')
  const FIN = { 1: 'Normal', 2: 'Complementar', 4: 'Devolução', 5: 'Crédito IBS/CBS', 6: 'Débito IBS/CBS' }
  const setV = (k, i, c, v) => setOps({ ...ops, [k]: { ...ops[k], variantes: ops[k].variantes.map((x, j) => (j === i ? { ...x, [c]: v.replace(/\D/g, '').slice(0, 4) } : x)) } })
  async function salvar() {
    const nfe_operacoes = Object.fromEntries(Object.entries(ops).map(([k, o]) => [k, { natureza: o.natureza, variantes: o.variantes.map((v) => ({ dentro: v.dentro, fora: v.fora })) }]))
    try { await api(`fiscal/config/operacoes/${emp}`, { method: 'PUT', body: { nfe_operacoes } }); setErro(''); salvo('Tipos de operação salvos.') } catch (e) { setErro(e.message) }
  }
  return <div className="card" style={{ marginTop: 14 }}>
    <div className="row"><div><h2 style={{ margin: 0 }}>Tipos de operação da NF-e</h2><div className="sub" style={{ margin: 0 }}>Cada tipo preenche a natureza da operação, o CFOP e a finalidade. Padrões usuais: valide com a contabilidade.</div></div>
      <span className="spacer" /><button className="btn pri" disabled={remoto} onClick={salvar}>Salvar tipos</button></div>
    {erro && <div className="err" style={{ marginTop: 8 }}>{erro}</div>}
    <div className="tablewrap" style={{ marginTop: 10, maxHeight: 'none' }}><table className="t fp-tab"><thead><tr><th>Tipo</th><th>Natureza da operação</th><th>Variante</th><th>CFOP SP</th><th>CFOP fora</th><th>E/S</th><th>Finalidade</th><th>Nota ref.</th></tr></thead><tbody>
      {Object.entries(ops).map(([k, o]) => o.variantes.map((v, i) => <tr key={k + i}>
        {i === 0 && <td rowSpan={o.variantes.length}><b>{o.nome}</b></td>}
        {i === 0 && <td rowSpan={o.variantes.length}><input value={o.natureza} onChange={(e) => setOps({ ...ops, [k]: { ...o, natureza: e.target.value } })} style={{ width: 240 }} /></td>}
        <td>{v.rotulo}</td>
        <td><input value={v.dentro} onChange={(e) => setV(k, i, 'dentro', e.target.value)} style={{ width: 62 }} placeholder="—" /></td>
        <td><input value={v.fora} onChange={(e) => setV(k, i, 'fora', e.target.value)} style={{ width: 62 }} placeholder="—" /></td>
        <td>{(v.tp ?? o.tp) === 0 ? 'Entrada' : 'Saída'}</td><td>{FIN[o.fin]}</td><td>{(v.ref ?? o.ref) ? 'sim' : ''}</td></tr>))}
    </tbody></table></div>
  </div>
}
