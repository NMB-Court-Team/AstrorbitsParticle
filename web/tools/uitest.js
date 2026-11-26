/*
 * uitest.js — 用 CDP 把界面点一遍，检查状态、DOM 与脚本错误
 *
 *   node tools/uitest.js
 */
'use strict';

const { spawn } = require('child_process');
const path = require('path');
const os = require('os');

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9334;
const PAGE = process.env.AP_WEB_PAGE
	|| 'file:///' + path.resolve(__dirname, '..', 'index.html').replace(/\\/g, '/');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SCRIPT = `(async () => {
	const out = [];
	const check = (name, ok, detail) => out.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail) });
	const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
	const S = window.__studio;
	check('boot', !!S, document.getElementById('bootError').textContent);
	check('bootError hidden', document.getElementById('bootError').hidden);
	check('10 style cards', document.querySelectorAll('.style-card').length === 10, document.querySelectorAll('.style-card').length);
	const concertPresets = window.APConcertPresets.flatMap(([, entries]) => entries);
	check('24 concert presets in eight template groups', concertPresets.length === 24
		&& document.querySelectorAll('.preset-card').length === 40 && document.querySelectorAll('.preset-group').length === 8);
	check('9 sections', document.querySelectorAll('.section').length === 9);
	check('sections have icons', document.querySelectorAll('.section-head .ico use').length === 18,
		document.querySelectorAll('.section-head .ico use').length);
	check('9 section chevrons', document.querySelectorAll('.section-head .chev use').length === 9);

	// 逐个样式切换
	for (const card of document.querySelectorAll('.style-card')) {
		card.click();
		await frame();
		const styleId = S.state.def.style;
		const rows = document.querySelectorAll('.section[data-section="params"] .row').length;
		check('style ' + styleId.split(':')[1], styleId === card.dataset.style && rows > 0 && S.state.problems.length === 0, rows + ' rows');
		if (styleId === 'astrorbitsparticle:ring_burst') {
			const labels = Array.from(document.querySelectorAll('.section[data-section="params"] .row-label'));
			const normalRow = labels.find((label) => label.textContent === 'planeNormal').closest('.row');
			Array.from(normalRow.querySelectorAll('button')).find((button) => button.textContent === '竖直 XY').click();
			check('ring plane shortcut updates the normal', S.state.def.params.planeNormal.join(',') === '0,0,1');
			const radiusRow = Array.from(document.querySelectorAll('.section[data-section="params"] .row'))
				.find((row) => row.querySelector('.row-label').textContent === 'radius');
			radiusRow.querySelector('input[type="checkbox"]').click();
			check('ring radius is optional and can be enabled', Number.isFinite(S.state.def.params.radius));
		}
	}

	// 模板库 → 点第一个模板
	document.getElementById('btnTemplates').click();
	await frame();
	check('template modal open', !document.getElementById('modal').hidden);
	const firstTpl = document.querySelector('.tpl-card');
	const tplName = firstTpl && firstTpl.querySelector('b').textContent;
	if (firstTpl) firstTpl.click();
	await frame();
	check('template applied', document.getElementById('modal').hidden && S.state.def.style.includes('radial'), tplName);
	document.querySelector('[data-tab="command"]').click();
	await frame();
	const firstCommand = document.getElementById('outputBody').textContent.trim();
	check('command starts with inline definition',
		firstCommand.startsWith('/astrorticle effect play {') && firstCommand.endsWith('}'),
		firstCommand.slice(0, 48));
	const originalCreateURL = URL.createObjectURL;
	const originalLinkClick = HTMLAnchorElement.prototype.click;
	let downloadedBlob, downloadedName;
	URL.createObjectURL = (blob) => { downloadedBlob = blob; return 'blob:test'; };
	HTMLAnchorElement.prototype.click = function () { downloadedName = this.download; };
	try {
		document.getElementById('btnDownload').click();
		check('function download has no command slash', downloadedName.endsWith('.mcfunction')
			&& (await downloadedBlob.text()) === firstCommand.slice(1) + '\\n', downloadedName);
	} finally {
		URL.createObjectURL = originalCreateURL;
		HTMLAnchorElement.prototype.click = originalLinkClick;
	}
	document.querySelector('[data-tab="json"]').click();
	await frame();

	// 种子改变 → 采样结果改变
	S.state.age = 1;
	await frame();
	const before = Array.from(S.sample(1).x.subarray(0, 4)).map((v) => v.toFixed(3)).join(',');
	const seedInput = document.getElementById('seedInput');
	seedInput.value = '999';
	seedInput.dispatchEvent(new Event('change'));
	await frame();
	const after = Array.from(S.sample(1).x.subarray(0, 4)).map((v) => v.toFixed(3)).join(',');
	check('seed changes samples', before !== after, before + ' → ' + after);
	seedInput.value = '12345';
	seedInput.dispatchEvent(new Event('change'));
	await frame();

	// 数量改 2000 → bound 跟随
	const countRow = Array.from(document.querySelectorAll('.section[data-section="emission"] .row'))
		.find((row) => row.querySelector('.row-label').textContent === '粒子数');
	const countInput = countRow.querySelector('input');
	countInput.value = '2000';
	countInput.dispatchEvent(new Event('input'));
	countInput.dispatchEvent(new Event('change'));
	await frame();
	check('count 2000 rebound', S.state.bound.count === 2000 && S.state.def.emission.count === 2000, S.state.bound.count);
	countInput.value = '500';
	countInput.dispatchEvent(new Event('input'));
	countInput.dispatchEvent(new Event('change'));
	await frame();

	// 轨迹开关
	const trailSection = document.querySelector('.section[data-section="trail"]');
	trailSection.querySelector('.section-head').click();
	await frame();
	let toggle = trailSection.querySelector('.toggle input');
	toggle.click();
	await frame();
	check('trail enabled', !!S.state.def.trail, JSON.stringify(S.state.def.trail));
	const trailRows = trailSection.querySelectorAll('.row').length;
	check('trail rows expanded', trailRows >= 8, trailRows);

	// 溅射开关 + 地面
	const splashSection = document.querySelector('.section[data-section="splash"]');
	splashSection.querySelector('.section-head').click();
	await frame();
	toggle = splashSection.querySelector('.toggle input');
	toggle.click();
	await frame();
	check('splash enabled', !!S.state.def.splash);
	const ground = document.getElementById('chkGround');
	ground.checked = true;
	ground.dispatchEvent(new Event('change'));
	await frame();
	check('ground plane on', S.state.useGround && Number.isFinite(S.state.playback.groundY), S.state.playback.groundY);

	// 输出页签
	document.querySelector('[data-tab="command"]').click();
	await frame();
	const commandText = document.getElementById('outputBody').textContent;
	check('command is one inline line',
		commandText.startsWith('/astrorticle effect play {')
		&& commandText.trim().split('\\n').length === 1
		&& !commandText.includes('# '),
		commandText.length + ' chars');
	document.querySelector('[data-tab="diag"]').click();
	await frame();
	check('diag tab', document.getElementById('outputBody').textContent.includes('参数问题'));
	check('diag shows sprite', document.getElementById('outputBody').textContent.includes('贴图'));

	// JSON 编辑模式
	document.getElementById('btnEditJson').click();
	await frame();
	const jsonText = document.getElementById('jsonText');
	check('json edit mode', !document.getElementById('jsonEditor').hidden && jsonText.value.length > 100, jsonText.value.length);
	jsonText.value = jsonText.value.replace(/"count": \\d+/, '"count": 777');
	document.getElementById('btnJsonApply').click();
	await frame();
	check('json apply', S.state.def.emission.count === 777, S.state.def.emission.count);
	document.getElementById('btnEditJson').click();
	await frame();
	check('json edit reopens with applied value',
		!document.getElementById('jsonEditor').hidden && jsonText.value.includes('777'));
	const draftDoc = S.state.activeDoc;
	const draftText = jsonText.value.replace('"count": 777', '"count": 778');
	jsonText.value = draftText;
	jsonText.dispatchEvent(new Event('input'));
	document.querySelector('[data-tab="command"]').click();
	check('command uses applied definition', document.getElementById('outputBody').textContent.includes('777'));
	document.querySelector('[data-tab="json"]').click();
	check('draft survives output switch', jsonText.value === draftText);
	document.querySelectorAll('.tab')[0].click();
	check('draft hidden on another document', document.getElementById('jsonEditor').hidden);
	document.querySelectorAll('.tab')[draftDoc].click();
	check('draft restored with its document', jsonText.value === draftText);
	const libraryBeforeDraft = S.state.library.length;
	document.getElementById('btnSave').click();
	check('save requires applying the draft', S.state.library.length === libraryBeforeDraft && S.state.def.emission.count === 777);
	const originalConfirm = window.confirm;
	window.confirm = () => false;
	try {
		S.state.def.emission.count = 779;
		S.commit();
		document.getElementById('btnJsonApply').click();
		check('stale draft cannot silently overwrite the form', S.state.def.emission.count === 779 && jsonText.value === draftText);
		document.querySelector('.tab.on .close').click();
		check('draft close can be cancelled', S.state.activeDoc === draftDoc && !document.getElementById('jsonEditor').hidden);
	} finally {
		window.confirm = originalConfirm;
	}
	document.getElementById('btnJsonRevert').click();
	check('discard draft leaves applied changes intact', document.getElementById('jsonEditor').hidden && S.state.def.emission.count === 779);

	// 贴图清单与导出
	const spriteSelect = document.querySelector('.section[data-section="appearance"] select.sel');
	check('sprite options', spriteSelect && spriteSelect.options.length > 10, spriteSelect ? spriteSelect.options.length : 0);
	check('download button', !!document.getElementById('btnDownload'));

	// 动画状态
	const ageBefore = S.state.age;
	document.getElementById('btnPlay').click();
	await frame();
	check('pause', S.state.playing === false);
	document.getElementById('btnPlay').click();
	await frame();
	check('play', S.state.playing === true);

	// 时间轴拖动
	const range = document.getElementById('timeRange');
	range.value = '1.5';
	range.dispatchEvent(new Event('input'));
	await frame();
	check('scrub', Math.abs(S.state.age - 1.5) < 1e-6, S.state.age);

	// 视图按钮
	document.querySelector('#camPresets button[data-cam="top"]').click();
	await frame();
	check('camera preset', S.state.camera.pitch > 60, S.state.camera.pitch);
	document.getElementById('btnFit').click();
	await frame();
	check('fit', S.state.camera.dist > 0 && S.state.camera.dist <= 48, S.state.camera.dist.toFixed(1));

	// 说明与导入
	document.getElementById('btnHelp').click();
	await frame();
	check('help modal', document.getElementById('modalBody').textContent.includes('快捷键'));
	document.getElementById('modalClose').click();
	await frame();

	// 键盘
	const playingBefore = S.state.playing;
	const ageBeforeKey = S.state.age;
	window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
	await frame();
	check('space toggles', S.state.playing === !playingBefore,
		'before=' + playingBefore + ' after=' + S.state.playing + ' age=' + ageBeforeKey.toFixed(2) + '→' + S.state.age.toFixed(2) + ' dur=' + S.state.def.duration);
	window.dispatchEvent(new KeyboardEvent('keydown', { key: '3' }));
	await frame();
	check('digit switches style', S.state.def.style.includes('ring'), S.state.def.style);

	// 曲线编辑器存在且可点
	document.querySelector('.section[data-section="appearance"] .section-head').click();
	await frame();
	const curve = document.querySelector('.curve-editor svg');
	check('curve editor', !!curve && curve.querySelectorAll('circle').length >= 2,
		curve ? curve.querySelectorAll('curve, circle').length : 0);

	// 样式参数：多选 chip、颜色继承、数值区间
	document.querySelectorAll('.style-card')[7].click();
	await frame();
	const chips = document.querySelectorAll('.section[data-section="params"] .chip-multi');
	check('ambience mode chips', chips.length === 3, chips.length);
	if (chips.length) { chips[0].click(); await frame(); }
	check('chip toggles param',
		Array.isArray(S.state.def.params.mode) && !S.state.def.params.mode.includes('drift'),
		JSON.stringify(S.state.def.params.mode));

	document.querySelectorAll('.style-card')[6].click();
	await frame();
	const inherit = Array.from(document.querySelectorAll('.section[data-section="params"] .toggle'))
		.find((el) => el.textContent.includes('继承外观颜色'));
	check('comet color inherit control', !!inherit);
	if (inherit) {
		inherit.querySelector('input').click();
		await frame();
		check('headColor set', typeof S.state.def.params.headColor === 'string', S.state.def.params.headColor);
	}
	check('no params problems after edits', S.state.problems.length === 0, S.state.problems.join(';'));

	// 效果库与子效果
	document.getElementById('btnSave').click();
	await frame();
	check('library row added', document.querySelectorAll('.library-row').length >= 1, document.querySelectorAll('.library-row').length);
	check('library persisted', (() => { try { return !!localStorage.getItem('ap.studio.library.v1'); } catch (e) { return false; } })());

	const subSection = document.querySelector('.section[data-section="sub"]');
	if (!subSection.classList.contains('open')) subSection.querySelector('.section-head').click();
	await frame();
	check('sub list empty by default', S.state.def.subEffects.length === 0, S.state.def.subEffects.length);
	const addSub = Array.from(subSection.querySelectorAll('.btn')).find((b) => b.textContent.includes('+ 添加'));
	check('add sub effect button', !!addSub);
	addSub.click();
	await frame();
	const subSection2 = document.querySelector('.section[data-section="sub"]');
	check('sub effect row added', S.state.def.subEffects.length === 1, S.state.def.subEffects.length);
	const triggerButtons = subSection2.querySelectorAll('.sub-card .seg button');
	check('sub trigger options', Array.from(triggerButtons, (button) => button.textContent).join(',') === '开始,结束,碰撞,消失');
	Array.from(triggerButtons).find((b) => b.textContent === '碰撞').click();
	await frame();
	const subSection3 = document.querySelector('.section[data-section="sub"]');
	check('trigger switches to impact', subSection3.querySelector('.sub-card .seg button.on').textContent === '碰撞',
		subSection3.querySelector('.sub-card .seg button.on').textContent);
	check('new reference waits for a target', !S.state.def.subEffects[0].id);
	check('sub card rendered', !!subSection3.querySelector('.sub-card'));
	const targetSelect = subSection3.querySelector('.sub-card select');
	check('target select lists library', targetSelect && targetSelect.options.length >= 2, targetSelect ? targetSelect.options.length : 0);
	targetSelect.selectedIndex = 1;
	const libraryTargetId = targetSelect.value;
	targetSelect.dispatchEvent(new Event('change'));
	check('target picked from library gets namespace', S.state.def.subEffects[0].id === 'astrorbitsparticle:' + libraryTargetId);
	const editButton = document.querySelector('.section[data-section="sub"] .sub-actions .btn');
	check('edit sub effect button', !!editButton);
	document.querySelector('[data-tab="diag"]').click();
	await frame();
	check('diag lists sub effect', document.getElementById('outputBody').textContent.includes('子效果'));
	document.querySelector('[data-tab="json"]').click();
	await frame();
	if (editButton) {
		editButton.click();
		await frame();
		check('sub effect loaded', document.getElementById('effectName').value === libraryTargetId, document.getElementById('effectName').value);
	}

	// 基础里的配置 id 与备注，样式参数紧跟基础
	const baseLabels = Array.from(document.querySelectorAll('.section[data-section="base"] .row-label')).map((n) => n.textContent);
	check('base has id and note', baseLabels[0] === '配置 id' && baseLabels[1] === '备注', baseLabels.join(','));
	const moduleLabels = Array.from(document.querySelectorAll('.module-list li span')).map((n) => n.textContent);
	check('style params right after base', moduleLabels[1] === '样式参数', moduleLabels.join(','));
	check('sub effect last', moduleLabels[moduleLabels.length - 1] === '子效果', moduleLabels[moduleLabels.length - 1]);
	const baseRow = (label) => Array.from(document.querySelectorAll('.section[data-section="base"] .row'))
		.find((row) => row.querySelector('.row-label').textContent === label);
	const noteInput = baseRow('备注').querySelector('input');
	noteInput.value = '测试用备注';
	noteInput.dispatchEvent(new Event('input'));
	await frame();
	check('note stored', S.state.effectNote === '测试用备注', S.state.effectNote);
	const idInput = baseRow('配置 id').querySelector('input');
	idInput.value = 'stage_left';
	idInput.dispatchEvent(new Event('input'));
	await frame();
	check('id synced to toolbar', document.getElementById('effectName').value === 'stage_left'
		&& document.querySelector('.tab.on .label').textContent === 'stage_left', S.state.effectName);
	idInput.value = 'Bad Id';
	idInput.dispatchEvent(new Event('input'));
	await frame();
	check('invalid id warns', !!document.querySelector('.section[data-section="base"] .row-doc.warn'));
	idInput.value = 'stage_left';
	idInput.dispatchEvent(new Event('input'));
	await frame();

	// 曲线编辑器：重置要同时重画表格
	const sizeRow = Array.from(document.querySelectorAll('.section[data-section="appearance"] .row'))
		.find((row) => row.querySelector('.row-label').textContent === '尺寸曲线');
	const curveSvg = sizeRow.querySelector('.curve-editor svg');
	// 在曲线中间点一下 → 加一个点（表格与数据都变）
	const curveRect = curveSvg.getBoundingClientRect();
	curveSvg.dispatchEvent(new PointerEvent('pointerdown', {
		bubbles: true, button: 0, pointerId: 1,
		clientX: curveRect.left + curveRect.width * 0.5,
		clientY: curveRect.top + curveRect.height * 0.2,
	}));
	window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
	await frame();
	check('curve add point', curveSvg.querySelectorAll('circle').length === 3,
		curveSvg.querySelectorAll('circle').length);
	const dBefore = curveSvg.querySelector('path').getAttribute('d');
	sizeRow.querySelector('.curve-editor-foot button').click();
	await frame();
	check('curve reset redraws chart',
		curveSvg.querySelector('path').getAttribute('d') !== dBefore
		&& curveSvg.querySelectorAll('circle').length === 2,
		curveSvg.querySelectorAll('circle').length + ' points');
	check('curve reset restores data',
		JSON.stringify(S.state.def.appearance.sizeByAge) === JSON.stringify([[0, 1], [1, 0]]),
		JSON.stringify(S.state.def.appearance.sizeByAge));

	// 用纹理原色：基色归白、渐变清空
	const textureColorButton = () => Array.from(document.querySelectorAll('.section[data-section="appearance"] .btn'))
		.find((b) => b.textContent.includes('纹理原色'));
	check('texture color button', !!textureColorButton());
	S.state.def.appearance.color = '#FF0000';
	S.state.def.appearance.colorByAge = [[0, '#FFFFFF'], [1, '#FF0000']];
	S.commit({ structure: true });
	await frame();
	if (textureColorButton()) textureColorButton().click();
	await frame();
	check('texture color applied',
		S.state.def.appearance.color === '#FFFFFF' && S.state.def.appearance.colorByAge === null,
		S.state.def.appearance.color);

	// 轨道相机：滚轮朝光标缩放、右键平移、双击对准
	const viewCanvas = document.getElementById('view');
	const box = viewCanvas.getBoundingClientRect();
	const camBefore = { dist: S.state.camera.dist, target: S.state.camera.target.slice() };
	viewCanvas.dispatchEvent(new WheelEvent('wheel', {
		bubbles: true, cancelable: true, deltaY: -300,
		clientX: box.left + box.width * 0.8, clientY: box.top + box.height * 0.3,
	}));
	await frame();
	check('wheel zooms in', S.state.camera.dist < camBefore.dist, S.state.camera.dist.toFixed(2));
	const drift = Math.abs(S.state.camera.target[0] - camBefore.target[0]) + Math.abs(S.state.camera.target[2] - camBefore.target[2]);
	check('zoom drift is capped per event', drift <= camBefore.dist * 0.5 + 1e-3, drift.toFixed(3));
	const cornerX = box.left + box.width * 0.9;
	const cornerY = box.top + box.height * 0.15;
	for (let i = 0; i < 20; i++) {
		viewCanvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120, clientX: cornerX, clientY: cornerY }));
	}
	await frame();
	const offset = Math.hypot(S.state.camera.target[0], S.state.camera.target[1], S.state.camera.target[2]);
	check('repeated zoom does not run away', offset < 40, offset.toFixed(2));
	check('zoom can go closer', S.state.camera.dist <= 1.5, S.state.camera.dist.toFixed(2));
	const targetBeforePan = S.state.camera.target.slice();
	const cx = box.left + box.width * 0.5;
	const cy = box.top + box.height * 0.5;
	viewCanvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2, buttons: 2, pointerId: 7, clientX: cx, clientY: cy }));
	viewCanvas.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 7, buttons: 2, clientX: cx + 60, clientY: cy + 30 }));
	viewCanvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7, clientX: cx + 60, clientY: cy + 30 }));
	await frame();
	const panned = Math.abs(S.state.camera.target[0] - targetBeforePan[0]) + Math.abs(S.state.camera.target[1] - targetBeforePan[1]);
	check('right drag pans', panned > 0.01, panned.toFixed(3));
	viewCanvas.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: box.left + box.width * 0.7, clientY: box.top + box.height * 0.6 }));
	await frame();
	check('double click refocus', !!S.state.camera.target && S.state.camera.target.every(Number.isFinite));

	// 轨迹不占粒子预算
	S.state.def.trail = { mode: 'time', interval: 0.05, cap: 6, spread: 0, drift: 0, sizeScale: 0.8, alphaScale: 0.6, color: null };
	S.commit({ structure: true });
	await frame();
	const playbackNow = S.state.playback;
	check('trail counted separately',
		playbackNow.trailMaxParticles > 0
		&& playbackNow.maxParticles === playbackNow.budgetParticles + playbackNow.trailMaxParticles,
		playbackNow.budgetParticles + ' + ' + playbackNow.trailMaxParticles + ' = ' + playbackNow.maxParticles);
	check('hud shows trail row', !document.getElementById('hudTrailRow').hidden
		&& document.getElementById('hudBudget').textContent === String(playbackNow.budgetParticles),
		document.getElementById('hudBudget').textContent);
	S.state.def.trail = null;
	S.commit({ structure: true });
	await frame();

	// spawn 模式轨迹：子粒子独立存在，且不占粒子预算
	S.state.def.trail = { mode: 'spawn', interval: 0.05, distance: 0.5, lag: 1, cap: 20, spread: 0.3,
		drift: 0, sizeScale: 0.2, alphaScale: 0.05, color: null, life: 0.5, speed: 1, inherit: 0.2, drag: 0.5, gravity: -0.5 };
	S.commit({ structure: true });
	await frame();
	const spawnPlayback = S.state.playback;
	spawnPlayback.sample(0.2);
	spawnPlayback.sample(0.4);
	const withChildren = spawnPlayback.sample(0.6);
	check('spawn trail emits children', withChildren.count > spawnPlayback.sourceMaxParticles,
		withChildren.count + ' > ' + spawnPlayback.sourceMaxParticles);
	check('spawn trail keeps budget',
		spawnPlayback.trailMaxParticles > 0 && spawnPlayback.budgetParticles < spawnPlayback.maxParticles,
		spawnPlayback.budgetParticles + ' / ' + spawnPlayback.maxParticles);
	const rewound = spawnPlayback.sample(0.1);
	check('spawn trail resets on rewind', rewound.count <= spawnPlayback.sourceMaxParticles + 1, rewound.count);
	S.state.def.trail = null;
	S.commit({ structure: true });
	await frame();

	// 网格线对齐：缩放时线不跟着滑动
	const lines6 = S.gridLines(6, 1);
	const lines65 = S.gridLines(6.5, 1);
	check('grid lines on integer coords', lines6.every((v) => Math.abs(v - Math.round(v)) < 1e-6), lines6.length);
	check('grid lines stable across zoom',
		lines6.filter((v) => lines65.includes(v)).length === lines6.length, lines6.length + '/' + lines65.length);
	const linesFar = S.gridLines(40, 8);
	check('coarse grid also aligned', linesFar.every((v) => Math.abs(v / 8 - Math.round(v / 8)) < 1e-6), linesFar.length);

	// 轨迹预设：一行参数展开成 spawn 模式，继承 0.1 速度
	const trailPresetDef = window.APEffect.parseDefinition(JSON.stringify({
		style: 'astrorbitsparticle:comet',
		trail: { preset: 'trail' },
	}));
	check('trail preset expands', trailPresetDef.trail.mode === 'spawn'
		&& Math.abs(trailPresetDef.trail.inherit - 0.1) < 1e-6
		&& trailPresetDef.trail.cap === 12,
		JSON.stringify({ mode: trailPresetDef.trail.mode, inherit: trailPresetDef.trail.inherit }));
	const overridden = window.APEffect.parseDefinition(JSON.stringify({
		style: 'astrorbitsparticle:comet',
		trail: { preset: 'trail', interval: 0.03, cap: 20 },
	}));
	check('trail preset honours overrides', Math.abs(overridden.trail.interval - 0.03) < 1e-6 && overridden.trail.cap === 20,
		overridden.trail.interval + '/' + overridden.trail.cap);

	// 命名预设：{"preset": "splash"} 展开成内联定义，编辑器里一键插入
	const presetDef = window.APEffect.parseDefinition(JSON.stringify({
		style: 'astrorbitsparticle:ring_burst',
		subEffects: [{ preset: 'splash' }],
	}));
	check('preset expands to inline definition',
		presetDef.subEffects.length === 1
		&& presetDef.subEffects[0].trigger === 'impact'
		&& !!presetDef.subEffects[0].effect,
		presetDef.subEffects[0] && presetDef.subEffects[0].trigger);
	const presetJson = window.APEffect.definitionToJson(presetDef);
	check('preset serializes as inline effect', !!presetJson.subEffects[0].effect);

	const subPanel2 = document.querySelector('.section[data-section="sub"]');
	if (!subPanel2.classList.contains('open')) subPanel2.querySelector('.section-head').click();
	await frame();
	const presetTags = Array.from(document.querySelectorAll('.section[data-section="sub"] .preset-tag'));
	check('preset buttons shown', presetTags.length >= 3, presetTags.map((t) => t.textContent).join(','));
	const splashPresetTag = presetTags.find((t) => t.textContent === 'splash');
	if (splashPresetTag) {
		const before = S.state.def.subEffects.length;
		splashPresetTag.click();
		await frame();
		const last = S.state.def.subEffects[S.state.def.subEffects.length - 1];
		check('preset button adds inline link',
			S.state.def.subEffects.length === before + 1 && !!last.effect && last.trigger === 'impact',
			last && last.effect && last.effect.style);
	}

	// 内联嵌套定义：进入、编辑、写回根文档
	const nestedEngine = S.parseDefinition ? S.parseDefinition : null;
	const nestedDef = window.APEffect.parseDefinition(JSON.stringify({
		style: 'astrorbitsparticle:ring_burst',
		duration: 2.4,
		emission: { mode: 'burst', count: 40, lifetime: 2 },
		subEffects: [{ trigger: 'end', effect: {
			style: 'astrorbitsparticle:spherical_burst',
			duration: 1.2,
			emission: { mode: 'burst', count: 30, lifetime: 1 },
		} }],
		visibility: { requireScene: false, viewDistance: 64 },
	}));
	S.state.rootDef = nestedDef;
	S.state.defPath = [];
	S.state.def = nestedDef;
	if (S.state.docs[0]) S.state.docs[0].def = nestedDef;
	S.commit({ structure: true });
	await frame();
	const subPanel = document.querySelector('.section[data-section="sub"]');
	if (!subPanel.classList.contains('open')) subPanel.querySelector('.section-head').click();
	await frame();
	const inlineBtn = Array.from(document.querySelectorAll('.section[data-section="sub"] .btn'))
		.find((b) => b.textContent.includes('编辑此效果'));
	check('inline sub effect has edit button', !!inlineBtn);
	if (inlineBtn) {
		inlineBtn.click();
		await frame();
		check('entered nested definition', S.state.def.style === 'astrorbitsparticle:spherical_burst', S.state.def.style);
		check('breadcrumb shown', !!document.querySelector('.defpath')
			&& document.querySelector('.defpath').textContent.includes('子效果 #1'));
		// 在嵌套层改参数，写回根文档
		S.state.def.duration = 0.9;
		S.commit();
		await frame();
		const rootJson = JSON.parse(JSON.stringify(window.APEffect.definitionToJson(S.state.rootDef)));
		check('nested edit lands in root json', rootJson.subEffects[0].effect.duration === 0.9,
			rootJson.subEffects[0].effect.duration);
		document.querySelector('.defpath-item').click();
		await frame();
		check('exit nested returns to root', S.state.defPath.length === 0 && S.state.def.style === 'astrorbitsparticle:ring_burst');
	}

	// 模板标签：带子效果的模板要标出来，点一下跳到对应分区
	const railCards = Array.from(document.querySelectorAll('.preset-card'));
	const crossCard = railCards.find((card) => card.textContent.includes('十字喷发'));
	check('template with sub effect shows tag', !!crossCard && !!crossCard.querySelector('.preset-tag'),
		crossCard ? crossCard.querySelectorAll('.preset-tag').length : 0);
	const subTag = crossCard ? Array.from(crossCard.querySelectorAll('.preset-tag')).find((t) => t.textContent.includes('子效果')) : null;
	check('sub effect tag text', !!subTag && subTag.textContent.includes('end→cross_finale'),
		subTag ? subTag.textContent : '');
	if (subTag) {
		subTag.click();
		await frame();
		check('tag loads template with sub effect', S.state.def.subEffects.length === 1, S.state.def.subEffects.length);
		check('tag opens sub section', document.querySelector('.section[data-section="sub"]').classList.contains('open'));
	}

	// 雨幕落地只用客户端溅射，不带子效果
	const rainCard = Array.from(document.querySelectorAll('.preset-card')).find((c) => c.textContent.includes('雨幕落地'));
	check('rain template uses splash only', !!rainCard
		&& !Array.from(rainCard.querySelectorAll('.preset-tag')).some((t) => t.textContent.includes('子效果'))
		&& Array.from(rainCard.querySelectorAll('.preset-tag')).some((t) => t.textContent.includes('溅射')),
		rainCard ? rainCard.querySelectorAll('.preset-tag').length : 0);
	if (rainCard) {
		rainCard.click();
		await frame();
		check('rain template has no sub effect', S.state.def.subEffects.length === 0, S.state.def.subEffects.length);
		check('rain template keeps splash', !!S.state.def.splash, !!S.state.def.splash);
	}

	// 雨滴落地不该出现“多颗粒子”：模板去掉拉伸，溅射只留一颗
	const rainDef = S.state.def;
	check('rain has no stretch', !rainDef.appearance.stretch, rainDef.appearance.stretch);
	check('rain splash is single', rainDef.splash && rainDef.splash.count === 1, rainDef.splash && rainDef.splash.count);
	const Fx = window.APEffect;
	const ring = Fx.parseDefinition({ style: 'astrorbitsparticle:ring_burst', duration: 4,
		emission: { count: 16, lifetime: 4, lifetimeJitter: 0 }, physics: { gravity: 0 },
		params: { planeNormal: [0, 0, 3], radius: '2+t', radius0: 50, speed: 20 } });
	const ringSample = Fx.sampleRaw(Fx.bind(ring).bound, new window.APCore.Rand(10), 1);
	check('explicit ring radius and normal control the plane', ringSample.count === 16
		&& ringSample.z.subarray(0, ringSample.count).every((z) => Math.abs(z) < 1e-5)
		&& ringSample.x.subarray(0, ringSample.count).every((x, i) => Math.abs(Math.hypot(x, ringSample.y[i]) - 3) < 1e-5));
	const stops = [[0, '#FF0000'], [0.5, '#00FF00'], [1, '#0000FF']];
	const colored = Fx.parseDefinition({ style: 'astrorbitsparticle:comet', duration: 4,
		appearance: { color: '#FFFFFF', sizeByAge: [[0, 1], [1, 1]] },
		params: { headColor: '#FFFFFF', headColorByAge: stops, tailCount: 0 },
		trail: { interval: 0.2, cap: 3, color: '#FFFFFF', colorByAge: stops },
		splash: { count: 1, life: 1, color: '#FFFFFF', colorByAge: stops } });
	const coloredExport = Fx.parseDefinition(Fx.minimalDefinition(colored));
	const colorBound = Fx.bind(coloredExport).bound;
	const rgb = (value) => value & 0xffffff;
	const colorPlayback = new Fx.Playback(colorBound, '10', [0, 0, 0]);
	const streak = colorPlayback.sample(2, true);
	check('comet head and trail evaluate their own gradients', streak.count === 4
		&& [0x00ff00, 0xff0000, 0x00ff00, 0x0000ff].every((color, i) => rgb(streak.argb[i]) === color));
	const splashColor = new window.APCore.ParticleBuffer();
	colorPlayback.spawnSplash(0, 0, 0, 0, 1);
	colorPlayback.appendSplashes(splashColor, 0.5);
	check('splash gradient follows its own lifetime', splashColor.count === 1 && rgb(splashColor.argb[0]) === 0x00ff00);
	const basicRain = Fx.parseDefinition({ style: 'astrorbitsparticle:rain' });
	const basicRainAppearance = Fx.bind(basicRain).bound.appearance;
	check('rain defaults to constant size and opacity with collisions', !!basicRain.splash
		&& basicRainAppearance.sizeByAge.at(1) === 1 && basicRainAppearance.alphaByAge.at(1) === 1);
	const customRain = Fx.parseDefinition({ style: 'astrorbitsparticle:rain', splash: { enabled: false },
		appearance: { sizeByAge: [[0, 1], [1, 0]], alphaByAge: [[0, 1], [0.7, 1], [1, 0]] } });
	const exportedRain = Fx.parseDefinition(Fx.minimalDefinition(customRain));
	check('rain export preserves disabled collision and custom fade', !exportedRain.splash
		&& Fx.bind(exportedRain).bound.appearance.alphaByAge.at(1) === 0
		&& Fx.bind(exportedRain).bound.appearance.sizeByAge.at(1) === 0);
	rainDef.appearance.stretch = 0.12;
	S.commit();
	await frame();
	const diagText = (() => {
		document.querySelector('[data-tab="diag"]').click();
		return document.getElementById('outputBody').textContent;
	})();
	check('stretch with splash is flagged', diagText.includes('凭空多出'));
	document.querySelector('[data-tab="json"]').click();
	await frame();
	rainDef.appearance.stretch = 0;
	S.commit();
	await frame();

	// 一次落地只溅一次：同一颗雨滴在寿命内不再重复触发
	const rainTemplate2 = window.APPresets.PRESETS.find((p) => p.id === 'show-impact-rain');
	S.applyPreset(rainTemplate2, true);
	await frame();
	const splashPlayback = new Fx.Playback(S.state.bound, S.state.seed, [0, 0, 0], { groundY: 0 });
	const collided = new Set();
	let duplicate = false;
	let belowGround = false;
	for (let step = 0; step < 400; step++) {
		const age = step * 0.05;
		const before = splashPlayback.splashSerial;
		splashPlayback.tickSplash(age);
		let newContacts = 0;
		for (const [cycle, passes] of splashPlayback.landedPasses) {
			for (const key of passes.keys()) {
				const contact = cycle + ':' + key;
				if (!collided.has(contact)) { collided.add(contact); newContacts++; }
			}
		}
		if (splashPlayback.splashSerial - before !== newContacts) duplicate = true;
		const visible = splashPlayback.sample(age, false);
		if (visible.y.subarray(0, visible.count).some((y) => y < 0)) belowGround = true;
	}
	check('one splash per drop life', collided.size > 0 && !duplicate, collided.size + ' collided drops');
	check('ground collision hides rain immediately', !belowGround);
	splashPlayback.resetSplash();
	check('rewinding rain clears collision history', splashPlayback.landedPasses.size === 0);

	for (const mode of ['time', 'distance', 'spawn']) {
		const wrapped = Fx.parseDefinition({ style: 'astrorbitsparticle:rain', duration: 900, loop: true,
			emission: { count: 1, lifetime: 900, lifetimeJitter: 0 }, physics: { gravity: 0 },
			params: { direction: [0, -1, 0], area: [0, 8, 0], heightOffset: 5, speedRange: [8, 8], wrap: true },
			trail: { mode, interval: 0.05, lag: 0.3, distance: 0.16, cap: 8, life: 0.5, gravity: -4, inherit: 1 } });
		const playback = new Fx.Playback(Fx.bind(wrapped).bound, '12345', [0, 0, 0], { groundY: 3 });
		let showsTrail = false;
		let drawsAfterContact = false;
		let laterSplashes = 0;
		for (let step = 1; step <= 160; step++) {
			const age = step * 0.05;
			const before = playback.splashSerial;
			playback.tickSplash(age);
			const particles = playback.sample(age, true);
			if (particles.count > 1) showsTrail = true;
			if (playback.splashSerial !== before) {
				if (particles.count > 0) drawsAfterContact = true;
				if (age >= 4) laterSplashes++;
			}
		}
		check(mode + ' rain keeps splashing across wraps', laterSplashes >= 3, laterSplashes);
		check(mode + ' rain drops the trail on contact', showsTrail && !drawsAfterContact);
	}
	const overlapping = Fx.parseDefinition({ style: 'astrorbitsparticle:rain', duration: 0.45, loop: true,
		emission: { count: 1, lifetime: 1.2, lifetimeJitter: 0 }, physics: { gravity: 0 },
		params: { direction: [0, -1, 0], area: [0, 0, 0], heightOffset: 1, speedRange: [10, 10], wrap: false } });
	const overlapPlayback = new Fx.Playback(Fx.bind(overlapping).bound, '12345', [0, 0, 0], { groundY: 0 });
	for (let step = 1; step <= 60; step++) overlapPlayback.tickSplash(step * 0.05);
	check('overlapping emission cycles collide independently', overlapPlayback.splashSerial === 7, overlapPlayback.splashSerial);
	const manyLinks = Fx.parseDefinition({ subEffects: Array.from({ length: 12 }, (_, i) => ({ trigger: 'end', id: 'demo:child_' + i })) });
	check('sub-effect definitions preserve more than eight links', Fx.minimalDefinition(manyLinks).subEffects.length === 12);

	// 循环雨的发射应覆盖整圈，边界前后粒子数稳定
	const rainTemplate = window.APPresets.PRESETS.find((p) => p.id === 'show-impact-rain');
	S.applyPreset(rainTemplate, true);
	await frame();
	const rainPlayback = S.state.playback;
	const at5 = rainPlayback.sample(5).count;
	const at195 = rainPlayback.sample(19.5).count;
	const at205 = rainPlayback.sample(20.5).count;
	check('loop rain emits across the boundary',
		Math.abs(at195 - at5) <= Math.max(6, at5 * 0.1) && Math.abs(at205 - at5) <= Math.max(6, at5 * 0.1),
		[at5, at195, at205].join(' / '));

	// 模板自带的子效果定义要能直接打开编辑
	const rainCard2 = Array.from(document.querySelectorAll('.preset-card')).find((c) => c.textContent.includes('十字喷发'));
	if (rainCard2) {
		rainCard2.click();
		await frame();
		check('template companion imported', S.state.library.some((e) => e.id === 'astrorbitsparticle:cross_finale'),
			S.state.library.map((e) => e.id).join(','));
		const subSec = document.querySelector('.section[data-section="sub"]');
		if (!subSec.classList.contains('open')) subSec.querySelector('.section-head').click();
		await frame();
		const editSub = Array.from(document.querySelectorAll('.section[data-section="sub"] .sub-actions .btn'))
			.find((b) => b.textContent.includes('编辑'));
		check('sub effect editable', !!editSub);
		if (editSub) {
			editSub.click();
			await frame();
			check('companion opens as tab', document.getElementById('effectName').value === 'astrorbitsparticle:cross_finale',
				document.getElementById('effectName').value);
			check('namespaced id is valid', document.querySelectorAll('.section[data-section="base"] .row-doc.warn').length === 0);
		}
	}

	// 地面高度与碰撞点预览
	const rainPreset = window.APPresets.PRESETS.find((p) => p.id === 'show-impact-rain');
	const fountainPreset2 = window.APPresets.PRESETS.find((p) => p.id === 'show-golden-fountain');
	S.applyPreset(rainPreset, true);
	await frame();
	const rainGround = S.state.groundY;
	check('splash template enables ground', S.state.useGround && rainGround !== null, rainGround);
	check('playback gets real ground height', S.state.playback.groundY === rainGround,
		S.state.playback.groundY + ' / ' + rainGround);
	S.applyPreset(fountainPreset2, true);
	await frame();
	const fountainGround = S.state.groundY;
	check('ground recomputed per template', fountainGround !== rainGround, fountainGround + ' vs ' + rainGround);

	S.applyPreset(rainPreset, true);
	await frame();

	// 标签页
	const tabsBefore = document.querySelectorAll('.tab').length;
	check('tab bar present', tabsBefore >= 1, tabsBefore);
	document.querySelectorAll('.preset-card')[0].click();
	await frame();
	const presetStyle = S.state.def.style;
	check('template opens new tab', document.querySelectorAll('.tab').length === tabsBefore + 1,
		document.querySelectorAll('.tab').length);
	check('new tab is active', !!document.querySelector('.tab.on'));
	document.querySelectorAll('.tab')[0].click();
	await frame();
	check('tab switch changes definition', S.state.def.style !== presetStyle, S.state.def.style);
	const lastTab = document.querySelectorAll('.tab').length - 1;
	document.querySelectorAll('.tab')[lastTab].click();
	await frame();
	check('tab switch restores definition', S.state.def.style === presetStyle, S.state.def.style);
	S.state.def.emission.count += 1;
	S.commit();
	await frame();
	const activeDot = document.querySelector('.tab.on .dot');
	check('dirty dot shows', !!activeDot && !activeDot.hidden);
	const tabsOpen = document.querySelectorAll('.tab').length;
	document.querySelectorAll('.tab .close')[tabsOpen - 1].click();
	await frame();
	check('tab closes', document.querySelectorAll('.tab').length === tabsOpen - 1,
		document.querySelectorAll('.tab').length);
	document.querySelector('.tab-new').click();
	await frame();
	check('plus opens tab', document.querySelectorAll('.tab').length === tabsOpen - 0,
		document.querySelectorAll('.tab').length);

	// 反馈弹窗与自检
	document.getElementById('btnFeedback').click();
	await frame();
	const feedbackBody = document.getElementById('modalBody');
	const feedbackArea = feedbackBody.querySelector('textarea');
	const feedbackPre = feedbackBody.querySelector('.report-pre');
	check('feedback modal', !document.getElementById('modal').hidden && !!feedbackArea && !!feedbackPre);
	check('feedback snapshot has state', feedbackPre.textContent.includes('AstrorbitsParticle 编辑器反馈')
		&& feedbackPre.textContent.includes('定义') && feedbackPre.textContent.includes('自检'),
		feedbackPre.textContent.length + ' chars');
	const copyBtn = Array.from(document.querySelectorAll('#modalFoot .btn')).find((b) => b.textContent.includes('复制'));
	check('feedback copy button', !!copyBtn);
	document.getElementById('modalClose').click();
	await frame();

	document.querySelector('[data-tab="diag"]').click();
	await frame();
	check('diag self check', document.getElementById('outputBody').textContent.includes('自检'));
	document.querySelector('[data-tab="json"]').click();
	await frame();

	// 新建效果与新建子效果
	const libraryBefore = S.state.library.length;
	document.getElementById('btnNewEffect').click();
	await frame();
	const newId = document.getElementById('effectName').value;
	check('new effect created', newId.indexOf('effect_') === 0 && S.state.def.emission.count === 200,
		newId + ' count=' + S.state.def.emission.count);
	check('new effect not saved yet', S.state.library.length === libraryBefore, S.state.library.length);

	const subSectionCreate = document.querySelector('.section[data-section="sub"]');
	if (!subSection2.classList.contains('open')) subSection2.querySelector('.section-head').click();
	await frame();
	const createSub = Array.from(document.querySelectorAll('.section[data-section="sub"] .btn')).find((b) => b.textContent.includes('新建并挂上'));
	check('create sub effect button', !!createSub);
	if (createSub) {
		const before = S.state.library.length;
		const linksBefore = S.state.def.subEffects.length;
		createSub.click();
		await frame();
		const last = S.state.def.subEffects[S.state.def.subEffects.length - 1];
		check('sub effect created and linked',
			S.state.library.length > before && S.state.def.subEffects.length === linksBefore + 1
			&& last.id.startsWith('astrorbitsparticle:') && last.id !== 'astrorbitsparticle:' + newId,
			last.id + ' / library ' + S.state.library.length);
	}

	const nameInput = document.getElementById('effectName');
	nameInput.value = 'show:stage/curtain';
	nameInput.dispatchEvent(new Event('input'));
	document.getElementById('btnSave').click();
	check('save preserves namespaced id', S.state.library.some((entry) => entry.id === 'show:stage/curtain')
		&& document.getElementById('effectName').value === 'show:stage/curtain');
	const originalSetItem = Storage.prototype.setItem;
	Storage.prototype.setItem = () => { throw new Error('storage failure'); };
	try {
		S.state.def.emission.count += 1;
		S.commit();
		document.getElementById('btnSave').click();
		check('failed storage keeps unsaved marker', S.state.docs[S.state.activeDoc].dirty
			&& document.getElementById('toast').textContent.includes('写入失败'));
	} finally {
		Storage.prototype.setItem = originalSetItem;
	}
	const fileInput = document.getElementById('libraryFile');
	const librarySnapshot = JSON.stringify(S.state.library);
	const payload = [{ id: 'valid_import', json: '{}' }, { id: 'bad_import', json: '{' }];
	const fileTransfer = new DataTransfer();
	fileTransfer.items.add(new File([JSON.stringify(payload)], 'library.json'));
	fileInput.files = fileTransfer.files;
	fileInput.dispatchEvent(new Event('change'));
	for (let i = 0; i < 8 && !document.getElementById('toast').textContent.startsWith('导入失败'); i++) await frame();
	check('invalid library import leaves all entries intact', JSON.stringify(S.state.library) === librarySnapshot
		&& document.getElementById('toast').textContent.startsWith('导入失败'));

	document.getElementById('btnTemplates').click();
	Array.from(document.querySelectorAll('.tpl-card')).find((card) => card.querySelector('b').textContent === '返场星冕').click();
	check('concert finale opens with linked presets', S.state.problems.length === 0
		&& S.state.def.subEffects.map((link) => link.trigger).join(',') === 'start,start,start,end'
		&& ['meteor_salute', 'golden_willow'].every((name) =>
			S.state.library.some((entry) => entry.id === 'astrorbitsparticle:concert/' + name)));

	return out;
})()`;

async function main() {
	const profile = path.join(os.tmpdir(), 'ap-uitest-' + Date.now());
	const chrome = spawn(CHROME, [
		'--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
		'--remote-debugging-port=' + PORT, '--user-data-dir=' + profile,
		'--window-size=1680,1000', 'about:blank',
	], { stdio: 'ignore' });

	let wsUrl = null;
	for (let i = 0; i < 60 && !wsUrl; i++) {
		await sleep(150);
		try {
			const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
			const list = await res.json();
			const page = list.find((t) => t.type === 'page');
			if (page) wsUrl = page.webSocketDebuggerUrl;
		} catch (e) { /* 等 chrome */ }
	}
	if (!wsUrl) { chrome.kill(); throw new Error('chrome did not start'); }

	const ws = new WebSocket(wsUrl);
	let nextId = 1;
	const pending = new Map();
	const errors = [];

	ws.addEventListener('message', (event) => {
		const msg = JSON.parse(event.data);
		if (msg.id && pending.has(msg.id)) {
			pending.get(msg.id)(msg);
			pending.delete(msg.id);
		} else if (msg.method === 'Runtime.exceptionThrown') {
			errors.push('EXCEPTION ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
		} else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
			errors.push('console.error ' + msg.params.args.map((a) => a.value ?? a.description).join(' '));
		}
	});
	await new Promise((resolve) => ws.addEventListener('open', resolve));

	const send = (method, params) => new Promise((resolve) => {
		const id = nextId++;
		pending.set(id, resolve);
		ws.send(JSON.stringify({ id, method, params: params || {} }));
	});

	const evaluate = async (expression, awaitPromise) => {
		const res = await send('Runtime.evaluate', {
			expression, returnByValue: true, awaitPromise: !!awaitPromise, userGesture: true,
		});
		const payload = res.result || {};
		if (payload.exceptionDetails) {
			throw new Error(payload.exceptionDetails.exception?.description || payload.exceptionDetails.text);
		}
		return payload.result ? payload.result.value : undefined;
	};

	await send('Runtime.enable');
	await send('Page.enable');
	await send('Page.navigate', { url: PAGE });
	await sleep(1500);

	let results;
	try {
		results = await evaluate(SCRIPT, true);
	} catch (err) {
		console.log('[fail] scenario threw: ' + err.message);
		chrome.kill();
		process.exit(1);
	}

	let failed = 0;
	for (const row of results) {
		if (!row.ok) failed++;
		console.log((row.ok ? 'PASS ' : 'FAIL ') + row.name.padEnd(28) + (row.detail ? '  ' + row.detail : ''));
	}
	console.log(`\n${results.length - failed}/${results.length} passed`);
	if (errors.length) {
		console.log('\n--- page errors ---');
		for (const line of errors) console.log(line);
	} else {
		console.log('page errors: none');
	}

	ws.close();
	chrome.kill();
	await sleep(200);
	process.exit(failed === 0 && errors.length === 0 ? 0 : 1);
}

main().catch((err) => { console.error('[uitest] ' + err.message); process.exit(1); });
