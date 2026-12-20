import './trace-tab-icons.css'

type TabIconProps = {
  readonly size?: number
  readonly className?: string
}

function iconClass(extra?: string): string {
  return extra ? `cx-trace-inline-tab-icon ${extra}` : 'cx-trace-inline-tab-icon'
}

/** 2×2 grid icon for overview tabs. */
export function TabGridIcon({ size = 13, className }: TabIconProps) {
  return (
    <svg className={iconClass(className)} width={size} height={size} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='2.25' y='2.25' width='4.5' height='4.5' rx='1' stroke='currentColor' strokeWidth='1.4' />
      <rect x='9.25' y='2.25' width='4.5' height='4.5' rx='1' stroke='currentColor' strokeWidth='1.4' />
      <rect x='2.25' y='9.25' width='4.5' height='4.5' rx='1' stroke='currentColor' strokeWidth='1.4' />
      <rect x='9.25' y='9.25' width='4.5' height='4.5' rx='1' stroke='currentColor' strokeWidth='1.4' />
    </svg>
  )
}

/** Stacked layers icon for breakdown / composition / tuple tabs. */
export function TabLayersIcon({ size = 13, className }: TabIconProps) {
  return (
    <svg className={iconClass(className)} width={size} height={size} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M8 2.4L13.5 5.3L8 8.2L2.5 5.3L8 2.4Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
      <path
        d='M2.5 8.2L8 11.1L13.5 8.2M2.5 11.1L8 14L13.5 11.1'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

/** Document text icon for content tabs. */
export function TabFileTextIcon({ size = 13, className }: TabIconProps) {
  return (
    <svg className={iconClass(className)} width={size} height={size} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M4 2.25H9.6L12.75 5.4V13.25C12.75 13.66 12.41 14 12 14H4C3.59 14 3.25 13.66 3.25 13.25V3C3.25 2.59 3.59 2.25 4 2.25Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
      <path d='M5.5 7.5H10.5M5.5 10.25H9' stroke='currentColor' strokeWidth='1.35' strokeLinecap='round' />
    </svg>
  )
}

/** Curly code-braces `{}` icon for raw JSON tabs. */
export function TabCodeBracesIcon({ size = 13, className }: TabIconProps) {
  return (
    <svg className={iconClass(className)} width={size} height={size} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M6 2.75C4.9 2.75 4.25 3.4 4.25 4.5V6.4C4.25 7.2 3.75 7.75 2.9 8C3.75 8.25 4.25 8.8 4.25 9.6V11.5C4.25 12.6 4.9 13.25 6 13.25M10 2.75C11.1 2.75 11.75 3.4 11.75 4.5V6.4C11.75 7.2 12.25 7.75 13.1 8C12.25 8.25 11.75 8.8 11.75 9.6V11.5C11.75 12.6 11.1 13.25 10 13.25'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

/** Package box icon for waterfall payload tab. */
export function TabPayloadIcon({ size = 13, className }: TabIconProps) {
  return (
    <svg className={iconClass(className)} width={size} height={size} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M8 2L13 4.8V11.2L8 14L3 11.2V4.8L8 2Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
      <path d='M3 4.8L8 7.6L13 4.8M8 7.6V14' stroke='currentColor' strokeWidth='1.35' strokeLinejoin='round' />
    </svg>
  )
}

/** Clock icon for timing / duration / slowest tabs. */
export function TabClockIcon({ size = 13, className }: TabIconProps) {
  return (
    <svg className={iconClass(className)} width={size} height={size} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='8' cy='8' r='5.5' stroke='currentColor' strokeWidth='1.35' />
      <path
        d='M8 4.9V8.1L10.3 9.4'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

/** Reply / output icon for waterfall response tab. */
export function TabResponseIcon({ size = 13, className }: TabIconProps) {
  return (
    <svg className={iconClass(className)} width={size} height={size} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M6.25 4.25L2.75 7.75L6.25 11.25M3.25 7.75H9.5C11.43 7.75 13 9.32 13 11.25V12.25'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

/** Descending bar chart icon for sort-by-size / token-desc tabs. */
export function TabBarChartDescIcon({ size = 12, className }: TabIconProps) {
  return (
    <svg className={iconClass(className)} width={size} height={size} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M3 3.5V12.5M7 6V12.5M11 8.5V12.5M13.75 10.5L13.75 12.5'
        stroke='currentColor'
        strokeWidth='1.6'
        strokeLinecap='round'
      />
    </svg>
  )
}

/** Ordered list icon for sort-by-load-order tab. */
export function TabListOrderedIcon({ size = 12, className }: TabIconProps) {
  return (
    <svg className={iconClass(className)} width={size} height={size} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M6.25 4H13.25M6.25 8H13.25M6.25 12H13.25M2.75 4H3.75M2.75 8H3.75M2.75 12H3.75'
        stroke='currentColor'
        strokeWidth='1.5'
        strokeLinecap='round'
      />
    </svg>
  )
}

/** Recent clock-reverse icon for newest-first sort tab. */
export function TabRecentIcon({ size = 12, className }: TabIconProps) {
  return (
    <svg className={iconClass(className)} width={size} height={size} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M3.2 6.2A5.25 5.25 0 1 1 3 9.7M2.6 3.5V6.5H5.6'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
      <path
        d='M8 5.2V8.1L10.1 9.3'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

/** Token sparkle / coin icon for Token metric tabs. */
export function TabTokensIcon({ size = 12, className }: TabIconProps) {
  return (
    <svg className={iconClass(className)} width={size} height={size} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <ellipse cx='8' cy='4.6' rx='4.75' ry='2.1' stroke='currentColor' strokeWidth='1.3' />
      <path
        d='M3.25 4.6V8C3.25 9.16 5.38 10.1 8 10.1C10.62 10.1 12.75 9.16 12.75 8V4.6M3.25 8V11.4C3.25 12.56 5.38 13.5 8 13.5C10.62 13.5 12.75 12.56 12.75 11.4V8'
        stroke='currentColor'
        strokeWidth='1.3'
        strokeLinecap='round'
      />
    </svg>
  )
}

/** Wrench icon for tool metric tabs. */
export function TabWrenchIcon({ size = 12, className }: TabIconProps) {
  return (
    <svg className={iconClass(className)} width={size} height={size} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M10.4 3.2A3 3 0 0 0 6.8 6.8L3.1 10.5A1.2 1.2 0 0 0 4.8 12.2L8.5 8.5A3 3 0 0 0 12.1 4.9L10.3 6.7L9.3 5.7L11.1 3.9A3 3 0 0 0 10.4 3.2Z'
        stroke='currentColor'
        strokeWidth='1.3'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

/** Hash `#` icon for count sort tab. */
export function TabHashIcon({ size = 12, className }: TabIconProps) {
  return (
    <svg className={iconClass(className)} width={size} height={size} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M3.25 6H12.75M3.25 10H12.75M6.4 2.75L5.1 13.25M10.9 2.75L9.6 13.25'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
      />
    </svg>
  )
}

/** Average gauge/timer icon for average duration tab. */
export function TabAvgTimerIcon({ size = 12, className }: TabIconProps) {
  return (
    <svg className={iconClass(className)} width={size} height={size} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.75 11.25A5.5 5.5 0 1 1 13.25 11.25M8 9.25L10.8 6.45'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
      />
      <circle cx='8' cy='9.25' r='1' fill='currentColor' />
    </svg>
  )
}

/** Storage/bytes cylinder icon for bytes / heaviest tabs. */
export function TabBytesIcon({ size = 12, className }: TabIconProps) {
  return (
    <svg className={iconClass(className)} width={size} height={size} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M3 4.5H13V11.5C13 12.1 12.55 12.5 12 12.5H4C3.45 12.5 3 12.1 3 11.5V4.5Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
      <path
        d='M5.25 4.5L6.5 2.75H9.5L10.75 4.5M6 8.5H10'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
      />
    </svg>
  )
}

/** Warning triangle icon for error hotspot tab. */
export function TabAlertIcon({ size = 12, className }: TabIconProps) {
  return (
    <svg className={iconClass(className)} width={size} height={size} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M8 2.4L13.6 12.6C13.85 13.05 13.52 13.6 13 13.6H3C2.48 13.6 2.15 13.05 2.4 12.6L8 2.4Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
      <path d='M8 6.4V9.3' stroke='currentColor' strokeWidth='1.45' strokeLinecap='round' />
      <circle cx='8' cy='11.45' r='0.75' fill='currentColor' />
    </svg>
  )
}
