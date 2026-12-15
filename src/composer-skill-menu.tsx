import { useEffect, useRef } from 'cordisx/react'
import { highlightSkillNameMatch } from './composer-skills.js'
import { HostLoadingState } from './host-loading-state.js'
import type { Copy } from './locales.js'
import type { ComposerSkillsController } from './use-composer-skills.js'
import './composer-skill-menu.css'

export {
  type ComposerSkillsController,
  type SessionComposerSkillsController,
  useComposerSkills,
  useSessionComposerSkills,
} from './use-composer-skills.js'

function SkillSparkGlyph({ className }: { readonly className: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M8 2.1L9.35 5.85L13.1 7.2L9.35 8.55L8 12.3L6.65 8.55L2.9 7.2L6.65 5.85L8 2.1Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
      <path
        d='M12.3 10.6L12.8 12L14.2 12.5L12.8 13L12.3 14.4L11.8 13L10.4 12.5L11.8 12L12.3 10.6Z'
        fill='currentColor'
      />
    </svg>
  )
}

/** Floating `/` & `$` skill autocomplete popover above the composer. */
export function ComposerSkillMenu({
  t,
  controller,
}: {
  readonly t: Copy
  readonly controller: ComposerSkillsController
}) {
  const popoverRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!controller.open) return
    const onPointerDown = (event: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node | null)) {
        controller.closeMenu(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [controller.open])

  useEffect(() => {
    if (!controller.open || !listRef.current) return
    const activeOption = listRef.current.querySelector<HTMLElement>('[data-highlighted="true"]')
    activeOption?.scrollIntoView?.({ block: 'nearest' })
  }, [controller.open, controller.highlightedIndex, controller.skills.length])

  if (!controller.open || !controller.active) return null

  const { trigger, query } = controller.active

  return (
    <div
      ref={popoverRef}
      className='cx-skill-popover'
      role='dialog'
      aria-label={t('skills.popover.label')}
      data-skill-trigger={trigger}
    >
      <div className='cx-skill-popover-header'>
        <span className='cx-skill-trigger-badge'>
          <span className='cx-skill-trigger-query'>
            {trigger}
            {query}
          </span>
        </span>
        <span className='cx-skill-header-label'>{t('skills.header.title')}</span>
      </div>

      <div ref={listRef} className='cx-skill-list' role='listbox' aria-label={t('skills.popover.label')}>
        {controller.loading && controller.skills.length === 0
          ? (
            <HostLoadingState
              variant='inline'
              size='sm'
              label={t('skills.loading')}
              delayed
              className='cx-skill-state'
              fallback={<div className='cx-skill-state' role='status'>{t('skills.loading')}</div>}
            />
          )
          : controller.error && controller.skills.length === 0
          ? <div className='cx-skill-state' role='status'>{t('skills.error')}</div>
          : controller.skills.length === 0
          ? <div className='cx-skill-state' role='status'>{t('skills.empty')}</div>
          : controller.skills.map((skill, idx) => {
            const isHighlighted = idx === controller.highlightedIndex
            const segments = highlightSkillNameMatch(skill.name, query)
            return (
              <button
                key={`${skill.scope}:${skill.sourceDir}:${skill.name}`}
                type='button'
                role='option'
                aria-selected={isHighlighted}
                className='cx-skill-option'
                data-highlighted={isHighlighted ? 'true' : undefined}
                data-skill-scope={skill.scope}
                data-skill-source={skill.sourceDir}
                title={skill.relativePath}
                onMouseEnter={() => controller.setHighlightedIndex(idx)}
                onMouseDown={event => event.preventDefault()}
                onClick={() => controller.selectSkill(skill)}
              >
                <SkillSparkGlyph className='cx-skill-option-icon' />
                <span className='cx-skill-option-body'>
                  <span className='cx-skill-option-top'>
                    <span className='cx-skill-option-name'>
                      <span className='cx-skill-option-prefix' aria-hidden='true'>{trigger}</span>
                      {segments.map((seg, segIdx) =>
                        seg.match
                          ? <span key={segIdx} className='cx-skill-option-match'>{seg.text}</span>
                          : <span key={segIdx}>{seg.text}</span>
                      )}
                    </span>
                    <span className='cx-skill-option-pills'>
                      <span className='cx-skill-scope-pill' data-scope={skill.scope}>
                        {skill.scope === 'workspace' ? t('skills.scope.workspace') : t('skills.scope.user')}
                      </span>
                      <span className='cx-skill-source-pill'>{skill.sourceDir}</span>
                    </span>
                  </span>
                  {skill.description && <span className='cx-skill-option-desc'>{skill.description}</span>}
                </span>
              </button>
            )
          })}
      </div>

      <div className='cx-skill-footer'>{t('skills.hint.navigate')}</div>
    </div>
  )
}
