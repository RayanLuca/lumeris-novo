"use strict";
// Pontes de fluxo + backup unificado (fase 4 da versão unificada).
//
// DESENHO
// ------
// A Aplicação 1 continua dona do comercial (cliente, oportunidade,
// projeto, venda, usuários — estado JSON em lumeris_realtime_v2) e a v2
// continua dona do financeiro/estoque/entrega (tabelas em lumeris_v2).
// A ponte espelha App 1 -> v2 de forma idempotente, sem apagar nada dos
// dois lados, com a chave de ligação estável da migração 004
// (lumeris_v2.ligacao_app1: tipo, id_app1, tabela_v2, id_v2, hash):
//   people (cliente/ambos) -> fiscal_tomadores  (cliente_id das telas v2)
//   opportunities          -> crm_oportunidades
//   projects               -> instalacao (+ projeto_detalhes, centro de
//                             custo) — é a linha que Projeto360, Custo do
//                             projeto, Instalação, Estoque (destino),
//                             Entrega técnica (vinc_tab/vinc_ref) e
//                             Contas a receber já leem
//   sales (c/ oportunidade)-> vendas (destino_tab/ref = instalacao)
//   transactions receber da venda/projeto -> contas_parcelas
//                             (origem='instalacao', ref=id do projeto v2;
//                             a soma fecha com venda_valor quando as
//                             parcelas da App 1 fecham com a venda)
//   users ativos           -> acesso_usuarios (espelho completo, sem
//                             senha utilizável; login continua App 1)
// Conflito: cada registro guarda o hash do que a App 1 mandou. Se a
// App 1 não mudou, a ponte NÃO toca a linha v2 — edição feita nas telas
// v2 (compra_kit, equipe, status_nf, baixa, forma etc., campos que a
// ponte nem mapeia) sobrevive. Se a App 1 mudou, os campos mapeados
// (comerciais) sobrescrevem; baixa já feita na v2 nunca é desfeita pela
// ponte, e baixa feita na App 1 (transaction recebido/pago) só entra se
// a parcela v2 ainda estiver em aberto. Registro que some da App 1
// mantém linha v2 + ligação (nada é apagado).
// Não espelhado (limite exato): transactions 'pagar' (custos previstos
// da venda e custos manuais do projeto) — contas a pagar/custos são da
// v2 (tabela custos); transactions 'receber' sem saleId/projectId
// ligado a projeto sincronizado; sales sem oportunidade não geram linha
// em vendas (oportunidade_id é NOT NULL lá), mas geram projeto+parcelas
// normalmente.
//
// Disparo: POST /api/v2/pontes/sincronizar (administrador), na leitura
// das telas v2 relevantes (sincronizarSeNecessario, chamado pelo
// roteador: só roda se a revisão do estado da App 1 mudou; a reflexão
// de baixas roda no máximo a cada 5 s) e após venda fechada
// (POST /api/sales/commit-flow, gancho no server/index.js).
//
// Baixa/conciliação v2 -> App 1: quando todas as parcelas do projeto
// estão baixadas na v2, a ponte avança o status financeiro do projeto
// na App 1 (projectSectorStatuses, sector='financeiro', via
// store.updateProjectSectorStatus) para 'pagamento_recebido', sem
// rebaixar 'concluido'/'encerrado' e sem tocar estágios intermediários
// manuais. As transactions da App 1 NÃO são reescritas (seria uma
// segunda verdade financeira); a leitura consolidada fica em
// GET /api/v2/pontes/projeto/:idApp1.
//
// Estoque -> custo do projeto: já existia (estoque_saidas com
// vinc_tab='instalacao'/vinc_ref + estoque-base.sincronizarProjetos
// mantém instalacao.material; Projeto360 soma as saídas por destino
// 'instalacao:<id>'). A ponte só garante a linha instalacao do projeto
// da App 1 para ele aparecer no seletor de destino. Entrega técnica
// idem: entregas_tecnicas vinc_tab='instalacao'/vinc_ref=id v2, e a
// ligação resolve o projeto da App 1 (pontes/projeto/:idApp1).
//
// BACKUP UNIFICADO
// ----------------
// Exportar: o botão atual da App 1 é 100% no navegador (legacy
// exportBackup baixa o `state`, sem chamar o servidor) e o importar
// passa por normalizeState (lista branca que DESCARTA chave extra).
// Por isso o servidor estende as rotas existentes de forma
// retrocompatível e a religação do botão é linha documentada em
// PONTES.md (integração final, frontend é outra frente):
//   POST /api/admin/backups        -> {ok, backup, dados} onde dados é
//      o estado da App 1 (sem segredos, oportunidades agregadas) +
//      chave extra `lumerisV2:{versao,schema,exportadoEm,tabelas,
//      contagens}` com TODAS as tabelas de lumeris_v2 exceto
//      schema_migrations e sessoes (tokens não são dado). Quem importa
//      esse arquivo na App 1 antiga continua conseguindo: a chave extra
//      é ignorada pelo normalizeState da tela (lista branca). Verificado
//      em prepareImportedPhysicalState: sem a remoção que a rota nova
//      faz, lumerisV2 viraria um campo de estado a mais na App 1 antiga
//      via API direta — não quebra, mas incha o estado; por isso a rota
//      nova remove a chave antes de chamar importFullBackup.
//   POST /api/admin/import-backup  -> aceita backup antigo (sem
//      lumerisV2: restaura só a App 1, como hoje) e unificado (restaura
//      App 1 + tabelas v2 em transação, só tabelas conhecidas do
//      schema atual, desconhecidas ignoradas e relatadas; sem FKs na
//      v2, a ordem não importa; trilha tem gatilho imutável e é
//      restaurada com DISABLE TRIGGER quando o usuário do banco é dono
//      da tabela, senão a trilha atual é mantida e isso é relatado).
//   POST /api/v2/backup/exportar   -> arquivo JSON só da parte v2.
//   POST /api/v2/backup/importar   -> {lumerisV2, confirmacao:
//      'restaurar-backup-v2'} (administrador).
// Segredos: banco_cred/fiscal_certificados vão cifrados com
// LUMERIS_CHAVE como estão no banco (nunca em claro); sem a MESMA
// LUMERIS_CHAVE no destino eles não abrem — a chave precisa acompanhar
// o backup por fora do arquivo. acesso_usuarios no backup é o espelho
// (senha_hash 'app1-sem-senha'). Limite: express.json de 35 MB nas
// rotas atuais vale para exportar/importar.
const crypto = require("crypto");
const { query, one, all, transacao, SCHEMA } = require("./core/database");
const { ApiError } = require("./core/auth-util");
const { truthy, ou, s, str, num, parseDate, hojeIso, normEmpresa, asMap } = require("./api/_util");
const { round2 } = require("./api/financeiro");
const { paramsGet } = require("./api/cadastros");
const indicadores = require("./api/indicadores");
const { registrarTrilha } = require("./api/estoque-base");
const { usuarioDe } = require("./permissoes");
const store = require("../core/state-store");
const { DONO_FINANCEIRO } = require("./mesmo-projeto");
const { db: dbApp1 } = require("../core/database");

const ok = (valor) => ({ tratado: true, valor });
const nao = () => ({ tratado: false });

function agoraTxt() {
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
const agoraIso = () => agoraTxt().replace(" ", "T");
const texto = (v) => { const t = s(v).trim(); return t === "" ? null : t; };
const dataOuNula = (v) => parseDate(v);
const digitos = (v) => String(v || "").replace(/\D/g, "");
const empresaDe = (businessUnit) =>
  String(businessUnit || "").toLowerCase().includes("iluminar") ? "ILUMINAR" : "LUMERIS";

function canonico(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return `[${v.map(canonico).join(",")}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonico(v[k])}`).join(",")}}`;
}
const hashDe = (v) => crypto.createHash("sha256").update(canonico(v)).digest("hex");

// ------------------------------------------------------------------ ligação
async function ligacoes(ctx) {
  const mapa = new Map();
  for (const r of await ctx.all("SELECT tipo, id_app1, tabela_v2, id_v2, hash FROM ligacao_app1")) {
    mapa.set(`${r.tipo}:${r.id_app1}`, r);
  }
  return mapa;
}
async function gravarLigacao(ctx, tipo, idApp1, tabelaV2, idV2, hash) {
  await ctx.query(
    `INSERT INTO ligacao_app1 (tipo, id_app1, tabela_v2, id_v2, hash, criado_em, atualizado_em)
     VALUES ($1,$2,$3,$4,$5,$6,$6)
     ON CONFLICT (tipo, id_app1) DO UPDATE SET tabela_v2=EXCLUDED.tabela_v2,
       id_v2=EXCLUDED.id_v2, hash=EXCLUDED.hash, atualizado_em=EXCLUDED.atualizado_em`,
    [tipo, String(idApp1), tabelaV2, idV2, hash, agoraTxt()]);
}

// Upsert genérico de linha mapeada: insere se não há ligação (ou se a
// linha sumiu), atualiza só os campos mapeados se o hash mudou.
async function espelharLinha(ctx, lig, tipo, idApp1, tabela, campos, contagem) {
  // criado_em/atualizado_em fora do hash: são carimbo, não conteúdo —
  // sem isso toda sincronização "atualizaria" tudo de novo.
  const { criado_em, atualizado_em, ...conteudo } = campos;
  const hash = hashDe(conteudo);
  const atual = lig.get(`${tipo}:${idApp1}`);
  if (atual && atual.hash === hash) { contagem.inalterados++; return atual.id_v2; }
  // 30/12/2026: a conversão da etapa fica fora do hash; dentro dele, todo cliente antigo seria regravado por cima do CRM
  if (tabela === "crm_oportunidades" && ["CONTATO", "VISITA"].includes(campos.etapa)) campos = { ...campos, etapa: "LEAD" };
  const cols = Object.keys(campos);
  let idV2 = atual ? atual.id_v2 : null;
  if (idV2 !== null) {
    const existe = await ctx.one(`SELECT id FROM ${tabela} WHERE id=$1`, [idV2]);
    if (!existe) idV2 = null; // linha apagada na v2: recria e religa
  }
  if (idV2 === null) {
    const r = await ctx.one(
      `INSERT INTO ${tabela} (${cols.join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")}) RETURNING id`,
      cols.map((c) => campos[c]));
    idV2 = r.id;
    contagem.criados++;
  } else {
    await ctx.query(
      `UPDATE ${tabela} SET ${cols.map((c, i) => `${c}=$${i + 1}`).join(",")} WHERE id=$${cols.length + 1}`,
      [...cols.map((c) => campos[c]), idV2]);
    contagem.atualizados++;
  }
  await gravarLigacao(ctx, tipo, idApp1, tabela, idV2, hash);
  lig.set(`${tipo}:${idApp1}`, { tipo, id_app1: String(idApp1), tabela_v2: tabela, id_v2: idV2, hash });
  return idV2;
}
const novaContagem = () => ({ criados: 0, atualizados: 0, inalterados: 0, ignorados: 0, ajustados: 0 });

// Item a item com savepoint: um registro problemático (ex.: número de
// oportunidade duplicado) é pulado/relatado sem abortar a sincronização
// inteira — antes, uma colisão derrubava a transação toda e as telas
// seguiam com dado velho (27 erros/hora em produção, 17/12/2026).
// Item inalterado (hash igual) nao abre savepoint: eram 2 queries por item
// mesmo sem mudanca, milhares numa sincronizacao com 20 usuarios escrevendo.
async function espelharSeguro(ctx, lig, tipo, idApp1, tabela, campos, contagem, avisos, rotulo) {
  const { criado_em, atualizado_em, ...conteudo } = campos;
  const atual = lig.get(`${tipo}:${idApp1}`);
  if (atual && atual.hash === hashDe(conteudo)) { contagem.inalterados++; return atual.id_v2; }
  return itemSeguro(ctx, contagem, avisos, rotulo, () =>
    espelharLinha(ctx, lig, tipo, idApp1, tabela, campos, contagem));
}
let savepointSeq = 0;
async function itemSeguro(ctx, contagem, avisos, rotulo, fn) {
  const sp = `ponte_item_${++savepointSeq}`;
  await ctx.query(`SAVEPOINT ${sp}`);
  try {
    const r = await fn();
    await ctx.query(`RELEASE SAVEPOINT ${sp}`);
    return r;
  } catch (e) {
    try { await ctx.query(`ROLLBACK TO SAVEPOINT ${sp}`); await ctx.query(`RELEASE SAVEPOINT ${sp}`); } catch { /* conexão caiu */ }
    contagem.ignorados++;
    avisos.push(`${rotulo}: pulado (${e.message})`);
    console.error(`Ponte v2: item pulado — ${rotulo}:`, e.message);
    return null;
  }
}

// ------------------------------------------------------------------ estado App 1
const CAMPOS_APP1 = ["people", "projects", "sales", "transactions", "users", "projectSectorStatuses"];
async function estadoApp1() {
  // administrador: oportunidades agregadas de todos os buckets privados;
  // sem segredos (users sem salt/passwordHash).
  return store.getStateForActor([...CAMPOS_APP1, "opportunities"], "", false, dbApp1(), "administrador");
}

const ETAPA_V2 = {
  prospeccao: "LEAD", triagem: "LEAD", contato: "CONTATO", diagnostico: "VISITA",
  qualificacao: "VISITA", proposta: "PROPOSTA", negociacao: "NEGOCIACAO",
  negociacao_futura: "NEGOCIACAO_FUTURA", ganho: "GANHO", perdido: "PERDIDO",
};
const STATUS_PROJETO_V2 = {
  ativo: "EM ANDAMENTO", em_andamento: "EM ANDAMENTO", novo: "A INICIAR",
  a_iniciar: "A INICIAR", pendente: "A INICIAR", executado: "EXECUTADO",
  concluido: "FINALIZADO", finalizado: "FINALIZADO", encerrado: "FINALIZADO",
};

// Espelho completo de usuários (1d): todos os ativos da App 1 em
// acesso_usuarios, para listas de vendedores/responsáveis. Inativo
// explícito vira bloqueado=1 (não apaga). Conflito de username com
// outro id é relatado e pulado, sem derrubar a sincronização.
async function espelharUsuarios(ctx, users, lig, contagem, avisos) {
  const existentes = new Map();
  for (const r of await ctx.all("SELECT id, usuario FROM acesso_usuarios")) existentes.set(r.usuario, r.id);
  for (const u of users) {
    if (!u || !u.id || !texto(u.username)) { contagem.ignorados++; continue; }
    const usuario = usuarioDe({ sub: u.id, username: u.username, name: u.name, role: u.role, sectors: u.sectors, views: u.views });
    const dono = existentes.get(usuario.usuario);
    if (dono !== undefined && dono !== usuario.id) {
      contagem.ignorados++;
      avisos.push(`usuário ${usuario.usuario} já existe na v2 com outro id; espelho pulado`);
      continue;
    }
    const ativo = u.active !== false;
    const campos = {
      usuario: usuario.usuario, nome: usuario.nome || usuario.usuario, tipo: usuario.tipo,
      abas: JSON.stringify(usuario.abas), funcoes: JSON.stringify(usuario.funcoes),
      bloqueado: ativo ? 0 : 1,
    };
    const hash = hashDe(campos);
    const atual = lig.get(`usuario:${u.id}`);
    if (atual && atual.hash === hash && atual.id_v2 === usuario.id) { contagem.inalterados++; continue; }
    const agora = agoraIso();
    await itemSeguro(ctx, contagem, avisos, `usuário ${usuario.usuario}`, async () => {
    await ctx.query(
      `INSERT INTO acesso_usuarios (id, usuario, nome, func_id, tipo, abas, senha_hash, trocar_senha,
         erros, bloqueado, criado, atualizado, abas_ver, funcoes, gestor, areas, equipe_mais, equipe_menos)
       VALUES ($1,$2,$3,NULL,$4,$5,'app1-sem-senha',0,0,$6,$7,$7,'[]',$8,0,'[]','[]','[]')
       ON CONFLICT (id) DO UPDATE SET usuario=EXCLUDED.usuario, nome=EXCLUDED.nome, tipo=EXCLUDED.tipo,
         abas=EXCLUDED.abas, funcoes=EXCLUDED.funcoes, bloqueado=EXCLUDED.bloqueado,
         atualizado=EXCLUDED.atualizado`,
      [usuario.id, campos.usuario, campos.nome, campos.tipo, campos.abas, campos.bloqueado, agora, campos.funcoes]);
    existentes.set(usuario.usuario, usuario.id);
    await gravarLigacao(ctx, "usuario", u.id, "acesso_usuarios", usuario.id, hash);
    lig.set(`usuario:${u.id}`, { tipo: "usuario", id_app1: String(u.id), tabela_v2: "acesso_usuarios", id_v2: usuario.id, hash });
    if (atual) contagem.atualizados++; else contagem.criados++;
    });
  }
}

// Sincronização completa App 1 -> v2 (uma transação na v2).
async function sincronizar(opcoes = {}) {
  const estado = opcoes.estado || (await estadoApp1());
  const people = Array.isArray(estado.people) ? estado.people : [];
  const projects = Array.isArray(estado.projects) ? estado.projects : [];
  const sales = Array.isArray(estado.sales) ? estado.sales : [];
  const transactions = Array.isArray(estado.transactions) ? estado.transactions : [];
  const opportunities = Array.isArray(estado.opportunities) ? estado.opportunities : [];
  const users = Array.isArray(estado.users) ? estado.users : [];
  const relatorio = {
    motivo: opcoes.motivo || "manual",
    clientes: novaContagem(), oportunidades: novaContagem(), projetos: novaContagem(),
    vendas: novaContagem(), parcelas: novaContagem(), usuarios: novaContagem(),
    avisos: [],
  };
  const pessoaPorId = new Map(people.filter((p) => p && p.id).map((p) => [String(p.id), p]));
  const vendaPorId = new Map(sales.filter((v) => v && v.id).map((v) => [String(v.id), v]));
  const projetoPorId = new Map(projects.filter((p) => p && p.id).map((p) => [String(p.id), p]));
  const oportunidadePorId = new Map(opportunities.filter((o) => o && o.id).map((o) => [String(o.id), o]));

  await transacao(async (ctx) => {
    // Uma instancia sincroniza por vez; as outras seguem com a leitura
    // (a que esta sincronizando atualiza o mesmo banco para todas).
    const trava = await ctx.one("SELECT pg_try_advisory_xact_lock($1) AS ok", [727275]);
    if (!trava || !trava.ok) { relatorio.avisos.push("sincronizacao ja em andamento em outra instancia"); return; }
    const lig = await ligacoes(ctx);

    // clientes
    const clienteV2 = new Map(); // idApp1 -> id fiscal_tomadores
    for (const p of people) {
      if (!p || !p.id || !texto(p.name)) { relatorio.clientes.ignorados++; continue; }
      if (!(p.type === "cliente" || p.type === "ambos")) { relatorio.clientes.ignorados++; continue; }
      const dados = { origem: "app1", id_app1: String(p.id) };
      if (texto(p.phone || p.telefone || p.whatsapp || p.contact)) dados.telefone = texto(p.phone || p.telefone || p.whatsapp || p.contact);
      if (texto(p.email)) dados.email = texto(p.email);
      if (texto(p.city || p.cidade)) dados.cidade = texto(p.city || p.cidade);
      if (texto(p.address || p.endereco)) dados.endereco = texto(p.address || p.endereco);
      if (texto(p.clientCode)) dados.codigo_cliente = texto(p.clientCode);
      const doc = digitos(p.document || p.cpfCnpj || p.cpf_cnpj);
      // Sem ligação ainda: reaproveita tomador existente com o mesmo
      // documento (cadastro feito na v2) em vez de duplicar cliente.
      if (!lig.has(`cliente:${p.id}`) && doc) {
        const ex = await ctx.one("SELECT id FROM fiscal_tomadores WHERE cpf_cnpj=$1 ORDER BY id LIMIT 1", [doc]);
        if (ex) lig.set(`cliente:${p.id}`, { tipo: "cliente", id_app1: String(p.id), tabela_v2: "fiscal_tomadores", id_v2: ex.id, hash: null });
      }
      const idV2 = await espelharSeguro(ctx, lig, "cliente", p.id, "fiscal_tomadores", {
          nome: texto(p.name), cpf_cnpj: doc === "" ? null : doc,
          dados: JSON.stringify(dados), atualizado_em: agoraIso(),
        }, relatorio.clientes, relatorio.avisos, `cliente ${p.id}`);
      if (idV2 !== null) clienteV2.set(String(p.id), idV2);
    }

    // oportunidades (antes de vendas/projetos: venda_id entra depois)
    const oportunidadeV2 = new Map();
    // Número é único na v2 (crm_oport_numero) mas o CRM da App 1 tem
    // códigos duplicados reais. Deduplicação determinística: o primeiro
    // mantém o número, os seguintes ganham sufixo " (2)", " (3)"... na
    // ordem do estado; o ajuste é relatado, nada é apagado nem pulado.
    const numeroDono = new Map(); // numero -> id_v2 dono
    for (const r of await ctx.all("SELECT id, numero FROM crm_oportunidades WHERE numero IS NOT NULL")) {
      numeroDono.set(r.numero, r.id);
    }
    const numeroLivre = (numero, idApp1) => {
      if (!numero) return numero;
      const meuId = lig.get(`oportunidade:${idApp1}`)?.id_v2 ?? null;
      let candidato = numero, n = 1;
      while (numeroDono.has(candidato) && numeroDono.get(candidato) !== meuId) {
        n++;
        candidato = `${numero} (${n})`;
      }
      return candidato;
    };
    for (const o of opportunities) {
      if (!o || !o.id) { relatorio.oportunidades.ignorados++; continue; }
      const pessoa = pessoaPorId.get(String(o.personId || ""));
      const clienteNome = texto(o.clientName || o.customerName || pessoa?.name || o.company || o.title) || "Cliente";
      const proposta = asMap(o.proposal);
      const modulos = num(proposta.moduleQuantity || o.moduleQuantity) || null;
      const wp = num(proposta.modulePowerWp || proposta.modulePower || o.modulePowerWp);
      const kwp = num(proposta.powerKwp || proposta.systemPowerKwp || o.powerKwp) ||
        (modulos && wp ? round2((modulos * wp) / 1000) : null);
      const etapaBruta = String(o.stageId || o.stage || "").trim().toLowerCase();
      const numeroOriginal = texto(o.number);
      const numero = numeroLivre(numeroOriginal, o.id);
      if (numero !== numeroOriginal) {
        relatorio.oportunidades.ajustados++;
        relatorio.avisos.push(`oportunidade ${o.id}: número duplicado "${numeroOriginal}" espelhado como "${numero}"`);
      }
      const idV2 = await espelharSeguro(ctx, lig, "oportunidade", o.id, "crm_oportunidades", {
        titulo: texto(o.title || o.company || clienteNome),
        cliente_nome: clienteNome,
        cliente_id: clienteV2.get(String(o.personId || "")) ?? null,
        cpf_cnpj: digitos(pessoa?.document) || null,
        telefone: texto(o.phone || pessoa?.phone || pessoa?.contact),
        email: texto(o.email || pessoa?.email),
        cidade: texto(o.city || pessoa?.city),
        origem: "App 1 (CRM)", tipo: "instalacao",
        empresa: empresaDe(o.businessUnit),
        etapa: ETAPA_V2[etapaBruta] || "LEAD",
        valor_estimado: num(o.value) || null,
        modulos, potencia_kwp: kwp || null,
        vendedor: texto(o.owner),
        motivo_perda: etapaBruta === "perdido" ? texto(o.lostReason || o.motivoPerda) : null,
        obs: texto(o.notes),
        numero,
        criado_por: "ponte-app1",
        criado_em: texto(o.createdAt) || agoraIso(),
        atualizado_em: texto(o.updatedAt) || agoraIso(),
        etapa_desde: texto(o.lastMovedAt || o.stageChangedAt),
        }, relatorio.oportunidades, relatorio.avisos, `oportunidade ${o.id}`);
      if (idV2 !== null) {
        oportunidadeV2.set(String(o.id), idV2);
        if (numero) numeroDono.set(numero, idV2);
      }
    }

    // projetos -> instalacao
    const projetoV2 = new Map();
    // projeto cujo dono é o registro vindo do Financeiro (juntar.js): não espelha de novo, nem as parcelas
    const doFinanceiro = new Map(); // idApp1 -> { tab, id }
    const existentes = { instalacao: new Set(), manutencao: new Set() };
    for (const tab of Object.keys(existentes)) for (const r of await ctx.all(`SELECT id FROM ${tab}`)) existentes[tab].add(String(r.id));
    for (const pr of projects) {
      if (!pr || !pr.id) { relatorio.projetos.ignorados++; continue; }
      const dono = lig.get(`projeto:${pr.id}`);
      if (dono && dono.hash === DONO_FINANCEIRO) {
        if (existentes[dono.tabela_v2]?.has(String(dono.id_v2))) {
          doFinanceiro.set(String(pr.id), { tab: dono.tabela_v2, id: dono.id_v2 });
          relatorio.projetos.inalterados++;
          continue;
        }
        lig.delete(`projeto:${pr.id}`); // registro apagado: volta a espelhar
      }
      const pessoa = pessoaPorId.get(String(pr.customerId || pr.personId || pr.clientId || ""));
      const venda = vendaPorId.get(String(pr.saleId || ""));
      const oportunidade = oportunidadePorId.get(String(pr.opportunityId || venda?.opportunityId || ""));
      const clienteNome = texto(pessoa?.name || pr.customerName || pr.clientName || pr.name) || "Cliente";
      const codigo = texto(pr.code) ||
        `APP1-${crypto.createHash("sha1").update(String(pr.id)).digest("hex").slice(0, 6).toUpperCase()}`;
      const valor = num(pr.contractValue) || num(venda?.total) || num(oportunidade?.value) || null;
      const idV2 = await itemSeguro(ctx, relatorio.projetos, relatorio.avisos, `projeto ${pr.id}`, async () => {
        const id = await espelharLinha(ctx, lig, "projeto", pr.id, "instalacao", {
        id_projeto: codigo,
        cliente: clienteNome,
        cliente_id: clienteV2.get(String(pr.customerId || pr.personId || pr.clientId || venda?.personId || "")) ?? null,
        inicio: dataOuNula(pr.startDate || venda?.saleDate),
        venda_valor: valor,
        status_projeto: STATUS_PROJETO_V2[String(pr.status || "").trim().toLowerCase()] || "EM ANDAMENTO",
        empresa: empresaDe(pr.businessUnit || venda?.businessUnit || oportunidade?.businessUnit),
        vendedor: texto(oportunidade?.owner || venda?.seller || venda?.vendedor),
        modulos: num(asMap(oportunidade?.proposal).moduleQuantity) || null,
        observacao: texto(pr.notes),
        }, relatorio.projetos);
        // ficha da obra (projeto_detalhes) e centro de custo, como o
        // caminho da venda do CRM v2 faz (Centros.sincronizarLinha).
        await ctx.query(
          "INSERT INTO projeto_detalhes (vinc_ref, obs, atualizado_por, atualizado_em) VALUES ($1,$2,'ponte-app1',$3) ON CONFLICT (vinc_ref) DO NOTHING",
          [id, `Projeto da Aplicação 1 (id ${pr.id})`, agoraTxt()]);
        await ctx.query(
          "INSERT INTO centros_custo (nome, origem, criado_em) VALUES ($1,'Instalação',$2) ON CONFLICT DO NOTHING",
          [`${codigo} - ${clienteNome}`, agoraTxt()]);
        return id;
      });
      if (idV2 !== null) projetoV2.set(String(pr.id), idV2);
    }

    // vendas -> vendas (só com oportunidade: oportunidade_id NOT NULL)
    const vendaV2 = new Map();
    for (const v of sales) {
      if (!v || !v.id) { relatorio.vendas.ignorados++; continue; }
      const oportV2 = oportunidadeV2.get(String(v.opportunityId || ""));
      if (!oportV2) { relatorio.vendas.ignorados++; continue; }
      const pessoa = pessoaPorId.get(String(v.personId || ""));
      const espelhado = projetoV2.get(String(v.projectId || ""));
      const destino = doFinanceiro.get(String(v.projectId || "")) || (espelhado ? { tab: "instalacao", id: espelhado } : null);
      const idV2 = await itemSeguro(ctx, relatorio.vendas, relatorio.avisos, `venda ${v.id}`, async () => {
        const id = await espelharLinha(ctx, lig, "venda", v.id, "vendas", {
        oportunidade_id: oportV2,
        data: dataOuNula(v.saleDate) || hojeIso(),
        tipo: "instalacao",
        empresa: empresaDe(v.businessUnit),
        cliente_id: clienteV2.get(String(v.personId || "")) ?? null,
        cliente_nome: texto(pessoa?.name),
        valor: num(v.total),
        vendedor: texto(v.seller || v.vendedor || oportunidadePorId.get(String(v.opportunityId || ""))?.owner),
        destino_tab: destino ? destino.tab : null,
        destino_ref: destino ? destino.id : null,
        status: "REGISTRADA",
        obs: texto(v.description || v.notes),
        criado_por: "ponte-app1",
        criado_em: texto(v.createdAt) || agoraIso(),
        id_projeto: destino
          ? (await ctx.one(`SELECT id_projeto FROM ${destino.tab === "manutencao" ? "manutencao" : "instalacao"} WHERE id=$1`, [destino.id]))?.id_projeto ?? null
          : null,
        }, relatorio.vendas);
        // liga a oportunidade espelhada à venda (campo da v2, fora do hash)
        await ctx.query("UPDATE crm_oportunidades SET venda_id=$1 WHERE id=$2 AND (venda_id IS NULL OR venda_id<>$1)",
          [id, oportV2]);
        return id;
      });
      if (idV2 !== null) vendaV2.set(String(v.id), idV2);
    }

    // parcelas a receber -> contas_parcelas
    const maxN = new Map(); // ref projeto v2 -> maior n usado
    for (const r of await ctx.all(
      "SELECT ref, COALESCE(MAX(n),0) AS mx FROM contas_parcelas WHERE origem='instalacao' GROUP BY ref")) {
      maxN.set(String(r.ref), Math.trunc(num(r.mx)));
    }
    const receber = transactions
      .filter((t) => t && t.id && t.type === "receber" && String(t.status || "aberto") !== "cancelada")
      .sort((a, b) => String(a.dueDate || "").localeCompare(String(b.dueDate || "")) ||
        String(a.id).localeCompare(String(b.id)));
    for (const t of receber) {
     await itemSeguro(ctx, relatorio.parcelas, relatorio.avisos, `parcela ${t.id}`, async () => {
      const venda = vendaPorId.get(String(t.saleId || ""));
      const projApp1 = String(t.projectId || venda?.projectId || "");
      const projV2 = projetoV2.get(projApp1);
      if (!projV2 || !(num(t.amount) > 0) || !dataOuNula(t.dueDate)) { relatorio.parcelas.ignorados++; return; }
      const pagaApp1 = ["recebido", "recebida", "pago", "paga", "conciliada"].includes(String(t.status || "").toLowerCase());
      const campos = {
        data_prevista: dataOuNula(t.dueDate),
        valor: round2(num(t.amount)),
        forma: texto(t.paymentMethod || t.forma),
        tipo: String(t.installmentNumber || "").toLowerCase() === "entrada" ? "entrada" : "parcela",
        obs: texto(t.description),
      };
      const hash = hashDe({ ...campos, ref: projV2 });
      const atual = lig.get(`parcela:${t.id}`);
      let n = atual ? atual.id_v2 : null;
      let linha = n !== null
        ? await ctx.one("SELECT * FROM contas_parcelas WHERE origem='instalacao' AND ref=$1 AND n=$2", [String(projV2), n])
        : null;
      if (atual && atual.hash === hash && linha) { relatorio.parcelas.inalterados++; return; }
      if (!linha) {
        n = (maxN.get(String(projV2)) || 0) + 1;
        maxN.set(String(projV2), n);
        await ctx.query(
          `INSERT INTO contas_parcelas (origem, ref, n, data_prevista, valor, forma, tipo, obs, baixa_data, baixa_valor)
           VALUES ('instalacao',$1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [String(projV2), n, campos.data_prevista, campos.valor, campos.forma, campos.tipo, campos.obs,
           pagaApp1 ? (dataOuNula(t.paidDate) || campos.data_prevista) : null,
           pagaApp1 ? campos.valor : null]);
        relatorio.parcelas.criados++;
      } else {
        // Baixa da v2 é dona: nunca desfaz nem sobrescreve. Baixa da
        // App 1 só entra se a parcela v2 estiver em aberto.
        const baixaData = linha.baixa_data || (pagaApp1 ? (dataOuNula(t.paidDate) || campos.data_prevista) : null);
        const baixaValor = linha.baixa_data ? linha.baixa_valor : (pagaApp1 ? campos.valor : null);
        await ctx.query(
          `UPDATE contas_parcelas SET data_prevista=$1, valor=$2, forma=COALESCE($3, forma),
             tipo=$4, obs=$5, baixa_data=$6, baixa_valor=$7
           WHERE origem='instalacao' AND ref=$8 AND n=$9`,
          [campos.data_prevista, campos.valor, campos.forma, campos.tipo, campos.obs,
           baixaData, baixaValor, String(projV2), n]);
        relatorio.parcelas.atualizados++;
      }
      await gravarLigacao(ctx, "parcela", t.id, "contas_parcelas", n, hash);
      lig.set(`parcela:${t.id}`, { tipo: "parcela", id_app1: String(t.id), tabela_v2: "contas_parcelas", id_v2: n, hash });
     });
    }

    await espelharUsuarios(ctx, users, lig, relatorio.usuarios, relatorio.avisos);
  });

  relatorio.baixasRefletidas = await refletirBaixas(estado);
  const m = await store.meta().catch(() => null);
  if (m) {
    ultimaRevisao = m.revision;
    ultimaSincronizacao = Date.now();
    relatorio.revisaoApp1 = m.revision;
  }
  return relatorio;
}

// Baixa/conciliação v2 -> status financeiro do projeto na App 1.
// Só avança para 'pagamento_recebido' quando tudo está baixado; nunca
// rebaixa nem mexe em estágio intermediário manual/concluído.
async function refletirBaixas(estadoOpcional) {
  let refletidas = 0;
  try {
    const projetos = await all(
      `SELECT l.id_app1, l.id_v2,
              COUNT(p.n) AS parcelas,
              SUM(CASE WHEN p.baixa_data IS NOT NULL THEN 1 ELSE 0 END) AS baixadas,
              COALESCE(SUM(p.valor),0) AS total,
              COALESCE(SUM(CASE WHEN p.baixa_data IS NOT NULL
                                THEN COALESCE(p.baixa_valor, p.valor) ELSE 0 END),0) AS recebido
       FROM ligacao_app1 l
       JOIN contas_parcelas p ON p.origem=l.tabela_v2 AND p.ref = l.id_v2::text
       WHERE l.tipo='projeto'
       GROUP BY l.id_app1, l.id_v2`);
    const quitados = projetos.filter((r) =>
      num(r.parcelas) > 0 && num(r.baixadas) === num(r.parcelas) && num(r.recebido) >= num(r.total) - 0.005);
    if (!quitados.length) return 0;
    const estado = estadoOpcional ||
      await store.getStateForActor(["projectSectorStatuses"], "", false, dbApp1(), "administrador");
    const status = Array.isArray(estado.projectSectorStatuses) ? estado.projectSectorStatuses : [];
    for (const q of quitados) {
      const atual = status.find((x) => String(x?.projectId || "") === String(q.id_app1) &&
        String(x?.sector || "").toLowerCase() === "financeiro");
      const etapa = String(atual?.stage || "").toLowerCase();
      if (["pagamento_recebido", "concluido", "encerrado"].includes(etapa)) continue;
      await store.updateProjectSectorStatus(
        { projectId: String(q.id_app1), sector: "financeiro", stage: "pagamento_recebido",
          description: `Ponte v2: ${q.baixadas}/${q.parcelas} parcelas baixadas em Contas a receber (R$ ${round2(num(q.recebido))}).` },
        { actorId: "ponte-v2", actorName: "Ponte v2", actorUsername: "ponte-v2", actorRole: "administrador", view: "pontes" });
      refletidas++;
    }
  } catch (e) {
    console.error("Ponte v2: refletir baixas falhou (segue):", e.message);
  }
  return refletidas;
}

// Disparo na leitura: sincroniza só se a revisão da App 1 mudou desde
// a última vez; sem mudança, no máximo a cada 5 s reflete baixas.
// Erro nunca derruba a leitura que disparou.
let ultimaRevisao = null;
let ultimaSincronizacao = 0;
let sincronizando = null;
async function sincronizarSeNecessario(motivo) {
  try {
    const m = await store.meta();
    if (ultimaRevisao === m.revision) {
      if (Date.now() - ultimaSincronizacao < 5000) return null;
      ultimaSincronizacao = Date.now();
      await refletirBaixas();
      return null;
    }
    if (!sincronizando) {
      sincronizando = sincronizar({ motivo: motivo || "leitura" })
        .catch((e) => { console.error("Ponte v2: sincronização falhou (segue):", e.message); return null; })
        .finally(() => { sincronizando = null; });
    }
    return await sincronizando;
  } catch (e) {
    console.error("Ponte v2: checagem de revisão falhou (segue):", e.message);
    return null;
  }
}

// ------------------------------------------------------------------ leitura consolidada
async function projetoConsolidado(idApp1) {
  const lig = await one(
    "SELECT * FROM ligacao_app1 WHERE tipo='projeto' AND id_app1=$1", [String(idApp1)]);
  const estado = await store.getStateForActor(
    ["projects", "people", "sales", "transactions", "projectSectorStatuses"],
    "", false, dbApp1(), "administrador");
  const projeto = (estado.projects || []).find((p) => String(p?.id || "") === String(idApp1)) || null;
  if (!projeto && !lig) throw new ApiError("Projeto não encontrado na Aplicação 1 nem na ponte.", 404);
  const out = { projeto_app1: projeto, ligacao: lig, instalacao: null, parcelas: [], entrega: null, estoque: null };
  if (lig) {
    const tab = lig.tabela_v2 === "manutencao" ? "manutencao" : "instalacao";
    out.instalacao = await one(`SELECT * FROM ${tab} WHERE id=$1`, [lig.id_v2]);
    out.parcelas = await all(
      "SELECT * FROM contas_parcelas WHERE origem=$2 AND ref=$1 ORDER BY n", [String(lig.id_v2), tab]);
    out.entrega = await one(
      "SELECT id, gerado_em, atualizado_em FROM entregas_tecnicas WHERE vinc_tab=$2 AND vinc_ref=$1",
      [lig.id_v2, tab]);
    const est = await one(
      `SELECT COUNT(*) AS saidas, COALESCE(SUM(valor),0) AS valor FROM estoque_saidas
       WHERE vinc_tab=$2 AND vinc_ref=$1`, [lig.id_v2, tab]);
    out.estoque = { saidas: num(est?.saidas), valor: round2(num(est?.valor)) };
  }
  const total = out.parcelas.reduce((a, p) => a + num(p.valor), 0);
  const recebido = out.parcelas.filter((p) => p.baixa_data)
    .reduce((a, p) => a + num(p.baixa_valor ?? p.valor), 0);
  out.financeiro = {
    venda_valor: out.instalacao ? num(out.instalacao.venda_valor) : null,
    parcelas_total: round2(total), recebido: round2(recebido),
    a_receber: round2(total - recebido),
    parcelas: out.parcelas.length,
    baixadas: out.parcelas.filter((p) => p.baixa_data).length,
  };
  out.status_financeiro_app1 = (estado.projectSectorStatuses || []).find((x) =>
    String(x?.projectId || "") === String(idApp1) && String(x?.sector || "").toLowerCase() === "financeiro") || null;
  return out;
}

async function statusPontes() {
  const contagens = await all(
    "SELECT tipo, COUNT(*) AS n FROM ligacao_app1 GROUP BY tipo ORDER BY tipo");
  const m = await store.meta().catch(() => null);
  return {
    ligacoes: Object.fromEntries(contagens.map((r) => [r.tipo, num(r.n)])),
    revisao_app1: m ? m.revision : null,
    ultima_revisao_sincronizada: ultimaRevisao,
  };
}

// ------------------------------------------------------------------ backup unificado
const BACKUP_VERSAO = 1;
const TABELAS_FORA_DO_BACKUP = new Set(["schema_migrations", "sessoes"]);

async function tabelasConhecidas(ctx) {
  const rows = await (ctx || { all }).all(
    "SELECT table_name FROM information_schema.tables WHERE table_schema=$1 AND table_type='BASE TABLE' ORDER BY table_name",
    [SCHEMA]);
  return rows.map((r) => r.table_name);
}

async function exportarBackupV2() {
  const tabelas = {};
  const contagens = {};
  for (const nome of await tabelasConhecidas()) {
    if (TABELAS_FORA_DO_BACKUP.has(nome)) continue;
    const rows = await all(`SELECT to_jsonb(t) AS linha FROM ${nome} t`);
    tabelas[nome] = rows.map((r) => r.linha);
    contagens[nome] = rows.length;
  }
  return {
    versao: BACKUP_VERSAO, schema: SCHEMA, exportadoEm: new Date().toISOString(),
    tabelas, contagens,
    observacao: "banco_cred/fiscal_certificados vão cifrados com LUMERIS_CHAVE; " +
      "a mesma chave precisa estar no destino para abrir os segredos. " +
      "schema_migrations e sessoes não entram no backup.",
  };
}

// Validação de formato ANTES de restaurar qualquer lado (a rota de
// importação da App 1 chama isto antes do importFullBackup).
function validarBackupV2(lumerisV2) {
  if (!lumerisV2 || typeof lumerisV2 !== "object" || Array.isArray(lumerisV2)) {
    throw Object.assign(new Error("backup_v2_formato_invalido"), { statusCode: 400 });
  }
  if (Number(lumerisV2.versao) !== BACKUP_VERSAO || !lumerisV2.tabelas ||
      typeof lumerisV2.tabelas !== "object" || Array.isArray(lumerisV2.tabelas)) {
    throw Object.assign(new Error("backup_v2_formato_invalido"), { statusCode: 400 });
  }
  for (const [nome, linhas] of Object.entries(lumerisV2.tabelas)) {
    if (!Array.isArray(linhas) || linhas.some((l) => !l || typeof l !== "object" || Array.isArray(l))) {
      throw Object.assign(new Error(`backup_v2_tabela_invalida:${nome}`), { statusCode: 400 });
    }
  }
  return true;
}

async function importarBackupV2(lumerisV2) {
  validarBackupV2(lumerisV2);
  const conhecidas = new Set(await tabelasConhecidas());
  const ignoradas = [];
  const restauradas = {};
  let trilhaRestaurada = false;
  await transacao(async (ctx) => {
    for (const [nome, linhas] of Object.entries(lumerisV2.tabelas)) {
      if (!conhecidas.has(nome) || TABELAS_FORA_DO_BACKUP.has(nome)) { ignoradas.push(nome); continue; }
      if (nome === "trilha") {
        // Gatilho imutável (migração 003) barra DELETE/TRUNCATE. Desliga
        // dentro da transação se o usuário do banco for dono da tabela;
        // se não for, mantém a trilha atual e relata (savepoint para o
        // erro não abortar a transação inteira).
        await ctx.query("SAVEPOINT trilha_backup");
        try {
          await ctx.query("ALTER TABLE trilha DISABLE TRIGGER USER");
          await ctx.query("DELETE FROM trilha");
          if (linhas.length) {
            await ctx.query(
              "INSERT INTO trilha SELECT * FROM jsonb_populate_recordset(NULL::trilha, $1::jsonb)",
              [JSON.stringify(linhas)]);
          }
          await ctx.query("ALTER TABLE trilha ENABLE TRIGGER USER");
          await ctx.query("RELEASE SAVEPOINT trilha_backup");
          trilhaRestaurada = true;
          restauradas[nome] = linhas.length;
        } catch (e) {
          await ctx.query("ROLLBACK TO SAVEPOINT trilha_backup");
          ignoradas.push("trilha (gatilho imutável sem permissão para desligar; trilha atual mantida)");
        }
        continue;
      }
      await ctx.query(`DELETE FROM ${nome}`);
      if (linhas.length) {
        // jsonb_populate_recordset: tipos pela própria tabela; chave a
        // mais no backup é ignorada, coluna a menos vira NULL.
        await ctx.query(
          `INSERT INTO ${nome} SELECT * FROM jsonb_populate_recordset(NULL::${nome}, $1::jsonb)`,
          [JSON.stringify(linhas)]);
      }
      restauradas[nome] = linhas.length;
    }
    // Sequências identity acompanham os ids restaurados.
    const seqs = await ctx.all(
      `SELECT table_name, column_name, identity_generation FROM information_schema.columns
       WHERE table_schema=$1 AND is_identity='YES'`, [SCHEMA]);
    for (const s of seqs) {
      if (!(s.table_name in restauradas)) continue;
      const seq = await ctx.one("SELECT pg_get_serial_sequence($1,$2) AS seq",
        [`${SCHEMA}.${s.table_name}`, s.column_name]);
      if (!seq || !seq.seq) continue;
      await ctx.query(
        `SELECT setval($1::regclass, COALESCE((SELECT MAX(${s.column_name}) FROM ${s.table_name}), 1), true)`,
        [seq.seq]);
    }
  });
  // Revisão/ligações podem ter mudado: força resincronização na leitura.
  ultimaRevisao = null;
  return { restaurado: true, tabelas: restauradas, ignoradas, trilha_restaurada: trilhaRestaurada };
}

// Estado da App 1 no formato do arquivo exportado hoje (campos do
// estado, sem segredos) + chave lumerisV2. Os buckets privados do CRM
// (crm_user:<id>:<campo>) são agregados por id — o importFullBackup
// volta a separar por dono na restauração, como já faz com o arquivo
// exportado pelo navegador do administrador.
async function arquivoBackupUnificado() {
  const rows = (await dbApp1().query(
    "SELECT field, data FROM lumeris_realtime_v2.app_state_fields")).rows;
  const estado = {};
  const privados = new Map(); // campo lógico -> Map(id -> registro)
  for (const row of rows) {
    const m = String(row.field).match(/^crm_user:[^:]+:(.+)$/);
    if (!m) { estado[row.field] = row.data; continue; }
    const campo = m[1];
    if (!privados.has(campo)) privados.set(campo, new Map());
    const mapa = privados.get(campo);
    for (const item of Array.isArray(row.data) ? row.data : []) {
      const id = String(item?.id ?? JSON.stringify(item));
      const atual = mapa.get(id);
      const frescor = (x) => Date.parse(String(x?.updatedAt || x?.createdAt || "")) || 0;
      if (!atual || frescor(item) >= frescor(atual)) mapa.set(id, item);
    }
  }
  for (const [campo, mapa] of privados) {
    const global = Array.isArray(estado[campo]) ? estado[campo] : [];
    const ids = new Set(global.map((x) => String(x?.id ?? "")));
    estado[campo] = [...global, ...[...mapa.values()].filter((x) => !ids.has(String(x?.id ?? "")))];
  }
  if (Array.isArray(estado.users)) {
    estado.users = estado.users.map(({ salt, passwordHash, ...u }) => u);
  }
  return { ...estado, lumerisV2: await exportarBackupV2() };
}

// ------------------------------------------------------------------ tabelas de projeto
// Lacuna encontrada na fase 4: as telas Projetos instalação/manutenção,
// Seguro, Monitoramento e Manutenção Preventiva (CrudPage) e o
// Projeto360 chamam GET/POST/PUT/DELETE instalacao|manutencao|
// continua|preventiva|seguros (+ /renovar), mas nenhum módulo portado
// despachava essas cabeças (financeiro.js só recorta custos/
// custos_modelo/lancamentos) — respondiam 404. Aqui entra o porte de
// fin/Tabelas.java + fin/Vigencia.java + fin/Preventiva.java +
// Projetos.calcSeguros, reaproveitando calcInstalacao/calcManutencao/
// calcContinua de indicadores.js (mesma regra da DRE). Ganchos que
// continuam vazios como no Java sem o bloco ligado: mao_obra e
// bonificacao saem 0 na lista (o custo por pessoa vem de
// pessoas/rateio, que o Projeto360 já lê; indicadores também zera).
const DEFS_PROJETO = {
  instalacao: {
    text: ["id_projeto", "cliente", "mod_pagto", "status_projeto", "status_nf", "nf_repasse", "equipe", "empresa", "observacao", "vendedor", "homologado"],
    num: ["venda_valor", "valor_nf", "entrada", "final", "repasse_valor", "compra_kit", "instalacao", "material", "material_externo", "art", "comissao", "modulos", "total_recebido_planilha"],
    date: ["inicio", "data_conclusao", "data_entrada", "data_final", "repasse_data", "data_homologacao"],
    ints: ["estoque_manual", "simular_impostos", "cliente_id"],
  },
  manutencao: {
    text: ["id_projeto", "cliente", "mod_pagto", "status_fin", "status_nf", "equipe", "empresa", "observacao", "vendedor"],
    num: ["venda_valor", "valor_nf", "entrada", "final", "instalacao", "material", "material_externo", "art"],
    date: ["data", "data_conclusao", "data_entrada", "data_final"],
    ints: ["estoque_manual", "simular_impostos", "cliente_id"],
  },
  continua: {
    text: ["id_contrato", "cliente", "mod_pagto", "nf", "status_nf", "status", "equipe", "empresa", "observacao", "vendedor"],
    num: ["venda_valor", "instalacao", "material", "material_externo", "art"],
    date: ["vencimento", "data_recebimento"],
    ints: ["contrato_id", "cliente_id"],
  },
  preventiva: {
    text: ["id_contrato", "cliente", "mod_pagto", "status_fin", "equipe", "empresa", "observacao", "vendedor"],
    num: ["venda_valor", "instalacao", "material", "material_externo", "art"],
    date: ["primeiro_vencimento", "vig_inicio", "vig_fim"],
    ints: ["parcelas", "renovado_de", "cliente_id"],
  },
  seguros: {
    text: ["numero", "cliente", "mod_pagto", "status_fin", "status_nf", "empresa", "observacao", "vendedor"],
    num: ["valor", "recebido", "seguradora"],
    date: ["data", "data_recebimento", "vig_inicio", "vig_fim"],
    ints: ["renovado_de", "cliente_id"],
  },
};
// Aba que autoriza escrita em cada tabela (leitura segue a guarda geral).
const ABA_ESCRITA = {
  instalacao: ["instalacao"], manutencao: ["manutencao"],
  continua: ["continua"], preventiva: ["continua"],
  seguros: ["seguro", "monitoramento"],
};
const FONTES_CENTRO = {
  instalacao: ["id_projeto", "Instalação"], manutencao: ["id_projeto", "Manutenção"],
  continua: ["id_contrato", "Contínua"], seguros: ["numero", "ISS/IMS"],
};

function maisMeses(iso, n) {
  const ano = Number(iso.slice(0, 4)), mes0 = Number(iso.slice(5, 7)) - 1 + n;
  const a = ano + Math.floor(mes0 / 12), m = ((mes0 % 12) + 12) % 12 + 1;
  const dias = new Date(Date.UTC(a, m, 0)).getUTCDate();
  const d = Math.min(Number(iso.slice(8, 10)), dias);
  return `${a}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
const fimPadraoVigencia = (inicio) => {
  const d = parseDate(inicio);
  if (!d) return null;
  const dt = new Date(`${maisMeses(d, 12)}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
};
function etapaVigencia(r) {
  const hoje = hojeIso();
  const st = s(r.status_fin).trim().toUpperCase();
  if (st === "FINALIZADO") return "FINALIZADO";
  if (st !== "VIGENTE") return "PROPOSTA";
  const ini = parseDate(r.vig_inicio), fim = parseDate(r.vig_fim);
  if (truthy(r.renovado_de) && ini && ini > hoje) return "PROXIMO";
  if (fim && hoje > fim) return truthy(r.renovado_para) ? "RENOVADO" : "FINALIZADO";
  if (truthy(r.renovado_para)) return "VIGENTE";
  if (fim) {
    const limite = new Date(`${fim}T00:00:00Z`);
    limite.setUTCDate(limite.getUTCDate() - 30);
    if (hoje >= limite.toISOString().slice(0, 10)) return "RENOVACAO";
  }
  return "VIGENTE";
}

function cleanProjeto(nome, payload) {
  const def = DEFS_PROJETO[nome];
  const out = {};
  for (const k of def.text) {
    if (k in payload) {
      const t = payload[k] === null || payload[k] === undefined ? null : str(payload[k]).trim();
      out[k] = t === null || t === "" ? null : t;
    }
  }
  for (const k of def.num) {
    if (k in payload) {
      const v = payload[k];
      out[k] = v === null || v === undefined || v === "" ? null
        : (Number.isFinite(Number(String(v).replace(",", "."))) ? Number(String(v).replace(",", ".")) : null);
    }
  }
  for (const k of def.date) if (k in payload) out[k] = parseDate(payload[k]);
  for (const k of def.ints) {
    if (k in payload) {
      const v = payload[k];
      out[k] = v === null || v === undefined || v === "" ? null
        : (Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : null);
    }
  }
  if (truthy(out.empresa)) out.empresa = normEmpresa(out.empresa, str(out.empresa).toUpperCase());
  if ("venda_valor" in out && out.venda_valor !== null && out.venda_valor < 0) {
    throw new ApiError("Valor da venda não pode ser negativo.");
  }
  if (nome === "preventiva" && "parcelas" in out && out.parcelas !== null
      && (!Number.isInteger(out.parcelas) || out.parcelas < 1 || out.parcelas > 120)) {
    throw new ApiError("Nº de parcelas deve ficar entre 1 e 120.");
  }
  if (nome === "continua" && truthy(out.status)) out.status = str(out.status).toUpperCase();
  if (nome === "continua" && truthy(out.nf)) out.status_nf = "EMITIDA";
  if (nome === "seguros" || nome === "preventiva") {
    if (truthy(out.status_fin)) out.status_fin = str(out.status_fin).toUpperCase();
    if (truthy(out.vig_inicio) && "vig_fim" in out && !truthy(out.vig_fim)) {
      out.vig_fim = fimPadraoVigencia(out.vig_inicio);
    }
  }
  return out;
}

async function centroProjeto(ctx, tab, rid) {
  if (!FONTES_CENTRO[tab]) return;
  const r = await ctx.one(`SELECT * FROM ${tab} WHERE id=$1`, [rid]);
  if (!r) return;
  const idv = s(r[FONTES_CENTRO[tab][0]]).trim(), cli = s(r.cliente).trim();
  const nome = idv && cli ? `${idv} - ${cli}` : idv || (cli === "" ? null : cli);
  if (!nome) return;
  await ctx.query(
    "INSERT INTO centros_custo (nome, origem, criado_em) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
    [nome, FONTES_CENTRO[tab][1], agoraTxt()]);
}

// Preventiva.gerarBoletos/depoisDeSalvar/redistribuirCustos/podeExcluir
const CUSTOS_PREV = ["instalacao", "material", "material_externo", "art"];
const COMUNS_PREV = ["id_contrato", "cliente", "empresa", "equipe", "mod_pagto"];
const dividirValor = (total, n) => {
  const out = [];
  if (n <= 0) return out;
  const cada = round2(total / n);
  for (let i = 0; i < n - 1; i++) out.push(cada);
  out.push(round2(total - cada * (n - 1)));
  return out;
};
const ouNada = (v) => (v === 0 ? null : v);
const boletosPrev = (ctx, cid) =>
  ctx.all("SELECT * FROM continua WHERE contrato_id=$1 ORDER BY vencimento, id", [cid]);

async function inserirLinha(ctx, nome, payload) {
  const d = cleanProjeto(nome, payload);
  const cols = Object.keys(d);
  if (!cols.length) return (await ctx.one(`INSERT INTO ${nome} DEFAULT VALUES RETURNING id`)).id;
  const r = await ctx.one(
    `INSERT INTO ${nome} (${cols.join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")}) RETURNING id`,
    cols.map((c) => d[c]));
  return r.id;
}
async function gerarBoletosPreventiva(ctx, cid) {
  const c = await ctx.one("SELECT * FROM preventiva WHERE id=$1", [cid]);
  if (!c || (await boletosPrev(ctx, cid)).length) return 0;
  const n = Math.trunc(num(c.parcelas)), total = num(c.venda_valor);
  const primeiro = parseDate(c.primeiro_vencimento);
  if (n <= 0 || total <= 0 || !primeiro) return 0;
  if (n > 120) throw new ApiError("Nº de parcelas deve ficar entre 1 e 120.");
  const valores = dividirValor(total, n);
  const custos = Object.fromEntries(CUSTOS_PREV.map((k) => [k, dividirValor(num(c[k]), n)]));
  for (let i = 0; i < n; i++) {
    const b = { contrato_id: cid, venda_valor: valores[i], vencimento: maisMeses(primeiro, i),
      observacao: `Parcela ${i + 1}/${n}` };
    for (const k of COMUNS_PREV) b[k] = c[k];
    for (const k of CUSTOS_PREV) b[k] = ouNada(custos[k][i]);
    await inserirLinha(ctx, "continua", b);
  }
  return n;
}
async function depoisDeSalvarPreventiva(ctx, cid, d) {
  const bs = await boletosPrev(ctx, cid);
  if (!bs.length) { await gerarBoletosPreventiva(ctx, cid); return; }
  const c = await ctx.one("SELECT * FROM preventiva WHERE id=$1", [cid]);
  const upd = {};
  for (const k of COMUNS_PREV) if (k in d) upd[k] = c[k];
  if (Object.keys(upd).length) {
    const cols = Object.keys(upd);
    await ctx.query(
      `UPDATE continua SET ${cols.map((k, i) => `${k}=$${i + 1}`).join(",")} WHERE contrato_id=$${cols.length + 1}`,
      [...cols.map((k) => upd[k]), cid]);
  }
  for (const k of CUSTOS_PREV) {
    if (!(k in d)) continue;
    const soma = bs.reduce((a, b) => a + num(b[k]), 0);
    if (round2(num(d[k])) === round2(soma)) continue;
    const v = dividirValor(num(d[k]), bs.length);
    for (let i = 0; i < bs.length; i++) {
      await ctx.query(`UPDATE continua SET ${k}=$1 WHERE id=$2`, [ouNada(v[i]), bs[i].id]);
    }
  }
}
async function redistribuirCustosPreventiva(ctx, cid) {
  const c = await ctx.one("SELECT * FROM preventiva WHERE id=$1", [cid]);
  const bs = await boletosPrev(ctx, cid);
  if (!c || !bs.length) return;
  for (const k of CUSTOS_PREV) {
    const v = dividirValor(num(c[k]), bs.length);
    for (let i = 0; i < bs.length; i++) {
      await ctx.query(`UPDATE continua SET ${k}=$1 WHERE id=$2`, [ouNada(v[i]), bs[i].id]);
    }
  }
}

function calcSeguros(r) {
  const recebido = num(r.recebido) + num(r.recebido_contas);
  const custo = num(r.seguradora) + num(r.mao_obra); // equipe própria, pela presença
  const lucro = recebido - custo;
  const div = (a, b) => (b ? a / b : null);
  return {
    total_recebido: round2(recebido), a_receber: round2(num(r.valor) - recebido),
    custo_total: round2(custo), lucro: round2(lucro),
    pct_custo: div(custo, recebido), margem: div(lucro, recebido),
  };
}

async function listaProjeto(nome) {
  const { enriquecerCodigos } = require("./api/cliente-codigo");
  const p = await paramsGet();
  const rows = await enriquecerCodigos(all, await all(`SELECT * FROM ${nome} ORDER BY id`)); // cliente_codigo p/ buscar por L001
  // resumo de contas (recebido/desconto) para instalacao/manutencao/seguros
  const extra = new Map();
  if (["instalacao", "manutencao", "seguros"].includes(nome)) {
    for (const r of await all(
      `SELECT ref, COALESCE(SUM(CASE WHEN baixa_data IS NOT NULL
                 THEN COALESCE(baixa_valor, valor) ELSE 0 END),0) AS recebido,
              COALESCE(SUM(desconto),0) AS desconto
       FROM contas_parcelas WHERE origem=$1 GROUP BY ref`, [nome])) {
      extra.set(String(r.ref), r);
    }
  }
  const comEquipe = ["instalacao", "manutencao", "preventiva", "seguros"].includes(nome);
  const mao = comEquipe ? await require("./api/rh-folha").maoObraProjetos() : {};
  const bonus = nome === "instalacao" ? await require("./api/bonus-operacional").porObra() : {};
  let prev = null;
  if (nome === "preventiva") {
    prev = new Map();
    for (const b of await all("SELECT * FROM continua WHERE contrato_id IS NOT NULL")) {
      const chave = String(b.contrato_id);
      if (!prev.has(chave)) {
        prev.set(chave, { n_boletos: 0, n_pagos: 0, total_boletos: 0, total_recebido: 0,
          resultado: 0, venda_paga: 0, custo_total: 0, nf_faltando: 0, proximo_vencimento: null });
      }
      const sm = prev.get(chave), v = num(b.venda_valor), cb = indicadores.calcContinua(b, p);
      sm.n_boletos++; sm.total_boletos += v; sm.custo_total += num(cb.custo_total);
      if (s(b.status).trim().toUpperCase() === "PAGO") {
        sm.n_pagos++; sm.total_recebido += v; sm.venda_paga += v;
        sm.resultado += num(cb.resultado);
        if (!s(b.nf).trim()) sm.nf_faltando++;
      } else if (truthy(b.vencimento) &&
          (!sm.proximo_vencimento || String(b.vencimento) < String(sm.proximo_vencimento))) {
        sm.proximo_vencimento = b.vencimento;
      }
    }
  }
  return rows.map((r) => {
    const d = { ...r };
    if (nome === "seguros" || nome === "preventiva") {
      d.etapa = etapaVigencia(r);
      const fim = parseDate(r.vig_fim);
      d.dias_para_fim = fim ? Math.round((Date.parse(fim) - Date.parse(hojeIso())) / 86400000) : null;
    }
    if (extra.size || ["instalacao", "manutencao", "seguros"].includes(nome)) {
      const e = extra.get(String(r.id)) || {};
      d.desconto_total = num(e.desconto);
      d.recebido_contas = num(e.recebido);
    }
    if (comEquipe) d.mao_obra = (mao[`${nome}:${r.id}`] || {}).total || 0; // equipe própria, pela presença
    if (nome === "instalacao") d.bonificacao = bonus[r.id] || 0;
    if (nome === "preventiva") {
      const sm = { ...prev.get(String(r.id)) || { n_boletos: 0, n_pagos: 0, total_boletos: 0,
        total_recebido: 0, resultado: 0, venda_paga: 0, custo_total: 0, nf_faltando: 0,
        proximo_vencimento: null } };
      sm.custo_total += d.mao_obra; // presença no contrato: custo já gasto, entra inteiro
      sm.resultado -= d.mao_obra;
      const margem = sm.venda_paga ? sm.resultado / sm.venda_paga : null;
      Object.assign(d, {
        n_boletos: sm.n_boletos, n_pagos: sm.n_pagos,
        parcelas_txt: `${sm.n_pagos}/${sm.n_boletos} pagas`,
        total_boletos: round2(sm.total_boletos), total_recebido: round2(sm.total_recebido),
        a_receber: round2(sm.total_boletos - sm.total_recebido),
        diferenca_boletos: round2(num(r.venda_valor) - sm.total_boletos),
        custo_total: round2(sm.custo_total), resultado: round2(sm.resultado), margem,
        proximo_vencimento: sm.proximo_vencimento, nf_faltando: sm.nf_faltando,
        alerta: margem === null ? "" : (round2(margem * 1000000) / 1000000 < num(p.margem_minima) ? "NEGATIVO" : "OK"),
      });
    } else if (nome === "instalacao") Object.assign(d, indicadores.calcInstalacao(d, p));
    else if (nome === "manutencao") Object.assign(d, indicadores.calcManutencao(d, p));
    else if (nome === "continua") Object.assign(d, indicadores.calcContinua(d, p));
    else if (nome === "seguros") Object.assign(d, calcSeguros(d));
    return d;
  });
}

async function rotaTabelaProjeto(method, partes, body, quem, ip, usuario) {
  const nome = partes[0], n = partes.length;
  if (method === "GET" && n === 1) return ok(await listaProjeto(nome));
  const escrita = method !== "GET";
  if (escrita && usuario && usuario.tipo !== "admin" &&
      !ABA_ESCRITA[nome].some((a) => (usuario.abas || []).includes(a))) {
    throw new ApiError("Acesso restrito: esta tela não foi liberada para o seu usuário.", 403);
  }
  if (method === "POST" && n === 1) {
    const id = await transacao(async (ctx) => {
      const rid = await inserirLinha(ctx, nome, body);
      await centroProjeto(ctx, nome, rid);
      if (nome === "preventiva") await gerarBoletosPreventiva(ctx, rid);
      else if (nome === "continua" && truthy(body.contrato_id) && !truthy(body._gerado)) {
        await redistribuirCustosPreventiva(ctx, Math.trunc(num(body.contrato_id)));
      }
      return rid;
    });
    return ok({ id });
  }
  const rid = /^\d+$/.test(partes[1] || "") ? Number(partes[1]) : null;
  if (rid === null) throw new ApiError("Rota não encontrada.", 404);
  if (method === "POST" && n === 3 && partes[2] === "renovar") {
    if (nome !== "seguros" && nome !== "preventiva") {
      throw new ApiError("Renovação só existe em Seguro, Monitoramento e Manutenção Preventiva.");
    }
    return ok(await renovarVigencia(nome, rid, body, quem, ip));
  }
  if (method === "PUT" && n === 2) {
    const d = cleanProjeto(nome, body);
    if (Object.keys(d).length) {
      await transacao(async (ctx) => {
        const antes = await ctx.one(`SELECT * FROM ${nome} WHERE id=$1`, [rid]);
        if (!antes) throw new ApiError("Cadastro não encontrado.", 404);
        const cols = Object.keys(d);
        await ctx.query(
          `UPDATE ${nome} SET ${cols.map((c, i) => `${c}=$${i + 1}`).join(",")} WHERE id=$${cols.length + 1}`,
          [...cols.map((c) => d[c]), rid]);
        await registrarTrilha(ctx, quem, ip, "alterar", nome, rid, antes,
          await ctx.one(`SELECT * FROM ${nome} WHERE id=$1`, [rid]));
        await centroProjeto(ctx, nome, rid);
        if (nome === "preventiva") await depoisDeSalvarPreventiva(ctx, rid, d);
        if (d.estoque_manual === 0 && (nome === "instalacao" || nome === "manutencao")) {
          const { sincronizarProjetos } = require("./api/estoque-base");
          await sincronizarProjetos(ctx);
        }
      });
    }
    return ok({ ok: true });
  }
  if (method === "DELETE" && n === 2) {
    await transacao(async (ctx) => {
      const antes = await ctx.one(`SELECT * FROM ${nome} WHERE id=$1`, [rid]);
      if (!antes) throw new ApiError("Cadastro não encontrado.", 404);
      let contrato = null;
      if (nome === "preventiva") {
        const bs = await boletosPrev(ctx, rid);
        if (bs.some((b) => s(b.status).trim().toUpperCase() === "PAGO")) {
          throw new ApiError("Este contrato tem boletos já recebidos. Encerre o contrato (Finalizado) em vez de excluir.", 409);
        }
        if (bs.length && await ctx.one(
          "SELECT 1 AS ok FROM conc_link WHERE origem='continua' AND ref = ANY($1::text[])",
          [bs.map((b) => String(b.id))])) {
          throw new ApiError("Há boleto deste contrato conciliado com o extrato. Desvincule na Conciliação antes de excluir.", 409);
        }
        for (const b of bs) await ctx.query("DELETE FROM continua WHERE id=$1", [b.id]);
      } else if (nome === "continua") contrato = antes.contrato_id;
      await ctx.query(`DELETE FROM ${nome} WHERE id=$1`, [rid]);
      if (nome === "seguros" || nome === "preventiva") {
        await ctx.query(`UPDATE ${nome} SET renovado_para=NULL WHERE renovado_para=$1`, [rid]);
      }
      await registrarTrilha(ctx, quem, ip, "excluir", nome, rid, antes, null);
      if (truthy(contrato)) await redistribuirCustosPreventiva(ctx, Math.trunc(num(contrato)));
    });
    return ok({ ok: true });
  }
  throw new ApiError("Rota não encontrada.", 404);
}

// Vigencia.renovar
async function renovarVigencia(tab, rid, d, quem, ip) {
  return transacao(async (ctx) => {
    const r = await ctx.one(`SELECT * FROM ${tab} WHERE id=$1`, [rid]);
    if (!r) throw new ApiError("Contrato não encontrado.");
    if (truthy(r.renovado_para)) throw new ApiError("Este contrato já foi renovado.");
    let ini = parseDate(d.vig_inicio);
    if (!ini) {
      const fimAnt = parseDate(r.vig_fim);
      if (fimAnt) {
        const dt = new Date(`${fimAnt}T00:00:00Z`);
        dt.setUTCDate(dt.getUTCDate() + 1);
        ini = dt.toISOString().slice(0, 10);
      } else ini = hojeIso();
    }
    const fim = parseDate(d.vig_fim) || fimPadraoVigencia(ini);
    if (fim < ini) throw new ApiError("O fim da vigência não pode ser antes do início.");
    const valor = num(d.valor);
    if (valor <= 0) throw new ApiError("Informe o valor do novo período.");
    const ident = ou(r.numero, ou(r.id_contrato, `#${rid}`));
    const novo = {
      cliente: r.cliente, empresa: r.empresa, mod_pagto: ou(d.mod_pagto, r.mod_pagto),
      status_fin: "VIGENTE", vig_inicio: ini, vig_fim: fim, renovado_de: rid,
      observacao: `Renovação de ${ident}`, vendedor: r.vendedor, cliente_id: r.cliente_id,
    };
    if (tab === "seguros") {
      let numero = s(d.numero).trim();
      if (!numero) throw new ApiError("Informe o número do novo período.");
      const pre = s(r.numero).trim().toUpperCase().slice(0, 3);
      if ((pre === "ISS" || pre === "IMS") && !numero.toUpperCase().startsWith(pre)) numero = `${pre} ${numero}`;
      Object.assign(novo, { numero, valor, data: ini, status_nf: "NÃO EMITIDA", seguradora: d.seguradora ?? null });
    } else {
      const np = num(d.parcelas) || num(r.parcelas) || 12;
      Object.assign(novo, {
        id_contrato: s(d.id_contrato).trim() || r.id_contrato, venda_valor: valor,
        equipe: r.equipe, parcelas: Math.trunc(np), primeiro_vencimento: d.primeiro_vencimento ?? null,
        instalacao: r.instalacao, material: r.material, material_externo: r.material_externo, art: r.art,
      });
    }
    const nid = await inserirLinha(ctx, tab, novo);
    await ctx.query(`UPDATE ${tab} SET renovado_para=$1, status_fin='VIGENTE' WHERE id=$2`, [nid, rid]);
    if (tab === "preventiva") await gerarBoletosPreventiva(ctx, nid);
    await registrarTrilha(ctx, quem, ip, "renovar", tab, rid, r, { renovado_para: nid });
    return { id: nid };
  });
}

// ------------------------------------------------------------------ rotas
const ehAdmin = (usuario) => usuario && usuario.tipo === "admin";

async function rotaPontes(method, sub, body, queryParams, quem, ip, usuario) {
  const partes = String(sub || "").split("/").filter(Boolean);
  const head = partes[0] || "";
  const corpo = asMap(body);

  if (head === "pontes") {
    if (partes[1] === "sincronizar" && method === "POST") {
      if (!ehAdmin(usuario)) throw new ApiError("Só o administrador sincroniza as pontes.", 403);
      return ok(await sincronizar({ motivo: "manual" }));
    }
    if (partes[1] === "status" && method === "GET") return ok(await statusPontes());
    if (partes[1] === "projeto" && partes[2] && method === "GET") {
      return ok(await projetoConsolidado(decodeURIComponent(partes.slice(2).join("/"))));
    }
    throw new ApiError("Rota não encontrada.", 404);
  }

  if (head === "backup") {
    if (!ehAdmin(usuario)) throw new ApiError("Backup é só do administrador.", 403);
    if (partes[1] === "exportar" && method === "POST") {
      const dados = await arquivoBackupUnificado();
      return { tratado: true, arquivo: {
        contentType: "application/json",
        nome: `lumeris-backup-unificado-${hojeIso()}.json`,
        buffer: Buffer.from(JSON.stringify(dados, null, 2), "utf8"),
      } };
    }
    if (partes[1] === "importar" && method === "POST") {
      if (corpo.confirmacao !== "restaurar-backup-v2") {
        throw new ApiError("Confirme a restauração com confirmacao='restaurar-backup-v2'.");
      }
      const lumerisV2 = corpo.lumerisV2 || corpo;
      try {
        return ok(await importarBackupV2(lumerisV2));
      } catch (e) {
        if (e && e.statusCode === 400) throw new ApiError(`Backup v2 inválido (${e.message}).`);
        throw e;
      }
    }
    // junta o backup geral do Financeiro do notebook sem apagar nada daqui (juntar.js); sem aplicar, só a prévia
    if (partes[1] === "juntar" && method === "POST") {
      const { juntar, CONFIRMACAO } = require("./juntar");
      if (corpo.aplicar && corpo.confirmacao !== CONFIRMACAO) throw new ApiError(`Confirme com confirmacao='${CONFIRMACAO}'.`);
      return ok(await juntar(corpo, { quem, ip, aplicar: corpo.aplicar === true }));
    }
    throw new ApiError("Rota não encontrada.", 404);
  }

  if (DEFS_PROJETO[head]) return rotaTabelaProjeto(method, partes, corpo, quem, ip, usuario);
  return nao();
}

module.exports = {
  rotaPontes, sincronizar, sincronizarSeNecessario, refletirBaixas,
  projetoConsolidado, statusPontes,
  exportarBackupV2, importarBackupV2, validarBackupV2, arquivoBackupUnificado,
};
