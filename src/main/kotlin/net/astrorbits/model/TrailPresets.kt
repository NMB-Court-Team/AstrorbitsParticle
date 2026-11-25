package net.astrorbits.model

/**
 * 轨迹的命名预设：`"trail": {"preset": "trail"}` 展开成一组默认参数，
 * 本质仍是 `trail` 对象（渲染层的残影），不是另起一个特效。
 */
object TrailPresets {
	/** 跟随原速度 0.1 的随机扩散粒子，短寿命、快速淡出。 */
	private val TRAIL = Trail(
		mode = TrailMode.SPAWN,
		interval = 0.05f,
		cap = 12,
		spread = 0.6f,
		sizeScale = 0.25f,
		alphaScale = 0.1f,
		life = 0.45f,
		speed = 0.8f,
		inherit = 0.1f,
		drag = 1.2f,
		gravity = -0.6f,
	)

	val ALL: Map<String, Trail> = mapOf("trail" to TRAIL)

	fun get(name: String): Trail? = ALL[name.lowercase()]
}
