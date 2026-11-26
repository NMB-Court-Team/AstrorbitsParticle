/*
 * presets.js — 编辑器里的模板库
 *
 * category=test 的 10 条与 src/main/kotlin/net/astrorbits/server/TestPresets.kt 逐字节一致，
 * tools/golden-check.js 直接用它们和 golden/*.txt 对数。
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) module.exports = factory(require('./concert-presets.js'));
	else root.APPresets = factory(root.APConcertPresets);
})(typeof self !== 'undefined' ? self : this, function (concertGroups) {
	'use strict';

	const TEST = [
		{
			id: 'radial', name: '星辉爆发', icon: 'radial', category: 'test', style: 'radial_burst',
			desc: '500 颗全向炸开，白→金→橙的年龄渐变',
			json: `{
  "style": "astrorbitsparticle:radial_burst",
  "duration": 3.0,
  "emission": {"count": 500, "lifetime": 2.0, "lifetimeJitter": 0.15},
  "physics": {"gravity": 0.0},
  "appearance": {
    "sprite": "minecraft:glitter_0",
    "size": 0.3,
    "color": "#FFD36E",
    "colorByAge": [[0, "#FFFFFF"], [0.3, "#FFD36E"], [1, "#FF5A1F"]],
    "alphaByAge": [[0, 1.0], [0.7, 0.9], [1, 0.0]]
  },
  "visibility": {"requireScene": false, "viewDistance": 128.0},
  "params": {"speed": 8.0, "speedJitter": 0.15}
}`,
		},
		{
			id: 'spherical', name: '球状扩散', icon: 'sphere', category: 'test', style: 'spherical_burst',
			desc: '实心球扩散并轻微下坠，冷蓝色',
			json: `{
  "style": "astrorbitsparticle:spherical_burst",
  "duration": 3.0,
  "emission": {"count": 700, "lifetime": 2.4, "lifetimeJitter": 0.2},
  "physics": {"gravity": -2.5, "drag": 0.15},
  "appearance": {
    "sprite": "minecraft:glow",
    "size": 0.32,
    "color": "#7FD4FF",
    "alphaByAge": [[0, 0.9], [0.5, 0.6], [1, 0.0]]
  },
  "visibility": {"requireScene": false, "viewDistance": 128.0},
  "params": {"speed": 5.5, "fill": 1.0, "flatten": 0.85}
}`,
		},
		{
			id: 'ring', name: '紫环爆', icon: 'ring', category: 'test', style: 'ring_burst',
			desc: '略微倾斜的紫环向外扩张，亮边逐渐转为深紫',
			json: `{
  "style": "astrorbitsparticle:ring_burst",
  "duration": 3.0,
  "emission": {"count": 400, "lifetime": 2.4, "lifetimeJitter": 0.1},
  "physics": {"gravity": -1.5},
  "appearance": {
    "sprite": "minecraft:spark_0",
    "size": 0.24,
    "color": "#B388FF",
    "colorByAge": [[0, "#ECDEFF"], [0.36, "#B388FF"], [1, "#6152E6"]],
    "alphaByAge": [[0, 1.0], [0.75, 0.8], [1, 0.0]]
  },
  "visibility": {"requireScene": false, "viewDistance": 128.0},
  "params": {"planeNormal": [0.24, 1, -0.16], "speed": 8.0, "thickness": 0.28}
}`,
		},
		{
			id: 'fountain', name: '喷泉', icon: 'fountain', category: 'test', style: 'fountain',
			desc: '流式发射的锥形水柱，重力让粒子回落',
			json: `{
  "style": "astrorbitsparticle:fountain",
  "duration": 8.0,
  "emission": {
    "mode": "stream",
    "count": 400,
    "window": [0.0, 6.0],
    "lifetime": 2.0,
    "lifetimeJitter": 0.12
  },
  "physics": {"gravity": -9.8},
  "appearance": {
    "sprite": "minecraft:splash_0",
    "size": 0.18,
    "color": "#9EE7FF",
    "alphaByAge": [[0, 0.9], [0.8, 0.7], [1, 0.0]]
  },
  "visibility": {"requireScene": false, "viewDistance": 128.0},
  "params": {"axis": [0, 1, 0], "spread": 12.0, "speed": 8.0}
}`,
		},
		{
			id: 'spiral', name: '三股螺旋', icon: 'spiral', category: 'test', style: 'spiral',
			desc: '三股光带同时上升，半径与相位有随机偏移',
			json: `{
  "style": "astrorbitsparticle:spiral",
  "duration": 6.0,
  "emission": {"mode": "stream", "count": 1000, "window": [0.0, 5.5], "lifetime": 3.2, "lifetimeJitter": 0.12},
  "physics": {"gravity": 0.0},
  "appearance": {
    "sprite": "minecraft:end_rod",
    "size": 0.19,
    "color": "#8AF0FF",
    "colorByAge": [[0, "#D5FCFF"], [0.55, "#8AF0FF"], [1, "#906CFF"]],
    "alphaByAge": [[0, 0.0], [0.08, 1.0], [0.75, 0.9], [1, 0.0]]
  },
  "visibility": {"requireScene": false, "viewDistance": 128.0},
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
}`,
		},
		{
			id: 'wave', name: '波面', icon: 'wave', category: 'test', style: 'wave',
			desc: '三行粒子组成的正弦波面，整体向前推进',
			json: `{
  "style": "astrorbitsparticle:wave",
  "duration": 8.0,
  "emission": {"count": 400, "lifetime": 8.0, "lifetimeJitter": 0.0},
  "physics": {"gravity": 0.0},
  "appearance": {
    "sprite": "minecraft:glow",
    "size": 0.22,
    "color": "#66E0FF",
    "alphaByAge": [[0, 0.0], [0.1, 0.9], [0.9, 0.9], [1, 0.0]]
  },
  "visibility": {"requireScene": false, "viewDistance": 128.0},
  "params": {
    "travelAxis": [1, 0, 0],
    "amplitude": 1.2,
    "wavelength": 6.0,
    "flowSpeed": 4.0,
    "driftSpeed": 4.0,
    "width": 18.0,
    "rows": 3,
    "depth": 4.0
  }
}`,
		},
		{
			id: 'comet', name: '彗星', icon: 'comet', category: 'test', style: 'comet',
			desc: '亮核斜掠，金色尾迹向后逐渐疏散成紫色尘埃',
			json: `{
  "style": "astrorbitsparticle:comet",
  "duration": 4.0,
  "emission": {"count": 1, "lifetime": 4.0, "lifetimeJitter": 0.0},
  "physics": {"gravity": -3.4, "drag": 0.16},
  "appearance": {
    "sprite": "minecraft:glow",
    "size": 0.24,
    "sizeByAge": [[0, 1.0], [0.55, 0.82], [1, 0.32]],
    "color": "#FFE9A8",
    "colorByAge": [[0, "#FFF3C4"], [0.3, "#FFBF63"], [1, "#D879E6"]],
    "alphaByAge": [[0, 1.0], [0.85, 1.0], [1, 0.0]]
  },
  "visibility": {"requireScene": false, "viewDistance": 128.0},
  "params": {
    "velocity": [6, 4, 2],
    "headScale": 3.5,
    "headColor": "#FFFFFF",
    "tailCount": 156,
    "tailLag": 1.3,
    "tailSpread": 0.85,
    "tailFade": 1.0
  }
}`,
		},
		{
			id: 'ambience', name: '夜场氛围', icon: 'ambience', category: 'test', style: 'ambience',
			desc: '16×8×16 体积内的飘浮光尘，明灭闪烁',
			json: `{
  "style": "astrorbitsparticle:ambience",
  "duration": 15.0,
  "emission": {"count": 160, "window": [0.0, 6.0], "lifetime": 15.0, "lifetimeJitter": 0.0},
  "physics": {"gravity": 0.0},
  "appearance": {
    "sprite": "minecraft:glow",
    "size": 0.12,
    "sizeJitter": 0.35,
    "color": "#B7C9FF",
    "alphaByAge": [[0, 0.0], [0.05, 1.0], [0.95, 1.0], [1, 0.0]]
  },
  "visibility": {"requireScene": false, "viewDistance": 128.0},
  "params": {
    "box": [16, 8, 16],
    "mode": ["drift", "bob", "flicker"],
    "driftSpeed": 0.15,
    "driftAmplitude": 0.4,
    "bobAmplitude": 0.35,
    "flickerRate": 0.12,
    "visibleFraction": 0.5
  }
}`,
		},
		{
			id: 'path', name: '函数路径', icon: 'path', category: 'test', style: 'path',
			desc: '沿 +X 前进，正弦摆动叠加三次抬头',
			json: `{
  "style": "astrorbitsparticle:path",
  "duration": 6.0,
  "emission": {"mode": "stream", "count": 700, "window": [0.0, 4.0], "lifetime": 2.0, "lifetimeJitter": 0.04},
  "physics": {"gravity": 0.0},
  "appearance": {
    "sprite": "minecraft:glow",
    "size": 0.14,
    "color": "#8AF0FF",
    "alphaByAge": [[0, 0.0], [0.08, 1.0], [0.85, 0.9], [1, 0.0]]
  },
  "visibility": {"requireScene": false, "viewDistance": 160.0},
  "params": {
    "x": "6*t",
    "y": "1.2*sin(8*t)+0.12*t*t*t",
    "z": "0",
    "samples": 512,
    "spread": 0.06
  }
}`,
		},
		{
			id: 'rain', name: '雨幕', icon: 'rain', category: 'test', style: 'rain',
			desc: '雨滴从原点上方落下，保持大小和透明度，碰地溅开',
			json: `{
  "style": "astrorbitsparticle:rain",
  "duration": 12.0,
  "emission": {"mode": "stream", "count": 1350, "window": [0.0, 12.0], "lifetime": 1.7, "lifetimeJitter": 0.1},
  "physics": {"gravity": 0.0},
  "appearance": {
    "sprite": "minecraft:drip_fall",
    "size": 0.24,
    "color": "#AED6FF",
    "alphaByAge": [[0, 0.8], [1, 0.8]],
    "blend": "alpha"
  },
  "visibility": {"requireScene": false, "viewDistance": 128.0},
  "params": {
    "direction": [0.12, -1, 0.0],
    "speedRange": [10.0, 16.0],
    "area": [20, 5, 20],
    "heightOffset": 7,
    "wrap": false
  }
}`,
		},
	];

	// 演唱会模板：套用现成参数，改颜色/规模就能用
	const SHOW = [
		{
			id: 'show-golden-fountain', name: '金色喷泉', icon: 'fountain', category: 'show', style: 'fountain',
			desc: '带拉伸与金色渐变的喷泉，适合舞台中轴',
			json: `{
  "style": "astrorbitsparticle:fountain",
  "duration": 10.0,
  "loop": true,
  "emission": {"mode": "stream", "count": 600, "window": [0.0, 8.0], "lifetime": 2.4, "lifetimeJitter": 0.2},
  "physics": {"gravity": -12.0, "drag": 0.1},
  "appearance": {
    "sprite": "minecraft:glow",
    "size": 0.22,
    "sizeByAge": [[0, 1.0], [1, 0.4]],
    "color": "#FFB347",
    "colorByAge": [[0, "#FFF3C4"], [0.4, "#FFC84D"], [1, "#FF6B1A"]],
    "alphaByAge": [[0, 1.0], [0.8, 0.8], [1, 0.0]],
    "stretch": 0.4
  },
  "visibility": {"requireScene": false, "viewDistance": 128.0},
  "params": {"axis": [0, 1, 0], "spread": 10.0, "speed": 13.0, "nozzleRadius": 0.4}
}`,
		},
		{
			id: 'show-double-helix', name: '盘旋光柱', icon: 'spiral', category: 'show', style: 'spiral',
			desc: '四股光带错相绕柱上升，带细碎轨迹',
			json: `{
  "style": "astrorbitsparticle:spiral",
  "duration": 8.0,
  "loop": true,
  "emission": {"mode": "stream", "count": 1200, "window": [0.0, 8.0], "lifetime": 3.0, "lifetimeJitter": 0.14},
  "physics": {"gravity": 0.0},
  "appearance": {
    "sprite": "minecraft:end_rod",
    "size": 0.18,
    "color": "#66E0FF",
    "colorByAge": [[0, "#CBFDFF"], [0.5, "#66E0FF"], [1, "#A980FF"]],
    "alphaByAge": [[0, 0.0], [0.1, 1.0], [0.8, 0.9], [1, 0.0]]
  },
  "trail": {"mode": "time", "interval": 0.05, "cap": 6, "sizeScale": 0.75, "alphaScale": 0.6},
  "visibility": {"requireScene": false, "viewDistance": 128.0},
  "params": {
    "axis": [0, 1, 0],
    "radius": "4.2*(1-0.18*u)",
    "radiusJitter": 0.14,
    "angularSpeed": 150.0,
    "axialSpeed": 2.8,
    "strands": 4,
    "phaseJitter": 25.0,
    "scatter": 1.0
  }
}`,
		},
		{
			id: 'show-impact-rain', name: '雨幕落地', icon: 'rain', category: 'show', style: 'rain',
			desc: '带地面碰撞溅射的雨，打开预览地面可见',
			json: `{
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
  "splash": {"enabled": true, "color": "#BBD8FF", "count": 1, "size": 0.18, "speed": 1.2, "life": 0.36},
  "visibility": {"requireScene": false, "viewDistance": 128.0},
  "params": {"direction": [0.15, -1, 0.0], "speedRange": [10.0, 16.0], "area": [24, 6, 24], "heightOffset": 8, "wrap": false}
}`,
		},
		{
			id: 'show-cross-burst', name: '十字喷发', icon: 'path', category: 'show', style: 'path',
			desc: '沿 X/Z 轴交替对穿，形成旋转的十字光带，结束时炸一发',
			also: [{
				id: 'astrorbitsparticle:cross_finale',
				json: `{
  "style": "astrorbitsparticle:spherical_burst",
  "duration": 1.6,
  "emission": {"mode": "burst", "count": 220, "lifetime": 1.3, "lifetimeJitter": 0.3},
  "physics": {"gravity": [0, -3, 0], "drag": 0.6},
  "appearance": {
    "sprite": "minecraft:glitter_0",
    "size": 0.3,
    "color": "#8AF0FF",
    "alphaByAge": [[0, 1], [0.7, 0.9], [1, 0]]
  },
  "visibility": {"requireScene": false, "viewDistance": 128},
  "params": {"speed": 7.5, "speedJitter": 0.4, "cone": 180}
}`,
			}],
			json: `{
  "style": "astrorbitsparticle:path",
  "duration": 8.0,
  "subEffects": [{"trigger": "end", "id": "astrorbitsparticle:cross_finale"}],
  "emission": {"mode": "stream", "count": 1200, "window": [0, 8], "lifetime": 2.4, "lifetimeJitter": 0.05},
  "physics": {"gravity": [0, 0, 0]},
  "appearance": {
    "sprite": "minecraft:glow",
    "size": 0.18,
    "sizeJitter": 0.25,
    "color": "#8AF0FF",
    "sizeByAge": [[0, 1], [1, 0.25]],
    "alphaByAge": [[0, 0], [0.05, 1], [0.75, 0.85], [1, 0]]
  },
  "trail": {"mode": "spawn", "interval": 0.04, "cap": 10, "life": 0.4, "speed": 0.6, "spread": 0.5,
            "inherit": 0.15, "drag": 1.4, "gravity": -1.8, "sizeScale": 0.2, "alphaScale": 0.1},
  "visibility": {"requireScene": false, "viewDistance": 128},
  "params": {
    "x": "2.8*(1-2*fract(t/1.2))*cos(floor(t/1.2)*pi/2)",
    "y": "0.12*sin(6*t)",
    "z": "2.8*(1-2*fract(t/1.2))*sin(floor(t/1.2)*pi/2)",
    "samples": 1024,
    "spread": 0.04,
    "scaleJitter": 0.15
  }
}`,
		},
		{
			id: 'show-cubic-swing', name: '三次震荡', icon: 'path', category: 'show', style: 'path',
			desc: '沿 +X 前进，竖直方向正弦摆动叠加三次抬头',
			json: `{
  "style": "astrorbitsparticle:path",
  "duration": 6.0,
  "emission": {"mode": "stream", "count": 700, "window": [0.0, 4.0], "lifetime": 2.0, "lifetimeJitter": 0.04},
  "appearance": {
    "sprite": "minecraft:glow",
    "size": 0.14,
    "color": "#8AF0FF",
    "alphaByAge": [[0, 0.0], [0.08, 1.0], [0.85, 0.9], [1, 0.0]]
  },
  "trail": {"mode": "time", "interval": 0.04, "cap": 6, "sizeScale": 0.8, "alphaScale": 0.66},
  "visibility": {"requireScene": false, "viewDistance": 160.0},
  "params": {"x": "6*t", "y": "1.2*sin(8*t)+0.12*t*t*t", "z": "0", "samples": 512, "spread": 0.06}
}`,
		},
		{
			id: 'show-burst-stack', name: '三层环爆', icon: 'ring', category: 'show', style: 'ring_burst',
			desc: '大半径扇环向外扩张，叠金色渐变',
			json: `{
  "style": "astrorbitsparticle:ring_burst",
  "duration": 2.4,
  "emission": {"count": 900, "lifetime": 1.8, "lifetimeJitter": 0.25},
  "physics": {"gravity": -2.0, "drag": 0.4},
  "appearance": {
    "sprite": "minecraft:spark_0",
    "size": 0.26,
    "color": "#FFD36E",
    "colorByAge": [[0, "#FFFFFF"], [0.35, "#FFC84D"], [1, "#C2410C"]],
    "alphaByAge": [[0, 1.0], [0.6, 0.85], [1, 0.0]]
  },
  "visibility": {"requireScene": false, "viewDistance": 160.0},
  "params": {
    "planeNormal": [0, 1, 0],
    "speed": 11.0,
    "thickness": 0.6,
    "radius0": 2.0,
    "even": true,
    "angleJitter": 0.6,
    "arc": 360.0
  }
}`,
		},
	];

	const GROUPS = [['测试预设', TEST], ['样式示例', SHOW], ...concertGroups];
	return { PRESETS: GROUPS.flatMap(([, list]) => list), GROUPS, TEST, SHOW };
});
