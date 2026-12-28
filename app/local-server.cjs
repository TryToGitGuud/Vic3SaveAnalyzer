const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { pipeline } = require('node:stream/promises')
const { promisify } = require('node:util')

const root = __dirname
const bundledDist = path.join(root, 'dist')
const distDir = fs.existsSync(path.join(bundledDist, 'index.html')) ? bundledDist : root
const converterScript = path.join(root, 'vic3_melt.py')
const port = Number(process.env.PORT || 4173)
const host = process.env.HOST || '127.0.0.1'

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    ...headers,
  })
  res.end(body)
}

function serveStatic(req, res) {
  let urlPath
  try {
    urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    if (urlPath.includes('\0')) throw new Error('Invalid path')
  } catch {
    send(res, 400, 'Invalid path')
    return
  }
  const requested = urlPath === '/' ? '/index.html' : urlPath
  const filePath = path.normalize(path.join(distDir, requested))

  if (!filePath.startsWith(distDir + path.sep)) {
    send(res, 403, 'Forbidden')
    return
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      send(res, 404, 'File not found')
      return
    }

    res.writeHead(200, {
      'Content-Type': mimeTypes[path.extname(filePath)] || 'application/octet-stream',
      'Content-Length': stat.size,
    })
    fs.createReadStream(filePath).on('error', () => res.destroy()).pipe(res)
  })
}

function runConverter(inputPath, outputPath, callback) {
  const bundledPython = path.join(root, 'runtime', 'python', 'python.exe')
  const localPython = path.join(root, 'python', 'python.exe')
  const tryCommands = process.platform === 'win32'
    ? [bundledPython, localPython, 'py', 'python']
    : ['python3', 'python']
  const commands = tryCommands.filter((command) => {
    return !path.isAbsolute(command) || fs.existsSync(command)
  })
  let index = 0
  let lastError = ''

  const attempt = () => {
    const command = commands[index]
    const child = spawn(command, [converterScript, inputPath, '-o', outputPath], {
      cwd: root,
      windowsHide: true,
    })

    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString()
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString()
    })
    let failedToStart = false
    child.on('error', (err) => {
      failedToStart = true
      lastError = err.message
      index += 1
      if (index < commands.length) attempt()
      else callback(new Error(`Python non trovato: ${lastError}`))
    })
    child.on('close', (code) => {
      if (failedToStart) return
      if (code === 0) {
        callback(null, stdout)
        return
      }
      lastError = stderr || stdout || `converter exited with code ${code}`
      index += 1
      if (index < commands.length) attempt()
      else callback(new Error(lastError))
    })
  }

  attempt()
}

const convert = promisify(runConverter)

async function handleConvert(req, res) {
  let tempDir
  try {
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vic3-save-'))
    const inputPath = path.join(tempDir, 'save.v3')
    const outputPath = path.join(tempDir, 'gamestate.txt')
    await pipeline(req, fs.createWriteStream(inputPath))
    await convert(inputPath, outputPath)
    const stat = await fs.promises.stat(outputPath)
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Length': stat.size,
      'X-Converted-By': 'librakaly',
    })
    await pipeline(fs.createReadStream(outputPath), res)
  } catch (err) {
    if (!res.headersSent && !res.destroyed) send(res, 500, 'Conversion failed: ' + err.message)
  } finally {
    if (tempDir) fs.rm(tempDir, { recursive: true, force: true, maxRetries: 3 }, () => {})
  }
}

const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/api/convert') {
    handleConvert(req, res)
    return
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    serveStatic(req, res)
    return
  }

  send(res, 405, 'Method not allowed')
})

server.listen(port, host, () => {
  console.log(`GitGud Save Analyzer local server`)
  console.log(`Open http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}/`)
})
