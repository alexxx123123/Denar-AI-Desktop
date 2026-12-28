import type { Key } from 'react'

import '@cherrystudio/ui/components/composites/markdown/styles'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge, Button, ColFlex, Flex, Markdown, RequiredMark, Switch, Tooltip } from '@cherrystudio/ui'
import { resolveMcpSourceToolSettings } from '@shared/ai/tools/mcpSourcePolicy'
import type { McpBulkToolChange } from '@shared/data/api/schemas/mcpServers'
import type { McpServer } from '@shared/data/types/mcpServer'
import type { McpTool } from '@shared/types/mcp'
import { mcpToolTitle } from '@shared/utils/mcp'

import McpPermissionTable from './McpPermissionTable'

interface McpToolsSectionProps {
  tools: McpTool[]
  server: McpServer
  searchText: string
  onChange: (tool: McpTool, field: 'enabled' | 'autoApprove', value: boolean | null) => void
  onBulkChange?: (change: McpBulkToolChange) => void
  busy?: boolean
}

const MAX_NESTING_DEPTH = 5

interface SchemaProperty {
  type?: string
  description?: string
  enum?: Array<string | number | boolean | null>
  properties?: Record<string, SchemaProperty>
  required?: string[]
  items?: SchemaProperty
}

type SchemaProperties = Record<string, SchemaProperty>

const getToolSchemaProperties = (tool: McpTool): SchemaProperties | undefined =>
  tool.inputSchema?.properties as SchemaProperties | undefined

const McpToolsSection = ({ tools, server, searchText, onChange, onBulkChange, busy }: McpToolsSectionProps) => {
  const { t } = useTranslation()
  const [expandedRowKeys, setExpandedRowKeys] = useState<Key[]>([])

  const getTypeBadgeClass = (type: string | undefined) => {
    switch (type) {
      case 'string':
        return 'border-primary/30 bg-primary/10 text-primary'
      case 'number':
        return 'border-success-border bg-success-subtle text-success-subtle-foreground'
      case 'boolean':
        return 'border-purple-500/30 bg-purple-500/10 text-purple-600 dark:text-purple-400'
      case 'object':
        return 'border-warning-border bg-warning-subtle text-warning-subtle-foreground'
      case 'array':
        return 'border-cyan-500/30 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400'
      default:
        return 'border-border bg-background-subtle text-foreground'
    }
  }

  // Render a single schema property and its nested children as a tree node.
  const renderProperty = (key: string, property: SchemaProperty, required: boolean, depth: number = 0) => {
    const { type, description, items } = property
    const itemsType = items?.type
    const itemType = type === 'array' && itemsType ? `${itemsType}[]` : type

    return (
      <div key={key} data-schema-property={key} className="min-w-0 border-border border-b py-2 last:border-b-0">
        <Flex className="min-w-0 items-start gap-2">
          <Flex className="w-40 shrink-0 items-center gap-1">
            <span className="wrap-anywhere min-w-0 font-semibold">{key}</span>
            {required && (
              <Tooltip content={t('common.required_field')}>
                <RequiredMark />
              </Tooltip>
            )}
          </Flex>
          {itemType && <Badge className={`shrink-0 ${getTypeBadgeClass(type)}`}>{itemType}</Badge>}
          {description && (
            <span className="wrap-break-word min-w-0 flex-1 text-muted-foreground text-sm leading-5">
              {description}
            </span>
          )}
        </Flex>
        {property.enum && (
          <div className="mt-1 ml-42 flex flex-wrap items-center gap-1.5">
            <span className="text-muted-foreground text-sm">
              {t('settings.mcp.tools.inputSchema.enum.allowedValues')}
            </span>
            {property.enum.map((enumValue, index) => (
              <Badge key={index} variant="outline">
                {String(enumValue)}
              </Badge>
            ))}
          </div>
        )}
        {depth < MAX_NESTING_DEPTH &&
          type === 'object' &&
          property.properties &&
          renderSchemaProperties(property.properties, property.required, depth + 1)}
        {depth < MAX_NESTING_DEPTH && type === 'array' && itemsType === 'object' && items?.properties && (
          <div className="mt-2">
            <span className="text-muted-foreground text-sm italic">items:</span>
            {renderSchemaProperties(items.properties, items.required, depth + 1)}
          </div>
        )}
      </div>
    )
  }

  const renderSchemaProperties = (
    properties: SchemaProperties,
    required: readonly string[] = [],
    depth: number = 0
  ) => {
    return (
      <div
        className={
          depth === 0
            ? 'mt-1 min-w-0 select-text overflow-hidden rounded-md border border-border bg-background px-3'
            : 'mt-2 ml-3 min-w-0 select-text border-border border-l pl-3'
        }>
        {Object.entries(properties).map(([key, property]) =>
          renderProperty(key, property, required.includes(key), depth)
        )}
      </div>
    )
  }

  const renderToolProperties = (tool: McpTool) => {
    const properties = getToolSchemaProperties(tool)
    const hasInputSchema = Boolean(properties && Object.keys(properties).length > 0)
    if (!tool.description && !hasInputSchema) return null

    return (
      <ColFlex className="gap-4">
        {tool.description && (
          <div>
            <h4 className="mb-2 font-bold text-foreground text-sm">{t('common.description')}</h4>
            <Markdown
              id={`mcp-tool-description-${tool.id}`}
              footnoteLabel={t('common.footnotes')}
              className="font-normal text-muted-foreground text-sm">
              {tool.description}
            </Markdown>
          </div>
        )}
        {hasInputSchema && properties && (
          <div>
            <h4 className="mb-2 font-bold text-foreground text-sm">{t('settings.mcp.tools.inputSchema.label')}</h4>
            {renderSchemaProperties(properties, tool.inputSchema.required)}
          </div>
        )}
      </ColFlex>
    )
  }

  const filteredTools = useMemo(() => {
    const query = searchText.trim().toLowerCase()

    if (!query) {
      return tools
    }

    return tools.filter((tool) =>
      [tool.name, mcpToolTitle(tool), tool.id, tool.description].some((value) => value?.toLowerCase().includes(query))
    )
  }, [searchText, tools])

  const choices = tools.map((tool) => resolveMcpSourceToolSettings(server, tool))
  const enabledCount = choices.filter((choice) => choice.enabled).length
  const approvedCount = choices.filter((choice) => choice.autoApprove).length
  const future = resolveMcpSourceToolSettings(server, { name: '@denar/future-tool' })
  const allEnabled = tools.length > 0 && enabledCount === tools.length && future.enabled
  const allApproved = tools.length > 0 && approvedCount === tools.length && future.autoApprove
  return (
    <ColFlex className="gap-3">
      {onBulkChange && (
        <ColFlex className="gap-2 rounded-md border border-border p-3">
          <Flex className="flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2">
              <Switch
                checked={allEnabled}
                disabled={busy || !tools.length}
                onCheckedChange={(value) =>
                  onBulkChange({ kind: 'tool-bulk', server: server.name, field: 'enabled', value })
                }
              />
              {t('denar.mcp.bulk.enable_all')} ({enabledCount}/{tools.length})
            </label>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !tools.length}
              onClick={() => onBulkChange({ kind: 'tool-bulk', server: server.name, field: 'enabled', value: false })}>
              {t('denar.mcp.bulk.disable_all')}
            </Button>
          </Flex>
          <Flex className="flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2">
              <Switch
                checked={allApproved}
                disabled={busy || !tools.length}
                onCheckedChange={(checked) =>
                  onBulkChange({
                    kind: 'tool-bulk',
                    server: server.name,
                    field: 'autoApprove',
                    value: checked ? 'all' : 'manual'
                  })
                }
              />
              {t('denar.mcp.bulk.approve_all')} ({approvedCount}/{tools.length})
            </label>
            <Flex className="flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !tools.length}
                onClick={() =>
                  onBulkChange({ kind: 'tool-bulk', server: server.name, field: 'autoApprove', value: 'manual' })
                }>
                {t('denar.mcp.bulk.manual')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !tools.length}
                onClick={() =>
                  onBulkChange({ kind: 'tool-bulk', server: server.name, field: 'autoApprove', value: 'read-only' })
                }>
                {t('denar.mcp.bulk.read_only')}
              </Button>
            </Flex>
          </Flex>
          <span className="text-muted-foreground text-xs">{t('denar.mcp.bulk.help')}</span>
        </ColFlex>
      )}
      <McpPermissionTable
        disabled={busy}
        data={filteredTools}
        nameLabel={t('settings.mcp.tools.availableTools')}
        enableLabel={t('settings.mcp.tools.enable')}
        getSettings={(tool) => resolveMcpSourceToolSettings(server, tool)}
        onChange={onChange}
        onReset={(tool, field) => onChange(tool, field, null)}
        emptyText={searchText ? t('common.no_results') : t('settings.mcp.tools.noToolsAvailable')}
        expandedRowKeys={expandedRowKeys}
        onExpandedRowChange={setExpandedRowKeys}
        renderExpandedRow={(tool) => renderToolProperties(tool)}
        getCanExpand={(tool) => {
          const properties = getToolSchemaProperties(tool)
          return Boolean(tool.description) || Boolean(properties && Object.keys(properties).length)
        }}
      />
    </ColFlex>
  )
}

export default McpToolsSection
