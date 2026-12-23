"use strict";
// Juntar o backup geral do Financeiro do notebook (Dados e backup > Gerar backup geral) com o que já está em
// lumeris_v2, SEM apagar nada daqui. É diferente de importarBackupV2 (pontes.js), que troca as tabelas inteiras.
//
// Como cada linha do notebook acha o seu lugar:
//   1) já veio numa importação anterior (mapa_migracao): atualiza só se mudou no notebook;
//   2) existe aqui um registro igual pela chave do assunto (CPF, CNPJ, chave da nota, código do projeto…): junta com
//      ele, e o preenchido no notebook vale;
//   3) não existe: entra como nova, com número novo se o dela já estiver em uso.
// Os números (ids) mudam de um lado para o outro, então toda referência (parcela -> projeto, saída -> item, conciliação
// -> conta…) é trocada junto; REFS diz quais são. A referência sem dono no notebook não é ligada a um registro qualquer.
//
// Tudo numa transação só. A prévia faz o mesmo trabalho e desfaz no fim: o relatório dela é o resultado real.
const crypto = require("crypto");
const zlib = require("zlib");
const { transacao, SCHEMA } = require("./core/database");
const { ApiError } = require("./core/auth-util");
const { registrarTrilha } = require("./api/estoque-base");
const { reconhecer, religar } = require("./mesmo-projeto");
const store = require("../core/state-store");
const { db: dbApp1 } = require("../core/database");

const ORIGEM = "Lumeris Financeiro (notebook)";
const CONFIRMACAO = "juntar-backup-financeiro";
const MAX_ABERTO = 80 * 1024 * 1024;

// ------------------------------------------------------------------ o que não entra
const FORA = {
  acesso_usuarios: "o login daqui é o da Aplicação 1", sessoes: "login aberto", envios: "controle interno",
  banco_api: "credencial: cadastrar aqui", banco_cred: "credencial: cadastrar aqui", banco_saldo: "vem da credencial do banco",
  fiscal_certificados: "certificado A1: cadastrar aqui", fiscal_integracoes: "credencial: cadastrar aqui",
  fiscal_webhook_recebidos: "controle interno", fiscal_dist: "posição da busca na SEFAZ: cada sistema tem a sua",
  campo_config: "app de campo ligado ao notebook", campo_pessoas: "app de campo ligado ao notebook",
  campo_acessos: "app de campo ligado ao notebook", campo_avisos: "app de campo ligado ao notebook",
  campo_recebidos: "app de campo ligado ao notebook",
};
// caminho de arquivo no disco do notebook: não existe aqui
const COLUNAS_FORA = new Set(["xml_path", "pdf_path", "pfx_path"]);
// parâmetro que marca etapa interna de cada sistema: o que já existe aqui fica
const PARAM_INTERNO = /^(adn_|schema_|modelo_)|_v\d+$|semeado|semente/;
// já cadastrado aqui: fica o daqui (tem a numeração da próxima nota e o ambiente de emissão)
const SERVIDOR_VALE = new Set(["fiscal_empresas"]);

// ------------------------------------------------------------------ referências
const TABELA_DA_ORIGEM = {
  instalacao: "instalacao", manutencao: "manutencao", continua: "continua", preventiva: "preventiva", seguros: "seguros",
  custo: "custos", custos: "custos", lancamento: "lancamentos", lancamentos: "lancamentos", transferencia: "extrato_mov",
};
const porOrigem = (col) => (l) => TABELA_DA_ORIGEM[l[col]] || null;
const REFS = {
  bonus_descontos: { part_id: "bonus_participantes" },
  bonus_obra: { part_id: "bonus_participantes", ref: "@destino" },
  bonus_participantes: { func_id: "funcionarios" },
  bonus_valores: { part_id: "bonus_participantes" },
  agenda_feitos: { ref: (l) => ({ cal: "agenda_itens", rot: "agenda_rotinas" })[l.tipo] || null },
  banco_boletos: { conta_id: "contas_fin", ref: porOrigem("origem") },
  banco_cobranca: { conta_id: "contas_fin" },
  comercial_regras: { agenda_id: "agenda_itens" },
  conc_link: { mov_id: "extrato_mov", ref: porOrigem("origem") },
  contas_ajustes: { ref: porOrigem("origem") },
  contas_parcelas: { ref: porOrigem("origem"), conta_id: "contas_fin" },
  contas_plano: { ref: porOrigem("origem"), conta_id: "contas_fin" },
  continua: { cliente_id: "fiscal_tomadores" },
  custos: { conta_id: "contas_fin", modelo_id: "custos_modelo", folha_ref: "@folha" },
  custos_modelo: { conta_id: "contas_fin" },
  entregas_tecnicas: { vinc_ref: porOrigem("vinc_tab") },
  escala: { func_id: "funcionarios", destino: "@destino" },
  estoque_destinos: { vinc_ref: porOrigem("vinc_tab"), centro_id: "estoque_centros" },
  estoque_devolucoes: { saida_id: "estoque_saidas" },
  estoque_dispensas: { ref: (l) => (l.tipo === "custo" ? "custos" : "@destino") },
  estoque_entradas: { item_id: "estoque_itens", nf_id: "estoque_nf" },
  estoque_forn_nomes: { fornecedor_id: "estoque_fornecedores" },
  estoque_itens: { fornecedor_id: "estoque_fornecedores" },
  estoque_liberacoes: { nf_id: "estoque_nf" },
  estoque_nf: { recebida_id: "fiscal_recebidas", custo_ids: "@custos" },
  estoque_nf_mapa: { item_id: "estoque_itens" },
  estoque_pedido_itens: { pedido_id: "estoque_pedidos", item_id: "estoque_itens" },
  estoque_pedidos: { fornecedor_id: "estoque_fornecedores", nf_id: "estoque_nf" },
  estoque_saidas: { item_id: "estoque_itens", vinc_ref: porOrigem("vinc_tab"), centro_id: "estoque_centros" },
  extrato_import: { conta_id: "contas_fin" },
  extrato_mov: { conta_id: "contas_fin", importacao_id: "extrato_import" },
  fiscal_eventos: { nota_id: "fiscal_notas", recebida_id: "fiscal_recebidas" },
  fiscal_notas: { vinc_ref: porOrigem("vinc_tab"), tomador: "@tomador", itens: "@itens", servico: "@servico" },
  fiscal_produtos: { item_id: "estoque_itens" },
  fiscal_recebidas: { custo_ids: "@custos", estoque_nf_id: "estoque_nf" },
  folha_ajustes: { func_id: "funcionarios" },
  folha_contabil: { func_id: "funcionarios" },
  instalacao: { cliente_id: "fiscal_tomadores" },
  lancamentos: { conta_id: "contas_fin" },
  manutencao: { cliente_id: "fiscal_tomadores" },
  precificacoes: { projeto_id: "instalacao" },
  presenca: { func_id: "funcionarios" },
  presenca_locais: { func_id: "funcionarios", destino: "@destino" },
  preventiva: { cliente_id: "fiscal_tomadores", renovado_de: "preventiva", renovado_para: "preventiva" },
  rescisoes: { func_id: "funcionarios" },
  rh_avaliacoes: { func_id: "funcionarios" }, rh_banco_horas: { func_id: "funcionarios" },
  rh_checklist: { func_id: "funcionarios" }, rh_documentos: { func_id: "funcionarios" }, rh_ferias: { func_id: "funcionarios" },
  rh_clima_respostas: { pesquisa_id: "rh_clima" },
  rh_epi: { func_id: "funcionarios", item_id: "estoque_itens", saida_id: "estoque_saidas" },
  seguros: { cliente_id: "fiscal_tomadores", renovado_de: "seguros", renovado_para: "seguros" },
  terceiros: { empresa_id: "terc_empresas" },
  trilha: { ref: "@trilha" },
};

// ------------------------------------------------------------------ chave de cada assunto (tabelas com id)
const norm = (v) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const digitos = (v) => String(v ?? "").replace(/\D/g, "");
const junto = (...partes) => (partes.every((p) => p !== "" && p !== null && p !== undefined) ? partes.join("|") : null);
// "IEP 003-07-26" e "IEP - 0003-07-26 -" são o mesmo código
const codigo = (v) => (String(v ?? "").toUpperCase().match(/[A-Z]+|\d+/g) || []).map((p) => p.replace(/^0+(?=\d)/, "")).join("-");
// Cada função devolve a chave ou null (não dá para usar esta). Tenta na ordem. Os valores já vêm com as referências daqui.
const CHAVES = {
  agenda_itens: [(l) => junto(norm(l.titulo), String(l.categoria ?? "-"), String(l.data ?? "-"), String(l.dia ?? "-"))],
  agenda_rotinas: [(l) => junto(norm(l.titulo), String(l.dia_semana ?? "-"), String(l.hora_ini ?? "-"))],
  bonus_participantes: [(l) => junto(norm(l.nome), String(l.papel ?? "-"))],
  bonus_valores: [(l) => junto(l.part_id, l.inicio)],
  comercial_regras: [(l) => junto(l.inicio)],
  contas_ajustes: [(l) => junto(l.origem, l.ref, l.n, l.data, l.criado_em)],
  conc_link: [(l) => junto(l.mov_id, l.origem, l.ref, l.n)],
  contas_fin: [(l) => junto(norm(l.nome))],
  controller_analises: [(l) => junto(l.criado_em, l.visao, l.ano, l.mes)],
  custos: [(l) => (l.modelo_id == null ? null : junto("m", l.ano, l.mes, l.modelo_id)),
    (l) => (l.modelo_id == null ? junto("c", l.ano, l.mes, l.codigo, norm(l.descricao), l.empresa, l.valor, l.vencimento ?? "-", l.parcela ?? "-") : null)],
  // a segunda chave pega a linha que só mudou de empresa: repetida, geraria conta em dobro todo mês
  custos_modelo: [(l) => junto(l.codigo, norm(l.descricao), l.empresa, l.ordem), (l) => junto(l.codigo, norm(l.descricao), l.empresa),
    (l) => junto(l.codigo, norm(l.descricao), l.ordem)],
  depara_extrato: [(l) => junto(norm(l.palavra))],
  entregas_tecnicas: [(l) => junto(l.vinc_tab, l.vinc_ref)],
  estoque_centros: [(l) => junto(norm(l.nome))],
  estoque_fornecedores: [(l) => (digitos(l.cnpj) ? "d" + digitos(l.cnpj) : null), (l) => (digitos(l.cnpj) ? null : junto("n", norm(l.nome)))],
  // a segunda pega o item que só difere no espaço ("CABO  4MM"): repetido, somaria saldo em dobro
  estoque_itens: [(l) => junto(String(l.nome ?? "").trim().toUpperCase()), (l) => junto(String(l.nome ?? "").replace(/\s+/g, "").toUpperCase())],
  estoque_nf: [(l) => junto(l.chave), (l) => junto(digitos(l.cnpj), String(l.numero ?? "").replace(/^0+/, ""))],
  extrato_import: [(l) => junto(l.conta_id, l.arquivo, l.criado_em)],
  extrato_mov: [(l) => junto(l.conta_id, l.data, l.valor, norm(l.descricao) || "-", l.doc || "-")],
  fiscal_modelos: [(l) => junto(l.empresa, l.tipo, norm(l.nome))],
  fiscal_notas: [(l) => junto(l.chave), (l) => (l.numero ? junto(l.empresa, l.tipo, l.serie || "-", l.numero) : null)],
  fiscal_recebidas: [(l) => junto(l.chave)],
  fiscal_regras: [(l) => junto(l.empresa, l.ncm)],
  fiscal_tomadores: [(l) => (digitos(l.cpf_cnpj) ? "d" + digitos(l.cpf_cnpj) : null)],
  funcionarios: [(l) => (digitos(l.cpf) ? "c" + digitos(l.cpf) : null), (l) => junto("n", norm(l.nome))],
  instalacao: [(l) => junto(codigo(l.id_projeto))],
  manutencao: [(l) => junto(codigo(l.id_projeto))],
  lancamentos: [(l) => junto(l.tipo, l.vencimento, l.valor, norm(l.fornecedor_cliente) || "-", norm(l.observacao) || "-")],
  operacional: [(l) => junto(l.ano, l.mes)],
  precificacoes: [(l) => junto(l.criado_em, norm(l.cliente))],
  preventiva: [(l) => junto(norm(l.id_contrato), l.vig_inicio ?? "-")],
  rescisoes: [(l) => junto(l.func_id, l.data_saida)],
  seguros: [(l) => junto(norm(l.numero), norm(l.cliente), l.data ?? "-")],
  terceiros: [(l) => (digitos(l.cpf) ? "c" + digitos(l.cpf) : null)],
  terc_empresas: [(l) => (digitos(l.cnpj) ? "d" + digitos(l.cnpj) : null), (l) => junto("n", norm(l.razao))],
};
// quem é citado na chave de outro vem antes; o resto não importa
const PRIMEIRO = ["contas_fin", "funcionarios", "fiscal_tomadores", "estoque_fornecedores", "estoque_centros", "estoque_itens",
  "custos_modelo", "agenda_itens", "agenda_rotinas", "bonus_participantes", "instalacao", "manutencao", "continua", "preventiva",
  "seguros", "custos", "lancamentos", "extrato_import", "extrato_mov", "fiscal_notas", "fiscal_recebidas", "estoque_nf",
  "rescisoes", "terc_empresas", "rh_clima", "estoque_pedidos", "estoque_saidas"];
const POR_ULTIMO = ["trilha"];

// ------------------------------------------------------------------ utilidades
const canon = (v) => {
  if (v === undefined || v === null) return "null";
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  if (typeof v === "object") return `{${Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",")}}`;
  return JSON.stringify(v);
};
const hashDe = (v) => crypto.createHash("sha256").update(canon(v)).digest("hex");
const id = (nome) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(nome)) throw new ApiError(`Nome inválido no backup: ${String(nome).slice(0, 40)}.`);
  return `"${nome}"`;
};
const agora = () => {
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

// Arquivo enviado compactado pela tela (campo gz). Também usado por /api/admin/import-backup.
function descompactar(gz) {
  try {
    const aberto = JSON.parse(zlib.gunzipSync(Buffer.from(gz, "base64"), { maxOutputLength: MAX_ABERTO }).toString("utf8"));
    if (aberto && typeof aberto === "object" && !Array.isArray(aberto)) return aberto;
  } catch { /* cai no erro abaixo */ }
  throw new ApiError("Não foi possível abrir o arquivo de backup.");
}

function abrir(corpo) {
  let v2 = corpo && corpo.lumerisV2;
  if (corpo && typeof corpo.gz === "string") v2 = descompactar(corpo.gz).lumerisV2; // o limite de envio da Vercel é menor que o arquivo aberto
  if (!v2 || typeof v2 !== "object" || v2.origem !== ORIGEM || Number(v2.versao) !== 1 || !v2.tabelas || typeof v2.tabelas !== "object") {
    throw new ApiError("Este arquivo não é o backup geral do Financeiro do notebook (Dados e backup › Gerar backup geral).");
  }
  for (const [t, linhas] of Object.entries(v2.tabelas)) {
    id(t);
    if (!Array.isArray(linhas) || linhas.some((l) => !l || typeof l !== "object" || Array.isArray(l))) {
      throw new ApiError(`Backup inválido na tabela ${t}.`);
    }
    if (v2.contagens && Number(v2.contagens[t]) !== linhas.length) throw new ApiError(`Backup incompleto: faltam linhas em ${t}.`);
  }
  return v2;
}

// ------------------------------------------------------------------ troca das referências
class Tradutor {
  constructor(tabelas) {
    this.ids = new Map(Object.keys(tabelas).map((t) => [t, new Map()]));   // tabela -> id do notebook -> id daqui
    this.orfas = new Map();
  }
  // null quando a tabela ainda não foi resolvida ou o registro não existe no notebook
  busca(tabela, v) { return this.ids.get(tabela)?.get(String(v)) ?? null; }
  orfa(t, col) { const k = `${t}.${col}`; this.orfas.set(k, (this.orfas.get(k) || 0) + 1); }
  json(texto, fn) {
    if (typeof texto !== "string" || !texto) return texto;
    let v; try { v = JSON.parse(texto); } catch { return texto; }
    const antes = JSON.stringify(v); fn(v);
    return JSON.stringify(v) === antes ? texto : JSON.stringify(v);
  }
  prefixo(v) {                                     // "instalacao:12", "nf:3"
    const m = /^([a-z]+):(\d+)$/.exec(String(v));
    const alvo = m && (m[1] === "nf" ? "estoque_nf" : TABELA_DA_ORIGEM[m[1]]);
    if (!alvo) return v;
    const novo = this.busca(alvo, m[2]);
    return novo === null ? null : `${m[1]}:${novo}`;
  }
  especial(tipo, v, l) {
    const campo = (o, k, tabela) => { if (o && typeof o === "object" && o[k] != null && o[k] !== "") o[k] = this.busca(tabela, o[k]); };
    if (tipo === "@destino") return this.prefixo(v);
    if (tipo === "@folha") return String(v).replace(/^resc:(\d+)/, (x, n) => { const r = this.busca("rescisoes", n); return r === null ? x : `resc:${r}`; });
    if (tipo === "@custos") return String(v).replace(/\d+/g, (n) => this.busca("custos", n) ?? "0");
    if (tipo === "@tomador") return this.json(v, (o) => campo(o, "id", "fiscal_tomadores"));
    if (tipo === "@servico") return this.json(v, (o) => campo(o, "modelo_id", "fiscal_modelos"));
    if (tipo === "@itens") return this.json(v, (o) => { if (Array.isArray(o)) for (const i of o) campo(i, "item_id", "estoque_itens"); });
    if (tipo === "@trilha") {                      // histórico: se o registro já não existe, guarda o número antigo
      if (String(v).includes(":")) return this.prefixo(v) ?? v;
      const alvo = TABELA_DA_ORIGEM[l.tabela] || l.tabela;
      return /^\d+$/.test(String(v)) && this.ids.has(alvo) ? String(this.busca(alvo, v) ?? v) : v;
    }
    throw new Error(`referência desconhecida ${tipo}`);
  }
  // linha com as referências daqui; perdidas = colunas cuja referência não tem dono
  linha(t, l, contar) {
    const out = {}, perdidas = [];
    for (const [c, v] of Object.entries(l)) {
      if (COLUNAS_FORA.has(c)) continue;
      const regra = REFS[t]?.[c];
      out[c] = v;
      if (!regra || v === null || v === "") continue;
      const alvo = typeof regra === "function" ? regra(l) : regra;
      if (alvo === null) { if (l.origem !== "ajuste") perdidas.push(c); continue; }
      const novo = alvo[0] === "@" ? this.especial(alvo, v, l) : this.busca(alvo, v);
      out[c] = novo === null ? null : (typeof v === "string" ? String(novo) : novo);
      if (novo === null) { perdidas.push(c); if (contar) this.orfa(t, c); }
    }
    return { out, perdidas };
  }
}

// ------------------------------------------------------------------ a junção
class Desfazer extends Error {}

async function projetosApp1() {
  try {
    const estado = await store.getStateForActor(["projects"], "", false, dbApp1(), "administrador");
    return Array.isArray(estado.projects) ? estado.projects : [];
  } catch (e) {
    if (e.code === "42P01" || e.code === "3F000") return [];   // Aplicação 1 ainda sem tabelas neste banco
    throw e;
  }
}

async function juntar(corpo, { quem, ip, aplicar }) {
  const v2 = abrir(corpo);
  let relatorio;
  try {
    await transacao(async (ctx) => {
      relatorio = await executar(ctx, v2, quem, ip);
      if (!aplicar) throw new Desfazer();
    });
  } catch (e) { if (!(e instanceof Desfazer)) throw e; }
  return { ...relatorio, aplicado: !!aplicar };
}

async function executar(ctx, v2, quem, ip) {
  // mesma trava da ponte da Aplicação 1: as duas não escrevem ao mesmo tempo
  await ctx.query("SELECT pg_advisory_xact_lock(727275)");
  const lote = crypto.randomUUID(), inicio = agora();
  const esquema = new Map(), pks = new Map(), identidades = new Set();
  for (const r of await ctx.all(
    `SELECT c.table_name AS t, c.column_name AS c, c.is_identity AS i FROM information_schema.columns c
     JOIN information_schema.tables b ON b.table_schema=c.table_schema AND b.table_name=c.table_name AND b.table_type='BASE TABLE'
     WHERE c.table_schema=$1 ORDER BY c.ordinal_position`, [SCHEMA])) {
    if (!esquema.has(r.t)) esquema.set(r.t, new Set());
    esquema.get(r.t).add(r.c);
    if (r.i === "YES" && r.c === "id") identidades.add(r.t);
  }
  for (const r of await ctx.all(
    `SELECT k.table_name AS t, k.column_name AS c FROM information_schema.table_constraints x
     JOIN information_schema.key_column_usage k ON k.constraint_name=x.constraint_name AND k.table_schema=x.table_schema AND k.table_name=x.table_name
     WHERE x.table_schema=$1 AND x.constraint_type='PRIMARY KEY' ORDER BY k.ordinal_position`, [SCHEMA])) {
    if (!pks.has(r.t)) pks.set(r.t, []);
    pks.get(r.t).push(r.c);
  }

  const naoJuntadas = [], pendencias = [], resumo = {};
  const tabelas = {};
  for (const [t, linhas] of Object.entries(v2.tabelas)) {
    if (FORA[t]) { if (linhas.length) naoJuntadas.push({ tabela: t, linhas: linhas.length, motivo: FORA[t] }); continue; }
    if (!esquema.has(t) || !pks.has(t)) {
      if (linhas.length) naoJuntadas.push({ tabela: t, linhas: linhas.length, motivo: "tabela não existe neste servidor" });
      continue;
    }
    const semColuna = Object.keys(linhas[0] || {}).filter((c) => !esquema.get(t).has(c));
    if (semColuna.length) pendencias.push({ codigo: "coluna_sem_lugar", tabela: t, detalhe: `Colunas do notebook que não existem aqui: ${semColuna.join(", ")}.` });
    tabelas[t] = linhas;
  }
  const ordem = [...PRIMEIRO.filter((t) => tabelas[t]),
    ...Object.keys(tabelas).filter((t) => !PRIMEIRO.includes(t) && !POR_ULTIMO.includes(t)).sort(),
    ...POR_ULTIMO.filter((t) => tabelas[t])];

  const mapa = new Map();
  for (const r of await ctx.all("SELECT * FROM mapa_migracao")) mapa.set(`${r.entidade}\n${r.origem_id}`, r);
  // o mesmo serviço nos dois lados vira um só (mesmo-projeto.js); tem de vir antes de ler o que já está aqui
  const mesmos = await reconhecer(ctx, tabelas, await projetosApp1(), mapa);
  for (const p of mesmos.presos) pendencias.push({ codigo: "projeto_preso", tabela: p.tab, origem_id: String(p.l.id), detalhe: p.detalhe });
  const tr = new Tradutor(tabelas);
  const planos = new Map();

  // 1ª passada: acha (ou reserva) o lugar de cada linha das tabelas com id próprio
  for (const t of ordem) {
    const daqui = (await ctx.all(`SELECT to_jsonb(x) AS l FROM ${id(t)} x`)).map((r) => r.l);
    const comId = pks.get(t).length === 1 && pks.get(t)[0] === "id";
    const plano = { daqui, comId, destino: new Map(), como: new Map() };
    planos.set(t, plano);
    if (!comId || !tabelas[t].length) continue;
    const porId = new Map(daqui.map((l) => [String(l.id), l]));
    const tomados = new Set();
    let maior = Math.max(0, ...daqui.map((l) => Number(l.id) || 0), ...tabelas[t].map((l) => Number(l.id) || 0));
    for (const l of tabelas[t]) {
      const antes = mapa.get(`${t}\n${l.id}`);
      if (antes && porId.has(antes.destino_id)) {
        plano.destino.set(l, porId.get(antes.destino_id).id); plano.como.set(l, "mapa"); tomados.add(antes.destino_id);
      }
    }
    if (t === "instalacao") {
      for (const [l, aqui] of mesmos.lugar) {
        if (plano.destino.has(l) || tomados.has(String(aqui))) continue;
        plano.destino.set(l, aqui); plano.como.set(l, "chave"); tomados.add(String(aqui));
      }
    }
    // sem chave própria: a linha inteira é a chave (só junta o que é idêntico)
    const colunas = Object.keys(tabelas[t][0]).filter((c) => c !== "id" && !COLUNAS_FORA.has(c) && esquema.get(t).has(c));
    const regras = CHAVES[t] || [(l) => canon(colunas.map((c) => l[c] ?? null))];
    const trad = new Map(tabelas[t].map((l) => [l, tr.linha(t, l, false).out]));
    regras.forEach((regra) => {
      const livres = new Map();
      for (const l of daqui) {
        const k = tomados.has(String(l.id)) ? null : regra(l);
        if (k !== null) { if (!livres.has(k)) livres.set(k, []); livres.get(k).push(l); }
      }
      for (const l of tabelas[t]) {
        if (plano.destino.has(l)) continue;
        const k = regra(trad.get(l));
        const achado = k !== null && livres.get(k)?.shift();
        if (!achado) continue;
        plano.destino.set(l, achado.id); plano.como.set(l, "chave"); tomados.add(String(achado.id));
      }
    });
    const usados = new Set([...porId.keys(), ...tomados]);
    for (const l of tabelas[t]) {
      if (plano.destino.has(l)) continue;
      const novo = usados.has(String(l.id)) ? ++maior : Number(l.id);
      usados.add(String(novo));
      plano.destino.set(l, novo); plano.como.set(l, "nova");
    }
    for (const l of tabelas[t]) tr.ids.get(t).set(String(l.id), plano.destino.get(l));
  }

  // 2ª passada: agora todas as referências têm resposta; monta e grava
  const novoMapa = [];
  for (const t of ordem) {
    const { daqui, comId, destino, como } = planos.get(t);
    const cont = { notebook: tabelas[t].length, novas: 0, juntadas: 0, atualizadas: 0, iguais: 0, sem_dono: 0 };
    resumo[t] = cont;
    if (!tabelas[t].length) continue;
    const pk = pks.get(t);
    const chavePk = (l) => (pk.length === 1 ? String(l[pk[0]]) : JSON.stringify(pk.map((c) => String(l[c]))));
    const porPk = new Map(daqui.map((l) => [chavePk(l), l]));
    const cols = Object.keys(tabelas[t][0]).filter((c) => esquema.get(t).has(c) && !COLUNAS_FORA.has(c));
    const inserir = [], atualizar = [], esperado = new Map();
    for (const l of tabelas[t]) {
      const { out, perdidas } = tr.linha(t, l, true);
      if (comId) out.id = destino.get(l);
      if (perdidas.some((c) => pk.includes(c) || (c === "ref" && t !== "trilha"))) { cont.sem_dono++; continue; }
      const linha = Object.fromEntries(cols.map((c) => [c, out[c] ?? null]));
      const k = chavePk(linha), atual = porPk.get(k), hash = hashDe(linha), origemId = chavePk(l);
      const antes = mapa.get(`${t}\n${origemId}`);
      const registro = { entidade: t, origem_id: origemId, destino_tabela: t, destino_id: k, hash_origem: hash, lote_id: lote,
        status: "migrado", migrado_em: antes ? antes.migrado_em : inicio, atualizado_em: antes ? inicio : null };
      if (esperado.has(k)) throw new ApiError(`Duas linhas do notebook cairiam no mesmo registro em ${t}. Nada foi gravado.`);
      esperado.set(k, true);
      if (!atual) { inserir.push(linha); cont.novas++; novoMapa.push(registro); continue; }
      if (antes && antes.hash_origem === hash) { cont.iguais++; continue; }     // não mudou no notebook: a edição daqui fica
      novoMapa.push(registro);
      if (t === "trilha" || SERVIDOR_VALE.has(t) || (t === "params" && PARAM_INTERNO.test(linha.chave))) { cont.iguais++; continue; }
      // 1ª vez: campo vazio no notebook não apaga o preenchido aqui. Depois: vale o que mudou no notebook, até o apagado.
      const final = antes ? linha : Object.fromEntries(cols.map((c) => [c, linha[c] === null || linha[c] === "" ? atual[c] ?? linha[c] : linha[c]]));
      if (cols.every((c) => canon(final[c]) === canon(atual[c]))) cont.iguais++;
      else { atualizar.push(final); cont[antes ? "atualizadas" : "juntadas"]++; }
    }
    const lista = cols.map(id).join(",");
    if (inserir.length) {
      const r = await ctx.query(`INSERT INTO ${id(t)} (${lista}) SELECT ${lista} FROM jsonb_populate_recordset(NULL::${id(t)}, $1::jsonb)`, [JSON.stringify(inserir)]);
      if (r.rowCount !== inserir.length) throw new ApiError(`Falha ao gravar ${t}. Nada foi gravado.`);
    }
    const resto = cols.filter((c) => !pk.includes(c));
    if (atualizar.length && resto.length) {
      const r = await ctx.query(
        `UPDATE ${id(t)} d SET ${resto.map((c) => `${id(c)}=o.${id(c)}`).join(",")}
         FROM jsonb_populate_recordset(NULL::${id(t)}, $1::jsonb) o WHERE ${pk.map((c) => `d.${id(c)}=o.${id(c)}`).join(" AND ")}`,
        [JSON.stringify(atualizar)]);
      if (r.rowCount !== atualizar.length) throw new ApiError(`Falha ao atualizar ${t}. Nada foi gravado.`);
    }
    if (inserir.length && identidades.has(t)) {
      await ctx.query(`SELECT setval(pg_get_serial_sequence($1,'id')::regclass, (SELECT MAX(id) FROM ${id(t)}), true)`, [`${SCHEMA}.${t}`]);
    }
    // apagado no notebook depois da última importação: aqui não apaga, só avisa
    const vindos = new Set(tabelas[t].map(chavePk));
    let sumiram = 0;
    for (const m of mapa.values()) if (m.entidade === t && !vindos.has(m.origem_id) && porPk.has(m.destino_id)) sumiram++;
    if (sumiram) pendencias.push({ codigo: "apagado_no_notebook", tabela: t, detalhe: `${sumiram} registro(s) de ${t} já importados não existem mais no notebook; continuam aqui.` });
  }
  for (const [onde, n] of tr.orfas) pendencias.push({ codigo: "sem_dono", tabela: onde.split(".")[0], detalhe: `${n} registro(s) em ${onde} apontavam para algo que já não existe no notebook.` });
  conferirProjetos(tabelas, planos, tr, pendencias);
  await religar(ctx, mesmos.pares, (t, l) => planos.get(t).destino.get(l), agora());
  const religados = mesmos.pares.map((p) => `${p.nome} = ${p.espelho.id_projeto} (${p.espelho.cliente}${p.espelho.venda_valor ? `, R$ ${Number(p.espelho.venda_valor).toFixed(2).replace(".", ",")}` : ""})`);

  await ctx.query(
    `INSERT INTO mapa_migracao SELECT * FROM jsonb_populate_recordset(NULL::mapa_migracao, $1::jsonb)
     ON CONFLICT (entidade, origem_id) DO UPDATE SET destino_id=EXCLUDED.destino_id, hash_origem=EXCLUDED.hash_origem,
       lote_id=EXCLUDED.lote_id, atualizado_em=EXCLUDED.atualizado_em`, [JSON.stringify(novoMapa)]);
  const soma = (k) => Object.values(resumo).reduce((a, r) => a + r[k], 0);
  const total = Object.fromEntries(["notebook", "novas", "juntadas", "atualizadas", "iguais", "sem_dono"].map((k) => [k, soma(k)]));
  const relatorio = { exportado_em: v2.exportadoEm || null, total, tabelas: resumo, nao_juntadas: naoJuntadas, pendencias, religados };
  await ctx.query("INSERT INTO migracao_lotes (lote_id, fonte, fonte_sha256, modo, iniciado_em, terminado_em, relatorio) VALUES ($1,$2,$3,'juntar',$4,$5,$6)",
    [lote, ORIGEM, hashDe(v2.tabelas), inicio, agora(), JSON.stringify(relatorio)]);
  for (const p of pendencias) {
    await ctx.query("INSERT INTO migracao_pendencias (lote_id, codigo, entidade, origem_id, detalhe, criado_em) VALUES ($1,$2,$3,$4,$5,$6)",
      [lote, p.codigo, p.tabela, p.origem_id ?? null, p.detalhe, inicio]);
  }
  await registrarTrilha(ctx, quem, ip, "juntar backup do notebook", "banco", null, null, total);
  return relatorio;
}

// O que pode contar em dobro nos relatórios e só uma pessoa sabe responder.
function conferirProjetos(tabelas, planos, tr, pendencias) {
  const aqui = planos.get("instalacao")?.daqui || [];
  const porCodigo = new Map(aqui.map((l) => [codigo(l.id_projeto), l]));
  const porCliente = new Map();
  for (const l of aqui) { const k = norm(l.cliente); if (k) porCliente.set(k, [...(porCliente.get(k) || []), l]); }
  const anotar = (codigo, t, l, detalhe) => pendencias.push({ codigo, tabela: t, origem_id: String(l.id), detalhe });
  for (const t of ["instalacao", "manutencao"]) {
    for (const l of tabelas[t] || []) {
      const nome = `${l.id_projeto || "(sem código)"} - ${l.cliente || ""}`;
      if (planos.get(t).como.get(l) !== "nova") continue;
      const mesmo = t === "manutencao" ? porCodigo.get(codigo(l.id_projeto)) : null;
      if (codigo(l.id_projeto) && mesmo) anotar("projeto_nas_duas_listas", t, l, `${nome}: é manutenção no notebook e já está aqui em Projetos instalação.`);
      else {                                       // mesmo cliente e valor quase igual: só uma pessoa sabe dizer
        const perto = (porCliente.get(norm(l.cliente)) || []).filter((x) => Number(x.venda_valor) > 0 && Number(l.venda_valor) > 0 &&
          Math.abs(x.venda_valor - l.venda_valor) <= 0.1 * l.venda_valor);
        if (perto.length) anotar("projeto_parecido", t, l, `${nome} (${l.venda_valor}): aqui há projeto do mesmo cliente com valor próximo (${perto.map((x) => `${x.id_projeto}: ${x.venda_valor}`).join(", ")}).`);
      }
    }
  }
  const parcelas = planos.get("contas_parcelas")?.daqui || [];
  for (const l of tabelas.instalacao || []) {
    if (planos.get("instalacao").como.get(l) !== "chave") continue;
    const ref = String(planos.get("instalacao").destino.get(l));
    const doNotebook = new Set((tabelas.contas_parcelas || []).filter((p) => p.origem === "instalacao" && String(p.ref) === String(l.id)).map((p) => String(p.n)));
    const sobra = parcelas.filter((p) => p.origem === "instalacao" && String(p.ref) === ref && !doNotebook.has(String(p.n)));
    if (sobra.length) anotar("parcela_a_mais", "contas_parcelas", l, `${l.id_projeto} - ${l.cliente}: ${sobra.length} parcela(s) existem só aqui; confira se a soma bate com a venda.`);
  }
}

module.exports = { descompactar, juntar, abrir, ORIGEM, CONFIRMACAO, FORA, REFS, CHAVES };
