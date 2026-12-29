"use strict";
// Material real dos projetos concluídos, para o preço do app não usar um valor abaixo do que se gasta. O vendedor não enxerga
// custo no ERP: a leitura é feita quando entra alguém que já tem acesso às instalações, e aqui ficam só pares
// [módulos, material], sem cliente nem projeto. Nada disso vai para o celular.
const fs = require("fs");
const path = require("path");

const MINIMO = 3, FAIXA = 0.35, VALE_DIAS = 90, RELER_HORAS = 12, MESES = 24;
const num = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const mediana = (l) => { const a = [...l].sort((x, y) => x - y), m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };

/** Só projeto concluído (antes disso o material ainda está saindo do estoque), dos últimos dois anos. */
function pares(instalacoes, agora = Date.now()) {
  const desde = new Date(agora - MESES * 30.44 * 864e5).toISOString().slice(0, 10);
  return instalacoes.filter((r) => num(r.modulos) > 0 && num(r.material) > 0 && String(r.data_conclusao || "").slice(0, 10) >= desde)
    .map((r) => [num(r.modulos), Math.round(num(r.material) * 100) / 100]);
}
/** Mediana dos projetos de tamanho parecido; null com menos de três. */
function materialReal(ref, modulos, agora = Date.now()) {
  if (!ref || !Array.isArray(ref.pares) || agora - Date.parse(ref.em) > VALE_DIAS * 864e5) return null;
  const perto = ref.pares.filter(([m]) => m >= modulos * (1 - FAIXA) && m <= modulos * (1 + FAIXA)).map(([, v]) => v);
  return perto.length < MINIMO ? null : { valor: Math.round(mediana(perto) * 100) / 100, projetos: perto.length };
}
function abrir(pasta) {
  const arquivo = path.join(pasta, "material-real.json");
  let ref = null;
  try { ref = JSON.parse(fs.readFileSync(arquivo, "utf8")); } catch { /* ainda não lido */ }
  return {
    atual: () => ref,
    async atualizar(chamar) {
      if (ref && Date.now() - Date.parse(ref.em) < RELER_HORAS * 36e5) return;
      try {
        const l = await chamar("GET", "instalacao");
        if (!Array.isArray(l)) return;
        ref = { em: new Date().toISOString(), pares: pares(l) };
        fs.mkdirSync(pasta, { recursive: true });
        fs.writeFileSync(arquivo, JSON.stringify(ref));
      } catch { /* sem acesso às instalações (o normal do vendedor) ou disco: segue com o que já tem */ }
    },
  };
}
module.exports = { abrir, pares, materialReal };
