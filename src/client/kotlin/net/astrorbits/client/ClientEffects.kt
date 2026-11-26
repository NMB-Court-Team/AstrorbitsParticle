package net.astrorbits.client

import net.astrorbits.AstrorbitsParticle
import net.astrorbits.math.HashRandom
import net.astrorbits.math.Streams
import net.astrorbits.model.EffectDefinition
import net.astrorbits.model.Orientation
import net.astrorbits.model.SpawnContext
import net.astrorbits.model.SpriteVariation
import net.astrorbits.model.SubEffectTrigger
import net.astrorbits.model.Trail
import net.astrorbits.model.TrailMode
import net.astrorbits.net.EffectClearPayload
import net.astrorbits.net.EffectHandshakePayload
import net.astrorbits.net.EffectImpactPayload
import net.astrorbits.net.EffectStartPayload
import net.astrorbits.net.EffectStopPayload
import net.astrorbits.net.PROTOCOL_VERSION
import net.astrorbits.net.RNG_VERSION
import net.astrorbits.particle.EffectAnchorOptions
import net.astrorbits.style.BoundEffect
import net.astrorbits.style.EffectBinder
import net.astrorbits.style.ParticleBuffer
import net.astrorbits.style.Rain
import net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking
import it.unimi.dsi.fastutil.ints.Int2IntOpenHashMap
import it.unimi.dsi.fastutil.ints.Int2ObjectOpenHashMap
import it.unimi.dsi.fastutil.floats.FloatArrayList
import it.unimi.dsi.fastutil.longs.Long2FloatOpenHashMap
import it.unimi.dsi.fastutil.longs.Long2IntOpenHashMap
import net.minecraft.client.Minecraft
import net.minecraft.client.multiplayer.ClientLevel
import net.minecraft.core.BlockPos
import net.minecraft.core.Direction
import net.minecraft.network.chat.Component
import net.minecraft.world.level.ClipContext
import net.minecraft.world.phys.AABB
import net.minecraft.world.phys.BlockHitResult
import net.minecraft.world.phys.HitResult
import net.minecraft.world.phys.Vec3
import net.minecraft.world.phys.shapes.CollisionContext
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.sin
import kotlin.math.sqrt

/** 每 tick 最多检查的采样点数量，只是步长基准，不是上报上限。 */
private const val IMPACT_CHECKS_PER_TICK = 128
private const val MAX_LOOP_LOOKBACK = 8

/** 单特效轨迹粒子硬上限；超出时截断较早的段，避免一帧写出几十万颗粒子。 */
private const val MAX_TRAIL_PARTICLES = 16384

/** 单个特效同时存在的溅射粒子上限；超出时环形覆盖最早的粒子。 */
private const val MAX_SPLASH_PARTICLES = 512

private const val SPLASH_GRAVITY = -6f

/** 轨迹扩散用 JITTER 流的高位 draw，避开样式自己的随机取用。 */
private const val TRAIL_SPREAD_DRAW = 1000

class ClientEffect(
	val id: Long,
	val bound: BoundEffect,
	val seed: Long,
	val origin: Vec3,
	val scale: Float,
	private val baseAge: Float,
	private val startGameTime: Long,
	private val viewYaw: Float,
	private val viewPitch: Float,
) {

	private val splash = bound.splash
	val buffer = ParticleBuffer(splash != null)
	private val impactBuffer = ParticleBuffer()
	/** 上一 tick 的采样结果，用来给碰撞点算速度。 */
	private val impactPrevBuffer = ParticleBuffer()
	private val impactPrevCycle = ParticleBuffer()
	private val impactPrevIndex = HashMap<Int, Int>()

	/** 周期采样暂存：渲染与客户端 tick 各一份，避免两个线程写同一组数组。 */
	private val renderCycle = ParticleBuffer(splash != null)
	private val impactCycle = ParticleBuffer()

	/** 轨迹采样暂存：历史年龄的样式输出先写这里，再按段追加到 [buffer]。 */
	private val trailScratch = ParticleBuffer(splash != null)
	private val trailCycle = ParticleBuffer(splash != null)


	private var impactReportTick: Long = Long.MIN_VALUE
	/** 本 tick 已上报过的方块，避免同一格被多颗粒子重复上报。 */
	private val impactReportedBlocks = HashSet<Long>()
	val cullBox: AABB = AABB(origin, origin).inflate(
		(bound.radius * scale + bound.definition.visibility.boundsPadding).toDouble(),
	)

	private val playScale: Float =
		bound.definition.timeScale * if (bound.definition.reverse) -1f else 1f

	/** 循环时回溯的周期数：寿命上界覆盖的周期数，至少 1，上限 [MAX_LOOP_LOOKBACK]。 */
	private val loopLookback: Int = run {
		val emission = bound.emission
		val lifespan = emission.lifetime * (1f + abs(emission.lifetimeJitter))
		ceil(lifespan.coerceAtLeast(0f) / bound.duration).toInt().coerceIn(1, MAX_LOOP_LOOKBACK)
	}

	private val cyclesForward: Boolean =
		bound.definition.loop && bound.style.cyclicEmission && playScale >= 0f

	/** 单周期最多产出的源粒子数；一个发射序号拆成多颗粒子的样式由样式自己给出。 */
	private val sourcePerCycle: Int = bound.style.particleCapacity(bound)

	/** 单帧源粒子数上界，含正向循环回溯的周期。 */
	private val sourceMaxParticles: Int =
		(sourcePerCycle.toLong() * (if (cyclesForward) loopLookback.toLong() + 1L else 1L))
			.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()

	private val trail: Trail? = bound.trail

	/** 轨迹 RGB；0 表示沿用历史采样里的颜色。 */
	private val trailColor: Int = bound.trailColor

	/** 请求的轨迹段数；单特效轨迹总量超过 [MAX_TRAIL_PARTICLES] 时从较早的段截断。 */
	private val trailCap: Int = trail?.cap ?: 0

	private val trailMaxParticles: Int =
		minOf(sourceMaxParticles.toLong() * trailCap, MAX_TRAIL_PARTICLES.toLong()).toInt()

	private val trailSizeMul = FloatArray(trailCap + 1)
	private val trailAlphaMul = FloatArray(trailCap + 1)

	/** 源粒子 id 到当前缓冲槽位；重复 id 取最后一次出现。 */
	private val trailSourceIndex = Int2IntOpenHashMap().apply { defaultReturnValue(-1) }
	private var trailPrevX = FloatArray(0)
	private var trailPrevY = FloatArray(0)
	private var trailPrevZ = FloatArray(0)
	private var trailAccum = FloatArray(0)
	private var trailEmitted = IntArray(0)
	private var trailActive = BooleanArray(0)
	private var trailSeen = IntArray(0)
	private val trailOffset = FloatArray(3)
	private var trailReserved = false

	// spawn 模式的子粒子：环形缓冲，按发射顺序先进先出，寿命相同因此也按顺序死亡。
	private var childCapacity = 0
	private var childCount = 0
	private var childHead = 0
	private var childX = FloatArray(0)
	private var childY = FloatArray(0)
	private var childZ = FloatArray(0)
	private var childVX = FloatArray(0)
	private var childVY = FloatArray(0)
	private var childVZ = FloatArray(0)
	private var childAge = FloatArray(0)
	private var childSize = FloatArray(0)
	private var childAlpha = FloatArray(0)
	private var childArgb = IntArray(0)
	private var childKeys = LongArray(0)
	private var childCycles = IntArray(0)
	private var childSourceKeys = LongArray(0)
	private var childSourceCycles = IntArray(0)
	private var childNext = FloatArray(0)
	private var childSrcX = FloatArray(0)
	private var childSrcY = FloatArray(0)
	private var childSrcZ = FloatArray(0)
	private var childSrcAge = FloatArray(0)
	private var childOrdinal = IntArray(0)
	private var childLastAge = Float.NaN

	private var splashSample = ParticleBuffer(true)
	private var previousSplashSample = ParticleBuffer(true)
	private val splashCycle = ParticleBuffer(true)
	private val previousSplashIndex = Int2ObjectOpenHashMap<Long2IntOpenHashMap>()
	private val impactsByCycle = Int2ObjectOpenHashMap<Long2FloatOpenHashMap>()
	private val splashContacts = FloatArrayList()
	private val reportsSplash = bound.definition.subEffects.any { it.trigger == SubEffectTrigger.IMPACT }
	private var previousSplashTick = Long.MIN_VALUE
	private val splashX = FloatArray(if (splash != null) MAX_SPLASH_PARTICLES else 0)
	private val splashY = FloatArray(if (splash != null) MAX_SPLASH_PARTICLES else 0)
	private val splashZ = FloatArray(if (splash != null) MAX_SPLASH_PARTICLES else 0)
	private val splashVX = FloatArray(if (splash != null) MAX_SPLASH_PARTICLES else 0)
	private val splashVY = FloatArray(if (splash != null) MAX_SPLASH_PARTICLES else 0)
	private val splashVZ = FloatArray(if (splash != null) MAX_SPLASH_PARTICLES else 0)
	private val splashSpawn = LongArray(if (splash != null) MAX_SPLASH_PARTICLES else 0)
	private val splashActive = BooleanArray(if (splash != null) MAX_SPLASH_PARTICLES else 0)
	private var splashCursor = 0
	private var splashSerial = 0
	private var splashKeep = BooleanArray(0)

	private var stopped = false
	private var stopAge = 0f
	private var stopScaled = 0f
	private var stopCycle = 0L
	private var stopPhase = 0f
	private var stopContinuation = 0f
	private var birthKeep = BooleanArray(0)

	/** 停止发射后最多还要等多久：取粒子寿命上界、轨迹跨度与溅射寿命。 */
	private val stopTail: Float = run {
		val trailSpan = when {
			trail == null -> 0f
			trail.mode == TrailMode.TIME -> trailCap * trail.interval
			trail.mode == TrailMode.SPAWN -> trail.spawnLife
			else -> 0f
		}
		val splashSpan = splash?.life ?: 0f
		(bound.emission.lifetime * (1f + abs(bound.emission.lifetimeJitter)))
			.coerceAtLeast(0.05f)
			.plus(trailSpan)
			.plus(splashSpan)
			.div(abs(playScale).coerceAtLeast(0.01f))
	}

	init {
		var size = 1f
		var alpha = 1f
		val trail = this.trail
		for (segment in 1..trailCap) {
			size *= trail?.sizeScale ?: 1f
			alpha *= trail?.alphaScale ?: 1f
			trailSizeMul[segment] = size
			trailAlphaMul[segment] = alpha
		}
	}

	/** 单帧最多产出的粒子数（含轨迹），缓冲区按它预分配。 */
	val maxParticles: Int = sourceMaxParticles + trailMaxParticles +
		if (splash != null) MAX_SPLASH_PARTICLES else 0

	/**
	 * 计入全局粒子预算的数量：轨迹是源粒子的绘制延伸，单独走 [ModConfig.maxVisibleTrailParticles]，
	 * 不开轨迹时与原值一致，开了也不会挤掉别的特效。
	 */
	val budgetParticles: Int = sourceMaxParticles + if (splash != null) MAX_SPLASH_PARTICLES else 0

	/** 轨迹段的抽稀步长，由渲染层按轨迹预算逐帧设置。 */
	var trailDrawStride: Int = 1

	/** `orientation=view` 且触发时带方向时才旋转，避免世界朝向的特效多算一遍。 */
	private val rotates: Boolean = bound.definition.orientation == Orientation.VIEW &&
		(viewYaw != 0f || viewPitch != 0f)

	private val cosYaw: Float = cos(Math.toRadians(viewYaw.toDouble())).toFloat()
	private val sinYaw: Float = sin(Math.toRadians(viewYaw.toDouble())).toFloat()
	private val cosPitch: Float = cos(Math.toRadians(viewPitch.toDouble())).toFloat()
	private val sinPitch: Float = sin(Math.toRadians(viewPitch.toDouble())).toFloat()

	/** 返回本 tick 的碰撞位置、速度和法线，按 [EffectImpactPayload.POINT_FLOATS] 打包。 */
	fun collectImpacts(level: ClientLevel): FloatArray {
		if (splash != null) return splashContacts.toFloatArray()
		val now = level.gameTime.toLong()
		if (now != impactReportTick) {
			impactReportTick = now
			impactReportedBlocks.clear()
		}
		val age = ageAt(level.gameTime, 0f)
		sampleInto(impactBuffer, impactCycle, age, false)
		if (impactBuffer.count == 0) return EMPTY_POINTS
		// 前一 tick 的位置：用来算粒子速度，以及推断撞到的是哪个面
		sampleInto(impactPrevBuffer, impactPrevCycle, (age - 0.05f).coerceAtLeast(0f), false)
		impactPrevIndex.clear()
		var p = 0
		while (p < impactPrevBuffer.count) {
			impactPrevIndex[impactPrevBuffer.ids[p]] = p
			p++
		}
		val points = ArrayList<Float>(IMPACT_CHECKS_PER_TICK * EffectImpactPayload.POINT_FLOATS)
		val step = (impactBuffer.count / IMPACT_CHECKS_PER_TICK).coerceAtLeast(1)
		var i = 0
		while (i < impactBuffer.count) {
			val pos = BlockPos.containing(
				impactBuffer.x[i].toDouble(), impactBuffer.y[i].toDouble(), impactBuffer.z[i].toDouble(),
			)
			if (level.isLoaded(pos) && level.getBlockState(pos).isSolid && impactReportedBlocks.add(pos.asLong())) {
				points += impactBuffer.x[i]
				points += impactBuffer.y[i]
				points += impactBuffer.z[i]
				val prev = impactPrevIndex[impactBuffer.ids[i]]
				var vx = 0f
				var vy = 0f
				var vz = 0f
				if (prev != null && prev < impactPrevBuffer.count) {
					vx = (impactBuffer.x[i] - impactPrevBuffer.x[prev]) / 0.05f
					vy = (impactBuffer.y[i] - impactPrevBuffer.y[prev]) / 0.05f
					vz = (impactBuffer.z[i] - impactPrevBuffer.z[prev]) / 0.05f
				}
				points += vx
				points += vy
				points += vz
				// 法线取速度反方向的主轴：下落撞地得到 (0,1,0)，撞墙得到水平面法线
				val ax = abs(vx)
				val ay = abs(vy)
				val az = abs(vz)
				when {
					ax < 1e-4f && ay < 1e-4f && az < 1e-4f -> { points += 0f; points += 1f; points += 0f }
					ay >= ax && ay >= az -> { points += 0f; points += (if (vy < 0f) 1f else -1f); points += 0f }
					ax >= az -> { points += (if (vx < 0f) 1f else -1f); points += 0f; points += 0f }
					else -> { points += 0f; points += 0f; points += (if (vz < 0f) 1f else -1f) }
				}
			}
			i += step
		}
		return points.toFloatArray()
	}

	fun ageAt(gameTime: Long, partialTick: Float): Float =
		baseAge + ((gameTime - startGameTime).coerceAtLeast(0L) + partialTick) / 20f

	/**
	 * 停止发射：当前年龄之后的出生被过滤，已有粒子按各自寿命继续运行。
	 * 循环特效固定在停止时的周期，不再进入新周期。
	 */
	fun stop(gameTime: Long) {
		if (stopped) return
		stopped = true
		stopAge = ageAt(gameTime, 0f)
		stopScaled = stopAge * playScale
		val duration = bound.duration
		if (bound.definition.loop && cyclesForward && playScale > 0f) {
			stopCycle = floor(stopScaled / duration).toLong()
			stopPhase = stopScaled - stopCycle * duration
		} else if (bound.definition.loop) {
			val wrapped = stopScaled % duration
			stopPhase = if (wrapped < 0f) wrapped + duration else wrapped
			stopContinuation = stopPhase
		} else {
			stopPhase = if (playScale < 0f) {
				(duration + stopScaled).coerceIn(0f, duration)
			} else {
				stopScaled
			}
			stopContinuation = stopPhase
		}
	}

	fun expired(gameTime: Long): Boolean {
		val age = ageAt(gameTime, 0f)
		if (stopped) return age >= stopAge + stopTail
		if (!bound.definition.loop && age >= bound.duration) {
			// 服务端结束包可能晚一帧到达；本地先进入停止状态，避免整批粒子在 duration 处被切掉。
			stop(gameTime)
			return false
		}
		return false
	}

	@Synchronized
	fun tickSplash(level: ClientLevel) {
		if (splash == null) return
		val gameTime = level.gameTime
		if (gameTime == previousSplashTick) return
		val age = ageAt(gameTime, 0f)
		if (stopped) sampleStoppedInto(splashSample, splashCycle, age)
		else sampleRawInto(splashSample, splashCycle, age)
		splashContacts.clear()
		previousSplashIndex.values.forEach { it.clear() }
		if (previousSplashTick == gameTime - 1L) {
			for (i in 0 until previousSplashSample.count) {
				val cycle = previousSplashSample.cycles[i]
				val index = previousSplashIndex.getOrPut(cycle) {
					Long2IntOpenHashMap().apply { defaultReturnValue(-1) }
				}
				index.putIfAbsent(passKey(previousSplashSample, i), i)
			}
		}
		val scaleFactor = if (abs(scale) > 1e-4f) scale else 1f
		for (i in 0 until splashSample.count) {
			val cycle = splashSample.cycles[i]
			val key = passKey(splashSample, i)
			if (i > 0 && splashSample.cycles[i - 1] == cycle && passKey(splashSample, i - 1) == key) continue
			val hits = impactsByCycle[cycle]
			if (hits != null && hits.containsKey(key)) {
				hits.put(key, age)
				continue
			}
			val target = worldPosition(splashSample, i, scaleFactor)
			val previous = previousSplashIndex[cycle]?.get(key) ?: -1
			val from = if (previous >= 0 && !wrappedSideways(previous, i)) {
				worldPosition(previousSplashSample, previous, scaleFactor)
			} else null
			val hit = splashHit(level, target, from) ?: continue
			impactsByCycle.getOrPut(cycle) { Long2FloatOpenHashMap() }.put(key, age)
			val location = hit.location
			spawnSplash(location.x, location.y, location.z, gameTime, scaleFactor)
			if (reportsSplash) {
				val velocity = from?.let { target.subtract(it).scale(20.0) } ?: Vec3.ZERO
				val direction = hit.direction
				splashContacts.add(location.x.toFloat())
				splashContacts.add(location.y.toFloat())
				splashContacts.add(location.z.toFloat())
				splashContacts.add(velocity.x.toFloat())
				splashContacts.add(velocity.y.toFloat())
				splashContacts.add(velocity.z.toFloat())
				splashContacts.add(direction.stepX.toFloat())
				splashContacts.add(direction.stepY.toFloat())
				splashContacts.add(direction.stepZ.toFloat())
			}
		}
		previousSplashIndex.values.removeIf { it.isEmpty() }
		val cutoff = age - collisionHistory - 0.1f
		val cycles = impactsByCycle.values.iterator()
		while (cycles.hasNext()) {
			val hits = cycles.next()
			val ages = hits.values.iterator()
			while (ages.hasNext()) if (ages.nextFloat() < cutoff) ages.remove()
			if (hits.isEmpty()) cycles.remove()
		}
		val consumed = previousSplashSample
		previousSplashSample = splashSample
		splashSample = consumed
		previousSplashTick = gameTime
	}

	private val collisionHistory: Float = trail?.let {
		when (it.mode) {
			TrailMode.TIME -> trailCap * it.interval
			TrailMode.DISTANCE -> it.lag
			TrailMode.SPAWN -> it.spawnLife
		}
	} ?: 0f

	private fun splashHit(level: ClientLevel, target: Vec3, from: Vec3?): BlockHitResult? {
		val pos = BlockPos.containing(target)
		if (!level.isLoaded(pos)) return null
		if (from != null && from.distanceToSqr(target) > 1e-8 && level.isLoaded(BlockPos.containing(from))) {
			val hit = level.clip(ClipContext(from, target, ClipContext.Block.COLLIDER, ClipContext.Fluid.NONE, CollisionContext.empty()))
			if (hit.type == HitResult.Type.BLOCK) return hit
		}
		if (!level.getBlockState(pos).isSolid) return null
		var top = pos
		var above = top.above()
		var depth = 0
		while (depth < 4 && level.getBlockState(above).isSolid) {
			top = above
			above = top.above()
			depth++
		}
		return BlockHitResult(Vec3(target.x, top.y + 1.0, target.z), Direction.UP, top, true)
	}

	private fun wrappedSideways(previous: Int, index: Int): Boolean {
		val rain = bound.styleParams as? Rain.Params ?: return false
		if (!rain.wrap) return false
		val dx = abs(splashSample.x[index] - previousSplashSample.x[previous])
		val dz = abs(splashSample.z[index] - previousSplashSample.z[previous])
		return (rain.area.x > 1e-4 && dx > rain.area.x * 0.5) ||
			(rain.area.z > 1e-4 && dz > rain.area.z * 0.5)
	}

	private fun worldPosition(source: ParticleBuffer, index: Int, scaleFactor: Float): Vec3 {
		val dx = (source.x[index] - origin.x.toFloat()) * scaleFactor
		val dy = (source.y[index] - origin.y.toFloat()) * scaleFactor
		val dz = (source.z[index] - origin.z.toFloat()) * scaleFactor
		if (!rotates) return origin.add(dx.toDouble(), dy.toDouble(), dz.toDouble())
		val y = dy * cosPitch - dz * sinPitch
		val z = dy * sinPitch + dz * cosPitch
		return origin.add((dx * cosYaw - z * sinYaw).toDouble(), y.toDouble(), (dx * sinYaw + z * cosYaw).toDouble())
	}

	private fun passKey(source: ParticleBuffer, index: Int): Long =
		passKey(source.ids[index], source.passes[index])

	private fun passKey(id: Int, pass: Int): Long =
		(id.toLong() shl 32) or (pass.toLong() and 0xFFFFFFFFL)

	@Synchronized
	fun hasLanded(cycle: Int, id: Int, pass: Int): Boolean = impactsByCycle[cycle]?.containsKey(passKey(id, pass)) == true

	private fun spawnSplash(
		worldX: Double,
		worldY: Double,
		worldZ: Double,
		gameTime: Long,
		scaleFactor: Float,
	) {
		val splash = splash ?: return
		val localX = origin.x + (worldX - origin.x) / scaleFactor
		val localY = origin.y + (worldY - origin.y) / scaleFactor
		val localZ = origin.z + (worldZ - origin.z) / scaleFactor
		val serial = splashSerial++
		var n = 0
		while (n < splash.count) {
			val angle = HashRandom.unit(seed, Streams.JITTER, serial, n * 4) * 2.0 * Math.PI
			val radial = splash.speed * (0.35f + 0.65f * HashRandom.unit(seed, Streams.JITTER, serial, n * 4 + 1))
			val up = splash.speed * (0.9f + 0.7f * HashRandom.unit(seed, Streams.JITTER, serial, n * 4 + 2))
			val slot = splashCursor
			splashCursor = (splashCursor + 1) % MAX_SPLASH_PARTICLES
			splashX[slot] = (localX + cos(angle) * 0.05).toFloat()
			splashY[slot] = localY.toFloat()
			splashZ[slot] = (localZ + sin(angle) * 0.05).toFloat()
			splashVX[slot] = (cos(angle) * radial / scaleFactor).toFloat()
			splashVY[slot] = up / scaleFactor
			splashVZ[slot] = (sin(angle) * radial / scaleFactor).toFloat()
			splashSpawn[slot] = gameTime
			splashActive[slot] = true
			n++
		}
	}

	private fun appendSplashes(out: ParticleBuffer, gameTime: Long, partialTick: Float) {
		val splash = splash ?: return
		val now = gameTime + partialTick
		var slot = 0
		while (slot < MAX_SPLASH_PARTICLES) {
			if (!splashActive[slot]) {
				slot++
				continue
			}
			val age = (now - splashSpawn[slot]) / 20f
			if (age < 0f || age >= splash.life) {
				splashActive[slot] = false
				slot++
				continue
			}
			val progress = age / splash.life
			val alpha = (1f - progress).coerceIn(0f, 1f)
			out.push(
				splashX[slot] + splashVX[slot] * age,
				splashY[slot] + splashVY[slot] * age + 0.5f * SPLASH_GRAVITY * age * age,
				splashZ[slot] + splashVZ[slot] * age,
				splash.size * (1f - 0.25f * age / splash.life),
				alpha,
				colorWithAlpha(splash.gradient?.at(progress) ?: splash.color, alpha),
				-1,
			)
			slot++
		}
	}

	@Synchronized
	fun sampleSourceInto(out: ParticleBuffer, cycle: ParticleBuffer, age: Float) {
		if (stopped) sampleStoppedInto(out, cycle, age)
		else sampleRawInto(out, cycle, age)
		hideCollided(out)
	}

	@Synchronized
	fun sample(gameTime: Long, partialTick: Float): ParticleBuffer {
		reserveTrailBuffers()
		sampleInto(buffer, renderCycle, ageAt(gameTime, partialTick), true)
		appendSplashes(buffer, gameTime, partialTick)
		return buffer
	}

	private fun hideCollided(out: ParticleBuffer) {
		if (impactsByCycle.isEmpty() || !out.trackPasses) return
		if (splashKeep.size < out.count) splashKeep = BooleanArray(maxOf(out.count, splashKeep.size * 2))
		var i = 0
		while (i < out.count) {
			splashKeep[i] = impactsByCycle[out.cycles[i]]?.containsKey(passKey(out, i)) != true
			i++
		}
		out.retain(splashKeep)
	}

	private fun sampleInto(out: ParticleBuffer, cycle: ParticleBuffer, age: Float, withTrail: Boolean) {
		if (stopped) {
			sampleStoppedInto(out, cycle, age)
		} else {
			sampleRawInto(out, cycle, age)
		}
		hideCollided(out)
		if (withTrail) appendTrails(out, age)
		if (rotates) rotate(out)
	}

	private fun sampleRawInto(out: ParticleBuffer, cycle: ParticleBuffer, age: Float) {
		val scaled = age * playScale
		if (!bound.definition.loop) {
			val sampleAge = if (playScale < 0f) {
				(bound.duration + scaled).coerceIn(0f, bound.duration)
			} else {
				scaled
			}
			out.reset(sourceMaxParticles)
			bound.style.sample(bound, origin, seed, sampleAge, out)
			return
		}
		if (!cyclesForward) {
			val wrapped = scaled % bound.duration
			out.reset(sourceMaxParticles)
			bound.style.sample(
				bound, origin, seed,
				if (wrapped < 0f) wrapped + bound.duration else wrapped,
				out,
			)
			if (out.trackPasses) out.cycles.fill(floor(scaled / bound.duration).toInt(), 0, out.count)
			return
		}
		val cycleIndex = floor(scaled / bound.duration).toLong()
		val phase = scaled - cycleIndex * bound.duration
		// 从最早可能存活的周期采到当前周期；样式按 local/life 过滤，缓冲区只留下还活着的粒子。
		out.reset(sourceMaxParticles)
		for (back in minOf(cycleIndex, loopLookback.toLong()).toInt() downTo 0) {
			cycle.reset(sourcePerCycle)
			bound.style.sample(bound, origin, seed, phase + back * bound.duration, cycle)
			if (cycle.trackPasses) cycle.cycles.fill((cycleIndex - back).toInt(), 0, cycle.count)
			out.append(cycle)
		}
	}

	/**
	 * 停止后的采样：循环特效只保留停止时周期及更早的存活粒子，不再进入新周期；
	 * 非循环特效按停止时刻的采样年龄继续推进，并过滤停止后才出生的粒子。
	 */
	private fun sampleStoppedInto(out: ParticleBuffer, cycle: ParticleBuffer, age: Float) {
		val scaled = age * playScale
		out.reset(sourceMaxParticles)
		if (bound.definition.loop && cyclesForward && playScale > 0f) {
			var cycleIndex = stopCycle
			val oldest = (stopCycle - loopLookback.toLong()).coerceAtLeast(0L)
			while (cycleIndex >= oldest) {
				val sampleAge = scaled - cycleIndex * bound.duration
				cycle.reset(sourcePerCycle)
				bound.style.sample(bound, origin, seed, sampleAge, cycle)
				if (cycle.trackPasses) cycle.cycles.fill(cycleIndex.toInt(), 0, cycle.count)
				retainBirths(cycle, if (cycleIndex == stopCycle) stopPhase else Float.POSITIVE_INFINITY)
				out.append(cycle)
				cycleIndex--
			}
			return
		}
		val sampleAge = stopContinuation + (age - stopAge) * playScale
		cycle.reset(sourcePerCycle)
		bound.style.sample(bound, origin, seed, sampleAge, cycle)
		if (cycle.trackPasses && bound.definition.loop) {
			cycle.cycles.fill(floor(stopScaled / bound.duration).toInt(), 0, cycle.count)
		}
		val cutoff = when {
			bound.definition.loop -> stopPhase
			playScale >= 0f -> stopPhase
			else -> Float.POSITIVE_INFINITY
		}
		retainBirths(cycle, cutoff)
		out.append(cycle)
	}

	/** 丢弃出生时间晚于 [cutoff] 的粒子；id 超出 count 时按发射序号 0 处理。 */
	private fun retainBirths(hist: ParticleBuffer, cutoff: Float) {
		if (cutoff == Float.POSITIVE_INFINITY) return
		if (birthKeep.size < hist.count) {
			birthKeep = BooleanArray(maxOf(hist.count, birthKeep.size * 2))
		}
		var i = 0
		while (i < hist.count) {
			val id = hist.ids[i]
			val index = if (id in 0 until bound.count) id else 0
			val birth = bound.style.birthAge(bound, seed, index)
			birthKeep[i] = birth <= cutoff + 1e-4f
			i++
		}
		hist.retain(birthKeep)
	}

	/** 预分配轨迹缓冲，避免逐帧扩容；关闭轨迹时不占额外内存。 */
	private fun reserveTrailBuffers() {
		if (trailReserved) return
		if (trailCap == 0 && splash == null) return
		buffer.reserve(maxParticles)
		renderCycle.reserve(sourceMaxParticles)
		if (trailCap > 0) {
			trailScratch.reserve(sourceMaxParticles)
			trailCycle.reserve(sourcePerCycle)
		}
		if (trail?.mode == TrailMode.SPAWN) reserveChildBuffers()
		if (splash != null) {
			splashSample.reserve(sourceMaxParticles)
			splashCycle.reserve(sourcePerCycle)
		}
		trailReserved = true
	}

	private fun appendTrails(out: ParticleBuffer, age: Float) {
		val trail = trail ?: return
		if (trailCap == 0) return
		// 停止后 distance 模式无法从历史事件恢复，直接不再追加；time 模式保留已有事件。
		if (stopped && trail.mode != TrailMode.TIME) return
		val sourceCount = out.count
		// distance 模式依赖当前源粒子；time 模式即使源粒子已经死光，也要让历史轨迹继续。
		if (trail.mode == TrailMode.DISTANCE && sourceCount == 0 && !stopped) return
		// 轨迹预算按单帧源粒子上限计算，不随当前存活数下降而截断或抽稀。
		val baseCount = sourceMaxParticles
		// 源粒子 + 每颗最多 trailCap 段；单特效轨迹总量另有硬上限。
		if (trail.mode == TrailMode.SPAWN) {
			appendSpawnTrails(out, age)
			return
		}
		val limit = baseCount + minOf(baseCount * trailCap, MAX_TRAIL_PARTICLES)
		if (trail.mode == TrailMode.DISTANCE) {
			appendDistanceTrails(out, age, sourceCount, limit)
		} else {
			appendTimeTrails(out, age, sourceCount, baseCount, limit)
		}
	}

	/** 时间模式：按 age - k*interval 逐段采样，位置取自历史时刻。 */
	private fun reserveChildBuffers() {
		if (childCapacity > 0) return
		val capacity = minOf(sourceMaxParticles.toLong() * trailCap, MAX_TRAIL_PARTICLES.toLong()).toInt()
			.coerceAtLeast(1)
		childCapacity = capacity
		childX = FloatArray(capacity)
		childY = FloatArray(capacity)
		childZ = FloatArray(capacity)
		childVX = FloatArray(capacity)
		childVY = FloatArray(capacity)
		childVZ = FloatArray(capacity)
		childAge = FloatArray(capacity)
		childSize = FloatArray(capacity)
		childAlpha = FloatArray(capacity)
		childArgb = IntArray(capacity)
		if (splash != null) {
			childKeys = LongArray(capacity)
			childCycles = IntArray(capacity)
		}
		childNext = FloatArray(sourceMaxParticles.coerceAtLeast(1)) { Float.NaN }
		if (splash != null) {
			childSourceKeys = LongArray(childNext.size)
			childSourceCycles = IntArray(childNext.size)
		}
		childSrcX = FloatArray(childNext.size)
		childSrcY = FloatArray(childNext.size)
		childSrcZ = FloatArray(childNext.size)
		childSrcAge = FloatArray(childNext.size) { Float.NaN }
		childOrdinal = IntArray(childNext.size)
	}

	/**
	 * spawn 模式：源粒子每过 `interval` 向外抛一颗子粒子，子粒子有自己的速度、重力与寿命，
	 * 之后不再跟随源粒子。按帧推进，不做历史重采样。
	 */
	private fun appendSpawnTrails(out: ParticleBuffer, age: Float) {
		val trail = trail ?: return
		if (childCapacity == 0) reserveChildBuffers()
		val life = trail.spawnLife
		val interval = trail.interval.coerceAtLeast(0.01f)
		val rewound = childLastAge.isNaN() || age + 1e-4f < childLastAge
		if (rewound) {
			childCount = 0
			childHead = 0
			childNext.fill(Float.NaN)
			childSrcAge.fill(Float.NaN)
		}
		val dt = if (rewound) 0f else (age - childLastAge).coerceIn(0f, 0.25f)
		childLastAge = age

		// 1) 发射：每颗源粒子按间隔补齐，单帧最多补几颗，避免卡顿后一次爆量。
		val sourceCount = minOf(out.count, childNext.size)
		var slot = 0
		while (slot < sourceCount) {
			val sx = out.x[slot]
			val sy = out.y[slot]
			val sz = out.z[slot]
			if (splash != null) {
				val key = passKey(out, slot)
				val cycle = out.cycles[slot]
				if (childSourceKeys[slot] != key || childSourceCycles[slot] != cycle) {
					childSrcAge[slot] = Float.NaN
					childNext[slot] = Float.NaN
					childSourceKeys[slot] = key
					childSourceCycles[slot] = cycle
				}
			}
			val prevAge = childSrcAge[slot]
			var vx = 0f
			var vy = 0f
			var vz = 0f
			if (!prevAge.isNaN() && dt > 1e-5f) {
				val inv = 1f / dt
				vx = (sx - childSrcX[slot]) * inv
				vy = (sy - childSrcY[slot]) * inv
				vz = (sz - childSrcZ[slot]) * inv
			}
			childSrcX[slot] = sx
			childSrcY[slot] = sy
			childSrcZ[slot] = sz
			childSrcAge[slot] = age
			var next = childNext[slot]
			if (next.isNaN()) {
				next = age
			}
			var guard = 0
			while (next <= age && guard < 4) {
				spawnChild(trail, slot, sx, sy, sz, vx, vy, vz, out.argb[slot], out.size[slot], out.alpha[slot])
				next += interval
				guard++
			}
			childNext[slot] = if (next <= age) age + interval else next
			slot++
		}

		// 2) 推进：先积分，再从队头弹出到期（同寿命同顺序，队头最先到期）
		val g = trail.gravity
		val damp = if (trail.drag > 0f) exp(-trail.drag * dt) else 1f
		var walk = 0
		while (walk < childCount) {
			val index = (childHead + walk) % childCapacity
			if (splash != null && impactsByCycle[childCycles[index]]?.containsKey(childKeys[index]) == true) {
				childAge[index] = life
				walk++
				continue
			}
			childAge[index] += dt
			childVX[index] = (childVX[index]) * damp
			childVY[index] = (childVY[index] + g * dt) * damp
			childVZ[index] = (childVZ[index]) * damp
			childX[index] += childVX[index] * dt
			childY[index] += childVY[index] * dt
			childZ[index] += childVZ[index] * dt
			walk++
		}
		while (childCount > 0 && childAge[childHead % childCapacity] >= life) {
			childHead++
			childCount--
		}

		// 3) 追加到输出缓冲
		var i = 0
		val limit = sourceMaxParticles + minOf(sourceMaxParticles * trailCap, MAX_TRAIL_PARTICLES)
		while (i < childCount && out.count < limit) {
			val index = (childHead + i) % childCapacity
			if (childAge[index] >= life) {
				i++
				continue
			}
			val u = (childAge[index] / life).coerceIn(0f, 1f)
			val size = childSize[index] * (1f + (trail.sizeScale - 1f) * u)
			val alpha = childAlpha[index] * (1f + (trail.alphaScale - 1f) * u)
			if (alpha > 0.004f) {
				out.push(
					childX[index], childY[index], childZ[index],
					size, alpha,
					colorWithAlpha(trailColorOr(childArgb[index], u), alpha),
					-1,
				)
			}
			i++
		}
	}

	private fun spawnChild(
		trail: Trail,
		slot: Int,
		x: Float, y: Float, z: Float,
		vx: Float, vy: Float, vz: Float,
		argb: Int, size: Float, alpha: Float,
	) {
		if (childCapacity == 0) return
		if (childCount >= childCapacity) {
			childHead++
			childCount--
		}
		val index = (childHead + childCount) % childCapacity
		if (splash != null) {
			childKeys[index] = childSourceKeys[slot]
			childCycles[index] = childSourceCycles[slot]
		}
		val ordinal = childOrdinal[slot]++
		val key = slot * 4096 + ordinal
		val dx = HashRandom.signed(seed, Streams.DIR, key, 0)
		val dy = HashRandom.signed(seed, Streams.DIR, key, 1)
		val dz = HashRandom.signed(seed, Streams.DIR, key, 2)
		val length = sqrt(dx * dx + dy * dy + dz * dz).coerceAtLeast(1e-4f)
		val jitter = HashRandom.signed(seed, Streams.SPEED, key, 0)
		val speed = (trail.speed + trail.spread * jitter).coerceAtLeast(0f) / length
		childX[index] = x
		childY[index] = y
		childZ[index] = z
		childVX[index] = dx * speed + vx * trail.inherit
		childVY[index] = dy * speed + vy * trail.inherit
		childVZ[index] = dz * speed + vz * trail.inherit
		childAge[index] = 0f
		childSize[index] = size
		childAlpha[index] = alpha
		childArgb[index] = argb
		childCount++
	}

	private fun appendTimeTrails(
		out: ParticleBuffer,
		age: Float,
		sourceCount: Int,
		strideBase: Int,
		limit: Int,
	) {
		val trail = trail ?: return
		if (trail.drift > 0f) {
			appendDriftingTrails(out, age, strideBase, limit)
			return
		}
		if (trail.spread > 0f) indexSource(out, sourceCount)
		var segment = 1
		val segmentStride = trailDrawStride.coerceAtLeast(1)
		while (segment <= trailCap) {
			if (segmentStride > 1 && segment % segmentStride != 0) {
				segment++
				continue
			}
			val pastAge = age - segment * trail.interval
			// 非循环特效没有负年龄的历史；循环特效用周期回溯，允许 pastAge < 0。
			if (!bound.definition.loop && pastAge <= 0f) break
			// 停止后只保留停止时刻之前已经发射的轨迹，不再生成新的事件。
			if (stopped && pastAge > stopAge) {
				segment++
				continue
			}
			sampleRawInto(trailScratch, trailCycle, pastAge)
			hideCollided(trailScratch)
			if (trailScratch.count > 0) {
				val stride = ((trailScratch.count + strideBase - 1) / strideBase).coerceAtLeast(1)
				appendSegment(
					out, trailScratch, segment, stride,
					trail.spread * segment / trailCap, limit,
				)
				if (out.count >= limit) break
			}
			segment++
		}
	}

	/**
	 * 有 `drift` 时按固定发射时刻取历史位置：轨迹粒子出生后不再跟随源粒子速度，
	 * 而是沿各自的随机方向按 `drift` 飘散。事件按 `interval` 对齐，旧事件逐渐长大并消失。
	 */
	private fun appendDriftingTrails(out: ParticleBuffer, age: Float, sourceCount: Int, limit: Int) {
		val trail = trail ?: return
		val step = trail.interval
		if (step <= 0f) return
		val rawLatest = floor((age / step + 1e-4f).toDouble()).toLong()
		// 停止后不产生新事件，最多保留停止时刻及之前的发射事件。
		val latest = if (stopped) {
			minOf(rawLatest, floor((stopAge / step + 1e-4f).toDouble()).toLong())
		} else {
			rawLatest
		}
		val oldest = (rawLatest - trailCap + 1L).coerceAtLeast(0L)
		var eventId = latest
		var visited = 0L
		val eventStride = trailDrawStride.coerceAtLeast(1)
		while (eventId >= oldest && out.count < limit) {
			visited++
			if (eventStride > 1 && visited % eventStride != 0L) {
				eventId--
				continue
			}
			val eventAge = age - eventId * step
			val segment = ((eventAge / step).toInt() + 1).coerceIn(1, trailCap)
			sampleRawInto(trailScratch, trailCycle, eventId * step)
			hideCollided(trailScratch)
			if (trailScratch.count > 0) {
				val stride = ((trailScratch.count + sourceCount - 1) / sourceCount).coerceAtLeast(1)
				appendDriftSegment(
					out, trailScratch, eventId, eventAge, segment, stride, limit,
				)
				if (out.count >= limit) break
			}
			eventId--
		}
	}

	private fun appendDriftSegment(
		out: ParticleBuffer,
		hist: ParticleBuffer,
		eventId: Long,
		eventAge: Float,
		segment: Int,
		stride: Int,
		limit: Int,
	) {
		val trail = trail ?: return
		val sizeScale = trailSizeMul[segment]
		val alphaScale = trailAlphaMul[segment]
		val spreadRadius = trail.spread * (eventAge / (trailCap * trail.interval)).coerceIn(0f, 1f)
		val driftRadius = trail.drift * eventAge
		val eventKey = (eventId xor (eventId ushr 32)).toInt()
		var i = 0
		while (i < hist.count && out.count < limit) {
			val alpha = hist.alpha[i] * alphaScale
			if (alpha > 0.004f) {
				val id = hist.ids[i]
				val key = id xor eventKey
				driftDirection(key)
				val radius = spreadRadius + driftRadius
				out.push(
					hist.x[i] + trailOffset[0] * radius,
					hist.y[i] + trailOffset[1] * radius,
					hist.z[i] + trailOffset[2] * radius,
					hist.size[i] * sizeScale,
					alpha,
					colorWithAlpha(trailColorOr(hist.argb[i], trailProgress(segment)), alpha),
					id,
				)
			}
			i += stride
		}
	}

	/** 按 (粒子 id, 发射时刻) 生成稳定的随机飘散方向，写入 [trailOffset]。 */
	private fun driftDirection(key: Int) {
		var dx = HashRandom.signed(seed, Streams.JITTER, key, 3000)
		var dy = HashRandom.signed(seed, Streams.JITTER, key, 3001)
		var dz = HashRandom.signed(seed, Streams.JITTER, key, 3002)
		val length = sqrt(dx * dx + dy * dy + dz * dz)
		if (length < 1e-4f) {
			dx = 0f
			dy = 1f
			dz = 0f
		} else {
			dx /= length
			dy /= length
			dz /= length
		}
		trailOffset[0] = dx
		trailOffset[1] = dy
		trailOffset[2] = dz
	}

	/**
	 * 距离模式：从当前源粒子向过去逐步推进，沿每颗粒子自己的路径按 [Trail.distance] 取点。
	 * 采样次数固定为 `2 * cap`，回溯窗口由 [Trail.lag] 限制。
	 */
	private fun appendDistanceTrails(out: ParticleBuffer, age: Float, sourceCount: Int, limit: Int) {
		val trail = trail ?: return
		val probes = trailCap * 2
		val probe = trail.lag / probes
		if (probe <= 0f) return
		ensureTrailState(sourceMaxParticles)
		indexSource(out, sourceCount)
		var slot = 0
		while (slot < sourceCount) {
			trailPrevX[slot] = out.x[slot]
			trailPrevY[slot] = out.y[slot]
			trailPrevZ[slot] = out.z[slot]
			trailAccum[slot] = 0f
			trailEmitted[slot] = 0
			trailActive[slot] = true
			trailSeen[slot] = 0
			slot++
		}

		var stamp = 0
		var previousCycle = cycleIndex(age)
		var j = 1
		scan@ while (j <= probes && out.count < limit) {
			val pastAge = age - j * probe
			if (!bound.definition.loop && pastAge <= 0f) break
			val cycle = cycleIndex(pastAge)
			// 周期边界处同 id 的粒子属于另一个周期，链无法连续，直接停止本帧的跟踪。
			if (bound.definition.loop && cycle != previousCycle) {
				previousCycle = cycle
				var s = 0
				while (s < sourceCount) {
					trailActive[s] = false
					s++
				}
				j++
				continue@scan
			}
			previousCycle = cycle
			sampleRawInto(trailScratch, trailCycle, pastAge)
			hideCollided(trailScratch)
			stamp++

			var i = trailScratch.count - 1
			while (i >= 0) {
				val id = trailScratch.ids[i]
				val s = if (id >= 0) trailSourceIndex.get(id) else -1
				if (s >= 0 && s < sourceCount && trailActive[s] && trailSeen[s] != stamp &&
					(!out.trackPasses || (out.cycles[s] == trailScratch.cycles[i] && out.passes[s] == trailScratch.passes[i]))
				) {
					trailSeen[s] = stamp
					val cx = trailScratch.x[i]
					val cy = trailScratch.y[i]
					val cz = trailScratch.z[i]
					val dx = cx - trailPrevX[s]
					val dy = cy - trailPrevY[s]
					val dz = cz - trailPrevZ[s]
					val distance = sqrt(dx * dx + dy * dy + dz * dz)
					if (distance > 1e-6f) {
						val start = trailAccum[s]
						val end = start + distance
						var segment = trailEmitted[s]
						while (segment < trailCap) {
							val target = trail.distance * (segment + 1)
							if (target > end) break
							val u = ((target - start) / distance).coerceIn(0f, 1f)
							val px = trailPrevX[s] + dx * u
							val py = trailPrevY[s] + dy * u
							val pz = trailPrevZ[s] + dz * u
							val alpha = trailScratch.alpha[i] * trailAlphaMul[segment + 1]
							val drawSegment = trailDrawStride <= 1 || (segment + 1) % trailDrawStride == 0
							if (alpha > 0.004f && drawSegment) {
								var ox = 0f
								var oy = 0f
								var oz = 0f
								if (trail.spread > 0f) {
									lateralOffset(
										out, px, py, pz, id, segment + 1,
										trail.spread * (segment + 1) / trailCap,
									)
									ox = trailOffset[0]
									oy = trailOffset[1]
									oz = trailOffset[2]
								}
								out.push(
									px + ox, py + oy, pz + oz,
									trailScratch.size[i] * trailSizeMul[segment + 1],
									alpha,
									colorWithAlpha(trailColorOr(trailScratch.argb[i], trailProgress(segment + 1)), alpha),
									id,
								)
							}
							segment++
							if (out.count >= limit) {
								trailEmitted[s] = segment
								break@scan
							}
						}
						trailEmitted[s] = segment
						trailAccum[s] = end
					}
					trailPrevX[s] = cx
					trailPrevY[s] = cy
					trailPrevZ[s] = cz
				}
				i--
			}

			var s = 0
			while (s < sourceCount) {
				if (trailActive[s] && trailSeen[s] != stamp) trailActive[s] = false
				s++
			}
			j++
		}
	}

	private fun appendSegment(
		out: ParticleBuffer,
		hist: ParticleBuffer,
		segment: Int,
		stride: Int,
		spreadRadius: Float,
		limit: Int,
	) {
		val sizeScale = trailSizeMul[segment]
		val alphaScale = trailAlphaMul[segment]
		var i = 0
		while (i < hist.count && out.count < limit) {
			val alpha = hist.alpha[i] * alphaScale
			if (alpha > 0.004f) {
				var px = hist.x[i]
				var py = hist.y[i]
				var pz = hist.z[i]
				if (spreadRadius > 0f) {
					lateralOffset(out, px, py, pz, hist.ids[i], segment, spreadRadius)
					px += trailOffset[0]
					py += trailOffset[1]
					pz += trailOffset[2]
				}
				out.push(
					px, py, pz, hist.size[i] * sizeScale, alpha,
					colorWithAlpha(trailColorOr(hist.argb[i], trailProgress(segment)), alpha), hist.ids[i],
				)
			}
			i += stride
		}
	}

	private fun indexSource(out: ParticleBuffer, sourceCount: Int) {
		trailSourceIndex.clear()
		var i = 0
		while (i < sourceCount) {
			val id = out.ids[i]
			if (id >= 0) trailSourceIndex.put(id, i)
			i++
		}
	}

	/** 横向偏移：垂直于该源粒子当前的运动方向；查不到源粒子时退回水平面。 */
	private fun lateralOffset(
		out: ParticleBuffer,
		px: Float,
		py: Float,
		pz: Float,
		id: Int,
		segment: Int,
		radius: Float,
	) {
		val slot = if (id >= 0) trailSourceIndex.get(id) else -1
		var tx = 0f
		var ty = 0f
		var tz = 0f
		if (slot >= 0) {
			tx = out.x[slot] - px
			ty = out.y[slot] - py
			tz = out.z[slot] - pz
		}
		var e1x = 1f
		var e1y = 0f
		var e1z = 0f
		var e2x = 0f
		var e2y = 0f
		var e2z = 1f
		val length = sqrt(tx * tx + ty * ty + tz * tz)
		if (length > 1e-4f) {
			tx /= length
			ty /= length
			tz /= length
			val rx = if (abs(ty) < 0.9f) 0f else 1f
			val ry = if (abs(ty) < 0.9f) 1f else 0f
			var nx = ty * 0f - tz * ry
			var ny = tz * rx - tx * 0f
			var nz = tx * ry - ty * rx
			val nl = sqrt(nx * nx + ny * ny + nz * nz)
			if (nl > 1e-4f) {
				nx /= nl
				ny /= nl
				nz /= nl
				e1x = nx
				e1y = ny
				e1z = nz
				e2x = ty * nz - tz * ny
				e2y = tz * nx - tx * nz
				e2z = tx * ny - ty * nx
			}
		}
		val a = HashRandom.signed(seed, Streams.JITTER, id, TRAIL_SPREAD_DRAW + segment * 2)
		val b = HashRandom.signed(seed, Streams.JITTER, id, TRAIL_SPREAD_DRAW + segment * 2 + 1)
		val unit = sqrt(a * a + b * b)
		val scale = if (unit > 1e-4f) radius / unit else 0f
		trailOffset[0] = (e1x * a + e2x * b) * scale
		trailOffset[1] = (e1y * a + e2y * b) * scale
		trailOffset[2] = (e1z * a + e2z * b) * scale
	}

	private fun ensureTrailState(size: Int) {
		if (trailPrevX.size >= size) return
		val capacity = maxOf(size, 64)
		trailPrevX = FloatArray(capacity)
		trailPrevY = FloatArray(capacity)
		trailPrevZ = FloatArray(capacity)
		trailAccum = FloatArray(capacity)
		trailEmitted = IntArray(capacity)
		trailActive = BooleanArray(capacity)
		trailSeen = IntArray(capacity)
	}

	private fun cycleIndex(age: Float): Long =
		if (!bound.definition.loop) 0L else floor(age * playScale / bound.duration.toDouble()).toLong()

	private fun trailProgress(segment: Int): Float = (segment - 1).toFloat() / (trailCap - 1).coerceAtLeast(1)

	private fun trailColorOr(source: Int, progress: Float): Int =
		bound.trailGradient?.at(progress) ?: if (trailColor == 0) source else trailColor

	private fun colorWithAlpha(argb: Int, alpha: Float): Int {
		val byte = (alpha.coerceIn(0f, 1f) * 255f).toInt()
		return (argb and 0x00FFFFFF) or (byte shl 24)
	}

	/** 把局部坐标绕原点转到触发时的视线方向：先按 pitch 绕 X 轴，再按 yaw 绕 Y 轴。 */
	private fun rotate(out: ParticleBuffer) {
		val ox = origin.x.toFloat()
		val oy = origin.y.toFloat()
		val oz = origin.z.toFloat()
		var i = 0
		while (i < out.count) {
			val dx = out.x[i] - ox
			val dy = out.y[i] - oy
			val dz = out.z[i] - oz
			val y = dy * cosPitch - dz * sinPitch
			val z = dy * sinPitch + dz * cosPitch
			out.x[i] = ox + dx * cosYaw - z * sinYaw
			out.y[i] = oy + y
			out.z[i] = oz + dx * sinYaw + z * cosYaw
			i++
		}
	}

	/** 渲染用：`orientation=view` 时把样式给出的速度向量转到实际朝向。 */
	fun stretchVector(age: Float): Vec3? {
		val vector = bound.style.stretchVector(bound, age) ?: return null
		if (!rotates) return vector
		val y = vector.y * cosPitch - vector.z * sinPitch
		val z = vector.y * sinPitch + vector.z * cosPitch
		return Vec3(
			vector.x * cosYaw - z * sinYaw,
			y,
			vector.x * sinYaw + z * cosYaw,
		)
	}

	private companion object {
		val EMPTY_POINTS = FloatArray(0)
	}
}

object ClientEffects {
	private const val DEFINITION_CACHE_LIMIT = 64
	/** 本地生成的子特效上限（不经过服务端）。 */
	private const val MAX_LOCAL_EFFECTS = 64

	private val definitions = LinkedHashMap<Int, EffectDefinition>()
	private val boundCache = HashMap<Int, BoundEffect>()
	private val active = LinkedHashMap<Long, ClientEffect>()
	private var versionMatches: Boolean? = null
	/** 本地特效用的负数 id，与服务端下发的正数 id 错开。 */
	private var nextLocalId: Long = -1L
	/** 本地特效的父特效 id；父特效消失时一起清掉。 */
	private val localParents = HashMap<Long, Long?>()
	private data class TrailSource(val cycle: Int, val id: Int, val pass: Int)
	private val localTrailSources = HashMap<Long, TrailSource>()
	/** 每颗源粒子下一次可以抛轨迹特效的年龄。 */
	private val trailNextEmit = HashMap<Long, FloatArray>()

	fun handshake(payload: EffectHandshakePayload) {
		val protocolMatches = payload.protocolVersion == PROTOCOL_VERSION
		val rngMatches = payload.rngVersion == RNG_VERSION
		versionMatches = protocolMatches && rngMatches
		if (versionMatches == true) {
			AstrorbitsParticle.logger.info(
				"[net] handshake ok: protocol={}, rng={}, client protocol={}, rng={}",
				payload.protocolVersion, payload.rngVersion, PROTOCOL_VERSION, RNG_VERSION,
			)
			return
		}
		AstrorbitsParticle.logger.warn(
			"[net] handshake mismatch: server protocol={} rng={}, client protocol={} rng={}; dropping effects",
			payload.protocolVersion, payload.rngVersion, PROTOCOL_VERSION, RNG_VERSION,
		)
		active.clear()
		boundCache.clear()
		definitions.clear()
		Minecraft.getInstance().player?.sendSystemMessage(
			Component.literal(
				"AstrorbitsParticle 版本不一致：服务端协议 ${payload.protocolVersion}、随机 ${payload.rngVersion}，" +
					"客户端协议 ${PROTOCOL_VERSION}、随机 ${RNG_VERSION}。特效已停用。",
			),
		)
	}

	fun start(payload: EffectStartPayload) {
		if (versionMatches == false) {
			AstrorbitsParticle.logger.debug(
				"[effect] dropped id={}: version mismatch", payload.effectId,
			)
			return
		}
		val definition = resolveDefinition(payload) ?: return
		val context = SpawnContext(velocity = payload.velocity, normal = payload.normal)
		val bound = boundCache.getOrPut(payload.definitionHash) {
			val raw = EffectBinder.bind(definition, context).getOrElse {
				AstrorbitsParticle.logger.warn(
					"[effect] client rejected definition {}: {}", definition.style, it.message,
				)
				return
			}
			adjustLifetime(raw)
		}
		val baseAge = payload.elapsedTicks / 20f
		val effect = ClientEffect(
			id = payload.effectId,
			bound = bound,
			seed = payload.seed,
			origin = Vec3(payload.x.toDouble(), payload.y.toDouble(), payload.z.toDouble()),
			scale = payload.scale,
			baseAge = baseAge,
			startGameTime = Minecraft.getInstance().level?.gameTime ?: 0L,
			viewYaw = payload.viewYaw,
			viewPitch = payload.viewPitch,
		)
		active[payload.effectId] = effect
		AstrorbitsParticle.logger.info(
			"[effect] client start id={} style={} particles={} budget={} trail={}",
			payload.effectId, definition.style, bound.count, effect.maxParticles,
			bound.trail?.let { "${it.mode.name.lowercase()}:${it.cap}" } ?: "-",
		)
	}

	/** cycle 变体按贴图数量收紧寿命，让一轮换图结束即消失，颜色渐变也随之对齐。 */
	private fun adjustLifetime(bound: BoundEffect): BoundEffect {
		if (bound.appearance.spriteVariation != SpriteVariation.CYCLE) return bound
		val frames = SpriteVariants.count(bound.appearance.sprite)
		if (frames <= 1) return bound
		val lifetime = (frames * bound.appearance.spriteCycleTicks / 20f)
			.coerceAtMost(bound.duration)
		return if (lifetime < bound.emission.lifetime) bound.withLifetime(lifetime) else bound
	}

	fun stop(payload: EffectStopPayload) {
		if (!payload.fade) {
			payload.effectIds.forEach(active::remove)
			return
		}
		val gameTime = Minecraft.getInstance().level?.gameTime
		if (gameTime == null) {
			payload.effectIds.forEach(active::remove)
			return
		}
		payload.effectIds.forEach { active[it]?.stop(gameTime) }
	}

	fun clear(payload: EffectClearPayload) {
		active.clear()
		boundCache.clear()
		definitions.clear()
		localParents.clear()
		localTrailSources.clear()
		trailNextEmit.clear()
	}

	/**
	 * 客户端本地起一个特效，不经过服务端。内联子效果、轨迹这类“父定义里就写着”的效应用它，
	 * 省掉一次上报-广播的往返。数量受 [MAX_LOCAL_EFFECTS] 限制。
	 */
	fun playLocal(
		definition: EffectDefinition,
		origin: Vec3,
		seed: Long,
		scale: Float,
		context: SpawnContext,
		parentId: Long?,
	): Long? {
		if (localParents.size >= MAX_LOCAL_EFFECTS) return null
		val hash = definition.source.hashCode() * 31 + context.velocity.hashCode() * 31 + context.normal.hashCode()
		val bound = boundCache.getOrPut(hash) {
			val raw = EffectBinder.bind(definition, context).getOrElse {
				AstrorbitsParticle.logger.warn(
					"[effect] local bind failed for {}: {}", definition.style, it.message,
				)
				return null
			}
			adjustLifetime(raw)
		}
		val id = nextLocalId--
		val effect = ClientEffect(
			id = id,
			bound = bound,
			seed = seed,
			origin = origin,
			scale = scale,
			baseAge = 0f,
			startGameTime = Minecraft.getInstance().level?.gameTime ?: 0L,
			viewYaw = 0f,
			viewPitch = 0f,
		)
		active[id] = effect
		localParents[id] = parentId
		AstrorbitsParticle.logger.debug(
			"[effect] local start id={} style={} parent={}", id, definition.style, parentId,
		)
		return id
	}

	/**
	 * 轨迹写成嵌套定义时：每 `interval` 在源粒子当前位置起一个本地特效。
	 * 采到的源粒子落地后，移除由该次下落启动的本地特效。
	 */
	private fun tickTrailEffects(level: ClientLevel, effects: List<ClientEffect>) {
		for (effect in effects) {
			if (effect.id !in active) continue
			val trail = effect.bound.trail ?: continue
			val child = trail.effect ?: continue
			val age = effect.ageAt(level.gameTime, 0f)
			effect.sampleSourceInto(trailPositions, trailPositionsCycle, age)
			if (trailPositions.count == 0) continue
			val positions = trailPositions
			effect.sampleSourceInto(trailPrevious, trailPreviousCycle, (age - 0.05f).coerceAtLeast(0f))
			val previous = trailPrevious
			val next = trailNextEmit.getOrPut(effect.id) {
				FloatArray(effect.bound.count) { Float.NEGATIVE_INFINITY }
			}
			var p = 0
			while (p < previous.count) {
				previousIndex[previous.ids[p]] = p
				p++
			}
			for (i in 0 until positions.count) {
				val id = positions.ids[i]
				if (id < 0 || id >= next.size) continue
				if (age - next[id] < trail.interval) continue
				next[id] = age
				val world = Vec3(
					effect.origin.x + (positions.x[i] - effect.origin.x) * effect.scale,
					effect.origin.y + (positions.y[i] - effect.origin.y) * effect.scale,
					effect.origin.z + (positions.z[i] - effect.origin.z) * effect.scale,
				)
				val prevIndex = previousIndex[id] ?: -1
				val velocity = if (prevIndex in 0 until previous.count && previous.cycles[prevIndex] == positions.cycles[i] &&
					previous.passes[prevIndex] == positions.passes[i]
				) {
					Vec3(
						(positions.x[i] - previous.x[prevIndex]) / 0.05,
						(positions.y[i] - previous.y[prevIndex]) / 0.05,
						(positions.z[i] - previous.z[prevIndex]) / 0.05,
					)
				} else {
					Vec3.ZERO
				}
				val childId = playLocal(child, world, effect.seed xor i.toLong(), effect.scale, SpawnContext(velocity), effect.id)
				if (childId != null) localTrailSources[childId] = TrailSource(positions.cycles[i], id, positions.passes[i])
			}
			previousIndex.clear()
		}
	}

	private val previousIndex = HashMap<Int, Int>()
	private val trailPositions = ParticleBuffer(true)
	private val trailPositionsCycle = ParticleBuffer(true)
	private val trailPrevious = ParticleBuffer(true)
	private val trailPreviousCycle = ParticleBuffer(true)

	/** 碰撞点上把内联的 `impact` 子效果本地起一份，带上速度与法线。 */
	private fun spawnLocalImpactChildren(parent: ClientEffect, points: FloatArray) {
		val definition = parent.bound.definition
		val links = definition.subEffectLinks(SubEffectTrigger.IMPACT).mapNotNull { it.inline }
		if (links.isEmpty()) return
		val stride = EffectImpactPayload.POINT_FLOATS
		var i = 0
		while (i + stride - 1 < points.size) {
			val origin = Vec3(points[i].toDouble(), points[i + 1].toDouble(), points[i + 2].toDouble())
			val velocity = Vec3(points[i + 3].toDouble(), points[i + 4].toDouble(), points[i + 5].toDouble())
			val normal = Vec3(points[i + 6].toDouble(), points[i + 7].toDouble(), points[i + 8].toDouble())
			for (child in links) {
				playLocal(child, origin, parent.seed, parent.scale, SpawnContext(velocity, normal), parent.id)
			}
			i += stride
		}
	}

	/** 父特效自然结束：把内联的 `end` 子效果本地起一份，不再回服务端。 */
	private fun spawnLocalEndChildren(parent: ClientEffect) {
		val definition = parent.bound.definition
		for (link in definition.subEffectLinks(SubEffectTrigger.END)) {
			val child = link.inline ?: continue
			playLocal(
				definition = child,
				origin = parent.origin,
				seed = parent.seed xor (child.source.hashCode().toLong() shl 17),
				scale = parent.scale,
				context = SpawnContext.NONE,
				parentId = null,
			)
		}
	}

	fun attach(effectId: Long) {
		val effect = active[effectId] ?: return
		val level = Minecraft.getInstance().level ?: return
		level.addParticle(
			EffectAnchorOptions(effectId),
			effect.origin.x, effect.origin.y, effect.origin.z,
			0.0, 0.0, 0.0,
		)
	}

	fun tick() {
		val level = Minecraft.getInstance().level ?: return
		val finished = ArrayList<ClientEffect>()
		active.values.removeIf { if (it.expired(level.gameTime)) { finished += it; true } else false }
		val tickEffects = active.values.toList()
		for (effect in tickEffects) effect.tickSplash(level)
		if (localParents.isNotEmpty()) {
			val owners = localParents.entries.iterator()
			while (owners.hasNext()) {
				val (child, parentId) = owners.next()
				val parent = parentId?.let(active::get)
				val source = localTrailSources[child]
				if (child !in active || (parentId != null && parent == null) ||
					(source != null && parent?.hasLanded(source.cycle, source.id, source.pass) == true)
				) {
					active.remove(child)
					localTrailSources.remove(child)
					owners.remove()
				}
			}
		}
		if (trailNextEmit.isNotEmpty()) trailNextEmit.keys.removeIf { it !in active }
		for (effect in finished) spawnLocalEndChildren(effect)
		tickTrailEffects(level, tickEffects)
		for (effect in tickEffects) {
			if (effect.id !in active) continue
			val definition = effect.bound.definition
			val impacts = definition.subEffectLinks(SubEffectTrigger.IMPACT)
			if (impacts.isEmpty()) continue
			val points = effect.collectImpacts(level)
			if (points.isNotEmpty()) {
				spawnLocalImpactChildren(effect, points)
				if (effect.id >= 0 && impacts.any { it.reference != null } && ClientPlayNetworking.canSend(EffectImpactPayload.TYPE)) {
					ClientPlayNetworking.send(EffectImpactPayload(effect.id, points))
				}
			}
		}
	}

	fun all(): Collection<ClientEffect> = active.values

	fun isEmpty(): Boolean = active.isEmpty()

	fun count(): Int = active.size

	private fun resolveDefinition(payload: EffectStartPayload): EffectDefinition? {
		payload.definition?.let { raw ->
			val parsed = EffectDefinition.parse(raw).getOrElse {
				AstrorbitsParticle.logger.warn("[effect] client parse failed: {}", it.message)
				return null
			}
			if (definitions.size >= DEFINITION_CACHE_LIMIT) definitions.clear()
			definitions[payload.definitionHash] = parsed
			DefinitionCache.store(payload.definitionHash, raw)
			return parsed
		}
		definitions[payload.definitionHash]?.let { return it }
		// 内存里没有就翻本地缓存：重连后服务端以为客户端已持有该定义，不会再发
		val cached = DefinitionCache.load(payload.definitionHash) ?: return null
		val parsed = EffectDefinition.parse(cached).getOrElse {
			AstrorbitsParticle.logger.warn("[effect] cached definition {} rejected: {}", payload.definitionHash, it.message)
			return null
		}
		if (definitions.size >= DEFINITION_CACHE_LIMIT) definitions.clear()
		definitions[payload.definitionHash] = parsed
		return parsed
	}
}
