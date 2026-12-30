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

const NOVO = { nome: '', whatsapp: '', cidade: '', consumo: '', telhado: '', kit_id: null, forma: 'avista', partes: [], parcelas: null, desconto: '', valor: '', valor_kit: null, conta: null, conta_nova: false, cliente_id: null, oportunidade_id: null, orcamento_id: null }
// segunda garantia do https, caso o servidor web não avise por onde a pessoa chegou
if (location.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(location.hostname)) location.replace(`https://${location.host}/`)
let pessoa = null, opcoes = { telhados: [], formas: {}, partes: {} }, d = { ...NOVO }, arquivo = null   // o arquivo da conta fica só na memória
let acessos = { vendas: true, entrega: false }, area = sessionStorage.getItem('area') || ''
let kits = null, preco = null, pronto = null, pedido = null, repetidos = null, rotina = null, ficha = null, form = {}, recado = '', calculando = false, fundo = history.state?.n || 0, instalar = null, busca = '', todosParados = false, pdf = null, erro = '', ocupado = '', pedidoPreco = 0

// ------------------------------------------------------------------ ERP e rascunho
async function api(rota, corpo) {
  let r
  try { r = await fetch(`/api/${rota}`, corpo === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-app': '1' }, body: JSON.stringify(corpo) }) }
  catch { throw new Error('Sem conexão. O que você preencheu está guardado neste celular.') }
  if (r.ok && /pdf|presentationml/.test(r.headers.get('content-type') || '')) return { blob: await r.blob(), nome: nomeDoArquivo(r.headers.get('content-disposition')) }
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

// ------------------------------------------------------------------ entrega técnica
const ENTREGA_NOVA = { projeto_tab: '', projeto_id: '', projeto_codigo: '', concluida: '', cliente: '', proposta: '', cidade: 'Sorocaba', data: new Date().toISOString().slice(0, 10), placas: '', potencia_placa: '', inversor_tipo: '', app: '', usuario: '', acesso: '', senha: '', coberturas: '', plano1: '', plano2: '', plano3: '', conclusao: '', recomendacoes: '', responsavel: '' }
let entrega = { ...ENTREGA_NOVA }, fotosEntrega = {}, docEntrega = null, projetosEntrega = null, buscaProjeto = ''
const chaveEntrega = () => `entrega:${pessoa?.usuario || ''}`
function guardarEntrega() { if (!pessoa) return; try { localStorage.setItem(chaveEntrega(), JSON.stringify(entrega)) } catch { /* sem espaço */ } }
function bancoFotos() {
  return new Promise((ok, falha) => {
    const pedido = indexedDB.open('lumeris-entrega', 1)
    pedido.onupgradeneeded = () => pedido.result.createObjectStore('fotos')
    pedido.onsuccess = () => ok(pedido.result); pedido.onerror = () => falha(pedido.error)
  })
}
async function guardarFotoEntrega(slot, valor) {
  try {
    const db = await bancoFotos(), tx = db.transaction('fotos', 'readwrite'), loja = tx.objectStore('fotos')
    if (valor) loja.put(valor, `${pessoa.usuario}:${slot}`); else loja.delete(`${pessoa.usuario}:${slot}`)
  } catch { /* foto fica só nesta sessão */ }
}
async function abrirEntrega() {
  try { entrega = { ...ENTREGA_NOVA, ...JSON.parse(localStorage.getItem(chaveEntrega()) || '{}') } } catch { entrega = { ...ENTREGA_NOVA } }
  fotosEntrega = {}
  try {
    const db = await bancoFotos(), loja = db.transaction('fotos').objectStore('fotos')
    await Promise.all(SLOTS_ENTREGA.map((slot) => new Promise((ok) => {
      const q = loja.get(`${pessoa.usuario}:${slot}`); q.onsuccess = () => { if (q.result) fotosEntrega[slot] = q.result; ok() }; q.onerror = ok
    })))
  } catch { /* sem rascunho de fotos */ }
  if (tela() === 'entrega') desenhar()
}
async function fotoParaJpeg(arquivoFoto) {
  const url = URL.createObjectURL(arquivoFoto)
  try {
    const img = await new Promise((ok, falha) => { const i = new Image(); i.onload = () => ok(i); i.onerror = falha; i.src = url })
    const escala = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight))
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * escala); c.height = Math.round(img.naturalHeight * escala)
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
    return c.toDataURL('image/jpeg', 0.82)
  } finally { URL.revokeObjectURL(url) }
}
const FOTOS_ENTREGA = [['capa', 'Foto da capa (painéis)'], ['quadro1', 'Quadro elétrico 1'], ['quadro2', 'Quadro elétrico 2'], ['inversor', 'Inversor'], ['paineis1', 'Painéis 1'], ['paineis2', 'Painéis 2'], ['monitoramento', 'Print do aplicativo'], ['identificacao1', 'Identificação da geração 1'], ['identificacao2', 'Identificação da geração 2'], ['fatura', 'Imagem da fatura'], ['diagrama', 'Diagrama da fatura'], ['seguro', 'Foto do seguro (módulo danificado)'], ['encerramento', 'Foto de encerramento']]
const SLOTS_ENTREGA = [...FOTOS_ENTREGA.map(([slot]) => slot), 'assinatura']
const campoEntrega = (k, rotulo, atr = '') => `<label class="campo"><span>${rotulo}</span><input data-entrega-campo="${k}" value="${esc(entrega[k])}" autocomplete="off" ${atr}></label>`
const areaEntrega = (k, rotulo, linhas = 3) => `<label class="campo"><span>${rotulo}</span><textarea data-entrega-campo="${k}" rows="${linhas}" maxlength="1500">${esc(entrega[k])}</textarea></label>`
const fotoEntrega = ([slot, rotulo]) => `<label class="foto foto-entrega">${fotosEntrega[slot] ? `<img src="${fotosEntrega[slot]}" alt="">` : ''}<input type="file" accept="image/*" data-foto-entrega="${slot}" ${ocupado ? 'disabled' : ''}><span><b>${rotulo}</b><small>${fotosEntrega[slot] ? 'Foto guardada neste celular. Toque para trocar.' : 'Toque para tirar ou escolher a foto.'}</small></span></label>`

async function carregarProjetosEntrega() {
  if (!acessos.entrega) return
  try { projetosEntrega = await api('entrega/projetos') } catch (e) { if (e.status !== 401) erro = e.message }
  if (tela() === 'entrega' || (tela() === 'inicio' && !acessos.vendas)) desenhar()
}
const estadoProjeto = (p) => (p.entrega === 'gerada' ? 'Entrega já feita no ERP' : p.entrega === 'baixa' ? 'Já entregue (baixa manual)' : p.entrega ? 'Em preenchimento no ERP' : 'Entrega pendente')
function listaProjetosEntrega() {
  if (!projetosEntrega) return '<p class="fraco">Buscando os projetos no ERP…</p>'
  const q = semAcento(buscaProjeto).split(/\s+/).filter(Boolean)
  const achados = projetosEntrega.filter((p) => q.every((x) => semAcento(`${p.codigo} ${p.cliente} ${p.tipo}`).includes(x)))
    .sort((a, b) => (!!a.entrega - !!b.entrega) || String(b.codigo).localeCompare(String(a.codigo)))
  if (!achados.length) return '<p class="fraco">Nenhum projeto encontrado com essa busca.</p>'
  return `<div class="opcoes uma">${achados.slice(0, 30).map((p) => `<button type="button" class="op larga" data-projeto="${p.tab}:${p.id}" aria-pressed="${entrega.projeto_tab === p.tab && Number(entrega.projeto_id) === Number(p.id)}"><b>${esc(p.codigo || 'Sem código')} · ${esc(p.cliente)}</b><small>${esc(p.tipo)} · ${estadoProjeto(p)}</small></button>`).join('')}</div>${achados.length > 30 ? '<p class="fraco">Mostrando 30. Busque pelo código ou pelo nome do cliente.</p>' : ''}`
}
const assinaturaEntrega = () => `<div class="assinatura"><span><b>Assinatura do cliente</b><small>${fotosEntrega.assinatura ? 'Assinatura guardada. Assine de novo para trocar, ou limpe.' : 'O cliente assina com o dedo no quadro abaixo.'}</small></span>
  <canvas id="quadro-assinatura" width="900" height="300" aria-label="Quadro para o cliente assinar com o dedo"></canvas>
  <button type="button" class="b sec" data-acao="limparAssinatura" ${fotosEntrega.assinatura ? '' : 'disabled'}>Limpar assinatura</button></div>`
function prepararAssinatura() {
  const c = document.getElementById('quadro-assinatura'); if (!c) return
  const ctx = c.getContext('2d')
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height)
  ctx.strokeStyle = '#c9c6bb'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(40, 240); ctx.lineTo(860, 240); ctx.stroke()
  if (fotosEntrega.assinatura) { const i = new Image(); i.onload = () => ctx.drawImage(i, 0, 0, c.width, c.height); i.src = fotosEntrega.assinatura }
  let desenhando = false, ultimo = null, mexeu = false
  const ponto = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height] }
  c.addEventListener('pointerdown', (e) => { e.preventDefault(); c.setPointerCapture(e.pointerId); desenhando = true; mexeu = false; ultimo = ponto(e) })
  c.addEventListener('pointermove', (e) => {
    if (!desenhando) return; e.preventDefault(); const [x, y] = ponto(e)
    ctx.strokeStyle = '#111'; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'
    ctx.beginPath(); ctx.moveTo(ultimo[0], ultimo[1]); ctx.lineTo(x, y); ctx.stroke(); ultimo = [x, y]; mexeu = true
  })
  const fim = () => { if (!desenhando) return; desenhando = false; if (mexeu) { fotosEntrega.assinatura = c.toDataURL('image/jpeg', 0.92); guardarFotoEntrega('assinatura', fotosEntrega.assinatura); desenhar() } }
  c.addEventListener('pointerup', fim); c.addEventListener('pointercancel', fim)
}
function telaEntrega() {
  const voltarPara = acessos.vendas ? 'inicio' : ''
  return `${topo('Entrega técnica', voltarPara)}<main>${falha()}
    <p class="fraco">Escolha o projeto do ERP, preencha as informações e as fotos, peça a assinatura do cliente e conclua: a entrega aparece como feita na tela de entrega técnica do ERP. O rascunho fica guardado neste celular.</p>
    ${entrega.concluida ? `<p class="aviso">${esc(entrega.concluida)}</p>` : ''}
    <section><h2>1. Projeto do ERP</h2>
      ${entrega.projeto_id ? `<p class="aviso">Projeto escolhido: <b>${esc(entrega.projeto_codigo)}</b> · ${esc(entrega.cliente)}</p>` : '<p class="fraco">Sem escolher o projeto, a entrega não aparece como feita no ERP.</p>'}
      <label class="campo"><span>Buscar projeto (código ou cliente)</span><input type="search" data-busca-projeto value="${esc(buscaProjeto)}" autocomplete="off" placeholder="Ex.: LE 1302 ou nome do cliente"></label>
      <div id="projetos-entrega">${listaProjetosEntrega()}</div></section>
    <section><h2>2. Cliente e proposta</h2>
      ${campoEntrega('cliente', 'Nome do cliente', 'autocapitalize="words" maxlength="120"')}
      ${campoEntrega('proposta', 'Proposta (ex.: LE 1302-08-26)', 'maxlength="40"')}
      ${campoEntrega('cidade', 'Cidade', 'maxlength="80"')}
      ${campoEntrega('data', 'Data da entrega', 'type="date"')}
      ${fotoEntrega(FOTOS_ENTREGA[0])}</section>
    <section><h2>3. Quadro elétrico e inversor</h2>
      ${fotoEntrega(FOTOS_ENTREGA[1])}${fotoEntrega(FOTOS_ENTREGA[2])}
      ${campoEntrega('inversor_tipo', 'Inversor ou microinversores (modelo)', 'maxlength="80"')}
      ${fotoEntrega(FOTOS_ENTREGA[3])}</section>
    <section><h2>4. Painéis fotovoltaicos</h2>
      ${campoEntrega('placas', 'Quantidade de placas', 'inputmode="numeric"')}
      ${campoEntrega('potencia_placa', 'Potência de cada placa (W)', 'inputmode="numeric"')}
      ${entrega.placas && entrega.potencia_placa ? `<p class="aviso">Potência total: ${(numero(entrega.placas) * numero(entrega.potencia_placa) / 1000).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} kWp</p>` : ''}
      ${fotoEntrega(FOTOS_ENTREGA[4])}${fotoEntrega(FOTOS_ENTREGA[5])}</section>
    <section><h2>5. Monitoramento</h2>
      ${fotoEntrega(FOTOS_ENTREGA[6])}
      ${campoEntrega('app', 'Nome do aplicativo', 'maxlength="60"')}
      ${campoEntrega('usuario', 'Usuário', 'maxlength="120"')}
      ${campoEntrega('acesso', 'Acesso (e-mail ou login)', 'maxlength="120"')}
      ${campoEntrega('senha', 'Senha do aplicativo', 'maxlength="80"')}</section>
    <section><h2>6. Identificação e fatura</h2>
      ${fotoEntrega(FOTOS_ENTREGA[7])}${fotoEntrega(FOTOS_ENTREGA[8])}
      ${fotoEntrega(FOTOS_ENTREGA[9])}${fotoEntrega(FOTOS_ENTREGA[10])}</section>
    <section><h2>7. Seguro do equipamento</h2>
      ${fotoEntrega(FOTOS_ENTREGA[11])}
      ${areaEntrega('coberturas', 'Coberturas (deixe vazio para o texto padrão)')}
      ${campoEntrega('plano1', 'Plano de 1 ano (R$)', 'inputmode="decimal"')}
      ${campoEntrega('plano2', 'Plano de 2 anos (R$)', 'inputmode="decimal"')}
      ${campoEntrega('plano3', 'Plano de 3 anos (R$)', 'inputmode="decimal"')}</section>
    <section><h2>8. Conclusão e assinatura</h2>
      ${areaEntrega('conclusao', 'Conclusão (deixe vazio para o texto padrão)')}
      ${areaEntrega('recomendacoes', 'Recomendações, uma por linha (vazio = padrão)', 4)}
      ${campoEntrega('responsavel', 'Responsável pela entrega', 'maxlength="120"')}
      ${assinaturaEntrega()}${fotoEntrega(FOTOS_ENTREGA[12])}</section>
    ${docEntrega ? `<section class="acoes"><p class="aviso">Documento pronto: ${esc(docEntrega.nome)}</p>
      <button class="b pri" data-acao="compartilharEntrega">Enviar o documento</button>
      <a class="b sec" href="${docEntrega.url}" download="${esc(docEntrega.nome)}">Baixar o documento</a></section>` : ''}
    <button class="link" data-acao="limparEntrega">Começar outra entrega (apaga este rascunho)</button>
    </main><footer>${botao('concluirEntrega', 'Concluir entrega no ERP')}<div class="dupla">${botao('gerarEntregaPdf', 'Gerar PDF', 'sec')}${botao('gerarEntregaPptx', 'Gerar PowerPoint', 'sec')}</div></footer>`
}

// ------------------------------------------------------------------ telas
const partes = () => location.hash.replace(/^#\/?/, '').split('/'), tela = () => partes()[0] || 'inicio', idFicha = () => Number(partes()[1]) || 0, aberto = () => (tela() === 'ficha' && PAINEIS[partes()[2]] ? partes()[2] : '')
const ir = (t) => { erro = ''; if (location.hash === `#/${t}`) desenhar(); else location.hash = `/${t}` }
const PASSOS = ['cliente', 'consumo', 'preco']
const topo = (titulo, volta, fixa = false) => `<header class="topo">${volta ? `<button class="volta" data-volta="${volta}" ${fixa ? 'data-fixa' : ''} aria-label="Voltar"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>` : ''}<h1>${titulo}</h1></header>`
const passos = (i) => `<ol class="passos">${['Cliente', 'Consumo', 'Preço'].map((n, k) => `<li class="${k < i ? 'feito' : k === i ? 'atual' : ''}"${k === i ? ' aria-current="step"' : ''}>${n}</li>`).join('')}</ol>`
const falha = () => (erro ? `<p class="erro" role="alert">${esc(erro)}</p>` : '')
const botao = (acao, texto, classe = 'pri', extra = '') => `<button class="b ${classe}" data-acao="${acao}" ${ocupado ? 'disabled' : ''} ${extra}>${ocupado === acao ? 'Aguarde…' : texto}</button>`
const campo = (k, rotulo, atr = '', dica = '') => `<label class="campo"><span>${rotulo}</span><input data-campo="${k}" value="${esc(k === 'whatsapp' ? foneBR(d[k]) : d[k])}" autocomplete="off" ${atr}>${dica ? `<small>${dica}</small>` : ''}</label>`

const TELAS = {
  entrar: () => `<main class="login"><img src="/logo.png" alt="Lumeris Engenharia" width="260"><form data-form="entrar"><h1>Entrar</h1><p class="fraco">Use o mesmo usuário e senha do ERP.</p>${falha()}
    <label class="campo"><span>Usuário</span><input name="usuario" autocomplete="username" autocapitalize="none" required></label>
    <label class="campo"><span>Senha</span><input name="senha" type="password" autocomplete="current-password" required></label>
    <button class="b pri" ${ocupado ? 'disabled' : ''}>${ocupado ? 'Aguarde…' : 'Entrar'}</button></form></main>`,

  inicio: () => {
    if (acessos.vendas && acessos.entrega) return `<header class="marca"><img src="/logo.png" alt="Lumeris Engenharia" width="150"><button class="sair" data-acao="sair">Sair</button></header><main>
      <h1 class="ola">Olá, ${esc((pessoa.nome || '').split(' ')[0])}</h1>${falha()}
      <p class="fraco">O que você quer fazer?</p>
      <button class="b pri grande" data-area="vendas">Vendas e leads</button>
      <button class="b sec grande" data-area="entrega">Entrega técnica</button>
      ${instalar ? '<button class="b sec" data-acao="instalarApp">Instalar no celular</button>' : ''}</main>`
    if (acessos.entrega) return telaEntrega()
    return TELAS.vendas()
  },

  vendas: () => `<header class="marca"><img src="/logo.png" alt="Lumeris Engenharia" width="150"><button class="sair" data-acao="sair">Sair</button></header><main>
    <h1 class="ola">Olá, ${esc((pessoa.nome || '').split(' ')[0])}</h1>${falha()}
    ${acessos.entrega ? '<button class="b sec" data-ir="inicio">Trocar de área</button>' : ''}
    ${temAlgo() && !d.orcamento_id ? `<section class="continuar"><div><b>${esc(d.nome || 'Orçamento começado')}</b><span class="fraco">Rascunho guardado neste celular</span></div><button class="b sec" data-ir="cliente">Continuar</button></section>` : ''}
    ${CAMPO_BUSCA()}
    <button class="b pri grande sem-busca" data-acao="novo">Novo orçamento</button>${instalar ? '<button class="b sec sem-busca" data-acao="instalarApp">Instalar no celular</button>' : ''}
    <div id="achados" class="blocos" aria-live="polite">${resultado()}</div></main>`,

  entrega: () => telaEntrega(),

  clientes: () => `${topo('Seus clientes', 'vendas')}<main>${falha()}${CAMPO_BUSCA()}<div id="achados" class="blocos" aria-live="polite">${resultado()}</div></main>`,

  ficha: () => (ficha && ficha.id === idFicha() ? telaFicha() : `${topo('Cliente', 'inicio')}<main>${falha() || '<p class="fraco">Buscando no ERP…</p>'}</main>`),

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
    <section class="precao ${calculando ? 'refazendo' : ''}" aria-live="polite">${preco ? `${valorPreco(preco)}${preco.desconto ? `<small>Tabela ${brl(preco.preco_tabela)}, desconto de ${nBR(preco.desconto, 2)}%</small>` : preco.valor_editado ? `<small>Tabela ${brl(preco.preco_tabela)}</small>` : ''}${preco.preco_cartao ? `<small>No cartão, com a taxa: ${brl(preco.preco_cartao)}</small>` : ''}` : `<span>Preço do sistema instalado</span><strong>${erro ? '–' : 'Calculando…'}</strong>`}</section>
    ${preco?.taxa_exemplo ? AVISO_EXEMPLO : ''}${preco?.sem_taxa_cartao ? '<p class="aviso">A taxa do cartão não está incluída neste preço. Combine com o gestor antes de fechar.</p>' : ''}
    ${preco?.abaixo_do_minimo ? '<p class="aviso">Abaixo do valor mínimo. Você pode continuar; o gestor recebe um aviso no ERP.</p>' : ''}
    ${preco && preco.telhado_do_kit !== preco.telhado ? `<p class="aviso">Não há kit deste tamanho para telhado ${esc(preco.telhado)}. O preço é o do kit para ${esc(preco.telhado_do_kit)}, e o gestor recebe um aviso para conferir.</p>` : ''}
    ${preco ? `<label class="campo dinheiro"><span>Valor à vista</span><input data-campo="valor" inputmode="decimal" autocomplete="off" value="${esc(d.valor || reais(preco.preco))}"><small>Toque para mudar o valor.${d.valor ? ' O desconto abaixo volta ao preço de tabela.' : ''}</small></label>` : ''}
    <fieldset><legend>Desconto</legend><div class="opcoes">${[0, 1, 2, 3].map((p) => `<button type="button" class="op" data-desconto="${p}" aria-pressed="${!d.valor && numero(d.desconto) === p}">${p ? `${p}%` : 'Sem'}</button>`).join('')}
      <label class="outro"><input data-campo="desconto" inputmode="decimal" value="${esc(d.desconto)}" aria-label="Outro desconto, em porcentagem"><span>%</span></label></div></fieldset>
    <fieldset><legend>Forma de pagamento</legend><div class="opcoes uma">${Object.entries(opcoes.formas).map(([k, n]) => `<button type="button" class="op" data-forma="${k}" aria-pressed="${d.forma === k}">${n}</button>`).join('')}<button type="button" class="op" data-forma="dividido" aria-pressed="${d.forma === 'dividido'}">Mais de uma forma</button></div></fieldset>
    ${d.forma === 'dividido' ? divisao() : ''}
    ${preco?.parcelas ? `<fieldset><legend>Parcelas no cartão</legend><div class="opcoes uma">${preco.parcelas.map((p) => `<button type="button" class="op parcela" data-parcelas="${p.vezes}" aria-pressed="${preco.parcela.vezes === p.vezes}"><b>${emVezes(p)}</b><small>Total ${brl(p.total)}</small></button>`).join('')}</div></fieldset>` : ''}
    ${preco ? `<dl class="resumo"><div><dt>Sistema</dt><dd>${preco.kit.modulos} módulos, ${nBR(preco.kit.kwp, 2)} kWp</dd></div><div><dt>Geração média</dt><dd>${nBR(preco.kit.geracao_mes)} kWh por mês</dd></div><div><dt>Economia estimada</dt><dd>${brl(preco.economia_mes)} por mês</dd></div><div><dt>Validade</dt><dd>${preco.validade_dias} dias</dd></div></dl>` : ''}
    </main><footer>${botao('gerar', d.orcamento_id ? 'Atualizar orçamento' : 'Gerar orçamento', 'pri', preco && !preco.divisao?.falta && !ocupado && !calculando ? '' : 'disabled')}</footer>`,

  pronto: () => (pronto ? `${topo(pronto.preco ? 'Orçamento pronto' : 'Orçamento', pronto.preco ? 'inicio' : `ficha/${pronto.oportunidade_id}`, true)}<main>${falha()}
    <section class="precao"><span>${esc(pronto.cliente)}</span>${pronto.preco ? valorPreco(pronto.preco) : pronto.valor ? `<strong>${brl(pronto.valor)}</strong>` : ''}<small>${esc(pronto.numero)}</small></section>${pronto.preco?.taxa_exemplo ? AVISO_EXEMPLO : ''}${pronto.preco?.divisao ? `<ul class="feitos">${pronto.preco.divisao.itens.map((x) => `<li>${textoParte(x)}</li>`).join('')}</ul><p class="aviso">O PDF mostra o preço à vista, ${brl(pronto.preco.preco)}, sem a divisão. Informe ao cliente como fica o pagamento.</p>` : ''}${pronto.preco?.parcela ? `<p class="aviso">O PDF mostra o preço à vista, ${brl(pronto.preco.preco)}. Informe ao cliente o valor parcelado.</p>` : ''}
    ${pronto.preco ? `<ul class="feitos"><li>${d.orcamento_id && pronto.atualizado ? 'Orçamento atualizado no CRM.' : 'Oportunidade e orçamento gravados no CRM.'}</li>${pronto.retorno ? `<li>Tarefa de retorno marcada para ${dataBR(pronto.retorno)}.</li>` : ''}${pronto.gestor_avisado ? '<li>O gestor recebeu um aviso para conferir.</li>' : ''}</ul>` : ''}
    ${(pronto.avisos || []).map((a) => `<p class="aviso">${esc(a)}</p>`).join('')}
    ${pdf ? '' : `<p class="fraco">${erro ? '' : 'Gerando o PDF…'}</p>`}
    <div class="acoes">${botao('compartilhar', 'Enviar pelo WhatsApp', 'pri', pdf ? '' : 'disabled')}${pdf ? `<a class="b sec" href="${pdf.url}" download="${esc(pdf.nome)}">Baixar o PDF</a>` : erro ? botao('pdf', 'Tentar o PDF de novo', 'sec') : ''}
    ${pronto.preco ? botao('mudarPreco', 'Mudar o preço', 'sec') : ''}</div><p class="fraco">Você escolhe o contato no WhatsApp. Nada é enviado sozinho.</p></main>` : TELAS.inicio()),

  pedido: () => (pedido ? `${topo('Pedido enviado', 'inicio', true)}<main><section class="precao"><span>${esc(pedido.cliente)}</span><small>${esc(pedido.numero)}</small></section>
    <p>O gestor recebeu o pedido no ERP e vai montar este orçamento. A oportunidade já está no seu nome no CRM.</p>${pedido.avisos.map((a) => `<p class="aviso">${esc(a)}</p>`).join('')}</main><footer>${botao('fim', 'Voltar ao início')}</footer>` : TELAS.inicio()),
}
const reais = (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const textoParte = (x) => `${brl(x.valor)} ${x.parcela ? `no cartão em ${emVezes(x.parcela)}, total ${brl(x.total)}` : esc({ dinheiro: 'em dinheiro', pix: 'por PIX', boleto: 'por boleto', cartao: 'no cartão', financiamento: 'por financiamento' }[x.forma] || '')}`
// partes do pagamento: a última é o restante, calculado no servidor
const divisao = () => `<fieldset><legend>Partes do pagamento</legend>${d.partes.map((p, i) => {
  const ultima = i === d.partes.length - 1, x = preco?.divisao?.itens[i]
  return `<div class="parte"><label class="campo"><span>${i + 1}ª forma</span><select data-campo="parte-${i}-forma"><option value="">Escolha</option>${Object.entries(opcoes.partes).map(([k, n]) => `<option value="${k}" ${p.forma === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    ${ultima ? `<div class="campo"><span>Restante</span><output>${x && x.valor > 0 ? brl(x.valor) : '–'}</output></div>` : `<label class="campo"><span>Valor (R$)</span><input data-campo="parte-${i}-valor" inputmode="decimal" autocomplete="off" value="${esc(p.valor)}"></label>`}
    ${p.forma === 'cartao' && x?.opcoes ? `<label class="campo larga"><span>Parcelas no cartão</span><select data-campo="parte-${i}-parcelas">${x.opcoes.map((o) => `<option value="${o.vezes}" ${o.vezes === x.parcela.vezes ? 'selected' : ''}>${emVezes(o)} (total ${brl(o.total)})</option>`).join('')}</select></label>` : ''}</div>`
}).join('')}
  ${preco?.divisao ? (preco.divisao.falta ? `<p class="fraco">${esc(preco.divisao.falta)}</p>` : `<p>Total para o cliente: <b>${brl(preco.divisao.total)}</b>${preco.divisao.total > preco.preco ? ', com a taxa do cartão' : ''}</p>`) : ''}
  ${botao(d.partes.length < 3 ? 'maisParte' : 'menosParte', d.partes.length < 3 ? 'Adicionar a 3ª forma' : 'Tirar a 3ª forma', 'sec')}</fieldset>`
const emVezes = (p) => (p.vezes === 1 ? `1x de ${brl(p.total)}` : `${p.vezes}x de ${brl(p.valor)}`)
const AVISO_EXEMPLO = '<p class="aviso">Treino: a taxa do cartão é de exemplo. Não use este valor com cliente.</p>'
const valorPreco = (p) => (p.parcela ? `<span>No cartão em ${p.parcela.vezes}x de</span><strong>${brl(p.parcela.valor)}</strong><small>Total no cartão ${brl(p.parcela.total)}. À vista ${brl(p.preco)}.</small>` : `<span>Preço do sistema instalado</span><strong>${brl(p.preco)}</strong>`)
const CIDADES_OPCOES = CIDADES.map((c) => `<option value="${esc(c)}">`).join('')
const somaDias = (n) => { const x = new Date(`${rotina?.hoje || new Date().toISOString().slice(0, 10)}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const quando = (v) => (!v ? '' : v < rotina.hoje ? `Atrasada, era ${dataBR(v)}` : v === rotina.hoje ? 'Hoje' : dataBR(v))
const linha = (o, texto, lado = '', alerta = false) => `<li><a href="#/ficha/${o.id}"><span><b>${esc(o.cliente)}</b><small${alerta ? ' class="alerta"' : ''}>${esc(texto)}</small></span>${lado ? `<span class="valor">${lado}</span>` : ''}</a></li>`
const lista = (itens) => `<ul class="lista">${itens.join('')}</ul>`
const parada = (o) => [o.etapa_nome, o.dias_etapa ? `há ${o.dias_etapa} ${o.dias_etapa === 1 ? 'dia' : 'dias'}` : '', o.cidade].filter(Boolean).join(', ')
const listaClientes = (l) => (l.length ? lista(l.slice(0, 200).map((o) => linha(o, [o.numero, o.etapa_nome, o.cidade].filter(Boolean).join(' · '), o.valor ? brl(o.valor) : ''))) : '<p class="fraco">Nenhum cliente encontrado.</p>')
const semAcento = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const CAMPO_BUSCA = () => `<label class="campo"><span>Buscar cliente ou lead</span><input type="search" data-busca value="${esc(busca)}" autocomplete="off" enterkeyhint="search" placeholder="Nome, telefone, cidade ou número"></label>`
function procurados(l) {
  const p = semAcento(busca).split(/\s+/).filter(Boolean), n = /^[\d\s()+.-]+$/.test(busca.trim()) ? digitos(busca).replace(/^55(?=\d{10,11}$)/, '') : ''
  return l.filter((o) => { const t = semAcento(`${o.cliente} ${o.cidade} ${o.numero}`); return p.every((x) => t.includes(x)) || (n.length > 3 && o.telefone.includes(n)) })
}
// o que aparece embaixo da busca: a agenda (ou a lista inteira) enquanto não há nada digitado
function resultado() {
  if (!rotina) return '<p class="fraco">Buscando no ERP…</p>'
  if (!busca.trim()) return tela() === 'clientes' ? listaClientes(rotina.clientes) : agenda()
  const a = procurados(rotina.clientes), e = procurados(rotina.encerrados || [])
  return `${a.length ? `<section><h2>Em atendimento (${a.length})</h2>${listaClientes(a)}</section>` : ''}${e.length ? `<section><h2>Encerrados (${e.length})</h2>${listaClientes(e)}</section>` : ''}
    ${a.length || e.length ? '' : `<p>Nenhum cliente seu com “${esc(busca.trim())}”.</p><button class="b sec" data-acao="novoDaBusca">Começar orçamento para este cliente</button>`}`
}
function agenda() {
  const fazerHoje = rotina.clientes.filter((o) => o.data && o.data <= rotina.hoje).sort((a, b) => a.data.localeCompare(b.data))
  const parados = rotina.clientes.filter((o) => o.parado).sort((a, b) => b.dias_etapa - a.dias_etapa), mostra = todosParados ? parados : parados.slice(0, 5)
  return `<section><h2>Para fazer hoje${fazerHoje.length ? ` (${fazerHoje.length})` : ''}</h2>${fazerHoje.length ? lista(fazerHoje.map((o) => linha(o, `${quando(o.data)}. ${o.tarefa}`, '', o.data < rotina.hoje))) : '<p class="fraco">Nenhuma tarefa para hoje.</p>'}</section>
    <section><h2>Clientes parados${parados.length ? ` (${parados.length})` : ''}</h2>${parados.length ? `<p class="fraco">Sem próxima ação marcada.</p>${lista(mostra.map((o) => linha(o, parada(o))))}${parados.length > mostra.length ? '<button class="b sec" data-acao="verParados">Ver todos os parados</button>' : ''}` : '<p class="fraco">Nenhum cliente parado.</p>'}</section>
    <button class="b sec" data-ir="clientes">Todos os seus clientes (${rotina.clientes.length})</button>`
}
const DIAS = [[1, 'Amanhã'], [3, '3 dias'], [7, '1 semana']]
const escolheData = () => `<div class="opcoes">${DIAS.map(([n, r]) => `<button type="button" class="op" data-dia="${somaDias(n)}" aria-pressed="${form.data === somaDias(n)}">${r}</button>`).join('')}</div>
  <label class="campo"><span>Data</span><input type="date" data-form-campo="data" min="${rotina.hoje}" value="${esc(form.data || '')}"></label>`
const texto = (k, rotulo, linhas = 3) => `<label class="campo"><span>${rotulo}</span><textarea data-form-campo="${k}" rows="${linhas}" maxlength="1500">${esc(form[k] || '')}</textarea></label>`
const painel = (titulo, corpo, acao, rotulo) => `<section class="painel"><h2>${titulo}</h2>${falha()}${corpo}${botao(acao, rotulo)}<button class="b sec" data-volta="${`ficha/${ficha.id}`}">Cancelar</button></section>`
const linkZap = () => `https://wa.me/55${ficha.telefone}${(form.mensagem || '').trim() ? `?text=${encodeURIComponent(form.mensagem.trim())}` : ''}`
const PAINEIS = {
  zap: () => `<section class="painel"><h2>Mensagem para o WhatsApp</h2>${falha()}${texto('mensagem', 'Mude o que quiser antes de enviar', 6)}<a class="b pri" id="abrir-zap" href="${esc(linkZap())}" target="_blank" rel="noopener noreferrer" data-zap>Abrir no WhatsApp</a><button class="b sec" data-volta="ficha/${ficha.id}">Cancelar</button></section>`,
  combinado: () => painel('O que ficou combinado?', `${texto('texto', 'Conversa')}<label class="campo"><span>Próxima ação (opcional)</span><input data-form-campo="proxima" maxlength="300" value="${esc(form.proxima || '')}"></label>${escolheData()}`, 'combinado', 'Guardar no histórico'),
  adiar: () => painel('Mudar a data', escolheData(), 'adiar', 'Salvar a nova data'),
  agendar: () => painel('Próxima ação', `<label class="campo"><span>O que fazer</span><input data-form-campo="texto" maxlength="300" value="${esc(form.texto || '')}"></label>${escolheData()}`, 'agendar', 'Marcar'),
  anotar: () => painel('Anotar conversa', `<div class="opcoes quatro">${opcoes.conversas.map((t) => `<button type="button" class="op" data-tipo="${t}" aria-pressed="${form.tipo === t}">${t}</button>`).join('')}</div>${texto('texto', 'O que foi conversado')}`, 'anotar', 'Salvar anotação'),
  visita: () => painel('Pedir visita técnica', `<p>O pedido vai para a instalação. Você é avisado quando a visita for concluída.</p>${texto('pedido', 'O que precisa ser visto')}<label class="campo"><span>Endereço da visita</span><input data-form-campo="endereco" maxlength="300" autocomplete="off" value="${esc(form.endereco || '')}"></label><label class="campo"><span>Data desejada (opcional)</span><input type="date" data-form-campo="data" min="${rotina.hoje}" value="${esc(form.data || '')}"></label>`, 'visita', 'Enviar para a instalação'),
  desmarcar: () => painel('Cancelar a visita', texto('motivo', 'Motivo', 2), 'desmarcar', 'Cancelar a visita'),
  perder: () => painel('Marcar como perdido', `<div class="opcoes uma">${['Achou caro', 'Fechou com outra empresa', 'Desistiu do projeto', 'Não responde'].map((t) => `<button type="button" class="op" data-motivo="${t}" aria-pressed="${form.motivo === t}">${t}</button>`).join('')}</div>${texto('motivo', 'Motivo', 2)}`, 'perder', 'Confirmar que perdeu'),
  fechar: () => painel('Cliente fechou', `<p>O gestor recebe um aviso no ERP, confere e registra a venda.</p><label class="campo"><span>Valor combinado (R$)</span><input data-form-campo="valor" inputmode="decimal" value="${esc(form.valor || '')}"></label>
    <fieldset><legend>Forma de pagamento (pode marcar mais de uma)</legend><div class="opcoes uma">${Object.entries(opcoes.partes).map(([k, n]) => `<button type="button" class="op" data-pagto="${k}" aria-pressed="${form.formas.includes(k)}">${n}</button>`).join('')}</div></fieldset>${texto('obs', 'Observação (opcional)', 2)}`, 'fechar', 'Avisar o gestor'),
}
function telaFicha() {
  const f = ficha, zap = f.telefone.length >= 10
  const cabeca = topo(esc(f.cliente), 'vendas')
  if (aberto()) return `${cabeca}<main>${PAINEIS[aberto()]()}</main>`
  return `${cabeca}<main>${falha()}
    <section class="precao">${f.valor ? `<strong class="menor">${brl(f.valor)}</strong>` : ''}<span>${esc([f.etapa_nome, f.dias_etapa ? `há ${f.dias_etapa} ${f.dias_etapa === 1 ? 'dia' : 'dias'}` : ''].filter(Boolean).join(' '))}</span><small>${esc([f.numero, f.cidade].filter(Boolean).join(' · '))}</small></section>
    ${f.encerrada ? '<p class="aviso">Esta oportunidade está encerrada no CRM.</p>' : ''}${f.fechou_em ? `<p class="aviso">O gestor foi avisado em ${dataBR(f.fechou_em)} de que este cliente fechou.</p>` : ''}${(f.avisos || []).map((a) => `<p class="aviso">${esc(a)}</p>`).join('')}
    ${zap ? `<div class="dupla"><a class="b sec" href="tel:+55${f.telefone}">Ligar</a>${f.encerrada ? `<a class="b sec" href="https://wa.me/55${f.telefone}" target="_blank" rel="noopener noreferrer">WhatsApp</a>` : '<button class="b sec" data-abrir="zap">WhatsApp</button>'}</div>` : '<p class="fraco">Sem telefone no CRM.</p>'}
    ${f.orcamentos ? '<button class="b sec" data-acao="abrirPdf">Ver e enviar o orçamento</button>' : ''}${f.tipo === 'instalacao' ? `<button class="b sec" data-acao="orcar">${f.orcamentos || f.encerrada ? 'Fazer novo orçamento' : 'Fazer orçamento'}</button>` : ''}
    ${f.encerrada ? '' : f.visita ? `<section class="visita"><h2>Visita técnica</h2><p><b>${esc(f.visita.situacao)}</b></p><p>${esc(f.visita.texto)}</p>${f.visita.aberta ? '<button class="link" data-abrir="desmarcar">Cancelar a visita</button>' : '<button class="b sec" data-abrir="visita">Pedir outra visita</button>'}</section>` : '<button class="b sec" data-abrir="visita">Pedir visita técnica</button>'}
    ${f.encerrada ? '' : `<section><h2>Tarefas</h2>${f.tarefas.length ? `<ul class="tarefas">${f.tarefas.map((t) => `<li><span><b>${esc(t.texto)}</b><small${t.data && t.data < rotina.hoje ? ' class="alerta"' : ''}>${esc([quando(t.data), t.hora].filter(Boolean).join(', '))}</small></span><div class="dupla"><button class="b pri" data-feita="${t.id}" ${ocupado ? 'disabled' : ''}>Feita</button><button class="b sec" data-abrir="adiar" data-tarefa="${t.id}">Mudar data</button></div></li>`).join('')}</ul>` : '<p class="fraco">Nenhuma tarefa marcada.</p>'}<button class="b sec" data-abrir="agendar">Marcar próxima ação</button></section>`}
    <section><h2>Conversas</h2>${f.encerrada ? '' : '<button class="b sec" data-abrir="anotar">Anotar conversa</button>'}${f.historico.length ? `<ul class="historico">${f.historico.map((h) => `<li><small>${dataBR(h.quando)}, ${esc(h.tipo)}${h.por ? `, ${esc(h.por)}` : ''}</small><span>${esc(h.texto)}</span></li>`).join('')}</ul>` : '<p class="fraco">Nada anotado ainda.</p>'}</section>
    ${f.encerrada ? '' : '<button class="link" data-abrir="perder">Marcar como perdido</button>'}</main><footer>${f.encerrada || f.fechou_em ? '' : '<button class="b pri" data-abrir="fechar">Cliente fechou</button>'}</footer>`
}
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

const mostrar = (q) => raiz.querySelector(q)?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
let telaAntes = ''
const TELAS_VENDAS = ['vendas', 'clientes', 'ficha', 'cliente', 'consumo', 'preco', 'pronto', 'pedido']
function desenhar() {
  let t = pessoa ? (TELAS[tela()] ? tela() : 'inicio') : 'entrar'
  if (pessoa && TELAS_VENDAS.includes(t) && !acessos.vendas) t = 'inicio'
  if (pessoa && t === 'entrega' && !acessos.entrega) t = 'inicio'
  const caminho = pessoa ? location.hash : 'entrar'
  const ativo = document.activeElement?.dataset, foco = ativo?.busca !== undefined ? '[data-busca]' : ativo?.campo ? `[data-campo="${ativo.campo}"]` : '', pos = foco ? document.activeElement.selectionStart : null, rolar = caminho === telaAntes ? scrollY : 0
  const marca = (b) => JSON.stringify(b.dataset) + b.name, botaoFoco = document.activeElement?.closest?.('button') ? marca(document.activeElement) : ''
  raiz.innerHTML = (navigator.onLine ? '' : '<p class="faixa" role="status">Sem internet. O orçamento que você preencher fica guardado neste celular.</p>') + TELAS[t]() + (recado ? `<p id="recado" role="status">${esc(recado)}</p>` : '')
  raiz.dataset.tela = t; raiz.toggleAttribute('data-buscando', !!busca.trim())
  if (foco && caminho === telaAntes) { const c = raiz.querySelector(foco); c?.focus({ preventScroll: true }); try { c?.setSelectionRange(pos, pos) } catch { /* campo sem seleção */ } }
  if (botaoFoco && botaoFoco !== '{}') [...raiz.querySelectorAll('button')].find((b) => marca(b) === botaoFoco)?.focus({ preventScroll: true })
  scrollTo(0, rolar); telaAntes = caminho; prepararAssinatura()
}
async function fazer(nome, fn) {
  if (ocupado) return
  ocupado = nome; erro = ''; desenhar()
  try { await fn() } catch (e) { if (e.status !== 401 || nome === 'entrar') erro = e.message } finally { ocupado = ''; guardar(); desenhar() }
  if (erro) raiz.querySelector('.erro')?.scrollIntoView({ block: 'center' })
}

// ------------------------------------------------------------------ ações
async function abrirSessao() { const x = await api('eu'); pessoa = x.pessoa; opcoes = x; acessos = x.acessos || { vendas: true, entrega: false }; abrirRascunho(); if (acessos.entrega) { abrirEntrega(); carregarProjetosEntrega() } }
async function carregarRotina() { try { rotina = await api('rotina') } catch (e) { if (e.status !== 401) { erro = e.message; rotina = rotina || { hoje: new Date().toISOString().slice(0, 10), clientes: [] } } } if (['inicio', 'vendas', 'clientes'].includes(tela())) desenhar() }
async function carregarFicha() {
  const id = idFicha(); if (ficha?.id !== id) ficha = null
  try { const [f, r] = await Promise.all([api(`oportunidades/${id}`), rotina || api('rotina')]); if (id !== idFicha()) return; ficha = f; rotina = r } catch (e) { if (e.status !== 401) erro = e.message }
  if (tela() === 'ficha') { if (ficha && aberto()) preparar(aberto()); desenhar() }
}
// toda ação da ficha devolve a ficha atualizada
const agir = (nome, rota, corpo, texto, depois) => fazer(nome, async () => {
  ficha = { ...await api(`oportunidades/${ficha.id}/${rota}`, corpo()), nova: true }
  avisar(texto)
  if (depois) depois(); else if (aberto()) voltar(`ficha/${ficha.id}`)
})
let some = 0
function avisar(texto) { recado = texto; clearTimeout(some); some = setTimeout(() => { recado = ''; document.getElementById('recado')?.remove() }, 3500) }
function voltar(destino) { if (fundo > 0) history.back(); else location.replace(`#/${destino}`) }
function preparar(painel) {
  form = { tarefa: partes()[3], tipo: 'WhatsApp', mensagem: ficha.mensagem || '', data: painel === 'agendar' || painel === 'combinado' ? somaDias(1) : '', texto: painel === 'agendar' ? 'Retornar ao cliente' : '', valor: ficha.valor ? ficha.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '', formas: [] }
}
const lerValor = (v) => { const t = String(v || '').replace(/[^\d,.]/g, ''); return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/\.(?=\d{3}(\D|$))/g, '')) || 0 }
const partesEnvio = () => (d.forma === 'dividido' ? d.partes.map((p) => ({ forma: p.forma, valor: lerValor(p.valor), parcelas: p.parcelas })) : undefined)
async function calcular() {
  if (d.valor && d.valor_kit !== d.kit_id) { d.valor = ''; guardar() }   // o valor digitado era de outro sistema
  const n = ++pedidoPreco
  calculando = true; desenhar()
  try { const p = await api('preco', { ...d, consumo: numero(d.consumo), desconto: numero(d.desconto), valor: lerValor(d.valor), partes: partesEnvio(), conta: null }); if (n === pedidoPreco) { preco = p; erro = '' } }
  catch (e) { if (n === pedidoPreco) { preco = null; if (e.status !== 401) erro = e.message } }
  if (n === pedidoPreco) calculando = false
  if (n === pedidoPreco && tela() === 'preco') desenhar()
}
async function buscarPdf(id) {
  soltarPdf()
  try { const x = await api(`oportunidades/${id}/pdf`); pdf = { ...x, url: URL.createObjectURL(x.blob) }; erro = '' } catch (e) { if (e.status !== 401) erro = e.message }
  if (tela() === 'pronto') desenhar()
}
const envio = () => ({ ...d, whatsapp: digitos(d.whatsapp), consumo: numero(d.consumo), desconto: numero(d.desconto), valor: lerValor(d.valor), partes: partesEnvio(), arquivo })
const totalVisto = (p) => (p.divisao ? p.divisao.total : p.parcela ? p.parcela.total : p.preco)
const guardarOp = (e) => { if (e.dados?.oportunidade_id) d.oportunidade_id = e.dados.oportunidade_id; throw e }

const ACOES = {
  novo() { limpar(); ir('cliente') },
  novoDaBusca() { const b = busca.trim(), n = digitos(b); limpar(); if (/[a-z]/i.test(b)) d.nome = b; else if (n.length > 9) d.whatsapp = foneBR(n); busca = ''; guardar(); ir('cliente') },
  fim() { limpar(); ir('inicio') },
  async sair() { if (!confirm('Sair do app neste celular? Os rascunhos deste celular serão apagados.')) return; limpar(); try { localStorage.removeItem(chaveEntrega()) } catch { /* segue */ } for (const slot of SLOTS_ENTREGA) guardarFotoEntrega(slot, null); entrega = { ...ENTREGA_NOVA }; fotosEntrega = {}; await api('sair', {}).catch(() => {}); busca = ''; pessoa = rotina = ficha = null; ir('inicio') },
  conferirCliente: () => fazer('conferirCliente', async () => {
    if (!d.cidade.trim()) throw new Error('Informe a cidade da instalação.')
    if (digitos(d.whatsapp).length < 10) throw new Error('Informe o WhatsApp com DDD.')
    if (d.oportunidade_id || d.cliente_id) return ir('consumo')
    const r = await api('repetidos', { nome: d.nome, whatsapp: digitos(d.whatsapp) })
    if (r.oportunidades.length || r.cadastros.length) repetidos = r; else ir('consumo')
  }).then(() => mostrar('.achados')),
  async instalarApp() { const i = instalar; instalar = null; await i.prompt(); desenhar() },
  outraPessoa() { repetidos = null; ir('consumo') },
  verKits: () => fazer('verKits', async () => {
    kits = await api('kits', { consumo: numero(d.consumo), telhado: d.telhado })
    d.kit_id = kits.kits.some((k) => k.id === d.kit_id) && !kits.acima_do_maior ? d.kit_id : kits.sugerido
  }).then(() => mostrar('[data-kit], main .aviso')),
  verPreco() { preco = null; ir('preco') },
  pedir: () => fazer('pedir', async () => { pedido = await api('pedidos', envio()).catch(guardarOp); const p = pedido; limpar(); pedido = p; ir('pedido') }),
  gerar: () => fazer('gerar', async () => {
    const antes = d.orcamento_id
    try { pronto = await api('orcamentos', { ...envio(), preco_visto: totalVisto(preco) }) } catch (e) { if (e.dados?.preco) preco = e.dados.preco; guardarOp(e) }
    pronto.atualizado = !!antes
    Object.assign(d, { oportunidade_id: pronto.oportunidade_id, orcamento_id: pronto.orcamento_id, conta_nova: false }); arquivo = null
    soltarPdf(); ir('pronto'); buscarPdf(pronto.oportunidade_id)
  }),
  pdf() { erro = ''; soltarPdf(); desenhar(); buscarPdf(pronto.oportunidade_id) },
  mudarPreco() { ir('preco') },
  maisParte() { d.partes.push({ forma: '', valor: '', parcelas: null }); guardar(); return calcular() },
  menosParte() { d.partes.pop(); guardar(); return calcular() },
  verParados() { todosParados = true; desenhar() },
  abrirPdf() { const o = ficha; pronto = { oportunidade_id: o.id, cliente: o.cliente, numero: o.numero, valor: o.valor }; soltarPdf(); ir('pronto'); buscarPdf(o.id) },
  orcar() { const o = ficha; limpar(); Object.assign(d, { nome: o.cliente, whatsapp: o.telefone, cidade: o.cidade, oportunidade_id: o.encerrada ? null : o.id }); guardar(); ir('cliente') },
  adiar: () => agir('adiar', 'tarefa', () => ({ tarefa_id: form.tarefa, data: form.data || 'falta' }), 'Data alterada.'),
  agendar: () => agir('agendar', 'agendar', () => ({ texto: form.texto, data: form.data }), 'Próxima ação marcada.'),
  anotar: () => agir('anotar', 'anotar', () => ({ tipo: form.tipo, texto: form.texto }), 'Conversa anotada no CRM.'),
  combinado: () => agir('combinado', 'combinado', () => ({ texto: form.texto, proxima: form.proxima, data: form.data }), 'Conversa guardada.'),
  visita: () => agir('visita', 'visita', () => ({ pedido: form.pedido, endereco: form.endereco, data: form.data }), 'Pedido enviado para a instalação.'),
  desmarcar: () => agir('desmarcar', 'desmarcar', () => ({ motivo: form.motivo }), 'Visita cancelada.'),
  perder: () => agir('perder', 'perder', () => ({ motivo: form.motivo }), 'Marcado como perdido.', () => ir('inicio')),
  fechar: () => agir('fechar', 'fechar', () => ({ valor: lerValor(form.valor), formas: form.formas, obs: form.obs }), 'Gestor avisado.'),

  limparAssinatura() { delete fotosEntrega.assinatura; guardarFotoEntrega('assinatura', null); desenhar() },
  concluirEntrega: () => fazer('concluirEntrega', async () => {
    if (!entrega.projeto_id) throw new Error('Escolha o projeto do ERP no começo da entrega.')
    if (!entrega.cliente.trim()) throw new Error('Informe o nome do cliente.')
    if (!entrega.proposta.trim()) throw new Error('Informe o código da proposta.')
    if (!fotosEntrega.assinatura) throw new Error('Peça para o cliente assinar na tela antes de concluir.')
    if (!confirm(`Concluir a entrega do projeto ${entrega.projeto_codigo} (${entrega.cliente}) no ERP? Ela vai aparecer como feita na tela de entrega técnica.`)) return
    const r = await api('entrega/concluir', { ...entrega, fotos: fotosEntrega })
    entrega.concluida = r.mensagem; guardarEntrega(); avisar(r.mensagem)
    projetosEntrega = null; carregarProjetosEntrega()
  }),
  gerarEntregaPdf: () => ACOES.gerarEntrega('pdf'),
  gerarEntregaPptx: () => ACOES.gerarEntrega('pptx'),
  gerarEntrega: (formato) => fazer(formato === 'pptx' ? 'gerarEntregaPptx' : 'gerarEntregaPdf', async () => {
    if (!entrega.cliente.trim()) throw new Error('Informe o nome do cliente.')
    if (!entrega.proposta.trim()) throw new Error('Informe o código da proposta.')
    const r = await api('entrega/documento', { ...entrega, formato, fotos: fotosEntrega })
    if (docEntrega?.url) URL.revokeObjectURL(docEntrega.url)
    docEntrega = { blob: r.blob, nome: r.nome, url: URL.createObjectURL(r.blob) }
    avisar('Documento gerado.')
  }),
  async compartilharEntrega() {
    const tipo = docEntrega.nome.endsWith('.pptx') ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation' : 'application/pdf'
    const f = new File([docEntrega.blob], docEntrega.nome, { type: tipo })
    if (navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f], title: docEntrega.nome }) } catch (e) { if (e.name !== 'AbortError') { erro = 'O celular não abriu o compartilhamento. Baixe o documento e envie.'; desenhar() } } }
    else { erro = 'Este aparelho não compartilha arquivos por aqui. Baixe o documento e envie.'; desenhar() }
  },
  limparEntrega() {
    if (!confirm('Apagar este rascunho de entrega e começar outra?')) return
    entrega = { ...ENTREGA_NOVA }; fotosEntrega = {}; docEntrega = null; guardarEntrega()
    for (const slot of SLOTS_ENTREGA) guardarFotoEntrega(slot, null)
    desenhar(); scrollTo(0, 0)
  },
  async compartilhar() {
    const f = new File([pdf.blob], pdf.nome, { type: 'application/pdf' })
    if (navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f], title: pdf.nome, ...(pronto.preco?.divisao && !pronto.preco.taxa_exemplo ? { text: `Pagamento: ${pronto.preco.divisao.itens.map(textoParte).join('; ')}.` } : {}), ...(pronto.preco?.parcela && !pronto.preco.taxa_exemplo ? { text: `No cartão: ${emVezes(pronto.preco.parcela)}, total ${brl(pronto.preco.parcela.total)}` } : {}) }) } catch (e) { if (e.name !== 'AbortError') { erro = 'O celular não abriu o compartilhamento. Baixe o PDF e envie pelo WhatsApp.'; desenhar() } } }
    else { erro = 'Este aparelho não compartilha arquivos por aqui. Baixe o PDF e envie pelo WhatsApp.'; desenhar() }
  },
}
raiz.addEventListener('click', (e) => {
  // abriu o WhatsApp: na volta, a tela já pergunta o que ficou combinado
  if (e.target.closest('[data-zap]')) { const id = ficha.id; setTimeout(() => { history.replaceState({ n: fundo }, '', `#/ficha/${id}/combinado`); aoTrocar() }, 300); return }
  const b = e.target.closest('button'); if (!b) return
  const x = b.dataset
  if (x.area) { area = x.area; sessionStorage.setItem('area', area); return ir(area === 'entrega' ? 'entrega' : 'vendas') }
  if (x.ir) return ir(x.ir)
  if (x.volta) return x.fixa !== undefined ? ir(x.volta) : voltar(x.volta)
  if (x.abrir) return ir(`ficha/${ficha.id}/${x.abrir}${x.tarefa ? `/${x.tarefa}` : ''}`)
  // concluiu a última tarefa: já pergunta qual é a próxima, para o cliente não ficar parado
  if (x.feita) return agir('feita', 'tarefa', () => ({ tarefa_id: x.feita }), 'Tarefa concluída.', () => { if (!ficha.tarefas.length) { avisar('Tarefa concluída. Marque a próxima ação.'); ir(`ficha/${ficha.id}/agendar`) } })
  for (const [k, c] of [['dia', 'data'], ['tipo', 'tipo'], ['motivo', 'motivo']]) if (x[k]) { form[c] = x[k]; return desenhar() }
  if (x.pagto) { form.formas = form.formas.includes(x.pagto) ? form.formas.filter((y) => y !== x.pagto) : [...form.formas, x.pagto]; return desenhar() }
  if (x.projeto) {
    const [tab, id] = x.projeto.split(':'), p = (projetosEntrega || []).find((y) => y.tab === tab && Number(y.id) === Number(id))
    if (p) { entrega.projeto_tab = p.tab; entrega.projeto_id = p.id; entrega.projeto_codigo = p.codigo; entrega.cliente = p.cliente; entrega.proposta = p.codigo; entrega.concluida = ''; guardarEntrega() }
    return desenhar()
  }
  if (x.acao) return ACOES[x.acao](b)
  if (x.telhado) { if (d.telhado !== x.telhado) { d.telhado = x.telhado; kits = null; d.kit_id = null } guardar(); return numero(d.consumo) >= 30 && !kits ? ACOES.verKits() : desenhar() }
  if (x.kit) { d.kit_id = Number(x.kit); guardar(); return desenhar() }
  if (x.parcelas) { d.parcelas = Number(x.parcelas); guardar(); return calcular() }
  if (x.forma) { d.forma = x.forma; if (d.forma === 'dividido' && d.partes.length < 2) d.partes = [0, 1].map(() => ({ forma: '', valor: '', parcelas: null })); guardar(); return calcular() }
  if (x.desconto !== undefined) { d.valor = ''; d.desconto = x.desconto === '0' ? '' : x.desconto; guardar(); return calcular() }
  if (x.usarOp) { d.oportunidade_id = Number(x.usarOp); d.nome = x.nome; repetidos = null; guardar(); return ir('consumo') }
  if (x.usarCliente) { d.cliente_id = Number(x.usarCliente); d.nome = x.nome; repetidos = null; guardar(); return ir('consumo') }
})
let espera = 0
raiz.addEventListener('input', (e) => {
  if (e.target.dataset.buscaProjeto !== undefined) { buscaProjeto = e.target.value; const alvo = document.getElementById('projetos-entrega'); if (alvo) alvo.innerHTML = listaProjetosEntrega(); return }
  if (e.target.dataset.busca !== undefined) { busca = e.target.value; raiz.toggleAttribute('data-buscando', !!busca.trim()); document.getElementById('achados').innerHTML = resultado(); return }
  if (e.target.dataset.formCampo) { form[e.target.dataset.formCampo] = e.target.value; const a = document.getElementById('abrir-zap'); if (a) a.href = linkZap(); return }
  if (e.target.dataset.entregaCampo) { entrega[e.target.dataset.entregaCampo] = e.target.value; guardarEntrega(); return }
  const k = e.target.dataset.campo; if (!k) return
  const [, i, q] = k.match(/^parte-(\d)-(\w+)$/) || []
  if (q) {
    d.partes[i][q] = q === 'parcelas' ? Number(e.target.value) : e.target.value; guardar()
    clearTimeout(espera); pedidoPreco++; calculando = true; const g = raiz.querySelector('[data-acao=gerar]'); if (g) g.disabled = true
    espera = setTimeout(calcular, q === 'valor' ? 800 : 0); return
  }
  if (k === 'whatsapp' && e.inputType !== 'deleteContentBackward') e.target.value = foneBR(e.target.value)
  d[k] = e.target.value
  if (k === 'nome' || k === 'whatsapp') { d.oportunidade_id = d.cliente_id = d.orcamento_id = null; if (repetidos) { repetidos = null; desenhar() } }
  if (k === 'consumo' && kits) { kits = null; d.kit_id = null; desenhar() }
  if (k === 'desconto' || k === 'valor') {
    if (k === 'valor') { d.desconto = ''; d.valor_kit = d.kit_id } else d.valor = ''
    clearTimeout(espera); pedidoPreco++; calculando = true; const g = raiz.querySelector('[data-acao=gerar]'); if (g) g.disabled = true
    // campo do valor vazio: a pessoa apagou para digitar outro, então espera ela sair do campo
    if (k !== 'valor' || lerValor(d.valor)) espera = setTimeout(calcular, k === 'valor' ? 800 : 500)
  }
  guardar()
})
raiz.addEventListener('change', (e) => {
  if (e.target.dataset.fotoEntrega && e.target.files[0]) {
    const slot = e.target.dataset.fotoEntrega, arquivoFoto = e.target.files[0]
    return fazer('fotoEntrega', async () => {
      fotosEntrega[slot] = await fotoParaJpeg(arquivoFoto).catch(() => { throw new Error('Não consegui abrir esta foto. Use uma foto JPG ou PNG.') })
      guardarFotoEntrega(slot, fotosEntrega[slot])
    })
  }
  if (e.target.dataset.campo === 'valor' && !lerValor(d.valor)) { d.valor = ''; guardar(); return calcular() }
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
  fazer('entrar', async () => { await api('entrar', { usuario: f.get('usuario'), senha: f.get('senha') }); await abrirSessao(); rotina = null; aoTrocar() })
})
function aoTrocar() {
  if (!pessoa) return desenhar()
  const t = tela()
  if (t === 'inicio' && d.orcamento_id) limpar()          // orçamento terminado: o próximo começa limpo
  if (t === 'consumo' && d.kit_id && !kits) ACOES.verKits()
  if (t === 'preco') { if (!d.kit_id) return ir('consumo'); return calcular() }
  if (t !== 'ficha') form = {}
  if (telaAntes === '#/clientes' && t !== 'ficha') busca = ''   // quem sai da lista volta para a agenda
  if ((t === 'vendas' || t === 'clientes' || (t === 'inicio' && acessos.vendas && !acessos.entrega)) && acessos.vendas) carregarRotina()
  if (t === 'ficha') {
    if (ficha?.id !== idFicha() || !rotina) carregarFicha()
    else if (aberto()) preparar(aberto())
    else if (ficha.nova) delete ficha.nova
    else carregarFicha()
  }
  desenhar()
}
// cada página sabe a que distância está da entrada: o voltar nunca sai do app sem querer
addEventListener('hashchange', () => { if (history.state?.n === undefined) history.replaceState({ n: fundo + 1 }, ''); fundo = history.state.n; erro = ''; aoTrocar() })
addEventListener('online', () => { erro = ''; aoTrocar() })
addEventListener('offline', () => desenhar())
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); instalar = e; if (tela() === 'inicio' && pessoa) desenhar() })
// voltou ao app depois de atender o cliente: a lista do dia se atualiza sozinha
document.addEventListener('visibilitychange', () => { if (!document.hidden && pessoa && !ocupado && acessos.vendas && ['vendas', 'clientes'].includes(tela())) carregarRotina() })
raiz.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input[data-campo], input[data-form-campo]')) { e.preventDefault(); e.target.blur(); raiz.querySelector('footer .pri:not(:disabled), .painel .pri:not(:disabled)')?.click() } })
// Chrome com "Site para computador" ligado: ele finge uma tela de 980 pontos e o app sai minúsculo no meio.
// Num celular, a tela volta ao tamanho de verdade, com as regras de tela pequena valendo.
let larguraVista = 0
function ajustarTela() {
  if (innerWidth === larguraVista) return   // a pinça de zoom não muda a largura: só a abertura e o giro do celular
  larguraVista = innerWidth
  const real = Math.min(screen.width || Infinity, innerWidth * (window.visualViewport?.scale || 1)), z = innerWidth / real
  const fingida = navigator.maxTouchPoints > 0 && real < 700 && z > 1.2, raizCss = document.documentElement.style
  raizCss.zoom = fingida ? z : ''; raizCss.setProperty('--zoom', fingida ? z : 1)
  for (const folha of document.styleSheets) for (const r of folha.cssRules) {
    if (!r.media) continue
    r.original ??= r.media.mediaText
    const m = r.original.match(/max-width: *(\d+)px/)
    if (m) r.media.mediaText = fingida ? (real <= Number(m[1]) ? 'all' : 'not all') : r.original
  }
}
ajustarTela(); addEventListener('resize', ajustarTela)
if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/sw.js').catch(() => {})
abrirSessao().catch((e) => { if (e.status !== 401) erro = e.message; else erro = '' }).finally(aoTrocar)
