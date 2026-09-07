"use strict";

/**
 * Data API Routes
 * Servir dados do realtime-store para o frontend
 */

const express = require("express");
const { query } = require("../api/_lib/db");

const router = express.Router();

/**
 * Sync completo - obtém todos os dados
 */
router.get("/sync", async (req, res) => {
  try {
    const result = await query("SELECT revision, version, updated_at, data FROM sync_state");

    if (!result.rows || result.rows.length === 0) {
      return res.json({
        ok: false,
        error: "No sync data found",
      });
    }

    const syncState = result.rows[0];
    const data = syncState.data || {};

    res.json({
      ok: true,
      revision: syncState.revision,
      version: syncState.version,
      updatedAt: syncState.updated_at,
      data: {
        people: data.people || [],
        stockItems: data.stockItems || [],
        transactions: data.transactions || [],
        sales: data.sales || [],
        opportunities: data.opportunities || [],
        users: data.users || [],
        projects: data.projects || [],
        invoices: data.invoices || [],
        protocols: data.protocols || [],
        installations: data.installations || [],
        bankAccounts: data.bankAccounts || [],
        crmPipelines: data.crmPipelines || [],
        crmUnits: data.crmUnits || [],
      },
    });
  } catch (error) {
    console.error("Erro ao sincronizar:", error);
    res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
});

/**
 * Pessoas (clientes, fornecedores)
 */
router.get("/data/people", async (req, res) => {
  try {
    const result = await query("SELECT data -> 'people' as people FROM sync_state");
    const people = result.rows[0]?.people || [];

    res.json({
      ok: true,
      data: people,
      count: people.length,
    });
  } catch (error) {
    console.error("Erro ao buscar pessoas:", error);
    res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
});

/**
 * Itens de Estoque
 */
router.get("/data/stockItems", async (req, res) => {
  try {
    const result = await query("SELECT data -> 'stockItems' as items FROM sync_state");
    const items = result.rows[0]?.items || [];

    res.json({
      ok: true,
      data: items,
      count: items.length,
    });
  } catch (error) {
    console.error("Erro ao buscar itens de estoque:", error);
    res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
});

/**
 * Transações Financeiras
 */
router.get("/data/transactions", async (req, res) => {
  try {
    const result = await query("SELECT data -> 'transactions' as transactions FROM sync_state");
    const transactions = result.rows[0]?.transactions || [];

    res.json({
      ok: true,
      data: transactions,
      count: transactions.length,
    });
  } catch (error) {
    console.error("Erro ao buscar transações:", error);
    res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
});

/**
 * Vendas
 */
router.get("/data/sales", async (req, res) => {
  try {
    const result = await query("SELECT data -> 'sales' as sales FROM sync_state");
    const sales = result.rows[0]?.sales || [];

    res.json({
      ok: true,
      data: sales,
      count: sales.length,
    });
  } catch (error) {
    console.error("Erro ao buscar vendas:", error);
    res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
});

/**
 * Oportunidades (CRM)
 */
router.get("/data/opportunities", async (req, res) => {
  try {
    const result = await query("SELECT data -> 'opportunities' as opportunities FROM sync_state");
    const opportunities = result.rows[0]?.opportunities || [];

    res.json({
      ok: true,
      data: opportunities,
      count: opportunities.length,
    });
  } catch (error) {
    console.error("Erro ao buscar oportunidades:", error);
    res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
});

/**
 * Usuários
 */
router.get("/data/users", async (req, res) => {
  try {
    const result = await query("SELECT data -> 'users' as users FROM sync_state");
    const users = result.rows[0]?.users || [];

    // Não incluir senhas em resposta
    const safeUsers = users.map((user) => {
      const { passwordHash, ...safe } = user;
      return safe;
    });

    res.json({
      ok: true,
      data: safeUsers,
      count: safeUsers.length,
    });
  } catch (error) {
    console.error("Erro ao buscar usuários:", error);
    res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
});

/**
 * Projetos
 */
router.get("/data/projects", async (req, res) => {
  try {
    const result = await query("SELECT data -> 'projects' as projects FROM sync_state");
    const projects = result.rows[0]?.projects || [];

    res.json({
      ok: true,
      data: projects,
      count: projects.length,
    });
  } catch (error) {
    console.error("Erro ao buscar projetos:", error);
    res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
});

/**
 * Notas Fiscais
 */
router.get("/data/invoices", async (req, res) => {
  try {
    const result = await query("SELECT data -> 'invoices' as invoices FROM sync_state");
    const invoices = result.rows[0]?.invoices || [];

    res.json({
      ok: true,
      data: invoices,
      count: invoices.length,
    });
  } catch (error) {
    console.error("Erro ao buscar notas fiscais:", error);
    res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
});

/**
 * Protocolos
 */
router.get("/data/protocols", async (req, res) => {
  try {
    const result = await query("SELECT data -> 'protocols' as protocols FROM sync_state");
    const protocols = result.rows[0]?.protocols || [];

    res.json({
      ok: true,
      data: protocols,
      count: protocols.length,
    });
  } catch (error) {
    console.error("Erro ao buscar protocolos:", error);
    res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
});

/**
 * CRM - Pipelines
 */
router.get("/data/crmPipelines", async (req, res) => {
  try {
    const result = await query("SELECT data -> 'crmPipelines' as pipelines FROM sync_state");
    const pipelines = result.rows[0]?.pipelines || [];

    res.json({
      ok: true,
      data: pipelines,
      count: pipelines.length,
    });
  } catch (error) {
    console.error("Erro ao buscar pipelines CRM:", error);
    res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
});

/**
 * Dashboard - Resumo de dados
 */
router.get("/data/dashboard", async (req, res) => {
  try {
    const result = await query("SELECT data FROM sync_state");
    const data = result.rows[0]?.data || {};

    const summary = {
      people: data.people?.length || 0,
      stockItems: data.stockItems?.length || 0,
      transactions: data.transactions?.length || 0,
      sales: data.sales?.length || 0,
      opportunities: data.opportunities?.length || 0,
      users: data.users?.length || 0,
      projects: data.projects?.length || 0,
      invoices: data.invoices?.length || 0,
      protocols: data.protocols?.length || 0,
      bankAccounts: data.bankAccounts?.length || 0,
    };

    // Calcular totais financeiros
    const transactions = data.transactions || [];
    const receivables = transactions
      .filter((t) => t.direction === "recebida")
      .reduce((sum, t) => sum + (parseFloat(t.amount) || 0), 0);
    const payables = transactions
      .filter((t) => t.direction === "paga")
      .reduce((sum, t) => sum + (parseFloat(t.amount) || 0), 0);

    res.json({
      ok: true,
      summary,
      finance: {
        receivables,
        payables,
        balance: receivables - payables,
      },
    });
  } catch (error) {
    console.error("Erro ao buscar dashboard:", error);
    res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
});

module.exports = router;
