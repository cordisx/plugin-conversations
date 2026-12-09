import type { Copy } from './locales.js'

type Props = {
  readonly t: Copy
  readonly kind: 'group' | 'project-root' | 'list'
  readonly sectionId: string
  readonly loading: boolean
  readonly onClick: () => void
}

export function SidebarExpandMoreRow({ t, kind, sectionId, loading, onClick }: Props) {
  return (
    <button
      type='button'
      className='cx-group-expand-more'
      data-expand-more={kind}
      data-expand-section={sectionId}
      data-loading={loading ? 'true' : undefined}
      disabled={loading}
      aria-busy={loading || undefined}
      onClick={onClick}
    >
      <span className='cx-group-expand-more-icon' aria-hidden='true'>
        <svg className='cx-group-expand-more-svg' viewBox='0 0 12 12' fill='none'>
          <path
            d='M2.5 4.25L6 7.75L9.5 4.25'
            stroke='currentColor'
            strokeWidth='1.5'
            strokeLinecap='round'
            strokeLinejoin='round'
          />
        </svg>
      </span>
      <span className='cx-group-expand-more-label'>
        {loading ? t('list.loading.more') : t('group.expand.more')}
      </span>
    </button>
  )
}
