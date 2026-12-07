// Estoque › Controle financeiro: seis cartões (um clique abre o detalhe) e a lista de pendências entre estoque e financeiro.
// Só para o financeiro (computador principal e acesso master): o operador do almoxarifado não vê esta aba.
import { useCallback, useEffect, useState } from 'react'
import { api, brl, dateBR, money } from '../lib'
import { Badge, Empty, Field, Modal } from '../components/ui'

const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const q3 = (v) => (v == null ? '' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 }))
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const mesBR = (ym) => `${MESES[Number(ym.slice(5)) - 1]}/${ym.slice(2, 4)}`
const pct = (v) => (v == null ? '—' : `${String(v).replace('.', ',')}%`)

// barras horizontais simples (sem biblioteca): [{rotulo, valor, tom?}]
function Barras({ dados, fmt = brl, max }) {
  const m = max || Math.max(...dados.map((d) => Math.abs(d.valor)), 1)
  return <div className="ctl-barras">{dados.map((d) => (
    <div key={d.rotulo} className="ctl-barra"><span className="rot" title={d.rotulo}>{d.rotulo}</span>
      <span className="trilho"><i className={d.tom || ''} style={{ width: `${Math.max(Math.abs(d.valor) / m * 100, d.valor ? 1.5 : 0)}%` }} /></span>
      <span className="val">{fmt(d.valor)}</span></div>))}</div>
}
const Tabela = ({ cab, linhas, vazio = 'Nada aqui.', alt = 320 }) => (
  <div className="tablewrap" style={{ maxHeight: alt }}><table className="t"><thead><tr>{cab.map((c) => <th key={c[0]} className={c[1] || ''}>{c[0]}</th>)}</tr></thead><tbody>
    {linhas.length ? linhas : <tr><td colSpan={cab.length} className="muted" style={{ padding: 12 }}>{vazio}</td></tr>}</tbody></table></div>)

// ------------------------------------------------------------------ detalhes de cada cartão
function Valor({ v }) {
  return <div className="grid g2">
    <div className="card"><h2>Evolução do valor do estoque</h2><div className="sub">Saldo × custo médio no fim de cada mês</div>
      <Barras dados={v.evolucao.map((e) => ({ rotulo: mesBR(e.mes), valor: e.valor }))} /></div>
    <div className="card"><h2>Por categoria</h2><div className="sub">Onde o dinheiro está</div>
      <Barras dados={v.categorias.filter((c) => c.valor > 0).map((c) => ({ rotulo: `${c.nome} (${c.itens})`, valor: c.valor }))} /></div>
    <div className="card"><h2>Por fornecedor</h2><div className="sub">Pelo fornecedor da última compra de cada item</div>
      <Tabela cab={[['Fornecedor'], ['Itens', 'num'], ['Valor', 'num']]} linhas={v.fornecedores.map((f) => <tr key={f.nome}><td>{f.nome}</td><td className="num">{f.itens}</td><td className="num">{money(f.valor)}</td></tr>)} /></div>
    <div className="card"><h2>Itens com mais dinheiro parado em saldo</h2><div className="sub">Os 15 maiores</div>
      <Tabela cab={[['Item'], ['Saldo', 'num'], ['Custo médio', 'num'], ['Valor', 'num']]} linhas={v.maiores.map((i) => <tr key={i.id}><td>{i.nome}</td><td className="num">{q3(i.saldo)}</td><td className="num">{money(i.custo_medio)}</td><td className="num">{money(i.valor)}</td></tr>)} /></div>
  </div>
}

function Compras({ c, recarregar, irPara, avisar }) {
  const t = c.teto, [ped, setPed] = useState(null), [erro, setErro] = useState('')
  async function decidir(l, status) {
    if (status === 'recusada' && !window.confirm('Recusar este pedido? A compra fica registrada como acima do teto, sem liberação.')) return
    await api(`estoque/liberacoes/${l.id}`, { method: 'PUT', body: { status } }); avisar(status === 'liberada' ? 'Compra liberada: o limite do mês foi ajustado.' : 'Pedido recusado.'); recarregar()
  }
  async function pedir() {
    try { await api('estoque/liberacoes', { method: 'POST', body: { ...ped, mes: c.mes, origem: 'previa' } }); setPed(null); setErro(''); avisar('Pedido de liberação registrado.'); recarregar() } catch (e) { setErro(e.message) }
  }
  return <div className="grid g2">
    <div className="card"><h2>Teto de compras de {mesBR(c.mes)}</h2>
      {t.teto > 0 ? <>
        <div className="sub">Teto {brl(t.teto)}{t.liberado > 0 ? ` + ${brl(t.liberado)} liberados` : ''} = limite de {brl(t.limite)}</div>
        <div className="ctl-teto"><i className={t.excedente > 0 ? 'bad' : t.usado_pct > 85 ? 'warn' : ''} style={{ width: `${Math.min(t.usado_pct || 0, 100)}%` }} /></div>
        <div className="row" style={{ marginTop: 6 }}><span>Comprado: <b>{brl(t.compras)}</b> ({pct(t.usado_pct)})</span><span className="spacer" />
          {t.excedente > 0 ? <b style={{ color: 'var(--bad)' }}>{brl(t.excedente)} acima do limite</b> : <span>Disponível: <b>{brl(t.disponivel)}</b></span>}</div>
      </> : <div className="note info" style={{ marginTop: 8 }}>Sem teto definido. Defina um valor mensal em “Configurar” para o sistema pedir liberação quando a compra passar dele.</div>}
      <div className="row" style={{ marginTop: 10 }}><button className="btn sm" onClick={() => irPara('reposicao')}>Ver lista de reposição</button><span className="spacer" />
        {t.teto > 0 && <button className="btn sm" onClick={() => setPed({ valor: '', motivo: '', por: '' })}>Pedir liberação antes de comprar</button>}</div>
      <h2 style={{ marginTop: 16 }}>Pedidos de liberação do mês</h2>
      <Tabela alt={240} vazio="Nenhum pedido neste mês." cab={[['Pedido'], ['Valor', 'num'], ['Situação'], ['']]} linhas={c.liberacoes.map((l) => <tr key={l.id}>
        <td className="resumo">{l.motivo}<div className="muted" style={{ fontSize: 11.5 }}>{l.fornecedor || 'antes da compra'}{l.nf ? ` · NF ${l.nf}` : ''}{l.pedido_por ? ` · ${l.pedido_por}` : ''} · {dateBR((l.pedido_em || '').slice(0, 10))}</div></td>
        <td className="num">{money(l.valor)}</td><td><Badge tone={l.status === 'liberada' ? 'ok' : l.status === 'recusada' ? 'bad' : 'warn'}>{l.status}</Badge></td>
        <td>{l.status === 'pendente' && <><button className="btn sm gold" onClick={() => decidir(l, 'liberada')}>Liberar</button> <button className="btn sm danger" onClick={() => decidir(l, 'recusada')}>Recusar</button></>}</td></tr>)} />
    </div>
    <div className="card"><h2>Compras × consumo</h2><div className="sub">Últimos 6 meses: comprar mais do que consome aumenta o dinheiro parado</div>
      <div className="ctl-duplo">{c.serie.map((s) => { const m = Math.max(...c.serie.map((x) => Math.max(x.compras, x.saidas)), 1)
        return <div key={s.mes} className="col"><div className="cols"><i className="a" style={{ height: `${s.compras / m * 100}%` }} title={`Compras ${brl(s.compras)}`} /><i className="b" style={{ height: `${Math.max(s.saidas, 0) / m * 100}%` }} title={`Consumo ${brl(s.saidas)}`} /></div>
          <span>{mesBR(s.mes)}</span></div> })}</div>
      <div className="legend" style={{ marginTop: 6 }}><span><i style={{ background: '#E9A800' }} />Compras</span><span><i style={{ background: '#2F5D7C' }} />Consumo (requisições)</span></div>
      <Tabela alt={150} cab={[['Mês'], ['Compras', 'num'], ['Consumo', 'num'], ['Diferença', 'num']]} linhas={[...c.serie].reverse().map((s) => <tr key={s.mes}><td>{mesBR(s.mes)}</td><td className="num">{money(s.compras)}</td><td className="num">{money(s.saidas)}</td><td className={'num' + (s.compras - s.saidas > 0 ? ' neg' : '')}>{money(s.compras - s.saidas)}</td></tr>)} /></div>
    <div className="card"><h2>Comprado no mês por fornecedor</h2>
      <Tabela vazio="Nenhuma compra neste mês." cab={[['Fornecedor'], ['Notas', 'num'], ['Valor', 'num']]} linhas={c.fornecedores.map((f) => <tr key={f.nome}><td>{f.nome}</td><td className="num">{f.notas}</td><td className="num">{money(f.valor)}</td></tr>)} /></div>
    <div className="card"><h2>Comprado além do necessário</h2><div className="sub">{c.excesso.itens} itens acima do máximo · {brl(c.excesso.valor)} em excesso</div>
      <Tabela vazio="Nenhum item acima do máximo cadastrado." cab={[['Item'], ['Saldo', 'num'], ['Máx.', 'num'], ['Excesso', 'num']]} linhas={c.excesso.lista.map((i) => <tr key={i.id}><td>{i.nome}</td><td className="num">{q3(i.saldo)}</td><td className="num">{q3(i.maximo)}</td><td className="num">{money(i.valor)}</td></tr>)} /></div>
    {ped && <Modal title="Pedir liberação antes de comprar" onClose={() => setPed(null)} footer={<><button className="btn" onClick={() => setPed(null)}>Cancelar</button><button className="btn pri" onClick={pedir}>Registrar pedido</button></>}>
      {erro && <div className="err">{erro}</div>}
      <div className="note info" style={{ marginBottom: 10 }}>Use quando já sabe que a compra vai passar do teto de {mesBR(c.mes)}. Depois de liberado, o valor soma ao limite do mês.</div>
      <div className="fields"><Field label="Valor acima do teto (R$) *"><input type="number" step="0.01" value={ped.valor} onChange={(e) => setPed({ ...ped, valor: e.target.value })} /></Field>
        <Field label="Quem está pedindo"><input value={ped.por} onChange={(e) => setPed({ ...ped, por: e.target.value })} /></Field></div>
      <Field label="Motivo *"><input value={ped.motivo} onChange={(e) => setPed({ ...ped, motivo: e.target.value })} style={{ width: '100%' }} /></Field>
    </Modal>}
  </div>
}

function Giro({ g }) {
  return <div className="grid g2">
    <div className="card"><h2>Como o estoque está girando</h2><div className="sub">Consumo = requisições dos últimos 90 dias (sem perdas nem ajustes de contagem)</div>
      <table className="t"><tbody>
        <tr><td>Consumo médio por mês</td><td className="num"><b>{brl(g.consumo_mes)}</b></td></tr>
        <tr><td>Estoque médio (últimos 3 meses)</td><td className="num">{brl(g.estoque_medio)}</td></tr>
        <tr><td>Giro (vezes por ano)</td><td className="num"><b>{g.giro_ano == null ? '—' : String(g.giro_ano).replace('.', ',')}</b></td></tr>
        <tr><td>Cobertura: o estoque atual sustenta</td><td className="num"><b>{g.cobertura_dias == null ? '—' : `${g.cobertura_dias} dias`}</b></td></tr>
        <tr><td>Tempo médio de permanência</td><td className="num">{g.permanencia_dias == null ? '—' : `${g.permanencia_dias} dias`}</td></tr>
      </tbody></table>
      <div className="note info" style={{ marginTop: 10 }}>Leitura: giro alto e cobertura curta = pouco dinheiro parado, mas mais risco de faltar. Giro baixo = dinheiro imobilizado.</div></div>
    <div className="card"><h2>Itens que quase não giram</h2><div className="sub">Saldo para mais de 180 dias de consumo, ou sem consumo em 90 dias</div>
      <Tabela cab={[['Item'], ['Valor em saldo', 'num'], ['Consumo 90 d', 'num'], ['Cobertura', 'num']]} vazio="Nenhum item lento."
        linhas={g.lentos.map((i) => <tr key={i.id}><td>{i.nome}</td><td className="num">{money(i.valor)}</td><td className="num">{money(i.consumo_90d)}</td><td className="num">{i.cobertura_dias == null ? 'sem consumo' : `${i.cobertura_dias} d`}</td></tr>)} /></div>
  </div>
}

function Parado({ p }) {
  const [fx, setFx] = useState('')
  const lista = p.lista.filter((i) => !fx || i.faixa === fx)
  return <div className="card"><div className="row"><div><h2 style={{ margin: 0 }}>Capital parado</h2><div className="sub" style={{ margin: 0 }}>Itens com saldo e sem saída há 30 dias ou mais ({pct(p.pct)} do valor do estoque)</div></div><span className="spacer" />
    <button className={'btn sm' + (!fx ? ' on' : '')} onClick={() => setFx('')}>Todos · {brl(p.total)}</button>
    {Object.entries(p.faixas).map(([k, f]) => <button key={k} className={'btn sm' + (fx === k ? ' on' : '')} onClick={() => setFx(k)}>{f.rotulo} · {brl(f.valor)}</button>)}</div>
    <div style={{ marginTop: 10 }}><Tabela alt={460} vazio="Nenhum item parado nesta faixa." cab={[['Item'], ['Categoria'], ['Saldo', 'num'], ['Valor', 'num'], ['Sem saída há', 'num'], ['Última saída'], ['Última compra']]}
      linhas={lista.map((i) => <tr key={i.id}><td>{i.nome}</td><td className="muted">{i.categoria}</td><td className="num">{q3(i.saldo)}</td><td className="num">{money(i.valor)}</td>
        <td className="num">{i.dias == null ? 'sem registro' : `${i.dias} d`}</td><td>{i.ultima_saida ? dateBR(i.ultima_saida) : <span className="muted">nunca saiu</span>}</td><td>{i.ultima_entrada ? dateBR(i.ultima_entrada) : ''}</td></tr>)} /></div>
  </div>
}

function Perdas({ p, mes, itens, motivos, recarregar, irPara, avisar }) {
  const [nova, setNova] = useState(null), [erro, setErro] = useState(''), m = p.mes, a = p.ano
  async function salvar() {
    try { await api('estoque/perdas', { method: 'POST', body: nova }); setNova(null); setErro(''); avisar('Perda registrada: saiu do estoque e entrou na DRE.'); recarregar() } catch (e) { setErro(e.message) }
  }
  return <div className="grid g2">
    <div className="card"><div className="row"><h2 style={{ margin: 0 }}>Perdas e divergências de {mesBR(mes)}</h2><span className="spacer" /><button className="btn sm gold" onClick={() => setNova({ data: hoje(), item_id: '', qtd: '', motivo: motivos[0], quem: '', obs: '' })}>Registrar perda</button></div>
      <table className="t" style={{ marginTop: 8 }}><thead><tr><th /><th className="num">No mês</th><th className="num">No ano</th></tr></thead><tbody>
        {motivos.map((x) => <tr key={x}><td>{x}</td><td className="num">{money(m.motivos[x] || 0)}</td><td className="num">{money(a.motivos[x] || 0)}</td></tr>)}
        <tr><td><b>Perdas (entram na DRE)</b></td><td className="num"><b>{money(m.perdas)}</b></td><td className="num"><b>{money(a.perdas)}</b></td></tr>
        <tr><td>Faltas na contagem</td><td className="num">{money(m.faltas)}</td><td className="num">{money(a.faltas)}</td></tr>
        <tr><td>Sobras na contagem</td><td className="num">{money(-m.sobras)}</td><td className="num">{money(-a.sobras)}</td></tr>
        <tr><td><b>Resultado líquido</b></td><td className="num"><b>{money(m.liquido)}</b></td><td className="num"><b>{money(a.liquido)}</b></td></tr>
        <tr><td>Perdas + faltas sobre o movimentado</td><td className="num">{pct(m.pct)}</td><td className="num">{pct(a.pct)}</td></tr>
      </tbody></table>
      <div className="note info" style={{ marginTop: 10 }}>Perda com motivo sai para o centro “Perdas de estoque” e entra na DRE (linha escolhida em Centros internos). Diferença de contagem ajusta o saldo e fica fora da DRE.</div>
      {p.negativos.length > 0 && <div className="note warn row" style={{ marginTop: 8 }}><span>{p.negativos.length} item(ns) com saldo negativo: saiu mais do que entrou no sistema.</span><span className="spacer" /><button className="btn sm" onClick={() => irPara('saude')}>Fazer contagem</button></div>}
    </div>
    <div className="card"><h2>Lançamentos do mês</h2>
      <Tabela alt={420} vazio="Nenhuma perda ou ajuste neste mês." cab={[['Data'], ['Item'], ['Tipo'], ['Qtd', 'num'], ['Valor', 'num'], ['Quem']]}
        linhas={m.linhas.map((l, k) => <tr key={k}><td>{dateBR(l.data)}</td><td className="resumo">{l.item}</td><td>{l.tipo}</td><td className="num">{q3(l.qtd)}</td><td className={'num' + (l.valor > 0 ? ' neg' : '')}>{money(l.valor)}</td><td className="muted">{l.quem}</td></tr>)} /></div>
    {nova && <Modal title="Registrar perda de estoque" onClose={() => setNova(null)} footer={<><button className="btn" onClick={() => setNova(null)}>Cancelar</button><button className="btn pri" onClick={salvar}>Registrar</button></>}>
      {erro && <div className="err">{erro}</div>}
      <Field label="Item *"><select value={nova.item_id} onChange={(e) => setNova({ ...nova, item_id: e.target.value })} style={{ width: '100%' }}><option value="">Escolha o item…</option>
        {itens.filter((i) => i.ativo !== 0).map((i) => <option key={i.id} value={i.id}>{i.nome} (saldo {q3(i.saldo)})</option>)}</select></Field>
      <div className="fields"><Field label="Quantidade *"><input type="number" min="0" step="any" value={nova.qtd} onChange={(e) => setNova({ ...nova, qtd: e.target.value })} /></Field>
        <Field label="Motivo *"><select value={nova.motivo} onChange={(e) => setNova({ ...nova, motivo: e.target.value })}>{motivos.map((x) => <option key={x}>{x}</option>)}</select></Field>
        <Field label="Data"><input type="date" value={nova.data} onChange={(e) => setNova({ ...nova, data: e.target.value })} /></Field>
        <Field label="Responsável"><input value={nova.quem} onChange={(e) => setNova({ ...nova, quem: e.target.value })} /></Field></div>
      <Field label="Observação"><input value={nova.obs} onChange={(e) => setNova({ ...nova, obs: e.target.value })} style={{ width: '100%' }} /></Field>
    </Modal>}
  </div>
}

function Pendencias({ p, recarregar, irPara, avisar }) {
  const [criar, setCriar] = useState(null), [erro, setErro] = useState('')
  async function resolver(corpo, msg) {
    try { await api('estoque/pendencias/resolver', { method: 'POST', body: corpo }); setCriar(null); setErro(''); avisar(msg); recarregar() } catch (e) { setErro(e.message); if (!criar) window.alert(e.message) }
  }
  const TXT = { sem_conta: 'Entrou no estoque, sem conta a pagar', valor: 'Conta a pagar com valor diferente da nota', custo_sem_nota: 'Compra de material em Custos sem entrada no estoque' }
  const tudoOk = p.total === 0
  const soltos = p.lista.filter((x) => x.tipo === 'custo_sem_nota')
  async function dispensarTodos() {
    if (!window.confirm(`Marcar as ${soltos.length} compras de Custos como “não passam pelo estoque”?\n\nUse quando são materiais comprados direto para a obra. Elas saem desta lista.`)) return
    for (const x of soltos) await api('estoque/pendencias/resolver', { method: 'POST', body: { acao: 'dispensar_custo', custo_id: x.custo_id } })
    avisar(`${soltos.length} compras marcadas como fora do estoque.`); recarregar()
  }
  return <div className="card">
    <h2>O que não fecha entre estoque e financeiro</h2><div className="sub">Confere compras, entradas e contas a pagar desde {dateBR(p.desde)}. Cada linha se resolve com um clique.</div>
    {tudoOk && <Empty title="Tudo conferido">Toda entrada tem conta a pagar, os valores batem e não há liberação esperando.</Empty>}
    {p.liberacoes.length > 0 && <div className="note warn" style={{ marginBottom: 8 }}><b>{p.liberacoes.length} pedido(s) de liberação esperando decisão</b> (compra acima do teto):
      {p.liberacoes.map((l) => <div key={l.id} className="row" style={{ marginTop: 6 }}><span>{brl(l.valor)} · {l.fornecedor || 'antes da compra'}{l.nf ? ` · NF ${l.nf}` : ''} · “{l.motivo}”{l.pedido_por ? ` · ${l.pedido_por}` : ''}</span><span className="spacer" />
        <button className="btn sm gold" onClick={async () => { await api(`estoque/liberacoes/${l.id}`, { method: 'PUT', body: { status: 'liberada' } }); avisar('Compra liberada.'); recarregar() }}>Liberar</button>
        <button className="btn sm danger" onClick={async () => { if (window.confirm('Recusar este pedido?')) { await api(`estoque/liberacoes/${l.id}`, { method: 'PUT', body: { status: 'recusada' } }); avisar('Pedido recusado.'); recarregar() } }}>Recusar</button></div>)}</div>}
    {p.sem_vinculo.destinos > 0 && <div className="note warn row" style={{ marginBottom: 8 }}><span><b>{brl(p.sem_vinculo.valor)} em saídas sem projeto nem centro</b> ({p.sem_vinculo.destinos} destinos): esse material saiu do estoque e não entrou no custo de nada.</span><span className="spacer" /><button className="btn sm gold" onClick={() => irPara('destinos')}>Vincular destinos</button></div>}
    {p.negativos.length > 0 && <div className="note warn row" style={{ marginBottom: 8 }}><span><b>{p.negativos.length} item(ns) com saldo negativo</b>: falta lançar compra ou a retirada foi maior que o real.</span><span className="spacer" /><button className="btn sm" onClick={() => irPara('saude')}>Fazer contagem</button></div>}
    {soltos.length > 1 && <div className="row" style={{ marginBottom: 8 }}><span className="muted">{soltos.length} compras de material lançadas em Custos não têm entrada no estoque. Se foram direto para a obra, é só marcar.</span><span className="spacer" /><button className="btn sm" onClick={dispensarTodos}>Nenhuma das {soltos.length} passa pelo estoque</button></div>}
    {p.lista.length > 0 && <div className="tablewrap big"><table className="t"><thead><tr><th>Pendência</th><th>Fornecedor / descrição</th><th>Data</th><th className="num">Valor</th><th>Resolver</th></tr></thead><tbody>
      {p.lista.map((x) => <tr key={x.tipo + x.chave}>
        <td><Badge tone={x.tipo === 'valor' ? 'bad' : 'warn'}>{TXT[x.tipo]}</Badge></td>
        <td className="resumo">{x.tipo === 'custo_sem_nota' ? <>{x.descricao}<div className="muted" style={{ fontSize: 11.5 }}>{x.fornecedor}</div></> : <><b>{x.fornecedor || '(sem fornecedor)'}</b>{x.nf ? ` · NF ${x.nf}` : ''}<div className="muted" style={{ fontSize: 11.5 }}>{x.itens} item(ns) no estoque{x.tipo === 'valor' ? ` · nota ${brl(x.valor)} × conta ${brl(x.conta)}` : ''}</div></>}</td>
        <td>{dateBR(x.data)}</td>
        <td className={'num' + (x.tipo === 'valor' ? ' neg' : '')}>{x.tipo === 'valor' ? money(x.diferenca) : money(x.valor)}</td>
        <td className="resumo" style={{ minWidth: 300 }}>
          {x.tipo === 'sem_conta' && <>
            {x.candidatas.map((c) => <div key={c.id} className="sug"><button className="btn sm gold" onClick={() => resolver({ acao: 'vincular', chave: x.chave, custo_ids: [c.id] }, 'Entrada ligada à conta a pagar.')}>Ligar</button> {c.descricao} · {brl(c.valor)} · {dateBR(c.vencimento)} {c.forte && <Badge tone="ok">é esta</Badge>}</div>)}
            <div className="sug"><button className="btn sm" onClick={() => setCriar({ chave: x.chave, vencimento: x.data, empresa: 'ILUMINAR', rot: `${x.fornecedor || ''}${x.nf ? ' · NF ' + x.nf : ''} · ${brl(x.valor)}` })}>Criar conta a pagar</button> <button className="btn sm" onClick={() => resolver({ acao: 'sem_conta', chave: x.chave }, 'Marcado: não precisa de conta.')}>Não precisa</button></div></>}
          {x.tipo === 'valor' && <><button className="btn sm" onClick={() => resolver({ acao: 'aceitar_valor', chave: x.chave }, 'Diferença aceita.')}>Aceitar a diferença</button> <button className="btn sm" onClick={() => resolver({ acao: 'desvincular', chave: x.chave }, 'Vínculo desfeito: a entrada voltou para as pendências.')}>Desfazer o vínculo</button></>}
          {x.tipo === 'custo_sem_nota' && <><button className="btn sm" onClick={() => resolver({ acao: 'dispensar_custo', custo_id: x.custo_id }, 'Marcado como compra que não passa pelo estoque.')}>Não passa pelo estoque</button> <button className="btn sm" onClick={() => irPara('entradas')}>Dar entrada</button></>}
        </td></tr>)}
    </tbody></table></div>}
    {criar && <Modal title="Criar conta a pagar" onClose={() => setCriar(null)} footer={<><button className="btn" onClick={() => setCriar(null)}>Cancelar</button><button className="btn pri" onClick={() => resolver({ acao: 'criar', ...criar }, 'Conta a pagar criada em Custos (só pagamento).')}>Criar</button></>}>
      {erro && <div className="err">{erro}</div>}
      <div className="note info" style={{ marginBottom: 10 }}>{criar.rot}. A conta entra como “só pagamento”: aparece em Contas a pagar e no fluxo de caixa; o custo vai para a DRE quando o material é requisitado.</div>
      <div className="fields"><Field label="Vencimento"><input type="date" value={criar.vencimento} onChange={(e) => setCriar({ ...criar, vencimento: e.target.value })} /></Field>
        <Field label="Empresa"><select value={criar.empresa} onChange={(e) => setCriar({ ...criar, empresa: e.target.value })}><option>ILUMINAR</option><option>LUMERIS</option></select></Field></div>
    </Modal>}
  </div>
}

// ------------------------------------------------------------------ aba
export default function Controle({ itens, irPara, avisar }) {
  const [mes, setMes] = useState(''), [d, setD] = useState(null), [erro, setErro] = useState(''), [aberto, setAberto] = useState(null), [cfg, setCfg] = useState(null)
  const carregar = useCallback(() => api('estoque/controle' + (mes ? `?mes=${mes}` : '')).then((r) => { setD(r); setErro('') }).catch((e) => setErro(e.message)), [mes])
  useEffect(() => { carregar() }, [carregar])
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Calculando…</div>
  const v = d.valor, c = d.compras, g = d.giro, p = d.parado, pd = d.perdas, pe = d.pendencias, t = c.teto
  const sel = aberto || (pe.total > 0 ? 'pendencias' : 'valor')
  const perdaMes = pd.mes.perdas + pd.mes.faltas
  const cards = [
    ['valor', 'Dinheiro no estoque', brl(v.total), v.variacao == null ? `${v.itens} itens com saldo` : `${v.variacao >= 0 ? '+' : '−'}${brl(Math.abs(v.variacao))} no mês`, 'info'],
    ['compras', `Compras de ${mesBR(d.mes)}`, brl(c.total), t.teto > 0 ? (t.excedente > 0 ? `${brl(t.excedente)} acima do teto` : `${pct(t.usado_pct)} do teto de ${brl(t.limite)}`) : 'sem teto definido', t.excedente > 0 ? 'bad' : t.teto > 0 && t.usado_pct > 85 ? 'warn' : 'info'],
    ['giro', 'Giro e cobertura', g.cobertura_dias == null ? '—' : `${g.cobertura_dias} dias`, g.giro_ano == null ? 'sem consumo em 90 dias' : `gira ${String(g.giro_ano).replace('.', ',')}× por ano`, 'info'],
    ['parado', 'Parado há 30 dias ou mais', brl(p.total), `${pct(p.pct)} do estoque · ${brl(p.faixas['90'].valor)} há 90+ dias`, p.pct > 40 ? 'warn' : 'info'],
    ['perdas', 'Perdas e divergências', brl(perdaMes), pd.mes.pct == null ? 'no mês' : `${pct(pd.mes.pct)} do movimentado`, perdaMes > 0 ? 'warn' : 'ok'],
    ['pendencias', 'Pendências', String(pe.total), pe.total ? 'estoque × contas a pagar' : 'tudo conferido', pe.total ? 'bad' : 'ok'],
  ]
  return <div className="ctl">
    <div className="row no-print" style={{ marginBottom: 10 }}>
      <label className="row" style={{ gap: 6 }}>Mês <input type="month" value={d.mes} onChange={(e) => setMes(e.target.value)} /></label>
      <span className="muted">Valor, giro e parado são sempre de hoje; compras e perdas são do mês escolhido.</span><span className="spacer" />
      <button className="btn sm" onClick={() => setCfg({ teto: d.config.teto || '', desde: d.config.desde })}>Configurar teto</button>
      <button className="btn sm" onClick={() => window.print()}>Imprimir resumo</button></div>
    <div className="cartoes grid g3">{cards.map(([k, lab, val, hint, tom]) => (
      <button type="button" key={k} className={'card kpi cartao clicavel ' + tom + (sel === k ? ' on' : '')} aria-pressed={sel === k} onClick={() => setAberto(k)}>
        <div className="lab">{lab}</div><div className="val">{val}</div><div className="hint">{hint}</div></button>))}</div>
    <div style={{ marginTop: 14 }}>
      {sel === 'valor' && <Valor v={v} />}
      {sel === 'compras' && <Compras c={c} recarregar={carregar} irPara={irPara} avisar={avisar} />}
      {sel === 'giro' && <Giro g={g} />}
      {sel === 'parado' && <Parado p={p} />}
      {sel === 'perdas' && <Perdas p={pd} mes={d.mes} itens={itens} motivos={d.motivos} recarregar={carregar} irPara={irPara} avisar={avisar} />}
      {sel === 'pendencias' && <Pendencias p={pe} recarregar={carregar} irPara={irPara} avisar={avisar} />}
    </div>
    {cfg && <Modal title="Configurar o controle" onClose={() => setCfg(null)} footer={<><button className="btn" onClick={() => setCfg(null)}>Cancelar</button>
      <button className="btn pri" onClick={async () => { try { await api('estoque/controle/config', { method: 'PUT', body: { teto: cfg.teto || 0, desde: cfg.desde } }); setCfg(null); avisar('Configuração salva.'); carregar() } catch (e) { window.alert(e.message) } }}>Salvar</button></>}>
      <div className="fields">
        <Field label="Teto mensal de compras de estoque (R$)"><input type="number" min="0" step="0.01" value={cfg.teto} onChange={(e) => setCfg({ ...cfg, teto: e.target.value })} placeholder="0 = sem teto" /></Field>
        <Field label="Conferir pendências a partir de"><input type="date" value={cfg.desde} onChange={(e) => setCfg({ ...cfg, desde: e.target.value })} /></Field></div>
      <div className="note info" style={{ marginTop: 10 }}>Com teto, a compra que passar do limite do mês entra normalmente no estoque, mas abre um pedido de liberação que aparece aqui para você liberar ou recusar. A data de início evita que entradas antigas (da planilha) virem pendência.</div>
    </Modal>}
  </div>
}
