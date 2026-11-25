package net.astrorbits.expr

import java.io.File
import java.util.Locale

/**
 * 导出 exp4j 的求值结果，供 web/tools/expr-parity.js 与编辑器里的 JS 实现对照。
 * 用法：ExprParity <输出文件>
 */
object ExprParity {
	private const val DURATION = 4f
	private const val COUNT = 700
	private val AGES = floatArrayOf(0f, 0.37f, 1.5f, 4f)

	private val EXPRESSIONS = listOf(
		// 优先级与结合性
		"1+2*3", "2^3^2", "-2^2", "2-3-4", "8/4/2", "2*-3", "2^-1", "2*(3+4)^2", "--t", "+t",
		// 取模与小数写法
		"10%3", "-7%3", "7%-3", "1e-3*2", ".5+5.", "1/(1+t)",
		// 变量
		"t", "d", "u", "n", "t/d", "u*2", "t*d/(1+n)",
		// exp4j 内置函数
		"sin(0.5)", "cos(t)", "tan(0.3)", "asin(0.5)", "acos(0.5)", "atan(1)",
		"sinh(0.5)", "cosh(0.5)", "tanh(0.5)", "abs(-3.5)", "floor(-1.5)", "ceil(-1.5)",
		"sqrt(2)", "cbrt(-8)", "exp(1)", "log(10)", "log10(1000)", "log2(8)",
		// 常量
		"pi", "e", "2*pi*t",
		// 模组追加的函数
		"clamp(5,0,3)", "mix(1,3,0.25)", "smoothstep(0,1,0.3)", "fract(-1.25)", "sign(-3)", "step(2,3)",
		// 组合
		"sin(pi*t)*exp(-t)+1", "0.12*t*t*t", "1.2*sin(8*t)+0.12*t*t*t", "clamp(t,0,2)*mix(1,2,u)",
		// 边界与非法写法：两边都应当拒绝或给出同样的特殊值
		"((1))", "1+", "sin()", "sin(1,2)", "x+1", "t**2", "2^^2", "clamp(1,2)",
		"sqrt(-1)", "1/0", "0/0",
	)

	@JvmStatic
	fun main(args: Array<String>) {
		require(args.isNotEmpty()) { "usage: ExprParity <output-file>" }
		val lines = ArrayList<String>()
		for (source in EXPRESSIONS) {
			val compiled = Exprs.compile(source).getOrElse {
				lines += "$source\tERR\t${it.message?.replace('\t', ' ')}"
				continue
			}
			for (age in AGES) {
				val result = runCatching { compiled.eval(age, DURATION, COUNT) }
				val text = result.getOrElse { "THROW:" + (it.message ?: it::class.java.simpleName) }
				lines += if (result.isSuccess) String.format(Locale.ROOT, "%s\t%.4f\t%.9f", source, age, text)
					else "%s\t%.4f\t%s".format(Locale.ROOT, source, age, text)
			}
		}
		File(args[0]).writeText(lines.joinToString("\n") + "\n")
		println("[expr] wrote ${EXPRESSIONS.size} expressions to ${args[0]}")
	}
}
