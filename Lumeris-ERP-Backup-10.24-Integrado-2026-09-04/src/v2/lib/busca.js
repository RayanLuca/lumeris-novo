// Busca inteligente: a mesma regra em todas as buscas do ERP (23/12/2026).
// - ignora acento, maiúscula, ponto, traço e barra ("1.234,50", "12.345.678/0001-90", "MN-374");
// - as palavras podem vir em qualquer ordem e pela metade ("silva jo" acha João da Silva);
// - datas valem nos dois jeitos (2026-12-23 e 23/12/2026);
// - se nada bater exatamente, tolera um erro de digitação ("eduado" acha Eduardo).
// Este arquivo existe igual em server/core/busca.js e src/v2/lib/busca.js (o teste confere).
const semAcento = (v) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const junto = (v) => semAcento(v).replace(/[^a-z0-9]/g, "");
const emTexto = (v) => {
  if (v === null || v === undefined || v === false || v === true) return "";
  if (Array.isArray(v)) return v.map(emTexto).join(" ");
  if (typeof v === "number") return `${v} ${v.toFixed(2)}`;
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return d ? `${v} ${d[3]}/${d[2]}/${d[1]}` : String(v);
};
function termosDe(termo) {
  return semAcento(termo).split(/\s+/).map(junto).filter(Boolean);
}
// Distância de edição com troca de letras vizinhas; para assim que passa do limite.
function perto(a, b, limite) {
  if (Math.abs(a.length - b.length) > limite) return false;
  let antes = null, atual = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const nova = [i];
    for (let j = 1; j <= b.length; j++) {
      nova[j] = Math.min(atual[j] + 1, nova[j - 1] + 1, atual[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (antes && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) nova[j] = Math.min(nova[j], antes[j - 2] + 1);
    }
    if (Math.min(...nova) > limite) return false;
    antes = atual; atual = nova;
  }
  return atual[b.length] <= limite;
}
// A palavra digitada (só letras, 4 ou mais) se parece com o começo de alguma palavra do texto?
function parecida(t, palavras) {
  if (t.length < 4 || /\d/.test(t)) return false;
  const limite = t.length >= 8 ? 2 : 1;
  return palavras.some((p) => p[0] === t[0] && [-1, 0, 1].some((k) => perto(t, p.slice(0, t.length + k), limite)));
}
const semZeros = (t) => String(t).replace(/(^|\D)0+(?=\d)/g, "$1");
// Código comercial antigo e novo são o mesmo código (28/12/2026): IE=LE,
// MN=LMN, ISS=LSS. O texto buscável ganha a forma equivalente, então buscar
// "MN 356" acha o projeto exibido "LMN 356-11-26" e vice-versa. Só com
// número de código (2+ dígitos ou com data curta, sem % depois): ISS de
// imposto ("ISS 5%") e IE de inscrição estadual longa não viram código.
const ALIAS_CODIGO = { ie: "le", le: "ie", mn: "lmn", lmn: "mn", iss: "lss", lss: "iss" };
const RE_CODIGO_BUSCA = /\b(ie|le|mn|lmn|iss|lss)[\s-]*(\d{2,5}(?:-\d{1,2}-\d{2,4})?)(?![\d%])/gi;
function comAliasCodigo(texto) {
  const extra = [];
  for (const m of String(texto).matchAll(RE_CODIGO_BUSCA)) extra.push(`${ALIAS_CODIGO[m[1].toLowerCase()]} ${m[2]}`);
  return extra.length ? `${texto} ${extra.join(" ")}` : texto;
}
function preparar(campos) {
  const textos = (Array.isArray(campos) ? campos : [campos]).map(emTexto).map(comAliasCodigo);
  const simples = textos.map((t) => semAcento(t).replace(/[^a-z0-9\s]/g, ""));
  return { simples, juntos: textos.map(junto), semZeros: textos.map((t) => junto(semZeros(t))), palavras: () => semAcento(textos.join(" ")).split(/[^a-z0-9]+/).filter(Boolean) };
}
// Só letras: dentro de uma palavra. Com número: ignora espaço e, com sigla na frente, o zero à esquerda (MN374 = MN 0374).
const bate = (t, alvo) => {
  if (!/\d/.test(t)) return alvo.simples.some((c) => c.includes(t));
  if (alvo.juntos.some((c) => c.includes(t))) return true;
  return /^[a-z]+\d/.test(t) && alvo.semZeros.some((c) => c.includes(semZeros(t)));
};
/** O termo bate com os campos? tolerante=true aceita também erro de digitação. */
function casaBusca(termo, campos, tolerante = false) {
  const termos = termosDe(termo);
  if (!termos.length) return true;
  const alvo = preparar(campos);
  let palavras = null;
  return termos.every((t) => bate(t, alvo) || (tolerante && parecida(t, palavras || (palavras = alvo.palavras()))));
}
/** Filtra a lista. tambem(x) = outro motivo para entrar (ex.: ID L001 do cliente). */
function filtraBusca(lista, termo, camposDe, tambem) {
  const itens = lista || [];
  if (!termosDe(termo).length) return itens;
  const exatos = itens.filter((x) => (tambem && tambem(x)) || casaBusca(termo, camposDe(x)));
  return exatos.length ? exatos : itens.filter((x) => casaBusca(termo, camposDe(x), true));
}

export { casaBusca, filtraBusca }
if (typeof window !== 'undefined') window.LumerisBusca = { casaBusca, filtraBusca }   // telas antigas (public/legacy)
