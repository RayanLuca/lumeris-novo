import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './Hoje.css';

// Fase A (22/12/2026) — tela inicial "Hoje": o que fazer agora, por função.
// Só reorganiza a entrada: atalhos abrem as telas atuais (respeitando a
// permissão que o legacy já aplicou ao menu) e os alertas vêm da mesma
// fonte do Lumerinho (GET /api/v2/lumerinho/alertas). Nada grava daqui.

const ACOES_RAPIDAS = [
  { id: 'nova-proposta', rotulo: 'Nova proposta', ajuda: 'montar preço e proposta', view: 'v2-precificacao', funcoes: ['vendedor', 'admin', 'geral'] },
  { id: 'agendar-instalacao', rotulo: 'Agendar instalação', ajuda: 'marcar na agenda', view: 'v2-agenda', funcoes: ['vendedor', 'instalador', 'admin', 'geral'] },
  { id: 'chegou-material', rotulo: 'Chegou material', ajuda: 'dar entrada no estoque', view: 'v2-estoque', funcoes: ['instalador', 'estoque', 'admin', 'geral'] },
  { id: 'saiu-para-obra', rotulo: 'Saiu para obra', ajuda: 'dar saída do estoque', view: 'v2-estoque', funcoes: ['instalador', 'estoque', 'admin', 'geral'] },
  { id: 'presenca-hoje', rotulo: 'Presença de hoje', ajuda: 'marcar quem veio', view: 'v2-presenca', funcoes: ['instalador', 'admin', 'geral'] },
  { id: 'lancar-conta', rotulo: 'Lançar conta', ajuda: 'conta a pagar ou receber', view: 'v2-pagar', funcoes: ['financeiro', 'admin', 'geral'] },
  { id: 'preparar-nota', rotulo: 'Preparar nota', ajuda: 'nota do projeto entregue', view: 'v2-fiscal', funcoes: ['financeiro', 'admin', 'geral'] },
  { id: 'fechar-mes', rotulo: 'Fechar o mês', ajuda: 'relatórios e resultado (DRE)', view: 'v2-relatorios', funcoes: ['financeiro', 'admin', 'geral'] },
];

const AGORA_POR_FUNCAO = {
  vendedor: [
    { rotulo: 'Clientes e leads sem retorno', ajuda: 'quem está esperando resposta', view: 'v2-crm' },
    { rotulo: 'Propostas em aberto', ajuda: 'preço e proposta', view: 'v2-precificacao' },
    { rotulo: 'Rank de vendas', ajuda: 'como está o mês', view: 'v2-rankvendas' },
  ],
  instalador: [
    { rotulo: 'Instalações de hoje', ajuda: 'agenda e cronograma', view: 'v2-agenda' },
    { rotulo: 'Presença da equipe', ajuda: 'marcar quem veio', view: 'v2-presenca' },
    { rotulo: 'Entrega técnica', ajuda: 'entregas pendentes', view: 'v2-entregas' },
    { rotulo: 'Projetos', ajuda: 'status de todas as obras', view: 'v2-visaogeral' },
  ],
  financeiro: [
    { rotulo: 'Contas a pagar', ajuda: 'o que vence', view: 'v2-pagar' },
    { rotulo: 'Contas a receber', ajuda: 'quem deve', view: 'v2-receber' },
    { rotulo: 'Banco', ajuda: 'conciliação do extrato', view: 'v2-conciliacao' },
    { rotulo: 'Notas fiscais', ajuda: 'painel fiscal', view: 'v2-fiscal' },
  ],
  estoque: [
    { rotulo: 'Estoque', ajuda: 'chegou, saiu e saldo', view: 'v2-estoque' },
    { rotulo: 'Compras e fornecedores', ajuda: 'pedidos e fornecedores', view: 'v2-fornecedores' },
  ],
  admin: [
    { rotulo: 'Visão geral', ajuda: 'dashboard', view: 'dashboard' },
    { rotulo: 'Projetos', ajuda: 'status de todos', view: 'v2-visaogeral' },
    { rotulo: 'Relatórios e fechamento', ajuda: 'resultado do mês (DRE)', view: 'v2-relatorios' },
    { rotulo: 'Rank de vendas', ajuda: 'como está o mês', view: 'v2-rankvendas' },
  ],
  geral: [
    { rotulo: 'Agenda', ajuda: 'compromissos e instalações', view: 'v2-agenda' },
    { rotulo: 'Projetos', ajuda: 'status de todos', view: 'v2-visaogeral' },
    { rotulo: 'Avisos da equipe', ajuda: 'comunicação', view: 'v2-avisos' },
  ],
};

const ROTULO_FUNCAO = {
  vendedor: 'Vendas',
  instalador: 'Obra e instalação',
  financeiro: 'Financeiro',
  estoque: 'Estoque',
  admin: 'Diretoria',
  geral: 'Sua rotina',
};

function funcaoDoUsuario(user) {
  if (!user) return 'geral';
  const setores = Array.isArray(user.sectors) ? user.sectors : [];
  if (user.role === 'administrador' || setores.includes('diretoria')) return 'admin';
  if (user.role === 'gerente_comercial' || setores.includes('comercial') || setores.includes('vendas')) return 'vendedor';
  if (setores.includes('financeiro')) return 'financeiro';
  if (setores.includes('instaladores') || setores.includes('projetos') || setores.includes('engenharia') || setores.includes('presencas') || setores.includes('protocolos')) return 'instalador';
  if (user.role === 'estoque' || setores.includes('estoque')) return 'estoque';
  return 'geral';
}

function itemDoMenu(view) {
  return document.querySelector(`.nav-item[data-view="${view}"]`);
}

function podeAbrir(view) {
  const item = itemDoMenu(view);
  return Boolean(item) && !item.classList.contains('hidden');
}

export default function HojePage() {
  const [usuario, setUsuario] = useState(null);
  const [alertas, setAlertas] = useState({ estado: 'esperando', texto: '' });
  const [, setTick] = useState(0);
  const secaoRef = useRef(null);
  const alertasBuscados = useRef(false);

  const buscarAlertas = useCallback(() => {
    if (alertasBuscados.current) return;
    alertasBuscados.current = true;
    setAlertas({ estado: 'carregando', texto: '' });
    fetch('/api/v2/lumerinho/alertas', { credentials: 'same-origin', headers: { 'X-Lumeris': '1' } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((r) => setAlertas({ estado: 'ok', texto: String(r?.texto || '').trim() }))
      .catch(() => setAlertas({ estado: 'erro', texto: '' }));
  }, []);

  useEffect(() => {
    const aoEntrar = (event) => {
      setUsuario(event.detail?.user || null);
      setTick((t) => t + 1);
      buscarAlertas();
      // o legacy aplica a permissão ao menu logo depois do login
      setTimeout(() => setTick((t) => t + 1), 600);
    };
    window.addEventListener('lumeris:authenticated', aoEntrar);
    // sessão restaurada ao abrir: o nome já está na barra lateral
    const nome = document.getElementById('sessionUserName')?.textContent?.trim();
    if (nome) {
      setUsuario((atual) => atual || { name: nome, role: '', sectors: [] });
      buscarAlertas();
    }
    return () => window.removeEventListener('lumeris:authenticated', aoEntrar);
  }, [buscarAlertas]);

  const funcao = funcaoDoUsuario(usuario);
  const agora = useMemo(
    () => (AGORA_POR_FUNCAO[funcao] || AGORA_POR_FUNCAO.geral).filter((item) => podeAbrir(item.view)),
    // podeAbrir lê o DOM do menu; o tick acima força a releitura após o login
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [funcao, usuario],
  );
  const acoes = useMemo(
    () => ACOES_RAPIDAS.filter((acao) => acao.funcoes.includes(funcao) && podeAbrir(acao.view)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [funcao, usuario],
  );

  function abrir(view, acaoId) {
    const item = itemDoMenu(view);
    if (!item || item.classList.contains('hidden')) return;
    if (acaoId) {
      try { sessionStorage.setItem('lumeris:acao-rapida', JSON.stringify({ acao: acaoId, view, em: Date.now() })); } catch (_) {}
      window.dispatchEvent(new CustomEvent('lumeris:acao-rapida', { detail: { acao: acaoId, view } }));
    }
    item.click();
  }

  function perguntarAoLumerinho() {
    document.getElementById('lumerinhoFab')?.click();
  }

  const primeiroNome = String(usuario?.name || usuario?.username || '').trim().split(/\s+/)[0];

  return (
    <section className="view" id="hoje" ref={secaoRef}>
      <div className="hoje">
        <header className="hoje-cabecalho">
          <div>
            <span className="hoje-etiqueta">{ROTULO_FUNCAO[funcao]}</span>
            <h2>{primeiroNome ? `Olá, ${primeiroNome}` : 'Olá'}</h2>
            <p>O que fazer agora, sem procurar no menu.</p>
          </div>
          <button type="button" className="hoje-lumerinho" onClick={perguntarAoLumerinho}>
            Perguntar ao Lumerinho
          </button>
        </header>

        <div className="hoje-grade">
          <section className="hoje-cartao hoje-agora" aria-label="O que fazer agora">
            <h3>O que fazer agora</h3>
            {agora.length ? (
              <ul className="hoje-lista">
                {agora.map((item) => (
                  <li key={item.view + item.rotulo}>
                    <button type="button" onClick={() => abrir(item.view)}>
                      <strong>{item.rotulo}</strong>
                      <small>{item.ajuda}</small>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hoje-vazio">Nenhum atalho liberado para o seu perfil ainda. Fale com o administrador.</p>
            )}
          </section>

          <section className="hoje-cartao hoje-alertas" aria-label="Alertas do dia">
            <h3>Alertas do dia</h3>
            {alertas.estado === 'carregando' || alertas.estado === 'esperando' ? (
              <p className="hoje-vazio">Carregando os alertas…</p>
            ) : alertas.estado === 'erro' ? (
              <p className="hoje-vazio">Não consegui carregar os alertas agora. Pergunte “alertas do dia” ao Lumerinho.</p>
            ) : alertas.texto ? (
              <div className="hoje-alertas-texto">{alertas.texto}</div>
            ) : (
              <p className="hoje-vazio">Nenhum alerta para hoje. 🎉</p>
            )}
          </section>
        </div>

        <section className="hoje-cartao hoje-acoes" aria-label="Ações rápidas">
          <h3>Ações rápidas</h3>
          <p className="hoje-acoes-ajuda">Um clique abre a tela certa. Nada é gravado sem você confirmar lá.</p>
          {acoes.length ? (
            <div className="hoje-acoes-grade">
              {acoes.map((acao) => (
                <button key={acao.id} type="button" className="hoje-acao" onClick={() => abrir(acao.view, acao.id)}>
                  <strong>{acao.rotulo}</strong>
                  <small>{acao.ajuda}</small>
                </button>
              ))}
            </div>
          ) : (
            <p className="hoje-vazio">Nenhuma ação rápida liberada para o seu perfil ainda.</p>
          )}
        </section>
      </div>
    </section>
  );
}
