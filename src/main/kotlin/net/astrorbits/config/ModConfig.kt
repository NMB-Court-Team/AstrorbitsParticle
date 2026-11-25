package net.astrorbits.config

import net.astrorbits.AstrorbitsParticle
import com.google.gson.JsonParser
import net.fabricmc.loader.api.FabricLoader
import java.nio.file.Files

/**
 * 渲染与定义上限。server 与 client 各自读取，缺文件时写入默认值。
 * 读取后不再热重载，改配置需要重启客户端或服务器。
 */
object ModConfig {
	var maxParticlesPerEffect = 8192
	var maxVisibleParticles = 20000
	/** 轨迹段单独预算：轨迹是源粒子的绘制延伸，不计入 maxVisibleParticles。 */
	var maxVisibleTrailParticles = 65536
	/** 单个源特效每秒最多生成的碰撞子效果数量。 */
	var maxImpactSubEffects = 64
	var maxVisibleEffects = 64
	var frameBudgetMs = 4f

	private const val DEFAULT_JSON = """{
  "maxParticlesPerEffect": 8192,
  "maxVisibleParticles": 20000,
  "maxVisibleTrailParticles": 65536,
  "maxImpactSubEffects": 64,
  "maxVisibleEffects": 64,
  "frameBudgetMs": 4.0
}
"""

	fun load() {
		val path = FabricLoader.getInstance().configDir.resolve("astrorbitsparticle/config.json")
		if (!Files.exists(path)) {
			Files.createDirectories(path.parent)
			Files.writeString(path, DEFAULT_JSON)
		} else {
			runCatching {
				val obj = JsonParser.parseString(Files.readString(path)).asJsonObject
				obj.get("maxParticlesPerEffect")?.let { maxParticlesPerEffect = it.asInt.coerceIn(1, 1 shl 20) }
				obj.get("maxVisibleParticles")?.let { maxVisibleParticles = it.asInt.coerceIn(1, 1 shl 20) }
				obj.get("maxVisibleTrailParticles")?.let { maxVisibleTrailParticles = it.asInt.coerceIn(0, 1 shl 22) }
				obj.get("maxImpactSubEffects")?.let { maxImpactSubEffects = it.asInt.coerceIn(0, 4096) }
				obj.get("maxVisibleEffects")?.let { maxVisibleEffects = it.asInt.coerceIn(1, 1024) }
				obj.get("frameBudgetMs")?.let { frameBudgetMs = it.asFloat.coerceIn(0.5f, 50f) }
			}.onFailure {
				AstrorbitsParticle.logger.warn("[config] failed to read config.json: {}", it.message)
			}
		}
		AstrorbitsParticle.logger.info(
			"[config] limits: maxParticlesPerEffect={}, maxVisibleParticles={}, maxVisibleTrailParticles={}, maxVisibleEffects={}, maxImpactSubEffects={}, frameBudgetMs={}",
			maxParticlesPerEffect, maxVisibleParticles, maxVisibleTrailParticles, maxVisibleEffects, maxImpactSubEffects, frameBudgetMs,
		)
	}
}