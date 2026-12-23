"use strict";
// O mesmo serviço está no site (projeto da Aplicação 1, espelhado em instalacao pela ponte) e no Financeiro do
// notebook. Somados, contam a venda em dobro. Aqui a junção reconhece os pares, retira só o ESPELHO (o projeto da
// Aplicação 1 continua lá) e liga o projeto ao registro do Financeiro, que passa a ser o dono dos valores.
//
// É o mesmo serviço quando:
//   1. o código tem o mesmo número-mês-ano e o nome tem ao menos uma palavra em comum; ou
//   2. é o mesmo cliente (ou duas palavras do nome), com o mesmo valor (até 2%: a proposta muda alguns reais no
//      fechamento), e nenhum código diz o contrário. Cliente com outro nome aqui é reconhecido pelos pares da regra 1.
const DONO_FINANCEIRO = "financeiro";   // hash da ligação: a ponte não espelha mais este projeto

const texto = (v) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
const norm = (v) => texto(v).replace(/[^A-Z0-9]/g, "");
const GENERICAS = new Set(("USINA CASA PREDIO TROCA PAINEL GERAL INVERSOR PLACA PLACAS CABO CABOS SOLAR SEGURO SISTEMA COMPLETO PREVENTIVA " +
  "MANUTENCAO RETIRADA HIBRIDO CPFL REDE TICKET ENGENHARIA COMERCIO LTDA LEAD MARKETING INDICACAO CLIENTE").split(" "));
const palavras = (...v) => new Set(v.flatMap((x) => texto(x).match(/[A-Z]{4,}/g) || []).filter((p) => !GENERICAS.has(p)));
const comuns = (a, b) => [...a].filter((p) => b.has(p)).length;

// "OP-1-0166-11-26" -> { serie: "OP", numero: 166, mes: "11/26" }
function codigoDe(v) {
  const t = texto(v), m = /(\d+)\s*-\s*(\d{2})\s*-\s*(\d{2})(?!\d)/.exec(t);
  if (!m) return null;
  const letras = /^\s*([A-Z]+)/.exec(t);
  return { serie: letras ? letras[1] : "", numero: Number(m[1]), mes: `${m[2]}/${m[3]}` };
}
const valorIgual = (a, b, folga = 0) => Number(a) > 0 && Number(b) > 0 && Math.abs(Number(a) - Number(b)) < 0.01 + folga * Number(b);

// 0 = não é o mesmo; quanto maior, mais certo
function semelhanca(tab, doNotebook, totalParcelas, espelho, projeto, apelidos = null) {
  const deLa = codigoDe(doNotebook.id_projeto), daqui = codigoDe(projeto.code) || codigoDe(projeto.name);
  const mesmaSerie = !!daqui && (tab === "manutencao" ? daqui.serie === "MN" : daqui.serie !== "MN");
  const nomeLa = palavras(doNotebook.cliente), nomeDaqui = palavras(espelho.cliente, projeto.name);
  const iguais = comuns(nomeLa, nomeDaqui), aqui = norm(espelho.cliente);
  const mesmoCliente = aqui !== "" && (norm(doNotebook.cliente) === aqui || !!apelidos?.has(aqui));
  if (deLa && mesmaSerie && deLa.numero === daqui.numero && deLa.mes === daqui.mes) return iguais || mesmoCliente ? 100 + iguais : 0;
  if (!(mesmoCliente || iguais >= 2)) return 0;
  if (!valorIgual(espelho.venda_valor, doNotebook.venda_valor, 0.02) && !valorIgual(espelho.venda_valor, totalParcelas, 0.02)) return 0;
  if (daqui && daqui.serie !== "OP" && deLa && !(mesmaSerie && daqui.numero === deLa.numero)) return 0;
  const criado = Date.parse(projeto.createdAt || ""), data = Date.parse(doNotebook.data || "");
  if (criado && data && Math.abs(criado - data) > 90 * 86400000) return 0;
  return 50 + iguais;
}

// tabelas em que alguém pode ter trabalhado em cima do espelho; aí ele não é retirado
const USOS = [
  ["conc_link", "origem='instalacao' AND ref=$1::text"], ["contas_ajustes", "origem='instalacao' AND ref=$1::text"],
  ["contas_plano", "origem='instalacao' AND ref=$1::text"], ["estoque_saidas", "vinc_tab='instalacao' AND vinc_ref=$1::bigint"],
  ["estoque_destinos", "vinc_tab='instalacao' AND vinc_ref=$1::bigint"], ["entregas_tecnicas", "vinc_tab='instalacao' AND vinc_ref=$1::bigint"],
  ["fiscal_notas", "vinc_tab='instalacao' AND vinc_ref=$1::bigint"], ["obra_status", "vinc_tab='instalacao' AND vinc_ref=$1::bigint"],
  ["precificacoes", "projeto_id=$1::bigint"], ["projeto_detalhes", "vinc_ref=$1::bigint AND atualizado_por IS DISTINCT FROM 'ponte-app1'"],
  ["contas_parcelas", "origem='instalacao' AND ref=$1::text AND (conta_id IS NOT NULL OR banco IS NOT NULL)"],
];

// Andamento da obra lançado no projeto repetido (kit, etapa): vai para o registro que fica, e o repetido pode sair.
// Só quando não há mais nada em cima dele e o que fica não tem lançamento da equipe no mesmo lugar.
const DA_OBRA = new Set(["obra_status", "projeto_detalhes"]);
async function levarObra(ctx, de, para, usos) {
  if (!usos.every((t) => DA_OBRA.has(t))) return false;
  if (await ctx.one("SELECT 1 AS x FROM projeto_detalhes WHERE vinc_ref=$1::bigint AND atualizado_por IS DISTINCT FROM 'ponte-app1' LIMIT 1", [para])) return false;
  if (await ctx.one(`SELECT 1 AS x FROM obra_status a JOIN obra_status b ON b.setor=a.setor AND b.vinc_tab='instalacao' AND b.vinc_ref=$2::bigint
    WHERE a.vinc_tab='instalacao' AND a.vinc_ref=$1::bigint LIMIT 1`, [de, para])) return false;
  if (usos.includes("projeto_detalhes")) {
    await ctx.query("DELETE FROM projeto_detalhes WHERE vinc_ref=$1::bigint", [para]);
    await ctx.query("UPDATE projeto_detalhes SET vinc_ref=$2::bigint WHERE vinc_ref=$1::bigint", [de, para]);
  }
  await ctx.query("UPDATE obra_status SET vinc_ref=$2::bigint WHERE vinc_tab='instalacao' AND vinc_ref=$1::bigint", [de, para]);
  return true;
}

// Antes de juntar: acha os pares e retira parcelas e linhas que a ponte tinha espelhado.
// Devolve { lugar: Map(linha do notebook -> id da instalacao daqui), pares: [...], presos: [...] }
async function reconhecer(ctx, tabelas, projetos, mapa) {
  const lugar = new Map(), pares = [], presos = [];
  const espelhos = new Map((await ctx.all("SELECT id, id_projeto, cliente, venda_valor FROM instalacao")).map((l) => [String(l.id), l]));
  const porProjeto = new Map(projetos.filter((p) => p && p.id).map((p) => [String(p.id), p]));
  const doNotebook = ["instalacao", "manutencao"].flatMap((tab) => (tabelas[tab] || []).map((l) => ({ tab, l,
    parcelas: (tabelas.contas_parcelas || []).filter((p) => p.origem === tab && String(p.ref) === String(l.id)) })));
  const donos = new Map(), candidatos = [];
  for (const lig of await ctx.all("SELECT id_app1, tabela_v2, id_v2, hash FROM ligacao_app1 WHERE tipo='projeto' ORDER BY id_v2")) {
    const projeto = porProjeto.get(lig.id_app1), espelho = espelhos.get(String(lig.id_v2));
    if (projeto && espelho && lig.hash !== DONO_FINANCEIRO && lig.tabela_v2 === "instalacao") candidatos.push({ projeto, espelho });
  }
  for (const d of doNotebook) {
    d.total = d.parcelas.reduce((a, p) => a + (Number(p.valor) || 0), 0);
    d.apelidos = new Set(candidatos.filter((c) => semelhanca(d.tab, d.l, d.total, c.espelho, c.projeto) >= 100).map((c) => norm(c.espelho.cliente)));
  }
  for (const { projeto, espelho } of candidatos) {
    let melhor = null;
    for (const d of doNotebook) {
      const nota = semelhanca(d.tab, d.l, d.total, espelho, projeto, d.apelidos);
      if (nota && (!melhor || nota > melhor.nota)) melhor = { ...d, nota };
    }
    if (!melhor) continue;
    // o Financeiro não tem as parcelas de uma venda que aqui tem valor: não dá para afirmar que é ele o dono
    if (!melhor.parcelas.length && Number(espelho.venda_valor) > 0 && !valorIgual(espelho.venda_valor, melhor.l.venda_valor, 0.02)) continue;
    if (!donos.has(melhor.l)) donos.set(melhor.l, []);
    donos.get(melhor.l).push({ projeto, espelho, tab: melhor.tab, nota: melhor.nota });
  }
  const ocupados = new Set([...mapa.values()].filter((m) => m.entidade === "instalacao").map((m) => String(m.destino_id)));
  for (const [l, lista] of donos) {
    // o espelho que vira o próprio registro: o de mesmo código, depois o que tem valor
    lista.sort((a, b) => (norm(b.espelho.id_projeto) === norm(l.id_projeto)) - (norm(a.espelho.id_projeto) === norm(l.id_projeto)) ||
      (Number(b.espelho.venda_valor) || 0) - (Number(a.espelho.venda_valor) || 0) || Number(a.espelho.id) - Number(b.espelho.id));
    const jaMapeado = mapa.get(`${lista[0].tab}\n${l.id}`);
    for (const c of lista) {
      const id = String(c.espelho.id), nome = `${l.id_projeto || "(sem código)"} - ${l.cliente || ""}`;
      const proprio = c.tab === "instalacao" && (jaMapeado ? String(jaMapeado.destino_id) === id : !lugar.has(l) && !ocupados.has(id));
      if (!proprio && ocupados.has(id)) continue;
      const usos = [];
      for (const [t, onde] of USOS) if (await ctx.one(`SELECT 1 AS x FROM ${t} WHERE ${onde} LIMIT 1`, [id])) usos.push(t);
      const fica = jaMapeado && String(jaMapeado.destino_id);
      if (usos.length && !proprio && c.tab === "instalacao" && espelhos.has(fica) && await levarObra(ctx, id, fica, usos)) usos.length = 0;
      if (usos.length && !(proprio && jaMapeado)) {
        presos.push({ l, tab: c.tab, detalhe: `${nome}: parece o mesmo de ${c.espelho.id_projeto} (${c.espelho.cliente}), mas já há lançamentos feitos aqui (${usos.join(", ")}). Os dois ficaram.` });
        continue;
      }
      if (!usos.length && (!proprio || (tabelas.contas_parcelas || []).some((p) => p.origem === c.tab && String(p.ref) === String(l.id)))) {
        await ctx.query("DELETE FROM contas_parcelas WHERE origem='instalacao' AND ref=$1::text", [id]);
      }
      if (proprio) { if (!jaMapeado) lugar.set(l, c.espelho.id); }
      else {
        await ctx.query("DELETE FROM projeto_detalhes WHERE vinc_ref=$1::bigint", [id]);
        await ctx.query("DELETE FROM instalacao WHERE id=$1::bigint", [id]);
      }
      pares.push({ l, tab: c.tab, id_app1: String(c.projeto.id), espelho: c.espelho, proprio, nome });
    }
  }
  return { lugar, pares, presos };
}

// Depois de juntar, com o id definitivo de cada linha: o projeto da Aplicação 1 aponta para o registro do Financeiro.
async function religar(ctx, pares, destinoDe, quando) {
  if (!pares.length) return;
  const linhas = pares.map((p) => ({ id_app1: p.id_app1, tab: p.tab, id: destinoDe(p.tab, p.l), antes: p.espelho.id }));
  const dados = JSON.stringify(linhas), de = "jsonb_to_recordset($1::jsonb) AS o(id_app1 text, tab text, id bigint, antes bigint)";
  await ctx.query(`UPDATE vendas v SET destino_tab=o.tab, destino_ref=o.id FROM ${de} WHERE v.destino_tab='instalacao' AND v.destino_ref::text=o.antes::text`, [dados]);
  await ctx.query(`UPDATE ligacao_app1 g SET tabela_v2=o.tab, id_v2=o.id, hash=$2, atualizado_em=$3 FROM ${de} WHERE g.tipo='projeto' AND g.id_app1=o.id_app1`,
    [dados, DONO_FINANCEIRO, quando]);
}

module.exports = { DONO_FINANCEIRO, reconhecer, religar, semelhanca, codigoDe };
