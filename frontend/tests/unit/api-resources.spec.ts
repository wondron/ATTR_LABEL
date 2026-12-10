import { afterEach, describe, expect, it, vi } from 'vitest'
import { getConfig, getHealth } from '@/api/config'
import { getAnnotation, saveAnnotation } from '@/api/annotation'
import { listDataDirectories, selectDataDirectory } from '@/api/directories'
import { exportAnnotatedData } from '@/api/exportArchive'
import { deleteImage, imageEventsPath, imagePreviewPath, listImages } from '@/api/images'
import { createShootingPlan, getShootingPlanConfig } from '@/api/shootingPlan'
import { getStatistics, postStatistics } from '@/api/statistics'
import { resetGenerationHooks, setGenerationHooks } from '@/api/http'
import type { AnnotationValues } from '@/api/types'

afterEach(() => {
  resetGenerationHooks()
  vi.unstubAllGlobals()
})

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const emptyAnnotations: AnnotationValues = {
  food_name: '无',
  recipe_name: '无',
  recipe_ingredients: null,
  food_count: null,
  quality: null,
  main_food_quality: null,
  water_quality: null,
  device_model: null,
  container_type: ['无'],
  accessory_type: ['无'],
  rack_level: ['无'],
  food_size: null,
  data_type: '无',
}

describe('resource modules', () => {
  it('call the documented paths, generation query and headers', async () => {
    setGenerationHooks({ getDirectoryGeneration: () => 2 })
    const calls: Array<{ url: string; method: string; headers: Headers }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (url, init) => {
        calls.push({
          url: String(url),
          method: init?.method || 'GET',
          headers: new Headers(init?.headers),
        })
        if (String(url).includes('/export')) {
          return new Response(new Blob(['zip']), { status: 200 })
        }
        return jsonResponse({ ok: true })
      }),
    )

    await getConfig()
    await getHealth()
    await listImages()
    await deleteImage('a.jpg')
    await getAnnotation('a.jpg')
    await saveAnnotation('a.jpg', { annotations: emptyAnnotations, revision: '__missing__' })
    await getStatistics()
    await postStatistics(['a.jpg'])
    await listDataDirectories('/data')
    await selectDataDirectory({ path: '/data', directory_generation: 2 })
    await exportAnnotatedData()
    await getShootingPlanConfig()
    await createShootingPlan({
      foods: ['包子'],
      containers: ['无'],
      accessories: ['无'],
      rack_level_min: 0,
      rack_level_max: 0,
      portion_count: 1,
      photos_per_case: 1,
      target_per_food: null,
    })

    const by = (suffix: string) => calls.find((call) => call.url.includes(suffix))
    expect(by('/api/v1/config')?.url).toContain('/api/v1/config')
    expect(by('/api/v1/health')?.url).toContain('/api/v1/health')
    expect(by('/api/v1/images')?.url).toContain('directory_generation=2')
    expect(by('/api/v1/image?')?.method).toBe('DELETE')
    expect(by('/api/v1/image?')?.headers.get('X-Requested-With')).toBe('annotation-ui')
    expect(by('/api/v1/data-directories')?.headers.get('X-Requested-With')).toBe('annotation-ui')
    expect(by('/api/v1/data-directory/select')?.headers.get('X-Requested-With')).toBe('annotation-ui')
    expect(by('/api/v1/data-directory/select')?.url).not.toContain('directory_generation=')
    expect(by('/api/v1/shooting-plan/config')?.url).not.toContain('directory_generation=')
    expect(by('/api/v1/export')?.url).toContain('directory_generation=2')
    expect(imagePreviewPath('a.jpg', { modified_at: 't', size: 1 }, 2)).toContain('retry=2')
    expect(imagePreviewPath('a.jpg', { modified_at: 't', size: 1 }, 2)).toContain('directory_generation=2')
    expect(imageEventsPath()).toContain('/image-events?directory_generation=2')
  })
})
