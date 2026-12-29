// O app usa as ferramentas e o leitor de conta de energia que já estão no ERP: nenhuma biblioteca a mais para manter.
const path = require('path')
const fs = require('fs')
const ERP = path.resolve(__dirname, '../Lumeris-ERP-Backup-10.24-Integrado-2026-09-04')
const doErp = (m) => require(require.resolve(m, { paths: [ERP] }))
const { defineConfig } = doErp('vite')
module.exports = defineConfig({
  root: path.join(__dirname, 'web'), publicDir: 'publico',
  resolve: { alias: { '@erp': path.join(ERP, 'src/v2/lib'), '@fontes': path.join(ERP, 'node_modules/@fontsource/montserrat/files') } },
  plugins: [{ name: 'idioma-do-leitor', generateBundle() {   // português do leitor de fotos; só baixa quando alguém lê uma foto
    this.emitFile({ type: 'asset', fileName: 'assets/ocr/por.traineddata.gz', source: fs.readFileSync(require.resolve('@tesseract.js-data/por/4.0.0_best_int/por.traineddata.gz', { paths: [ERP] })) })
  } }],
  build: { outDir: path.join(__dirname, 'dist'), emptyOutDir: true, assetsInlineLimit: 0 },
})
