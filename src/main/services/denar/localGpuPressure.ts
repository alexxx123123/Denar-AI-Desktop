import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

// Sample Windows' 3D GPU counters, excluding the managed AI process trees.
export async function windowsGpuBusy(roots: readonly number[]): Promise<boolean> {
  if (process.platform !== 'win32') return false
  const ids = roots.filter((pid) => Number.isSafeInteger(pid) && pid > 0)
  const script = `
    $ErrorActionPreference = 'Stop'
    $excluded = @(${[process.pid, ...ids].join(',')})
    $processes = @(Get-CimInstance Win32_Process -OperationTimeoutSec 3)
    do {
      $before = $excluded.Count
      foreach ($p in $processes) {
        if ($excluded -contains $p.ParentProcessId -and $excluded -notcontains $p.ProcessId) {
          $excluded += $p.ProcessId
        }
      }
    } while ($excluded.Count -gt $before)
    $busy = $false
    $engines = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -OperationTimeoutSec 3
    foreach ($engine in $engines) {
      if ($engine.Name -match '^pid_(\\d+)_.*engtype_3D$' -and $excluded -notcontains [int]$Matches[1] -and $engine.UtilizationPercentage -ge 35) {
        $busy = $true
        break
      }
    }
    if ($busy) { 'BUSY' } else { 'IDLE' }
  `
  try {
    const executable = path.win32.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe'
    )
    const { stdout } = await run(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      timeout: 6000,
      maxBuffer: 8192
    })
    return stdout.trim() === 'BUSY'
  } catch {
    // Hardware counters are not available on every Windows driver.
    return false
  }
}
