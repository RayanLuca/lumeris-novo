// Padrão de entrada (regra do usuário, 28/12/2026): as fases saem da potência de cada inversor, não da quantidade (até 10 kW
// bifásico, acima trifásico), e o disjuntor sai da carga instalada, que é a soma dos inversores, na CPFL GED 13 (v. 44), tabelas 1B e 1C,
// 127/220 V, com kW = kVA (fator de potência 1). O bifásico tem limite de 25 kW de
// carga total; acima dele é trifásico.
// Mesma tabela de server/v2/core/padrao-entrada.js; o teste proposta-equipamentos confere que as duas são iguais.
const BIFASICO = [[18, 63], [25, 80]];
const TRIFASICO = [[23, 63], [30, 80], [38, 100], [47, 125], [57, 150], [76, 200]];
export function padraoDosInversores(inversores) {
  const lista = (Array.isArray(inversores) ? inversores : []).map((i) => [Number(i.kw) || 0, Number(i.qtd) || 1]).filter(([kw]) => kw > 0);
  if (!lista.length) return "";
  const carga = Math.round(lista.reduce((a, [kw, qtd]) => a + kw * qtd, 0) * 100) / 100;
  const tri = carga > 25 || lista.some(([kw]) => kw > 10);
  const faixa = (tri ? TRIFASICO : BIFASICO).find(([ate]) => carga <= ate);
  return faixa ? `${tri ? 3 : 2} X ${faixa[1]}A` : "Trifásico, disjuntor a confirmar";
}
export const PADROES = ['1 X 32A', '1 X 63A', '2 X 63A', '2 X 80A', '3 X 63A', '3 X 80A', '3 X 100A', '3 X 125A', '3 X 150A', '3 X 200A']
