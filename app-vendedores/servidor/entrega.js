"use strict";
// Entrega técnica do app: monta o documento de 11 slides do modelo da Lumeris
// (preto, branco/off-white e amarelo-solar) com os dados e as fotos que a pessoa
// preencheu no celular. Sem biblioteca: PDF e PowerPoint são escritos aqui,
// como o resto do app (o servidor da empresa roda Node 16).
const { ErroApp } = require("./erp");

const W = 841.89, H = 595.28; // A4 paisagem, igual ao modelo
const PRETO = "0D0C0A", BRANCO = "FFFFFF", AMARELO = "FBBF07", CLARO = "F3F4F0", CINZA = "76766D", TEXTO = "2B2B2B", LINHA = "E2E0D8";
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

const txt = (v, n = 300) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, n);
const textoLongo = (v, n = 1200) => String(v == null ? "" : v).trim().slice(0, n);
const numero = (v) => { const n = Number(String(v == null ? "" : v).replace(/\./g, "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
const br = (v, casas = 2) => (typeof v === "number" ? v : numero(v)).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });
const brl = (v) => (numero(v) ? `R$ ${br(v)}` : "—");
function dataExt(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? `${Number(m[3])} de ${MESES[Number(m[2]) - 1]} de ${m[1]}` : txt(iso, 40);
}

// Foto vem do celular já virada JPEG (data URL). Aqui só confere e guarda os bytes.
function fotoDe(v) {
  if (!v) return null;
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(v));
  if (!m) throw new ErroApp("Uma foto não foi reconhecida. Tire ou escolha a foto de novo.");
  const bytes = Buffer.from(m[1], "base64");
  if (bytes.length < 100 || bytes.length > 6 * 1024 * 1024 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new ErroApp("Uma foto está grande demais ou não é uma imagem válida.");
  // tamanho do JPEG, para preencher o quadro sem deformar
  let i = 2, w = 0, h = 0;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) break;
    const marca = bytes[i + 1], tam = bytes.readUInt16BE(i + 2);
    if (marca >= 0xc0 && marca <= 0xcf && marca !== 0xc4 && marca !== 0xc8 && marca !== 0xcc) { h = bytes.readUInt16BE(i + 5); w = bytes.readUInt16BE(i + 7); break; }
    i += 2 + tam;
  }
  return { bytes, w: w || 4, h: h || 3 };
}

const FOTOS = ["capa", "quadro1", "quadro2", "inversor", "paineis1", "paineis2", "monitoramento", "identificacao1", "identificacao2", "fatura", "diagrama", "seguro", "assinatura", "encerramento"];
function limpar(corpo) {
  const d = corpo && typeof corpo === "object" ? corpo : {};
  const fotos = {};
  for (const k of FOTOS) fotos[k] = fotoDe(d.fotos && d.fotos[k]);
  const placas = Math.trunc(numero(d.placas)), potencia = Math.trunc(numero(d.potencia_placa));
  const out = {
    cliente: txt(d.cliente, 120), proposta: txt(d.proposta, 40), cidade: txt(d.cidade, 80) || "Sorocaba",
    data: txt(d.data, 20), placas, potencia,
    kwp: placas && potencia ? (placas * potencia) / 1000 : numero(d.kwp),
    inversor_tipo: txt(d.inversor_tipo, 80), app: txt(d.app, 60), usuario: txt(d.usuario, 120),
    acesso: txt(d.acesso, 120), senha: txt(d.senha, 80),
    coberturas: textoLongo(d.coberturas, 900),
    plano1: numero(d.plano1), plano2: numero(d.plano2), plano3: numero(d.plano3),
    conclusao: textoLongo(d.conclusao, 900), recomendacoes: textoLongo(d.recomendacoes, 1200),
    responsavel: txt(d.responsavel, 120), fotos,
  };
  if (!out.cliente) throw new ErroApp("Informe o nome do cliente.");
  if (!out.proposta) throw new ErroApp("Informe o código da proposta (ex.: LE 1302-08-26).");
  return out;
}

// ------------------------------------------------------------------ slides
// Cada slide é uma lista de peças; o PDF e o PowerPoint desenham as mesmas peças.
function slides(d) {
  const f = d.fotos, lista = [];
  const cab = (titulo) => [
    { t: "caixa", x: 48, y: 0, w: 64, h: 5, cor: AMARELO },
    { t: "texto", x: 793, y: 52, texto: "LUMERIS", tam: 15, negrito: true, cor: PRETO, alinhar: "d" },
    { t: "texto", x: 793, y: 68, texto: "ENGENHARIA", tam: 8, cor: CINZA, alinhar: "d" },
    { t: "caixa", x: 48, y: 47, w: 5, h: 27, cor: AMARELO },
    { t: "texto", x: 64, y: 68, texto: titulo, tam: 23, negrito: true, cor: PRETO, largura: 560 },
    { t: "texto", x: 64, y: 88, texto: `Entrega técnica · ${d.proposta} · ${d.cliente}`, tam: 9.5, cor: CINZA, largura: 560 },
    { t: "linha", x: 48, y: 99, x2: 793, y2: 99, cor: LINHA },
  ];
  const rodape = (n) => [
    { t: "linha", x: 48, y: H - 40, x2: 793, y2: H - 40, cor: LINHA },
    { t: "caixa", x: 48, y: H - 27, w: 18, h: 2.5, cor: AMARELO },
    { t: "texto", x: 74, y: H - 23, texto: `Lumeris Engenharia · Entrega técnica · ${d.proposta} · ${d.cliente}`, tam: 8, cor: CINZA, largura: 620 },
    { t: "texto", x: 793, y: H - 23, texto: String(n).padStart(2, "0"), tam: 9, negrito: true, cor: PRETO, alinhar: "d" },
  ];
  const foto = (img, x, y, w, h, legenda) => [
    { t: "caixa", x, y, w, h, cor: CLARO },
    ...(img ? [{ t: "foto", img, x, y, w, h }] : [{ t: "texto", x: x + w / 2, y: y + h / 2, texto: "foto não enviada", tam: 10, cor: CINZA, alinhar: "c" }]),
    ...(legenda ? [{ t: "caixa", x, y: y + h + 7, w: 10, h: 2, cor: AMARELO },
      { t: "texto", x: x + 15, y: y + h + 12, texto: legenda, tam: 9, negrito: true, cor: TEXTO, largura: w - 15 }] : []),
  ];
  const paragrafo = (x, y, texto, tam, largura, cor) => ({ t: "paragrafo", x, y, texto, tam, largura, cor: cor || TEXTO });
  const destaque = (x, y, w, linhas) => {
    const h = 18 + linhas.length * 24, pecas = [{ t: "caixa", x, y, w: 4, h, cor: AMARELO }, { t: "caixa", x: x + 4, y, w: w - 4, h, cor: CLARO }];
    linhas.forEach(([rot, val], k) => {
      pecas.push({ t: "texto", x: x + 16, y: y + 28 + k * 24, texto: rot, tam: 11, negrito: true, cor: PRETO });
      pecas.push({ t: "texto", x: x + 16 + rot.length * 6.6, y: y + 28 + k * 24, texto: val, tam: 11, cor: PRETO, largura: w - 30 - rot.length * 6.6 });
    });
    return pecas;
  };
  const secao = (n, titulo, intro, fotos, lado) => lista.push([
    ...cab(titulo), paragrafo(64, 104, intro, 11, 700, CINZA), ...fotos, ...lado, ...rodape(n)]);

  // 01 capa
  lista.push([
    { t: "caixa", x: 0, y: 0, w: W, h: H, cor: PRETO },
    ...(f.capa ? [{ t: "foto", img: f.capa, x: 470, y: 0, w: W - 470, h: H }] : []),
    { t: "caixa", x: 470, y: 0, w: 6, h: H, cor: AMARELO },
    { t: "texto", x: 60, y: 82, texto: "LUMERIS", tam: 26, negrito: true, cor: BRANCO },
    { t: "texto", x: 60, y: 104, texto: "ENGENHARIA", tam: 11, cor: AMARELO },
    { t: "texto", x: 60, y: 230, texto: "Entrega", tam: 46, negrito: true, cor: BRANCO },
    { t: "texto", x: 60, y: 282, texto: "técnica", tam: 46, negrito: true, cor: AMARELO },
    paragrafo(60, 300, "Sistema fotovoltaico instalado e em operação", 14, 380, "D9D7CF"),
    { t: "texto", x: 60, y: 392, texto: `Cliente ${d.cliente}`, tam: 15, negrito: true, cor: BRANCO, largura: 380 },
    { t: "texto", x: 60, y: 420, texto: `Proposta ${d.proposta}`, tam: 13, cor: "D9D7CF", largura: 380 },
    { t: "texto", x: 60, y: 500, texto: `${d.cidade} · ${dataExt(d.data)}`, tam: 12, cor: AMARELO, largura: 380 },
    { t: "caixa", x: 0, y: H - 8, w: W, h: 8, cor: AMARELO },
  ]);
  // 02 quadro elétrico
  secao(2, "Quadro elétrico e proteções",
    "O quadro elétrico de um sistema fotovoltaico protege, controla e distribui a energia gerada, garantindo a segurança e o funcionamento adequado da instalação.",
    [...foto(f.quadro1, 48, 150, 330, 330, "Quadro de comando CA"), ...foto(f.quadro2, 392, 150, 180, 330, "Proteções")],
    [paragrafo(596, 156, "Instalação acessível", 14, 197, PRETO),
     paragrafo(596, 182, "O quadro de comando foi instalado em um local de fácil acesso, facilitando a operação, a inspeção e a manutenção do sistema.", 11, 197),
     ...destaque(596, 330, 197, [["Proteção, controle e", ""], ["distribuição em um", ""], ["único ponto.", ""]])]);
  // 03 inversor
  secao(3, "Inversor",
    "O inversor converte a corrente contínua gerada pelos módulos fotovoltaicos em corrente alternada, permitindo o uso da energia na instalação elétrica com segurança e eficiência.",
    foto(f.inversor, 48, 150, 400, 330, d.inversor_tipo || "Inversor instalado"),
    [paragrafo(480, 156, "Geração acompanhada de perto", 14, 313, PRETO),
     paragrafo(480, 182, "Cada módulo trabalha no seu melhor ponto de geração, com máximo aproveitamento mesmo com sombreamento ou diferenças entre os painéis.", 11.5, 313),
     ...(d.inversor_tipo ? destaque(480, 320, 313, [["Equipamento: ", d.inversor_tipo]]) : [])]);
  // 04 painéis
  secao(4, "Painéis fotovoltaicos",
    d.placas && d.potencia ? `${d.placas} placas · ${d.potencia} W cada · potência total de ${br(d.kwp)} kWp` : "Módulos fotovoltaicos instalados no telhado.",
    [...foto(f.paineis1, 48, 150, 362, 330, "Módulos instalados"), ...foto(f.paineis2, 424, 150, 362, 330, "Estrutura de fixação")],
    []);
  // 05 monitoramento
  secao(5, "Aplicativo de monitoramento do sistema", "Acompanhamento em tempo real pelo celular.",
    foto(f.monitoramento, 48, 150, 250, 350, "Aplicativo de monitoramento"),
    [paragrafo(330, 156, "Acompanhamento em tempo real", 14, 463, PRETO),
     paragrafo(330, 182, "O monitoramento é realizado por smartphone, com aplicativo dedicado para acompanhar o desempenho e a geração de energia.", 11.5, 463),
     ...destaque(330, 280, 463, [["App: ", d.app || "—"], ["Usuário: ", d.usuario || "—"], ["Acesso: ", d.acesso || "—"], ["Senha: ", d.senha || "—"]])]);
  // 06 identificação
  secao(6, "Identificação da geração", "Sinalização conforme a concessionária.",
    [...foto(f.identificacao1, 48, 150, 330, 330, "Padrão de entrada"), ...foto(f.identificacao2, 392, 150, 180, 330, "Placa de autogeração")],
    [paragrafo(596, 156, "Sinalização conforme a concessionária", 13, 197, PRETO),
     paragrafo(596, 206, "Foi realizada a identificação de autogeração de energia no padrão de entrada da unidade consumidora, em conformidade com os requisitos da concessionária. A sinalização indica a existência de um sistema de geração distribuída e contribui para a segurança de quem opera e faz manutenção.", 11, 197)]);
  // 07 fatura
  secao(7, "Demonstrativo da fatura", "Na fatura: saldo acumulado no sistema e energia injetada.",
    [...foto(f.fatura, 48, 150, 362, 340, "Fatura da concessionária"), ...foto(f.diagrama, 424, 150, 362, 340, "Como a energia circula")],
    []);
  // 08 seguro
  secao(8, "Recomendação: seguro do equipamento",
    "Para maior segurança e proteção do investimento realizado, oferecemos o seguro para os equipamentos do sistema fotovoltaico, garantindo cobertura contra danos elétricos, fenômenos naturais, furtos e outros imprevistos.",
    foto(f.seguro, 48, 190, 400, 290, "Módulo danificado em um vendaval"),
    [paragrafo(480, 196, "Coberturas", 14, 313, PRETO),
     paragrafo(480, 222, d.coberturas || "Danos elétricos, fenômenos naturais, furto e roubo, quebra acidental e responsabilidade civil, conforme as condições da apólice.", 11.5, 313)]);
  // 09 planos
  lista.push([...cab("Recomendação: seguro do equipamento"),
    paragrafo(64, 104, "Planos de proteção para 1, 2 e 3 anos. Escolha o período que melhor protege o seu investimento.", 11, 700, CINZA),
    ...[["1 ano", d.plano1], ["2 anos", d.plano2], ["3 anos", d.plano3]].flatMap(([rot, val], k) => {
      const x = 48 + k * 255;
      return [{ t: "caixa", x, y: 170, w: 235, h: 190, cor: k === 1 ? PRETO : CLARO },
        { t: "caixa", x, y: 170, w: 235, h: 6, cor: AMARELO },
        { t: "texto", x: x + 117, y: 230, texto: rot, tam: 20, negrito: true, cor: k === 1 ? AMARELO : PRETO, alinhar: "c" },
        { t: "texto", x: x + 117, y: 282, texto: brl(val), tam: 22, negrito: true, cor: k === 1 ? BRANCO : PRETO, alinhar: "c", largura: 215 },
        { t: "texto", x: x + 117, y: 316, texto: "cobertura do equipamento", tam: 10, cor: k === 1 ? "D9D7CF" : CINZA, alinhar: "c" }];
    }),
    paragrafo(64, 400, "A Lumeris pode ativar a cobertura junto à entrega do sistema.", 12, 700),
    ...rodape(9)]);
  // 10 conclusão
  const recs = (d.recomendacoes || "Seguro sempre ativo · Mantenha o seguro dos equipamentos ativo para evitar prejuízo financeiro em caso de desastre natural.\nLimpeza e manutenção preventiva · Realize a limpeza dos módulos fotovoltaicos em conjunto com a manutenção preventiva periódica, preferencialmente a cada 6 meses.")
    .split(/\n+/).map((x) => x.trim()).filter(Boolean).slice(0, 4);
  lista.push([...cab("Conclusão"),
    paragrafo(64, 120, d.conclusao || "Sistema operando e armazenando os dados da geração, enviados para a nuvem por meio do aplicativo informado.", 13, 720),
    { t: "texto", x: 64, y: 210, texto: "Recomendações", tam: 15, negrito: true, cor: PRETO },
    ...recs.flatMap((r, k) => [{ t: "caixa", x: 64, y: 228 + k * 58, w: 34, h: 34, cor: AMARELO },
      { t: "texto", x: 81, y: 250 + k * 58, texto: `${k + 1}º`, tam: 12, negrito: true, cor: PRETO, alinhar: "c" },
      paragrafo(114, 228 + k * 58, r, 11.5, 670)]),
    { t: "texto", x: 64, y: 500, texto: `${d.cidade}, ${dataExt(d.data)}`, tam: 12, cor: PRETO, largura: 340 },
    ...(f.assinatura ? [{ t: "foto", img: f.assinatura, x: 540, y: 440, w: 220, h: 52 }] : []),
    { t: "linha", x: 493, y: 500, x2: 793, y2: 500, cor: PRETO },
    { t: "texto", x: 643, y: 516, texto: d.cliente, tam: 10.5, negrito: true, cor: PRETO, alinhar: "c", largura: 300 },
    { t: "texto", x: 643, y: 532, texto: "Cliente · assinatura feita na tela do app", tam: 9.5, cor: CINZA, alinhar: "c", largura: 300 },
    ...(d.responsavel ? [{ t: "texto", x: 64, y: 516, texto: `Responsável pela entrega: ${d.responsavel}`, tam: 9.5, cor: CINZA, largura: 400 }] : []),
    ...rodape(10)]);
  // 11 encerramento
  lista.push([
    { t: "caixa", x: 0, y: 0, w: W, h: H, cor: PRETO },
    ...(f.encerramento ? [{ t: "foto", img: f.encerramento, x: 470, y: 0, w: W - 470, h: H }] : []),
    { t: "caixa", x: 470, y: 0, w: 6, h: H, cor: AMARELO },
    paragrafo(60, 120, "Parabéns por escolher a Lumeris Engenharia", 28, 380, BRANCO),
    paragrafo(60, 230, "E por prezar pela sustentabilidade e pela redução de custos.", 14, 380, "D9D7CF"),
    { t: "texto", x: 60, y: 340, texto: "Obrigado!", tam: 30, negrito: true, cor: AMARELO },
    { t: "texto", x: 60, y: 500, texto: `${d.cliente} · Proposta ${d.proposta}`, tam: 11, cor: "D9D7CF", largura: 380 },
    { t: "caixa", x: 0, y: H - 8, w: W, h: 8, cor: AMARELO },
  ]);
  return lista;
}

// ------------------------------------------------------------------ PDF
const LATIN = { "—": "-", "–": "-", "“": '"', "”": '"', "‘": "'", "’": "'", "·": "-", "º": "o", "ª": "a" };
const latin1 = (s) => Buffer.from(String(s).replace(/[—–“”‘’·ºª]/g, (c) => LATIN[c]), "latin1");
const pdfTexto = (s) => latin1(s).toString("latin1").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
// largura aproximada da Helvetica, só para alinhar e quebrar linha
const larguraTexto = (s, tam, negrito) => String(s).length * tam * (negrito ? 0.56 : 0.52);
function quebrar(texto, tam, largura, negrito) {
  const linhas = [];
  for (const parte of String(texto).split(/\n+/)) {
    let atual = "";
    for (const palavra of parte.split(/\s+/).filter(Boolean)) {
      const teste = atual ? `${atual} ${palavra}` : palavra;
      if (larguraTexto(teste, tam, negrito) > largura && atual) { linhas.push(atual); atual = palavra; } else atual = teste;
    }
    if (atual) linhas.push(atual);
  }
  return linhas.length ? linhas : [""];
}
const corPdf = (hex) => [0, 2, 4].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3)).join(" ");

function gerarPdf(d) {
  const paginas = slides(d), objetos = [], imagens = new Map();
  const novo = (conteudo) => { objetos.push(conteudo); return objetos.length; }; // objetos[0] é o 1
  const fotoId = (img) => {
    if (!imagens.has(img)) {
      const id = novo(null);
      objetos[id - 1] = Buffer.concat([
        Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${img.w} /Height ${img.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>\nstream\n`),
        img.bytes, Buffer.from("\nendstream")]);
      imagens.set(img, id);
    }
    return imagens.get(img);
  };
  const fonte = novo("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const fonteNegrito = novo("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const paginasId = novo(null), idsPaginas = [];
  for (const pecas of paginas) {
    const ops = [], recursos = [];
    const texto = (x, y, s, tam, negrito, cor, alinhar, largura) => {
      let t = String(s);
      if (largura) while (t.length > 3 && larguraTexto(t, tam, negrito) > largura) t = t.slice(0, -2);
      const w = larguraTexto(t, tam, negrito), xx = alinhar === "c" ? x - w / 2 : alinhar === "d" ? x - w : x;
      ops.push(`BT /${negrito ? "F2" : "F1"} ${tam} Tf ${corPdf(cor)} rg ${xx.toFixed(1)} ${(H - y).toFixed(1)} Td (${pdfTexto(t)}) Tj ET`);
    };
    for (const p of pecas) {
      if (p.t === "caixa") ops.push(`${corPdf(p.cor)} rg ${p.x} ${(H - p.y - p.h).toFixed(1)} ${p.w} ${p.h} re f`);
      else if (p.t === "linha") ops.push(`${corPdf(p.cor)} RG 0.8 w ${p.x} ${(H - p.y).toFixed(1)} m ${p.x2} ${(H - p.y2).toFixed(1)} l S`);
      else if (p.t === "texto") texto(p.x, p.y, p.texto, p.tam, p.negrito, p.cor, p.alinhar, p.largura);
      else if (p.t === "paragrafo") quebrar(p.texto, p.tam, p.largura, false).forEach((l, k) => texto(p.x, p.y + p.tam + k * p.tam * 1.45, l, p.tam, false, p.cor));
      else if (p.t === "foto") {
        const id = fotoId(p.img), nome = `Im${id}`;
        if (!recursos.includes(nome)) recursos.push(nome);
        const escala = Math.max(p.w / p.img.w, p.h / p.img.h), dw = p.img.w * escala, dh = p.img.h * escala;
        ops.push(`q ${p.x} ${(H - p.y - p.h).toFixed(1)} ${p.w} ${p.h} re W n ${dw.toFixed(1)} 0 0 ${dh.toFixed(1)} ${(p.x + (p.w - dw) / 2).toFixed(1)} ${(H - p.y - p.h + (p.h - dh) / 2).toFixed(1)} cm /${nome} Do Q`);
      }
    }
    const conteudo = Buffer.from(ops.join("\n"), "latin1");
    const fluxo = novo(Buffer.concat([Buffer.from(`<< /Length ${conteudo.length} >>\nstream\n`), conteudo, Buffer.from("\nendstream")]));
    const xobj = recursos.map((n) => `/${n} ${n.slice(2)} 0 R`).join(" ");
    idsPaginas.push(novo(`<< /Type /Page /Parent ${paginasId} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${fonte} 0 R /F2 ${fonteNegrito} 0 R >> ${xobj ? `/XObject << ${xobj} >>` : ""} >> /Contents ${fluxo} 0 R >>`));
  }
  objetos[paginasId - 1] = `<< /Type /Pages /Kids [${idsPaginas.map((i) => `${i} 0 R`).join(" ")}] /Count ${idsPaginas.length} >>`;
  const raiz = novo(`<< /Type /Catalog /Pages ${paginasId} 0 R >>`);
  const titulo = `Entrega Técnica ${d.proposta} - ${d.cliente}`;
  const info = novo(`<< /Title (${pdfTexto(titulo)}) /Author (Lumeris Engenharia) >>`);
  const partes = [Buffer.from("%PDF-1.4\n")], posicoes = [];
  let pos = partes[0].length;
  objetos.forEach((o, i) => {
    posicoes[i] = pos;
    const cab = Buffer.from(`${i + 1} 0 obj\n`), fim = Buffer.from("\nendobj\n"), corpo = Buffer.isBuffer(o) ? o : Buffer.from(String(o), "latin1");
    partes.push(cab, corpo, fim); pos += cab.length + corpo.length + fim.length;
  });
  const xref = pos;
  let tabela = `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
  for (const p of posicoes) tabela += `${String(p).padStart(10, "0")} 00000 n \n`;
  partes.push(Buffer.from(`${tabela}trailer\n<< /Size ${objetos.length + 1} /Root ${raiz} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF`));
  return { nome: `${titulo}.pdf`, tipo: "application/pdf", dados: Buffer.concat(partes) };
}

// ------------------------------------------------------------------ PowerPoint
const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function zip(arquivos) { // sem compressão: foto já é JPEG e texto é pouco
  const locais = [], centrais = []; let pos = 0;
  for (const [nome, dados] of arquivos) {
    const nomeB = Buffer.from(nome), crc = crc32(dados), cab = Buffer.alloc(30);
    cab.writeUInt32LE(0x04034b50, 0); cab.writeUInt16LE(20, 4); cab.writeUInt16LE(0x0800, 6);
    cab.writeUInt32LE(crc, 14); cab.writeUInt32LE(dados.length, 18); cab.writeUInt32LE(dados.length, 22);
    cab.writeUInt16LE(nomeB.length, 26);
    locais.push(cab, nomeB, dados);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(dados.length, 20); cen.writeUInt32LE(dados.length, 24);
    cen.writeUInt16LE(nomeB.length, 28); cen.writeUInt32LE(pos, 42);
    centrais.push(cen, nomeB);
    pos += cab.length + nomeB.length + dados.length;
  }
  const fim = Buffer.alloc(22), tamCentral = centrais.reduce((s, b) => s + b.length, 0);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(arquivos.length, 8); fim.writeUInt16LE(arquivos.length, 10);
  fim.writeUInt32LE(tamCentral, 12); fim.writeUInt32LE(pos, 16);
  return Buffer.concat([...locais, ...centrais, fim]);
}
const xmlEsc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const EMU = 12700; // 1 ponto em EMU
function gerarPptx(d) {
  const paginas = slides(d), midias = new Map(), arquivos = [];
  const fotoNome = (img) => {
    if (!midias.has(img)) { const n = `ppt/media/foto${midias.size + 1}.jpg`; midias.set(img, n); arquivos.push([n, img.bytes]); }
    return midias.get(img);
  };
  const slidesXml = paginas.map((pecas) => {
    const rels = [], formas = []; let id = 1;
    const caixaTexto = (x, y, w, h, linhas) => {
      const ps = linhas.map(([s, tam, negrito, cor, alinhar]) =>
        `<a:p><a:pPr algn="${alinhar === "c" ? "ctr" : alinhar === "d" ? "r" : "l"}"/><a:r><a:rPr lang="pt-BR" sz="${Math.round(tam * 100)}"${negrito ? ' b="1"' : ""}><a:solidFill><a:srgbClr val="${cor}"/></a:solidFill><a:latin typeface="Montserrat"/></a:rPr><a:t>${xmlEsc(s)}</a:t></a:r></a:p>`).join("");
      formas.push(`<p:sp><p:nvSpPr><p:cNvPr id="${++id}" name="Texto"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${Math.round(x * EMU)}" y="${Math.round(y * EMU)}"/><a:ext cx="${Math.round(w * EMU)}" cy="${Math.round(h * EMU)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square"><a:normAutofit/></a:bodyPr><a:lstStyle/>${ps}</p:txBody></p:sp>`);
    };
    for (const p of pecas) {
      if (p.t === "caixa") formas.push(`<p:sp><p:nvSpPr><p:cNvPr id="${++id}" name="Fundo"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${Math.round(p.x * EMU)}" y="${Math.round(p.y * EMU)}"/><a:ext cx="${Math.round(p.w * EMU)}" cy="${Math.round(p.h * EMU)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${p.cor}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`);
      else if (p.t === "linha") formas.push(`<p:sp><p:nvSpPr><p:cNvPr id="${++id}" name="Linha"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${Math.round(p.x * EMU)}" y="${Math.round(p.y * EMU)}"/><a:ext cx="${Math.round((p.x2 - p.x) * EMU)}" cy="0"/></a:xfrm><a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="9525"><a:solidFill><a:srgbClr val="${p.cor}"/></a:solidFill></a:ln></p:spPr></p:sp>`);
      else if (p.t === "texto") {
        const w = p.largura || 760, x = p.alinhar === "c" ? p.x - w / 2 : p.alinhar === "d" ? p.x - w : p.x;
        caixaTexto(x, p.y - p.tam, w, p.tam * 1.6, [[p.texto, p.tam, p.negrito, p.cor, p.alinhar]]);
      } else if (p.t === "paragrafo") caixaTexto(p.x, p.y, p.largura, Math.max(30, quebrar(p.texto, p.tam, p.largura).length * p.tam * 1.5), [[p.texto, p.tam, false, p.cor, "e"]]);
      else if (p.t === "foto") {
        const nome = fotoNome(p.img), rid = `rId${rels.length + 2}`;
        rels.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${nome.split("/").pop()}"/>`);
        const escala = Math.max(p.w / p.img.w, p.h / p.img.h), dw = p.img.w * escala, dh = p.img.h * escala;
        const corte = (total, visivel) => Math.max(0, Math.round(((total - visivel) / 2 / total) * 100000));
        formas.push(`<p:pic><p:nvPicPr><p:cNvPr id="${++id}" name="Foto"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/><a:srcRect l="${corte(dw, p.w)}" r="${corte(dw, p.w)}" t="${corte(dh, p.h)}" b="${corte(dh, p.h)}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${Math.round(p.x * EMU)}" y="${Math.round(p.y * EMU)}"/><a:ext cx="${Math.round(p.w * EMU)}" cy="${Math.round(p.h * EMU)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`);
      }
    }
    return { xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${formas.join("")}</p:spTree></p:cSld></p:sld>`,
      rels: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>${rels.join("")}</Relationships>` };
  });
  const n = slidesXml.length;
  const tipos = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>${slidesXml.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("")}<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
  const relsRaiz = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
  const apresentacao = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slidesXml.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${Math.round(W * EMU)}" cy="${Math.round(H * EMU)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  const relsApres = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>${slidesXml.map((_, i) => `<Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`).join("")}</Relationships>`;
  const mestre = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`;
  const relsMestre = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>`;
  const layout = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1"><p:cSld name="Em branco"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
  const relsLayout = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`;
  const tema = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Lumeris"><a:themeElements><a:clrScheme name="Lumeris"><a:dk1><a:srgbClr val="0D0C0A"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="2B2B2B"/></a:dk2><a:lt2><a:srgbClr val="F3F4F0"/></a:lt2><a:accent1><a:srgbClr val="FBBF07"/></a:accent1><a:accent2><a:srgbClr val="76766D"/></a:accent2><a:accent3><a:srgbClr val="FBBF07"/></a:accent3><a:accent4><a:srgbClr val="76766D"/></a:accent4><a:accent5><a:srgbClr val="FBBF07"/></a:accent5><a:accent6><a:srgbClr val="76766D"/></a:accent6><a:hlink><a:srgbClr val="9A7000"/></a:hlink><a:folHlink><a:srgbClr val="76766D"/></a:folHlink></a:clrScheme><a:fontScheme name="Lumeris"><a:majorFont><a:latin typeface="Montserrat"/></a:majorFont><a:minorFont><a:latin typeface="Montserrat"/></a:minorFont></a:fontScheme><a:fmtScheme name="Lumeris"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
  const titulo = `Entrega Técnica ${d.proposta} - ${d.cliente}`;
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xmlEsc(titulo)}</dc:title><dc:creator>Lumeris Engenharia</dc:creator></cp:coreProperties>`;
  const tudo = [
    ["[Content_Types].xml", Buffer.from(tipos)], ["_rels/.rels", Buffer.from(relsRaiz)],
    ["docProps/core.xml", Buffer.from(core)], ["ppt/presentation.xml", Buffer.from(apresentacao)],
    ["ppt/_rels/presentation.xml.rels", Buffer.from(relsApres)],
    ["ppt/slideMasters/slideMaster1.xml", Buffer.from(mestre)],
    ["ppt/slideMasters/_rels/slideMaster1.xml.rels", Buffer.from(relsMestre)],
    ["ppt/slideLayouts/slideLayout1.xml", Buffer.from(layout)],
    ["ppt/slideLayouts/_rels/slideLayout1.xml.rels", Buffer.from(relsLayout)],
    ["ppt/theme/theme1.xml", Buffer.from(tema)],
    ...slidesXml.flatMap((s, i) => [[`ppt/slides/slide${i + 1}.xml`, Buffer.from(s.xml)], [`ppt/slides/_rels/slide${i + 1}.xml.rels`, Buffer.from(s.rels)]]),
    ...arquivos,
  ];
  return { nome: `${titulo}.pptx`, tipo: "application/vnd.openxmlformats-officedocument.presentationml.presentation", dados: zip(tudo) };
}

function gerar(corpo, formato) {
  const d = limpar(corpo);
  return formato === "pptx" ? gerarPptx(d) : gerarPdf(d);
}

// ------------------------------------------------------------------ concluir no ERP
// A entrega feita no app aparece como feita na tela de entrega técnica do
// ERP: fotos e assinatura sobem para o projeto escolhido, os dados são
// salvos na entrega desse projeto e o PDF do ERP é gerado (gerado_em), que
// é o que a tela mostra como "gerada". Projeto já gerado/baixado não é
// refeito nem duplicado: devolve ja_feita.
const SECOES_APP = [
  ["padrao", "Padrão de entrada", ["capa"]],
  ["quadro", "Quadro elétrico e proteções", ["quadro1", "quadro2"]],
  ["inversor", "Inversor", ["inversor"]],
  ["paineis", "Painéis fotovoltaicos", ["paineis1", "paineis2"]],
  ["monitoramento", "Aplicativo de monitoramento", ["monitoramento"]],
  ["identificacao", "Identificação da geração", ["identificacao1", "identificacao2"]],
  ["fatura", "Como ler a sua fatura", ["fatura", "diagrama"]],
  ["seguro", "Recomendação: seguro do equipamento", ["seguro"]],
  ["encerramento", "Encerramento", ["encerramento"]],
];
const LEGENDAS = { capa: "Sistema instalado", quadro1: "Quadro de comando CA", quadro2: "Proteções", inversor: "Inversor instalado",
  paineis1: "Módulos instalados", paineis2: "Estrutura de fixação", monitoramento: "Aplicativo de monitoramento",
  identificacao1: "Padrão de entrada", identificacao2: "Placa de autogeração", fatura: "Fatura da concessionária",
  diagrama: "Como a energia circula", seguro: "Módulo danificado", encerramento: "Entrega concluída" };
const soCodigo = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

async function concluir(chamar, corpo, quem) {
  const d = limpar(corpo); // valida cliente, proposta e todas as fotos (JPEG)
  const tab = corpo && corpo.projeto_tab, id = Math.trunc(Number(corpo && corpo.projeto_id));
  if (!["instalacao", "manutencao"].includes(tab) || !id || id < 1) {
    throw new ErroApp("Escolha o projeto do ERP no começo da entrega, para ela aparecer como feita no projeto certo.");
  }
  if (!d.fotos.assinatura) throw new ErroApp("Peça para o cliente assinar na tela do app antes de concluir a entrega.");
  const projetos = await chamar("GET", "entrega/projetos");
  const proj = (Array.isArray(projetos) ? projetos : []).find((p) => p.tab === tab && Number(p.id) === id);
  if (!proj) throw new ErroApp("Este projeto não foi encontrado no ERP. Atualize a lista e escolha de novo.", 404);
  if (proj.codigo && soCodigo(proj.codigo) !== soCodigo(d.proposta)) {
    throw new ErroApp(`A proposta preenchida (${d.proposta}) não é a do projeto escolhido (${proj.codigo}). Confira para não marcar o projeto errado.`);
  }
  if (proj.entrega === "gerada" || proj.entrega === "baixa") {
    return { ok: true, ja_feita: true, estado: proj.entrega, codigo: proj.codigo, cliente: proj.cliente,
      mensagem: proj.entrega === "gerada" ? "Esta entrega já estava como feita (gerada) no ERP." : "Esta entrega já tinha baixa manual no ERP." };
  }
  const atual = await chamar("GET", `entrega/${tab}/${id}`);
  const dadosAtuais = (atual && atual.dados) || {};
  // sobe fotos e a assinatura desenhada; cada uma vira arquivo da entrega no ERP
  const arquivos = {};
  for (const k of FOTOS) {
    if (!d.fotos[k]) continue;
    const r = await chamar("POST", `entrega/${tab}/${id}/foto`, { base64: corpo.fotos[k] });
    if (!r || !r.arquivo) throw new ErroApp("O ERP não guardou uma das fotos. Tente concluir de novo.", 502);
    arquivos[k] = r.arquivo;
  }
  const secoesAtuais = Array.isArray(dadosAtuais.secoes) ? dadosAtuais.secoes : [];
  const secoes = SECOES_APP.map(([chave, titulo, slots]) => {
    const antiga = secoesAtuais.find((x) => x && x.chave === chave) || {};
    const novas = slots.filter((k) => arquivos[k]).map((k) => ({ arquivo: arquivos[k], legenda: LEGENDAS[k] || "" }));
    const secao = { chave, titulo: antiga.titulo || titulo, texto: antiga.texto || "", fotos: novas.length ? novas : (antiga.fotos || []), extra: antiga.extra || {} };
    if (chave === "monitoramento") secao.extra = { app: d.app, acesso: d.acesso || d.usuario };
    if (chave === "seguro") {
      const planos = [["1 ano", d.plano1], ["2 anos", d.plano2], ["3 anos", d.plano3]].filter(([, v]) => v).map(([r, v]) => `${r}: ${brl(v)}`).join(" · ");
      secao.texto = [d.coberturas, planos && `Planos de seguro: ${planos}.`].filter(Boolean).join("\n") || antiga.texto || "";
    }
    return secao;
  });
  for (const antiga of secoesAtuais) if (antiga && !secoes.some((x) => x.chave === antiga.chave)) secoes.push(antiga);
  const agora = new Date();
  const dados = { ...dadosAtuais,
    resumo: { ...(dadosAtuais.resumo || {}), placas: d.placas || "", potencia_modulo: d.potencia || "", inversor: d.inversor_tipo },
    secoes,
    conclusao: d.conclusao || dadosAtuais.conclusao || "",
    recomendacoes: d.recomendacoes ? d.recomendacoes.split(/\n+/).map((x) => x.trim()).filter(Boolean) : (dadosAtuais.recomendacoes || []),
    data: d.data || dadosAtuais.data || agora.toISOString().slice(0, 10),
    engenheiro: dadosAtuais.engenheiro || "",
    aceite: {
      assinatura_cliente: arquivos.assinatura, cliente_nome: d.cliente,
      tecnico_nome: d.responsavel || quem || "", ausente: false,
      declaracao: "Declaro que recebi a entrega técnica do sistema fotovoltaico, com as orientações de uso, monitoramento e manutenção.",
      em: agora.toISOString().slice(0, 19),
    },
  };
  await chamar("PUT", `entrega/${tab}/${id}`, { dados });
  // gerar o PDF no ERP é o que marca a entrega como feita (gerada) na tela
  await chamar("POST", `entrega/${tab}/${id}/pdf`, {}, { cru: true });
  const depois = await chamar("GET", "entrega/projetos");
  const conferido = (Array.isArray(depois) ? depois : []).find((p) => p.tab === tab && Number(p.id) === id);
  if (!conferido || conferido.entrega !== "gerada") {
    throw new ErroApp("A entrega foi salva no ERP, mas não apareceu como feita. Confira na tela de entrega técnica antes de tentar de novo.", 502);
  }
  return { ok: true, ja_feita: false, estado: "gerada", codigo: proj.codigo, cliente: proj.cliente,
    mensagem: `Entrega do projeto ${proj.codigo} marcada como feita no ERP, com a assinatura do cliente.` };
}

module.exports = { gerar, limpar, slides, concluir };
