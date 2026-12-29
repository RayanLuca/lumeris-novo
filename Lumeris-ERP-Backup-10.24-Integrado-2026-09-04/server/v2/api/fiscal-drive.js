"use strict";
// Notas no Google Drive (29/12/2026, pedido do usuário): o PDF e o XML de cada nota emitida ou recebida vão sozinhos
// para "07- Fiscal" > ano > empresa > mês da emissão. Quem grava é o Apps Script (ação drive.enviarNotaFiscal).
// O envio não faz parte da emissão: uma rotina olha as notas prontas e manda o que falta. Se o Drive falhar, a nota
// não é afetada e o arquivo vai na próxima rodada. Nasce desligado; liga em Configuração fiscal. Nada é apagado: nota
// cancelada depois do envio tem os arquivos movidos para "03- Canceladas e correções".
const fs = require("fs"), path = require("path");
const { query, one, all } = require("../core/database");
const { ApiError } = require("../core/auth-util");
const X = require("./fiscal-xml");

const DESDE = "2026-12-01";   // primeiro mês com pasta no Drive novo; notas anteriores não são enviadas
const EMPRESA = { ILUMINAR: "01- Iluminar", LUMERIS: "02- Lumeris" };
const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const PASTA = { emitida: "01- Notas emitidas", recebida: "02- Notas recebidas", cancelada: "03- Canceladas e correções" };
const AVISOS = {
  apps_script_url_not_configured: "O Google Drive não está ligado neste servidor.",
  apps_script_secret_not_configured: "O Google Drive não está ligado neste servidor.",
  fiscal_root_not_found: "O Apps Script não achou a pasta 07- Fiscal ao lado de 06- Sistema ERP.",
  crm_attachments_root_not_configured: "Falta configurar a pasta 06- Sistema ERP no Apps Script.",
  crm_attachments_root_not_accessible: "A conta do Apps Script não tem acesso à pasta 06- Sistema ERP.",
  unsupported_action: "O Apps Script publicado ainda não envia notas. Publique o AppsScript_Code.gs atualizado.",
  unauthorized: "O Apps Script recusou a chave do servidor.",
};
const s = (v) => (v === null || v === undefined ? "" : String(v));
const existe = (p) => !!p && fs.existsSync(s(p));
const json = (v) => { try { return (typeof v === "string" ? JSON.parse(v) : v) || {}; } catch { return {}; } };
const sql = (ms) => {
  const d = new Date(ms === undefined ? Date.now() : ms), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

// ["2027", "01- Iluminar", "01- Janeiro", "01- Notas emitidas", "PDF"]; null quando falta a empresa ou a data
function caminhoDe(empresa, emissao, tipo, formato) {
  const m = /^(20\d{2})-(0[1-9]|1[0-2])/.exec(s(emissao)), e = EMPRESA[s(empresa).toUpperCase()];
  if (!m || !e) return null;
  return [m[1], e, `${m[2]}- ${MESES[Number(m[2]) - 1]}`, PASTA[tipo], ...(tipo === "cancelada" ? [] : [formato])];
}
function nomeDe(n, pessoa, ext, sufixo) {
  const base = X.nomeArquivo(n.emissao, n.numero, pessoa, ext).replace("_NF ", n.tipo === "NFSE" ? "_NFS-e " : "_NF-e ");
  return sufixo ? base.replace(/\.[^.]+$/, `_${sufixo}$&`) : base;
}
// XML do cancelamento guardado na emissão ou na importação
function xmlCancelamento(n) {
  if (!existe(n.xml_path)) return null;
  const dir = path.dirname(s(n.xml_path)), ch = s(n.chave).replace(/\D/g, "");
  if (!ch) return null;
  const f = fs.readdirSync(dir).find((x) => x.includes("cancelamento") && x.endsWith(`${ch}.xml`));
  return f ? path.join(dir, f) : null;
}
const ler = (p) => () => fs.readFileSync(s(p));
// Arquivos que uma nota deve ter no Drive. "pdf" gera o PDF só na hora do envio.
function documentos(n, origem, pdf) {
  const cancelada = n.cancelada, tipo = cancelada ? "cancelada" : origem;
  // a mesma nota pode ser emitida por uma empresa e recebida pela outra: são dois arquivos
  const id = `${origem}:${n.chave ? s(n.chave) : `${s(n.empresa)}-${s(n.tipo)}-${n.id}`}`;
  const docs = [], por = (doc, formato, ext, dados, sufixo, t = tipo) => {
    const caminho = caminhoDe(n.empresa, n.emissao, t, formato);
    if (caminho) docs.push({ doc: `${id}:${doc}`, caminho, nome: nomeDe(n, n.pessoa, ext, sufixo), mimeType: ext === "pdf" ? "application/pdf" : "application/xml", dados });
  };
  const temXml = existe(n.xml_path);
  if (temXml) por("xml", "XML", "xml", ler(n.xml_path));
  // cancelada: o PDF com a tarja é outro arquivo; o que já tinha ido como válido só muda de pasta (mover)
  if (temXml || existe(n.pdf_path)) {
    if (cancelada) { por("pdf-cancelada", "PDF", "pdf", pdf, "CANCELADA"); por("pdf", "PDF", "pdf", null); }
    else por("pdf", "PDF", "pdf", pdf);
  }
  if (cancelada) { const c = xmlCancelamento(n); if (c) por("xml-cancelamento", "XML", "xml", ler(c), "cancelamento"); }
  for (const c of n.cces || []) if (existe(c.xml_path)) por(`cce-${Number(c.seq)}`, "XML", "xml", ler(c.xml_path), `carta de correção ${Number(c.seq)}`, "cancelada");
  return docs.map((d) => ({ ...d, xml: temXml ? s(n.xml_path) : null }));
}
const deTeste = (xml) => !!xml && /<tpAmb>\s*2\s*<\/tpAmb>/.test(fs.readFileSync(xml, "utf8"));   // homologação, sem valor fiscal
async function notasParaEnviar(fiscal) {
  const out = [];
  for (const n of await all("SELECT id,empresa,tipo,status,numero,chave,data_emissao,tomador,servico,xml_path,pdf_path FROM fiscal_notas " +
    "WHERE status IN ('autorizada','emitida_fora','cancelada') AND data_emissao >= $1 ORDER BY data_emissao, id", [DESDE])) {
    // cancelamento de rascunho não existe como nota: só vale o que teve número
    if (n.status === "cancelada" && !n.numero) continue;
    out.push(...documentos({ ...n, emissao: n.data_emissao, pessoa: json(n.tomador).nome, cancelada: n.status === "cancelada", cces: json(n.servico).cce },
      "emitida", async () => (await fiscal.pdfEmitida(n.id)).buffer));
  }
  for (const r of await all("SELECT id,empresa,tipo,situacao,numero,chave,emissao,emitente,xml_path FROM fiscal_recebidas " +
    "WHERE situacao IN ('completa','cancelada') AND emissao >= $1 ORDER BY emissao, id", [DESDE]))
    out.push(...documentos({ ...r, pessoa: r.emitente, cancelada: r.situacao === "cancelada" }, "recebida", async () => (await fiscal.pdfRecebida(r.id)).buffer));
  return out;
}
// O que falta: arquivo nunca enviado, ou enviado e que agora pertence a outra pasta (nota cancelada).
async function pendentes(fiscal) {
  const ja = new Map((await all("SELECT * FROM fiscal_drive_envios")).map((e) => [e.doc, e]));
  return (await notasParaEnviar(fiscal)).map((d) => ({ ...d, antes: ja.get(d.doc) })).filter((d) => {
    const enviado = d.antes && d.antes.arquivo_id;
    if (!d.dados && !enviado) return false;
    if (enviado && d.antes.situacao === "enviado" && d.antes.caminho === d.caminho.join("/")) return false;
    return !deTeste(d.xml);
  });
}
async function ligado() { const e = await one("SELECT ligado FROM fiscal_drive_estado WHERE id=1"); return !!(e && Number(e.ligado)); }

async function enviarUm(d, gateway) {
  const caminho = d.caminho.join("/"), mover = d.antes && d.antes.arquivo_id;
  const corpo = { doc: d.doc, caminho: d.caminho, fileName: d.nome, mimeType: d.mimeType };
  if (mover) corpo.fileId = d.antes.arquivo_id;
  else {
    const b = Buffer.from(await d.dados());
    if (!b.length) throw new Error("arquivo vazio");
    corpo.base64 = b.toString("base64");
  }
  const r = await gateway.post("drive.enviarNotaFiscal", corpo, 60000);
  await query("INSERT INTO fiscal_drive_envios (doc,caminho,nome,situacao,arquivo_id,arquivo_url,tentativas,atualizado) VALUES ($1,$2,$3,'enviado',$4,$5,1,$6) " +
    "ON CONFLICT (doc) DO UPDATE SET caminho=$2, nome=$3, situacao='enviado', arquivo_id=$4, arquivo_url=$5, tentativas=fiscal_drive_envios.tentativas+1, proxima=NULL, erro=NULL, atualizado=$6",
    [d.doc, caminho, r.fileName || d.nome, r.fileId, r.fileUrl, sql()]);
}
// Uma rodada: um arquivo por vez, até o tempo acabar. Erro geral (Drive desligado, script antigo) para a rodada;
// erro de um arquivo não segura os outros e ele volta mais tarde.
async function rodada(opcoes = {}) {
  const env = opcoes.env || process.env, limite = opcoes.limiteMs || 4 * 60 * 1000;
  // a Vercel é só conferência: não grava no Drive da empresa
  if (env.VERCEL) throw new ApiError("Este é o site de conferência: as notas só vão para o Drive pelo ERP oficial.");
  if (!(await ligado())) return { enviados: 0, falhas: 0, desligado: true };
  const reserva = await query("UPDATE fiscal_drive_estado SET em_uso_ate=$1 WHERE id=1 AND (em_uso_ate IS NULL OR em_uso_ate < $2)", [sql(Date.now() + limite + 3 * 60000), sql()]);
  if (reserva.rowCount !== 1) return { enviados: 0, falhas: 0, emAndamento: true };
  const gateway = opcoes.gateway || require("../../integrations/google-drive-script"), fiscal = opcoes.fiscal || require("./fiscal")._internos;
  const fim = Date.now() + limite;
  let enviados = 0, falhas = 0, geral = null;
  try {
    for (const d of await pendentes(fiscal)) {
      if (Date.now() > fim || !(await ligado())) break;
      if (d.antes && d.antes.proxima && d.antes.proxima > sql() && !opcoes.agora) continue;
      try { await enviarUm(d, gateway); enviados += 1; } catch (e) {
        const cod = s(e && e.code);
        if (AVISOS[cod]) { geral = AVISOS[cod]; break; }
        falhas += 1;
        // o arquivo saiu do lugar no Drive: esquece o endereço antigo e manda de novo na próxima rodada
        if (cod === "fiscal_file_not_found") await query("UPDATE fiscal_drive_envios SET arquivo_id=NULL, arquivo_url=NULL WHERE doc=$1", [d.doc]);
        const n = Number((d.antes && d.antes.tentativas) || 0) + 1, espera = Math.min(10 * 2 ** Math.min(n - 1, 8), 24 * 60);
        await query("INSERT INTO fiscal_drive_envios (doc,caminho,nome,situacao,tentativas,proxima,erro,atualizado) VALUES ($1,$2,$3,'erro',$4,$5,$6,$7) " +
          "ON CONFLICT (doc) DO UPDATE SET situacao='erro', tentativas=$4, proxima=$5, erro=$6, atualizado=$7",
          [d.doc, d.caminho.join("/"), d.nome, n, sql(Date.now() + espera * 60000), s(e && e.message).slice(0, 300), sql()]);
        // três falhas seguidas sem nenhum envio: o Drive não está respondendo
        if (falhas >= 3 && !enviados) { geral = "O Google Drive não respondeu; tento de novo mais tarde."; break; }
      }
    }
  } finally {
    await query("UPDATE fiscal_drive_estado SET em_uso_ate=NULL, ultima=$1, erro=$2 WHERE id=1", [sql(), geral]);
  }
  return { enviados, falhas, erro: geral };
}
async function situacao(fiscal = require("./fiscal")._internos) {
  const e = (await one("SELECT * FROM fiscal_drive_estado WHERE id=1")) || {};
  const c = (await one("SELECT count(*) AS n FROM fiscal_drive_envios WHERE situacao='enviado'")) || {};
  const f = await pendentes(fiscal);
  return { ligado: !!Number(e.ligado), ultima: e.ultima || null, erro: e.erro || null, em_andamento: !!(e.em_uso_ate && e.em_uso_ate > sql()),
    enviados: Number(c.n || 0), faltam: f.length, desde: DESDE, conferencia: !!process.env.VERCEL,
    com_erro: f.filter((d) => d.antes && d.antes.situacao === "erro").slice(0, 20).map((d) => ({ nome: d.nome, erro: d.antes.erro })) };
}
async function ligar(valor) {
  if (process.env.VERCEL) throw new ApiError("Este é o site de conferência: ligue pelo ERP oficial.");
  await query("UPDATE fiscal_drive_estado SET ligado=$1, erro=NULL WHERE id=1", [valor ? 1 : 0]);
}
// sem segurar a tela: a rodada segue no servidor
function enviarEmSegundoPlano(opcoes) {
  setImmediate(() => rodada(opcoes).catch((e) => console.error("Notas no Drive:", e.message)));
}
function iniciar() {
  if (process.env.VERCEL) return;
  setTimeout(() => enviarEmSegundoPlano(), 3 * 60 * 1000).unref();
  setInterval(() => enviarEmSegundoPlano(), 10 * 60 * 1000).unref();
}
module.exports = { caminhoDe, documentos, pendentes, rodada, situacao, ligar, ligado, enviarEmSegundoPlano, iniciar, DESDE };
