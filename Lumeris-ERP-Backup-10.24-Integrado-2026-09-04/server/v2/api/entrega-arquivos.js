"use strict";
// Arquivos sem dependência nova: PDF de texto simples, ZIP (escrita/leitura) e XLSX mínimo (gerar e ler).
// O XLSX gerado é planilha simples (sem estilos/fórmulas) e a
// leitura entende células de texto/número/data do Excel comum.
const zlib = require("zlib");

// ------------------------------------------------------------------ CRC32/ZIP
const CRC_TABELA = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABELA[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
// arquivos: [{nome, dados:Buffer}] -> Buffer zip (deflate).
function zipGerar(arquivos) {
  const partes = [], central = [];
  let desloc = 0;
  for (const a of arquivos) {
    const nome = Buffer.from(a.nome, "utf8");
    const dados = Buffer.isBuffer(a.dados) ? a.dados : Buffer.from(String(a.dados), "utf8");
    const comp = zlib.deflateRawSync(dados);
    const crc = crc32(dados);
    const cab = Buffer.alloc(30);
    cab.writeUInt32LE(0x04034b50, 0); cab.writeUInt16LE(20, 4); cab.writeUInt16LE(0x0800, 6);
    cab.writeUInt16LE(8, 8); cab.writeUInt32LE(crc, 14);
    cab.writeUInt32LE(comp.length, 18); cab.writeUInt32LE(dados.length, 22);
    cab.writeUInt16LE(nome.length, 26);
    partes.push(cab, nome, comp);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(8, 10); cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(dados.length, 24);
    cen.writeUInt16LE(nome.length, 28); cen.writeUInt32LE(desloc, 42);
    central.push(cen, nome);
    desloc += cab.length + nome.length + comp.length;
  }
  const cenBuf = Buffer.concat(central);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(arquivos.length, 8); fim.writeUInt16LE(arquivos.length, 10);
  fim.writeUInt32LE(cenBuf.length, 12); fim.writeUInt32LE(desloc, 16);
  return Buffer.concat([...partes, cenBuf, fim]);
}
// Lê zip (stored/deflate) -> Map nome->Buffer. Erro claro se não for zip.
function zipLer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error("Arquivo não é um ZIP/XLSX válido.");
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65536); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("Arquivo não é um ZIP/XLSX válido.");
  const total = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  for (let n = 0; n < total; n++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const metodo = buf.readUInt16LE(pos + 10);
    const compTam = buf.readUInt32LE(pos + 20);
    const nomeTam = buf.readUInt16LE(pos + 28);
    const extraTam = buf.readUInt16LE(pos + 30);
    const comentTam = buf.readUInt16LE(pos + 32);
    const local = buf.readUInt32LE(pos + 42);
    const nome = buf.subarray(pos + 46, pos + 46 + nomeTam).toString("utf8");
    const lnomeTam = buf.readUInt16LE(local + 26);
    const lextraTam = buf.readUInt16LE(local + 28);
    const ini = local + 30 + lnomeTam + lextraTam;
    const comp = buf.subarray(ini, ini + compTam);
    out.set(nome, metodo === 8 ? zlib.inflateRawSync(comp) : Buffer.from(comp));
    pos += 46 + nomeTam + extraTam + comentTam;
  }
  return out;
}

// ------------------------------------------------------------------ XML mínimo
const xmlEsc = (v) => String(v === null || v === undefined ? "" : v)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function xmlDesesc(t) {
  return String(t || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&");
}

// ------------------------------------------------------------------ XLSX
const colLetra = (i) => { let s = ""; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
// abas: [{nome, linhas:[[celula,...],...]}] (número vira número, resto texto)
function xlsxGerar(abas) {
  const arquivos = [];
  const folhas = abas.map((a, i) => ({ nome: String(a.nome || `Planilha${i + 1}`).slice(0, 31), id: i + 1, linhas: a.linhas || [] }));
  arquivos.push({ nome: "[Content_Types].xml", dados:
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    folhas.map((f) => `<Override PartName="/xl/worksheets/sheet${f.id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") +
    `</Types>` });
  arquivos.push({ nome: "_rels/.rels", dados:
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` });
  arquivos.push({ nome: "xl/workbook.xml", dados:
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>` +
    folhas.map((f) => `<sheet name="${xmlEsc(f.nome)}" sheetId="${f.id}" r:id="rId${f.id}"/>`).join("") + `</sheets></workbook>` });
  arquivos.push({ nome: "xl/_rels/workbook.xml.rels", dados:
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    folhas.map((f) => `<Relationship Id="rId${f.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${f.id}.xml"/>`).join("") +
    `</Relationships>` });
  for (const f of folhas) {
    const rows = f.linhas.map((linha, ri) => {
      const cels = (linha || []).map((v, ci) => {
        if (v === null || v === undefined || v === "") return "";
        const ref = `${colLetra(ci)}${ri + 1}`;
        if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
        return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
      }).join("");
      return `<row r="${ri + 1}">${cels}</row>`;
    }).join("");
    arquivos.push({ nome: `xl/worksheets/sheet${f.id}.xml`, dados:
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>` });
  }
  return zipGerar(arquivos);
}
// Buffer xlsx -> {abas: Map nome->[ [celula,...], ... ]} (texto/número)
function xlsxLer(buf) {
  const arquivos = zipLer(buf);
  const shared = [];
  const ss = arquivos.get("xl/sharedStrings.xml");
  if (ss) {
    for (const m of ss.toString("utf8").matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      shared.push([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => xmlDesesc(x[1])).join(""));
    }
  }
  const wb = (arquivos.get("xl/workbook.xml") || Buffer.alloc(0)).toString("utf8");
  const rels = (arquivos.get("xl/_rels/workbook.xml.rels") || Buffer.alloc(0)).toString("utf8");
  const alvo = {};
  for (const m of rels.matchAll(/<Relationship[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)) alvo[m[1]] = m[2];
  const abas = new Map();
  for (const m of wb.matchAll(/<sheet[^>]*name="([^"]*)"[^>]*r:id="([^"]+)"/g)) {
    const nome = xmlDesesc(m[1]);
    let caminho = alvo[m[2]] || "";
    if (caminho.startsWith("/")) caminho = caminho.slice(1);
    else if (!caminho.startsWith("xl/")) caminho = "xl/" + caminho;
    const xml = arquivos.get(caminho);
    if (!xml) continue;
    const linhas = [];
    for (const rm of xml.toString("utf8").matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const linha = [];
      for (const cm of rm[1].matchAll(/<c\s+([^>]*)>([\s\S]*?)<\/c>|<c\s+([^>]*)\/>/g)) {
        const attrs = cm[1] || cm[3] || "";
        const ref = (attrs.match(/r="([A-Z]+)\d+"/) || [])[1] || "";
        let col = 0;
        for (const ch of ref) col = col * 26 + (ch.charCodeAt(0) - 64);
        col = Math.max(0, col - 1);
        const corpo = cm[2] || "";
        const tipo = (attrs.match(/t="([^"]+)"/) || [])[1] || "";
        let valor = "";
        if (tipo === "inlineStr" || tipo === "str") {
          valor = [...corpo.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => xmlDesesc(x[1])).join("");
          if (!valor) { const v = corpo.match(/<v>([\s\S]*?)<\/v>/); valor = v ? xmlDesesc(v[1]) : ""; }
        } else {
          const v = corpo.match(/<v>([\s\S]*?)<\/v>/);
          if (v) valor = tipo === "s" ? (shared[Number(v[1])] ?? "") : (Number.isFinite(Number(v[1])) ? Number(v[1]) : xmlDesesc(v[1]));
        }
        while (linha.length < col) linha.push("");
        linha[col] = valor;
      }
      linhas.push(linha);
    }
    abas.set(nome, linhas);
  }
  if (!abas.size) throw new Error("Planilha sem abas legíveis (XLSX esperado).");
  return { abas };
}

// ------------------------------------------------------------------ PDF de texto
// linhas: [{t:texto, tam, negrito, espacoAntes}] ou strings. A4, Helvetica.
function pdfTexto(linhas, titulo) {
  const esc = (t) => String(t).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
  const quebra = (texto, tam) => {
    const max = Math.floor(500 / (tam * 0.52));
    const out = [];
    for (const par of String(texto ?? "").split("\n")) {
      if (par.length <= max) { out.push(par); continue; }
      let atual = "";
      for (const palavra of par.split(/\s+/)) {
        if ((atual + " " + palavra).trim().length > max && atual) { out.push(atual); atual = palavra; }
        else atual = (atual + " " + palavra).trim();
      }
      if (atual) out.push(atual);
    }
    return out.length ? out : [""];
  };
  const paginas = [[]];
  let y = 790;
  const por = (texto, tam, negrito, espaco) => {
    y -= espaco || 0;
    for (const ln of quebra(texto, tam)) {
      if (y < 50) { paginas.push([]); y = 790; }
      paginas[paginas.length - 1].push(`BT /${negrito ? "F2" : "F1"} ${tam} Tf 48 ${y} Td (${esc(ln)}) Tj ET`);
      y -= tam * 1.35;
    }
  };
  if (titulo) { por(titulo, 16, true, 0); y -= 8; }
  for (const l of linhas || []) {
    if (typeof l === "string") por(l, 10.5, false, 0);
    else por(l.t ?? "", l.tam || 10.5, !!l.negrito, l.espacoAntes || 0);
  }
  const objetos = [];
  const add = (s) => { objetos.push(Buffer.isBuffer(s) ? s : Buffer.from(s, "latin1")); return objetos.length; };
  add(""); // 1 catálogo (preenchido depois)
  add(""); // 2 páginas
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const idsPaginas = [];
  for (const pg of paginas) {
    const fluxo = Buffer.from(pg.join("\n"), "latin1");
    const idFluxo = add(Buffer.concat([Buffer.from(`<< /Length ${fluxo.length} >>\nstream\n`, "latin1"), fluxo, Buffer.from("\nendstream", "latin1")]));
    idsPaginas.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${idFluxo} 0 R >>`));
  }
  objetos[0] = Buffer.from("<< /Type /Catalog /Pages 2 0 R >>", "latin1");
  objetos[1] = Buffer.from(`<< /Type /Pages /Kids [${idsPaginas.map((i) => `${i} 0 R`).join(" ")}] /Count ${idsPaginas.length} >>`, "latin1");
  let saida = Buffer.from("%PDF-1.4\n", "latin1");
  const posicoes = [0];
  objetos.forEach((o, i) => {
    posicoes.push(saida.length);
    saida = Buffer.concat([saida, Buffer.from(`${i + 1} 0 obj\n`, "latin1"), o, Buffer.from("\nendobj\n", "latin1")]);
  });
  const xref = saida.length;
  let tabela = `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objetos.length; i++) tabela += `${String(posicoes[i]).padStart(10, "0")} 00000 n \n`;
  tabela += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.concat([saida, Buffer.from(tabela, "latin1")]);
}

module.exports = { zipGerar, zipLer, xlsxGerar, xlsxLer, pdfTexto, xmlEsc, xmlDesesc, crc32 };
