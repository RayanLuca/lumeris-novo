const {defineConfig}=require('vite');
const react=require('@vitejs/plugin-react');
module.exports=defineConfig({
 plugins:[react()],
 server:{port:5173,proxy:{'/api/':{target:'http://localhost:8787',changeOrigin:true},'/health':{target:'http://localhost:8787',changeOrigin:true}}},
 build:{outDir:'dist',chunkSizeWarningLimit:700}
});
