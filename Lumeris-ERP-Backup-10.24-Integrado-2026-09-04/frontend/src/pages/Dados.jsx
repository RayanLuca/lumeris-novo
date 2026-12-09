import { useEffect, useRef, useState } from 'react'
import { api, dateBR, download, fileToBase64, useApp } from '../lib'
import { Icon, useToast } from '../components/ui'

function Importar({ titulo, descr, rota, nomeArquivo, accept, comAno, modos, modoInicial, formatar }) {
  const { bump, reloadMeta, ano, go } = useApp()
  const ref = useRef()
  const [modo, setModo] = useState(modoInicial || 'substituir')
  const [anoImp, setAnoImp] = useState(ano)
  const [res, setRes] = useState(null)
  const [erro, setErro] = useState('')
  const [busy, setBusy] = useState(false)
  async function enviar(f) {
    if (!f) return
    if ((modo === 'substituir' || modo === 'meses') && !window.confirm(`Isto substitui ${modo === 'meses' ? 'os custos dos meses presentes na planilha' : 'os dados atuais'} pelos da planilha “${f.name}”. Uma cópia de segurança é criada antes. Continuar?`)) return
    setBusy(true); setErro(''); setRes(null)
    try {
      const r = await api('importar/' + rota, { method: 'POST', body: { nome: f.name, base64: await fileToBase64(f), modo, ano: comAno ? Number(anoImp) : undefined } })
      setRes(r); await reloadMeta(); bump()
    } catch (e) { setErro(e.message) }
    setBusy(false)
  }
  return (
    <div className="card">
      <h2>{titulo}</h2><div className="sub">{descr}</div>
      <div className="row">
        <select value={modo} onChange={(e) => setModo(e.target.value)} aria-label="Modo">{(modos || [['substituir', 'Substituir dados atuais'], ['acrescentar', 'Acrescentar aos dados atuais']]).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        {comAno && <label className="row" style={{ gap: 6 }}>Ano dos custos <input type="number" value={anoImp} onChange={(e) => setAnoImp(e.target.value)} style={{ width: 84 }} /></label>}
        <button className="btn gold" disabled={busy} onClick={() => ref.current.click()}>{busy ? 'Importando…' : `Escolher ${nomeArquivo}`}</button>
        <input ref={ref} type="file" accept={accept} hidden onChange={(e) => { enviar(e.target.files[0]); e.target.value = '' }} />
      </div>
      {erro && <div className="err" style={{ marginTop: 10 }}>{erro}</div>}
      {res && formatar && <div className="note info" style={{ marginTop: 10 }}>{formatar(res, go)}</div>}
      {res && !formatar && <div className="note info" style={{ marginTop: 10 }}>Importação concluída: {Object.entries(res).filter(([k, v]) => k !== 'avisos' && v).map(([k, v]) => `${v} ${k.replace('_', ' ')}`).join(' · ') || 'nada novo encontrado'}.{(res.avisos || []).map((a) => ' ' + a)}<div className="chips">{[['instalacao', 'Projetos instalação'], ['manutencao', 'Projetos manutenção'], ['continua', 'Manutenção contínua'], ['seguros', 'ISS / IMS'], ['custos', 'Custos'], ['lancamentos', 'Lançamentos']].filter(([k]) => res[k]).map(([k, l]) => <button key={k} className="btn sm" onClick={() => go(k === 'lancamentos' ? 'conciliacao' : k)}>Ver {l} ({res[k]})</button>)}<button className="btn sm gold" onClick={() => go('resumo')}>Ver Resumo</button></div></div>}
    </div>
  )
}

export default function Dados() {
  const { visao, ano, meta, bump, refreshKey } = useApp()
  const [bks, setBks] = useState([])
  const [toast, setToast] = useToast()
  const load = () => api('backup').then(setBks)
  useEffect(() => { load() }, [refreshKey])
  async function criar() { const r = await api('backup', { method: 'POST', body: {} }); setToast('Cópia criada: ' + r.arquivo); load() }
  async function restaurar(a) {
    if (!window.confirm(`Restaurar o banco a partir de “${a}”? Os dados atuais serão substituídos (uma cópia do estado atual é criada antes).`)) return
    await api('backup/restaurar', { method: 'POST', body: { arquivo: a } }); setToast('Backup restaurado.'); bump()
  }
  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="grid g2">
        <Importar titulo="Importar a planilha DRE_LUMERIS.xlsx" rota="dre" nomeArquivo="DRE_LUMERIS.xlsx" accept=".xlsx" comAno
          descr="Traz parâmetros, projetos de instalação e manutenção, manutenção preventiva, seguro e monitoramento (ISS/IMS) e custos. Use na primeira vez e sempre que quiser recarregar do Excel." />
        <Importar titulo="Importar só os custos (planilha de custos)" rota="custos" nomeArquivo="planilha de custos" accept=".xlsx,.xlsm" comAno modoInicial="acrescentar"
          modos={[['acrescentar', 'Acrescentar sem duplicar (recomendado para o próximo mês)'], ['meses', 'Substituir só os meses da planilha'], ['substituir', 'Substituir todos os custos dos anos da planilha']]}
          descr="Para lançar os custos do próximo mês sem mexer em mais nada (parâmetros, projetos e contas a receber ficam intactos). Aceita a aba CUSTOS da DRE_LUMERIS ou qualquer planilha com Mês (ou Data), Código DRE, Descrição e Valor (ou Iluminar / Lumeris). Status OK = já pago; vazio = conta a pagar em aberto. Uma cópia de segurança é criada antes." />
        <Importar titulo="Importar a planilha Conciliacao_Bancaria.xlsm" rota="conciliacao" nomeArquivo="Conciliacao_Bancaria.xlsm" accept=".xlsm,.xlsx"
          descr="Traz categorias, de-para, configuração dos extratos, lançamentos e os extratos colados nas abas Inter e Santander." />
        <Importar titulo="Atualizar o estoque (Controle Estoque - Materiais.xlsx)" rota="estoque" nomeArquivo="planilha de estoque" accept=".xlsx,.xlsm"
          modos={[['substituir', 'Atualizar com a planilha (substitui a importação anterior)']]}
          descr="Enquanto o estoque ainda é controlado na planilha: lê as abas Base_Estoque, Requisicao e Abastecimento. Itens são casados pelo nome; compras e requisições da importação anterior são trocadas pelas da planilha (o que foi lançado direto no sistema fica; linha da planilha igual a um lançamento do sistema — mesma data, item e quantidade — é ignorada para não contar duas vezes). Requisições com o ID de um projeto cadastrado somam no Estoque do projeto; as demais ficam em Estoque › Destinos para vincular. Uma cópia de segurança é criada antes."
          formatar={(r, go) => <>
            Estoque atualizado: {r.itens_novos} itens novos, {r.itens_atualizados} atualizados, {r.entradas} compras e {r.requisicoes} requisições
            ({r.vinculadas} vinculadas a projetos/centros, {r.sem_vinculo} sem vínculo).
            {r.duplicadas_ignoradas?.length > 0 && <div className="note info" style={{ marginTop: 6 }}><b>{r.duplicadas_ignoradas.length} linhas da planilha já estavam lançadas no sistema</b> (mesma data, item e quantidade) e não foram contadas de novo: {r.duplicadas_ignoradas.slice(0, 6).join(' · ')}{r.duplicadas_ignoradas.length > 6 ? ' …' : ''}</div>}
            {r.itens_sem_cadastro?.length > 0 && <div style={{ marginTop: 6 }}>{r.itens_sem_cadastro.length} itens usados nas abas não estão na Base_Estoque e foram criados sem custo: {r.itens_sem_cadastro.slice(0, 8).join(', ')}{r.itens_sem_cadastro.length > 8 ? '…' : ''}</div>}
            {r.linhas_ignoradas?.length > 0 && <div style={{ marginTop: 6 }}><b>{r.linhas_ignoradas.length} linhas não foram lidas</b> (corrija na planilha e suba de novo): {r.linhas_ignoradas.slice(0, 6).join(' · ')}{r.linhas_ignoradas.length > 6 ? ' …' : ''}</div>}
            <div className="chips"><button className="btn sm gold" onClick={() => go('estoque')}>Abrir Estoque</button></div>
          </>} />
      </div>
      <div className="card">
        <h2>Exportar para Excel</h2><div className="sub">Para enviar à diretoria ou guardar uma cópia nas planilhas.</div>
        <div className="row">
          <button className="btn" onClick={() => download(`export/relatorio.xlsx?visao=${visao}&ano=${ano}`)}><Icon n="down" /> Relatório gerencial (Resumo, DRE, KPIs)</button>
          <button className="btn" onClick={() => download('export/dados.xlsx')}><Icon n="down" /> Dados completos (projetos e custos)</button>
          <button className="btn" onClick={() => download('export/conciliacao.xlsx')}><Icon n="down" /> Conciliação bancária</button>
        </div>
      </div>
      <div className="card">
        <div className="row"><div><h2>Cópias de segurança</h2><div className="sub">Criadas automaticamente ao abrir, ao fechar e a cada 15 minutos com alterações. Ficam em: <code>{meta.pasta_backup}</code></div></div><span className="spacer" /><button className="btn pri" onClick={criar}>Criar cópia agora</button></div>
        <div className="note info" style={{ marginBottom: 10 }}>Banco de dados em uso: <code>{meta.banco}</code></div>
        <div className="tablewrap" style={{ maxHeight: 320 }}><table className="t"><thead><tr><th>Arquivo</th><th>Data</th><th className="num">Tamanho</th><th /></tr></thead><tbody>
          {bks.map((b) => <tr key={b.arquivo}><td>{b.arquivo}</td><td>{dateBR(b.data.slice(0, 10))} {b.data.slice(11, 16)}</td><td className="num">{(b.tamanho / 1024).toFixed(0)} KB</td><td><button className="btn sm" onClick={() => restaurar(b.arquivo)}>Restaurar</button></td></tr>)}
          {bks.length === 0 && <tr><td colSpan={4} style={{ color: 'var(--muted)' }}>Nenhuma cópia ainda.</td></tr>}
        </tbody></table></div>
      </div>
      <div className="card"><h2>Sobre</h2><div className="sub" style={{ margin: 0 }}>Lumeris Financeiro {meta.versao} · roda 100% neste computador, sem internet. Seus dados não saem desta máquina.</div></div>
      {toast}
    </div>
  )
}
