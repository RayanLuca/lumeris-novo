// Equipamentos que saem na proposta e no contrato (28/12/2026). Vêm do kit escolhido; sem kit, o sistema puxa do cadastro de
// kits o que é igual em todos os kits da mesma quantidade e potência de módulos. O vendedor confere e pode ajustar.
import { Field } from './ui'
import { PADROES, padraoDosInversores } from '../lib/padrao'

// Padrão de entrada: vazio = automático pelos inversores; escolher outro vale no lugar
export function CampoPadrao({ valor, inversores, onChange, label }) {
  const invs = (inversores || []).map((i) => ({ kw: n(i.kw), qtd: n(i.qtd) })), auto = padraoDosInversores(invs), opcoes = valor && !PADROES.includes(valor) ? [valor, ...PADROES] : PADROES
  return <Field label={label}><select value={valor || ''} onChange={(e) => onChange(e.target.value)} title="Automático: inversor de até 10 kW, bifásico (limite de 25 kW no total); acima, trifásico. Disjuntor pela soma dos inversores, na tabela CPFL GED 13 (127/220 V)">
    <option value="">{auto ? `${auto} (automático)` : 'Automático'}</option>{opcoes.map((x) => <option key={x} value={x}>{x}</option>)}</select></Field>
}
const n = (v) => Number(String(v ?? '').replace(',', '.')) || 0
const INV0 = { marca: '', modelo: '', tipo: 'micro', kw: '', qtd: '' }
export const totalInversores = (s) => Math.round((s?.inversores || []).reduce((a, i) => a + n(i.kw) * n(i.qtd), 0) * 100) / 100

export function daBase(kits, modulos, wp) {
  const iguais = kits.filter((k) => Number(k.modulo_qtd) === n(modulos) && Number(k.modulo_wp) === n(wp))
  if (!iguais.length || !(n(modulos) > 0)) return null
  const comum = (ler, vazio) => { const v = iguais.map(ler); return v.every((x) => JSON.stringify(x) === JSON.stringify(v[0])) ? v[0] : vazio }
  // o modelo pode faltar em algum kit: o que precisa bater é marca, tipo, potência e quantidade
  const inversores = comum((k) => (k.inversores || []).map((i) => ({ marca: i.marca, modelo: '', tipo: i.tipo, kw: i.kw, qtd: i.qtd })), [])
  return { auto: true, modulo_marca: comum((k) => k.modulo_marca, ''), modulo_bifacial: comum((k) => k.modulo_bifacial !== false, true), inversores,
    estrutura: comum((k) => k.estrutura, ''), cabos: comum((k) => k.cabos, ''), inclusos: comum((k) => k.inclusos, ''), padrao_entrada: comum((k) => k.padrao_entrada || '', ''),
    garantia_modulo: comum((k) => k.garantia_modulo, ''), garantia_inversor: comum((k) => k.garantia_inversor, ''), garantia_servico: comum((k) => k.garantia_servico, '') }
}
export function faltaEquipamento(s) {
  const invs = s?.inversores || []
  return [[!s?.modulo_marca, 'marca do módulo'], [!invs.length || invs.some((i) => !i.marca || !(n(i.kw) > 0) || !(n(i.qtd) > 0)), 'inversor (marca, kW e quantidade)'],
    [!s?.estrutura, 'estrutura'], [!s?.cabos, 'cabos'], [!s?.padrao_entrada && !padraoDosInversores(invs.map((i) => ({ kw: n(i.kw), qtd: n(i.qtd) }))), 'padrão necessário']].filter(([f]) => f).map(([, t]) => t)
}

export default function EquipamentosProposta({ snap, kits, onChange, avisar }) {
  const s = snap || {}
  const invs = s.inversores?.length ? s.inversores : [INV0]
  const muda = (p) => onChange({ ...s, inversores: s.inversores || [], ...p, auto: false })
  const mudaInv = (j, c) => (e) => muda({ inversores: invs.map((x, i) => (i === j ? { ...x, [c]: e.target.value } : x)) })
  const lista = (ler) => [...new Set(kits.flatMap(ler).filter(Boolean))]
  const falta = faltaEquipamento(s)
  return <>
    <h3 className="pz-h">Equipamentos que saem na proposta</h3>
    <div className="fields" style={{ gridTemplateColumns: '2fr 1fr' }}>
      <Field label="Marca do módulo"><input list="eq-modulos" value={s.modulo_marca || ''} onChange={(e) => muda({ modulo_marca: e.target.value })} /></Field>
      <Field label="Tipo do módulo"><select value={s.modulo_bifacial === false ? 'nao' : 'sim'} onChange={(e) => muda({ modulo_bifacial: e.target.value === 'sim' })}><option value="sim">Bifacial</option><option value="nao">Comum</option></select></Field>
    </div>
    {invs.map((i, j) => <div key={j} className="fields pz-inv">
      <Field label="Inversor (marca)"><input list="eq-inversores" value={i.marca || ''} onChange={mudaInv(j, 'marca')} /></Field>
      <Field label="Tipo"><select value={i.tipo || 'string'} onChange={mudaInv(j, 'tipo')}><option value="micro">Micro</option><option value="string">Inversor</option></select></Field>
      <Field label="kW (cada)"><input type="number" step="0.01" min="0" value={i.kw ?? ''} onChange={mudaInv(j, 'kw')} /></Field>
      <Field label="Qtd"><input type="number" min="1" value={i.qtd ?? ''} onChange={mudaInv(j, 'qtd')} /></Field>
    </div>)}
    <div className="fields" style={{ gridTemplateColumns: '1fr 1fr' }}>
      <Field label="Estrutura"><input list="eq-estruturas" value={s.estrutura || ''} onChange={(e) => muda({ estrutura: e.target.value })} /></Field>
      <Field label="Cabos"><input list="eq-cabos" value={s.cabos || ''} onChange={(e) => muda({ cabos: e.target.value })} /></Field>
    </div>
    <CampoPadrao label="Padrão necessário" valor={s.padrao_entrada} inversores={s.inversores} onChange={(v) => muda({ padrao_entrada: v })} />
    <datalist id="eq-modulos">{lista((k) => k.modulo_marca).map((x) => <option key={x} value={x} />)}</datalist>
    <datalist id="eq-inversores">{lista((k) => (k.inversores || []).map((i) => i.marca)).map((x) => <option key={x} value={x} />)}</datalist>
    <datalist id="eq-estruturas">{lista((k) => k.estrutura).map((x) => <option key={x} value={x} />)}</datalist>
    <datalist id="eq-cabos">{lista((k) => k.cabos).map((x) => <option key={x} value={x} />)}</datalist>
    {avisar && falta.length > 0 && <div className="note warn" style={{ marginTop: 8 }}>Vai sair "A definir" ou "A confirmar" na proposta: {falta.join(', ')}.</div>}
  </>
}
