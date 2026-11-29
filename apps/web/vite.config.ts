import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'

/**
 * uni-app 会接管 publicDir，只复制 src/static/。
 * 但 iOS Safari（尤其在 Basic Auth 场景下）在「添加到主屏幕」时会直接探测站点根目录的
 * /apple-touch-icon.png 等路径，因此把图标与 manifest 同时暴露到站点根目录。
 */
function rootWebClipAssets(): Plugin {
  const staticDir = path.resolve(__dirname, 'src/static')
  const files: Record<string, { source: string; contentType: string }> = {
    'apple-touch-icon.png': { source: 'wearly-touch-icon.png', contentType: 'image/png' },
    'icon-512.png': { source: 'wearly-icon-512.png', contentType: 'image/png' },
    'manifest.webmanifest': { source: 'manifest.webmanifest', contentType: 'application/manifest+json; charset=utf-8' },
  }
  const touchAliases = new Set([
    '/apple-touch-icon.png',
    '/apple-touch-icon-precomposed.png',
    '/apple-touch-icon-180x180.png',
    '/apple-touch-icon-180x180-precomposed.png',
  ])

  return {
    name: 'wearly-root-webclip-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? '').split('?')[0]
        const key = touchAliases.has(pathname)
          ? 'apple-touch-icon.png'
          : pathname.replace(/^\//, '')
        const entry = files[key]
        if (!entry) return next()

        const fullPath = path.join(staticDir, entry.source)
        if (!fs.existsSync(fullPath)) return next()
        res.setHeader('Content-Type', entry.contentType)
        res.setHeader('Cache-Control', 'no-cache')
        fs.createReadStream(fullPath).pipe(res)
      })
    },
    generateBundle() {
      for (const [fileName, entry] of Object.entries(files)) {
        const fullPath = path.join(staticDir, entry.source)
        this.emitFile({
          type: 'asset',
          fileName,
          source: fs.readFileSync(fullPath),
        })
      }
    },
  }
}

export default defineConfig(({ mode }) => {
  const { WEARLY_DEV_API_TARGET } = loadEnv(mode, process.cwd(), 'WEARLY_DEV_API_TARGET')
  return {
    plugins: [uni(), rootWebClipAssets()],
    server: {
      host: '0.0.0.0',
      port: 5173,
      strictPort: true,
      proxy: { '/api': { target: WEARLY_DEV_API_TARGET ?? 'http://127.0.0.1:3000', changeOrigin: false } },
    },
  }
})
