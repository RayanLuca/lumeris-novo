import React from 'react';
import Sidebar from './Sidebar';
import Topbar from './Topbar';
import DashboardPage from '../../pages/Dashboard';
import CrmPage from '../../pages/Crm';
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
import ContaAzulPage from '../../pages/ContaAzul';
import CustosProjetosPage from '../../pages/CustosProjetos';
import VisualizarCustosProjetoPage from '../../pages/VisualizarCustosProjeto';
import DetalheCustosProjetoPage from '../../pages/DetalheCustosProjeto';

export default function AppLayout() {
  return (
    <div className="app-shell hidden" id="appShell">
      <Sidebar />
      <main className="main">
        <Topbar />
        <DashboardPage />
        <CrmPage />
        <FinanceiroGeralPage />
        <CustosProjetosPage />
        <DetalheCustosProjetoPage />
        <ContaAzulPage />
        <ReceberPage />
        <PagarPage />
        <VendasPage />
        <ProjetosPage />
        <VisualizarCustosProjetoPage />
        <ProtocolosPage />
        <InstalacoesPage />
        <BancoPage />
        <ApisbancariasPage />
        <NotasfiscaisPage />
        <EstoquePage />
        <CrmSupportPage />
        <PessoasPage />
        <ConfiguracaoPropostasPage />
        <UsuariosPage />
        <RelatoriosPage />
      </main>
    </div>
  );
}
