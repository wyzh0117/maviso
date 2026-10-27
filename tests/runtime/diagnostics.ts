// Test-only bounded evidence. Never copy a complete crash report or child environment.
export function compactSandboxDenials(text: string): string {
  const unique = new Set<string>();
  for (const line of text.split('\n')) {
    const at = line.indexOf('deny(');
    if (at >= 0) unique.add(line.slice(at, at + 1200));
    if (unique.size >= 150) break;
  }
  return [...unique].join('\n') + '\n';
}
export function safeCrashFields(data: Record<string, any>): Record<string, unknown> {
  return {
    process: data.procName, pid: data.pid,
    exception: data.exception, termination: data.termination,
    applicationSpecificInformation: JSON.stringify(data.asi ?? {}).slice(0, 8000),
    frames: data.threads?.[data.faultingThread]?.frames?.slice(0, 20).map((frame: Record<string, unknown>) => ({symbol: frame.symbol, imageIndex: frame.imageIndex})),
  };
}

// Exact names denied in macOS run 40482725307; test-only variants, never production grants.
export const candidateServices=[
 'com.apple.system.opendirectoryd.libinfo',
 'com.apple.system.notification_center',
 'com.apple.logd',
 'com.apple.SystemConfiguration.configd',
 'com.apple.distributed_notifications@Uv3',
] as const;
