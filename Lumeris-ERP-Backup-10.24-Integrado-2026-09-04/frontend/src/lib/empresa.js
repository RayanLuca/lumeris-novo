// Filtro por empresa do topo (Total / Iluminar / Lumeris / Sem empresa).
// 'SEM' = só o que não tem empresa definida; Iluminar/Lumeris mostram só os da própria empresa.
// semEmpresa: true quando a linha de origem não tem empresa gravada (o sistema usa a empresa padrão dos Parâmetros);
// se não vier, deduz pelo próprio campo empresa.
export function bateEmpresa(empresa, visao, semEmpresa) {
  const e = (empresa || '').toUpperCase().trim()
  const sem = semEmpresa === undefined ? !['ILUMINAR', 'LUMERIS'].includes(e) : !!semEmpresa
  if (!visao || visao === 'TOTAL') return true
  if (visao === 'SEM') return sem
  return e === visao
}
