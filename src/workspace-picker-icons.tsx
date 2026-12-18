export function SearchGlyph() {
  return (
    <svg className='cx-workspace-search-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='7.25' cy='7.25' r='4.75' stroke='currentColor' strokeWidth='1.45' />
      <path d='M10.75 10.75L14 14' stroke='currentColor' strokeWidth='1.45' strokeLinecap='round' />
    </svg>
  )
}

export function ClearGlyph({ className = 'cx-workspace-clear-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 12 12' fill='none' aria-hidden='true'>
      <path d='M3 3L9 9M9 3L3 9' stroke='currentColor' strokeWidth='1.45' strokeLinecap='round' />
    </svg>
  )
}

export function NoWorkspaceIcon({ className = 'cx-workspace-option-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.25 4.75V11.75C2.25 12.3 2.7 12.75 3.25 12.75H11.25M4.5 3.25H6.15L7.45 4.75H12.75C13.3 4.75 13.75 5.2 13.75 5.75V10.5M2.25 2.25L13.75 13.75'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function CloudWorkspaceIcon({ className = 'cx-workspace-option-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M4.75 12.25H11.5C12.88 12.25 14 11.16 14 9.82C14 8.56 13.02 7.53 11.78 7.41C11.46 5.47 9.78 4 7.75 4C5.7 4 4.02 5.5 3.72 7.47C2.74 7.72 2 8.61 2 9.68C2 11.1 3.23 12.25 4.75 12.25Z'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function SshWorkspaceIcon({ className = 'cx-workspace-option-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='2' y='2.75' width='12' height='10.5' rx='2' stroke='currentColor' strokeWidth='1.4' />
      <path
        d='M5 6.25L7.25 8L5 9.75M8.5 9.75H11'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function LocalFolderIcon({ className = 'cx-workspace-option-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.25 4.25C2.25 3.7 2.7 3.25 3.25 3.25H6.15L7.45 4.75H12.75C13.3 4.75 13.75 5.2 13.75 5.75V11.75C13.75 12.3 13.3 12.75 12.75 12.75H3.25C2.7 12.75 2.25 12.3 2.25 11.75V4.25Z'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function MeshNodeWorkspaceIcon({ className = 'cx-workspace-option-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='2.25' y='2.5' width='11.5' height='4.5' rx='1.4' stroke='currentColor' strokeWidth='1.35' />
      <rect x='2.25' y='9' width='11.5' height='4.5' rx='1.4' stroke='currentColor' strokeWidth='1.35' />
      <circle cx='4.75' cy='4.75' r='0.8' fill='currentColor' />
      <circle cx='4.75' cy='11.25' r='0.8' fill='currentColor' />
    </svg>
  )
}

export function UsePathIcon({ className = 'cx-workspace-option-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.25 4.25C2.25 3.7 2.7 3.25 3.25 3.25H6.15L7.45 4.75H12.75C13.3 4.75 13.75 5.2 13.75 5.75V11.75C13.75 12.3 13.3 12.75 12.75 12.75H3.25C2.7 12.75 2.25 12.3 2.25 11.75V4.25Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
      <path d='M8 6.75V10.75M6 8.75H10' stroke='currentColor' strokeWidth='1.35' strokeLinecap='round' />
    </svg>
  )
}

export function VariantLocationsGlyph() {
  return (
    <svg className='cx-workspace-action-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='4.5' cy='4' r='1.75' stroke='currentColor' strokeWidth='1.35' />
      <circle cx='4.5' cy='12' r='1.75' stroke='currentColor' strokeWidth='1.35' />
      <circle cx='11.5' cy='6.5' r='1.75' stroke='currentColor' strokeWidth='1.35' />
      <path
        d='M4.5 5.75V10.25M11.5 8.25C11.5 10.25 8.5 10.25 6.25 11.5'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
      />
    </svg>
  )
}

export function SwitchLocalGlyph() {
  return (
    <svg className='cx-workspace-action-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M8 2.5V10.25M5.25 7.5L8 10.25L10.75 7.5M2.75 11.75V12.5C2.75 13.05 3.2 13.5 3.75 13.5H12.25C12.8 13.5 13.25 13.05 13.25 12.5V11.75'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}
