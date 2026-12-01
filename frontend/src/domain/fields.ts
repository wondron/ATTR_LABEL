/**
 * M0 最小占位：先放入旧版 DEFAULT_OPTIONS（含「小炸篮」），
 * 供后续 Python 测试 B2 对照源码。完整领域逻辑（字段名、标签、
 * 读取配置失败时的兜底装配等）留到 M1。
 */
export const DEFAULT_OPTIONS = Object.freeze({
  container_type: [
    '无',
    '玻璃容器',
    '塑料容器',
    '陶瓷容器',
    '泡沫容器',
    '金属容器',
    '木质/竹制容器',
    '纸质容器',
    '珐琅锅',
    '保鲜膜',
    '铝箔纸',
  ],
  accessory_type: [
    '无',
    '玻璃蒸烤盘',
    '脆烤盘',
    '微波专用烤架',
    '烤架',
    '炸烤网架',
    '烤盘',
    '有孔蒸盘',
    '无孔蒸盘',
    '小炸篮',
    '转轴烤叉',
    '旋转烤串',
    '炸烤盘',
    '遮挡',
  ],
  rack_level: ['0', '1', '2', '3', '4', '5', '无'],
  device_model: ['C9277A', 'CQ09-i9', 'C87-i7Pro', 'DB677'],
})

export type DefaultOptions = typeof DEFAULT_OPTIONS
