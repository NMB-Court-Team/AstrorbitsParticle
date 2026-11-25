package net.astrorbits.client

import net.astrorbits.AstrorbitsParticle
import net.fabricmc.loader.api.FabricLoader
import net.minecraft.client.Minecraft
import java.nio.file.Files
import java.nio.file.Path

/**
 * 特效定义的本地缓存：服务端只在玩家第一次遇到某个定义时下发，客户端按存档 / 服务器地址落盘，
 * 重连或重开客户端后命中缓存就不用再等一次下发。
 *
 * 目录：`config/astrorbitsparticle/cache/<存档或服务器>/<hash>.json`，最多保留 [MAX_FILES] 个文件，
 * 超出时按最后修改时间删最旧的。
 */
object DefinitionCache {
	private const val MAX_FILES = 500
	private const val MAX_BYTES = 64 * 1024

	private val cached = HashMap<Int, String>()

	private fun directory(): Path? {
		val minecraft = Minecraft.getInstance()
		val name = minecraft.currentServer?.let { server ->
			// 多人游戏按服务器地址分目录，避免不同服务器的同 hash 定义串味
			val ip = server.ip
			ip.ifBlank { "lan" }.replace(Regex("[^A-Za-z0-9._-]"), "_")
		} ?: minecraft.singleplayerServer?.let { server ->
			server.worldData.levelName.replace(Regex("[^A-Za-z0-9._-]"), "_")
		} ?: return null
		val base = FabricLoader.getInstance().configDir.resolve("astrorbitsparticle/cache").resolve(name)
		return if (Files.isDirectory(base) || runCatching { Files.createDirectories(base) }.isSuccess) base else null
	}

	/** 读缓存；命中后仍要按定义重新解析，JSON 可能来自旧版本。 */
	fun load(hash: Int): String? {
		cached[hash]?.let { return it }
		val dir = directory() ?: return null
		val file = dir.resolve("$hash.json")
		if (!Files.isRegularFile(file)) return null
		val text = runCatching { Files.readString(file) }.getOrNull() ?: return null
		if (text.length > MAX_BYTES) return null
		cached[hash] = text
		return text
	}

	/** 收到新定义时落盘；写失败不影响运行。 */
	fun store(hash: Int, json: String) {
		if (json.length > MAX_BYTES) return
		cached[hash] = json
		val dir = directory() ?: return
		val file = dir.resolve("$hash.json")
		if (Files.isRegularFile(file)) return
		runCatching { Files.writeString(file, json) }.onFailure {
			AstrorbitsParticle.logger.debug("[cache] write failed for {}: {}", hash, it.message)
		}
		prune(dir)
	}

	private fun prune(dir: Path) {
		runCatching {
			val files = Files.list(dir).use { stream ->
				stream.filter { it.fileName.toString().endsWith(".json") }
					.sorted(Comparator.comparingLong<Path> { Files.getLastModifiedTime(it).toMillis() })
					.toList()
			}
			if (files.size <= MAX_FILES) return
			for (index in 0 until files.size - MAX_FILES) {
				Files.deleteIfExists(files[index])
			}
		}.onFailure {
			AstrorbitsParticle.logger.debug("[cache] prune failed: {}", it.message)
		}
	}
}
