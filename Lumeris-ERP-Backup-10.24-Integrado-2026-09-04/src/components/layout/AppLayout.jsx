import React, { useState } from 'react';
import Sidebar from './Sidebar';
import Topbar from './Topbar';
import DashboardPage from '../../pages/Dashboard';
import HojePage from '../../pages/Hoje';
import CrmPage from '../../pages/Crm';
import ClientesPage from '../../pages/Clientes';
import ReceberPage from '../../pages/Receber';
import PagarPage from '../../pages/Pagar';
import VendasPage from '../../pages/Vendas';
import ProjetosPage from '../../pages/Projetos';
import ProtocolosPage from '../../pages/Protocolos';
import InstalacoesPage from '../../pages/Instalacoes';
import BancoPage from '../../pages/Banco';
import ApisbancariasPage from '../../pages/Apisbancarias';
import NotasfiscaisPage from '../../pages/Notasfiscais';
import EstoquePage from '../../pages/Estoque';
import CrmSupportPage from '../../pages/CrmSupport';
import PessoasPage from '../../pages/Pessoas';
import UsuariosPage from '../../pages/Usuarios';
import ConfiguracaoPropostasPage from '../../pages/ConfiguracaoPropostas';
import RelatoriosPage from '../../pages/Relatorios';
import FinanceiroGeralPage from '../../pages/FinanceiroGeral';
import VisualizarCustosProjetoPage from '../../pages/VisualizarCustosProjeto';
import DetalheCustosProjetoPage from '../../pages/DetalheCustosProjeto';
import StatusVendasPage from '../../pages/StatusVendas';
import StatusFinanceiroPage from '../../pages/StatusFinanceiro';
import StatusProtocolosPage from '../../pages/StatusProtocolos';
import StatusInstalacaoPage from '../../pages/StatusInstalacao';
import StatusEntregaKitPage from '../../pages/StatusEntregaKit';
import VisualizacaoProjetoPage from '../../pages/VisualizacaoProjeto';
import DetalheVisualizacaoProjetoPage from '../../pages/DetalheVisualizacaoProjeto';
import WorkflowStatusDialog from '../overlays/WorkflowStatusDialog';
import LumerinhoChatbot from '../overlays/LumerinhoChatbot';
import NotificationsPage from '../../pages/NotificationsPage';
import ConversationsPage from '../../pages/ConversationsPage';
import PresencasPage from '../../pages/Presencas';
import LssInsurancePage from '../../pages/LssInsurance';
import V2App from '../../v2/V2App';

export default function AppLayout() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  function toggleSidebar() {
    const nextCollapsed = !sidebarCollapsed;
    setSidebarCollapsed(nextCollapsed);
    document.getElementById('appShell')?.classList.toggle('sidebar-collapsed', nextCollapsed);
  }

  return (
    <div className="app-shell hidden" id="appShell">
      <Sidebar />
      <main className="main">
        <Topbar sidebarCollapsed={sidebarCollapsed} onToggleSidebar={toggleSidebar} />
        <HojePage />
        <DashboardPage />
        <ClientesPage />
        <CrmPage />
        <LssInsurancePage />
        <FinanceiroGeralPage />
        <DetalheCustosProjetoPage />
        <ReceberPage />
        <PagarPage />
        <VendasPage />
        <ProjetosPage />
        <VisualizarCustosProjetoPage />
        <VisualizacaoProjetoPage />
        <DetalheVisualizacaoProjetoPage />
        <StatusVendasPage />
        <StatusFinanceiroPage />
        <StatusProtocolosPage />
        <StatusInstalacaoPage />
        <StatusEntregaKitPage />
        <ProtocolosPage />
        <InstalacoesPage />
        <PresencasPage />
        <BancoPage />
        <ApisbancariasPage />
        <NotasfiscaisPage />
        <EstoquePage />
        <CrmSupportPage />
        <PessoasPage />
        <ConfiguracaoPropostasPage />
        <UsuariosPage />
        <RelatoriosPage />
        <NotificationsPage />
        <ConversationsPage />
        {/* Telas da Aplicação 2 (seções .view v2-*); as antigas substituídas seguem montadas, fora do menu. */}
        <V2App />
        <WorkflowStatusDialog />
      </main>
      <LumerinhoChatbot />
    </div>
  );
}
