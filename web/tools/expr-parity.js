/*
 * expr-parity.js — 对照 exp4j 与编辑器 JS 实现的求值结果
 *
 *   node web/tools/expr-parity.js            # 读 build/expr-parity.txt
 *   node web/tools/expr-parity.js <文件>
 *
 * 数据由 `gradlew exprParity` 生成（同一个表达式在 t = 0 / 0.37 / 1.5 / 4 上的值）。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const C = require('../core.js');

const DURATION = 4;
const COUNT = 700;
const file = process.argv[2] || path.resolve(__dirname, '..', '..', 'build', 'expr-parity.txt');

if (!fs.existsSync(file)) {
	console.error('[expr-parity] 缺少 ' + file + '，先跑 gradlew exprParity');
	process.exit(1);
}

let checked = 0;
let failed = 0;
const rows = [];

for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
	if (!line.trim()) continue;
	const [source, rawAge, rawValue] = line.split('\t');
	if (!source || !rawAge) continue;
	const age = Number(rawAge);

	const special = rawValue === 'NaN' ? NaN : rawValue === 'Infinity' ? Infinity
		: rawValue === '-Infinity' ? -Infinity : null;
	if (rawValue === 'ERR' || rawValue.startsWith('THROW:')) {
		let jsFails = false;
		try {
			// 期望报错的写法：编译或求值任一步抛错都算一致
			C.evalWith(C.compileExpr(source), age, DURATION, COUNT);
		} catch (err) {
			jsFails = true;
		}
		checked++;
		rows.push({ source, age, expected: 'ERR', actual: jsFails ? 'ERR' : 'ok', ok: jsFails });
		if (!jsFails) failed++;
		continue;
	}

	const expected = special === null ? Number(rawValue) : special;
	let actual;
	try {
		actual = C.evalWith(C.compileExpr(source), age, DURATION, COUNT);
	} catch (err) {
		actual = NaN;
	}
	// Kotlin 侧返回 Float，这里用相对 + 绝对容差比较
	let ok;
	if (Number.isNaN(expected)) ok = Number.isNaN(actual);
	else if (!Number.isFinite(expected)) ok = actual === expected;
	else ok = Number.isFinite(actual) && Math.abs(actual - expected) <= 1e-5 + Math.abs(expected) * 1e-6;
	checked++;
	if (!ok) failed++;
	rows.push({ source, age, expected, actual, ok });
}

if (failed) {
	console.log('不一致：');
	for (const row of rows.filter((r) => !r.ok)) {
		console.log(`  ${row.source}  t=${row.age}  exp4j=${row.expected}  js=${row.actual}`);
	}
}

console.log(`[expr-parity] ${checked - failed}/${checked} 个采样点一致`);
process.exit(failed ? 1 : 0);
