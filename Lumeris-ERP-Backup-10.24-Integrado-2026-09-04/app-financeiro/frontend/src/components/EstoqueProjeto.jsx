import { useEffect, useState } from 'react'
import { api, dateBR, money, useApp } from '../lib'
import { Modal } from './ui'

// Campo "Estoque" do projeto: soma automática das requisições do módulo Estoque. Pode ser digitado à mão
// (as requisições deixam de alterar o valor) e depois voltar para a soma automática.
export default function EstoqueProjeto({ tabela, id, valor, auto, manual, onDigitar, onAutomatico }) {
  const { go } = useApp()
  const [lista, setLista] = useState(null)
  const [aberto, setAberto] = useState(false)
  useEffect(() => { if (id) api(`estoque/projeto/${tabela}/${id}`).then(setLista).catch(() => setLista([])); else setLista([]) }, [tabela, id])
  const n = lista ? lista.length : 0
  // mesma conta do servidor: valor da retirada menos o que foi devolvido (pelo custo da retirada)
  const liquido = (s) => (Number(s.valor) || 0) - (s.devolucoes || []).reduce((a, d) => a + (Number(d.qtd) || 0), 0) * (Number(s.custo_unit) || 0)
  const soma = Math.round((lista || []).reduce((a, s) => a + liquido(s), 0) * 100) / 100
  return <>
    <input type="number" step="0.01" value={valor ?? ''} onChange={(e) => onDigitar(e.target.value)} />
    <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 2 }}>
      {manual ? <>Valor digitado à mão: as requisições do Estoque não alteram este campo{n > 0 ? ` (${n} requisições somam ${money(soma)})` : ''}.{' '}
        <button type="button" className="link" onClick={() => onAutomatico(soma)}>Voltar para a soma das requisições</button>{' '}</>
        : !id ? 'Soma das requisições do Estoque com este projeto como centro de custo. Digite um valor se precisar.'
          : n > 0 ? <>Soma de {n} requisições do Estoque. Digite outro valor se precisar.{' '}</>
            : auto ? 'Nenhuma requisição vinculada no momento. '
              : valor > 0 ? 'Valor digitado antes do módulo Estoque. Passa a ser automático na primeira requisição deste projeto. '
                : 'Sem requisições. Lance a saída em Estoque › Requisições com este projeto como centro de custo. '}
      {n > 0 && <button type="button" className="link" onClick={() => setAberto(true)}>Ver requisições</button>}
      {' '}<button type="button" className="link" onClick={() => go('estoque')}>Abrir Estoque</button>
    </div>
    {aberto && <Modal title={`Requisições do Estoque · ${money(soma)}`} onClose={() => setAberto(false)} wide>
      <div className="tablewrap" style={{ maxHeight: 460 }}><table className="t"><thead><tr><th>Data</th><th>Quem</th><th>Item</th><th className="num">Qtd</th><th className="num">Custo do dia</th><th className="num">Valor</th></tr></thead><tbody>
        {lista.map((s) => <tr key={s.id}><td>{dateBR(s.data)}</td><td>{s.quem}</td><td style={{ maxWidth: 380 }}>{s.item}</td><td className="num">{s.qtd}</td><td className="num">{money(s.custo_unit)}</td><td className="num">{money(s.valor)}</td></tr>)}
      </tbody></table></div>
      <div className="muted">Para corrigir, altere ou exclua a requisição em Estoque › Requisições.</div>
    </Modal>}
  </>
}
