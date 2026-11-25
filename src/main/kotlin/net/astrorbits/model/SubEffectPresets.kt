package net.astrorbits.model

/**
 * 子效果的命名预设：写 `{"preset": "splash"}` 就等于内联了一整份定义，
 * 参数只留需要在外面调的。展开结果仍是普通的内联定义，之后可以继续改。
 */
object SubEffectPresets {
	data class Preset(val trigger: SubEffectTrigger, val json: String)

	private val SPLASH = """
		{
		  "style": "astrorbitsparticle:radial_burst",
		  "duration": 0.7,
		  "emission": {"mode": "burst", "count": 12, "lifetime": 0.45, "lifetimeJitter": 0.25},
		  "physics": {"gravity": [0, -6, 0]},
		  "appearance": {
		    "sprite": "minecraft:splash_0",
		    "size": 0.14,
		    "color": "#BBD8FF",
		    "alphaByAge": [[0, 1], [0.6, 0.8], [1, 0]]
		  },
		  "visibility": {"requireScene": false, "viewDistance": 64},
		  "params": {"speed": 2.2, "speedJitter": 0.4, "cone": 70, "axis": [0, 1, 0]}
		}
	""".trimIndent()

	private val SPARK = """
		{
		  "style": "astrorbitsparticle:radial_burst",
		  "duration": 0.5,
		  "emission": {"mode": "burst", "count": 16, "lifetime": 0.35, "lifetimeJitter": 0.4},
		  "physics": {"gravity": [0, -8, 0]},
		  "appearance": {
		    "sprite": "minecraft:glitter_0",
		    "size": 0.12,
		    "color": "#FFC84D",
		    "alphaByAge": [[0, 1], [0.7, 0.7], [1, 0]]
		  },
		  "visibility": {"requireScene": false, "viewDistance": 64},
		  "params": {"speed": 3.2, "speedJitter": 0.6, "cone": 90, "axis": [0, 1, 0]}
		}
	""".trimIndent()

	private val SMOKE = """
		{
		  "style": "astrorbitsparticle:spherical_burst",
		  "duration": 1.6,
		  "emission": {"mode": "burst", "count": 10, "lifetime": 1.4, "lifetimeJitter": 0.3},
		  "physics": {"gravity": [0, 0.8, 0], "drag": 1.2},
		  "appearance": {
		    "sprite": "minecraft:generic_0",
		    "size": 0.5,
		    "color": "#8C8C8C",
		    "sizeByAge": [[0, 0.6], [1, 1]],
		    "alphaByAge": [[0, 0.5], [1, 0]]
		  },
		  "visibility": {"requireScene": false, "viewDistance": 64},
		  "params": {"speed": 0.6, "speedJitter": 0.5, "cone": 60, "axis": [0, 1, 0]}
		}
	""".trimIndent()

	val ALL: Map<String, Preset> = mapOf(
		"splash" to Preset(SubEffectTrigger.IMPACT, SPLASH),
		"spark" to Preset(SubEffectTrigger.IMPACT, SPARK),
		"smoke" to Preset(SubEffectTrigger.PARTICLE_END, SMOKE),
	)

	fun get(name: String): Preset? = ALL[name.lowercase()]
}
