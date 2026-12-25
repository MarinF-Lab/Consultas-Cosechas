import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Dos páginas: index.html (inicio + login) y app.html (la app de cada cultivo).
// En producción Firebase Hosting sirve app.html en /{fundo}/cerezas y /{fundo}/arandanos;
// este plugin hace lo mismo en desarrollo.
const rutasCultivo = {
  name: 'rutas-cultivo',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      if (/^\/(copihue|papelucho|general)\/trabajadores(\/|\?|$)/.test(req.url)) {
        req.url = `/trabajadores.html${req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''}`;
      } else if (/^\/general(\/|\?|$)/.test(req.url)) {
        req.url = `/general.html${req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''}`;
      } else if (/^\/((copihue|papelucho)\/)?(cerezas|arandanos|manzanas|uvas)(\/|\?|$)/.test(req.url)) {
        req.url = `/app.html${req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''}`;
      }
      next();
    });
  },
};

export default defineConfig({
  plugins: [rutasCultivo],
  build: {
    rolldownOptions: {
      input: {
        inicio: resolve(import.meta.dirname, 'index.html'),
        app: resolve(import.meta.dirname, 'app.html'),
        trabajadores: resolve(import.meta.dirname, 'trabajadores.html'),
        general: resolve(import.meta.dirname, 'general.html'),
      },
    },
  },
});
