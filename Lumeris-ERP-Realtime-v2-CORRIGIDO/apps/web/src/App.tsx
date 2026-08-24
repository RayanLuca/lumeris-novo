import { Navigate, Route, Routes } from 'react-router-dom';
import { token } from './api';
import AppShell from './layouts/AppShell';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import CRMPage from './pages/CRMPage';
import SalesRankingPage from './pages/SalesRankingPage';
import SalesPage from './pages/SalesPage';
import PeoplePage from './pages/PeoplePage';
import ReceivablePage from './pages/ReceivablePage';
import PayablePage from './pages/PayablePage';
import BanksPage from './pages/BanksPage';
import BankTransactionsPage from './pages/BankTransactionsPage';
import BankIntegrationsPage from './pages/BankIntegrationsPage';
import InvoicesPage from './pages/InvoicesPage';
import ProjectsPage from './pages/ProjectsPage';
import ProtocolsPage from './pages/ProtocolsPage';
import InstallationsPage from './pages/InstallationsPage';
import StockPage from './pages/StockPage';
import StockMovementsPage from './pages/StockMovementsPage';
import ReportsPage from './pages/ReportsPage';
import UsersPage from './pages/UsersPage';
import RolesPage from './pages/RolesPage';
import AuditPage from './pages/AuditPage';
import SettingsPage from './pages/SettingsPage';

function Protected() { return token() ? <AppShell /> : <Navigate to="/login" replace />; }
export default function App(){
  return <Routes>
    <Route path="/login" element={<LoginPage/>}/>
    <Route element={<Protected/>}>
      <Route index element={<DashboardPage/>}/>
      <Route path="crm" element={<CRMPage/>}/><Route path="ranking-vendas" element={<SalesRankingPage/>}/><Route path="vendas" element={<SalesPage/>}/><Route path="pessoas" element={<PeoplePage/>}/>
      <Route path="receber" element={<ReceivablePage/>}/><Route path="pagar" element={<PayablePage/>}/><Route path="bancos" element={<BanksPage/>}/><Route path="movimentacoes-bancarias" element={<BankTransactionsPage/>}/><Route path="apis-bancarias" element={<BankIntegrationsPage/>}/><Route path="notas-fiscais" element={<InvoicesPage/>}/>
      <Route path="projetos" element={<ProjectsPage/>}/><Route path="protocolos" element={<ProtocolsPage/>}/><Route path="instalacoes" element={<InstallationsPage/>}/><Route path="estoque" element={<StockPage/>}/><Route path="movimentacoes-estoque" element={<StockMovementsPage/>}/>
      <Route path="relatorios" element={<ReportsPage/>}/><Route path="usuarios" element={<UsersPage/>}/><Route path="perfis" element={<RolesPage/>}/><Route path="auditoria" element={<AuditPage/>}/><Route path="configuracoes" element={<SettingsPage/>}/>
    </Route>
    <Route path="*" element={<Navigate to="/" replace/>}/>
  </Routes>
}
