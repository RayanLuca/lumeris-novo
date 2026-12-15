// Detalhe de um cartão do Painel executivo: a conta que chega no valor, os projetos que somam e os lançamentos gerais do mês.
// Os dados vêm de painel/composicao (backend/lumeris/composicao.py), que fecha com a DRE.
import { useEffect, useState } from 'react'
import { api, brl, MESES_LONGOS, pct } from '../lib'
import { Modal } from './ui'
import ProjetoDre from './ProjetoDre'

const ESCADA = [
  ['rb', '(=) Receita bruta', 1], ['ded', '(−) Impostos sobre a venda (PIS/COFINS, ISS e Simples)'], ['cmv', '(−) Kit e materiais (menos o repasse do kit)'], ['inst', '(−) Instalação e serviços de terceiros'],
  ['lb', '(=) Lucro bruto', 1], ['com', '(−) Comissões e despesas comerciais'], ['adm', '(−) Despesas administrativas e custos fixos'], ['outras', '(+/−) Outras receitas e despesas operacionais'],
  ['ebitda', '(=) EBITDA', 1], ['fin', '(+/−) Resultado financeiro (juros, tarifas, rendimentos)'], ['ir', '(−) IRPJ e CSLL'], ['ll', '(=) Lucro líquido', 1]]
const CARTOES = {
  rb: { titulo: 'Receita bruta', ate: 'rb', grupos: ['rb'],
    texto: 'É tudo o que virou receita no mês, sem nenhum desconto. O projeto entra no mês da data de conclusão (entrega técnica); a manutenção preventiva, no mês do boleto recebido.' },
  lb: { titulo: 'Lucro bruto', ate: 'lb', grupos: ['rb', 'ded', 'cmv', 'inst'],
    texto: 'É a receita menos o custo direto da venda: impostos sobre a venda, kit e materiais (já descontada a nota de repasse do kit) e instalação terceirizada. Ainda faltam descontar comissões, custos fixos, despesas administrativas, financeiro e IR.' },
  ebitda: { titulo: 'EBITDA', ate: 'ebitda', grupos: ['rb', 'ded', 'cmv', 'inst', 'com', 'adm', 'outras'],
    texto: 'É o lucro bruto menos comissões, custos fixos e despesas administrativas, somando ou tirando as outras operacionais. Ainda faltam descontar juros e tarifas e o IRPJ/CSLL.' },
  ll: { titulo: 'Lucro líquido', ate: 'll', grupos: ['rb', 'ded', 'cmv', 'inst', 'com', 'adm', 'outras', 'fin', 'ir'],
    texto: 'É a última linha da DRE: depois dele não há mais nada a descontar.' },
  ml: { titulo: 'Margem líquida', ate: 'll', grupos: ['rb', 'ded', 'cmv', 'inst', 'com', 'adm', 'outras', 'fin', 'ir'],
    texto: 'É o lucro líquido dividido pela receita líquida: de cada R$ 100 que sobram depois dos impostos sobre a venda, quanto vira lucro.' },
}
const FORA = 'Fica fora do lucro líquido o que não é resultado e só mexe no caixa: lançamentos marcados como “só pagamento” (por exemplo, a compra de estoque, que vira custo quando o material sai para a obra) e o que os clientes ainda não pagaram. Por isso lucro líquido não é o mesmo que dinheiro em conta.'
// sinal de cada degrau na conta (as linhas "outras" e "fin" já vêm com sinal)
const SINAL = { ded: -1, cmv: -1, inst: -1, com: -1, adm: -1, ir: -1 }
const num = (x) => { const v = Math.abs(x) < 0.005 ? 0 : x; return <span className={v < 0 ? 'neg' : ''}>{brl(v)}</span> }

export default function PainelDetalhe({ tipo, visao, ano, mes, onClose }) {
  const [d, setD] = useState(null), [erro, setErro] = useState(''), [dre, setDre] = useState(null)
  useEffect(() => { setD(null); api(`painel/composicao?visao=${visao}&ano=${ano}&mes=${mes + 1}`).then(setD).catch((e) => setErro(e.message)) }, [visao, ano, mes])
  const C = CARTOES[tipo], nivel = ['rb', 'lb', 'ebitda', 'll'].indexOf(C.ate)
  const degraus = ESCADA.slice(0, ESCADA.findIndex((x) => x[0] === C.ate) + 1)
  const T = d && d.totais
  const proj = d ? d.projetos : [], ger = d ? d.gerais.filter((g) => C.grupos.includes(g.grupo)) : []
  const campo = nivel === 0 ? 'rb' : nivel === 1 ? 'lb' : 'resultado'
  const somaP = (k) => proj.reduce((a, x) => a + x[k], 0), somaG = ger.reduce((a, g) => a + g.valor * g.sinal, 0)
  const rotCampo = nivel === 0 ? 'receita' : nivel === 1 ? 'lucro bruto' : 'resultado'
  return (
    <Modal title={`${C.titulo} · ${MESES_LONGOS[mes].toLowerCase()}/${ano}${visao === 'TOTAL' ? '' : ' · ' + visao}`} onClose={onClose} wide>
      {erro && <div className="err">{erro}</div>}
      {!d && !erro && <div className="empty">Calculando…</div>}
      {d && <>
        <div className="note info">{C.texto}{C.ate === 'll' ? ' ' + FORA : ''}</div>
        <div className="grid g2" style={{ marginTop: 14, gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', alignItems: 'start' }}>
          <div>
            <h4 className="pd-h">Como chega no valor</h4>
            <table className="t dre"><tbody>
              {degraus.map(([k, rot, total]) => <tr key={k} className={total ? 'dre total' : ''}><td>{rot}</td><td className="num">{num(T[k] * (SINAL[k] || 1))}</td></tr>)}
              {tipo === 'ml' && <tr className="dre total"><td>Margem líquida = lucro líquido ÷ receita líquida ({brl(T.rl)})</td><td className="num">{T.rl ? pct(T.ll / T.rl) : '–'}</td></tr>}
            </tbody></table>
          </div>
          <div>
            <h4 className="pd-h">{nivel === 0 ? 'Outras receitas do mês (fora dos projetos)' : 'Lançamentos gerais do mês (fora dos projetos)'}</h4>
            {ger.length === 0 ? <div className="muted">Nenhum lançamento geral nesta conta.</div> : (
              <div className="tablewrap" style={{ maxHeight: 300 }}><table className="t"><tbody>
                {ger.map((g) => <tr key={g.codigo}><td>{g.nome}<span className="muted"> · cód. {g.codigo}</span>{g.substitui && <div className="muted" style={{ fontSize: 11.5 }}>Diferença: a DRE do mês usa {brl(g.na_dre)} (com o que foi lançado à mão em Custos); os projetos ao lado somam {brl(g.nos_projetos)}.</div>}</td><td className="num">{num(g.valor * g.sinal)}</td></tr>)}
                <tr className="strong"><td>Total dos lançamentos gerais</td><td className="num">{num(somaG)}</td></tr>
              </tbody></table></div>)}
          </div>
        </div>
        <h4 className="pd-h" style={{ marginTop: 18 }}>Projetos que somam este valor ({proj.length})</h4>
        {proj.length === 0 ? <div className="muted">Nenhum projeto concluído neste mês.</div> : (
          <div className="tablewrap" style={{ maxHeight: 360 }}><table className="t">
            <thead><tr><th>Projeto</th><th>Cliente</th><th>Tipo</th><th className="num">Receita</th>
              {nivel >= 1 && <><th className="num">Impostos</th><th className="num">Kit e materiais</th><th className="num">Instalação</th><th className="num">Lucro bruto</th></>}
              {nivel >= 2 && <><th className="num">Comissão</th><th className="num">Outras</th><th className="num">Resultado</th></>}<th /></tr></thead>
            <tbody>
              {proj.map((x) => <tr key={x.tab + x.id}><td><b>{x.id_projeto}</b></td><td>{(x.cliente || '').slice(0, 40)}</td><td>{x.tipo}{x.equipe_propria ? ' · equipe própria' : ''}</td><td className="num">{brl(x.rb)}</td>
                {nivel >= 1 && <><td className="num">{num(-x.ded)}</td><td className="num">{num(-x.cmv)}</td><td className="num">{num(-x.inst)}</td><td className="num"><b>{num(x.lb)}</b></td></>}
                {nivel >= 2 && <><td className="num">{num(-x.com)}</td><td className="num">{num(x.outras)}</td><td className="num"><b>{num(x.resultado)}</b></td></>}
                <td>{x.tab !== 'seguros' && <button className="btn sm" onClick={() => setDre(x)} title="DRE deste projeto">DRE</button>}</td></tr>)}
              <tr className="strong"><td colSpan={3}>Total dos projetos</td><td className="num">{brl(somaP('rb'))}</td>
                {nivel >= 1 && <><td className="num">{num(-somaP('ded'))}</td><td className="num">{num(-somaP('cmv'))}</td><td className="num">{num(-somaP('inst'))}</td><td className="num">{num(somaP('lb'))}</td></>}
                {nivel >= 2 && <><td className="num">{num(-somaP('com'))}</td><td className="num">{num(somaP('outras'))}</td><td className="num">{num(somaP('resultado'))}</td></>}<td /></tr>
            </tbody></table></div>)}
        <div className="muted" style={{ marginTop: 10, fontSize: 12.5 }}>
          Conferência: {rotCampo} dos projetos {brl(somaP(campo))} {somaG < 0 ? '−' : '+'} lançamentos gerais {brl(Math.abs(somaG))} = <b>{brl(T[C.ate])}</b>.
          {nivel >= 1 && proj.some((x) => x.equipe_propria) && ' Projeto de equipe própria aparece sem custo de instalação: a folha da equipe está nos custos fixos, na lista de lançamentos gerais. O botão DRE mostra o projeto com esse custo.'}
        </div>
      </>}
      {dre && <ProjetoDre tab={dre.tab} id={dre.id} onClose={() => setDre(null)} />}
    </Modal>
  )
}
