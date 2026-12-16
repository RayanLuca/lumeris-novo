import { strFromU8, unzipSync } from 'fflate';

const RELATIONSHIP_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function parseXml(xmlText, label) {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error(`O arquivo Excel contém XML inválido em ${label}.`);
  }
  return doc;
}

function allByLocalName(node, localName) {
  return Array.from(node.getElementsByTagNameNS('*', localName));
}

function normalizeZipPath(path) {
  const parts = [];
  String(path || '').replace(/\\/g, '/').split('/').forEach((part) => {
    if (!part || part === '.') return;
    if (part === '..') parts.pop();
    else parts.push(part);
  });
  return parts.join('/');
}

function columnIndex(cellReference) {
  const letters = String(cellReference || '').match(/[A-Z]+/i)?.[0]?.toUpperCase() || '';
  let result = 0;
  for (const letter of letters) result = result * 26 + letter.charCodeAt(0) - 64;
  return Math.max(0, result - 1);
}

function parseCellValue(cell, sharedStrings) {
  const type = cell.getAttribute('t') || '';
  if (type === 'inlineStr') {
    const inline = allByLocalName(cell, 'is')[0];
    return inline ? allByLocalName(inline, 't').map((item) => item.textContent || '').join('') : '';
  }
  const valueNode = allByLocalName(cell, 'v')[0];
  if (!valueNode) return null;
  const raw = valueNode.textContent ?? '';
  if (type === 's') {
    const sharedIndex = Number(raw);
    return Number.isInteger(sharedIndex) ? (sharedStrings[sharedIndex] ?? '') : '';
  }
  if (type === 'b') return raw === '1';
  if (type === 'str' || type === 'e') return raw;
  if (raw.trim() === '') return null;
  const numeric = Number(raw);
  return Number.isFinite(numeric) ? numeric : raw;
}

/** Reads an .xlsx file directly and returns the rows of the Base_Estoque sheet. */
export async function readStockXlsxFile(file) {
  if (!file || typeof file.arrayBuffer !== 'function') {
    throw new Error('O arquivo selecionado não pode ser lido pelo navegador.');
  }
  const zip = unzipSync(new Uint8Array(await file.arrayBuffer()));
  const workbookBytes = zip['xl/workbook.xml'];
  const relationsBytes = zip['xl/_rels/workbook.xml.rels'];
  if (!workbookBytes || !relationsBytes) {
    throw new Error('Este arquivo não parece ser uma Pasta de Trabalho do Excel (.xlsx) válida.');
  }

  const workbookDoc = parseXml(strFromU8(workbookBytes), 'xl/workbook.xml');
  const relationsDoc = parseXml(strFromU8(relationsBytes), 'xl/_rels/workbook.xml.rels');
  const sheets = allByLocalName(workbookDoc, 'sheet');
  if (!sheets.length) throw new Error('O arquivo Excel não contém abas.');
  const targetSheet = sheets.find((sheet) => (sheet.getAttribute('name') || '').trim().toLocaleLowerCase('pt-BR') === 'base_estoque') || sheets[0];
  const relationId = targetSheet.getAttributeNS(RELATIONSHIP_NS, 'id') || targetSheet.getAttribute('r:id') || targetSheet.getAttribute('id');
  const relationship = allByLocalName(relationsDoc, 'Relationship').find((item) => item.getAttribute('Id') === relationId);
  if (!relationship) throw new Error(`Não foi possível localizar a aba ${targetSheet.getAttribute('name') || 'principal'} no arquivo Excel.`);

  const relationTarget = relationship.getAttribute('Target') || '';
  const sheetPath = normalizeZipPath(relationTarget.startsWith('/') ? relationTarget.slice(1) : `xl/${relationTarget}`);
  const sheetBytes = zip[sheetPath];
  if (!sheetBytes) throw new Error(`A aba ${targetSheet.getAttribute('name') || 'principal'} não foi encontrada no arquivo Excel.`);

  let sharedStrings = [];
  if (zip['xl/sharedStrings.xml']) {
    const sharedDoc = parseXml(strFromU8(zip['xl/sharedStrings.xml']), 'xl/sharedStrings.xml');
    sharedStrings = allByLocalName(sharedDoc, 'si').map((entry) => allByLocalName(entry, 't').map((part) => part.textContent || '').join(''));
  }

  const sheetDoc = parseXml(strFromU8(sheetBytes), sheetPath);
  const sheetData = allByLocalName(sheetDoc, 'sheetData')[0];
  if (!sheetData) throw new Error(`A aba ${targetSheet.getAttribute('name') || 'principal'} não contém dados.`);
  const rowNodes = allByLocalName(sheetData, 'row');
  const rowsByNumber = new Map();
  let maxRow = 0;
  rowNodes.forEach((rowNode, fallbackIndex) => {
    const rowNumber = Number(rowNode.getAttribute('r')) || fallbackIndex + 1;
    const rowValues = [];
    allByLocalName(rowNode, 'c').forEach((cell) => {
      const col = columnIndex(cell.getAttribute('r'));
      rowValues[col] = parseCellValue(cell, sharedStrings);
    });
    rowsByNumber.set(rowNumber, rowValues);
    maxRow = Math.max(maxRow, rowNumber);
  });
  return Array.from({ length: maxRow }, (_, index) => rowsByNumber.get(index + 1) || []);
}
