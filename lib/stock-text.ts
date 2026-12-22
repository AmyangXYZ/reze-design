// The stock in Chinese: their names and descriptions come with their rows
// (`nameZh`, `descriptionZh`); their tags and a character's default group
// labels are translated here.
//
// DISPLAY ONLY. What is stored is always the English name — scenes refer to a
// stock item by it, and a scene made in one language opens in the other — so this
// translates on the way to the screen and never into a document. A user's or a
// published item shows as its author wrote it, in whatever language, unless its
// row carries a Chinese of its own (a style maker's graphs).

import type { Locale } from "@/lib/i18n"
import { stockEffects, stockGrades, stockGraphs, styleGraphs } from "@/lib/stock"

// The stock's tags. Abbreviations (AG, NPR, PBR, MIDI…) stay as they are;
// a tag already in Chinese is its own label.
const TAGS: Record<string, string> = {
  "aether-gazer": "深空之眼", "wuthering-waves": "鸣潮", "zenless-zone-zero": "绝区零", "honkai-star-rail": "星穹铁道", "arknights-endfield": "终末地", "anime-cel": "赛璐璐", cel: "赛璐璐风",
  ag: "AG", wuwa: "WuWa", zzz: "ZZZ", hsr: "HSR", endfield: "Endfield", npr: "NPR", pbr: "PBR", midi: "MIDI",
  anime: "二次元", soft: "柔和",
  body: "身体", face: "脸部", hair: "头发", eye: "眼睛", eyes: "双眼", metal: "金属",
  cloth_smooth: "光滑布料", cloth_rough: "粗糙布料", stockings: "丝袜",
  stage: "舞台", maps: "贴图", wood: "木材", tile: "瓷砖", brick: "砖", stone: "石材", concrete: "混凝土",
  plaster: "灰泥", wall: "墙面", lacquer: "漆面", plastic: "塑料", fabric: "织物", emission: "自发光",
  glass: "玻璃", church: "教堂", bottle: "瓶子", water: "水", plant: "植物", terrain: "地形",
  nature: "自然", rain: "雨", mood: "氛围", overlay: "叠加", abstract: "抽象", neon: "霓虹", text: "文字",
  sky: "天空", night: "夜晚", calm: "宁静", particles: "粒子", glow: "发光", scene: "场景", magic: "魔法",
  fireworks: "烟花", festival: "节日", character: "角色", motion: "动作", reactive: "互动", gold: "金色",
  holy: "神圣", teleport: "传送", ground: "地面", light: "光", weather: "天气", winter: "冬季", audio: "音频",
  music: "音乐", background: "背景", fire: "火", lightning: "闪电", atmosphere: "大气", fog: "雾", sim: "模拟",
  outline: "描边", style: "风格", dark: "暗黑", blood: "血", embers: "余烬", sakura: "樱花", petals: "花瓣",
  spring: "春天", sparks: "火花", subtle: "细微", pool: "水池", retro: "复古", noise: "噪点", screen: "全屏",
  pixel: "像素", "8bit": "8 位", sprite: "精灵图", laser: "激光", superhero: "超级英雄", mirror: "镜子", mosaic: "马赛克", censor: "打码",
  reflection: "反射", lineart: "线稿", toon: "卡通", manga: "漫画", glitch: "故障", transition: "转场",
  trail: "拖尾", grass: "草", hand: "手", flowers: "花", gesture: "手势", dance: "舞蹈", stars: "星星",
  "stop-motion": "定格动画", neutral: "中性", clean: "干净", red: "红色", crimson: "深红", horror: "恐怖",
  saturated: "高饱和", contrast: "对比度", warm: "暖色", divine: "神性", cool: "冷色", blue: "蓝色", cyan: "青色", pink: "粉色",
  romantic: "浪漫",
  accessory: "配饰", afterimage: "残影", animated: "动态", arc: "光弧", aura: "光环", backdrop: "背景板", backlight: "逆光",
  baroque: "巴洛克", bars: "横条", beacon: "警灯", "bead-light": "珠光", beat: "卡点", black: "黑色", blur: "模糊", bokeh: "光斑",
  bomb: "炸弹", border: "边框线", boss: "Boss", breathing: "呼吸", bubble: "泡泡", bubbles: "气泡", camera: "镜头", canvas: "画布",
  chain: "锁链", "chainsaw man": "电锯人", "chainsaw-man": "链锯人", chicken: "小鸡", christmas: "圣诞", circle: "法阵",
  clapperboard: "场记板", clone: "分身", cloth: "布料", clothes: "衣服", collage: "拼贴", colourful: "彩色", comic: "分镜",
  crack: "碎裂", cross: "十字", curtain: "幕布", cute: "可爱", cutout: "黑影", cyberpunk: "赛博朋克", dissolve: "消散",
  doll: "娃娃", double: "双影", echo: "拖影", explosion: "爆炸", falling: "飘落", film: "胶片", filmstrip: "胶卷", filter: "滤镜",
  flame: "火焰", flash: "闪烁", focus: "对焦", follow: "跟随", fps: "FPS", frame: "边框", frosted: "磨砂", fun: "趣味",
  galaxy: "银河", game: "游戏", ghost: "幽灵", glitter: "闪光", gore: "血腥", gothic: "哥特", gradient: "渐变", grain: "颗粒",
  grid: "网格", halftone: "网点", halloween: "万圣节", halo: "光晕", hands: "双手", hat: "帽子", haze: "薄雾", head: "头饰",
  hearts: "爱心", hologram: "全息", holographic: "镭射", hud: "HUD", injury: "伤", ink: "墨", intro: "片头", iridescent: "幻彩",
  kawaii: "卡哇伊", lens: "镜头光学", lights: "灯光", lines: "线条", liquid: "液体", live: "直播", lyrics: "歌词", makima: "玛奇玛",
  meme: "梗", mocap: "动捕", monitor: "显示器", moonlight: "月光", movie: "电影", museum: "美术馆", mv: "MV",
  "needs-stage-bones": "需舞台骨骼", opening: "开场", orb: "光球", paint: "颜料", painting: "油画", panels: "漫画格", pattern: "图案",
  pet: "宠物", petal: "落花", phone: "手机", photo: "照片", physics: "物理", player: "播放器", pochita: "波奇塔", podium: "圆台",
  polaroid: "拍立得", pop: "波普风", "pop art": "波普", poster: "海报", print: "印刷", pumpkin: "南瓜", rainbow: "彩虹", reel: "胶片盘",
  reveal: "揭幕", ribbon: "丝带", ring: "灯环", room: "房间", rose: "玫瑰", santa: "圣诞老人", scan: "扫描", scanlines: "扫描线",
  sea: "海", "see-through": "透视", selfie: "自拍", shadow: "影子", shake: "震动", shards: "碎片", shatter: "破碎", silhouette: "剪影",
  skeleton: "骨架", skin: "皮肤", smoke: "烟雾", sniper: "狙击", snow: "雪花", social: "社交", socks: "袜子", space: "星空",
  sparkle: "闪耀", speed: "速度线", spiderman: "蜘蛛侠", splash: "泼彩", split: "分割", spotlight: "聚光灯", stardust: "星尘",
  starlight: "星光", sticker: "贴纸", storybook: "绘本", stream: "推流", studio: "摄影棚", symbol: "符号", texture: "纹理",
  tracking: "追踪", tree: "树", summer: "夏天", ui: "界面", vertical: "竖屏", violet: "紫色", void: "虚空", "warning light": "警示灯", wings: "翅膀",
  xray: "X 光",
  burn: "燃烧", costume: "衣装", transform: "变身", glossy: "光泽", sheer: "薄透",
  figure: "手办", flat: "纯色", solid: "单色", unlit: "无光照",
  wanted: "悬赏令", bounty: "赏金", pirate: "海盗", "one piece": "海贼王",
}

// A character's default groups (lib/auto-style CHARACTER_GROUPS), by their
// stored English label.
const GROUP_LABELS: Record<string, string> = {
  Body: "身体", Face: "脸部", Hair: "头发", Eye: "眼睛",
  "Smooth Cloth": "光滑布料", "Rough Cloth": "粗糙布料", Stockings: "丝袜", Metal: "金属",
}

export type StockKind = "graph" | "effect" | "grade"
// The rendering styles' graphs beside the stock's: they are curated too, and
// a group wearing one carries only its name.
const SHELVES = { graph: () => [...stockGraphs(), ...styleGraphs()], effect: stockEffects, grade: stockGrades }

/** An item as `{ name, owner }`, with its Chinese when the caller has the row.
 *  A row's own Chinese shows whoever owns it (a style maker's graphs carry
 *  theirs). Given only a name, the shelf is asked, and only for stock: a
 *  community item that shares a stock name is not that item. */
type Item = { name: string; owner?: string; nameZh?: string; descriptionZh?: string }
const fromStock = (item: Item) => item.owner === undefined || item.owner === "stock"

/** The row's Chinese, from the item itself or, given only a name, the shelf. */
function zhOf(kind: StockKind, item: Item): { name?: string; description?: string } {
  const row: Item | undefined =
    item.nameZh !== undefined ? item : fromStock(item) ? SHELVES[kind]().find((i) => i.name === item.name) : undefined
  return { name: row?.nameZh || undefined, description: row?.descriptionZh || undefined }
}

/** The name to show for an item: its Chinese where it has one, else the stored name. */
export function stockName(kind: StockKind, item: Item, locale: Locale): string {
  return (locale === "zh" && zhOf(kind, item).name) || item.name
}

/** The name to show for an item the scene WEARS (an applied effect), wherever it
 *  shows — the dock, the timeline, the palette, the editor's title: its library
 *  row's, found by the id it carries, so it reads as that row's card does; else,
 *  for a copy no row on hand answers to, the stock's by its stored name. The
 *  stored name is never changed. */
export function wornName(
  kind: StockKind,
  worn: { id?: string; name: string },
  rows: readonly (Item & { id: string })[],
  locale: Locale,
): string {
  const row = worn.id ? rows.find((r) => r.id === worn.id && r.name === worn.name) : undefined
  return stockName(kind, row ?? { name: worn.name }, locale)
}

/** The description to show: its Chinese where it has one, else the stored one. */
export function stockDescription(kind: StockKind, item: Item & { description?: string }, locale: Locale): string {
  return (locale === "zh" && zhOf(kind, item).description) || item.description || ""
}

// The same tags from their Chinese: no two share a label, so each has one way back.
const TAG_OF = new Map(Object.entries(TAGS).map(([tag, zh]) => [zh, tag]))

/** What a tag is, whichever language it was written in: 背景 and background
 *  are one tag. Any other tag is itself. */
export function tagKey(tag: string): string {
  return TAG_OF.get(tag) ?? tag
}

/** A tag's label in the reader's language, where the tag is one of TAGS in
 *  either; any other tag as written. */
export function tagLabel(tag: string, locale: Locale): string {
  const key = tagKey(tag)
  return locale === "zh" ? (TAGS[key] ?? tag) : key
}

/** A group's label: a default group's in Chinese until the user renames it. */
export function localGroupLabel(label: string, locale: Locale): string {
  return (locale === "zh" && GROUP_LABELS[label]) || label
}

/** Every Chinese name and tag of a stock item, for search: either language finds it. */
export function stockSearchText(kind: StockKind, item: Item & { tags?: string[] }): string {
  if (!fromStock(item)) return ""
  const zh = zhOf(kind, item)
  return [zh.name, zh.description, ...(item.tags ?? []).map((t) => TAGS[tagKey(t)])].filter(Boolean).join(" ")
}
