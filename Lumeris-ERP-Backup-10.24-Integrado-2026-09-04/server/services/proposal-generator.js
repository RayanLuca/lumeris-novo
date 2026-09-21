"use strict";
const fs = require("fs");
const path = require("path");
const { unzipSync, zipSync, strFromU8, strToU8 } = require("fflate");

const TEMPLATE_DIR = path.resolve(__dirname, "..", "templates", "proposals");
const TYPE_ALIASES = Object.freeze({ LE:"LE", IE:"LE", LSS:"LSS", IEP:"LSS", LMN:"LMN", LMS:"LMN", MN:"LMN" });
const TEMPLATE_FILES = Object.freeze({ LE:"LE.xlsx", LSS:"LSS.xlsx", LMN:"LMN.xlsx" });
const SHEETS = Object.freeze({ LE:"xl/worksheets/sheet2.xml", LSS:"xl/worksheets/sheet1.xml", LMN:"xl/worksheets/sheet1.xml" });
function clean(v,f){const o=String(v??"").trim().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-zA-Z0-9_-]+/g,"-").replace(/^-+|-+$/g,"");return o||f;}
function proposalCode(type,data){const raw=String(data?.opportunityNumber||data?.proposalNumber||data?.title||"").trim();if(!raw)return type;return raw.toUpperCase().startsWith(type)?clean(raw,type):`${type}-${clean(raw,"PROPOSTA")}`;}
function esc(v){return String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}
function cellXml(ref, value, style){
 const s=style?` s="${style}"`:"";
 if(typeof value==="number" && Number.isFinite(value)) return `<c r="${ref}"${s}><v>${value}</v></c>`;
 return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
}
function setCell(xml,ref,value){
 const re=new RegExp(`<c\\b([^>]*\\br="${ref}"[^>]*)>([\\s\\S]*?)<\\/c>`);
 const m=xml.match(re);
 if(m){const sm=m[1].match(/\\bs="(\\d+)"/);return xml.replace(re,cellXml(ref,value,sm?.[1]||""));}
 const row=ref.match(/\d+/)?.[0]; if(!row)return xml;
 const rr=new RegExp(`(<row\\b[^>]*\\br="${row}"[^>]*>)`);
 return xml.replace(rr,`$1${cellXml(ref,value,"")}`);
}
function patchSheet(buffer,type,cells){
 const files=unzipSync(new Uint8Array(buffer)); const p=SHEETS[type]; let xml=strFromU8(files[p]);
 Object.entries(cells).forEach(([ref,val])=>{ if(val!==undefined&&val!==null) xml=setCell(xml,ref,val); });
 files[p]=strToU8(xml); // força Excel/LibreOffice a recalcular fórmulas e gráficos dependentes
 if(files["xl/calcChain.xml"]) delete files["xl/calcChain.xml"];
 return Buffer.from(zipSync(files,{level:6}));
}
function leCells(data,p){
 const c={G1:p.code||data.opportunityNumber||"",G2:data.sellerName||"",G3:p.sellerContact||"",G6:data.clientName||"",G7:p.installationAddress||data.address||"",G8:p.cityState||data.cityState||"",G9:p.clientDocument||data.document||"",G10:data.phone||"",G5:Number(p.tariff||0),B19:p.moduleBrand||"",B20:Number(p.moduleQuantity||0),B21:Number(p.modulePowerWp||0),F13:p.inverterBrand||"",G13:Number(p.inverterPowerKw||p.inverterPower||0),H13:Number(p.inverterQuantity||0),G15:p.autotransformer||"",D27:Number(p.pricing?.distanceKm||0),B28:Number(p.pricing?.laborPerPanel||0)*Number(p.moduleQuantity||0),B30:Number(p.pricing?.installMaterialCost||0),D26:Number(p.pricing?.taxPercent||0)/100,H32:Number(p.pricing?.commissionPercent||0)/100,B36:Number(p.investment||data.value||0)};
 (p.monthlyConsumption||[]).slice(0,12).forEach((v,i)=>c[`B${i+2}`]=Number(v||0));
 const roofs={telha_colonial:17,fibrocimento:18,solo:19,metalico:20,carport:19,laje:20,madeira:17}; [17,18,19,20].forEach(r=>c[`H${r}`]=""); if(roofs[p.roofType])c[`H${roofs[p.roofType]}`]="X";
 const suppliers=Array.isArray(p.suppliers)?p.suppliers:[]; suppliers.slice(0,6).forEach((x,i)=>{const r=23+i;c[`F${r}`]=x.name||"";c[`G${r}`]=Number(x.value||0);c[`H${r}`]=x.selected?"X":"";});
 return c;
}
function lssCells(data,p){const x=p.lss||{};return {C15:`Seguradora: ${x.insurer||""}`,C16:`Plano: ${x.plan||""}`,C17:`Valor do sistema: R$ ${Number(x.systemValue||0).toFixed(2)}`,C18:`Valor segurado: R$ ${Number(x.insuredValue||0).toFixed(2)}`,C19:`Prêmio anual: R$ ${Number(x.annualPremium||0).toFixed(2)}`,C20:`Mensalidade: R$ ${Number(x.monthlyPremium||0).toFixed(2)}`,C21:`Franquia: ${x.deductible||""}`,C22:`Vigência: ${x.validity||""}`,C23:x.coverage||"",C24:x.notes||""};}
function lmnCells(data,p){
 const c={Y3:p.code||data.opportunityNumber||"",U3:`VALIDADE: ${p.validity||"5 DIAS"}`,P5:data.clientName||"",P6:p.clientDocument||data.document||"",P7:p.installationAddress||data.address||"",P8:p.cityState||data.cityState||"",P9:data.phone||"",C5:data.sellerName||"Lumeris Engenharia",C9:p.sellerContact||"",O32:Number(p.lmn?.distanceKm??p.pricing?.distanceKm??0),O33:Number(p.lmn?.tollQuantity||0),Y33:Number(p.lmn?.tollValue||0),N41:p.lmn?.notes||p.notes||""};
 const services=Array.isArray(p.lmn?.services)?p.lmn.services:[]; for(let i=0;i<6;i++){const r=14+i,s=services[i]||{};c[`O${r}`]=s.description||"";c[`X${r}`]=Number(s.quantity||0);c[`Y${r}`]=Number(s.value||0);}
 const materials=Array.isArray(p.lmn?.materials)?p.lmn.materials:[]; for(let i=0;i<7;i++){const r=23+i,m=materials[i]||{};c[`O${r}`]=Number(m.quantity||0);c[`R${r}`]=m.description||"";c[`Y${r}`]=Number(m.value||0);}
 if(p.lmn?.payment1!==undefined)c.Q39=Number(p.lmn.payment1||0); if(p.lmn?.payment2!==undefined)c.Q40=Number(p.lmn.payment2||0); if(p.lmn?.payment1Label)c.U39=p.lmn.payment1Label; if(p.lmn?.payment2Label)c.U40=p.lmn.payment2Label;
 return c;
}
function generateProposalWorkbook(type,data={}){
 const requested=String(type||"").trim().toUpperCase(), normalized=TYPE_ALIASES[requested]; if(!normalized)throw new Error("Tipo de proposta inválido. Use LE, LSS ou LMN.");
 const templatePath=path.join(TEMPLATE_DIR,TEMPLATE_FILES[normalized]); if(!fs.existsSync(templatePath))throw new Error(`Template ${normalized} não encontrado.`);
 const p=data.proposal||{}; let cells=normalized==="LE"?leCells(data,p):normalized==="LSS"?lssCells(data,p):lmnCells(data,p);
 const buffer=patchSheet(fs.readFileSync(templatePath),normalized,cells); const client=clean(data.clientName,"Cliente"); return {buffer,filename:`${proposalCode(normalized,data)}-${client}.xlsx`,type:normalized};
}
module.exports={generateProposalWorkbook,TEMPLATE_FILES,TYPE_ALIASES};
