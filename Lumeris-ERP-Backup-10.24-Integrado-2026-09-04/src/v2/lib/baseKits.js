// Mesma regra de server/v2/core/base-kits.js (o teste confere que as duas dão o mesmo resultado).
// Equipamentos de uma proposta em que o kit foi digitado só pelo valor (28/12/2026). Ordem:
//  1. kit com a mesma quantidade e potência de módulos e o mesmo valor (até 1% de diferença): vale ele inteiro;
//  2. o que é igual nos kits da mesma quantidade e potência ("Ronma" e "Ronma Solar" são a mesma marca);
//  3. sem kit dessa quantidade, o que é igual em todos os kits com módulo da mesma potência.
// O que muda de um kit para outro (a estrutura, por exemplo) fica vazio e a tela avisa.
const num = (v) => Number(String(v ?? "").replace(",", ".")) || 0;
const chave = (t) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/\b(solar|energy|bifacial)\b/g, "").replace(/[^a-z0-9.]+/g, "");
const TEXTOS = ["estrutura", "cabos", "inclusos", "padrao_entrada", "garantia_modulo", "garantia_inversor", "garantia_servico"];
// o valor digitado pode ser o dos produtos, produtos+frete/seguro ou o final (29/12/2026:
// kit de R$ 7.626,25 de produtos + frete/seguro = R$ 8.280,34 não casava e a proposta saía "A DEFINIR")
const valoresKit = (k) => [num(k.custo), num(k.custo) + num(k.frete), num(k.custo) + num(k.seguro),
  num(k.custo_final) || num(k.custo) + num(k.frete) + num(k.seguro)].filter((v) => v > 0);
const inversoresDe = (k) => (Array.isArray(k.inversores) ? k.inversores : []).map((i) => ({ marca: i.marca || "", modelo: "", tipo: i.tipo, kw: num(i.kw), qtd: num(i.qtd) }));
const totalKw = (invs) => Math.round(invs.reduce((a, i) => a + i.kw * i.qtd, 0) * 100) / 100;

// valor igual em todos (pela chave); devolve a escrita mais usada
function comum(lista, ler, k = chave) {
  const v = lista.map(ler);
  if (!v.length || v.some((x) => k(x) !== k(v[0]))) return null;
  const vezes = (x) => v.filter((y) => JSON.stringify(y) === JSON.stringify(x)).length;
  return v.reduce((a, x) => (vezes(x) > vezes(a) ? x : a), v[0]);
}

export function baseDosKits(kits, { modulos, wp, kit, inversor_kw } = {}) {
  if (!(num(modulos) > 0) || !(num(wp) > 0)) return null;
  const mesmoWp = (kits || []).filter((k) => num(k.modulo_wp) === num(wp));
  let lista = mesmoWp.filter((k) => num(k.modulo_qtd) === num(modulos));
  const exata = lista.length > 0;
  if (!exata) lista = mesmoWp;
  if (!lista.length) return null;
  if (exata && num(kit) > 0) {
    const dif = (k) => Math.min(...valoresKit(k).map((v) => Math.abs(v - num(kit)) / num(kit))), menor = Math.min(...lista.map(dif));
    if (menor <= 0.01) lista = lista.filter((k) => dif(k) - menor < 0.0001);
  }
  const semQtd = (invs) => invs.map((i) => [chave(i.marca), i.tipo, i.kw].join("|")).join("+");
  const comQtd = (invs) => semQtd(invs) + invs.map((i) => i.qtd).join("+");
  let inversores = null;
  if (exata) {
    inversores = comum(lista, inversoresDe, comQtd);
    if (!inversores) {
      // mesma marca e potência, quantidade diferente: decide o total informado na proposta
      const doTotal = lista.filter((k) => totalKw(inversoresDe(k)) === num(inversor_kw));
      if (comum(lista, inversoresDe, semQtd)) inversores = comum(doTotal, inversoresDe, comQtd);
    }
  } else {
    const i = (comum(lista, (k) => inversoresDe(k).slice(0, 1), semQtd) || [])[0];
    const qtd = i && i.kw > 0 ? Math.round((num(inversor_kw) / i.kw) * 100) / 100 : 0;
    if (lista.every((k) => inversoresDe(k).length === 1) && qtd >= 1 && Number.isInteger(qtd)) inversores = [{ ...i, qtd }];
  }
  const bif = comum(lista, (k) => k.modulo_bifacial !== false, String);
  const r = { auto: true, modulo_marca: comum(lista, (k) => k.modulo_marca || "") || "", modulo_bifacial: bif === null ? true : bif, inversores: inversores || [] };
  for (const c of TEXTOS) r[c] = comum(lista, (k) => k[c] || "") || "";
  // só entram quando existem: proposta antiga sem bateria nem fornecedora continua igual
  const baterias = comum(lista, (k) => k.baterias || [], JSON.stringify), forn = comum(lista, (k) => k.fornecedor || {}, (f) => String(f.documento || ''))
  if (baterias && baterias.length) r.baterias = baterias
  if (forn && forn.nome) r.fornecedor = forn
  return r;
}
