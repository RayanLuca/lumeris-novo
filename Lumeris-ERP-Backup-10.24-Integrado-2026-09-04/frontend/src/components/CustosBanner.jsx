// Aviso no topo de Custos: o mês de referência ainda não tem as contas fixas -> copia do mês anterior com valores zerados.
import { useCallback, useEffect, useState } from 'react'
import { api, MESES_LONGOS, useApp } from '../lib'
import { useToast } from './ui'

export default function CustosBanner() {
  const { ano, mesFech, refreshKey, bump } = useApp()
  const [pre, setPre] = useState(null)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useToast()
  const load = useCallback(() => { api(`custos/preparar-mes?ano=${ano}&mes=${mesFech}`).then(setPre).catch(() => setPre(null)) }, [ano, mesFech])
  useEffect(load, [load, refreshKey])
  async function preparar() {
    setBusy(true)
    try {
      const r = await api('custos/preparar-mes', { method: 'POST', body: { ano, mes: mesFech } })
      setToast(`${r.criados} conta(s) preparada(s) com valor zerado. Preencha o valor conforme agenda ou paga.`)
      bump()
    } catch (e) { setToast(e.message) } finally { setBusy(false) }
  }
  if (!pre || !pre.a_copiar) return toast
  const [oa, om] = pre.origem
  return (
    <>
      <div className="note" style={{ marginBottom: 12, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <span><b>{MESES_LONGOS[mesFech - 1]}/{ano}</b> ainda não tem {pre.a_copiar} conta(s) fixa(s) de {MESES_LONGOS[om - 1]}/{oa}. Prepare o mês: as contas entram com valor <b>zerado</b> e você preenche conforme agenda ou paga (cada uma vira uma conta a pagar e segue para a DRE).</span>
        <span className="spacer" />
        <button className="btn gold" disabled={busy} onClick={preparar}>Preparar {MESES_LONGOS[mesFech - 1]}</button>
      </div>
      {toast}
    </>
  )
}
