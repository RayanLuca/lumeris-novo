"use strict";
// Valor combinado com o cliente (29/12/2026, pedido do usuário): o valor muda num lugar só, no CRM, e o
// resto acompanha na mesma transação: proposta (PDF), contrato, venda, projeto no Financeiro, comissão e
// parcelas em aberto. O que já foi recebido, conciliado ou faturado não muda.
const { transacao } = require("../core/database");
const { ApiError } = require("../core/auth-util");
const { truthy, s, str, asMap, asList } = require("./_util");
const modelos = require("./proposta-modelos");

const num = (v) => { const x = Number(v); return v === null || v === undefined || v === "" || !Number.isFinite(x) ? 0 : x; };
const round2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
const brl = (v) => num(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\u00a0/g, " ");
const json = (t) => { try { return asMap(JSON.parse(s(t) || "{}")); } catch { return {}; } };
const difere = (a, b) => Math.abs(num(a) - num(b)) > 0.004;
const MOTIVO_MINIMO = 10;
class Simulacao extends Error {}   // desfaz a transação da prévia

// ------------------------------------------------------------------ proposta
// Proposta LE: troca o preço da opção escolhida e refaz imposto, comissão, lucro e payback com os custos
// que já estavam nela. O preço calculado fica guardado em preco_calculado.
function aplicarCombinado(res, opcao, valor) {
  const op = asMap(asMap(res.opcoes)[opcao]);
  if (!Object.keys(op).length) return null;
  const P = round2(valor), K = num(asMap(res.custos).kit), t = num(asMap(res.taxas).total), c = num(res.comissao_pct), fixo = num(res.fixo_pct);
  let extra = 0;
  for (const k of asList(op.inclui)) extra += num(asMap(asMap(res.adicionais)[k]).custo);
  const nova = { ...op, preco: P, preco_calculado: op.preco_calculado ?? op.preco };
  if (num(res.custo_direto) > 0) {
    const lucro = P - num(res.custo_direto) - extra - c * P - t * Math.max(P - K, 0), margem = P > 0 ? lucro / P : null;
    const liq = margem === null ? null : margem - fixo, tr = asMap(res.travas);
    Object.assign(nova, { resultado: round2(lucro), margem, lucro_liquido: liq, lucro_reais: round2(lucro - fixo * P),
      trava: liq === null ? "" : liq < num(tr.bloqueio) - 1e-6 ? "BLOQUEADO" : liq < num(tr.atencao) - 1e-6 ? "ATENCAO" : "OK" });
  }
  const tx = res.forma === "cartao" ? num(res.taxa_cartao) : 0;
  nova.preco_cliente = tx > 0 ? round2((P * (1 - t)) / (1 - tx - t)) : P;
  const eco = num(asMap(res.valor).economia_ano);
  nova.payback = eco > 0 ? P / eco : null;
  return { ...res, opcoes: { ...res.opcoes, [opcao]: nova } };
}

const modeloDe = (p) => modelos.normalizarModelo(json(p.entrada).modelo) || "LE";
// a proposta que vale: na venda, a fechada; antes dela, a salva por último (a mesma que o CRM imprime)
async function propostaAtual(tx, oportId, tipo, idProjeto) {
  const modelo = modelos.modeloDoTipo(tipo);
  if (!modelo) return null;
  const rows = (await tx.all("SELECT * FROM precificacoes WHERE oportunidade_id=$1 AND status NOT IN ('RASCUNHO','PERDIDO') " +
    "ORDER BY COALESCE(atualizado_em,'') DESC, id DESC FOR UPDATE", [oportId])).filter((p) => modeloDe(p) === modelo);
  const fechadas = rows.filter((p) => p.status === "FECHADO");
  return fechadas.find((p) => idProjeto && str(p.numero_proposta).toUpperCase() === str(idProjeto).toUpperCase()) || fechadas[0] || rows[0] || null;
}

// Grava o valor na proposta. Devolve { avisos, bloqueado, antes }.
async function valorNaProposta(tx, p, valor, agora, motivo) {
  const entrada = json(p.entrada), modelo = modeloDe(p), avisos = [];
  let resultado = json(p.resultado), margem = p.margem, bloqueado = false;
  if (modelo === "LE") {
    entrada.valor_combinado = valor;
    entrada.valor_combinado_opcao = p.opcao || "completa";
    const novo = aplicarCombinado(resultado, entrada.valor_combinado_opcao, valor);
    if (novo) {
      resultado = novo;
      const op = novo.opcoes[entrada.valor_combinado_opcao];
      margem = op.margem ?? margem;
      bloqueado = op.trava === "BLOQUEADO";
    }
    const pag = asMap(entrada.pagamento);
    if (pag.modelo && require("../core/pagamento-contrato").parcelasDoContrato(valor, pag).erro && asList(pag.parcelas).length) {
      entrada.pagamento = { ...pag, parcelas: asList(pag.parcelas).map((x) => ({ ...asMap(x), valor: "" })) };
      avisos.push("Os valores digitados nas parcelas da proposta não cabiam no novo valor e voltaram para a divisão padrão.");
    }
  } else if (Object.keys(asMap(entrada.dados)).length) {
    const x = modelos.ajustarTotal(modelo, entrada.dados, valor);
    entrada.dados = x.dados; resultado = x.resultado;
    if (x.aviso) avisos.push(x.aviso);
  }
  const obs = motivo ? [s(p.obs).trim(), `Valor combinado: ${motivo}`].filter(Boolean).join(" | ").slice(-1000) : p.obs;
  await tx.query("UPDATE precificacoes SET entrada=$1, resultado=$2, preco=$3, margem=$4, obs=$5, atualizado_em=$6 WHERE id=$7",
    [JSON.stringify(entrada), JSON.stringify(resultado), valor, margem, obs, agora, p.id]);
  return { avisos, bloqueado, forma: resultado.forma || entrada.forma, pagamento: entrada.pagamento };
}

// ------------------------------------------------------------------ parcelas
// Reparte `alvo` entre as parcelas em aberto, na mesma proporção de antes; os centavos vão na última.
function repartir(valores, alvo) {
  const soma = valores.reduce((a, v) => a + num(v), 0);
  if (!(soma > 0)) return valores.map(() => 0);
  let usado = 0;
  return valores.map((v, i) => {
    const x = i === valores.length - 1 ? round2(alvo - usado) : round2((alvo * num(v)) / soma);
    usado = round2(usado + x);
    return x;
  });
}

const CAMPO = { instalacao: "venda_valor", manutencao: "venda_valor", preventiva: "venda_valor", seguros: "valor" };
const recebidoAntigo = (tab, r) => {
  if (tab === "seguros") return num(r.recebido);
  const base = num(r.entrada) + num(r.final);
  return (tab === "instalacao" ? Math.max(base, num(r.total_recebido_planilha)) : base) + num(r.recebido_contas);
};
const jaPago = (v, novo) => {
  if (v > novo + 0.005) throw new ApiError(`O cliente já pagou ou tem travado no Financeiro ${brl(v)}: o valor não pode ficar abaixo disso.`);
};

// Devolve o texto do que mudou nas contas a receber.
async function parcelasDoProjeto(tx, tab, r, antes, novo) {
  const links = new Set((await tx.all("SELECT n FROM conc_link WHERE origem=$1 AND ref=$2", [tab, str(r.id)])).map((x) => num(x.n)));
  const rows = await tx.all("SELECT * FROM contas_parcelas WHERE origem=$1 AND ref=$2 ORDER BY n FOR UPDATE", [tab, str(r.id)]);
  const fixa = (x) => truthy(x.baixa_data) || links.has(num(x.n));
  const travado = round2(recebidoAntigo(tab, r) + rows.filter(fixa).reduce((a, x) => a + num(truthy(x.baixa_data) && x.baixa_valor !== null ? x.baixa_valor : x.valor), 0));
  jaPago(travado, novo);
  const abertas = rows.filter((x) => !fixa(x));
  const saldo = round2(novo - travado), saldoAntes = round2(antes - travado), programado = round2(abertas.reduce((a, x) => a + num(x.valor), 0));
  if (!abertas.length) return saldo > 0.005 ? `Contas a receber: ${brl(saldo)} em aberto, sem parcelas programadas` : "Contas a receber: nada em aberto";
  // tudo programado continua tudo programado; o que estava só em parte guarda a mesma parte
  const alvo = programado >= saldoAntes - 0.01 || !(saldoAntes > 0) ? saldo : round2((programado * saldo) / saldoAntes);
  const valores = repartir(abertas.map((x) => x.valor), alvo);
  for (let i = 0; i < abertas.length; i++) {
    const x = abertas[i];
    if (valores[i] > 0.004) await tx.query("UPDATE contas_parcelas SET valor=$1 WHERE origem=$2 AND ref=$3 AND n=$4", [valores[i], tab, str(r.id), x.n]);
    else await tx.query("DELETE FROM contas_parcelas WHERE origem=$1 AND ref=$2 AND n=$3", [tab, str(r.id), x.n]);
  }
  const vivas = valores.filter((v) => v > 0.004);
  return vivas.length ? `Contas a receber: ${vivas.length} parcela(s) em aberto somam ${brl(alvo)}${travado > 0 ? `; ${brl(travado)} já recebidos não mudam` : ""}` : "Contas a receber: nada em aberto";
}

// Preventiva: cada parcela é um boleto em Contínua.
async function boletosDaPreventiva(tx, r, novo) {
  const rows = await tx.all("SELECT * FROM continua WHERE contrato_id=$1 ORDER BY vencimento, id FOR UPDATE", [r.id]);
  if (!rows.length) return null;
  const links = new Set((await tx.all("SELECT ref FROM conc_link WHERE origem='continua'")).map((x) => str(x.ref)));
  const fixo = (x) => s(x.status).trim().toUpperCase() === "PAGO" || truthy(x.nf) || s(x.status_nf).toUpperCase() === "EMITIDA" || links.has(str(x.id));
  const travado = round2(rows.filter(fixo).reduce((a, x) => a + num(x.venda_valor), 0));
  jaPago(travado, novo);
  const abertos = rows.filter((x) => !fixo(x)), alvo = round2(novo - travado);
  if (!abertos.length) {
    if (Math.abs(alvo) > 0.005) throw new ApiError("Todos os boletos deste contrato já foram pagos ou faturados: a diferença precisa ser lançada pelo Financeiro.");
    return null;
  }
  const valores = repartir(abertos.map((x) => x.venda_valor), alvo);
  if (valores.some((v) => !(v > 0))) throw new ApiError("Com esse valor sobraria boleto zerado: ajuste os boletos pelo Financeiro.");
  for (let i = 0; i < abertos.length; i++) await tx.query("UPDATE continua SET venda_valor=$1 WHERE id=$2", [valores[i], abertos[i].id]);
  return `Boletos: ${abertos.length} em aberto somam ${brl(alvo)}`;
}

// ------------------------------------------------------------------ venda e projeto
async function valorNaVenda(tx, dep, quem, ip, venda, novo, mudou, avisos) {
  const tab = s(venda.destino_tab), campo = CAMPO[tab];
  const r = campo && venda.destino_ref ? await tx.one(`SELECT * FROM ${tab} WHERE id=$1 FOR UPDATE`, [venda.destino_ref]) : null;
  if (!r) avisos.push("Esta venda não está ligada a um projeto no Financeiro: por lá o valor continua como estava.");
  else {
    const antes = num(r[campo]), sets = { [campo]: novo };
    // a comissão gravada no projeto segue a mesma porcentagem
    if (tab === "instalacao" && num(r.comissao) > 0 && antes > 0) sets.comissao = round2((num(r.comissao) * novo) / antes);
    const parcelas = tab === "preventiva" ? await boletosDaPreventiva(tx, r, novo) : await parcelasDoProjeto(tx, tab, r, antes, novo);
    const cols = Object.keys(sets);
    await tx.query(`UPDATE ${tab} SET ${cols.map((c, i) => `${c}=$${i + 1}`).join(", ")} WHERE id=$${cols.length + 1}`, [...cols.map((c) => sets[c]), r.id]);
    await dep.registrarTrilha(tx, quem, ip, "alterar", tab, r.id, Object.fromEntries(cols.map((c) => [c, r[c]])), sets);
    if (difere(antes, novo)) mudou.push(`Projeto no Financeiro: ${brl(antes)} para ${brl(novo)}`);
    if ("comissao" in sets && difere(r.comissao, sets.comissao)) mudou.push(`Comissão: ${brl(r.comissao)} para ${brl(sets.comissao)}`);
    if (parcelas && difere(antes, novo)) mudou.push(parcelas);
    const nota = await tx.one("SELECT COUNT(*) AS n FROM fiscal_notas WHERE vinc_tab=$1 AND vinc_ref=$2 AND status IN ('pronta','enviada','autorizada','emitida_fora')", [tab, r.id]);
    if (num(nota.n) > 0 || /EMITIDA/.test(s(r.status_nf).toUpperCase().replace("NÃO EMITIDA", ""))) avisos.push("Este projeto já tem nota fiscal: a nota não muda. Confira com o fiscal se precisa corrigir.");
  }
  // resumo das parcelas guardado na venda
  const salvas = r && tab !== "preventiva" ? await tx.all("SELECT * FROM contas_parcelas WHERE origem=$1 AND ref=$2 ORDER BY n", [tab, str(r.id)]) : [];
  let forma = venda.forma, lista = [];
  try { lista = asList(JSON.parse(s(venda.forma) || "[]")); } catch { /* venda antiga */ }
  if (salvas.length) forma = JSON.stringify(salvas.map((x) => ({ tipo: x.tipo === "entrada" ? "entrada" : "parcela", valor: num(x.valor), data_prevista: x.data_prevista, forma: x.forma, conta_id: x.conta_id, obs: x.obs })));
  else if (lista.length) { const v = repartir(lista.map((x) => asMap(x).valor), novo); forma = JSON.stringify(lista.map((x, i) => ({ ...asMap(x), valor: v[i] }))); }
  await tx.query("UPDATE vendas SET valor=$1, forma=$2 WHERE id=$3", [novo, forma, venda.id]);
  await dep.registrarTrilha(tx, quem, ip, "alterar", "vendas", venda.id, { valor: venda.valor }, { valor: novo });
  if (difere(venda.valor, novo)) mudou.push(`Venda nº ${venda.id}: ${brl(venda.valor)} para ${brl(novo)}`);
}

// ------------------------------------------------------------------ a troca
// dep: o que vive no crm.js { historico, registrarTrilha, agoraIso, GESTAO }.
async function alterarValor(dep, ctx, quem, ip, rid, d0) {
  const d = asMap(d0), valor = round2(num(d.valor)), motivo = s(d.motivo).trim().slice(0, 300);
  if (!(valor > 0) || valor > 1e9) throw new ApiError("Informe o valor combinado com o cliente.");
  const mudou = [], avisos = [];
  let precisa = false;
  try {
    await transacao(async (tx) => {
      const o = await tx.one("SELECT * FROM crm_oportunidades WHERE id=$1 FOR UPDATE", [rid]);
      if (!o) throw new ApiError("Registro não encontrado.");
      if (o.etapa === "PERDIDO") throw new ApiError("Oportunidade perdida: reabra antes de mudar o valor.");
      const venda = await tx.one("SELECT * FROM vendas WHERE oportunidade_id=$1 ORDER BY id DESC LIMIT 1 FOR UPDATE", [rid]);
      const vendida = !!venda || o.etapa === "GANHO";
      if (vendida && !dep.GESTAO.includes(ctx.papel)) throw new ApiError("Depois da venda, só o administrador ou o financeiro muda o valor.", 403);
      const agora = dep.agoraIso();
      const p = await propostaAtual(tx, rid, venda ? venda.tipo : o.tipo, venda && venda.id_projeto);
      const antes = venda ? num(venda.valor) : num(o.valor_estimado);
      if (p && difere(p.preco, valor)) {
        const r = await valorNaProposta(tx, p, valor, dep.agoraTxt(), motivo);
        avisos.push(...r.avisos);
        mudou.push(`Proposta ${s(p.numero_proposta) || `nº ${p.id}`}: ${brl(p.preco)} para ${brl(valor)}`);
        if (r.bloqueado && motivo.length < MOTIVO_MINIMO) {
          precisa = true;
          if (!d.simular) throw new ApiError("Com esse valor o lucro fica abaixo do mínimo: escreva o motivo da exceção (10 letras ou mais) para salvar.");
        }
        const c = modeloDe(p) === "LE" ? await require("./contrato").valorNoContrato(tx, p, valor, r) : null;
        if (c) { mudou.push(`Contrato ${c.numero}: novo valor e pagamento`); avisos.push("O contrato já tinha sido gerado: confira o pagamento, gere o arquivo de novo e colha a assinatura."); }
        avisos.push("Gere de novo o PDF da proposta para o cliente receber com o novo valor.");
        await dep.registrarTrilha(tx, quem, ip, "alterar", "precificacoes", p.id, { preco: p.preco }, { preco: valor, motivo: motivo || null });
      }
      if (difere(o.valor_estimado, valor)) mudou.unshift(`CRM, funil e relatórios de venda: ${num(o.valor_estimado) > 0 ? `${brl(o.valor_estimado)} para ` : ""}${brl(valor)}`);
      if (venda) await valorNaVenda(tx, dep, quem, ip, venda, valor, mudou, avisos);
      else if (vendida) avisos.push("Venda antiga, sem ligação com o projeto: no Financeiro o valor continua como estava.");
      if (!mudou.length) throw new Simulacao();   // já está assim em todos os lugares: não grava nada
      await tx.query("UPDATE crm_oportunidades SET valor_estimado=$1, atualizado_em=$2 WHERE id=$3", [valor, agora, rid]);
      await dep.registrarTrilha(tx, quem, ip, "alterar", "crm_oportunidades", rid, { valor_estimado: o.valor_estimado }, { valor_estimado: valor });
      await dep.historico(tx, ctx, rid, "Valor", `Valor combinado com o cliente: ${antes > 0 ? `${brl(antes)} → ` : ""}${brl(valor)}${motivo ? ` (${motivo})` : ""}`);
      if (d.simular) throw new Simulacao();
    });
  } catch (e) { if (!(e instanceof Simulacao)) throw e; }
  return { valor, mudou, avisos: [...new Set(avisos)], precisa_motivo: precisa };
}

// Proposta salva na etapa 3: preenche o valor da oportunidade que está vazio e, se ele vinha desta proposta, continua acompanhando.
async function seguirProposta(tx, oportId, antes, agora) {
  if (!oportId || agora.status === "PERDIDO") return;
  const o = await tx.one("SELECT etapa, valor_estimado FROM crm_oportunidades WHERE id=$1 FOR UPDATE", [oportId]);
  if (!o || ["GANHO", "PERDIDO"].includes(o.etapa) || !(num(agora.preco) > 0)) return;
  const atual = num(o.valor_estimado), daqui = antes && antes.status !== "RASCUNHO" && Math.abs(atual - num(antes.preco)) < 0.009;
  if ((atual > 0 && !daqui) || Math.abs(atual - num(agora.preco)) < 0.005) return;
  await tx.query("UPDATE crm_oportunidades SET valor_estimado=$1 WHERE id=$2", [round2(num(agora.preco)), oportId]);
}

module.exports = { alterarValor, aplicarCombinado, valorNaProposta, seguirProposta, repartir };
