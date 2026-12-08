"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("nova oportunidade usa assistente visual em etapas", () => {
  const root = path.resolve(__dirname, "../..");
  const overlay = fs.readFileSync(path.join(root, "src/components/overlays/LegacyOverlays.jsx"), "utf8");
  const css = fs.readFileSync(path.join(root, "src/components/overlays/LegacyOverlays.css"), "utf8");
  const app = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");

  assert.match(overlay, /data-opportunity-flow-step=\{"1"\}/);
  assert.match(overlay, /data-opportunity-flow-step=\{"6"\}/);
  assert.match(overlay, /opportunityWizardBack/);
  assert.match(overlay, /opportunityWizardNext/);
  assert.match(overlay, /opportunityModelStep/);
  assert.match(overlay, /opportunityReviewStep/);
  assert.match(overlay, /opportunity-wizard-shell/);
  assert.match(overlay, /data-wizard-opportunity-type/);
  assert.match(overlay, /Escolha o tipo do projeto/);
  assert.match(app, /function navigateOpportunityFlowStep/);
  assert.match(app, /opportunity-wizard-hidden/);
  assert.match(app, /refreshOpportunityWizardReview/);
  assert.match(app, /refreshOpportunityWizardStatus/);
  assert.match(app, /is-complete/);
  assert.match(app, /Selecione primeiro LMN, LE ou LSS/);
  assert.match(app, /opportunityModelStep.*toggleAttribute/);
  assert.match(css, /\.opportunity-flow-summary/);
  assert.match(css, /\.opportunity-model-card/);
  assert.match(css, /\.opportunity-review-grid/);
});
