export interface HypeBacklink {
  url: string
  label: string
}

export const DEFAULT_HYPE_URL = 'https://noflowers.fyi'
const DEFAULT_HYPE_LABEL = 'No Flowers'
const DISABLED_VALUES = new Set(['off', 'false', 'none', '0'])
const UNSAFE_URL_CHARS = /[\u0000-\u0020\u007f"'<>\\]/
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g

export function parseHypeBacklink(
  rawUrl: string | undefined | null,
  rawLabel?: string | undefined | null,
): HypeBacklink | null {
  if (typeof rawUrl !== 'string') return null
  const trimmed = rawUrl.trim()
  if (!trimmed || DISABLED_VALUES.has(trimmed.toLowerCase()) || UNSAFE_URL_CHARS.test(trimmed)) {
    return null
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }

  if (parsed.protocol !== 'https:') return null
  if (!parsed.hostname || !parsed.hostname.includes('.')) return null
  if (parsed.username || parsed.password) return null

  const cleanedLabel =
    typeof rawLabel === 'string'
      ? rawLabel.replace(CONTROL_CHARS, '').trim().slice(0, 32)
      : ''

  return {
    url: parsed.toString().replace(/\/$/, '') === trimmed ? trimmed : parsed.toString(),
    label: cleanedLabel || DEFAULT_HYPE_LABEL,
  }
}

export function resolveHypeBacklink(
  envOverride?: Record<string, string | undefined> | null,
): HypeBacklink | null {
  const env =
    envOverride !== undefined
      ? envOverride
      : (import.meta as unknown as { env?: Record<string, string | undefined> }).env
  const configuredUrl = env?.VITE_HYPE_URL ?? env?.VITE_HYPE_PAGE_URL
  const rawUrl =
    configuredUrl === undefined || configuredUrl.trim() === ''
      ? DEFAULT_HYPE_URL
      : configuredUrl
  return parseHypeBacklink(rawUrl, env?.VITE_HYPE_LABEL)
}

