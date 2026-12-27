import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { MANIFEST_NAME, PATCH_NAME, MAX_MANIFEST_BYTES, validateManifest, stageReusableFiles, finishIncremental, copyCompleteBuild } from './incremental.mjs'

// In the isolated updater process, app.asar is a binary file, never a virtual directory.
process.noAsar = true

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

function progress(stage, extra={}) {
  if(process.argv.includes('--in-app')) console.log('DENAR_UPDATE_PROGRESS:'+JSON.stringify({stage,...extra}))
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
function releaseAssetURL(runId, attempt, name) { return 'https://github.com/'+REPO+'/releases/download/denar-build-'+runId+'-'+attempt+'/'+name }
function releaseURL(runId, attempt) { return releaseAssetURL(runId,attempt,'Denar-AI-Windows-x64.zip') }
function releaseAsset(runId, attempt, release, name, max) {
  const url=releaseAssetURL(runId,attempt,name)
  const a=release.assets?.find(x=>x.name===name && x.state==='uploaded' && x.browser_download_url===url)
  if(!a || !Number.isSafeInteger(a.size) || a.size<=0 || a.size>max || !/^sha256:[a-f0-9]{64}$/.test(a.digest)) return null
  return {releaseUrl:url,size:a.size,digest:a.digest.slice(7)}
}
function incrementalAssets(a) {
  if(!a.releaseUrl || !a.incremental) return null
  const {manifest,patch}=a.incremental
  const valid=(asset,name,max)=>asset && asset.releaseUrl===releaseAssetURL(a.runId,a.releaseAttempt,name) &&
    Number.isSafeInteger(asset.size) && asset.size>0 && asset.size<=max && /^[a-f0-9]{64}$/.test(asset.digest)
  if(!valid(manifest,MANIFEST_NAME,MAX_MANIFEST_BYTES) || !valid(patch,PATCH_NAME,a.size) ||
      manifest.size+patch.size>=a.size*0.8) return null
  return {manifest,patch}
}
function releaseCandidate(run, release) {
  const attempt=run.run_attempt
  if (!Number.isSafeInteger(attempt) || attempt<1 || release.draft!==false ||
      release.target_commitish!==run.head_sha || release.tag_name!=='denar-build-'+run.id+'-'+attempt) return null
  const asset=release.assets?.find(a=>a.name==='Denar-AI-Windows-x64.zip' && a.state==='uploaded' &&
    a.browser_download_url===releaseURL(run.id,attempt))
  if(!asset) return null
  const out={id:asset.id,runId:run.id,releaseAttempt:attempt,name:'denar-ai-build-'+run.id+'-windows-test-x64',
    runNumber:run.run_number,sha:run.head_sha,digest:typeof asset.digest==='string'&&asset.digest.startsWith('sha256:')?asset.digest.slice(7):'',
    size:asset.size,created:asset.created_at,expires:'9999-12-31T23:59:59Z',releaseUrl:asset.browser_download_url}
  const manifest=releaseAsset(run.id,attempt,release,MANIFEST_NAME,MAX_MANIFEST_BYTES)
  const patch=releaseAsset(run.id,attempt,release,PATCH_NAME,asset.size)
  if(manifest) out.manifest=manifest
  if(manifest && patch) out.incremental={manifest,patch}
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
  const c = { id: a.id, runId: run.id, name: a.name, runNumber: run.run_number, sha: run.head_sha,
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
  } catch(e) {
    try { return await ghJson(endpoint) }
    catch { throw Error('GitHub API unavailable: '+(e.message||'network failure')) }
  }
}
function trustedRun(run) {
  return Number.isSafeInteger(run?.id) && run.id>0 && /^[a-f0-9]{40}$/.test(run.head_sha) &&
    run.head_branch===BRANCH && ['push','workflow_dispatch'].includes(run.event) &&
    run.repository?.id===REPO_ID && run.head_repository?.id===REPO_ID
}
async function waitForPendingBuild(current, request=apiJson, pause=sleep, maxPolls=32) {
  const endpoint='repos/'+REPO
  const result=await request(endpoint+'/actions/workflows/'+WORKFLOW+'/runs?branch='+BRANCH+'&per_page=5')
  const newest=(result.workflow_runs||[]).find(trustedRun)
  if(!newest || newest.status==='completed' || newest.head_sha===current?.artifact.sha) return
  progress('waiting-build')
  log('GitHub is building the update. Denar stays open while waiting.')
  let run=newest
  for(let i=0;i<maxPolls;i++) {
    await pause(45000)
    run=await request(endpoint+'/actions/runs/'+newest.id)
    if(!trustedRun(run) || run.id!==newest.id || run.head_sha!==newest.head_sha) throw Error('Update build provenance changed')
    if(run.status==='completed') {
      if(run.conclusion!=='success') throw Error('GitHub build did not succeed; current version preserved')
      progress('checking')
      log('GitHub build succeeded. Checking verified release.')
      return
    }
  }
  throw Error('GitHub build is still running. Try checking again later.')
}
async function latestArtifact() {
  const endpoint = 'repos/' + REPO
  const result = await apiJson(endpoint + '/actions/workflows/' + WORKFLOW + '/runs?branch=' + BRANCH + '&status=success&per_page=15')
  const runs = Array.isArray(result.workflow_runs) ? result.workflow_runs : []
  for (const run of runs) {
    if (run.conclusion !== 'success' || run.status !== 'completed' || !trustedRun(run)) continue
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
  const asset=path.basename(file).includes('manifest') ? 'manifest' : path.basename(file)==='patch.zip' ? 'patch' : 'full'
  const start=Date.now()
  let reported=0
  const report=(count)=>progress('downloading',{asset,downloadedBytes:count,totalBytes:a.size,bytesPerSecond:Math.round(count*1000/Math.max(1,Date.now()-start))})
  report(0)
  const response = await fetch(a.releaseUrl || API+'/actions/artifacts/'+a.id+'/zip', { headers:{
    'Accept':'application/vnd.github+json','User-Agent':'DenarAI-Prebuilt-Launcher'
  }, redirect:'follow', signal:AbortSignal.timeout(15*60*1000) })
  if (!response.ok || !response.body) throw Error('Artifact HTTP '+response.status)
  let count=0
  const stream = Readable.fromWeb(response.body)
  stream.on('data', chunk=>{
    count+=chunk.length
    if(count>a.size) { stream.destroy(Error('Artifact exceeds expected size')); return }
    if(Date.now()-reported>=250) { reported=Date.now(); report(count) }
  })
  await pipeline(stream,fs.createWriteStream(file,{flag:'wx'}))
  report(count)
}
async function downloadGh(a, file) {
  progress('downloading',{asset:'full'})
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
      progress('verifying')
      if(!await verified(file,a)) throw Error('SHA-256 or size mismatch')
      return file
    } catch(e) { log('Download method unavailable: '+e.message); fs.rmSync(file,{force:true}) }
  }
  throw Error('GitHub requires a signed-in download. Open the official artifact link in your browser.')
}
function extract(zip, dest) {
  progress('extracting')
  const result=spawnSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',
    '-File',path.join(HERE,'Extract-Denar.ps1'),'-ZipPath',zip,'-Destination',dest],
    { encoding:'utf8',windowsHide:true,timeout:15*60*1000,maxBuffer:2*1024*1024 })
  if(result.status!==0) throw Error('Windows extraction failed: '+(result.stderr||result.stdout||result.error?.message||'unknown error'))
}
async function downloadVerifiedAsset(asset,file) {
  await downloadPublic(asset,file)
  progress('verifying')
  if(regular(file)?.size!==asset.size || await sha256(file)!==asset.digest) throw Error('Incremental asset verification failed')
}
async function tryIncremental(a,base,temp,dest) {
  const assets=incrementalAssets(a)
  if(!assets || !base || !readCache(base.dir)) return false
  const started=Date.now()
  try {
    const manifestFile=path.join(temp,'manifest.json')
    await downloadVerifiedAsset(assets.manifest,manifestFile)
    const manifest=JSON.parse(fs.readFileSync(manifestFile,'utf8'))
    validateManifest(manifest,a.sha)
    progress('staging')
    const reused=await stageReusableFiles(base.dir,dest,manifest,a.sha)
    const patchFile=path.join(temp,'patch.zip')
    log('Downloading incremental update ('+Math.round((assets.manifest.size+assets.patch.size)/1024/1024)+' MB)...')
    await downloadVerifiedAsset(assets.patch,patchFile)
    const patchDir=path.join(temp,'patch'); safeDir(patchDir)
    extract(patchFile,patchDir)
    progress('verifying')
    const result=await finishIncremental(patchDir,dest,manifest,a.sha)
    log('Incremental update verified: '+result.files+' files; '+Math.round(reused/1024/1024)+' MiB reused; '+
      Math.round((1-(assets.manifest.size+assets.patch.size)/a.size)*100)+'% download saved; '+Math.round((Date.now()-started)/1000)+'s.')
    return true
  } catch(e) {
    progress('fallback')
    log('Incremental update unavailable ('+e.message+'); falling back to the complete verified build.')
    fs.rmSync(dest,{recursive:true,force:true}); safeDir(dest)
    return false
  }
}
async function tryAdopt(a,source,temp,dest) {
  const asset=a.manifest || a.incremental?.manifest
  if(!asset || !source || runningBuildSha(source)!==a.sha ||
      asset.releaseUrl!==releaseAssetURL(a.runId,a.releaseAttempt,MANIFEST_NAME) ||
      !Number.isSafeInteger(asset.size) || asset.size<=0 || asset.size>MAX_MANIFEST_BYTES ||
      !/^[a-f0-9]{64}$/.test(asset.digest)) return false
  try {
    const file=path.join(temp,'adopt-manifest.json')
    await downloadVerifiedAsset(asset,file)
    const manifest=JSON.parse(fs.readFileSync(file,'utf8'))
    progress('staging')
    const count=await copyCompleteBuild(source,dest,manifest,a.sha)
    log('Direct download adopted: '+count+' verified files; no full download needed.')
    return true
  } catch(e) {
    log('Direct download adoption unavailable: '+e.message)
    fs.rmSync(dest,{recursive:true,force:true}); safeDir(dest)
    return false
  }
}
async function install(a, base, source=null, adoptOnly=false) {
  if(!validArtifact(a)) throw Error('Invalid artifact metadata')
  safeDir(RELEASES)
  const existing=cacheList().find(c=>c.artifact.id===a.id && c.artifact.digest===a.digest)
  if(existing) return existing
  const temp=fs.mkdtempSync(path.join(RELEASES,'.stage-'))
  try {
    const dest=path.join(temp,'app'); safeDir(dest)
    if(!await tryAdopt(a,source,temp,dest)) {
      if(adoptOnly) throw Error('Direct download could not be verified; use Check for updates.')
      if(!await tryIncremental(a,base,temp,dest)) {
        const zip=await acquireArchive(a,temp)
        if(!await verified(zip,a)) throw Error('SHA-256 verification failed')
        log('SHA-256 verified. Extracting into a separate version folder...')
        extract(zip,dest)
      }
    }
    if(!completeBuild(dest)) throw Error('Artifact missing Denar AI.exe or resources/app.asar')
    writeMarker(dest,a)
    const final=path.join(RELEASES,String(a.id)+'-'+a.sha.slice(0,12)+'-'+Date.now())
    fs.renameSync(dest,final)
    progress('ready')
    log('Verified build ready: '+a.name)
    return {dir:final,artifact:a}
  } finally { fs.rmSync(temp,{recursive:true,force:true}) }
}
// Prune only after a packaged app has reached its painted startup milestone.
function runningReleaseDirs() {
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference='Stop'; @(Get-CimInstance Win32_Process -Filter \"Name = 'Denar AI.exe'\") | ForEach-Object { if (-not $_.ExecutablePath) { throw 'Unknown process path' }; $_.ExecutablePath } | ConvertTo-Json -Compress"],
    { encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:1024*1024 })
  if(result.status!==0 || !result.stdout.trim()) throw Error('Cannot verify running application paths')
  const entries=JSON.parse(result.stdout)
  const paths=Array.isArray(entries)?entries:[entries]
  if(!paths.length || paths.some(p=>typeof p!=='string'||!path.isAbsolute(p))) throw Error('Incomplete running application paths')
  return paths.map(p=>path.dirname(p))
}
const canonical=p=>path.resolve(p).toLowerCase()
function pruneVerifiedReleases(root,currentDir,runningDirs,remove=dir=>fs.rmSync(dir,{recursive:true,force:false})) {
  const caches=cacheList(root)
  const current=caches.find(c=>canonical(c.dir)===canonical(currentDir))
  if(!current||!runningDirs.some(dir=>canonical(dir)===canonical(currentDir))) return {removed:0,bytes:0,kept:caches.length}
  const currentKey=canonical(current.dir)
  // Keep only the running/current and newer verified builds. No permanent rollback cache.
  const protectedDirs=new Set([currentKey,...runningDirs.map(canonical)])
  let removed=0,bytes=0
  for(const c of caches) {
    if(protectedDirs.has(canonical(c.dir))||newer(c.artifact,current.artifact)) continue
    if(path.dirname(path.resolve(c.dir))!==path.resolve(root)||!readCache(c.dir)) continue
    try {
      const size=directoryBytes(c.dir)
      remove(c.dir)
      removed++;bytes+=size
    } catch(e) { log('Release cleanup skipped '+path.basename(c.dir)+': '+e.message) }
  }
  return {removed,bytes,kept:caches.length-removed}
}
function directoryBytes(dir) {
  let size=0
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})) {
    if(entry.isSymbolicLink()) continue
    const file=path.join(dir,entry.name)
    if(entry.isDirectory()) size+=directoryBytes(file)
    else if(entry.isFile()) size+=fs.statSync(file).size
  }
  return size
}
// Keep shortcuts outside version directories; update them before deleting old targets.
function registerShortcuts(build) {
  if(!readCache(build.dir)) throw Error('Shortcut target is not verified')
  const executable=path.join(build.dir,'Denar AI.exe')
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference='Stop'; $w=New-Object -ComObject WScript.Shell; foreach ($folder in @($w.SpecialFolders.Item('Desktop'),$w.SpecialFolders.Item('Programs'))) { if (-not $folder) { throw 'Shortcut folder unavailable' }; $link=$w.CreateShortcut((Join-Path $folder 'Denar AI.lnk')); $link.TargetPath=$env:DENAR_SHORTCUT_EXE; $link.WorkingDirectory=(Split-Path $env:DENAR_SHORTCUT_EXE); $link.IconLocation=$env:DENAR_SHORTCUT_EXE+',0'; $link.Arguments=''; $link.Save(); if ($w.CreateShortcut((Join-Path $folder 'Denar AI.lnk')).TargetPath -ne $env:DENAR_SHORTCUT_EXE) { throw 'Shortcut verification failed' } }"],
    {env:{...process.env,DENAR_SHORTCUT_EXE:executable},encoding:'utf8',windowsHide:true,timeout:15000})
  if(result.status!==0) throw Error('Could not register Denar shortcuts: '+(result.stderr||result.error?.message||'unknown error'))
  log('Desktop and Start menu shortcuts point to '+build.artifact.name)
}
async function pruneAfterStartup() {
  const l=lock()
  if(!l) { log('Release cleanup postponed: update in progress.'); return }
  try {
    const current=path.dirname(process.execPath)
    const managed=cacheList().find(c=>canonical(c.dir)===canonical(current))
    if(!managed) {
      // Never remove a downloaded folder or its contents. Import only after verification.
      const remote=await latestArtifact()
      if(remote && runningBuildSha(current)===remote.sha) {
        const latest=cacheList()[0]
        const installed=latest && (latest.artifact.sha===remote.sha || newer(latest.artifact,remote))
          ? latest : await install(remote,latest,current,true)
        registerShortcuts(installed)
      }
      return
    }
    registerShortcuts(cacheList()[0] || managed)
    const profile=process.env.DENAR_ACTIVE_PROFILE
    const protectedProfile=profile && path.isAbsolute(profile) ? canonical(fs.realpathSync(profile)) : null
    if(!protectedProfile) throw Error('Cannot verify active profile path; cleanup postponed')
    const result=pruneVerifiedReleases(RELEASES,current,runningReleaseDirs(),dir=>{
      const candidate=canonical(fs.realpathSync(dir))
      if(protectedProfile===candidate || protectedProfile.startsWith(candidate+path.sep)) throw Error('Release contains active profile')
      if(runningReleaseDirs().some(p=>canonical(p)===canonical(dir))) throw Error('Release is running')
      // Rename atomically before removal so a concurrent launcher cannot start a partially deleted release.
      const quarantine=path.join(RELEASES,'.prune-'+path.basename(dir))
      if(fs.existsSync(quarantine)) throw Error('Existing quarantine')
      fs.renameSync(dir,quarantine)
      try {
        if(runningReleaseDirs().some(p=>[canonical(dir),canonical(quarantine)].includes(canonical(p)))) {
          fs.renameSync(quarantine,dir)
          throw Error('Release became active')
        }
      } catch(e) {
        if(fs.existsSync(quarantine)&&!fs.existsSync(dir)) fs.renameSync(quarantine,dir)
        throw e
      }
      fs.rmSync(quarantine,{recursive:true,force:false})
    })
    // Normal installs already delete their staging directory. Only abandon stale staging dirs under the lock.
    for(const entry of fs.readdirSync(RELEASES,{withFileTypes:true})) {
      if(!entry.isDirectory()||entry.isSymbolicLink()||!/^\.stage-[a-z0-9]{6}$/i.test(entry.name)) continue
      const stage=path.join(RELEASES,entry.name)
      if(Date.now()-fs.lstatSync(stage).mtimeMs>24*60*60*1000) {
        try { fs.rmSync(stage,{recursive:true,force:false}) } catch(e) { log('Staging cleanup skipped: '+e.message) }
      }
    }
    log('Release cleanup: '+result.removed+' obsolete builds, '+Math.round(result.bytes/1048576)+' MiB reclaimed; '+result.kept+' kept.')
  } catch(e) { log('Release cleanup postponed: '+e.message) }
  finally { fs.rmSync(l,{force:true}) }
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
  const c=caches[0]
  if(!c) return false
  await launchCached(c)
  return true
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
function runningBuildIdentity(dir) {
  try {
    const file=path.join(dir,'resources','denar-build.json')
    if(!regular(file) || regular(file).size>4096) return null
    const identity=JSON.parse(fs.readFileSync(file,'utf8'))
    return identity.schema===1 && /^[a-f0-9]{40}$/.test(identity.commit) ? identity : null
  } catch { return null }
}
function runningBuildSha(dir) { return runningBuildIdentity(dir)?.commit || null }
async function update(first) {
  const inApp=process.argv.includes('--in-app')
  progress('checking')
  let l=lock()
  if(!l && inApp) {
    progress('waiting-lock')
    log('Waiting for the existing background update.')
    const deadline=Date.now()+20*60*1000
    while(!l && Date.now()<deadline) { await sleep(2000); l=lock() }
  }
  if(!l) { if(inApp) throw Error('An update is already running.'); log('An update is already running.'); return null }
  try {
    const current=cacheList()[0]
    if(inApp) await waitForPendingBuild(current)
    progress('checking')
    let remote=null
    try { remote=await latestArtifact() } catch(e) { if(process.argv.includes('--in-app')) throw e; log('Update lookup unavailable: '+e.message) }
    if(!remote && inApp) throw Error('No published successful Windows release could be verified.')
    if(inApp && remote) {
      const runningDir=path.dirname(process.execPath)
      const identity=runningBuildIdentity(runningDir)
      if(Number.isSafeInteger(identity?.runNumber) && (remote.runNumber<identity.runNumber ||
          (remote.runNumber===identity.runNumber && remote.releaseAttempt<identity.runAttempt))) {
        throw Error('Running version is newer than the published release; refusing downgrade.')
      }
    }
    if(!remote || current?.artifact.sha===remote.sha || !newer(remote,current?.artifact)) { log('No newer successful Windows build.'); return current }
    try { return await install(remote,current,inApp ? path.dirname(process.execPath) : null) }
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
  if(process.argv.includes('--prune-after-startup')) { await pruneAfterStartup(); return }
  if(process.argv.includes('--storage-status')) {
    const caches=cacheList()
    console.log('DENAR_STORAGE_RESULT:'+JSON.stringify({count:caches.length,bytes:caches.reduce((sum,c)=>sum+directoryBytes(c.dir),0)}))
    return
  }
  if(process.argv.includes('--in-app')) {
    const installed=await update(false)
    if(!installed) throw Error('No successful verified Windows build available.')
    try { registerShortcuts(installed) } catch(e) { log(e.message) }
    console.log('DENAR_UPDATE_RESULT:'+JSON.stringify({dir:installed.dir,name:installed.artifact.name}))
    return
  }
  if(process.argv.includes('--background')) { await update(false); return }
  log('Denar AI Prebuilt Launcher 2.3')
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
    const identityDir=path.join(dir,'identity'); fs.mkdirSync(path.join(identityDir,'resources'),{recursive:true})
    fs.writeFileSync(path.join(identityDir,'resources','denar-build.json'),JSON.stringify({schema:1,commit:SEED.sha}))
    assert.equal(runningBuildSha(identityDir),SEED.sha)
    assert.equal(runningBuildSha(dir),null)
    if(process.versions.electron) {
      const rawFs=(await import('original-fs')).default
      const previous=process.noAsar
      const fixture=path.join(dir,'raw.asar')
      rawFs.writeFileSync(fixture,'raw archive bytes')
      try { process.noAsar=false; assert.equal(rawFs.lstatSync(fixture).isFile(),true) }
      finally { process.noAsar=previous }
    }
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
    const pending={...run,status:'in_progress',conclusion:null}
    let polls=0
    const pollRequest=async endpoint=>endpoint.includes('/runs?') ? {workflow_runs:[pending]} : (++polls===1?pending:run)
    await waitForPendingBuild(null,pollRequest,async()=>{},3)
    assert.equal(polls,2)
    await assert.rejects(waitForPendingBuild(null,async endpoint=>endpoint.includes('/runs?')?
      {workflow_runs:[pending]}:{...run,conclusion:'failure'},async()=>{},1),/did not succeed/)
    await assert.rejects(waitForPendingBuild(null,async endpoint=>endpoint.includes('/runs?')?
      {workflow_runs:[pending]}:pending,async()=>{},1),/still running/)
    await assert.rejects(waitForPendingBuild(null,async endpoint=>endpoint.includes('/runs?')?
      {workflow_runs:[pending]}:{...run,id:999},async()=>{},1),/provenance changed/)
    await waitForPendingBuild({artifact:{sha:pending.head_sha}},async endpoint=>{
      assert.ok(endpoint.includes('/runs?')); return {workflow_runs:[pending]}
    },async()=>{throw Error('Should not wait for current commit')},1)
    const releaseRun={...run,run_attempt:1}
    const release={draft:false,target_commitish:run.head_sha,tag_name:'denar-build-2-1',assets:[{
      id:123,name:'Denar-AI-Windows-x64.zip',state:'uploaded',browser_download_url:releaseURL(2,1),
      size:a.size,digest:'sha256:'+a.digest,created_at:a.created
    }]}
    assert.ok(releaseCandidate(releaseRun,release))
    const partial={...release,assets:[{...release.assets[0],size:10000},...[
      [MANIFEST_NAME,100],[PATCH_NAME,3000]
    ].map(([name,size])=>({name,size,state:'uploaded',id:124,digest:'sha256:'+a.digest,
      browser_download_url:releaseAssetURL(2,1,name)}))]}
    const candidate=releaseCandidate(releaseRun,partial)
    assert.ok(incrementalAssets(candidate))
    assert.equal(incrementalAssets({...candidate,incremental:{...candidate.incremental,
      patch:{...candidate.incremental.patch,releaseUrl:'https://example.com/patch.zip'}}}),null)
    assert.equal(incrementalAssets({...candidate,incremental:{...candidate.incremental,
      patch:{...candidate.incremental.patch,size:9000}}}),null)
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
    const cleanRoot=path.join(dir,'cleanup'); fs.mkdirSync(cleanRoot)
    const add=(id,date)=>{
      const folder=path.join(cleanRoot,String(id));fs.mkdirSync(path.join(folder,'resources'),{recursive:true})
      fs.writeFileSync(path.join(folder,'Denar AI.exe'),'exe');fs.writeFileSync(path.join(folder,'resources/app.asar'),'asar')
      writeMarker(folder,{...a,id,created:'2026-12-'+String(date).padStart(2,'0')+'T00:00:00Z'})
      return folder
    }
    const oldest=add(11,17), oldRunning=add(12,18), stale=add(13,19), previous=add(14,20), active=add(15,21), newerBuild=add(16,22)
    const unverified=path.join(cleanRoot,'user-data');fs.mkdirSync(unverified);fs.writeFileSync(path.join(unverified,'chat.db'),'saved')
    assert.equal(pruneVerifiedReleases(cleanRoot,active,[]).removed,0)
    const clean=pruneVerifiedReleases(cleanRoot,active,[active,oldRunning])
    assert.equal(clean.removed,3)
    assert.ok(clean.bytes>0)
    for(const keep of [oldRunning,active,newerBuild,unverified]) assert.ok(fs.existsSync(keep))
    for(const gone of [oldest,stale,previous]) assert.ok(!fs.existsSync(gone))
    assert.equal(pruneVerifiedReleases(cleanRoot,active,[active]).removed,1)
    assert.ok(!fs.existsSync(previous))
    assert.ok(fs.existsSync(path.join(unverified,'chat.db')))
    console.log('PASS: digest/size verification, release provenance, pending/failed build handling, newest-cache selection, incomplete-cache fallback, single-version retention, protected running/newer builds and obsolete release cleanup.')
  } finally { fs.rmSync(dir,{recursive:true,force:true}) }
} else main().catch(e=>{log('ERROR: '+e.message);process.exitCode=1})
