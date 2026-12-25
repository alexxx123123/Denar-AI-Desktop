import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { once } from 'node:events'

const REPO = 'alexxx123123/Denar-AI-Desktop'
const REPO_ID = 1510470756
const BRANCH = 'denar-dev'
const WORKFLOW = 'denar-windows-baseline.yml'
const API = 'https://api.github.com/repos/' + REPO
const SCRIPT = fileURLToPath(import.meta.url)
const HERE = path.dirname(SCRIPT)
const ROOT = path.join(process.env.LOCALAPPDATA || '', 'DenarAI-Prebuilt')
const RELEASES = path.join(ROOT, 'releases')
const LOG = path.join(ROOT, 'launcher.log')
const MARKER = 'denar-verified.json'
const SEED = {
  id: 17811642194, runId: 51691814047, name: 'denar-ai-v0.1.1-windows-test-x64',
  sha: 'fcc6b0823f680157352c56346e87dd8b3dc7c4f5',
  digest: '7ad26853be9386346a1d33e374a1637af226466db996928ddee55dc3eec81683',
  size: 436328953, created: '2026-12-25T00:19:52Z',
  expires: '2027-01-01T00:19:14Z'
}

function log(message) {
  const line = new Date().toISOString() + ' ' + message
  try { fs.appendFileSync(LOG, line + '\n') } catch {}
  if (!process.argv.includes('--background')) console.log(message)
}
function safeDir(dir) {
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false })
  if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) throw Error('Unsafe directory: ' + dir)
  fs.mkdirSync(dir, { recursive: true })
}
function regular(file) {
  const st = fs.lstatSync(file, { throwIfNoEntry: false })
  return st?.isFile() && !st.isSymbolicLink() ? st : null
}
function completeBuild(dir) {
  const st = fs.lstatSync(dir, { throwIfNoEntry: false })
  const res = fs.lstatSync(path.join(dir, 'resources'), { throwIfNoEntry: false })
  return !!st?.isDirectory() && !st.isSymbolicLink() && !!res?.isDirectory() && !res.isSymbolicLink()
    && !!regular(path.join(dir, 'Denar AI.exe')) && !!regular(path.join(dir, 'resources', 'app.asar'))
}
function releaseURL(runId, attempt) { return 'https://github.com/'+REPO+'/releases/download/denar-build-'+runId+'-'+attempt+'/Denar-AI-Windows-x64.zip' }
function releaseCandidate(run, release) {
  const attempt=run.run_attempt
  if (!Number.isSafeInteger(attempt) || attempt<1 || release.draft!==false ||
      release.target_commitish!==run.head_sha || release.tag_name!=='denar-build-'+run.id+'-'+attempt) return null
  const asset=release.assets?.find(a=>a.name==='Denar-AI-Windows-x64.zip' && a.state==='uploaded' &&
    a.browser_download_url===releaseURL(run.id,attempt))
  if(!asset) return null
  const out={id:asset.id,runId:run.id,releaseAttempt:attempt,name:'denar-ai-build-'+run.id+'-windows-test-x64',
    sha:run.head_sha,digest:typeof asset.digest==='string'&&asset.digest.startsWith('sha256:')?asset.digest.slice(7):'',
    size:asset.size,created:asset.created_at,expires:'9999-12-31T23:59:59Z',releaseUrl:asset.browser_download_url}
  return validArtifact(out)?out:null
}
function validArtifact(a) {
  return a && Number.isSafeInteger(a.id) && a.id > 0 && Number.isSafeInteger(a.runId) && a.runId > 0
    && /^denar-ai-[A-Za-z0-9._-]+-windows-test-x64$/.test(a.name)
    && /^[a-f0-9]{40}$/.test(a.sha) && /^[a-f0-9]{64}$/.test(a.digest)
    && Number.isSafeInteger(a.size) && a.size > 0 && a.size < 4 * 1024 ** 3
    && Number.isFinite(Date.parse(a.created))
    && (a.releaseUrl === undefined || (Number.isSafeInteger(a.releaseAttempt) && a.releaseAttempt > 0 && a.releaseUrl === releaseURL(a.runId,a.releaseAttempt)))
}
function candidateFrom(run, a) {
  if (run.conclusion !== 'success' || run.status !== 'completed' || run.head_branch !== BRANCH
      || !['push', 'workflow_dispatch'].includes(run.event) || run.repository?.id !== REPO_ID
      || run.head_repository?.id !== REPO_ID || a.expired !== false
      || Date.parse(a.expires_at) <= Date.now()) return null
  const c = { id: a.id, runId: run.id, name: a.name, sha: run.head_sha,
    digest: typeof a.digest === 'string' && a.digest.startsWith('sha256:') ? a.digest.slice(7) : '',
    size: a.size_in_bytes, created: a.created_at, expires: a.expires_at }
  return validArtifact(c) ? c : null
}
function readCache(dir) {
  try {
    if (!completeBuild(dir) || !regular(path.join(dir, MARKER))) return null
    const m = JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8'))
    if (!validArtifact(m.artifact) || m.verified !== true) return null
    // Fast sanity check, not a re-hash of the entire extracted application.
    for (const [name, size] of Object.entries(m.files || {})) {
      if (!['Denar AI.exe', 'resources/app.asar'].includes(name) || regular(path.join(dir, name))?.size !== size) return null
    }
    if (Object.keys(m.files || {}).length !== 2) return null
    return { dir, artifact: m.artifact }
  } catch { return null }
}
function cacheList(root = RELEASES) {
  if (!fs.existsSync(root)) return []
  safeDir(root)
  return fs.readdirSync(root, { withFileTypes: true })
    .filter(e => e.isDirectory() && !e.isSymbolicLink() && !e.name.startsWith('.'))
    .map(e => readCache(path.join(root, e.name))).filter(Boolean)
    .sort((a,b) => Date.parse(b.artifact.created) - Date.parse(a.artifact.created) || b.artifact.id - a.artifact.id)
}
function writeMarker(dir, artifact) {
  const files = Object.fromEntries(['Denar AI.exe', 'resources/app.asar'].map(n => [n, fs.statSync(path.join(dir,n)).size]))
  fs.writeFileSync(path.join(dir, MARKER), JSON.stringify({ verified: true, artifact, files }, null, 2), { flag: 'wx' })
}
async function sha256(file) {
  const h = createHash('sha256')
  for await (const data of fs.createReadStream(file)) h.update(data)
  return h.digest('hex')
}
async function verified(file, a) {
  return validArtifact(a) && regular(file)?.size === a.size && await sha256(file) === a.digest
}
function newer(a, b) {
  return !b || Date.parse(a.created) > Date.parse(b.created) || (a.created === b.created && a.id > b.id)
}
function ghPath() {
  const installed = spawnSync('where.exe', ['gh.exe'], { encoding:'utf8', windowsHide:true })
  const first = installed.status === 0 ? installed.stdout.split(/\r?\n/).find(Boolean) : null
  if (first && regular(first)) return first
  const p = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'GitHub CLI', 'gh.exe')
  return regular(p) ? p : null
}
async function ghJson(endpoint) {
  const gh = ghPath()
  if (!gh) throw Error('GitHub CLI not available')
  const reply = spawnSync(gh, ['api', '--method', 'GET', endpoint], { encoding:'utf8', windowsHide:true,
    env:{ ...process.env, GH_PROMPT_DISABLED:'1', GH_HOST:'github.com' }, timeout:20000, maxBuffer:8*1024*1024 })
  if (reply.status !== 0) throw Error('GitHub CLI API request failed')
  return JSON.parse(reply.stdout)
}
async function apiJson(endpoint) {
  try {
    const response = await fetch('https://api.github.com/' + endpoint, { headers:{
      'Accept':'application/vnd.github+json','User-Agent':'DenarAI-Prebuilt-Launcher','X-GitHub-Api-Version':'2022-11-28'
    }, signal:AbortSignal.timeout(12000) })
    if (!response.ok) throw Error('HTTP ' + response.status)
    return await response.json()
  } catch { return await ghJson(endpoint) }
}
async function latestArtifact() {
  const endpoint = 'repos/' + REPO
  const result = await apiJson(endpoint + '/actions/workflows/' + WORKFLOW + '/runs?branch=' + BRANCH + '&status=success&per_page=15')
  const runs = Array.isArray(result.workflow_runs) ? result.workflow_runs : []
  for (const run of runs) {
    if (run.conclusion !== 'success' || run.status !== 'completed' || run.head_branch !== BRANCH
      || !['push','workflow_dispatch'].includes(run.event) || run.repository?.id !== REPO_ID || run.head_repository?.id !== REPO_ID) continue
    try {
      const release = await apiJson(endpoint + '/releases/tags/denar-build-' + run.id + '-' + run.run_attempt)
      const candidate=releaseCandidate(run,release)
      if(candidate) return candidate
    } catch { /* Older builds still use Actions artifacts. */ }
    const result = await apiJson(endpoint + '/actions/runs/' + run.id + '/artifacts?per_page=50')
    const candidates = (result.artifacts || []).map(a => candidateFrom(run,a)).filter(Boolean)
      .sort((a,b) => Date.parse(b.created)-Date.parse(a.created))
    if(candidates.length) return candidates[0]
  }
  return null
}
function importLocations() {
  const home = process.env.USERPROFILE
  return [...new Set([HERE, path.join(ROOT,'imports'), ...(home ? [path.join(home,'Downloads')] : [])])]
}
async function findImport(a) {
  for (const dir of importLocations()) {
    if (!fs.existsSync(dir)) continue
    const entries = fs.readdirSync(dir, { withFileTypes:true })
    for (const e of entries) {
      if (!e.isFile() || e.isSymbolicLink() || !e.name.toLowerCase().endsWith('.zip')) continue
      // The exact expected byte size and SHA256 are authoritative, not the filename.
      const file = path.join(dir,e.name)
      if (regular(file)?.size === a.size && await verified(file,a)) return file
    }
  }
  return null
}
async function downloadPublic(a, file) {
  const response = await fetch(a.releaseUrl || API+'/actions/artifacts/'+a.id+'/zip', { headers:{
    'Accept':'application/vnd.github+json','User-Agent':'DenarAI-Prebuilt-Launcher'
  }, redirect:'follow', signal:AbortSignal.timeout(15*60*1000) })
  if (!response.ok || !response.body) throw Error('Artifact HTTP '+response.status)
  let count=0
  const stream = Readable.fromWeb(response.body)
  stream.on('data', chunk=>{ count+=chunk.length; if(count>a.size) stream.destroy(Error('Artifact exceeds expected size')) })
  await pipeline(stream,fs.createWriteStream(file,{flag:'wx'}))
}
async function downloadGh(a, file) {
  const gh=ghPath()
  if(!gh) throw Error('GitHub CLI not installed')
  const fd=fs.openSync(file,'wx')
  try {
    const proc=spawn(gh,['api','--method','GET','repos/'+REPO+'/actions/artifacts/'+a.id+'/zip'],{
      stdio:['ignore',fd,'ignore'],windowsHide:true,env:{...process.env,GH_PROMPT_DISABLED:'1',GH_HOST:'github.com'}
    })
    const timeout=setTimeout(()=>proc.kill(),15*60*1000)
    try { const [code]=await once(proc,'exit'); if(code!==0) throw Error('GitHub CLI download failed') }
    finally { clearTimeout(timeout) }
  } finally { fs.closeSync(fd) }
}
async function acquireArchive(a, temp) {
  const imported=await findImport(a)
  if(imported) { log('Found verified downloaded ZIP: '+path.basename(imported)); return imported }
  if(Date.parse(a.expires)<=Date.now()) throw Error('This GitHub artifact expired; a new successful build is needed.')
  const file=path.join(temp,'download.zip')
  for(const method of a.releaseUrl ? [downloadPublic] : [downloadPublic,downloadGh]) {
    try {
      log('Downloading verified Windows build ('+Math.round(a.size/1024/1024)+' MB)...')
      await method(a,file)
      if(!await verified(file,a)) throw Error('SHA-256 or size mismatch')
      return file
    } catch(e) { log('Download method unavailable: '+e.message); fs.rmSync(file,{force:true}) }
  }
  throw Error('GitHub requires a signed-in download. Open the official artifact link in your browser.')
}
function extract(zip, dest) {
  const result=spawnSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',
    '-File',path.join(HERE,'Extract-Denar.ps1'),'-ZipPath',zip,'-Destination',dest],
    { encoding:'utf8',windowsHide:true,timeout:15*60*1000,maxBuffer:2*1024*1024 })
  if(result.status!==0) throw Error('Windows extraction failed: '+(result.stderr||result.stdout||result.error?.message||'unknown error'))
}
async function install(a) {
  if(!validArtifact(a)) throw Error('Invalid artifact metadata')
  safeDir(RELEASES)
  const existing=cacheList().find(c=>c.artifact.id===a.id && c.artifact.digest===a.digest)
  if(existing) return existing
  const temp=fs.mkdtempSync(path.join(RELEASES,'.stage-'))
  try {
    const zip=await acquireArchive(a,temp)
    // Verify immediately before extraction, including manually downloaded ZIPs.
    if(!await verified(zip,a)) throw Error('SHA-256 verification failed')
    const dest=path.join(temp,'app'); safeDir(dest)
    log('SHA-256 verified. Extracting into a separate version folder...')
    extract(zip,dest)
    if(!completeBuild(dest)) throw Error('Artifact missing Denar AI.exe or resources/app.asar')
    writeMarker(dest,a)
    const final=path.join(RELEASES,String(a.id)+'-'+a.sha.slice(0,12)+'-'+Date.now())
    fs.renameSync(dest,final)
    log('Verified build ready: '+a.name)
    return {dir:final,artifact:a}
  } finally { fs.rmSync(temp,{recursive:true,force:true}) }
}
async function launchCached(c) {
  if(!readCache(c.dir)) throw Error('Cached build incomplete')
  const env={...process.env}
  for(const k of Object.keys(env)) if(/^CS_DEV_(PROFILE_ROOT|USER_DATA_SUFFIX)$/i.test(k)) delete env[k]
  const proc=spawn(path.join(c.dir,'Denar AI.exe'),[],{cwd:c.dir,env,detached:true,windowsHide:false,stdio:'ignore'})
  await once(proc,'spawn')
  proc.unref()
  log('Opened '+c.artifact.name+' from verified cache.')
}
async function launchBest(caches) {
  for(const c of caches) {
    try { await launchCached(c); return true }
    catch(e) { log('Could not start cached build '+c.artifact.id+': '+e.message) }
  }
  return false
}
function lock() {
  const f=path.join(ROOT,'update.lock')
  try { fs.writeFileSync(f,String(process.pid),{flag:'wx'}); return f } catch(e) {
    if(e.code!=='EEXIST') throw e
    if(!regular(f)) return null
    const pid=Number(fs.readFileSync(f,'utf8'))
    if(!Number.isSafeInteger(pid)||pid<=0) return null
    try { process.kill(pid,0); return null } catch(e) {
      if(e.code!=='ESRCH') return null
      fs.unlinkSync(f)
      try { fs.writeFileSync(f,String(process.pid),{flag:'wx'}); return f } catch { return null }
    }
  }
}
async function update(first) {
  const l=lock()
  if(!l) { if(process.argv.includes('--in-app')) throw Error('An update is already running.'); log('An update is already running.'); return null }
  try {
    const current=cacheList()[0]
    let remote=null
    try { remote=await latestArtifact() } catch(e) { if(process.argv.includes('--in-app')) throw e; log('Update lookup unavailable: '+e.message) }
    if(!remote && !current && !process.argv.includes('--in-app')) remote=SEED
    if(!remote || current?.artifact.sha===remote.sha || !newer(remote,current?.artifact)) { log('No newer successful Windows build.'); return current }
    try { return await install(remote) }
    catch(e) {
      log('Update not installed: '+e.message+'; previous builds preserved.')
      if(first&&!current) {
        const link=remote.releaseUrl || 'https://github.com/'+REPO+'/actions/runs/'+remote.runId+'/artifacts/'+remote.id
        log('First run: download the ZIP using this link, then double-click Denar-AI.cmd again. Save the ZIP next to the launcher or in Downloads.')
        log(link)
        // Open the official GitHub artifact page; no token is requested or stored.
        spawn('rundll32.exe',['url.dll,FileProtocolHandler',link],{detached:true,stdio:'ignore',windowsHide:true}).unref()
        throw Error('A verified Windows ZIP is required for first launch. No compilation was attempted.')
      }
      if(process.argv.includes('--in-app')) throw e
      return current
    }
  } finally { fs.rmSync(l,{force:true}) }
}
function startBackground() {
  const child=spawn(process.execPath,[SCRIPT,'--background'],{detached:true,stdio:'ignore',windowsHide:true})
  child.on('error',e=>log('Background update could not start: '+e.message))
  child.unref()
}
async function main() {
  if(process.platform!=='win32'||process.arch!=='x64'||!process.env.LOCALAPPDATA||!path.isAbsolute(ROOT)) throw Error('64-bit Windows required.')
  safeDir(ROOT); safeDir(RELEASES)
  if(process.argv.includes('--in-app')) {
    const installed=await update(false)
    if(!installed) throw Error('No successful verified Windows build available.')
    console.log('DENAR_UPDATE_RESULT:'+JSON.stringify({dir:installed.dir,name:installed.artifact.name}))
    return
  }
  if(process.argv.includes('--background')) { await update(false); return }
  log('Denar AI Prebuilt Launcher 2.1')
  const cached=cacheList()
  if(await launchBest(cached)) { startBackground(); return }
  log('First launch: obtaining a successful Windows build (no compiler).')
  const installed=await update(true)
  if(!installed||!await launchBest(cacheList())) throw Error('No verified usable Windows build yet.')
}
if(process.argv.includes('--self-test')) {
  const assert=(await import('node:assert/strict')).default
  const os=await import('node:os')
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'denar-prebuilt-test-'))
  try {
    const zip=path.join(dir,'sample.zip'); fs.writeFileSync(zip,'test bytes')
    const a={...SEED,id:1,size:10,digest:await sha256(zip)}
    assert.equal(await verified(zip,a),true)
    assert.equal(await verified(zip,{...a,digest:'0'.repeat(64)}),false)
    assert.equal(await verified(zip,{...a,size:11}),false)
    const run={id:2,status:'completed',conclusion:'success',event:'push',head_branch:BRANCH,head_sha:a.sha,repository:{id:REPO_ID},head_repository:{id:REPO_ID}}
    const raw={id:1,name:a.name,digest:'sha256:'+a.digest,size_in_bytes:a.size,created_at:a.created,expires_at:'2099-01-01T00:00:00Z',expired:false}
    assert.ok(candidateFrom(run,raw))
    assert.equal(candidateFrom({...run,head_branch:'main'},raw),null)
    assert.equal(candidateFrom({...run,conclusion:'failure'},raw),null)
    assert.equal(candidateFrom(run,{...raw,digest:null}),null)
    assert.equal(candidateFrom(run,{...raw,expired:true}),null)
    const releaseRun={...run,run_attempt:1}
    const release={draft:false,target_commitish:run.head_sha,tag_name:'denar-build-2-1',assets:[{
      id:123,name:'Denar-AI-Windows-x64.zip',state:'uploaded',browser_download_url:releaseURL(2,1),
      size:a.size,digest:'sha256:'+a.digest,created_at:a.created
    }]}
    assert.ok(releaseCandidate(releaseRun,release))
    assert.equal(releaseCandidate(releaseRun,{...release,target_commitish:'bad'}),null)
    assert.equal(releaseCandidate(releaseRun,{...release,assets:[{...release.assets[0],browser_download_url:'https://example.com/file.zip'}]}),null)
    const builds=path.join(dir,'releases'); fs.mkdirSync(builds)
    for(const id of [1,2]) {
      const folder=path.join(builds,String(id)); fs.mkdirSync(path.join(folder,'resources'),{recursive:true})
      fs.writeFileSync(path.join(folder,'Denar AI.exe'),'exe'); fs.writeFileSync(path.join(folder,'resources/app.asar'),'asar')
      writeMarker(folder,{...a,id,created:id===1?'2026-12-24T00:00:00Z':'2026-12-25T00:00:00Z'})
    }
    assert.equal(cacheList(builds).length,2)
    assert.equal(cacheList(builds)[0].artifact.id,2)
    fs.writeFileSync(path.join(builds,'2','Denar AI.exe'),'corrupt longer exe')
    assert.equal(cacheList(builds)[0].artifact.id,1)
    assert.equal(newer({...a,created:'2026-12-23T00:00:00Z'},a),false)
    assert.equal(newer({...a,id:2},a),true)
    console.log('PASS: digest/size verification, release provenance, expired/failed rejection, newest-cache selection, incomplete-cache fallback, rollback retention.')
  } finally { fs.rmSync(dir,{recursive:true,force:true}) }
} else main().catch(e=>{log('ERROR: '+e.message);process.exitCode=1})
