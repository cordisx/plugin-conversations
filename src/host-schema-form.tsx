import type { SchemaFormSnapshotV1 } from '@cordisx/protocol/schema-form/v1'
import type { ComponentType, ReactElement, ReactNode } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'
import type { ButtonProps, EmptyStateProps, SelectProps, StatusBadgeProps } from 'cordisx/ui'

export type { SchemaFormSnapshotV1 }

export type SchemaFormFieldIcon =
  | 'host:settings'
  | 'host:palette'
  | 'host:info'
  | 'host:key'
  | 'host:tags'
  | 'host:files'
  | 'host:folder'
  | 'host:clock'
  | 'host:calendar'
  | 'host:save'
  | 'host:reset'

export interface SchemaFormFieldOptionV1 {
  readonly value: string | number | boolean
  readonly label: string
  readonly description?: string
  readonly disabled?: boolean
}

export interface SchemaFormFieldGroupV1 {
  readonly id: string
  readonly title?: string
  readonly description?: string
  readonly icon?: SchemaFormFieldIcon
}

export interface SchemaFormCustomControlContextV1 {
  readonly value: unknown
  readonly disabled: boolean
  readonly onChange: (next: unknown) => void
}

export interface SchemaFormFieldV1 {
  readonly key: string
  readonly type: 'boolean' | 'string' | 'number' | 'integer' | 'enum' | 'select' | 'radio' | 'custom'
  readonly label: string
  readonly description?: string
  readonly placeholder?: string
  readonly required?: boolean
  readonly disabled?: boolean
  readonly readOnly?: boolean
  readonly copyable?: boolean
  readonly secret?: boolean
  readonly role?: string
  readonly defaultValue?: unknown
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly options?: readonly SchemaFormFieldOptionV1[]
  readonly icon?: SchemaFormFieldIcon
  readonly group?: SchemaFormFieldGroupV1
}

export interface DeclarativeSchemaFormOptionsV1 {
  readonly identity: string
  readonly fields: readonly SchemaFormFieldV1[]
  readonly value: Readonly<Record<string, unknown>>
  readonly baseline?: Readonly<Record<string, unknown>>
  readonly disabled?: boolean
  readonly locale?: string
  readonly onChange: (snapshot: SchemaFormSnapshotV1) => void
  readonly onValidationChange?: (snapshot: SchemaFormSnapshotV1) => void
  readonly onSubmit?: (snapshot: SchemaFormSnapshotV1) => void | Promise<void>
  readonly onReset?: () => void
  readonly saving?: boolean
  readonly hideFooter?: boolean
  readonly submitLabel?: string
  readonly resetLabel?: string
  readonly statusMessage?: string
  readonly dirty?: boolean
  readonly renderGroupHeaderActions?: Readonly<Record<string, ReactNode>>
  readonly fieldErrors?: Readonly<Record<string, string>>
  readonly renderFieldControls?: Readonly<
    Record<string, (context: SchemaFormCustomControlContextV1) => ReactNode>
  >
}

export type DeclarativeSchemaFormComponent = ((props: DeclarativeSchemaFormOptionsV1) => ReactElement) & {
  readonly supportsDeclarativeFields?: boolean
}

const SCHEMA_FORM_KEY = 'SchemaForm'

/**
 * Resolve Host `cordisx/ui` `SchemaForm` when it advertises the declarative `fields` contract.
 * Returns `undefined` on older Hosts that only support Schemastery `schema` objects so callers
 * can degrade cleanly without throwing.
 */
export function resolveDeclarativeSchemaForm(
  uiModule: Record<string, unknown> = cordisxUi,
): DeclarativeSchemaFormComponent | undefined {
  const candidate = Reflect.get(uiModule, SCHEMA_FORM_KEY)
  if (
    typeof candidate === 'function'
    && (candidate as DeclarativeSchemaFormComponent).supportsDeclarativeFields === true
  ) {
    return candidate as DeclarativeSchemaFormComponent
  }
  return undefined
}

export interface SettingsHostUiPrimitives {
  readonly Button?: ComponentType<ButtonProps>
  readonly Select?: ComponentType<SelectProps>
  readonly StatusBadge?: ComponentType<StatusBadgeProps>
  readonly EmptyState?: ComponentType<EmptyStateProps>
}

export function resolveSettingsHostUiComponent<P>(
  override: ComponentType<P> | undefined,
  key: 'Button' | 'Select' | 'StatusBadge' | 'EmptyState',
  uiModule: Record<string, unknown> = cordisxUi,
): ComponentType<P> | undefined {
  if (typeof override === 'function') return override
  const candidate = Reflect.get(uiModule, key)
  if (typeof candidate === 'function' && candidate.name !== 'UnavailableHostComponent') {
    return candidate as ComponentType<P>
  }
  return undefined
}
