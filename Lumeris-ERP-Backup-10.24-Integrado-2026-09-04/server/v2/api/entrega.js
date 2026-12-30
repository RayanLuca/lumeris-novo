"use strict";
// Fase 3 — Entrega técnica + App de campo.
// Porte de entrega/EntregaTecnica.java + entrega/EntregaRotas.java +
// pessoas/CampoApp.java (Aplicação 2), no contrato v2:
//   rotaEntrega(method, sub, body, query, quem, ip, usuario)
//     -> {tratado:false} | {tratado:true, valor} | {tratado:true, arquivo}
// sub sem /api/v2/ (mesmo caminho das telas: entrega/*, campo/*).
//
// Papel: no Java era admin|master|financeiro|operacional. Na unificada o
// usuario vem de permissoes.js ({tipo:'admin'|'operacional', abas:[...]}):
// admin = acesso total; "financeiro" = aba financeiro/fiscal; app de campo
// = admin ou aba 'campo' (só pessoas/projetos/buscar/andamento, como Java).
//
// Arquivos (fotos, PDF/PPT gerados): $LUMERIS_DADOS/entregas/<tab>_<ref>/
// (mesma convenção de crm.js/banco-api.js; default ./dados).
// Pasta de projetos (Drive): $LUMERIS_PASTA_PROJETOS, se existir no disco.
// Sem ela: drive=false, sugestões vazias (como o Java sem pasta).
//
// O PDF e o PowerPoint têm o desenho de entrega-pdf.js. A sincronização
// com o app de campo (testar/buscar) NÃO chama servidor externo nesta
// entrega — devolve erro claro e preserva o estado local.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { query, one, all, transacao } = require("../core/database");
const { ApiError, trilha, proteger } = require("../core/auth-util");
const { truthy, ou, s, str, num, toInt, parseDate, hojeIso, asList, asMap } = require("./_util");
const { xlsxLer } = require("./entrega-arquivos");
const { montar, DESIGN } = require("./entrega-pdf");

const TABS = { instalacao: ["id_projeto", "data_conclusao"], manutencao: ["id_projeto", "data_conclusao"] };
const EXT_FOTO = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const EXT_PDF = new Set([".pdf"]);
const EXT_PLANILHA = new Set([".xlsx", ".xlsm"]);
const NOME_FOTO = /^[0-9a-f]{12}\.jpg$/;
const MAX_ARQUIVOS = 400;
const MAX_ARQUIVO_BYTES = 25 * 1024 * 1024;
const HSP_SOROCABA = 4.7;
const PR = 0.8;
const EMPRESAS = ["ILUMINAR", "LUMERIS"];
const CAMPOS_CONTATO = ["telefone", "email", "whatsapp", "site", "instagram"];
const CHECKLIST_MANUTENCAO = ["Limpeza dos módulos fotovoltaicos", "Inspeção de conectores, cabos e fixações",
  "Reaperto de bornes e verificação do quadro de proteção", "Conferência do inversor e do monitoramento",
  "Comparação da geração com o esperado"];
const SECOES_PADRAO = [
  ["padrao", "Padrão de entrada", "O padrão de entrada da unidade consumidora foi adequado conforme os requisitos técnicos e as normas vigentes da concessionária, garantindo a conformidade para a conexão do sistema de geração."],
  ["quadro", "Quadro elétrico e proteções", "O quadro elétrico do sistema fotovoltaico protege, controla e distribui a energia gerada, garantindo a segurança e o funcionamento adequado da instalação. Ele foi instalado em local de fácil acesso, facilitando a operação, a inspeção e a manutenção."],
  ["inversor", "Inversor", "O inversor converte a corrente contínua gerada pelos módulos fotovoltaicos em corrente alternada, permitindo o uso da energia na instalação elétrica com segurança e eficiência."],
  ["paineis", "Painéis fotovoltaicos", "Os módulos fotovoltaicos foram fixados com estrutura adequada ao telhado, com a orientação e a inclinação que aproveitam melhor a luz do sol ao longo do ano."],
  ["monitoramento", "Aplicativo de monitoramento", "O desempenho e a geração de energia podem ser acompanhados em tempo real pelo aplicativo do fabricante, no celular. Os dados da geração ficam guardados na nuvem."],
  ["identificacao", "Identificação da geração", "Foi feita a sinalização de autogeração de energia no padrão de entrada, conforme a concessionária, indicando a existência de um sistema de geração distribuída e contribuindo para a segurança de quem opera e faz manutenção."],
  ["fatura", "Como ler a sua fatura", "Na fatura da concessionária aparecem a energia injetada na rede pelo seu sistema e o saldo de créditos acumulado. Os créditos são usados automaticamente para abater o consumo nos meses seguintes."],
];
const CONCLUSAO_PADRAO = "Sistema instalado, testado e operando, com os dados da geração sendo enviados para a nuvem pelo aplicativo informado.";
const RECOMENDACOES_PADRAO = [
  "Fazer a limpeza dos módulos e a manutenção preventiva a cada 6 meses.",
  "Acompanhar a geração pelo aplicativo e nos chamar se notar queda ou alerta.",
  "Não abrir o quadro elétrico nem mexer nas conexões: fale com a nossa equipe."];
const GARANTIAS_PADRAO = [
  ["Módulos fotovoltaicos (produto)", "12 anos"], ["Módulos fotovoltaicos (desempenho)", "25 anos"],
  ["Inversor", "10 anos"], ["Estrutura de fixação", "10 anos"], ["Instalação (mão de obra)", "1 ano"]];

// ------------------------------------------------------------------ ajudantes
const txt = (v, n = 4000) => (truthy(v) ? str(v) : "").slice(0, n);
const titulo = (x) => String(x || "").toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
const agoraIso = () => {
  const d = new Date(); const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
const agoraTxt = () => agoraIso().replace("T", " ");
const jl = (v, padrao) => {
  if (v === null || v === undefined || v === "") return padrao;
  if (typeof v === "object") return v;
  try { return JSON.parse(v); } catch { return padrao; }
};
const ext = (nome) => {
  const n = path.basename(String(nome || ""));
  const k = n.lastIndexOf(".");
  return k > 0 ? n.slice(k).toLowerCase() : "";
};
function ehAdmin(usuario) { return !usuario || usuario.tipo === "admin" || usuario.tipo === "master"; }
function financeiro(usuario) {
  if (ehAdmin(usuario)) return true;
  const abas = (usuario && usuario.abas) || [];
  return abas.includes("financeiro") || abas.includes("fiscal");
}
const pastaDados = () => process.env.LUMERIS_DADOS || (process.env.VERCEL ? "/tmp/lumeris-dados" : path.join(process.cwd(), "dados"));
function dirEntrega(tab, ref) {
  if (!TABS[tab]) throw new ApiError("Projeto inválido.");
  const p = path.join(pastaDados(), "entregas", `${tab}_${ref}`);
  fs.mkdirSync(p, { recursive: true });
  return p;
}
async function paramsGet() {
  const out = {};
  for (const r of await all("SELECT chave, valor FROM params")) out[r.chave] = r.valor;
  return out;
}
async function paramsSet(valores) {
  for (const [k, v] of Object.entries(valores)) {
    await query("INSERT INTO params (chave, valor) VALUES ($1,$2) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor",
      [k, v === null || v === undefined ? null : String(v)]);
  }
}

// ------------------------------------------------------------------ projeto
async function projeto(tab, ref) {
  if (!TABS[tab]) throw new ApiError("Entrega técnica só para projetos de instalação ou manutenção.");
  const r = await one(`SELECT * FROM ${tab} WHERE id=$1`, [ref]);
  if (!r) throw new ApiError("Projeto não encontrado.");
  const [kCod, kConc] = TABS[tab];
  return {
    tab, ref, codigo: s(r[kCod]).trim(), cliente: s(r.cliente).trim(),
    empresa: s(ou(r.empresa, "LUMERIS")).toUpperCase(),
    conclusao: ou(ou(r[kConc], r.data), r.inicio) ?? null,
    modulos: r.modulos ?? null,
  };
}
const codigoNum = (codigo) => {
  const m = String(codigo || "").match(/\d{2,4}-\d{2}-\d{2,4}/);
  return m ? m[0] : "";
};

// ------------------------------------------------------------------ pasta Drive
function baseDrive() {
  const pp = process.env.LUMERIS_PASTA_PROJETOS;
  if (!pp) return null;
  try { return fs.statSync(pp).isDirectory() ? path.resolve(pp) : null; } catch { return null; }
}
function dentro(base, alvo) {
  try {
    const b = fs.realpathSync(base), a = fs.realpathSync(alvo);
    return a === b || a.startsWith(b + path.sep);
  } catch { return false; }
}
function pastaProjeto(rel) {
  const base = baseDrive();
  if (!base || !truthy(rel)) return null;
  const p = path.join(base, String(rel));
  try {
    if (!fs.statSync(p).isDirectory()) return null;
  } catch { return null; }
  return dentro(base, p) && fs.realpathSync(p) !== fs.realpathSync(base) ? p : null;
}
const relativo = (base, p) => path.relative(base, p).split(path.sep).join("/");
const ordenados = (lista) => lista.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));

async function sugestoesPastas(tab, ref, busca, usuario) {
  const base = baseDrive();
  if (!base) return [];
  const cod = codigoNum((await projeto(tab, ref)).codigo);
  const termo = financeiro(usuario) ? s(busca).trim().toLowerCase() : "";
  const out = [];
  let nivel1 = [];
  try { nivel1 = ordenados(fs.readdirSync(base).map((n) => path.join(base, n))); } catch { return []; }
  for (const d1 of nivel1) {
    try { if (!fs.statSync(d1).isDirectory()) continue; } catch { continue; }
    const cands = [d1];
    try {
      for (const n of ordenados(fs.readdirSync(d1))) {
        const d = path.join(d1, n);
        try { if (fs.statSync(d).isDirectory()) cands.push(d); } catch { /* sem acesso */ }
      }
    } catch { /* pasta sem acesso */ }
    for (const d of cands) {
      const nome = path.basename(d);
      if ((cod && nome.includes(cod)) || (termo.length >= 3 && require("../../core/busca").casaBusca(termo, nome))) {
        out.push({ pasta: relativo(base, d), nome, grupo: d !== d1 ? path.basename(d1) : "" });
      }
      if (out.length >= 30) return out;
    }
  }
  return out;
}

async function gravarCampo(tab, ref, campo, valor) {
  await projeto(tab, ref);
  const r = await one("SELECT dados FROM entregas_tecnicas WHERE vinc_tab=$1 AND vinc_ref=$2", [tab, ref]);
  const dados = r && truthy(r.dados) ? asMap(jl(r.dados, {})) : {};
  dados[campo] = valor;
  await query(
    "INSERT INTO entregas_tecnicas (vinc_tab, vinc_ref, dados, atualizado_em) VALUES ($1,$2,$3,$4) " +
    "ON CONFLICT(vinc_tab, vinc_ref) DO UPDATE SET dados=excluded.dados, atualizado_em=excluded.atualizado_em",
    [tab, ref, JSON.stringify(dados), agoraIso()]);
}

async function escolherPasta(tab, ref, rel, usuario) {
  if (rel === null || rel === undefined || rel === "") {
    await gravarCampo(tab, ref, "pasta", null);
    return obter(tab, ref, usuario);
  }
  const p = pastaProjeto(rel);
  if (!p) throw new ApiError("Pasta não encontrada dentro da pasta de projetos do Drive.");
  if (!financeiro(usuario)) {
    const sug = new Set((await sugestoesPastas(tab, ref, "", usuario)).map((x) => x.pasta));
    if (!sug.has(rel)) throw new ApiError("Escolha uma das pastas sugeridas para este projeto.");
  }
  await gravarCampo(tab, ref, "pasta", relativo(baseDrive(), p));
  return obter(tab, ref, usuario);
}

function permitido(rel, usuario) {
  const e = ext(rel);
  if (EXT_FOTO.has(e)) return true;
  if (!financeiro(usuario)) return EXT_PLANILHA.has(e) && path.basename(rel).toLowerCase().includes("solicita");
  return EXT_PDF.has(e) || EXT_PLANILHA.has(e);
}
function arquivosPasta(pasta, usuario) {
  const out = { fotos: [], pdfs: [], planilhas: [] };
  if (!pasta) return out;
  const todos = [];
  const andar = (d) => {
    let nomes = [];
    try { nomes = fs.readdirSync(d); } catch { return; }
    for (const n of nomes) {
      const f = path.join(d, n);
      try {
        const st = fs.statSync(f);
        if (st.isDirectory()) andar(f);
        else if (st.isFile()) todos.push(f);
      } catch { /* ignora */ }
    }
  };
  andar(pasta);
  let n = 0;
  for (const f of ordenados(todos)) {
    if (n >= MAX_ARQUIVOS) break;
    if (path.basename(f).startsWith(".") || !dentro(pasta, f)) continue;
    const rel = relativo(pasta, f);
    if (!permitido(rel, usuario)) continue;
    const e = ext(rel);
    (EXT_FOTO.has(e) ? out.fotos : EXT_PDF.has(e) ? out.pdfs : out.planilhas).push(rel);
    n++;
  }
  return out;
}
async function arquivoDaPasta(tab, ref, rel0, usuario) {
  const pasta = pastaProjeto((await dadosEntrega(tab, ref)).pasta);
  if (!pasta) throw new ApiError("Escolha a pasta do projeto no Drive primeiro.");
  const rel = s(rel0).replace(/\\/g, "/");
  if (!rel || rel.startsWith("/") || rel.split("/").includes("..") || !permitido(rel, usuario)) {
    throw new ApiError("Arquivo não permitido.");
  }
  const f = path.join(pasta, rel);
  let st;
  try { st = fs.statSync(f); } catch { throw new ApiError("Arquivo não encontrado na pasta do projeto."); }
  if (!st.isFile() || !dentro(pasta, f)) throw new ApiError("Arquivo não encontrado na pasta do projeto.");
  if (st.size > MAX_ARQUIVO_BYTES) throw new ApiError("Arquivo grande demais.");
  return f;
}

// ------------------------------------------------------------------ lista
async function listaProjetos() {
  const tabs = Object.entries(TABS);
  const [feitasRows, ...porTab] = await Promise.all([
    all("SELECT vinc_tab, vinc_ref, gerado_em, atualizado_em, baixa_data, baixa_responsavel, baixa_por, baixa_em FROM entregas_tecnicas"),
    ...tabs.map(([tab, [kCod, kConc]]) => {
      const cols = `id, ${kCod}, cliente, cliente_id, empresa, ${kConc}` + (tab === "instalacao" ? ", status_projeto" : "");
      return all(`SELECT ${cols} FROM ${tab} ORDER BY id DESC`);
    }),
  ]);
  const feitas = new Map();
  for (const r of feitasRows) feitas.set(`${r.vinc_tab}:${r.vinc_ref}`, r);
  const out = [];
  tabs.forEach(([tab, [kCod, kConc]], ti) => {
    for (const r of porTab[ti]) {
      const e = feitas.get(`${tab}:${r.id}`);
      const concl = truthy(r[kConc]) ? "CONCLUÍDA" : "EM ANDAMENTO";
      out.push({
        tab, id: r.id, tipo: tab === "instalacao" ? "Instalação" : "Manutenção",
        codigo: s(r[kCod]).trim(), cliente: s(r.cliente).trim(), cliente_id: r.cliente_id, empresa: s(r.empresa).toUpperCase(),
        conclusao: r[kConc] ?? null, obra: tab === "instalacao" ? ou(r.status_projeto, concl) : concl,
        entrega: e && truthy(e.gerado_em) ? "gerada" : e && truthy(e.baixa_em) ? "baixa" : e ? "em preenchimento" : "",
        gerado_em: e ? e.gerado_em ?? null : null,
        baixa_data: e ? e.baixa_data ?? null : null,
        baixa_responsavel: e ? e.baixa_responsavel ?? null : null,
        baixa_por: e ? e.baixa_por ?? null : null,
        baixa_em: e ? e.baixa_em ?? null : null,
      });
    }
  });
  await require("./cliente-codigo").enriquecerCodigos(all, out);
  return out;
}

// ------------------------------------------------------------------ dados
function padrao(p) {
  const data = truthy(p.conclusao) ? str(p.conclusao) : hojeIso();
  return {
    resumo: { placas: "", potencia_modulo: "", modulo: "", inversor: "", geracao_mensal: "", tarifa: 0.95 },
    secoes: SECOES_PADRAO.map(([chave, tit, texto]) => ({ chave, titulo: tit, texto, fotos: [], extra: {} })),
    materiais_extra: [], materiais_ocultos: [], nfs_anexas: [], nfs_ocultas: [],
    conclusao: CONCLUSAO_PADRAO, recomendacoes: [...RECOMENDACOES_PADRAO],
    data: data.slice(0, 10), engenheiro: "", crea: "", assinatura: "",
    manutencao_meses: 6, pasta: null, aceite: null,
    garantias: GARANTIAS_PADRAO.map(([item, prazo]) => ({ item, prazo, serie: "" })),
  };
}
async function dadosEntrega(tab, ref) {
  const p = await projeto(tab, ref);
  const r = await one("SELECT dados FROM entregas_tecnicas WHERE vinc_tab=$1 AND vinc_ref=$2", [tab, ref]);
  const out = padrao(p);
  if (r && truthy(r.dados)) Object.assign(out, asMap(jl(r.dados, {})));
  return out;
}
function pdfLocal(tab, ref, extNome) {
  const d = path.join(pastaDados(), "entregas", `${tab}_${ref}`);
  let nomes = [];
  try { nomes = fs.readdirSync(d); } catch { return null; }
  const cands = nomes.filter((n) => n.startsWith("Entrega Técnica Completa") && n.endsWith("." + extNome));
  if (!cands.length) return null;
  cands.sort((a, b) => fs.statSync(path.join(d, b)).mtimeMs - fs.statSync(path.join(d, a)).mtimeMs);
  return path.join(d, cands[0]);
}
async function materiaisEstoque(tab, ref) {
  const out = [];
  const rows = await all(
    "SELECT i.id, i.nome, SUM(s.qtd - COALESCE((SELECT SUM(d.qtd) FROM estoque_devolucoes d WHERE d.saida_id=s.id), 0)) AS q " +
    "FROM estoque_saidas s JOIN estoque_itens i ON i.id=s.item_id WHERE s.vinc_tab=$1 AND s.vinc_ref=$2 GROUP BY i.id, i.nome ORDER BY i.nome",
    [tab, ref]);
  for (const r of rows) {
    if (num(r.q) > 0) out.push({ item_id: r.id, nome: r.nome, qtd: Math.round(num(r.q) * 1000) / 1000, un: "" });
  }
  return out;
}
async function notasProjeto(tab, ref) {
  const out = [];
  for (const r of await all(
    "SELECT id, empresa, tipo, numero, xml_path FROM fiscal_notas WHERE vinc_tab=$1 AND vinc_ref=$2 " +
    "AND status IN ('autorizada','emitida_fora') ORDER BY id", [tab, ref])) {
    out.push({
      id: r.id, tipo: r.tipo, tem_xml: !!(truthy(r.xml_path) && fs.existsSync(String(r.xml_path))),
      rotulo: `${r.tipo === "NFE" ? "NF-e" : "NFS-e"} nº ${str(r.numero)} · ${titulo(s(r.empresa))}`,
    });
  }
  return out;
}
async function contato(emp) {
  const r = await one("SELECT dados FROM fiscal_empresas WHERE empresa=$1", [emp]);
  const cfg = r ? asMap(jl(r.dados, {})) : {};
  const prm = await paramsGet();
  return {
    empresa: emp, nome: ou(ou(cfg.fantasia, cfg.razao), titulo(emp)),
    telefone: ou(ou(prm[`entrega_telefone_${emp}`], cfg.telefone), ""),
    email: ou(prm[`entrega_email_${emp}`], ""), whatsapp: ou(prm[`entrega_whatsapp_${emp}`], ""),
    site: ou(prm[`entrega_site_${emp}`], ""), instagram: ou(prm[`entrega_instagram_${emp}`], ""),
  };
}
async function salvarContato(emp0, d, usuario) {
  if (!financeiro(usuario)) throw new ApiError("O contato impresso para o cliente só é alterado pelo financeiro.", 403);
  const emp = s(emp0).toUpperCase();
  if (!EMPRESAS.includes(emp)) throw new ApiError("Empresa inválida.");
  const v = {};
  for (const k of CAMPOS_CONTATO) if (k in asMap(d)) v[`entrega_${k}_${emp}`] = txt(d[k], 120).trim();
  await paramsSet(v);
  return contato(emp);
}
async function campoDoProjeto(tab, ref) {
  try {
    const videos = await all(
      "SELECT arquivo, destino, pessoa, tirado_em FROM campo_recebidos WHERE tab=$1 AND ref=$2 AND tipo='video' ORDER BY recebido_em",
      [tab, ref]);
    const f = await one("SELECT COUNT(*) AS q FROM campo_recebidos WHERE tab=$1 AND ref=$2 AND tipo='foto'", [tab, ref]);
    const av = await one("SELECT pessoa, obs, em FROM campo_avisos WHERE tab=$1 AND ref=$2 ORDER BY em DESC LIMIT 1", [tab, ref]);
    return { fotos: f ? Number(f.q) : 0, videos, aviso: av || null };
  } catch { return {}; }
}
async function obter(tab, ref, usuario) {
  const p = await projeto(tab, ref);
  const r = await one("SELECT gerado_em, baixa_data, baixa_responsavel, baixa_por, baixa_em FROM entregas_tecnicas WHERE vinc_tab=$1 AND vinc_ref=$2", [tab, ref]);
  const dados = await dadosEntrega(tab, ref);
  const pasta = pastaProjeto(dados.pasta);
  return {
    projeto: p, dados, gerado_em: r ? r.gerado_em ?? null : null,
    baixa: r && truthy(r.baixa_em) ? { data: r.baixa_data, responsavel: r.baixa_responsavel, por: r.baixa_por, em: r.baixa_em } : null,
    tem_pdf: Boolean(r && truthy(r.gerado_em)) || pdfLocal(tab, ref, "pdf") !== null, tem_ppt: Boolean(r && truthy(r.gerado_em)) || pdfLocal(tab, ref, "pptx") !== null,
    materiais_estoque: await materiaisEstoque(tab, ref), notas: await notasProjeto(tab, ref),
    pasta: pasta ? path.basename(pasta) : null,
    // Drive novo (Apps Script) conta como configurado; pasta local antiga
    // so serve para escolher pasta ja existente no disco sincronizado.
    drive: baseDrive() !== null || !require("./drive-pastas").avisoConfig(),
    drive_local: baseDrive() !== null,
    arquivos: arquivosPasta(pasta, usuario), contato: await contato(p.empresa),
    pode_contato: financeiro(usuario), estimativa: { hsp: HSP_SOROCABA, pr: PR },
    checklist: CHECKLIST_MANUTENCAO, carregado_em: agoraTxt(), campo: await campoDoProjeto(tab, ref),
  };
}
const fotoOk = (nome) => (typeof nome === "string" && NOME_FOTO.test(nome) ? nome : null);
const fatia = (lista, n) => asList(lista).slice(0, n);
// Aceite assinado na tela (app): cliente assina no celular e a assinatura
// entra no registro da entrega e na página "Aceite do cliente" do PDF/PPT.
// Só nome de arquivo já guardado pela rota de foto é aceito.
function limparAceite(a0) {
  const a = asMap(a0);
  const out = {
    assinatura_cliente: fotoOk(a.assinatura_cliente) || "",
    assinatura_tecnico: fotoOk(a.assinatura_tecnico) || "",
    cliente_nome: txt(a.cliente_nome, 120), tecnico_nome: txt(a.tecnico_nome, 120),
    declaracao: txt(a.declaracao, 600), motivo: txt(a.motivo, 300),
    ausente: truthy(a.ausente), em: txt(a.em, 30),
  };
  return out.assinatura_cliente || out.assinatura_tecnico || out.ausente ? out : null;
}
function limpar(d0) {
  const d = asMap(d0);
  const r = asMap(d.resumo);
  const res = {};
  for (const k of ["placas", "potencia_modulo", "modulo", "inversor", "geracao_mensal", "tarifa"]) res[k] = txt(r[k], 200);
  const out = { resumo: res };
  out.secoes = fatia(d.secoes, 30).map((o) => {
    const sec = asMap(o);
    const fotos = [];
    for (const fo of fatia(sec.fotos, 40)) {
      const f = asMap(fo);
      const a = fotoOk(f.arquivo);
      if (a) fotos.push({ arquivo: a, legenda: txt(f.legenda, 160) });
    }
    const ex = asMap(sec.extra), exl = {};
    for (const k of ["app", "acesso"]) if (truthy(ex[k])) exl[k] = txt(ex[k], 200);
    return { chave: txt(sec.chave, 30), titulo: txt(sec.titulo, 120), texto: txt(sec.texto), oculta: truthy(sec.oculta), fotos, extra: exl };
  });
  out.materiais_extra = fatia(d.materiais_extra, 300).map((o) => {
    const m = asMap(o);
    return { nome: txt(m.nome, 200), qtd: num(m.qtd), un: txt(m.un, 12) };
  });
  out.materiais_ocultos = fatia(d.materiais_ocultos, 500).map((x) => txt(x, 20));
  out.nfs_ocultas = fatia(d.nfs_ocultas, 200).map((x) => txt(x, 20));
  out.nfs_anexas = fatia(d.nfs_anexas, 20).map((o) => {
    const a = asMap(o);
    return { titulo: txt(a.titulo, 120), paginas: fatia(a.paginas, 10).filter((x) => fotoOk(x)) };
  });
  out.conclusao = txt(d.conclusao);
  out.recomendacoes = fatia(d.recomendacoes, 10).map((x) => txt(x, 400));
  out.data = txt(d.data, 10);
  out.engenheiro = txt(d.engenheiro, 120);
  out.crea = txt(d.crea, 40);
  out.assinatura = fotoOk(d.assinatura) || "";
  out.aceite = limparAceite(d.aceite);
  out.manutencao_meses = num(d.manutencao_meses) !== 0 ? Math.trunc(num(d.manutencao_meses)) : 6;
  out.garantias = [];
  for (const o of fatia(d.garantias, 20)) {
    const g = asMap(o);
    if (!s(g.item).trim()) continue;
    out.garantias.push({ item: txt(g.item, 120), prazo: txt(g.prazo, 40), serie: txt(g.serie, 400) });
  }
  return out;
}
async function salvar(tab, ref, dados0, usuario, carregadoEm) {
  const atual = await dadosEntrega(tab, ref);
  const novo = limpar(dados0 || {});
  novo.pasta = atual.pasta ?? null;
  if (!novo.aceite) novo.aceite = atual.aceite ?? null;
  if (truthy(carregadoEm)) {
    const ja = new Set();
    for (const sec of novo.secoes) for (const f of sec.fotos) ja.add(f.arquivo);
    const desde = str(carregadoEm).slice(0, 19);
    const novas = await all(
      "SELECT secao, arquivo FROM campo_recebidos WHERE tab=$1 AND ref=$2 AND tipo='foto' AND destino='entrega' AND recebido_em>=$3",
      [tab, ref, desde]);
    for (const f of novas) {
      if (ja.has(f.arquivo)) continue;
      let sec = novo.secoes.find((x) => x.chave === f.secao);
      if (!sec) {
        const velha = asList(atual.secoes).find((x) => asMap(x).chave === f.secao);
        sec = velha ? { ...asMap(velha) } : { chave: f.secao, titulo: f.secao, texto: "", extra: {} };
        sec.fotos = [];
        novo.secoes.push(sec);
      }
      sec.fotos.push({ arquivo: f.arquivo, legenda: "" });
    }
  }
  await query(
    "INSERT INTO entregas_tecnicas (vinc_tab, vinc_ref, dados, atualizado_em) VALUES ($1,$2,$3,$4) " +
    "ON CONFLICT(vinc_tab, vinc_ref) DO UPDATE SET dados=excluded.dados, atualizado_em=excluded.atualizado_em",
    [tab, ref, JSON.stringify(novo), agoraIso()]);
  return obter(tab, ref, usuario);
}
async function guardarFoto(tab, ref, b640, destino) {
  await projeto(tab, ref);
  const b64 = s(b640);
  const k = b64.indexOf(",");
  let dados;
  try { dados = Buffer.from(k >= 0 ? b64.slice(k + 1) : b64, "base64"); } catch { dados = Buffer.alloc(0); }
  if (dados.length < 3 || dados[0] !== 0xff || dados[1] !== 0xd8 || dados[2] !== 0xff) {
    throw new ApiError("A foto precisa chegar em JPEG.");
  }
  if (dados.length > 12 * 1024 * 1024) throw new ApiError("Foto grande demais.");
  const nome = crypto.randomUUID().replace(/-/g, "").slice(0, 12) + ".jpg";
  fs.writeFileSync(path.join(dirEntrega(tab, ref), nome), dados);
  // 29/12/2026: foto da entrega vai para 05- Entrega técnica na árvore
  // cliente/projeto; página de nota vai para 06- Notas e outros.
  // Falha do Drive não trava a foto (fica no sistema, com aviso).
  let drive = null;
  try {
    const dp = require("./drive-pastas");
    const subpasta = destino === "nota" ? dp.SUB.notas : dp.SUB.entrega;
    drive = await dp.sincronizarProjeto(tab, ref, [
      { subpasta, nome, buffer: dados, mimeType: "image/jpeg" },
    ]);
  } catch { drive = null; }
  return { arquivo: nome, drive };
}
// PDF de nota anexado na entrega: guarda o original em 06- Notas e outros
// (29/12/2026), sem emitir nada. Só PDF, como a tela já exigia.
async function guardarNotaPdf(tab, ref, corpo) {
  await projeto(tab, ref);
  const b64 = s(corpo && corpo.base64);
  const k = b64.indexOf(",");
  let dados;
  try { dados = Buffer.from(k >= 0 ? b64.slice(k + 1) : b64, "base64"); } catch { dados = Buffer.alloc(0); }
  if (dados.length < 4 || dados.subarray(0, 4).toString() !== "%PDF") {
    throw new ApiError("A nota precisa ser anexada em PDF.");
  }
  if (dados.length > 20 * 1024 * 1024) throw new ApiError("PDF da nota grande demais (máx. 20 MB).");
  const titulo = txt(corpo && corpo.titulo, 120).trim() || "Nota fiscal";
  const nome = (titulo.replace(/[\\/:*?"<>|]/g, "-").slice(0, 120) || "Nota fiscal") + ".pdf";
  let drive = null;
  try {
    const dp = require("./drive-pastas");
    drive = await dp.sincronizarProjeto(tab, ref, [
      { subpasta: dp.SUB.notas, nome, buffer: dados, mimeType: "application/pdf" },
    ]);
  } catch { drive = null; }
  return { ok: true, nome, drive };
}
function caminhoFoto(tab, ref, nome) {
  if (!fotoOk(nome)) throw new ApiError("Foto inválida.");
  const f = path.join(dirEntrega(tab, ref), nome);
  if (!fs.existsSync(f)) throw new ApiError("Foto não encontrada.");
  return f;
}

// ------------------------------------------------------------------ planilha de materiais
const RE_PLACAS = /PLACAS?\s*:\s*(\d{3})/;
const RE_QTD = /QN?TD\s*:\s*(\d+)/;
const RE_INV = /INVERSOR\s*:\s*([^|]+?)(?:\s{2,}|POT|$)/;
function lerPlanilhaMateriais(caminho) {
  let wb;
  try { wb = xlsxLer(fs.readFileSync(caminho)); } catch (e) { throw new ApiError(`Não consegui ler a planilha: ${e.message}`); }
  const itens = [];
  const resumo = {};
  for (const linhas of wb.abas.values()) {
    let cab = null;
    for (const row of linhas) {
      const cel = row.map((v) => (v === null || v === undefined ? "" : str(v).trim()));
      const texto = cel.join(" ").toUpperCase();
      let m = texto.match(RE_PLACAS);
      if (m) resumo.potencia_modulo = Number(m[1]);
      m = texto.match(RE_QTD);
      if (m && texto.includes("PLACA")) resumo.placas = Number(m[1]);
      m = cel.filter(Boolean).join(" ").match(RE_INV);
      if (m && texto.includes("INVERSOR") && !truthy(resumo.inversor)) {
        resumo.inversor = m[1].replace(/^[\s-]+|[\s-]+$/g, "");
      }
      if (!cab) {
        const low = cel.map((c) => c.toLowerCase());
        const iq = low.findIndex((c) => c.startsWith("quantidade"));
        if (low.includes("material") && iq >= 0) cab = [low.indexOf("material"), iq, low.indexOf("modelo")];
        continue;
      }
      const nome = cel[cab[0]] || "";
      if (!nome || nome.toLowerCase().startsWith("total")) continue;
      const q = num(row[cab[1]]);
      if (q <= 0) continue;
      const modelo = cab[2] >= 0 ? cel[cab[2]] || "" : "";
      const un = cel[cab[1] + 1] || "";
      const n = [nome, modelo].filter(Boolean).join(" ").trim();
      itens.push({ nome: n.slice(0, 200), qtd: q, un: un.slice(0, 12) });
    }
    if (itens.length) break;
  }
  return { itens: itens.slice(0, 300), resumo };
}
function resumoCalculado(r0) {
  const r = asMap(r0);
  const placas = num(r.placas), pot = num(r.potencia_modulo);
  const kwp = placas && pot ? Math.round((placas * pot) / 10) / 100 : 0;
  let ger = num(r.geracao_mensal);
  if (!ger) ger = kwp ? Math.round(kwp * HSP_SOROCABA * 30 * PR) : 0;
  const tar = num(r.tarifa);
  return {
    kwp, geracao_mensal: ger,
    economia_mensal: tar ? Math.round(ger * tar * 100) / 100 : 0,
    economia_anual: tar ? Math.round(ger * tar * 12 * 100) / 100 : 0,
  };
}

// ------------------------------------------------------------------ gerar PDF e PowerPoint
const nomePdf = (p) => (`Entrega Técnica Completa ${p.codigo} ${p.cliente}`.trim()
  .replace(/[\\/:*?"<>|]/g, "-").slice(0, 150) + ".pdf");
async function gerar(tab, ref, usuario, geradoEm = null) {
  const tudo = await obter(tab, ref, usuario);
  const nome = nomePdf(tudo.projeto);
  const nomePpt = nome.slice(0, -4) + ".pptx";
  // o caminho do XML não sai na tela: é lido só aqui, para as páginas do DANFE e da DANFSe
  const xmls = new Map((await all("SELECT id, xml_path FROM fiscal_notas WHERE vinc_tab=$1 AND vinc_ref=$2", [tab, ref])).map((r) => [r.id, r.xml_path]));
  for (const n of tudo.notas) n.xml_path = xmls.get(n.id);
  const calc = resumoCalculado(tudo.dados.resumo), foto = (f) => caminhoFoto(tab, ref, f);
  const pdf = montar(tudo, calc, foto, "pdf");
  const ppt = montar(tudo, calc, foto, "pptx");
  fs.writeFileSync(path.join(dirEntrega(tab, ref), nome), pdf);
  fs.writeFileSync(path.join(dirEntrega(tab, ref), nomePpt), ppt);
  let noDrive = false;
  const pasta = pastaProjeto(tudo.dados.pasta);
  if (pasta) {
    try {
      fs.writeFileSync(path.join(pasta, nome), pdf);
      fs.writeFileSync(path.join(pasta, nomePpt), ppt);
      noDrive = true;
    } catch { noDrive = false; }
  }
  const agora = agoraIso();
  await query(
    "INSERT INTO entregas_tecnicas (vinc_tab, vinc_ref, dados, pdf_path, gerado_em, atualizado_em, design) VALUES ($1,$2,$3,$4,$5,$6,$7) " +
    "ON CONFLICT(vinc_tab, vinc_ref) DO UPDATE SET pdf_path=excluded.pdf_path, gerado_em=excluded.gerado_em, design=excluded.design, " +
    "baixa_data=NULL, baixa_responsavel=NULL, baixa_por=NULL, baixa_em=NULL",
    [tab, ref, JSON.stringify(tudo.dados), noDrive ? "drive" : "sistema", geradoEm || agora, agora, DESIGN]);
  // Entrega gerada vai para 05- Entrega técnica na pasta do cliente/projeto
  // no Drive (29/12/2026); falha do Drive nunca trava a geração.
  let drive = null;
  try {
    const dp = require("./drive-pastas");
    drive = await dp.sincronizarProjeto(tab, ref, [
      { subpasta: dp.SUB.entrega, nome, buffer: pdf, mimeType: "application/pdf" },
      { subpasta: dp.SUB.entrega, nome: nomePpt, buffer: ppt,
        mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
    ]);
    if (drive && drive.ok) noDrive = true;
  } catch { drive = null; }
  return { pdf, ppt, nome, nomePpt, noDrive, drive };
}
async function reabrir(tab, ref, motivo0, usuario, quem, ip) {
  if (!financeiro(usuario)) throw new ApiError("Só o financeiro, o administrador ou um master desfaz uma entrega técnica.", 403);
  const motivo = txt(motivo0, 300).trim();
  if (motivo.length < 5) throw new ApiError("Escreva o motivo para desfazer a entrega.");
  await projeto(tab, ref);
  const r = await one("SELECT gerado_em, pdf_path FROM entregas_tecnicas WHERE vinc_tab=$1 AND vinc_ref=$2", [tab, ref]);
  if (!r || !truthy(r.gerado_em)) throw new ApiError("Esta entrega ainda não foi gerada.");
  const locais = [];
  for (const e of ["pdf", "pptx"]) {
    const f = pdfLocal(tab, ref, e);
    if (f) locais.push(f);
  }
  const nomes = new Set(locais.map((f) => path.basename(f)));
  const np = nomePdf(await projeto(tab, ref));
  nomes.add(np);
  nomes.add(np.slice(0, -4) + ".pptx");
  const pasta = pastaProjeto((await dadosEntrega(tab, ref)).pasta);
  const apagados = [];
  const alvos = [...locais];
  if (pasta) for (const n of nomes) alvos.push(path.join(pasta, n));
  for (const f of alvos) {
    try {
      if (fs.statSync(f).isFile()) {
        fs.unlinkSync(f);
        apagados.push((pasta && path.dirname(f) === pasta ? "drive/" : "") + path.basename(f));
      }
    } catch { /* arquivo aberto no Drive: reabre mesmo assim */ }
  }
  const naoApagados = [];
  if (pasta) for (const n of nomes) if (fs.existsSync(path.join(pasta, n))) naoApagados.push(n);
  await query("UPDATE entregas_tecnicas SET gerado_em=NULL, pdf_path=NULL, atualizado_em=$1 WHERE vinc_tab=$2 AND vinc_ref=$3",
    [agoraIso(), tab, ref]);
  await trilha(quem, ip, "desfazer_entrega", "entregas_tecnicas", `${tab}:${ref}`,
    { gerado_em: r.gerado_em }, { gerado_em: null, motivo, arquivos_apagados: apagados });
  const out = await obter(tab, ref, usuario);
  out.nao_apagados = naoApagados;
  return out;
}
// ------------------------------------------------------------------ baixa manual em lote
// Entrega já feita na prática (29/12/2026): sai das pendências com data e
// responsável, sem gerar PDF/PPT retroativo. Distinto de gerado_em.
function podeBaixa(usuario) {
  if (ehAdmin(usuario)) return true;
  const abas = (usuario && usuario.abas) || [];
  return abas.includes("entregas") || abas.includes("campo");
}
async function baixaLote(corpo, usuario, quem, ip) {
  if (!podeBaixa(usuario)) throw new ApiError("A baixa de entrega técnica é só para quem faz entrega técnica.", 403);
  const data = txt(corpo.data, 10).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || Number.isNaN(Date.parse(data + "T12:00:00"))) {
    throw new ApiError("Informe a data em que a entrega foi feita.");
  }
  if (data > hojeIso()) throw new ApiError("A data da entrega não pode ser no futuro.");
  const responsavel = txt(corpo.responsavel, 120).trim();
  if (responsavel.length < 2) throw new ApiError("Informe quem foi o responsável pela entrega.");
  const itens = asList(corpo.itens);
  if (!itens.length) throw new ApiError("Selecione ao menos um projeto para baixar.");
  if (itens.length > 500) throw new ApiError("Baixe no máximo 500 projetos por vez.");
  const vistos = new Set();
  const baixados = [], pulados = [];
  for (const item0 of itens) {
    const item = asMap(item0);
    const tab = s(item.tab), ref = toInt(item.id);
    const chave = `${tab}:${ref}`;
    if (!TABS[tab] || !ref || ref < 1) { pulados.push({ tab, id: item.id ?? null, motivo: "projeto inválido" }); continue; }
    if (vistos.has(chave)) { pulados.push({ tab, id: ref, motivo: "repetido na seleção" }); continue; }
    vistos.add(chave);
    let p;
    try { p = await projeto(tab, ref); } catch { pulados.push({ tab, id: ref, motivo: "projeto não encontrado" }); continue; }
    const r = await one("SELECT gerado_em, baixa_em FROM entregas_tecnicas WHERE vinc_tab=$1 AND vinc_ref=$2", [tab, ref]);
    if (r && truthy(r.gerado_em)) { pulados.push({ tab, id: ref, codigo: p.codigo, motivo: "entrega já gerada pelo sistema" }); continue; }
    if (r && truthy(r.baixa_em)) { pulados.push({ tab, id: ref, codigo: p.codigo, motivo: "já baixada manualmente" }); continue; }
    const agora = agoraIso();
    await query(
      "INSERT INTO entregas_tecnicas (vinc_tab, vinc_ref, dados, atualizado_em, baixa_data, baixa_responsavel, baixa_por, baixa_em) " +
      "VALUES ($1,$2,NULL,$3,$4,$5,$6,$3) " +
      "ON CONFLICT(vinc_tab, vinc_ref) DO UPDATE SET atualizado_em=excluded.atualizado_em, baixa_data=excluded.baixa_data, " +
      "baixa_responsavel=excluded.baixa_responsavel, baixa_por=excluded.baixa_por, baixa_em=excluded.baixa_em",
      [tab, ref, agora, data, responsavel, s(quem) || null]);
    await trilha(quem, ip, "baixa_manual_entrega", "entregas_tecnicas", chave,
      { gerado_em: r ? r.gerado_em ?? null : null },
      { baixa_data: data, baixa_responsavel: responsavel, baixa_em: agora, codigo: p.codigo });
    baixados.push({ tab, id: ref, codigo: p.codigo });
  }
  return { baixados, pulados, total_baixados: baixados.length, total_pulados: pulados.length };
}
async function desfazerBaixa(tab, ref, usuario, quem, ip) {
  if (!podeBaixa(usuario)) throw new ApiError("A baixa de entrega técnica é só para quem faz entrega técnica.", 403);
  const p = await projeto(tab, ref);
  const r = await one("SELECT dados, gerado_em, baixa_data, baixa_responsavel, baixa_por, baixa_em FROM entregas_tecnicas WHERE vinc_tab=$1 AND vinc_ref=$2", [tab, ref]);
  if (!r || !truthy(r.baixa_em)) throw new ApiError("Este projeto não tem baixa manual para desfazer.");
  if (truthy(r.gerado_em)) throw new ApiError("A entrega já foi gerada pelo sistema; desfaça a entrega gerada.");
  // Linha criada só para a baixa some de vez (volta a pendente limpo);
  // se havia preenchimento salvo, ele fica e só a baixa é retirada.
  if (!truthy(r.dados)) {
    await query("DELETE FROM entregas_tecnicas WHERE vinc_tab=$1 AND vinc_ref=$2", [tab, ref]);
  } else {
    await query("UPDATE entregas_tecnicas SET baixa_data=NULL, baixa_responsavel=NULL, baixa_por=NULL, baixa_em=NULL, atualizado_em=$1 WHERE vinc_tab=$2 AND vinc_ref=$3",
      [agoraIso(), tab, ref]);
  }
  await trilha(quem, ip, "desfazer_baixa_manual_entrega", "entregas_tecnicas", `${tab}:${ref}`,
    { baixa_data: r.baixa_data, baixa_responsavel: r.baixa_responsavel, baixa_por: r.baixa_por, baixa_em: r.baixa_em },
    { baixa_em: null, codigo: p.codigo });
  return { ok: true, tab, id: ref, codigo: p.codigo };
}
// Entrega gerada com um desenho anterior é refeita uma vez ao abrir; a data em que foi gerada não muda.
async function refazerDesenhoAntigo(tab, ref, usuario) {
  const r = await one("SELECT gerado_em, design FROM entregas_tecnicas WHERE vinc_tab=$1 AND vinc_ref=$2", [tab, ref]);
  if (r && truthy(r.gerado_em) && num(r.design) < DESIGN) await gerar(tab, ref, usuario, r.gerado_em);
}
async function pdfSalvo(tab, ref, usuario) {
  await projeto(tab, ref);
  await refazerDesenhoAntigo(tab, ref, usuario);
  const f = pdfLocal(tab, ref, "pdf");
  if (f) return { buffer: fs.readFileSync(f), nome: path.basename(f) };
  // Na Vercel o arquivo fica em /tmp efemero: se o banco diz que a entrega
  // foi gerada, regenera dos dados salvos em vez de responder que nao existe.
  const r = await one("SELECT gerado_em FROM entregas_tecnicas WHERE vinc_tab=$1 AND vinc_ref=$2", [tab, ref]);
  if (!r || !truthy(r.gerado_em)) throw new ApiError("A entrega ainda não foi gerada.");
  const g = await gerar(tab, ref, usuario);
  return { buffer: g.pdf, nome: g.nome };
}
async function pptSalvo(tab, ref, usuario) {
  await projeto(tab, ref);
  await refazerDesenhoAntigo(tab, ref, usuario);
  const f = pdfLocal(tab, ref, "pptx");
  if (f) return { buffer: fs.readFileSync(f), nome: path.basename(f) };
  const r = await one("SELECT gerado_em FROM entregas_tecnicas WHERE vinc_tab=$1 AND vinc_ref=$2", [tab, ref]);
  if (!r || !truthy(r.gerado_em)) throw new ApiError("Gere a entrega de novo para ter a versão em PowerPoint.", 404);
  const g = await gerar(tab, ref, usuario);
  return { buffer: g.ppt, nome: g.nomePpt };
}

// ------------------------------------------------------------------ app de campo
const LOGIN_RE = /^[a-z0-9._-]{3,40}$/;
async function cfgCampo() {
  const r = await one("SELECT * FROM campo_config WHERE id=1");
  return r || { id: 1, url: "", chave: null, ativo: 0, ultimo_sync: null, ultimo_erro: null, resumo: null, link_equipe: null, progresso: null };
}
async function configTela() {
  const c = await cfgCampo();
  return {
    url: s(c.url), link_equipe: s(c.link_equipe), tem_chave: truthy(c.chave), ativo: truthy(c.ativo),
    ultimo_sync: c.ultimo_sync ?? null, ultimo_erro: c.ultimo_erro ?? null,
    resumo: truthy(c.resumo) ? jl(c.resumo, null) : null,
  };
}
const rstripBarra = (x) => String(x).replace(/\/+$/, "");
function partesUrl(url) {
  try {
    const u = new URL(url);
    return { scheme: u.protocol.replace(":", "").toLowerCase(), host: u.hostname.toLowerCase() || null,
      path: u.pathname, query: u.search, userinfo: u.username || u.password ? "x" : null };
  } catch { return { scheme: "", host: null, path: "", query: "", userinfo: null }; }
}
function urlOk(url0) {
  const url = rstripBarra(s(url0).trim());
  const u = partesUrl(url);
  const local = u.host === "127.0.0.1" || u.host === "localhost";
  if (!u.host || !["https", "http"].includes(u.scheme) || (u.scheme === "http" && !local) ||
      !(u.path === "" || u.path === "/") || truthy(u.query) || truthy(u.userinfo)) {
    throw new ApiError("Endereço do app: http://127.0.0.1:8790 se o app roda neste computador, ou https://… se está num servidor.");
  }
  return url;
}
function linkOk(link0) {
  const link = rstripBarra(s(link0).trim());
  if (!link) return null;
  const u = partesUrl(link);
  if (u.scheme !== "https" || !u.host || !(u.path === "" || u.path === "/") || truthy(u.query) || truthy(u.userinfo) || link.length > 200) {
    throw new ApiError("Link da equipe: o endereço https que abre no celular (o que aparece na janela do app e no arquivo LINK DO APP.txt).");
  }
  return link;
}
async function salvarConfigCampo(d0, quem, ip) {
  const d = asMap(d0);
  const c = await cfgCampo();
  const url = d.url !== null && d.url !== undefined ? urlOk(d.url) : c.url;
  const link = d.link_equipe !== null && d.link_equipe !== undefined ? linkOk(d.link_equipe) : c.link_equipe;
  let chave = c.chave;
  if (truthy(d.chave)) {
    const k = str(d.chave).trim();
    if (!/^[A-Za-z0-9_-]{30,100}$/.test(k)) {
      throw new ApiError("Chave inválida: cole a chave que o app mostrou (python campo.py nova-chave).");
    }
    chave = proteger(k);
  }
  const ativo = truthy("ativo" in d ? d.ativo : c.ativo) ? 1 : 0;
  if (ativo === 1 && (!truthy(url) || !truthy(chave))) throw new ApiError("Para ligar, informe o endereço e a chave do app.");
  await query(
    "INSERT INTO campo_config (id, url, chave, ativo, link_equipe) VALUES (1,$1,$2,$3,$4) " +
    "ON CONFLICT(id) DO UPDATE SET url=excluded.url, chave=excluded.chave, ativo=excluded.ativo, link_equipe=excluded.link_equipe",
    [url, chave, ativo, link]);
  await trilha(quem, ip, "configurar app de campo", "campo_config", "1",
    { url: c.url, ativo: c.ativo, link_equipe: c.link_equipe },
    { url, ativo, link_equipe: link, chave_trocada: truthy(d.chave) });
  return configTela();
}
async function pessoasCampo() {
  const acessos = new Map();
  for (const r of await all("SELECT pessoa_id, tab, ref FROM campo_acessos")) {
    if (!acessos.has(r.pessoa_id)) acessos.set(r.pessoa_id, []);
    acessos.get(r.pessoa_id).push(`${r.tab}:${r.ref}`);
  }
  const out = [];
  for (const r of await all(
    "SELECT p.*, f.nome AS nome_rh, f.ativo AS ativo_rh, t.ativo AS ativo_terc FROM campo_pessoas p " +
    "LEFT JOIN funcionarios f ON f.id=p.func_id LEFT JOIN terceiros t ON t.id=p.terc_id ORDER BY lower(p.nome)")) {
    const x = { ...r };
    const pendente = truthy(r.senha_hash_pendente);
    delete x.senha_hash_pendente;
    x.senha_pendente = pendente;
    x.projetos = acessos.get(r.id) || [];
    x.vale = truthy(r.ativo) && (r.func_id === null || truthy(r.ativo_rh)) && (r.terc_id === null || truthy(r.ativo_terc));
    out.push(x);
  }
  return out;
}
function loginDe(nome) {
  const n = s(nome).normalize("NFKD").replace(/[^\x00-\x7F]/g, "");
  const partes = n.toLowerCase().match(/[a-z0-9]+/g) || [];
  const x = partes.length > 1 ? `${partes[0]}.${partes[partes.length - 1]}` : partes.join(".");
  return x.slice(0, 40);
}
const limpaEspacos = (v) => s(v).trim().split(/\s+/).filter(Boolean).join(" ");
async function salvarPessoaCampo(d0, pid, quem, ip) {
  const d = asMap(d0);
  let funcId = d.func_id !== null && d.func_id !== undefined && d.func_id !== "" ? toInt(d.func_id) : null;
  let tercId = d.terc_id !== null && d.terc_id !== undefined && d.terc_id !== "" && !(funcId) ? toInt(d.terc_id) : null;
  if (funcId === 0) funcId = null;
  let nome = limpaEspacos(d.nome);
  let emp = limpaEspacos(d.empresa).slice(0, 120) || null;
  if (funcId !== null) {
    const f = await one("SELECT nome FROM funcionarios WHERE id=$1", [funcId]);
    if (!f) throw new ApiError("Funcionário não encontrado no RH.");
    nome = s(f.nome);
  } else if (tercId) {
    const t = await one("SELECT t.nome, e.razao FROM terceiros t LEFT JOIN terc_empresas e ON e.id=t.empresa_id WHERE t.id=$1", [tercId]);
    if (!t) throw new ApiError("Terceiro não encontrado no cadastro.");
    nome = s(t.nome);
    emp = t.razao ?? null;
  } else if (pid === null) {
    throw new ApiError("Escolha um funcionário do RH ou um terceiro do cadastro (RH e Pessoas › Terceiros).");
  }
  if (!nome) throw new ApiError("Informe o nome.");
  const login = str(ou(d.login, loginDe(nome))).trim().toLowerCase();
  if (!LOGIN_RE.test(login)) throw new ApiError("Login: de 3 a 40 letras minúsculas, números, ponto, hífen ou sublinhado.");
  const ativo = truthy("ativo" in d ? d.ativo : true) ? 1 : 0;
  return transacao(async (ctx) => {
    let func = funcId, terc = tercId, id = pid;
    if (await ctx.one("SELECT 1 AS ok FROM campo_pessoas WHERE login=$1 AND id<>$2", [login, pid ?? 0])) {
      throw new ApiError(`O login “${login}” já é de outra pessoa.`);
    }
    if (pid !== null) {
      const antes = await ctx.one("SELECT * FROM campo_pessoas WHERE id=$1", [pid]);
      if (!antes) throw new ApiError("Pessoa não encontrada.");
      if (!truthy(func) && !truthy(terc)) { func = antes.func_id ?? null; terc = antes.terc_id ?? null; }
      await ctx.query("UPDATE campo_pessoas SET nome=$1, login=$2, func_id=$3, terc_id=$4, empresa=$5, ativo=$6 WHERE id=$7",
        [nome, login, func, terc, emp, ativo, pid]);
      await trilha(quem, ip, "editar pessoa de campo", "campo_pessoas", String(pid),
        { nome: antes.nome, login: antes.login, empresa: antes.empresa, ativo: antes.ativo },
        { nome, login, empresa: emp, ativo });
    } else {
      if (truthy(terc) && await ctx.one("SELECT 1 AS ok FROM campo_pessoas WHERE terc_id=$1", [terc])) {
        throw new ApiError(`${nome} já tem login no app.`);
      }
      if (truthy(func) && await ctx.one("SELECT 1 AS ok FROM campo_pessoas WHERE func_id=$1", [func])) {
        throw new ApiError(`${nome} já tem login no app.`);
      }
      const r = await ctx.one(
        "INSERT INTO campo_pessoas (nome, login, func_id, terc_id, empresa, ativo, criado_em) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
        [nome, login, func, terc, emp, ativo, agoraTxt()]);
      id = r.id;
      await trilha(quem, ip, "criar pessoa de campo", "campo_pessoas", String(id), null, { nome, login, empresa: emp });
    }
    return id;
  });
}
function hashSenha(senha) {
  const sal = crypto.randomBytes(16);
  const h = crypto.scryptSync(senha, sal, 32, { N: 1 << 14, r: 8, p: 1 });
  return `scrypt$${sal.toString("hex")}$${h.toString("hex")}`;
}
async function novaSenhaCampo(pid, quem, ip) {
  let senha = "";
  for (let i = 0; i < 8; i++) senha += String(crypto.randomInt(10));
  if (!(await one("SELECT 1 AS ok FROM campo_pessoas WHERE id=$1", [pid]))) throw new ApiError("Pessoa não encontrada.");
  await query("UPDATE campo_pessoas SET senha_hash_pendente=$1 WHERE id=$2", [hashSenha(senha), pid]);
  await trilha(quem, ip, "senha provisória app de campo", "campo_pessoas", String(pid), null, { gerada: true });
  return senha;
}
async function salvarAcessosCampo(pid, projetos, quem, ip) {
  const lista = new Set();
  for (const x of asList(projetos)) {
    const t = str(x);
    const k = t.indexOf(":");
    const tab = k < 0 ? t : t.slice(0, k);
    const ref = k < 0 ? "" : t.slice(k + 1);
    if (!TABS[tab] || !/^\d+$/.test(ref) || !(await one(`SELECT 1 AS ok FROM ${tab} WHERE id=$1`, [Number(ref)]))) {
      throw new ApiError("Projeto inválido.");
    }
    lista.add(`${tab}:${Number(ref)}`);
  }
  await transacao(async (ctx) => {
    if (!(await ctx.one("SELECT 1 AS ok FROM campo_pessoas WHERE id=$1", [pid]))) throw new ApiError("Pessoa não encontrada.");
    const antes = (await ctx.all("SELECT tab, ref FROM campo_acessos WHERE pessoa_id=$1", [pid]))
      .map((r) => `${r.tab}:${r.ref}`).sort();
    await ctx.query("DELETE FROM campo_acessos WHERE pessoa_id=$1", [pid]);
    for (const x of lista) {
      const [tab, ref] = x.split(":");
      await ctx.query("INSERT INTO campo_acessos (pessoa_id, tab, ref) VALUES ($1,$2,$3)", [pid, tab, Number(ref)]);
    }
    await trilha(quem, ip, "liberar projetos no app de campo", "campo_pessoas", String(pid),
      { projetos: antes }, { projetos: [...lista].sort() });
  });
}
async function porProjetoCampo() {
  const out = {};
  const pega = (k) => out[k] || (out[k] = { fotos: 0, videos: 0 });
  for (const r of await all("SELECT tab, ref, tipo, COUNT(*) AS q FROM campo_recebidos GROUP BY tab, ref, tipo")) {
    const x = pega(`${r.tab}:${r.ref}`);
    x[r.tipo === "foto" ? "fotos" : "videos"] += Number(r.q);
  }
  for (const r of await all("SELECT tab, ref, pessoa, obs, em FROM campo_avisos ORDER BY em")) {
    const x = pega(`${r.tab}:${r.ref}`);
    x.aviso_em = r.em; x.aviso_pessoa = r.pessoa; x.aviso_obs = r.obs;
  }
  for (const r of await all(
    "SELECT a.tab, a.ref, p.nome FROM campo_acessos a JOIN campo_pessoas p ON p.id=a.pessoa_id WHERE p.ativo=1")) {
    const x = pega(`${r.tab}:${r.ref}`);
    (x.pessoas = x.pessoas || []).push(r.nome);
  }
  return out;
}
async function andamentoCampo() {
  const c = await cfgCampo();
  const prog = asMap(jl(c.progresso, {}));
  const ger = new Set((await all("SELECT vinc_tab, vinc_ref FROM entregas_tecnicas WHERE gerado_em IS NOT NULL OR baixa_em IS NOT NULL"))
    .map((r) => `${r.vinc_tab}:${r.vinc_ref}`));
  const rec = new Map();
  for (const r of await all("SELECT tab, ref, tipo, COUNT(*) AS q, MAX(recebido_em) AS ult FROM campo_recebidos GROUP BY tab, ref, tipo")) {
    const k = `${r.tab}:${r.ref}`;
    const x = rec.get(k) || { fotos: 0, videos: 0, ult: null };
    x[r.tipo === "foto" ? "fotos" : "videos"] += Number(r.q);
    if (!truthy(x.ult)) x.ult = truthy(r.ult) ? r.ult : null;
    else if (truthy(r.ult) && str(r.ult) > str(x.ult)) x.ult = r.ult;
    rec.set(k, x);
  }
  const quemPor = new Map();
  for (const r of await all(
    "SELECT a.tab, a.ref, p.nome FROM campo_acessos a JOIN campo_pessoas p ON p.id=a.pessoa_id " +
    "LEFT JOIN funcionarios f ON f.id=p.func_id WHERE p.ativo=1 AND (p.func_id IS NULL OR f.ativo=1) ORDER BY lower(p.nome)")) {
    const k = `${r.tab}:${r.ref}`;
    if (!quemPor.has(k)) quemPor.set(k, { tab: r.tab, ref: r.ref, pessoas: [] });
    quemPor.get(k).pessoas.push(r.nome);
  }
  const out = [];
  for (const [k, e] of quemPor) {
    if (ger.has(k)) continue;
    const p = await one(`SELECT id_projeto, cliente FROM ${e.tab} WHERE id=$1`, [e.ref]);
    if (!p) continue;
    const temEntrega = await one("SELECT 1 AS ok FROM entregas_tecnicas WHERE vinc_tab=$1 AND vinc_ref=$2", [e.tab, e.ref]);
    const a = temEntrega ? asMap((await dadosEntrega(e.tab, e.ref)).aceite) : {};
    const g = asMap(prog[k]);
    const r = rec.get(k) || {};
    out.push({
      tab: e.tab, id: e.ref, codigo: s(p.id_projeto).trim(), cliente: s(p.cliente).trim(), pessoas: e.pessoas,
      fotos_app: g.fotos ?? null, videos_app: g.videos ?? null, ultimo_envio: g.ultimo_envio ?? null,
      fotos_erp: ou(r.fotos, 0), videos_erp: ou(r.videos, 0), recebido_em: r.ult ?? null,
      aceite: truthy(a.assinatura_tecnico)
        ? { ausente: truthy(a.ausente), cliente: a.cliente_nome ?? null, em: a.em ?? null } : null,
    });
  }
  out.sort((a, b) => str(a.codigo).localeCompare(str(b.codigo)));
  return out;
}
const ERRO_CAMPO_EXTERNO =
  "A sincronização com o app de campo não está ligada nesta versão (sem chamada externa): " +
  "pessoas, projetos e senhas ficam gravados aqui e sobem quando a ligação for ativada.";

async function rotaCampo(method, partes, body, usuario, quem, ip) {
  const sub = partes[1] || "";
  if (!ehAdmin(usuario)) {
    const pode = ((usuario && usuario.abas) || []).includes("campo") &&
      ["pessoas", "projetos", "buscar", "andamento"].includes(sub);
    if (!pode) throw new ApiError("O app de campo é configurado só por quem tem acesso total.", 403);
  }
  if (sub === "config") {
    return { tratado: true, valor: method === "PUT" ? await salvarConfigCampo(body, quem, ip) : await configTela() };
  }
  if (sub === "testar" && method === "POST") {
    const c = await cfgCampo();
    if (!truthy(ou(body.url, c.url)) || (!truthy(body.chave) && !truthy(c.chave))) {
      throw new ApiError("Configure o endereço e a chave do app de campo.");
    }
    if (truthy(body.url)) urlOk(body.url);
    throw new ApiError(ERRO_CAMPO_EXTERNO);
  }
  if (sub === "buscar" && method === "POST") {
    const c = await cfgCampo();
    if (!truthy(c.url) || !truthy(c.chave)) throw new ApiError("Configure o endereço e a chave do app de campo.");
    throw new ApiError(ERRO_CAMPO_EXTERNO);
  }
  if (sub === "pessoas") {
    if (partes.length === 2) {
      if (method === "POST") {
        const pid = await salvarPessoaCampo(body, null, quem, ip);
        const senha = await novaSenhaCampo(pid, quem, ip);
        return { tratado: true, valor: { id: pid, senha, pessoas: await pessoasCampo() } };
      }
      return {
        tratado: true,
        valor: {
          pessoas: await pessoasCampo(),
          funcionarios: await all("SELECT id, nome, funcao, area FROM funcionarios WHERE ativo=1 ORDER BY lower(nome)"),
          terceiros: await all("SELECT t.id, t.nome, t.funcao, e.razao AS empresa FROM terceiros t " +
            "LEFT JOIN terc_empresas e ON e.id=t.empresa_id WHERE t.ativo=1 ORDER BY lower(t.nome)"),
        },
      };
    }
    const pid = toInt(partes[2]);
    const acao = partes[3] || "";
    if (acao === "senha" && method === "POST") {
      return { tratado: true, valor: { senha: await novaSenhaCampo(pid, quem, ip) } };
    }
    if (acao === "projetos" && method === "PUT") {
      await salvarAcessosCampo(pid, ou(body.projetos, []), quem, ip);
      return { tratado: true, valor: { pessoas: await pessoasCampo() } };
    }
    if (!acao && method === "PUT") {
      await salvarPessoaCampo(body, pid, quem, ip);
      return { tratado: true, valor: { pessoas: await pessoasCampo() } };
    }
  }
  if (sub === "projetos" && method === "GET") return { tratado: true, valor: await porProjetoCampo() };
  if (sub === "andamento" && method === "GET") return { tratado: true, valor: { projetos: await andamentoCampo() } };
  throw new ApiError("Rota não encontrada.", 404);
}

// ------------------------------------------------------------------ despacho
const TIPOS_ARQUIVO = { ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".webp": "image/webp" };

async function rotaEntrega(method, sub, body, queryParams, quem, ip, usuario) {
  const partes = String(sub || "").replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  const corpo = asMap(body);
  const qs = asMap(queryParams);
  if (partes[0] === "campo") return rotaCampo(method, partes, corpo, usuario, quem, ip);
  if (partes[0] !== "entrega") return { tratado: false };

  if (partes.length === 2 && partes[1] === "projetos") {
    return { tratado: true, valor: await listaProjetos() };
  }
  if (partes.length === 2 && partes[1] === "baixa-lote" && method === "POST") {
    return { tratado: true, valor: await baixaLote(corpo, usuario, quem, ip) };
  }
  if (partes.length === 3 && partes[1] === "contato") {
    const valor = method === "PUT"
      ? await salvarContato(partes[2], corpo, usuario)
      : await contato(partes[2].toUpperCase());
    return { tratado: true, valor };
  }
  if (partes.length < 3 || !TABS[partes[1]] || !/^[0-9]+$/.test(partes[2])) {
    throw new ApiError("Rota não encontrada.", 404);
  }
  const tab = partes[1];
  const ref = Number(partes[2]);
  const acao = partes[3] || null;
  if (!acao) {
    const valor = method === "PUT"
      ? await salvar(tab, ref, truthy(corpo.dados) ? asMap(corpo.dados) : null, usuario, corpo.carregado_em)
      : await obter(tab, ref, usuario);
    return { tratado: true, valor };
  }
  if (acao === "nota" && method === "POST") {
    return { tratado: true, valor: await guardarNotaPdf(tab, ref, corpo) };
  }
  if (acao === "foto") {
    if (method === "POST") {
      const r = await guardarFoto(tab, ref, ou(corpo.base64, ""), s(corpo.destino));
      return { tratado: true, valor: r };
    }
    const f = caminhoFoto(tab, ref, partes[4] || "");
    return { tratado: true, arquivo: { contentType: "image/jpeg", nome: path.basename(f), buffer: fs.readFileSync(f) } };
  }
  if (acao === "pastas") return { tratado: true, valor: await sugestoesPastas(tab, ref, qs.busca, usuario) };
  if (acao === "pasta") {
    if (method === "PUT") return { tratado: true, valor: await escolherPasta(tab, ref, corpo.pasta ?? null, usuario) };
    const f = await arquivoDaPasta(tab, ref, qs.caminho, usuario);
    return { tratado: true, arquivo: {
      contentType: TIPOS_ARQUIVO[ext(f)] || "application/octet-stream",
      nome: path.basename(f), buffer: fs.readFileSync(f) } };
  }
  if (acao === "planilha" && method === "POST") {
    const f = await arquivoDaPasta(tab, ref, ou(corpo.caminho, ""), usuario);
    return { tratado: true, valor: lerPlanilhaMateriais(f) };
  }
  if (acao === "pdf") {
    if (method === "POST") {
      const g = await gerar(tab, ref, usuario);
      return { tratado: true, arquivo: { contentType: "application/pdf", nome: g.nome, buffer: g.pdf } };
    }
    const f = await pdfSalvo(tab, ref, usuario);
    return { tratado: true, arquivo: { contentType: "application/pdf", nome: f.nome, buffer: f.buffer } };
  }
  if (acao === "reabrir" && method === "POST") {
    return { tratado: true, valor: await reabrir(tab, ref, corpo.motivo, usuario, quem, ip) };
  }
  if (acao === "desfazer-baixa" && method === "POST") {
    return { tratado: true, valor: await desfazerBaixa(tab, ref, usuario, quem, ip) };
  }
  if (acao === "ppt" && method === "GET") {
    const f = await pptSalvo(tab, ref, usuario);
    return { tratado: true, arquivo: {
      contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      nome: f.nome, buffer: f.buffer } };
  }
  throw new ApiError("Rota não encontrada.", 404);
}

module.exports = { rotaEntrega, _internos: { limpar, limparAceite, resumoCalculado, lerPlanilhaMateriais, loginDe, padrao } };
