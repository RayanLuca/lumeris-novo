"use strict";
// Ajudantes compartilhados dos módulos portados, fiéis ao base/Py.java:
// verdade do Python, números com vírgula, datas AAAA-MM-DD ou DD/MM/AAAA.
const { ApiError } = require("../core/auth-util");

const truthy = (v) => !(v === null || v === undefined || v === false || v === 0 || v === "" ||
  (Array.isArray(v) && v.length === 0) ||
  (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0));
const ou = (x, y) => (truthy(x) ? x : y);
const s = (v) => (truthy(v) ? str(v) : "");
function str(v) {
  if (v === null || v === undefined) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (typeof v === "number" && Number.isInteger(v) && Math.abs(v) < 1e16 && String(v).includes(".")) return `${v}.0`;
  return String(v);
}
// Py.num: vazio/inválido/infinito vira 0; vírgula vale como ponto.
function num(x) {
  if (x === null || x === undefined || x === "") return 0;
  if (typeof x === "boolean") return x ? 1 : 0;
  const v = typeof x === "number" ? x : Number(String(x).trim().replace(",", "."));
  return Number.isFinite(v) ? v : 0;
}
function toFloat(x) {
  if (x === null || x === undefined) throw new ApiError("could not convert string to float: 'None'");
  if (typeof x === "boolean") return x ? 1 : 0;
  const v = typeof x === "number" ? x : Number(String(x).trim());
  if (Number.isNaN(v) || String(x).trim() === "") throw new ApiError(`could not convert string to float: '${x}'`);
  return v;
}
function toInt(x) {
  if (x === null || x === undefined) throw new ApiError("invalid literal for int() with base 10: 'None'");
  if (typeof x === "boolean") return x ? 1 : 0;
  if (typeof x === "number") {
    if (!Number.isFinite(x)) throw new ApiError("cannot convert float to integer");
    return Math.trunc(x);
  }
  const t = String(x).trim().replace(/_/g, "");
  if (!/^[+-]?\d+$/.test(t)) throw new ApiError(`invalid literal for int() with base 10: '${x}'`);
  return Number(t);
}
function idDaRota(parte, msg = "Rota não encontrada.") {
  const t = String(parte === null || parte === undefined ? "" : parte).trim();
  if (!/^[+-]?\d+$/.test(t)) throw new ApiError(msg, 404);
  return Number(t);
}

// Datas como texto ISO (o banco guarda text), sem fuso: só calendário.
function dataValida(y, m, d) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt;
}
const isoDe = (dt) => dt.toISOString().slice(0, 10);
// Py.parseDate: "AAAA-MM-DD" (com hora opcional) ou "DD/MM/AAAA" (ano 2 ou 4 dígitos).
function parseDate(x) {
  if (x === null || x === undefined || x === "") return null;
  const t = String(x).trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/s);
  if (m) { const d = dataValida(+m[1], +m[2], +m[3]); return d ? isoDe(d) : null; }
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    let y = +m[3];
    if (y < 100) y += 2000;
    const d = dataValida(y, +m[2], +m[1]);
    return d ? isoDe(d) : null;
  }
  return null;
}
const utc = (iso) => new Date(`${iso}T00:00:00Z`);
const diasNoMes = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).getUTCDate();
const mm = (x) => String(x).padStart(2, "0");
const isoDia = (ano, mes, dia) => `${ano}-${mm(mes)}-${mm(dia)}`;
// weekday do Python: segunda = 0 … domingo = 6
const wd = (iso) => (utc(iso).getUTCDay() + 6) % 7;
function somarDias(iso, n) {
  const d = utc(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDe(d);
}
const diffDias = (de, ate) => Math.round((utc(ate) - utc(de)) / 86400000);
const hojeIso = () => {
  const d = new Date();
  return isoDia(d.getFullYear(), d.getMonth() + 1, d.getDate());
};
const br = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

const EMPRESAS = ["ILUMINAR", "LUMERIS"];
function normEmpresa(x, padrao = "ILUMINAR") {
  const t = s(x).trim().toUpperCase();
  return EMPRESAS.includes(t) ? t : padrao;
}
const digitos = (t) => typeof t === "string" && t.length > 0 && /^\d+$/.test(t);
const asList = (v) => (Array.isArray(v) ? v : []);
const asMap = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

module.exports = {
  truthy, ou, s, str, num, toFloat, toInt, idDaRota,
  parseDate, diasNoMes, mm, isoDia, wd, somarDias, diffDias, hojeIso, br,
  normEmpresa, digitos, asList, asMap,
};
