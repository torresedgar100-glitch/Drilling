import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'serve-and-copy-app-html',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const cleanUrl = (req.url || '').split('?')[0];
            if (cleanUrl === '/app.html') {
              const appHtmlPath = path.resolve(__dirname, 'app.html');
              if (fs.existsSync(appHtmlPath)) {
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                res.end(fs.readFileSync(appHtmlPath, 'utf-8'));
                return;
              }
            }
            if (cleanUrl === '/SINCRONIZADOR_RT_UNIFICADO_Drilling_ROPlog_CA.xlsx') {
              const xlsxPath = path.resolve(__dirname, 'public', 'SINCRONIZADOR_RT_UNIFICADO_Drilling_ROPlog_CA.xlsx');
              if (fs.existsSync(xlsxPath)) {
                res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
                res.setHeader('Content-Disposition', 'attachment; filename="SINCRONIZADOR_RT_UNIFICADO_Drilling_ROPlog_CA.xlsx"');
                res.end(fs.readFileSync(xlsxPath));
                return;
              }
            }
            next();
          });
        },
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          const appHtmlPath = path.resolve(__dirname, 'app.html');
          if (fs.existsSync(distDir) && fs.existsSync(appHtmlPath)) {
            fs.copyFileSync(appHtmlPath, path.resolve(distDir, 'app.html'));
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
