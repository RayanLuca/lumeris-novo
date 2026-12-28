"use strict";
// Lista de projetos do Controle de presença sem repetir a mesma obra (28/12/2026).
// O mesmo serviço pode estar no Financeiro e também como cópia de um cadastro antigo do site (código interno APP1-…),
// às vezes várias vezes. Aqui a lista mostra um só. Nada é apagado: o repetido fica com `oculto` e `igual_a`, para a
// marcação antiga continuar com nome, e o nome dele serve na busca (`outros_nomes`).
//
// É o mesmo quando:
//   1. o código é o mesmo (número, mês e ano) e o nome tem alguma palavra em comum; ou
//   2. um dos dois é cópia do site e: tem o mesmo número e duas palavras do nome; ou o mesmo valor e duas palavras do
//      nome; ou é cópia sem valor com o nome igual ao de outra cópia.
// Contrato de preventiva nunca some: a renovação é outro contrato, e a vigência aparece no nome.
const { extrairCodigoProjeto } = require("./api/projeto-codigo");

const texto = (v) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
const norm = (v) => texto(v).replace(/[^A-Z0-9]/g, "");
const GENERICAS = new Set(("USINA CASA PREDIO TROCA PAINEL GERAL INVERSOR PLACA PLACAS CABO CABOS SOLAR SEGURO SISTEMA COMPLETO COMPLETA PREVENTIVA " +
  "ANUAL MANUTENCAO RETIRADA HIBRIDO CPFL REDE TICKET ENGENHARIA COMERCIO LTDA CLIENTE CONTRATO DOS DAS SEM COM").split(" "));
const palavras = (v) => new Set((texto(v).match(/[A-Z]{3,}/g) || []).filter((p) => !GENERICAS.has(p)));
const comuns = (a, b) => [...a].filter((p) => b.has(p)).length;

function ficha(p) {
  const e = extrairCodigoProjeto(p.codigo, p.cliente);
  const m = /^\s*([A-Z]+)[\s-]*(\d+)\s*-\s*(\d{1,2})\s*-\s*(\d{2,4})/.exec(texto(e.codigo));
  return {
    ...p, codigoLimpo: e.codigo, nome: e.nome, doSite: /^\s*APP1-/i.test(p.codigo || ""), palavras: palavras(e.nome), nomeJunto: norm(e.nome),
    serie: m && m[1], numero: m && Number(m[2]), mes: m && `${Number(m[3])}/${m[4].slice(-2)}`, codigoJunto: norm(e.codigo),
  };
}
function mesmo(a, b) {
  const nomes = comuns(a.palavras, b.palavras), copia = a.doSite || b.doSite;
  const nomeIgual = a.nomeJunto !== "" && a.nomeJunto === b.nomeJunto;
  if (a.numero && b.numero && a.serie === b.serie && a.numero === b.numero) {
    if (a.mes === b.mes) return (copia || a.codigoJunto === b.codigoJunto) && (nomes >= 1 || nomeIgual);
    return copia && nomes >= 2;
  }
  if (!copia || (a.numero && b.numero)) return false;
  const va = Number(a.valor) || 0, vb = Number(b.valor) || 0;
  if (va > 1 && vb > 1) return Math.abs(va - vb) <= 0.01 * Math.max(va, vb) && (nomes >= 2 || nomeIgual);
  return a.doSite && b.doSite && nomeIgual;
}

/** projetos: [{ valor: "tabela:id", tab, id, codigo, cliente, valor_venda, usos, vig_inicio, vig_fim, ... }] na ordem da lista. */
function semRepetir(projetos) {
  const fichas = projetos.map((p, ordem) => ({ ...ficha({ ...p, valor: p.valor_venda }), chave: p.valor, ordem }));
  const peso = (f) => [f.tab === "preventiva" ? 0 : 1, f.usos ? 0 : 1, f.doSite ? 1 : 0, Number(f.valor) > 0 ? 0 : 1, f.ordem];
  const fila = [...fichas].sort((a, b) => { const x = peso(a), y = peso(b); const i = x.findIndex((v, k) => v !== y[k]); return i < 0 ? 0 : x[i] - y[i]; });
  const ficam = [], dono = new Map(), outros = new Map();
  for (const f of fila) {
    const igual = f.tab === "preventiva" ? null : ficam.find((g) => mesmo(f, g));
    if (!igual) { ficam.push(f); continue; }
    dono.set(f.chave, igual.chave);
    if (f.nomeJunto !== igual.nomeJunto) outros.set(igual.chave, [...new Set([...(outros.get(igual.chave) || []), f.nome])]);
  }
  const vezes = new Map();
  for (const f of ficam) if (f.tab === "preventiva") vezes.set(f.codigoJunto, (vezes.get(f.codigoJunto) || 0) + 1);
  const br = (d) => String(d || "").slice(0, 10).split("-").reverse().join("/");
  return fichas.map((f, i) => {
    let rotulo = `${f.codigoLimpo} ${f.nome}`.trim();
    if (f.tab === "preventiva" && vezes.get(f.codigoJunto) > 1 && f.vig_inicio) rotulo += ` (${br(f.vig_inicio)} a ${br(f.vig_fim)})`;
    return { ...projetos[i], rotulo: rotulo || `Projeto ${f.id}`,
      ...(dono.has(f.chave) ? { oculto: true, igual_a: dono.get(f.chave) } : {}), ...(outros.has(f.chave) ? { outros_nomes: outros.get(f.chave) } : {}) };
  });
}
module.exports = { semRepetir };
