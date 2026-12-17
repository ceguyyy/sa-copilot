import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { DocType } from '../../shared/schemas.ts'
import { generate, generateSowOutline, generateSowSections, type SowOutline } from './ai'

export interface GenerateParams {
  docType: DocType
  documentId?: string
  skillId?: string
  instruction?: string
  diagramKind?: string
  templateId?: string
  attachmentIds?: string[]
  maxTokens?: number
  sectionIndexes?: number[]
  outline?: SowOutline
}

/** Runs AI generation with progress + refreshes every cache the new version touches. */
export function useGenerate(projectId: string) {
  const qc = useQueryClient()
  const [running, setRunning] = useState<DocType | null>(null)
  const [chars, setChars] = useState(0)
  const [error, setError] = useState<unknown>(null)
  /** What the AI is doing right now, e.g. "Searching cekat docs: broadcast". */
  const [activity, setActivity] = useState('')

  async function run(params: GenerateParams) {
    setRunning(params.docType)
    setChars(0)
    setError(null)
    setActivity('')
    try {
      const done = params.sectionIndexes
        ? await generateSowSections(
            { projectId, ...params, sectionIndexes: params.sectionIndexes, outline: params.outline },
            { onProgress: setChars, onTool: setActivity, onStatus: setActivity },
          )
        : await generate({ projectId, ...params }, setChars, setActivity)
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['documents', projectId] }),
        qc.invalidateQueries({ queryKey: ['versions', done.documentId] }),
        qc.invalidateQueries({ queryKey: ['files', projectId] }),
      ])
      return done
    } catch (e) {
      setError(e)
      return null
    } finally {
      setRunning(null)
      setActivity('')
    }
  }

  async function outlineSow(params: Omit<GenerateParams, 'sectionIndexes' | 'outline'> & { docType: 'sow_cekat' | 'sow_cif' }) {
    setRunning(params.docType)
    setChars(0)
    setError(null)
    setActivity('Menyiapkan kerangka SOW…')
    try {
      return await generateSowOutline({ projectId, ...params }, setChars, setActivity)
    } catch (e) {
      setError(e)
      return null
    } finally {
      setRunning(null)
      setActivity('')
    }
  }

  return { run, outlineSow, running, chars, error, activity }
}
