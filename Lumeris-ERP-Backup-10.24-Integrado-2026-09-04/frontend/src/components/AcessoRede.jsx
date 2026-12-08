import { useEffect, useState } from 'react'
import { api } from '../lib'
import { Field, useToast } from './ui'

// Parâmetros › Acesso pela rede: liga o acesso de outro aparelho no Wi-Fi. Desde 27/11/2026 cada pessoa entra com o
// próprio usuário (liberado abaixo, em Acesso por funcionário); as senhas gerais de operador e master foram desligadas.
export default function AcessoRede() {
  const [d, setD] = useState(null), [ativo, setAtivo] = useState(false), [erro, setErro] = useState('')
  const [toast, setToast] = useToast()
  const load = () => api('acesso').then((r) => { setD(r); setAtivo(r.ativo) })
  useEffect(() => { load() }, [])
  async function salvar() {
    setErro('')
    try {
      await api('acesso', { method: 'PUT', body: { ativo } })
      await load()
      setToast('Configuração salva.')
    } catch (e) { setErro(e.message) }
  }
  if (!d) return null
  const precisaReiniciar = d.ativo !== d.rodando_em_rede
  return (
    <div className="card">
      <h2>Acesso pela rede (Wi-Fi)</h2>
      <div className="sub">Outra pessoa na mesma rede abre o sistema pelo navegador e entra com o <b>próprio usuário e senha</b>, liberados em “Acesso por funcionário”. As senhas gerais de operador e master foram desligadas. O sistema precisa estar aberto aqui (janela preta).</div>
      {erro && <div className="err" style={{ marginBottom: 10 }}>{erro}</div>}
      <div className="fields" style={{ marginTop: 10 }}>
        <Field label="Acesso pela rede"><label className="row" style={{ gap: 6 }}><input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} /> Liberar outro aparelho no Wi-Fi</label></Field>
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <span className="spacer" /><button className="btn pri" onClick={() => salvar()}>Salvar</button>
      </div>
      {precisaReiniciar && <div className="note" style={{ marginTop: 12 }}><b>Falta reiniciar:</b> feche a janela preta e abra o INICIAR.bat de novo para {d.ativo ? 'liberar' : 'bloquear'} o acesso pela rede. Se o Windows perguntar sobre o firewall, clique em <b>Permitir</b> (rede privada).</div>}
      {d.ativo && d.rodando_em_rede && <div className="note info" style={{ marginTop: 12 }}>
        Acesso pela rede <b>ligado</b>. Endereço para a outra pessoa abrir no navegador (no celular ou computador, no mesmo Wi-Fi):
        <div style={{ marginTop: 6, fontSize: 16 }}>{d.enderecos.map((e) => <div key={e}><code>{e}</code></div>)}</div>
        <div style={{ marginTop: 6 }}>Se o endereço mudar (o roteador pode trocar o IP do notebook), ele aparece aqui e na janela preta.</div>
        <div style={{ marginTop: 8 }}><b>Conexão cifrada (HTTPS).</b> Na primeira vez, o navegador do aparelho avisa que o certificado não é reconhecido
          (ele é deste computador, não de uma empresa certificadora). Confira se a digital mostrada pelo navegador (SHA-256) começa igual a esta e
          toque em <b>Avançado › Continuar</b>:</div>
        {d.digital && <div style={{ marginTop: 4 }}><code style={{ fontSize: 12, wordBreak: 'break-all' }}>{d.digital}</code></div>}
      </div>}
      {toast}
    </div>
  )
}
