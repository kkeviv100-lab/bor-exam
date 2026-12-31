import express from 'express';
import fs from 'fs';
import path from 'path';
import { createApiApp, getLanIpv4Addresses, PORT } from './api/_serverApp.js';

async function startServer() {
  const app = createApiApp();

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');
  const publicDir = path.resolve(process.cwd(), 'public');

  const mountStaticFrontend = (staticDir: string) => {
    app.use(express.static(staticDir));
    if (fs.existsSync(publicDir)) {
      app.use(express.static(publicDir));
    }
    app.get('*', (_req, res) => {
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  };

  const rebuildTailwindCssForEsbuild = async (): Promise<void> => {
    try {
      const { compile } = await import('tailwindcss');
      const cssPath = path.resolve(process.cwd(), 'src/index.css');
      if (!fs.existsSync(cssPath)) return;

      const collectFiles = (dir: string, out: string[] = []): string[] => {
        if (!fs.existsSync(dir)) return out;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) collectFiles(full, out);
          else if (/\.(tsx?|html)$/.test(entry.name)) out.push(full);
        }
        return out;
      };

      const scanFiles = [
        path.resolve(process.cwd(), 'index.html'),
        ...collectFiles(path.resolve(process.cwd(), 'src')),
      ].filter((f) => fs.existsSync(f));

      const candidates = new Set<string>();
      for (const file of scanFiles) {
        const text = fs.readFileSync(file, 'utf8');
        const matches = text.match(/[A-Za-z0-9_!:\-\[\]\/.#%()]+/g) ?? [];
        for (const m of matches) candidates.add(m);
      }

      const cssSource = fs.readFileSync(cssPath, 'utf8');
      const twRoot = path.resolve(process.cwd(), 'node_modules/tailwindcss');
      const compiled = await compile(cssSource, {
        loadStylesheet: async (id: string) => {
          const target =
            id === 'tailwindcss' ? path.join(twRoot, 'index.css') : path.resolve(twRoot, id);
          return {
            path: target,
            base: path.dirname(target),
            content: fs.readFileSync(target, 'utf8'),
          };
        },
      });
      const builtCss = compiled.build(Array.from(candidates));
      fs.mkdirSync(publicDir, { recursive: true });
      fs.writeFileSync(path.join(publicDir, 'app-styles.css'), builtCss, 'utf8');
    } catch (err) {
      console.warn('[ExamDesk] Tailwind CSS refresh skipped, using cached app-styles.css:', err);
    }
  };

  const buildFrontendWithEsbuild = async (targetDir: string): Promise<string> => {
    const esbuild = await import('esbuild');
    const assetsDir = path.join(targetDir, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });
    await rebuildTailwindCssForEsbuild();

    await esbuild.build({
      entryPoints: [path.resolve(process.cwd(), 'src/main.tsx')],
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: ['es2020'],
      jsx: 'automatic',
      minify: true,
      outfile: path.join(assetsDir, 'app.js'),
      loader: {
        '.css': 'empty',
        '.json': 'json',
        '.png': 'file',
        '.jpg': 'file',
        '.jpeg': 'file',
        '.svg': 'file',
        '.webp': 'file',
      },
      define: {
        'process.env.NODE_ENV': '"production"',
      },
    });

    const templatePath = path.resolve(process.cwd(), 'index.html');
    const rawHtml = fs.existsSync(templatePath)
      ? fs.readFileSync(templatePath, 'utf8')
      : '<!doctype html><html><head><meta charset="UTF-8" /></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>';

    const cssTag = '<link rel="stylesheet" href="/app-styles.css" />';
    const withCss = rawHtml.includes('</head>')
      ? rawHtml.replace('</head>', `    ${cssTag}\n  </head>`)
      : `${cssTag}\n${rawHtml}`;
    const finalHtml = withCss.replace(
      /<script\s+type="module"\s+src="\/src\/main\.tsx"\s*><\/script>/i,
      '<script type="module" src="/assets/app.js"></script>'
    );

    fs.writeFileSync(path.join(targetDir, 'index.html'), finalHtml, 'utf8');
    return targetDir;
  };

  const useEsbuildMode =
    process.env.USE_ESBUILD_FALLBACK === 'true' ||
    (process.platform === 'win32' && process.env.FORCE_VITE_DEV !== 'true');

  if (isProd && fs.existsSync(path.join(distDir, 'index.html'))) {
    mountStaticFrontend(distDir);
  } else if (useEsbuildMode) {
    console.log('[ExamDesk] Building frontend with esbuild (Windows safe mode, zero Rollup DLLs)...');
    const builtDir = await buildFrontendWithEsbuild(distDir);
    console.log('[ExamDesk] Frontend built cleanly with esbuild.');
    mountStaticFrontend(builtDir);
  } else {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: false,
          watch: null,
        },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } catch (viteErr: unknown) {
      const reason =
        viteErr instanceof Error ? viteErr.message.split('\n')[0] : String(viteErr);
      console.warn(
        `[ExamDesk] Native Vite/Rollup blocked (${reason}). Automatically building frontend with esbuild...`
      );
      const builtDir = await buildFrontendWithEsbuild(distDir);
      console.log('[ExamDesk] Frontend built cleanly with esbuild (no Rollup DLL needed).');
      mountStaticFrontend(builtDir);
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    const lanIps = getLanIpv4Addresses();
    console.log('\n============================================================');
    console.log('  ExamDesk Local CBT Server is LIVE (No Gmail Needed)');
    console.log('============================================================');
    console.log(`  This PC Admin:   http://localhost:${PORT}/`);
    console.log(`  Trainee Portal:  http://localhost:${PORT}/trainee`);
    console.log(`  Module 1 Exam:   http://localhost:${PORT}/?exam=question-bank`);
    console.log(`  Module 2 Exam:   http://localhost:${PORT}/?exam=excel-and-word`);
    console.log(`  Module 3 Exam:   http://localhost:${PORT}/?exam=email-etiquette-part-1`);
    console.log(`  Module 4 Exam:   http://localhost:${PORT}/?exam=email-etiquette-part-2`);
    console.log(`  Module 5 Exam:   http://localhost:${PORT}/?exam=additional-question-part-1`);
    console.log(`  Module 6 Exam:   http://localhost:${PORT}/?exam=additional-question-part-2`);
    console.log(`  Module 7 Exam:   http://localhost:${PORT}/?exam=additional-question-part-3`);
    console.log(`  Module 8 Exam:   http://localhost:${PORT}/?exam=computer-objective-part-1`);
    console.log(`  Module 9 Exam:   http://localhost:${PORT}/?exam=computer-objective-part-2`);
    for (const ip of lanIps) {
      console.log(`  Wi-Fi Trainee:   http://${ip}:${PORT}/trainee`);
      console.log(`  Wi-Fi Module 1:  http://${ip}:${PORT}/?exam=question-bank`);
      console.log(`  Wi-Fi Module 2:  http://${ip}:${PORT}/?exam=excel-and-word`);
      console.log(`  Wi-Fi Module 3:  http://${ip}:${PORT}/?exam=email-etiquette-part-1`);
      console.log(`  Wi-Fi Module 4:  http://${ip}:${PORT}/?exam=email-etiquette-part-2`);
      console.log(`  Wi-Fi Module 5:  http://${ip}:${PORT}/?exam=additional-question-part-1`);
      console.log(`  Wi-Fi Module 6:  http://${ip}:${PORT}/?exam=additional-question-part-2`);
      console.log(`  Wi-Fi Module 7:  http://${ip}:${PORT}/?exam=additional-question-part-3`);
      console.log(`  Wi-Fi Module 8:  http://${ip}:${PORT}/?exam=computer-objective-part-1`);
      console.log(`  Wi-Fi Module 9:  http://${ip}:${PORT}/?exam=computer-objective-part-2`);
    }
    console.log('============================================================\n');
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
