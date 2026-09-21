/**
 * API Service - Lumeris ERP
 * Busca dados reais do backend
 * Substitui dados mockados por dados do banco de dados
 */

class LumerisAPIService {
  constructor(baseUrl = '/api') {
    this.baseUrl = baseUrl;
    this.token = null;
  }

  /**
   * Define o token de autenticação
   */
  setToken(token) {
    this.token = token;
    try { localStorage.setItem('lumeris-access-token', token); } catch (_) {}
    try { sessionStorage.setItem('lumeris-access-token', token); } catch (_) {}
  }

  /**
   * Faz requisição autenticada à API
   */
  async fetch(endpoint, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      ...options.headers,
    };

    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    } else {
      const token = localStorage.getItem('lumeris-access-token') || sessionStorage.getItem('lumeris-access-token');
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
    }

    const response = await fetch(`${this.baseUrl}${endpoint}`, {
      ...options,
      headers,
    });

    if (!response.ok) {
      if (response.status === 401) {
        // Token expirado, limpar e redirecionar para login
        try { localStorage.removeItem('lumeris-access-token'); } catch (_) {}
        try { sessionStorage.removeItem('lumeris-access-token'); } catch (_) {}
        window.dispatchEvent(new Event('lumeris:auth-invalid'));
        throw new Error('Sessão expirada');
      }
      const error = await response.text();
      throw new Error(`API Error: ${response.status} - ${error}`);
    }

    return response.json();
  }

  /**
   * Faz sync completo dos dados do backend
   */
  async syncAll() {
    try {
      const response = await this.fetch('/sync', {
        method: 'GET',
      });
      return response;
    } catch (error) {
      console.error('Erro ao sincronizar dados:', error);
      throw error;
    }
  }

  /**
   * Busca todas as pessoas (clientes, fornecedores)
   */
  async getPeople(filters = {}) {
    try {
      const query = new URLSearchParams(filters).toString();
      const response = await this.fetch(`/data/people${query ? '?' + query : ''}`);
      return response.data || [];
    } catch (error) {
      console.warn('Erro ao buscar pessoas:', error);
      return [];
    }
  }

  /**
   * Busca todos os itens de estoque
   */
  async getStockItems(filters = {}) {
    try {
      const query = new URLSearchParams(filters).toString();
      const response = await this.fetch(`/data/stockItems${query ? '?' + query : ''}`);
      return response.data || [];
    } catch (error) {
      console.warn('Erro ao buscar itens de estoque:', error);
      return [];
    }
  }

  /**
   * Busca transações financeiras
   */
  async getTransactions(filters = {}) {
    try {
      const query = new URLSearchParams(filters).toString();
      const response = await this.fetch(`/data/transactions${query ? '?' + query : ''}`);
      return response.data || [];
    } catch (error) {
      console.warn('Erro ao buscar transações:', error);
      return [];
    }
  }

  /**
   * Busca vendas
   */
  async getSales(filters = {}) {
    try {
      const query = new URLSearchParams(filters).toString();
      const response = await this.fetch(`/data/sales${query ? '?' + query : ''}`);
      return response.data || [];
    } catch (error) {
      console.warn('Erro ao buscar vendas:', error);
      return [];
    }
  }

  /**
   * Busca oportunidades de CRM
   */
  async getOpportunities(filters = {}) {
    try {
      const query = new URLSearchParams(filters).toString();
      const response = await this.fetch(`/data/opportunities${query ? '?' + query : ''}`);
      return response.data || [];
    } catch (error) {
      console.warn('Erro ao buscar oportunidades:', error);
      return [];
    }
  }

  /**
   * Busca usuários
   */
  async getUsers(filters = {}) {
    try {
      const query = new URLSearchParams(filters).toString();
      const response = await this.fetch(`/data/users${query ? '?' + query : ''}`);
      return response.data || [];
    } catch (error) {
      console.warn('Erro ao buscar usuários:', error);
      return [];
    }
  }

  /**
   * Busca dados consolidados (para dashboard)
   */
  async getDashboardData() {
    try {
      const [people, stockItems, transactions, opportunities, users] = await Promise.all([
        this.getPeople(),
        this.getStockItems(),
        this.getTransactions(),
        this.getOpportunities(),
        this.getUsers(),
      ]);

      return {
        people,
        stockItems,
        transactions,
        opportunities,
        users,
        summary: {
          totalPeople: people.length,
          totalStockItems: stockItems.length,
          totalTransactions: transactions.length,
          totalOpportunities: opportunities.length,
          totalUsers: users.length,
        },
      };
    } catch (error) {
      console.error('Erro ao buscar dados do dashboard:', error);
      throw error;
    }
  }
}

// Exportar instância global
window.LumerisAPI = new LumerisAPIService();
