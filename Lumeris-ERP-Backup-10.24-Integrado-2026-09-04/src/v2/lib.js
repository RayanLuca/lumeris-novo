// Utilitários da Aplicação 2 (API, formatação e contexto), adaptados à versão unificada:
// api()/download()/baixarPost() apontam para /api/v2/ (mesma sessão/login da Aplicação 1).
import { createContext, useContext } from 'react'

export const Ctx = createContext(null)
export const useApp = () => useContext(Ctx)

const EM_ANDAMENTO = new Map()

/* Última leitura de cada tela (29/12/2026, simulação LE+LMN): ao voltar
 * para Instalações/Projeto 360°/Estoque/listas, a tela mostra o que já
 * tinha e atualiza por trás, em vez de ficar segundos em "Carregando…".
 * Só memória da aba; a leitura nova sempre substitui. */
const CACHE_TELA = new Map()
export const cacheTela = {
  get: (k) => CACHE_TELA.get(k) ?? null,
  set: (k, v) => { if (v !== null && v !== undefined) CACHE_TELA.set(k, v) },
}

export function api(path, opcoes = {}) {
  const { method = 'GET', body } = opcoes
  if (method === 'GET') return _api(path, opcoes)
  // clique duplo: o mesmo envio ainda em andamento não sai de novo, os dois esperam a mesma resposta
  const chave = method + ' ' + path + ' ' + JSON.stringify(body ?? null)
  if (EM_ANDAMENTO.has(chave)) return EM_ANDAMENTO.get(chave)
  const p = _api(path, opcoes).finally(() => EM_ANDAMENTO.delete(chave))
  EM_ANDAMENTO.set(chave, p)
  return p
}

async function _api(path, { method = 'GET', body } = {}) {
  const res = await fetch('/api/v2/' + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Lumeris': '1' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  let data = null
  try { data = await res.json() } catch { /* sem corpo */ }
  if (!res.ok) throw new Error((data && data.erro) || `Erro ${res.status}`)
  return data
}

// Baixa um arquivo da API mostrando o erro do servidor quando ele recusa
// (29/12/2026: o clique num <a> navegava para a página de erro e o PDF
// "não gerava" sem explicação). Devolve o nome do arquivo baixado.
// Resultado do envio ao Drive que veio nos cabeçalhos do download, para a
// tela mostrar sucesso/erro/link (29/12/2026: antes era descartado).
export function driveDoDownload(res) {
  const estado = res.headers.get('X-Lumeris-Drive')
  if (!estado) return null
  let mensagem = ''
  try { mensagem = decodeURIComponent(res.headers.get('X-Lumeris-Drive-Mensagem') || '') } catch { /* ok */ }
  return { ok: estado === 'ok', mensagem, url: res.headers.get('X-Lumeris-Drive-Url') || '' }
}
// Frase pronta do Drive a partir da resposta JSON (salvar proposta) ou do download.
export function mensagemDrive(drive) {
  if (!drive) return ''
  if (drive.ok) return drive.mensagem || 'Google Drive: pasta/arquivo pronto.'
  return drive.aviso || drive.mensagem || 'Google Drive: não foi possível enviar.'
}

export async function download(path) {
  const res = await fetch('/api/v2/' + path, { headers: { 'X-Lumeris': '1' } })
  if (!res.ok) { let m = `Erro ${res.status}`; try { m = (await res.json()).erro || m } catch { /* sem corpo */ } throw new Error(m) }
  const cd = res.headers.get('Content-Disposition') || ''
  const nome = decodeURIComponent((cd.match(/filename\*=UTF-8''([^;]+)/) || [])[1] || (cd.match(/filename="([^"]+)"/) || [])[1] || 'arquivo')
  const drive = driveDoDownload(res)
  const url = URL.createObjectURL(await res.blob())
  const a = document.createElement('a'); a.href = url; a.download = nome; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
  return { nome, drive }
}

/** POST que devolve um arquivo (ex.: gerar o PDF da entrega técnica, que grava no Drive): baixa com o nome do servidor. */
export async function baixarPost(path, body = {}) {
  const res = await fetch('/api/v2/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Lumeris': '1' }, body: JSON.stringify(body) })
  if (!res.ok) { let m = `Erro ${res.status}`; try { m = (await res.json()).erro || m } catch { /* ok */ } throw new Error(m) }
  const cd = res.headers.get('Content-Disposition') || ''
  const nome = decodeURIComponent((cd.match(/filename\*=UTF-8''([^;]+)/) || [])[1] || 'arquivo')
  const drive = driveDoDownload(res)
  const url = URL.createObjectURL(await res.blob())
  const a = document.createElement('a'); a.href = url; a.download = nome; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
  return { nome, drive }
}

export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).split(',')[1] || '')
    r.onerror = reject
    r.readAsDataURL(file)
  })
}

const nf2 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const nf0 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 })
const nf1 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
export const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
export const brl = (v) => (isNum(v) ? 'R$ ' + nf2.format(v) : '–')
export const money = (v) => (isNum(v) ? nf2.format(v) : '')
export const money0 = (v) => (isNum(v) ? nf0.format(v) : '–')
export const pct = (v) => (isNum(v) ? nf1.format(v * 100) + '%' : '–')
export const dec = (v) => (isNum(v) ? nf1.format(v) : '–')
export const compact = (v) => {
  if (!isNum(v)) return '–'
  const a = Math.abs(v)
  if (a >= 1e6) return 'R$ ' + nf1.format(v / 1e6) + ' mi'
  if (a >= 1e3) return 'R$ ' + nf0.format(v / 1e3) + ' mil'
  return 'R$ ' + nf0.format(v)
}
export const dateBR = (s) => {
  if (!s) return ''
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s
}
export const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']
export const MESES_LONGOS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
export const cap = (s) => (s ? s.charAt(0) + s.slice(1).toLowerCase() : s)

// Consulta de CEP e CNPJ (26/11/2026): o servidor pergunta à BrasilAPI (reserva ViaCEP/ReceitaWS).
// Uso: no onBlur do campo, chame preencherCep/preencherCnpj com o objeto do formulário; volta o objeto completado
// (ou o mesmo, se o número estiver incompleto ou a consulta falhar). O CEP troca o endereço; o CNPJ só completa o vazio.
const _so = (v) => String(v || '').replace(/\D/g, '')
export const fmtCep = (v) => { const d = _so(v); return d.length === 8 ? d.slice(0, 5) + '-' + d.slice(5) : v }
export async function preencherCep(obj, cep, mapa = {}) {
  if (_so(cep).length !== 8) return { obj, erro: '' }
  try {
    const r = await api(`consulta/cep/${_so(cep)}`)
    const k = (c) => mapa[c] || c
    const out = { ...obj, [k('cep')]: fmtCep(cep) }
    for (const c of ['logradouro', 'bairro', 'municipio', 'uf', 'cod_municipio']) if (r[c] && mapa[c] !== null) out[k(c)] = r[c]
    return { obj: out, erro: '' }
  } catch (e) { return { obj, erro: e.message } }
}
/** Campo que recebe só um CEP: devolve o endereço numa linha, com "nº ___" para completar. Outro texto volta vazio. */
export async function enderecoPorCep(texto) {
  if (!/^\s*\d{5}-?\d{3}\s*$/.test(String(texto || ''))) return { endereco: '', erro: '' }
  try {
    const r = await api(`consulta/cep/${_so(texto)}`)
    return { ...r, cep: fmtCep(texto), endereco: [r.logradouro && `${r.logradouro}, nº ___`, r.bairro].filter(Boolean).join(', '), erro: '' }
  } catch (e) { return { endereco: '', erro: e.message } }
}
export async function preencherCnpj(obj, cnpj, mapa = {}) {
  if (_so(cnpj).length !== 14) return { obj, erro: '', dados: null }
  try {
    const r = await api(`consulta/cnpj/${_so(cnpj)}`)
    const k = (c) => mapa[c] || c
    const out = { ...obj }
    for (const c of ['razao', 'fantasia', 'cep', 'logradouro', 'numero', 'complemento', 'bairro', 'municipio', 'uf', 'cod_municipio', 'cnae', 'email', 'telefone']) {
      if (mapa[c] === null || !r[c]) continue
      if (!String(out[k(c)] ?? '').trim()) out[k(c)] = c === 'cep' ? fmtCep(r[c]) : r[c]
    }
    return { obj: out, erro: '', dados: r }
  } catch (e) { return { obj, erro: e.message, dados: null } }
}
// Fornecedor pelo CNPJ: digitou só o CNPJ no campo do nome? Troca pelo nome da empresa ("Fantasia · CNPJ"). null = não é CNPJ / não achou
export async function nomePorCnpj(v) {
  const d = _so(v)
  if (d.length !== 14 || String(v).replace(/[\d.\/\-\s]/g, '')) return null
  try {
    const r = await api(`consulta/cnpj/${d}`)
    const fmt = d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5')
    return `${r.fantasia || r.razao} · CNPJ ${fmt}`
  } catch { return null }
}
