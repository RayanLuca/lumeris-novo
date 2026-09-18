/**
 * Load Backend Data
 * Substitui dados mockados por dados reais do backend
 * Executa após autenticação
 */

(async () => {
  // Aguardar token de autenticação
  const waitForToken = () => {
    return new Promise((resolve) => {
      const token = sessionStorage.getItem('lumeris-access-token');
      if (token) {
        resolve(token);
        return;
      }

      // Aguardar evento de autenticação
      const handler = (event) => {
        window.removeEventListener('lumeris:authenticated', handler);
        const t = event.detail?.token || sessionStorage.getItem('lumeris-access-token');
        if (t) resolve(t);
      };
      window.addEventListener('lumeris:authenticated', handler);

      // Timeout após 30s
      setTimeout(() => {
        window.removeEventListener('lumeris:authenticated', handler);
        resolve(null);
      }, 30000);
    });
  };

  try {
    console.log('🔄 Aguardando autenticação para carregar dados do backend...');
    const token = await waitForToken();

    if (!token) {
      console.warn('⚠️  Token não encontrado. Usando dados mockados (fallback).');
      // Se não houver token, carregar dados mockados como fallback
      loadMockDataFallback();
      return;
    }

    console.log('✅ Token recebido. Carregando dados do backend...');
    window.LumerisAPI.setToken(token);

    // Carregar todos os dados do backend
    const allData = await window.LumerisAPI.syncAll();

    if (allData && allData.ok && allData.data) {
      console.log('✅ Dados do backend carregados com sucesso!');
      console.log('📊 Resumo:', {
        people: allData.data.people?.length || 0,
        stockItems: allData.data.stockItems?.length || 0,
        transactions: allData.data.transactions?.length || 0,
        opportunities: allData.data.opportunities?.length || 0,
        users: allData.data.users?.length || 0,
      });

      // Converter formato para compatibilidade com app.js (legacy)
      transformAndPopulateData(allData.data);
    } else {
      console.warn('⚠️  Dados vazios do backend. Usando dados mockados (fallback).');
      loadMockDataFallback();
    }
  } catch (error) {
    console.error('❌ Erro ao carregar dados do backend:', error);
    console.warn('⚠️  Usando dados mockados como fallback.');
    loadMockDataFallback();
  }
})();

/**
 * Transforma dados do backend para formato compatível com app.js (legacy)
 */
function transformAndPopulateData(data) {
  // Formatar dados de estoque
  if (data.stockItems && data.stockItems.length > 0) {
    window.ILUMINAR_STOCK_IMPORT = {
      sourceFile: 'Backend - Realtime Store',
      sourcePath: 'API Backend',
      generatedAt: new Date().toISOString(),
      baselineVersion: `base-backend-${Date.now()}`,
      summary: {
        items: data.stockItems.length,
        uncatalogedItems: 0,
        movements: 0,
        entries: 0,
        exits: 0,
        totalValue: data.stockItems.reduce((sum, item) => sum + (item.quantity * (item.averageCost || 0)), 0),
      },
      items: data.stockItems.map((item) => ({
        ...item,
        source: 'Backend API',
        category: item.category || 'Diversos',
        subcategory: item.subcategory || '',
        brand: item.brand || '',
        model: item.model || '',
        unit: item.unit || 'un',
        locationName: item.locationName || 'Estoque principal',
        initialQuantity: item.quantity || 0,
        initialCost: item.averageCost || 0,
        entriesQuantity: 0,
        exitsQuantity: 0,
        active: item.active !== false,
        status: item.status || 'OK',
        notes: `Carregado do backend em ${new Date().toLocaleString('pt-BR')}`,
      })),
    };
    console.log(`✅ ${data.stockItems.length} itens de estoque carregados`);
  }

  // Formatar dados de vendas (se existirem)
  if (data.sales && data.sales.length > 0) {
    window.LUMERIS_VENDAS_2026_IMPORT = {
      sourceFile: 'Backend - Sales Data',
      sourcePath: 'API Backend',
      generatedAt: new Date().toISOString(),
      summary: {
        sales: data.sales.length,
      },
      sales: data.sales.map((sale) => ({
        ...sale,
        source: 'Backend API',
      })),
    };
    console.log(`✅ ${data.sales.length} vendas carregadas`);
  }

  // Formatar dados de transações financeiras (contas a receber)
  if (data.transactions && data.transactions.length > 0) {
    const receivables = data.transactions.filter((t) => t.type === 'receber' || t.direction === 'recebida');
    window.LUMERIS_FINANCE_RECEIVABLES_IMPORT = {
      sourceFile: 'Backend - Receivables',
      sourcePath: 'API Backend',
      generatedAt: new Date().toISOString(),
      summary: {
        invoices: receivables.length,
      },
      invoices: receivables.map((item) => ({
        ...item,
        source: 'Backend API',
        kind: 'servico',
        direction: 'emitida',
        status: item.status || 'emitida',
      })),
    };

    const payables = data.transactions.filter((t) => t.type === 'pagar' || t.direction === 'recebida');
    window.LUMERIS_FINANCE_PAYABLES_IMPORT = {
      sourceFile: 'Backend - Payables',
      sourcePath: 'API Backend',
      generatedAt: new Date().toISOString(),
      summary: {
        invoices: payables.length,
      },
      invoices: payables.map((item) => ({
        ...item,
        source: 'Backend API',
        kind: 'despesa',
        direction: 'recebida',
        status: item.status || 'aberto',
      })),
    };

    console.log(
      `✅ ${receivables.length} contas a receber e ${payables.length} contas a pagar carregadas`
    );
  }

  // Formatar dados de pessoas (clientes, fornecedores)
  if (data.people && data.people.length > 0) {
    // Populado automaticamente pelo app.js quando sync termina
    console.log(`✅ ${data.people.length} pessoas carregadas`);
  }

  // Dispatchar evento indicando que dados foram carregados
  window.dispatchEvent(
    new CustomEvent('lumeris:backend-data-loaded', {
      detail: {
        status: 'success',
        summary: {
          people: data.people?.length || 0,
          stockItems: data.stockItems?.length || 0,
          transactions: data.transactions?.length || 0,
          sales: data.sales?.length || 0,
        },
      },
    })
  );
}

/**
 * Carrega dados mockados como fallback
 */
function loadMockDataFallback() {
  // Carregar os arquivos de dados mockados originais como fallback
  const scripts = [
    '/assets/estoque-iluminar-data.js',
    '/assets/vendas-2026-data.js',
    '/assets/finance-receivables-import-data.js',
    '/assets/finance-payables-import-data.js',
  ];

  scripts.forEach((src) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = false;
    document.body.appendChild(script);
  });

  window.dispatchEvent(
    new CustomEvent('lumeris:backend-data-loaded', {
      detail: {
        status: 'fallback',
        message: 'Usando dados mockados como fallback',
      },
    })
  );
}
