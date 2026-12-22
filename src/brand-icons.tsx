import type { BrandIconV1 } from '@cordisx/protocol/brand-icon/v1'
import type { CSSProperties, ReactElement } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'

export type { BrandIconV1 }

export type ModelProviderSummary = {
  readonly providerId: string
  readonly title: string
  readonly icon: BrandIconV1
}

export type ProviderIconMap = ReadonlyMap<string, ModelProviderSummary>

export type ModelProvidersFacade = {
  readonly contract?: string
  list(): readonly ModelProviderSummary[]
  subscribe(listener: () => void): () => void
}

type HostBrandIconProps = {
  readonly kind: 'runtime' | 'provider' | 'model'
  readonly id?: string
  readonly label?: string
  readonly icon?: BrandIconV1
  readonly size?: 14 | 16 | 18 | 20
  readonly className?: string
  readonly style?: CSSProperties
}

type HostBrandIconComponent = (props: HostBrandIconProps) => ReactElement

const { Icon } = cordisxUi
const HOST_BRAND_ICON_KEY = ['Brand', 'Icon'].join('')

function resolveHostBrandIcon(): HostBrandIconComponent | undefined {
  const candidate = Reflect.get(cordisxUi, HOST_BRAND_ICON_KEY)
  return typeof candidate === 'function' ? (candidate as HostBrandIconComponent) : undefined
}

const KNOWN_MODEL_BRAND_RULE =
  /^(?:(?:openai|anthropic|google|deepseek|bytedance|doubao|moonshotai|moonshot|minimax|x-ai|xai|z-ai|zai)[/:])?(?:gpt|chatgpt|codex-mini|o[134]|claude|gemini|deepseek|doubao|seed|kimi|minimax|grok|glm)(?:[-_.]|$)/u

const KNOWN_PROVIDER_IDS = new Set([
  'agent-plan',
  'agy',
  'agy-local',
  'agy-native',
  'anthropic',
  'antigravity',
  'ark',
  'ark-connector',
  'aws-bedrock',
  'azure-foundry',
  'azure-openai',
  'bedrock',
  'bigmodel',
  'cerebras',
  'claude',
  'dashscope',
  'deepseek',
  'doubao',
  'fireworks',
  'gemini',
  'google',
  'google-vertex',
  'huggingface',
  'kimi',
  'minimax',
  'moonshot',
  'moonshotai',
  'native:agy',
  'openai',
  'opencode',
  'opencode-go',
  'opencode-zen',
  'openrouter',
  'siliconflow',
  'together',
  'vertex',
  'xai',
  'x-ai',
  'zai',
  'z-ai',
  'zhipu',
])

const GOOGLE_OR_AGY_PROVIDER_IDS = new Set(['agy', 'agy-local', 'agy-native', 'google', 'native:agy'])

export function isOpenAiProvider(providerId: string) {
  return providerId.trim().toLowerCase() === 'openai'
}

export function isGoogleOrAgyProvider(providerId: string) {
  return GOOGLE_OR_AGY_PROVIDER_IDS.has(providerId.trim().toLowerCase())
}

export function isKnownProviderId(providerId: string) {
  return KNOWN_PROVIDER_IDS.has(providerId.trim().toLowerCase())
}

export function isOpenAiModel(_providerId: string, modelId: string) {
  const normalized = modelId.trim().toLowerCase()
  const rule = /^(?:openai[/:])?(?:gpt|chatgpt|codex-mini|o[134])(?:[-.\s_]|$)/u
  if (rule.test(normalized)) return true
  const slug = normalized.split(/[/:]/u).at(-1)
  return slug !== undefined && slug !== normalized && rule.test(slug)
}

export function hasVerifiedModelBrand(modelId: string) {
  const normalized = modelId.trim().toLowerCase()
  if (!normalized) return false
  if (KNOWN_MODEL_BRAND_RULE.test(normalized)) return true
  const slug = normalized.split(/[/:]/u).at(-1)
  return slug !== undefined && slug !== normalized && KNOWN_MODEL_BRAND_RULE.test(slug)
}

/**
 * OpenAI brand mark fallback for older Hosts without `cordisx/ui` `BrandIcon`.
 */
export function OpenAIBrandIcon({ className = 'cx-brand-icon' }: { className?: string }) {
  return (
    <svg className={className} viewBox='0 0 24 24' fill='currentColor' aria-hidden='true'>
      <path d='M9.20509 8.76514V6.50548C9.20509 6.31517 9.27649 6.17237 9.44293 6.07733L13.9861 3.46091C14.6046 3.10416 15.342 2.93772 16.103 2.93772C18.9573 2.93772 20.7651 5.14986 20.7651 7.50457C20.7651 7.67101 20.7651 7.86132 20.7412 8.05164L16.0316 5.29243C15.7462 5.12599 15.4607 5.12599 15.1753 5.29243L9.20509 8.76514ZM19.8136 17.566V12.1665C19.8136 11.8334 19.6708 11.5955 19.3854 11.4291L13.4152 7.95637L15.3656 6.83836C15.5321 6.74332 15.6749 6.74332 15.8413 6.83836L20.3845 9.45477C21.6928 10.216 22.5728 11.8334 22.5728 13.4032C22.5728 15.2108 21.5025 16.8759 19.8136 17.5657V17.566ZM7.80173 12.8088L5.8513 11.6671C5.68486 11.5721 5.61346 11.4293 5.61346 11.239V6.00616C5.61346 3.46114 7.56389 1.53436 10.2042 1.53436C11.2033 1.53436 12.1307 1.86746 12.9159 2.46205L8.2301 5.17374C7.94475 5.34018 7.80196 5.57801 7.80196 5.91112V12.809L7.80173 12.8088ZM12 15.2349L9.20509 13.6651V10.3352L12 8.76537L14.7947 10.3352V13.6651L12 15.2349ZM13.7958 22.4659C12.7967 22.4659 11.8693 22.1328 11.0841 21.5382L15.7699 18.8265C16.0553 18.6601 16.198 18.4223 16.198 18.0892V11.1912L18.1723 12.3329C18.3388 12.4279 18.4102 12.5707 18.4102 12.7611V17.9939C18.4102 20.5389 16.4359 22.4657 13.7958 22.4657V22.4659ZM8.15848 17.1617L3.61528 14.5453C2.30696 13.784 1.42701 12.1667 1.42701 10.5969C1.42701 8.76537 2.52115 7.12417 4.20987 6.43431V11.8575C4.20987 12.1906 4.35266 12.4284 4.63802 12.5948L10.5846 16.0437L8.63415 17.1617C8.46771 17.2567 8.32492 17.2567 8.15848 17.1617ZM7.897 21.0626C5.20919 21.0626 3.23488 19.0407 3.23488 16.5432C3.23488 16.3529 3.25875 16.1626 3.2824 15.9723L7.96817 18.684C8.25352 18.8504 8.53911 18.8504 8.82447 18.684L14.7947 15.2351V17.4948C14.7947 17.6851 14.7233 17.8279 14.5568 17.9229L10.0136 20.5394C9.39518 20.8961 8.6578 21.0626 7.89677 21.0626H7.897ZM13.7958 23.8929C16.6739 23.8929 19.0762 21.8475 19.6235 19.1358C22.2874 18.4459 24 15.9484 24 13.4034C24 11.7383 23.2865 10.121 22.002 8.95546C22.121 8.45591 22.1924 7.95637 22.1924 7.45705C22.1924 4.05573 19.4331 1.51048 16.2458 1.51048C15.6037 1.51048 14.9852 1.60553 14.3668 1.81971C13.2963 0.773101 11.8215 0.107117 10.2042 0.107117C7.32606 0.107117 4.92383 2.15259 4.37653 4.86428C1.7126 5.55414 0 8.05164 0 10.5967C0 12.2617 0.713506 13.8791 1.99795 15.0446C1.87904 15.5441 1.80764 16.0437 1.80764 16.543C1.80764 19.9443 4.56685 22.4896 7.75421 22.4896C8.39632 22.4896 9.01478 22.3945 9.63324 22.1803C10.7035 23.2269 12.1783 23.8929 13.7958 23.8929Z' />
    </svg>
  )
}

function CodexFallbackIcon({ className = 'cx-brand-icon' }: { className?: string }) {
  return (
    <svg className={className} viewBox='160 160 396 396' fill='currentColor' aria-hidden='true'>
      <path
        fillRule='evenodd'
        clipRule='evenodd'
        d='M335.138 180.542C360.055 180.543 382.615 190.639 398.949 206.963C406.406 204.969 414.243 203.906 422.329 203.906C472.182 203.906 512.596 244.32 512.596 294.172C512.596 302.258 511.531 310.096 509.537 317.553C525.862 333.887 535.959 356.446 535.959 381.364C535.959 423.131 507.591 458.272 469.072 468.573C458.771 507.091 423.631 535.458 381.864 535.458C356.947 535.458 334.386 525.362 318.052 509.038C310.596 511.032 302.758 512.097 294.673 512.097C244.82 512.097 204.406 471.682 204.406 421.829C204.406 413.743 205.469 405.905 207.464 398.448C191.139 382.114 181.043 359.555 181.043 334.638C181.043 292.871 209.41 257.73 247.929 247.429C258.23 208.91 293.371 180.543 335.138 180.542ZM289.683 302.379C285.942 295.618 277.426 293.17 270.665 296.911C263.903 300.652 261.455 309.167 265.196 315.928L289.852 360.486L265.33 402.843C261.458 409.531 263.741 418.091 270.428 421.963C277.116 425.835 285.678 423.553 289.55 416.865L316.43 370.433L316.745 369.869C319.79 364.186 319.857 357.367 316.922 351.626L316.618 351.056L289.683 302.379ZM370.927 394.745C363.2 394.745 356.935 401.01 356.935 408.738C356.935 416.466 363.2 422.731 370.927 422.731H437.612C445.34 422.731 451.605 416.465 451.605 408.738C451.605 401.01 445.34 394.745 437.612 394.745H370.927Z'
      />
    </svg>
  )
}

/**
 * Official Antigravity mark fallback (`@lobehub/icons-static-svg` 1.106.0 `antigravity.svg`, MIT)
 * for older Hosts without `cordisx/ui` `BrandIcon`.
 */
function AntigravityFallbackIcon({ className = 'cx-brand-icon' }: { className?: string }) {
  return (
    <svg className={className} viewBox='0 0 24 24' fill='currentColor' fillRule='evenodd' aria-hidden='true'>
      <path d='M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z' />
    </svg>
  )
}

/**
 * Official Google multicolor mark fallback (`@lobehub/icons-static-svg` 1.106.0 `google-color.svg`, MIT)
 * for older Hosts without `cordisx/ui` `BrandIcon`.
 */
function GoogleBrandIcon({ className = 'cx-brand-icon' }: { className?: string }) {
  return (
    <svg className={className} viewBox='0 0 24 24' fill='none' aria-hidden='true'>
      <path
        d='M23 12.245c0-.905-.075-1.565-.236-2.25h-10.54v4.083h6.186c-.124 1.014-.797 2.542-2.294 3.569l-.021.136 3.332 2.53.23.022C21.779 18.417 23 15.593 23 12.245z'
        fill='#4285F4'
      />
      <path
        d='M12.225 23c3.03 0 5.574-.978 7.433-2.665l-3.542-2.688c-.948.648-2.22 1.1-3.891 1.1a6.745 6.745 0 01-6.386-4.572l-.132.011-3.465 2.628-.045.124C4.043 20.531 7.835 23 12.225 23z'
        fill='#34A853'
      />
      <path
        d='M5.84 14.175A6.65 6.65 0 015.463 12c0-.758.138-1.491.361-2.175l-.006-.147-3.508-2.67-.115.054A10.831 10.831 0 001 12c0 1.772.436 3.447 1.197 4.938l3.642-2.763z'
        fill='#FBBC05'
      />
      <path
        d='M12.225 5.253c2.108 0 3.529.892 4.34 1.638l3.167-3.031C17.787 2.088 15.255 1 12.225 1 7.834 1 4.043 3.469 2.197 7.062l3.63 2.763a6.77 6.77 0 016.398-4.572z'
        fill='#EB4335'
      />
    </svg>
  )
}

function ClaudeFallbackIcon({ className = 'cx-brand-icon' }: { className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M8 2V14M2 8H14M3.76 3.76L12.24 12.24M12.24 3.76L3.76 12.24'
        stroke='currentColor'
        strokeWidth='1.5'
        strokeLinecap='round'
      />
    </svg>
  )
}

function AidenFallbackIcon({ className = 'cx-brand-icon' }: { className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='2.25' y='3' width='11.5' height='10' rx='3' stroke='currentColor' strokeWidth='1.35' />
      <circle cx='6' cy='8' r='1.1' fill='currentColor' />
      <circle cx='10' cy='8' r='1.1' fill='currentColor' />
    </svg>
  )
}

export function RuntimeGlyph({ runtimeId, size = 14 }: { runtimeId?: string; size?: 14 | 16 | 18 | 20 }) {
  const normalized = runtimeId?.trim().toLowerCase()
  const mappedId = normalized === 'antigravity' || normalized === 'agy-local'
    ? 'agy'
    : normalized === 'claude'
    ? 'claude-code'
    : normalized === 'aiden-local'
    ? 'aiden'
    : normalized
  if (mappedId === 'aiden') return <AidenFallbackIcon />
  const HostBrandIcon = resolveHostBrandIcon()
  if (HostBrandIcon !== undefined && mappedId) {
    return <HostBrandIcon className='cx-brand-icon' kind='runtime' id={mappedId} size={size} />
  }
  if (mappedId === 'codex' || mappedId === 'codex-ssh') return <CodexFallbackIcon />
  if (mappedId === 'agy') return <AntigravityFallbackIcon />
  if (mappedId === 'claude-code') return <ClaudeFallbackIcon />
  return <Icon name='runtime' className='cx-brand-icon' aria-hidden='true' />
}

export function ProviderGlyph(
  { providerId, icon, size = 14 }: { providerId: string; icon?: BrandIconV1; size?: 14 | 16 | 18 | 20 },
) {
  const HostBrandIcon = resolveHostBrandIcon()
  if (HostBrandIcon !== undefined) {
    return <HostBrandIcon className='cx-brand-icon' kind='provider' id={providerId} icon={icon} size={size} />
  }
  if (isOpenAiProvider(providerId)) return <OpenAIBrandIcon />
  if (isGoogleOrAgyProvider(providerId)) return <GoogleBrandIcon />
  return <Icon name='host:settings' className='cx-brand-icon' aria-hidden='true' />
}

export function ModelGlyph(
  { providerId = '', modelId, label, size = 14 }: {
    providerId?: string
    modelId: string
    label?: string
    size?: 14 | 16 | 18 | 20
  },
) {
  const HostBrandIcon = resolveHostBrandIcon()
  if (HostBrandIcon !== undefined) {
    return <HostBrandIcon className='cx-brand-icon' kind='model' id={modelId} label={label} size={size} />
  }
  if (isOpenAiModel(providerId, modelId)) return <OpenAIBrandIcon />
  return <Icon name='host:chat' className='cx-brand-icon' aria-hidden='true' />
}

export function resolveServiceDisplayLabel(
  serviceId: string,
  explicitLabel: string | undefined,
  providerIcons?: ProviderIconMap,
): string {
  const cleanExplicit = explicitLabel?.trim()
  if (cleanExplicit && cleanExplicit !== serviceId) return cleanExplicit
  const fromCatalog = providerIcons?.get(serviceId)?.title?.trim()
  if (fromCatalog) return fromCatalog
  return cleanExplicit || serviceId
}

export function TriggerCaret() {
  return (
    <svg className='cx-model-trigger-caret' viewBox='0 0 12 12' fill='none' aria-hidden='true'>
      <path
        d='M3 4.5L6 7.5L9 4.5'
        stroke='currentColor'
        strokeWidth='1.5'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function SectionChevron({ collapsed }: { readonly collapsed: boolean }) {
  return (
    <span
      className='cx-group-chevron'
      data-collapsed={collapsed ? 'true' : undefined}
      aria-hidden='true'
    >
      <svg className='cx-group-chevron-svg' viewBox='0 0 12 12' fill='none' aria-hidden='true'>
        <path
          d='M4.5 2.75L8 6L4.5 9.25'
          stroke='currentColor'
          strokeWidth='1.5'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    </span>
  )
}

export function SelectedCheck() {
  return <Icon name='host:review' className='cx-option-check' aria-hidden='true' />
}

export function PlusGlyph() {
  return <Icon name='host:new' className='cx-plus-glyph' aria-hidden='true' />
}

export function SendArrow() {
  return (
    <svg className='cx-send-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M8 12.5V3.5M8 3.5L4 7.5M8 3.5L12 7.5'
        stroke='currentColor'
        strokeWidth='1.75'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}
