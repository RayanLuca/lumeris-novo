"use strict";
// Desenho da entrega técnica (PDF e PowerPoint), igual ao do Financeiro do notebook: preto, amarelo e a "órbita" da marca,
// A4 paisagem, logo de cada empresa, fotos preenchendo o quadro. Capa escura na Lumeris e clara na Iluminar; página final
// escura nas duas. O mesmo código desenha o PDF e o PowerPoint (lá os textos ficam editáveis).
const fs = require("fs");
const path = require("path");
const P = require("./fiscal-pdf");
const { pyFmt } = require("./fiscal-regras");
const { PaginaPPT, montarPptx } = require("./entrega-pptx");
const { s, num, asList, asMap } = require("./_util");

const W = 841.89, H = 595.28;
const AM = "#FBBF07", AM_TXT = "#9A7000", PRETO = "#0D0C0A", CINZA = "#76766D", CLARO = "#F3F4F0", BRANCO = "#FFFFFF";
const LINHA = "#E2E0D8", TEXTO = "#2B2B2B";
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const X0 = 48, X1 = W - 48, Y0 = 112;
const DESIGN = 3;                // sobe quando o visual muda: a entrega já gerada é refeita ao abrir (entrega.js)
const ARQ_LOGO = {               // caminhos fixos para a Vercel incluir os arquivos no pacote
  LUMERIS: { claro: () => path.join(__dirname, "marca", "lumeris-claro.png"), escuro: () => path.join(__dirname, "marca", "lumeris-escuro.png"), capaEscura: true },
  ILUMINAR: { claro: () => path.join(__dirname, "marca", "iluminar-claro.png"), escuro: () => path.join(__dirname, "marca", "iluminar-escuro.png"), capaEscura: false },
};
const _logos = {};
function logo(empresa, fundo) {
  const emp = s(empresa).toUpperCase();
  if (!ARQ_LOGO[emp]) return null;
  const k = `${emp}:${fundo}`;
  if (!(k in _logos)) {
    try { _logos[k] = new P.Imagem(fs.readFileSync(ARQ_LOGO[emp][fundo]())); } catch { _logos[k] = null; }
  }
  return _logos[k];
}
const br = (v, casas = 2) => {
  const n = num(v), [i, d] = pyFmt(Math.abs(n), casas).split(".");
  return (n < 0 ? "-" : "") + i.replace(/\B(?=(\d{3})+$)/g, ".") + (d ? `,${d}` : "");
};
const dataDe = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s(iso)); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
function dataExt(iso) { const d = dataDe(iso); return d ? `${d[2]} de ${MESES[d[1] - 1]} de ${d[0]}` : ""; }
const titulo = (t) => t.toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
function nomeEmpresa(contato) {
  const n = s(contato.nome).replace(/\b(LTDA|ME|EPP|EIRELI|S\/?A)\b\.?/gi, "").replace(/^[ \-.]+|[ \-.]+$/g, "");
  return n && n === n.toUpperCase() ? titulo(n) : n;
}
const larg = (t, tam, negrito) => P.largura(t, tam, negrito);

// ------------------------------------------------------------------ peças comuns
function marca(p, x, y, wmax, hmax, empresa, fundo, alinhar = "e", nome = "") {
  const img = logo(empresa, fundo);
  if (img) {
    const h = Math.min(hmax, wmax / img.proporcao), w = h * img.proporcao;
    p.imagem(img, alinhar === "e" ? x : x + wmax - w, y + (hmax - h) / 2, w, h);
    return;
  }
  p.escrever(alinhar === "e" ? x : x + wmax, y + hmax * 0.6, (nome || s(empresa)).toUpperCase(), Math.min(hmax * 0.4, 20), true,
    fundo === "escuro" ? BRANCO : PRETO, alinhar, wmax);
}
function pagina(tit, ctx, sub = null) {
  const p = ctx.pagina();
  p.caixa(X0, 0, 64, 5, AM);                                      // marca amarela no topo, como nas notas
  marca(p, X1 - 120, 40, 120, 30, ctx.empresa, "claro", "d", ctx.empresaNome);
  p.caixa(X0, 47, 5, 27, AM);
  p.escrever(X0 + 16, 68, tit, 23, true, PRETO, "e", W - 300);
  p.escrever(X0 + 16, 88, sub || `Entrega técnica · ${ctx.codigo} · ${ctx.cliente}`, 9.5, false, CINZA, "e", W - 300);
  p.traco(X0, 99, X1, 99, LINHA, 0.6);
  // rodapé leve: traço amarelo curto, identificação em cinza e o número da página
  ctx.n += 1;
  p.traco(X0, H - 40, X1, H - 40, LINHA, 0.6);
  p.caixa(X0, H - 27, 18, 2.5, AM);
  p.escrever(X0 + 26, H - 23.5, `${ctx.empresaNome} · Entrega técnica · ${ctx.codigo} · ${ctx.cliente}`, 8, false, CINZA, "e", X1 - X0 - 80);
  p.escrever(X1, H - 23.5, String(ctx.n).padStart(2, "0"), 9, true, PRETO, "d");
  return p;
}
function foto(p, img, x, y, w, h, legenda) {                       // preenche o quadro inteiro, legenda pequena embaixo
  p.caixa(x, y, w, h, CLARO);
  if (img) p.imagem(img, x, y, w, h, true);
  else p.escrever(x + w / 2, y + h / 2, "foto não encontrada", 9, false, CINZA, "c");
  if (legenda) {
    p.caixa(x, y + h + 7, 10, 2, AM);
    p.escrever(x + 15, y + h + 12, legenda, 9, true, TEXTO, "e", w - 15);
  }
}
function destaque(p, x, y, w, linhas, tam = 11) {
  if (!linhas.length) return y;
  const h = 16 + linhas.length * tam * 1.55;
  p.caixa(x, y, 4, h, AM);
  p.caixa(x + 4, y, w - 4, h, CLARO);
  linhas.forEach(([rot, val], k) => {
    const yy = y + 12 + tam + k * tam * 1.55;
    if (rot) {
      const lr = larg(rot, tam, true);
      p.escrever(x + 14, yy, rot, tam, true, PRETO);
      p.escrever(x + 18 + lr, yy, val, tam, false, PRETO, "e", w - 30 - lr);
      return;
    }
    let t = tam;                             // coluna estreita: diminui a letra antes de cortar o texto
    while (t > 8 && larg(val, t, true) > w - 26) t -= 0.5;
    p.escrever(x + 14, yy, val, t, true, PRETO, "e", w - 26);
  });
  return y + h;
}

// ------------------------------------------------------------------ páginas
function capa(ctx, res) {
  const escura = (ARQ_LOGO[ctx.empresa.toUpperCase()] || { capaEscura: true }).capaEscura;
  const [fundo, txt, dest, rotulo, orbita2] = escura ? [PRETO, BRANCO, AM, "#9A9A92", "#3A3A36"] : [BRANCO, PRETO, AM_TXT, CINZA, LINHA];
  const p = ctx.pagina();
  p.caixa(0, 0, W, H, fundo);
  p.curva([[500, 40], [930, 0], [960, 600], [540, 560]], AM, 16);
  p.curva([[560, 90], [870, 70], [880, 520], [590, 500]], orbita2, 3);
  marca(p, 60, 50, 260, escura ? 90 : 100, ctx.empresa, escura ? "escuro" : "claro", "e", ctx.empresaNome);
  p.escrever(60, 300, "ENTREGA", 46, true, txt);
  p.escrever(60, 350, "TÉCNICA", 46, true, dest);
  if (res.kwp) p.escrever(60, 385, `Sistema fotovoltaico de ${br(res.kwp)} kWp`, 17, false, txt);
  [["CLIENTE", ctx.cliente], ["PROPOSTA", ctx.codigo], ["CONCLUSÃO", dataExt(ctx.data)]].forEach(([rot, val], k) => {
    const x = 60 + k * 215;
    p.caixa(x, 432, 3, 38, AM);
    p.escrever(x + 12, 446, rot, 8.5, true, rotulo);
    p.escrever(x + 12, 466, val || "—", 13.5, true, txt, "e", 195);
  });
  p.caixa(0, H - 8, W, 8, AM);
  return p;
}
function resumo(ctx, d, res) {
  const r = asMap(d.resumo), p = pagina("Seu sistema em números", ctx), cards = [];
  if (res.kwp) cards.push([br(res.kwp), "kWp", "potência instalada"]);
  if (num(r.placas)) cards.push([String(Math.trunc(num(r.placas))), "módulos", num(r.potencia_modulo) ? `de ${Math.trunc(num(r.potencia_modulo))} W` : "fotovoltaicos"]);
  if (res.geracao_mensal) cards.push([br(res.geracao_mensal, 0), "kWh/mês", "geração estimada"]);
  if (res.economia_mensal) cards.push([`R$ ${br(res.economia_mensal, 0)}`, "por mês", "economia estimada"]);
  const n = Math.max(cards.length, 1), cw = (X1 - X0 - 18 * (n - 1)) / n;
  cards.forEach(([valor, un, rot], k) => {
    const x = X0 + k * (cw + 18);
    p.caixa(x, 125, cw, 150, PRETO);
    p.caixa(x, 125, cw, 6, AM);
    p.escrever(x + cw / 2, 205, valor, valor.length < 8 ? 34 : 26, true, AM, "c", cw - 16);
    p.escrever(x + cw / 2, 230, un, 13, true, BRANCO, "c");
    p.escrever(x + cw / 2, 254, rot, 10, false, "#BDBDBD", "c");
  });
  const linhas = [];
  if (r.modulo) linhas.push(["Módulos: ", s(r.modulo)]);
  if (r.inversor) linhas.push(["Inversor: ", s(r.inversor)]);
  if (res.economia_anual) linhas.push(["Economia estimada no ano: ", `R$ ${br(res.economia_anual, 0)}`]);
  const y = destaque(p, X0, 300, X1 - X0, linhas, 12);
  p.paragrafo(X0, y + 18, `Valores de geração e economia são estimativas, calculadas com a irradiação solar média da região (${br(ctx.hsp, 1)} kWh/kWp por dia), ` +
    `rendimento de ${Math.trunc(ctx.pr * 100)}% e a tarifa de R$ ${br(r.tarifa, 2)}/kWh. A geração real varia com o clima e a estação do ano.`, 9.5, X1 - X0, CINZA);
  return [p];
}
const emPe = (img) => !!img && img.h > img.w * 1.05;
function secao(ctx, sec, fotos, res) {
  const paginas = [], grupos = [], ex = asMap(sec.extra), monit = sec.chave === "monitoramento";
  for (let i = 0; i < fotos.length; i += 4) grupos.push(fotos.slice(i, i + 4));
  if (!grupos.length) grupos.push([]);
  const acesso = monit ? [["Aplicativo: ", ex.app], ["Acesso: ", ex.acesso]].filter((x) => x[1]) : [];
  grupos.forEach((grupo, gi) => {
    const p = pagina(s(sec.titulo) + (gi ? " (continuação)" : ""), ctx), n = grupo.length;
    paginas.push(p);
    if (gi) {                                 // continuação: só as fotos, em grade 2 × 2
      const cw = (X1 - X0 - 20) / 2, ch = 172;
      grupo.forEach(([img, leg], k) => foto(p, img, X0 + (k % 2) * (cw + 20), Y0 + 6 + Math.floor(k / 2) * (ch + 32), cw, ch, leg));
      return;
    }
    if (n === 0) {                            // só texto: letra maior, em coluna confortável de ler
      p.caixa(X0, Y0 + 6, 5, 120, AM);
      const y = p.paragrafo(X0 + 24, Y0 + 4, s(sec.texto), 16, 560, TEXTO, 1.5, false, 14);
      destaque(p, X0 + 24, y + 22, 560, acesso, 13);
      return;
    }
    let tx;
    if (n === 1) {                            // o quadro segue o formato da foto (em pé ou deitada)
      const fw = emPe(grupo[0][0]) ? 290 : 440;
      foto(p, grupo[0][0], X0, Y0 + 6, fw, 370, grupo[0][1]);
      tx = fw + 32;
    } else if (n === 2 && !grupo.some((g) => emPe(g[0]))) {      // duas deitadas: uma sobre a outra
      grupo.forEach(([img, leg], k) => foto(p, img, X0, Y0 + 6 + k * 196, 400, 168, leg));
      tx = 432;
    } else if (n === 2) {
      grupo.forEach(([img, leg], k) => foto(p, img, X0 + k * 262, Y0 + 6, 246, 370, leg));
      tx = 540;
    } else {
      grupo.forEach(([img, leg], k) => foto(p, img, X0 + (k % 2) * 228, Y0 + 6 + Math.floor(k / 2) * 200, 212, 168, leg));
      tx = 474;
    }
    const x = X0 + tx + 14, w = X1 - X0 - tx - 14;
    p.caixa(X0 + tx, Y0 + 8, 3, 22, AM);
    const y = p.paragrafo(x, Y0 + 4, s(sec.texto), 12.5, w, TEXTO, 1.45, false, 16);
    const linhas = sec.chave === "paineis" && res.kwp
      ? [["", `${Math.trunc(num(ctx.placas))} módulos de ${Math.trunc(num(ctx.pot))} W = ${br(res.kwp)} kWp`]] : acesso;
    destaque(p, x, y + 16, w, linhas, 11.5);
  });
  return paginas;
}
function materiais(ctx, itens) {
  const paginas = [], porCol = 17, lc = (X1 - X0 - 24) / 2;
  for (let i = 0; i < Math.max(itens.length, 1); i += porCol * 2) {
    const p = pagina("Materiais utilizados", ctx), bloco = itens.slice(i, i + porCol * 2);
    for (let c = 0; c < 2; c++) {
      const col = bloco.slice(c * porCol, (c + 1) * porCol);
      if (!col.length) continue;
      const x = X0 + c * (lc + 24);
      p.caixa(x, Y0, lc, 24, PRETO);
      p.escrever(x + 12, Y0 + 16, "ITEM", 9.5, true, AM);
      p.escrever(x + lc - 12, Y0 + 16, "QUANTIDADE", 9.5, true, AM, "d");
      col.forEach((it, k) => {
        const y = Y0 + 24 + k * 21, q = num(it.qtd);
        if (k % 2) p.caixa(x, y, lc, 21, CLARO);
        p.escrever(x + 12, y + 14.5, it.nome, 10, false, PRETO, "e", lc - 130);
        p.escrever(x + lc - 12, y + 14.5, br(q, Number.isInteger(q) ? 0 : 2) + (it.un ? ` ${it.un}` : ""), 10, true, PRETO, "d");
      });
    }
    if (!itens.length) p.escrever(X0, Y0 + 20, "Nenhum material registrado para este projeto.", 11, false, CINZA);
    paginas.push(p);
  }
  return paginas;
}
function garantias(ctx, d) {
  const gs = asList(d.garantias).filter((g) => s(g.item).trim());
  if (!gs.length) return [];
  const p = pagina("Garantias", ctx, "Prazos de garantia e números de série dos equipamentos do seu sistema"), l = X1 - X0;
  const cols = [[X0, 300, "EQUIPAMENTO"], [X0 + 300, 130, "GARANTIA"], [X0 + 430, l - 430, "NÚMERO DE SÉRIE"]];
  p.caixa(X0, Y0, l, 26, PRETO);
  for (const [x, , rot] of cols) p.escrever(x + 12, Y0 + 17, rot, 9.5, true, AM);
  let y = Y0 + 26;
  gs.slice(0, 12).forEach((g, k) => {
    if (k % 2) p.caixa(X0, y, l, 30, CLARO);
    p.escrever(cols[0][0] + 12, y + 19, g.item, 11, true, PRETO, "e", cols[0][1] - 20);
    p.escrever(cols[1][0] + 12, y + 19, g.prazo || "—", 11, false, PRETO, "e", cols[1][1] - 20);
    p.escrever(cols[2][0] + 12, y + 19, g.serie || "—", 9.5, false, CINZA, "e", cols[2][1] - 20);
    y += 30;
  });
  p.paragrafo(X0, y + 22, "A garantia dos equipamentos é do fabricante, contada a partir da instalação. Guarde este documento e as notas fiscais: são pedidos para " +
    "acionar a garantia. A garantia da instalação cobre a mão de obra e os serviços executados pela nossa equipe.", 10, l, CINZA);
  return [p];
}
function manutencao(ctx, d) {
  const p = pagina("Calendário de manutenção", ctx, "Sugestão de manutenção preventiva para o seu sistema render sempre o máximo");
  const hoje = new Date(), base = dataDe(d.data) || [hoje.getFullYear(), hoje.getMonth() + 1, 1];
  const meses = Math.trunc(num(d.manutencao_meses)) || 6, y = 190, passo = (X1 - X0 - 80) / 3;
  p.traco(X0 + 40, y, X1 - 40, y, "#D6D6D6", 3);
  for (let k = 0; k < 4; k++) {
    const t = base[1] - 1 + meses * (k + 1), m = MESES[t % 12], cx = X0 + 40 + k * passo;
    p.circulo(cx, y, 20, k ? PRETO : AM);
    p.escrever(cx, y + 5, `${k + 1}ª`, 12, true, k ? AM : PRETO, "c");
    p.escrever(cx, y + 44, `${m[0].toUpperCase()}${m.slice(1)} de ${base[0] + Math.floor(t / 12)}`, 12, true, PRETO, "c");
    p.escrever(cx, y + 60, "revisão e limpeza", 9.5, false, CINZA, "c");
  }
  p.escrever(X0, 300, "O que é feito em cada visita", 14, true, PRETO);
  ctx.checklist.forEach((item, k) => {
    const x = X0 + (k % 2) * 360, yy = 324 + Math.floor(k / 2) * 30;
    p.caixa(x, yy, 16, 16, AM);
    p.traco(x + 4, yy + 8, x + 7, yy + 12, PRETO, 1.8);
    p.traco(x + 7, yy + 12, x + 13, yy + 4, PRETO, 1.8);
    p.escrever(x + 26, yy + 12.5, item, 11.5, false, PRETO, "e", 320);
  });
  p.paragrafo(X0, 440, `Datas sugeridas a partir da conclusão da obra (${dataExt(d.data)}), a cada ${meses} meses. ` +
    "Sistemas limpos e revisados geram mais e duram mais. Fale com a nossa equipe para agendar.", 10, X1 - X0, CINZA);
  return [p];
}
function fiscais(ctx, notas, anexas, lerFoto) {
  const paginas = [], lista = [];
  let soNoPdf = false;
  for (const n of notas) {
    if (!n.xml_path || !fs.existsSync(n.xml_path)) continue;
    if (ctx.ppt) { lista.push(n.rotulo); soNoPdf = true; continue; }        // DANFE/DANFSe é desenho de PDF: no PPT só a lista
    try {
      const xml = fs.readFileSync(n.xml_path, "utf8");
      const pgs = n.tipo === "NFE" ? P.paginasDanfe(xml) : P.paginasDanfse(xml);
      lista.push(n.rotulo);
      paginas.push(...pgs);
    } catch { /* XML ilegível: a nota fica fora da entrega */ }
  }
  for (const a of anexas) {
    const imgs = asList(a.paginas).map(lerFoto).filter(Boolean);
    if (!imgs.length) continue;
    lista.push(a.titulo || "Nota fiscal");
    for (const img of imgs) {
      // no PPT todos os slides têm o mesmo tamanho (paisagem): a nota em pé fica inteira, centralizada
      const pg = ctx.pagina(img.h >= img.w && !ctx.ppt ? [H, W] : [W, H]);
      pg.imagem(img, 18, 18, pg.tamanho[0] - 36, pg.tamanho[1] - 36);
      paginas.push(pg);
    }
  }
  if (!lista.length) return [];
  const c = pagina("Documentos fiscais", ctx, soNoPdf ? "As notas fiscais do seu projeto, na versão em PDF desta entrega" : "As notas fiscais do seu projeto, nas próximas páginas");
  lista.forEach((rot, k) => {
    const y = Y0 + 10 + k * 46;
    c.caixa(X0, y, 360, 36, CLARO);
    c.caixa(X0, y, 5, 36, AM);
    c.escrever(X0 + 18, y + 23, rot, 13, true, PRETO, "e", 330);
  });
  return [c, ...paginas];
}
function conclusao(ctx, d, lerFoto) {
  const p = pagina("Conclusão", ctx), recs = asList(d.recomendacoes).filter((r) => s(r).trim());
  let y = p.paragrafo(X0, Y0, s(d.conclusao), 13, X1 - X0, TEXTO);
  if (recs.length) {
    p.escrever(X0, y + 30, "Recomendações", 14, true, PRETO);
    y += 44;
    recs.slice(0, 5).forEach((r, k) => {
      p.circulo(X0 + 11, y + 11, 11, AM);
      p.escrever(X0 + 11, y + 15, String(k + 1), 10, true, PRETO, "c");
      y = Math.max(p.paragrafo(X0 + 32, y + 1, s(r), 11.5, X1 - X0 - 40, TEXTO), y + 24) + 8;
    });
  }
  const yy = Math.max(y + 20, 400), xs = X1 - 300, assin = d.assinatura ? lerFoto(d.assinatura) : null;
  p.escrever(X0, yy + 40, `Sorocaba, ${dataExt(d.data)}`, 12, false, PRETO);
  if (assin) p.imagem(assin, xs + 40, yy - 20, 220, 56);
  p.traco(xs, yy + 40, X1, yy + 40, PRETO, 0.8);
  p.escrever(xs + 150, yy + 54, ctx.empresaNome, 10, true, PRETO, "c");
  if (d.engenheiro) p.escrever(xs + 150, yy + 67, d.engenheiro + (d.crea ? ` · CREA ${d.crea}` : ""), 9.5, false, CINZA, "c");
  return [p];
}
// Aceite feito no app de campo: declaração, assinatura do cliente (ou o motivo da ausência) e a de quem fez a entrega.
function aceite(ctx, d, lerFoto) {
  const a = asMap(d.aceite);
  if (!a.assinatura_tecnico && !a.assinatura_cliente && !a.ausente) return [];
  const p = pagina("Aceite do cliente", ctx), em = s(a.em);
  p.caixa(X0, Y0, 4, 70, AM);
  p.caixa(X0 + 4, Y0, X1 - X0 - 4, 70, CLARO);
  p.paragrafo(X0 + 20, Y0 + 18, s(a.declaracao), 13, X1 - X0 - 40, PRETO);
  const quando = em.length >= 16 ? `${dataExt(em)}, às ${em.slice(11, 16)}` : dataExt(em);
  p.escrever(X0, Y0 + 100, quando ? `Entrega feita em ${quando}.` : "", 11, false, CINZA);
  const assinatura = (x, arq, linha1, linha2) => {
    const l = 330, alt = 120, ya = 250, img = arq ? lerFoto(arq) : null;
    if (img) {
      const h = Math.min(alt, l / img.proporcao), w = h * img.proporcao;
      p.imagem(img, x + (l - w) / 2, ya + alt - h, w, h);
    }
    p.traco(x, ya + alt + 6, x + l, ya + alt + 6, PRETO, 0.8);
    p.escrever(x + l / 2, ya + alt + 24, linha1, 11.5, true, PRETO, "c", l);
    p.escrever(x + l / 2, ya + alt + 40, linha2, 9.5, false, CINZA, "c", l);
  };
  const xe = X0 + 20;
  if (a.ausente) {
    p.caixa(xe, 250, 330, 120, CLARO);
    p.caixa(xe, 250, 4, 120, AM);
    p.escrever(xe + 18, 280, "Cliente ausente no momento da entrega", 12, true, PRETO, "e", 300);
    p.paragrafo(xe + 18, 296, `Motivo: ${a.motivo || "-"}`, 10.5, 300, TEXTO);
  } else assinatura(xe, a.assinatura_cliente, a.cliente_nome || ctx.cliente, "Cliente");
  assinatura(X1 - 350, a.assinatura_tecnico, a.tecnico_nome || "Responsável pela entrega", `Responsável pela entrega · ${ctx.empresaNome}`);
  return [p];
}
function fone(v) {
  const d = s(v).replace(/\D/g, "");
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : s(v);
}
function obrigado(ctx, contato) {
  const p = ctx.pagina();
  p.caixa(0, 0, W, H, PRETO);
  p.curva([[480, 30], [900, -10], [930, 620], [520, 580]], AM, 12);
  p.curva([[540, 80], [850, 60], [870, 540], [570, 520]], "#3A3A36", 3);
  p.escrever(60, 150, "Obrigado por escolher a", 30, true, BRANCO);
  p.escrever(60, 190, `${ctx.empresaNome}!`, 30, true, AM, "e", 470);
  p.paragrafo(60, 220, "Parabéns por investir em energia limpa e em economia. Conte com a gente para manter o seu sistema gerando sempre o máximo.", 14, 420, "#D9D7CF");
  let y = 330;
  for (const [rot, val] of [["Telefone", fone(contato.telefone)], ["E-mail", contato.email], ["Site", contato.site], ["Instagram", contato.instagram]]) {
    if (!val) continue;
    p.caixa(60, y - 8, 3, 30, AM);
    p.escrever(72, y, rot.toUpperCase(), 8.5, true, "#9A9A92");
    p.escrever(72, y + 17, val, 13, true, BRANCO, "e", 400);
    y += 40;
  }
  let wpp = s(contato.whatsapp).replace(/\D/g, "");
  if (wpp) {
    if (!wpp.startsWith("55")) wpp = `55${wpp}`;
    const url = `https://wa.me/${wpp}`, lado = 190, x = W - lado - 110, yq = 150;
    p.caixa(x - 18, yq - 18, lado + 36, lado + 80, BRANCO);
    p.caixa(x - 18, yq - 18, lado + 36, 4, AM);
    p.qr(x, yq, lado, P.qrGerar(url), PRETO);
    p.link(x, yq, lado, lado, url);
    p.escrever(x + lado / 2, yq + lado + 26, "Fale com a gente no WhatsApp", 11.5, true, PRETO, "c");
    p.escrever(x + lado / 2, yq + lado + 44, fone(wpp.slice(2)), 11, false, CINZA, "c");
  }
  const topo = Math.max(y + 6, H - 140);                  // logo embaixo, sem encostar nos contatos
  marca(p, 60, topo, 220, Math.min(100, H - 30 - topo), ctx.empresa, "escuro", "e", ctx.empresaNome);
  p.caixa(0, H - 8, W, 8, AM);
  return p;
}

// ------------------------------------------------------------------ montagem
// tudo = entrega.obter(); res = resumoCalculado; caminhoFoto(nome) -> caminho no disco (nome conferido); formato "pdf" | "pptx"
function montar(tudo, res, caminhoFoto, formato = "pdf") {
  const ppt = formato === "pptx", d = tudo.dados, proj = tudo.projeto, contato = asMap(tudo.contato);
  const ctx = {
    ppt, pagina: (t) => (ppt ? new PaginaPPT(t) : new P.PaginaRica(t || [W, H])), codigo: proj.codigo, cliente: proj.cliente, empresa: s(proj.empresa),
    data: d.data, n: 0, empresaNome: nomeEmpresa(contato) || titulo(s(proj.empresa)), hsp: tudo.estimativa.hsp, pr: tudo.estimativa.pr,
    checklist: tudo.checklist, placas: asMap(d.resumo).placas, pot: asMap(d.resumo).potencia_modulo,
  };
  const cache = new Map();
  const lerFoto = (nome) => {
    if (!cache.has(nome)) {
      let img = null;
      try { img = new P.Imagem(fs.readFileSync(caminhoFoto(nome))); } catch { /* foto não encontrada */ }
      cache.set(nome, img);
    }
    return cache.get(nome);
  };
  const paginas = [capa(ctx, res)];
  if (res.kwp || asMap(d.resumo).inversor) paginas.push(...resumo(ctx, d, res));
  for (const sec of asList(d.secoes)) {
    if (sec.oculta) continue;
    const fotos = asList(sec.fotos).filter((f) => f.arquivo).map((f) => [lerFoto(f.arquivo), s(f.legenda)]);
    if (fotos.length || s(sec.texto).trim()) paginas.push(...secao(ctx, sec, fotos, res));
  }
  const ocultos = new Set(asList(d.materiais_ocultos).map(String)), ocultas = new Set(asList(d.nfs_ocultas).map(String));
  paginas.push(...materiais(ctx, [...asList(tudo.materiais_estoque).filter((m) => !ocultos.has(String(m.item_id))),
    ...asList(d.materiais_extra).filter((m) => s(m.nome).trim() && num(m.qtd) > 0)]));
  paginas.push(...garantias(ctx, d), ...manutencao(ctx, d));
  paginas.push(...fiscais(ctx, asList(tudo.notas).filter((n) => !ocultas.has(String(n.id))), asList(d.nfs_anexas), lerFoto));
  paginas.push(...conclusao(ctx, d, lerFoto), ...aceite(ctx, d, lerFoto), obrigado(ctx, contato));
  const nome = `Entrega Técnica ${proj.codigo} - ${proj.cliente}`;
  return ppt ? montarPptx(paginas, nome) : P.montarRico(paginas, nome);
}

module.exports = { montar, DESIGN };
