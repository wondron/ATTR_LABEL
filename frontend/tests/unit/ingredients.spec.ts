import { describe, expect, it } from 'vitest'
import {
  describeCharacter,
  invalidIngredientCharacters,
  normaliseIngredients,
  recipeIngredientsAlertText,
  recipeIngredientsError,
} from '@/domain/ingredients'

describe('recipe ingredients', () => {
  it('accepts Chinese ingredients separated by any kind of space', () => {
    for (const value of ['', '   ', '苹果', '苹果 香蕉 葡萄', ' 苹果　香蕉\t葡萄 ', '𫚕鱼 䲟鱼']) {
      expect([value, recipeIngredientsError(value)]).toEqual([value, null])
    }
    expect(normaliseIngredients(' 苹果　　香蕉  葡萄 ')).toBe('苹果 香蕉 葡萄')
  })

  it('lists each disallowed character once, in order', () => {
    expect(invalidIngredientCharacters('苹果,香蕉，葡萄,梨')).toEqual([',', '，'])
    expect(invalidIngredientCharacters('ＸＯ酱 1个 〇')).toEqual(['Ｘ', 'Ｏ', '1', '〇'])
    expect(describeCharacter('，')).toBe('“，”')
    expect(describeCharacter('​')).toBe('不可见字符 U+200B')
    expect(describeCharacter('﻿')).toBe('不可见字符 U+FEFF')
  })

  it('explains the rule in the popup', () => {
    expect(recipeIngredientsAlertText('苹果，香蕉;葡萄')).toBe(
      '菜谱食材列表只能有中文和空格，食材之间用空格分开，例如：苹果 香蕉 葡萄\n'
        + '不能有中英文标点符号、英文字母、数字或其他符号，请删除：“，”“;”',
    )
  })
})
