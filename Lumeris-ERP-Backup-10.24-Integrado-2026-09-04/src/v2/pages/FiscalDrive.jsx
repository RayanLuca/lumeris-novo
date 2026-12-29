import { useCallback, useEffect, useState } from 'react'
import { api, dateBR } from '../lib'

// Configuração fiscal > Google Drive: liga o envio do PDF e do XML das notas para a pasta 07- Fiscal e mostra o andamento
const quando = (t) => (t ? `${dateBR(String(t).slice(0, 10))} às ${String(t).slice(11, 16)}` : 'ainda não rodou')
export function CfgDrive({ setToast }) {
  const [d, setD] = useState(null), [erro, setErro] = useState(''), [busy, setBusy] = useState(false)
  const load = useCallback(() => api('fiscal/config/drive').then((r) => { setD(r); setErro('') }).catch((e) => setErro(e.message)), [])
  useEffect(() => { load() }, [load])
  const andando = !!d?.em_andamento
  useEffect(() => { if (!andando) return undefined; const t = setInterval(load, 5000); return () => clearInterval(t) }, [andando, load])
  async function fazer(method, body, msg) {
    setBusy(true)
    try { setD(await api('fiscal/config/drive', { method, body })); setToast(msg); setTimeout(load, 2500) } catch (e) { window.alert(e.message) } finally { setBusy(false) }
  }
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  return <div className="card">
    <div className="row"><h2 style={{ margin: 0 }}>Notas no Google Drive</h2><span className="spacer" />
      {d.ligado && <button className="btn" disabled={busy || andando || !d.faltam} onClick={() => fazer('POST', {}, 'Envio iniciado.')}>{andando ? 'Enviando…' : 'Enviar agora'}</button>}
      <button className={'btn' + (d.ligado ? '' : ' gold')} disabled={busy || d.conferencia} onClick={() => fazer('PUT', { ligado: !d.ligado }, d.ligado ? 'Envio desligado.' : 'Envio ligado.')}>{d.ligado ? 'Desligar' : 'Ligar o envio'}</button></div>
    <p className="muted">O PDF e o XML de cada nota emitida ou recebida vão para <b>07- Fiscal</b>, separados por ano, empresa e mês da emissão. Vale para as duas empresas e para notas a partir de {dateBR(d.desde)}. Nota cancelada vai para “03- Canceladas e correções”.</p>
    {d.conferencia && <div className="note">Este é o site de conferência. Ligue pelo ERP oficial.</div>}
    {d.erro && <div className="err" role="alert">{d.erro}</div>}
    <table className="t"><tbody>
      <tr><td>Situação</td><td className="num">{d.ligado ? 'Ligado, confere a cada 10 minutos' : 'Desligado'}</td></tr>
      <tr><td>Arquivos já enviados</td><td className="num">{d.enviados}</td></tr>
      <tr><td>Arquivos por enviar</td><td className="num">{d.faltam}</td></tr>
      <tr><td>Última rodada</td><td className="num">{quando(d.ultima)}</td></tr>
    </tbody></table>
    {d.com_erro.length > 0 && <><h3>Arquivos com erro (o sistema tenta de novo sozinho)</h3>
      <table className="t"><tbody>{d.com_erro.map((x) => <tr key={x.nome}><td>{x.nome}</td><td className="muted">{x.erro}</td></tr>)}</tbody></table></>}
  </div>
}
