"use strict";
// Trocar o vendedor depois da venda (30/12/2026, pedido do usuário): quem preenche nem sempre é quem vendeu.
// Muda na oportunidade, na venda e no projeto do Financeiro, na mesma transação; comissão, ranking, metas e
// bônus são calculados pelo vendedor do projeto e acompanham.
const { transacao } = require("../core/database");
const { ApiError } = require("../core/auth-util");
const { s, str, asMap } = require("./_util");
const comercial = require("./comercial");

const TABS = ["instalacao", "manutencao", "preventiva", "seguros"];
const brl = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\u00a0/g, " ");
const igual = (a, b) => s(a).trim() === s(b).trim();
class Simulacao extends Error {}   // desfaz a transação da prévia

// a venda como Relatórios › Comercial enxerga (a comissão sai daqui)
async function noComercial(tx, tab, id) {
  const l = await comercial.vendasComercial(null, null, tx);
  return l.find((v) => v.tab === (tab === "preventiva" ? "continua" : tab) && Number(v.id) === Number(id)) || null;
}

// dep: o que vive no crm.js { historico, registrarTrilha, agoraIso, GESTAO, vendedorValido }.
async function alterarVendedor(dep, ctx, quem, ip, rid, d0) {
  const d = asMap(d0), mudou = [], avisos = [];
  let nome = null;
  try {
    await transacao(async (tx) => {
      const o = await tx.one("SELECT * FROM crm_oportunidades WHERE id=$1 FOR UPDATE", [rid]);
      if (!o) throw new ApiError("Registro não encontrado.");
      const venda = await tx.one("SELECT * FROM vendas WHERE oportunidade_id=$1 ORDER BY id DESC LIMIT 1 FOR UPDATE", [rid]);
      if (!venda && o.etapa !== "GANHO") throw new ApiError("Antes da venda, troque o vendedor nos dados da oportunidade.");
      if (!dep.GESTAO.includes(ctx.papel)) throw new ApiError("Depois da venda, só o administrador ou o financeiro troca o vendedor.", 403);
      if (s(d.vendedor).trim() === "") throw new ApiError("Escolha o vendedor.");
      nome = await dep.vendedorValido(ctx, tx, d.vendedor);
      const troca = async (tab, r) => {
        await tx.query(`UPDATE ${tab} SET vendedor=$1 WHERE id=$2`, [nome, r.id]);
        await dep.registrarTrilha(tx, quem, ip, "alterar", tab, r.id, { vendedor: r.vendedor }, { vendedor: nome });
      };
      const de = (x) => s(x).trim() || "sem vendedor";
      if (!igual(o.vendedor, nome)) { await troca("crm_oportunidades", o); mudou.push(`CRM: ${de(o.vendedor)} para ${nome}`); }
      if (venda && !igual(venda.vendedor, nome)) { await troca("vendas", venda); mudou.push(`Venda nº ${venda.id}: ${de(venda.vendedor)} para ${nome}`); }
      const tab = venda && TABS.includes(s(venda.destino_tab)) ? venda.destino_tab : null;
      const r = tab && venda.destino_ref ? await tx.one(`SELECT * FROM ${tab} WHERE id=$1 FOR UPDATE`, [venda.destino_ref]) : null;
      if (!r) avisos.push("Esta venda não está ligada a um projeto no Financeiro: troque o vendedor também no projeto, por lá, para a comissão e o ranking acompanharem.");
      else {
        const antes = await noComercial(tx, tab, r.id);
        const boletos = tab === "preventiva" ? (await tx.all("SELECT id, vendedor FROM continua WHERE contrato_id=$1 ORDER BY id FOR UPDATE", [r.id])).filter((b) => !igual(b.vendedor, nome)) : [];
        for (const b of boletos) await troca("continua", b);
        if (!igual(r.vendedor, nome)) { await troca(tab, r); mudou.push(`Projeto no Financeiro: ${de(r.vendedor)} para ${nome}`); }
        if (boletos.length) mudou.push(`Boletos do contrato: ${boletos.length} passam para ${nome}`);
        const depois = await noComercial(tx, tab, r.id);
        if (antes && depois && !igual(antes.vendedor, depois.vendedor)) {
          mudou.push(`Comissão: ${brl(antes.comissao)} de ${antes.vendedor} passa a ${brl(depois.comissao)} de ${depois.vendedor}`);
          mudou.push("Ranking, metas e bônus: a venda passa a contar para o novo vendedor, na data em que foi feita");
          if (depois.comissao_digitada) avisos.push("A comissão deste projeto foi digitada: o valor continua o mesmo.");
          avisos.push(`Se a comissão já foi paga a ${antes.vendedor}, acerte o pagamento no Financeiro.`);
        }
      }
      if (!mudou.length) throw new Simulacao();   // já está assim em todos os lugares
      await tx.query("UPDATE crm_oportunidades SET atualizado_em=$1 WHERE id=$2", [dep.agoraIso(), rid]);
      await dep.historico(tx, ctx, rid, "Vendedor", `Vendedor trocado depois da venda: ${de(igual(o.vendedor, nome) && venda ? venda.vendedor : o.vendedor)} → ${str(nome)}`);
      if (d.simular) throw new Simulacao();
    });
  } catch (e) { if (!(e instanceof Simulacao)) throw e; }
  return { vendedor: nome, mudou, avisos };
}

module.exports = { alterarVendedor };
