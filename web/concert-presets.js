(function (root, factory) {
	if (typeof module === 'object' && module.exports) module.exports = factory();
	else root.APConcertPresets = factory();
})(typeof self !== 'undefined' ? self : this, function () {
	'use strict';

	const NAMESPACE = 'astrorbitsparticle:';
	const STAGE = NAMESPACE + 'concert/';
	const ICONS = { radial_burst: 'radial', spherical_burst: 'sphere', ring_burst: 'ring' };

	function gradient(start, middle, end) {
		return [[0, start], [0.42, middle], [1, end]];
	}

	function stream(count, end, lifetime, lifetimeJitter = 0.1) {
		return { mode: 'stream', count, window: [0, end], lifetime, lifetimeJitter };
	}

	function effect(style, duration, emission, appearance, params, options = {}) {
		return {
			style: NAMESPACE + style,
			duration,
			emission: typeof emission === 'number' ? { count: emission, lifetimeJitter: 0 } : emission,
			physics: { gravity: 0 },
			appearance: {
				sprite: 'minecraft:glow',
				sizeByAge: [[0, 0.75], [0.15, 1], [0.75, 0.8], [1, 0.25]],
				alphaByAge: [[0, 0.2], [0.14, 1], [0.72, 0.82], [1, 0]],
				...appearance,
			},
			visibility: { requireScene: false, viewDistance: 128 },
			params,
			...options,
		};
	}

	function link(trigger, name) {
		return { trigger, id: STAGE + name };
	}

	const ICE = gradient('#F2FCFF', '#6CDEFF', '#4359FF');
	const GOLD = gradient('#FFF6D7', '#FFCD6A', '#EC6D29');
	const VIOLET = gradient('#F6DEFF', '#CE78F5', '#5552CC');
	const ROSE = gradient('#FFF1EF', '#FF8CAE', '#D34185');
	const MINT = gradient('#E0FFFB', '#6DFBD5', '#168EA6');
	const FLASH = [[0, 1], [0.24, 1], [1, 0]];

	const GROUPS = [
		['开场', [
			['stage_halo', '冰蓝光环', '贴地光圈先张开，减速后留下一圈蓝光。',
				effect('ring_burst', 3.2, 128, { sprite: 'minecraft:spark_0', size: 0.26, colorByAge: ICE },
					{ planeNormal: [0, 1, 0], radius: '2+8*smoothstep(0,0.8,u)', thickness: 0.18 })],
			['blue_bloom', '蓝雾星球', '蓝白星光从中心撑开，形成一层缓慢下沉的球壳。',
				effect('spherical_burst', 3.1, 185, { size: 0.37, blend: 'alpha', colorByAge: ICE },
					{ speed: 3.9, fill: 0.12, shellJitter: 0.12, flatten: 0.78 }, { physics: { gravity: -0.35, drag: 0.36 } })],
			['twin_spires', '双侧银柱', '两道近乎平行的银蓝光柱从舞台两侧升起。',
				effect('path', 4.6, stream(116, 3, 1.45), { sprite: 'minecraft:end_rod', size: 0.27, colorByAge: ICE },
					{ x: '-5.5-0.45*t', y: '6*t', z: 0, spread: 0.23 }, {
						subEffects: [{ trigger: 'start', effect: effect('path', 4.6, stream(116, 3, 1.45),
							{ sprite: 'minecraft:end_rod', size: 0.27, colorByAge: MINT }, { x: '5.5+0.45*t', y: '6*t', z: 0, spread: 0.23 }) }],
					})],
			['overture', '星门开启', '地面先亮起冰蓝光环，上升的三股螺旋接出蓝雾星球。',
				effect('spiral', 4.6, stream(225, 2.75, 1.75), { sprite: 'minecraft:spark_0', size: 0.31, colorByAge: ICE },
					{ radius: '2.1+1.7*smoothstep(0,0.6,u)', angularSpeed: 240, axialSpeed: 4.7, strands: 3, radiusJitter: 0.08, phaseJitter: 14, scatter: 0.38 },
					{ subEffects: [link('start', 'stage_halo'), link('end', 'blue_bloom')] })],
		]],
		['节拍', [
			['kick_ring', '底鼓震圈', '低位金圈快速扩张，适合单次重拍。',
				effect('ring_burst', 0.72, 100, { sprite: 'minecraft:spark_0', size: 0.34, colorByAge: GOLD, alphaByAge: FLASH },
					{ planeNormal: [0, 1, 0], radius: '0.7+8*(1-(1-u)^2)', thickness: 0.22 })],
			['snare_fan', '军鼓双扫', '珊瑚色与金色火花从中央沿两侧弧线扫出。',
				effect('path', 1.2, stream(88, 0.4, 0.76, 0.05), { sprite: 'minecraft:spark_0', size: 0.27, colorByAge: ROSE, alphaByAge: FLASH },
					{ x: '7*sin(1.9*t)', y: '3.6*sin(3*t)+0.25', z: '0.7*t', spread: 0.24, scaleJitter: 0.26 }, {
						subEffects: [{ trigger: 'start', effect: effect('path', 1.2, stream(88, 0.4, 0.76, 0.05),
							{ sprite: 'minecraft:spark_0', size: 0.27, colorByAge: GOLD, alphaByAge: FLASH },
							{ x: '-7*sin(1.9*t)', y: '3.6*sin(3*t)+0.25', z: '0.7*t', spread: 0.24, scaleJitter: 0.26 }) }],
					})],
			['strobe_bloom', '白金闪爆', '短促白闪扩成淡金扁球，适合断拍。',
				effect('spherical_burst', 0.82, 108, { sprite: 'minecraft:glitter_0', size: 0.42, colorByAge: GOLD, alphaByAge: FLASH },
					{ speed: 9.5, fill: 0.58, flatten: 0.55, originJitter: 0.3 })],
			['bass_drop', '坠光重拍', '紫色光束从高处盘旋落下，随后接出底鼓震圈。',
				effect('path', 1.9, stream(128, 0.65, 1.24, 0), { sprite: 'minecraft:spark_0', size: 0.27, colorByAge: VIOLET },
					{ x: '(2.7-2*t)*cos(8*t)', y: '8*(1-t/1.24)^2+0.2', z: '(2.7-2*t)*sin(8*t)', spread: 0.42, scaleJitter: 0.16 },
					{ subEffects: [link('end', 'kick_ring')] })],
		]],
		['副歌', [
			['neon_weave', '霓虹双绸', '青色与紫色两条波带反相起伏，横贯舞台。',
				effect('wave', 7, 178, { size: 0.31, colorByAge: MINT, alphaByAge: [[0, 0], [0.15, 0.88], [0.8, 0.85], [1, 0]] },
					{ width: 21, rows: 2, depth: 0.6, wavelength: 12, amplitude: 1.2, flowSpeed: 3.6, driftSpeed: 2.3, jitter: 0.12 }, {
						subEffects: [{ trigger: 'start', effect: effect('wave', 7, 178,
							{ size: 0.3, colorByAge: VIOLET, alphaByAge: [[0, 0], [0.15, 0.85], [0.8, 0.78], [1, 0]] },
							{ width: 21, rows: 2, depth: 1.8, wavelength: 12, amplitude: 1.35, phase: 180, flowSpeed: -3, driftSpeed: 2.3, jitter: 0.12 }) }],
					})],
			['gold_jets', '金焰连喷', '喷速按周期抬升，拉出高低交替的金色火花。',
				effect('fountain', 5.3, stream(270, 3.65, 1.42, 0.12),
					{ sprite: 'minecraft:glitter_0', size: 0.26, colorByAge: GOLD, stretch: 0.065 },
					{ spread: 13, speed: '8+4*sin(3.6*t)^2', speedJitter: 0.2, nozzleRadius: 0.5 }, { physics: { gravity: -8.5, drag: 0.12 } })],
			['chorus_wings', '双色光翼', '玫红和浅青两翼从中央展开，外端留下渐淡的光点。',
				effect('path', 3.7, stream(105, 2, 1.55, 0.06), { size: 0.25, colorByAge: ROSE },
					{ x: '-7.8*t/1.55', y: '4.8*sin(1.45*t)', z: '1.15*t', spread: 0.27, scaleJitter: 0.11 }, {
						trail: { mode: 'time', interval: 0.085, cap: 5, spread: 0.24, sizeScale: 0.83, colorByAge: ROSE },
						subEffects: [{ trigger: 'start', effect: effect('path', 3.7, stream(105, 2, 1.55, 0.06), { size: 0.25, colorByAge: MINT },
							{ x: '7.8*t/1.55', y: '4.8*sin(1.45*t)', z: '1.15*t', spread: 0.27, scaleJitter: 0.11 }, {
								trail: { mode: 'time', interval: 0.085, cap: 5, spread: 0.24, sizeScale: 0.83, colorByAge: MINT },
							}) }],
					})],
			['chorus_crown', '副歌光冠', '倾斜外环托住中央金焰，结束时收成白金闪爆。',
				effect('ring_burst', 5.25, 138, { sprite: 'minecraft:spark_0', size: 0.34, colorByAge: VIOLET },
					{ planeNormal: [0.12, 1, 0.3], radius: '5.5+2.1*sin(pi*u)', thickness: 0.32, angleJitter: 2 },
					{ subEffects: [link('start', 'gold_jets'), link('end', 'strobe_bloom')] })],
		]],
		['间奏', [
			['moon_dust', '月尘', '微亮的紫灰光尘缓慢浮动，给慢歌留出主体。',
				effect('ambience', 18, 145, { size: 0.33, blend: 'alpha', colorByAge: gradient('#D7E0FF', '#ABA7E1', '#847299'),
					alphaByAge: [[0, 0], [0.18, 0.52], [0.8, 0.48], [1, 0]] },
					{ box: [24, 6, 13], mode: ['drift', 'bob'], driftSpeed: 0.11, driftAmplitude: 1.2, bobAmplitude: 0.5, bobPeriod: 6 })],
			['silver_comet', '银蓝彗星', '亮头从左向右掠过，尾部扩散成一条蓝色碎光。',
				effect('comet', 3.2, 1, { size: 0.23, colorByAge: ICE, alphaByAge: [[0, 1], [0.77, 0.92], [1, 0]] },
					{ velocity: [6.9, 1.7, 0.7], headScale: 3.8, headColorByAge: MINT, tailCount: 112, tailLag: 1.25, tailSpread: 0.65, tailWobble: 0.18 },
					{ physics: { gravity: -0.8, drag: 0.13 } })],
			['violet_ribbon', '紫丝带', '一股窄光带沿低位横向起伏，绕过舞台中轴。',
				effect('path', 6, stream(215, 3.1, 2.8, 0.03), { size: 0.31, colorByAge: VIOLET, blend: 'alpha' },
					{ x: '7.3*t-10.2', y: '1.6+1.05*sin(2.8*t)', z: '1.75*cos(2.8*t)', spread: 0.19, scaleJitter: 0.035 })],
			['falling_glass', '玻璃雨帘', '窄幅蓝色雨帘落到方块表面后溅出青白碎点。',
				effect('rain', 10, stream(220, 7.5, 2.5, 0.08), { sprite: 'minecraft:glitter_3', size: 0.16, colorByAge: ICE, alphaByAge: [[0, 0.8], [1, 0.8]] },
					{ area: [22, 12, 2], heightOffset: 5.5, direction: [0.06, -1, 0.015], speedRange: [7, 12], wrap: true }, {
						trail: { mode: 'time', interval: 0.067, cap: 4, alphaScale: 0.78, sizeScale: 0.86, colorByAge: ICE },
						splash: { count: 4, size: 0.14, speed: 1.5, life: 0.45, colorByAge: MINT },
					})],
		]],
		['观众互动', [
			['crowd_hearts', '合唱爱心', '粉色爱心从前排缓缓升起，边飘边缩小。',
				effect('fountain', 8, stream(100, 5.3, 2.5, 0.14), { sprite: 'minecraft:heart', size: 0.42, blend: 'alpha', colorByAge: ROSE },
					{ speed: 1.75, spread: 44, nozzleRadius: 3.3, speedJitter: 0.44 }, { physics: { gravity: 0.14, drag: 0.28, wind: [0.4, 0, 0.15] } })],
			['crowd_wave', '看台人浪', '浅青波面沿看台横向移动，适合合唱点亮观众席。',
				effect('wave', 9, 270, { sprite: 'minecraft:spark_0', size: 0.29, colorByAge: MINT },
					{ width: 30, wavelength: 16, amplitude: '1+0.5*sin(1.3*t)', flowSpeed: 3.8, driftSpeed: 3, rows: 4, depth: 9, jitter: 0.17 })],
			['confetti', '庆祝纸屑', '粉金纸屑在观众头顶打转，沿斜线飘落。',
				effect('rain', 9, stream(330, 5, 3.6, 0.1),
					{ sprite: 'minecraft:generic_0', size: 0.24, sizeJitter: 0.56, blend: 'alpha', spin: 160, colorByAge: gradient('#FFF094', '#FFA4A8', '#D095F1') },
					{ area: [24, 5, 13], heightOffset: 10, direction: [0.38, -1, 0.2], speedRange: [1.4, 3.1], wrap: false },
					{ physics: { gravity: -0.55, drag: 0.45 } })],
			['phone_lights', '看台星灯', '稀疏的暖白灯点交替亮起，像观众举起的灯。',
				effect('ambience', 24, 220, { size: 0.28, colorByAge: gradient('#FFFCEC', '#FFEFC2', '#CFBDBB'),
					alphaByAge: [[0, 0], [0.09, 0.87], [0.94, 0.85], [1, 0]] },
					{ box: [30, 3, 18], mode: ['bob', 'flicker'], bobAmplitude: 0.19, bobPeriod: 4.5, flickerRate: 0.31, visibleFraction: 0.52 })],
		]],
		['谢幕', [
			['golden_willow', '垂金烟花', '高空金光向四周散开，带着短尾弯垂。',
				effect('radial_burst', 3.8, { count: 158, lifetime: 3.4, lifetimeJitter: 0.1 }, { sprite: 'minecraft:glitter_0', size: 0.29, colorByAge: GOLD },
					{ speed: 4.9, speedJitter: 0.3, originJitter: 0.32 }, {
						physics: { gravity: -2.2, drag: 0.32 },
						trail: { mode: 'time', interval: 0.12, cap: 5, sizeScale: 0.85, alphaScale: 0.8, colorByAge: GOLD },
					})],
			['prism_arch', '棱镜拱门', '青色外拱包住紫色内拱，光点从左脚扫到右脚。',
				effect('path', 5.1, stream(184, 2.6, 2.4, 0.035), { size: 0.26, colorByAge: MINT },
					{ x: '-8.8*cos(pi*t/2.4)', y: '6.7*sin(pi*t/2.4)+0.7', z: 0, spread: 0.24, scaleJitter: 0.075 }, {
						subEffects: [{ trigger: 'start', effect: effect('path', 5.1, stream(140, 2.6, 2.4, 0.035), { size: 0.25, colorByAge: VIOLET },
							{ x: '-6.7*cos(pi*t/2.4)', y: '4.9*sin(pi*t/2.4)+0.7', z: 0, spread: 0.19, scaleJitter: 0.06 }) }],
					})],
			['meteor_salute', '双彗礼炮', '金色与冰蓝彗星向两侧斜升，分别拖出碎光。',
				effect('comet', 2.8, 1, { size: 0.25, colorByAge: GOLD },
					{ velocity: [-5.9, 6.6, 0.5], headScale: 3.5, headColor: '#FFF8D1', tailCount: 98, tailLag: 0.93, tailSpread: 0.52 }, {
						physics: { gravity: -2.4, drag: 0.14 },
						subEffects: [{ trigger: 'start', effect: effect('comet', 2.8, 1, { size: 0.25, colorByAge: ICE },
							{ velocity: [5.9, 6.6, 0.5], headScale: 3.5, headColor: '#E6FCFF', tailCount: 98, tailLag: 0.93, tailSpread: 0.52 },
							{ physics: { gravity: -2.4, drag: 0.14 } }) }],
					})],
			['encore', '返场星冕', '双彗分飞时三层斜环张开，最后化作垂金烟花。',
				effect('ring_burst', 2.8, 122, { sprite: 'minecraft:spark_0', size: 0.34, colorByAge: GOLD },
					{ planeNormal: [0.2, 1, 0.28], radius: '3+6*smoothstep(0,0.85,u)', thickness: 0.28 }, {
						subEffects: [link('start', 'meteor_salute'), { trigger: 'start', effect: effect('ring_burst', 2.8, 106,
							{ sprite: 'minecraft:spark_0', size: 0.28, colorByAge: ICE },
							{ planeNormal: [-0.37, 1, -0.18], radius: '1.5+5.6*smoothstep(0,0.85,u)', thickness: 0.22 }) },
						{ trigger: 'start', effect: effect('ring_burst', 2.8, 80, { size: 0.28, colorByAge: VIOLET },
							{ planeNormal: [0.52, 1, -0.35], radius: '1+4.2*smoothstep(0,0.85,u)', thickness: 0.18 }) },
						link('end', 'golden_willow')],
					})],
		]],
	];

	const definitions = new Map(GROUPS.flatMap(([, entries]) => entries.map(([name, , , definition]) => [STAGE + name, definition])));

	function companions(definition) {
		const found = new Map();
		function visit(current) {
			for (const child of current.subEffects || []) {
				if (child.effect) visit(child.effect);
				else if (!found.has(child.id)) {
					const target = definitions.get(child.id);
					found.set(child.id, { id: child.id, json: JSON.stringify(target, null, 2) });
					visit(target);
				}
			}
		}
		visit(definition);
		return [...found.values()];
	}

	return GROUPS.map(([title, entries]) => [title, entries.map(([name, label, desc, definition]) => {
		const style = definition.style.slice(NAMESPACE.length);
		return { id: STAGE + name, name: label, desc, style, icon: ICONS[style] || style,
			json: JSON.stringify(definition, null, 2), also: companions(definition) };
	})]);
});
