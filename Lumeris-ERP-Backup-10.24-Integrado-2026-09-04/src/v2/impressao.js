// Página da impressão / PDF. Histórico: 1º/12/2026 tirou o "@page { size: A4 }" fixo (DRE saía cortada); 3/12/2026
// (usuário: "acerte todos, precisa ajustar a folha") passou a valer para todas as telas; 7/12/2026 ganhou o modo
// automático, os perfis declarados pela tela e a escolha da orientação antes de imprimir.
//
// Perfil: a tela pode declarar no elemento do relatório o atributo data-imp:
//   data-imp="retrato"  A4 em pé, sem mexer em nada (proposta da Precificação; data-imp-margem="12" muda a margem);
//   data-imp="livre"    sem tamanho fixo e sem redução: a pessoa escolhe retrato ou paisagem no diálogo (Análise Controller);
//   data-imp="paisagem" A4 deitada mesmo que caiba em pé;
//   sem atributo        automático:
//     tela com gráfico: A4 deitada, a página vai como está na tela, reduzida até caber (o gráfico é desenhado na largura
//     da tela e cortaria se a página fosse rearrumada para a folha);
//     tela de tabela: tabelas compactas (styles.css, body.imprimindo-largo); se o conteúdo cabe numa folha em pé SEM
//     nenhuma redução, sai em A4 retrato; senão, A4 deitada com redução só do que ainda não couber.
//     (Usuário, 7/12/2026: retrato só quando cabe sem reduzir; margem de 8 mm nos dois sentidos.)
//
// Escolha na hora (usuário, 7/12/2026): todo window.print() da tela abre antes uma janela pequena com Automático (já
// marcado), Em pé e Deitada, cada uma com a letra que vai sair no papel. Sempre abre no Automático; Enter imprime, Esc
// cancela. Não aparece nos perfis "retrato" e "livre" (documento fixo / o diálogo já deixa escolher). O Ctrl+P do
// navegador vai direto, no automático. O Chrome não deixa escolher a orientação no diálogo quando o @page tem tamanho,
// por isso a escolha é feita aqui.
// Listas com barra de rolagem saem inteiras (classe imp-solta).
const PAISAGEM_PX = 1060  // 281 mm úteis (A4 deitada, margem 8 mm) a 96 px por polegada
const RETRATO_PX = 733    // 194 mm úteis (A4 em pé, margem 8 mm)
const PAGINA = '@page { size: A4 landscape; margin: 8mm; }'
const PAGINA_RETRATO = '@page { size: A4 portrait; margin: 8mm; }'

let estilo = null
let escolha = null        // 'retrato' | 'paisagem' escolhida na janela; null = automático (vale até o afterprint)
let imprimirDoNavegador = null

// Nesta versão as telas vivem em seções .v2-app (só a ativa aparece): fora delas a impressão é a do navegador, sem mexer.
const visivel = (el) => el.getClientRects().length > 0
const conteudos = () => [...document.querySelectorAll('.v2-app .content')].filter(visivel)
const telaV2 = () => document.body.classList.contains('print-proj') || conteudos().length > 0

// largura que a folha precisa ter para a tabela mais larga caber dentro do próprio cartão (sem cortar a última coluna)
function larguraDasTabelas(px) {
  let maior = 0
  document.querySelectorAll('.v2-app .content table, .v2-app .overlay table').forEach((t) => {
    if (t.offsetParent !== null) maior = Math.max(maior, t.scrollWidth, px * t.scrollWidth / (t.parentElement.clientWidth || px))
  })
  return maior
}

// largura natural do conteúdo quando ele é posto na largura útil da folha (o texto longo quebra linha)
function larguraNaFolha(raizes, px) {
  raizes.forEach((el) => { el.style.width = px + 'px' })
  const natural = Math.max(larguraDasTabelas(px), ...raizes.map((r) => r.scrollWidth))
  raizes.forEach((el) => { el.style.width = '' })
  return natural
}

function soltarRolagens(raizes) {
  raizes.forEach((raiz) => raiz.querySelectorAll('*').forEach((el) => {
    const s = getComputedStyle(el)
    if (/(auto|scroll)/.test(s.overflowY + s.overflowX) && el.scrollHeight > el.clientHeight + 2) el.classList.add('imp-solta')
  }))
}

function temGrafico(raizes) {
  return raizes.some((r) => [...r.querySelectorAll('svg')].some((s) => s.getBoundingClientRect().width > 300))
}

function perfilDaTela() {
  const el = [...document.querySelectorAll('.v2-app [data-imp]')].find(visivel)
  return el ? { modo: el.dataset.imp, margem: Number(el.dataset.impMargem) || 8 } : { modo: 'auto', margem: 8 }
}

function raizesDaTela() {
  const proj = document.body.classList.contains('print-proj')
  return { proj, raizes: proj ? [...document.querySelectorAll('.v2-app .overlay')].filter(visivel) : conteudos(), sel: proj ? 'body.print-proj .v2-app .overlay' : '.v2-app .content' }
}

// Aplica as classes da impressão e devolve o @page/zoom para o modo pedido ('auto' | 'retrato' | 'paisagem').
// { css, folha: 'retrato' | 'paisagem' | null, zoom }. Quem chama desfaz com depois().
function preparar(pedido) {
  const perfil = perfilDaTela()
  if (perfil.modo === 'retrato') return { css: `@page { size: A4 portrait; margin: ${perfil.margem}mm; }`, folha: 'retrato', zoom: 1 }
  document.body.classList.add('imprimindo')
  if (perfil.modo === 'livre') return { css: '', folha: null, zoom: 1 }
  const modo = pedido || perfil.modo
  const { proj, raizes, sel } = raizesDaTela()
  if (!raizes.length) return { css: '', folha: null, zoom: 1 }
  soltarRolagens(raizes)
  if (!proj && temGrafico(raizes)) {
    const largura = Math.max(...raizes.map((r) => r.clientWidth))
    const retrato = modo === 'retrato'
    const fator = Math.min(1, (retrato ? RETRATO_PX : PAISAGEM_PX) / largura)
    return { css: `${retrato ? PAGINA_RETRATO : PAGINA}
        ${sel} { width: ${largura}px !important; zoom: ${fator.toFixed(3)}; }`, folha: retrato ? 'retrato' : 'paisagem', zoom: fator }
  }
  document.body.classList.add('imprimindo-largo')
  // texto curto (data, conta, situação) não quebra linha; só o texto longo quebra
  raizes.forEach((r) => r.querySelectorAll('td, th').forEach((c) => {
    if ((c.textContent || '').trim().length <= 26 && !c.querySelector('div, p, br')) c.classList.add('imp-curta')
  }))
  const emPe = modo === 'paisagem' ? Infinity : larguraNaFolha(raizes, RETRATO_PX)
  if (modo === 'retrato' || (modo === 'auto' && emPe <= RETRATO_PX)) {
    const fator = Math.min(1, RETRATO_PX / emPe)
    return { css: fator < 1 ? `${PAGINA_RETRATO}
        ${sel} { zoom: ${fator.toFixed(3)}; }` : PAGINA_RETRATO, folha: 'retrato', zoom: fator }
  }
  const fator = Math.min(1, PAISAGEM_PX / larguraNaFolha(raizes, PAISAGEM_PX))
  return { css: `${PAGINA}
        ${sel} { zoom: ${fator.toFixed(3)}; }`, folha: 'paisagem', zoom: fator }
}

function antes() {
  depois()
  if (!telaV2()) return
  porTitulo()
  const { css } = preparar(escolha)
  if (!css) return
  estilo = document.createElement('style')
  estilo.media = 'print'
  estilo.textContent = css
  document.head.appendChild(estilo)
}

// o título da tela fica no topo do sistema, que não sai no papel: vai para dentro da folha só durante a impressão
function periodoDaTela() {
  const f = [...document.querySelectorAll('.v2-app .v2-filtro')].find(visivel)
  if (!f) return document.getElementById('currentPeriod')?.textContent?.trim() || ''
  const mes = f.querySelector('select')?.selectedOptions[0]?.textContent, ano = f.querySelector('input')?.value
  return [f.querySelector('.seg .on')?.textContent, `${mes} de ${ano}`].filter(Boolean).join(' · ')
}

function porTitulo() {
  if (document.body.classList.contains('print-proj') || perfilDaTela().modo === 'retrato') return
  const nome = document.getElementById('viewTitle')?.textContent?.trim()
  if (!nome || conteudos().some((c) => c.querySelector('h1.so-impressao'))) return   // os relatórios já trazem o próprio título
  const t = document.createElement('div')
  t.className = 'imp-titulo'
  const p = document.createElement('p')
  p.textContent = periodoDaTela()
  const h = document.createElement('h1')
  h.textContent = nome
  t.append(p, h)
  conteudos().forEach((c, i) => c.prepend(i ? t.cloneNode(true) : t))
}

function depois() {
  document.querySelectorAll('.imp-titulo').forEach((el) => el.remove())
  document.body.classList.remove('imprimindo', 'imprimindo-largo')
  document.querySelectorAll('.imp-solta, .imp-curta').forEach((el) => el.classList.remove('imp-solta', 'imp-curta'))
  if (estilo) { estilo.remove(); estilo = null }
}

// ------------------------------------------------------------------ janela de escolha
// letra efetiva no papel (pt) = fonte da 1ª célula da tabela × zoom × 0,75 (medida com as classes da impressão postas)
function letraNoPapel(zoom) {
  const { raizes } = raizesDaTela()
  const td = raizes.map((r) => [...r.querySelectorAll('tbody td')].find((c) => c.offsetParent !== null)).find(Boolean)
  const px = parseFloat(getComputedStyle(td || document.body).fontSize) || 14
  return px * zoom * 0.75
}

function simular(modo) {
  const p = preparar(modo === 'auto' ? null : modo)
  const r = { folha: p.folha, pt: letraNoPapel(p.zoom) }
  depois()
  return r
}

const fmtPt = (v) => v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' pt'

function abrirEscolha() {
  const sims = { auto: simular('auto'), retrato: simular('retrato'), paisagem: simular('paisagem') }
  if (!sims.auto.folha) { imprimirDoNavegador(); return }        // nada a decidir (tela sem conteúdo medido)
  const voltarFoco = document.activeElement
  const caixa = document.createElement('div')
  caixa.className = 'v2-app v2-imp'
  caixa.setAttribute('role', 'dialog')
  caixa.setAttribute('aria-modal', 'true')
  caixa.setAttribute('aria-labelledby', 'imp-escolha-titulo')
  caixa.innerHTML = '<div class="imp-escolha"><div class="modal"><header><h3 id="imp-escolha-titulo">Orientação da folha</h3></header>'
    + '<div class="body"></div><footer><button type="button" class="btn" data-acao="cancelar">Cancelar</button>'
    + '<button type="button" class="btn gold" data-acao="imprimir">Imprimir</button></footer></div></div>'
  const corpo = caixa.querySelector('.body')
  const opcoes = [
    ['auto', 'Automático', `sai ${sims.auto.folha === 'retrato' ? 'em pé' : 'deitada'} · letra ${fmtPt(sims.auto.pt)}`, sims.auto.pt],
    ['retrato', 'Em pé', `letra ${fmtPt(sims.retrato.pt)}`, sims.retrato.pt],
    ['paisagem', 'Deitada', `letra ${fmtPt(sims.paisagem.pt)}`, sims.paisagem.pt],
  ]
  opcoes.forEach(([valor, nome, info, pt]) => {
    const rot = document.createElement('label')
    rot.className = 'imp-op'
    const radio = document.createElement('input')
    radio.type = 'radio'
    radio.name = 'imp-orientacao'
    radio.value = valor
    radio.checked = valor === 'auto'
    const b = document.createElement('b')
    b.textContent = nome
    const s = document.createElement('span')
    s.textContent = pt < 7 ? info + ' (pequena)' : info
    if (pt < 7) s.className = 'pequena'
    rot.append(radio, b, s)
    corpo.appendChild(rot)
  })

  function fechar() {
    caixa.remove()
    document.removeEventListener('keydown', teclas, true)
    if (voltarFoco && voltarFoco.focus) voltarFoco.focus()
  }
  function imprimir() {
    const v = caixa.querySelector('input[name="imp-orientacao"]:checked')?.value || 'auto'
    escolha = v === 'auto' ? null : v
    fechar()
    imprimirDoNavegador()
  }
  function cancelar() {
    fechar()
    window.dispatchEvent(new Event('afterprint'))   // quem preparou a tela para imprimir (DRE do projeto) desfaz
  }
  function teclas(e) {
    if (e.key === 'Escape') { e.preventDefault(); cancelar() }
    else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); imprimir() }
  }
  caixa.addEventListener('click', (e) => {
    const acao = e.target.closest('[data-acao]')?.dataset.acao
    if (acao === 'imprimir') imprimir()
    else if (acao === 'cancelar' || e.target === caixa.firstChild) cancelar()
  })
  document.addEventListener('keydown', teclas, true)
  document.body.appendChild(caixa)
  caixa.querySelector('[data-acao="imprimir"]').focus()
}

export function ligarImpressao() {
  window.addEventListener('beforeprint', antes)
  window.addEventListener('afterprint', () => { depois(); escolha = null })
  imprimirDoNavegador = window.print.bind(window)
  window.print = () => {
    if (document.querySelector('.imp-escolha')) return
    if (!telaV2()) { imprimirDoNavegador(); return }
    const { modo } = perfilDaTela()
    if (modo === 'retrato' || modo === 'livre') imprimirDoNavegador()
    else abrirEscolha()
  }
}
