"use strict";
const fs = require("fs");
const path = require("path");
const { unzipSync, zipSync, strFromU8, strToU8 } = require("fflate");

const TEMPLATE_DIR = path.resolve(__dirname, "..", "templates", "proposals");
const TYPE_ALIASES = Object.freeze({ LE:"LE", IE:"LE", IEV:"LE", LSS:"LSS", IEP:"LSS", LMN:"LMN", LMS:"LMN", MN:"LMN" });
const TEMPLATE_FILES = Object.freeze({ LE:"LE.xlsx", LSS:"LSS.xlsx", LMN:"LMN.xlsx" });
const SHEETS = Object.freeze({ LE:"xl/worksheets/sheet2.xml", LE_PROPOSAL:"xl/worksheets/sheet3.xml", LSS:"xl/worksheets/sheet1.xml", LMN:"xl/worksheets/sheet1.xml" });
const DRAWINGS = Object.freeze({ LSS:"xl/drawings/drawing1.xml" });

function clean(v,f){const o=String(v??"").trim().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-zA-Z0-9_-]+/g,"-").replace(/^-+|-+$/g,"");return o||f;}
function proposalCode(type,data){const raw=String(data?.opportunityNumber||data?.proposalNumber||data?.title||"").trim();if(!raw)return type;return raw.toUpperCase().startsWith(type)?clean(raw,type):`${type}-${clean(raw,"PROPOSTA")}`;}
function esc(v){return String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}
function escapeRegex(v){return String(v).replace(/[.*+?^${}()|[\]\\]/g,"\\$&");}
function hasValue(v){return v!==undefined&&v!==null&&!(typeof v==="number"&&!Number.isFinite(v));}
function proposalIdentity(data,p){
 const proposal=p||{};
 const clientName=String(proposal.clientName||data?.clientName||"").trim();
 const document=String(proposal.clientDocument||data?.document||"").trim();
 const phone=String(proposal.clientPhone||data?.phone||"").trim();
 const address=String(proposal.clientAddress||proposal.installationAddress||data?.address||"").trim();
 const cityState=String(proposal.clientCityState||proposal.cityState||proposal.city||data?.cityState||"").trim();
 const sellerName=String(proposal.sellerName||data?.sellerName||"").trim();
 return {clientName,document,phone,address,cityState,sellerName};
}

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
function setExistingCell(xml,ref,value,{allowEmpty=false}={}){
 if(!hasValue(value) && !(allowEmpty && value === "")) return xml;
 const safeRef=escapeRegex(ref);
 const selfClosing=new RegExp(`<c([^>]*\br="${safeRef}"[^>]*)\s*\/>`);
 if(selfClosing.test(xml)) return xml.replace(selfClosing,(_all,attrs)=>renderCellFromExistingAttrs(attrs,value));
 const full=new RegExp(`<c([^>]*\br="${safeRef}"[^>]*)>([\s\S]*?)<\/c>`);
 if(full.test(xml)) return xml.replace(full,(_all,attrs)=>renderCellFromExistingAttrs(attrs,value));
 return xml;
}
function patchSheetXml(files,type,cells,{allowEmpty=false}={}){
 const p=SHEETS[type];
 if(!p||!files[p]) return;
 let xml=strFromU8(files[p]);
 Object.entries(cells||{}).forEach(([ref,val])=>{ xml=setExistingCell(xml,ref,val,{allowEmpty}); });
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
  const numeric = value!==undefined && value!==null && value!=="" ? Number(value) : NaN;
  const formatted=Number.isFinite(numeric) ? brl(numeric) : "—";
  const next=keepTail?`${formatted}    `:formatted;
  xml=xml.replace(current,next);
 }
 files[drawingPath]=strToU8(xml);
}

function patchWorkbook(buffer,type,cells,p,data){
 const files=unzipSync(new Uint8Array(buffer));
 // Primeiro limpa e preenche as áreas editáveis do template. Isso remove valores de exemplo
 // antigos quando o usuário deixa um campo vazio, em vez de carregar dados de outro cliente.
 patchSheetXml(files,type,cells,{allowEmpty:true});
 if(type==="LE") {
  const visible={
   A52:p.code||data.opportunityNumber||"",
   C52:id.clientName,
   A55:p.date?excelDateSerial(p.date):"",
   C55:id.address,
   A58:p.validity||"",
   C58:id.cityState,
   A109:p.cityState||p.city||data.cityState||"",
   A113:p.electricalStandard||p.serviceEntrance||"",
   C113:p.latitude||"",
   A158:[p.availability||"",p.serviceEntrance?`Entrada de serviço: ${p.serviceEntrance}`:"",p.serviceEntranceNotes?`Observações: ${p.serviceEntranceNotes}`:""].filter(Boolean).join(" | "),
   A241:numericOrUndefined(p.investment||data.value) ?? "",
   A247:p.paymentTerms||"",
   C247:p.deliveryDeadline||"",
   A249:p.installationScope||"",
   A250:p.notIncluded||"",
   A284:data.sellerName||"",
   C284:data.clientName||"",
   C285:p.clientDocument||data.document||"",
   C287:p.installationAddress||data.address||"",
   C288:p.cityState||p.city||data.cityState||"",
   A327:data.sellerName||"",
   A328:p.sellerContact||data.phone||"",
  };
  patchProposalSheetXml(files,visible,{allowEmpty:true});
  // Também escreve os dados diretamente na área visível da proposta, substituindo
  // fórmulas/cache antigos do template. Assim o PDF/XLSX nunca reutiliza o cliente
  // que estava salvo no arquivo original.
  patchProposalSheetXml(files,{
   A51:p.code||data.opportunityNumber||"",
   C51:"Cliente",
   A52:p.code||data.opportunityNumber||"",
   C52:id.clientName,
   A55:p.date?excelDateSerial(p.date):"",
   C55:id.address,
   A58:p.validity||"",
   C58:id.cityState,
   A109:id.cityState,
   A113:p.electricalStandard||p.serviceEntrance||"",
   C113:p.latitude||"",
   C284:id.clientName,
   C285:id.document,
   C287:id.address,
   C288:id.cityState,
  },{allowEmpty:true});
 }
 if(type==="LSS") {
  const id=proposalIdentity(data,p);
  patchLssDrawing(files,p);
  // O template LSS original não possuía um campo de cliente. O valor agora é
  // gravado de forma determinística no cabeçalho e também em uma célula própria
  // para o XLSX, sem reaproveitar qualquer identidade existente no modelo.
  patchSheetXml(files,type,{C10:id.clientName?`CLIENTE: ${id.clientName}`:"",C11:id.document,C15:id.phone},{allowEmpty:true});
 }
 // Força recálculo ao abrir/converter a planilha, evitando que o cache de fórmulas
 // do template (que continha clientes de exemplo) seja exibido no PDF.
 const workbookPath="xl/workbook.xml";
 if(files[workbookPath]) {
  let wb=strFromU8(files[workbookPath]);
  if(/<calcPr\b/.test(wb)) wb=wb.replace(/<calcPr\b[^>]*\/>/, '<calcPr calcId="191029" calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"/>');
  else wb=wb.replace('</workbook>','<calcPr calcId="191029" calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"/></workbook>');
  files[workbookPath]=strToU8(wb);
 }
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
function patchProposalSheetXml(files,cells,{allowEmpty=true}={}){
 const p=SHEETS.LE_PROPOSAL;
 if(!p||!files[p]) return;
 let xml=strFromU8(files[p]);
 Object.entries(cells||{}).forEach(([ref,val])=>{ xml=setExistingCell(xml,ref,val,{allowEmpty}); });
 files[p]=strToU8(xml);
}
function leCells(data,p){
 const id=proposalIdentity(data,p);
 const c={
  G1:p.code||data.opportunityNumber||"",
  G2:id.sellerName,
  G3:p.sellerContact||"",
  G5:numericOrUndefined(p.tariff) ?? "",
  G6:id.clientName,
  G7:id.address,
  G8:id.cityState,
  G9:id.document,
  G10:id.phone,
  H9:p.electricalStandard||"",
  B19:p.moduleBrand||"",
  B20:numericOrUndefined(p.moduleQuantity) ?? "",
  B21:numericOrUndefined(p.modulePowerWp) ?? "",
  F13:p.inverterBrand||"",
  G13:numericOrUndefined(p.inverterPowerKw||p.inverterPower) ?? "",
  H13:numericOrUndefined(p.inverterQuantity) ?? "",
  G15:p.autotransformer||"",
  D26:numericOrUndefined(p.pricing?.taxPercent)!=null?Number(p.pricing.taxPercent)/100:"",
  D27:numericOrUndefined(p.pricing?.distanceKm) ?? "",
  H32:numericOrUndefined(p.pricing?.commissionPercent)!=null?Number(p.pricing.commissionPercent)/100:"",
  B36:numericOrUndefined(p.investment||data.value) ?? "",
 };
 // Limpa os 12 consumos antes de aplicar os valores preenchidos.
 for(let i=0;i<12;i++) c[`B${i+2}`]=Array.isArray(p.monthlyConsumption)&&p.monthlyConsumption.length ? (numericOrUndefined(p.monthlyConsumption[i]) ?? "") : "";
 // Células de seleção de telhado: nenhum X antigo deve sobreviver.
 [17,18,19,20].forEach(r=>c[`H${r}`]="");
 const roofs={telha_colonial:17,fibrocimento:18,solo:19,carport:19,laje:20,metalico:20};
 if(p.roofType && roofs[p.roofType]) c[`H${roofs[p.roofType]}`]="X";
 const qty=numericOrUndefined(p.moduleQuantity), labor=numericOrUndefined(p.pricing?.laborPerPanel);
 c.B28=(qty!==undefined&&labor!==undefined)?labor*qty:"";
 const material=numericOrUndefined(p.pricing?.installMaterialCost); c.B30=material!==undefined?material:"";
 // Limpa a grade de fornecedores e depois escreve apenas os fornecedores informados.
 for(let i=0;i<6;i++){const r=23+i;c[`F${r}`]="";c[`G${r}`]="";c[`H${r}`]="";}
 const suppliers=Array.isArray(p.suppliers)?p.suppliers:[];
 suppliers.slice(0,6).forEach((x,i)=>{const r=23+i;if(x?.name)c[`F${r}`]=x.name;const n=numericOrUndefined(x?.value);if(n!==undefined)c[`G${r}`]=n;if(x?.selected)c[`H${r}`]="X";});
 return c;
}

function lssCells(){return {};}
function lmnCells(data,p){
 const id=proposalIdentity(data,p);
 const c={
  Y3:p.code||data.opportunityNumber||"",
  U3:p.validity?`VALIDADE: ${p.validity}`:"",
  P3:p.date?excelDateSerial(p.date):"",
  P5:id.clientName,
  P6:id.document,
  P7:id.address,
  P8:id.cityState,
  P9:id.phone,
  // O template LMN traz dois blocos de dados do cliente. Preenchemos os dois
  // lados e também o cache das fórmulas de fechamento.
  C5:id.clientName,
  C6:id.document,
  C7:id.address,
  C8:id.cityState,
  C9:id.phone,
  J43:id.clientName,
  W43:id.clientName,
  N5:"NOME",
  N6:"CPF/CNPJ",
  N7:"ENDEREÇO",
  N8:"CIDADE",
  N9:"TELEFONE",
  O32:numericOrUndefined(p.lmn?.distanceKm??p.pricing?.distanceKm) ?? "",
  O33:numericOrUndefined(p.lmn?.tollQuantity) ?? "",
  Y33:numericOrUndefined(p.lmn?.tollValue) ?? "",
  N41:p.lmn?.notes||p.notes||"",
 };
 // Limpa completamente os slots editáveis do template, eliminando os dados de exemplo.
 for(let i=0;i<6;i++){const r=14+i;c[`O${r}`]="";c[`X${r}`]="";c[`Y${r}`]="";}
 const services=Array.isArray(p.lmn?.services)?p.lmn.services:[];
 for(let i=0;i<6;i++){const r=14+i,s=services[i];if(!s)continue;if(s.description)c[`O${r}`]=s.description;const q=numericOrUndefined(s.quantity);if(q!==undefined)c[`X${r}`]=q;const v=numericOrUndefined(s.value);if(v!==undefined)c[`Y${r}`]=v;}
 for(let i=0;i<7;i++){const r=23+i;c[`O${r}`]="";c[`R${r}`]="";c[`Y${r}`]="";}
 const materials=Array.isArray(p.lmn?.materials)?p.lmn.materials:[];
 for(let i=0;i<7;i++){const r=23+i,m=materials[i];if(!m)continue;const q=numericOrUndefined(m.quantity);if(q!==undefined)c[`O${r}`]=q;if(m.description)c[`R${r}`]=m.description;const v=numericOrUndefined(m.value);if(v!==undefined)c[`Y${r}`]=v;}
 const p1=numericOrUndefined(p.lmn?.payment1);const p2=numericOrUndefined(p.lmn?.payment2);c.Q39=p1!==undefined?p1:"";c.Q40=p2!==undefined?p2:"";c.U39=p.lmn?.payment1Label||"";c.U40=p.lmn?.payment2Label||"";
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
 const buffer=patchWorkbook(fs.readFileSync(templatePath),normalized,cells,p,data); const id=proposalIdentity(data,p); const client=clean(id.clientName,"Cliente"); return {buffer,filename:`${proposalCode(normalized,data)}-${client}.xlsx`,type:normalized};
}
module.exports={generateProposalWorkbook,TEMPLATE_FILES,TYPE_ALIASES,readZip,findSheetPath};
