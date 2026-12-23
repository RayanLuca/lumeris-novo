"use strict";
// PowerPoint (.pptx) da entrega técnica, editável: o mesmo desenho do PDF (entrega-pdf.js). PaginaPPT tem os mesmos métodos
// da PaginaRica (fiscal-pdf.js): textos viram caixas editáveis (Arial), fotos viram imagens com o recorte do próprio
// PowerPoint e formas viram formas. O arquivo é um ZIP com o XML mínimo do formato (OOXML / ECMA-376).
const zlib = require("zlib");
const { cortar, largura, quebrar, limitar, Imagem } = require("./fiscal-pdf");
const { crc32, zipGerar } = require("./entrega-arquivos");

const PAISAGEM = [841.89, 595.28];
const FONTE = "Arial";
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const CAB = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const emu = (v) => Math.round(v * 12700);        // 1 ponto = 12700 EMU
const cor6 = (c) => c.replace(/^#+/, "").toUpperCase().slice(0, 6);
const esc = (t) => [...String(t)].filter((c) => c === "\t" || c.codePointAt(0) >= 32).join("")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const preenche = (c) => (c ? `<a:solidFill><a:srgbClr val="${cor6(c)}"/></a:solidFill>` : "<a:noFill/>");
const contorno = (c, larg) => (c ? `<a:ln w="${emu(larg)}" cap="rnd">${preenche(c)}</a:ln>` : "<a:ln><a:noFill/></a:ln>");
const geometria = (n) => `<a:prstGeom prst="${n}"><a:avLst/></a:prstGeom>`;

// PNG cinza de 8 bits do QR Code, para virar imagem no slide
function pngQr(matriz, px = 8) {
  const lado = matriz.length * px, linhas = [];
  for (const linha of matriz) {
    const l = Buffer.concat([Buffer.from([0]), ...linha.map((v) => Buffer.alloc(px, v ? 0 : 255))]);
    for (let k = 0; k < px; k++) linhas.push(l);
  }
  const bloco = (tipo, dados) => {
    const n = Buffer.alloc(4), c = Buffer.alloc(4), corpo = Buffer.concat([Buffer.from(tipo, "latin1"), dados]);
    n.writeUInt32BE(dados.length);
    c.writeUInt32BE(crc32(corpo));
    return Buffer.concat([n, corpo, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(lado, 0);
  ihdr.writeUInt32BE(lado, 4);
  ihdr[8] = 8;
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), bloco("IHDR", ihdr), bloco("IDAT", zlib.deflateSync(Buffer.concat(linhas))), bloco("IEND", Buffer.alloc(0))]);
}

// Um slide. Coordenadas em pontos, y de cima para baixo (como na PaginaRica).
class PaginaPPT {
  constructor(tamanho = PAISAGEM) { this.tamanho = tamanho; this.itens = []; this._id = 1; }
  _xfrm(x, y, w, h, extra = "") {
    return `<a:xfrm${extra}><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${Math.max(emu(w), 0)}" cy="${Math.max(emu(h), 0)}"/></a:xfrm>`;
  }
  _forma(nome, x, y, w, h, geom, fundo, linha, extra = "", clique = "") {
    const i = ++this._id;
    return `<p:sp><p:nvSpPr><p:cNvPr id="${i}" name="${nome} ${i}">${clique}</p:cNvPr><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
      `<p:spPr>${this._xfrm(x, y, w, h, extra)}${geom}${fundo}${linha}</p:spPr></p:sp>`;
  }
  _add(xml) { this.itens.push({ xml }); }
  caixa(x, y, w, h, cor, borda = null, larg = 0.8) {
    this._add(this._forma("Retângulo", x, y, w, h, geometria("rect"), preenche(cor), contorno(borda, larg)));
  }
  traco(x1, y1, x2, y2, cor = "#000000", larg = 1) {
    this._add(this._forma("Linha", Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1), geometria("line"),
      "<a:noFill/>", contorno(cor, larg), (x2 - x1) * (y2 - y1) < 0 ? ' flipV="1"' : ""));
  }
  curva(pontos, cor, larg = 6) {
    const xs = pontos.map((p) => p[0]), ys = pontos.map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys);
    const w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
    const pt = pontos.map(([px, py]) => `<a:pt x="${emu(px - x0)}" y="${emu(py - y0)}"/>`);
    this._add(this._forma("Arco", x0, y0, w, h, '<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst>' +
      `<a:path w="${emu(w)}" h="${emu(h)}" fill="none"><a:moveTo>${pt[0]}</a:moveTo><a:cubicBezTo>${pt.slice(1).join("")}</a:cubicBezTo></a:path></a:pathLst></a:custGeom>`,
    "<a:noFill/>", contorno(cor, larg)));
  }
  circulo(cx, cy, r, cor) {
    this._add(this._forma("Círculo", cx - r, cy - r, 2 * r, 2 * r, geometria("ellipse"), preenche(cor), contorno(null)));
  }
  _caixaTexto(x, y, w, h, paragrafos, quebra) {
    const i = ++this._id;
    return `<p:sp><p:nvSpPr><p:cNvPr id="${i}" name="Texto ${i}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
      `<p:spPr>${this._xfrm(x, y, w, h)}${geometria("rect")}<a:noFill/></p:spPr>` +
      `<p:txBody><a:bodyPr wrap="${quebra}" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>${paragrafos}</p:txBody></p:sp>`;
  }
  _par(txt, tam, negrito, cor, algn, espaco = 0) {
    const sz = Math.round(tam * 100);
    const lin = espaco ? `<a:lnSpc><a:spcPts val="${Math.round(espaco * 100)}"/></a:lnSpc>` : "";
    const run = txt ? `<a:r><a:rPr lang="pt-BR" sz="${sz}" b="${negrito ? 1 : 0}" dirty="0">${preenche(cor)}<a:latin typeface="${FONTE}"/><a:cs typeface="${FONTE}"/></a:rPr><a:t>${esc(txt)}</a:t></a:r>`
      : `<a:endParaRPr lang="pt-BR" sz="${sz}"/>`;
    return `<a:p><a:pPr algn="${algn}">${lin}</a:pPr>${run}</a:p>`;
  }
  // uma linha com a base em y (igual ao PDF): corta com "…" se passar de maxw
  escrever(x, y, txt0, tam = 10, negrito = false, cor = "#1E1E1E", alinhar = "e", maxw = null) {
    let txt = String(txt0 ?? "");
    if (maxw) txt = cortar(txt, tam, maxw, negrito);
    if (!txt) return;
    const w = largura(txt, tam, negrito) + tam * 0.6;
    const bx = alinhar === "d" ? x - w : alinhar === "c" ? x - w / 2 : x;
    this._add(this._caixaTexto(bx, y - tam * 0.905, w, tam * 1.2, this._par(txt, tam, negrito, cor, { d: "r", c: "ctr" }[alinhar] || "l"), "none"));
  }
  // uma caixa só por parágrafo (fica fácil de editar); devolve o mesmo y do PDF
  paragrafo(x, y, txt, tam, maxw, cor = "#333333", entre = 1.45, negrito = false, maxLinhas = null) {
    const todas = quebrar(txt, tam, maxw, negrito), linhas = limitar(todas, maxLinhas);
    const corpo = linhas === todas ? String(txt || "").replace(/\r/g, "") : linhas.join(" ");
    if (corpo.trim()) {
      const pars = corpo.split("\n").map((t) => this._par(t, tam, negrito, cor, "l", tam * entre)).join("");
      // com espaçamento exato, o PowerPoint põe a 1ª base em ~0,8 do espaço: acerta para cair em y + tam
      this._add(this._caixaTexto(x, y + tam - tam * entre * 0.8, maxw + 2, linhas.length * tam * entre + tam * 0.4, pars, "square"));
    }
    return y + tam + linhas.length * tam * entre;
  }
  imagem(img, x, y, w, h, cobrir = false) {
    const e = (cobrir ? Math.max : Math.min)(w / img.w, h / img.h), dw = img.w * e, dh = img.h * e;
    let recorte = "", caixa = [x + (w - dw) / 2, y + (h - dh) / 2, dw, dh];
    if (cobrir) {                                // recorte do próprio PowerPoint: dá para reposicionar a foto depois
      const cx = Math.trunc(Math.max(0, (1 - w / dw) / 2) * 100000), cy = Math.trunc(Math.max(0, (1 - h / dh) / 2) * 100000);
      recorte = `<a:srcRect l="${cx}" t="${cy}" r="${cx}" b="${cy}"/>`;
      caixa = [x, y, w, h];
    }
    const i = ++this._id;
    this.itens.push({ img, xml: `<p:pic><p:nvPicPr><p:cNvPr id="${i}" name="Imagem ${i}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
      `<p:blipFill><a:blip r:embed="{RID}"/>${recorte}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${this._xfrm(...caixa)}${geometria("rect")}</p:spPr></p:pic>` });
  }
  qr(x, y, lado, matriz) { this.imagem(new Imagem(pngQr(matriz)), x, y, lado, lado); }
  link(x, y, w, h, url) {
    this.itens.push({ url, xml: this._forma("Link", x, y, w, h, geometria("rect"), "<a:noFill/>", "<a:ln><a:noFill/></a:ln>", "", '<a:hlinkClick r:id="{RID}"/>') });
  }
}

// ------------------------------------------------------------------ pacote
const GRUPO = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/>' +
  '<a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const rels = (lista) => `${CAB}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${lista.map(([id, tipo, alvo, modo = ""]) =>
  `<Relationship Id="${id}" Type="${tipo}" Target="${esc(alvo).replace(/"/g, "&quot;")}"${modo}/>`).join("")}</Relationships>`;
function tema() {
  const cores = { dk1: "0D0C0A", lt1: "FFFFFF", dk2: "14130F", lt2: "F3F4F0", accent1: "FBBF07", accent2: "9A7000", accent3: "76766D",
    accent4: "2F5D7C", accent5: "26774A", accent6: "E2E0D8", hlink: "2F5D7C", folHlink: "76766D" };
  const clr = Object.entries(cores).map(([k, v]) => `<a:${k}><a:srgbClr val="${v}"/></a:${k}>`).join("");
  const fonte = `<a:latin typeface="${FONTE}"/><a:ea typeface=""/><a:cs typeface=""/>`;
  const cheio = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>', tres = (x) => x.repeat(3);
  return `${CAB}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Lumeris"><a:themeElements><a:clrScheme name="Lumeris">${clr}</a:clrScheme>` +
    `<a:fontScheme name="Lumeris"><a:majorFont>${fonte}</a:majorFont><a:minorFont>${fonte}</a:minorFont></a:fontScheme>` +
    `<a:fmtScheme name="Lumeris"><a:fillStyleLst>${tres(cheio)}</a:fillStyleLst><a:lnStyleLst>${tres(`<a:ln w="6350">${cheio}</a:ln>`)}</a:lnStyleLst>` +
    `<a:effectStyleLst>${tres("<a:effectStyle><a:effectLst/></a:effectStyle>")}</a:effectStyleLst><a:bgFillStyleLst>${tres(cheio)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}

// O .pptx (Buffer) com um slide por página, todas no tamanho da primeira (paisagem).
function montarPptx(paginas, titulo = "Documento") {
  const [W, H] = paginas.length ? paginas[0].tamanho : PAISAGEM, n = paginas.length;
  const arqs = {}, midias = new Map(), tipos = [];
  paginas.forEach((pg, k) => {
    const lista = [["rId1", `${REL}slideLayout`, "../slideLayouts/slideLayout1.xml"]], usadas = new Map(), corpo = [];
    for (const item of pg.itens) {
      if (item.img) {
        if (!midias.has(item.img)) midias.set(item.img, `image${midias.size + 1}.${item.img.original[0] === 0xFF ? "jpeg" : "png"}`);
        const nome = midias.get(item.img);
        if (!usadas.has(nome)) {
          usadas.set(nome, `rId${lista.length + 1}`);
          lista.push([usadas.get(nome), `${REL}image`, `../media/${nome}`]);
        }
        corpo.push(item.xml.replace("{RID}", usadas.get(nome)));
      } else if (item.url) {
        const id = `rId${lista.length + 1}`;
        lista.push([id, `${REL}hyperlink`, item.url, ' TargetMode="External"']);
        corpo.push(item.xml.replace("{RID}", id));
      } else corpo.push(item.xml);
    }
    arqs[`ppt/slides/slide${k + 1}.xml`] = `${CAB}<p:sld ${NS}><p:cSld><p:spTree>${GRUPO}${corpo.join("")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
    arqs[`ppt/slides/_rels/slide${k + 1}.xml.rels`] = rels(lista);
    tipos.push(`<Override PartName="/ppt/slides/slide${k + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);
  });
  const nums = paginas.map((_, k) => k + 1);
  arqs["ppt/presentation.xml"] = `${CAB}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
    `<p:sldIdLst>${nums.map((k) => `<p:sldId id="${255 + k}" r:id="rId${k + 2}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${emu(W)}" cy="${emu(H)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  arqs["ppt/_rels/presentation.xml.rels"] = rels([["rId1", `${REL}slideMaster`, "slideMasters/slideMaster1.xml"], ["rId2", `${REL}theme`, "theme/theme1.xml"],
    ...nums.map((k) => [`rId${k + 2}`, `${REL}slide`, `slides/slide${k}.xml`]),
    [`rId${n + 3}`, `${REL}presProps`, "presProps.xml"], [`rId${n + 4}`, `${REL}viewProps`, "viewProps.xml"], [`rId${n + 5}`, `${REL}tableStyles`, "tableStyles.xml"]]);
  const acentos = [1, 2, 3, 4, 5, 6].map((k) => `accent${k}="accent${k}"`).join(" ");
  arqs["ppt/slideMasters/slideMaster1.xml"] = `${CAB}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>` +
    `<p:spTree>${GRUPO}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" ${acentos} hlink="hlink" folHlink="folHlink"/>` +
    '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles>' +
    [["title", 3200], ["body", 1800], ["other", 1800]].map(([k, t]) => `<p:${k}Style><a:lvl1pPr><a:defRPr sz="${t}"/></a:lvl1pPr></p:${k}Style>`).join("") + "</p:txStyles></p:sldMaster>";
  arqs["ppt/slideMasters/_rels/slideMaster1.xml.rels"] = rels([["rId1", `${REL}slideLayout`, "../slideLayouts/slideLayout1.xml"], ["rId2", `${REL}theme`, "../theme/theme1.xml"]]);
  arqs["ppt/slideLayouts/slideLayout1.xml"] = `${CAB}<p:sldLayout ${NS} preserve="1"><p:cSld name="Em branco"><p:spTree>${GRUPO}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
  arqs["ppt/slideLayouts/_rels/slideLayout1.xml.rels"] = rels([["rId1", `${REL}slideMaster`, "../slideMasters/slideMaster1.xml"]]);
  arqs["ppt/theme/theme1.xml"] = tema();
  arqs["ppt/presProps.xml"] = `${CAB}<p:presentationPr ${NS}/>`;
  arqs["ppt/viewProps.xml"] = `${CAB}<p:viewPr ${NS}/>`;
  arqs["ppt/tableStyles.xml"] = `${CAB}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`;
  arqs["docProps/core.xml"] = `${CAB}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
    `xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(titulo)}</dc:title><dc:creator>Lumeris</dc:creator></cp:coreProperties>`;
  arqs["docProps/app.xml"] = `${CAB}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Lumeris</Application><Slides>${n}</Slides></Properties>`;
  arqs["_rels/.rels"] = rels([["rId1", `${REL}officeDocument`, "ppt/presentation.xml"],
    ["rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"], ["rId3", `${REL}extended-properties`, "docProps/app.xml"]]);
  const doc = (p, t) => `<Override PartName="/${p}" ContentType="application/vnd.openxmlformats-officedocument.${t}+xml"/>`;
  const tiposXml = `${CAB}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    '<Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/>' +
    doc("ppt/presentation.xml", "presentationml.presentation.main") + doc("ppt/slideMasters/slideMaster1.xml", "presentationml.slideMaster") +
    doc("ppt/slideLayouts/slideLayout1.xml", "presentationml.slideLayout") + doc("ppt/theme/theme1.xml", "theme") + doc("ppt/presProps.xml", "presentationml.presProps") +
    doc("ppt/viewProps.xml", "presentationml.viewProps") + doc("ppt/tableStyles.xml", "presentationml.tableStyles") +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' + doc("docProps/app.xml", "extended-properties") + `${tipos.join("")}</Types>`;
  return zipGerar([{ nome: "[Content_Types].xml", dados: tiposXml }, ...Object.entries(arqs).map(([nome, dados]) => ({ nome, dados })),
    ...[...midias].map(([img, nome]) => ({ nome: `ppt/media/${nome}`, dados: img.original }))]);
}

module.exports = { PaginaPPT, montarPptx };
