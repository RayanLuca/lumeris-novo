"use strict";
// PDF das notas igual ao do Financeiro do notebook (danfe.py, danfse.py, pdfdoc.py, nota_marca.py,
// qrcode_mini.py): DANFE da NF-e, DANFSe da NFS-e, resumo da NF-e recebida sem XML e o visual da marca
// (logo, cores e QR Code) nas notas emitidas. O PDF é escrito à mão, sem biblioteca, e sai com os mesmos
// bytes do notebook para o mesmo XML (teste fiscal-pdf-paridade). Toda conta e todo número seguem o Python:
// mesma ordem das operações em ponto flutuante e formatação "%.2f" com o arredondamento do Python.
const fs = require("fs");
const zlib = require("zlib");
const path = require("path");
const { pyFmt } = require("./fiscal-regras");

const A4 = [595.28, 841.89];
const MARGEM = 18;
const NS_NFE = "http://www.portalfiscal.inf.br/nfe";

// ------------------------------------------------------------------ números como o Python ("%.Nf", "{:,.Nf}", str)
function f(x, casas) {
  const v = Number(x);
  const neg = v < 0 || Object.is(v, -0);
  return (neg ? "-" : "") + pyFmt(Math.abs(v), casas);
}
function pyFloat(v) {
  // float(v) do Python: None/""/texto inválido -> null (o chamador trata como erro)
  if (v === null || v === undefined || typeof v === "boolean") return null;
  if (typeof v === "number") return v;
  const t = String(v).trim();
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(t)) {
    if (/^[+-]?(inf|infinity)$/i.test(t)) return t.startsWith("-") ? -Infinity : Infinity;
    if (/^[+-]?nan$/i.test(t)) return NaN;
    return null;
  }
  return Number(t);
}
const cps = (s) => Array.from(String(s));

// ------------------------------------------------------------------ larguras da Helvetica (AFM)
const _W = {};
{
  const chars = " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~";
  const larg = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, ...Array(10).fill(556),
    278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556,
    278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
    260, 334, 584];
  cps(chars).forEach((c, i) => { _W[c] = larg[i]; });
}
const _DE = "ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñºª°";
const _PARA = "AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucnoao";
const _SEM_ACENTO = {};
cps(_DE).forEach((c, i) => { _SEM_ACENTO[c] = _PARA[i]; });
function largura(txt, tam, negrito = false) {
  let w = 0;
  for (const c of String(txt)) {
    if (c in _W) w += _W[c];
    else { const s = _SEM_ACENTO[c] || c; w += s in _W ? _W[s] : 556; }
  }
  return w * tam / 1000 * (negrito ? 1.04 : 1.0);
}
function cortar(txt, tam, maxw, negrito = false) {
  let t = cps(txt || "");
  if (largura(t.join(""), tam, negrito) <= maxw) return t.join("");
  while (t.length && largura(t.join("") + "…", tam, negrito) > maxw) t = t.slice(0, -1);
  return t.join("") + "…";
}
function quebrar(txt, tam, maxw, negrito = false) {
  const out = [];
  for (const par of String(txt || "").replace(/\r/g, "").split("\n")) {
    let linha = "";
    for (let p of par.split(" ")) {
      const t = linha ? `${linha} ${p}` : p;
      if (largura(t, tam, negrito) <= maxw) { linha = t; continue; }
      if (linha) out.push(linha);
      while (largura(p, tam, negrito) > maxw) {
        const a = cps(p);
        let k = a.length;
        while (k > 1 && largura(a.slice(0, k).join(""), tam, negrito) > maxw) k -= 1;
        out.push(a.slice(0, k).join(""));
        p = a.slice(k).join("");
      }
      linha = p;
    }
    out.push(linha);
  }
  return out;
}

// ------------------------------------------------------------------ Code 128-C
const _C128 = ("212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 " +
  "123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 " +
  "232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 " +
  "313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 " +
  "111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 " +
  "111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 " +
  "114311 411113 411311 113141 114131 311141 411131 211412 211214 211232").split(" ");
function code128c(digitos) {
  let d = String(digitos).replace(/\D/g, "");
  if (d.length % 2) d = "0" + d;
  const vals = [105];
  for (let i = 0; i < d.length; i += 2) vals.push(Number(d.slice(i, i + 2)));
  let soma = vals[0];
  for (let i = 1; i < vals.length; i++) soma += vals[i] * i;
  vals.push(soma % 103);
  return vals.map((v) => _C128[v]).join("") + "2331112";
}

// ------------------------------------------------------------------ texto no PDF (cp1252, como str.encode("cp1252", "replace"))
const CP1252_EXTRA = { "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88, "‰": 0x89,
  "Š": 0x8A, "‹": 0x8B, "Œ": 0x8C, "Ž": 0x8E, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96,
  "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9A, "›": 0x9B, "œ": 0x9C, "ž": 0x9E, "Ÿ": 0x9F };
function pdfTxt(s) {
  const out = [];
  for (const c of String(s)) {
    const k = c.codePointAt(0);
    let b;
    if (k < 0x80 || (k >= 0xA0 && k <= 0xFF)) b = k;
    else if (c in CP1252_EXTRA) b = CP1252_EXTRA[c];
    else b = 0x3F;
    if (b === 0x5C || b === 0x28 || b === 0x29) out.push(0x5C);
    out.push(b);
  }
  return Buffer.from(out);
}
const B = (s) => Buffer.from(s, "latin1");

// ------------------------------------------------------------------ página simples (danfe.Pagina)
class Pagina {
  constructor() { this.ops = []; }
  _y(y) { return A4[1] - y; }
  ret(x, y, w, h, cinza = null, linha = 0.6) {
    if (cinza !== null && cinza !== undefined)
      this.ops.push(`${f(cinza, 3)} g ${f(x, 2)} ${f(this._y(y + h), 2)} ${f(w, 2)} ${f(h, 2)} re f 0 g`);
    if (linha) this.ops.push(`${f(linha, 2)} w ${f(x, 2)} ${f(this._y(y + h), 2)} ${f(w, 2)} ${f(h, 2)} re S`);
  }
  linha(x1, y1, x2, y2, larg = 0.6) {
    this.ops.push(`${f(larg, 2)} w ${f(x1, 2)} ${f(this._y(y1), 2)} m ${f(x2, 2)} ${f(this._y(y2), 2)} l S`);
  }
  texto(x, y, txt, tam = 7, negrito = false, alinhar = "e", maxw = null) {
    txt = String(txt !== null && txt !== undefined ? txt : "");
    if (maxw) txt = cortar(txt, tam, maxw, negrito);
    const w = largura(txt, tam, negrito);
    if (alinhar === "d") x -= w;
    else if (alinhar === "c") x -= w / 2;
    this.ops.push(Buffer.concat([B(`BT /${negrito ? "F2" : "F1"} ${f(tam, 2)} Tf ${f(x, 2)} ${f(this._y(y), 2)} Td (`), pdfTxt(txt), B(") Tj ET")]));
  }
  barras(x, y, h, larguras, modulo) {
    let cx = x, barra = true;
    for (const c of larguras) {
      const w = Number(c) * modulo;
      if (barra) this.ops.push(`${f(cx, 3)} ${f(this._y(y + h), 2)} ${f(w, 3)} ${f(h, 2)} re f`);
      cx += w;
      barra = !barra;
    }
  }
  marca(txt, tam = 110) {
    const w = largura(txt, tam, true);
    const cx = A4[0] / 2, cy = A4[1] / 2, c = 0.766, s = 0.643;
    const x0 = cx - (w / 2) * c + (tam / 3) * s, y0 = cy - (w / 2) * s - (tam / 3) * c;
    this.ops.unshift(Buffer.concat([B(`0.85 g BT /F2 ${tam} Tf 0.766 0.643 -0.643 0.766 ${f(x0, 2)} ${f(y0, 2)} Tm (`), pdfTxt(txt), B(") Tj ET 0 g")]));
  }
  conteudo() {
    const partes = [];
    this.ops.forEach((o, i) => { if (i) partes.push(B("\n")); partes.push(Buffer.isBuffer(o) ? o : Buffer.from(o, "utf8")); });
    return Buffer.concat(partes);
  }
}

function escreverPdf(objs, cat, info) {
  const partes = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  let tam = partes[0].length;
  const ofs = [];
  objs.forEach((o, i) => {
    ofs.push(tam);
    const b = Buffer.concat([B(`${i + 1} 0 obj\n`), o, B("\nendobj\n")]);
    partes.push(b);
    tam += b.length;
  });
  const xref = tam;
  partes.push(B(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + ofs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")));
  partes.push(B(`trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
  return Buffer.concat(partes);
}
function montarPdf(paginas, titulo = "DANFE") {
  const objs = [];
  const add = (b) => { objs.push(Buffer.isBuffer(b) ? b : B(b)); return objs.length; };
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const pai = objs.length + 1 + 2 * paginas.length;
  const kids = [];
  for (const p of paginas) {
    const c = p.conteudo();
    const cid = add(Buffer.concat([B(`<< /Length ${c.length} >>\nstream\n`), c, B("\nendstream")]));
    kids.push(add(`<< /Type /Page /Parent ${pai} 0 R /MediaBox [0 0 ${A4[0]} ${A4[1]}] /Contents ${cid} 0 R ` +
      `/Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> >>`));
  }
  add(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`);
  const cat = add(`<< /Type /Catalog /Pages ${pai} 0 R >>`);
  const info = add(Buffer.concat([B("<< /Title ("), pdfTxt(titulo), B(") /Producer (Lumeris Financeiro) >>")]));
  return escreverPdf(objs, cat, info);
}

// ------------------------------------------------------------------ imagens e página rica (pdfdoc.py)
function infoJpeg(b) {
  if (!(b[0] === 0xFF && b[1] === 0xD8)) throw new Error("Não é um JPEG.");
  let i = 2;
  while (i < b.length - 9) {
    if (b[i] !== 0xFF) { i += 1; continue; }
    const m = b[i + 1];
    if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }
    const ln = b.readUInt16BE(i + 2);
    if (m >= 0xC0 && m <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(m)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5), b[i + 9]];
    i += 2 + ln;
  }
  throw new Error("JPEG sem tamanho (SOF).");
}
// (largura, altura, RGB, alfa ou null) de um PNG de 8 bits sem entrelaçamento (logos com fundo transparente)
function decodificarPng(b) {
  if (b.subarray(0, 8).toString("latin1") !== "\x89PNG\r\n\x1a\n") throw new Error("Não é um PNG.");
  let pos = 8, w = 0, h = 0, prof, tipo, entrel, plte = null, trns = null;
  const idat = [];
  while (pos < b.length) {
    const ln = b.readUInt32BE(pos), t = b.toString("latin1", pos + 4, pos + 8), corpo = b.subarray(pos + 8, pos + 8 + ln);
    pos += 12 + ln;
    if (t === "IHDR") { w = corpo.readUInt32BE(0); h = corpo.readUInt32BE(4); prof = corpo[8]; tipo = corpo[9]; entrel = corpo[12]; }
    else if (t === "PLTE") plte = corpo;
    else if (t === "tRNS") trns = corpo;
    else if (t === "IDAT") idat.push(corpo);
    else if (t === "IEND") break;
  }
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[tipo];
  if (prof !== 8 || entrel || !ch) throw new Error("PNG não suportado (use 8 bits sem entrelaçamento).");
  const raw = zlib.inflateSync(Buffer.concat(idat)), passo = w * ch, px = Buffer.alloc(passo * h);
  for (let y = 0; y < h; y++) {
    const filtro = raw[y * (passo + 1)], o = y * passo;
    for (let k = 0; k < passo; k++) {
      const a = k >= ch ? px[o + k - ch] : 0, c = y ? px[o - passo + k] : 0, d = y && k >= ch ? px[o - passo + k - ch] : 0;
      let soma = 0;
      if (filtro === 1) soma = a;
      else if (filtro === 2) soma = c;
      else if (filtro === 3) soma = (a + c) >> 1;
      else if (filtro === 4) {
        const p = a + c - d, pa = Math.abs(p - a), pb = Math.abs(p - c), pc = Math.abs(p - d);
        soma = pa <= pb && pa <= pc ? a : pb <= pc ? c : d;
      }
      px[o + k] = raw[y * (passo + 1) + 1 + k] + soma;
    }
  }
  const n = w * h, cores = Buffer.alloc(n * 3), alfa = Buffer.alloc(n, 255);
  for (let i = 0; i < n; i++) {
    const k = i * ch;
    if (tipo === 3) {
      const idx = px[k];
      plte.copy(cores, i * 3, idx * 3, idx * 3 + 3);
      if (trns && idx < trns.length) alfa[i] = trns[idx];
    } else if (tipo === 0 || tipo === 4) {
      cores.fill(px[k], i * 3, i * 3 + 3);
      if (tipo === 4) alfa[i] = px[k + 1];
    } else {
      px.copy(cores, i * 3, k, k + 3);
      if (tipo === 6) alfa[i] = px[k + 3];
    }
  }
  return [w, h, cores, alfa.some((a) => a !== 255) ? alfa : null];
}
let _nImagem = 0;
class Imagem {
  constructor(dados, nome) {
    this.original = dados;                       // o arquivo como veio (o PowerPoint usa direto)
    if (dados[0] === 0xFF && dados[1] === 0xD8) {
      const [w, h, comp] = infoJpeg(dados);
      this.w = w; this.h = h;
      this.tipo = "jpeg"; this.dados = dados; this.cores = { 1: "/DeviceGray", 4: "/DeviceCMYK" }[comp] || "/DeviceRGB";
      this.alfa = null;
    } else {
      const [w, h, cores, alfa] = decodificarPng(dados);
      this.w = w; this.h = h;
      this.tipo = "rgb"; this.dados = zlib.deflateSync(cores); this.cores = "/DeviceRGB";
      this.alfa = alfa ? zlib.deflateSync(alfa) : null;
    }
    this.nome = nome || `Im${++_nImagem}`;
  }
  get proporcao() { return this.h ? this.w / this.h : 1; }
}
function rgb(hexa) {
  const h = hexa.replace(/^#+/, "");
  return [0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16) / 255);
}
const cor3 = (c) => `${f(c[0], 3)} ${f(c[1], 3)} ${f(c[2], 3)}`;
function limitar(linhas, max) {
  if (!max || linhas.length <= max) return linhas;
  const l = linhas.slice(0, max);
  l[max - 1] = l[max - 1].replace(/[ .,;]+$/, "") + "…";
  return l;
}
class PaginaRica extends Pagina {
  constructor(tamanho = [A4[1], A4[0]]) { super(); this.tamanho = tamanho; this.imagens = new Map(); this.links = []; }
  _y(y) { return this.tamanho[1] - y; }
  caixa(x, y, w, h, cor, borda = null, larg = 0.8) {
    this.ops.push(`${cor3(rgb(cor))} rg ${f(x, 2)} ${f(this._y(y + h), 2)} ${f(w, 2)} ${f(h, 2)} re f 0 g`);
    if (borda) this.ops.push(`${cor3(rgb(borda))} RG ${f(larg, 2)} w ${f(x, 2)} ${f(this._y(y + h), 2)} ${f(w, 2)} ${f(h, 2)} re S 0 G`);
  }
  escrever(x, y, txt, tam = 10, negrito = false, cor = "#1E1E1E", alinhar = "e", maxw = null) {
    this.ops.push(`${cor3(rgb(cor))} rg`);
    this.texto(x, y, txt, tam, negrito, alinhar, maxw);
    this.ops.push("0 g");
  }
  traco(x1, y1, x2, y2, cor = "#000000", larg = 1) {
    this.ops.push(`${cor3(rgb(cor))} RG ${f(larg, 2)} w ${f(x1, 2)} ${f(this._y(y1), 2)} m ${f(x2, 2)} ${f(this._y(y2), 2)} l S 0 G`);
  }
  // arco de Bézier (a "órbita" amarela da marca): [[x0,y0],[c1],[c2],[x1,y1]]
  curva(pontos, cor, larg = 6) {
    const [i, a, b, z] = pontos.map(([x, y]) => `${f(x, 2)} ${f(this._y(y), 2)}`);
    this.ops.push(`${cor3(rgb(cor))} RG ${f(larg, 2)} w 1 J ${i} m ${a} ${b} ${z} c S 0 G 0 J`);
  }
  circulo(cx, cy, r, cor) {
    const k = 0.5523 * r, y = this._y(cy), p = (a, b) => `${f(a, 2)} ${f(b, 2)}`;
    this.ops.push(`${cor3(rgb(cor))} rg ${p(cx + r, y)} m ${p(cx + r, y + k)} ${p(cx + k, y + r)} ${p(cx, y + r)} c ` +
      `${p(cx - k, y + r)} ${p(cx - r, y + k)} ${p(cx - r, y)} c ${p(cx - r, y - k)} ${p(cx - k, y - r)} ${p(cx, y - r)} c ` +
      `${p(cx + k, y - r)} ${p(cx + r, y - k)} ${p(cx + r, y)} c f 0 g`);
  }
  // texto com quebra de linha; devolve o y logo abaixo do último
  paragrafo(x, y, txt, tam, maxw, cor = "#333333", entre = 1.45, negrito = false, maxLinhas = null) {
    const linhas = limitar(quebrar(txt, tam, maxw, negrito), maxLinhas);
    linhas.forEach((ln, k) => this.escrever(x, y + tam + k * tam * entre, ln, tam, negrito, cor));
    return y + tam + linhas.length * tam * entre;
  }
  // `cobrir` corta para preencher a caixa; senão a imagem cabe inteira, centralizada
  imagem(img, x, y, w, h, cobrir = false) {
    this.imagens.set(img.nome, img);
    const esc = (cobrir ? Math.max : Math.min)(w / img.w, h / img.h);
    const dw = img.w * esc, dh = img.h * esc;
    const dx = x + (w - dw) / 2, dy = y + (h - dh) / 2;
    const recorte = cobrir ? `${f(x, 2)} ${f(this._y(y + h), 2)} ${f(w, 2)} ${f(h, 2)} re W n ` : "";
    this.ops.push(`q ${recorte}${f(dw, 2)} 0 0 ${f(dh, 2)} ${f(dx, 2)} ${f(this._y(dy + dh), 2)} cm /${img.nome} Do Q`);
  }
  link(x, y, w, h, url) { this.links.push([x, this._y(y + h), x + w, this._y(y), url]); }
  qr(x, y, lado, matriz, cor = "#000000") {
    const n = matriz.length, m = lado / n;
    const partes = [`${cor3(rgb(cor))} rg`];
    matriz.forEach((linha, i) => linha.forEach((v, j) => {
      if (v) partes.push(`${f(x + j * m, 2)} ${f(this._y(y + (i + 1) * m), 2)} ${f(m + 0.05, 2)} ${f(m + 0.05, 2)} re`);
    }));
    partes.push("f 0 g");
    this.ops.push(partes.join(" "));
  }
}
function montarRico(paginas, titulo = "Documento") {
  const objs = [];
  const add = (b) => { objs.push(Buffer.isBuffer(b) ? b : B(b)); return objs.length; };
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const xobj = new Map();
  for (const p of paginas) {
    for (const [nome, img] of (p.imagens || new Map())) {
      if (xobj.has(nome)) continue;
      let mascara = "";
      if (img.alfa) mascara = ` /SMask ${add(Buffer.concat([B(`<< /Type /XObject /Subtype /Image /Width ${img.w} /Height ${img.h} /ColorSpace /DeviceGray ` +
        `/BitsPerComponent 8 /Filter /FlateDecode /Length ${img.alfa.length} >>\nstream\n`), img.alfa, B("\nendstream")]))} 0 R`;
      xobj.set(nome, add(Buffer.concat([B(`<< /Type /XObject /Subtype /Image /Width ${img.w} /Height ${img.h} /ColorSpace ${img.cores} ` +
        `/BitsPerComponent 8 /Filter ${img.tipo === "jpeg" ? "/DCTDecode" : "/FlateDecode"}${mascara} /Length ${img.dados.length} >>\nstream\n`), img.dados, B("\nendstream")])));
    }
  }
  const pai = objs.length + 1 + paginas.reduce((a, p) => a + 2 + (p.links || []).length, 0);
  const kids = [];
  for (const p of paginas) {
    const c = p.conteudo();
    const cid = add(Buffer.concat([B(`<< /Length ${c.length} >>\nstream\n`), c, B("\nendstream")]));
    const tam = p.tamanho || A4;
    const anots = (p.links || []).map(([x0, y0, x1, y1, url]) => add(Buffer.concat([
      B(`<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${f(x0, 2)} ${f(y0, 2)} ${f(x1, 2)} ${f(y1, 2)}] /A << /S /URI /URI (`),
      pdfTxt(url), B(") >> >>")])));
    let recursos = `/Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >>`;
    if (p.imagens && p.imagens.size) recursos += " /XObject << " + [...p.imagens.keys()].map((n) => `/${n} ${xobj.get(n)} 0 R`).join(" ") + " >>";
    kids.push(add(`<< /Type /Page /Parent ${pai} 0 R /MediaBox [0 0 ${f(tam[0], 2)} ${f(tam[1], 2)}] /Contents ${cid} 0 R ` +
      `/Resources << ${recursos} >>` + (anots.length ? ` /Annots [${anots.map((a) => `${a} 0 R`).join(" ")}]` : "") + " >>"));
  }
  add(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`);
  const cat = add(`<< /Type /Catalog /Pages ${pai} 0 R >>`);
  const info = add(Buffer.concat([B("<< /Title ("), pdfTxt(titulo), B(") /Producer (Lumeris Financeiro) >>")]));
  return escreverPdf(objs, cat, info);
}

// ------------------------------------------------------------------ QR Code (qrcode_mini.py: modo byte, nível M, versões 1 a 10)
const _ECC_M = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const _BLOCOS_M = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
function modulosDados(ver) {
  let r = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const na = Math.floor(ver / 7) + 2;
    r -= (25 * na - 10) * na - 55;
    if (ver >= 7) r -= 36;
  }
  return r;
}
const cwDados = (ver) => Math.floor(modulosDados(ver) / 8) - _ECC_M[ver] * _BLOCOS_M[ver];
function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >> 7) * 0x11D);
    z ^= ((y >> i) & 1) * x;
  }
  return z;
}
function rsDivisor(grau) {
  const r = Array(grau - 1).fill(0).concat([1]);
  let raiz = 1;
  for (let k = 0; k < grau; k++) {
    for (let j = 0; j < grau; j++) {
      r[j] = gfMul(r[j], raiz);
      if (j + 1 < grau) r[j] ^= r[j + 1];
    }
    raiz = gfMul(raiz, 0x02);
  }
  return r;
}
function rsResto(dados, div) {
  const r = Array(div.length).fill(0);
  for (const b of dados) {
    const fat = b ^ r.shift();
    r.push(0);
    div.forEach((c, i) => { r[i] ^= gfMul(c, fat); });
  }
  return r;
}
function alinhamentos(ver) {
  if (ver === 1) return [];
  const na = Math.floor(ver / 7) + 2;
  const passo = Math.floor((ver * 4 + na * 2 + 1) / (na * 2 - 2)) * 2;
  const lado = ver * 4 + 17;
  const r = [];
  let pos = lado - 7;
  for (let k = 0; k < na - 1; k++) { r.unshift(pos); pos -= passo; }
  return [6, ...r];
}
function penalidade(m) {
  const n = m.length;
  let p = 0;
  const colunas = m[0].map((_, j) => m.map((l) => l[j]));
  const conta = (s, pad) => s.split(pad).length - 1;
  for (const linhas of [m, colunas]) {
    for (const lin of linhas) {
      let corrida = 1;
      for (let k = 1; k < n; k++) {
        if (lin[k] === lin[k - 1]) corrida += 1;
        else { p += corrida >= 5 ? corrida - 2 : 0; corrida = 1; }
      }
      p += corrida >= 5 ? corrida - 2 : 0;
      const s = lin.map((v) => (v ? "1" : "0")).join("");
      p += 40 * (conta(s, "10111010000") + conta(s, "00001011101"));
    }
  }
  for (let y = 0; y < n - 1; y++)
    for (let x = 0; x < n - 1; x++)
      if (m[y][x] === m[y][x + 1] && m[y][x + 1] === m[y + 1][x] && m[y + 1][x] === m[y + 1][x + 1]) p += 3;
  let escuros = 0;
  for (const l of m) for (const v of l) if (v) escuros += 1;
  p += Math.floor(Math.abs(escuros * 20 - n * n * 10) / (n * n)) * 10;
  return p;
}
function qrGerar(texto) {
  const dados = Buffer.from(String(texto), "utf8");
  let ver = null;
  for (let v = 1; v <= 10; v++) if (4 + (v < 10 ? 8 : 16) + dados.length * 8 <= cwDados(v) * 8) { ver = v; break; }
  if (ver === null) throw new Error("Texto grande demais para o QR Code.");
  const bits = [];
  const poe = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >> i) & 1); };
  poe(0b0100, 4);
  poe(dados.length, ver < 10 ? 8 : 16);
  for (const b of dados) poe(b, 8);
  const cap = cwDados(ver) * 8;
  poe(0, Math.min(4, cap - bits.length));
  poe(0, (8 - (bits.length % 8)) % 8);
  let pad = 0xEC;
  while (bits.length < cap) { poe(pad, 8); pad ^= 0xEC ^ 0x11; }
  const cws = [];
  for (let i = 0; i < bits.length; i += 8) cws.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  const nb = _BLOCOS_M[ver], ecl = _ECC_M[ver];
  const brutos = Math.floor(modulosDados(ver) / 8);
  const curtos = nb - (brutos % nb), tamCurto = Math.floor(brutos / nb);
  const div = rsDivisor(ecl), blocos = [];
  let k = 0;
  for (let i = 0; i < nb; i++) {
    let d = cws.slice(k, k + tamCurto - ecl + (i < curtos ? 0 : 1));
    k += d.length;
    const e = rsResto(d, div);
    if (i < curtos) d = d.concat([0]);
    blocos.push(d.concat(e));
  }
  const final = [];
  for (let i = 0; i < blocos[0].length; i++)
    blocos.forEach((b, j) => { if (i !== tamCurto - ecl || j >= curtos) final.push(b[i]); });
  const n = ver * 4 + 17;
  const mod = Array.from({ length: n }, () => Array(n).fill(false));
  const fixo = Array.from({ length: n }, () => Array(n).fill(false));
  const fx = (x, y, v) => { mod[y][x] = !!v; fixo[y][x] = true; };
  for (let i = 0; i < n; i++) { fx(6, i, i % 2 === 0); fx(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]])
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy;
        if (x >= 0 && x < n && y >= 0 && y < n) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          fx(x, y, dist !== 2 && dist !== 4);
        }
      }
  const al = alinhamentos(ver);
  al.forEach((a, i) => al.forEach((b, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) fx(a + dx, b + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  const formato = (mascara) => {
    const d = (0 << 3) | mascara;
    let r = d;
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >> 9) * 0x537);
    const b = ((d << 10) | r) ^ 0x5412;
    const bit = (i) => (b >> i) & 1;
    for (let i = 0; i < 6; i++) fx(8, i, bit(i));
    fx(8, 7, bit(6)); fx(8, 8, bit(7)); fx(7, 8, bit(8));
    for (let i = 9; i < 15; i++) fx(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) fx(n - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) fx(8, n - 15 + i, bit(i));
    fx(8, n - 8, 1);
  };
  formato(0);
  if (ver >= 7) {
    let r = ver;
    for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >> 11) * 0x1F25);
    const b = (ver << 12) | r;
    for (let i = 0; i < 18; i++) {
      const v = (b >> i) & 1, a = n - 11 + (i % 3), c = Math.floor(i / 3);
      fx(a, c, v); fx(c, a, v);
    }
  }
  let i = 0;
  for (let direita = n - 1; direita >= 1; direita -= 2) {
    if (direita === 6) direita = 5;
    for (let vert = 0; vert < n; vert++)
      for (let j = 0; j < 2; j++) {
        const x = direita - j;
        const subindo = ((direita + 1) & 2) === 0;
        const y = subindo ? n - 1 - vert : vert;
        if (!fixo[y][x] && i < final.length * 8) { mod[y][x] = !!((final[i >> 3] >> (7 - (i & 7))) & 1); i += 1; }
      }
  }
  const mascaras = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
    (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0];
  const base = mod.map((l) => l.slice());
  let melhor = null, escolha = null;
  mascaras.forEach((fm, mk) => {
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) mod[y][x] = base[y][x] !== (!fixo[y][x] && fm(x, y));
    formato(mk);
    const p = penalidade(mod);
    if (melhor === null || p < melhor) { melhor = p; escolha = mod.map((l) => l.slice()); }
  });
  return escolha;
}

// ------------------------------------------------------------------ marca da empresa (nota_marca.py)
const PRETO = "#0D0C0A", AMARELO = "#FBBF07", CINZA = "#76766D", BORDA = "#A3A197", PAPEL = "#F3F4F0";
const MARCAS = { LUMERIS: { logo: "lumeris-logo.jpg", nome: "Lumeris Engenharia" }, ILUMINAR: { logo: "iluminar-logo.jpg", nome: "Iluminar Engenharia" } };
const ARQ_LOGO = {   // caminhos fixos para a Vercel incluir os arquivos no pacote
  "lumeris-logo.jpg": () => path.join(__dirname, "marca", "lumeris-logo.jpg"),
  "iluminar-logo.jpg": () => path.join(__dirname, "marca", "iluminar-logo.jpg"),
};
const _cache = {};
function tema(empresa) {
  const chave = String(empresa || "").toUpperCase();
  const m = MARCAS[chave];
  if (!m) return null;
  if (!(m.logo in _cache)) {
    const arq = ARQ_LOGO[m.logo]();
    _cache[m.logo] = fs.existsSync(arq) ? new Imagem(fs.readFileSync(arq), `Im${chave}`) : null;
  }
  return { ...m, imagem: _cache[m.logo] };
}
class PaginaMarca extends PaginaRica {
  constructor(marca) { super(A4); this.tema = marca; }
  ret(x, y, w, h, cinza = null, linha = 0.6) {
    if (cinza !== null && cinza !== undefined) this.caixa(x, y, w, h, PAPEL);
    if (linha) this.ops.push(`${cor3(rgb(BORDA))} RG ${f(Math.min(linha, 0.5), 2)} w ${f(x, 2)} ${f(this._y(y + h), 2)} ${f(w, 2)} ${f(h, 2)} re S 0 G`);
  }
  faixa_topo(x, w) { this.caixa(x, 8, w, 4, AMARELO); }
  logo(x, y, w, h) {
    const img = this.tema.imagem;
    if (img) this.imagem(img, x, y, w, h);
    else this.escrever(x + w / 2, y + h / 2 + 5, this.tema.nome, 13, true, PRETO, "c");
  }
  qr_url(x, y, lado, url) { this.qr(x, y, lado, qrGerar(url), PRETO); this.link(x, y, lado, lado, url); }
  destaque(x, y, w, h, rotulo, valor, tam = 10) {
    this.caixa(x, y, w, h, PRETO);
    this.escrever(x + 3, y + 7, rotulo.toUpperCase(), 5.2, false, "#FFFFFF", "e", w - 5);
    this.escrever(x + w - 4, y + h - 5, valor, tam, true, AMARELO, "d", w - 6);
  }
  rodape(x, w, texto) {
    const y = A4[1] - 11;
    this.caixa(x, y - 7, 18, 2, AMARELO);
    this.escrever(x + 22, y - 4.5, texto, 5.6, false, CINZA, "e", w - 24);
  }
}
const urlNfe = (chave) => "https://www.nfe.fazenda.gov.br/portal/consultaRecaptcha.aspx?tipoConsulta=resumo&tipoConteudo=7PhJ+gAVw2g=&nfe=" + chave;
const urlNfse = (chave) => `https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=${chave}`;

// ------------------------------------------------------------------ leitura do XML (como o ElementTree)
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const desc = (t) => t.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e) =>
  e[0] === "#" ? String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (e in ENT ? ENT[e] : m));
function lerArvore(xml, comNs) {
  // o notebook lê o arquivo em modo texto (\r\n e \r viram \n) e o leitor de XML faz o mesmo
  const texto = String(xml).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (/<!DOCTYPE|<!ENTITY/i.test(texto))
    throw new Error("XML recusado: contém DOCTYPE/ENTITY, o que não existe numa NF-e verdadeira.");
  const raiz = { tag: "#doc", filhos: [], ns: {} };
  const pilha = [raiz];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  const poeTexto = (el, t) => {
    if (el.filhos.length) { const u = el.filhos[el.filhos.length - 1]; u.tail = (u.tail || "") + t; } else el.text = (el.text || "") + t;
  };
  while ((m = re.exec(texto)) !== null) {
    const topo = pilha[pilha.length - 1];
    if (m[1] !== undefined) { if (pilha.length > 1) poeTexto(topo, m[1]); continue; }
    if (m[2] !== undefined) {
      if (topo.nome !== m[2]) throw new Error(`XML mal formado: </${m[2]}> fecha <${topo.nome}>.`);
      pilha.pop();
      continue;
    }
    if (m[3] !== undefined) {
      const attrs = {}, ns = { ...topo.ns };
      const ra = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let a;
      while ((a = ra.exec(m[4] || "")) !== null) {
        const v = desc(a[2] !== undefined ? a[2] : a[3]);
        if (a[1] === "xmlns") ns[""] = v;
        else if (a[1].startsWith("xmlns:")) ns[a[1].slice(6)] = v;
        else attrs[a[1].includes(":") ? a[1].split(":").pop() : a[1]] = v;
      }
      const [pre, local] = m[3].includes(":") ? m[3].split(":") : ["", m[3]];
      const el = { nome: m[3], tag: comNs ? `{${ns[pre] || ""}}${local}` : local, attrs, ns, filhos: [], text: null };
      topo.filhos.push(el);
      if (m[5] !== "/") pilha.push(el);
      continue;
    }
    if (m[6] !== undefined && pilha.length > 1) poeTexto(topo, desc(m[6]));
  }
  if (pilha.length !== 1) throw new Error("XML mal formado: tag sem fechamento.");
  const els = raiz.filhos;
  if (els.length !== 1) throw new Error("XML deve ter um elemento raiz.");
  return els[0];
}
// caminho no estilo ElementTree: "a/b/c" a partir dos filhos; ".//a" em qualquer nível abaixo
function achar(el, caminho, prefixo) {
  if (!el) return null;
  const tag = (nome) => (prefixo ? `{${prefixo}}${nome.replace(/^n:/, "")}` : nome);
  let atuais = [el];
  let partes = caminho.split("/");
  if (caminho.startsWith(".//")) {
    partes = caminho.slice(3).split("/");
    const todos = [];
    const desce = (e) => { for (const c of e.filhos) { todos.push(c); desce(c); } };
    desce(el);
    atuais = todos.filter((c) => c.tag === tag(partes[0]));
    partes = partes.slice(1);
  }
  for (const p of partes) {
    const prox = [];
    for (const a of atuais) for (const c of a.filhos) if (c.tag === tag(p)) prox.push(c);
    atuais = prox;
  }
  return atuais[0] || null;
}
function acharTodos(el, caminho, prefixo) {
  const tag = (nome) => (prefixo ? `{${prefixo}}${nome.replace(/^n:/, "")}` : nome);
  let atuais = [el];
  for (const p of caminho.split("/")) {
    const prox = [];
    for (const a of atuais) for (const c of a.filhos) if (c.tag === tag(p)) prox.push(c);
    atuais = prox;
  }
  return atuais;
}
const pyStrip = (s) => s.replace(/^[\s\u001c-\u001f\u0085]+|[\s\u001c-\u001f\u0085]+$/g, "");
function tNs(el, caminho, padrao = "") {
  if (!el) return padrao;
  const x = achar(el, caminho, NS_NFE);
  return x && x.text ? pyStrip(x.text) : padrao;
}
function tSem(el, caminho, padrao = "") {
  if (!el) return padrao;
  const x = achar(el, caminho, null);
  return x && x.text ? pyStrip(x.text) : padrao;
}

function lerXmlNfe(xml) {
  const raiz = lerArvore(xml, true);
  const inf = achar(raiz, ".//n:infNFe", NS_NFE);
  if (!inf) throw new Error("O XML não é de uma NF-e (falta infNFe).");
  const filho = (k) => achar(inf, `n:${k}`, NS_NFE);
  const ide = filho("ide"), emit = filho("emit"), dest = filho("dest"), tot = filho("total");
  const icms = tot ? achar(tot, "n:ICMSTot", NS_NFE) : null;
  const end = (e, k) => Object.fromEntries(["xLgr", "nro", "xCpl", "xBairro", "xMun", "UF", "CEP", "fone"].map((c) => [c, tNs(e, `n:${k}/n:${c}`)]));
  const itens = [];
  for (const det of acharTodos(inf, "n:det", NS_NFE)) {
    const p = achar(det, "n:prod", NS_NFE), imp = achar(det, "n:imposto", NS_NFE);
    let ic = imp ? achar(imp, "n:ICMS", NS_NFE) : null;
    ic = ic && ic.filhos.length ? ic.filhos[0] : null;
    const ipi = imp ? achar(imp, "n:IPI/n:IPITrib", NS_NFE) : null;
    itens.push({
      codigo: tNs(p, "n:cProd"), descricao: tNs(p, "n:xProd"), ncm: tNs(p, "n:NCM"), cfop: tNs(p, "n:CFOP"),
      un: tNs(p, "n:uCom"), qtd: tNs(p, "n:qCom"), v_unit: tNs(p, "n:vUnCom"), v_total: tNs(p, "n:vProd"),
      cst: tNs(ic, "n:orig") + (tNs(ic, "n:CST") || tNs(ic, "n:CSOSN")), bc_icms: tNs(ic, "n:vBC"),
      v_icms: tNs(ic, "n:vICMS"), p_icms: tNs(ic, "n:pICMS"), v_ipi: tNs(ipi, "n:vIPI"), p_ipi: tNs(ipi, "n:pIPI"),
      info: tNs(det, "n:infAdProd"),
    });
  }
  const transp = filho("transp");
  const vol = transp ? achar(transp, "n:vol", NS_NFE) : null;
  const prot = achar(raiz, ".//n:protNFe/n:infProt", NS_NFE);
  const tr = (c) => tNs(transp, c);
  return {
    chave: (inf.attrs.Id || "").replace(/NFe/g, ""),
    numero: tNs(ide, "n:nNF"), serie: tNs(ide, "n:serie"), emissao: tNs(ide, "n:dhEmi") || tNs(ide, "n:dEmi"),
    saida: tNs(ide, "n:dhSaiEnt"), tipo: tNs(ide, "n:tpNF", "1"), natureza: tNs(ide, "n:natOp"), amb: tNs(ide, "n:tpAmb", "1"),
    emit: { nome: tNs(emit, "n:xNome"), fantasia: tNs(emit, "n:xFant"), doc: tNs(emit, "n:CNPJ") || tNs(emit, "n:CPF"),
      ie: tNs(emit, "n:IE"), iest: tNs(emit, "n:IEST"), ...end(emit, "enderEmit") },
    dest: { nome: tNs(dest, "n:xNome"), doc: tNs(dest, "n:CNPJ") || tNs(dest, "n:CPF") || tNs(dest, "n:idEstrangeiro"),
      ie: tNs(dest, "n:IE"), ...end(dest, "enderDest") },
    total: Object.fromEntries(["vBC", "vICMS", "vBCST", "vST", "vProd", "vFrete", "vSeg", "vDesc", "vOutro",
      "vIPI", "vNF", "vTotTrib", "vFCP", "vFCPST"].map((k) => [k, tNs(icms, `n:${k}`)])),
    fatura: Object.fromEntries(["nFat", "vOrig", "vDesc", "vLiq"].map((k) => [k, tNs(inf, `n:cobr/n:fat/n:${k}`)])),
    duplicatas: acharTodos(inf, "n:cobr/n:dup", NS_NFE).map((d) => ({ n: tNs(d, "n:nDup"), venc: tNs(d, "n:dVenc"), valor: tNs(d, "n:vDup") })),
    pagamentos: acharTodos(inf, "n:pag/n:detPag", NS_NFE).map((d) => ({ forma: tNs(d, "n:tPag"), valor: tNs(d, "n:vPag") })),
    transp: { mod: tr("n:modFrete"), nome: tr("n:transporta/n:xNome"), doc: tr("n:transporta/n:CNPJ") || tr("n:transporta/n:CPF"),
      ie: tr("n:transporta/n:IE"), ender: tr("n:transporta/n:xEnder"), mun: tr("n:transporta/n:xMun"),
      uf: tr("n:transporta/n:UF"), placa: tr("n:veicTransp/n:placa"),
      qvol: tNs(vol, "n:qVol"), esp: tNs(vol, "n:esp"), marca: tNs(vol, "n:marca"), nvol: tNs(vol, "n:nVol"),
      pesol: tNs(vol, "n:pesoL"), pesob: tNs(vol, "n:pesoB") },
    info: tNs(inf, "n:infAdic/n:infCpl"), fisco: tNs(inf, "n:infAdic/n:infAdFisco"),
    protocolo: tNs(prot, "n:nProt"), dh_protocolo: tNs(prot, "n:dhRecbto"), itens,
  };
}

// ------------------------------------------------------------------ formatação (danfe.py)
function num(v, casas = 2) {
  const x = pyFloat(v);
  if (x === null) return "";
  if (!Number.isFinite(x)) return Number.isNaN(x) ? "nan" : (x < 0 ? "-inf" : "inf");
  const s = f(x, casas);
  const [int, frac] = s.split(".");
  const neg = int.startsWith("-");
  const dig = neg ? int.slice(1) : int;
  const comMilhar = dig.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const r = (neg ? "-" : "") + comMilhar + (frac !== undefined ? "." + frac : "");
  return r.replace(/,/g, "X").replace(/\./g, ",").replace(/X/g, ".");
}
function qtd(v) {
  const x = pyFloat(v);
  if (x === null) return String(v || "");
  if (x !== Math.trunc(x)) return num(x, 4).replace(/0+$/, "").replace(/,+$/, "");
  return num(x, 0);
}
function doc(v) {
  const d = String(v || "").replace(/\D/g, "");
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  return v || "";
}
function data(v) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || ""); return m ? `${m[3]}/${m[2]}/${m[1]}` : ""; }
function hora(v) { const m = /T(\d{2}:\d{2}:\d{2})/.exec(v || ""); return m ? m[1] : ""; }
function cep(v) { const d = String(v || "").replace(/\D/g, ""); return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : v || ""; }
function chaveFmt(c) { const a = []; for (let i = 0; i < c.length; i += 4) a.push(c.slice(i, i + 4)); return a.join(" "); }
const strip = (s, chars) => { const set = new Set(chars); const a = cps(s); let i = 0, j = a.length; while (i < j && set.has(a[i])) i++; while (j > i && set.has(a[j - 1])) j--; return a.slice(i, j).join(""); };
const pyInt = (v) => { const t = String(v || 0).trim(); if (!/^[+-]?\d+$/.test(t.replace(/_/g, ""))) throw new Error(`invalid literal for int(): '${v}'`); return BigInt(t.replace(/_/g, "")); };
const milhar = (n) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");

const MOD_FRETE = { 0: "0 - Por conta do Remetente", 1: "1 - Por conta do Destinatário", 2: "2 - Por conta de Terceiros",
  3: "3 - Próprio por conta do Remetente", 4: "4 - Próprio por conta do Destinatário", 9: "9 - Sem Frete" };

// ------------------------------------------------------------------ desenho do DANFE
function campo(p, x, y, w, h, rotulo, valor, tam = 8, negrito = false, alinhar = "e") {
  p.ret(x, y, w, h);
  if (p.tema) p.escrever(x + 2.5, y + 6.5, rotulo.toUpperCase(), 5, false, "#76766D", "e", w - 4);
  else p.texto(x + 2, y + 6.5, rotulo.toUpperCase(), 5.2, false, "e", w - 4);
  if (alinhar === "d") p.texto(x + w - 3, y + h - 4, valor, tam, negrito, "d", w - 5);
  else if (alinhar === "c") p.texto(x + w / 2, y + h - 4, valor, tam, negrito, "c", w - 5);
  else p.texto(x + 3, y + h - 4, valor, tam, negrito, "e", w - 5);
}
function secao(p, x, y, titulo) {
  if (p.tema) {
    p.caixa(x, y + 0.5, 3, 7, "#FBBF07");
    p.texto(x + 6, y + 6.5, titulo, 6.8, true);
    return y + 9;
  }
  p.texto(x, y + 6, titulo, 6.5, true);
  return y + 8;
}
const COLUNAS = [["CÓDIGO", 46, "codigo", "e"], ["DESCRIÇÃO DO PRODUTO / SERVIÇO", 169.03, "descricao", "e"], ["NCM/SH", 34, "ncm", "c"],
  ["CST", 20, "cst", "c"], ["CFOP", 21, "cfop", "c"], ["UN", 24, "un", "c"], ["QTD", 32, "qtd", "d"],
  ["V. UNIT.", 38, "v_unit", "d"], ["V. TOTAL", 40, "v_total", "d"], ["BC ICMS", 37, "bc_icms", "d"],
  ["V. ICMS", 32, "v_icms", "d"], ["V. IPI", 26, "v_ipi", "d"], ["%ICMS", 21.28, "p_icms", "d"], ["%IPI", 18.97, "p_ipi", "d"]];
function valorItem(i, k) {
  const v = i[k];
  if (k === "qtd") return qtd(v);
  if (k === "v_unit") {
    const quatro = v && v.split(".").pop().length > 2 && pyFloat(v) !== Number(pyFmt(pyFloat(v), 2));
    return num(v, quatro ? 4 : 2);
  }
  if (["v_total", "bc_icms", "v_icms", "v_ipi", "p_icms", "p_ipi"].includes(k)) return v ? num(v) : "";
  return v || "";
}
const ALT_CAB_MARCA = 114;
function linhaEndereco(e) { return [e.xLgr, e.nro, e.xCpl].filter((x) => x).join(", "); }
function protocoloTxt(n) {
  return n.protocolo ? strip(`${n.protocolo} - ${data(n.dh_protocolo)} ${hora(n.dh_protocolo)}`, " -") : "";
}
function fimCabecalho(p, n, y, w1, w2, w3, x0, W, e) {
  campo(p, x0, y, w1 + w2, 22, "Natureza da operação", n.natureza);
  campo(p, x0 + w1 + w2, y, w3, 22, "Protocolo de autorização de uso", protocoloTxt(n), 8, false, "c");
  y += 22;
  const w = W / 3;
  campo(p, x0, y, w, 22, "Inscrição estadual", e.ie);
  campo(p, x0 + w, y, w, 22, "Insc. estadual do subst. tributário", e.iest);
  campo(p, x0 + 2 * w, y, w, 22, "CNPJ / CPF", doc(e.doc));
  return y + 22;
}
function cabecalhoMarca(p, n, folha, folhas) {
  const x0 = MARGEM, W = A4[0] - 2 * MARGEM;
  let y = MARGEM;
  const e = n.emit, w1 = 232, w2 = 92, w3 = W - w1 - w2, h = ALT_CAB_MARCA;
  p.faixa_topo(x0, W);
  p.ret(x0, y, w1, h);
  p.escrever(x0 + 3, y + 7, "IDENTIFICAÇÃO DO EMITENTE", 5, false, CINZA);
  p.logo(x0 + 30, y + 11, w1 - 60, 44);
  const ly = y + 64;
  p.texto(x0 + w1 / 2, ly, e.nome, 8.2, true, "c", w1 - 10);
  [linhaEndereco(e), strip(`${e.xBairro} - CEP ${cep(e.CEP)} - ${e.xMun}/${e.UF}`, " -"), e.fone ? `Fone: ${e.fone}` : ""]
    .forEach((ln, k) => { if (ln) p.texto(x0 + w1 / 2, ly + 11 + k * 9, ln, 6.8, false, "c", w1 - 8); });
  const xd = x0 + w1;
  p.ret(xd, y, w2, h);
  p.texto(xd + w2 / 2, y + 18, "DANFE", 14, true, "c");
  p.escrever(xd + w2 / 2, y + 27, "Documento Auxiliar da", 5.8, false, CINZA, "c");
  p.escrever(xd + w2 / 2, y + 34, "Nota Fiscal Eletrônica", 5.8, false, CINZA, "c");
  p.texto(xd + 8, y + 48, "0 - ENTRADA", 6.3);
  p.texto(xd + 8, y + 56, "1 - SAÍDA", 6.3);
  p.caixa(xd + w2 - 25, y + 42, 16, 17, AMARELO);
  p.texto(xd + w2 - 17, y + 55, n.tipo, 11, true, "c");
  p.texto(xd + w2 / 2, y + 76, `Nº ${milhar(pyInt(n.numero || 0))}`, 10, true, "c");
  p.texto(xd + w2 / 2, y + 88, `SÉRIE ${n.serie}`, 8, true, "c");
  p.escrever(xd + w2 / 2, y + 100, `FOLHA ${folha}/${folhas}`, 6.8, false, CINZA, "c");
  const xc = xd + w2;
  p.ret(xc, y, w3, 38);
  if (n.chave.length === 44) {
    const bar = code128c(n.chave);
    const mod = (w3 - 16) / cps(bar).reduce((a, c) => a + Number(c), 0);
    p.barras(xc + 8, y + 5, 28, bar, mod);
  }
  campo(p, xc, y + 38, w3, 22, "Chave de acesso", chaveFmt(n.chave), 7.6, true, "c");
  p.ret(xc, y + 60, w3, h - 60);
  const lado = h - 60 - 6;
  if (n.chave.length === 44) p.qr_url(xc + w3 - lado - 3, y + 63, lado, urlNfe(n.chave));
  const tw = w3 - lado - 14;
  quebrar("Consulta de autenticidade: aponte a câmera para o QR Code ou informe a chave de acesso " +
    "em www.nfe.fazenda.gov.br/portal ou no site da Sefaz Autorizadora.", 6.4, tw).slice(0, 5)
    .forEach((ln, k) => p.texto(xc + 6, y + 72 + k * 8.6, ln, 6.4));
  y += h;
  return fimCabecalho(p, n, y, w1, w2, w3, x0, W, e);
}
function cabecalho(p, n, folha, folhas) {
  if (p.tema) return cabecalhoMarca(p, n, folha, folhas);
  const x0 = MARGEM, W = A4[0] - 2 * MARGEM;
  let y = MARGEM;
  const e = n.emit, w1 = 232, w2 = 92, w3 = W - w1 - w2, h = 96;
  p.ret(x0, y, w1, h);
  p.texto(x0 + 3, y + 7, "IDENTIFICAÇÃO DO EMITENTE", 5.2);
  let ly = y + 22;
  const nomes = quebrar(e.nome, 10, w1 - 10, true);
  nomes.slice(0, 2).forEach((ln, k) => p.texto(x0 + w1 / 2, ly + k * 12, ln, 10, true, "c"));
  ly += 12 * Math.min(2, nomes.length) + 6;
  [linhaEndereco(e), strip(`${e.xBairro} - CEP ${cep(e.CEP)}`, " -"), `${e.xMun} - ${e.UF}`, e.fone ? `Fone: ${e.fone}` : ""]
    .forEach((ln, k) => { if (ln) p.texto(x0 + w1 / 2, ly + k * 9.5, ln, 7.2, false, "c", w1 - 8); });
  const xd = x0 + w1;
  p.ret(xd, y, w2, h);
  p.texto(xd + w2 / 2, y + 16, "DANFE", 13, true, "c");
  p.texto(xd + w2 / 2, y + 25, "Documento Auxiliar da", 6, false, "c");
  p.texto(xd + w2 / 2, y + 32, "Nota Fiscal Eletrônica", 6, false, "c");
  p.texto(xd + 8, y + 45, "0 - ENTRADA", 6.5);
  p.texto(xd + 8, y + 53, "1 - SAÍDA", 6.5);
  p.ret(xd + w2 - 24, y + 39, 15, 16);
  p.texto(xd + w2 - 16.5, y + 51, n.tipo, 11, true, "c");
  p.texto(xd + w2 / 2, y + 68, `Nº ${milhar(pyInt(n.numero || 0))}`, 9.5, true, "c");
  p.texto(xd + w2 / 2, y + 79, `SÉRIE ${n.serie}`, 8, true, "c");
  p.texto(xd + w2 / 2, y + 90, `FOLHA ${folha}/${folhas}`, 7, false, "c");
  const xc = xd + w2;
  p.ret(xc, y, w3, 42);
  if (n.chave.length === 44) {
    const bar = code128c(n.chave);
    const mod = (w3 - 16) / cps(bar).reduce((a, c) => a + Number(c), 0);
    p.barras(xc + 8, y + 5, 32, bar, mod);
  }
  campo(p, xc, y + 42, w3, 24, "Chave de acesso", chaveFmt(n.chave), 7.6, true, "c");
  p.ret(xc, y + 66, w3, 30);
  p.texto(xc + w3 / 2, y + 77, "Consulta de autenticidade no portal nacional da NF-e", 6.6, false, "c");
  p.texto(xc + w3 / 2, y + 86, "www.nfe.fazenda.gov.br/portal ou no site da Sefaz Autorizadora", 6.6, false, "c");
  y += h;
  return fimCabecalho(p, n, y, w1, w2, w3, x0, W, e);
}
function corpoPagina1(p, n, y) {
  const x0 = MARGEM, W = A4[0] - 2 * MARGEM;
  const d = n.dest, t = n.total, tr = n.transp;
  y = secao(p, x0, y + 3, "DESTINATÁRIO / REMETENTE");
  campo(p, x0, y, 320, 21, "Nome / razão social", d.nome);
  campo(p, x0 + 320, y, 140, 21, "CNPJ / CPF", doc(d.doc), 8, false, "c");
  campo(p, x0 + 460, y, W - 460, 21, "Data da emissão", data(n.emissao), 8, false, "c");
  y += 21;
  campo(p, x0, y, 260, 21, "Endereço", linhaEndereco(d));
  campo(p, x0 + 260, y, 130, 21, "Bairro / distrito", d.xBairro);
  campo(p, x0 + 390, y, 70, 21, "CEP", cep(d.CEP), 8, false, "c");
  campo(p, x0 + 460, y, W - 460, 21, "Data da saída / entrada", data(n.saida), 8, false, "c");
  y += 21;
  campo(p, x0, y, 210, 21, "Município", d.xMun);
  campo(p, x0 + 210, y, 110, 21, "Fone / fax", d.fone);
  campo(p, x0 + 320, y, 30, 21, "UF", d.UF, 8, false, "c");
  campo(p, x0 + 350, y, 110, 21, "Inscrição estadual", d.ie);
  campo(p, x0 + 460, y, W - 460, 21, "Hora da saída / entrada", hora(n.saida), 8, false, "c");
  y += 21;
  if (n.duplicatas.length || n.fatura.nFat) {
    y = secao(p, x0, y + 3, "FATURA / DUPLICATAS");
    const dups = n.duplicatas, porLinha = 6, cw = W / 6;
    const linhas = Math.floor((dups.length + porLinha - 1) / porLinha);
    const extra = n.fatura.nFat ? 12 : 0;
    p.ret(x0, y, W, 18 * linhas + extra);
    let yy = y;
    if (n.fatura.nFat) {
      const fa = n.fatura;
      p.texto(x0 + 3, y + 9, `Fatura ${fa.nFat} · valor original R$ ${num(fa.vOrig)} · desconto R$ ${num(fa.vDesc || 0)} · líquido R$ ${num(fa.vLiq)}`, 6.5);
      yy += 12;
    }
    dups.forEach((dp, k) => {
      const cx = x0 + (k % porLinha) * cw, cy = yy + Math.floor(k / porLinha) * 18;
      p.texto(cx + 3, cy + 7, `Nº ${dp.n}`, 6.2);
      p.texto(cx + 3, cy + 15, `${data(dp.venc)}  R$ ${num(dp.valor)}`, 6.6, true, "e", cw - 5);
    });
    y += 18 * linhas + extra;
  }
  y = secao(p, x0, y + 3, "CÁLCULO DO IMPOSTO");
  let cw = W / 6;
  [["Base de cálc. do ICMS", "vBC"], ["Valor do ICMS", "vICMS"], ["Base cálc. ICMS ST", "vBCST"],
    ["Valor do ICMS subst.", "vST"], ["V. aprox. tributos", "vTotTrib"], ["Valor total dos produtos", "vProd"]]
    .forEach(([r, c], k) => campo(p, x0 + k * cw, y, cw, 21, r, num(t[c] || 0), 8, false, "d"));
  y += 21;
  [["Valor do frete", "vFrete"], ["Valor do seguro", "vSeg"], ["Desconto", "vDesc"],
    ["Outras despesas", "vOutro"], ["Valor total do IPI", "vIPI"], ["Valor total da nota", "vNF"]]
    .forEach(([r, c], k) => {
      if (c === "vNF" && p.tema) { p.destaque(x0 + k * cw, y, cw, 21, r, "R$ " + num(t[c] || 0), 9.5); return; }
      campo(p, x0 + k * cw, y, cw, 21, r, num(t[c] || 0), 8, c === "vNF", "d");
    });
  y += 21;
  y = secao(p, x0, y + 3, "TRANSPORTADOR / VOLUMES TRANSPORTADOS");
  campo(p, x0, y, 190, 21, "Nome / razão social", tr.nome);
  campo(p, x0 + 190, y, 120, 21, "Frete por conta", tr.mod in MOD_FRETE ? MOD_FRETE[tr.mod] : tr.mod, 6.6);
  campo(p, x0 + 310, y, 60, 21, "Placa do veículo", tr.placa, 8, false, "c");
  campo(p, x0 + 370, y, 90, 21, "CNPJ / CPF", doc(tr.doc), 8, false, "c");
  campo(p, x0 + 460, y, W - 460, 21, "Inscrição estadual", tr.ie);
  y += 21;
  campo(p, x0, y, 250, 21, "Endereço", tr.ender);
  campo(p, x0 + 250, y, 180, 21, "Município", tr.mun);
  campo(p, x0 + 430, y, 30, 21, "UF", tr.uf, 8, false, "c");
  campo(p, x0 + 460, y, W - 460, 21, "Quantidade", tr.qvol, 8, false, "d");
  y += 21;
  cw = W / 5;
  [["Espécie", tr.esp], ["Marca", tr.marca], ["Numeração", tr.nvol],
    ["Peso bruto", tr.pesob ? num(tr.pesob, 3) : ""], ["Peso líquido", tr.pesol ? num(tr.pesol, 3) : ""]]
    .forEach(([r, v], k) => campo(p, x0 + k * cw, y, cw, 21, r, v, 8, false, k >= 3 ? "d" : "e"));
  return y + 21;
}
function cabProdutos(p, y) {
  let x = MARGEM;
  const W = A4[0] - 2 * MARGEM;
  y = secao(p, x, y + 3, "DADOS DOS PRODUTOS / SERVIÇOS");
  p.ret(x, y, W, 14, 0.92);
  for (const [rot, w] of COLUNAS) {
    p.ret(x, y, w, 14, null, 0.4);
    p.texto(x + w / 2, y + 9.2, rot, 5, true, "c", w - 2);
    x += w;
  }
  return y + 14;
}
function alturaItem(i) {
  const linhas = quebrar(i.descricao + (i.info ? ` — ${i.info}` : ""), 6.2, COLUNAS[1][1] - 4);
  return [Math.max(1, linhas.length) * 7.4 + 4, linhas];
}
function desenharItem(p, y, i, linhas, h) {
  let x = MARGEM;
  for (const [, w, k, al] of COLUNAS) {
    p.ret(x, y, w, h, null, 0.3);
    if (k === "descricao") linhas.forEach((ln, j) => p.texto(x + 2, y + 8 + j * 7.4, ln, 6.2));
    else {
      const v = valorItem(i, k);
      if (al === "d") p.texto(x + w - 2, y + 8, v, 6.2, false, "d", w - 3);
      else if (al === "c") p.texto(x + w / 2, y + 8, v, 6.2, false, "c", w - 3);
      else p.texto(x + 2, y + 8, v, 6.2, false, "e", w - 3);
    }
    x += w;
  }
}
function adicionais(p, n, y, h) {
  const x0 = MARGEM, W = A4[0] - 2 * MARGEM;
  y = secao(p, x0, y + 3, "DADOS ADICIONAIS");
  p.ret(x0, y, W * 0.66, h);
  p.ret(x0 + W * 0.66, y, W * 0.34, h);
  p.texto(x0 + 2, y + 6.5, "INFORMAÇÕES COMPLEMENTARES", 5.2);
  p.texto(x0 + W * 0.66 + 2, y + 6.5, "RESERVADO AO FISCO", 5.2);
  const texto = n.info + (n.fisco ? "\n" + n.fisco : "");
  quebrar(texto, 6.3, W * 0.66 - 6).slice(0, Math.trunc((h - 10) / 7.6)).forEach((ln, k) => p.texto(x0 + 3, y + 15 + k * 7.6, ln, 6.3));
}
function paginasDanfe(xml, cancelada = false, marca = null) {
  const n = lerXmlNfe(xml);
  let tm = null, nova = () => new Pagina();
  if (marca) {
    tm = tema(marca);
    if (tm) nova = () => new PaginaMarca(tm);
  }
  const altAdic = 92;
  const fimPagina = A4[1] - MARGEM - (tm ? 8 : 0);
  const medidas = n.itens.map(alturaItem);
  const paginasItens = [];
  let atual = [];
  const pTeste = nova();
  const topo1 = corpoPagina1(pTeste, n, cabecalho(pTeste, n, 1, 1)) + 25;
  let livre = fimPagina - altAdic - 14 - topo1;
  const cab = 140 + (tm ? ALT_CAB_MARCA - 96 : 0);
  medidas.forEach(([h], k) => {
    if (h > livre && atual.length) {
      paginasItens.push(atual);
      atual = [];
      livre = fimPagina - (MARGEM + cab) - 25;
    }
    atual.push(k);
    livre -= h;
  });
  paginasItens.push(atual);
  const total = paginasItens.length;
  return paginasItens.map((idx, i) => {
    const pi = i + 1;
    const p = nova();
    if (tm) p.rodape(MARGEM, A4[0] - 2 * MARGEM, `${tm.nome} · documento gerado pelo Lumeris Financeiro a partir do XML autorizado pela SEFAZ`);
    let y = cabecalho(p, n, pi, total);
    if (pi === 1) y = corpoPagina1(p, n, y);
    y = cabProdutos(p, y);
    for (const k of idx) {
      const [h, linhas] = medidas[k];
      desenharItem(p, y, n.itens[k], linhas, h);
      y += h;
    }
    const fundo = pi === 1 ? fimPagina - altAdic - 8 - 3 : fimPagina;
    if (tm && fundo - y > 4) {
      let x = MARGEM;
      for (const [, w] of COLUNAS) { p.ret(x, y, w, fundo - y, null, 0.3); x += w; }
    }
    if (pi === 1) adicionais(p, n, fimPagina - altAdic - 8, altAdic);
    if (cancelada) p.marca("CANCELADA");
    else if (n.amb === "2") p.marca("SEM VALOR FISCAL", 64);
    return p;
  });
}
function gerarDanfe(xml, cancelada = false, marca = null) {
  const n = lerXmlNfe(xml);
  const titulo = `DANFE NF-e ${n.numero} - ${n.emit.nome}`;
  const pgs = paginasDanfe(xml, cancelada, marca);
  return pgs[0].tema ? montarRico(pgs, titulo) : montarPdf(pgs, titulo);
}
function gerarResumo(dados, cancelada = false) {
  const p = new Pagina();
  const x = MARGEM + 10, y = MARGEM + 30;
  p.texto(x, y, "NF-e – RESUMO (XML completo não disponível)", 14, true);
  const linhas = [["Emitente", dados.emitente], ["CNPJ do emitente", doc(dados.emitente_cnpj)], ["Número", dados.numero],
    ["Emissão", data(dados.emissao)], ["Valor", "R$ " + num(dados.valor || 0)], ["Chave de acesso", chaveFmt(dados.chave || "")],
    ["Situação", cancelada ? "Cancelada pelo emitente" : "Autorizada"]];
  linhas.forEach(([r, v], k) => {
    p.texto(x, y + 34 + k * 30, r.toUpperCase(), 7);
    p.texto(x, y + 47 + k * 30, v || "—", 11, true);
  });
  p.texto(x, y + 47 + linhas.length * 30 + 10, "A SEFAZ entrega o XML completo depois da ciência da operação. Consulte a nota pela chave em www.nfe.fazenda.gov.br.", 8);
  if (cancelada) p.marca("CANCELADA");
  return montarPdf([p], `NF-e ${pyStr(dados.numero)} - ${pyStr(dados.emitente)}`);
}
const pyStr = (v) => (v === null || v === undefined ? "None" : typeof v === "number" && Number.isInteger(v) ? String(v) : String(v));

// ------------------------------------------------------------------ DANFSe (danfse.py)
const TRIB_ISS = { 1: "Operação tributável", 2: "Imunidade", 3: "Exportação de serviço", 4: "Não incidência" };
const RET_ISS = { 1: "Não retido", 2: "Retido pelo tomador", 3: "Retido pelo intermediário" };
function lerXmlNfse(xml) {
  const r = lerArvore(String(xml).replace(/^\uFEFF/, "").replace(/^\s*<\?xml[^>]*\?>/, ""), false);
  const inf = achar(r, ".//infNFSe"), dps = achar(r, ".//infDPS");
  const t = tSem;
  const emit = achar(inf, "emit"), toma = dps ? achar(dps, "toma") : null;
  const endE = emit ? achar(emit, "enderNac") : null, endT = toma ? achar(toma, "end") : null;
  let chave = inf.attrs.Id || "";
  if (chave.startsWith("NFS")) chave = chave.slice(3);
  const junta = (xs) => xs.filter((x) => x).join(", ");
  return {
    chave, numero: t(inf, "nNFSe"), dh_proc: t(inf, "dhProc"), amb: t(dps, "tpAmb"),
    gerador: t(inf, "ambGer") === "1" ? "Prefeitura" : "Sistema Nacional",
    v_pis: t(dps, "valores/trib/tribFed/piscofins/vPis"), v_cofins: t(dps, "valores/trib/tribFed/piscofins/vCofins"),
    p_pis: t(dps, "valores/trib/tribFed/piscofins/pAliqPis"), p_cofins: t(dps, "valores/trib/tribFed/piscofins/pAliqCofins"),
    loc_emi: t(inf, "xLocEmi"), loc_prest: t(inf, "xLocPrestacao"), loc_incid: t(inf, "xLocIncid"),
    x_trib_nac: t(inf, "xTribNac"), x_trib_mun: t(inf, "xTribMun"), x_nbs: t(inf, "xNBS"),
    v_liq: t(inf, "valores/vLiq"), v_iss: t(inf, "valores/vISSQN"), v_ret: t(inf, "valores/vTotalRet"),
    dps_serie: t(dps, "serie"), dps_num: t(dps, "nDPS"), dh_emi: t(dps, "dhEmi"), compet: t(dps, "dCompet"),
    emit: { doc: t(emit, "CNPJ") || t(emit, "CPF"), nome: t(emit, "xNome"), im: t(emit, "IM"),
      end: junta([t(endE, "xLgr"), t(endE, "nro"), t(endE, "xBairro")]),
      mun: t(endE, "UF"), cep: t(endE, "CEP"), fone: t(emit, "fone"), email: t(emit, "email") },
    toma: { doc: t(toma, "CNPJ") || t(toma, "CPF"), nome: t(toma, "xNome"), im: t(toma, "IM"),
      end: junta([t(endT, "xLgr"), t(endT, "nro"), t(endT, "xCpl"), t(endT, "xBairro")]),
      cep: t(endT, "endNac/CEP"), email: t(toma, "email"), fone: t(toma, "fone") },
    c_trib_nac: t(dps, "serv/cServ/cTribNac"), c_trib_mun: t(dps, "serv/cServ/cTribMun"), c_nbs: t(dps, "serv/cServ/cNBS"),
    descricao: t(dps, "serv/cServ/xDescServ"), info: t(dps, "serv/infoCompl/xInfComp"),
    v_serv: t(dps, "valores/vServPrest/vServ"), v_desc: t(dps, "valores/vDescCondIncond/vDescIncond"),
    trib_iss: t(dps, "valores/trib/tribMun/tribISSQN"), ret_iss: t(dps, "valores/trib/tribMun/tpRetISSQN"),
    p_iss: t(dps, "valores/trib/tribMun/pAliq"), p_sn: t(dps, "valores/trib/totTrib/pTotTribSN"),
    simples: ["2", "3"].includes(t(dps, "prest/regTrib/opSimpNac")),
    ibs: t(inf, "IBSCBS/totCIBS/gIBS/vIBSTot"), cbs: t(inf, "IBSCBS/totCIBS/gCBS/vCBS"),
    p_ibs: t(inf, "IBSCBS/valores/uf/pIBSUF"), p_cbs: t(inf, "IBSCBS/valores/fed/pCBS"),
  };
}
function fmtTrib(c) { const d = String(c || "").replace(/\D/g, ""); return d.length === 6 ? `${d.slice(0, 2)}.${d.slice(2, 4)}.${d.slice(4, 6)}` : c; }
const fl = (v) => { const x = pyFloat(v || 0); if (x === null) throw new Error(`could not convert string to float: '${v}'`); return x; };
function cabecalhoMarcaNfse(p, n) {
  const x0 = MARGEM, W = A4[0] - 2 * MARGEM;
  let y = MARGEM;
  p.faixa_topo(x0, W);
  const h = 66;
  p.ret(x0, y, W, h);
  p.logo(x0 + 10, y + 9, 165, 48);
  const xc = x0 + 190;
  p.texto(xc, y + 24, "DANFSe", 16, true);
  p.escrever(xc, y + 36, "Documento Auxiliar da NFS-e", 6.8, false, CINZA);
  p.escrever(xc, y + 46, "Nota Fiscal de Serviço eletrônica – " + (n.gerador === "Prefeitura" ? "Prefeitura" : "padrão nacional"), 6.8, false, CINZA);
  const xr = x0 + W - 10;
  p.texto(xr, y + 24, `NFS-e nº ${n.numero}`, 14, true, "d");
  const quando = n.dh_proc || n.dh_emi;
  [`Emitida em ${data(quando)} ${hora(quando)}`, `Competência ${data(n.compet)}`, `DPS série ${n.dps_serie} nº ${n.dps_num}`]
    .forEach((ln, k) => p.escrever(xr, y + 36 + k * 9.5, ln, 6.8, false, CINZA, "d"));
  y += h + 4;
  const lado = 62, hq = 70, wq = lado + 12;
  p.ret(x0, y, W - wq, hq);
  p.escrever(x0 + 3, y + 8, "CHAVE DE ACESSO DA NFS-E", 5, false, CINZA);
  p.texto(x0 + (W - wq) / 2, y + 26, chaveFmt(n.chave), 9.6, true, "c", W - wq - 10);
  quebrar("A autenticidade desta NFS-e pode ser verificada pela leitura do QR Code ao lado ou pela consulta " +
    "da chave de acesso no portal nacional da NFS-e (www.nfse.gov.br/consultapublica).", 6.6, W - wq - 20).slice(0, 3)
    .forEach((ln, k) => p.texto(x0 + 8, y + 44 + k * 9, ln, 6.6));
  p.ret(x0 + W - wq, y, wq, hq);
  if (n.chave) p.qr_url(x0 + W - wq + (wq - lado) / 2, y + (hq - lado) / 2, lado, urlNfse(n.chave));
  return y + hq + 6;
}
function cabecalhoNeutroNfse(p, n) {
  const x0 = MARGEM, W = A4[0] - 2 * MARGEM;
  let y = MARGEM;
  p.ret(x0, y, W, 58);
  p.texto(x0 + 8, y + 18, "DANFSe", 16, true);
  p.texto(x0 + 8, y + 30, "Documento Auxiliar da NFS-e", 7);
  p.texto(x0 + 8, y + 40, "Nota Fiscal de Serviço eletrônica – " + (n.gerador === "Prefeitura" ? "Prefeitura" : "padrão nacional"), 7);
  p.texto(x0 + W / 2, y + 18, n.emit.nome, 10, true, "c", W / 2 - 20);
  p.texto(x0 + W - 8, y + 18, `NFS-e nº ${n.numero}`, 13, true, "d");
  p.texto(x0 + W - 8, y + 30, `Emitida em ${data(n.dh_proc || n.dh_emi)} ${hora(n.dh_proc || n.dh_emi)}`, 7, false, "d");
  p.texto(x0 + W - 8, y + 40, `Competência ${data(n.compet)}`, 7, false, "d");
  p.texto(x0 + W - 8, y + 50, `DPS série ${n.dps_serie} nº ${n.dps_num}`, 7, false, "d");
  y += 62;
  campo(p, x0, y, W, 24, "Chave de acesso – " + (n.gerador === "Prefeitura" ? "consulte no portal da nota da prefeitura"
    : "consulte em www.nfse.gov.br/consultapublica"), chaveFmt(n.chave), 9, true, "c");
  return y + 30;
}
function informacoes(n) {
  const out = [];
  if (n.info) out.push(n.info);
  const v = fl(n.v_serv);
  if (n.simples) {
    out.push("Documento emitido por ME ou EPP optante pelo Simples Nacional.");
    if (n.p_sn) out.push(`Valor aproximado dos tributos: R$ ${num(v * fl(n.p_sn) / 100)} (${num(n.p_sn)}% do valor do serviço) – Lei 12.741/2012.`);
  } else {
    let trib = 0;
    for (const k of ["v_iss", "v_pis", "v_cofins"]) trib += fl(n[k]);
    if (trib) out.push(`Valor aproximado dos tributos: R$ ${num(trib)} (ISS, PIS e COFINS desta nota) – Lei 12.741/2012.`);
  }
  if (["2", "3"].includes(n.ret_iss)) out.push("O ISS desta nota é retido e recolhido pelo " + (n.ret_iss === "2" ? "tomador." : "intermediário."));
  if (n.ibs || n.cbs) out.push("IBS e CBS informados para fins de transição da Reforma Tributária (LC 214/2025); em 2026 não são cobrados.");
  out.push("Local da prestação: " + (n.loc_prest || "—") + " · local de incidência do ISS: " + (n.loc_incid || "—") + ".");
  return out;
}
function parteInferior(p, n, y) {
  const x0 = MARGEM, W = A4[0] - 2 * MARGEM;
  const fim = A4[1] - MARGEM - 14, altRec = 56;
  y = secao(p, x0, y, "INFORMAÇÕES COMPLEMENTARES");
  const h = fim - altRec - 13 - y;
  if (h < 30) return;
  p.ret(x0, y, W, h);
  let ly = y + 12;
  for (const par of informacoes(n)) {
    for (const ln of quebrar(par, 7.2, W - 12)) {
      if (ly > y + h - 4) break;
      p.texto(x0 + 6, ly, ln, 7.2);
      ly += 9.5;
    }
    ly += 3;
  }
  y = secao(p, x0, y + h + 4, "COMPROVANTE DE RECEBIMENTO");
  p.ret(x0, y, W, altRec);
  p.texto(x0 + 6, y + 12, `Recebi(emos) de ${n.emit.nome} os serviços constantes desta NFS-e nº ${n.numero}, ` +
    `no valor líquido de R$ ${num(n.v_liq || 0)}.`, 7.2, false, "e", W - 12);
  p.ret(x0 + 6, y + 20, 120, 30);
  p.escrever(x0 + 9, y + 27, "DATA DO RECEBIMENTO", 5, false, CINZA);
  p.ret(x0 + 132, y + 20, W - 138, 30);
  p.escrever(x0 + 135, y + 27, "IDENTIFICAÇÃO E ASSINATURA DO RECEBEDOR", 5, false, CINZA);
}
function corpoNfse(p, n, y, cancelada, tm) {
  const x0 = MARGEM, W = A4[0] - 2 * MARGEM;
  for (const [titulo, e] of [["PRESTADOR DO SERVIÇO", n.emit], ["TOMADOR DO SERVIÇO", n.toma]]) {
    y = secao(p, x0, y, titulo);
    campo(p, x0, y, W * 0.62, 22, "Nome / razão social", e.nome, 8, true);
    campo(p, x0 + W * 0.62, y, W * 0.23, 22, "CNPJ / CPF", doc(e.doc), 8, false, "c");
    campo(p, x0 + W * 0.85, y, W * 0.15, 22, "Inscrição municipal", e.im || "—", 8, false, "c");
    y += 22;
    campo(p, x0, y, W * 0.62, 22, "Endereço", e.end, 7.5);
    campo(p, x0 + W * 0.62, y, W * 0.14, 22, "CEP", cep(e.cep), 7.5, false, "c");
    campo(p, x0 + W * 0.76, y, W * 0.24, 22, "E-mail / telefone", [e.email, e.fone].filter((v) => v).join(" · ") || "—", 7);
    y += 28;
  }
  y = secao(p, x0, y, "SERVIÇO PRESTADO");
  campo(p, x0, y, W * 0.62, 22, "Código de tributação nacional", `${fmtTrib(n.c_trib_nac)} – ${n.x_trib_nac}`, 7);
  campo(p, x0 + W * 0.62, y, W * 0.38, 22, "Código municipal", strip(`${n.c_trib_mun} – ${n.x_trib_mun}`, " –"), 7);
  y += 22;
  campo(p, x0, y, W * 0.62, 22, "NBS", strip(`${n.c_nbs} – ${n.x_nbs}`, " –"), 7);
  campo(p, x0 + W * 0.62, y, W * 0.19, 22, "Local da prestação", n.loc_prest, 7.5, false, "c");
  campo(p, x0 + W * 0.81, y, W * 0.19, 22, "Local de incidência", n.loc_incid, 7.5, false, "c");
  y += 22;
  const linhas = quebrar(n.descricao, 8, W - 10).slice(0, 18);
  const h = 14 + 10 * Math.max(tm ? 9 : 2, linhas.length);
  p.ret(x0, y, W, h);
  if (tm) p.escrever(x0 + 2.5, y + 6.5, "DESCRIÇÃO DO SERVIÇO", 5, false, "#76766D");
  else p.texto(x0 + 2, y + 6.5, "DESCRIÇÃO DO SERVIÇO", 5.2);
  linhas.forEach((ln, k) => p.texto(x0 + 4, y + 17 + 10 * k, ln, 8));
  y += h + 6;
  y = secao(p, x0, y, "TRIBUTAÇÃO");
  const issTxt = (n.trib_iss in TRIB_ISS ? TRIB_ISS[n.trib_iss] : n.trib_iss) + (n.p_iss ? ` · alíquota ${num(n.p_iss)}%` : "");
  campo(p, x0, y, W * 0.34, 22, "ISSQN", issTxt, 7.5);
  campo(p, x0 + W * 0.34, y, W * 0.22, 22, "Retenção do ISSQN", n.ret_iss in RET_ISS ? RET_ISS[n.ret_iss] : n.ret_iss, 7.5);
  campo(p, x0 + W * 0.56, y, W * 0.44, 22, "Regime", n.simples ? "Simples Nacional – tributos no DAS" + (n.p_sn ? ` (${num(n.p_sn)}% aprox.)` : "")
    : "Regime normal", 7.5);
  y += 22;
  if (n.v_pis || n.v_cofins) {
    campo(p, x0, y, W / 2, 22, `PIS (${num(n.p_pis)}%) – apuração própria`, "R$ " + num(n.v_pis || 0), 8, false, "d");
    campo(p, x0 + W / 2, y, W / 2, 22, `COFINS (${num(n.p_cofins)}%) – apuração própria`, "R$ " + num(n.v_cofins || 0), 8, false, "d");
    y += 22;
  }
  if (n.ibs || n.cbs) {
    campo(p, x0, y, W / 2, 22, `IBS (${num(n.p_ibs)}%) – reforma tributária, informativo`, "R$ " + num(n.ibs || 0), 8, false, "d");
    campo(p, x0 + W / 2, y, W / 2, 22, `CBS (${num(n.p_cbs)}%) – reforma tributária, informativo`, "R$ " + num(n.cbs || 0), 8, false, "d");
    y += 22;
  }
  y += 6;
  y = secao(p, x0, y, "VALORES");
  const cols = [["Valor do serviço", n.v_serv], ["Desconto incondicionado", n.v_desc || 0], ["ISSQN", n.v_iss || 0],
    ["Retenções", n.v_ret || 0], ["VALOR LÍQUIDO", n.v_liq]];
  const w = W / cols.length;
  cols.forEach(([r, v], k) => {
    const ult = k === cols.length - 1;
    if (tm && ult) { p.destaque(x0 + k * w, y, w, 26, r, "R$ " + num(v || 0), 11); return; }
    campo(p, x0 + k * w, y, w, 26, r, "R$ " + num(v || 0), ult ? 10 : 8.5, ult, "d");
  });
  y += 32;
  const onde = n.gerador === "Prefeitura" ? "no portal da nota da prefeitura" : "em www.nfse.gov.br/consultapublica";
  if (tm) {
    parteInferior(p, n, y);
    p.rodape(x0, W, `${tm.nome} · documento gerado pelo Lumeris Financeiro a partir do XML autorizado (${n.gerador})`);
  } else {
    p.texto(x0, y + 8, `Documento gerado pelo Lumeris Financeiro a partir do XML autorizado (${n.gerador}). ` +
      `A validade se confere pela chave de acesso ${onde}.`, 6.5);
  }
  if (cancelada) p.marca("CANCELADA");
  else if (n.amb === "2") p.marca("SEM VALOR FISCAL", 64);
  return [p];
}
function paginasDanfse(xml, cancelada = false, marca = null) {
  const n = lerXmlNfse(xml);
  const tm = marca ? tema(marca) : null;
  let p, y;
  if (tm) { p = new PaginaMarca(tm); y = cabecalhoMarcaNfse(p, n); } else { p = new Pagina(); y = cabecalhoNeutroNfse(p, n); }
  return corpoNfse(p, n, y, cancelada, tm);
}
function gerarDanfse(xml, cancelada = false, marca = null) {
  const n = lerXmlNfse(xml);
  const titulo = `NFS-e ${n.numero} - ${n.emit.nome}`;
  const pgs = paginasDanfse(xml, cancelada, marca);
  return pgs[0].tema ? montarRico(pgs, titulo) : montarPdf(pgs, titulo);
}

module.exports = {
  gerarDanfe, gerarDanfse, gerarResumo, paginasDanfe, paginasDanfse, lerXmlNfe, lerXmlNfse,
  qrGerar, code128c, largura, quebrar, num, montarPdf, montarRico, Pagina, PaginaRica, tema, Imagem, cortar, limitar, paginasDanfe, paginasDanfse,
};
