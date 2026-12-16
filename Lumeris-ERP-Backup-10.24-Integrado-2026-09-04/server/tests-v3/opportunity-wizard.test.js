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
  const main = fs.readFileSync(path.join(root, "src/main.jsx"), "utf8");

  assert.match(overlay, /data-opportunity-flow-step=\{"1"\}/);
  assert.match(overlay, /data-opportunity-flow-step=\{"6"\}/);
  assert.match(overlay, /opportunityWizardBack/);
  assert.match(overlay, /opportunityWizardNext/);
  assert.match(overlay, /opportunityModelStep/);
  assert.match(overlay, /opportunityReviewStep/);
  assert.match(overlay, /opportunity-wizard-shell/);
  assert.match(overlay, /data-wizard-opportunity-type/);
  assert.match(overlay, /Escolha o tipo do projeto/);
  assert.match(main, /import '\.\/components\/overlays\/LegacyOverlays\.css'/);
  assert.match(app, /function navigateOpportunityFlowStep/);
  assert.match(app, /panel\.classList\.toggle\("opportunity-wizard-hidden", panel\.dataset\.opportunityWizardPanel !== normalized\)/);
  assert.match(app, /refreshOpportunityWizardReview/);
  assert.match(app, /refreshOpportunityWizardStatus/);
  assert.match(app, /is-complete/);
  assert.match(app, /Selecione primeiro LMN, LE ou LSS/);
  assert.match(app, /opportunityModelStep.*toggleAttribute/);
  assert.match(css, /\.opportunity-wizard-hidden\s*\{\s*display:\s*none\s*!important;/);
  assert.match(css, /\.opportunity-wizard-shell\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*minmax\(0,\s*238px\)/);
  assert.match(css, /#opportunityDialog\s*\{\s*box-sizing:\s*border-box;\s*width:\s*min\(1180px,\s*calc\(100vw - 32px\)\)/);
  assert.match(css, /#opportunityDialog \.opportunity-modal\s*\{\s*box-sizing:\s*border-box;\s*width:\s*100%;\s*min-width:\s*0;/);
  assert.match(css, /button\[data-wizard-opportunity-type="LE"\]\s*\{\s*--project-type-accent:\s*#a87400;/);
  assert.match(css, /\.opportunity-flow-summary/);
  assert.match(css, /\.opportunity-model-card/);
  assert.match(css, /\.opportunity-review-grid/);
});
