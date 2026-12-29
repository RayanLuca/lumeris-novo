"use strict";
// Pasta do cliente em "02- Propostas" (29/12/2026, pedido do usuário): quando a oportunidade
// ganha o ID, o Drive ganha a pasta "LE 1438-12-26- Nome do cliente", na mesma sequência das
// que eram feitas à mão. Quem cria é o Apps Script (ação drive.ensureProposalFolder), dentro da
// pasta da propriedade LUMERIS_PROPOSTAS_FOLDER_ID. Para mudar de Drive, troca-se só ela.
// Pasta que já existe com o mesmo ID é reaproveitada; nada é apagado.
const { one, query } = require("../core/database");
const { ApiError } = require("../core/auth-util");

const RE = /^\s*(LE|LMN|MP|MAT|LSS|IMS)\s+(\d+)-(\d{1,2})-(\d{2,4})\s*$/i;
const ANTIGA = { LE: "IE", LMN: "MN", LSS: "ISS" };
// subpasta de cada tipo dentro de "02- Propostas"; as de instalação ficam por ano
function destino(codigo) {
  const m = RE.exec(String(codigo || ""));
  if (!m) return null;
  const sigla = m[1].toUpperCase();
  const ano = m[4].length === 2 ? `20${m[4]}` : m[4];
  const caminho = {
    LE: ["01- Sistema Fotovoltaico", ano], LMN: ["02- Manutenção de Sistema"], MP: ["02- Manutenção de Sistema"],
    LSS: ["03- Seguro Solar"], MAT: ["04- Materiais"], IMS: ["06- Monitoramento"],
  }[sigla];
  return { sigla, siglaAntiga: ANTIGA[sigla] || "", numero: Number(m[2]), caminho };
}
const nomePasta = (codigo, cliente) =>
  `${String(codigo).trim()}- ${String(cliente || "").replace(/[\\/:*?"<>|#%{}~&]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100) || "Sem nome"}`;

const AVISOS = {
  apps_script_url_not_configured: "O Google Drive não está ligado neste servidor.",
  apps_script_secret_not_configured: "O Google Drive não está ligado neste servidor.",
  proposals_root_not_configured: "Falta configurar no Apps Script a pasta 02- Propostas (LUMERIS_PROPOSTAS_FOLDER_ID).",
  proposals_root_not_accessible: "A conta do Apps Script não tem acesso à pasta 02- Propostas.",
  proposal_path_not_found: "Não achei no Drive a subpasta deste tipo dentro de 02- Propostas.",
  unsupported_action: "O Apps Script publicado ainda não cria a pasta da proposta. Publique o AppsScript_Code.gs atualizado.",
  unauthorized: "O Apps Script recusou a chave do servidor.",
};

async function garantirPasta(oportId, gateway = require("../../integrations/google-drive-script"), env = process.env) {
  // a Vercel é só conferência: não cria pasta de teste no Drive da empresa
  if (env.VERCEL) throw new ApiError("Este é o site de conferência: a pasta só é criada no ERP oficial.");
  const o = await one("SELECT id, numero, cliente_nome, pasta_proposta_id FROM crm_oportunidades WHERE id=$1", [oportId]);
  const d = o && destino(o.numero);
  if (!d) throw new ApiError("Gere primeiro o ID do projeto.");
  let r;
  try {
    r = await gateway.post("drive.ensureProposalFolder", { ...d, folderName: nomePasta(o.numero, o.cliente_nome), folderId: o.pasta_proposta_id || undefined, oportunidadeId: Number(o.id) }, 60000);
  } catch (e) {
    throw new ApiError(`Pasta não criada. ${AVISOS[String((e && e.code) || "")] || "O Google Drive não respondeu; tente de novo."}`);
  }
  // se o ID mudou enquanto o Drive respondia, a gravação fica para a chamada do ID novo
  await query("UPDATE crm_oportunidades SET pasta_proposta_id=$1, pasta_proposta_url=$2 WHERE id=$3 AND numero=$4", [r.folderId, r.folderUrl, o.id, o.numero]);
  return { url: r.folderUrl, nome: r.folderName, criada: !!r.created };
}
// Depois de gravar o ID, sem segurar a tela nem derrubar o cadastro se o Drive falhar.
function garantirEmSegundoPlano(oportId) {
  if (process.env.VERCEL || !String(process.env.APPS_SCRIPT_URL || "").trim()) return;
  setImmediate(() => garantirPasta(oportId).catch((e) => console.warn(`pasta da proposta (oportunidade ${oportId}): ${e.message}`)));
}
module.exports = { destino, nomePasta, garantirPasta, garantirEmSegundoPlano };
