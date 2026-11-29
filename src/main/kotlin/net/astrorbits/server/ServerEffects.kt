package net.astrorbits.server

import net.astrorbits.AstrorbitsParticle
import net.astrorbits.model.EffectDefinition
import net.astrorbits.model.Orientation
import net.astrorbits.model.SpawnContext
import net.astrorbits.model.SubEffectTrigger
import net.astrorbits.net.EffectClearPayload
import net.astrorbits.net.EffectImpactPayload
import net.astrorbits.net.EffectStartPayload
import net.astrorbits.net.EffectStopPayload
import net.astrorbits.net.ModPayloads
import net.astrorbits.style.BoundEffect
import net.astrorbits.style.EffectBinder
import net.astrorbits.style.EmissionMath
import net.astrorbits.style.ParticleBuffer
import net.astrorbits.style.ParticleStyles
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import net.fabricmc.fabric.api.networking.v1.ServerPlayNetworking
import net.fabricmc.loader.api.FabricLoader
import net.minecraft.core.BlockPos
import net.minecraft.core.registries.Registries
import net.minecraft.resources.Identifier
import net.minecraft.resources.ResourceKey
import net.minecraft.server.MinecraftServer
import net.minecraft.server.level.ServerLevel
import net.minecraft.server.level.ServerPlayer
import net.minecraft.world.level.Level
import net.minecraft.world.phys.Vec3
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID
import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin

data class Scene(
	val id: String,
	val dimension: ResourceKey<Level>,
	val min: Vec3,
	val max: Vec3,
	val viewDistance: Float,
	val scanInterval: Int,
) {
	fun contains(pos: Vec3): Boolean =
		pos.x in min.x..max.x && pos.y in min.y..max.y && pos.z in min.z..max.z
}

class ServerEffect(
	val id: Long,
	val definition: EffectDefinition,
	val seed: Long,
	val dimension: ResourceKey<Level>,
	val origin: Vec3,
	val scale: Float,
	val startTick: Long,
	val endTick: Long,
	val scene: Scene?,
	/** `orientation=view` 且触发时给了方向才有值。 */
	val viewDirection: Vec3? = null,
	val subscribers: MutableSet<UUID> = HashSet(),
	val definitionHash: Int = definition.source.hashCode(),
	val durationTicks: Long = (definition.duration * 20f).toLong().coerceAtLeast(1),
	val depth: Int = 0,
	val boundsRadius: Float = 16f,
	/** 从父效果继承的速度与法线，后进服的玩家也要拿到同一份。 */
	val context: SpawnContext = SpawnContext.NONE,
) {
	/** 累计生成的碰撞子效果数量，仅用于日志。 */
	var impactSpawns: Int = 0
	/** 当前统计窗口的起点（tick）与已用额度。 */
	var impactWindowTick: Long = Long.MIN_VALUE
	var impactSpawnsInWindow: Int = 0
}

object ServerEffects {
	private const val SCAN_INTERVAL = 10
	private const val DEFINITION_CACHE_LIMIT = 128

	private const val MAX_PARTICLE_SUB_EFFECTS = 8
	private const val MAX_SUB_DEPTH = 3
	/** 碰撞子效果的计额窗口：20 tick = 1 秒。 */
	private const val IMPACT_WINDOW_TICKS = 20L

	private data class SubSpawn(
		val definition: EffectDefinition,
		val level: ServerLevel,
		val origin: Vec3,
		val depth: Int,
		val viewDirection: Vec3?,
		val context: SpawnContext = SpawnContext.NONE,
	)

	/** 一个待生成的粒子消失子特效：在 [sampleAge] 时刻采样，取发射序号 [index] 的位置。 */
	private class ParticleEndEntry(val tick: Long, val index: Int, val sampleAge: Float)

	private class ParticleEndSchedule(
		val bound: BoundEffect,
		val entries: List<ParticleEndEntry>,
	) {
		val buffer = ParticleBuffer()
		var cursor: Int = 0
		var spawns: Int = 0
	}

	private var server: MinecraftServer? = null
	private val effects = LinkedHashMap<Long, ServerEffect>()
	private val particleEnds = HashMap<Long, ParticleEndSchedule>()
	private val definitions = LinkedHashMap<Identifier, EffectDefinition>()
	private val boundCache = LinkedHashMap<Int, BoundEffect>()
	private val sentDefinitions = HashMap<UUID, MutableSet<Int>>()
	private var scenes: List<Scene> = emptyList()
	private var nextId = 1L
	private var lastScan = -SCAN_INTERVAL.toLong()

	fun init(server: MinecraftServer) {
		this.server = server
		effects.clear()
		particleEnds.clear()
		sentDefinitions.clear()
		nextId = 1L
		lastScan = -SCAN_INTERVAL.toLong()
		loadConfig()
	}

	fun tick(server: MinecraftServer) {
		val now = server.overworld().gameTime
		// 粒子在效果结束的同一 tick 消失，先处理再移除本体。
		spawnParticleEnds(server, now)
		expire(server, now)
		if (now - lastScan < SCAN_INTERVAL) return
		lastScan = now
		scan(server, now)
	}

	fun play(
		definition: EffectDefinition,
		level: ServerLevel,
		origin: Vec3,
		scale: Float = 1f,
		seed: Long? = null,
		depth: Int = 0,
		direction: Vec3? = null,
		context: SpawnContext = SpawnContext.NONE,
		elapsedTicks: Long = 0,
		suppressSubEffects: Boolean = false,
	): ServerEffect? {
		// 上下文参与绑定，缓存键要区分，否则复用到别的碰撞点会算错方向
		val hash = definition.source.hashCode() * 31 + contextHash(context)
		val bound = boundCache.getOrPut(hash) {
			EffectBinder.bind(definition, context).getOrElse {
				AstrorbitsParticle.logger.warn(
					"[effect] rejected definition {}: {}", definition.style, it.message,
				)
				return null
			}
		}
		while (boundCache.size > 64) {
			boundCache.remove(boundCache.keys.first())
		}
		val id = nextId++
		val scene = findScene(level, origin)
		val durationTicks = (definition.duration * 20f).toLong().coerceAtLeast(1)
		val effectSeed = seed ?: level.random.nextLong()
		val viewDirection = if (definition.orientation == Orientation.VIEW) {
			direction?.takeIf { it.lengthSqr() > 1e-9 }?.normalize()
		} else {
			null
		}
		val elapsed = elapsedTicks.coerceAtLeast(0L)
		val startTick = level.gameTime - elapsed
		val effect = ServerEffect(
			id = id,
			definition = definition,
			seed = effectSeed,
			dimension = level.dimension(),
			origin = origin,
			scale = scale,
			startTick = startTick,
			endTick = if (definition.loop) Long.MAX_VALUE else startTick + durationTicks,
			scene = scene,
			viewDirection = viewDirection,
			durationTicks = durationTicks,
			depth = depth,
			boundsRadius = bound.radius * scale,
			context = context,
			definitionHash = hash,
		)
		effects[id] = effect
		buildParticleEndSchedule(effect, bound)?.let { particleEnds[id] = it }
		// 频谱扫描每 10 tick 一次，新建特效要立刻下发，否则会跳过开头
		for (player in level.server.playerList.players) {
			if (!isEligible(player, effect, false)) continue
			sendStart(player, effect, elapsed)
			effect.subscribers += player.uuid
		}
		net.astrorbits.api.AstrorbitsParticleEvents.publishPlay(effect)
		AstrorbitsParticle.logger.info(
			"[effect] spawned {} id={} depth={} scene={} origin={}",
			definition.style, id, depth, scene?.id ?: "-", origin,
		)
		if (!suppressSubEffects && depth < MAX_SUB_DEPTH) {
			for (child in resolveLinks(definition, SubEffectTrigger.START)) {
				play(child, level, origin, scale, depth = depth + 1, direction = direction, context = context)
			}
		}
		return effect
	}

	fun stop(id: Long): Boolean {
		val effect = effects.remove(id) ?: return false
		particleEnds.remove(id)
		net.astrorbits.api.AstrorbitsParticleEvents.publishStop(id, false)
		val level = server?.getLevel(effect.dimension) ?: return true
		val payload = EffectStopPayload(longArrayOf(id), true)
		for (uuid in effect.subscribers) {
			level.server.playerList.players.firstOrNull { it.uuid == uuid }?.let {
				ServerPlayNetworking.send(it, payload)
			}
		}
		return true
	}

	fun stopAll() {
		val ids = effects.keys.toLongArray()
		if (ids.isEmpty()) return
		effects.clear()
		ids.forEach { net.astrorbits.api.AstrorbitsParticleEvents.publishStop(it, false) }
		particleEnds.clear()
		val payload = EffectStopPayload(ids, true)
		server?.playerList?.players?.forEach { ServerPlayNetworking.send(it, payload) }
	}

	/** 上下文的短哈希，用来区分绑定缓存。 */
	private fun contextHash(context: SpawnContext): Int =
		context.velocity.hashCode() * 31 + context.normal.hashCode()

	private fun resolveLinks(definition: EffectDefinition, trigger: SubEffectTrigger): List<EffectDefinition> =
		definition.subEffectLinks(trigger).mapNotNull { link ->
			// 内联碰撞已由报告碰撞的客户端生成。
			if (link.inline != null && trigger == SubEffectTrigger.IMPACT) return@mapNotNull null
			link.inline ?: link.reference?.let(definitions::get)
		}

	/** 在客户端报告的碰撞点生成一次子特效；每秒生成次数按配置封顶。 */
	fun impact(player: ServerPlayer, payload: EffectImpactPayload) {
		val effect = effects[payload.effectId] ?: return
		val definition = effect.definition
		val targets = resolveLinks(definition, SubEffectTrigger.IMPACT)
		if (targets.isEmpty()) return
		if (player.uuid !in effect.subscribers) return
		if (player.level().dimension() != effect.dimension) return
		val level = server?.getLevel(effect.dimension) ?: return
		val distance = definition.visibility.viewDistance + definition.visibility.boundsPadding
		val maxDistanceSqr = (distance * distance).toDouble()
		// 按秒计额度：一次性的总量上限会让长循环特效在头一秒就耗尽，之后所有碰撞都没有效果。
		val now = level.gameTime.toLong()
		if (effect.impactWindowTick == Long.MIN_VALUE || now - effect.impactWindowTick >= IMPACT_WINDOW_TICKS) {
			effect.impactWindowTick = now
			effect.impactSpawnsInWindow = 0
		}
		val budget = net.astrorbits.config.ModConfig.maxImpactSubEffects
		val unlimited = budget <= 0
		var spawned = 0
		var i = 0
		val stride = EffectImpactPayload.POINT_FLOATS
		while (i + stride - 1 < payload.points.size && (unlimited || effect.impactSpawnsInWindow < budget)) {
			val x = payload.points[i].toDouble()
			val y = payload.points[i + 1].toDouble()
			val z = payload.points[i + 2].toDouble()
			val vx = payload.points[i + 3].toDouble()
			val vy = payload.points[i + 4].toDouble()
			val vz = payload.points[i + 5].toDouble()
			val nx = payload.points[i + 6].toDouble()
			val ny = payload.points[i + 7].toDouble()
			val nz = payload.points[i + 8].toDouble()
			i += stride
			if (!x.isFinite() || !y.isFinite() || !z.isFinite()) continue
			val position = Vec3(x, y, z)
			if (position.distanceToSqr(effect.origin) > maxDistanceSqr) continue
			if (!level.isLoaded(BlockPos.containing(position))) continue
			if (effect.depth >= MAX_SUB_DEPTH) break
			val context = SpawnContext(
				velocity = if (vx.isFinite() && vy.isFinite() && vz.isFinite()) Vec3(vx, vy, vz) else Vec3.ZERO,
				normal = if (nx.isFinite() && ny.isFinite() && nz.isFinite()) Vec3(nx, ny, nz) else Vec3.ZERO,
			)
			for (target in targets) {
				if (!unlimited && effect.impactSpawnsInWindow >= budget) break
				if (play(target, level, position, 1f, null, effect.depth + 1, effect.viewDirection, context) == null) continue
				effect.impactSpawns++
				effect.impactSpawnsInWindow++
				spawned++
			}
		}
		if (spawned > 0) {
			AstrorbitsParticle.logger.info(
				"[effect] impact id={} spawned {} sub-effect(s) across {} target(s)",
				effect.id, spawned, targets.size,
			)
		}
	}

	fun list(): List<ServerEffect> = effects.values.toList()

	fun definitions(): Map<Identifier, EffectDefinition> = definitions

	fun scenes(): List<Scene> = scenes

	fun findDefinition(id: Identifier): EffectDefinition? = definitions[id]

	/** 立即清空服务端与客户端的全部特效，并让客户端丢弃定义缓存；下次启动会重发定义。 */
	fun clear() {
		val ids = effects.keys.toLongArray()
		effects.clear()
		ids.forEach { net.astrorbits.api.AstrorbitsParticleEvents.publishStop(it, false) }
		particleEnds.clear()
		sentDefinitions.clear()
		server?.playerList?.players?.forEach { ServerPlayNetworking.send(it, EffectClearPayload()) }
	}

	fun reload() {
		net.astrorbits.config.ModConfig.load()
		loadConfig()
		clear()
	}

	/**
	 * 按每颗粒子自己的可见结束时刻排子特效。只支持非循环、正向、timeScale=1 的解析式样式；
	 * 不支持时返回 null，不生成任何东西。
	 */
	private fun buildParticleEndSchedule(effect: ServerEffect, bound: BoundEffect): ParticleEndSchedule? {
		val definition = effect.definition
		if (definition.subEffects.none { it.trigger == SubEffectTrigger.PARTICLE_END }) return null
		if (definition.loop || definition.reverse || definition.timeScale != 1f) return null
		if (!bound.style.cyclicEmission) return null
		if (resolveLinks(definition, SubEffectTrigger.PARTICLE_END).isEmpty()) return null
		val u = visibleFraction(bound)
		if (u <= 0f) return null
		val count = bound.count
		val indices = if (count <= MAX_PARTICLE_SUB_EFFECTS) {
			IntArray(count) { it }
		} else {
			IntArray(MAX_PARTICLE_SUB_EFFECTS) { it * count / MAX_PARTICLE_SUB_EFFECTS }
		}
		val entries = ArrayList<ParticleEndEntry>(indices.size)
		for (index in indices) {
			val birth = EmissionMath.birth(bound.emission, effect.seed, index, count)
			if (birth >= bound.duration) continue
			val life = EmissionMath.lifetime(bound.emission, effect.seed, index)
			val endAge = (birth + u * life).coerceAtMost(bound.duration)
			if (endAge <= birth) continue
			val sampleAge = (endAge - 0.002f).coerceAtLeast(birth + 0.0001f)
			val tick = effect.startTick + (endAge * 20f).toLong().coerceAtLeast(0L)
			entries += ParticleEndEntry(tick, index, sampleAge)
		}
		if (entries.isEmpty()) return null
		entries.sortBy { it.tick }
		return ParticleEndSchedule(bound, entries)
	}

	/** 外观曲线里最后一个仍可见的归一化年龄；估算用，不考虑样式自己的 alphaScale。 */
	private fun visibleFraction(bound: BoundEffect): Float {
		var u = 1f
		while (u > 0f) {
			if (bound.appearance.alphaByAge.at(u) > 0.02f && bound.appearance.sizeByAge.at(u) > 0.01f) {
				return u
			}
			u -= 0.01f
		}
		return 0f
	}

	private fun spawnParticleEnds(server: MinecraftServer, now: Long) {
		if (particleEnds.isEmpty()) return
		val pending = ArrayList<SubSpawn>()
		val iterator = particleEnds.entries.iterator()
		while (iterator.hasNext()) {
			val (id, schedule) = iterator.next()
			val effect = effects[id]
			if (effect == null) {
				iterator.remove()
				continue
			}
			val targets = resolveLinks(effect.definition, SubEffectTrigger.PARTICLE_END)
			val level = server.getLevel(effect.dimension)
			if (targets.isEmpty() || level == null || effect.depth >= MAX_SUB_DEPTH) {
				iterator.remove()
				continue
			}
			while (schedule.cursor < schedule.entries.size && schedule.spawns < MAX_PARTICLE_SUB_EFFECTS) {
				val entry = schedule.entries[schedule.cursor]
				if (entry.tick > now) break
				schedule.cursor++
				val position = particleEndPosition(effect, schedule, entry) ?: continue
				// 用前后两帧位置差当成粒子速度，子效果可以写 vx/vy/vz 模拟惯性
				val velocity = particleEndVelocity(effect, schedule, entry, position)
				val context = SpawnContext(velocity = velocity)
				for (target in targets) {
					pending += SubSpawn(target, level, position, effect.depth + 1, effect.viewDirection, context)
				}
				schedule.spawns++
			}
			if (schedule.spawns > 0 && schedule.cursor >= schedule.entries.size) {
				AstrorbitsParticle.logger.info(
					"[effect] particle_end id={} spawned {} sub-effect(s) across {} target(s)",
					effect.id, schedule.spawns, targets.size,
				)
			}
			if (schedule.cursor >= schedule.entries.size || schedule.spawns >= MAX_PARTICLE_SUB_EFFECTS) {
				iterator.remove()
			}
		}
		for (spawn in pending) {
			play(spawn.definition, spawn.level, spawn.origin, 1f, null, spawn.depth, spawn.viewDirection, spawn.context)
		}
	}

	/** 在 [entry.sampleAge] 采样，按发射序号取粒子位置，再套用本体的缩放与视线朝向。 */
	private fun particleEndPosition(
		effect: ServerEffect,
		schedule: ParticleEndSchedule,
		entry: ParticleEndEntry,
	): Vec3? {
		val buffer = schedule.buffer
		buffer.reset(schedule.bound.count)
		schedule.bound.style.sample(schedule.bound, effect.origin, effect.seed, entry.sampleAge, buffer)
		var i = 0
		while (i < buffer.count) {
			if (buffer.ids[i] == entry.index) {
				val offset = Vec3(
					buffer.x[i] - effect.origin.x,
					buffer.y[i] - effect.origin.y,
					buffer.z[i] - effect.origin.z,
				)
				return effect.origin.add(rotateView(offset, effect).scale(effect.scale.toDouble()))
			}
			i++
		}
		return null
	}

	/** 粒子在消失前的速度：再采样 1 tick 之前的位置做差。 */
	private fun particleEndVelocity(
		effect: ServerEffect,
		schedule: ParticleEndSchedule,
		entry: ParticleEndEntry,
		current: Vec3,
	): Vec3 {
		val previousAge = (entry.sampleAge - 0.05f).coerceAtLeast(0f)
		if (previousAge >= entry.sampleAge) return Vec3.ZERO
		val previous = particleEndPosition(effect, schedule, ParticleEndEntry(entry.tick, entry.index, previousAge))
			?: return Vec3.ZERO
		val delta = current.subtract(previous).scale(1.0 / (entry.sampleAge - previousAge).toDouble())
		return if (delta.lengthSqr() > 64.0 * 64.0) Vec3.ZERO else delta
	}

	private fun rotateView(offset: Vec3, effect: ServerEffect): Vec3 {
		if (effect.definition.orientation != Orientation.VIEW) return offset
		val direction = effect.viewDirection ?: return offset
		val yaw = Math.toRadians(viewYaw(direction).toDouble())
		val pitch = Math.toRadians(viewPitch(direction).toDouble())
		val cosYaw = cos(yaw)
		val sinYaw = sin(yaw)
		val cosPitch = cos(pitch)
		val sinPitch = sin(pitch)
		val y = offset.y * cosPitch - offset.z * sinPitch
		val z = offset.y * sinPitch + offset.z * cosPitch
		return Vec3(
			offset.x * cosYaw - z * sinYaw,
			y,
			offset.x * sinYaw + z * cosYaw,
		)
	}

	private fun viewYaw(direction: Vec3): Float =
		Math.toDegrees(atan2(-direction.x, direction.z)).toFloat()

	private fun viewPitch(direction: Vec3): Float =
		Math.toDegrees(-asin(direction.y.coerceIn(-1.0, 1.0))).toFloat()

	private fun expire(server: MinecraftServer, now: Long) {
		val pending = ArrayList<SubSpawn>()
		val iterator = effects.values.iterator()
		while (iterator.hasNext()) {
			val effect = iterator.next()
			if (effect.endTick == Long.MAX_VALUE || now < effect.endTick) continue
			iterator.remove()
			particleEnds.remove(effect.id)
			net.astrorbits.api.AstrorbitsParticleEvents.publishStop(effect.id, true)
			// 自然结束也保留已有粒子；每颗粒子按自己的寿命结束，不在 duration 处整批消失。
			val payload = EffectStopPayload(longArrayOf(effect.id), true)
			for (uuid in effect.subscribers) {
				server.playerList.players.firstOrNull { it.uuid == uuid }?.let {
					ServerPlayNetworking.send(it, payload)
				}
			}
			for (link in effect.definition.subEffectLinks(SubEffectTrigger.END)) {
				if (effect.depth >= MAX_SUB_DEPTH) break
				val target = link.inline ?: link.reference?.let(definitions::get) ?: continue
				val level = server.getLevel(effect.dimension) ?: continue
				pending += SubSpawn(target, level, effect.origin, effect.depth + 1, effect.viewDirection)
			}
		}
		for (spawn in pending) {
			play(spawn.definition, spawn.level, spawn.origin, 1f, null, spawn.depth, spawn.viewDirection, spawn.context)
		}
	}

	private fun scan(server: MinecraftServer, now: Long) {
		if (effects.isEmpty()) return
		for (effect in effects.values) {
			val level = server.getLevel(effect.dimension) ?: continue
			val elapsed = (now - effect.startTick).coerceAtLeast(0L)
			for (player in server.playerList.players) {
				val subscribed = player.uuid in effect.subscribers
				val eligible = isEligible(player, effect, subscribed)
				if (eligible && !subscribed) {
					sendStart(player, effect, elapsed)
					effect.subscribers += player.uuid
				} else if (!eligible && subscribed) {
					effect.subscribers -= player.uuid
					ServerPlayNetworking.send(player, EffectStopPayload(longArrayOf(effect.id), false))
				}
			}
		}
	}

	private fun isEligible(player: ServerPlayer, effect: ServerEffect, subscribed: Boolean): Boolean {
		if (player.level().dimension() != effect.dimension) return false
		if (!ServerPlayNetworking.canSend(player, EffectStartPayload.TYPE)) return false
		val visibility = effect.definition.visibility
		val scene = effect.scene
		if (visibility.requireScene && (scene == null || !scene.contains(player.position()))) return false
		val limit = (scene?.viewDistance ?: visibility.viewDistance)
			.coerceAtMost(visibility.viewDistance) + effect.boundsRadius + visibility.boundsPadding
		// 已在订阅中的玩家用更大的退出半径，避免在边界反复收发。
		val radius = if (subscribed) limit * 1.15f else limit
		return player.position().distanceToSqr(effect.origin) <= (radius * radius).toDouble()
	}

	private fun sendStart(player: ServerPlayer, effect: ServerEffect, elapsed: Long) {
		val cache = sentDefinitions.getOrPut(player.uuid) { HashSet() }
		val known = effect.definitionHash in cache
		val elapsedTicks = if (effect.definition.loop) {
			(elapsed % effect.durationTicks).toInt()
		} else {
			elapsed.coerceAtMost(effect.durationTicks).toInt()
		}
		val direction = effect.viewDirection
		val payload = EffectStartPayload(
			effectId = effect.id,
			seed = effect.seed,
			elapsedTicks = elapsedTicks,
			x = effect.origin.x.toFloat(),
			y = effect.origin.y.toFloat(),
			z = effect.origin.z.toFloat(),
			scale = effect.scale,
			viewYaw = direction?.let(::viewYaw) ?: 0f,
			viewPitch = direction?.let(::viewPitch) ?: 0f,
			definitionHash = effect.definitionHash,
			definition = if (known) null else effect.definition.source,
			velocity = effect.context.velocity,
			normal = effect.context.normal,
		)
		ServerPlayNetworking.send(player, payload)
		if (!known) {
			if (cache.size >= DEFINITION_CACHE_LIMIT) cache.clear()
			cache += effect.definitionHash
		}
	}

	private fun findScene(level: ServerLevel, origin: Vec3): Scene? =
		scenes.firstOrNull { it.dimension == level.dimension() && it.contains(origin) }

	private fun loadConfig() {
		val configDir = FabricLoader.getInstance().configDir.resolve(AstrorbitsParticle.MOD_ID)
		Files.createDirectories(configDir)
		loadScenes(configDir)
		loadDefinitions(configDir.resolve("effects"))
	}

	private fun loadScenes(configDir: Path) {
		val file = configDir.resolve("scenes.json")
		if (!Files.exists(file)) {
			Files.writeString(file, DEFAULT_SCENES)
		}
		scenes = runCatching {
			val root = JsonParser.parseString(Files.readString(file)).asJsonObject
			val array = root.getAsJsonArray("scenes") ?: JsonArray()
			array.mapNotNull { element ->
				val obj = element.asJsonObject
				val id = obj.get("id")?.asString ?: return@mapNotNull null
				val dimensionId = Identifier.tryParse(obj.get("dimension")?.asString ?: "minecraft:overworld")
					?: return@mapNotNull null
				val key = ResourceKey.create(Registries.DIMENSION, dimensionId)
				Scene(
					id = id,
					dimension = key,
					min = obj.vec3("min") ?: Vec3(-48.0, 56.0, -48.0),
					max = obj.vec3("max") ?: Vec3(48.0, 144.0, 48.0),
					viewDistance = obj.get("viewDistance")?.asFloat ?: 128f,
					scanInterval = obj.get("scanInterval")?.asInt ?: SCAN_INTERVAL,
				)
			}
		}.getOrElse {
			AstrorbitsParticle.logger.warn("[config] failed to load scenes: {}", it.message)
			emptyList()
		}
		AstrorbitsParticle.logger.info("[config] loaded {} scenes", scenes.size)
	}

	private fun loadDefinitions(dir: Path) {
		Files.createDirectories(dir)
		if (Files.list(dir).use { it.findAny().isEmpty }) {
			writeExampleDefinitions(dir)
		}
		definitions.clear()
		loadDatapackDefinitions()
		Files.list(dir).use { stream ->
			stream.filter { it.fileName.toString().endsWith(".json") }.forEach { path ->
				val name = path.fileName.toString().removeSuffix(".json")
				runCatching {
					val definition = EffectDefinition.parse(Files.readString(path)).getOrThrow()
					val id = Identifier.fromNamespaceAndPath(AstrorbitsParticle.MOD_ID, name)
					definitions[id] = definition
					AstrorbitsParticle.logger.info(
						"[config] loaded effect {} ({})", id, ParticleStyles.get(definition.style)?.id ?: "unknown",
					)
				}.onFailure {
					AstrorbitsParticle.logger.warn("[config] rejected effect {}: {}", name, it.message)
				}
			}
		}
	}

	/** data/&lt;namespace&gt;/effects/&lt;name&gt;.json，config 目录的同 id 文件覆盖数据包版本。 */
	private fun loadDatapackDefinitions() {
		val manager = server?.resourceManager ?: return
		val resources = runCatching {
			manager.listResources("effects") { path -> path.path.endsWith(".json") }
		}.getOrElse {
			AstrorbitsParticle.logger.warn("[config] failed to list datapack effects: {}", it.message)
			return
		}
		for ((fileId, resource) in resources) {
			val name = fileId.path.removePrefix("effects/").removeSuffix(".json")
			val id = Identifier.fromNamespaceAndPath(fileId.namespace, name)
			runCatching {
				val json = resource.open().use { it.readBytes().decodeToString() }
				val definition = EffectDefinition.parse(json).getOrThrow()
				definitions[id] = definition
				AstrorbitsParticle.logger.info("[config] loaded datapack effect {}", id)
			}.onFailure {
				AstrorbitsParticle.logger.warn("[config] rejected datapack effect {}: {}", id, it.message)
			}
		}
	}

	private fun writeExampleDefinitions(dir: Path) {
		Files.writeString(dir.resolve("radial_burst.json"), EXAMPLE_RADIAL)
		Files.writeString(dir.resolve("spiral_helix.json"), EXAMPLE_SPIRAL)
		Files.writeString(dir.resolve("rain.json"), EXAMPLE_RAIN)
	}

	private fun JsonObject.vec3(key: String): Vec3? {
		val array = getAsJsonArray(key) ?: return null
		if (array.size() < 3) return null
		return Vec3(array[0].asDouble, array[1].asDouble, array[2].asDouble)
	}

	private const val DEFAULT_SCENES = """{
  "scenes": [
    {
      "id": "astrorbitsparticle:main_stage",
      "dimension": "minecraft:overworld",
      "min": [-48, 56, -48],
      "max": [48, 144, 48],
      "viewDistance": 128.0,
      "scanInterval": 10
    }
  ]
}
"""

	private const val EXAMPLE_RADIAL = """{
  "style": "astrorbitsparticle:radial_burst",
  "duration": 2.4,
  "emission": {"count": 600, "lifetime": 1.8, "lifetimeJitter": 0.15},
  "physics": {"gravity": 0.0},
  "appearance": {
    "sprite": "minecraft:glitter_0",
    "size": 0.28,
    "color": "#FFD36E",
    "alphaByAge": [[0, 1.0], [0.6, 0.9], [1, 0.0]],
    "stretch": 0.02
  },
  "visibility": {"viewDistance": 120.0},
  "params": {"speed": 9.0, "speedJitter": 0.15, "cone": 180.0}
}
"""

	private const val EXAMPLE_SPIRAL = """{
  "style": "astrorbitsparticle:spiral",
  "duration": 6.0,
  "emission": {"mode": "stream", "count": 1200, "window": [0.0, 5.5], "lifetime": 3.2, "lifetimeJitter": 0.12},
  "physics": {"gravity": 0.0},
  "appearance": {
    "sprite": "minecraft:end_rod",
    "size": 0.19,
    "color": "#8AF0FF",
    "colorByAge": [[0, "#D5FCFF"], [0.55, "#8AF0FF"], [1, "#906CFF"]],
    "alphaByAge": [[0, 0.0], [0.08, 1.0], [0.75, 0.9], [1, 0.0]]
  },
  "params": {
    "axis": [0, 1, 0],
    "radius": 3.6,
    "radiusJitter": 0.18,
    "angularSpeed": 155.0,
    "axialSpeed": 2.6,
    "strands": 3,
    "phaseJitter": 32.0,
    "scatter": 0.9,
    "scatterGrowth": 1.25
  }
}
"""

	private const val EXAMPLE_RAIN = """{
  "style": "astrorbitsparticle:rain",
  "duration": 20.0,
  "loop": true,
  "emission": {"mode": "stream", "count": 1600, "window": [0.0, 20.0], "lifetime": 1.8, "lifetimeJitter": 0.1},
  "physics": {"gravity": 0.0},
  "appearance": {
    "sprite": "minecraft:drip_fall",
    "size": 0.24,
    "color": "#AED6FF",
    "alphaByAge": [[0, 0.78], [1, 0.78]],
    "blend": "alpha"
  },
  "params": {
    "direction": [0.12, -1, 0.0],
    "speedRange": [10.0, 16.0],
    "area": [24, 6, 24],
    "heightOffset": 8,
    "wrap": false
  }
}
"""
}
