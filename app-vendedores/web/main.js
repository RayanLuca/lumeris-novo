// App de vendedores: orçamento em três passos (cliente, consumo, preço). Preço e gravação são do ERP; aqui só a tela.
import './estilo.css'
import CIDADES from '@erp/municipiosSP'

const raiz = document.getElementById('app')
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const nBR = (v, casas = 0) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: casas })
const dataBR = (v) => (v ? String(v).slice(0, 10).split('-').reverse().join('/') : '')
const digitos = (v) => String(v ?? '').replace(/\D/g, '')
const numero = (v) => Number(String(v ?? '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.')) || 0
const foneBR = (v) => { let d = digitos(v); if (d.length > 11 && d.startsWith('55')) d = d.slice(2); d = d.slice(0, 11); return d.length < 3 ? d : `(${d.slice(0, 2)}) ${d.length > 10 ? `${d.slice(2, 7)}-${d.slice(7)}` : d.length > 6 ? `${d.slice(2, 6)}-${d.slice(6)}` : d.slice(2)}` }

const NOVO = { nome: '', whatsapp: '', cidade: '', consumo: '', telhado: '', kit_id: null, forma: 'avista', desconto: '', conta: null, conta_nova: false, cliente_id: null, oportunidade_id: null, orcamento_id: null }
let pessoa = null, opcoes = { telhados: [], formas: {} }, d = { ...NOVO }, arquivo = null   // o arquivo da conta fica só na memória
let kits = null, preco = null, pronto = null, pedido = null, repetidos = null, meus = null, pdf = null, erro = '', ocupado = '', pedidoPreco = 0

// ------------------------------------------------------------------ ERP e rascunho
async function api(rota, corpo) {
  let r
  try { r = await fetch(`/api/${rota}`, corpo === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-app': '1' }, body: JSON.stringify(corpo) }) }
  catch { throw new Error('Sem conexão. O que você preencheu está guardado neste celular.') }
  if (r.headers.get('content-type')?.includes('pdf')) return { blob: await r.blob(), nome: nomeDoArquivo(r.headers.get('content-disposition')) }
  const v = await r.json().catch(() => ({}))
  if (r.ok) return v
  const e = Object.assign(new Error(v.erro || 'Não deu certo. Tente de novo.'), { status: r.status, dados: v })
  if (r.status === 401 && rota !== 'entrar') { pessoa = null; erro = 'Seu acesso venceu. Entre de novo: o orçamento continua de onde parou.'; desenhar() }
  throw e
}
function nomeDoArquivo(cab) {
  const m = /filename\*=UTF-8''([^;]+)/i.exec(cab || '') || /filename="?([^";]+)/i.exec(cab || '')
  try { return m ? decodeURIComponent(m[1]) : 'Proposta Lumeris.pdf' } catch { return 'Proposta Lumeris.pdf' }
}
const chaveRascunho = () => `rascunho:${pessoa?.usuario || ''}`
function guardar() { if (!pessoa) return; try { temAlgo() ? localStorage.setItem(chaveRascunho(), JSON.stringify(d)) : localStorage.removeItem(chaveRascunho()) } catch { /* celular sem espaço: segue sem rascunho */ } }
const temAlgo = () => !!(d.nome || d.whatsapp || d.consumo)
function abrirRascunho() { try { d = { ...NOVO, ...JSON.parse(localStorage.getItem(chaveRascunho()) || '{}') } } catch { d = { ...NOVO } } }
function limpar() { d = { ...NOVO }; arquivo = kits = preco = pronto = pedido = repetidos = null; soltarPdf(); guardar() }
function soltarPdf() { if (pdf?.url) URL.revokeObjectURL(pdf.url); pdf = null }

// ------------------------------------------------------------------ telas
const tela = () => location.hash.replace(/^#\/?/, '') || 'inicio'
const ir = (t) => { erro = ''; if (tela() === t) desenhar(); else location.hash = `/${t}` }
const PASSOS = ['cliente', 'consumo', 'preco']
const topo = (titulo, volta) => `<header class="topo">${volta ? `<button class="volta" data-ir="${volta}" aria-label="Voltar"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>` : ''}<h1>${titulo}</h1></header>`
const passos = (i) => `<ol class="passos">${['Cliente', 'Consumo', 'Preço'].map((n, k) => `<li class="${k < i ? 'feito' : k === i ? 'atual' : ''}"${k === i ? ' aria-current="step"' : ''}>${n}</li>`).join('')}</ol>`
const falha = () => (erro ? `<p class="erro" role="alert">${esc(erro)}</p>` : '')
const botao = (acao, texto, classe = 'pri', extra = '') => `<button class="b ${classe}" data-acao="${acao}" ${ocupado ? 'disabled' : ''} ${extra}>${ocupado === acao ? 'Aguarde…' : texto}</button>`
const campo = (k, rotulo, atr = '', dica = '') => `<label class="campo"><span>${rotulo}</span><input data-campo="${k}" value="${esc(k === 'whatsapp' ? foneBR(d[k]) : d[k])}" autocomplete="off" ${atr}>${dica ? `<small>${dica}</small>` : ''}</label>`

const TELAS = {
  entrar: () => `<main class="login"><img src="/logo.png" alt="Lumeris Engenharia" width="260"><form data-form="entrar"><h1>Entrar</h1><p class="fraco">Use o mesmo usuário e senha do ERP.</p>${falha()}
    <label class="campo"><span>Usuário</span><input name="usuario" autocomplete="username" autocapitalize="none" required></label>
    <label class="campo"><span>Senha</span><input name="senha" type="password" autocomplete="current-password" required></label>
    <button class="b pri" ${ocupado ? 'disabled' : ''}>${ocupado ? 'Aguarde…' : 'Entrar'}</button></form></main>`,

  inicio: () => `<header class="marca"><img src="/logo.png" alt="Lumeris Engenharia" width="150"><button class="sair" data-acao="sair">Sair</button></header><main>
    <h1 class="ola">Olá, ${esc((pessoa.nome || '').split(' ')[0])}</h1>${falha()}
    ${temAlgo() && !d.orcamento_id ? `<section class="continuar"><div><b>${esc(d.nome || 'Orçamento começado')}</b><span class="fraco">Rascunho guardado neste celular</span></div><button class="b sec" data-ir="cliente">Continuar</button></section>` : ''}
    <button class="b pri grande" data-acao="novo">Novo orçamento</button>
    <h2>Seus orçamentos em aberto</h2>${meus === null ? '<p class="fraco">Buscando no ERP…</p>' : !meus.length ? '<p class="fraco">Os orçamentos que você fizer aparecem aqui.</p>'
      : `<ul class="lista">${meus.map((o) => `<li><button data-acao="abrir" data-id="${o.id}"><span><b>${esc(o.cliente)}</b><small>${esc([o.numero, o.cidade].filter(Boolean).join(' · '))}</small></span><span class="valor">${o.valor ? brl(o.valor) : ''}</span></button></li>`).join('')}</ul>`}</main>`,

  cliente: () => `${topo('Novo orçamento', 'inicio')}${passos(0)}<main>${falha()}
    <label class="foto ${ocupado === 'conta' ? 'lendo' : ''}"><input type="file" accept="image/*,application/pdf" data-arquivo ${ocupado ? 'disabled' : ''}>
      <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="13" r="3.6" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>
      <span><b>${d.conta ? 'Conta de energia lida' : 'Foto ou PDF da conta de energia'}</b><small id="andamento">${ocupado === 'conta' ? 'Lendo a conta…' : d.conta ? 'Confira os dados. Toque para trocar a conta.' : 'Preenche nome, cidade e consumo. É opcional.'}</small></span></label>
    ${campo('nome', 'Nome do cliente', 'autocapitalize="words" maxlength="200"')}
    ${campo('whatsapp', 'WhatsApp', 'type="tel" inputmode="tel" placeholder="(15) 90000-0000"')}
    ${campo('cidade', 'Cidade da instalação', 'list="cidades" maxlength="80"')}<datalist id="cidades">${CIDADES_OPCOES}</datalist>
    ${repetidos ? achados() : ''}</main><footer>${repetidos ? '' : botao('conferirCliente', 'Continuar')}</footer>`,

  consumo: () => `${topo(esc(d.nome || 'Novo orçamento'), 'cliente')}${passos(1)}<main>${falha()}
    ${campo('consumo', 'Consumo médio por mês (kWh)', 'inputmode="numeric"', d.conta ? 'Média dos meses lidos na conta. Confira.' : 'Está na conta de energia, no histórico de consumo.')}
    <fieldset><legend>Tipo de telhado</legend><div class="opcoes">${opcoes.telhados.map((t) => `<button type="button" class="op" data-telhado="${t}" aria-pressed="${d.telhado === t}">${t}</button>`).join('')}</div></fieldset>
    ${kits ? sistema() : ''}</main><footer>${!kits ? botao('verKits', 'Ver o sistema indicado') : kits.acima_do_maior && !d.kit_id ? botao('pedir', 'Enviar ao gestor') : botao('verPreco', 'Ver o preço')}</footer>`,

  preco: () => `${topo(esc(d.nome || 'Novo orçamento'), 'consumo')}${passos(2)}<main>${falha()}
    <section class="precao" aria-live="polite">${preco ? `<span>Preço do sistema instalado</span><strong>${brl(preco.preco)}</strong>${preco.desconto ? `<small>Tabela ${brl(preco.preco_tabela)}, desconto de ${nBR(preco.desconto, 2)}%</small>` : ''}${preco.preco_cartao ? `<small>No cartão, com a taxa: ${brl(preco.preco_cartao)}</small>` : ''}` : `<span>Preço do sistema instalado</span><strong>${erro ? '–' : 'Calculando…'}</strong>`}</section>
    ${preco?.abaixo_do_minimo ? '<p class="aviso">Abaixo do valor mínimo. Você pode continuar; o gestor recebe um aviso no ERP.</p>' : ''}
    ${preco && preco.telhado_do_kit !== preco.telhado ? `<p class="aviso">Não há kit deste tamanho para telhado ${esc(preco.telhado)}. O preço é o do kit para ${esc(preco.telhado_do_kit)}, e o gestor recebe um aviso para conferir.</p>` : ''}
    <fieldset><legend>Desconto</legend><div class="opcoes">${[0, 1, 2, 3].map((p) => `<button type="button" class="op" data-desconto="${p}" aria-pressed="${numero(d.desconto) === p}">${p ? `${p}%` : 'Sem'}</button>`).join('')}
      <label class="outro"><input data-campo="desconto" inputmode="decimal" value="${esc(d.desconto)}" aria-label="Outro desconto, em porcentagem"><span>%</span></label></div></fieldset>
    <fieldset><legend>Forma de pagamento</legend><div class="opcoes uma">${Object.entries(opcoes.formas).map(([k, n]) => `<button type="button" class="op" data-forma="${k}" aria-pressed="${d.forma === k}">${n}</button>`).join('')}</div></fieldset>
    ${preco ? `<dl class="resumo"><div><dt>Sistema</dt><dd>${preco.kit.modulos} módulos, ${nBR(preco.kit.kwp, 2)} kWp</dd></div><div><dt>Geração média</dt><dd>${nBR(preco.kit.geracao_mes)} kWh por mês</dd></div><div><dt>Economia estimada</dt><dd>${brl(preco.economia_mes)} por mês</dd></div><div><dt>Validade</dt><dd>${preco.validade_dias} dias</dd></div></dl>` : ''}
    </main><footer>${botao('gerar', d.orcamento_id ? 'Atualizar orçamento' : 'Gerar orçamento', 'pri', preco && !ocupado ? '' : 'disabled')}</footer>`,

  pronto: () => (pronto ? `${topo(pronto.preco ? 'Orçamento pronto' : 'Orçamento', 'inicio')}<main>${falha()}
    <section class="precao"><span>${esc(pronto.cliente)}</span>${pronto.preco || pronto.valor ? `<strong>${brl(pronto.preco ? pronto.preco.preco : pronto.valor)}</strong>` : ''}<small>${esc(pronto.numero)}</small></section>
    ${pronto.preco ? `<ul class="feitos"><li>${d.orcamento_id && pronto.atualizado ? 'Orçamento atualizado no CRM.' : 'Oportunidade e orçamento gravados no CRM.'}</li>${pronto.retorno ? `<li>Tarefa de retorno marcada para ${dataBR(pronto.retorno)}.</li>` : ''}${pronto.gestor_avisado ? '<li>O gestor recebeu um aviso para conferir.</li>' : ''}</ul>` : ''}
    ${(pronto.avisos || []).map((a) => `<p class="aviso">${esc(a)}</p>`).join('')}
    ${pdf ? '' : `<p class="fraco">${erro ? '' : 'Gerando o PDF…'}</p>`}
    <div class="acoes">${botao('compartilhar', 'Enviar pelo WhatsApp', 'pri', pdf ? '' : 'disabled')}${pdf ? `<a class="b sec" href="${pdf.url}" download="${esc(pdf.nome)}">Baixar o PDF</a>` : erro ? botao('pdf', 'Tentar o PDF de novo', 'sec') : ''}
    ${pronto.preco ? botao('mudarPreco', 'Mudar o preço', 'sec') : ''}</div><p class="fraco">Você escolhe o contato no WhatsApp. Nada é enviado sozinho.</p></main>` : TELAS.inicio()),

  pedido: () => (pedido ? `${topo('Pedido enviado', 'inicio')}<main><section class="precao"><span>${esc(pedido.cliente)}</span><small>${esc(pedido.numero)}</small></section>
    <p>O gestor recebeu o pedido no ERP e vai montar este orçamento. A oportunidade já está no seu nome no CRM.</p>${pedido.avisos.map((a) => `<p class="aviso">${esc(a)}</p>`).join('')}</main><footer>${botao('fim', 'Voltar ao início')}</footer>` : TELAS.inicio()),
}
const CIDADES_OPCOES = CIDADES.map((c) => `<option value="${esc(c)}">`).join('')
function achados() {
  return `<section class="achados"><h2>Este cliente já existe</h2>
    ${repetidos.oportunidades.map((o) => `<button class="op larga" data-usar-op="${o.id}" data-nome="${esc(o.cliente)}"><b>Continuar em ${esc(o.numero || 'oportunidade aberta')}</b><small>${esc(o.cliente)}${o.cidade ? `, ${esc(o.cidade)}` : ''}</small></button>`).join('')}
    ${repetidos.cadastros.map((c) => `<button class="op larga" data-usar-cliente="${c.id}" data-nome="${esc(c.nome)}"><b>Novo orçamento para este cadastro</b><small>${esc(c.nome)}${c.cidade ? `, ${esc(c.cidade)}` : ''}</small></button>`).join('')}
    <button class="op larga" data-acao="outraPessoa"><b>É outra pessoa</b><small>Cria um cadastro novo</small></button></section>`
}
function sistema() {
  if (kits.acima_do_maior && !d.kit_id) return `<p class="aviso">Este consumo pede um sistema maior que ${nBR(kits.maior_kwp, 2)} kWp, o maior kit cadastrado. O gestor monta o orçamento a partir do seu pedido.</p>`
  const i = kits.kits.findIndex((k) => k.id === kits.sugerido), perto = kits.kits.filter((_, k) => Math.abs(k - i) <= 1)
  return `<fieldset><legend>Sistema</legend><div class="opcoes uma">${perto.map((k) => `<button type="button" class="op larga" data-kit="${k.id}" aria-pressed="${d.kit_id === k.id}"><b>${k.modulos} módulos, ${nBR(k.kwp, 2)} kWp</b><small>Gera ${nBR(k.geracao_mes)} kWh por mês${k.id === kits.sugerido ? '. Indicado para este consumo' : ''}</small></button>`).join('')}</div></fieldset>`
}

let telaAntes = ''
function desenhar() {
  const t = pessoa ? (TELAS[tela()] ? tela() : 'inicio') : 'entrar'
  const foco = document.activeElement?.dataset?.campo, pos = foco ? document.activeElement.selectionStart : null, rolar = t === telaAntes ? scrollY : 0
  raiz.innerHTML = TELAS[t]()
  raiz.dataset.tela = t
  if (foco && t === telaAntes) { const c = raiz.querySelector(`[data-campo="${foco}"]`); c?.focus({ preventScroll: true }); try { c?.setSelectionRange(pos, pos) } catch { /* campo sem seleção */ } }
  scrollTo(0, rolar); telaAntes = t
}
async function fazer(nome, fn) {
  if (ocupado) return
  ocupado = nome; erro = ''; desenhar()
  try { await fn() } catch (e) { if (e.status !== 401 || nome === 'entrar') erro = e.message } finally { ocupado = ''; guardar(); desenhar() }
  if (erro) raiz.querySelector('.erro')?.scrollIntoView({ block: 'center' })
}

// ------------------------------------------------------------------ ações
async function abrirSessao() { const x = await api('eu'); pessoa = x.pessoa; opcoes = x; abrirRascunho() }
async function carregarMeus() { try { meus = await api('orcamentos') } catch (e) { meus = meus || []; if (e.status !== 401) erro = e.message } if (tela() === 'inicio') desenhar() }
async function calcular() {
  const n = ++pedidoPreco
  preco = null; desenhar()
  try { const p = await api('preco', { ...d, consumo: numero(d.consumo), desconto: numero(d.desconto), conta: null }); if (n === pedidoPreco) { preco = p; erro = '' } }
  catch (e) { if (n === pedidoPreco && e.status !== 401) erro = e.message }
  if (n === pedidoPreco && tela() === 'preco') desenhar()
}
async function buscarPdf(id) {
  soltarPdf()
  try { const x = await api(`oportunidades/${id}/pdf`); pdf = { ...x, url: URL.createObjectURL(x.blob) }; erro = '' } catch (e) { if (e.status !== 401) erro = e.message }
  if (tela() === 'pronto') desenhar()
}
const envio = () => ({ ...d, whatsapp: digitos(d.whatsapp), consumo: numero(d.consumo), desconto: numero(d.desconto), arquivo })
const guardarOp = (e) => { if (e.dados?.oportunidade_id) d.oportunidade_id = e.dados.oportunidade_id; throw e }

const ACOES = {
  novo() { limpar(); ir('cliente') },
  fim() { limpar(); ir('inicio') },
  async sair() { if (!confirm('Sair do app neste celular? O rascunho deste celular será apagado.')) return; limpar(); await api('sair', {}).catch(() => {}); pessoa = meus = null; ir('inicio') },
  conferirCliente: () => fazer('conferirCliente', async () => {
    if (!d.cidade.trim()) throw new Error('Informe a cidade da instalação.')
    if (d.oportunidade_id || d.cliente_id) return ir('consumo')
    const r = await api('repetidos', { nome: d.nome, whatsapp: digitos(d.whatsapp) })
    if (r.oportunidades.length || r.cadastros.length) repetidos = r; else ir('consumo')
  }),
  outraPessoa() { repetidos = null; ir('consumo') },
  verKits: () => fazer('verKits', async () => {
    kits = await api('kits', { consumo: numero(d.consumo), telhado: d.telhado })
    d.kit_id = kits.kits.some((k) => k.id === d.kit_id) && !kits.acima_do_maior ? d.kit_id : kits.sugerido
  }),
  verPreco() { preco = null; ir('preco') },
  pedir: () => fazer('pedir', async () => { pedido = await api('pedidos', envio()).catch(guardarOp); const p = pedido; limpar(); pedido = p; ir('pedido') }),
  gerar: () => fazer('gerar', async () => {
    const antes = d.orcamento_id
    try { pronto = await api('orcamentos', { ...envio(), preco_visto: preco.preco }) } catch (e) { if (e.dados?.preco) preco = e.dados.preco; guardarOp(e) }
    pronto.atualizado = !!antes
    Object.assign(d, { oportunidade_id: pronto.oportunidade_id, orcamento_id: pronto.orcamento_id, conta_nova: false }); arquivo = null; meus = null
    soltarPdf(); ir('pronto'); buscarPdf(pronto.oportunidade_id)
  }),
  pdf() { erro = ''; soltarPdf(); desenhar(); buscarPdf(pronto.oportunidade_id) },
  mudarPreco() { ir('preco') },
  abrir(b) { const o = meus.find((x) => String(x.id) === b.dataset.id); pronto = { oportunidade_id: o.id, cliente: o.cliente, numero: o.numero, valor: o.valor }; soltarPdf(); ir('pronto'); buscarPdf(o.id) },
  async compartilhar() {
    const f = new File([pdf.blob], pdf.nome, { type: 'application/pdf' })
    if (navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f], title: pdf.nome }) } catch (e) { if (e.name !== 'AbortError') { erro = 'O celular não abriu o compartilhamento. Baixe o PDF e envie pelo WhatsApp.'; desenhar() } } }
    else { erro = 'Este aparelho não compartilha arquivos por aqui. Baixe o PDF e envie pelo WhatsApp.'; desenhar() }
  },
}
raiz.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return
  const x = b.dataset
  if (x.ir) return ir(x.ir)
  if (x.acao) return ACOES[x.acao](b)
  if (x.telhado) { if (d.telhado !== x.telhado) { d.telhado = x.telhado; kits = null; d.kit_id = null } guardar(); return desenhar() }
  if (x.kit) { d.kit_id = Number(x.kit); guardar(); return desenhar() }
  if (x.forma) { d.forma = x.forma; guardar(); return calcular() }
  if (x.desconto !== undefined) { d.desconto = x.desconto === '0' ? '' : x.desconto; guardar(); return calcular() }
  if (x.usarOp) { d.oportunidade_id = Number(x.usarOp); d.nome = x.nome; repetidos = null; guardar(); return ir('consumo') }
  if (x.usarCliente) { d.cliente_id = Number(x.usarCliente); d.nome = x.nome; repetidos = null; guardar(); return ir('consumo') }
})
let espera = 0
raiz.addEventListener('input', (e) => {
  const k = e.target.dataset.campo; if (!k) return
  if (k === 'whatsapp' && e.inputType !== 'deleteContentBackward') e.target.value = foneBR(e.target.value)
  d[k] = e.target.value
  if (k === 'nome' || k === 'whatsapp') { d.oportunidade_id = d.cliente_id = d.orcamento_id = null; if (repetidos) { repetidos = null; desenhar() } }
  if (k === 'consumo' && kits) { kits = null; d.kit_id = null; desenhar() }
  if (k === 'desconto') { clearTimeout(espera); pedidoPreco++; espera = setTimeout(calcular, 500) }
  guardar()
})
raiz.addEventListener('change', (e) => {
  if (e.target.dataset.arquivo === undefined || !e.target.files[0]) return
  const f = e.target.files[0]
  fazer('conta', async () => {
    const { lerConta, mediaConsumo, paraAnexo } = await import('./conta.js')
    arquivo = await paraAnexo(f).catch((x) => { throw new Error(/grande/.test(x.message) ? x.message : 'Não consegui abrir este arquivo. Use foto (JPG ou PNG) ou PDF.') })
    let c = null
    try { c = await lerConta(f, (t) => { const s = document.getElementById('andamento'); if (s) s.textContent = t }) } catch { /* não leu: a pessoa preenche */ }
    const media = c && mediaConsumo(c.consumo)
    if (!c || (!c.titular && !media && !c.uc)) { d.conta = null; d.conta_nova = false; throw new Error('Não consegui ler esta conta. Ela vai anexada; preencha os dados abaixo.') }
    Object.assign(d, { conta: c, conta_nova: true, nome: d.nome || c.titular, cidade: d.cidade || c.municipio, consumo: media ? String(media) : d.consumo })
    if (media) { kits = null; d.kit_id = null }
  })
})
raiz.addEventListener('submit', (e) => {
  e.preventDefault()
  const f = new FormData(e.target)
  fazer('entrar', async () => { await api('entrar', { usuario: f.get('usuario'), senha: f.get('senha') }); await abrirSessao(); meus = null; if (tela() === 'inicio') carregarMeus(); else aoTrocar() })
})
function aoTrocar() {
  if (!pessoa) return desenhar()
  const t = tela()
  if (t === 'inicio' && d.orcamento_id) limpar()          // orçamento terminado: o próximo começa limpo
  if (t === 'consumo' && d.kit_id && !kits) ACOES.verKits()
  if (t === 'preco') { if (!d.kit_id) return ir('consumo'); return calcular() }
  if (t === 'inicio') carregarMeus()
  desenhar()
}
addEventListener('hashchange', aoTrocar)
if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/sw.js').catch(() => {})
abrirSessao().catch((e) => { if (e.status !== 401) erro = e.message; else erro = '' }).finally(aoTrocar)
