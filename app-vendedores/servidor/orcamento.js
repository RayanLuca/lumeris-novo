"use strict";
// Regras do app de orçamentos. O preço é sempre o do cálculo do ERP; daqui só saem para o celular os campos
// escolhidos um a um (nunca custo, margem, lucro, comissão ou piso).
const crypto = require("crypto");
const { ErroApp } = require("./erp");
const { materialReal } = require("./referencia");
const { cobrar, parcela, taxaParaErp, escolher } = require("./cartao");
const Pagamento = require("./pagamento");

const TELHADOS = ["Colonial", "Fibrocimento", "Metálico", "Laje", "Solo", "Carport"];
const FORMAS = { avista: "À vista, PIX ou boleto", financiamento: "Financiamento", cartao: "Cartão" };
const DIVIDIDO = "dividido";   // mais de uma forma: as partes vêm em d.partes
const ORIGEM = "App de vendedores";
const DESCONTO_MAX = 50, DIAS_RETORNO = 2;
const FECHADAS = ["GANHO", "PERDIDO"], ANTES_DA_PROPOSTA = ["LEAD", "CONTATO", "VISITA"];

const num = (v) => { const x = Number(v); return v === null || v === undefined || v === "" || !Number.isFinite(x) ? 0 : x; };
const r2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
const txt = (v, max = 200) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const digitos = (v) => String(v ?? "").replace(/\D/g, "");
const chave = (v) => txt(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const fone = (v) => { const d = digitos(v); return d.length > 11 && d.startsWith("55") ? d.slice(2) : d; };
// o mesmo telefone com ou sem o nono dígito
const mesmoFone = (a, b) => { const x = fone(a), y = fone(b); return x.length >= 10 && y.length >= 10 && x.slice(0, 2) === y.slice(0, 2) && x.slice(-8) === y.slice(-8); };
const brl = (v) => num(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\u00a0/g, " ");
const hoje = (soma = 0) => new Date(Date.now() - 3 * 3600e3 + soma * 864e5).toISOString().slice(0, 10);   // horário de Brasília

// ------------------------------------------------------------------ kits
const telhadoDe = (estrutura) => TELHADOS.find((t) => chave(estrutura).startsWith(chave(t).slice(0, 6))) || "";
const kitPublico = (k) => ({ id: k.id, modulos: k.modulo_qtd, potencia_wp: k.modulo_wp, marca: txt(k.modulo_marca, 60),
  kwp: k.kwp, geracao_mes: k.geracao_mes, inversor_kw: k.inversor_kw });
/** Um kit por tamanho: o do telhado pedido, se houver; senão o mais novo daquele tamanho. */
function kitsPorTamanho(kits, telhado) {
  const m = new Map();
  for (const k of kits.filter((x) => x.ativo !== false && num(x.modulo_qtd) > 0)) {
    const t = `${k.modulo_qtd}x${k.modulo_wp}`, a = m.get(t);
    const nota = (x) => (telhadoDe(x.estrutura) === telhado ? 1e9 : 0) + num(x.id);
    if (!a || nota(k) > nota(a)) m.set(t, k);
  }
  return [...m.values()].sort((a, b) => a.kwp - b.kwp);
}
function sugerir(kits, { consumo, telhado }) {
  const c = num(consumo);
  if (!(c >= 30 && c <= 100000)) throw new ErroApp("Informe o consumo médio por mês, em kWh.");
  if (!TELHADOS.includes(telhado)) throw new ErroApp("Escolha o tipo de telhado.");
  const lista = kitsPorTamanho(kits, telhado);
  if (!lista.length) throw new ErroApp("Nenhum kit ativo no cadastro do ERP. Avise o gestor.");
  const i = lista.findIndex((k) => num(k.geracao_mes) >= c);
  return { acima_do_maior: i < 0, maior_kwp: lista[lista.length - 1].kwp, sugerido: i < 0 ? null : lista[i].id, kits: lista.map(kitPublico) };
}

// ------------------------------------------------------------------ preço
function entradaDaProposta(d, kit, padrao, config, valorCombinado) {
  const inversores = Array.isArray(kit.inversores) ? kit.inversores : [];
  const zero = { venda: "", custo: "" };
  return {
    cliente: txt(d.nome) || "Orçamento", empresa: d.empresa || "LUMERIS", cidade: txt(d.cidade, 80),
    kit_pronto: "sim", kit_id: String(kit.id), modulos: kit.modulo_qtd, wp: kit.modulo_wp, inversor_kw: kit.inversor_kw,
    kit: kit.custo_final,
    kit_snap: { id: kit.id, nome: kit.nome, modulo_marca: kit.modulo_marca, inversores, estrutura: d.telhado, cabos: kit.cabos, inclusos: kit.inclusos,
      garantia_modulo: kit.garantia_modulo, garantia_inversor: kit.garantia_inversor, garantia_servico: kit.garantia_servico,
      padrao_entrada: kit.padrao_entrada, modulo_bifacial: kit.modulo_bifacial, baterias: kit.baterias || [], fornecedor: kit.fornecedor || {},
      preco_promocional: kit.preco_promocional, custo: kit.custo, frete: kit.frete || 0, seguro: kit.seguro || 0, custo_final: kit.custo_final },
    // o lucro vem da Configuração de propostas, não da última proposta salva por outra pessoa
    equipe: "Terceirizada", lucro_pct: num(config.lucro_padrao) || padrao.lucro_pct, comissao_pct: "", km: "", instalacao: "", material: "", art: "",
    validade_dias: padrao.validade_dias, forma: d.forma === DIVIDIDO ? "avista" : d.forma, taxa_cartao: d.forma === "cartao" ? padrao.taxa_cartao : "",
    tarifa: padrao.tarifa, payback_max: padrao.payback_max, pagamento: null, prazo_instalacao_dias: "",
    adicionais: { monitoramento: { ...zero }, seguro: { ...zero }, preventiva: { ...zero } },
    valor_combinado: valorCombinado || "", valor_combinado_opcao: valorCombinado ? "completa" : "",
  };
}
function conferir(d) {
  if (!TELHADOS.includes(d.telhado)) throw new ErroApp("Escolha o tipo de telhado.");
  if (d.forma !== DIVIDIDO && !Object.prototype.hasOwnProperty.call(FORMAS, d.forma)) throw new ErroApp("Escolha a forma de pagamento.");
  if (!txt(d.cidade)) throw new ErroApp("Informe a cidade: ela entra no preço.");
  const pct = num(d.desconto), valor = d.valor === undefined || d.valor === null || d.valor === "" ? 0 : Number(d.valor);
  if (!(valor >= 0 && valor < 1e8)) throw new ErroApp("Confira o valor digitado.");
  if (!(pct >= 0 && pct <= DESCONTO_MAX)) throw new ErroApp(`O desconto vai de 0 a ${DESCONTO_MAX}%.`);
  return { pct, valor: r2(valor) };
}
/** Calcula no ERP. `publico` é o que vai ao celular; `entrada` fica no servidor. */
/** `apoio`: { ref: material real dos projetos, cartao: taxas por parcela }. */
async function precificar(chamar, d, { ref = null, cartao = null } = {}) {
  const { pct, valor } = conferir(d);
  const [kits, base, cfg] = await Promise.all([chamar("GET", "kits?ativos=1"), chamar("GET", "precificacao"), chamar("GET", "precificacao/config")]);
  const kit = kits.find((k) => Number(k.id) === Number(d.kit_id) && k.ativo !== false);
  if (!kit) throw new ErroApp("Este kit saiu do cadastro. Volte e escolha outro.");
  const config = cfg.valores || {};
  let entrada = entradaDaProposta(d, kit, base.padrao || {}, config);
  const vezes = d.forma === "cartao" && cartao ? escolher(cartao, d.parcelas) : null;
  if (vezes) entrada.taxa_cartao = "";   // entra no fim, com o preço à vista já fechado
  // o ERP recusa o mesmo envio em menos de 10 s; o cálculo só consulta, então cada um leva uma marca própria
  const calcular = (e) => chamar("POST", "precificacao/calcular", { ...e, consulta: crypto.randomUUID() });
  let res = await calcular(entrada);
  // material: o real de projetos parecidos, quando for maior que o da regra do ERP
  const real = materialReal(ref, num(kit.modulo_qtd)), material = real && real.valor > num(res.custos && res.custos.material) ? real.valor : "";
  if (material) { entrada.material = material; res = await calcular(entrada); }
  const tabela = num(res.opcoes && res.opcoes.completa && res.opcoes.completa.preco);
  if (!(tabela > 0)) throw new ErroApp("O ERP não devolveu o preço deste kit. Avise o gestor.", 502);
  // valor digitado pelo vendedor vale no lugar do calculado; abaixo do mínimo o ERP só avisa
  const combinado = valor || (pct > 0 ? r2(tabela * (1 - pct / 100)) : 0), mudou = combinado > 0 && Math.abs(combinado - tabela) > 0.005;
  if (mudou) {
    entrada = entradaDaProposta(d, kit, base.padrao || {}, config, combinado);
    entrada.material = material;
    if (vezes) entrada.taxa_cartao = "";
    res = await calcular(entrada);
  }
  let op = res.opcoes.completa; const imposto = num(res.taxas && res.taxas.total);
  // o ERP embute a taxa no preço antes de arredondar: refaz esse número pela margem, para o preço gravado lá não diferir em um centavo
  const kitCusto = num(res.custos && res.custos.kit), bruto = (num(res.custo_direto) - imposto * kitCusto) / (1 - num(res.comissao_pct) - imposto - num(res.sugerido && res.sugerido.margem)), exato = Math.abs(bruto - num(op.preco)) < 0.01 ? bruto : num(op.preco);
  const avista = num(op.preco), noCartao = vezes ? parcela(vezes[0], cobrar(avista, vezes[1])) : null;
  if (vezes && vezes[1] > 0) {
    entrada.taxa_cartao = taxaParaErp(exato, noCartao.total, imposto);
    res = await calcular(entrada); op = res.opcoes.completa;
    if (Math.abs(num(op.preco) - avista) > 0.001 || Math.abs(num(op.preco_cliente) - noCartao.total) > 0.001) throw new ErroApp("O preço no cartão não fechou com o ERP. Avise o gestor.", 502);
  }
  const divisao = d.forma === DIVIDIDO ? Pagamento.dividir(d.partes, avista, cartao) : null;
  if (divisao && !divisao.falta) entrada.pagamento = Pagamento.paraErp(divisao.itens, brl);
  return { entrada, kit, divisao, taxa_cartao: vezes ? vezes[1] : 0, material_de: material ? real.projetos : 0, publico: {
    kit: kitPublico(kit), telhado: d.telhado, telhado_do_kit: telhadoDe(kit.estrutura) || txt(kit.estrutura, 60),
    preco_tabela: tabela, desconto: valor ? (combinado < tabela ? r2((1 - combinado / tabela) * 100) : 0) : pct, valor_editado: valor > 0 && mudou, preco: num(op.preco),
    preco_cartao: d.forma === "cartao" && !vezes && num(op.preco_cliente) > num(op.preco) + 0.005 ? num(op.preco_cliente) : null,
    parcelas: vezes ? cartao.taxas.map(([n, taxa]) => parcela(n, cobrar(avista, taxa))) : null,
    parcela: noCartao, taxa_exemplo: !!((vezes || (divisao && divisao.itens.some((x) => x.parcela))) && cartao.exemplo),
    divisao: divisao && { falta: divisao.falta, total: divisao.total, itens: divisao.itens.map(({ taxa, ...x }) => x) },
    sem_taxa_cartao: !!(divisao && divisao.sem_taxa) || d.forma === "cartao" && !vezes && !(num(entrada.taxa_cartao) > 0),
    abaixo_do_minimo: op.trava === "BLOQUEADO", economia_mes: r2(num(res.valor && res.valor.economia_ano) / 12), validade_dias: num(entrada.validade_dias) || 3,
  } };
}

// ------------------------------------------------------------------ cliente
const opPublica = (o) => ({ id: o.id, numero: o.codigo_projeto || o.numero || "", cliente: o.cliente_nome, cidade: o.cidade || "", etapa: o.etapa,
  valor: o.valor_estimado === null || o.valor_estimado === undefined ? null : num(o.valor_estimado), orcamentos: num(o.simulacoes), criado_em: String(o.criado_em || "").slice(0, 10) });
function dadosCliente(d) {
  const nome = txt(d.nome), whatsapp = fone(d.whatsapp);
  if (chave(nome).length < 3) throw new ErroApp("Informe o nome do cliente.");
  if (whatsapp.length < 10 || whatsapp.length > 11) throw new ErroApp("Informe o WhatsApp com DDD.");
  return { nome, whatsapp };
}
/** "Maria Souza" e "Maria Aparecida Souza": todas as palavras do nome menor, com duas no mínimo, estão no maior. */
const nomeParecido = (a, b) => {
  const p = [a, b].map((v) => chave(v).split(/\s+/).filter((x) => x.length > 2)).sort((x, y) => x.length - y.length);
  return p[0].length > 1 && p[0].every((x) => p[1].includes(x));
};
/** Quem já existe com o mesmo nome ou WhatsApp: oportunidades em aberto do vendedor e cadastro de clientes. */
async function repetidos(chamar, d) {
  const { nome, whatsapp } = dadosCliente(d);
  const igual = (n, f) => chave(n) === chave(nome) || mesmoFone(f, whatsapp);
  const [ops, clientes] = await Promise.all([chamar("GET", "crm/oportunidades"), chamar("GET", "fiscal/tomadores?todos=1")]);
  return {
    oportunidades: ops.filter((o) => !FECHADAS.includes(o.etapa) && o.tipo === "instalacao" && (igual(o.cliente_nome, o.telefone) || nomeParecido(o.cliente_nome, nome))).slice(0, 3).map(opPublica),
    cadastros: clientes.filter((c) => igual(c.nome, c.telefone)).slice(0, 3).map((c) => ({ id: c.id, nome: c.nome, cidade: c.municipio || c.cidade || "" })),
  };
}

// ------------------------------------------------------------------ gravação
async function garantirOportunidade(chamar, d, extra) {
  const { nome, whatsapp } = dadosCliente(d), cidade = txt(d.cidade, 80);
  if (d.oportunidade_id) {
    const o = await chamar("GET", `crm/oportunidades/${Number(d.oportunidade_id)}`);
    if (FECHADAS.includes(o.etapa)) throw new ErroApp("Esta oportunidade já foi encerrada no CRM. Comece um orçamento novo.");
    const falta = { ...(o.telefone ? {} : { telefone: whatsapp }), ...(o.cidade ? {} : { cidade }), ...extra };
    delete falta.obs;   // não apaga a observação que já está no CRM
    return Object.keys(falta).length ? chamar("PUT", `crm/oportunidades/${o.id}`, falta) : o;
  }
  // a internet caiu depois de gravar e antes da resposta: a nova tentativa continua na oportunidade que já nasceu
  const ja = (await chamar("GET", "crm/oportunidades")).find((o) => o.origem === ORIGEM && !FECHADAS.includes(o.etapa) && String(o.criado_em || "").slice(0, 10) === hoje()
    && chave(o.cliente_nome) === chave(nome) && mesmoFone(o.telefone, whatsapp));
  if (ja) return { ...await chamar("PUT", `crm/oportunidades/${ja.id}`, { cidade, ...extra }), retomada: true };
  return chamar("POST", "crm/oportunidades", { cliente_nome: nome, ...(d.cliente_id ? { cliente_id: Number(d.cliente_id) } : {}), telefone: whatsapp, cidade,
    origem: ORIGEM, tipo: "instalacao", empresa: "LUMERIS", etapa: "LEAD", ...extra });
}
/** Passo que não pode derrubar o orçamento já gravado: se falhar, vira aviso na tela. */
async function tentar(avisos, mensagem, fn) { try { return await fn(); } catch (e) { if (e.status === 401) throw e; avisos.push(`${mensagem} (${e.message})`); return null; } }

async function guardarConta(chamar, op, d, avisos) {
  const c = d.conta && typeof d.conta === "object" ? d.conta : null, media = Math.round(num(d.consumo));
  if (c && d.conta_nova) {
    await tentar(avisos, "Os dados da conta de energia não foram gravados.", () => chamar("PUT", `crm/oportunidades/${op.id}/conta-energia`,
      { conta: c, completar_cadastro: chave(c.titular) === chave(op.cliente_nome) }));
  } else if (!op.conta_energia && media > 0) {
    // sem fatura lida: o gráfico da proposta usa o consumo médio informado
    await tentar(avisos, "O consumo não foi gravado no CRM.", () => chamar("PUT", `crm/oportunidades/${op.id}/conta-energia`, { conta: { consumo: Array(12).fill(media) } }));
  }
  if (d.arquivo && d.arquivo.base64) {
    await tentar(avisos, "A conta de energia não foi anexada.", () => chamar("POST", `crm/oportunidades/${op.id}/anexos`,
      { categoria: "conta_energia", nome: txt(d.arquivo.nome, 120) || "conta-de-energia.jpg", base64: String(d.arquivo.base64) }));
  }
}
const RETORNO = "Retornar ao cliente sobre o orçamento enviado";
async function marcarTarefa(chamar, op, avisos, descricao = RETORNO) {
  const abertas = (await chamar("GET", `crm/oportunidades/${op.id}/atividades`)).filter((a) => !a.feito_em && String(a.descricao || "") === descricao);
  if (abertas.length) return abertas[0].data;
  let erro = null;
  for (let k = 0; k < 4; k++) {        // agenda travada no dia: tenta o seguinte
    const data = hoje(DIAS_RETORNO + k);
    if (new Date(`${data}T12:00:00Z`).getUTCDay() === 0) continue;
    try { await chamar("POST", `crm/oportunidades/${op.id}/atividades`, { tipo: "Tarefa", tarefa: true, data, descricao }); return data; }
    catch (e) { if (e.status === 401) throw e; erro = e; }
  }
  if (erro) avisos.push(`A tarefa não foi criada (${erro.message})`);
  return null;
}
const avisarGestor = (chamar, op, titulo, texto) => chamar("POST", "avisos",
  { titulo: txt(titulo, 200), texto, setor: "COMERCIAL", ref_tipo: "crm_oportunidades", ref_id: op.id });

const pctBR = (t) => `${(t * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
/** Gera o orçamento: oportunidade com ID, conta de energia, proposta, etapa, tarefa de retorno e aviso de valor baixo. */
async function gerar(chamar, d, quem, apoio) {
  dadosCliente(d);
  const p = await precificar(chamar, d, apoio), avisos = [];
  if (p.divisao && p.divisao.falta) throw new ErroApp(p.divisao.falta);
  const total = p.divisao ? p.divisao.total : p.publico.parcela ? p.publico.parcela.total : p.publico.preco, x = p.publico.parcela;
  if (Math.abs(num(d.preco_visto) - total) > 0.009) throw new ErroApp("O preço mudou no ERP desde a última conferência. Confira o novo valor.", 409, { preco: p.publico });
  const op = await garantirOportunidade(chamar, d, { modulos: p.kit.modulo_qtd, potencia_kwp: p.kit.kwp });
  try {
    const outroTelhado = p.publico.telhado_do_kit !== d.telhado;
    const obs = [`Feito no app de vendedores por ${quem}.`, `Consumo informado: ${Math.round(num(d.consumo))} kWh/mês. Telhado: ${d.telhado}.`,
      p.material_de ? `Material pelo custo real de ${p.material_de} projetos parecidos.` : "", x ? `Cartão em ${x.vezes}x de ${brl(x.valor)}, total ${brl(x.total)}, taxa da operadora ${pctBR(p.taxa_cartao)}.${p.publico.taxa_exemplo ? " Taxa de EXEMPLO, não usar com cliente." : ""}` : "",
      p.divisao ? `Pagamento dividido: ${Pagamento.resumo(p.divisao.itens, brl, pctBR)}. Total para o cliente: ${brl(p.divisao.total)}.` : "", p.publico.sem_taxa_cartao ? "Cartão sem taxa incluída: a taxa está zerada no ERP." : "",
      outroTelhado ? `Preço pelo kit de estrutura ${p.publico.telhado_do_kit}: conferir a estrutura para ${d.telhado}.` : "", p.publico.valor_editado ? `Valor digitado pelo vendedor: ${brl(p.publico.preco)}. Calculado: ${brl(p.publico.preco_tabela)}.` : p.publico.desconto ? `Desconto de ${p.publico.desconto}% sobre ${brl(p.publico.preco_tabela)}.` : ""].filter(Boolean).join(" ");
    const entrada = { ...p.entrada, cliente: op.cliente_nome, empresa: op.empresa || "LUMERIS" };
    const corpo = { entrada, opcao: "completa", status: "ABERTO", obs, oportunidade_id: op.id };
    // o orçamento a atualizar tem de ser desta oportunidade (o ERP já conferiu que ela é do vendedor)
    const daqui = d.orcamento_id || op.retomada ? (await chamar("GET", `crm/oportunidades/${op.id}/simulacoes`)).filter((s) => s.modelo === "LE" && s.status === "ABERTO") : [];
    const alvo = op.retomada ? daqui[0] : daqui.find((s) => Number(s.id) === Number(d.orcamento_id));
    const salvo = alvo ? await chamar("PUT", `precificacao/orcamentos/${alvo.id}`, corpo) : await chamar("POST", "precificacao/orcamentos", corpo);
    // daqui para baixo nada impede o orçamento: uma nova tentativa não repete anexo nem tarefa
    await guardarConta(chamar, op, d, avisos);
    if (ANTES_DA_PROPOSTA.includes(op.etapa)) await tentar(avisos, "A etapa não mudou no CRM.", () => chamar("PUT", `crm/oportunidades/${op.id}`, { etapa: "PROPOSTA" }));
    const retorno = await tentar(avisos, "A tarefa de retorno não foi criada.", () => marcarTarefa(chamar, op, avisos));
    let gestorAvisado = false;
    if (p.publico.abaixo_do_minimo || outroTelhado) {
      const motivo = [p.publico.abaixo_do_minimo ? `${brl(p.publico.preco)}, abaixo do valor mínimo` : "", outroTelhado ? `telhado ${d.telhado} com preço do kit ${p.publico.telhado_do_kit}` : ""].filter(Boolean).join("; ");
      gestorAvisado = !!(await tentar(avisos, "O gestor não recebeu o aviso no ERP.", () => avisarGestor(chamar, op, `Conferir orçamento do app: ${op.cliente_nome}`,
        `${op.numero || ""} feito por ${quem}: ${motivo}.`)));
    }
    return { oportunidade_id: op.id, orcamento_id: salvo.id, numero: op.numero || "", cliente: op.cliente_nome, preco: p.publico, retorno, gestor_avisado: gestorAvisado, avisos };
  } catch (e) {
    // a oportunidade já existe: o celular guarda o número dela e a nova tentativa continua nela, sem repetir
    e.extra = { ...(e.extra || {}), oportunidade_id: op.id };
    throw e;
  }
}
/** Consumo acima do maior kit: vira pedido ao gestor, sem preço. */
async function pedirAoGestor(chamar, d, quem) {
  const avisos = [], consumo = Math.round(num(d.consumo));
  if (!(consumo > 0)) throw new ErroApp("Informe o consumo médio por mês, em kWh.");
  if (!txt(d.cidade)) throw new ErroApp("Informe a cidade.");
  const obs = `Pedido pelo app de vendedores (${quem}): consumo de ${consumo} kWh/mês, telhado ${txt(d.telhado, 40)}. Acima do maior kit cadastrado: montar o orçamento.`;
  const op = await garantirOportunidade(chamar, d, { obs });
  try {
    await avisarGestor(chamar, op, `Orçamento grande para montar: ${op.cliente_nome}`, `${op.numero || ""}. ${obs}`);
    await guardarConta(chamar, op, d, avisos);
  } catch (e) { e.extra = { oportunidade_id: op.id }; throw e; }
  return { oportunidade_id: op.id, numero: op.numero || "", cliente: op.cliente_nome, avisos };
}

module.exports = { TELHADOS, FORMAS, PARTES: Pagamento.PARTES, sugerir, precificar, repetidos, gerar, pedirAoGestor, opPublica, FECHADAS, txt, num, r2, brl, chave, fone, hoje, tentar, avisarGestor, marcarTarefa };
