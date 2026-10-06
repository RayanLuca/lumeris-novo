"use strict";
const fs = require("fs");
const path = require("path");
const { unzipSync, zipSync, strFromU8, strToU8 } = require("fflate");

const TEMPLATE_DIR = path.resolve(__dirname, "..", "templates", "proposals");
const TYPE_ALIASES = Object.freeze({ LE:"LE", IE:"LE", IEV:"LE", LSS:"LSS", IEP:"LSS", LMN:"LMN", LMS:"LMN", MN:"LMN" });
const TEMPLATE_FILES = Object.freeze({ LE:"LE.xlsx", LSS:"LSS.xlsx", LMN:"LMN.xlsx" });
const SHEETS = Object.freeze({ LE:"xl/worksheets/sheet2.xml", LSS:"xl/worksheets/sheet1.xml", LMN:"xl/worksheets/sheet1.xml" });
const DRAWINGS = Object.freeze({ LSS:"xl/drawings/drawing1.xml" });

function clean(v,f){const o=String(v??"").trim().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-zA-Z0-9_-]+/g,"-").replace(/^-+|-+$/g,"");return o||f;}
function proposalCode(type,data){const raw=String(data?.opportunityNumber||data?.proposalNumber||data?.title||"").trim();if(!raw)return type;return raw.toUpperCase().startsWith(type)?clean(raw,type):`${type}-${clean(raw,"PROPOSTA")}`;}
function esc(v){return String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}
function escapeRegex(v){return String(v).replace(/[.*+?^${}()|[\]\\]/g,"\\$&");}
function hasValue(v){return v!==undefined&&v!==null&&!(typeof v==="number"&&!Number.isFinite(v));}

// Mantém integralmente os atributos do template (principalmente o índice de estilo "s").
// O gerador anterior usava um regex que não reconhecia células auto-fechadas (<c .../>),
// podendo consumir o restante da linha/planilha e destruir o layout. Aqui só alteramos a
// célula exata já existente no template e nunca criamos uma célula nova sem estilo.
function renderCellFromExistingAttrs(attrs,value){
 let nextAttrs=String(attrs||"").replace(/\s+t="[^"]*"/g,"");
 if(typeof value==="number"&&Number.isFinite(value)){
  return `<c${nextAttrs}><v>${value}</v></c>`;
 }
 nextAttrs += ` t="inlineStr"`;
 return `<c${nextAttrs}><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
}
function setExistingCell(xml,ref,value){
 if(!hasValue(value)) return xml;
 const safeRef=escapeRegex(ref);
 const selfClosing=new RegExp(`<c([^>]*\br="${safeRef}"[^>]*)\s*\/>`);
 if(selfClosing.test(xml)) return xml.replace(selfClosing,(_all,attrs)=>renderCellFromExistingAttrs(attrs,value));
 const full=new RegExp(`<c([^>]*\br="${safeRef}"[^>]*)>([^<]|<(?!\/c>))*<\/c>`);
 if(full.test(xml)) return xml.replace(full,(_all,attrs)=>renderCellFromExistingAttrs(attrs,value));
 // Segurança: se o template mudar e a célula deixar de existir, não injeta uma célula
 // sem estilo/mesclagem. O template continua visualmente íntegro.
 return xml;
}
function patchSheetXml(files,type,cells){
 const p=SHEETS[type];
 if(!p||!files[p]) return;
 let xml=strFromU8(files[p]);
 Object.entries(cells||{}).forEach(([ref,val])=>{ if(hasValue(val)) xml=setExistingCell(xml,ref,val); });
 files[p]=strToU8(xml);
}
function brl(value){
 const n=Number(value);
 if(!Number.isFinite(n)) return null;
 return `R$${n.toFixed(2).replace(".",",")}`;
}
function patchLssDrawing(files,p){
 const drawingPath=DRAWINGS.LSS;
 if(!files[drawingPath]) return;
 const lss=p?.lss||{};
 let xml=strFromU8(files[drawingPath]);
 const replacements=[
  ["R$235,04    ", lss.price1Year, true],
  ["R$294,70", lss.price2Years, false],
  ["R$381,80", lss.price3Years, false],
 ];
 for(const [current,value,keepTail] of replacements){
  if(value===undefined||value===null||value==="") continue;
  const formatted=brl(value);
  if(!formatted) continue;
  const next=keepTail?`${formatted}    `:formatted;
  xml=xml.replace(current,next);
 }
 files[drawingPath]=strToU8(xml);
}
function patchWorkbook(buffer,type,cells,p,data){
 const files=unzipSync(new Uint8Array(buffer));
 patchSheetXml(files,type,cells);
 if(type==="LE") {
  const proposal={
   A55:excelDateSerial(p.date),
   A58:p.validity||undefined,
   C113:p.latitude||undefined,
   A111:[p.installationAddress||data.address||"", p.serviceEntrance?`Entrada: ${p.serviceEntrance}`:"", p.serviceEntranceNotes?`Obs. entrada: ${p.serviceEntranceNotes}`:""].filter(Boolean).join(" | ")||undefined,
   C285:[p.clientDocument||data.document||"", p.acceptanceData||""].filter(Boolean).join(" · ")||undefined,
   A241:numericOrUndefined(p.investment||data.value),
   A247:p.paymentTerms||undefined,
   C247:p.deliveryDeadline||undefined,
   A249:p.installationScope||undefined,
   A250:p.notIncluded||undefined,
   A284:data.sellerName||undefined,
   C284:data.clientName||undefined,
   C288:p.cityState||p.city||data.cityState||undefined,
  };
  const normalized={};
  Object.entries(proposal).forEach(([k,v])=>{if(v!==undefined&&v!==null&&v!=="")normalized[k]=v;});
  patchProposalSheetXml(files,normalized);
 }
 if(type==="LSS") patchLssDrawing(files,p);
 if(files["xl/calcChain.xml"]) delete files["xl/calcChain.xml"];
 return Buffer.from(zipSync(files,{level:6}));
}

function numericOrUndefined(v){
 if(v===undefined||v===null||v==="") return undefined;
 const n=Number(v); return Number.isFinite(n)?n:undefined;
}
function excelDateSerial(iso){
 const match=String(iso||"").match(/^(\d{4})-(\d{2})-(\d{2})$/);
 if(!match) return undefined;
 const utc=Date.UTC(Number(match[1]),Number(match[2])-1,Number(match[3]));
 const epoch=Date.UTC(1899,11,30);
 const value=(utc-epoch)/86400000;
 return Number.isFinite(value)?value:undefined;
}
function patchProposalSheetXml(files,cells){
 const p=SHEETS.LE_PROPOSAL;
 if(!p||!files[p]) return;
 let xml=strFromU8(files[p]);
 Object.entries(cells||{}).forEach(([ref,val])=>{ if(hasValue(val)) xml=setExistingCell(xml,ref,val); });
 files[p]=strToU8(xml);
}
function leCells(data,p){
 const c={
  G1:p.code||data.opportunityNumber||undefined,
  G2:data.sellerName||undefined,
  G3:p.sellerContact||undefined,
  G6:data.clientName||undefined,
  G7:p.installationAddress||data.address||undefined,
  G8:p.cityState||data.cityState||undefined,
  G9:p.clientDocument||data.document||undefined,
  G10:data.phone||undefined,
  H9:p.electricalStandard||undefined,
  G5:numericOrUndefined(p.tariff),
  B19:p.moduleBrand||undefined,
  B20:numericOrUndefined(p.moduleQuantity),
  B21:numericOrUndefined(p.modulePowerWp),
  F13:p.inverterBrand||undefined,
  G13:numericOrUndefined(p.inverterPowerKw||p.inverterPower),
  H13:numericOrUndefined(p.inverterQuantity),
  G15:p.autotransformer||undefined,
  D27:numericOrUndefined(p.pricing?.distanceKm),
  D26:numericOrUndefined(p.pricing?.taxPercent)!=null?Number(p.pricing.taxPercent)/100:undefined,
  H32:numericOrUndefined(p.pricing?.commissionPercent)!=null?Number(p.pricing.commissionPercent)/100:undefined,
  B36:numericOrUndefined(p.investment||data.value),
 };
 const qty=numericOrUndefined(p.moduleQuantity);
 const labor=numericOrUndefined(p.pricing?.laborPerPanel);
 if(qty!==undefined&&labor!==undefined)c.B28=labor*qty;
 const material=numericOrUndefined(p.pricing?.installMaterialCost); if(material!==undefined)c.B30=material;
 (Array.isArray(p.monthlyConsumption)?p.monthlyConsumption:[]).slice(0,12).forEach((v,i)=>{const n=numericOrUndefined(v);if(n!==undefined)c[`B${i+2}`]=n;});
 const roofs={telha_colonial:17,fibrocimento:18,solo:19,metalico:20,carport:19,laje:20,madeira:17};
 if(p.roofType){[17,18,19,20].forEach(r=>c[`H${r}`]="");if(roofs[p.roofType])c[`H${roofs[p.roofType]}`]="X";}
 const suppliers=Array.isArray(p.suppliers)?p.suppliers:[];
 suppliers.slice(0,6).forEach((x,i)=>{const r=23+i;if(x?.name)c[`F${r}`]=x.name;const n=numericOrUndefined(x?.value);if(n!==undefined)c[`G${r}`]=n;if(x?.selected!==undefined)c[`H${r}`]=x.selected?"X":"";});
 return c;
}
function lssCells(){return {};}
function lmnCells(data,p){
 const c={
  Y3:p.code||data.opportunityNumber||undefined,
  U3:p.validity?`VALIDADE: ${p.validity}`:undefined,
  P3:excelDateSerial(p.date),
  P5:data.clientName||undefined,
  P6:p.clientDocument||data.document||undefined,
  P7:p.installationAddress||data.address||undefined,
  P8:p.cityState||p.city||data.cityState||p.city||undefined,
  P9:data.phone||undefined,
  C5:data.sellerName||undefined,
  C9:p.sellerContact||undefined,
  O32:numericOrUndefined(p.lmn?.distanceKm??p.pricing?.distanceKm),
  O33:numericOrUndefined(p.lmn?.tollQuantity),
  Y33:numericOrUndefined(p.lmn?.tollValue),
  N41:p.lmn?.notes||p.notes||undefined,
 };
 const services=Array.isArray(p.lmn?.services)?p.lmn.services:[];
 for(let i=0;i<6;i++){const r=14+i,s=services[i];if(!s)continue;if(s.description)c[`O${r}`]=s.description;const q=numericOrUndefined(s.quantity);if(q!==undefined)c[`X${r}`]=q;const v=numericOrUndefined(s.value);if(v!==undefined)c[`Y${r}`]=v;}
 const materials=Array.isArray(p.lmn?.materials)?p.lmn.materials:[];
 for(let i=0;i<7;i++){const r=23+i,m=materials[i];if(!m)continue;const q=numericOrUndefined(m.quantity);if(q!==undefined)c[`O${r}`]=q;if(m.description)c[`R${r}`]=m.description;const v=numericOrUndefined(m.value);if(v!==undefined)c[`Y${r}`]=v;}
 const p1=numericOrUndefined(p.lmn?.payment1);if(p1!==undefined)c.Q39=p1;
 const p2=numericOrUndefined(p.lmn?.payment2);if(p2!==undefined)c.Q40=p2;
 if(p.lmn?.payment1Label)c.U39=p.lmn.payment1Label;
 if(p.lmn?.payment2Label)c.U40=p.lmn.payment2Label;
 return c;
}

function readZip(buffer){
 const files=unzipSync(new Uint8Array(buffer));
 return Object.entries(files).map(([name,data])=>({name,data:Buffer.from(data)}));
}
function findSheetPath(entries,sheetName){
 const workbook=entries.find((entry)=>entry.name==="xl/workbook.xml");
 const rels=entries.find((entry)=>entry.name==="xl/_rels/workbook.xml.rels");
 if(!workbook||!rels) return null;
 const wb=workbook.data.toString("utf8");
 const rel=rels.data.toString("utf8");
 const match=new RegExp(`<sheet[^>]*name="${escapeRegex(sheetName)}"[^>]*r:id="([^"]+)"`,'i').exec(wb);
 if(!match) return null;
 const relMatch=new RegExp(`<Relationship[^>]*Id="${escapeRegex(match[1])}"[^>]*Target="([^"]+)"`,'i').exec(rel);
 if(!relMatch) return null;
 return `xl/${relMatch[1].replace(/^\//,"").replace(/^xl\//,"")}`;
}
function generateProposalWorkbook(type,data={}){
 const requested=String(type||"").trim().toUpperCase(), normalized=TYPE_ALIASES[requested]; if(!normalized)throw new Error("Tipo de proposta inválido. Use LE, LSS ou LMN.");
 const templatePath=path.join(TEMPLATE_DIR,TEMPLATE_FILES[normalized]); if(!fs.existsSync(templatePath))throw new Error(`Template ${normalized} não encontrado.`);
 const p=data.proposal||{}; const cells=normalized==="LE"?leCells(data,p):normalized==="LSS"?lssCells(data,p):lmnCells(data,p);
 const buffer=patchWorkbook(fs.readFileSync(templatePath),normalized,cells,p,data); const client=clean(data.clientName,"Cliente"); return {buffer,filename:`${proposalCode(normalized,data)}-${client}.xlsx`,type:normalized};
}
module.exports={generateProposalWorkbook,TEMPLATE_FILES,TYPE_ALIASES,readZip,findSheetPath};
