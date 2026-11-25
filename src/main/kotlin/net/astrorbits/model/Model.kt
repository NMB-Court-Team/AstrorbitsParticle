package net.astrorbits.model

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.google.gson.JsonPrimitive
import net.minecraft.resources.Identifier
import net.minecraft.world.phys.Vec3

enum class EmissionMode {
	BURST, STREAM, RANDOM;

	companion object {
		fun parse(raw: String): EmissionMode =
			entries.firstOrNull { it.name.equals(raw, ignoreCase = true) } ?: BURST
	}
}

enum class Blend {
	ADDITIVE, ALPHA;

	companion object {
		fun parse(raw: String): Blend =
			entries.firstOrNull { it.name.equals(raw, ignoreCase = true) } ?: ADDITIVE
	}
}

/**
 * 多贴图变体的选择方式：`PARTICLE` 每颗粒子各取一张（与原版 SpriteSet 一致），
 * `EFFECT` 整个特效按 seed 共用一张，`CYCLE` 按游戏时间在变体间轮换。
 */
enum class SpriteVariation {
	PARTICLE, EFFECT, CYCLE;

	companion object {
		fun parse(raw: String): SpriteVariation =
			entries.firstOrNull { it.name.equals(raw, ignoreCase = true) } ?: PARTICLE
	}
}

/** 轨迹回溯方式：`TIME` 按固定时间间隔，`DISTANCE` 按每颗粒子沿路径走过的距离。 */
enum class TrailMode {
	TIME, DISTANCE, SPAWN;

	companion object {
		fun parse(raw: String): TrailMode =
			entries.firstOrNull { it.name.equals(raw, ignoreCase = true) } ?: TIME
	}
}

/**
 * 轨迹粒子参数。写 `trail` 对象即启用。
 *
 * `interval` 只用于 [TrailMode.TIME]，`distance` 与 `lag` 只用于 [TrailMode.DISTANCE]。
 */
data class Trail(
	val mode: TrailMode = TrailMode.TIME,
	/** time 模式每段的回溯间隔（秒）。 */
	val interval: Float = 0.1f,
	/** distance 模式每段沿路径的距离（块）。 */
	val distance: Float = 0.5f,
	/** distance 模式最长回溯时间（秒）。 */
	val lag: Float = 1f,
	/** 最多几段，不含源粒子。 */
	val cap: Int = 8,
	/** 第 k 段相对源粒子的横向随机偏移半径（块），取 spread * k / cap。 */
	val spread: Float = 0f,
	/** 轨迹粒子沿随机方向的飘散速度（块/秒）；0 时沿历史路径跟随。 */
	val drift: Float = 0f,
	/** 逐段尺寸倍率，第 k 段乘 sizeScale^k。 */
	val sizeScale: Float = 0.8f,
	/** 逐段不透明度倍率，第 k 段乘 alphaScale^k。 */
	val alphaScale: Float = 0.7f,
	/** 轨迹颜色；null 继承 `appearance.color`，否则覆盖 RGB、alpha 仍按段衰减。 */
	val color: JsonElement? = null,
	/** spawn 模式：子粒子寿命（秒），0 表示 interval * cap。 */
	val life: Float = 0f,
	/** spawn 模式：向外抛出的速度（块/秒）。 */
	val speed: Float = 0f,
	/** spawn 模式：继承源粒子速度的比例（0..1）。 */
	val inherit: Float = 0f,
	/** spawn 模式：子粒子阻尼（每秒衰减系数）。 */
	val drag: Float = 0f,
	/** spawn 模式：子粒子自身重力（块/秒²），与 `physics.gravity` 无关。 */
	val gravity: Float = 0f,
	/** 写成嵌套定义时，每 `interval` 在源粒子位置起一个本地特效，而不是画面片。 */
	val effect: EffectDefinition? = null,
	val colorByAge: JsonElement? = null,
) {
	/** spawn 模式下每颗粒子的实际寿命。 */
	val spawnLife: Float
		get() = if (life > 0f) life else (interval * cap).coerceAtLeast(0.05f)

	companion object {
		const val MAX_CAP = 32
	}
}

/**
 * 地面碰撞溅射：客户端检测到源粒子进入固体方块时，在该方块顶面生成一小簇粒子。
 * 只影响客户端画面，不触发服务端子特效。
 */
data class Splash(
	/** 溅射颜色，缺省金色。 */
	val color: JsonElement? = null,
	/** 每次碰撞生成的粒子数。 */
	val count: Int = 4,
	/** 单颗溅射面片边长（块）。 */
	val size: Float = 0.12f,
	/** 水平/向上的初速度（块/秒）。 */
	val speed: Float = 1.2f,
	/** 溅射粒子寿命（秒）。 */
	val life: Float = 0.45f,
	val colorByAge: JsonElement? = null,
)

/** 子特效触发方式：定义结束、单个粒子消失，或客户端报告粒子碰撞。 */
enum class SubEffectTrigger {
	END, IMPACT, PARTICLE_END;

	companion object {
		fun parse(raw: String): SubEffectTrigger {
			val normalized = raw.replace('-', '_')
			return entries.firstOrNull { it.name.equals(normalized, ignoreCase = true) } ?: END
		}
	}
}

/**
 * 特效朝向：`WORLD` 使用世界坐标；`VIEW` 把局部 +Z 对齐触发时的视线方向，
 * 整个特效绕原点旋转，之后不再跟随玩家。
 */
enum class Orientation {
	WORLD, VIEW;

	companion object {
		fun parse(raw: String): Orientation =
			entries.firstOrNull { it.name.equals(raw, ignoreCase = true) } ?: WORLD
	}
}

data class Emission(
	val mode: EmissionMode = EmissionMode.BURST,
	val count: Int = 200,
	val windowStart: Float = 0f,
	val windowEnd: Float = 0f,
	val jitter: Float = 0f,
	val lifetime: Float = 4f,
	val lifetimeJitter: Float = 0.1f,
)

data class Physics(
	val gravity: Vec3 = Vec3(0.0, -9.8, 0.0),
	val drag: Float = 0f,
	val wind: Vec3 = Vec3.ZERO,
)

/**
 * 外观字段保留原始 JSON，绑定期才编译表达式；`null` 表示用样式默认值。
 */
data class Appearance(
	val sprite: Identifier = Identifier.withDefaultNamespace("generic_0"),
	/** 原版粒子定义 id（`particles/<path>.json`）里 `textures` 有多张时，逐粒子还是逐特效选。 */
	val spriteVariation: SpriteVariation = SpriteVariation.PARTICLE,
	val spriteCycleTicks: Int = 2,
	val size: JsonElement? = null,
	val sizeJitter: Float = 0.15f,
	val sizeByAge: JsonElement? = null,
	val color: JsonElement? = null,
	val colorJitter: Float = 0f,
	val colorByAge: JsonElement? = null,
	val alphaByAge: JsonElement? = null,
	val blend: Blend = Blend.ADDITIVE,
	val fullbright: Boolean = true,
	val stretch: JsonElement? = null,
	val spin: JsonElement? = null,
)

data class Visibility(
	val viewDistance: Float = 96f,
	val requireScene: Boolean = true,
	val boundsPadding: Float = 1f,
)

/** 一条子效果链接：触发时机 + 目标定义 id。 */
/**
 * 生成子效果时从父效果继承的上下文：粒子速度与接触面法线，两者都是世界坐标。
 * 没有父效果（例如直接 play 一个定义）时为零向量。
 */
data class SpawnContext(
	val velocity: Vec3 = Vec3.ZERO,
	val normal: Vec3 = Vec3.ZERO,
) {
	companion object {
		val NONE = SpawnContext()
	}
}

/**
 * 一条子效果链接：引用其它定义（[reference]），或者直接内联一份完整定义（[inline]）。
 * 内联定义可以继续嵌套，展开深度由 [EffectDefinition.MAX_NESTING] 限制。
 */
data class SubEffectLink(
	val trigger: SubEffectTrigger,
	val reference: Identifier? = null,
	val inline: EffectDefinition? = null,
) {
	/** 内联定义的样式 id，用于日志与缓存；引用式返回 null。 */
	val inlineStyle: Identifier? get() = inline?.style
}

data class EffectDefinition(
	val style: Identifier,
	val duration: Float,
	val loop: Boolean,
	val orientation: Orientation,
	val reverse: Boolean,
	val timeScale: Float,
	val subEffects: List<SubEffectLink>,
	val emission: Emission,
	val physics: Physics,
	val appearance: Appearance,
	val trail: Trail?,
	val splash: Splash?,
	val visibility: Visibility,
	val params: JsonObject,
	val source: String,
) {
	fun toJson(): String = source

	/** 指定触发时机的链接，按书写顺序。 */
	fun subEffectLinks(trigger: SubEffectTrigger): List<SubEffectLink> =
		subEffects.filter { it.trigger == trigger }

	companion object {
		const val MAX_COUNT = 8192
		const val MAX_DURATION = 3600f
		const val MAX_SUB_EFFECTS = 8
		/** 内联嵌套的最大层数。 */
		const val MAX_NESTING = 4

		fun parse(json: String): Result<EffectDefinition> = parse(json, 0)

		private fun parse(json: String, depth: Int): Result<EffectDefinition> = runCatching {
			val root = JsonParser.parseString(json)
			require(root.isJsonObject) { "definition is not a JSON object" }
			val obj = root.asJsonObject

			val style = Identifier.tryParse(obj.string("style", "astrorbitsparticle:radial_burst"))
				?: error("invalid style id")
			val rain = style.toString() == "astrorbitsparticle:rain"
			val duration = obj.float("duration", 4f).coerceIn(0.05f, MAX_DURATION)
			val loop = obj.bool("loop", false)
			val orientation = Orientation.parse(obj.string("orientation", "world"))
			val reverse = obj.bool("reverse", false)
			val timeScale = obj.float("timeScale", 1f).coerceIn(-8f, 8f)
			val subEffects = parseSubEffects(obj, depth)

			val emission = obj.objectOrNull("emission")?.let { parseEmission(it, duration) }
				?: parseEmission(JsonObject(), duration)
			val physics = obj.objectOrNull("physics")?.let(::parsePhysics) ?: Physics()
			val appearance = parseAppearance(obj.objectOrNull("appearance") ?: JsonObject(), rain)
			val trail = obj.objectOrNull("trail")?.let { parseTrail(it, depth) }
			val splash = if (rain && !obj.has("splash")) {
				Splash(color = JsonPrimitive("#BBD8FF"), count = 1, size = 0.16f, life = 0.32f)
			} else {
				obj.objectOrNull("splash")?.let(::parseSplash)
			}
			val visibility = obj.objectOrNull("visibility")?.let(::parseVisibility) ?: Visibility()
			val params = obj.objectOrNull("params") ?: JsonObject()

			EffectDefinition(
				style, duration, loop, orientation, reverse, timeScale, subEffects,
				emission, physics, appearance, trail, splash, visibility, params, json,
			)
		}

		/** 读 subEffects 列表；单数的 subEffect/subEffectTrigger 仍按一条处理。 */
		private fun parseSubEffects(obj: JsonObject, depth: Int): List<SubEffectLink> {
			val links = ArrayList<SubEffectLink>()
			obj.getAsJsonArray("subEffects")?.forEach { element ->
				val entry = element.takeIf { it.isJsonObject }?.asJsonObject ?: return@forEach
				val trigger = SubEffectTrigger.parse(entry.string("trigger", "end"))
				// 命名预设：{"preset": "splash"} 展开成内联定义，参数照样能在外层覆盖
				val presetName = entry.string("preset", "")
				if (presetName.isNotEmpty()) {
					if (depth >= MAX_NESTING) return@forEach
					val preset = SubEffectPresets.get(presetName) ?: return@forEach
					val presetTrigger = if (entry.has("trigger")) trigger else preset.trigger
					val parsed = parse(preset.json, depth + 1).getOrElse { return@forEach }
					links += SubEffectLink(presetTrigger, inline = parsed)
					return@forEach
				}
				val inline = entry.objectOrNull("effect")
				if (inline != null) {
					if (depth >= MAX_NESTING) return@forEach
					val parsed = parse(inline.toString(), depth + 1).getOrElse { return@forEach }
					links += SubEffectLink(trigger, inline = parsed)
					return@forEach
				}
				val id = Identifier.tryParse(entry.string("id", "")) ?: return@forEach
				links += SubEffectLink(trigger, reference = id)
			}
			obj.get("subEffect")?.takeIf { it.isJsonPrimitive }?.asString
				?.takeIf { it.isNotEmpty() }
				?.let { Identifier.tryParse(it) }
				?.let { links += SubEffectLink(SubEffectTrigger.parse(obj.string("subEffectTrigger", "end")), reference = it) }
			return links.take(MAX_SUB_EFFECTS)
		}

		private fun parseEmission(obj: JsonObject, duration: Float): Emission {
			val window = obj.getAsJsonArray("window")
			return Emission(
				mode = EmissionMode.parse(obj.string("mode", "burst")),
				count = obj.int("count", 200)
					.coerceIn(1, net.astrorbits.config.ModConfig.maxParticlesPerEffect),
				windowStart = window?.getOrNull(0)?.asFloat ?: 0f,
				windowEnd = window?.getOrNull(1)?.asFloat ?: 0f,
				jitter = obj.float("jitter", 0f),
				lifetime = obj.float("lifetime", duration),
				lifetimeJitter = obj.float("lifetimeJitter", 0.1f),
			)
		}

		private fun parsePhysics(obj: JsonObject): Physics = Physics(
			gravity = obj.vec3("gravity", Vec3(0.0, -9.8, 0.0)),
			drag = obj.float("drag", 0f),
			wind = obj.vec3("wind", Vec3.ZERO),
		)

		private fun parseAppearance(obj: JsonObject, rain: Boolean): Appearance = Appearance(
			sprite = Identifier.tryParse(obj.string("sprite", "minecraft:generic_0"))
				?: Identifier.withDefaultNamespace("generic_0"),
			spriteVariation = SpriteVariation.parse(obj.string("spriteVariation", "particle")),
			spriteCycleTicks = obj.int("spriteCycleTicks", 2).coerceIn(1, 200),
			size = obj.get("size"),
			sizeJitter = obj.float("sizeJitter", 0.15f),
			sizeByAge = appearanceCurve(obj, "sizeByAge", rain),
			color = obj.get("color"),
			colorJitter = obj.float("colorJitter", 0f),
			colorByAge = obj.get("colorByAge"),
			alphaByAge = appearanceCurve(obj, "alphaByAge", rain),
			blend = Blend.parse(obj.string("blend", "additive")),
			fullbright = obj.bool("fullbright", true),
			stretch = obj.get("stretch"),
			spin = obj.get("spin"),
		)

		private fun appearanceCurve(obj: JsonObject, key: String, rain: Boolean): JsonElement? =
			obj.get(key)?.takeUnless { it.isJsonNull }
				?: if (rain) JsonParser.parseString("[[0,1],[1,1]]") else null

		private fun parseTrail(obj: JsonObject, depth: Int = 0): Trail? {
			if (!obj.bool("enabled", true)) return null
			// 嵌套定义形式的轨迹：每 interval 在粒子位置起一个本地特效
			val nested = obj.objectOrNull("effect")
			if (nested != null && depth < MAX_NESTING) {
				val child = parse(nested.toString(), depth + 1).getOrElse { return null }
				return Trail(
					mode = TrailMode.SPAWN,
					interval = obj.float("interval", 0.05f).coerceIn(0.01f, 10f),
					cap = obj.int("cap", 12).coerceIn(1, Trail.MAX_CAP),
					effect = child,
				)
			}
			val preset = obj.string("preset", "")
			if (preset.isNotEmpty()) {
				val base = TrailPresets.get(preset) ?: return null
				// 预设只提供默认值，写了字段就以写为准
				return base.copy(
					interval = obj.float("interval", base.interval).coerceIn(0.01f, 10f),
					cap = obj.int("cap", base.cap).coerceIn(1, Trail.MAX_CAP),
					spread = obj.float("spread", base.spread).coerceIn(0f, 8f),
					sizeScale = obj.float("sizeScale", base.sizeScale).coerceIn(0f, 1f),
					alphaScale = obj.float("alphaScale", base.alphaScale).coerceIn(0f, 1f),
					life = obj.float("life", base.life).coerceIn(0f, 8f),
					speed = obj.float("speed", base.speed).coerceIn(0f, 32f),
					inherit = obj.float("inherit", base.inherit).coerceIn(0f, 1f),
					drag = obj.float("drag", base.drag).coerceIn(0f, 16f),
					gravity = obj.float("gravity", base.gravity).coerceIn(-32f, 32f),
					color = obj.get("color") ?: base.color,
					colorByAge = obj.get("colorByAge") ?: base.colorByAge,
				)
			}
			return Trail(
				mode = TrailMode.parse(obj.string("mode", "time")),
				interval = obj.float("interval", 0.1f).coerceIn(0.01f, 10f),
				distance = obj.float("distance", 0.5f).coerceIn(0.01f, 16f),
				lag = obj.float("lag", 1f).coerceIn(0.01f, 16f),
				cap = obj.int("cap", 8).coerceIn(1, Trail.MAX_CAP),
				spread = obj.float("spread", 0f).coerceIn(0f, 8f),
				drift = obj.float("drift", 0f).coerceIn(0f, 16f),
				sizeScale = obj.float("sizeScale", 0.8f).coerceIn(0f, 1f),
				alphaScale = obj.float("alphaScale", 0.7f).coerceIn(0f, 1f),
				color = obj.get("color"),
				colorByAge = obj.get("colorByAge"),
				life = obj.float("life", 0f).coerceIn(0f, 8f),
				speed = obj.float("speed", 0f).coerceIn(0f, 32f),
				inherit = obj.float("inherit", 0f).coerceIn(0f, 1f),
				drag = obj.float("drag", 0f).coerceIn(0f, 16f),
				gravity = obj.float("gravity", 0f).coerceIn(-32f, 32f),
			)
		}

		private fun parseSplash(obj: JsonObject): Splash? {
			if (!obj.bool("enabled", true)) return null
			return Splash(
				color = obj.get("color"),
				colorByAge = obj.get("colorByAge"),
				count = obj.int("count", 4).coerceIn(1, 16),
				size = obj.float("size", 0.12f).coerceIn(0.01f, 1f),
				speed = obj.float("speed", 1.2f).coerceIn(0f, 8f),
				life = obj.float("life", 0.45f).coerceIn(0.05f, 3f),
			)
		}

		private fun parseVisibility(obj: JsonObject): Visibility = Visibility(
			viewDistance = obj.float("viewDistance", 96f).coerceIn(8f, 512f),
			requireScene = obj.bool("requireScene", true),
			boundsPadding = obj.float("boundsPadding", 1f).coerceIn(0f, 64f),
		)
	}
}

internal fun JsonObject.objectOrNull(key: String): JsonObject? =
	get(key)?.takeIf { it.isJsonObject }?.asJsonObject

internal fun JsonObject.string(key: String, default: String): String =
	get(key)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString ?: default

internal fun JsonObject.float(key: String, default: Float): Float =
	get(key)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asFloat ?: default

internal fun JsonObject.int(key: String, default: Int): Int =
	get(key)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asInt ?: default

internal fun JsonObject.bool(key: String, default: Boolean): Boolean =
	get(key)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isBoolean }?.asBoolean ?: default

internal fun JsonObject.vec3(key: String, default: Vec3): Vec3 {
	val element = get(key) ?: return default
	if (element.isJsonPrimitive && element.asJsonPrimitive.isNumber) {
		return Vec3(0.0, element.asDouble, 0.0)
	}
	val array = element as? JsonArray ?: return default
	if (array.size() < 3) return default
	return Vec3(array[0].asDouble, array[1].asDouble, array[2].asDouble)
}

internal fun JsonArray.getOrNull(index: Int): JsonElement? = if (index < size()) get(index) else null
