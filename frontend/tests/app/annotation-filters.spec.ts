import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createApp, createSelectedApp, settle, type MountedApp } from '../helpers/app'
import { annotatedImage, applyAnnotationFilter, setAnnotationFilter } from '../helpers/m5'
import { image } from '../helpers/server'

let app: MountedApp

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  app?.restore()
  vi.useRealTimers()
})

test('recipe filters support defaults, exact names, keywords, and filled names', async () => {
  app = await createApp([
    image('new.jpg'),
    annotatedImage('legacy.jpg', { food_name: '鸡蛋' }),
    annotatedImage('none.jpg', { recipe_name: '无' }),
    annotatedImage('egg.jpg', { recipe_name: '番茄炒蛋' }),
    annotatedImage('soup.jpg', { recipe_name: '番茄汤' }),
    { ...annotatedImage('invalid.jpg', { recipe_name: '番茄汤' }), annotation_valid: false },
  ])
  for (const [mode, value, expected] of [
    ['default', undefined, ['new.jpg', 'legacy.jpg', 'none.jpg']],
    ['value', '番茄炒蛋', ['egg.jpg']],
    ['contains', '番茄', ['egg.jpg', 'soup.jpg']],
    ['filled', undefined, ['egg.jpg', 'soup.jpg']],
  ] as const) {
    app.get('openFilterButton').click()
    await settle()
    setAnnotationFilter(app, 'recipe_name', mode, value)
    await applyAnnotationFilter(app)
    expect(app.visible()).toEqual([...expected])
  }
})

test('rack level filters show multi-level and single-level placements without choosing levels', async () => {
  app = await createApp([
    image('new.jpg'),
    annotatedImage('none.jpg', { rack_level: ['无'] }),
    annotatedImage('single.jpg', { rack_level: ['2'] }),
    annotatedImage('double.jpg', { rack_level: ['1', '3'] }),
    annotatedImage('floor.jpg', { rack_level: ['0'] }),
    annotatedImage('floor-and-top.jpg', { rack_level: ['0', '2'] }),
    { ...annotatedImage('invalid.jpg', { rack_level: ['1', '3'] }), annotation_valid: false },
  ])
  for (const [mode, expected, hover] of [
    ['multi_level', ['double.jpg', 'floor-and-top.jpg'], '层位：多层（勾选两层及以上）'],
    ['single_level', ['single.jpg', 'floor.jpg'], '层位：单层（只勾一层）'],
  ] as const) {
    app.get('openFilterButton').click()
    await settle()
    setAnnotationFilter(app, 'rack_level', mode)
    await settle()
    expect(app.get('annotationFilterChoices_rack_level').hidden, 'no level choices are needed').toBe(true)
    await applyAnnotationFilter(app)
    expect(app.visible()).toEqual([...expected])
    expect(app.get('annotationFilterSummary').getAttribute('title')).toBe(hover)
  }
  app.get('openFilterButton').click()
  await settle()
  expect((app.get('annotationFilterMode_rack_level') as HTMLSelectElement).value, 'reopening keeps the applied mode').toBe(
    'single_level',
  )
})

test('attribute defaults include unannotated and missing fields, distinguish zero, and exclude invalid JSON', async () => {
  const defaults = {
    food_name: '无',
    recipe_name: '无',
    food_count: null,
    quality: null,
    main_food_quality: null,
    water_quality: null,
    device_model: null,
    container_type: ['无'],
    accessory_type: ['无'],
    rack_level: ['无'],
    food_size: null,
  }
  app = await createSelectedApp([
    image('unannotated.jpg'),
    annotatedImage('partial.jpg', { food_name: '无' }),
    annotatedImage('explicit-defaults.jpg', defaults),
    annotatedImage('zero-count.jpg', { ...defaults, food_count: 0 }),
    { ...annotatedImage('invalid.jpg', defaults), annotation_valid: false },
  ])
  app.get('openFilterButton').click()
  await settle()
  expect((app.get('annotationFilterDialog') as HTMLDialogElement).open).toBe(true)
  for (const field of Object.keys(defaults)) setAnnotationFilter(app, field, 'default')
  await applyAnnotationFilter(app)
  expect((app.get('annotationFilterDialog') as HTMLDialogElement).open).toBe(false)
  expect(app.visible()).toEqual(['unannotated.jpg', 'partial.jpg', 'explicit-defaults.jpg'])
  expect(app.get('visibleCount').textContent).toBe('3 张')
  expect(app.get('totalCount').textContent, 'folder totals must not become filtered totals').toBe('5')

  app.get('openFilterButton').click()
  await settle()
  setAnnotationFilter(app, 'food_count', 'value', 0)
  await applyAnnotationFilter(app)
  expect(app.visible()).toEqual(['zero-count.jpg'])
  expect(app.selected()).toBe('zero-count.jpg')
})

test('configured defaults apply equally to missing fields and unannotated images', async () => {
  app = await createSelectedApp([
    image('new.jpg'),
    annotatedImage('missing-count.jpg', { food_name: '包子' }),
    annotatedImage('two.jpg', { food_count: 2 }),
    annotatedImage('explicit-null.jpg', { food_count: null }),
  ], { fields: [{ name: 'food_count', default: 2 }] })
  app.get('openFilterButton').click()
  await settle()
  setAnnotationFilter(app, 'food_count', 'default')
  await applyAnnotationFilter(app)
  expect(app.visible()).toEqual(['new.jpg', 'missing-count.jpg', 'two.jpg'])
})

test('all eleven attribute filters combine with AND, checkbox choices use OR, and filename/status filters remain active', async () => {
  const matching = {
    food_name: '蒸鸡蛋',
    recipe_name: '鸡蛋羹',
    food_count: 2,
    quality: 125.5,
    main_food_quality: 40.25,
    water_quality: 80.25,
    device_model: 'C9277A',
    food_size: 4,
    container_type: ['金属容器'],
    accessory_type: ['烤盘'],
    rack_level: ['1', '2'],
  }
  app = await createSelectedApp([
    annotatedImage('alpha-1.jpg', matching),
    annotatedImage('alpha-2.jpg', { ...matching, container_type: ['陶瓷容器'] }),
    annotatedImage('beta-1.jpg', matching),
    annotatedImage('alpha-wrong.jpg', { ...matching, device_model: 'CT7A-C2U' }),
    annotatedImage('alpha-wrong-recipe.jpg', { ...matching, recipe_name: '蒸蛋糕' }),
    annotatedImage('alpha-wrong-main-food.jpg', { ...matching, main_food_quality: 40 }),
    annotatedImage('alpha-wrong-water.jpg', { ...matching, water_quality: 80 }),
    image('alpha-new.jpg'),
  ])
  const search = app.get('imageSearch') as HTMLInputElement
  search.value = 'ALPHA'
  search.dispatchEvent(new Event('input', { bubbles: true }))
  const status = app.get('statusFilter') as HTMLSelectElement
  status.value = 'labeled'
  status.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
  app.get('openFilterButton').click()
  await settle()
  setAnnotationFilter(app, 'food_name', 'contains', '鸡蛋')
  setAnnotationFilter(app, 'recipe_name', 'value', '鸡蛋羹')
  setAnnotationFilter(app, 'food_count', 'value', '2')
  setAnnotationFilter(app, 'quality', 'value', '125.50')
  setAnnotationFilter(app, 'main_food_quality', 'value', '40.250')
  setAnnotationFilter(app, 'water_quality', 'value', '80.250')
  setAnnotationFilter(app, 'food_size', 'value', '4')
  setAnnotationFilter(app, 'device_model', 'value', 'C9277A')
  setAnnotationFilter(app, 'container_type', 'value', ['金属容器', '陶瓷容器'])
  setAnnotationFilter(app, 'accessory_type', 'value', ['烤盘', '无孔蒸盘'])
  setAnnotationFilter(app, 'rack_level', 'value', ['1', '3'])
  await applyAnnotationFilter(app)
  expect(app.visible()).toEqual(['alpha-1.jpg', 'alpha-2.jpg'])
  app.get('nextButton').click()
  await settle()
  expect(app.selected()).toBe('alpha-2.jpg')
  expect((app.get('nextButton') as HTMLButtonElement).disabled).toBe(true)
  status.value = 'unlabeled'
  status.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
  expect(app.visible()).toEqual([])
})

test('cancel discards dialog edits, reset only changes draft conditions, and clear restores all images', async () => {
  app = await createSelectedApp([
    annotatedImage('a.jpg', { food_name: '包子' }),
    annotatedImage('b.jpg', { food_name: '鸡蛋' }),
  ])
  app.get('openFilterButton').click()
  await settle()
  setAnnotationFilter(app, 'food_name', 'value', '包子')
  await applyAnnotationFilter(app)
  expect(app.visible()).toEqual(['a.jpg'])
  for (const closeId of ['cancelAnnotationFilterButton', 'closeAnnotationFilterButton']) {
    app.get('openFilterButton').click()
    await settle()
    setAnnotationFilter(app, 'food_name', 'value', '鸡蛋')
    app.get(closeId).click()
    await settle()
    expect((app.get('annotationFilterDialog') as HTMLDialogElement).open).toBe(false)
    expect(app.visible()).toEqual(['a.jpg'])
    app.get('openFilterButton').click()
    await settle()
    expect((app.get('annotationFilterValue_food_name') as HTMLInputElement).value).toBe('包子')
    app.get('resetAnnotationFilterButton').click()
    await settle()
    expect((app.get('annotationFilterMode_food_name') as HTMLSelectElement).value).toBe('all')
    expect(app.visible(), 'reset must not apply before submission').toEqual(['a.jpg'])
    app.get('cancelAnnotationFilterButton').click()
    await settle()
  }
  app.get('openFilterButton').click()
  await settle()
  app.get('resetAnnotationFilterButton').click()
  await settle()
  await applyAnnotationFilter(app)
  expect(app.visible()).toEqual(['a.jpg', 'b.jpg'])
  app.get('openFilterButton').click()
  await settle()
  setAnnotationFilter(app, 'food_name', 'value', '鸡蛋')
  await applyAnnotationFilter(app)
  expect(app.visible()).toEqual(['b.jpg'])
  app.get('clearAnnotationFilterButton').click()
  await settle()
  expect(app.visible()).toEqual(['a.jpg', 'b.jpg'])
  expect(app.selected(), 'clearing conditions should preserve a matching selection').toBe('b.jpg')
})

test('no matching attributes clear the preview and disable editing until conditions are cleared', async () => {
  app = await createSelectedApp([annotatedImage('a.jpg', { food_name: '包子' })])
  app.get('openFilterButton').click()
  await settle()
  setAnnotationFilter(app, 'food_name', 'value', '不存在的名称')
  await applyAnnotationFilter(app)
  expect(app.visible()).toEqual([])
  expect(app.selected()).toBeNull()
  expect((app.get('previewImage') as HTMLImageElement).hidden).toBe(true)
  expect(app.get('emptyView').classList.contains('hidden')).toBe(false)
  for (const id of ['annotationFields', 'deleteImageButton', 'saveButton', 'previousButton', 'nextButton']) {
    expect((app.get(id) as HTMLButtonElement | HTMLFieldSetElement).disabled, `${id} must be disabled without a matching image`).toBe(true)
  }
  expect(app.get('imageList').textContent).toMatch(/没有匹配/)
  app.get('clearAnnotationFilterButton').click()
  await settle()
  expect(app.selected()).toBe('a.jpg')
  expect((app.get('annotationFields') as HTMLFieldSetElement).disabled).toBe(false)
})

test('applying a filter that removes a dirty image requires discard confirmation and preserves a cancelled draft', async () => {
  app = await createSelectedApp([
    annotatedImage('a.jpg', { food_name: '包子' }),
    annotatedImage('b.jpg', { food_name: '鸡蛋' }),
  ])
  app.edit('未保存的包子')
  await settle()
  app.server.confirm = false
  app.get('openFilterButton').click()
  await settle()
  setAnnotationFilter(app, 'food_name', 'value', '鸡蛋')
  await applyAnnotationFilter(app)
  expect(app.confirms).toHaveLength(1)
  expect(app.selected()).toBe('a.jpg')
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('未保存的包子')
  expect((app.get('saveButton') as HTMLButtonElement).disabled).toBe(false)
  expect(app.visible()).toEqual(['a.jpg', 'b.jpg'])
  expect((app.get('annotationFilterDialog') as HTMLDialogElement).open).toBe(true)
  app.server.confirm = true
  await applyAnnotationFilter(app)
  expect(app.confirms).toHaveLength(2)
  expect(app.visible()).toEqual(['b.jpg'])
  expect(app.selected()).toBe('b.jpg')
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('鸡蛋')
})

test('a filter retaining the current image uses saved values and preserves its unsaved form', async () => {
  app = await createSelectedApp([
    annotatedImage('a.jpg', { food_name: '包子' }),
    annotatedImage('b.jpg', { food_name: '鸡蛋' }),
  ])
  app.edit('未保存的名称')
  await settle()
  app.get('openFilterButton').click()
  await settle()
  setAnnotationFilter(app, 'food_name', 'value', '包子')
  await applyAnnotationFilter(app)
  expect(app.confirms).toHaveLength(0)
  expect(app.visible()).toEqual(['a.jpg'])
  expect(app.selected()).toBe('a.jpg')
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('未保存的名称')
  expect((app.get('saveButton') as HTMLButtonElement).disabled).toBe(false)
})

test('the filter dialog blocks deletion, saving, and navigation shortcuts even from its non-input controls', async () => {
  app = await createSelectedApp()
  app.edit('保留筛查期间的草稿')
  await settle()
  app.get('openFilterButton').click()
  await settle()
  for (const key of ['d', 'D', 'e', 'E', 'q', 'w', 'ArrowLeft', 'ArrowRight']) {
    app.key(key, app.get('resetAnnotationFilterButton'))
  }
  for (const key of ['ArrowLeft', 'ArrowRight']) app.key(key, document.body, { altKey: true })
  app.key('s', document.body, { ctrlKey: true })
  app.key('Enter', document.body, { metaKey: true })
  await settle()
  expect(app.confirms).toHaveLength(0)
  expect(app.deletes()).toHaveLength(0)
  expect(app.requests.filter((request) => request.method === 'PUT')).toHaveLength(0)
  expect(app.selected()).toBe('第一张.jpg')
  expect((app.get('foodNameInput') as HTMLInputElement).value).toBe('保留筛查期间的草稿')
  expect((app.get('annotationFilterDialog') as HTMLDialogElement).open).toBe(true)
})

test('saving annotations refreshes attribute matches and advances when the saved image no longer matches', async () => {
  app = await createSelectedApp([
    annotatedImage('a.jpg', { food_name: '包子' }),
    annotatedImage('b.jpg', { food_name: '包子' }),
    annotatedImage('c.jpg', { food_name: '鸡蛋' }),
  ])
  app.get('openFilterButton').click()
  await settle()
  setAnnotationFilter(app, 'food_name', 'value', '包子')
  await applyAnnotationFilter(app)
  app.edit('鸡蛋')
  await settle()
  app.get('saveButton').click()
  await settle()
  expect(app.requests.filter((request) => request.method === 'PUT')).toHaveLength(1)
  expect(app.server.images[0]?.annotations?.food_name).toBe('鸡蛋')
  expect(app.visible()).toEqual(['b.jpg'])
  expect(app.selected()).toBe('b.jpg')
  expect(app.confirms).toHaveLength(0)
  app.edit('鸡蛋')
  await settle()
  app.get('saveNextButton').click()
  await settle()
  expect(app.visible()).toEqual([])
  expect(app.selected()).toBeNull()
  expect((app.get('annotationFields') as HTMLFieldSetElement).disabled).toBe(true)
})

test('live image updates obey applied filters and select a new matching image after the old match changes', async () => {
  app = await createSelectedApp([
    annotatedImage('a.jpg', { food_name: '包子' }),
    annotatedImage('b.jpg', { food_name: '鸡蛋' }),
  ])
  app.get('openFilterButton').click()
  await settle()
  setAnnotationFilter(app, 'food_name', 'value', '包子')
  await applyAnnotationFilter(app)
  app.server.images.push(annotatedImage('new-match.jpg', { food_name: '包子' }))
  app.server.images.push(annotatedImage('new-other.jpg', { food_name: '鸡蛋' }))
  await app.sync()
  expect(app.visible()).toEqual(['a.jpg', 'new-match.jpg'])
  expect(app.selected()).toBe('a.jpg')
  app.server.images[0]!.annotations = { food_name: '鸡蛋' }
  await app.sync()
  expect(app.visible()).toEqual(['new-match.jpg'])
  expect(app.selected()).toBe('new-match.jpg')
  app.server.images = app.server.images.filter((item) => item.id !== 'new-match.jpg')
  await app.sync()
  expect(app.visible()).toEqual([])
  expect(app.selected()).toBeNull()
})
