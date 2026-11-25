package net.astrorbits.style

import net.astrorbits.expr.BoundNumber
import net.astrorbits.math.HashRandom
import net.astrorbits.math.Streams
import net.minecraft.world.phys.Vec3

/**
 * 用表达式直接给出粒子位置的三条分量，`t` 为粒子自身年龄（秒）。
 *
 * 曲线在绑定期按 [Schema] 里的 `samples` 烘成 LUT，运行期只做插值，因此中途加入、
 * 循环回溯和 LOD 抽样的行为与其他样式一致。`spread` 与 `scaleJitter` 是唯一的逐粒子
 * 差异来源：曲线本身由所有粒子共享。
 */
object ExprPath : ParticleStyle {
	override val id = "astrorbitsparticle:path"

	override val schema = StyleSchema(
		id, "函数路径",
		params = listOf(
			numSpec("x", 0f, "X 分量，t 为粒子自身年龄（秒），可写表达式"),
			numSpec("y", 0f, "Y 分量，t 为粒子自身年龄（秒），可写表达式"),
			numSpec("z", 0f, "Z 分量，t 为粒子自身年龄（秒），可写表达式"),
			intSpec("samples", 256, "表达式烘焙采样数，曲线越快或次数越高需要越大", "16..1024", 16f, 1024f),
			numSpec("spread", 0f, "每颗粒子沿随机方向的偏移半径（块）", "0..8", 0f, 8f),
			numSpec("scaleJitter", 0f, "每颗粒子对整条曲线的缩放抖动比例", "0..1", 0f, 1f),
		),
	)

	class Params(
		val x: BoundNumber,
		val y: BoundNumber,
		val z: BoundNumber,
		val spread: Float,
		val scaleJitter: Float,
	) : BoundStyle

	override fun bind(binder: Binder): BoundStyle {
		val samples = binder.int("samples").coerceIn(2, 4096)
		return Params(
			x = binder.sampled("x", samples),
			y = binder.sampled("y", samples),
			z = binder.sampled("z", samples),
			spread = binder.number("spread"),
			scaleJitter = binder.number("scaleJitter"),
		)
	}

	override fun sample(effect: BoundEffect, origin: Vec3, seed: Long, age: Float, out: ParticleBuffer) {
		val params = effect.styleParams as Params
		val offset = FloatArray(3)
		for (i in 0 until effect.count) {
			val life = EmissionMath.lifetime(effect.emission, seed, i)
			val local = age - EmissionMath.birth(effect.emission, seed, i, effect.count)
			if (local <= 0f || local >= life) continue
			val scale = 1f + params.scaleJitter * HashRandom.signed(seed, Streams.RADIUS, i)
			StyleMath.jitterInto(offset, params.spread, seed, i)
			StyleSupport.emit(
				effect, seed, i, age, local / life,
				(origin.x + params.x.at(local) * scale + offset[0]).toFloat(),
				(origin.y + params.y.at(local) * scale + offset[1]).toFloat(),
				(origin.z + params.z.at(local) * scale + offset[2]).toFloat(),
				out,
			)
		}
	}

	/** 曲线切线用前向差分求，供 appearance.stretch 拉长面片。 */
	override fun stretchVector(effect: BoundEffect, age: Float): Vec3? {
		val params = effect.styleParams as Params
		val step = 1f / 30f
		val dx = (params.x.at(age + step) - params.x.at(age)) / step
		val dy = (params.y.at(age + step) - params.y.at(age)) / step
		val dz = (params.z.at(age + step) - params.z.at(age)) / step
		if (dx * dx + dy * dy + dz * dz < 1e-6f) return null
		return Vec3(dx.toDouble(), dy.toDouble(), dz.toDouble())
	}
}
