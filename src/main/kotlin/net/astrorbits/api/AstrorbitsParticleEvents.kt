package net.astrorbits.api

import net.astrorbits.server.ServerEffect
import net.fabricmc.fabric.api.event.Event
import net.fabricmc.fabric.api.event.EventFactory

/**
 * 粒子播放的服务端通知。
 *
 * 在服务端主线程回调。[Played] 在实例写入表之后触发，晚加入玩家的补发不会再触发。
 * 子效果再次进入播放时各触发一次。
 */
object AstrorbitsParticleEvents {
	/**
	 * 一次已经开始的播放。
	 *
	 * @property id 服务端实例 id。
	 * @property definitionJson 定义原文，重播时按这段 JSON 再生成。
	 * @property seed 实际使用的随机种子。调用方传 null 时这里是生成后的值。
	 * @property dimension 维度标识，例如 `minecraft:overworld`。
	 * @property durationTicks 非循环时的寿命，单位是 tick，至少为 1。
	 * @property loop 为 true 时实例不会因为寿命结束。
	 * @property depth 0 是调用方直接播放的那一层，子效果从 1 起。
	 */
	data class Play(
		val id: Long,
		val definitionJson: String,
		val seed: Long,
		val dimension: String,
		val x: Double,
		val y: Double,
		val z: Double,
		val scale: Float,
		val dirX: Double,
		val dirY: Double,
		val dirZ: Double,
		val startTick: Long,
		val durationTicks: Long,
		val loop: Boolean,
		val depth: Int,
	)

	fun interface Played {
		fun onPlay(play: Play)
	}

	fun interface Stopped {
		/**
		 * @param natural true 表示寿命走到头；false 表示被停止或清空。
		 */
		fun onStop(id: Long, natural: Boolean)
	}

	val PLAYED: Event<Played> = EventFactory.createArrayBacked(Played::class.java) { listeners ->
		Played { play ->
			for (listener in listeners) listener.onPlay(play)
		}
	}

	val STOPPED: Event<Stopped> = EventFactory.createArrayBacked(Stopped::class.java) { listeners ->
		Stopped { id, natural ->
			for (listener in listeners) listener.onStop(id, natural)
		}
	}

	internal fun publishPlay(effect: ServerEffect) {
		val direction = effect.viewDirection
		PLAYED.invoker().onPlay(
			Play(
				id = effect.id,
				definitionJson = effect.definition.source,
				seed = effect.seed,
				dimension = effect.dimension.identifier().toString(),
				x = effect.origin.x,
				y = effect.origin.y,
				z = effect.origin.z,
				scale = effect.scale,
				dirX = direction?.x ?: 0.0,
				dirY = direction?.y ?: 0.0,
				dirZ = direction?.z ?: 0.0,
				startTick = effect.startTick,
				durationTicks = effect.durationTicks,
				loop = effect.definition.loop,
				depth = effect.depth,
			),
		)
	}

	internal fun publishStop(id: Long, natural: Boolean) {
		STOPPED.invoker().onStop(id, natural)
	}
}
